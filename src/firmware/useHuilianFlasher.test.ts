import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { HuilianDemoTransport } from "../lib/demo/huilian";
import { HuilianClient, crc16Ccitt } from "../lib/huilian";
import {
  HUILIAN_UP_HEADER_LENGTH,
  buildDemoHuilianUpPackage,
  parseHuilianUpPackage,
  type HuilianOtaOptions,
  type HuilianUpPackageInfo,
} from "../lib/huilianFota";
import { textKey } from "../lib/say";
import type { Session } from "../session";
import { mountHook } from "../testing/mountHook";
import { clearRun, currentRun, stopRun } from "./run";
import { parseNotes, replaceNote } from "./secondEarbud";
import { useHuilianFlasher } from "./useHuilianFlasher";

const studio = vi.hoisted(() => ({
  session: null as unknown,
  fotaLock: false,
  setFotaLock: (locked: boolean) => void (studio.fotaLock = locked),
  expectRestart: () => {},
  patchHlInfo: () => {},
}));
vi.mock("../session", () => ({ useSession: () => studio }));
// Real earbuds are given 42 seconds to answer. The simulated ones answer at once or not at all.
vi.mock("../lib/huilianFota", async (original) => {
  const real = await original<typeof import("../lib/huilianFota")>();
  return {
    ...real,
    flashHuilianOta: (client: HuilianClient, pkg: HuilianUpPackageInfo, options: HuilianOtaOptions) =>
      real.flashHuilianOta(client, pkg, { ...options, timeoutMs: 60, maxRetries: 1 }),
  };
});

// A whole update is over a hundred parts, and each simulated answer takes a timer tick.
vi.setConfig({ testTimeout: 30_000 });

const [ENTER, PREPARE, DATA, REBOOT] = [0x80, 0x81, 0x83, 0x04];
const [LEFT, RIGHT, BOTH, UNNAMED] = [0x11, 0x22, 0x33, 0];
const MODEL = "H2S Ultra";

let file: File;
let pkg: HuilianUpPackageInfo;
beforeAll(async () => {
  file = await buildDemoHuilianUpPackage({ version: 261212, firmwareKb: 3, productMode: MODEL });
  pkg = await parseHuilianUpPackage(new Uint8Array(await file.arrayBuffer()));
});

/** One earbud, with a tuning of its own. Writing it destroys the only place that is kept in. */
class Earbud extends HuilianDemoTransport {
  sent: number[] = [];
  /** `swallow`: the frame gets no answer. */
  on: (cmd: number) => "swallow" | void = () => {};
  /** It is on its way out and hears nothing more, also when Studio asks a second time. */
  restarting = false;
  readonly tuning: Uint8Array;

  constructor(side: number, seed: number) {
    super();
    this.otaSide = side;
    this.rebootDisconnects = true;
    this.tuning = this.customEqFlash.map((b, i) => (i % 5 === seed ? b ^ 0x2a : b));
    this.hold(this.tuning);
  }

  private hold(tuning: Uint8Array) {
    const { offset } = pkg.partitions.find((p) => p.tag === "OTAP")!;
    this.setDemoFlashBytes(0x7000, tuning);
    this.setDemoPartitionTable({
      version: 261118,
      partitions: [
        { tag: "FIRM", offset: 0x4000, length: 0x2000, crc: 0 },
        { tag: "EQ2P", offset: 0x7000, length: tuning.length, crc: crc16Ccitt(0xffff, tuning) },
        { tag: "OTAP", offset, length: 0x100, crc: 0 },
      ],
    });
  }

  override async write(data: Uint8Array): Promise<void> {
    if (data[0] === 0x55) {
      this.sent.push(data[2]);
      if (this.on(data[2]) === "swallow" || this.restarting) return;
      if (data[2] === DATA) this.setDemoFlashBytes(0x7000, new Uint8Array(64).fill(0xff));
      if (data[2] === REBOOT) {
        this.restarting = true;
        this.hold(this.received()!);
      }
    }
    return super.write(data);
  }

  /** The tuning that came with the update. */
  private received(): Uint8Array | null {
    const { offset } = pkg.partitions.find((p) => p.tag === "EQ2P")!;
    const at = (i: number) => this.otaWrittenChunks.find((c) => c.offset <= i && i < c.offset + c.data.length);
    if (!at(offset)) return null;
    return this.tuning.map((_, i) => at(offset + i)!.data[offset + i - at(offset + i)!.offset]);
  }

