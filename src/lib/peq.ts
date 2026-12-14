/**
 * Airoha 10-band Parametric Equalizer (PEQ) engine.
 *
 * Math & binary layout verified directly against FlyCC's `libnative-peq.so`
 * (`band_pass`, `generate_cofe`, `get_cofe_count`), `AirohaPeqMgr.java`,
 * `PeqStageRealTimeUpdate.java`, and real AB157x `865.10` firmware NVKEYs (`0xE410..0xE436`):
 *   - Peaking / shelf EQ: RBJ Audio EQ Cookbook biquads (b0, b1, b2, a1, a2)
 *   - Fixed-point packing per band (10 int16 shorts):
 *       b0 (Q31), b1 (Q30), b2 (Q31), +a1 (Q30), +a2 (Q31) — each split (hi16, lo16)
 *       (per-band numerator scaling prevents Q31/Q30 clipping on positive boosts,
 *       with the accumulated scale folded into the Q26 master rescale gain)
 *   - Master rescale gain: Q26 split (hi16, lo16)
 *   - Total shorts per sample rate = 10 * numBands + 3
 *   - Sent live over RACE 0x0E03 (DSP_REALTIME_PEQ) for 44.1 kHz (id=1) & 48 kHz (id=2),
 *     and saved persistently to chip-specific NVKEYs on both Agent & Partner:
 *       - AB157x / AB158x / AB1568_V3: coef `0xE42C..0xE42F`, group table `0xE402` (via `0xE401`)
 *       - AB1562 / legacy:             coef `0xF27C..0xF27F`, group table `0xF234` (via `0xF233`)
 */

import {
  RACE_CMD,
  RACE_TYPE_RESPONSE,
  RaceClient,
  type PeerDestination,
  buildRaceFrame,
  buildWriteNvkeyFrame,
} from "./race";

export type BandFilterType = "peaking" | "lowshelf" | "highshelf";

export interface EqBand {
  freq: number; // Hz (20..20000)
  gain: number; // dB (-12..+12)
  q: number; // Q factor (0.3..10)
  type: BandFilterType;
  enabled: boolean;
}

export interface EqPreset {
  id: string;
  name: string;
  description: string;
  gains: number[]; // 10 band gains in dB
}

export const DEFAULT_FREQUENCIES = [
  32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000,
] as const;

