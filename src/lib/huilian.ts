/**
 * Huilian (StarFun / SmartLinkCore) protocol driver & Web Serial SPP transport.
 *
 * Protocol, 16-bit LFSR handshake (`SmartLinkCore::CLFSR`, poly `0xD103`),
 * CRC-8/MAXIM (`0x8C`), CRC-16/CCITT (`0x1021`), and all `0xC0` commands verified
 * directly from StarFun (`com.sjbt.base.bt.CMDConfig`, `BtBusinessManager`,
 * `CustomEqActivity`, and `libuparser-lib.so`).
 *
 * Covers Huilian models: Pro 3 V7/V6 Huilian (377H3), Pro 2 V5.4/V5.3 Huilian (277/377),
 * AirPods 4 / Gen 5.1 Huilian, and AirPods 2/3 Huilian (247).
 */

import { checkWebSerialSupport } from "./transport";
import { type ByteTransport, toHex } from "./race";

/** Standard Bluetooth Classic SPP UUID used by StarFun (`BTConfig.SPP_UUID`). */
export const HUILIAN_SPP_UUID = "00001101-0000-1000-8000-00805f9b34fb";

/** Optional BLE GATT UUIDs declared in `BTConfig.java`. */
export const HUILIAN_BLE_SERVICE = "0000fff0-0000-1000-8000-00805f9b34fb";
export const HUILIAN_BLE_WRITE = "0000fff1-0000-1000-8000-00805f9b34fb";
export const HUILIAN_BLE_NOTIFY = "0000fff2-0000-1000-8000-00805f9b34fb";

export type HuilianNoiseMode = "wind" | "anc" | "transparency" | "adaptive";
export type HuilianSpatialMode = "off" | "fixed" | "head-tracked";

export interface HuilianDeviceInfo {
  chipset: "huilian";
  chipModel: string;
  productModel: string;
  firmwareVersion: string;
  productType: string;
  btAddress: string;
  serial: string;
  bluetoothName: string;
  batteryLeft: number | null;
  batteryRight: number | null;
  batteryCase: number | null;
  leftConnected: boolean;
  rightConnected: boolean;
  leftCharging?: boolean;
  rightCharging?: boolean;
  caseCharging?: boolean;
  supportsAnc: boolean;
  supportsAdaptive: boolean;
  supportsSpatial: boolean;
  supportsEq: boolean;
}

export interface HuilianBatterySnapshot {
  batteryLeft: number | null;
  batteryRight: number | null;
  batteryCase: number | null;
  leftConnected: boolean;
  rightConnected: boolean;
  leftCharging: boolean;
  rightCharging: boolean;
  caseCharging: boolean;
}

export interface HuilianExtraInfo {
  deviceId: string | null;
  product: string | null;
  productionDate: string | null;
  otaSupported: boolean | null;
  versionMismatch: boolean | null;
  singleBudOnly: boolean | null;
  inOtaMode: boolean | null;
  dualStatusRaw: number | null;
}

/**
 * Decode a single StarFun `C0 09` battery byte (`HomeActivity2.setBatteryInfo` & `Config.java`):
 * - `0xFF` (255) = disconnected (`null`)
 * - `0x7F` (127) = unknown (`null`)
 * - `128..254` (`0x80` bit set) = charging, percentage = `raw - 128`
 * - `0..100` = discharging percentage
 */
export function decodeHuilianBatteryByte(raw: number | undefined): {
  percent: number | null;
  charging: boolean;
  connected: boolean;
} {
  if (raw === undefined || raw === 0xff || raw === 0x7f) {
    return { percent: null, charging: false, connected: false };
  }
  if (raw >= 0x80 && raw < 0xff) {
    const pct = raw - 0x80;
    return {
      percent: pct <= 100 ? pct : 100,
      charging: true,
      connected: true,
    };
  }
  if (raw <= 100) {
    return { percent: raw, charging: false, connected: true };
  }
  return { percent: null, charging: false, connected: false };
}

/** Decode `C0 09` 3-byte payload `[right, left, case]` into normalized battery & charging state. */
export function decodeHuilianBatteryPayload(
  payload: Uint8Array | null,
): HuilianBatterySnapshot {
  const right = decodeHuilianBatteryByte(
    payload && payload.length >= 3 ? payload[0] : 0xff,
  );
  const left = decodeHuilianBatteryByte(
    payload && payload.length >= 3 ? payload[1] : 0xff,
  );
  const box = decodeHuilianBatteryByte(
    payload && payload.length >= 3 ? payload[2] : 0xff,
  );
  return {
    batteryLeft: left.percent,
    batteryRight: right.percent,
    batteryCase: box.percent,
    leftConnected: left.connected,
    rightConnected: right.connected,
    leftCharging: left.charging,
    rightCharging: right.charging,
    caseCharging: box.charging,
  };
}

/** Human-readable product type label for `C0 08` (`BtBusinessManager.java:584-634`). */
export function huilianProductTypeName(code: string): string {
  switch (code.toUpperCase()) {
    case "02":
      return "AirPods 2 (TWS Gen 2)";
    case "03":
      return "AirPods Pro (TWS Pro)";
    case "04":
      return "AirPods 3 (TWS Gen 3)";
    case "0A":
      return "YP3";
    default:
      return code ? `Type 0x${code.toUpperCase()}` : "Unknown";
  }
}

export interface HuilianSettings {
  popupEnabled: boolean;
  voiceWake: boolean;
  inEarDetection: boolean;
  gameMode: boolean;
  noiseMode: HuilianNoiseMode;
  spatialMode: HuilianSpatialMode;
  audioPreset: number; // 1..4
  longPressLeft: string; // "01" | "02" | "03"
  longPressRight: string;
  doubleTapLeft: string; // "01".."05"
  doubleTapRight: string;
  personalizedVolume: boolean;
  conversationAwareness: boolean;
  loudSoundReduction: boolean;
}

export const HUILIAN_DOUBLE_TAP_OPTIONS = [
  { code: "01", label: "Off" },
  { code: "02", label: "Voice Assistant" },
  { code: "03", label: "Play / Pause" },
  { code: "04", label: "Next Track" },
  { code: "05", label: "Previous Track" },
] as const;

export const HUILIAN_LONG_PRESS_OPTIONS = [
  { code: "01", label: "Voice Assistant" },
  { code: "02", label: "Noise Control" },
  { code: "03", label: "Spatial Audio / Low Latency" },
] as const;

/** Context-aware long-press labels matching StarFun's 4 device-capability arrays (`HomeActivity2.java:3084-3177`). */
export function getHuilianLongPressOptions(
  supportsAdaptive: boolean,
  supportsSpatial: boolean,
): Array<{ code: "01" | "02" | "03"; label: string }> {
  return [
    { code: "01", label: "Voice Assistant" },
    {
      code: "02",
      label: supportsAdaptive
        ? "Noise Control (Wind / Transparency / Adaptive / ANC)"
        : "Noise Control (Wind / ANC / Transparency)",
    },
    {
      code: "03",
      label: supportsSpatial
        ? "Spatial Audio (Off / Head Tracked / Fixed / Low Latency)"
        : "Low Latency Mode",
    },
  ];
}

export const HUILIAN_AUDIO_PRESETS = [
  { code: 1, label: "Near Field Surround" },
  { code: 2, label: "Clear Melodies" },
  { code: 3, label: "Live Rhythm" },
  { code: 4, label: "Wide Surround" },
] as const;

/** StarFun EqPresetEffect.getNameByIndex (ids, not list positions). 170 = Custom. */
export const HUILIAN_EQ_PRESET_NAMES: Record<number, string> = {
  0: "Default", 1: "Rock", 2: "Pop", 3: "Classical", 4: "Country", 5: "Folk",
  6: "Jazz", 7: "Standard", 8: "Hip-Hop", 9: "Electronic", 10: "Dance", 11: "Blues",
  12: "Ballad", 13: "Reserved", 14: "Spatial", 15: "Heavy Metal", 16: "Standard Mode",
  17: "Vocal", 18: "Bass Boost", 19: "Treble Boost", 170: "Custom",
};
export const HUILIAN_EQ_CUSTOM_ID = 170;

/** StarFun `Eq2ItemType` parameter codes used in `C0 92`, `C0 A3`, and `SLEQ` `.eq2` flash data. */
export const HUILIAN_EQ_PARAM_TYPE = {
  FREQ: 0,
  Q: 1,
  GAIN: 2,
  FILTER_TYPE: 3,
  INPUT_VOLUME: 221, // 0xDD pre-gain (-12..+12 dB)
  ENABLE: 252, // 0xFC (1.0 = enabled, 0.0 = disabled)
} as const;

/** StarFun `Eq2ItemType` biquad filter type codes (param type `3`). */
export const HUILIAN_EQ_FILTER_TYPE = {
  LOW_SHELF: 0,
  PEAKING: 1,
  HIGH_SHELF: 2,
  LOW_PASS: 3,
  BAND_PASS: 4,
  HIGH_PASS: 5,
} as const;

export interface HuilianEqPresets {
  ids: number[]; // includes 170 (Custom) last, like the vendor app
  current: number;
}

export interface HuilianCustomEqBand {
  freq: number;
  gain: number;
  q: number;
  enabled: boolean;
  type?: "lowshelf" | "peaking" | "highshelf" | number;
}

export interface HuilianCustomEqCapabilities {
  freqCount: number;
  paramTypes: number[];
  supportsPreGain: boolean;
  supportsFilterType: boolean;
}

export interface HuilianCustomEqConfig {
  preGain: number;
  bands: HuilianCustomEqBand[];
}

export type HuilianCustomEqSupport = "checking" | "supported" | "unsupported";

/**
 * Decide whether the 10-band custom EQ (`C0 A3`) may be offered, from the `C0 92`
 * capability read. StarFun itself reads `C0 92` before it opens its custom EQ screen and
 * then sends only the parameter types the earbuds listed (`HomeActivity2.java:2973-2982`,
 * `CustomEqActivity.java:304-368`), so earbuds that do not answer it, or report no bands
 * or no gain parameter, are presets-only as far as the vendor protocol goes.
 *
 * `undefined` means the read has not finished yet; `null` means the earbuds did not answer.
 */
export function huilianCustomEqSupport(
  caps: HuilianCustomEqCapabilities | null | undefined,
): HuilianCustomEqSupport {
  if (caps === undefined) return "checking";
  if (!caps || caps.freqCount <= 0) return "unsupported";
  // An empty list counts as unsupported too: StarFun would send nothing, and
  // `applyCustomEqGains` reads an empty list as "send every parameter type".
  if (!caps.paramTypes.includes(HUILIAN_EQ_PARAM_TYPE.GAIN)) return "unsupported";
  return "supported";
}