  /** Whose tuning the update put on it. */
  get written(): "own" | "file" | "other" | null {
    const got = this.received();
    if (!got) return null;
    const { offset } = pkg.partitions.find((p) => p.tag === "EQ2P")!;
    const is = (what: Uint8Array) => got.every((b, i) => b === what[i]);
    return is(this.tuning) ? "own" : is(pkg.rawBytes.subarray(HUILIAN_UP_HEADER_LENGTH + offset)) ? "file" : "other";
  }
}

/** As after an erase: what is where the tuning was no longer matches its checksum. */
const erased = (earbud: Earbud) => {
  earbud.setDemoFlashBytes(0x7000, new Uint8Array(64).fill(0xff));
  return earbud;
};

const enc = (text: string) => new TextEncoder().encode(`${text}\0`);
let nextId = 1;
let hook: ReturnType<typeof mountHook<ReturnType<typeof useHuilianFlasher>>>;

/** A new connection. An earbud that was there before still holds what was done to it. */
async function connect(earbud: Earbud, state: Record<number, number[]> = {}): Promise<Earbud> {
  Object.assign(earbud, { _connected: true, restarting: false, sent: [], on: () => {} });
  earbud.setState(0x03, enc("SL6801"));
  earbud.setState(0x04, enc(MODEL));
  for (const [cmd, bytes] of Object.entries(state)) earbud.setState(Number(cmd), Uint8Array.from(bytes));
  const hl = new HuilianClient(earbud);
  const read = await hl.handshakeAndRead();
  studio.session = { id: nextId++, kind: "webserial", chipset: "huilian", hl, ...read } as unknown as Session;
  hook ??= mountHook(useHuilianFlasher);
  await settle();
  await hook.during(() => hook.now.flasher.loadFiles([file]));
  await agree("risk");
  return earbud;
}

/** Until the page has read the state of the earbuds. */
async function settle(): Promise<void> {
  await hook.render();
  for (let tries = 0; tries < 200; tries++) {
    await hook.during(() => new Promise((done) => setTimeout(done, 20)));
    if (hook.now.answered && hook.now.liveTable && !hook.now.flasher.rechecking) return;
  }
  const { answered, liveTable, preflightError, flasher } = hook.now;
  throw new Error(`The page never got ready: ${JSON.stringify([answered, liveTable, preflightError, flasher.checks])}`);
}

const agree = (id: string) =>
  hook.during(() => hook.now.flasher.confirmations.find((c) => c.id === id)?.onChange(true));

async function install() {
  expect(hook.now.flasher.canInstall).toBe(true);
  await hook.during(() => hook.now.flasher.install());
  const { phase, failure, result } = currentRun()!;
  // The restart ends the connection a moment later.
  const { transport } = (studio.session as { hl: HuilianClient }).hl;
  if (phase === "restarting") await vi.waitFor(() => expect(transport.connected).toBe(false));
  return { phase, ...failure, error: textKey(failure?.error), ...result };
}

/** Drops the connection in the middle of the writing. */
const cutOff = (earbud: Earbud) => {
  let parts = 0;
  earbud.on = (cmd) => {
    if (cmd !== DATA || ++parts !== 3) return;
    void earbud.close();
    return "swallow";
  };
};
const silentTo = (wanted: number) => (cmd: number) => (cmd === wanted ? ("swallow" as const) : undefined);
const check = (id: string) => hook.now.flasher.checks.find((c) => c.id === id)!;
const levels = (left: number, right: number) => ({ 0x09: [right, left, 78] });
const WAITS = { 0x11: [1] };
/** Another pair, or an earbud with an address of its own. */
const OTHER_ADDRESS = { 0x06: [0x4c, 0x77, 0x37, 1, 2, 3] };
const NO_ADDRESS = { 0x06: [0, 0, 0, 0, 0, 0] };
const UPDATE = "airreps.huilianUpdate";
const TUNING = "airreps.huilianTuning";

