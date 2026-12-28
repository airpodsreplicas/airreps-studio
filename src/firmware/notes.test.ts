import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stableDeviceKey } from "../lib/deviceKey";
import type { HrOtaRecoverySnapshot } from "../lib/hrRecovery";
import { SETTINGS_BACKUP_FORMAT, backupSettingsFromCurrent, type SettingsBackupSnapshot } from "../lib/settingsBackup";
import { parseYfyCheckDevice, parseYfySettings, type YfySettings } from "../lib/yfy";
import type { Session } from "../session";
import { findInstall, installedOn, rememberFound, rememberInstall } from "./installs";
import { forgetTuning, keepTuning, keptTuning, spareTuning } from "./earbudTuning";
import {
  askedEarbud,
  findNote,
  forgetAsked,
  isOtherPair,
  maybeCutOff,
  matchOf,
  nextEarbud,
  notesFor,
  NOTHING,
  pairStatus,
  parseNotes,
  rememberAsked,
  replaceNote,
  stateFor,
  whenWritten,
  whileWriting,
  type HalfDone,
  type PairId,
} from "./secondEarbud";
import { huilianWaits } from "../lib/huilianFota";
import { pausedUpdateText } from "./pausedUpdate";
import type { RunFailure, WhichEarbud } from "./run";
import { firstLook, settingsOffer } from "./settingsOffer";
import { updatesEraseSounds } from "./compatible";
import { firmwareStatus, summaryOf } from "./summary";
import { hrResetItems } from "./useHrRestore";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    },
  });
  vi.stubGlobal("localStorage", (globalThis as unknown as { window: { localStorage: Storage } }).window.localStorage);
});
afterEach(() => vi.unstubAllGlobals());

const HOUR = 3600 * 1000;

describe("what Studio installed on a pair", () => {
  const raw = () => store.get("airreps.installs") ?? null;
  const note = { entryId: "s505-505.190-ultra-chimes", reported: "31.6.505.190", at: 5 };

  it("counts only for this pair and while it reports the number from right afterwards", () => {
    rememberInstall("pair-1", note);
    expect(findInstall(raw(), "pair-1", "31.6.505.190")).toMatchObject({ build: { id: note.entryId }, at: 5 });
    expect(findInstall(raw(), "pair-1", "31.6.505.200")).toBeNull();
    expect(findInstall(raw(), "pair-1", null)).toBeNull();
    expect(findInstall(raw(), "pair-2", "31.6.505.190")).toBeNull();
    expect(findInstall(raw(), null, "31.6.505.190")).toBeNull();
    rememberInstall("pair-1", null);
    expect(findInstall(raw(), "pair-1", "31.6.505.190")).toBeNull();
  });

  it("keeps the day of the installation when the comparison finds the same build again", () => {
    const session = { chipset: "yfy", kind: "webserial", settings: {}, info: { serial: "TESTSERIAL", firmwareVersion: note.reported, buildInfo: [] } } as unknown as Session;
    rememberFound(session, "s505-505.190-ultra-chimes");
    expect(installedOn(session)).toMatchObject({ build: { id: note.entryId }, found: true });
    rememberInstall(stableDeviceKey(session), note);
    rememberFound(session, note.entryId);
    expect(installedOn(session)).toMatchObject({ at: 5, found: false });
  });

  it("remembers nothing without a key, forgets the oldest pairs, and survives a broken store", () => {
    rememberInstall(null, note);
    expect(raw()).toBeNull();
    for (let i = 0; i < 20; i++) rememberInstall(`pair-${i}`, { ...note, at: i });
    expect(findInstall(raw(), "pair-0", note.reported)).toBeNull();
    expect(findInstall(raw(), "pair-19", note.reported)).not.toBeNull();
    for (const broken of ["{", "[]", "null", '{"pair-1":{"entryId":3}}']) {
      expect(findInstall(broken, "pair-1", note.reported), broken).toBeNull();
    }
  });
});

