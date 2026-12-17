/**
 * Personal Tuning: a short per-ear pure-tone listening test whose result becomes a
 * gentle boost-only EQ layer on top of whatever curve the user picks.
 *
 * Everything here is pure maths (no Web Audio, no storage access) so it can be unit tested:
 *   - an up/down threshold staircase (down 10 dB when heard, up 5 dB when not),
 *   - thresholds → 10-band compensation curve (boosts only, capped, smoothed),
 *   - summing the layer into a 10-band PEQ within the app's ±12 dB limits,
 *   - per-device storage keys and validation of stored results.
 *
 * This is not a medical hearing test. Levels are relative to digital full scale and
 * depend on the playback volume, so only the *shape* across frequencies is used.
 */

import { DEFAULT_FREQUENCIES, type EqBand } from "./peq";

export const TUNING_TEST_FREQS = [250, 500, 1000, 2000, 3000, 4000, 6000, 8000] as const;
export type TuningFreq = (typeof TUNING_TEST_FREQS)[number];
export type Ear = "left" | "right";
export const EARS: readonly Ear[] = ["left", "right"];

/** Presentation order within one ear: start in the comfortable mid range, then go up, then down. */
export const TUNING_TEST_ORDER: readonly TuningFreq[] = [1000, 2000, 3000, 4000, 6000, 8000, 500, 250];

/** Tone level range in dBFS. The top stays well below full scale for comfort. */
export const LEVEL_MIN_DB = -90;
export const LEVEL_MAX_DB = -15;
export const START_LEVEL_DB = -40;
export const STEP_DOWN_DB = 10;
export const STEP_UP_DB = 5;
export const MAX_TRIALS = 10;

/** Largest boost the layer may add at any band. */
export const MAX_BOOST_DB = 6;
/** The app's EQ gain limits. */
export const EQ_GAIN_MIN_DB = -12;
export const EQ_GAIN_MAX_DB = 12;

/**
 * Approximate typical threshold of hearing relative to 1 kHz (the familiar shape of
 * equal-loudness threshold curves). Subtracting it means a typical listener gets a flat
 * layer instead of a bass and air boost from the ear's normal sensitivity.
 */
export const TYPICAL_THRESHOLD_DB: Readonly<Record<TuningFreq, number>> = {
  250: 9,
  500: 2,
  1000: 0,
  2000: -3.5,
  3000: -8,
  4000: -7.5,
  6000: 2,
  8000: 10,
};

// ---------------------------------------------------------------------------
// Staircase
// ---------------------------------------------------------------------------

export interface Staircase {
  level: number;
  trials: number;
  /** Answer to the previous presentation; null before the first one. */
  lastHeard: boolean | null;
  /** Levels heard right after a miss (ascending run). */
  ascendingHits: number[];
  lowestHeard: number | null;
  floorHits: number;
  ceilingMisses: number;
  done: boolean;
  /**
   * Final threshold in dBFS once done. Null means "not measured": the tone was never
   * heard, even at LEVEL_MAX_DB, so there is no threshold to use.
   */
  threshold: number | null;
}

export function createStaircase(start = START_LEVEL_DB): Staircase {
  return {
    level: clampNum(start, LEVEL_MIN_DB, LEVEL_MAX_DB),
    trials: 0,
    lastHeard: null,
    ascendingHits: [],
    lowestHeard: null,
    floorHits: 0,
    ceilingMisses: 0,
    done: false,
    threshold: null,
  };
}

function finish(s: Staircase, threshold: number | null): Staircase {
  return { ...s, done: true, threshold };
}

/** Feed one answer ("I hear it" = true) and get the next state. */
export function stepStaircase(prev: Staircase, heard: boolean): Staircase {
  if (prev.done) return prev;
  const level = prev.level;
  let s: Staircase = { ...prev, trials: prev.trials + 1, lastHeard: heard };

  if (heard) {
    s.lowestHeard = s.lowestHeard === null ? level : Math.min(s.lowestHeard, level);
    if (prev.lastHeard === false) {
      s.ascendingHits = [...prev.ascendingHits, level];
      const repeats = s.ascendingHits.filter((l) => l === level).length;
      if (repeats >= 2) return finish(s, level);
      if (s.ascendingHits.length >= 3) return finish(s, mean(s.ascendingHits.slice(-3)));
    }
    if (level <= LEVEL_MIN_DB) {
      s.floorHits = prev.floorHits + 1;
      if (s.floorHits >= 2) return finish(s, LEVEL_MIN_DB);
    }
    s.level = Math.max(LEVEL_MIN_DB, level - STEP_DOWN_DB);
  } else {
    if (level >= LEVEL_MAX_DB) {
      s.ceilingMisses = prev.ceilingMisses + 1;
      // Never heard even at the top level: not a measurement. A tone that *was* heard at
      // the top level keeps that level as its threshold.
      if (s.ceilingMisses >= 2) return finish(s, s.lowestHeard);
    }
    s.level = Math.min(LEVEL_MAX_DB, level + STEP_UP_DB);
  }

  if (s.trials >= MAX_TRIALS) {
    s = finish(
      s,
      s.ascendingHits.length > 0 ? mean(s.ascendingHits) : s.lowestHeard,
    );
  }
  return s;
}

