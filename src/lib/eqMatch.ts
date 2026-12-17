/**
 * "Best match": rank EQ presets by how similar their shape is to a target curve
 * (the current curve, or a saved personal one).
 *
 * Both curves are sampled as frequency responses on the same points, so custom band
 * frequencies, Q and shelves are compared fairly. The mean difference is removed
 * first: a preset that is the same shape but 2 dB louder overall is still a match,
 * because overall level is just volume. What remains is the RMS dB difference.
 */
import {
  DEFAULT_FREQUENCIES,
  computeFrequencyResponse,
  createDefaultBands,
  type EqBand,
  type EqPreset,
} from "./peq";

/** RMS dB difference at which the match score reaches 0 %. */
export const MATCH_ZERO_DB = 6;

/** Target as full bands, or as 10 gains on the default band layout. */
export type EqTarget = EqBand[] | readonly number[];

function toBands(target: EqTarget): EqBand[] {
  return typeof target[0] === "number" || target.length === 0
    ? createDefaultBands([...(target as readonly number[])])
    : (target as EqBand[]);
}

/** Log-spaced sample points, 32 Hz–16 kHz (the span of the default bands). */
export function matchFrequencies(count = 31): number[] {
  const lo = Math.log10(DEFAULT_FREQUENCIES[0]);
  const hi = Math.log10(DEFAULT_FREQUENCIES[DEFAULT_FREQUENCIES.length - 1]);
  return Array.from({ length: count }, (_, i) => 10 ** (lo + ((hi - lo) * i) / (count - 1)));
}

/** RMS of (a − b) after removing the mean offset. Arrays must be the same length. */
export function offsetFreeRmsDb(a: readonly number[], b: readonly number[]): number {
  const n = Math.min(a.length, b.length);
  if (n === 0) return 0;
  const diff = Array.from({ length: n }, (_, i) => a[i] - b[i]);
  const mean = diff.reduce((s, d) => s + d, 0) / n;
  const sq = diff.reduce((s, d) => s + (d - mean) ** 2, 0) / n;
  return Math.sqrt(sq);
}

/** Map an RMS difference to 0–100 %: 0 dB → 100 %, `MATCH_ZERO_DB` or more → 0 %. */
export function matchPercent(rmsDb: number, zeroDb = MATCH_ZERO_DB): number {
  return Math.round(Math.max(0, Math.min(1, 1 - rmsDb / zeroDb)) * 100);
}

export interface PresetMatch {
  preset: EqPreset;
  rmsDb: number;
  percent: number;
}

export function rankPresetsByMatch(
  target: EqTarget,
  presets: readonly EqPreset[],
  opts: { frequencies?: number[]; exclude?: (p: EqPreset) => boolean } = {},
): PresetMatch[] {
  const freqs = opts.frequencies ?? matchFrequencies();
  const targetCurve = computeFrequencyResponse(toBands(target), freqs);
  return presets
    .filter((p) => !opts.exclude?.(p))
    .map((preset) => {
      const curve = computeFrequencyResponse(createDefaultBands(preset.gains), freqs);
      const rmsDb = offsetFreeRmsDb(targetCurve, curve);
      return { preset, rmsDb, percent: matchPercent(rmsDb) };
    })
    .sort((a, b) => a.rmsDb - b.rmsDb);
}
