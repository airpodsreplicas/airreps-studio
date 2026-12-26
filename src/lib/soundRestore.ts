/**
 * Puts the sounds back on earbuds that lost them to an update (project S52, AirPods Pro 2 V5.2 TB).
 *
 * These earbuds have only 2 MB of flash, so an update is parked on top of the area their
 * sounds are read from (see `updateWipesSounds`). The maker's own app writes that area again
 * after every update, from a separate file. This does the same, with the same commands.
 *
 * What is known, from the S52 `.128` firmware itself:
 *   - Erase (0x0404) and write (0x0402) take any address and need no lock or update to be
 *     running. Nothing in the earbuds protects the firmware next to the sounds, so the
 *     protection is here: every erase and write is built by `buildSoundAreaFrame`.
 *   - Earbuds look their sounds up in flash each time. The first four bytes of the area say
 *     whether there is anything to find; without them they stay silent and carry on. So the
 *     first sector is erased before anything else changes and written last, its first page at
 *     the very end. A stopped repair is always "no sounds", never half a sound.
 *   - The firmware reads back what it wrote and answers with an error when that differs.
 *
 * Not known, because it is not in any file we have: what the start-up program of the earbuds
 * does with an update that is still waiting. Earbuds that report one are refused.
 */

import { type BatterySnapshot, budsChargingInCase } from "./battery";
import { matchesStorageReadPageReply } from "./dumper";
import { type FotaProgress, waitForPeerDestination } from "./fota";
import {
  buildRaceFrame,
  crc8Airoha,
  parseFotaAeInfo1562Payload,
  RACE_CMD,
  RACE_TYPE_INDICATION,
  RACE_TYPE_RESPONSE,
  toHex,
  type PeerDestination,
  type RaceClient,
  type RaceFrame,
} from "./race";
import { type Said, StudioError, say } from "./say";
import type { MessageKey } from "../i18n/en";
import type { TextParams } from "../i18n/format";
import { isOurDamage } from "../s52test/damage";
import { S52_TEST } from "../s52test/enabled";

const PAGE = 0x100;
const SECTOR = 0x1000;

/** The sound area, and the only part of the flash this module can change. */
export const SOUND_START = 0x138000;
export const SOUND_END = 0x199000;

/**
 * The maker's sound file. It is byte for byte the same in all five S52 versions we have
 * (.21, .120, .125, .127 and .128). Studio serves it itself: the maker's server only has the
 * newest version of everything, and a repair must not depend on it.
 */
export const S52_SOUND_IMAGE = {
  url: "./firmware/S52_V130.6.52.128_sounds_fs.bin?v=6fd07497",
  file: "S52_V130.6.52.128_sounds_fs.bin",
  sha256: "6fd07497d98eddeb085d1003996727090f2505183bd3ce4c6ed3f9acb65b1026",
} as const;

const S52_FLASH_SIZE = 0x200000;
/** The memory map the firmware works with, stored in flash in front of it. */
const HEADER_START = 0x00e000;
/** Settings follow the firmware here, and the sounds follow the settings. */
const SETTINGS_START = 0x12e000;
const FIRMWARE_START = 0x00f000;
/** From the sounds to the end of the space reserved for them. */
const SOUND_PARTITION_LENGTH = 0xb9000;

/** Same as for updates. */
const MIN_BATTERY = 20;
/** Waits before asking again, like the update does on a slow link. */
const RETRY_WAITS_MS = [500, 1500, 3500, 6000];
/** The earbuds did what was asked, and ask for a pause because sound is playing. */
const SLOW_DOWN_MS = 200;
/** Long enough for a sound that is already playing to end. */
const SOUND_ENDS_MS = 3000;
const SECTOR_TRIES = 3;
const ROUNDS = 3;

const hex = (n: number, digits = 6) => `0x${n.toString(16).padStart(digits, "0")}`;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const isBlank = (bytes: Uint8Array) => bytes.every((b) => b === 0xff);
const u32 = (b: Uint8Array, at: number) =>
  new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(at, true);

async function sha256(bytes: Uint8Array): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes.slice())));
}

export class SoundRestoreError extends StudioError {
  /**
   * For logs and problem reports: the reason by the name of its text, and the step, address or
   * value behind it. The text itself is about a repair, also when only the check has run.
   */
  readonly reason: string;

  constructor(key: MessageKey, params?: TextParams, detail?: string) {
    super(key, params);
    this.name = "SoundRestoreError";
    if (detail) this.message = `${this.message} (${detail})`;
    this.reason = detail ? `${key} (${detail})` : key;
  }
}

