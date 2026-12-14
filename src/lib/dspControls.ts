/**
 * Calibration-safe live RACE DSP & Pro Controls for Airoha AB157x (TigerBuilder) earbuds.
 *
 * Every NVKEY ID, byte offset, and RACE command frame layout is verified directly against
 * FlyCC's Airoha SDK (`AB158xDeviceControl`, `FieldTrialRelatedNV`, `MmiStageSetAncPassThruGain`,
 * `MmiStageLeakageDetection`, `AncStageGetEnvironmentDetectionInfo`, `AncStageGetWindInfo`)
 * and stock AB157x `865.10` firmware NVKEY dumps.
 *
 * Safety invariant: NEVER writes factory ANC acoustic calibration NVKEYs (`0xE1E5`, `0xE1C0`).
 */

import {
  RACE_CMD,
  RACE_TYPE_INDICATION,
  RACE_TYPE_RESPONSE,
  RaceClient,
  type PeerDestination,
  type RaceFrame,
  buildRaceFrame,
  buildWriteNvkeyFrame,
} from "./race";

// ---------------------------------------------------------------------------
// NVKEY constants & safety bounds
// ---------------------------------------------------------------------------

/** A2DP sink latency table NVKEY (21 bytes). */
export const NVKEY_A2DP_LATENCY = 0xe440;

/** ANC / Transparency runtime status & user gain NVKEY (12 bytes; never touches 0xE1E5/0xE1C0). */
export const NVKEY_ANC_STATUS = 0xe1e0;

/** Voice prompt / chime volume table NVKEY (20 bytes on 865.10; see `parseChimeVolume`). */
export const NVKEY_CHIME_VOLUME = 0xe084;

/** Subcommand of `RACE 0x0E06` (`DSP_REALTIME_ANC`) that sets live runtime gain. */
export const ANC_RUNTIME_GAIN_SUBCMD = 0x0f;

/** Subcommand types of `RACE 0x0E15` (`DSP_REALTIME_ENV_DETECT`). */
export const ENV_DETECT_TYPE_WIND = 0x02;
export const ENV_DETECT_TYPE_AMBIENT = 0x03;

/** Stock AB157x 865.10 A2DP latency profile (`NVKEY 0xE440`). */
export const STOCK_A2DP_LATENCY = {
  normalMs: 140,
  normalExtMs: 140,
  gameMs: 100,
  gameExtMs: 140,
} as const;

/** Safe A2DP latency clamp bounds (all endpoints are hardware-legal 5 ms multiples). */
export const A2DP_LATENCY_BOUNDS = {
  normalMinMs: 80,
  normalMaxMs: 200,
  gameMinMs: 60,
  gameMaxMs: 140,
  gameExtMinMs: 60,
  gameExtMaxMs: 200,
} as const;

/** Stock 21-byte AB157x 865.10 `0xE440` payload (bytes 0 and 9..20 preserved on write). */
export const STOCK_A2DP_LATENCY_RAW = new Uint8Array([
  0x00, // byte 0: reserved / flags
  0x8c, 0x00, // bytes 1..2: normalMs = 140
  0x8c, 0x00, // bytes 3..4: normalExtMs = 140
  0x64, 0x00, // bytes 5..6: gameMs = 100
  0x8c, 0x00, // bytes 7..8: gameExtMs = 140
  0xf0, 0x00, // bytes 9..10: vendor normal = 240
  0xf0, 0x00, // bytes 11..12: vendor normal ext = 240
  0xf0, 0x00, // bytes 13..14: vendor game = 240
  0xf0, 0x00, // bytes 15..16: vendor game ext = 240
  0xbe, 0x00, // bytes 17..18: speaker = 190
  0x90, 0x01, // bytes 19..20: speaker ext = 400
]);

/** Safe runtime gain bounds in dB (prevents acoustic feedback / clipping). */
export const ANC_GAIN_BOUNDS = {
  ancMinDb: -6,
  ancMaxDb: 3,
  passthruMinDb: -6,
  passthruMaxDb: 6,
} as const;

/** Default 12-byte `0xE1E0` payload (ANC off, filter 1, 0.00 dB gains, mode 0). */
export const DEFAULT_ANC_STATUS_RAW = new Uint8Array([
  0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
]);

/** Maximum global chime / voice prompt volume level (`0..15`). */
export const CHIME_VOLUME_MAX_LEVEL = 15;

/** Stock 20-byte AB157x 865.10 `0xE084` chime/VP volume table (level 13 of 0..15). */
export const STOCK_CHIME_VOLUME_RAW = new Uint8Array([
  0x10, 0x0d, 0x0f, 0x00,
  0x00, 0x07, 0x0d, 0x14,
  0x1b, 0x21, 0x28, 0x2f,
  0x35, 0x3c, 0x43, 0x49,
  0x50, 0x57, 0x5d, 0x64,
]);

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

function readUint16LE(buf: Uint8Array, offset: number): number {
  return buf[offset] | (buf[offset + 1] << 8);
}

function readInt16LE(buf: Uint8Array, offset: number): number {
  const u = buf[offset] | (buf[offset + 1] << 8);
  return u >= 0x8000 ? u - 0x10000 : u;
}

function writeUint16LE(buf: Uint8Array, offset: number, value: number): void {
  const v = value & 0xffff;
  buf[offset] = v & 0xff;
  buf[offset + 1] = (v >> 8) & 0xff;
}