/** As if everything that the browser kept was from some time ago. */
function letPass(hours: number) {
  for (const key of [UPDATE, TUNING, "airreps.huilianAsked"]) {
    const kept = JSON.parse(window.localStorage.getItem(key) || "null");
    const older = (k: { at: number }) => ({ ...k, at: k.at - hours * 3600_000 });
    if (kept) window.localStorage.setItem(key, JSON.stringify(kept.map(older)));
  }
}

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  hook = undefined!;
  studio.fotaLock = false;
  clearRun();
});
afterEach(async () => {
  await hook?.unmount();
  vi.unstubAllGlobals();
});

describe("a second try after the left earbud was cut off", () => {
  const PARTLY = { aftermath: "partly-written", halfWritten: "left" };
  /** The left one is half-written, and the right one answers. */
  async function rightAnswers() {
    const left = await connect(new Earbud(LEFT, 1));
    cutOff(left);
    expect(await install()).toMatchObject({ ...PARTLY, error: "flash.hl.partway.left" });
    return connect(new Earbud(RIGHT, 2));
  }

  it("never calls the pair unchanged or sends both into the case", async () => {
    let right = await rightAnswers();
    right.on = silentTo(ENTER);
    expect(await install()).toMatchObject({ ...PARTLY, error: "flash.hl.partway.left" });

    right = await connect(right);
    right.otaStatusOverride[ENTER] = 5;
    expect(await install()).toMatchObject({ ...PARTLY, error: "flash.hl.partway.left" });

    right = await connect(right);
    right.otaStatusOverride[ENTER] = 3;
    expect(await install()).toMatchObject({ ...PARTLY, error: "flash.hl.otherDevice" });

    right = await connect(right);
    right.otaStatusOverride = {};
    right.on = (cmd) => void (cmd === ENTER && stopRun());
    expect(await install()).toMatchObject({ ...PARTLY, stopped: true });
    expect(right.sent).not.toContain(PREPARE);
    expect(hook.now.halfDone).toMatchObject({ done: null, cutOff: "left" });
  });

  it("still knows the left one after the right one was updated or cut off", async () => {
    const right = await rightAnswers();
    expect(await install()).toMatchObject({ phase: "restarting", nextSide: "left" });
    expect(hook.now.halfDone).toMatchObject({ done: "right", cutOff: "left" });

    // The finished one answers again. It may go into the case, the other one may not.
    await connect(right);
    expect(await install()).toMatchObject({ ...PARTLY, sameSide: "right" });

    await hook.during(() => hook.now.updateAgain());
    await settle();
    await agree("risk");
    cutOff(right);
    expect(await install()).toMatchObject({ halfWritten: "both", error: "flash.hl.partway.both" });
  });

  it("gives each earbud its own tuning back", async () => {
    const right = await rightAnswers();
    cutOff(right);
    await install();
    const again = await connect(right);
    expect(hook.now.cutOff).toBe("both");
    expect(hook.now.tuningLost).toBeNull();
    expect(await install()).toMatchObject({ nextSide: "left", tuningLost: false });
    expect(again.written).toBe("own");
  });
});