describe("an update that was put aside", () => {
  const text = (failure: Partial<RunFailure>) => pausedUpdateText({ phase: "failed", failure: failure as RunFailure });

  it("keeps saying which earbud may not start, also after Close and after Stop", () => {
    for (const stopped of [false, true]) {
      const half = (halfWritten: RunFailure["halfWritten"]) => text({ aftermath: "partly-written", halfWritten, stopped });
      expect(half("left")).toEqual({ title: "fw.second.cutOffLeft", body: "fw.fail.halfLeft" });
      expect(half("right")).toEqual({ title: "fw.second.cutOffRight", body: "fw.fail.halfRight" });
      expect(half("both")).toEqual({ title: "fw.second.cutOffBoth", body: "fw.fail.halfBoth" });
      expect(half("one")).toEqual({ title: "fw.second.cutOffOne", body: "fw.fail.partlyWritten" });
    }
    // The other one is written and only its restart failed: this matters more.
    expect(text({ aftermath: "unknown", halfWritten: "left" }).title).toBe("fw.second.cutOffLeft");
  });

  it("says no more than that it is not installed where nothing is wrong with the earbuds", () => {
    for (const aftermath of ["nothing-written", "update-mode", "old-version-runs", "incomplete"] as const) {
      expect(text({ aftermath })).toEqual({ title: "fw.fail.title", body: "fw.paused.failedBody" });
    }
    expect(text({ aftermath: "unknown" }).body).toBe("fw.fail.unknown");
  });

  it("asks for the other earbud when the same one answered twice: that one has the update", () => {
    const same = (sameSide: RunFailure["sameSide"]) => text({ aftermath: "update-mode", sameSide });
    expect(same("left")).toEqual({ title: "fw.second.rightWaits", body: "fw.fail.sameLeft" });
    expect(same("right")).toEqual({ title: "fw.second.leftWaits", body: "fw.fail.sameRight" });
  });
});