// ---------------------------------------------------------------------------
// Thresholds → curve
// ---------------------------------------------------------------------------

/** Measured thresholds (dBFS) per ear, indexed like TUNING_TEST_FREQS; null = not measured. */
export interface TuningThresholds {
  left: (number | null)[];
  right: (number | null)[];
}

export function emptyThresholds(): TuningThresholds {
  return {
    left: TUNING_TEST_FREQS.map(() => null),
    right: TUNING_TEST_FREQS.map(() => null),
  };
}

const isMeasured = (v: number | null | undefined): v is number =>
  typeof v === "number" && Number.isFinite(v);

/** True when at least one tone produced a threshold, so a curve is worth saving. */
export function hasUsableMeasurements(thr: TuningThresholds): boolean {
  return [...thr.left, ...thr.right].some(isMeasured);
}

/** Linear interpolation over log2(frequency), holding the end values. */
function interpLog(xs: readonly number[], ys: readonly number[], f: number): number {
  if (xs.length === 0) return 0;
  if (f <= xs[0]) return ys[0];
  if (f >= xs[xs.length - 1]) return ys[ys.length - 1];
  for (let i = 1; i < xs.length; i++) {
    if (f <= xs[i]) {
      const t = (Math.log2(f) - Math.log2(xs[i - 1])) / (Math.log2(xs[i]) - Math.log2(xs[i - 1]));
      return ys[i - 1] + t * (ys[i] - ys[i - 1]);
    }
  }
  return ys[ys.length - 1];
}

/**
 * Turn thresholds into a 10-band boost curve at DEFAULT_FREQUENCIES.
 *
 * 1. Each band's deviation = mean threshold of both ears − typical threshold shape.
 * 2. Loss is measured relative to the best-heard band, so overall volume does not matter.
 * 3. Half of the loss is compensated (a gentle, widely used fitting rule), capped at MAX_BOOST_DB.
 * 4. Mapped onto the EQ bands (fading out below 250 Hz, halving at 16 kHz) and smoothed.
 */
export function thresholdsToCurve(thr: TuningThresholds, maxBoost = MAX_BOOST_DB): number[] {
  // Unmeasured frequencies (never heard in either ear) get no boost.
  const xs: number[] = [...TUNING_TEST_FREQS];
  const devs: (number | null)[] = TUNING_TEST_FREQS.map((f, i) => {
    const vals = [thr.left[i], thr.right[i]].filter(isMeasured);
    return vals.length === 0 ? null : mean(vals) - TYPICAL_THRESHOLD_DB[f];
  });
  const measured = devs.filter(isMeasured);
  if (measured.length === 0) return DEFAULT_FREQUENCIES.map(() => 0);

  const best = Math.min(...measured);
  const boosts = devs.map((d) =>
    d === null ? 0 : Math.min(maxBoost, Math.max(0, (d - best) * 0.5)),
  );

  const lowAnchor = TUNING_TEST_FREQS[0];
  const highAnchor = TUNING_TEST_FREQS[TUNING_TEST_FREQS.length - 1];
  const raw = DEFAULT_FREQUENCIES.map((f) => {
    const v = interpLog(xs, boosts, f);
    if (f < lowAnchor) {
      const taper = Math.max(0, Math.min(1, Math.log2(f / 32) / Math.log2(lowAnchor / 32)));
      return v * taper;
    }
    if (f > highAnchor) return v * 0.5;
    return v;
  });

  const smoothed = raw.map((v, i) => {
    const a = raw[Math.max(0, i - 1)];
    const c = raw[Math.min(raw.length - 1, i + 1)];
    return 0.25 * a + 0.5 * v + 0.25 * c;
  });
  return smoothed.map((v) => round1(Math.min(maxBoost, Math.max(0, v))));
}

// ---------------------------------------------------------------------------
// Layering onto the live PEQ
// ---------------------------------------------------------------------------

/** Layer gain (dB) at any frequency, interpolated from the 10-band layer. */
export function layerGainAt(layer: readonly number[], freq: number): number {
  if (layer.length !== DEFAULT_FREQUENCIES.length) return 0;
  return interpLog(DEFAULT_FREQUENCIES, layer, freq);
}

/** Bands closer than this (in octaves) overlap and share the layer's boost. */
export const LAYER_OVERLAP_OCTAVES = 1 / 3;

