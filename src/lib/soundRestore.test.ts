import { createHash } from "node:crypto";
import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { checkFotaProjectMatch } from "./fota";
import { RACE_CMD, RaceClient } from "./race";
import {
  S52_SOUND_IMAGE,
  SOUND_END,
  SOUND_START,
  type SoundBattery,
  type SoundOptions,
  SoundRestoreError,
  buildSoundAreaFrame,
  checkSounds,
  copySoundArea,
  loadSoundImage,
  requireSoundImage,
  restoreSounds,
  soundCheckLines,
} from "./soundRestore";
import type { SimEvent, SimFault } from "./testing/budSimulator";
import { S52Buds, S52Link } from "./testing/soundSimulator";

const IMAGE = new Uint8Array(fs.readFileSync(`public/firmware/${S52_SOUND_IMAGE.file}`));
const CONNECTED_CHIME = 0x2018;
const BUDS = [0, 1] as const;
const BATTERY: SoundBattery = {
  batteryAgent: 80,
  batteryPartner: 70,
  batteryCharging: { left: false, right: false, case: null },
};
const { STORAGE_PARTITION_ERASE: ERASE, STORAGE_PAGE_PROGRAM: WRITE } = RACE_CMD;

const same = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(Buffer.from(b));
const area = (buds: S52Buds, bud: 0 | 1) => buds.flash[bud].subarray(SOUND_START, SOUND_END);
/** Everything but the sound area, as a checksum per earbud. */
const everythingElse = (buds: S52Buds) =>
  buds.flash.map((f) =>
    createHash("sha256").update(f.subarray(0, SOUND_START)).update(f.subarray(SOUND_END)).digest("hex"),
  );
const erases = (link: S52Link) => link.changes.filter((c) => c.to - c.from === 0x1000).length;

/** Earbuds as an update leaves them: working, and silent. */
function silentPair(from?: number) {
  const buds = new S52Buds(IMAGE);
  buds.update(from);
  return buds;
}

/** Fail the moment an earbud could play from a set of sounds that is not complete. */
function watchForHalfSounds(link: S52Link) {
  const hidden = [false, false];
  link.onChange = (bud) => {
    const findable = link.s52.findSound(bud, CONNECTED_CHIME) !== null;
    if (!findable) hidden[bud] = true;
    else if (hidden[bud] && !same(area(link.s52, bud), IMAGE)) {
      throw new Error("an incomplete set of sounds can be found");
    }
  };
}

/** Skip the waits: a simulated earbud answers at once or not at all. */
async function quickly<T>(action: Promise<T>): Promise<T> {
  let ended = false;
  const end = () => {
    ended = true;
  };
  action.then(end, end);
  while (!ended) await vi.advanceTimersToNextTimerAsync();
  return action;
}

const restore = (link: S52Link, options: SoundOptions = {}, battery = BATTERY) =>
  quickly(restoreSounds(new RaceClient(link), IMAGE, battery, options));
const check = (link: S52Link, options: SoundOptions = {}) =>
  quickly(checkSounds(new RaceClient(link), IMAGE, options));