describe("the earbud that still waits for its turn", () => {
  const note: HalfDone = {
    done: "left",
    cutOff: null,
    sha256: "aa",
    entryId: null,
    name: "own.up",
    fileName: "own.up",
    pair: { key: "k1", product: "H2S Ultra" },
    at: 100 * HOUR,
  };
  const raw = JSON.stringify([note]);
  const about = (n: HalfDone) => ({ note: n, match: "same" as const });

  it("is remembered over a reload, for two weeks", () => {
    expect(parseNotes(raw, note.at + HOUR)).toEqual([note]);
    expect(parseNotes(raw, note.at + 15 * 24 * HOUR)).toEqual([]);
    const both = { ...note, done: null, cutOff: "both" };
    const broken = [{ done: "both" }, { cutOff: "none" }, NOTHING, { pair: null }].map((b) => ({ ...note, ...b }));
    expect(parseNotes(JSON.stringify([...broken, null, 3, both]), note.at)).toEqual([both]);
    for (const text of [null, "", "{", "{}", "null"]) expect(parseNotes(text, note.at), String(text)).toEqual([]);
  });

  it("still knows the finished side after the other one was cut off", () => {
    // Left is done. Right starts, and the connection drops.
    const cutOff = whileWriting(stateFor(about(note), "aa"), "right");
    expect(cutOff).toEqual({ done: "left", cutOff: "right" });
    expect(nextEarbud(cutOff)).toBe("right");
    // Right is finished: both have it, nothing is asked for any more.
    expect(whenWritten(cutOff, "right", true)).toBeNull();
  });

  it("does not forget a half-written earbud while the other one is updated", () => {
    const left = whileWriting(NOTHING, "left");
    expect(left).toEqual({ done: null, cutOff: "left" });
    // Also with another file: what was cut off stays cut off.
    const start = stateFor(about({ ...note, ...left }), "bb");
    expect(start).toEqual(left);
    expect(whileWriting(start, "right")).toEqual({ done: null, cutOff: "both" });
    expect(whenWritten(start, "right", false)).toEqual({ done: "right", cutOff: "left" });
    expect(whenWritten({ done: null, cutOff: "both" }, "right", true)).toEqual({ done: "right", cutOff: "left" });
    expect(whenWritten({ done: "right", cutOff: "left" }, "left", true)).toBeNull();
  });

  it("knows when both were written at once", () => {
    expect(whileWriting({ done: "left", cutOff: null }, "both")).toEqual({ done: null, cutOff: "both" });
    expect(whenWritten({ done: null, cutOff: "both" }, "both", true)).toBeNull();
  });

  it("asks for the other side whenever that one has not got the file", () => {
    expect(nextEarbud(whenWritten(NOTHING, "left", false))).toBe("right");
    // The finished one was updated once more, or that was cut off.
    expect(nextEarbud(whenWritten(stateFor(about(note), "aa"), "left", false))).toBe("right");
    expect(whileWriting(stateFor(about(note), "aa"), "left")).toEqual({ done: null, cutOff: "left" });
    // Another file makes both sides start over.
    expect(stateFor(about(note), "bb")).toEqual(NOTHING);
    expect(stateFor(null, "aa")).toEqual(NOTHING);
  });

  it("names no side of earbuds that do not say which one they are", () => {
    const first = whenWritten(NOTHING, "one", false)!;
    expect(first).toEqual({ done: "one", cutOff: null });
    expect(nextEarbud(first)).toBe("other");
    expect(whileWriting(first, "one")).toEqual({ done: "one", cutOff: "one" });
    expect(whenWritten(first, "one", false)).toBeNull();
    // One was cut off. The one that is finished next is only that one when it said that it waited.
    expect(whenWritten({ done: null, cutOff: "one" }, "one", false)).toEqual({ done: "one", cutOff: "one" });
    expect(whenWritten({ done: null, cutOff: "one" }, "one", true)).toEqual({ done: "one", cutOff: null });
    // The finished one once more: it said that it was not waiting, so the other one still is.
    const half = { done: "one", cutOff: "one" } as const;
    expect(whenWritten(half, "one", false)).toEqual(half);
    for (const waited of [true, null]) expect(whenWritten(half, "one", waited)).toBeNull();
  });

  const [K1, K2] = ["huilian-a00000001", "huilian-a00000002"];
  const known = { ...note, pair: { key: K1, product: "H2S Ultra" } };
  const cutOff: HalfDone = { ...known, done: null, cutOff: "left" };
  const match = (n: HalfDone, key: string | null, hours: number, product = "H2S Ultra") =>
    findNote([n], { key, product }, n.at + hours * HOUR)?.match ?? null;

  it("is only about the same pair", () => {
    expect(match(known, K1, 24)).toBe("same");
    // The other earbud can report an address of its own; right afterwards that is expected.
    expect(match(known, K2, 1)).toBe("maybe");
    expect(match(known, null, 1)).toBe("likely");
    expect(match(known, "huilian-s00000003", 1)).toBe("likely");
    for (const key of [K2, null]) expect(match(known, key, 24)).toBeNull();
    expect(match(known, K1, 0, "H2S Pro")).toBeNull();
  });

  it("warns about a half-written earbud as long as the model fits", () => {
    for (const key of [K2, null]) expect(match(cutOff, key, 24)).toBe("model");
    expect(match(cutOff, K1, 24, "H2S Pro")).toBeNull();
    // Which earbud is done is not known that long: then both need the file.
    const later = findNote([{ ...cutOff, done: "right" }], { key: K2, product: "H2S Ultra" }, note.at + 24 * HOUR);
    expect(stateFor(later, "aa")).toEqual({ done: null, cutOff: "left" });
  });

  it("warns about it as well when another note fits better", () => {
    const [left, right] = [K1, K2].map((key) => ({ key, product: "H2S Ultra" }));
    const done: HalfDone = { ...known, pair: right, done: "right" };
    const warns = (notes: HalfDone[], pair: PairId, hours: number) => {
      const found = findNote(notes, pair, note.at + hours * HOUR);
      return [found?.note.done ?? null, maybeCutOff(notes, pair, found)];
    };
    expect(warns([done, cutOff], right, 24)).toEqual(["right", "left"]);
    expect(warns([done, cutOff], left, 24)).toEqual([null, "left"]);
    // Two notes that fit equally well.
    expect(warns([done, cutOff], { ...left, key: "huilian-a00000003" }, 1)).toEqual([null, "left"]);
    // The right one is done, so another right one is from another pair.
    expect(warns([done, { ...cutOff, cutOff: "right" }], right, 24)).toEqual(["right", null]);
    expect(warns([{ ...done, done: "one" }, { ...cutOff, cutOff: "one" }], right, 24)).toEqual(["one", "one"]);
    expect(warns([cutOff], { ...right, product: "H2S Pro" }, 1)).toEqual([null, null]);
  });

  it("is about another pair when a whole earbud answers on the side of the half-written one", () => {
    const isOther = (n: HalfDone, key: string | null, which: WhichEarbud, waits: boolean | null = false, hours = 1) => {
      const pair = { key, product: "H2S Ultra" };
      return isOtherPair(findNote([n], pair, n.at + hours * HOUR)!, pair, which, waits);
    };
    expect(isOther(cutOff, K2, "left")).toBe(true);
    expect(isOther(cutOff, K2, "right")).toBe(false);
    expect(isOther(cutOff, K2, "one")).toBe(false);
    expect(isOther(cutOff, K1, "left")).toBe(false);
    expect(isOther(known, K2, "left")).toBe(false);
    expect(isOther(cutOff, null, "left", false, 24)).toBe(true);
    // Without an address, one that does not say that it is whole is taken for the half-written one.
    expect(isOther(cutOff, null, "left")).toBe(true);
    expect(isOther(cutOff, null, "left", null)).toBe(false);
    expect(isOther(cutOff, K2, "left", null)).toBe(true);
    // One that waits as well is only told apart by its address.
    expect(isOther(cutOff, K2, "left", true)).toBe(true);
    expect(isOther(cutOff, null, "left", true, 24)).toBe(false);
    // Of two that were cut off, the note has the address of only one.
    expect(isOther({ ...cutOff, cutOff: "both" }, K2, "right")).toBe(true);
    expect(isOther({ ...cutOff, cutOff: "both" }, K2, "right", true)).toBe(false);
  });

  it("is kept for each pair", () => {
    const stored = () => parseNotes(store.get("airreps.huilianUpdate") ?? null);
    const first = { ...cutOff, at: Date.now() };
    const second = { ...first, done: "left" as const, cutOff: null, pair: { ...known.pair, key: K2 } };
    replaceNote(null, first);
    replaceNote(null, second);
    expect(findNote(stored(), first.pair)).toEqual({ note: first, match: "same" });
    expect(findNote(stored(), second.pair)).toEqual({ note: second, match: "same" });
    replaceNote(first, { ...first, cutOff: "both" });
    expect(stored().map((n) => n.cutOff)).toEqual(["both", null]);
    // The right earbud of the first pair, or of a pair with two addresses, of which left was done.
    const third = { ...second, done: "right" as const, pair: first.pair, at: first.at + 1 };
    replaceNote(null, third);
    expect(stored()).toMatchObject([third, { cutOff: "both" }]);
    replaceNote(third, null);
    expect(stored().map((n) => n.cutOff)).toEqual(["both"]);
  });
});