describe("the tuning of an earbud that was cut off", () => {
  it("is the one that was read before, also when nothing but the note is left", async () => {
    const left = await connect(new Earbud(LEFT, 1));
    cutOff(left);
    await install();
    await connect(left);
    expect(hook.now.tuningLost).toBeNull();
    expect(hook.now.flasher.confirmations.map((c) => c.id)).toEqual(["risk"]);
    expect(await install()).toMatchObject({ phase: "restarting", tuningLost: false, nextSide: "right" });
    expect(left.written).toBe("own");
    // It holds it again, so the next update reads it from there.
    expect(window.localStorage.getItem(TUNING)).toBe("[]");
  });

  it("is only called lost when nobody has it, and never replaced by that of the other earbud", async () => {
    // Cut off by something else: Studio never read this one.
    const left = await connect(erased(new Earbud(LEFT, 1)), WAITS);
    expect(hook.now).toMatchObject({ cutOff: "one", tuningLost: "interrupted" });
    expect(hook.now.flasher.canInstall).toBe(false);

    const right = await connect(new Earbud(RIGHT, 2));
    cutOff(right);
    await install();
    // There is a copy, but it is from the other one.
    await connect(left, WAITS);
    await hook.during(() => replaceNote(hook.now.halfDone, null));
    expect(hook.now).toMatchObject({ cutOff: "one", tuningLost: null });
    expect(await install()).toMatchObject({ aftermath: "partly-written", error: "fw.huilian.tuningLost" });
    expect(left.sent).toEqual([ENTER]);
    await settle();
    expect(hook.now.tuningLost).toBe("interrupted");
    await agree("tuning");
    expect(await install()).toMatchObject({ tuningLost: true });
    expect(left.written).toBe("file");
  });

  it("is found again by a new check after an update could not read it", async () => {
    const left = await connect(new Earbud(LEFT, 1), WAITS);
    expect(hook.now.tuningLost).toBeNull();
    erased(left);
    expect(await install()).toMatchObject({ error: "fw.huilian.tuningLost" });
    await settle();
    expect(hook.now.tuningLost).toBe("interrupted");

    left.setDemoFlashBytes(0x7000, left.tuning);
    await hook.during(() => void hook.now.flasher.recheck!());
    await settle();
    expect(hook.now.tuningLost).toBeNull();
    expect(await install()).toMatchObject({ phase: "restarting", tuningLost: false });
    expect(left.written).toBe("own");
  });

  it("is not mixed up with that of another pair of the same model", async () => {
    const left = await connect(new Earbud(LEFT, 1));
    cutOff(left);
    await install();
    const other = await connect(new Earbud(LEFT, 3), OTHER_ADDRESS);
    expect(await install()).toMatchObject({ phase: "restarting", nextSide: "right" });
    expect(other.written).toBe("own");

    // Both pairs are remembered. The left earbud of the first one is not the one that is done.
    await connect(new Earbud(RIGHT, 4), OTHER_ADDRESS);
    expect(hook.now).toMatchObject({ halfDone: { done: "left", cutOff: null }, cutOff: null });
    await connect(left);
    expect(hook.now).toMatchObject({ halfDone: { done: null, cutOff: "left" }, tuningLost: null });
    expect(await install()).toMatchObject({ phase: "restarting", tuningLost: false });
    expect(left.written).toBe("own");
  });

  it("of another pair is no replacement for one that cannot be read right now", async () => {
    const left = await connect(new Earbud(LEFT, 1));
    cutOff(left);
    await install();
    const other = new Earbud(LEFT, 3);
    other.setDemoFlashBytes(0x7000, Uint8Array.of(9, 9, 9));
    await connect(other, OTHER_ADDRESS);
    expect(await install()).toMatchObject({ phase: "failed", error: "flash.hl.eq.unreadable" });
    expect(other.sent).toEqual([ENTER]);
  });
});

