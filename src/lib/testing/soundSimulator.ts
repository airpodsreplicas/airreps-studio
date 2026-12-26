/**
 * Test-only: a pair of S52 earbuds with their whole 2 MB of flash, answering the way the
 * `.128` firmware does. As dangerous as the real ones: they erase and write any address they
 * are told, the firmware and settings included, so a test can prove that nobody told them to.
 *
 * They also install an update. Its space overlaps their sounds, so those are gone afterwards.
 */

import { createHash } from "node:crypto";
import {
  crc8Airoha,
  RACE_CMD,
} from "../race";
import { SECTOR, SimBuds, SimLink, type SimOptions } from "./budSimulator";

const FLASH_SIZE = 0x200000;
const SOUND_START = 0x138000;
/** The last sector: a name, and behind it one note after the other about an update. */
const NOTES_SECTOR = 0x1ff000;
const NOTES = 0x1ff100;
const NOTES_ROOM = 128;
const UPDATE_START = 0x13a000;
const COPY_COMPLETE = 0x0311;
const INSTALLED = 0x0101;
/** The instruction that lets a phone in or not: the maker's and the one of the S52 test version. */
const PHONE_CHECK = 0x040e47;
const MAKER_CODE = [0x77, 0x9d, 0x31];
const TEST_CODE = [0xd7, 0x9d, 0x31];
const RESPONSE = 0x5b;
const INDICATION = 0x5d;

const u32 = (b: Uint8Array, at: number) =>
  new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(at, true);
const setU32 = (b: Uint8Array, at: number, v: number) =>
  new DataView(b.buffer, b.byteOffset, b.byteLength).setUint32(at, v, true);

/** The memory map and names in front of the firmware, as in the maker's packages. */
function writeHeader(flash: Uint8Array, side: "L" | "R", version: number) {
  flash.fill(0xff, 0xe000, 0xf000);
  const map = [
    [1, 0, 0],
    [2, 0x0800f000, 0x11ac98],
    [4, 0x08138000, 0xb9000],
    [5, 0x28009000, 0x5000],
    [7, 0x2812e000, 0xa000],
    [8, 0x2812e000, 0xa000],
  ];
  flash.set([0x01, 0x3f, 0x00], 0xe000);
  map.forEach(([id, addr, length], i) => {
    const at = 0xe003 + i * 10;
    flash.set([id, 0x08], at);
    setU32(flash, at + 2, addr);
    setU32(flash, at + 6, length);
  });
  flash.fill(0, 0xe800, 0xe831);
  flash.set([130, 6, 52, 0, version, 0, 0x19, 0x04, 0x0f], 0xe800);
  flash.set(new TextEncoder().encode("S52_cc pro"), 0xe809);
  flash.set(new TextEncoder().encode(`AB1562F_${side}`), 0xe81d);
}

/** Bytes that look like nothing in particular and differ everywhere. */
function noise(flash: Uint8Array, from: number, to: number, seed: number) {
  let x = seed | 1;
  for (let i = from; i < to; i++) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    flash[i] = x & 0xff;
  }
}

interface S52Options {
  /** 130.6.52.x */
  version?: number;
  /** Where each earbud says that an update goes. */
  updateStart?: [number, number];
}

export class S52Buds extends SimBuds {
  /** Left and right, in percent. */
  battery: [number, number] = [80, 80];
  charging = false;
  readonly updateStart: [number, number];
  /** Every update that was installed: on which earbud, and for which one it was made. */
  readonly installs: { bud: 0 | 1; packageFor: "L" | "R" }[] = [];

  /** Earbud 0 is the left one, and the connected one until a test swaps them. */
  constructor(sounds: Uint8Array, { version = 128, updateStart = [UPDATE_START, UPDATE_START] }: S52Options = {}) {
    super(0, FLASH_SIZE);
    this.updateStart = updateStart;
    this.flash.forEach((flash, i) => {
      noise(flash, 0, FLASH_SIZE, 77 + i);
      writeHeader(flash, i === 0 ? "L" : "R", version);
      flash.set(MAKER_CODE, PHONE_CHECK);
      flash.fill(0xff, SOUND_START + sounds.length, FLASH_SIZE);
      flash.set(sounds, SOUND_START);
      flash.fill(0xff, NOTES_SECTOR, FLASH_SIZE);
    });
  }

  /** What "130.6.52." is followed by, and whether it is the test version. */
  firmware(bud: 0 | 1): { version: number; test: boolean } {
    const flash = this.flash[bud];
    return { version: flash[0xe804], test: TEST_CODE.every((b, i) => flash[PHONE_CHECK + i] === b) };
  }