function writeInt16LE(buf: Uint8Array, offset: number, value: number): void {
  const clamped = Math.max(-0x8000, Math.min(0x7fff, Math.round(value)));
  const u = clamped < 0 ? clamped + 0x10000 : clamped;
  buf[offset] = u & 0xff;
  buf[offset + 1] = (u >> 8) & 0xff;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function nvkeyLabel(nvkey: number): string {
  return `NVKEY 0x${nvkey.toString(16).toUpperCase()}`;
}

/**
 * Read the record that is about to be rewritten and refuse when it is missing or does not
 * have the AB157x layout. This keeps a direct call on another chip (AB1562, AB1585, …) from
 * writing an 865.10-shaped default table over an unrelated record.
 */
async function readExistingForWrite(
  race: RaceClient,
  nvkey: number,
  isValidLayout: (raw: Uint8Array) => boolean,
): Promise<Uint8Array> {
  const raw = await race.readNvkey(nvkey, 1500);
  if (!raw || raw.length === 0) {
    throw new Error(`${nvkeyLabel(nvkey)} is missing on this firmware; nothing was written.`);
  }
  if (!isValidLayout(raw)) {
    throw new Error(
      `${nvkeyLabel(nvkey)} has an unexpected ${raw.length}-byte layout (not AB157x); nothing was written.`,
    );
  }
  return raw;
}

async function writeNvkeyDualAndVerify(
  race: RaceClient,
  peerHint: PeerDestination | null,
  nvkey: number,
  payload: Uint8Array,
): Promise<{ raw: Uint8Array; partnerSynced: boolean }> {
  // A null peer from the handshake is often a transient probe miss; ask again so the partner bud
  // is not left on the old value (each bud plays prompts from its own NVDM copy).
  const peer = peerHint ?? (await race.getPeerDestination(1500).catch(() => null));
  const ok = await race.writeNvkey(nvkey, payload);
  if (!ok) {
    throw new Error(`Agent rejected NVKEY 0x${nvkey.toString(16).toUpperCase()} write.`);
  }
  if (peer) {
    await race.relayFrame(
      buildWriteNvkeyFrame(nvkey, payload),
      peer,
      RACE_CMD.NVKEY_WRITE,
      2500,
    );
  }
  const verifyAgent = await race.readNvkey(nvkey, 1500);
  if (!verifyAgent || !bytesEqual(verifyAgent, payload)) {
    throw new Error(
      `Agent read-back verification failed for NVKEY 0x${nvkey.toString(16).toUpperCase()}.`,
    );
  }
  if (peer) {
    const verifyPeer = await race.readPeerNvkey(nvkey, peer);
    if (!verifyPeer || !bytesEqual(verifyPeer, payload)) {
      throw new Error(
        `Partner read-back verification failed for NVKEY 0x${nvkey.toString(16).toUpperCase()}.`,
      );
    }
  }
  return { raw: verifyAgent, partnerSynced: peer !== null };
}

// ---------------------------------------------------------------------------
// 1. A2DP Latency Tuner (NVKEY 0xE440, 21 bytes)
// ---------------------------------------------------------------------------

export interface A2dpLatencyConfig {
  normalMs: number;
  normalExtMs: number;
  gameMs: number;
  gameExtMs: number;
  raw: Uint8Array;
  /** Set by writes: true when the partner bud copy was written and read back too. */
  partnerSynced?: boolean;
}

/**
 * AB157x `0xE440` layout (865.10 NVDM record, 21 bytes): byte 0 flags, then little-endian
 * u16 normal / normal-ext / game / game-ext / 4 vendor / 2 speaker latencies in ms.
 * Every u16 of a genuine table is a non-zero 5 ms multiple, which also rejects foreign layouts.
 */
export function isAb157xA2dpLatencyLayout(raw: Uint8Array): boolean {
  if (raw.length !== STOCK_A2DP_LATENCY_RAW.length) return false;
  for (let off = 1; off + 1 < raw.length; off += 2) {
    const ms = readUint16LE(raw, off);
    if (ms === 0 || ms > 2000 || ms % 5 !== 0) return false;
  }
  return true;
}

export interface A2dpLatencyUpdate {
  normalMs?: number;
  normalExtMs?: number;
  gameMs?: number;
  gameExtMs?: number;
}

/**
 * Hardware BT-slot alignment check: Airoha A2DP sink latency must satisfy
 * `(ms * 1000) % 1250 === 0` (exact integer multiple of 5 ms).
 */
export function isValidA2dpLatencyMs(ms: number): boolean {
  return Number.isInteger(ms) && ms > 0 && (ms * 1000) % 1250 === 0;
}

/** Round an arbitrary millisecond value to the nearest hardware-legal 5 ms multiple within bounds. */
export function snapA2dpLatencyMs(
  ms: number,
  minMs: number,
  maxMs: number,
): number {
  const clamped = Math.max(minMs, Math.min(maxMs, ms));
  const snapped = Math.round(clamped / 5) * 5;
  return Math.max(minMs, Math.min(maxMs, snapped));
}

function validateAndClampLatencyMs(
  ms: number,
  minMs: number,
  maxMs: number,
  label: string,
): number {
  if (!isValidA2dpLatencyMs(ms)) {
    throw new RangeError(
      `${label} must be a hardware-aligned 5 ms multiple ((ms * 1000) % 1250 === 0); got ${ms} ms`,
    );
  }
  return Math.max(minMs, Math.min(maxMs, ms));
}

/** Decode 21-byte `NVKEY 0xE440` into A2DP normal/game latency values. */
export function parseA2dpLatency(raw: Uint8Array): A2dpLatencyConfig {
  if (raw.length < 9) {
    throw new Error(
      `NVKEY 0xE440 payload too short (${raw.length} bytes, expected >= 9)`,
    );
  }
  return {
    normalMs: readUint16LE(raw, 1),
    normalExtMs: readUint16LE(raw, 3),
    gameMs: readUint16LE(raw, 5),
    gameExtMs: readUint16LE(raw, 7),
    raw: new Uint8Array(raw),
  };
}

/**
 * Encode an updated 21-byte `NVKEY 0xE440` payload, enforcing the 5 ms multiple rule,
 * clamping to safe bounds (Normal 80..200 ms, Game 60..140 ms), and preserving bytes 0 and 9..20.
 */
export function encodeA2dpLatency(
  baseRaw: Uint8Array | null,
  update: A2dpLatencyUpdate,
): Uint8Array {
  // Keep the record's own length: padding a short record with 865.10 bytes would change its size.
  const out = new Uint8Array(
    baseRaw && baseRaw.length >= 9 ? baseRaw : STOCK_A2DP_LATENCY_RAW,
  );

  const current = parseA2dpLatency(out);

  const normalMs =
    update.normalMs !== undefined
      ? validateAndClampLatencyMs(
          update.normalMs,
          A2DP_LATENCY_BOUNDS.normalMinMs,
          A2DP_LATENCY_BOUNDS.normalMaxMs,
          "normalMs",
        )
      : current.normalMs;

  const normalExtMs =
    update.normalExtMs !== undefined
      ? validateAndClampLatencyMs(
          update.normalExtMs,
          A2DP_LATENCY_BOUNDS.normalMinMs,
          A2DP_LATENCY_BOUNDS.normalMaxMs,
          "normalExtMs",
        )
      : update.normalMs !== undefined
        ? normalMs
        : current.normalExtMs;

  const gameMs =
    update.gameMs !== undefined
      ? validateAndClampLatencyMs(
          update.gameMs,
          A2DP_LATENCY_BOUNDS.gameMinMs,
          A2DP_LATENCY_BOUNDS.gameMaxMs,
          "gameMs",
        )
      : current.gameMs;

  const gameExtMs =
    update.gameExtMs !== undefined
      ? validateAndClampLatencyMs(
          update.gameExtMs,
          Math.max(A2DP_LATENCY_BOUNDS.gameExtMinMs, gameMs),
          A2DP_LATENCY_BOUNDS.gameExtMaxMs,
          "gameExtMs",
        )
      : Math.max(gameMs, current.gameExtMs);

  writeUint16LE(out, 1, normalMs);
  writeUint16LE(out, 3, normalExtMs);
  writeUint16LE(out, 5, gameMs);
  writeUint16LE(out, 7, gameExtMs);
  return out;
}

/** Read current A2DP sink latency configuration from `NVKEY 0xE440`. */
export async function readA2dpLatency(
  race: RaceClient,
): Promise<A2dpLatencyConfig> {
  const raw = await race.readNvkey(NVKEY_A2DP_LATENCY, 1500);
  if (!raw || raw.length < 9) {
    throw new Error("Unable to read A2DP latency table (NVKEY 0xE440).");
  }
  return parseA2dpLatency(raw);
}

/**
 * Write A2DP latency settings to `NVKEY 0xE440` on Agent + Partner (`0x0D01`),
 * preserving bytes 0 and 9..20 and verifying read-back on both buds.
 */
export async function writeA2dpLatency(
  race: RaceClient,
  peer: PeerDestination | null,
  update: A2dpLatencyUpdate,
): Promise<A2dpLatencyConfig> {
  const existing = await readExistingForWrite(race, NVKEY_A2DP_LATENCY, isAb157xA2dpLatencyLayout);
  const nextRaw = encodeA2dpLatency(existing, update);
  const { raw, partnerSynced } = await writeNvkeyDualAndVerify(
    race,
    peer,
    NVKEY_A2DP_LATENCY,
    nextRaw,
  );
  return { ...parseA2dpLatency(raw), partnerSynced };
}

// ---------------------------------------------------------------------------
// 2. Live ANC & Transparency Runtime Gain (RACE 0x0E06 subcmd 0x0F + NVKEY 0xE1E0)
// ---------------------------------------------------------------------------

export interface AncRuntimeGain {
  ancGainDb: number;
  passthruGainDb: number;
  raw: Uint8Array;
}

export interface SetAncRuntimeGainOptions {
  ancGainDb?: number;
  passthruGainDb?: number;
  /** Also persist bytes 4..7 to `NVKEY 0xE1E0` on Agent & Partner (default: false). */
  persist?: boolean;
}

export interface SetAncRuntimeGainResult extends AncRuntimeGain {
  appliedLive: boolean;
  persisted: boolean;
  /** Present when persisted: true when the partner bud copy was written and read back too. */
  partnerSynced?: boolean;
}

function roundToCentiDb(db: number): number {
  return Math.round(db * 100) / 100;
}

export function clampAncGainDb(db: number): number {
  if (!Number.isFinite(db)) return 0;
  return roundToCentiDb(
    Math.max(ANC_GAIN_BOUNDS.ancMinDb, Math.min(ANC_GAIN_BOUNDS.ancMaxDb, db)),
  );
}

export function clampPassthruGainDb(db: number): number {
  if (!Number.isFinite(db)) return 0;
  return roundToCentiDb(
    Math.max(
      ANC_GAIN_BOUNDS.passthruMinDb,
      Math.min(ANC_GAIN_BOUNDS.passthruMaxDb, db),
    ),
  );
}

/** Parse 12-byte `NVKEY 0xE1E0` runtime gain bytes (`4..5` ANC, `6..7` PassThru, signed int16 in 0.01 dB). */
export function parseAncRuntimeGain(raw: Uint8Array): AncRuntimeGain {
  if (raw.length < 8) {
    throw new Error(
      `NVKEY 0xE1E0 payload too short (${raw.length} bytes, expected >= 8)`,
    );
  }
  return {
    ancGainDb: readInt16LE(raw, 4) / 100,
    passthruGainDb: readInt16LE(raw, 6) / 100,
    raw: new Uint8Array(raw),
  };
}

/**
 * Encode an updated `NVKEY 0xE1E0` payload (12 bytes), modifying ONLY bytes `4..7`
 * (ANC & PassThru user runtime gains) while preserving filter, enabled flag, and mode bytes.
 */
export function encodeAncStatusNvkey(
  baseRaw: Uint8Array | null,
  update: { ancGainDb?: number; passthruGainDb?: number },
): Uint8Array {
  const out = new Uint8Array(
    baseRaw && baseRaw.length >= DEFAULT_ANC_STATUS_RAW.length
      ? baseRaw
      : DEFAULT_ANC_STATUS_RAW,
  );
  if (baseRaw && baseRaw.length >= 8 && baseRaw.length < DEFAULT_ANC_STATUS_RAW.length) {
    out.set(baseRaw, 0);
  }
  if (update.ancGainDb !== undefined) {
    writeInt16LE(out, 4, Math.round(clampAncGainDb(update.ancGainDb) * 100));
  }
  if (update.passthruGainDb !== undefined) {
    writeInt16LE(
      out,
      6,
      Math.round(clampPassthruGainDb(update.passthruGainDb) * 100),
    );
  }
  return out;
}

/**
 * Build `RACE 0x0E06` (`DSP_REALTIME_ANC`) subcmd `0x0F` frame (`MmiStageSetAncPassThruGain.java`):
 * Payload: `[0x00, 0x0F, gainLo, gainHi]` where `gain` is signed int16 LE in `0.01 dB`.
 */
export function buildAncRuntimeGainFrame(gainDb: number): Uint8Array {
  const payload = new Uint8Array(4);
  payload[0] = 0x00;
  payload[1] = ANC_RUNTIME_GAIN_SUBCMD;
  writeInt16LE(payload, 2, Math.round(gainDb * 100));
  return buildRaceFrame(RACE_CMD.DSP_REALTIME_ANC, payload);
}

/** Parse `RACE 0x0E06` subcmd `0x0F` response payload: `[status, 0x0F, gainLo, gainHi]`. */
export function parseAncRuntimeGainResponse(payload: Uint8Array): {
  ok: boolean;
  gainDb: number;
} {
  if (payload.length < 4 || payload[1] !== ANC_RUNTIME_GAIN_SUBCMD) {
    return { ok: false, gainDb: 0 };
  }
  return {
    ok: payload[0] === 0,
    gainDb: readInt16LE(payload, 2) / 100,
  };
}

/** Read persisted ANC & Transparency runtime gains from `NVKEY 0xE1E0`. */
export async function readAncRuntimeGain(
  race: RaceClient,
): Promise<AncRuntimeGain> {
  const raw = await race.readNvkey(NVKEY_ANC_STATUS, 1500);
  if (!raw || raw.length < 8) {
    return parseAncRuntimeGain(DEFAULT_ANC_STATUS_RAW);
  }
  return parseAncRuntimeGain(raw);
}

/**
 * Apply live ANC / Transparency runtime gain via `RACE 0x0E06` subcmd `0x0F`,
 * and optionally persist bytes `4..7` to `NVKEY 0xE1E0` on Agent + Partner.
 * Strictly clamps `ancGainDb` to `-6..+3 dB` and `passthruGainDb` to `-6..+6 dB`.
 * NEVER touches factory calibration NVKEYs (`0xE1E5` or `0xE1C0`).
 */
export async function setAncRuntimeGain(
  race: RaceClient,
  peer: PeerDestination | null,
  options: SetAncRuntimeGainOptions,
): Promise<SetAncRuntimeGainResult> {
  if (
    options.ancGainDb === undefined &&
    options.passthruGainDb === undefined
  ) {
    throw new Error("Provide at least one of ancGainDb or passthruGainDb.");
  }

  const clampedAnc =
    options.ancGainDb !== undefined
      ? clampAncGainDb(options.ancGainDb)
      : undefined;
  const clampedPassthru =
    options.passthruGainDb !== undefined
      ? clampPassthruGainDb(options.passthruGainDb)
      : undefined;

  let existingRaw: Uint8Array | null = null;
  try {
    existingRaw = await race.readNvkey(NVKEY_ANC_STATUS, 1500);
  } catch {
    existingRaw = null;
  }

  // Persist only over a genuine 12-byte AB157x record (865.10 NVDM:
  // 00 01 00 00 00 00 00 00 00 00 00 00). AB1562 keeps a different 0xE1E0 layout.
  if (options.persist && (!existingRaw || !isAb157xAncStatusLayout(existingRaw))) {
    throw new Error(
      "NVKEY 0xE1E0 is missing or not the 12-byte AB157x layout; nothing was changed.",
    );
  }

  // Decide which gain to send over live 0x0E06 subcmd 0x0F:
  // If only one gain was specified, send it directly; if both were specified,
  // inspect NVKEY 0xE1E0 byte 1 (filter >= 5 indicates PassThru/Transparency mode).
  let liveGainDb: number;
  if (clampedAnc !== undefined && clampedPassthru === undefined) {
    liveGainDb = clampedAnc;
  } else if (clampedPassthru !== undefined && clampedAnc === undefined) {
    liveGainDb = clampedPassthru;
  } else {
    const activeFilter = existingRaw && existingRaw.length >= 2 ? existingRaw[1] : 1;
    liveGainDb = activeFilter >= 5 ? clampedPassthru! : clampedAnc!;
  }

  let appliedLive = false;
  try {
    const resp = await race.request(
      buildAncRuntimeGainFrame(liveGainDb),
      (f) =>
        f.cmd === RACE_CMD.DSP_REALTIME_ANC &&
        f.type === RACE_TYPE_RESPONSE &&
        f.payload.length >= 2 &&
        f.payload[1] === ANC_RUNTIME_GAIN_SUBCMD,
      2000,
    );
    appliedLive = parseAncRuntimeGainResponse(resp.payload).ok;
  } catch {
    appliedLive = false;
  }

  const nextRaw = encodeAncStatusNvkey(existingRaw, {
    ancGainDb: clampedAnc,
    passthruGainDb: clampedPassthru,
  });

  let persisted = false;
  let partnerSynced: boolean | undefined;
  let finalRaw = nextRaw;
  if (options.persist) {
    const written = await writeNvkeyDualAndVerify(
      race,
      peer,
      NVKEY_ANC_STATUS,
      nextRaw,
    );
    finalRaw = written.raw;
    partnerSynced = written.partnerSynced;
    persisted = true;
  }

  const parsed = parseAncRuntimeGain(finalRaw);
  return {
    ...parsed,
    appliedLive,
    persisted,
    ...(partnerSynced !== undefined ? { partnerSynced } : {}),
  };
}

/** AB157x `0xE1E0` record: exactly 12 bytes (865.10 NVDM). */
export function isAb157xAncStatusLayout(raw: Uint8Array): boolean {
  return raw.length === DEFAULT_ANC_STATUS_RAW.length;
}

// ---------------------------------------------------------------------------
// 3. Global Chime / Voice Prompt Volume (NVKEY 0xE084, 20 bytes)
// ---------------------------------------------------------------------------

export interface ChimeVolumeConfig {
  /** Prompt level the firmware plays every voice prompt / chime at (`byte[1]`). */
  level: number;
  /** Highest legal level (`byte[0] - 1`; 15 on 865.10). */
  maxLevel: number;
  /** Percent of the prompt gain table used at `level` (`byte[4 + level]`, 0..100). */
  percent: number;
  /** Approximate digital prompt gain at `level` on 865.10 (NVKEY 0xE014 curve), in dB. */
  approxGainDb: number | null;
  raw: Uint8Array;
  /** Set by writes: true when the partner bud copy was written and read back too. */
  partnerSynced?: boolean;
}

/**
 * Stock 865.10 prompt digital gain table (NVKEY 0xE014: u16 count = 16, then 16 x int16 in
 * 0.01 dB). The firmware picks entry `floor(count * percent / 100)` (clamped to count - 1).
 */
export const STOCK_PROMPT_GAIN_TABLE_CDB = [
  -5850, -5550, -5250, -4950, -4650, -4350, -4050, -3750,
  -3550, -3250, -2950, -2650, -2350, -2050, -1750, -1550,
] as const;

/** Prompt dB the 865.10 firmware derives from a curve percentage (`0x082281e8`). */
export function promptGainDbForPercent(percent: number): number {
  const count = STOCK_PROMPT_GAIN_TABLE_CDB.length;
  let idx = Math.floor((count * Math.max(0, Math.min(100, percent))) / 100);
  if (idx >= count) idx = count - 1;
  return STOCK_PROMPT_GAIN_TABLE_CDB[idx] / 100;
}

/**
 * AB157x `0xE084` layout, from the 865.10 firmware reader (`0x08227adc`):
 *   byte 0 = number of levels N (asserted 2..101), byte 1 = prompt level (asserted < N),
 *   bytes 2..3 = reserved, bytes 4..4+N-1 = percent curve (0..100, non-decreasing).
 */
export function isAb157xChimeVolumeLayout(raw: Uint8Array): boolean {
  if (raw.length < 4) return false;
  const levels = raw[0];
  if (levels < 2 || levels > 101 || raw.length < 4 + levels) return false;
  if (raw[1] >= levels) return false;
  for (let i = 0; i < levels; i++) {
    const pct = raw[4 + i];
    if (pct > 100) return false;
    if (i > 0 && pct < raw[3 + i]) return false;
  }
  return true;
}

export function clampChimeVolumeLevel(level: number, maxLevel = CHIME_VOLUME_MAX_LEVEL): number {
  if (!Number.isFinite(level)) return 0;
  return Math.max(0, Math.min(maxLevel, Math.round(level)));
}

/**
 * Decode `NVKEY 0xE084` (the prompt / chime volume table; 20 bytes on 865.10).
 *
 * Verified in 865.10: the prompt start path (`0x0833bdde` -> `0x08235a30`) takes the level from
 * `byte[1]`, maps it through this curve, and indexes the 0xE014 / 0xE024 gain tables. So
 * `byte[1]` is the knob for every connect / ANC / low-battery / touch chime (all played as
 * MP3 voice prompts). Level 13 = 87 % ≈ -20.5 dB; level 6 = 40 % ≈ -40.5 dB; level 0 = -58.5 dB.
 */
export function parseChimeVolume(raw: Uint8Array): ChimeVolumeConfig {
  if (raw.length < 4) {
    throw new Error(
      `NVKEY 0xE084 payload too short (${raw.length} bytes, expected >= 4)`,
    );
  }
  const valid = isAb157xChimeVolumeLayout(raw);
  const maxLevel = valid ? raw[0] - 1 : CHIME_VOLUME_MAX_LEVEL;
  const level = Math.min(raw[1], maxLevel);
  const percent = valid ? raw[4 + level] : 0;
  return {
    level,
    maxLevel,
    percent,
    approxGainDb: valid ? promptGainDbForPercent(percent) : null,
    raw: new Uint8Array(raw),
  };
}

/**
 * Encode an updated `NVKEY 0xE084` payload: only `byte[1]` changes, clamped to the record's own
 * level range, and the record keeps its length. A null base uses the stock 865.10 table
 * (preview only; `setChimeVolume` always rewrites the record read from the buds).
 */
export function encodeChimeVolume(
  baseRaw: Uint8Array | null,
  level: number,
): Uint8Array {
  const out = new Uint8Array(
    baseRaw && isAb157xChimeVolumeLayout(baseRaw) ? baseRaw : STOCK_CHIME_VOLUME_RAW,
  );
  out[1] = clampChimeVolumeLevel(level, out[0] - 1);
  return out;
}

/** Read current global chime / voice prompt volume level from `NVKEY 0xE084`. */
export async function readChimeVolume(
  race: RaceClient,
): Promise<ChimeVolumeConfig> {
  const raw = await race.readNvkey(NVKEY_CHIME_VOLUME, 1500);
  if (!raw || raw.length < 4) {
    throw new Error("Unable to read chime volume table (NVKEY 0xE084).");
  }
  if (!isAb157xChimeVolumeLayout(raw)) {
    throw new Error(
      `NVKEY 0xE084 has an unexpected ${raw.length}-byte layout (not an AB157x prompt volume table).`,
    );
  }
  return parseChimeVolume(raw);
}

/**
 * Set the prompt / chime level (`0..maxLevel`) in `NVKEY 0xE084` on Agent + Partner
 * (`0x0D01`), changing only `byte[1]` and verifying read-back on both buds.
 *
 * No reload command exists or is needed: the firmware re-reads 0xE084 whenever it computes a
 * prompt gain. It reads its cached level just before that refresh, though, so the very next
 * prompt can still play at the old level; the new level applies from the following one.
 */
export async function setChimeVolume(
  race: RaceClient,
  peer: PeerDestination | null,
  level: number,
): Promise<ChimeVolumeConfig> {
  const existing = await readExistingForWrite(race, NVKEY_CHIME_VOLUME, isAb157xChimeVolumeLayout);
  const nextRaw = encodeChimeVolume(existing, level);
  const { raw, partnerSynced } = await writeNvkeyDualAndVerify(
    race,
    peer,
    NVKEY_CHIME_VOLUME,
    nextRaw,
  );
  return { ...parseChimeVolume(raw), partnerSynced };
}

// ---------------------------------------------------------------------------
// 4. Ear Tip Fit / Leakage Test (RACE 0x0E13 / 0x0E14)
// ---------------------------------------------------------------------------

export type EarTipFitStatus = "good" | "adjust" | "unknown";

export interface EarTipFitResult {
  left: EarTipFitStatus;
  right: EarTipFitStatus;
  leftScore?: number;
  rightScore?: number;
}

export interface EarTipFitTestOptions {
  signal?: AbortSignal;
  onStatus?: (status: "running" | "done" | "aborted" | "timeout") => void;
  timeoutMs?: number;
}

/**
 * Build `RACE 0x0E13` (`DSP_REALTIME_LEAKAGE`) start/stop frame (`MmiStageLeakageDetection.java`):
 * Payload: `[mode=0x00, enable=0x01|0x00]`.
 */
export function buildLeakageDetectionFrame(
  enable: boolean,
  mode = 0x00,
): Uint8Array {
  return buildRaceFrame(
    RACE_CMD.DSP_REALTIME_LEAKAGE,
    new Uint8Array([mode & 0xff, enable ? 0x01 : 0x00]),
  );
}

/**
 * Map Airoha sealing status code (`AirohaSealingInfo.java`) to UI fit verdict:
 *   - `0` (`READY`) -> `"good"`
 *   - `1 | 2 | 3` (`FAIL_CASE_1` / `FAIL_CASE_2`) -> `"adjust"`
 *   - `4` (`TIMEOUT`), `5` (`TERMINATE`), `6` (`ABSENT`), `-1`/`0xFF` -> `"unknown"`
 */
export function classifyEarTipFitCode(code: number): EarTipFitStatus {
  if (code === 0) return "good";
  if (code === 1 || code === 2 || code === 3) return "adjust";
  return "unknown";
}

/**
 * Parse Ear Tip Fit / Leakage Detection result frame (`RACE 0x0E13` indication or `0x0E14`):
 *   - `0x0E13` indication (`MmiStageLeakageDetection.java:43-44`, 21-byte frame -> 15-byte payload):
 *       `payload[0]` = status (`0` = ok)
 *       `payload[1]` = mode (`0` = leakage detection)
 *       `payload[13]` = Agent sealing code (`raw[19]`)
 *       `payload[14]` = Partner sealing code (`raw[20]`)
 *   - `0x0E14` status frame (compact variant):
 *       `payload[0]` = status (`0` = ok)
 *       `payload[1]` = Agent sealing code
 *       `payload[2]` = Partner sealing code
 */
export function parseLeakageDetectionResult(
  frame: RaceFrame,
  agentChannel: "left" | "right" | null = "left",
): EarTipFitResult | null {
  let agentCode: number;
  let partnerCode: number;

  if (
    frame.cmd === RACE_CMD.DSP_REALTIME_LEAKAGE &&
    frame.type === RACE_TYPE_INDICATION &&
    frame.payload.length >= 15 &&
    frame.payload[1] === 0x00
  ) {
    if (frame.payload[0] !== 0x00) {
      return { left: "unknown", right: "unknown" };
    }
    agentCode = frame.payload[13];
    partnerCode = frame.payload[14];
  } else if (
    frame.cmd === RACE_CMD.DSP_REALTIME_LEAKAGE_STATUS &&
    (frame.type === RACE_TYPE_INDICATION || frame.type === RACE_TYPE_RESPONSE) &&
    frame.payload.length >= 3
  ) {
    if (frame.payload[0] !== 0x00) {
      return { left: "unknown", right: "unknown" };
    }
    agentCode = frame.payload[1];
    partnerCode = frame.payload[2];
  } else {
    return null;
  }

  const agentIsRight = agentChannel === "right";
  const leftCode = agentIsRight ? partnerCode : agentCode;
  const rightCode = agentIsRight ? agentCode : partnerCode;

  return {
    left: classifyEarTipFitCode(leftCode),
    right: classifyEarTipFitCode(rightCode),
    leftScore: leftCode,
    rightScore: rightCode,
  };
}

/**
 * Run an on-ear leakage / ear tip fit test via `RACE 0x0E13` and await the DSP indication.
 * Automatically maps Agent/Partner scores to Left/Right via `race.getAudioChannel()`.
 */
export async function runEarTipFitTest(
  race: RaceClient,
  options: EarTipFitTestOptions = {},
): Promise<EarTipFitResult> {
  const { signal, onStatus, timeoutMs = 12000 } = options;
  if (signal?.aborted) {
    onStatus?.("aborted");
    return { left: "unknown", right: "unknown" };
  }

  let agentChannel: "left" | "right" | null = null;
  try {
    agentChannel = await race.getAudioChannel(1000);
  } catch {
    agentChannel = null;
  }

  return new Promise<EarTipFitResult>((resolve) => {
    let settled = false;
    let unsub: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (unsub) {
        unsub();
        unsub = null;
      }
      signal?.removeEventListener("abort", onAbort);
    };

    const finish = (
      result: EarTipFitResult,
      status: "done" | "aborted" | "timeout",
    ) => {
      if (settled) return;
      settled = true;
      cleanup();
      onStatus?.(status);
      resolve(result);
    };

    const stopBestEffort = () => {
      void race.sendRaw(buildLeakageDetectionFrame(false)).catch(() => {});
    };

    const onAbort = () => {
      stopBestEffort();
      finish({ left: "unknown", right: "unknown" }, "aborted");
    };

    signal?.addEventListener("abort", onAbort, { once: true });

    unsub = race.onFrame((frame) => {
      const parsed = parseLeakageDetectionResult(frame, agentChannel);
      if (parsed) {
        finish(parsed, "done");
      }
    });

    timer = setTimeout(() => {
      stopBestEffort();
      finish({ left: "unknown", right: "unknown" }, "timeout");
    }, timeoutMs);

    onStatus?.("running");
    void race.sendRaw(buildLeakageDetectionFrame(true)).catch(() => {
      finish({ left: "unknown", right: "unknown" }, "aborted");
    });
  });
}