/** The reason an action was refused, as the key of its text. */
async function reasonOf(action: Promise<unknown>): Promise<string> {
  const error = await action.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(SoundRestoreError);
  return (error as SoundRestoreError).text.key;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the only function that builds commands which change flash", () => {
  const page = new Uint8Array(256).fill(0xa5);
  const erase = (addr: unknown) => () => buildSoundAreaFrame({ erase: addr as number });
  const write = (addr: unknown, bytes: unknown = page) => () =>
    buildSoundAreaFrame({ write: addr as number, page: bytes as Uint8Array });

  it("builds the bytes the S52 firmware reads", () => {
    const e = buildSoundAreaFrame({ erase: 0x138000 });
    expect([...e]).toEqual([5, 0x5a, 13, 0, 4, 4, 1, 0xff, 0, 0, 0x80, 0x13, 0, 0, 0x10, 0, 0]);
    const w = buildSoundAreaFrame({ write: 0x198f00, page });
    expect([...w.subarray(0, 8)]).toEqual([5, 0x5a, 0x09, 0x01, 2, 4, 0, 1]);
    expect([...w.subarray(9, 13)]).toEqual([0, 0x8f, 0x19, 0]);
    expect(w.length).toBe(13 + 256);
  });

  it("accepts every sector and page of the area and nothing right next to it", () => {
    for (let a = SOUND_START; a < SOUND_END; a += 0x1000) expect(erase(a)).not.toThrow();
    for (let a = SOUND_START; a < SOUND_END; a += 0x100) expect(write(a)).not.toThrow();
    for (const a of [SOUND_START - 0x1000, SOUND_END, SOUND_END + 0x1000]) {
      expect(erase(a)).toThrow(/outside the sound area/);
    }
    for (const a of [SOUND_START - 0x100, SOUND_END, SOUND_END + 0x100]) {
      expect(write(a)).toThrow(/outside the sound area/);
    }
  });

  it.each([
    ["start-up program", 0x000000],
    ["stored settings", 0x009000],
    ["memory map", 0x00e000],
    ["firmware", 0x00f000],
    ["sound settings", 0x12e000],
    ["update notes", 0x1ff000],
    ["the same area under its firmware address", 0x08138000],
    ["the same area under its cached address", 0x28138000],
    ["wraps around to the start of the area", 0x100000000 + SOUND_START],
    ["wraps around to the memory map", 0x100000000 + 0xe000],
    ["negative", -SOUND_START],
    ["not on a sector or page", SOUND_START + 1],
    ["a fraction", SOUND_START + 0.5],
    ["not a number", Number.NaN],
    ["infinite", Number.POSITIVE_INFINITY],
    ["missing", undefined],
    ["null", null],
    ["text", "1277952"],
    ["a big integer", BigInt(SOUND_START)],
    ["an object that says it is a good address", { valueOf: (): number => SOUND_START }],
    ["a list", [SOUND_START]],
  ])("refuses an address that is wrong: %s", (_name, addr) => {
    expect(erase(addr)).toThrow();
    expect(write(addr)).toThrow();
  });

  it("refuses a page of the wrong size or kind", () => {
    for (const bytes of [new Uint8Array(255), new Uint8Array(257), new Uint8Array(0), "x".repeat(256), Array(256).fill(0), undefined]) {
      expect(write(SOUND_START, bytes ?? null)).toThrow(/full page/);
    }
    expect(erase(SOUND_START + 0x100)).toThrow(/outside the sound area/);
  });
});

describe("the sound file", () => {
  it("is exactly the maker's, and a changed or cut file is refused", async () => {
    expect(IMAGE.length).toBe(SOUND_END - SOUND_START);
    await expect(requireSoundImage(IMAGE)).resolves.toBeUndefined();
    const changed = IMAGE.slice();
    changed[0x5000] ^= 1;
    expect(await reasonOf(requireSoundImage(changed))).toBe("sounds.err.file");
    expect(await reasonOf(requireSoundImage(IMAGE.subarray(0, 0x60000)))).toBe("sounds.err.file");
  });

  it("is never written when it is not the maker's", async () => {
    const link = new S52Link(silentPair());
    const changed = IMAGE.slice();
    changed[0] ^= 1;
    expect(await reasonOf(restoreSounds(new RaceClient(link), changed, BATTERY))).toBe("sounds.err.file");
    expect(link.log).toEqual([]);
  });

  it("is checked after the download", async () => {
    const answer = (body: Uint8Array | null, status = 200) =>
      vi.stubGlobal("fetch", async () => new Response(body as BodyInit | null, { status }));
    answer(IMAGE);
    expect(same(await loadSoundImage(), IMAGE)).toBe(true);
    answer(new TextEncoder().encode("<!doctype html>"));
    expect(await reasonOf(loadSoundImage())).toBe("sounds.err.file");
    answer(null, 404);
    expect(await reasonOf(loadSoundImage())).toBe("sounds.err.download");
  });
});