export type HuilianCustomEqSendState =
  | "checking"
  | "ready"
  | "unsupported"
  | "stalled";

/**
 * Whether the Equalizer tab may send its curve to Huilian earbuds right now.
 * `stalled` is set after a `C0 A3` write went unanswered although the capability read
 * listed a custom EQ; live preview then pauses instead of failing on every change.
 */
export function huilianCustomEqSendState(
  caps: HuilianCustomEqCapabilities | null | undefined,
  stalled: boolean,
): HuilianCustomEqSendState {
  const support = huilianCustomEqSupport(caps);
  if (support !== "supported") return support;
  return stalled ? "stalled" : "ready";
}

export type HuilianFlashSaveState = "checking" | "ready" | "retry";

/**
 * What the Save to Flash panel may do with its own `C0 92` capability read.
 *
 * The panel is only shown once the Equalizer tab's read said the earbuds have a custom EQ,
 * so a missing list here is a lost reply, not a missing feature. Save stays off without the
 * list (it would otherwise send every parameter type), and `retry` tells the panel to offer
 * the read again instead of leaving Save disabled until the next connection.
 */
export function huilianFlashSaveState(
  caps: HuilianCustomEqCapabilities | null | undefined,
): HuilianFlashSaveState {
  if (caps === undefined) return "checking";
  return caps ? "ready" : "retry";
}

/** A `0xC0` command the earbuds never answered (see `HuilianClient.sendCommand`). */
export function isHuilianTimeout(e: unknown): boolean {
  return e instanceof Error && /^Timeout waiting for Huilian response/.test(e.message);
}

function encodeHuilianFilterType(
  t: HuilianCustomEqBand["type"],
): number {
  if (typeof t === "number" && Number.isFinite(t)) return t;
  if (t === "lowshelf") return HUILIAN_EQ_FILTER_TYPE.LOW_SHELF;
  if (t === "highshelf") return HUILIAN_EQ_FILTER_TYPE.HIGH_SHELF;
  return HUILIAN_EQ_FILTER_TYPE.PEAKING;
}

function decodeHuilianFilterType(
  code: number,
): "lowshelf" | "peaking" | "highshelf" | number {
  if (code === HUILIAN_EQ_FILTER_TYPE.LOW_SHELF) return "lowshelf";
  if (code === HUILIAN_EQ_FILTER_TYPE.PEAKING) return "peaking";
  if (code === HUILIAN_EQ_FILTER_TYPE.HIGH_SHELF) return "highshelf";
  return code;
}

const DEFAULT_CUSTOM_EQ_FREQS = [
  32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000,
];

/**
 * Encode a Huilian custom EQ config into StarFun's exact `SLEQ` `.eq2` binary container
 * (verified byte-for-byte against `libuparser-lib.so` `buildEq2DataBuffer` and `demo.eq2`).
 */
export function buildSleqBuffer(
  config: HuilianCustomEqConfig,
  paramTypes?: number[],
): Uint8Array {
  const allow = (type: number) =>
    !paramTypes || paramTypes.length === 0 || paramTypes.includes(type);
  const items: Array<{ type: number; idx: number; val: number }> = [];
  if (allow(HUILIAN_EQ_PARAM_TYPE.INPUT_VOLUME)) {
    const preGain = Math.max(-12, Math.min(12, config.preGain || 0));
    items.push({ type: HUILIAN_EQ_PARAM_TYPE.INPUT_VOLUME, idx: 0, val: preGain });
  }
  config.bands.forEach((b, idx) => {
    if (allow(HUILIAN_EQ_PARAM_TYPE.FREQ)) {
      items.push({ type: HUILIAN_EQ_PARAM_TYPE.FREQ, idx, val: b.freq });
    }
    if (allow(HUILIAN_EQ_PARAM_TYPE.GAIN)) {
      // Same rule as the live preview: without an enable parameter a
      // switched-off band can only be stored as flat.
      const audible = b.enabled || allow(HUILIAN_EQ_PARAM_TYPE.ENABLE);
      items.push({
        type: HUILIAN_EQ_PARAM_TYPE.GAIN,
        idx,
        val: audible ? Math.max(-12, Math.min(12, b.gain)) : 0,
      });
    }
    if (allow(HUILIAN_EQ_PARAM_TYPE.Q)) {
      items.push({ type: HUILIAN_EQ_PARAM_TYPE.Q, idx, val: b.q });
    }
    if (allow(HUILIAN_EQ_PARAM_TYPE.FILTER_TYPE)) {
      items.push({
        type: HUILIAN_EQ_PARAM_TYPE.FILTER_TYPE,
        idx,
        val: encodeHuilianFilterType(b.type),
      });
    }
    if (allow(HUILIAN_EQ_PARAM_TYPE.ENABLE)) {
      items.push({
        type: HUILIAN_EQ_PARAM_TYPE.ENABLE,
        idx,
        val: b.enabled ? 1 : 0,
      });
    }
  });

  const groupCount = 1;
  const headerLen = 10 + 2 * groupCount; // 12 bytes covered by headerCrc
  const dataOffset = 14 + 2 * groupCount; // 16 bytes (no extra metadata)
  const out = new Uint8Array(dataOffset + items.length * 8);
  const dv = new DataView(out.buffer);

  // Magic "SLEQ"
  out[0] = 0x53;
  out[1] = 0x4c;
  out[2] = 0x45;
  out[3] = 0x51;
  out[4] = 0x02; // version 2
  out[5] = groupCount;
  dv.setUint16(6, 0, true);
  dv.setUint16(8, dataOffset, true);
  dv.setUint16(10, items.length, true);

  let pos = dataOffset;
  for (const it of items) {
    out[pos++] = 0; // pageId = PID_MUSIC (0)
    out[pos++] = it.type & 0xff;
    out[pos++] = it.idx & 0xff;
    out[pos++] = 0;
    dv.setFloat32(pos, it.val, true);
    pos += 4;
  }

  const headerCrc = crc16Ccitt(0xffff, out.subarray(0, headerLen));
  const dataCrc = crc16Ccitt(0xffff, out.subarray(dataOffset));
  dv.setUint16(headerLen, headerCrc, true);
  dv.setUint16(headerLen + 2, dataCrc, true);
  return out;
}

/**
 * Parse a StarFun `SLEQ` `.eq2` binary buffer returned by `C0 93` + `C0 94`
 * (verifying both CRC-16/CCITT checksums and extracting music EQ page 0).
 */
export function parseSleqBuffer(bytes: Uint8Array): HuilianCustomEqConfig | null {
  if (bytes.length < 16) return null;
  if (
    bytes[0] !== 0x53 ||
    bytes[1] !== 0x4c ||
    bytes[2] !== 0x45 ||
    bytes[3] !== 0x51
  ) {
    return null;
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const groupCount = bytes[5];
  if (groupCount < 1) return null;
  const headerLen = 10 + 2 * groupCount;
  if (bytes.length < headerLen + 4) return null;
  const dataOffset = dv.getUint16(8, true);
  if (dataOffset < headerLen + 4 || dataOffset > bytes.length) return null;

  const expectedHeaderCrc = dv.getUint16(headerLen, true);
  const expectedDataCrc = dv.getUint16(headerLen + 2, true);
  const calcHeaderCrc = crc16Ccitt(0xffff, bytes.subarray(0, headerLen));
  const calcDataCrc = crc16Ccitt(0xffff, bytes.subarray(dataOffset));
  if (calcHeaderCrc !== expectedHeaderCrc || calcDataCrc !== expectedDataCrc) {
    return null;
  }

  let preGain = 0;
  const bandMap = new Map<number, HuilianCustomEqBand>();
  const ensureBand = (idx: number): HuilianCustomEqBand => {
    let b = bandMap.get(idx);
    if (!b) {
      b = {
        freq: DEFAULT_CUSTOM_EQ_FREQS[idx] ?? 1000,
        gain: 0,
        q: 1.4,
        enabled: true,
        type: "peaking",
      };
      bandMap.set(idx, b);
    }
    return b;
  };

  for (let pos = dataOffset; pos + 8 <= bytes.length; pos += 8) {
    const pageId = bytes[pos];
    if (pageId !== 0) continue; // PID_MUSIC only
    const paramType = bytes[pos + 1];
    const itemIdx = bytes[pos + 2];
    const val = dv.getFloat32(pos + 4, true);
    if (!Number.isFinite(val)) continue;
    if (paramType === HUILIAN_EQ_PARAM_TYPE.INPUT_VOLUME) {
      preGain = val;
    } else if (paramType === HUILIAN_EQ_PARAM_TYPE.FREQ) {
      ensureBand(itemIdx).freq = Math.round(val);
    } else if (paramType === HUILIAN_EQ_PARAM_TYPE.Q) {
      ensureBand(itemIdx).q = val;
    } else if (paramType === HUILIAN_EQ_PARAM_TYPE.GAIN) {
      ensureBand(itemIdx).gain = val;
    } else if (paramType === HUILIAN_EQ_PARAM_TYPE.FILTER_TYPE) {
      ensureBand(itemIdx).type = decodeHuilianFilterType(Math.round(val));
    } else if (paramType === HUILIAN_EQ_PARAM_TYPE.ENABLE) {
      ensureBand(itemIdx).enabled = val !== 0;
    }
  }

  const bands = Array.from(bandMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, b]) => b);

  return { preGain, bands };
}

/**
 * Hearing assistance / custom transparency (StarFun HearHelpActivity): 25 little-endian
 * floats. "a" and "b" are the two buds. Tune curves come from com/sjbt/base/Config.java.
 */
export interface HuilianHearing {
  enable: boolean;
  aTune: number[]; aGain: number; aTone: number; aConvBoost: boolean; aAmbientNr: number;
  bTune: number[]; bGain: number; bTone: number; bConvBoost: boolean; bAmbientNr: number;
}