// ---------------------------------------------------------------------------
// 5. Live Ambient / Wind Telemetry (RACE 0x0E15)
// ---------------------------------------------------------------------------

export interface EnvironmentDetectionResult {
  supported: boolean;
  level: number;
  ffDb?: number;
  fbDb?: number;
  windDetected?: boolean;
  windGainDb?: number;
  agentNoiseDb?: number;
  partnerNoiseDb?: number;
}

/** Build `RACE 0x0E15` ambient environment detection query (`AncStageGetEnvironmentDetectionInfo.java`). */
export function buildEnvironmentDetectionQueryFrame(): Uint8Array {
  return buildRaceFrame(
    RACE_CMD.DSP_REALTIME_ENV_DETECT,
    new Uint8Array([ENV_DETECT_TYPE_AMBIENT]),
  );
}

/** Build `RACE 0x0E15` wind detection query (`AncStageGetWindInfo.java`). */
export function buildWindInfoQueryFrame(): Uint8Array {
  return buildRaceFrame(
    RACE_CMD.DSP_REALTIME_ENV_DETECT,
    new Uint8Array([ENV_DETECT_TYPE_WIND]),
  );
}

/**
 * Parse `RACE 0x0E15` ambient environment detection payload:
 *   - Response (`0x5B`, `AncStageGetEnvironmentDetectionInfo.java:39`, 11 bytes):
 *       `[status=0, type=3, ffGain i16(0.01dB), fbGain i16(0.01dB), level u8, agentNoise i16, partnerNoise i16]`
 *   - Indication (`0x5D`, `AirohaAncMgr.java:84-85`, 10 bytes):
 *       `[type=3, ffGain i16(0.01dB), fbGain i16(0.01dB), level u8, agentNoise i16, partnerNoise i16]`
 */