  /** The complete update in the space for updates, or `null`. `lengths`: of the files it can be. */
  stagedFor(bud: 0 | 1, lengths: { L: number; R: number }): "L" | "R" | null {
    const staged = this.flash[bud].subarray(this.updateStart[bud]);
    const whole = (length: number) =>
      createHash("sha256").update(staged.subarray(0x100, length)).digest().every((b, i) => b === staged[i]);
    return whole(lengths.L) ? "L" : whole(lengths.R) ? "R" : null;
  }

  /** The start-up program after a commit: unpack the update over the firmware. The sounds stay as they are. */
  install(bud: 0 | 1, packageFor: "L" | "R") {
    this.installs.push({ bud, packageFor });
    writeHeader(this.flash[bud], packageFor, 128);
    this.flash[bud].set(TEST_CODE, PHONE_CHECK);
    this.addNote(bud, INSTALLED);
  }

  /** What the firmware does when an update starts: a new page for its notes. */
  clearNotes(bud: 0 | 1) {
    this.flash[bud].fill(0xff, NOTES_SECTOR, FLASH_SIZE);
    this.flash[bud].set(new TextEncoder().encode("FOTA Work Space"), NOTES_SECTOR);
  }

  addNote(bud: 0 | 1, state: number): boolean {
    for (let i = 0; i < NOTES_ROOM; i++) {
      const at = NOTES + 2 * i;
      if (this.flash[bud][at] !== 0xff || this.flash[bud][at + 1] !== 0xff) continue;
      this.flash[bud].set([state & 0xff, state >> 8], at);
      return true;
    }
    return false;
  }

  /** What an update leaves: its own file on top of the sounds, and "done" in the notes. */
  update(from = 0x13c000) {
    this.flash.forEach((flash, i) => {
      noise(flash, from, from + 0xc3000, 991 + i);
      this.note(i as 0 | 1, COPY_COMPLETE, INSTALLED);
    });
  }

  note(bud: 0 | 1, ...states: number[]) {
    states.forEach((s, i) => this.flash[bud].set([s & 0xff, s >> 8], NOTES + 2 * i));
  }

  /** The offset of a sound as the firmware looks it up, or `null` when it finds none. */
  findSound(bud: 0 | 1, id: number): number | null {
    const area = this.flash[bud].subarray(SOUND_START);
    let at = 0;
    for (;;) {
      if (String.fromCharCode(...area.subarray(at, at + 4)) !== "ROFS") return null;
      const count = u32(area, at + 12);
      for (let i = 0; i < count; i++) {
        const entry = at + 16 + 72 * i;
        if ((area[entry] | (area[entry + 1] << 8)) === id) return entry;
      }
      const next = u32(area, at + 4);
      if (next === 0xffffffff || next >= 0xb9000) return null;
      at = next;
    }
  }
}

export class S52Link extends SimLink {
  /** Every range of flash that was erased or written, with the earbud it happened on. */
  readonly changes: { bud: 0 | 1; from: number; to: number }[] = [];
  /** Called after every change. */
  onChange?: (bud: 0 | 1) => void;
  /** Answer this status to a command instead of doing it. */
  refuse?: (cmd: number, addr: number) => number | undefined;
  /** Earbuds that compared the update in their flash with its checksum since they started. */
  private readonly checked = new Set<0 | 1>();

  constructor(
    readonly s52: S52Buds,
    options: Partial<SimOptions> = {},
  ) {
    super(s52, { family: "ab1562", fileLength: [0, 0], ...options });
  }