describe("checking the sounds, without writing", () => {
  it("says so when both earbuds have them, and a repair then writes nothing", async () => {
    const link = new S52Link(new S52Buds(IMAGE));
    const result = await check(link);
    expect(result).toMatchObject({ complete: true, refusal: null });
    expect(result.earbuds.map((e) => [e.side, e.found])).toEqual([["left", "present"], ["right", "present"]]);
    expect(await restore(link)).toMatchObject({ alreadyThere: true });
    expect(link.changes).toEqual([]);
    expect(link.count(RACE_CMD.FOTA_START)).toBe(0);
  });

  it.each(["0x138000", "0x13a000", "0x13c000"])("finds them missing after an update parked at %s", async (from) => {
    const link = new S52Link(silentPair(Number(from)));
    const result = await check(link);
    expect(result).toMatchObject({ complete: false, refusal: null });
    expect(result.earbuds.map((e) => e.found)).toEqual(["missing", "missing"]);
    expect(link.changes).toEqual([]);
  });

  it("says how far it is, on each earbud", async () => {
    const seen: { bud?: number; percent: number }[] = [];
    await check(new S52Link(silentPair()), { onProgress: ({ bud, percent }) => seen.push({ bud, percent }) });
    const percents = seen.map((p) => p.percent);
    expect(percents).toEqual([...percents].sort((a, b) => a - b));
    expect(seen.filter((p) => p.bud === 1).at(-1)?.percent).toBe(50);
    expect(seen.filter((p) => p.bud === 2).at(-1)?.percent).toBe(100);
    // Never still for long: every tenth of the way shows.
    expect(new Set(percents.map((p) => Math.floor(p / 10))).size).toBe(11);
  });

  it("stops when it is told to", async () => {
    const stop = new AbortController();
    const link = new S52Link(silentPair());
    const stopped = check(link, {
      signal: stop.signal,
      onProgress: ({ percent }) => percent > 40 && stop.abort(),
    });
    expect(await reasonOf(stopped)).toBe("sounds.err.stopped");
    // Without a look at the other earbud.
    expect(link.count(RACE_CMD.STORAGE_PARTITION_SHA256, 1)).toBe(0);
  });

  it("tells a damaged set of its own sounds from somebody else's", async () => {
    const buds = new S52Buds(IMAGE);
    buds.flash[0].fill(0xff, 0x150000, 0x151000);
    expect((await check(new S52Link(buds))).earbuds[0]).toMatchObject({
      found: "damaged",
      wrong: [0x18],
    });
    // Another sound in the list: a set of its own.
    buds.flash[0][0x142000 + 16] ^= 0x40;
    const link = new S52Link(buds);
    const result = await check(link);
    expect(result.earbuds[0].found).toBe("other");
    expect(result.refusal?.text.key).toBe("sounds.refuse.other");
    expect(await reasonOf(restore(link))).toBe("sounds.refuse.other");
    expect(link.changes).toEqual([]);
  });

  it("finds nothing open when the maker's app has put the sounds back", async () => {
    const buds = new S52Buds(IMAGE);
    BUDS.forEach((bud) => buds.note(bud, 0x0311, 0x0101, 0x0322));
    const link = new S52Link(buds);
    expect(await check(link)).toMatchObject({ complete: true, refusal: null });
    expect(await restore(link)).toMatchObject({ alreadyThere: true });
    expect(link.changes).toEqual([]);
  });

  it("repairs one earbud next to one on which the maker's app was done", async () => {
    const buds = silentPair();
    buds.flash[0].set(IMAGE, 0x138000);
    buds.note(0, 0x0311, 0x0101, 0x0322);
    const link = new S52Link(buds);
    expect(await restore(link)).toMatchObject({ alreadyThere: false });
    expect(same(area(buds, 1), IMAGE)).toBe(true);
    expect(link.changes.every(({ bud }) => bud === 1)).toBe(true);
  });

  it("puts everything support needs into the report, and nothing about the owner", async () => {
    const buds = silentPair();
    buds.note(1, 0x0311);
    buds.flash[1].fill(0xff, 0x1ff102, 0x1ff104);
    const lines = soundCheckLines(await check(new S52Link(buds)));
    expect(lines).toEqual([
      "left (connected): S52_cc pro AB1562F_L 130.6.52.128, update state 0x0101, update area 0x13a000+0x0c5000 storage 0, sound area 0x138000+0x0b9000 storage 0, sounds missing, 93 of 97 sectors differ",
      "right (other): S52_cc pro AB1562F_R 130.6.52.128, update state 0x0311, update area 0x13a000+0x0c5000 storage 0, sound area 0x138000+0x0b9000 storage 0, sounds missing, 93 of 97 sectors differ",
      // The name of the reason. Its text speaks of writing, and nobody asked for that here.
      "refused: sounds.refuse.update (other: state 0x0311)",
    ]);
  });

  it("saves what is in the area now, for each side", async () => {
    const buds = silentPair();
    buds.connected = 1;
    const link = new S52Link(buds, {
      fault: ({ cmd, n }) => (cmd === RACE_CMD.STORAGE_PAGE_READ && n % 700 === 5 ? "no-reply" : undefined),
    });
    const seen: number[] = [];
    const copies = await quickly(
      copySoundArea(new RaceClient(link), { onProgress: (p) => seen.push(p.percent) }),
    );
    expect(copies.map((c) => c.side)).toEqual(["right", "left"]);
    expect(same(copies[0].bytes, area(buds, 1))).toBe(true);
    expect(same(copies[1].bytes, area(buds, 0))).toBe(true);
    expect(seen.at(-1)).toBe(100);
    expect(link.changes).toEqual([]);
  });
});