export function parseEnvironmentDetectionPayload(
  payload: Uint8Array,
  isIndication = false,
): {
  level: number;
  ffDb: number;
  fbDb: number;
  agentNoiseDb: number;
  partnerNoiseDb: number;
} | null {
  const off = isIndication ? 0 : 1;
  if (payload.length < off + 10) return null;
  if (!isIndication && payload[0] !== 0x00) return null;
  if (payload[off] !== ENV_DETECT_TYPE_AMBIENT) return null;

  return {
    ffDb: readInt16LE(payload, off + 1) / 100,
    fbDb: readInt16LE(payload, off + 3) / 100,
    level: payload[off + 5],
    agentNoiseDb: readInt16LE(payload, off + 6),
    partnerNoiseDb: readInt16LE(payload, off + 8),
  };
}

/**
 * Parse `RACE 0x0E15` wind info payload (`AncStageGetWindInfo.java` & `AirohaAncMgr.java:90-93`):
 *   - Response (`0x5B`, 4 bytes): `[status=0, type=2, windGain i16(0.01dB)]`
 *   - Indication (`0x5D`, 3 bytes): `[type=2, windGain i16(0.01dB)]`
 */
export function parseWindInfoPayload(
  payload: Uint8Array,
  isIndication = false,
): { windGainDb: number; windDetected: boolean } | null {
  const off = isIndication ? 0 : 1;
  if (payload.length < off + 3) return null;
  if (!isIndication && payload[0] !== 0x00) return null;
  if (payload[off] !== ENV_DETECT_TYPE_WIND) return null;

  const windGainDb = readInt16LE(payload, off + 1) / 100;
  return {
    windGainDb,
    windDetected: Math.abs(windGainDb) > 0.01,
  };
}

