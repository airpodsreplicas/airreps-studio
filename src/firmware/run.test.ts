import { afterEach, describe, expect, it, vi } from "vitest";
import { FlashError } from "../lib/flashText";
import type { FotaProgress } from "../lib/fota";
import { reportLog } from "../report/sessionLog";
import type { Session } from "../session";
import { earbudParts } from "./EarbudFill";
import { airohaProgress, followAiroha } from "./progress";
import {
  beginRun,
  clearRun,
  currentRun,
  fillOf,
  hideRun,
  isReturn,
  markBack,
  showRun,
  STEP,
  stopRun,
  unitsLeft,
  type RunFailure,
  type RunStart,
} from "./run";
import { addSample, holdMinutes, minutesLeft, type RateSample, type TimeLeft } from "./timeLeft";
import { demoProfileAfter } from "./useReconnect";

const start = (patch: Partial<RunStart> = {}): RunStart => ({
  family: "yfy",
  build: { name: "ULTRA 1.7.0", entryId: "x", sha256: "aa", soundsOnly: false, newSounds: true, tester: false },
  device: { modelId: "m", modelName: "Pro", image: "./buds/pro.webp", units: "pair", versionBefore: "1" },
  link: { kind: "demo", demoProfile: "865.8", sessionId: 7 },
  ...patch,
});
const result = {
  expected: "2",
  restartConfirmed: true,
  settings: { kept: false, snapshot: null },
};
const failure = { error: new Error("x"), stopped: false, aftermath: "old-version-runs", canContinue: true } as const;
const run = () => currentRun()!;

afterEach(() => {
  // Ends whatever a test left running, so that it can be cleared.
  if (currentRun()?.phase === "writing") beginRun(start()).fail(failure);
  clearRun();
  vi.useRealTimers();
});

describe("a running update", () => {
  it("cannot be closed or cleared while firmware is written", () => {
    beginRun(start());
    hideRun();
    clearRun();
    expect(run()).toMatchObject({ phase: "writing", open: true });
  });

  it("stops on request, but not once the update is being installed", () => {
    const first = beginRun(start());
    stopRun();
    expect(first.signal.aborted).toBe(true);
    expect(run().stopping).toBe(true);

    const second = beginRun(start());
    second.installing();
    stopRun();
    expect(second.signal.aborted).toBe(false);
    expect(run()).toMatchObject({ stopping: false, installing: true, progress: { step: STEP.restart } });
  });

  it("keeps the steps in order while an engine goes back and forth", () => {
    const { report } = beginRun(start());
    report({ step: STEP.compare, percent: 50, bud: 1 });
    report({ step: STEP.prepare, percent: 50 });
    expect(run().progress).toMatchObject({ step: STEP.compare, bud: 1 });
    // Far back means it started from the beginning, not that it wavers.
    report({ step: STEP.prepare, percent: 5 });
    expect(run().progress).toMatchObject({ step: STEP.prepare, percent: 5, bud: undefined });
  });

  it("ignores reports of an update that is no longer the current one", () => {
    const old = beginRun(start());
    beginRun(start());
    old.report({ step: STEP.copy, percent: 60 });
    old.fail(failure);
    expect(run()).toMatchObject({ phase: "writing", progress: { percent: 0 } });
  });

  it("survives the restart: put aside, brought back, and judged by the first version reported", () => {
    beginRun(start()).finish(result);
    expect(run().phase).toBe("restarting");
    hideRun();
    expect(run().open).toBe(false);
    showRun();
    markBack(8, "2");
    markBack(9, "3");
    expect(run()).toMatchObject({ phase: "back", open: true, after: { sessionId: 8, version: "2" } });
  });

  it("lets the version decide where nobody knew whether the update was installed", () => {
    const unknown = { ...failure, aftermath: "unknown", canContinue: false } as const;
    beginRun(start()).fail({ ...unknown, maybe: result });
    markBack(8, "2");
    expect(run()).toMatchObject({ phase: "back", result, failure: null, after: { sessionId: 8, version: "2" } });
    // One earbud may have been left out: its partner cannot answer for it.
    beginRun(start()).fail(unknown);
    markBack(8, "2");
    expect(run()).toMatchObject({ phase: "failed", after: { sessionId: 8, version: "2" } });
    // The old version runs for certain, so nothing has to be found out.
    beginRun(start()).fail(failure);
    markBack(8, "2");
    expect(run()).toMatchObject({ phase: "failed", after: null });
  });

  it("keeps a failure on screen until it was seen", () => {
    beginRun(start()).fail(failure);
    expect(run()).toMatchObject({ phase: "failed", open: true });
    hideRun();
    expect(currentRun()).not.toBeNull();
    clearRun();
    expect(currentRun()).toBeNull();
  });
});

