/**
 * Find My Sound: a short series of A/B listening picks that converges on a personal
 * 10-band EQ.
 *
 * Pure maths only (testable without Web Audio):
 *   - four broad tone controls (bass, mids, presence, treble), each a fixed 10-band shape,
 *   - an adaptive bisection search: each round compares the current estimate nudged down
 *     vs. up on one control, and the pick halves that control's remaining interval,
 *   - a loudness-match helper so the louder variant does not win just for being louder
 *     (K-weighting approximation over a pink-noise-like music spectrum).
 */

import { DEFAULT_FREQUENCIES, computeFrequencyResponse, createDefaultBands, type EqBand } from "./peq";

export type SoundDim = "bass" | "mids" | "presence" | "treble";
export const SOUND_DIMS: readonly SoundDim[] = ["bass", "mids", "presence", "treble"];

/** Per-band weight of each control at DEFAULT_FREQUENCIES (32 Hz … 16 kHz). */
export const DIM_SHAPES: Readonly<Record<SoundDim, readonly number[]>> = {
  bass: [1, 1, 0.8, 0.35, 0, 0, 0, 0, 0, 0],
  mids: [0, 0, 0.15, 0.6, 1, 0.8, 0.25, 0, 0, 0],
  presence: [0, 0, 0, 0, 0, 0.2, 0.8, 1, 0.35, 0],
  treble: [0, 0, 0, 0, 0, 0, 0, 0.25, 1, 1],
};

/** Each control searches within ±SEARCH_RANGE_DB. */
export const SEARCH_RANGE_DB = 6;
export const DEFAULT_ROUNDS = 10;

/** Which control each round explores; bass and treble get the extra rounds. */
const ROUND_ORDER: readonly SoundDim[] = ["bass", "treble", "mids", "presence"];

export type DimValues = Record<SoundDim, number>;

export interface Interval {
  lo: number;
  hi: number;
}

export interface SoundSearch {
  intervals: Record<SoundDim, Interval>;
  round: number;
  totalRounds: number;
  history: RoundAnswer[];
}

export interface RoundPlan {
  round: number;
  dim: SoundDim;
  /** Control value of the "less" and "more" variants. */
  low: number;
  high: number;
  lowGains: number[];
  highGains: number[];
  /** Random side assignment: true when A plays the "less" variant. */
  aIsLow: boolean;
}

export type Pick = "a" | "b" | "same";

export interface RoundAnswer {
  dim: SoundDim;
  low: number;
  high: number;
  chose: "low" | "high" | "same";
}

export function createSearch(totalRounds = DEFAULT_ROUNDS, range = SEARCH_RANGE_DB): SoundSearch {
  const iv = () => ({ lo: -range, hi: range });
  return {
    intervals: { bass: iv(), mids: iv(), presence: iv(), treble: iv() },
    round: 0,
    totalRounds: Math.max(1, Math.floor(totalRounds)),
    history: [],
  };
}

export function dimForRound(round: number): SoundDim {
  return ROUND_ORDER[((round % ROUND_ORDER.length) + ROUND_ORDER.length) % ROUND_ORDER.length];
}

export function estimate(search: SoundSearch): DimValues {
  const mid = (d: SoundDim) => (search.intervals[d].lo + search.intervals[d].hi) / 2;
  return { bass: mid("bass"), mids: mid("mids"), presence: mid("presence"), treble: mid("treble") };
}

/** Combine control values into 10 band gains (dB), clamped to ±12 and rounded to 0.1 dB. */
export function gainsFor(values: DimValues): number[] {
  return DEFAULT_FREQUENCIES.map((_, i) => {
    let g = 0;
    for (const d of SOUND_DIMS) g += values[d] * DIM_SHAPES[d][i];
    const r = Math.round(Math.max(-12, Math.min(12, g)) * 10) / 10;
    return Object.is(r, -0) ? 0 : r;
  });
}

export function isDone(search: SoundSearch): boolean {
  return search.round >= search.totalRounds;
}

/** The next comparison, or null once all rounds are answered. */
export function planRound(search: SoundSearch, rng: () => number = Math.random): RoundPlan | null {
  if (isDone(search)) return null;
  const dim = dimForRound(search.round);
  const { lo, hi } = search.intervals[dim];
  const mid = (lo + hi) / 2;
  const step = (hi - lo) / 4;
  const est = estimate(search);
  const low = mid - step;
  const high = mid + step;
  return {
    round: search.round,
    dim,
    low,
    high,
    lowGains: gainsFor({ ...est, [dim]: low }),
    highGains: gainsFor({ ...est, [dim]: high }),
    aIsLow: rng() < 0.5,
  };
}

/**
 * Apply a pick. Preferring "less" keeps the lower half of the interval, "more" the upper
 * half; "same" keeps the middle half, so the estimate stays put but becomes more certain.
 */