describe("demo earbuds", () => {
  it("leave no trace on real ones, and none of theirs", () => {
    const at = Date.now();
    const demo = { key: "demo-huilian-default", product: "H2S Ultra" };
    const real = { key: null, product: "H2S Ultra" };
    const note = (pair: PairId): HalfDone => ({
      done: null,
      cutOff: "left",
      sha256: "aa",
      entryId: null,
      name: "own.up",
      fileName: "own.up",
      pair,
      at,
    });
    expect(matchOf(note(demo), real, at)).toBeNull();
    expect(matchOf(note(real), demo, at)).toBeNull();
    expect(matchOf(note(demo), demo, at)).toBe("same");
    expect(maybeCutOff([note(demo)], real, null)).toBeNull();
    // Without earbuds, only a note about real ones is worth a word.
    expect(notesFor([note(demo), note(real)], null)).toEqual([note(real)]);
  });
});

describe("what the page and the update make of an earbud that waits", () => {
  it("is the same", () => {
    const pair = { key: "k1", product: "H2S Ultra" };
    for (const asked of [null, "left", "one"] as const) {
      store.clear();
      if (asked) rememberAsked(pair, asked);
      for (const mode of [true, false, null]) {
        const status = pairStatus([], pair, mode);
        const onlyAsked = asked === "one" ? "connected" : asked;
        expect(status.waits, `${asked} ${mode}`).toBe(huilianWaits({ halfWritten: null, sure: false, onlyAsked }, mode));
        expect(status.onlyAsked, `${asked} ${mode}`).toBe(mode === true && asked !== null);
      }
    }
  });
});