describe("an earbud that Studio only told to wait for an update", () => {
  it("is not called cut off after the same one answered twice", async () => {
    const left = await connect(new Earbud(LEFT, 1));
    expect(await install()).toMatchObject({ nextSide: "right" });
    await connect(left);
    const again = await install();
    expect(again).toMatchObject({ sameSide: "left", aftermath: "update-mode" });
    expect(again.halfWritten).toBeUndefined();
    expect(left.sent).toEqual([ENTER]);

    await hook.during(() => hook.now.updateAgain());
    await settle();
    expect(hook.now).toMatchObject({ cutOff: null, tuningLost: null });
    expect(check("battery").title).toContain("50%");
    expect(await install()).toMatchObject({ phase: "restarting", tuningLost: false });
  });

  it("is not called cut off after an early Stop", async () => {
    const left = await connect(new Earbud(LEFT, 1));
    left.on = (cmd) => void (cmd === ENTER && stopRun());
    expect(await install()).toMatchObject({ stopped: true, aftermath: "update-mode" });
    await settle();
    expect(hook.now).toMatchObject({ cutOff: null, tuningLost: null, halfDone: null });
    left.on = () => {};
    expect(await install()).toMatchObject({ phase: "restarting", tuningLost: false });
    expect(left.written).toBe("own");
  });

  it("is not called cut off either after a new connection without the case", async () => {
    const left = await connect(new Earbud(LEFT, 1));
    expect(await install()).toMatchObject({ nextSide: "right" });
    await connect(left);
    expect(await install()).toMatchObject({ sameSide: "left" });

    await connect(left, levels(30, 30));
    expect(hook.now).toMatchObject({ cutOff: null, onlyAsked: true, tuningLost: null });
    expect(check("battery")).toMatchObject({ state: "failed", title: expect.stringContaining("50%") });
    expect(check("buds").keepOut).toBe(false);
    await connect(left, levels(90, 90));
    expect(await install()).toMatchObject({ sameSide: "left", aftermath: "update-mode" });
    expect(left.sent).toEqual([ENTER]);

    // A few seconds in the case.
    await connect(left, { 0x11: [0] });
    expect(hook.now.onlyAsked).toBe(false);
  });

  it("is still known after the other one was updated", async () => {
    const right = await connect(new Earbud(RIGHT, 2));
    expect(await install()).toMatchObject({ nextSide: "left" });
    await connect(right);
    expect(await install()).toMatchObject({ sameSide: "right", aftermath: "update-mode" });
    await connect(new Earbud(LEFT, 1));
    expect(hook.now).toMatchObject({ cutOff: null, onlyAsked: false });
    expect(await install()).toMatchObject({ phase: "restarting", tuningLost: false });
    expect(hook.now.halfDone).toBeNull();

    await connect(right);
    expect(hook.now).toMatchObject({ cutOff: null, onlyAsked: true, tuningLost: null });
    expect(await install()).toMatchObject({ phase: "restarting", tuningLost: false });
    expect(right.written).toBe("own");
    expect(hook.now.onlyAsked).toBe(false);
  });

  it.each([
    ["an early Stop", (cmd: number) => void (cmd === ENTER && stopRun())],
    ["a start command without an answer", silentTo(ENTER)],
  ])("is not called cut off after %s and a new connection", async (_, on) => {
    const left = await connect(new Earbud(LEFT, 1));
    left.on = on;
    await install();
    await connect(left, { ...WAITS, ...levels(30, 30) });
    expect(hook.now).toMatchObject({ cutOff: null, onlyAsked: true, tuningLost: null });
    expect(hook.now.flasher.canInstall).toBe(false);
    await connect(left, levels(90, 90));
    expect(await install()).toMatchObject({ phase: "restarting", tuningLost: false });
    expect(left.written).toBe("own");
    expect(hook.now.onlyAsked).toBe(false);
  });

  it("does not lose its tuning because the other one was cut off", async () => {
    const left = await connect(new Earbud(LEFT, 1));
    cutOff(left);
    await install();
    const right = await connect(new Earbud(RIGHT, 2));
    right.on = (cmd) => void (cmd === ENTER && stopRun());
    expect(await install()).toMatchObject({ stopped: true, halfWritten: "left" });
    await connect(right);
    expect(hook.now).toMatchObject({ cutOff: "left", onlyAsked: false, tuningLost: null });
    expect(await install()).toMatchObject({ phase: "restarting", nextSide: "left", tuningLost: false });
    expect(right.written).toBe("own");
  });

  it("counts as cut off again once something was written", async () => {
    const left = await connect(new Earbud(LEFT, 1));
    left.on = (cmd) => void (cmd === ENTER && stopRun());
    await install();
    await settle();
    left.on = (cmd) => void (cmd === DATA && stopRun());
    expect(await install()).toMatchObject({ aftermath: "partly-written", halfWritten: "left" });
    // Without the note as well.
    await hook.during(() => replaceNote(hook.now.halfDone, null));
    await settle();
    expect(hook.now.cutOff).toBe("one");
  });
});

describe("the battery", () => {
  it("may be lower to finish an update that was cut off", async () => {
    const left = await connect(new Earbud(LEFT, 1));
    cutOff(left);
    await install();
    await connect(left, levels(19, 51));
    expect(hook.now.flasher.canInstall).toBe(false);
    expect(check("battery")).toMatchObject({ state: "failed", detail: expect.stringContaining("may not start again") });
    expect(check("buds").keepOut).toBe(true);

    await connect(left, levels(48, 51));
    expect(check("battery")).toMatchObject({ state: "ok", title: expect.stringContaining("20%") });
    left.setState(0x09, Uint8Array.of(51, 15, 78));
    expect(await install()).toMatchObject({ error: "flash.hl.finishLow", halfWritten: "left" });
    left.setState(0x09, Uint8Array.of(51, 48, 78));
    await hook.during(() => hook.now.flasher.recheck!());
    await settle();
    expect(await install()).toMatchObject({ phase: "restarting", nextSide: "right" });
  });

  it("may not be lower for the other earbud", async () => {
    const left = await connect(new Earbud(LEFT, 1));
    cutOff(left);
    await install();
    const right = await connect(new Earbud(RIGHT, 2), levels(48, 51));
    expect(await install()).toMatchObject({ error: "flash.hl.otherLow.right", halfWritten: "left" });
    expect(right.sent).toEqual([ENTER]);

    clearRun();
    window.localStorage.setItem(UPDATE, "");
    await connect(new Earbud(RIGHT, 2), levels(48, 51));
    expect(hook.now.flasher.canInstall).toBe(false);
    expect(check("battery")).toMatchObject({ state: "failed", detail: expect.stringContaining("at least 50%") });
  });
});