export const HUILIAN_HEARING_TUNES: Record<string, number[]> = {
  "Balanced · Soft": [17.834, 17.976, 17.898, 19.536, 21.036, 26.119, 30.808, 30.808],
  "Balanced · Mid": [27.258, 30.005, 35.224, 39.653, 42.296, 44.859, 49.524, 49.524],
  "Balanced · Strong": [46.903, 47.584, 48.769, 56.048, 58.93, 58.918, 56.284, 56.284],
  "Volume · Soft": [9.211, 10.699, 13.294, 29.367, 39.53, 34.12, 27.246, 27.246],
  "Volume · Mid": [11.814, 16.786, 28.896, 52.948, 58.626, 60.108, 61.695, 61.695],
  "Volume · Strong": [25.765, 35.176, 54.828, 67.298, 70.391, 71.261, 76.058, 76.058],
  "Brightness · Soft": [9.294, 9.807, 11.696, 17.908, 22.625, 39.238, 53.263, 53.263],
  "Brightness · Mid": [21.981, 23.335, 26.366, 34.96, 43.961, 57.307, 69.521, 69.521],
  "Brightness · Strong": [41.461, 42.721, 45.38, 51.89, 57.866, 67.935, 74.058, 74.058],
};

export function encodeHuilianHearing(h: HuilianHearing): Uint8Array {
  const out = new Uint8Array(3 + 100);
  out[0] = 0xc0; out[1] = 0x82; out[2] = 100;
  const dv = new DataView(out.buffer);
  let o = 3;
  const f = (v: number) => { dv.setFloat32(o, v, true); o += 4; };
  const tune = (t: number[]) => { for (let i = 0; i < 8; i++) f(t[i] ?? 0); };
  f(h.enable ? 1 : 0);
  tune(h.aTune); f(h.aGain); f(h.aTone); f(h.aConvBoost ? 1 : 0); f(h.aAmbientNr);
  tune(h.bTune); f(h.bGain); f(h.bTone); f(h.bConvBoost ? 1 : 0); f(h.bAmbientNr);
  return out;
}

export function decodeHuilianHearing(data: Uint8Array): HuilianHearing | null {
  if (data.length < 100) return null;
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let o = 0;
  const f = () => { const v = dv.getFloat32(o, true); o += 4; return Number.isFinite(v) ? v : 0; };
  const tune = () => Array.from({ length: 8 }, f);
  const enable = f() === 1;
  const aTune = tune(), aGain = f(), aTone = f(), aConvBoost = f() === 1, aAmbientNr = f();
  const bTune = tune(), bGain = f(), bTone = f(), bConvBoost = f() === 1, bAmbientNr = f();
  return { enable, aTune, aGain, aTone, aConvBoost, aAmbientNr, bTune, bGain, bTone, bConvBoost, bAmbientNr };
}

/**
 * The vendor app's two sliders: amplification (−1..1) and balance (−1..1) combine into
 * per-bud gains (UserHearFragment.setGainValue / updateHearingHelpBean).
 */
export function hearingGains(amplify: number, balance: number) {
  return balance < 0
    ? { aGain: amplify - balance, bGain: amplify }
    : { aGain: amplify, bGain: amplify + balance };
}
export function hearingSliders(h: Pick<HuilianHearing, "aGain" | "bGain">) {
  return { amplify: Math.max(-1, Math.min(h.aGain, h.bGain)), balance: Math.max(-1, Math.min(1, h.bGain - h.aGain)) };
}

/**
 * Exact `SmartLinkCore::CLFSR::Encrypt_Data` from `libuparser-lib.so` (poly `0xD103`).
 */
export function huilianLfsrEncrypt(
  seed: number,
  input: Uint8Array,
): Uint8Array {
  let state = seed & 0xffff;
  const out = new Uint8Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const b = input[i];
    let enc = 0;
    for (let bit = 7; bit >= 0; bit--) {
      const msb = (state >> 15) & 1;
      const inBit = (b >> bit) & 1;
      enc = (enc << 1) | (inBit ^ msb);
      state = (((state << 1) ^ (msb ? 0xd103 : 0)) | msb) & 0xffff;
    }
    out[i] = enc & 0xff;
  }
  return out;
}

/** Exact `SmartLinkCore::CLFSR::crc8_maxim` (poly `0x8C`, LSB-first, init `0x00`). */
export function crc8Maxim(data: Uint8Array): number {
  let crc = 0;
  for (let i = 0; i < data.length; i++) {
    let b = (data[i] ^ crc) & 0xff;
    for (let bit = 0; bit < 8; bit++) {
      b = (b & 1) !== 0 ? ((b >>> 1) ^ 0x8c) & 0xff : (b >>> 1) & 0xff;
    }
    crc = b;
  }
  return crc;
}

/** Exact `SmartLinkCore::CLFSR::get_crc` (CRC-16/CCITT poly `0x1021`, MSB-first). */
export function crc16Ccitt(init: number, data: Uint8Array): number {
  let crc = init & 0xffff;
  for (let i = 0; i < data.length; i++) {
    let b = data[i];
    for (let bit = 0; bit < 8; bit++) {
      const xor = (((crc >>> 8) ^ b) & 0x80) !== 0;
      crc = ((crc << 1) ^ (xor ? 0x1021 : 0)) & 0xffff;
      b = (b << 1) & 0xff;
    }
  }
  return crc;
}

function randomAsciiBytes(len: number): Uint8Array {
  const chars =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = chars.charCodeAt(Math.floor(Math.random() * chars.length));
  }
  return out;
}