export type SoundAreaChange = { erase: number } | { write: number; page: Uint8Array };

/**
 * The one place where a command that changes flash is built. It refuses every address outside
 * the sound area, also the same area under one of its other addresses (0x08138000): a wrong
 * erase can't be undone, and the earbuds themselves would accept it.
 */
export function buildSoundAreaFrame(change: SoundAreaChange): Uint8Array {
  const erasing = "erase" in change;
  const addr = erasing ? change.erase : change.write;
  const size = erasing ? SECTOR : PAGE;
  if (
    !Number.isInteger(addr) ||
    addr % size !== 0 ||
    addr < SOUND_START ||
    addr + size > SOUND_END
  ) {
    throw new RangeError(`Refused to change flash outside the sound area: ${String(addr)}`);
  }
  if (erasing) {
    const payload = new Uint8Array(11);
    const dv = new DataView(payload.buffer);
    // One range, on the earbud that gets this command, in its own flash. The firmware always
    // erases at least one sector, so never ask for less or more than exactly one.
    payload.set([0x01, 0xff, 0x00]);
    dv.setUint32(3, addr, true);
    dv.setUint32(7, SECTOR, true);
    return buildRaceFrame(RACE_CMD.STORAGE_PARTITION_ERASE, payload);
  }
  const { page } = change;
  if (!(page instanceof Uint8Array) || page.length !== PAGE) {
    throw new RangeError("Refused to write anything but one full page.");
  }
  const payload = new Uint8Array(7 + PAGE);
  payload.set([0x00, 0x01, crc8Airoha(page)]);
  new DataView(payload.buffer).setUint32(3, addr, true);
  payload.set(page, 7);
  return buildRaceFrame(RACE_CMD.STORAGE_PAGE_PROGRAM, payload);
}

/** Throws unless these are exactly the bytes of the maker's sound file. */
export async function requireSoundImage(image: Uint8Array): Promise<void> {
  const got = image.length === SOUND_END - SOUND_START ? await sha256(image) : null;
  if (got !== S52_SOUND_IMAGE.sha256) {
    throw new SoundRestoreError("sounds.err.file", {}, got ?? `${image.length} bytes`);
  }
}