describe("a copy of the tuning that may be from another earbud", () => {
  /** The left one is half-written, and this browser has no copy of its tuning. */
  async function leftWithoutCopy() {
    const left = await connect(erased(new Earbud(LEFT, 1)), WAITS);
    await agree("tuning");
    cutOff(left);
    expect(await install()).toMatchObject({ halfWritten: "left" });
    return left;
  }

  it.each([
    ["had too little battery", levels(45, 45), () => {}, "flash.hl.otherLow.right"],
    ["did not answer", {}, silentTo(ENTER), "flash.hl.partway.left"],
  ])("is not made of the right one, which %s", async (_, state, on, error) => {
    const left = await leftWithoutCopy();
    const right = await connect(new Earbud(RIGHT, 2), state);
    right.on = on;
    expect(await install()).toMatchObject({ error });

    await connect(left, WAITS);
    if (hook.now.tuningLost === null) {
      // Either of them can be the one that waits, until it says which one it is.
      expect(await install()).toMatchObject({ error: "fw.huilian.tuningLost", halfWritten: "left" });
      expect(left.sent).toEqual([ENTER]);
      await settle();
    }
    expect(hook.now.tuningLost).toBe("interrupted");
    expect(hook.now.flasher.canInstall).toBe(false);
    await agree("tuning");
    expect(await install()).toMatchObject({ phase: "restarting", tuningLost: true });
    expect(left.written).toBe("file");
  });

  it("is named, but not used, when the address does not fit", async () => {
    const left = await connect(new Earbud(LEFT, 1));
    cutOff(left);
    await install();
    // Another pair that waits for the rest of an update, started somewhere else.
    await connect(erased(new Earbud(LEFT, 3)), { ...WAITS, ...OTHER_ADDRESS });
    expect(hook.now.tuningLost).toBe("unsure");
    expect(hook.now.flasher.canInstall).toBe(false);
    await agree("tuning");
    expect(await install()).toMatchObject({ phase: "restarting", tuningLost: true, nextSide: "right" });

    // Finishing that one does not finish this one. Its own earbud, without an address: right afterwards that is enough.
    await connect(left, NO_ADDRESS);
    expect(hook.now.tuningLost).toBeNull();
    letPass(3);
    await connect(left);
    expect(hook.now).toMatchObject({ cutOff: "left", tuningLost: "unsure" });
  });
});

