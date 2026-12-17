import { describe, expect, it } from "vitest";
import { computeFrequencyResponse, createDefaultBands, DEFAULT_FREQUENCIES } from "./peq";
import {
  hasUsableMeasurements,
  LEVEL_MAX_DB,
  LEVEL_MIN_DB,
  MAX_BOOST_DB,
  MAX_TRIALS,
  TUNING_TEST_FREQS,
  TYPICAL_THRESHOLD_DB,
  applyTuningLayer,
  createStaircase,
  deviceStorageId,
  emptyThresholds,
  layerGainAt,
  parseStoredTuning,
  recordThreshold,
  stepStaircase,
  thresholdsToCurve,
  tuningStorageKey,
  tuningTracks,
  type Staircase,
} from "./personalTuning";

/** Simulated listener who hears every tone at or above `threshold` dBFS. */
function runListener(threshold: number, start?: number): Staircase {
  let s = createStaircase(start);
  for (let i = 0; i < 50 && !s.done; i++) s = stepStaircase(s, s.level >= threshold);
  return s;
}

const typical = (offset = 0): (number | null)[] =>
  TUNING_TEST_FREQS.map((f) => -60 + TYPICAL_THRESHOLD_DB[f] + offset);

describe("staircase", () => {
  it("goes down 10 dB when heard and up 5 dB when missed", () => {
    let s = createStaircase(-40);
    s = stepStaircase(s, true);
    expect(s.level).toBe(-50);
    s = stepStaircase(s, false);
    expect(s.level).toBe(-45);
  });

  it("converges near the simulated threshold", () => {
    for (const thr of [-72, -55, -38, -21]) {
      const s = runListener(thr);
      expect(s.done).toBe(true);
      expect(s.threshold).not.toBeNull();
      expect(Math.abs(s.threshold! - thr)).toBeLessThanOrEqual(5);
      expect(s.trials).toBeLessThanOrEqual(MAX_TRIALS);
    }
  });

  it("reports 'not measured' for a tone never heard, and the floor for a very quiet one", () => {
    const never = runListener(0);
    expect(never.done).toBe(true);
    expect(never.threshold).toBeNull();
    expect(runListener(-200).threshold).toBe(LEVEL_MIN_DB);
  });

  it("keeps a tone actually heard at the top level as a valid threshold", () => {
    const s = runListener(LEVEL_MAX_DB, LEVEL_MAX_DB);
    expect(s.done).toBe(true);
    expect(s.threshold).toBe(LEVEL_MAX_DB);
  });

  it("ignores answers once done", () => {
    const s = runListener(-50);
    expect(stepStaircase(s, true)).toBe(s);
  });
});

describe("thresholds → curve", () => {
  it("gives a flat layer for a typical listener at any overall level", () => {
    for (const off of [-10, 0, 15]) {
      const thr = { left: typical(off), right: typical(off) };
      expect(thresholdsToCurve(thr)).toEqual(DEFAULT_FREQUENCIES.map(() => 0));
    }
  });

  it("only boosts, caps at +6 dB and is relative to the best band", () => {
    const left = typical();
    const right = typical();
    // 8 dB worse at 4k, 30 dB worse at 6k and 8k.
    const extra = [8, 30, 30];
    [5, 6, 7].forEach((i, k) => {
      left[i] = left[i]! + extra[k];
      right[i] = right[i]! + extra[k];
    });
    const curve = thresholdsToCurve({ left, right });
    expect(curve).toHaveLength(10);
    for (const g of curve) {
      expect(g).toBeGreaterThanOrEqual(0);
      expect(g).toBeLessThanOrEqual(MAX_BOOST_DB);
    }
    expect(curve[0]).toBe(0); // 32 Hz untouched
    expect(curve[8]).toBeGreaterThan(4); // 8 kHz boosted
    expect(curve[8]).toBeGreaterThan(curve[6]); // more at 8k than at 2k
    expect(curve[4]).toBeLessThan(0.5); // 500 Hz about flat
  });

  it("is smoothed: a single-band loss spreads to its neighbours", () => {
    const left = typical();
    left[2] = left[2]! + 40; // only 1 kHz, left ear
    const curve = thresholdsToCurve({ left, right: typical() });
    const peak = Math.max(...curve);
    expect(peak).toBeLessThan(MAX_BOOST_DB);
    expect(curve[5]).toBe(peak);
    expect(curve[4]).toBeGreaterThan(0);
    expect(curve[6]).toBeGreaterThan(0);
  });

  it("handles missing measurements", () => {
    expect(thresholdsToCurve(emptyThresholds())).toEqual(DEFAULT_FREQUENCIES.map(() => 0));
    const thr = recordThreshold(emptyThresholds(), { ear: "right", freq: 1000 }, -50);
    expect(thr.right[2]).toBe(-50);
    expect(thresholdsToCurve(thr).every((g) => g === 0)).toBe(true);
    expect(hasUsableMeasurements(emptyThresholds())).toBe(false);
    expect(hasUsableMeasurements(thr)).toBe(true);
  });

  it("gives unmeasured bands no boost instead of treating them as a loss", () => {
    const left = typical();
    const right = typical();
    left[6] = null; // 6 kHz never heard in either ear
    right[6] = null;
    left[7] = null; // 8 kHz never heard in either ear
    right[7] = null;
    const curve = thresholdsToCurve({ left, right });
    expect(curve.every((g) => g === 0)).toBe(true);
  });
});

