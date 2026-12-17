import { describe, expect, it } from "vitest";
import { createDefaultBands } from "./peq";
import {
  DIM_SHAPES,
  SEARCH_RANGE_DB,
  SOUND_DIMS,
  answerRound,
  audioFileFitsBudget,
  wavDurationSec,
  createSearch,
  estimate,
  finalBands,
  finalGains,
  gainsFor,
  isDone,
  kWeightingDb,
  loudnessGrid,
  loudnessMatchDb,
  loudnessOffsetDb,
  planRound,
  rmsDb,
  type DimValues,
  type Pick,
  type RoundPlan,
  type SoundSearch,
} from "./findMySound";

/** A listener who always prefers the variant closer to their hidden target. */
function pickFor(target: DimValues, plan: RoundPlan): Pick {
  const dLow = Math.abs(plan.low - target[plan.dim]);
  const dHigh = Math.abs(plan.high - target[plan.dim]);
  if (Math.abs(dLow - dHigh) < 1e-9) return "same";
  return dLow < dHigh === plan.aIsLow ? "a" : "b";
}

function run(target: DimValues, rounds: number, seed = 1): SoundSearch {
  let x = seed;
  const rng = () => (x = (x * 16807) % 2147483647) / 2147483647;
  let s = createSearch(rounds);
  for (let plan = planRound(s, rng); plan; plan = planRound(s, rng)) {
    s = answerRound(s, plan, pickFor(target, plan));
  }
  return s;
}

describe("adaptive A/B search", () => {
  it("starts flat and runs the requested number of rounds", () => {
    expect(finalGains(createSearch(10)).every((g) => g === 0)).toBe(true);
    const done = run({ bass: 1, mids: 1, presence: 1, treble: 1 }, 10);
    expect(done.round).toBe(10);
    expect(isDone(done)).toBe(true);
    expect(planRound(done)).toBeNull();
    expect(new Set(done.history.map((h) => h.dim))).toEqual(new Set(SOUND_DIMS));
  });

  it("variants straddle the current estimate on one control only", () => {
    const plan = planRound(createSearch(), () => 0.9)!;
    expect(plan.dim).toBe("bass");
    expect(plan.low).toBe(-SEARCH_RANGE_DB / 2);
    expect(plan.high).toBe(SEARCH_RANGE_DB / 2);
    expect(plan.aIsLow).toBe(false);
    expect(plan.lowGains[9]).toBe(0);
    expect(plan.lowGains[0]).toBeLessThan(0);
    expect(plan.highGains[0]).toBeGreaterThan(0);
  });

  it("bisects towards the listener's preference", () => {
    const target = { bass: 4, mids: -2, presence: 1, treble: -3.5 };
    const est = estimate(run(target, 16));
    for (const d of SOUND_DIMS) expect(Math.abs(est[d] - target[d])).toBeLessThanOrEqual(1.5);
  });

  it("is independent of the random A/B side assignment", () => {
    const target = { bass: 3, mids: 0.5, presence: -2, treble: 2 };
    expect(finalGains(run(target, 10, 7))).toEqual(finalGains(run(target, 10, 12345)));
  });

  it("'same' narrows the interval around the estimate", () => {
    const s = createSearch();
    const plan = planRound(s)!;
    const next = answerRound(s, plan, "same");
    expect(next.intervals.bass).toEqual({ lo: -3, hi: 3 });
    expect(estimate(next).bass).toBe(0);
    expect(answerRound(next, plan, "a")).toBe(next); // stale plan ignored
  });

  it("produces a 10-band curve within the EQ limits", () => {
    const g = gainsFor({ bass: 50, mids: 0, presence: 0, treble: -50 });
    expect(g[0]).toBe(12);
    expect(g[9]).toBe(-12);
    const bands = finalBands(run({ bass: 6, mids: 6, presence: 6, treble: 6 }, 10));
    expect(bands).toHaveLength(10);
    for (const b of bands) expect(Math.abs(b.gain)).toBeLessThanOrEqual(12);
    for (const d of SOUND_DIMS) expect(DIM_SHAPES[d]).toHaveLength(10);
  });
});

describe("loudness match", () => {
  it("K-weighting rolls off deep bass and lifts treble", () => {
    expect(kWeightingDb(20)).toBeLessThan(-6);
    expect(Math.abs(kWeightingDb(1000))).toBeLessThan(2);
    expect(kWeightingDb(8000)).toBeGreaterThan(3.5);
  });

  it("a flat EQ needs no correction; a broadband boost is undone", () => {
    expect(loudnessMatchDb(createDefaultBands())).toBeCloseTo(0, 6);
    const grid = loudnessGrid();
    expect(loudnessOffsetDb(grid.map(() => 6), grid)).toBeCloseTo(6, 6);
  });

  it("boosts make the match negative and cuts positive", () => {
    const boost = createDefaultBands(gainsFor({ bass: 0, mids: 0, presence: 4, treble: 4 }));
    const cut = createDefaultBands(gainsFor({ bass: 0, mids: 0, presence: -4, treble: -4 }));
    expect(loudnessMatchDb(boost)).toBeLessThan(-0.5);
    expect(loudnessMatchDb(cut)).toBeGreaterThan(0.5);
  });

  it("weights treble more than deep bass, like K-weighting", () => {
    const grid = loudnessGrid();
    const sub = loudnessOffsetDb(grid.map((f) => (f < 60 ? 6 : 0)), grid);
    const air = loudnessOffsetDb(grid.map((f) => (f > 6000 ? 6 : 0)), grid);
    expect(air).toBeGreaterThan(sub);
  });

  it("guards against files that would decode into too much PCM", () => {
    const wav = (byteRate: number, format = 1) => {
      const h = new Uint8Array(44);
      const v = new DataView(h.buffer);
      h.set([..."RIFF"].map((c) => c.charCodeAt(0)), 0);
      h.set([..."WAVE"].map((c) => c.charCodeAt(0)), 8);
      h.set([..."fmt "].map((c) => c.charCodeAt(0)), 12);
      v.setUint32(16, 16, true);
      v.setUint16(20, format, true);
      v.setUint32(28, byteRate, true);
      return h;
    };
    const cd = 44100 * 2 * 2;
    const mb = 1024 * 1024;
    expect(audioFileFitsBudget(5 * mb, new Uint8Array(16))).toBe(true);
    expect(audioFileFitsBudget(40 * mb, new Uint8Array(16))).toBe(false); // big MP3/FLAC
    expect(wavDurationSec(cd * 100, wav(cd))).toBeCloseTo(100, 6);
    expect(audioFileFitsBudget(cd * 100, wav(cd))).toBe(true); // 100 s CD WAV (~17 MB)
    expect(audioFileFitsBudget(cd * 600, wav(cd))).toBe(false); // 10 min WAV
    expect(audioFileFitsBudget(cd * 100, wav(cd, 2))).toBe(false); // compressed WAV (ADPCM)
  });

  it("measures RMS", () => {
    expect(rmsDb([1, -1, 1, -1])).toBeCloseTo(0, 6);
    expect(rmsDb(new Float32Array(8).fill(0.5))).toBeCloseTo(-6.02, 1);
    expect(rmsDb([])).toBeLessThan(-150);
  });
});