describe("a note that may be about another pair", () => {
  it("keeps warning, and lets a whole earbud wait for 50 %", async () => {
    const left = await connect(new Earbud(LEFT, 1));
    cutOff(left);
    await install();
    const other = await connect(new Earbud(LEFT, 3), { ...OTHER_ADDRESS, ...levels(25, 25) });
    expect(hook.now.cutOff).toBe("left");
    expect(check("battery")).toMatchObject({
      state: "failed",
      title: expect.stringContaining("50%"),
      detail: expect.stringContaining("does not seem to be the one"),
    });
    expect(hook.now.flasher.canInstall).toBe(false);

    await connect(other, levels(90, 90));
    expect(await install()).toMatchObject({ phase: "restarting", nextSide: "right" });
    const notes = parseNotes(window.localStorage.getItem(UPDATE));
    expect(notes).toMatchObject([{ done: "left", cutOff: null }, { done: null, cutOff: "left" }]);
  });

  it("does not let a whole earbud start lower because the note has no address", async () => {
    const left = await connect(new Earbud(LEFT, 1), NO_ADDRESS);
    cutOff(left);
    await install();
    const other = await connect(new Earbud(LEFT, 3), { ...OTHER_ADDRESS, ...levels(25, 90) });
    expect(hook.now.cutOff).toBe("left");
    expect(check("battery")).toMatchObject({ state: "failed", title: expect.stringContaining("50%") });

    await connect(other, levels(90, 90));
    expect(await install()).toMatchObject({ phase: "restarting", nextSide: "right" });
    expect(other.written).toBe("own");
    // The one that waits is recognized by that alone, and by what happened a moment ago.
    await connect(left, levels(25, 90));
    expect(check("battery")).toMatchObject({ state: "ok", title: expect.stringContaining("20%") });
    expect(await install()).toMatchObject({ phase: "restarting", tuningLost: false });
    expect(left.written).toBe("own");
  });

  it("still counts hours later, for an earbud with an address of its own", async () => {
    const left = await connect(new Earbud(LEFT, 1));
    cutOff(left);
    await install();
    letPass(3);
    const right = await connect(new Earbud(RIGHT, 2), OTHER_ADDRESS);
    right.on = silentTo(ENTER);
    expect(await install()).toMatchObject({
      aftermath: "partly-written",
      halfWritten: "left",
      error: "flash.hl.partway.left",
    });
    right.on = () => {};
    await connect(right);
    expect(await install()).toMatchObject({ phase: "restarting", nextSide: "left" });

    // The first one is recognized by its own address, and then both are done.
    await connect(left, levels(30, 30));
    expect(check("battery")).toMatchObject({ state: "ok", title: expect.stringContaining("20%") });
    const last = await install();
    expect(last).toMatchObject({ phase: "restarting", tuningLost: false });
    expect(last.nextSide).toBeUndefined();
    expect(left.written).toBe("own");
    expect(hook.now.halfDone).toBeNull();
  });
});

describe("two earbuds with an address each", () => {
  it("are one pair when one is done and the other one was cut off hours later", async () => {
    const left = await connect(new Earbud(LEFT, 1));
    expect(await install()).toMatchObject({ nextSide: "right" });
    letPass(3);
    const right = await connect(new Earbud(RIGHT, 2), OTHER_ADDRESS);
    cutOff(right);
    await install();
    letPass(3);
    await connect(left);
    expect(hook.now).toMatchObject({ cutOff: "right", halfDone: { done: "left", cutOff: null } });
    expect(check("battery").title).toContain("50%");
    left.on = silentTo(ENTER);
    const failed = { aftermath: "partly-written", halfWritten: "right" };
    expect(await install()).toMatchObject({ ...failed, error: "flash.hl.partway.right" });
    left.on = () => {};
    await connect(left);
    expect(await install()).toMatchObject({ ...failed, sameSide: "left" });
  });

  it("are one pair, also when the second one comes hours later", async () => {
    const left = await connect(new Earbud(LEFT, 1));
    expect(await install()).toMatchObject({ nextSide: "right" });
    letPass(3);
    const right = await connect(new Earbud(RIGHT, 2), OTHER_ADDRESS);
    expect(await install()).toMatchObject({ phase: "restarting", nextSide: "left" });
    // Nobody can tell that this was the same pair, so the left one is asked for once more.
    await connect(left);
    const last = await install();
    expect(last).toMatchObject({ phase: "restarting" });
    expect(last.nextSide).toBeUndefined();
    expect([left.written, right.written]).toEqual(["own", "own"]);
  });
});