describe("layer", () => {
  const layer = [0, 0, 0, 1, 2, 3, 4, 5, 6, 3];

  it("interpolates between band frequencies", () => {
    expect(layerGainAt(layer, 1000)).toBe(3);
    expect(layerGainAt(layer, Math.sqrt(1000 * 2000))).toBeCloseTo(3.5, 6);
    expect(layerGainAt(layer, 20)).toBe(0);
    expect(layerGainAt(layer, 20000)).toBe(3);
  });

  it("adds on top of the user's EQ, scaled by amount and clamped to ±12 dB", () => {
    const base = createDefaultBands([0, 0, 0, 0, 0, 0, 0, 10, 0, 0]);
    const full = applyTuningLayer(base, layer, 1);
    expect(full.map((b) => b.gain)).toEqual([0, 0, 0, 1, 2, 3, 4, 12, 6, 3]);
    const half = applyTuningLayer(base, layer, 0.5);
    expect(half[8].gain).toBe(3);
    expect(applyTuningLayer(base, layer, 0)).toBe(base);
    expect(base[8].gain).toBe(0);
  });

  it("uses the band's own frequency and enables a disabled band", () => {
    const base = createDefaultBands();
    base[4] = { ...base[4], freq: 700, gain: -4, enabled: false };
    const out = applyTuningLayer(base, layer, 1);
    expect(out[4].enabled).toBe(true);
    expect(out[4].gain).toBe(2.5);
  });

  it("divides the boost among overlapping bands so it does not stack", () => {
    const flatLayer = DEFAULT_FREQUENCIES.map(() => 5);
    const base = createDefaultBands();
    base[6] = { ...base[6], freq: 1000 }; // band 7 moved onto band 6's 1 kHz
    const out = applyTuningLayer(base, flatLayer, 1);
    expect(out[5].gain + out[6].gain).toBeCloseTo(5, 6);
    // combined response at 1 kHz stays near the layer, not doubled
    const stacked = base.map((b) => ({ ...b, gain: 5 }));
    const at1k = computeFrequencyResponse(out, [1000])[0];
    const reference = computeFrequencyResponse(
      createDefaultBands().map((b) => ({ ...b, gain: 5 })),
      [1000],
    )[0];
    expect(at1k).toBeLessThanOrEqual(reference + 0.5);
    expect(computeFrequencyResponse(stacked, [1000])[0]).toBeGreaterThan(at1k + 3);
    // spread-out bands keep the full layer each
    expect(applyTuningLayer(createDefaultBands(), flatLayer, 1).every((b) => b.gain === 5)).toBe(true);
  });
});

describe("storage helpers", () => {
  it("keys per device without exposing identifiers", () => {
    const a = deviceStorageId({ chipset: "yfy", serial: "ABC123XYZ", model: "A3047" })!;
    const b = deviceStorageId({ chipset: "yfy", serial: "ZZZ999QQQ", model: "A3047" });
    expect(a).not.toBe(b);
    expect(a).toMatch(/^yfy-[0-9a-f]{8}$/);
    expect(a).not.toContain("ABC123XYZ");
    expect(tuningStorageKey(a)).toBe(`airreps.tuning.v1.${a}`);
  });

  it("prefers the address over a (possibly cloned) serial and never keys on the model", () => {
    const addrA = deviceStorageId({ chipset: "huilian", address: "12:34:56:78:9A:BC", serial: "CLONED1" });
    const addrB = deviceStorageId({ chipset: "huilian", address: "12:34:56:78:9A:BD", serial: "CLONED1" });
    expect(addrA).not.toBe(addrB);
    // model-only or placeholder identifiers: session only
    expect(deviceStorageId({ chipset: "yfy", serial: null, model: "A3047" })).toBeNull();
    expect(deviceStorageId({ chipset: "yfy", serial: "000000", model: "A3047" })).toBeNull();
    expect(deviceStorageId({ chipset: "bluetrum", address: "00:00:00:00:00:00" })).toBeNull();
    expect(deviceStorageId(null)).toBeNull();
  });

  it("round-trips and validates stored results", () => {
    const stored = {
      v: 1,
      measuredAt: 1,
      thresholds: { left: typical(), right: typical() },
      curve: [0, 0, 0, 0, 0, 1, 2, 3, 9, 2],
      enabled: true,
      amount: 2,
    };
    const parsed = parseStoredTuning(JSON.stringify(stored))!;
    expect(parsed.curve[8]).toBe(MAX_BOOST_DB);
    expect(parsed.amount).toBe(1);
    expect(parseStoredTuning("{")).toBeNull();
    expect(parseStoredTuning(JSON.stringify({ ...stored, curve: [1, 2] }))).toBeNull();
    expect(parseStoredTuning(null)).toBeNull();
  });

  it("plans both ears across all test frequencies", () => {
    const tracks = tuningTracks();
    expect(tracks).toHaveLength(TUNING_TEST_FREQS.length * 2);
    expect(tracks[0]).toEqual({ ear: "left", freq: 1000 });
    expect(tracks.filter((t) => t.ear === "right")).toHaveLength(TUNING_TEST_FREQS.length);
  });
});