function hexBytes(hex: string): Uint8Array {
  const clean = hex.replace(/\s+/g, "");
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function decodeText(bytes: Uint8Array): string {
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  return new TextDecoder().decode(bytes.subarray(0, end)).trim();
}

interface SerialPortLike {
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  addEventListener?: (event: string, cb: () => void) => void;
  removeEventListener?: (event: string, cb: () => void) => void;
}

interface NavigatorSerialLike {
  requestPort(options?: {
    allowedBluetoothServiceClassIds?: string[];
    filters?: Array<{ bluetoothServiceClassId?: string }>;
  }): Promise<SerialPortLike>;
}

/**
 * Web Serial Classic SPP transport (`0x1101`) for Huilian earbuds in desktop Chrome/Edge.
 */
export class HuilianSerialTransport implements ByteTransport {
  readonly kind = "webserial" as const;
  readonly name = "Huilian Bluetooth SPP (0x1101)";
  private port: SerialPortLike;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private writeChain: Promise<void> = Promise.resolve();
  private dataListeners = new Set<(chunk: Uint8Array) => void>();
  private discListeners = new Set<() => void>();
  private _connected = false;
  private closing = false;

  private constructor(port: SerialPortLike) {
    this.port = port;
  }

  get connected(): boolean {
    return this._connected;
  }

  static async connect(): Promise<HuilianSerialTransport> {
    const support = checkWebSerialSupport();
    if (!support.supported) {
      throw new Error(support.reason);
    }
    const serial = (navigator as unknown as { serial: NavigatorSerialLike })
      .serial;
    const port = await serial.requestPort({
      allowedBluetoothServiceClassIds: [HUILIAN_SPP_UUID],
      filters: [{ bluetoothServiceClassId: HUILIAN_SPP_UUID }],
    });
    await port.open({ baudRate: 115200 });
    const t = new HuilianSerialTransport(port);
    t.startReading();
    return t;
  }

  private startReading(): void {
    this._connected = true;
    const onDisc = () => {
      if (!this.closing) this.handleDisconnect();
    };
    this.port.addEventListener?.("disconnect", onDisc);
    void (async () => {
      try {
        while (!this.closing && this.port.readable) {
          this.reader = this.port.readable.getReader();
          try {
            while (true) {
              const { value, done } = await this.reader.read();
              if (done) break;
              if (value && value.length > 0) {
                for (const cb of this.dataListeners) cb(value);
              }
            }
          } finally {
            this.reader.releaseLock();
            this.reader = null;
          }
        }
      } catch {
        // closed
      } finally {
        this.port.removeEventListener?.("disconnect", onDisc);
        this.handleDisconnect();
      }
    })();
  }

  private handleDisconnect(): void {
    if (!this._connected) return;
    this._connected = false;
    for (const cb of this.discListeners) cb();
  }

  onData(cb: (chunk: Uint8Array) => void): () => void {
    this.dataListeners.add(cb);
    return () => this.dataListeners.delete(cb);
  }

  onDisconnect(cb: () => void): () => void {
    this.discListeners.add(cb);
    return () => this.discListeners.delete(cb);
  }

  write(data: Uint8Array): Promise<void> {
    if (!this._connected || !this.port.writable) {
      return Promise.reject(new Error("Huilian SPP port is not open"));
    }
    const task = this.writeChain.then(async () => {
      if (!this.port.writable) throw new Error("Port closed");
      const writer = this.port.writable.getWriter();
      try {
        await writer.write(data);
      } finally {
        writer.releaseLock();
      }
    });
    this.writeChain = task.catch(() => {});
    return task;
  }

  async close(): Promise<void> {
    this.closing = true;
    try {
      await this.reader?.cancel();
    } catch {
      // ignore
    }
    try {
      await this.port.close();
    } catch {
      // ignore
    }
    this.handleDisconnect();
  }
}

export interface HuilianLogEntry {
  ts: number;
  dir: "TX" | "RX";
  cmd: string;
  hex: string;
}

export type HuilianEvent =
  | ({ type: "battery" } & HuilianBatterySnapshot)
  | { type: "inEarStatus"; bothInEar: boolean }
  | { type: "noiseMode"; mode: HuilianNoiseMode }
  | { type: "spatialMode"; mode: HuilianSpatialMode }
  | { type: "settings"; patch: Partial<HuilianSettings> }
  | { type: "raw"; cmd: number; payload: Uint8Array };

function decodeNoiseModeByte(code: number): HuilianNoiseMode {
  if (code === 0x01) return "anc";
  if (code === 0x02) return "transparency";
  if (code === 0x03) return "adaptive";
  return "wind";
}

function decodeSpatialModeByte(code: number): HuilianSpatialMode {
  if (code === 0x02) return "head-tracked";
  if (code === 0x01) return "fixed";
  return "off";
}

/** Decode a complete `0xC0` response/push frame into a typed `HuilianEvent`. */
export function decodeHuilianEvent(frame: Uint8Array): HuilianEvent | null {
  if (frame.length < 3 || frame[0] !== 0xc0) return null;
  const cmd = frame[1];
  const payload = frame.subarray(3, Math.min(frame.length, 3 + frame[2]));
  if (cmd === 0x09 && payload.length >= 3) {
    return { type: "battery", ...decodeHuilianBatteryPayload(payload) };
  }
  if (cmd === 0x0a && payload.length >= 1) {
    return { type: "inEarStatus", bothInEar: payload[0] === 0x01 };
  }
  if (cmd === 0x59 && payload.length >= 1) {
    return { type: "noiseMode", mode: decodeNoiseModeByte(payload[0]) };
  }
  if (cmd === 0x58 && payload.length >= 1) {
    return { type: "spatialMode", mode: decodeSpatialModeByte(payload[0]) };
  }
  if (payload.length >= 1) {
    const b = payload[0];
    const hex2 = b.toString(16).padStart(2, "0").toUpperCase();
    if (cmd === 0x50) return { type: "settings", patch: { popupEnabled: b === 0x01 } };
    if (cmd === 0x52) return { type: "settings", patch: { voiceWake: b !== 0x00 } };
    if (cmd === 0x55) return { type: "settings", patch: { inEarDetection: b !== 0x00 } };
    if (cmd === 0x56) return { type: "settings", patch: { audioPreset: b || 1 } };
    if (cmd === 0x57) return { type: "settings", patch: { gameMode: b !== 0x00 } };
    if (cmd === 0x5a) return { type: "settings", patch: { longPressLeft: hex2 } };
    if (cmd === 0x5b) return { type: "settings", patch: { longPressRight: hex2 } };
    if (cmd === 0x5c) return { type: "settings", patch: { doubleTapLeft: hex2 } };
    if (cmd === 0x5d) return { type: "settings", patch: { doubleTapRight: hex2 } };
    if (cmd === 0x75) return { type: "settings", patch: { personalizedVolume: b === 0x01 } };
    if (cmd === 0x76) return { type: "settings", patch: { conversationAwareness: b === 0x01 } };
    if (cmd === 0x77) return { type: "settings", patch: { loudSoundReduction: b === 0x01 } };
  }
  return { type: "raw", cmd, payload };
}

/**
 * Reassembles fragmented or coalesced `0xC0` SPP frames while cleanly skipping
 * interleaved `55 AA` OTA frames and leading noise bytes.
 */
export class HuilianStreamParser {
  private buf = new Uint8Array(0);

  reset(): void {
    this.buf = new Uint8Array(0);
  }

  feed(chunk: Uint8Array): Uint8Array[] {
    if (chunk.length === 0) return [];
    const merged = new Uint8Array(this.buf.length + chunk.length);
    merged.set(this.buf, 0);
    merged.set(chunk, this.buf.length);
    this.buf = merged;

    const frames: Uint8Array[] = [];
    while (this.buf.length > 0) {
      // Skip interleaved 55 AA OTA frames cleanly so HuilianOtaStreamParser handles them.
      if (this.buf[0] === 0x55) {
        if (this.buf.length < 2) break;
        if (this.buf[1] === 0xaa) {
          if (this.buf.length < 5) break;
          const otaLen = 6 + this.buf[4];
          if (this.buf.length < otaLen) break;
          this.buf = this.buf.slice(otaLen);
          continue;
        }
      }

      if (this.buf[0] !== 0xc0) {
        let next = -1;
        for (let i = 1; i < this.buf.length; i++) {
          if (this.buf[i] === 0xc0 || this.buf[i] === 0x55) {
            next = i;
            break;
          }
        }
        if (next === -1) {
          this.buf = new Uint8Array(0);
          break;
        }
        this.buf = this.buf.slice(next);
        continue;
      }

      if (this.buf.length < 3) break;
      const cmd = this.buf[1];
      let frameLen: number;
      if (cmd === 0x83) {
        // C0 83 <addr LE32> <len LE32> <data...> (SettingMoreActivity.java:1559)
        if (this.buf.length < 10) break;
        const dv = new DataView(
          this.buf.buffer,
          this.buf.byteOffset,
          this.buf.byteLength,
        );
        const dataLen = dv.getUint32(6, true);
        if (dataLen > 4096) {
          this.buf = this.buf.slice(1);
          continue;
        }
        frameLen = 10 + dataLen;
      } else {
        frameLen = 3 + this.buf[2];
      }

      if (this.buf.length < frameLen) break;
      frames.push(this.buf.slice(0, frameLen));
      this.buf = this.buf.slice(frameLen);
    }
    return frames;
  }
}

/**
 * High-level Huilian `0xC0` protocol client.
 */
export class HuilianClient {
  private unsubData: () => void;
  private parser = new HuilianStreamParser();
  private waiters: Array<{
    cmdByte: number;
    resolve: (data: Uint8Array) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];
  private logListeners = new Set<(e: HuilianLogEntry) => void>();
  private eventListeners = new Set<(e: HuilianEvent) => void>();
  private verified = false;

  constructor(public readonly transport: ByteTransport) {
    this.unsubData = transport.onData((chunk) => this.handleChunk(chunk));
  }

  onLog(cb: (e: HuilianLogEntry) => void): () => void {
    this.logListeners.add(cb);
    return () => this.logListeners.delete(cb);
  }

  /** Subscribe to live unsolicited `0xC0` status pushes (stem ANC/spatial changes, battery, in-ear). */
  onEvent(cb: (e: HuilianEvent) => void): () => void {
    this.eventListeners.add(cb);
    return () => this.eventListeners.delete(cb);
  }

  private emitEvent(ev: HuilianEvent): void {
    for (const cb of this.eventListeners) cb(ev);
  }

  private emitLog(dir: "TX" | "RX", bytes: Uint8Array): void {
    const cmd =
      bytes.length >= 2 ? toHex(bytes.subarray(0, 2)).toUpperCase() : "";
    const entry: HuilianLogEntry = {
      ts: Date.now(),
      dir,
      cmd,
      hex: toHex(bytes),
    };
    for (const cb of this.logListeners) cb(entry);
  }

  private handleChunk(chunk: Uint8Array): void {
    const frames = this.parser.feed(chunk);
    for (const frame of frames) {
      this.emitLog("RX", frame);
      const cmdByte = frame[1];
      const idx = this.waiters.findIndex((w) => w.cmdByte === cmdByte);
      if (idx !== -1) {
        const [w] = this.waiters.splice(idx, 1);
        clearTimeout(w.timer);
        w.resolve(frame);
      } else {
        const ev = decodeHuilianEvent(frame);
        if (ev) this.emitEvent(ev);
      }
    }
  }

  async sendCommand(bytes: Uint8Array, timeoutMs = 2500): Promise<Uint8Array> {
    const cmdByte = bytes[1];
    let entry: {
      cmdByte: number;
      resolve: (frame: Uint8Array) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    };
    const p = new Promise<Uint8Array>((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.findIndex((w) => w.timer === timer);
        if (idx !== -1) this.waiters.splice(idx, 1);
        reject(
          new Error(
            `Timeout waiting for Huilian response 0x${cmdByte.toString(16)}`,
          ),
        );
      }, timeoutMs);
      entry = { cmdByte, resolve, reject, timer };
      this.waiters.push(entry);
    });
    this.emitLog("TX", bytes);
    try {
      await this.transport.write(bytes);
    } catch (err) {
      clearTimeout(entry!.timer);
      const idx = this.waiters.indexOf(entry!);
      if (idx !== -1) this.waiters.splice(idx, 1);
      throw err;
    }
    return p;
  }

  async sendHex(hex: string, timeoutMs = 2500): Promise<Uint8Array> {
    return this.sendCommand(hexBytes(hex), timeoutMs);
  }

  /**
   * Perform StarFun's two-step handshake (`C0013D` + LFSR verification `C0023D`)
   * and read complete Huilian device state.
   */
  async handshakeAndRead(): Promise<{
    info: HuilianDeviceInfo;
    settings: HuilianSettings;
  }> {
    // Step 1: Handshake C0 01 3D + 61 random bytes -> expect "534C" ("SL") at bytes 3..5
    const hs = new Uint8Array(3 + 61);
    hs[0] = 0xc0;
    hs[1] = 0x01;
    hs[2] = 0x3d;
    hs.set(randomAsciiBytes(61), 3);
    const hsResp = await this.sendCommand(hs, 3000);
    if (hsResp.length < 5 || hsResp[3] !== 0x53 || hsResp[4] !== 0x4c) {
      throw new Error(
        "Device did not answer the Huilian StarFun handshake (`534C`). Nothing was modified.",
      );
    }

    // Step 2: LFSR challenge-response C0 02 3D + 11 rnd + 2 seed + 32 enc + 16 xorKey
    const pad11 = randomAsciiBytes(11);
    const seedBytes = randomAsciiBytes(2);
    const seed = (seedBytes[0] << 8) | seedBytes[1];
    const plain32 = randomAsciiBytes(32);
    const xor16 = randomAsciiBytes(16);
    const enc32 = huilianLfsrEncrypt(seed, plain32);

    const verifyCmd = new Uint8Array(3 + 11 + 2 + 32 + 16);
    let o = 0;
    verifyCmd[o++] = 0xc0;
    verifyCmd[o++] = 0x02;
    verifyCmd[o++] = 0x3d;
    verifyCmd.set(pad11, o);
    o += 11;
    verifyCmd.set(seedBytes, o);
    o += 2;
    verifyCmd.set(enc32, o);
    o += 32;
    verifyCmd.set(xor16, o);

    const vResp = await this.sendCommand(verifyCmd, 3000);
    // Verify device's LFSR response using accumulated byte sum of enc32 as seed
    if (vResp.length < 48) {
      throw new Error("Huilian LFSR verification reply was truncated.");
    }
    let acc = 0;
    for (let i = 0; i < enc32.length; i++) acc += enc32[i];
    const devBlock = vResp.subarray(16, 48);
    const dec = huilianLfsrEncrypt(acc & 0xffff, devBlock);
    const recovered = new Uint8Array(32);
    for (let i = 0; i < 16; i++) {
      recovered[i] = dec[i] ^ xor16[i];
      recovered[16 + i] = dec[16 + i] ^ xor16[i];
    }
    const ok = recovered.every((b, i) => b === plain32[i]);
    if (!ok) {
      throw new Error("Huilian LFSR verification mismatch.");
    }
    this.verified = true;

    const safeHex = async (cmd: string): Promise<Uint8Array | null> => {
      try {
        return await this.sendHex(cmd, 1500);
      } catch {
        return null;
      }
    };

    const chip = await safeHex("C003");
    const prod = await safeHex("C004");
    const ver = await safeHex("C005");
    const mac = await safeHex("C006");
    const ptype = await safeHex("C008");
    const batt = await safeHex("C009");
    const ancCap = await safeHex("C00C");
    const spaceCap = await safeHex("C00D");
    const eqCap = await safeHex("C017");

    const popup = await safeHex("C050");
    const sn = await safeHex("C051");
    const voice = await safeHex("C052");
    const btName = await safeHex("C054");
    const inEar = await safeHex("C055");
    const audio = await safeHex("C056");
    const game = await safeHex("C057");
    const space = await safeHex("C058");
    const noise = await safeHex("C059");
    const lpL = await safeHex("C05A");
    const lpR = await safeHex("C05B");
    const dtL = await safeHex("C05C");
    const dtR = await safeHex("C05D");
    const pVol = await safeHex("C075");
    const conv = await safeHex("C076");
    const loud = await safeHex("C077");

    const byteHex = (buf: Uint8Array | null, fallback: string) =>
      buf && buf.length >= 4
        ? buf[3].toString(16).padStart(2, "0").toUpperCase()
        : fallback;

    const battSnap = decodeHuilianBatteryPayload(this.data(batt));

    const ancCode = byteHex(ancCap, "01");
    const noiseCode = byteHex(noise, "01");
    const noiseMode = decodeNoiseModeByte(parseInt(noiseCode, 16));

    const spaceCode = byteHex(space, "00");
    const spatialMode = decodeSpatialModeByte(parseInt(spaceCode, 16));

    const macPayload = this.data(mac);
    const macStr =
      macPayload && macPayload.length >= 6
        ? Array.from(macPayload.subarray(0, 6))
            .map((b) => b.toString(16).padStart(2, "0").toUpperCase())
            .join(":")
        : "";

    const chipPayload = this.data(chip);
    const prodPayload = this.data(prod);
    const verPayload = this.data(ver);
    const snPayload = this.data(sn);
    const namePayload = this.data(btName);

    const info: HuilianDeviceInfo = {
      chipset: "huilian",
      chipModel: chipPayload && chipPayload.length ? decodeText(chipPayload) || "Huilian" : "Huilian",
      productModel:
        prodPayload && prodPayload.length ? decodeText(prodPayload) || "Pro 3 Huilian" : "Pro 3 Huilian",
      firmwareVersion:
        verPayload && verPayload.length ? decodeText(verPayload) || "Unknown" : "Unknown",
      productType: byteHex(ptype, "03"),
      btAddress: macStr,
      serial: snPayload && snPayload.length ? decodeText(snPayload) : "",
      bluetoothName:
        namePayload && namePayload.length ? decodeText(namePayload) || "AirPods Pro" : "AirPods Pro",
      batteryLeft: battSnap.batteryLeft,
      batteryRight: battSnap.batteryRight,
      batteryCase: battSnap.batteryCase,
      leftConnected: battSnap.leftConnected,
      rightConnected: battSnap.rightConnected,
      leftCharging: battSnap.leftCharging,
      rightCharging: battSnap.rightCharging,
      caseCharging: battSnap.caseCharging,
      supportsAnc: ancCode !== "00",
      supportsAdaptive: ancCode === "A1",
      supportsSpatial: byteHex(spaceCap, "01") === "01",
      supportsEq: byteHex(eqCap, "01") === "01",
    };

    const settings: HuilianSettings = {
      popupEnabled: byteHex(popup, "01") === "01",
      voiceWake: byteHex(voice, "00") !== "00",
      inEarDetection: byteHex(inEar, "01") !== "00",
      gameMode: byteHex(game, "00") !== "00",
      noiseMode,
      spatialMode,
      audioPreset: parseInt(byteHex(audio, "01"), 16) || 1,
      longPressLeft: byteHex(lpL, "02"),
      longPressRight: byteHex(lpR, "02"),
      doubleTapLeft: byteHex(dtL, "03"),
      doubleTapRight: byteHex(dtR, "04"),
      personalizedVolume: byteHex(pVol, "00") === "01",
      conversationAwareness: byteHex(conv, "00") === "01",
      loudSoundReduction: byteHex(loud, "00") === "01",
    };

    return { info, settings };
  }

  private assertVerified(): void {
    if (!this.verified) {
      throw new Error("Refusing to write before Huilian handshake completes.");
    }
  }

  /** Read battery & charging status via `C0 09` (stripping the 0x80 charging bit). */
  async readBattery(): Promise<HuilianBatterySnapshot> {
    this.assertVerified();
    const resp = await this.sendHex("C009", 1500);
    return decodeHuilianBatteryPayload(this.data(resp));
  }

  async setPopup(enabled: boolean): Promise<void> {
    this.assertVerified();
    await this.sendHex(enabled ? "C0600101" : "C0600102");
  }

  async setVoiceWake(enabled: boolean): Promise<void> {
    this.assertVerified();
    await this.sendHex(enabled ? "C0620101" : "C0620100");
  }

  async setBluetoothName(name: string): Promise<void> {
    this.assertVerified();
    const clean = name.trim();
    const encoded = new TextEncoder().encode(clean);
    if (encoded.length === 0 || encoded.length > 32)
      throw new Error("Name must be 1–32 UTF-8 bytes.");
    const frame = new Uint8Array(3 + encoded.length);
    frame[0] = 0xc0;
    frame[1] = 0x64;
    frame[2] = encoded.length;
    frame.set(encoded, 3);
    await this.sendCommand(frame);
  }

  async setInEar(enabled: boolean): Promise<void> {
    this.assertVerified();
    await this.sendHex(enabled ? "C0650101" : "C0650100");
  }

  async setAudioPreset(code: number): Promise<void> {
    this.assertVerified();
    await this.sendHex(`C06601${(code & 0xff).toString(16).padStart(2, "0")}`);
  }

  async setGameMode(enabled: boolean): Promise<void> {
    this.assertVerified();
    await this.sendHex(enabled ? "C0670101" : "C0670100");
  }

  async setSpatialMode(mode: HuilianSpatialMode): Promise<void> {
    this.assertVerified();
    const code =
      mode === "head-tracked" ? "02" : mode === "fixed" ? "01" : "00";
    const ack = await this.sendHex(`C06801${code}`);
    const ackData = this.data(ack);
    const ackFailed = ackData !== null && ackData.length >= 1 && ackData[0] !== 0x00;
    const readBack = await this.tryHex("C058", 1200);
    if (readBack && readBack.length >= 1) {
      const actual = decodeSpatialModeByte(readBack[0]);
      if (actual !== mode) {
        this.emitEvent({ type: "spatialMode", mode: actual });
        const bothIn = await this.readBothInEar();
        if (bothIn === false) {
          throw new Error(
            "Put both earbuds in your ears to change Spatial Audio.",
          );
        }
        throw new Error(
          `Earbuds stayed in ${actual} Spatial Audio mode instead of switching to ${mode}.`,
        );
      }
    } else if (ackFailed) {
      const bothIn = await this.readBothInEar();
      if (bothIn === false) {
        throw new Error("Put both earbuds in your ears to change Spatial Audio.");
      }
      throw new Error(`Spatial Audio write rejected (status 0x${ackData[0].toString(16)}).`);
    }
  }

  async setNoiseMode(mode: HuilianNoiseMode): Promise<void> {
    this.assertVerified();
    const code =
      mode === "anc"
        ? "01"
        : mode === "transparency"
          ? "02"
          : mode === "adaptive"
            ? "03"
            : "00";
    const ack = await this.sendHex(`C06901${code}`);
    const ackData = this.data(ack);
    const ackFailed = ackData !== null && ackData.length >= 1 && ackData[0] !== 0x00;
    const readBack = await this.tryHex("C059", 1200);
    if (readBack && readBack.length >= 1) {
      const actual = decodeNoiseModeByte(readBack[0]);
      if (actual !== mode) {
        this.emitEvent({ type: "noiseMode", mode: actual });
        if (mode === "anc") {
          const bothIn = await this.readBothInEar();
          if (bothIn === false) {
            throw new Error(
              "Put both earbuds in your ears to enable Noise Cancellation.",
            );
          }
        }
        throw new Error(
          `Earbuds stayed in ${actual} mode instead of switching to ${mode}.`,
        );
      }
    } else if (ackFailed) {
      if (mode === "anc") {
        const bothIn = await this.readBothInEar();
        if (bothIn === false) {
          throw new Error(
            "Put both earbuds in your ears to enable Noise Cancellation.",
          );
        }
      }
      throw new Error(`Noise control write rejected (status 0x${ackData[0].toString(16)}).`);
    }
  }

  async setLongPress(side: "L" | "R", code: string): Promise<void> {
    this.assertVerified();
    await this.sendHex(`${side === "L" ? "C06A01" : "C06B01"}${code}`);
  }

  async setDoubleTap(side: "L" | "R", code: string): Promise<void> {
    this.assertVerified();
    await this.sendHex(`${side === "L" ? "C06C01" : "C06D01"}${code}`);
  }

  async setPersonalizedVolume(enabled: boolean): Promise<void> {
    this.assertVerified();
    await this.sendHex(enabled ? "C0850101" : "C0850100");
  }

  async setConversationAwareness(enabled: boolean): Promise<void> {
    this.assertVerified();
    await this.sendHex(enabled ? "C0860101" : "C0860100");
  }

  async setLoudSoundReduction(enabled: boolean): Promise<void> {
    this.assertVerified();
    await this.sendHex(enabled ? "C0870101" : "C0870100");
  }

  /**
   * Apply Huilian custom EQ gains live via `C0 A3` (IEEE-754 LE floats, matching `CustomEqActivity.java:304-368`).
   * Optionally includes filter type (`3`) and pre-gain (`0xDD` / 221).
   */
  async applyCustomEqGains(
    bands: HuilianCustomEqBand[],
    opts?: { preGain?: number; paramTypes?: number[] },
  ): Promise<void> {
    this.assertVerified();
    const allow = (type: number) =>
      !opts?.paramTypes || opts.paramTypes.length === 0 || opts.paramTypes.includes(type);

    if (opts?.preGain !== undefined && allow(HUILIAN_EQ_PARAM_TYPE.INPUT_VOLUME)) {
      await this.setCustomEqPreGain(opts.preGain);
    }

    // Send 2 bands per packet (matches StarFun's CustomEqActivity.uploadAllEq)
    for (let i = 0; i < bands.length; i += 2) {
      const slice = bands.slice(i, i + 2);
      const records: Array<{ type: number; idx: number; val: number }> = [];
      slice.forEach((b, offsetIdx) => {
        const bandIdx = i + offsetIdx;
        if (allow(HUILIAN_EQ_PARAM_TYPE.FREQ)) {
          records.push({ type: HUILIAN_EQ_PARAM_TYPE.FREQ, idx: bandIdx, val: b.freq });
        }
        if (allow(HUILIAN_EQ_PARAM_TYPE.Q)) {
          records.push({ type: HUILIAN_EQ_PARAM_TYPE.Q, idx: bandIdx, val: b.q });
        }
        if (b.type !== undefined && allow(HUILIAN_EQ_PARAM_TYPE.FILTER_TYPE)) {
          records.push({
            type: HUILIAN_EQ_PARAM_TYPE.FILTER_TYPE,
            idx: bandIdx,
            val: encodeHuilianFilterType(b.type),
          });
        }
        if (allow(HUILIAN_EQ_PARAM_TYPE.GAIN)) {
          // Without an enable parameter a switched-off band can only be sent as flat.
          const audible = b.enabled || allow(HUILIAN_EQ_PARAM_TYPE.ENABLE);
          records.push({
            type: HUILIAN_EQ_PARAM_TYPE.GAIN,
            idx: bandIdx,
            val: audible ? Math.max(-12, Math.min(12, b.gain)) : 0,
          });
        }
        if (allow(HUILIAN_EQ_PARAM_TYPE.ENABLE)) {
          records.push({
            type: HUILIAN_EQ_PARAM_TYPE.ENABLE,
            idx: bandIdx,
            val: b.enabled ? 1 : 0,
          });
        }
      });
      if (records.length === 0) continue;
      const body = new Uint8Array(records.length * 8);
      const dv = new DataView(body.buffer);
      let pos = 0;
      for (const r of records) {
        body[pos++] = 0;
        body[pos++] = r.type & 0xff;
        body[pos++] = r.idx & 0xff;
        body[pos++] = 0;
        dv.setFloat32(pos, r.val, true);
        pos += 4;
      }
      const frame = new Uint8Array(3 + body.length);
      frame[0] = 0xc0;
      frame[1] = 0xa3;
      frame[2] = body.length;
      frame.set(body, 3);
      await this.sendCommand(frame);
    }
  }

  /** Set Huilian custom EQ pre-gain (-12..+12 dB) live via `C0 A3` param `0xDD` (`Eq2ItemType.InputVolume`). */
  async setCustomEqPreGain(db: number): Promise<void> {
    this.assertVerified();
    const clamped = Math.max(-12, Math.min(12, db));
    const frame = new Uint8Array(3 + 8);
    frame[0] = 0xc0;
    frame[1] = 0xa3;
    frame[2] = 8;
    frame[3] = 0;
    frame[4] = HUILIAN_EQ_PARAM_TYPE.INPUT_VOLUME;
    frame[5] = 0;
    frame[6] = 0;
    new DataView(frame.buffer).setFloat32(7, clamped, true);
    await this.sendCommand(frame);
  }

  /** `C0 92`: Read custom EQ band count & supported parameter types (`HomeActivity2.java:2973-2982`). */
  async readCustomEqCapabilities(): Promise<HuilianCustomEqCapabilities | null> {
    this.assertVerified();
    const d = await this.tryHex("C092");
    if (!d || d.length < 2) return null;
    const freqCount = d[0];
    const paramCount = d[1];
    const paramTypes = Array.from(d.subarray(2, Math.min(d.length, 2 + paramCount)));
    return {
      freqCount,
      paramTypes,
      supportsPreGain: paramTypes.includes(HUILIAN_EQ_PARAM_TYPE.INPUT_VOLUME),
      supportsFilterType: paramTypes.includes(HUILIAN_EQ_PARAM_TYPE.FILTER_TYPE),
    };
  }

  /**
   * `C0 93` (length) + paginated `C0 94 <chunkLen> <pktIdx>` (up to 200B/pkt) → parse `SLEQ` `.eq2` curve
   * saved in earbud flash (`HomeActivity2.java:2984-3028`).
   */
  async readCustomEq(): Promise<(HuilianCustomEqConfig & { rawLength: number }) | null> {
    this.assertVerified();
    const lenPayload = await this.tryHex("C093");
    if (!lenPayload || lenPayload.length < 4) return null;
    const totalLen = new DataView(
      lenPayload.buffer,
      lenPayload.byteOffset,
      lenPayload.byteLength,
    ).getUint32(0, true);
    if (totalLen === 0 || totalLen > 16384) return null;

    const merged = new Uint8Array(totalLen);
    let received = 0;
    let pktIdx = 0;
    while (received < totalLen) {
      const reqLen = Math.min(200, totalLen - received);
      const resp = await this.sendCommand(
        new Uint8Array([0xc0, 0x94, reqLen & 0xff, pktIdx & 0xff]),
        2500,
      );
      const data = this.data(resp);
      if (!data || data.length < 2) return null;
      const chunk = data.subarray(1); // byte 0 is echoed packet index
      const copyLen = Math.min(chunk.length, totalLen - received);
      if (copyLen === 0) break;
      merged.set(chunk.subarray(0, copyLen), received);
      received += copyLen;
      pktIdx++;
      if (pktIdx > 128) break;
    }

    const parsed = parseSleqBuffer(merged.subarray(0, received));
    return parsed ? { ...parsed, rawLength: received } : null;
  }

  /**
   * Persist a custom EQ curve permanently to Huilian earbud flash as a `SLEQ` `.eq2` binary via
   * 64-byte `C0 A4 <len+1> <pktIdx> <chunk...>` packets (`CustomEqActivity.java:258-272`).
   */
  async saveCustomEq(
    config: HuilianCustomEqConfig,
    opts?: { paramTypes?: number[]; chunkDelayMs?: number },
  ): Promise<{ bytesWritten: number; packets: number }> {
    this.assertVerified();
    const sleq = buildSleqBuffer(config, opts?.paramTypes);
    const chunkSize = 64;
    const packets = Math.ceil(sleq.length / chunkSize);
    for (let i = 0; i < packets; i++) {
      const slice = sleq.subarray(i * chunkSize, Math.min(sleq.length, (i + 1) * chunkSize));
      const frame = new Uint8Array(4 + slice.length);
      frame[0] = 0xc0;
      frame[1] = 0xa4;
      frame[2] = (slice.length + 1) & 0xff;
      frame[3] = i & 0xff;
      frame.set(slice, 4);
      const ack = await this.sendCommand(frame, 2500);
      const ackData = this.data(ack);
      if (ackData && ackData.length >= 1 && ackData[0] !== 0x00) {
        throw new Error(
          `Custom EQ flash save rejected at packet #${i} (status 0x${ackData[0].toString(16)}).`,
        );
      }
      if (opts?.chunkDelayMs && opts.chunkDelayMs > 0 && i + 1 < packets) {
        await new Promise((r) => setTimeout(r, opts.chunkDelayMs));
      }
    }
    // StarFun queries C0 93 after C0 A4 to finalize/refresh the stored length
    await this.tryHex("C093", 1500);
    return { bytesWritten: sleq.length, packets };
  }

  private data(r: Uint8Array | null): Uint8Array | null {
    return r && r.length >= 3 ? r.subarray(3, Math.min(r.length, 3 + r[2])) : null;
  }

  private async tryHex(hex: string, timeoutMs = 1500): Promise<Uint8Array | null> {
    try {
      return this.data(await this.sendHex(hex, timeoutMs));
    } catch {
      return null;
    }
  }

  /** C017 (EQ supported) → C090 [count][current][ids…]. Null when unsupported. */
  async readEqPresets(): Promise<HuilianEqPresets | null> {
    this.assertVerified();
    const cap = await this.tryHex("C017");
    if (!cap || cap[0] !== 1) return null;
    const list = await this.tryHex("C090");
    if (!list || list.length < 2) return null;
    const ids = Array.from(list.subarray(2, 2 + list[0]));
    return { ids: [...ids.filter((i) => i !== HUILIAN_EQ_CUSTOM_ID), HUILIAN_EQ_CUSTOM_ID], current: list[1] };
  }

  /** C0 A0 01 <preset id>. 170 makes the custom EQ (C0 A3 bands) active. */
  async selectEqPreset(id: number): Promise<void> {
    this.assertVerified();
    await this.sendCommand(new Uint8Array([0xc0, 0xa0, 0x01, id & 0xff]));
  }

  /** C016 support check (01) then C072 → 25 floats (with retries matching `HearHelpActivity.java:304-310`). */
  async readHearing(): Promise<HuilianHearing | null> {
    this.assertVerified();
    const cap = await this.tryHex("C016");
    if (!cap || cap[0] !== 1) return null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const raw = await this.tryHex("C072", 2000);
      if (raw) {
        const parsed = decodeHuilianHearing(raw);
        if (parsed) return parsed;
      }
    }
    return null;
  }

  async writeHearing(h: HuilianHearing): Promise<void> {
    this.assertVerified();
    // The vendor app fires this without waiting; accept a missing ack.
    await this.sendCommand(encodeHuilianHearing(h), 1500).catch(() => undefined);
  }

  /** C00A: 01 when both buds are in the ears (vendor app requires it for ANC/spatial tuning). */
  async readBothInEar(): Promise<boolean | null> {
    const d = await this.tryHex("C00A");
    return d && d.length ? d[0] === 1 : null;
  }

  /**
   * Read-only extras verified against `SettingMoreActivity.java:1489-1557`:
   * - `C0 07`: Device unique ID
   * - `C0 14`: Product / channel ID (4-byte LE uint32 formatted as `0xXXXXXXXX`)
   * - `C0 15`: Production date (4-byte LE uint32, e.g. `20261118`, with ASCII fallback)
   * - `C0 13`: OTA supported (`0x01` or `0x03`)
   * - `C0 12`: Dual-bud status (`0x01` = L/R version mismatch, `0x02` = single bud only)
   * - `C0 11`: Incomplete OTA recovery mode (`0x01`)
   */
  async readExtraInfo(): Promise<HuilianExtraInfo> {
    this.assertVerified();
    const text = (d: Uint8Array | null) => (d && d.length ? decodeText(d) || null : null);

    const devIdRaw = await this.tryHex("C007");
    const prodRaw = await this.tryHex("C014");
    const dateRaw = await this.tryHex("C015");
    const otaRaw = await this.tryHex("C013");
    const dualRaw = await this.tryHex("C012");
    const workRaw = await this.tryHex("C011");

    let product: string | null = null;
    if (prodRaw && prodRaw.length === 4) {
      const u32 = new DataView(
        prodRaw.buffer,
        prodRaw.byteOffset,
        prodRaw.byteLength,
      ).getUint32(0, true);
      if (u32 !== 0) {
        product = `0x${u32.toString(16).toUpperCase().padStart(8, "0")}`;
      }
    } else if (prodRaw && prodRaw.length > 0) {
      product = decodeText(prodRaw) || null;
    }

    let productionDate: string | null = null;
    if (dateRaw && dateRaw.length === 4) {
      const u32 = new DataView(
        dateRaw.buffer,
        dateRaw.byteOffset,
        dateRaw.byteLength,
      ).getUint32(0, true);
      productionDate = u32 > 0 ? String(u32) : null;
    } else if (dateRaw && dateRaw.length > 0) {
      productionDate = decodeText(dateRaw) || null;
    }

    const dualByte = dualRaw && dualRaw.length ? dualRaw[0] : null;

    return {
      deviceId: text(devIdRaw),
      product,
      productionDate,
      otaSupported:
        otaRaw && otaRaw.length
          ? otaRaw[0] === 0x01 || otaRaw[0] === 0x03
          : null,
      versionMismatch: dualByte !== null ? dualByte === 0x01 : null,
      singleBudOnly: dualByte !== null ? dualByte === 0x02 : null,
      inOtaMode: workRaw && workRaw.length ? workRaw[0] === 0x01 : null,
      dualStatusRaw: dualByte,
    };
  }

  async close(): Promise<void> {
    this.unsubData();
    this.parser.reset();
    for (const w of this.waiters) {
      clearTimeout(w.timer);
      w.reject(new Error("Huilian connection closed"));
    }
    this.waiters = [];
    this.eventListeners.clear();
    await this.transport.close();
  }
}