export async function loadSoundImage(): Promise<Uint8Array> {
  let image: Uint8Array;
  try {
    const res = await fetch(S52_SOUND_IMAGE.url, { cache: "no-cache" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    image = new Uint8Array(await res.arrayBuffer());
  } catch (e) {
    throw new SoundRestoreError("sounds.err.download", {}, String(e));
  }
  await requireSoundImage(image);
  return image;
}

type Which = "connected" | "other";
const BOTH: readonly Which[] = ["connected", "other"];

interface Expect {
  type: number;
  timeoutMs: number;
  match?: (payload: Uint8Array) => boolean;
}
/** Send one command to one earbud and get the payload of its answer. */
type Ask = (frame: Uint8Array, expect: Expect) => Promise<Uint8Array>;

/** Both earbuds, each with a way to ask it something. Throws when the other one is not there. */
async function openPair(race: RaceClient, signal?: AbortSignal): Promise<Record<Which, Ask>> {
  let peer: PeerDestination;
  const findPeer = async () => {
    // Its own "cancelled" error is about an update, so a stop is noticed here instead.
    const found = await waitForPeerDestination(race, { attempts: 3 });
    checkGoingOn();
    if (found) peer = found;
    return found !== null;
  };
  const checkGoingOn = () => {
    if (signal?.aborted) throw new SoundRestoreError("sounds.err.stopped");
    if (!race.transport.connected) throw new SoundRestoreError("sounds.err.linkDropped");
  };
  const ask =
    (which: Which): Ask =>
    async (frame, { type, timeoutMs, match }) => {
      const cmd = frame[4] | (frame[5] << 8);
      const fits = (f: RaceFrame) => f.cmd === cmd && f.type === type && (match?.(f.payload) ?? true);
      let why = "";
      for (let attempt = 0; attempt <= RETRY_WAITS_MS.length; attempt++) {
        if (attempt > 0) {
          await wait(RETRY_WAITS_MS[attempt - 1]);
          checkGoingOn();
          // The earbuds can trade places, or the other one was away for a moment.
          if (which === "other") await findPeer();
        }
        checkGoingOn();
        try {
          const reply =
            which === "connected"
              ? await race.request(frame, fits, timeoutMs)
              : await race.relayRaceFrame(frame, peer, cmd, type, timeoutMs + 2000, fits);
          return reply.payload;
        } catch (e) {
          why = e instanceof Error ? e.message : String(e);
        }
      }
      checkGoingOn();
      throw new SoundRestoreError(
        which === "connected" ? "sounds.err.silent" : "sounds.err.otherSilent",
        {},
        `${hex(cmd, 4)}: ${why}`,
      );
    };
  checkGoingOn();
  if (!(await findPeer())) throw new SoundRestoreError("sounds.err.needBoth");
  return { connected: ask("connected"), other: ask("other") };
}

async function readFlash(
  ask: Ask,
  addr: number,
  length: number,
  onPage?: () => void,
): Promise<Uint8Array> {
  const out = new Uint8Array(length);
  for (let off = 0; off < length; off += PAGE) {
    const payload = new Uint8Array([0x00, 0x01, 0, 0, 0, 0]);
    new DataView(payload.buffer).setUint32(2, addr + off, true);
    const reply = await ask(buildRaceFrame(RACE_CMD.STORAGE_PAGE_READ, payload), {
      type: RACE_TYPE_RESPONSE,
      timeoutMs: 3000,
      match: (p) =>
        matchesStorageReadPageReply(
          { cmd: RACE_CMD.STORAGE_PAGE_READ, type: RACE_TYPE_RESPONSE, payload: p },
          0,
          addr + off,
        ),
    });
    if (reply[0] !== 0) throw refused("read", addr + off, reply[0]);
    out.set(reply.subarray(8, 8 + PAGE), off);
    onPage?.();
  }
  return out;
}

const refused = (step: string, addr: number, status: number) =>
  new SoundRestoreError("sounds.err.refused", {}, `${step} ${hex(addr)}: status ${hex(status, 2)}`);

/** SHA-256 of a piece of flash, worked out by the earbud from what is really stored there. */
async function hashFlash(ask: Ask, addr: number, length: number): Promise<string> {
  const payload = new Uint8Array(11);
  const dv = new DataView(payload.buffer);
  payload.set([0x01, 0xff, 0x00]);
  dv.setUint32(3, addr, true);
  dv.setUint32(7, length, true);
  const reply = await ask(buildRaceFrame(RACE_CMD.STORAGE_PARTITION_SHA256, payload), {
    type: RACE_TYPE_INDICATION,
    timeoutMs: 8000,
    match: (p) => p.length >= 44 && u32(p, 4) === addr && u32(p, 8) === length,
  });
  if (reply[0] !== 0) throw refused("hash", addr, reply[0]);
  return toHex(reply.subarray(12, 44));
}

interface Partition {
  storage: number;
  start: number;
  length: number;
}

/** Where the earbud parks an update (0), or where it looks for its sounds (1). */
async function askPartition(ask: Ask, kind: 0 | 1): Promise<Partition | null> {
  const p = await ask(
    buildRaceFrame(RACE_CMD.FOTA_PARTITION_INFO, new Uint8Array([0x01, 0xff, kind])),
    { type: RACE_TYPE_INDICATION, timeoutMs: 5000, match: (r) => r.length < 13 || r[3] === kind },
  );
  return p.length < 13 || p[0] !== 0
    ? null
    : { storage: p[4], start: u32(p, 5), length: u32(p, 9) };
}

/**
 * The memory map, 0x3f bytes long and the same in every S52 version: firmware, sounds and
 * settings, each as [number, 0x08, address, length]. Only the length of the firmware differs,
 * which is `null` here.
 */
const HEADER_MAP: readonly (number | null)[] = [
  ...[0x01, 0x3f, 0x00],
  ...[0x01, 0x08, 0, 0, 0, 0, 0, 0, 0, 0],
  ...[0x02, 0x08, 0x00, 0xf0, 0x00, 0x08, null, null, null, null],
  ...[0x04, 0x08, 0x00, 0x80, 0x13, 0x08, 0x00, 0x90, 0x0b, 0x00],
  ...[0x05, 0x08, 0x00, 0x90, 0x00, 0x28, 0x00, 0x50, 0x00, 0x00],
  ...[0x07, 0x08, 0x00, 0xe0, 0x12, 0x28, 0x00, 0xa0, 0x00, 0x00],
  ...[0x08, 0x08, 0x00, 0xe0, 0x12, 0x28, 0x00, 0xa0, 0x00, 0x00],
];
const FIRMWARE_LENGTH_AT = 0x13;

interface FirmwareHeader {
  /** The memory map is the one every S52 has. */
  mapFits: boolean;
  version: string;
  company: string;
  module: string;
}

function parseFirmwareHeader(sector: Uint8Array): FirmwareHeader {
  const u16 = (at: number) => sector[at] | (sector[at + 1] << 8);
  const text = (at: number) => {
    const raw = sector.subarray(at, at + 20);
    const end = raw.indexOf(0);
    return String.fromCharCode(...raw.subarray(0, end < 0 ? raw.length : end));
  };
  const firmwareLength = u32(sector, FIRMWARE_LENGTH_AT);
  return {
    mapFits:
      HEADER_MAP.every((b, i) => b === null || b === sector[i]) &&
      firmwareLength > 0 &&
      FIRMWARE_START + firmwareLength <= SETTINGS_START,
    version: `${sector[0x800]}.${sector[0x801]}.${u16(0x802)}.${u16(0x804)}`,
    company: text(0x809),
    module: text(0x81d),
  };
}

type ReadPage = (offset: number) => Uint8Array | Promise<Uint8Array>;

const SOUND_BLOCK = [0x52, 0x4f, 0x46, 0x53]; // "ROFS"
const MAX_BLOCKS = 16;

/**
 * Follow the chain of sound lists like the firmware does. `null` when it is broken anywhere:
 * the earbuds find nothing, or not everything, then.
 */
async function soundLists(readPage: ReadPage): Promise<{ start: number; end: number }[] | null> {
  const lists: { start: number; end: number }[] = [];
  let at = 0;
  while (lists.length < MAX_BLOCKS) {
    const page = await readPage(at);
    if (!SOUND_BLOCK.every((b, i) => page[i] === b)) return null;
    const next = u32(page, 4);
    const count = u32(page, 12);
    if (count === 0 || count > 1000) return null;
    lists.push({ start: at, end: at + 16 + count * 72 });
    if (next === 0xffffffff) return lists;
    if (next <= at || next % PAGE !== 0 || next >= SOUND_PARTITION_LENGTH) return null;
    at = next;
  }
  return null;
}

/** The maker's sounds, cut into the pieces that are compared and written. */
interface SoundImage {
  bytes: Uint8Array;
  sha256: string;
  sectors: { sha256: string; bytes: Uint8Array }[];
  /** Everything but the first sector. */
  restSha256: string;
  /** Sectors with the lists of sounds. These differ between any two sets of sounds. */
  lists: number[];
}

async function openSoundImage(bytes: Uint8Array): Promise<SoundImage> {
  await requireSoundImage(bytes);
  // A copy: nothing that happens to the caller's array later can reach the earbuds.
  const own = bytes.slice();
  const sectors = [];
  for (let off = 0; off < own.length; off += SECTOR) {
    const piece = own.subarray(off, off + SECTOR);
    sectors.push({ bytes: piece, sha256: await sha256(piece) });
  }
  const found = await soundLists((at) => own.subarray(at, at + PAGE));
  const lists = sectors
    .map((_, i) => i)
    .filter((i) => found?.some((l) => l.start < (i + 1) * SECTOR && l.end > i * SECTOR));
  return {
    bytes: own,
    sha256: S52_SOUND_IMAGE.sha256,
    sectors,
    restSha256: await sha256(own.subarray(SECTOR)),
    lists,
  };
}

/**
 * - `present`: exactly the maker's sounds.
 * - `missing`: the earbuds find no sounds, or a repair was stopped halfway.
 * - `damaged`: the maker's lists of sounds are there, but not every sound is right.
 * - `other`: a complete set of sounds that Studio does not know. Never touched.
 */
export type SoundsFound = "present" | "missing" | "damaged" | "other";

/** What one earbud answered. Everything here was read, nothing is assumed. */
export interface EarbudSounds {
  which: Which;
  side: "left" | "right";
  header: FirmwareHeader;
  /** Company and module as the running firmware reports them. */
  reported: { company: string | null; module: string | null };
  updateArea: Partition | null;
  soundPartition: Partition | null;
  /** Last note about an update: `0xffff` none, `0x0101` done, `0x0322` done with its sounds. */
  updateState: number | null;
  /** The earbud's own checksum of a sector agrees with reading that sector. */
  hashFits: boolean;
  found: SoundsFound;
  /** Sectors of the sound area that differ from the maker's file. */
  wrong: number[];
}

export interface SoundCheck {
  earbuds: EarbudSounds[];
  /** Why Studio must not write to this pair, or `null`. */
  refusal: SoundRestoreError | null;
  /** Both earbuds have all their sounds. */
  complete: boolean;
}

const NO_UPDATE_WAITING = [0xffff, 0x0101];
/** The maker's app writes this at the very end, once it has put the sounds back. */
const SOUNDS_PUT_BACK = 0x0322;

/**
 * Nothing about an update is left to do. `SOUNDS_PUT_BACK` counts only when they really are
 * there: how an earbud gets that note and no sounds is not known, and the maker's app would
 * begin a whole update then, not write the sounds.
 */
const isAtRest = ({ updateState, found }: Pick<EarbudSounds, "updateState" | "found">) =>
  updateState !== null &&
  (NO_UPDATE_WAITING.includes(updateState) || (updateState === SOUNDS_PUT_BACK && found === "present"));

const sideOf = ({ module }: FirmwareHeader): "left" | "right" =>
  module.endsWith("_L") ? "left" : "right";

/** The names and version that are stored in front of the firmware of every S52. */
const isS52 = ({ version, company, module }: FirmwareHeader) =>
  version.startsWith("130.6.52.") && company.startsWith("S52_") && /^AB1562F_[LR]$/.test(module);

/** Why this earbud must not be written to, or `null`. */
function whyNot(e: EarbudSounds): SoundRestoreError | null {
  const { header, reported, updateArea, soundPartition, updateState } = e;
  const no = (key: MessageKey, detail: string) =>
    new SoundRestoreError(key, {}, `${e.which}: ${detail}`);
  if (header.company !== reported.company || header.module !== reported.module) {
    return no("sounds.refuse.model", `reports ${reported.company} ${reported.module}`);
  }
  if (!header.mapFits) return no("sounds.refuse.layout", "memory map");
  if (
    soundPartition?.storage !== 0 ||
    soundPartition.start !== SOUND_START ||
    soundPartition.length !== SOUND_PARTITION_LENGTH
  ) {
    return no("sounds.refuse.layout", `sound area ${partitionText(soundPartition)}`);
  }
  // The firmware works out the end of the update area from the size of its flash, and keeps
  // the last sector for its notes.
  if (
    updateArea?.storage !== 0 ||
    updateArea.start + updateArea.length + SECTOR !== S52_FLASH_SIZE
  ) {
    return no("sounds.refuse.layout", `update area ${partitionText(updateArea)}`);
  }
  if (!e.hashFits) return no("sounds.refuse.layout", "checksum of the memory map");
  if (!isAtRest(e)) {
    return no("sounds.refuse.update", `state ${stateText(updateState)}`);
  }
  if (e.found === "other") return no("sounds.refuse.other", `${e.wrong.length} sectors differ`);
  return null;
}

const partitionText = (p: Partition | null) =>
  p ? `${hex(p.start)}+${hex(p.length)} storage ${p.storage}` : "not answered";
const stateText = (s: number | null) => (s === null ? "not answered" : hex(s, 4));

/** What was found, for a problem or test report. Holds no serial number, name or address. */
export function soundCheckLines(check: SoundCheck): string[] {
  return [
    ...check.earbuds.map(
      (e) =>
        `${e.side} (${e.which}): ${e.header.company} ${e.header.module} ${e.header.version}, ` +
        `update state ${stateText(e.updateState)}, update area ${partitionText(e.updateArea)}, ` +
        `sound area ${partitionText(e.soundPartition)}, sounds ${e.found}, ` +
        `${e.wrong.length} of ${(SOUND_END - SOUND_START) / SECTOR} sectors differ`,
    ),
    ...(check.refusal ? [`refused: ${check.refusal.reason}`] : []),
  ];
}

/** Stops at any other model: it may read the questions that follow differently. */
async function readHeader(ask: Ask, which: Which) {
  const sector = await readFlash(ask, HEADER_START, SECTOR);
  const names = parseFirmwareHeader(sector);
  if (!isS52(names)) {
    const { version, company, module } = names;
    throw new SoundRestoreError("sounds.refuse.model", {}, `${which}: ${version} ${company} ${module}`);
  }
  return { sector, names };
}

/** How much of the reading is done, from 0 to 1. */
type OnPart = (part: number) => void;

async function inspectEarbud(
  ask: Ask,
  which: Which,
  image: SoundImage,
  onPart: OnPart = () => {},
): Promise<EarbudSounds> {
  const { sector, names: header } = await readHeader(ask, which);
  onPart(0.15);
  const info = await ask(
    buildRaceFrame(RACE_CMD.FOTA_GET_AE_INFO, new Uint8Array([0x01, 0xff])),
    { type: RACE_TYPE_INDICATION, timeoutMs: 3000 },
  );
  const reported = parseFotaAeInfo1562Payload(info);
  const state = await ask(
    buildRaceFrame(RACE_CMD.FOTA_QUERY_STATE, new Uint8Array([0x01, 0xff])),
    { type: RACE_TYPE_INDICATION, timeoutMs: 3000 },
  );
  const facts = {
    which,
    side: sideOf(header),
    header,
    reported: {
      company: reported?.companyName ?? null,
      module: reported?.moduleName ?? null,
    },
    updateArea: await askPartition(ask, 0),
    soundPartition: await askPartition(ask, 1),
    updateState: state.length >= 5 && state[0] === 0 ? state[3] | (state[4] << 8) : null,
    hashFits: (await hashFlash(ask, HEADER_START, SECTOR)) === (await sha256(sector)),
  };
  onPart(0.25);
  if ((await hashFlash(ask, SOUND_START, image.bytes.length)) === image.sha256) {
    return { ...facts, found: "present", wrong: [] };
  }
  const wrong = await wrongSectors(ask, image, (part) => onPart(0.25 + 0.75 * part));
  const lists = await soundLists((at) => readFlash(ask, SOUND_START + at, PAGE));
  const found = !lists
    ? "missing"
    : image.lists.some((i) => wrong.includes(i))
      ? "other"
      : "damaged";
  return { ...facts, found, wrong };
}

async function wrongSectors(ask: Ask, image: SoundImage, onPart?: OnPart): Promise<number[]> {
  const wrong: number[] = [];
  for (let i = 0; i < image.sectors.length; i++) {
    const got = await hashFlash(ask, SOUND_START + i * SECTOR, SECTOR);
    if (got !== image.sectors[i].sha256) wrong.push(i);
    onPart?.((i + 1) / image.sectors.length);
  }
  return wrong;
}

async function inspectPair(
  pair: Record<Which, Ask>,
  image: SoundImage,
  onPart?: (which: Which, part: number) => void,
): Promise<SoundCheck> {
  const earbuds: EarbudSounds[] = [];
  for (const which of BOTH) {
    earbuds.push(await inspectEarbud(pair[which], which, image, (part) => onPart?.(which, part)));
  }
  // Left and right carry their side in flash. The same side twice means that one earbud answered
  // for both. That comes before every other reason: nothing is known about the second one then,
  // and nothing written to it could be checked.
  const oneForBoth = earbuds[0].side === earbuds[1].side;
  const refusal = oneForBoth
    ? new SoundRestoreError("sounds.refuse.sides", {}, `both ${earbuds[0].side}`)
    : (earbuds.map(whyNot).find((r) => r !== null) ?? null);
  return { earbuds, refusal, complete: !oneForBoth && earbuds.every((e) => e.found === "present") };
}

/**
 * Only for the S52 volunteers: chimes that their test version has damaged are not a set of
 * somebody else, once `src/s52test/damage.ts` has proven it. Everything else stays refused.
 */
export function withOurDamage(race: RaceClient, check: SoundCheck): SoundCheck {
  const { refusal } = check;
  const earbuds = check.earbuds.map((e) => (S52_TEST && isOurDamage(race, e) ? { ...e, found: "damaged" as const } : e));
  if (refusal?.text.key !== "sounds.refuse.other") return { ...check, earbuds };
  return { ...check, earbuds, refusal: earbuds.map(whyNot).find((r) => r !== null) ?? null };
}

export interface SoundOptions {
  signal?: AbortSignal;
  onProgress?: (p: FotaProgress) => void;
}

/** Read-only: which earbud lacks its sounds, and may Studio put them back? */
export async function checkSounds(
  race: RaceClient,
  image: Uint8Array,
  { signal, onProgress }: SoundOptions = {},
): Promise<SoundCheck> {
  const sounds = await openSoundImage(image);
  onProgress?.(progress("preflight", 1, say("sounds.checking")));
  return inspectPair(await openPair(race, signal), sounds, (which, part) =>
    onProgress?.({
      ...progress("preflight", Math.floor((BOTH.indexOf(which) + part) * 50), say("sounds.checking")),
      bud: which === "connected" ? 1 : 2,
    }),
  );
}

/** Read-only: what is in the sound area now, to save before a repair erases it. */
export async function copySoundArea(
  race: RaceClient,
  { signal, onProgress }: SoundOptions = {},
): Promise<{ side: "left" | "right"; bytes: Uint8Array }[]> {
  const pair = await openPair(race, signal);
  const total = (SOUND_END - SOUND_START) / PAGE;
  const copies: { side: "left" | "right"; bytes: Uint8Array }[] = [];
  let done = 0;
  for (const which of BOTH) {
    const { names } = await readHeader(pair[which], which);
    const bytes = await readFlash(pair[which], SOUND_START, SOUND_END - SOUND_START, () => {
      done++;
      if (done % 16 !== 0) return;
      const percent = Math.floor((done / (total * 2)) * 100);
      onProgress?.({
        ...progress("preflight", percent, say("sounds.saving", { percent })),
        bud: which === "connected" ? 1 : 2,
      });
    });
    copies.push({ side: sideOf(names), bytes });
  }
  if (copies[0].side === copies[1].side) {
    throw new SoundRestoreError("sounds.refuse.sides", {}, `both ${copies[0].side}`);
  }
  return copies;
}

const progress = (stage: FotaProgress["stage"], percent: number, said: Said): FotaProgress => ({
  stage,
  percent,
  ...said,
});

export type SoundBattery = Pick<
  BatterySnapshot,
  "batteryAgent" | "batteryPartner" | "batteryCharging"
>;

function requireReady({ batteryAgent, batteryPartner, batteryCharging }: SoundBattery): void {
  if (budsChargingInCase(batteryCharging)) throw new SoundRestoreError("sounds.err.inCase");
  if (batteryAgent === null || batteryPartner === null) {
    throw new SoundRestoreError("sounds.err.batteryUnknown");
  }
  const lowest = Math.min(batteryAgent, batteryPartner);
  if (!(lowest >= MIN_BATTERY)) {
    throw new SoundRestoreError("sounds.err.batteryLow", { lowest, needed: MIN_BATTERY });
  }
}

export interface SoundRestoreResult {
  /** Nothing was written: both earbuds had all their sounds already. */
  alreadyThere: boolean;
  /** What was found before anything was written. */
  before: SoundCheck;
}

/**
 * Write the missing sounds, one earbud after the other, and only the sectors that are not
 * right yet. That is also how a stopped or cut off repair goes on: start it again. Resolves
 * when both earbuds hold exactly the maker's sounds, by their own checksum over all of it.
 *
 * The firmware finds the sounds again at once, but one helper file next to them is only read
 * when the earbuds start, so have the owner put them in the case and take them out again. Not
 * with a RACE command: the two restarts this firmware offers (0x1C02 and 0x1C05) belong to an
 * update and change a setting for the first start after one.
 */
export async function restoreSounds(
  race: RaceClient,
  imageBytes: Uint8Array,
  battery: SoundBattery,
  { signal, onProgress }: SoundOptions = {},
): Promise<SoundRestoreResult> {
  const report = onProgress ?? (() => {});
  const image = await openSoundImage(imageBytes);
  requireReady(battery);
  report(progress("preflight", 1, say("sounds.checking")));
  const pair = await openPair(race, signal);
  // Always checked here again: the answer that led to this repair can be from another pair.
  let before = await inspectPair(pair, image);
  if (S52_TEST) before = withOurDamage(race, before);
  if (before.complete) return { alreadyThere: true, before };
  if (before.refusal) throw before.refusal;

  let todo = before.earbuds.map((e) => ({ which: e.which, wrong: e.wrong }));
  for (let round = 0; round < ROUNDS; round++) {
    const jobs = todo
      .filter((t) => t.wrong.length > 0)
      .map((t) => ({ ...t, sectors: sectorsToWrite(t.wrong) }));
    const total = jobs.reduce((n, j) => n + j.sectors.length, 0);
    let done = 0;
    for (const { which, wrong, sectors } of jobs) {
      const bud = which === "connected" ? 1 : 2;
      const doneBefore = done;
      await writeSounds(pair[which], image, sectors, !wrong.includes(0), () => {
        done++;
        const percent = 3 + Math.floor((done / total) * 94);
        report({
          ...progress("program", percent, say("sounds.writing", { bud })),
          bud,
          pagesWritten: (done - doneBefore) * (SECTOR / PAGE),
          pagesTotal: sectors.length * (SECTOR / PAGE),
        });
      });
    }
    report(progress("integrity-check", 98, say("sounds.comparing")));
    todo = [];
    for (const which of BOTH) {
      const whole = await hashFlash(pair[which], SOUND_START, image.bytes.length);
      // Earbuds that traded places halfway end up here with some sectors left to do.
      const wrong = whole === image.sha256 ? [] : await wrongSectors(pair[which], image);
      todo.push({ which, wrong });
    }
    if (todo.every((t) => t.wrong.length === 0)) {
      report(progress("complete", 100, say("sounds.done")));
      return { alreadyThere: false, before };
    }
  }
  throw new SoundRestoreError(
    "sounds.err.mismatch",
    {},
    todo.map((t) => `${t.which}: ${t.wrong.map((i) => hex(SOUND_START + i * SECTOR)).join(" ")}`).join("; "),
  );
}

/** What to write, in order. The first sector comes last, also when it was right before. */
const sectorsToWrite = (wrong: readonly number[]) => [...wrong.filter((i) => i !== 0), 0];

async function writeSounds(
  ask: Ask,
  image: SoundImage,
  sectors: readonly number[],
  mayPlay: boolean,
  onSector: () => void,
): Promise<void> {
  // What the maker's app and every update send first.
  const start = await ask(buildRaceFrame(RACE_CMD.FOTA_START, new Uint8Array([0x01, 0xff])), {
    type: RACE_TYPE_INDICATION,
    timeoutMs: 5000,
  });
  if (!isDone(start[0])) throw refused("start", 0, start[0]);

  // From here until the last write the earbud finds no sounds, instead of half of them.
  await eraseSector(ask, 0);
  // One that is playing right now is read from flash as it plays: let it end.
  if (mayPlay) await wait(SOUND_ENDS_MS);
  for (const i of sectors) {
    // The first sector makes the sounds findable, so everything behind it has to be right. It
    // is not when the earbuds traded places: leave this one silent, the next round fixes it.
    const ready =
      i !== 0 ||
      (await hashFlash(ask, SOUND_START + SECTOR, image.bytes.length - SECTOR)) === image.restSha256;
    if (ready) await writeSector(ask, image, i);
    onSector();
  }
}

/** 0 is "done"; 0xD0 and 0xD1 are "done, but go easy on me, sound is playing". */
const isDone = (status: number) => status === 0 || status === 0xd0 || status === 0xd1;
const NOT_STORED = 3;
const ARRIVED_BROKEN = 4;

async function eraseSector(ask: Ask, index: number): Promise<void> {
  const addr = SOUND_START + index * SECTOR;
  const reply = await ask(buildSoundAreaFrame({ erase: addr }), {
    type: RACE_TYPE_INDICATION,
    timeoutMs: 8000,
    match: (p) => p.length >= 8 && u32(p, 4) === addr,
  });
  if (!isDone(reply[0])) throw refused("erase", addr, reply[0]);
  if (reply[0] !== 0) await wait(SLOW_DOWN_MS);
}

/** Whether the page is stored. `false` means the sector has to be erased and written again. */
async function writePage(ask: Ask, addr: number, page: Uint8Array): Promise<boolean> {
  for (let attempt = 0; ; attempt++) {
    const reply = await ask(buildSoundAreaFrame({ write: addr, page }), {
      type: RACE_TYPE_RESPONSE,
      timeoutMs: 7000,
      match: (p) => p.length >= 7 && u32(p, 3) === addr,
    });
    if (isDone(reply[0])) {
      if (reply[0] !== 0) await wait(SLOW_DOWN_MS);
      return true;
    }
    if (reply[0] === NOT_STORED) return false;
    // Nothing was written then: the same page can go again.
    if (reply[0] === ARRIVED_BROKEN && attempt < SECTOR_TRIES) continue;
    throw refused("write", addr, reply[0]);
  }
}

/** Erase, write from the last page to the first, and compare. */
async function writeSector(ask: Ask, image: SoundImage, index: number): Promise<void> {
  const { bytes, sha256: want } = image.sectors[index];
  const start = SOUND_START + index * SECTOR;
  for (let attempt = 0; attempt < SECTOR_TRIES; attempt++) {
    await eraseSector(ask, index);
    let stored = true;
    for (let off = SECTOR - PAGE; stored && off >= 0; off -= PAGE) {
      const page = bytes.subarray(off, off + PAGE);
      if (!isBlank(page)) stored = await writePage(ask, start + off, page);
    }
    if (stored && (await hashFlash(ask, start, SECTOR)) === want) return;
  }
  throw new SoundRestoreError("sounds.err.mismatch", {}, hex(start));
}