describe("which earbud it was", () => {
  it("is not guessed when the earbuds do not say", async () => {
    const first = await connect(new Earbud(UNNAMED, 1));
    expect(await install()).toMatchObject({ nextSide: "other", tuningLost: false });
    expect(currentRun()!.progress.side).toBeUndefined();
    expect(hook.now.halfDone).toMatchObject({ done: "one", cutOff: null });
    const second = await connect(new Earbud(UNNAMED, 2));
    const both = await install();
    expect(both).toMatchObject({ phase: "restarting", tuningLost: false });
    expect(both.nextSide).toBeUndefined();
    expect([first.written, second.written]).toEqual(["own", "own"]);
    expect(hook.now.halfDone).toBeNull();
  });

  it("does not keep the one that was cut off from being finished", async () => {
    const one = new Earbud(UNNAMED, 1);
    one.silentCommands.add(0x11);
    await connect(one);
    cutOff(one);
    await install();
    await connect(one, levels(45, 45));
    expect(check("battery")).toMatchObject({ state: "ok", title: expect.stringContaining("20%") });
    expect(await install()).toMatchObject({ phase: "restarting", tuningLost: false });
    expect(one.written).toBe("own");
  });

  it("is the other one when it says that it does not wait", async () => {
    const one = await connect(new Earbud(UNNAMED, 1));
    cutOff(one);
    await install();
    const other = await connect(new Earbud(UNNAMED, 2), levels(45, 45));
    expect(check("battery")).toMatchObject({ state: "failed", title: expect.stringContaining("50%") });
    // The page can be older than what the earbuds say now.
    other.setState(0x09, Uint8Array.of(90, 90, 78));
    await hook.during(() => hook.now.flasher.recheck!());
    await settle();
    other.setState(0x09, Uint8Array.of(45, 45, 78));
    expect(await install()).toMatchObject({ error: "flash.hl.otherLow.connected", halfWritten: "one" });
    expect(other.sent).toEqual([]);
  });

  it("is noted when both were written at once", async () => {
    const both = await connect(new Earbud(BOTH, 1));
    cutOff(both);
    expect(await install()).toMatchObject({ halfWritten: "both", error: "flash.hl.partway.both" });
    expect(hook.now.halfDone).toMatchObject({ done: null, cutOff: "both" });
    await connect(both);
    const done = await install();
    expect(done).toMatchObject({ phase: "restarting", tuningLost: false });
    expect(done.nextSide).toBeUndefined();
    expect(hook.now.halfDone).toBeNull();
  });
});

describe("the restart at the end", () => {
  it("cannot be stopped any more: the update is written and checked", async () => {
    const left = await connect(new Earbud(LEFT, 1));
    const offered: boolean[] = [];
    left.on = (cmd) => {
      if (cmd !== REBOOT) return;
      offered.push(!currentRun()!.installing);
      stopRun();
      return "swallow";
    };
    expect(await install()).toMatchObject({
      stopped: false,
      aftermath: "unknown",
      error: "flash.hl.notRestarted.left",
    });
    expect(offered).toEqual([false, false]);
    expect(hook.now.halfDone).toMatchObject({ done: "left", cutOff: null });
    // It can still be in its updater, so the copy of its tuning stays.
    expect(JSON.parse(window.localStorage.getItem(TUNING)!)).toMatchObject([{ side: "left" }]);
  });

  it("keeps the copy of the tuning when the link closes without an answer to it", async () => {
    const left = await connect(new Earbud(LEFT, 1));
    left.on = (cmd) => {
      if (cmd !== REBOOT) return;
      void left.close();
      return "swallow";
    };
    expect(await install()).toMatchObject({ phase: "restarting", restartConfirmed: false });
    expect(JSON.parse(window.localStorage.getItem(TUNING)!)).toMatchObject([{ side: "left" }]);

    // It never restarted, and what it holds there is gone: the copy is what goes back.
    await connect(erased(left), WAITS);
    expect(hook.now.tuningLost).toBeNull();
    expect(await install()).toMatchObject({ phase: "restarting", tuningLost: false });
    expect(left.written).toBe("own");
    expect(window.localStorage.getItem(TUNING)).toBe("[]");
  });
});

describe("an earbud that is in its updater with nothing erased", () => {
  it("keeps its tuning without a copy, and nobody is asked to give it up", async () => {
    const left = await connect(new Earbud(LEFT, 1), WAITS);
    expect(hook.now).toMatchObject({ cutOff: "one", tuningLost: null });
    expect(hook.now.flasher.confirmations.map((c) => c.id)).toEqual(["risk"]);
    expect(await install()).toMatchObject({ phase: "restarting", tuningLost: false });
    expect(left.written).toBe("own");
  });

  it("is not called half-written when the link drops before anything is erased", async () => {
    const left = await connect(new Earbud(LEFT, 1));
    left.on = (cmd) => {
      if (cmd !== PREPARE) return;
      void left.close();
      return "swallow";
    };
    const failed = await install();
    expect(failed).toMatchObject({ aftermath: "nothing-written", error: "flash.linkDropped" });
    expect(failed.halfWritten).toBeUndefined();
    expect(parseNotes(window.localStorage.getItem(UPDATE))).toEqual([]);

    await connect(left, WAITS);
    expect(hook.now).toMatchObject({ cutOff: null, onlyAsked: true, tuningLost: null });
    expect(await install()).toMatchObject({ phase: "restarting", tuningLost: false });
    expect(left.written).toBe("own");
  });
});