describe("earbuds that must not be written to", () => {
  type Change = (buds: S52Buds) => void;
  /** One earbud answers for both. */
  const sameSide: Change = (b) => b.flash[1].set([0x4c], 0xe825);
  const cases: [string, string, Change][] = [
    ["another project", "sounds.refuse.model", (b) => b.flash[1].set([0x20], 0xe802)],
    ["an earbud without the two names", "sounds.refuse.model", (b) => b.flash[1].fill(0, 0xe809, 0xe831)],
    ["another version", "sounds.refuse.model", (b) => b.flash[0].set([31], 0xe800)],
    ["another company text", "sounds.refuse.model", (b) => b.flash[1].set([0x54], 0xe809)],
    ["another chip", "sounds.refuse.model", (b) => b.flash[1].set([0x33], 0xe822)],
    ["sounds somewhere else", "sounds.refuse.layout", (b) => b.flash[1].set([0x14], 0xe01b)],
    ["settings somewhere else", "sounds.refuse.layout", (b) => b.flash[0].set([0x13], 0xe02d)],
    ["firmware that runs into the settings", "sounds.refuse.layout", (b) => b.flash[0].set([0x12], 0xe015)],
    ["a blank memory map", "sounds.refuse.model", (b) => b.flash[1].fill(0xff, 0xe000, 0xf000)],
    ["an update that waits", "sounds.refuse.update", (b) => b.note(1, 0x0311, 0x0101, 0x0311)],
    ["an update that failed", "sounds.refuse.update", (b) => b.note(0, 0x0311, 0x0102)],
    ["sounds that were put back and are gone all the same", "sounds.refuse.update", (b) => b.note(1, 0x0311, 0x0101, 0x0322)],
    ["the same side twice", "sounds.refuse.sides", sameSide],
    ["the same side twice with an update that waits", "sounds.refuse.sides", (b) => {
      sameSide(b);
      b.flash.forEach((_, i) => b.note(i as 0 | 1, 0x0311, 0x0101, 0x0311));
    }],
    ["the same side twice with a set of its own", "sounds.refuse.sides", (b) => {
      sameSide(b);
      b.flash.forEach((flash) => {
        flash.set(IMAGE, 0x138000);
        flash[0x142000 + 16] ^= 0x40;
      });
    }],
    ["the same side twice with all sounds", "sounds.refuse.sides", (b) => {
      sameSide(b);
      b.flash.forEach((flash) => flash.set(IMAGE, 0x138000));
    }],
  ];
  it.each(cases)("refuses %s", async (_name, reason, change) => {
    const buds = silentPair();
    change(buds);
    const link = new S52Link(buds);
    const refusal = check(link).then(async (c) => {
      throw c.refusal;
    });
    expect(await reasonOf(refusal)).toBe(reason);
    expect(await reasonOf(restore(link))).toBe(reason);
    expect(link.changes).toEqual([]);
    expect(link.count(RACE_CMD.FOTA_START)).toBe(0);
  });

  /** Earbuds whose flash is fine, but that answer something else to one command. */
  class Differs extends S52Link {
    constructor(
      buds: S52Buds,
      readonly change: (cmd: number, asked: Uint8Array, reply: Uint8Array) => void,
    ) {
      super(buds);
    }
    protected override answer(...args: Parameters<S52Link["answer"]>) {
      const r = super.answer(...args);
      if (r) this.change(args[1], args[2], r.p);
      return r;
    }
  }
  it.each<[string, string, (cmd: number, asked: Uint8Array, reply: Uint8Array) => void]>([
    ["a bigger flash", "sounds.refuse.layout", (cmd, asked, r) => {
      if (cmd === RACE_CMD.FOTA_PARTITION_INFO && asked[2] === 0) r[11] = 0x2c;
    }],
    ["sounds on a second flash chip", "sounds.refuse.layout", (cmd, asked, r) => {
      if (cmd === RACE_CMD.FOTA_PARTITION_INFO && asked[2] === 1) r[4] = 1;
    }],
    ["no answer about the sound area", "sounds.refuse.layout", (cmd, asked, r) => {
      if (cmd === RACE_CMD.FOTA_PARTITION_INFO && asked[2] === 1) r[0] = 8;
    }],
    ["a checksum that is not of its flash", "sounds.refuse.layout", (cmd, _asked, r) => {
      if (cmd === RACE_CMD.STORAGE_PARTITION_SHA256) r[20] ^= 1;
    }],
    ["running firmware that calls itself something else", "sounds.refuse.model", (cmd, _asked, r) => {
      if (cmd === RACE_CMD.FOTA_GET_AE_INFO) r[13] = 0x35;
    }],
    ["no answer about updates", "sounds.refuse.update", (cmd, _asked, r) => {
      if (cmd === RACE_CMD.FOTA_QUERY_STATE) r[0] = 4;
    }],
  ])("refuses %s", async (_name, reason, change) => {
    const link = new Differs(silentPair(), change);
    expect(await reasonOf(restore(link))).toBe(reason);
    expect(link.changes).toEqual([]);
  });

  it("checks battery, case and the other earbud first", async () => {
    const link = new S52Link(silentPair());
    const withBattery = (b: Partial<SoundBattery>) => reasonOf(restore(link, {}, { ...BATTERY, ...b }));
    expect(await withBattery({ batteryPartner: 19 })).toBe("sounds.err.batteryLow");
    expect(await withBattery({ batteryAgent: Number.NaN })).toBe("sounds.err.batteryLow");
    expect(await withBattery({ batteryAgent: null })).toBe("sounds.err.batteryUnknown");
    expect(await withBattery({ batteryCharging: { left: null, right: true, case: null } })).toBe("sounds.err.inCase");
    expect(link.log).toEqual([]);
    const alone = new S52Link(silentPair(), { partnerAway: () => "gone" });
    expect(await reasonOf(restore(alone))).toBe("sounds.err.needBoth");
    expect(alone.changes).toEqual([]);
  });

  it("still refuses updates for this model", () => {
    const update = ["V130.6.52.128", "S52_cc pro_AB1562F_V130.6.52.128_left_FotaPackage.bin", "S52_cc pro"] as const;
    expect(checkFotaProjectMatch("130.6.52.29", ...update).ok).toBe(false);
  });
});