describe("whose restart it is", () => {
  const session = (patch: object) => ({ id: 8, chipset: "yfy", kind: "demo", ...patch }) as Session;

  it("takes the same kind of earbuds on a new connection and nothing else", () => {
    beginRun(start()).finish(result);
    expect(isReturn(run(), session({}), "m")).toBe(true);
    // A model Studio cannot name is no reason to doubt.
    expect(isReturn(run(), session({}), null)).toBe(true);
    expect(isReturn(run(), null, null)).toBe(false);
    expect(isReturn(run(), session({ id: 7 }), "m")).toBe(false);
    expect(isReturn(run(), session({ chipset: "hr" }), "m")).toBe(false);
    expect(isReturn(run(), session({}), "other")).toBe(false);
    // Real earbuds never answer for demo ones.
    expect(isReturn(run(), session({ kind: "webserial" }), "m")).toBe(false);
  });

  it("brings demo earbuds back with the new version where there is a demo of it", () => {
    const after = (
      name: string,
      demoProfile: RunStart["link"]["demoProfile"],
      soundsOnly = false,
      failure: RunFailure | null = null,
    ) =>
      demoProfileAfter({ build: { ...start().build, name, soundsOnly }, link: { ...start().link, demoProfile }, failure });
    expect(after("ULTRA 1.7.0", "865.8")).toBe("865.10-ultra");
    expect(after("ULTRA 1.7.0", "705.59")).toBe("705.59-ultra");
    expect(after("ULTRA 1.7.0", "705.59-t8")).toBe("705.59-ultra");
    const t8 = { ...start().build, name: "ULTRA 1.8 Test 8", entryId: "s705-705.59-ultra-v180t8-tester" };
    expect(demoProfileAfter({ build: t8, link: { ...start().link, demoProfile: "705.59" }, failure: null })).toBe("705.59-t8");
    expect(after("865.10", "865.8")).toBe("865.8");
    expect(after("ULTRA 1.7.0", "865.8", true)).toBe("865.8");
    expect(after("ULTRA 1.7.0", "hr-v53")).toBe("hr-v53");
    // Broken off before the install, or while nobody knows whether it happened.
    expect(after("ULTRA 1.7.0", "865.8", false, { ...failure, aftermath: "old-version-runs" })).toBe("865.8");
    expect(after("ULTRA 1.7.0", "865.8", false, { ...failure, aftermath: "unknown", maybe: result })).toBe("865.10-ultra");
  });
});

describe("progress of the Airoha engines", () => {
  const p = (stage: FotaProgress["stage"], percent: number, more: object = {}) =>
    airohaProgress({ stage, percent, message: "", ...more } as FotaProgress);

  it("shows five steps, and the comparison only when both earbuds are written", () => {
    expect(p("preflight", 1).step).toBe(STEP.check);
    expect(p("erase", 8).step).toBe(STEP.prepare);
    expect(p("program", 30, { pagesWritten: 3, pagesTotal: 9 })).toMatchObject({ step: STEP.copy, done: 3, total: 9 });
    expect(p("integrity-check", 50).step).toBe(STEP.copy);
    expect(p("integrity-check", 95).step).toBe(STEP.compare);
    expect(p("committing", 99).step).toBe(STEP.restart);
  });

  const ended = (stages: FotaProgress["stage"][], error: unknown = new Error("stopped"), installing = false) => {
    const update = followAiroha();
    for (const stage of stages) update.report({ stage, percent: 5, message: "" });
    return update.ending(error, installing).aftermath;
  };

  it("knows whether anything was written", () => {
    expect(ended([])).toBe("nothing-written");
    expect(ended(["preflight", "query-partition", "start-transaction"])).toBe("nothing-written");
    expect(ended(["start-transaction", "erase"])).toBe("old-version-runs");
    // The second earbud starts from the beginning again, and the first one is written by then.
    expect(ended(["erase", "program", "integrity-check", "query-partition", "start-transaction"])).toBe("old-version-runs");
  });

  it("knows after the last step what may have been installed", () => {
    const after = (key: ConstructorParameters<typeof FlashError>[0]) => ended(["program"], new FlashError(key), true);
    expect(after("flash.commit.unknown")).toBe("unknown");
    expect(ended(["program"], new Error("whatever"), true)).toBe("unknown");
    expect(after("flash.commit.refused.both")).toBe("old-version-runs");
    // The last look at both earbuds, before the command that installs.
    for (const key of ["flash.swapped", "flash.unsure", "flash.checkFailed.left", "flash.noAnswer.right"] as const) {
      expect(after(key), key).toBe("old-version-runs");
    }
    for (const key of ["oneOnly", "oneUnknown", "refusedOne", "refusedOneBattery"] as const) {
      expect(after(`flash.commit.${key}`), key).toBe("one-of-two");
      expect(after(`flash.commit.${key}.headset`), key).toBe("one-of-two");
    }
  });
});