/**
 * Add the personal layer (scaled by `amount`, 0..1) to each band at the band's own
 * frequency, clamped to the EQ gain limits. A disabled band that would carry a boost is
 * switched on with only the layer's gain, so the compensation is never lost.
 *
 * Bands within LAYER_OVERLAP_OCTAVES of each other stack their filters, so the boost is
 * divided among them instead of being added once per band.
 */
export function applyTuningLayer(bands: EqBand[], layer: readonly number[], amount: number): EqBand[] {
  const k = Math.max(0, Math.min(1, Number.isFinite(amount) ? amount : 0));
  if (k === 0) return bands;
  const share = bands.map(
    (b) =>
      bands.filter(
        (o) =>
          o.freq > 0 && b.freq > 0 && Math.abs(Math.log2(o.freq / b.freq)) < LAYER_OVERLAP_OCTAVES,
      ).length || 1,
  );
  return bands.map((b, i) => {
    const add = (layerGainAt(layer, b.freq) * k) / share[i];
    if (Math.abs(add) < 0.05) return b;
    const base = b.enabled ? b.gain : 0;
    return {
      ...b,
      enabled: true,
      gain: round1(Math.max(EQ_GAIN_MIN_DB, Math.min(EQ_GAIN_MAX_DB, base + add))),
    };
  });
}

// ---------------------------------------------------------------------------
// Test plan & persistence
// ---------------------------------------------------------------------------

export interface TuningTrack {
  ear: Ear;
  freq: TuningFreq;
}

/** All tracks in presentation order: left ear first, then right. */
export function tuningTracks(): TuningTrack[] {
  return EARS.flatMap((ear) => TUNING_TEST_ORDER.map((freq) => ({ ear, freq })));
}

export function recordThreshold(
  thr: TuningThresholds,
  track: TuningTrack,
  /** null = not measured (never heard). */
  value: number | null,
): TuningThresholds {
  const idx = TUNING_TEST_FREQS.indexOf(track.freq);
  const next = { left: [...thr.left], right: [...thr.right] };
  next[track.ear][idx] = value;
  return next;
}

export interface StoredTuning {
  v: 1;
  measuredAt: number;
  thresholds: TuningThresholds;
  curve: number[];
  enabled: boolean;
  /** 0..1 */
  amount: number;
}

export interface DeviceIdentityParts {
  chipset: string;
  serial?: string | null;
  address?: string | null;
  model?: string | null;
}

/** FNV-1a 32-bit, hex. Keeps raw serials and addresses out of storage key names. */
export function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/**
 * Stable per-device id: the Bluetooth address when known, else a real-looking serial
 * (replica serials are often cloned, so the address goes first). Returns null when
 * neither exists: a model alone would make two units of one model share a result, so
 * the caller keeps the tuning for the session only. Hashed, prefixed by chipset.
 */
export function deviceStorageId(parts: DeviceIdentityParts | null): string | null {
  if (!parts) return null;
  const clean = (v: string | null | undefined) => {
    const t = (v ?? "").trim();
    // Placeholders such as "000000" or "00:00:00:00:00:00" identify nothing.
    const bare = t.replace(/[:\-\s]/g, "");
    return bare && !/^(.)\1*$/.test(bare) ? t : "";
  };
  const address = clean(parts.address);
  const serial = clean(parts.serial);
  const basis = address ? `a:${address.toLowerCase()}` : serial ? `s:${serial}` : null;
  if (!basis) return null;
  return `${parts.chipset}-${fnv1a(`${parts.chipset}|${basis}`)}`;
}

export const TUNING_STORE_PREFIX = "airreps.tuning.v1.";

export function tuningStorageKey(deviceId: string): string {
  return `${TUNING_STORE_PREFIX}${deviceId}`;
}

export function parseStoredTuning(raw: string | null): StoredTuning | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Partial<StoredTuning>;
    const n = TUNING_TEST_FREQS.length;
    const okArr = (a: unknown) =>
      Array.isArray(a) && a.length === n && a.every((x) => x === null || typeof x === "number");
    if (
      v.v !== 1 ||
      typeof v.measuredAt !== "number" ||
      !v.thresholds ||
      !okArr(v.thresholds.left) ||
      !okArr(v.thresholds.right) ||
      !Array.isArray(v.curve) ||
      v.curve.length !== DEFAULT_FREQUENCIES.length ||
      !v.curve.every((x) => typeof x === "number" && Number.isFinite(x))
    ) {
      return null;
    }
    return {
      v: 1,
      measuredAt: v.measuredAt,
      thresholds: v.thresholds,
      curve: v.curve.map((x) => Math.max(0, Math.min(MAX_BOOST_DB, x))),
      enabled: v.enabled !== false,
      amount: typeof v.amount === "number" ? Math.max(0, Math.min(1, v.amount)) : 1,
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------

function mean(xs: readonly number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length;
}

function round1(v: number): number {
  const r = Math.round(v * 10) / 10;
  return Object.is(r, -0) ? 0 : r;
}

function clampNum(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}