describe("putting the sounds back", () => {
  it("makes both earbuds find their chime again and leaves the rest alone", async () => {
    const buds = silentPair();
    const before = everythingElse(buds);
    const link = new S52Link(buds);
    watchForHalfSounds(link);
    const seen: number[] = [];
    const units = new Set<string>();
    const result = await restore(link, {
      onProgress: (p) => {
        seen.push(p.percent);
        if (p.pagesWritten === p.pagesTotal) units.add(`${p.bud}: ${p.pagesTotal}`);
      },
    });
    // 94 of 97 sectors: the update left the first ones as they were, and the first is always redone.
    expect([...units].filter((u) => !u.startsWith("undefined"))).toEqual(["1: 1504", "2: 1504"]);

    expect(result.alreadyThere).toBe(false);
    for (const bud of BUDS) {
      expect(same(area(buds, bud), IMAGE)).toBe(true);
      expect(buds.findSound(bud, CONNECTED_CHIME)).not.toBeNull();
    }
    expect(everythingElse(buds)).toEqual(before);
    expect(link.changes.every((c) => c.from >= SOUND_START && c.to <= SOUND_END)).toBe(true);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(seen.at(-1)).toBe(100);
    // One earbud after the other, and the very last write makes the sounds findable.
    const order = link.changes.map((c) => c.bud);
    expect(order).toEqual([...order].sort());
    expect(link.changes.at(-1)).toMatchObject({ from: SOUND_START, to: SOUND_START + 256 });
    // Nothing that installs, restarts or leaves a note about an update.
    const sent = new Set(link.log.map((e) => e.cmd));
    expect([...sent].filter((c) => c >> 8 === 0x1c).sort()).toEqual([
      RACE_CMD.FOTA_PARTITION_INFO, RACE_CMD.FOTA_QUERY_STATE, RACE_CMD.FOTA_START, RACE_CMD.FOTA_GET_AE_INFO,
    ]);
    expect(sent.has(RACE_CMD.NVKEY_WRITE)).toBe(false);
  });

  it("repairs only the earbud and the sectors that need it", async () => {
    const buds = new S52Buds(IMAGE);
    buds.flash[1].fill(0x00, 0x150000, 0x150100);
    const link = new S52Link(buds);
    watchForHalfSounds(link);
    await restore(link);
    expect(same(area(buds, 1), IMAGE)).toBe(true);
    expect(new Set(link.changes.map((c) => c.bud))).toEqual(new Set([1]));
    // First sector out, the damaged one, first sector back in.
    expect(erases(link)).toBe(3);
  });

  const faults: [string, (e: SimEvent) => SimFault][] = [
    ["answers that get lost", ({ n }) => (n % 97 === 3 ? "no-reply" : undefined)],
    ["erases that are answered but not done", ({ cmd, n }) => (cmd === ERASE && n % 23 === 4 ? "lost" : undefined)],
    ["pages that are answered but not stored", ({ cmd, n }) => (cmd === WRITE && n % 401 === 7 ? "lost" : undefined)],
  ];
  it.each(faults)("gets there with %s", async (_name, fault) => {
    const buds = silentPair();
    const before = everythingElse(buds);
    const link = new S52Link(buds, { fault });
    watchForHalfSounds(link);
    await restore(link);
    for (const bud of BUDS) expect(same(area(buds, bud), IMAGE)).toBe(true);
    expect(everythingElse(buds)).toEqual(before);
  });

  it("goes on when the earbuds ask it to slow down or a page arrives broken", async () => {
    const buds = silentPair();
    const link = new S52Link(buds);
    let n = 0;
    link.refuse = (cmd) => {
      n++;
      if (cmd === ERASE) return n % 5 === 0 ? 0xd0 : undefined;
      return n % 50 === 0 ? 0xd1 : n % 333 === 0 ? 4 : undefined;
    };
    await restore(link);
    for (const bud of BUDS) expect(same(area(buds, bud), IMAGE)).toBe(true);
  });

  it("stops at an error it does not know, and gives up on a sector that will not hold", async () => {
    const locked = new S52Link(silentPair());
    locked.refuse = (cmd) => (cmd === ERASE ? 0x0c : undefined);
    expect(await reasonOf(restore(locked))).toBe("sounds.err.refused");
    expect(locked.changes).toEqual([]);

    const worn = new S52Link(silentPair());
    worn.refuse = (cmd, addr) => (cmd === WRITE && addr === 0x140000 ? 3 : undefined);
    expect(await reasonOf(restore(worn))).toBe("sounds.err.mismatch");
    // Never made findable.
    expect(worn.s52.findSound(0, CONNECTED_CHIME)).toBeNull();
  });

  it("continues after a stop with only what is missing", async () => {
    const buds = silentPair();
    const stop = new AbortController();
    const first = new S52Link(buds);
    first.onChange = () => {
      if (erases(first) === 50) stop.abort();
    };
    expect(await reasonOf(restore(first, { signal: stop.signal }))).toBe("sounds.err.stopped");
    expect(buds.findSound(0, CONNECTED_CHIME)).toBeNull();

    const second = new S52Link(buds);
    watchForHalfSounds(second);
    await restore(second);
    for (const bud of BUDS) expect(same(area(buds, bud), IMAGE)).toBe(true);
    expect(erases(first) + erases(second)).toBeLessThan(2 * 97 + 8);
  });

  it.each([1, 2, 30, 700, 1549, 1552, 1560, 2400])(
    "is finished by the next try when the link drops at change %i",
    async (at) => {
      const buds = silentPair();
      const before = everythingElse(buds);
      const first: S52Link = new S52Link(buds, {
        fault: ({ cmd }): SimFault =>
          (cmd === ERASE || cmd === WRITE) && first.changes.length === at - 1 ? "drop" : undefined,
      });
      watchForHalfSounds(first);
      expect(await reasonOf(restore(first))).toBe("sounds.err.linkDropped");

      // After a reconnect the other earbud can be the connected one.
      buds.connected = 1;
      const second = new S52Link(buds);
      watchForHalfSounds(second);
      await restore(second);
      for (const bud of BUDS) expect(same(area(buds, bud), IMAGE)).toBe(true);
      expect(everythingElse(buds)).toEqual(before);
    },
  );

  it.each([10, 400, 1555, 1700, 3000])("survives earbuds that trade places at change %i", async (at) => {
    const buds = silentPair();
    const before = everythingElse(buds);
    const link = new S52Link(buds);
    link.onChange = () => {
      if (link.changes.length === at) buds.connected = 1;
    };
    await restore(link);
    for (const bud of BUDS) expect(same(area(buds, bud), IMAGE)).toBe(true);
    expect(everythingElse(buds)).toEqual(before);
  });

  it("waits for the other earbud when it is away for a moment, and says so when it stays away", async () => {
    let away = 0;
    const back: S52Link = new S52Link(silentPair(), {
      partnerAway: (cmd) =>
        cmd === RACE_CMD.RELAY_PASS_TO_DST && back.changes.length > 2000 && away++ < 3 ? "refused" : undefined,
    });
    await restore(back);
    expect(away).toBeGreaterThan(3);

    const gone: S52Link = new S52Link(silentPair(), {
      partnerAway: () => (gone.changes.length > 2000 ? "gone" : undefined),
    });
    expect(await reasonOf(restore(gone))).toBe("sounds.err.otherSilent");
    // The first earbud was done by then.
    expect(same(area(gone.s52, 0), IMAGE)).toBe(true);
  });
});