describe("the picture of the earbuds", () => {
  it("fills one after the other when the engine says which one it writes", () => {
    const { report } = beginRun(start());
    report({ step: STEP.copy, percent: 20, bud: 1, done: 4, total: 10 });
    expect(fillOf(run())).toEqual({ first: 0.4, second: 0 });
    expect(earbudParts(run())).toEqual([
      { title: "fw.install.first", status: 40 },
      { title: "fw.install.second", status: "fw.install.next" },
    ]);
    expect(unitsLeft(run())).toBe(16);
    report({ step: STEP.copy, percent: 70, bud: 2, done: 4, total: 10 });
    expect(fillOf(run())).toEqual({ first: 1, second: 0.4 });
    expect(earbudParts(run())?.[0].status).toBe("fw.install.checked");
    expect(unitsLeft(run())).toBe(6);
  });

  // What the engines report, in their order. Several of these say nothing about pages.
  const TIGERBUILDER = [
    ["program", 30, 1, 50],
    ["program", 55, 1, 100],
    ["integrity-check", 55, 1],
    ["program", 55, 2],
    ["program", 56, 2, 1],
    ["program", 91, 2, 100],
    ["integrity-check", 92, 2],
    ["integrity-check", 94],
  ] as const;
  const HR = [
    ["program", 20, 1, 50],
    ["program", 46, 1, 100],
    ["integrity-check", 47, 1],
    ["query-partition", 50, 2],
    ["start-transaction", 51, 2],
    ["erase", 61, 2],
    ["program", 62, 2, 1],
    ["program", 90, 2, 100],
    ["integrity-check", 93, 2],
  ] as const;

  it.each([["TigerBuilder", TIGERBUILDER], ["HR", HR]])("never empties an earbud that was filled (%s)", (_, reports) => {
    const { report } = beginRun(start());
    let last = { first: 0, second: 0 };
    for (const [stage, percent, bud, pages] of reports) {
      const counted = pages === undefined ? {} : { pagesWritten: pages, pagesTotal: 100 };
      report(airohaProgress({ stage, percent, bud, message: "", ...counted } as FotaProgress));
      const now = fillOf(run());
      expect(now.first, `${stage} ${percent}`).toBeGreaterThanOrEqual(last.first);
      expect(now.second, `${stage} ${percent}`).toBeGreaterThanOrEqual(last.second);
      last = now;
      if (stage === "integrity-check" && bud === 1) expect(earbudParts(run())?.[0].status).toBe("fw.install.written");
      if (bud === 2 && pages === undefined && percent < 90) expect(earbudParts(run())?.[1].status).toBe(0);
    }
    expect(last).toEqual({ first: 1, second: 1 });
  });

  it("empties an earbud whose copy is written once more", () => {
    const { report } = beginRun(start());
    report({ step: STEP.copy, percent: 60, bud: 1, done: 9, total: 10 });
    report({ step: STEP.prepare, percent: 5, bud: 1 });
    expect(fillOf(run()).first).toBe(0);
  });

  it("fills both together and names neither when the engine does not say", () => {
    const { report } = beginRun(start());
    report({ step: STEP.copy, percent: 30, done: 3, total: 10 });
    expect(fillOf(run())).toEqual({ first: 0.3, second: 0.3 });
    expect(earbudParts(run())).toBeNull();
    // How much is left depends on which earbud this is, so no time is promised.
    expect(unitsLeft(run())).toBeNull();
  });

  it("names left and right for earbuds that are updated one by one", () => {
    const { report } = beginRun(
      start({ family: "huilian", device: { ...start().device, units: "one-by-one" }, otherSideDone: "left" }),
    );
    report({ step: STEP.copy, percent: 50, side: "right", done: 5, total: 10 });
    expect(fillOf(run())).toEqual({ first: 1, second: 0.5 });
    expect(earbudParts(run())).toEqual([
      { title: "common.leftEarbud", status: "fw.install.updated" },
      { title: "common.rightEarbud", status: "fw.install.writing" },
    ]);
    expect(unitsLeft(run())).toBe(5);
    // The finished one once more, because the owner asked for it: the other one is not done.
    report({ step: STEP.copy, percent: 50, side: "left", done: 5, total: 10 });
    expect(fillOf(run())).toEqual({ first: 0.5, second: 0 });
    expect(earbudParts(run())?.[1].status).toBe("fw.install.next");
  });

  it("does not take an earbud for the left one because it does not say which one it is", () => {
    const device = { ...start().device, units: "one-by-one" } as const;
    const unnamed = beginRun(start({ family: "huilian", device }));
    unnamed.report({ step: STEP.copy, percent: 50, done: 5, total: 10 });
    expect(fillOf(run())).toEqual({ first: 0.5, second: 0.5 });
    expect(earbudParts(run())).toBeNull();
    // It has not answered yet, but the left one is done.
    beginRun(start({ family: "huilian", device, otherSideDone: "left" }));
    expect(fillOf(run())).toEqual({ first: 1, second: 0 });
  });
});