/**
 * Full binary-accurate Huilian virtual earbuds simulator for Demo Mode (Pro 3 V7 Huilian · 377H3).
 */
export class HuilianDemoTransport implements ByteTransport {
  readonly kind = "demo" as const;
  readonly name: string;
  private _connected = true;
  private dataListeners = new Set<(chunk: Uint8Array) => void>();
  private discListeners = new Set<() => void>();

  private state: Record<number, Uint8Array> = {};

  /**
   * `0xC0` commands this simulated firmware ignores (no reply at all, so the client times
   * out). A presets-only model is simulated by ignoring the custom-EQ commands.
   */
  silentCommands = new Set<number>();

  /** Simulated OTA state & test hooks for Huilian 55 AA OTA protocol. */
  otaSide = 0x11; // 0x11 = Left, 0x22 = Right, 0x33 = Both
  otaStatusOverride: Partial<Record<number, number>> = {};
  corruptNextChunkEchoCount = 0;
  dropNextOtaReplies = 0;
  rebootDisconnects = false;
  otaWrittenChunks: Array<{ offset: number; data: Uint8Array }> = [];
  /** When true, mimics StarFun hardware requiring both buds in-ear (`C00A === 01`) for ANC & Spatial writes. */
  enforceBothInEar = false;
  /** Stored SLEQ `.eq2` binary buffer in demo flash (read via `C093`/`C094`, written via `C0A4`). */
  customEqFlash: Uint8Array;
  private customEqUploadChunks: Uint8Array[] = [];
  private otaExpectedCrc = 0;
  private otaExpectedLength = 0;
  private otaFlash = new Map<number, number>();
  private otaIndexOffset: number | null = null;
  /** Simulated SPI flash backing store for read-only `C0 83` flash reads. */
  private demoFlash = new Map<number, number>();
  /** When true, `C0 83` flash read commands are ignored (simulates timeout/unsupported). */
  failFlashRead = false;