describe("an earbud that was only told to wait for an update", () => {
  const pair = { key: "huilian-a00000001", product: "H2S Ultra" };

  it("is known until something is written on it, or the case restarted it", () => {
    expect(askedEarbud(pair)).toBeNull();
    rememberAsked(pair, "left");
    expect(askedEarbud(pair)).toBe("left");
    expect(askedEarbud({ ...pair, key: "huilian-a00000002" })).toBeNull();
    expect(askedEarbud({ ...pair, product: "H2S Pro" })).toBeNull();
    // Its battery does not last that long, and then it was in the case.
    expect(askedEarbud(pair, Date.now() + 5 * HOUR)).toBe("left");
    expect(askedEarbud(pair, Date.now() + 7 * HOUR)).toBeNull();
    forgetAsked(pair, "left");
    expect(askedEarbud(pair)).toBeNull();
    for (const broken of ["{", "{}", "3", '[null,{"which":"left"}]']) {
      store.set("airreps.huilianAsked", broken);
      expect(askedEarbud(pair), broken).toBeNull();
    }
  });

  it("is kept apart from other pairs and from the other earbud", () => {
    const other = { ...pair, key: "huilian-a00000002" };
    rememberAsked(pair, "left");
    rememberAsked(other, "right");
    forgetAsked(other, "right");
    expect(askedEarbud(other)).toBeNull();
    expect(askedEarbud(pair)).toBe("left");
    // The right one was written, and an earbud that does not say which one it is does not wait.
    forgetAsked(pair, "right");
    forgetAsked(pair, "one");
    expect(askedEarbud(pair)).toBe("left");
    rememberAsked(pair, "right");
    expect(askedEarbud(pair)).toBe("both");
    forgetAsked(pair, "left");
    expect(askedEarbud(pair)).toBe("right");
    // The start command got no answer: that can have been either of them.
    rememberAsked(pair, "one");
    expect(askedEarbud(pair)).toBe("both");
    forgetAsked(pair, "both");
    rememberAsked(pair, "one");
    expect(askedEarbud(pair)).toBe("one");
    forgetAsked(pair, "one");
    expect(askedEarbud(pair)).toBeNull();
  });
});