describe("time left", () => {
  const steady = (seconds: number, perSecond: number): RateSample[] => {
    let samples: RateSample[] = [];
    for (let s = 0; s <= seconds; s++) samples = addSample(samples, { at: s * 1000, done: s * perSecond });
    return samples;
  };

  it("is not guessed before 20 seconds were measured", () => {
    expect(minutesLeft([], 100, 0)).toBeNull();
    expect(minutesLeft(steady(19, 2), 1000, 19_000)).toBeNull();
    expect(minutesLeft(steady(20, 2), 1000, 20_000)).toBe(9);
  });

  it("rounds up, says nothing while nothing moves, and knows the last minute", () => {
    expect(minutesLeft(steady(30, 10), 610, 30_000)).toBe(2);
    expect(minutesLeft(steady(30, 10), 599, 30_000)).toBe(0);
    expect(minutesLeft(steady(30, 0), 599, 30_000)).toBeNull();
    expect(minutesLeft(steady(30, 10), null, 30_000)).toBeNull();
  });

  it("follows the speed of the last half minute", () => {
    let samples = steady(60, 10);
    for (let s = 61; s <= 95; s++) samples = addSample(samples, { at: s * 1000, done: 600 + (s - 60) });
    expect(samples[0].at).toBeGreaterThanOrEqual(60_000);
    expect(minutesLeft(samples, 120, 95_000)).toBe(2);
  });

  it("stays the same while the guess goes up and down around a whole minute", () => {
    let shown: TimeLeft = { minutes: null, higherSince: null };
    const show = (guesses: Array<number | null>, from: number) =>
      guesses.map((guess, i) => (shown = holdMinutes(shown, guess, from + i * 5_000)).minutes);
    expect(show([2, 3, 2, 3, 3, 2, 3], 0)).toEqual([2, 2, 2, 2, 2, 2, 2]);
    // It really takes longer now. Less is good news and is shown at once.
    expect(show([3, 4, 4, 4, 4], 35_000)).toEqual([2, 2, 4, 4, 4]);
    expect(show([1, null, 5], 200_000)).toEqual([1, null, 5]);
  });

  it("starts over with the next earbud", () => {
    expect(addSample(steady(30, 10), { at: 31_000, done: 0 })).toEqual([{ at: 31_000, done: 0 }]);
  });
});

describe("what a problem report says about an update", () => {
  const lines = () => reportLog.snapshot().flatMap((e) => (e.tag?.startsWith("update") ? [`${e.tag}: ${e.text}`] : []));

  it("names the build, every step and how it ended, and no file name", () => {
    reportLog.clear();
    const own = { ...start().build, name: "my secret folder.bin", entryId: null, sha256: `0123456789abcdef${"0".repeat(48)}` };
    const first = beginRun(start({ family: "huilian", build: own }));
    first.report({ step: STEP.copy, percent: 10, side: "left" });
    first.report({ step: STEP.copy, percent: 12, side: "left" });
    first.installing();
    first.finish({ ...result, expected: null, restartConfirmed: false, nextSide: "right" });
    markBack(8, "277");
    const second = beginRun(start());
    second.report({ step: STEP.copy, percent: 43.4, bud: 2 });
    second.fail(failure);
    expect(lines()).toEqual([
      "update.start: huilian via demo, a file of one's own (0123456789abcdef), from 1",
      "update.step: copy at 10 %, left",
      "update.install: restart at 12 %, left",
      "update.written: written, the restart was not confirmed, expected version unknown, right is next",
      "update.back: reports 277",
      "update.start: yfy via demo, x (aa), from 1",
      "update.step: copy at 43 %, earbud 2",
      "update: copy at 43 %, earbud 2: x; old-version-runs; can continue",
    ]);
  });
});