  /**
   * @param opts.customEq `false` simulates a presets-only model: the firmware ignores the
   *   custom-EQ commands (`C0 92`/`93`/`94`/`A3`/`A4`) while built-in presets keep working.
   */
  constructor(opts: { customEq?: boolean } = {}) {
    const presetsOnly = opts.customEq === false;
    this.name = presetsOnly
      ? "AirPods Pro 3 V7 Huilian (Demo · 377H3 · presets only)"
      : "AirPods Pro 3 V7 Huilian (Demo · 377H3)";
    if (presetsOnly) {
      for (const cmd of [0x92, 0x93, 0x94, 0xa3, 0xa4]) {
        this.silentCommands.add(cmd);
      }
    }
    const enc = (s: string) => new TextEncoder().encode(s + "\0");
    const u32le = (n: number) => {
      const b = new Uint8Array(4);
      new DataView(b.buffer).setUint32(0, n >>> 0, true);
      return b;
    };
    this.state[0x03] = enc("377H3");
    this.state[0x04] = enc("AirPods Pro 3 V7 HL");
    this.state[0x05] = enc("261118");
    this.state[0x06] = new Uint8Array([0x4c, 0x77, 0x37, 0xaa, 0xbb, 0xcc]);
    this.state[0x08] = new Uint8Array([0x03]); // Pro
    this.state[0x09] = new Uint8Array([92, 89, 78]); // R=92%, L=89%, Case=78%
    this.state[0x0c] = new Uint8Array([0xa1]); // ANC + Adaptive
    this.state[0x0d] = new Uint8Array([0x01]); // Spatial supported
    this.state[0x17] = new Uint8Array([0x01]); // EQ supported
    this.state[0x90] = new Uint8Array([6, 0, 0, 1, 2, 6, 17, 18]); // 6 presets, current Default
    this.state[0x92] = new Uint8Array([10, 6, 0, 1, 2, 3, 221, 252]); // 10 bands, all 6 param types
    this.customEqFlash = buildSleqBuffer({
      preGain: 0,
      bands: DEFAULT_CUSTOM_EQ_FREQS.map((freq) => ({
        freq,
        gain: 0,
        q: 1.4,
        enabled: true,
        type: "peaking",
      })),
    });
    this.state[0x16] = new Uint8Array([0x01]); // hearing assistance supported
    this.state[0x72] = encodeHuilianHearing({
      enable: false, aTune: HUILIAN_HEARING_TUNES["Balanced · Mid"], aGain: 0, aTone: 0, aConvBoost: false, aAmbientNr: 0.3,
      bTune: HUILIAN_HEARING_TUNES["Balanced · Mid"], bGain: 0, bTone: 0, bConvBoost: false, bAmbientNr: 0.3,
    }).slice(3);
    this.state[0x0a] = new Uint8Array([0x01]); // both in ear
    this.state[0x07] = new TextEncoder().encode("HL377-DEMO");
    this.state[0x11] = new Uint8Array([0x00]); // normal mode (0x01 = OTA mode)
    this.state[0x13] = new Uint8Array([0x01]);
    this.state[0x12] = new Uint8Array([0x00]);
    this.state[0x14] = u32le(0x00000377); // 4-byte LE product/channel ID
    this.state[0x15] = u32le(20261118); // 4-byte LE production date (SettingMoreActivity.java:1553)
    this.state[0x50] = new Uint8Array([0x01]); // Popup ON
    this.state[0x51] = new TextEncoder().encode("H2S377V7HL");
    this.state[0x52] = new Uint8Array([0x00]); // Voice wake
    this.state[0x54] = new TextEncoder().encode("AirPods Pro 3");
    this.state[0x55] = new Uint8Array([0x01]); // In-ear
    this.state[0x56] = new Uint8Array([0x01]); // Audio preset
    this.state[0x57] = new Uint8Array([0x00]); // Game mode
    this.state[0x58] = new Uint8Array([0x00]); // Spatial off
    this.state[0x59] = new Uint8Array([0x01]); // ANC on
    this.state[0x5a] = new Uint8Array([0x02]); // Long press L
    this.state[0x5b] = new Uint8Array([0x02]); // Long press R
    this.state[0x5c] = new Uint8Array([0x03]); // Double tap L
    this.state[0x5d] = new Uint8Array([0x04]); // Double tap R
    this.state[0x75] = new Uint8Array([0x01]); // Personalized vol
    this.state[0x76] = new Uint8Array([0x01]); // Conversation awareness
    this.state[0x77] = new Uint8Array([0x00]); // Loud sound reduction

    // Populate a realistic 2 MB SL6801 partition table at 0x3000 + live EQ2P bytes for C0 83 reads
    this.setDemoPartitionTable({
      version: 261118,
      partitions: [
        { tag: "FIRM", offset: 0x4000, length: 0x2000, crc: 0 },
        { tag: "TONE", offset: 0x6000, length: 0x200, crc: 0 },
        { tag: "EQ2P", offset: 0x7000, length: this.customEqFlash.length, crc: crc16Ccitt(0xffff, this.customEqFlash) },
        { tag: "OTAP", offset: 0x1d2000, length: 0x28d50, crc: 0 },
        { tag: "PSMP", offset: 0x1fc000, length: 0x4000, crc: 0 },
      ],
    });
    this.setDemoFlashBytes(0x7000, this.customEqFlash);
  }