/**
 * Query live ambient noise level, FF/FB gain, and wind detection telemetry via `RACE 0x0E15`.
 * Gracefully returns `{ supported: false, level: 0 }` on firmwares that don't expose `0x0E15`.
 */
export async function readEnvironmentDetection(
  race: RaceClient,
  timeoutMs = 1500,
): Promise<EnvironmentDetectionResult> {
  let ambient: ReturnType<typeof parseEnvironmentDetectionPayload> = null;
  let wind: ReturnType<typeof parseWindInfoPayload> = null;

  try {
    const resp = await race.request(
      buildEnvironmentDetectionQueryFrame(),
      (f) =>
        (f.cmd === RACE_CMD.DSP_REALTIME_ENV_DETECT ||
          f.cmd === RACE_CMD.DSP_REALTIME_ENV_DETECT_1562) &&
        f.type === RACE_TYPE_RESPONSE &&
        f.payload.length >= 2 &&
        f.payload[1] === ENV_DETECT_TYPE_AMBIENT,
      timeoutMs,
    );
    ambient = parseEnvironmentDetectionPayload(resp.payload, false);
  } catch {
    ambient = null;
  }

  try {
    const windResp = await race.request(
      buildWindInfoQueryFrame(),
      (f) =>
        (f.cmd === RACE_CMD.DSP_REALTIME_ENV_DETECT ||
          f.cmd === RACE_CMD.DSP_REALTIME_ENV_DETECT_1562) &&
        f.type === RACE_TYPE_RESPONSE &&
        f.payload.length >= 2 &&
        f.payload[1] === ENV_DETECT_TYPE_WIND,
      Math.min(timeoutMs, 800),
    );
    wind = parseWindInfoPayload(windResp.payload, false);
  } catch {
    wind = null;
  }

  if (!ambient && !wind) {
    return { supported: false, level: 0 };
  }

  return {
    supported: true,
    level: ambient?.level ?? 0,
    ...(ambient
      ? {
          ffDb: ambient.ffDb,
          fbDb: ambient.fbDb,
          agentNoiseDb: ambient.agentNoiseDb,
          partnerNoiseDb: ambient.partnerNoiseDb,
        }
      : {}),
    ...(wind
      ? {
          windDetected: wind.windDetected,
          windGainDb: wind.windGainDb,
        }
      : {}),
  };
}