describe("the sound tuning read before an update was cut off", () => {
  const pair = { key: "huilian-a00000001", product: "H2S Ultra" };
  const other = { ...pair, key: "huilian-a00000002" };
  const noAddress = { ...pair, key: null };
  const [L, R] = [Uint8Array.of(1, 2, 3), Uint8Array.of(4, 5, 6)];

  it("belongs to one earbud and is never given to the other one", () => {
    expect(keptTuning(pair)("left", true)).toBeNull();
    keepTuning(pair, "left", L);
    expect(keptTuning(pair)("left", true)).toEqual(L);
    expect(keptTuning(pair)("right", true)).toBeNull();
    keepTuning(pair, "right", R);
    expect(keptTuning(pair)("left", true)).toEqual(L);
    expect(keptTuning(pair)("right", true)).toEqual(R);
    forgetTuning(pair, "right", R);
    expect(keptTuning(pair)("right", true)).toBeNull();
    expect(keptTuning(pair)("left", true)).toEqual(L);
  });

  it("is not guessed where a side is missing", () => {
    keepTuning(pair, "one", L);
    expect(keptTuning(pair)("one", true)).toEqual(L);
    for (const named of ["left", "right"] as const) expect(keptTuning(pair)(named, true)).toBe("unsure");
    keepTuning(pair, "one", R);
    expect(keptTuning(pair)("one", true)).toBe("unsure");
    // The one that has the update again is out of the way.
    forgetTuning(pair, "one", R);
    expect(keptTuning(pair)("one", true)).toEqual(L);
  });

  it("is not that of another pair", () => {
    keepTuning(pair, "left", L);
    // Right after it was cut off, an earbud that waits is recognized without its address.
    expect(keptTuning(noAddress)("left", true)).toEqual(L);
    expect(keptTuning(noAddress)("left", false)).toBe("unsure");
    expect(keptTuning(other)("left", true)).toBe("unsure");
    keepTuning(other, "left", R);
    expect(keptTuning(noAddress)("left", true)).toBe("unsure");
    expect(keptTuning(pair)("left", true)).toEqual(L);
    expect(keptTuning(other)("left", true)).toEqual(R);
  });

  it("stays when an earbud of another pair is updated in between", () => {
    keepTuning(pair, "left", L);
    keepTuning(other, "left", R);
    forgetTuning(other, "left", R);
    expect(keptTuning(pair)("left", true)).toEqual(L);
    // Two earbuds with the same tuning are still two.
    keepTuning(pair, "right", L);
    forgetTuning(pair, "right", L);
    expect(keptTuning(pair)("left", true)).toEqual(L);
    forgetTuning(pair, "left", null);
    expect(keptTuning(pair)("left", true)).toBeNull();
  });

  it("is still named after a day, but only used for the same address", () => {
    keepTuning(pair, "left", L);
    const later = Date.now() + 24 * HOUR;
    expect(keptTuning(pair, later)("left", true)).toEqual(L);
    for (const p of [noAddress, other]) expect(keptTuning(p, later)("left", true)).toBe("unsure");
    expect(keptTuning({ ...pair, product: "H2S Pro" }, later)("left", true)).toBeNull();
  });

  it("survives a broken store and does not grow forever", () => {
    for (const broken of ["{", "{}", "null", '[{"eq2p":3},null,{"eq2p":"AA=="}]']) {
      store.set("airreps.huilianTuning", broken);
      expect(keptTuning(pair)("left", true), broken).toBeNull();
    }
    keepTuning(pair, "left", L);
    // A seller with a shelf of pairs, none of which confirmed its restart.
    for (let i = 0; i < 24; i++) keepTuning({ ...pair, key: `p${i}` }, "left", R);
    expect(keptTuning(pair)("left", true)).toEqual(L);
    for (let i = 24; i < 90; i++) keepTuning({ ...pair, key: `p${i}` }, "left", R);
    expect(JSON.parse(store.get("airreps.huilianTuning")!)).toHaveLength(40);
    expect(keptTuning({ ...pair, key: "p89" })("left", true)).toEqual(R);
  });

  it("goes last when the earbud was cut off, and first when only its restart was not confirmed", () => {
    keepTuning(pair, "left", L);
    for (let i = 0; i < 90; i++) {
      keepTuning({ ...pair, key: `p${i}` }, "left", R);
      spareTuning({ ...pair, key: `p${i}` }, "left", R);
    }
    expect(JSON.parse(store.get("airreps.huilianTuning")!)).toHaveLength(40);
    expect(keptTuning(pair)("left", true)).toEqual(L);
    // It still helps an earbud that did not come back from its restart.
    expect(keptTuning({ ...pair, key: "p89" })("left", true)).toEqual(R);
    expect(keptTuning({ ...pair, key: "p0" })("left", true)).toBe("unsure");
    // The next try erases it again, and then it is the only one.
    keepTuning({ ...pair, key: "p89" }, "left", R);
    expect(JSON.parse(store.get("airreps.huilianTuning")!)[0].spare).toBeUndefined();
  });
});

describe("the offer to put settings back", () => {
  const caps = parseYfyCheckDevice(new Uint8Array([0x09, 0x94, 0xad, 0x63, 0x63, 0x21, 0x00, 0x1b]));
  const payload = new Uint8Array(38).fill(0xff);
  payload.set([0x0a, 1, 0, 0, 2, 1, 0x0b, 0x0b, 1, 1, 0x30, 0, 1, 1, 1, 1, 1, 0x4b, 0x4b, 0x20, 1, 0, 1, 1]);
  /** What the owner had before the update. */
  const own = parseYfySettings(payload, caps)!;
  const before = (current: YfySettings): SettingsBackupSnapshot => ({
    format: SETTINGS_BACKUP_FORMAT,
    version: 1,
    createdAt: "2026-12-15T12:00:00.000Z",
    device: {
      chipset: "yfy",
      chipFamily: "ab157x",
      firmwareVersion: "V310.1.865.8",
      sdkVersion: null,
      modelNumber: null,
      bluetoothName: "My test buds",
    },
    settings: backupSettingsFromCurrent(current),
  });

  it("is empty when the update reset nothing, whatever the owner changes later", () => {
    const look = firstLook("a", own, "My test buds");
    expect(settingsOffer(before(own), look, own, "My test buds").reset).toEqual([]);
    const changed = { ...own, gameMode: !own.gameMode } as YfySettings;
    const offer = settingsOffer(before(own), firstLook("a", changed, "My test buds"), changed, "New name");
    expect(offer).toMatchObject({ reset: [], name: null });
  });

  it("offers only what the update reset and nobody touched since", () => {
    const after = { ...own, inEarDetection: !own.inEarDetection, gameMode: !own.gameMode } as YfySettings;
    const look = firstLook("b", after, "AirPods Pro 3");
    const all = settingsOffer(before(own), look, after, "AirPods Pro 3");
    expect(all.reset.length).toBeGreaterThan(0);
    expect(all.name).toBe("My test buds");
    // One of the two is set by hand again: that is the owner's choice now.
    const later = { ...after, gameMode: own.gameMode } as YfySettings;
    const rest = settingsOffer(before(own), firstLook("b", later, "AirPods Pro 3"), later, "AirPods Pro 3");
    expect(rest.reset.length).toBe(all.reset.length - 1);
    expect(Object.keys(rest.snapshot.settings)).not.toContain("gameMode");
  });

  it("does not offer the old name once a new one was chosen", () => {
    const look = firstLook("c", own, "AirPods Pro 3");
    expect(settingsOffer(before(own), look, own, "AirPods Pro 3").name).toBe("My test buds");
    expect(settingsOffer(before(own), look, own, "Third name").name).toBeNull();
  });
});