  /** Write raw bytes into the simulated SPI flash for `C0 83` read tests. */
  setDemoFlashBytes(offset: number, bytes: Uint8Array): void {
    for (let i = 0; i < bytes.length; i++) {
      this.demoFlash.set(offset + i, bytes[i]);
    }
  }

  /** Write a simulated partition index table at `indexPosition` (default `0x3000`) for `C0 83`. */
  setDemoPartitionTable(opts: {
    indexPosition?: number;
    version?: number;
    partitions: Array<{ tag: string; offset: number; length: number; crc: number }>;
  }): void {
    const indexPosition = opts.indexPosition ?? 0x3000;
    const enc = new TextEncoder();
    const buf = new Uint8Array(Math.max(200, (opts.partitions.length + 1) * 16));
    const dv = new DataView(buf.buffer);
    dv.setUint32(0, opts.partitions.length, true);
    dv.setUint32(4, (opts.version ?? 261118) >>> 0, true);
    opts.partitions.forEach((p, idx) => {
      const off = (idx + 1) * 16;
      buf.set(enc.encode(p.tag.slice(0, 4)), off);
      dv.setUint32(off + 4, p.offset >>> 0, true);
      dv.setUint32(off + 8, p.length >>> 0, true);
      dv.setUint32(off + 12, p.crc >>> 0, true);
    });
    this.setDemoFlashBytes(indexPosition, buf);
  }

  get connected(): boolean {
    return this._connected;
  }

  onData(cb: (chunk: Uint8Array) => void): () => void {
    this.dataListeners.add(cb);
    return () => this.dataListeners.delete(cb);
  }

  onDisconnect(cb: () => void): () => void {
    this.discListeners.add(cb);
    return () => this.discListeners.delete(cb);
  }

  /** Override a simulated 0xC0 register for unit tests (e.g. battery 0x09, OTA flag 0x13). */
  setState(cmdByte: number, payload: Uint8Array): void {
    this.state[cmdByte] = payload.slice();
  }

  /** Push an unsolicited `0xC0` event frame (simulating earbud stem ANC/spatial/battery updates). */
  emitUnsolicited(cmdByte: number, payload: Uint8Array): void {
    this.state[cmdByte] = payload.slice();
    const out = new Uint8Array(3 + payload.length);
    out[0] = 0xc0;
    out[1] = cmdByte & 0xff;
    out[2] = payload.length & 0xff;
    out.set(payload, 3);
    if (!this._connected) return;
    for (const cb of this.dataListeners) cb(out);
  }