  protected override answer(
    role: 0 | 1,
    cmd: number,
    p: Uint8Array,
    relayed: boolean,
    lost: boolean,
  ): { type: number; p: Uint8Array } | null {
    const bud = (role === 0 ? this.s52.connected : 1 - this.s52.connected) as 0 | 1;
    const flash = this.s52.flash[bud];
    const changed = (from: number, to: number) => {
      this.changes.push({ bud, from, to });
      this.onChange?.(bud);
    };
    switch (cmd) {
      case RACE_CMD.STORAGE_PARTITION_ERASE: {
        const [addr, length] = [u32(p, 3), u32(p, 7)];
        const reply = new Uint8Array(12);
        reply.set(p.subarray(0, 11), 1);
        const status = this.refuse?.(cmd, addr);
        if (status !== undefined && status < 0xd0) reply[0] = status;
        else if (p[1] !== 0xff || p[2] !== 0) reply[0] = 0x0c;
        else if (addr % SECTOR !== 0 || addr >= FLASH_SIZE) reply[0] = 0xfd;
        else {
          reply[0] = status ?? 0;
          // At least one sector, whatever the length says.
          const to = addr + Math.max(1, Math.ceil(length / SECTOR)) * SECTOR;
          if (!lost) {
            flash.fill(0xff, addr, to);
            changed(addr, to);
          }
        }
        return { type: INDICATION, p: reply };
      }
      case RACE_CMD.STORAGE_PAGE_PROGRAM: {
        const addr = u32(p, 3);
        const page = p.subarray(7, 263);
        const reply = new Uint8Array(7);
        reply.set([0, p[0], p[1]]);
        setU32(reply, 3, addr);
        const status = this.refuse?.(cmd, addr);
        if (status !== undefined && status < 0xd0) reply[0] = status;
        else if (crc8Airoha(page) !== p[2]) reply[0] = 4;
        else if (addr >= FLASH_SIZE) reply[0] = 0x0c;
        else if (!lost) {
          for (let i = 0; i < 256; i++) flash[addr + i] &= page[i];
          const stored = page.every((b, i) => flash[addr + i] === b);
          reply[0] = stored ? (status ?? 0) : 3;
          changed(addr, addr + 256);
        }
        return { type: RESPONSE, p: reply };
      }
      case RACE_CMD.STORAGE_PARTITION_SHA256: {
        const base = super.answer(role, cmd, hashRequest(role, p), relayed, lost)!;
        const reply = new Uint8Array(44);
        reply.set(p.subarray(0, 11), 1);
        reply.set(base.p.subarray(11, 43), 12);
        return { type: INDICATION, p: reply };
      }
      case RACE_CMD.FOTA_PARTITION_INFO: {
        const [start, length] = p[2] === 1
          ? [SOUND_START, 0xb9000]
          : [this.s52.updateStart[bud], NOTES_SECTOR - this.s52.updateStart[bud]];
        const reply = new Uint8Array(13);
        reply.set([0, 1, 0xff, p[2], 0]);
        setU32(reply, 5, start);
        setU32(reply, 9, length);
        return { type: INDICATION, p: reply };
      }
      case RACE_CMD.FOTA_QUERY_STATE: {
        let at = NOTES + 254;
        while (at > NOTES && flash[at] === 0xff && flash[at + 1] === 0xff) at -= 2;
        return { type: INDICATION, p: new Uint8Array([0, 1, 0xff, flash[at], flash[at + 1]]) };
      }
      case RACE_CMD.FOTA_GET_AE_INFO: {
        const info = flash.slice(0xe800, 0xe831);
        return { type: INDICATION, p: new Uint8Array([0, 1, 0xff, info.length, ...info]) };
      }
      case RACE_CMD.FOTA_START:
        return { type: INDICATION, p: new Uint8Array([0, 1, 0xff]) };
      case RACE_CMD.FOTA_START_TRANSACTION:
        if (!lost) this.s52.clearNotes(bud);
        return { type: INDICATION, p: new Uint8Array([0, 1, 0xff]) };
      case RACE_CMD.FOTA_WRITE_STATE: {
        const noted = lost || this.s52.addNote(bud, p[2] | (p[3] << 8));
        return { type: INDICATION, p: new Uint8Array([noted ? 0 : 35, 1, 0xff]) };
      }
      case RACE_CMD.FOTA_INTEGRITY_CHECK: {
        const whole = this.s52.stagedFor(bud, this.fileLengths()) !== null;
        if (whole) this.checked.add(bud);
        return { type: INDICATION, p: new Uint8Array([whole ? 0 : 1, 1, 0xff]) };
      }
      case RACE_CMD.FOTA_STOP:
        if (!lost) this.checked.delete(bud);
        return { type: INDICATION, p: new Uint8Array([0, 1, 0xff]) };
      case RACE_CMD.FOTA_COMMIT: {
        if (this.s52.battery[bud] < 20) return { type: RESPONSE, p: new Uint8Array([21]) };
        const packageFor = this.checked.has(bud) ? this.s52.stagedFor(bud, this.fileLengths()) : null;
        if (packageFor === null) return { type: RESPONSE, p: new Uint8Array([1]) };
        if (!lost) {
          this.s52.install(bud, packageFor);
          // The connection ends when the connected earbud restarts. The other one restarts alone.
          if (role === 0) setTimeout(() => void this.close(), 300);
        }
        return { type: RESPONSE, p: new Uint8Array([0]) };
      }
      case RACE_CMD.YFY_VENDOR:
        return p[0] === 9 ? { type: RESPONSE, p: this.batteryAnswer() } : null;
    }
    return super.answer(role, cmd, p, relayed, lost);
  }

  private fileLengths() {
    const [L, R] = this.options.fileLength;
    return { L, R };
  }

  private batteryAnswer(): Uint8Array {
    const [left, right] = this.s52.battery.map((level) => level | (this.s52.charging ? 0x80 : 0));
    // [right, left, case, 5: a pair, 0x80: the left one is connected]
    return new Uint8Array([9, 0, 0xbd, 0, 0, 34, 0, 0, 0, right, left, 90, 5 | (this.s52.connected === 0 ? 0x80 : 0)]);
  }
}

/** The base simulator speaks the AB157x form of this command: [storage, role, address, length]. */
const hashRequest = (role: 0 | 1, p: Uint8Array) =>
  new Uint8Array([p[2], role, ...p.subarray(3, 11)]);