export const CURATED_PRESETS: EqPreset[] = [
  {
    id: "flat",
    name: "Flat",
    description: "Neutral reference with 0 dB across all 10 bands",
    gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  {
    id: "airpods-target",
    name: "Pro 3 Balanced",
    description: "Tight sub-bass, clean mids, smooth upper treble",
    gains: [2.0, 1.5, 0.5, -1.0, -0.5, 0.5, 1.5, 1.0, 0.5, 1.0],
  },
  {
    id: "bass-boost",
    name: "Deep Bass",
    description: "Punchy low end without muddying vocals",
    gains: [5.5, 4.5, 2.5, 0.0, -1.0, 0.0, 0.5, 1.0, 1.0, 0.5],
  },
  {
    id: "vocal",
    name: "Vocal Clarity",
    description: "Forward voices and podcasts, reduced boominess",
    gains: [-2.0, -1.5, -0.5, 0.5, 2.0, 3.0, 3.5, 2.0, 0.5, 0.0],
  },
  {
    id: "v-shape",
    name: "Energetic V",
    description: "Lively lows and crisp sparkling highs",
    gains: [4.5, 3.5, 1.5, -1.5, -2.0, -1.0, 1.5, 3.0, 4.0, 3.0],
  },
  {
    id: "treble-smooth",
    name: "Warm & Smooth",
    description: "Tames harsh sibilance for long listening sessions",
    gains: [1.5, 2.0, 1.5, 1.0, 0.0, -0.5, -1.5, -2.5, -2.0, -1.5],
  },
];

export function createDefaultBands(
  gains: number[] = CURATED_PRESETS[0].gains,
): EqBand[] {
  return DEFAULT_FREQUENCIES.map((freq, idx) => ({
    freq,
    gain: gains[idx] ?? 0,
    q: idx === 0 || idx === 9 ? 1.0 : 1.41,
    type: "peaking",
    enabled: true,
  }));
}

/** Encode a 10-band EQ curve into a compact shareable code for AirReps Discord. */
export function encodeEqShareCode(bands: EqBand[], name = "Custom"): string {
  const compact = bands.map((b) => {
    const base: Array<number | string> = [
      Math.round(b.freq),
      Math.round(b.gain * 10) / 10,
      Math.round(b.q * 100) / 100,
      b.enabled ? 1 : 0,
    ];
    if (b.type === "lowshelf") base.push("ls");
    else if (b.type === "highshelf") base.push("hs");
    return base;
  });
  const json = JSON.stringify({ v: 1, n: name.slice(0, 24), b: compact });
  return `AIRREPS-EQ1:${btoa(unescape(encodeURIComponent(json)))}`;
}

/** Decode a shareable AirReps Discord EQ code back into EqBand[]. */
export function decodeEqShareCode(code: string): {
  name: string;
  bands: EqBand[];
} {
  const trimmed = code.trim();
  const prefix = "AIRREPS-EQ1:";
  if (!trimmed.startsWith(prefix)) {
    throw new Error("Code must start with AIRREPS-EQ1:");
  }
  const raw = decodeURIComponent(escape(atob(trimmed.slice(prefix.length))));
  const parsed = JSON.parse(raw) as {
    v: number;
    n?: string;
    b: Array<Array<number | string>>;
  };
  if (
    !Array.isArray(parsed.b) ||
    parsed.b.length === 0 ||
    parsed.b.length > 10
  ) {
    throw new Error("Invalid EQ band array");
  }
  const bands: EqBand[] = parsed.b.map((row, idx) => {
    const rawType = typeof row[4] === "string" ? row[4].toLowerCase() : "";
    const type: BandFilterType =
      rawType === "ls" || rawType === "lowshelf"
        ? "lowshelf"
        : rawType === "hs" || rawType === "highshelf"
          ? "highshelf"
          : "peaking";
    return {
      freq: Math.max(
        20,
        Math.min(20000, Number(row[0]) || DEFAULT_FREQUENCIES[idx] || 1000),
      ),
      gain: Math.max(-12, Math.min(12, Number(row[1]) || 0)),
      q: Math.max(0.3, Math.min(10, Number(row[2]) || 1.41)),
      type,
      enabled: row[3] !== 0,
    };
  });
  return { name: parsed.n || "Imported", bands };
}

export interface DecodedEqImport {
  format: "share-code" | "autoeq";
  name: string;
  bands: EqBand[];
  /** Parsed `Preamp:` value in dB when present in an EqualizerAPO / AutoEQ file. */
  preampDb: number | null;
  /** Number of valid filters beyond Airoha’s 10-band limit that were omitted. */
  truncatedCount: number;
  /** Number of recognized non-PEQ filter lines (e.g. LP/HP/NO/BP) that were skipped. */
  skippedUnsupported: number;
}

export const MAX_EQ_IMPORT_CHARS = 128 * 1024;

function parseLocaleFloat(token: string): number {
  return Number(token.replace(",", "."));
}

function trimEdgeHyphens(s: string): string {
  let start = 0;
  let end = s.length;
  while (start < end && (s[start] === "-" || /\s/.test(s[start]))) start++;
  while (end > start && (s[end - 1] === "-" || /\s/.test(s[end - 1]))) end--;
  return s.slice(start, end);
}

function stripInlineComment(line: string): string {
  const hashIdx = line.indexOf("#");
  const slashIdx = line.indexOf("//");
  let cut = -1;
  if (hashIdx !== -1 && slashIdx !== -1) cut = Math.min(hashIdx, slashIdx);
  else if (hashIdx !== -1) cut = hashIdx;
  else if (slashIdx !== -1) cut = slashIdx;
  return (cut === -1 ? line : line.slice(0, cut)).trim();
}

function sanitizeImportedName(raw?: string | null): string {
  if (!raw) return "";
  const cleaned = raw
    .replace(/\.txt$/i, "")
    .replace(/_+/g, " ")
    .replace(/\b(Parametric\s*EQ|Auto\s*Eq|Equalizer\s*APO|PEQ)\b/gi, "")
    .replace(/\s+-\s+/g, " ")
    .replace(/\s+/g, " ");
  return trimEdgeHyphens(cleaned).slice(0, 24).trim();
}

/**
 * Parse AutoEQ / Squiglink / EqualizerAPO / Peace Parametric EQ `.txt` text into `EqBand[]`.
 *
 * Supports standard lines such as:
 *   `Preamp: -4.2 dB`
 *   `Filter 1: ON PK Fc 250 Hz Gain -1.0 dB Q 1.41`
 *   `Filter 2: ON LSC Fc 105 Hz Gain 3.5 dB Q 0.71`
 *   `Filter 3: ON HSC Fc 8000 Hz Gain -1.5 dB Q 0.70`
 */
export function decodeAutoEqText(
  text: string,
  fallbackName?: string,
): DecodedEqImport {
  if (text.length > MAX_EQ_IMPORT_CHARS) {
    throw new Error("EQ import text is too large (max 128 KB).");
  }
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  let preampDb: number | null = null;
  let commentName = "";
  let sawGraphicEq = false;
  let skippedUnsupported = 0;

  const parsed: EqBand[] = [];

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    if (trimmed.startsWith("#") || trimmed.startsWith("//")) {
      if (!commentName) {
        const candidate = trimmed.replace(/^(?:#+|\/\/)\s*/, "").trim();
        if (
          candidate &&
          !/^[-=*_]+$/.test(candidate) &&
          !/^https?:\/\//i.test(candidate)
        ) {
          commentName = sanitizeImportedName(candidate);
        }
      }
      continue;
    }

    // Strip inline comments linearly (no quadratic regex backtracking)
    const line = stripInlineComment(trimmed);
    if (!line) continue;

    if (/^GraphicEQ\s*:/i.test(line)) {
      sawGraphicEq = true;
      continue;
    }

    const preampMatch =
      /^Preamp\s*:\s*([+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+))\s*(?:dB)?$/i.exec(line);
    if (preampMatch) {
      const val = parseLocaleFloat(preampMatch[1]);
      if (Number.isFinite(val)) preampDb = Math.round(val * 10) / 10;
      continue;
    }

    const filterMatch =
      /^Filter(?:\s+\d+)?\s*:\s*(ON|OFF)\s+([A-Za-z_]+)(?:\s+(?:\d+(?:[.,]\d+)?|[.,]\d+)\s*dB)?\s*(.*)$/i.exec(
        line,
      );
    if (!filterMatch) continue;

    const enabled = filterMatch[1].toUpperCase() === "ON";
    const typeToken = filterMatch[2].toUpperCase();
    const rest = filterMatch[3] ?? "";

    if (typeToken === "NONE") continue;

    let type: BandFilterType;
    if (typeToken === "PK" || typeToken === "PEQ" || typeToken === "PEAKING") {
      type = "peaking";
    } else if (
      typeToken === "LS" ||
      typeToken === "LSC" ||
      typeToken === "LSQ" ||
      typeToken === "LOWSHELF" ||
      typeToken === "LOW_SHELF"
    ) {
      type = "lowshelf";
    } else if (
      typeToken === "HS" ||
      typeToken === "HSC" ||
      typeToken === "HSQ" ||
      typeToken === "HIGHSHELF" ||
      typeToken === "HIGH_SHELF"
    ) {
      type = "highshelf";
    } else {
      skippedUnsupported += 1;
      continue;
    }

    const fcMatch =
      /\bFc\s+([+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+))\s*(k)?(?:Hz)?(?=\s|$)/i.exec(
        rest,
      );
    const gainMatch =
      /\bGain\s+([+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+))\s*(?:dB)?(?=\s|$)/i.exec(
        rest,
      );
    const qMatch =
      /\bQ\s+([+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+))(?=\s|$)/i.exec(rest);
    const bwMatch =
      /\bBW\s+Oct\s+([+-]?(?:\d+(?:[.,]\d+)?|[.,]\d+))(?=\s|$)/i.exec(rest);

    if (!fcMatch || !gainMatch) continue;

    const rawFreq = parseLocaleFloat(fcMatch[1]);
    const freq = fcMatch[2] ? rawFreq * 1000 : rawFreq;
    const gain = parseLocaleFloat(gainMatch[1]);
    const rawQ = qMatch ? parseLocaleFloat(qMatch[1]) : NaN;
    const rawBw = bwMatch ? parseLocaleFloat(bwMatch[1]) : NaN;
    if (!Number.isFinite(freq) || !Number.isFinite(gain)) continue;

    const defaultQ = type === "peaking" ? 1.41 : 0.71;
    let q = defaultQ;
    if (Number.isFinite(rawQ) && rawQ > 0) {
      q = rawQ;
    } else if (Number.isFinite(rawBw) && rawBw > 0) {
      const twoPowBw = Math.pow(2, rawBw);
      const denom = twoPowBw - 1;
      if (Number.isFinite(twoPowBw) && denom > 1e-6) {
        const computed = Math.sqrt(twoPowBw) / denom;
        if (Number.isFinite(computed)) q = computed;
      }
    }

    parsed.push({
      freq: Math.max(20, Math.min(20000, Math.round(freq))),
      gain: Math.max(-12, Math.min(12, Math.round(gain * 10) / 10)),
      q: Math.max(0.3, Math.min(10, Math.round(q * 100) / 100)),
      type,
      enabled,
    });
  }

  if (parsed.length === 0) {
    if (sawGraphicEq) {
      throw new Error(
        "GraphicEQ format isn’t supported — export Parametric EQ (Filter 1: ON PK …) instead.",
      );
    }
    if (skippedUnsupported > 0) {
      throw new Error(
        "Only unsupported filter types (e.g. LP/HP/Notch) were found — AirReps supports Peaking (PK) and Low/High Shelf (LS/HS) filters.",
      );
    }
    throw new Error(
      "Paste an AIRREPS-EQ1: share code or EqualizerAPO / AutoEQ filters (e.g. Filter 1: ON PK Fc 250 Hz Gain -1.0 dB Q 1.41).",
    );
  }

  // If more than 10 filters were provided, prefer enabled filters first before truncating to 10.
  let chosen = parsed;
  let truncatedCount = 0;
  if (parsed.length > 10) {
    const enabledOnly = parsed.filter((b) => b.enabled);
    const disabledOnly = parsed.filter((b) => !b.enabled);
    const prioritized = [...enabledOnly, ...disabledOnly];
    chosen = prioritized.slice(0, 10);
    truncatedCount = prioritized.length - 10;
  }

  const name =
    sanitizeImportedName(fallbackName) || commentName || "AutoEQ Import";

  return {
    format: "autoeq",
    name,
    bands: chosen,
    preampDb,
    truncatedCount,
    skippedUnsupported,
  };
}

/**
 * Auto-detect and decode either an `AIRREPS-EQ1:` share code or an AutoEQ / Squiglink /
 * EqualizerAPO Parametric EQ `.txt` block.
 */
export function decodeEqImport(
  input: string,
  fallbackName?: string,
): DecodedEqImport {
  if (input.length > MAX_EQ_IMPORT_CHARS) {
    throw new Error("EQ import text is too large (max 128 KB).");
  }
  const trimmed = input.trim();
  if (trimmed.startsWith("AIRREPS-EQ1:")) {
    const decoded = decodeEqShareCode(trimmed);
    return {
      format: "share-code",
      name: decoded.name,
      bands: decoded.bands,
      preampDb: null,
      truncatedCount: 0,
      skippedUnsupported: 0,
    };
  }
  return decodeAutoEqText(input, fallbackName);
}

export interface Biquad {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

/**
 * RBJ Audio EQ Cookbook biquad design (matches `libnative-peq.so` `band_pass`).
 */
export function designBiquad(band: EqBand, sampleRate: number): Biquad {
  if (!band.enabled || Math.abs(band.gain) < 0.001) {
    return { b0: 1, b1: 0, b2: 0, a1: 0, a2: 0 };
  }
  const freq = Math.max(10, Math.min(sampleRate * 0.45, band.freq));
  const q = Math.max(0.1, Math.min(20, band.q));
  const w0 = (2 * Math.PI * freq) / sampleRate;
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);
  const A = Math.pow(10, band.gain / 40);
  const alpha = sinW0 / (2 * q);

  let b0: number;
  let b1: number;
  let b2: number;
  let a0: number;
  let a1: number;
  let a2: number;

  if (band.type === "lowshelf") {
    const twoSqrtAAlpha = 2 * Math.sqrt(A) * alpha;
    b0 = A * (A + 1 - (A - 1) * cosW0 + twoSqrtAAlpha);
    b1 = 2 * A * (A - 1 - (A + 1) * cosW0);
    b2 = A * (A + 1 - (A - 1) * cosW0 - twoSqrtAAlpha);
    a0 = A + 1 + (A - 1) * cosW0 + twoSqrtAAlpha;
    a1 = -2 * (A - 1 + (A + 1) * cosW0);
    a2 = A + 1 + (A - 1) * cosW0 - twoSqrtAAlpha;
  } else if (band.type === "highshelf") {
    const twoSqrtAAlpha = 2 * Math.sqrt(A) * alpha;
    b0 = A * (A + 1 + (A - 1) * cosW0 + twoSqrtAAlpha);
    b1 = -2 * A * (A - 1 + (A + 1) * cosW0);
    b2 = A * (A + 1 + (A - 1) * cosW0 - twoSqrtAAlpha);
    a0 = A + 1 - (A - 1) * cosW0 + twoSqrtAAlpha;
    a1 = 2 * (A - 1 - (A + 1) * cosW0);
    a2 = A + 1 - (A - 1) * cosW0 - twoSqrtAAlpha;
  } else {
    // Peaking EQ (matches `_Z9band_passddddPd`)
    b0 = 1 + alpha * A;
    b1 = -2 * cosW0;
    b2 = 1 - alpha * A;
    a0 = 1 + alpha / A;
    a1 = -2 * cosW0;
    a2 = 1 - alpha / A;
  }

  return {
    b0: b0 / a0,
    b1: b1 / a0,
    b2: b2 / a0,
    a1: a1 / a0,
    a2: a2 / a0,
  };
}

/**
 * Compute combined magnitude response in dB at each frequency (for interactive EQ curve).
 */
export function computeFrequencyResponse(
  bands: EqBand[],
  frequencies: number[],
  sampleRate = 48000,
): number[] {
  const biquads = bands
    .filter((b) => b.enabled)
    .map((b) => designBiquad(b, sampleRate));
  return frequencies.map((f) => {
    const w = (2 * Math.PI * f) / sampleRate;
    const cos1 = Math.cos(w);
    const sin1 = Math.sin(w);
    const cos2 = Math.cos(2 * w);
    const sin2 = Math.sin(2 * w);

    let magSq = 1;
    for (const q of biquads) {
      const numRe = q.b0 + q.b1 * cos1 + q.b2 * cos2;
      const numIm = -(q.b1 * sin1 + q.b2 * sin2);
      const denRe = 1 + q.a1 * cos1 + q.a2 * cos2;
      const denIm = -(q.a1 * sin1 + q.a2 * sin2);
      const denMagSq = denRe * denRe + denIm * denIm;
      if (denMagSq > 1e-18) {
        magSq *= (numRe * numRe + numIm * numIm) / denMagSq;
      }
    }
    return 10 * Math.log10(Math.max(1e-12, magSq));
  });
}

function toFixed32(val: number, fracBits: number): number {
  const scaled = Math.trunc(val * Math.pow(2, fracBits));
  return Math.max(-0x80000000, Math.min(0x7fffffff, scaled)) | 0;
}

/**
 * Pack biquad sections into Airoha DSP coefficient array (`10 * N + 3` int16 shorts, LE).
 * Automatically computes safe headroom rescale gain when peak boost > 0 dB.
 */
export function packAirohaCoefShorts(
  bands: EqBand[],
  sampleRate: number,
  masterGainDb?: number,
): Uint8Array {
  const active = bands.filter((b) => b.enabled);
  const count = active.length;
  const shortCount = count * 10 + 3;
  const out = new Uint8Array(shortCount * 2);
  const dv = new DataView(out.buffer);

  // Automatic anti-clipping headroom if caller doesn't specify explicit masterGainDb.
  let rescaleDb = masterGainDb;
  if (rescaleDb === undefined) {
    const maxBoost = Math.max(0, ...active.map((b) => b.gain));
    rescaleDb = maxBoost > 0 ? -Math.min(maxBoost, 12) : 0;
  }
  const linearGain = Math.pow(10, rescaleDb / 20);

  let pos = 0;
  const writeShort = (s: number) => {
    dv.setInt16(pos, s, true);
    pos += 2;
  };
  const writeFixed32AsHiLo = (fixed: number) => {
    const hi = (fixed >> 16) & 0xffff;
    const lo = fixed & 0xffff;
    writeShort(hi > 0x7fff ? hi - 0x10000 : hi);
    writeShort(lo > 0x7fff ? lo - 0x10000 : lo);
  };

  writeShort(count);
  let totalNumeratorScale = 1;
  for (const band of active) {
    const bq = designBiquad(band, sampleRate);
    // Keep b0, b2 strictly inside Q31 [-1, +1) and b1 strictly inside Q30 [-2, +2),
    // folding the scale factor into masterGain just like `libnative-peq.so` `generate_cofe`.
    const scale = Math.max(
      1,
      Math.abs(bq.b0) / 0.999999,
      Math.abs(bq.b1) / 1.999998,
      Math.abs(bq.b2) / 0.999999,
    );
    totalNumeratorScale *= scale;
    writeFixed32AsHiLo(toFixed32(bq.b0 / scale, 31));
    writeFixed32AsHiLo(toFixed32(bq.b1 / scale, 30));
    writeFixed32AsHiLo(toFixed32(bq.b2 / scale, 31));
    // Verified against libnative-peq.so (`generate_cofe` 0x12a44..0x12ae4) and
    // AB157x 865.10 stock NVKEYs (0xE410..0xE436): Airoha DSP stores +a1 (Q30) and +a2 (Q31).
    writeFixed32AsHiLo(toFixed32(bq.a1, 30));
    writeFixed32AsHiLo(toFixed32(bq.a2, 31));
  }
  writeFixed32AsHiLo(toFixed32(linearGain * totalNumeratorScale, 26));
  return out;
}

const RATE_TABLE = [
  { id: 1, hz: 44100 }, // Rate.R441
  { id: 2, hz: 48000 }, // Rate.R48
] as const;

/**
 * Build the `DSP_REALTIME_PEQ` (0x0E03) payload matching `PeqStageRealTimeUpdate.java`.
 */
export function buildRealtimePeqFrame(
  bands: EqBand[],
  masterGainDb?: number,
): Uint8Array {
  const rateBlocks = RATE_TABLE.map(({ id, hz }) => {
    const coefBytes = packAirohaCoefShorts(bands, hz, masterGainDb);
    const shortCount = coefBytes.length / 2;
    const block = new Uint8Array(4 + coefBytes.length);
    const dv = new DataView(block.buffer);
    dv.setUint16(0, id, true);
    dv.setUint16(2, shortCount, true);
    block.set(coefBytes, 4);
    return block;
  });

  const totalBody = rateBlocks.reduce((acc, b) => acc + b.length, 0);
  // Header: [phaseId=0][numRates u16 LE][reserved 2 bytes]
  const payload = new Uint8Array(5 + totalBody);
  const dv = new DataView(payload.buffer);
  payload[0] = 0;
  dv.setUint16(1, rateBlocks.length, true);
  payload[3] = 0;
  payload[4] = 0;

  let offset = 5;
  for (const block of rateBlocks) {
    payload.set(block, offset);
    offset += block.length;
  }
  return buildRaceFrame(RACE_CMD.DSP_REALTIME_PEQ, payload);
}

/**
 * Build the persistent NVKEY coefficient payload (`AirohaPeqMgr.genSaveCoefPayload`).
 * Mirrors `buildRealtimePeqFrame` without the 6-byte RACE header and 1-byte `phaseId`.
 */
export function buildSavePeqCoefPayload(
  bands: EqBand[],
  masterGainDb?: number,
): Uint8Array {
  return buildRealtimePeqFrame(bands, masterGainDb).slice(7);
}

export type PeqChipFamily = "ab157x" | "ab1562";

export interface PeqNvkeyMap {
  readonly audioPath: number;
  readonly groupBase: number;
  readonly coefBase: number;
  readonly customCoefBase: number;
}

/**
 * AB157x / AB158x / AB1568_V3 PEQ NVKEY map (`AirohaPeqMgr.setChipType` + `MgrPeqData`):
 *   - `0xE401`: Audio path -> PEQ subset map (`[numPaths u16][pathId u16, subsetNvkey u16]...`)
 *   - `0xE402`: A2DP PEQ subset group list
 *   - `0xE410`: Preset coefficient base (`+28` = `0xE42C..0xE42F` for custom slots 1..4)
 */
export const PEQ_NVKEY_AB157X: PeqNvkeyMap = {
  audioPath: 0xe401,
  groupBase: 0xe402,
  coefBase: 0xe410,
  customCoefBase: 0xe42c,
};

/**
 * Legacy AB1562 / AB155x PEQ NVKEY map (`AirohaPeqMgr.setChipType` + `MgrPeqData`):
 *   - `0xF233`: Audio path -> PEQ subset map
 *   - `0xF234`: A2DP PEQ subset group list
 *   - `0xF260`: Preset coefficient base (`+28` = `0xF27C..0xF27F` for custom slots 1..4)
 */
export const PEQ_NVKEY_AB1562: PeqNvkeyMap = {
  audioPath: 0xf233,
  groupBase: 0xf234,
  coefBase: 0xf260,
  customCoefBase: 0xf27c,
};

/** AB157x/AB158x/AB1568 custom PEQ coefficient NVKEY base (`0xE410 + 28 = 0xE42C`). */
export const CUSTOM_PEQ_COEF_NVKEY_BASE_AB157X = PEQ_NVKEY_AB157X.customCoefBase;
/** AB1562 custom PEQ coefficient NVKEY base (`0xF260 + 28 = 0xF27C`). */
export const CUSTOM_PEQ_COEF_NVKEY_BASE_AB1562 = PEQ_NVKEY_AB1562.customCoefBase;
/** Default custom PEQ coefficient NVKEY base (AB157x: `0xE42C`). */
export const CUSTOM_PEQ_COEF_NVKEY_BASE = CUSTOM_PEQ_COEF_NVKEY_BASE_AB157X;

/** Classify an Airoha chip/build string into its PEQ NVKEY family (defaults to `"ab157x"`). */
export function detectPeqChipFamily(
  chipOrBuildInfo?: string | null,
): PeqChipFamily {
  if (!chipOrBuildInfo) return "ab157x";
  if (/AB15(62|5\d)/i.test(chipOrBuildInfo)) return "ab1562";
  if (/AB15(7\d|8\d|68|65)/i.test(chipOrBuildInfo)) return "ab157x";
  return "ab157x";
}

export function getPeqNvkeyMap(family: PeqChipFamily): PeqNvkeyMap {
  return family === "ab1562" ? PEQ_NVKEY_AB1562 : PEQ_NVKEY_AB157X;
}

/**
 * Parse `NVKEY_AUDIO_PATH` (`0xE401` / `0xF233`) to resolve the A2DP (`audioPathId === 0`)
 * PEQ group subset NVKEY (`PeqStageReadAudiPath.java`).
 */
export function parsePeqAudioPathSubsetKey(
  raw: Uint8Array | null,
  fallbackGroupBase: number,
): number {
  if (!raw?.length) return fallbackGroupBase;
  if (raw.length < 2) throw new Error("Incomplete EQ audio path.");
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const numPaths = dv.getUint16(0, true);
  if (2 + 4 * numPaths > raw.length) throw new Error("Incomplete EQ audio path.");
  for (let i = 0; i < numPaths; i++) {
    const off = 2 + i * 4;
    const pathId = dv.getUint16(off, true);
    const subsetKey = dv.getUint16(off + 2, true);
    if (pathId === 0 && subsetKey !== 0) {
      return subsetKey;
    }
  }
  return fallbackGroupBase;
}

/** Validate the entire list before using any group. Each phase is a pair of LE uint16s. */
export function parsePeqGroups(raw: Uint8Array): DataView[] {
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  if (raw.length < 2) throw new Error("Incomplete EQ preset list.");
  const count = view.getUint16(0, true);
  const groups: DataView[] = [];
  let pos = 2;
  for (let i = 0; i < count; i++) {
    if (pos + 2 > raw.length) throw new Error("Incomplete EQ preset list.");
    const size = view.getUint16(pos, true) * 4;
    pos += 2;
    if (pos + size > raw.length) throw new Error("Incomplete EQ preset list.");
    groups.push(new DataView(raw.buffer, raw.byteOffset + pos, size));
    pos += size;
  }
  return groups;
}

/**
 * Ensure `targetCoefNvkey` is registered in the PEQ subset group NVKEY (`0xE402` / `0xF234`),
 * matching `PeqStageReadPeqSubset.java` & `PeqStageUpdatePeqSubset.java`.
 *
 * Binary layout:
 *   `[numSets: u16 LE]` followed by `numSets` entries of:
 *   `[numPhases: u16 LE]` followed by `numPhases` pairs of `[phaseId: u16 LE, coefNvkey: u16 LE]`
 */
export function upsertPeqSubsetNvkey(
  existing: Uint8Array | null,
  targetCoefNvkey: number,
): { bytes: Uint8Array; groupIndex: number; added: boolean } {
  const keyLo = targetCoefNvkey & 0xff;
  const keyHi = (targetCoefNvkey >> 8) & 0xff;
  const isBlank =
    !existing ||
    existing.length < 2 ||
    existing.every((b) => b === 0);

  if (isBlank) {
    return {
      bytes: new Uint8Array([0x01, 0x00, 0x01, 0x00, 0x00, 0x00, keyLo, keyHi]),
      groupIndex: 1,
      added: true,
    };
  }

  const groups = parsePeqGroups(existing);
  const numSets = groups.length;
  for (const [index, group] of groups.entries()) {
    for (let offset = 0; offset < group.byteLength; offset += 4) {
      if (group.getUint16(offset + 2, true) === (targetCoefNvkey & 0xffff)) {
        return { bytes: existing.slice(), groupIndex: index + 1, added: false };
      }
    }
  }

  const next = new Uint8Array(existing.length + 6);
  next.set(existing, 0);
  const nextDv = new DataView(next.buffer);
  nextDv.setUint16(0, numSets + 1, true);
  next.set([0x01, 0x00, 0x00, 0x00, keyLo, keyHi], existing.length);
  return {
    bytes: next,
    groupIndex: numSets + 1,
    added: true,
  };
}

export class MissingEarlierPeqGroupError extends Error {}

/** A successful empty read can initialize a group. A failed read must never replace it. */
export async function preparePeqGroupUpdate(
  race: RaceClient,
  map: PeqNvkeyMap,
  coefNvkey: number,
  peer: PeerDestination | null,
  pending?: ReadonlyMap<number, { subsetNvkey: number; groupIndex: number }>,
) {
  const path = await race.readNvkey(map.audioPath);
  if (!path) throw new Error("Could not read the EQ audio path.");
  const subsetNvkey = parsePeqAudioPathSubsetKey(path, map.groupBase);
  const subset = await race.readNvkey(subsetNvkey);
  if (!subset || subset.length === 1) {
    throw new Error("Could not read the EQ preset list.");
  }
  const update = upsertPeqSubsetNvkey(subset, coefNvkey);
  if (!peer) return { subsetNvkey, ...update, partner: null, relay: null };

  const partnerPath = await race.readPeerNvkey(map.audioPath, peer);
  if (!partnerPath || parsePeqAudioPathSubsetKey(partnerPath, map.groupBase) !== subsetNvkey) {
    throw new Error("Could not confirm a matching EQ audio path on the partner.");
  }
  const partner = await race.readPeerNvkey(subsetNvkey, peer);
  if (!partner || partner.length === 1) {
    throw new Error("Could not read the partner EQ preset list.");
  }
  let match = upsertPeqSubsetNvkey(partner, coefNvkey);
  // Only bridge a gap with slots whose coefficients this restore already confirmed.
  if (match.added && match.groupIndex < update.groupIndex && pending) {
    let groups = partner;
    for (const [key, slot] of pending) {
      if (slot.subsetNvkey !== subsetNvkey || slot.groupIndex !== match.groupIndex) continue;
      groups = upsertPeqSubsetNvkey(groups, key).bytes;
      match = upsertPeqSubsetNvkey(groups, coefNvkey);
      if (match.groupIndex === update.groupIndex) break;
    }
  }
  if (match.added && match.groupIndex < update.groupIndex) {
    if (!partner.every((byte) => byte === 0) &&
        !partner.subarray(2).every((byte, i) => byte === update.bytes[i + 2])) {
      throw new Error("The earbuds have conflicting EQ preset lists.");
    }
    for (let slot = 1; slot <= 4; slot++) {
      const earlier = upsertPeqSubsetNvkey(subset, map.customCoefBase + slot - 1);
      if (!earlier.added && earlier.groupIndex === match.groupIndex) {
        throw new MissingEarlierPeqGroupError(
          `Save Custom EQ Slot ${slot} first. Its earlier group is missing on the partner.`,
        );
      }
    }
    throw new MissingEarlierPeqGroupError("The partner is missing an earlier EQ group.");
  }
  if (match.groupIndex !== update.groupIndex ||
      (match.added && !match.bytes.subarray(2).every((byte, i) => byte === update.bytes[i + 2]))) {
    throw new Error("The earbuds have conflicting EQ preset lists.");
  }
  // Append only through the requested slot. Later groups may have no partner coefficients.
  return { subsetNvkey, ...update, partner, relay: match.added ? match.bytes : null };
}

export interface SaveCustomSlotOptions {
  /** Override auto-detected chip family (`"ab157x"` -> `0xE42C..0xE42F`, `"ab1562"` -> `0xF27C..0xF27F`). */
  chipFamily?: PeqChipFamily;
  /** Also activate the saved custom slot's group index via `0x0900` (default: false). */
  activate?: boolean;
  /** Register the custom slot NVKEY in the group subset table (`0xE402` / `0xF234`, default: true). */
  registerGroup?: boolean;
}

export interface SaveCustomSlotResult {
  ok: boolean;
  /** 1-based PEQ group index registered in `0xE402` / `0xF234` (null when `registerGroup: false` or write failed). */
  groupIndex: number | null;
  /** True when `options.activate` succeeded in activating `groupIndex` via `0x0900`. */
  activated: boolean;
}

export class PeqController {
  private chipFamily: PeqChipFamily | null;

  constructor(
    private readonly race: RaceClient,
    chipFamily?: PeqChipFamily,
  ) {
    this.chipFamily = chipFamily ?? null;
  }

  setChipFamily(family: PeqChipFamily): void {
    this.chipFamily = family;
  }

  /** Resolve chip family lazily from `race.readChipName()`, defaulting to `"ab157x"`. */
  async resolveChipFamily(): Promise<PeqChipFamily> {
    if (this.chipFamily) return this.chipFamily;
    try {
      const chip = await this.race.readChipName(1200);
      this.chipFamily = detectPeqChipFamily(chip);
    } catch {
      this.chipFamily = "ab157x";
    }
    return this.chipFamily;
  }

  /** Apply a 10-band EQ curve live to the earbuds DSP (instant preview while playing music). */
  async applyRealtime(
    bands: EqBand[],
    masterGainDb?: number,
  ): Promise<boolean> {
    const frame = buildRealtimePeqFrame(bands, masterGainDb);
    const resp = await this.race.request(
      frame,
      (f) =>
        f.cmd === RACE_CMD.DSP_REALTIME_PEQ && f.type === RACE_TYPE_RESPONSE,
      2000,
    );
    return resp.payload.length > 0 && resp.payload[0] === 0;
  }

  /**
   * Save custom EQ coefficients to flash NVKEY (slot 1..4) on both Agent & Partner
   * and register the slot in the A2DP PEQ subset group NVKEY (`0xE402` on AB157x/AB1568,
   * `0xF234` on AB1562) so the earbuds persist and expose the custom slot after reboot.
   *
   * Verified against FlyCC `AirohaPeqMgr.java`, `MgrPeqData.java`,
   * `PeqStageSaveCoef.java`, and `PeqStageUpdatePeqSubset.java`.
   */
  async saveCustomSlot(
    slot: number,
    bands: EqBand[],
    masterGainDb?: number,
    options?: SaveCustomSlotOptions,
  ): Promise<boolean> {
    const res = await this.saveCustomSlotDetailed(
      slot,
      bands,
      masterGainDb,
      options,
    );
    return res.ok;
  }

  /**
   * Same as `saveCustomSlot()`, but also returns the registered 1-based PEQ
   * `groupIndex` and whether hardware activation (`0x0900`) succeeded.
   */
  async saveCustomSlotDetailed(
    slot: number,
    bands: EqBand[],
    masterGainDb?: number,
    options?: SaveCustomSlotOptions,
  ): Promise<SaveCustomSlotResult> {
    return this.withPresetWrite(() => this.writeCustomSlot(slot, bands, masterGainDb, options));
  }

  private presetWriteInProgress = false;

  // RACE serializes individual commands, but saves and restores share a read-modify-write.
  async withPresetWrite<T>(write: () => Promise<T>): Promise<T> {
    if (this.presetWriteInProgress) {
      throw new Error("An EQ save or restore is already in progress. Try again when it finishes.");
    }
    this.presetWriteInProgress = true;
    try {
      return await write();
    } finally {
      this.presetWriteInProgress = false;
    }
  }

  private async writeCustomSlot(
    slot: number,
    bands: EqBand[],
    masterGainDb?: number,
    options?: SaveCustomSlotOptions,
  ): Promise<SaveCustomSlotResult> {
    if (!Number.isInteger(slot) || slot < 1 || slot > 4) {
      throw new Error("Custom EQ slot must be 1–4");
    }
    const family = options?.chipFamily ?? (await this.resolveChipFamily());
    const map = getPeqNvkeyMap(family);
    const nvkey = map.customCoefBase + (slot - 1);
    const coefPayload = buildSavePeqCoefPayload(bands, masterGainDb);

    const peer = await this.race.getPeerDestination();
    const updated =
      options?.registerGroup === false
        ? null
        : await preparePeqGroupUpdate(this.race, map, nvkey, peer);

    const ok = await this.race.writeNvkey(nvkey, coefPayload);
    if (!ok) return { ok: false, groupIndex: null, activated: false };

    if (peer) {
      await this.race.relayFrame(
        buildWriteNvkeyFrame(nvkey, coefPayload),
        peer,
        RACE_CMD.NVKEY_WRITE,
        2000,
      );
    }

    const groupIndex = updated?.groupIndex ?? null;
    if (updated?.added) {
      const { subsetNvkey } = updated;
      const subsetOk = await this.race.writeNvkey(subsetNvkey, updated.bytes, undefined, true);
      if (!subsetOk) return { ok: false, groupIndex: null, activated: false };
    }
    if (peer && updated?.relay) {
      await this.race.relayFrame(
        buildWriteNvkeyFrame(updated.subsetNvkey, updated.relay),
        peer,
        RACE_CMD.NVKEY_WRITE,
        2000,
      );
    }

    let activated = false;
    if (options?.activate && groupIndex !== null) {
      try {
        activated = await this.setGroupIndex(groupIndex);
      } catch {
        activated = false;
      }
    }
    return { ok: true, groupIndex, activated };
  }

  /** Switch active hardware EQ group index (0 = Off, 1..N = presets/custom). */
  async setGroupIndex(index: number): Promise<boolean> {
    const payload = new Uint8Array([0x00, 0x00, index & 0xff]);
    const resp = await this.race.request(
      buildRaceFrame(RACE_CMD.HOSTAUDIO_MMI_SET_ENUM, payload),
      (f) => f.cmd === RACE_CMD.HOSTAUDIO_MMI_SET_ENUM,
      1500,
    );
    return resp.payload.length >= 3 && resp.payload[2] === 0;
  }

  /** Query active hardware EQ group index (`HOSTAUDIO_MMI_GET_ENUM` module 0). */
  async getGroupIndex(): Promise<number | null> {
    const resp = await this.race.request(
      buildRaceFrame(
        RACE_CMD.HOSTAUDIO_MMI_GET_ENUM,
        new Uint8Array([0x00, 0x00]),
      ),
      (f) =>
        f.cmd === RACE_CMD.HOSTAUDIO_MMI_GET_ENUM &&
        f.type === RACE_TYPE_RESPONSE,
      1500,
    );
    if (
      resp.payload.length >= 4 &&
      (resp.payload[0] | (resp.payload[1] << 8)) === 0 &&
      resp.payload[2] === 0
    ) {
      return resp.payload[3];
    }
    return null;
  }
}