describe("what an HR update reset", () => {
  const saved: HrOtaRecoverySnapshot = {
    btName: "Mine",
    serial: "S1",
    serialLeft: "",
    serialRight: "",
    iconId: 3,
    eqEnable: null,
    savedAt: 1,
  };

  it("lists what is in the copy: everything else stayed as it was", () => {
    expect(hrResetItems(saved)).toEqual(["name", "serials", "icon"]);
    expect(hrResetItems({ ...saved, btName: "", serial: "", serialRight: "R2" })).toEqual(["serials", "icon"]);
    expect(hrResetItems({ ...saved, btName: "", serial: "", iconId: null, eqEnable: 0 })).toEqual(["eq"]);
  });
});

describe("the short summary on Home", () => {
  const tb = (firmwareVersion: string) =>
    ({
      id: 1,
      chipset: "yfy",
      kind: "webserial",
      settings: {},
      info: { firmwareVersion, buildInfo: [], fotaCompany: null },
    }) as unknown as Session;
  const status = (version: string, noted: Parameters<typeof firmwareStatus>[2] = null) =>
    firmwareStatus(tb(version), null, noted);

  it("names an update, and only the earbuds can say that it is installed", () => {
    expect(summaryOf(status("V310.1.865.8"))).toEqual({ installed: "865.8", recommended: "ULTRA 1.7.0", state: "update" });
    expect(summaryOf(status("V310.1.865.10.ULTRA.v1.7.0")).state).toBe("latest");
    expect(summaryOf(status("V310.1.999.1"))).toMatchObject({ recommended: null, state: "none" });
  });

  it("offers nothing where an update would erase the sounds", () => {
    // The S52 has a test build with a page of its own. Nothing calls that an update for everybody.
    for (const [version, state] of [["130.6.52.29", "unknown"], ["130.6.52.127", "none"], ["130.6.25.10", "none"], ["130.6.400.3", "none"]]) {
      expect(updatesEraseSounds(tb(version)), version).toBe(true);
      expect(summaryOf(status(version)), version).toMatchObject({ recommended: null, state });
    }
    expect(updatesEraseSounds(tb("V310.1.865.8"))).toBe(false);
  });

  it("does not push a build Studio already put on this pair, and does not call it installed", () => {
    const { recommendation } = status("31.6.505.190");
    const noted = { build: recommendation.build!, at: 1, found: false };
    expect(summaryOf(status("31.6.505.190")).state).toBe("update");
    expect(summaryOf(status("31.6.505.190", noted))).toMatchObject({ recommended: null, state: "unknown" });
  });

  it("does not take the equalizer of Bluetrum earbuds for a firmware version", () => {
    const bluetrum = (fot: object | null) =>
      ({ id: 1, chipset: "bluetrum", kind: "webserial", info: { firmwareVersion: "EQv1 (12-band)", fot } }) as unknown as Session;
    expect(firmwareStatus(bluetrum(null), null, null).reported).toBeNull();
    expect(firmwareStatus(bluetrum({ versionLabel: "v0.16 (0x0010)" }), null, null).reported).toBe("v0.16 (0x0010)");
  });
});