  private reply(cmdByte: number, payload: Uint8Array): void {
    const out = new Uint8Array(3 + payload.length);
    out[0] = 0xc0;
    out[1] = cmdByte;
    out[2] = payload.length & 0xff;
    out.set(payload, 3);
    setTimeout(() => {
      if (!this._connected) return;
      for (const cb of this.dataListeners) cb(out);
    }, 10);
  }

  private replyOta(cmdByte: number, payload: Uint8Array): void {
    if (this.dropNextOtaReplies > 0) {
      this.dropNextOtaReplies--;
      return;
    }
    const out = new Uint8Array(5 + payload.length + 1);
    out[0] = 0x55;
    out[1] = 0xaa;
    out[2] = cmdByte & 0xff;
    out[3] = this.otaSide & 0xff;
    out[4] = payload.length & 0xff;
    out.set(payload, 5);
    out[out.length - 1] = crc8Maxim(out.subarray(0, out.length - 1));
    setTimeout(() => {
      if (!this._connected) return;
      for (const cb of this.dataListeners) cb(out);
    }, 5);
  }

  private handleOtaFrame(data: Uint8Array): void {
    const cmd = data[2];
    const crcOk =
      data.length >= 6 &&
      crc8Maxim(data.subarray(0, data.length - 1)) === data[data.length - 1];
    if (!crcOk) {
      this.replyOta(cmd, new Uint8Array([0x01]));
      return;
    }

    const forcedStatus = this.otaStatusOverride[cmd];
    if (forcedStatus !== undefined) {
      this.replyOta(cmd, new Uint8Array([forcedStatus]));
      return;
    }

    if (cmd === 0x80) {
      // Enter OTA mode
      this.state[0x11] = new Uint8Array([0x01]);
      this.replyOta(0x80, new Uint8Array([0x00]));
      return;
    }

    if (cmd === 0x81) {
      // Prepare / erase OTA area
      this.otaFlash.clear();
      this.otaWrittenChunks = [];
      this.otaIndexOffset = null;
      this.replyOta(0x81, new Uint8Array([0x00]));
      return;
    }

    if (cmd === 0x82 && data.length >= 14) {
      // Metadata: [55, AA, 82, side, 08, crc16 LE32, totalLen LE32, crc8]
      const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
      this.otaExpectedCrc = dv.getUint32(5, true) & 0xffff;
      this.otaExpectedLength = dv.getUint32(9, true);
      this.replyOta(0x82, new Uint8Array([0x00]));
      return;
    }

    if (cmd === 0x83 && data.length >= 14) {
      // Data chunk: [55, AA, 83, payloadLen LE16, offset LE32, dataLen LE32, data..., crc8]
      const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
      const offset = dv.getUint32(5, true);
      const dataLen = dv.getUint32(9, true);
      if (data.length < 13 + dataLen + 1) {
        this.replyOta(0x83, new Uint8Array([0x01]));
        return;
      }
      const chunk = data.slice(13, 13 + dataLen);
      this.otaWrittenChunks.push({ offset, data: chunk });
      for (let i = 0; i < chunk.length; i++) {
        this.otaFlash.set(offset + i, chunk[i]);
      }
      // Track the lowest written offset as the index table start once written last
      if (this.otaIndexOffset === null || offset < this.otaIndexOffset) {
        this.otaIndexOffset = offset;
      }
      const echo = new Uint8Array(9);
      const edv = new DataView(echo.buffer);
      echo[0] = 0x00; // status OK
      if (this.corruptNextChunkEchoCount > 0) {
        this.corruptNextChunkEchoCount--;
        edv.setUint32(1, (offset + 4) >>> 0, true);
      } else {
        edv.setUint32(1, offset, true);
      }
      edv.setUint32(5, dataLen, true);
      this.replyOta(0x83, echo);
      return;
    }

    if (cmd === 0x84) {
      // Verify CRC-16/CCITT across [indexOffset .. indexOffset + expectedLength)
      if (this.otaIndexOffset === null || this.otaExpectedLength <= 0) {
        this.replyOta(0x84, new Uint8Array([0x02]));
        return;
      }
      const region = new Uint8Array(this.otaExpectedLength);
      for (let i = 0; i < this.otaExpectedLength; i++) {
        region[i] = this.otaFlash.get(this.otaIndexOffset + i) ?? 0xff;
      }
      const actualCrc = crc16Ccitt(0xffff, region);
      this.replyOta(
        0x84,
        new Uint8Array([actualCrc === this.otaExpectedCrc ? 0x00 : 0x02]),
      );
      return;
    }

    if (cmd === 0x04) {
      // Reboot / apply update
      this.state[0x11] = new Uint8Array([0x00]);
      if (this.otaIndexOffset !== null) {
        // Read updated version from written index table header bytes 4..8
        const vBytes = new Uint8Array(4);
        for (let i = 0; i < 4; i++) {
          vBytes[i] = this.otaFlash.get(this.otaIndexOffset + 4 + i) ?? 0;
        }
        const ver = new DataView(vBytes.buffer).getUint32(0, true);
        if (ver > 0) {
          this.state[0x05] = new TextEncoder().encode(`${ver}\0`);
        }
      }
      this.replyOta(0x04, new Uint8Array([0x00]));
      if (this.rebootDisconnects) {
        setTimeout(() => void this.close(), 30);
      }
      return;
    }

    this.replyOta(cmd, new Uint8Array([0x01]));
  }

  async write(data: Uint8Array): Promise<void> {
    if (!this._connected || data.length < 2) return;
    if (data[0] === 0x55 && data[1] === 0xaa) {
      this.handleOtaFrame(data);
      return;
    }
    const cmd = data[1];
    if (this.silentCommands.has(cmd)) return;

    if (cmd === 0x01) {
      this.reply(0x01, new Uint8Array([0x53, 0x4c])); // "SL"
      return;
    }

    if (cmd === 0x02 && data.length >= 64) {
      // Simulate authentic Huilian LFSR verification reply
      const seed = (data[14] << 8) | data[15];
      const enc32 = data.subarray(16, 48);
      const xor16 = data.subarray(48, 64);
      const plain32 = huilianLfsrEncrypt(seed, enc32);
      const xored = new Uint8Array(32);
      for (let i = 0; i < 16; i++) {
        xored[i] = plain32[i] ^ xor16[i];
        xored[16 + i] = plain32[16 + i] ^ xor16[i];
      }
      let acc = 0;
      for (let i = 0; i < enc32.length; i++) acc += enc32[i];
      const respBlock = huilianLfsrEncrypt(acc & 0xffff, xored);
      const full = new Uint8Array(13 + 32);
      full.set(respBlock, 13); // lands at index 16..48 of full packet
      this.reply(0x02, full);
      return;
    }

    // Write commands 0x60..0x6D map to read registers 0x50..0x5D
    if (cmd >= 0x60 && cmd <= 0x6d) {
      const readReg = cmd - 0x10;
      const bothInEar = (this.state[0x0a]?.[0] ?? 1) === 1;
      // Optional authentic both-in-ear enforcement for ANC (0x69 -> 0x01) and Spatial (0x68)
      if (
        this.enforceBothInEar &&
        !bothInEar &&
        ((cmd === 0x69 && data[3] === 0x01) || cmd === 0x68)
      ) {
        this.reply(cmd, new Uint8Array([0x00]));
        return;
      }
      this.state[readReg] = data.slice(3);
      this.reply(cmd, new Uint8Array([0x00]));
      return;
    }

    // Write commands 0x85..0x87 map to read registers 0x75..0x77
    if (cmd >= 0x85 && cmd <= 0x87) {
      const readReg = cmd - 0x10;
      this.state[readReg] = data.slice(3);
      this.reply(cmd, new Uint8Array([0x00]));
      return;
    }

    if (cmd === 0x93) {
      const lenBuf = new Uint8Array(4);
      new DataView(lenBuf.buffer).setUint32(0, this.customEqFlash.length, true);
      this.reply(0x93, lenBuf);
      return;
    }

    if (cmd === 0x94 && data.length >= 4) {
      const reqLen = data[2];
      const pktIdx = data[3];
      const offset = pktIdx * 200;
      const slice = this.customEqFlash.subarray(
        offset,
        Math.min(this.customEqFlash.length, offset + reqLen),
      );
      const out = new Uint8Array(1 + slice.length);
      out[0] = pktIdx;
      out.set(slice, 1);
      this.reply(0x94, out);
      return;
    }

    if (cmd === 0xa0 && data.length >= 4) {
      this.state[0x90][1] = data[3];
      this.reply(cmd, new Uint8Array([0x00]));
      return;
    }
    if (cmd === 0x82 && data.length >= 103) {
      this.state[0x72] = data.slice(3, 103);
      this.reply(cmd, new Uint8Array([0x00]));
      return;
    }
    if (cmd === 0x83 && data.length >= 10) {
      if (this.failFlashRead) return;
      const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
      const addr = dv.getUint32(2, true);
      const len = Math.min(4096, dv.getUint32(6, true));
      const out = new Uint8Array(10 + len);
      const odv = new DataView(out.buffer);
      out[0] = 0xc0;
      out[1] = 0x83;
      odv.setUint32(2, addr >>> 0, true);
      odv.setUint32(6, len >>> 0, true);
      for (let i = 0; i < len; i++) {
        out[10 + i] = this.demoFlash.get(addr + i) ?? 0xff;
      }
      setTimeout(() => {
        if (!this._connected) return;
        for (const cb of this.dataListeners) cb(out);
      }, 4);
      return;
    }
    if (cmd === 0xa3) {
      this.reply(cmd, new Uint8Array([0x00]));
      return;
    }
    if (cmd === 0xa4 && data.length >= 4) {
      const pktIdx = data[3];
      const chunk = data.slice(4);
      if (pktIdx === 0) this.customEqUploadChunks = [];
      this.customEqUploadChunks[pktIdx] = chunk;
      const total = this.customEqUploadChunks.reduce(
        (sum, c) => sum + (c ? c.length : 0),
        0,
      );
      const merged = new Uint8Array(total);
      let pos = 0;
      for (const c of this.customEqUploadChunks) {
        if (!c) continue;
        merged.set(c, pos);
        pos += c.length;
      }
      this.customEqFlash = merged;
      this.reply(cmd, new Uint8Array([0x00]));
      return;
    }

    const val = this.state[cmd] ?? new Uint8Array([0x00]);
    this.reply(cmd, val);
  }

  async close(): Promise<void> {
    if (!this._connected) return;
    this._connected = false;
    for (const cb of this.discListeners) cb();
  }
}