export function answerRound(search: SoundSearch, plan: RoundPlan, pick: Pick): SoundSearch {
  if (isDone(search) || plan.round !== search.round) return search;
  const { lo, hi } = search.intervals[plan.dim];
  const mid = (lo + hi) / 2;
  const quarter = (hi - lo) / 4;
  const chose: RoundAnswer["chose"] =
    pick === "same" ? "same" : (pick === "a") === plan.aIsLow ? "low" : "high";
  const next: Interval =
    chose === "low" ? { lo, hi: mid } : chose === "high" ? { lo: mid, hi } : { lo: lo + quarter, hi: hi - quarter };
  return {
    ...search,
    intervals: { ...search.intervals, [plan.dim]: next },
    round: search.round + 1,
    history: [...search.history, { dim: plan.dim, low: plan.low, high: plan.high, chose }],
  };
}

export function finalGains(search: SoundSearch): number[] {
  return gainsFor(estimate(search));
}

export function finalBands(search: SoundSearch): EqBand[] {
  return createDefaultBands(finalGains(search));
}

// ---------------------------------------------------------------------------
// Loudness matching
// ---------------------------------------------------------------------------

/**
 * Approximate ITU-R BS.1770 K-weighting magnitude (dB): a ~+4 dB high shelf around
 * 1.5 kHz and a second-order high-pass near 38 Hz.
 */
export function kWeightingDb(f: number): number {
  const rs = (f / 1500) ** 2;
  const shelfDb = (4 * rs) / (1 + rs);
  const r = f / 38;
  const q = 0.5;
  const hpPow = r ** 4 / ((1 - r * r) ** 2 + (r / q) ** 2);
  return shelfDb + 10 * Math.log10(Math.max(1e-12, hpPow));
}

/** Log-spaced analysis grid, 20 Hz – 20 kHz. */
export function loudnessGrid(points = 96): number[] {
  const a = Math.log10(20);
  const b = Math.log10(20000);
  return Array.from({ length: points }, (_, i) => 10 ** (a + ((b - a) * i) / (points - 1)));
}

/**
 * Loudness change (dB) caused by an EQ response, assuming music with a roughly pink
 * spectrum (equal energy per octave, i.e. equal weight per log-spaced grid point), seen
 * through the K-weighting. `sourceDb` optionally tilts that assumed spectrum.
 */
export function loudnessOffsetDb(
  responseDb: readonly number[],
  freqs: readonly number[],
  sourceDb?: readonly number[],
): number {
  let num = 0;
  let den = 0;
  for (let i = 0; i < freqs.length; i++) {
    const w = 10 ** ((kWeightingDb(freqs[i]) + (sourceDb?.[i] ?? 0)) / 10);
    num += w * 10 ** ((responseDb[i] ?? 0) / 10);
    den += w;
  }
  if (den <= 0) return 0;
  return 10 * Math.log10(num / den);
}

const GRID = loudnessGrid();

/** Gain (dB) to apply after an EQ so it plays about as loud as no EQ. */
export function loudnessMatchDb(bands: EqBand[], sampleRate = 48000): number {
  return -loudnessOffsetDb(computeFrequencyResponse(bands, GRID, sampleRate), GRID);
}

// ---------------------------------------------------------------------------
// File size guard
// ---------------------------------------------------------------------------

/** Compressed files above this would decode into far too much PCM for a short test. */
// ~6 min at 128 kbps: bounds decoded PCM to roughly 150 MB at 48 kHz stereo.
export const MAX_COMPRESSED_AUDIO_BYTES = 6 * 1024 * 1024;
/** Longest uncompressed WAV accepted (a little over 2 minutes). */
export const MAX_WAV_SECONDS = 130;

/** Duration of a PCM WAV in seconds from its header, or null when it is not one. */
export function wavDurationSec(size: number, header: Uint8Array): number | null {
  const ascii = (o: number) => String.fromCharCode(...header.subarray(o, o + 4));
  if (header.length < 36 || ascii(0) !== "RIFF" || ascii(8) !== "WAVE") return null;
  const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
  let off = 12;
  while (off + 8 <= header.length) {
    const id = ascii(off);
    const chunkSize = view.getUint32(off + 4, true);
    if (id === "fmt ") {
      if (off + 20 > header.length) return null;
      const format = view.getUint16(off + 8, true);
      const byteRate = view.getUint32(off + 16, true);
      // 1 = integer PCM, 3 = float, 0xFFFE = extensible (PCM in practice).
      if (![1, 3, 0xfffe].includes(format) || byteRate <= 0) return null;
      return size / byteRate;
    }
    off += 8 + chunkSize + (chunkSize % 2);
  }
  return null;
}

/**
 * Cheap pre-decode guard: compressed files up to MAX_COMPRESSED_AUDIO_BYTES; larger
 * files only when they are uncompressed WAV of at most MAX_WAV_SECONDS.
 */
export function audioFileFitsBudget(size: number, header: Uint8Array): boolean {
  if (size <= MAX_COMPRESSED_AUDIO_BYTES) return true;
  const dur = wavDurationSec(size, header);
  return dur !== null && dur <= MAX_WAV_SECONDS;
}

/** RMS level (dBFS) of an audio block, for checks and meters. */
export function rmsDb(samples: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
  const rms = samples.length > 0 ? Math.sqrt(sum / samples.length) : 0;
  return 20 * Math.log10(Math.max(1e-9, rms));
}
