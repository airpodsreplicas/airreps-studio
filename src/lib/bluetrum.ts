/**
 * Bluetrum (中科蓝讯) SPP protocol driver for AirPods Pro 3 SE ("XiaoBai") and
 * compatible Bluetrum BT892x / BT893x TWS earbuds.
 *
 * Wire framing verified directly against:
 *   - Public Bluetrum SDK sources (`bsp_eq.c`, `anc_test.c`, `bsp_spp.c`, `bsp_fot.c`, `app_fota.c`)
 *   - Disassembly of `libplatform.a(audio_eq.o)` and `libplatform.a(fot_update.o)`
 *   - Live AirPods Pro 3 SE ("XiaoBai") hardware over Bluetooth Classic SPP (0x1101, RFCOMM ch 1):
 *       - `EQ?#` -> `45 51 31 2a 06 00 0c 04 05 01 27 db` ("EQ1*", 12-band Q27 PEQ + ANC EQ)
 *       - `DR?#` -> `44 52 30 2a 06 00 04 00 00 01 03 78` ("DR0*", 4-band DRC)
 *       - `ANC?` -> `41 4e 43 2a` ("ANC*")
 *       - `aec?` -> `61 65 63 08 14 08 00 00 00 00 00` (mic analog/digital/post gain + AEC)
 *       - `CC AA 55 EE 12 19 E4` + `91 00 01` -> `91 00 01 10 00` (dev_ver 0x0010, FOT_SUPER_TWS)
 *
 * Safety notes:
 *   - `EQ0#` music EQ, `ANC` control (with `save_flag = 0`), and `aec` writes are 100% RAM-only;
 *     they never mutate factory flash calibration and revert cleanly on earbud reboot.
 *   - `buildBluetrumAncFrame` explicitly masks OFF `BIT(1)` (`save_flag`) so factory-calibrated
 *     ANC mic trim offsets in CM flash can never be overwritten accidentally.
 *   - Bluetrum OTA (`fot_write`) is write-only over Bluetooth; no flash-read command exists.
 */

import type { ByteTransport } from "./race";
import { designBiquad, type EqBand } from "./peq";

export const BLUETRUM_SPP_UUID = "00001101-0000-1000-8000-00805f9b34fb";

/** Mandatory 7-byte connect/auth magic before Bluetrum standalone FOT opcodes (`0x91`/`0x92`/`0xA0`/`0x20`). */
export const BLUETRUM_FOT_AUTH_MAGIC = new Uint8Array([
  0xcc, 0xaa, 0x55, 0xee, 0x12, 0x19, 0xe4,
]);

export const BLUETRUM_FOT_CMD = {
  NOTIFY_STA: 0x90,
  GET_INFO: 0x91,
  GET_INFO_TLV: 0x92,
  OUT_DATA_START: 0xa0,
  OUT_DATA_CONTINUE: 0x20,
} as const;

export const BLUETRUM_FOT_TLV = {
  DEV_VER: 0x01,
  UPDATE_REQ: 0x02,
  DEV_FEATURE: 0x03,
  DEV_CONNECT_STA: 0x04,
  EDR_ADDR: 0x05,
  DEV_CHANNEL: 0x06,
} as const;

export const BLUETRUM_EQ_SAMPLE_RATE = 44100;
export const BLUETRUM_DEFAULT_MTU = 256;

export type BluetrumAncMode = "off" | "anc" | "transparency";
export type BluetrumAncChannel = 1 | 2 | 3; // 1 = Left, 2 = Right, 3 = Both (L+R)

export interface BluetrumEqCaps {
  /** Protocol version: 1 = Q27 (`EQ1*`, BT892x/BT893x), 0 = Q23 (`EQ0*`, legacy AB53xx). */
  protocolVersion: 0 | 1;
  /** Maximum supported parametric EQ bands (typically 10 or 12). */
  maxBands: number;
  /** Raw capability bytes `[7..9]` from the `EQ?*` reply. */
  flags: number;
  /** True when `BIT(0)` of `flags` is set (`xcfg_cb.anc_en == 1`). */
  ancEqSupported: boolean;
}

export interface BluetrumDrcCaps {
  protocolVersion: number;
  bands: number;
  flags: number;
}

export interface BluetrumAecParams {
  /** Analog mic gain step (0..31, `AEC_PARAM_MIC_ANL_GAIN`). */
  micAnalogGain: number;
  /** Digital mic gain step (0..63, `AEC_PARAM_MIC_DIG_GAIN`). */
  micDigitalGain: number;
  /** Post-gain index (0..15, `AEC_PARAM_MIC_POST_GAIN`). */
  micPostGain: number;
  /** Noise suppression threshold (`u16_LE`, `AEC_PARAM_NOISE`). */
  noiseThreshold: number;
  /** Echo suppression level (0..31, `AEC_PARAM_LEVEL`). */
  echoLevel: number;
  /** Far-end offset (0..255, `AEC_PARAM_OFFSET`). */
  farOffset: number;
}

export interface BluetrumFotInfo {
  /** Firmware version word from `FOT_GET_INFO` (e.g. `0x0010` -> `"v0.16"`). */
  versionCode: number;
  /** Formatted display version (e.g. `"v0.16 (0x0010)"`). */
  versionLabel: string;
  /** Raw `INFO_DEV_FEATURE` bitmask (`BIT(0)` = `FOT_SUPER_TWS` dual-bud sync). */
  features: number;
  /** True when `BIT(0)` of `features` is set (`FOT_SUPER_TWS`). */
  superTws: boolean;
  /** Raw `INFO_DEV_CONNECT_STA` bitmask (`BIT(0)` = both earbuds linked). */
  connectState: number;
  /** True when both earbuds are linked over TWS (`BIT(0)` of `connectState`). */
  twsConnected: boolean;
  /** Optional 6-byte EDR MAC if returned by TLV `0x05`. */
  edrAddress: string | null;
}

export interface BluetrumDeviceInfo {
  /** Raw firmware version string (e.g. `"v0.16 (0x0010)"`). */
  firmwareVersion: string;
  /** Raw 16-bit FOT version code if FOT answered. */
  fotVersionCode: number | null;
  /** Human-readable silicon/stack label. */
  chipModel: string;
  /** `EQ?#` capability response. */
  eqCaps: BluetrumEqCaps;
  /** `DR?#` capability response, if supported. */
  drcCaps: BluetrumDrcCaps | null;
  /** True when `ANC?` replied `"ANC*"`. */
  ancSupported: boolean;
  /** True when `aec?` returned an 11-byte parameter block. */
  aecSupported: boolean;
  /** FOT dual-bud OTA capabilities, if `FOT` auth + info succeeded. */
  fot: BluetrumFotInfo | null;
  /** True when both buds are linked (from FOT `connectState`, or `true` for `EQ1*` fallback). */
  twsConnected: boolean;
  /** Optional EDR address from FOT TLV `0x05`. */
  btAddress: string | null;
  /** Optional Apple Bluetooth PnP Product ID (from macOS Bridge SDP or silent BLE 0x180A `2A50`). */
  appleProductId?: number | null;
  /** Optional Apple model number string (e.g. `"A3065"`, `"A3048"` from BLE 0x180A `2A24` or PnP PID). */
  modelNumber?: string | null;
}

export interface BluetrumResolvedShell {
  name: string;
  image: string;
  iconSvg: string;
  modelNumber: string | null;
}

/**
 * Identify the AirPods shell generation for a Bluetrum unit from verified Apple Bluetooth
 * PnP ProductID (`0x004C` + PID from SDP or BLE `2A50`) or BLE Device Information `2A24`.
 * Returns `null` when no hardware model metadata is available (never guesses).
 */
export function resolveBluetrumAppleModel(opts: {
  vendorId?: number | null;
  productId?: number | null;
  modelNumber?: string | null;
}): BluetrumResolvedShell | null {
  const pid =
    opts.vendorId === undefined || opts.vendorId === null || opts.vendorId === 0x004c
      ? (opts.productId ?? null)
      : null;
  const rawModel = (opts.modelNumber ?? "").trim().toUpperCase();

  if (pid === 0x2027 || /^A306[345]$/.test(rawModel)) {
    return {
      name: "AirPods Pro 3 (Bluetrum)",
      image: "./buds/airpods-pro-3.png",
      iconSvg: "./buds/airpods-pro.svg",
      modelNumber: rawModel || "A3065",
    };
  }
  if (pid === 0x2024 || /^A304[789]$/.test(rawModel)) {
    return {
      name: "AirPods Pro 2 USB-C (Bluetrum)",
      image: "./buds/airpods-pro-2.png",
      iconSvg: "./buds/airpods-pro.svg",
      modelNumber: rawModel || "A3048",
    };
  }
  if (pid === 0x2014 || /^A269[89]$|^A2700$/.test(rawModel)) {
    return {
      name: "AirPods Pro 2 (Bluetrum)",
      image: "./buds/airpods-pro-2.png",
      iconSvg: "./buds/airpods-pro.svg",
      modelNumber: rawModel || "A2698",
    };
  }
  if (pid === 0x200e || /^A208[34]$/.test(rawModel)) {
    return {
      name: "AirPods Pro (Bluetrum)",
      image: "./buds/airpods-pro-2.png",
      iconSvg: "./buds/airpods-pro.svg",
      modelNumber: rawModel || "A2084",
    };
  }
  if (pid === 0x2019 || pid === 0x201b || /^A305\d$/.test(rawModel)) {
    return {
      name: "AirPods 4 (Bluetrum)",
      image: "./buds/airpods-4.png",
      iconSvg: "./buds/airpods.svg",
      modelNumber: rawModel || (pid === 0x201b ? "A3056" : "A3053"),
    };
  }
  if (pid === 0x2013 || /^A256[456]$/.test(rawModel)) {
    return {
      name: "AirPods 3 (Bluetrum)",
      image: "./buds/airpods.svg",
      iconSvg: "./buds/airpods.svg",
      modelNumber: rawModel || "A2564",
    };
  }
  if (pid === 0x200f || /^A203[12]$/.test(rawModel)) {
    return {
      name: "AirPods 2 (Bluetrum)",
      image: "./buds/airpods.svg",
      iconSvg: "./buds/airpods.svg",
      modelNumber: rawModel || "A2031",
    };
  }
  if (pid === 0x2002 || /^A1523$|^A1722$/.test(rawModel)) {
    return {
      name: "AirPods (1st gen · Bluetrum)",
      image: "./buds/airpods.svg",
      iconSvg: "./buds/airpods.svg",
      modelNumber: rawModel || "A1523",
    };
  }
  if (pid === 0x200a || pid === 0x201f || rawModel === "A2096" || rawModel === "A3184") {
    return {
      name: "AirPods Max (Bluetrum)",
      image: "./buds/airpods-max.svg",
      iconSvg: "./buds/airpods-max.svg",
      modelNumber: rawModel || (pid === 0x201f ? "A3184" : "A2096"),
    };
  }
  return null;
}

/**
 * Silently check already-permitted Web Bluetooth devices (`navigator.bluetooth.getDevices()`)
 * for Apple Device Information (`0x180A` -> `2A50` PnP ID / `2A24` Model Number).
 * Never opens a chooser, never requires a user gesture, and never throws.
 */
export async function tryReadBluetrumBleDeviceInfo(
  timeoutMs = 800,
): Promise<{ appleProductId: number | null; modelNumber: string | null } | null> {
  if (typeof navigator === "undefined") return null;
  const bt = (
    navigator as unknown as {
      bluetooth?: {
        getDevices?: () => Promise<
          Array<{
            gatt?: {
              connected: boolean;
              connect(): Promise<{
                getPrimaryService(id: number): Promise<{
                  getCharacteristic(id: number): Promise<{
                    readValue(): Promise<DataView>;
                  }>;
                }>;
              }>;
              disconnect(): void;
            };
          }>
        >;
      };
    }
  ).bluetooth;
  if (!bt || typeof bt.getDevices !== "function") return null;

  const work = async () => {
    const devices = await bt.getDevices!();
    for (const dev of devices) {
      if (!dev.gatt) continue;
      const wasConnected = dev.gatt.connected;
      let connectedByUs = false;
      try {
        const server = await dev.gatt.connect();
        connectedByUs = !wasConnected;
        const svc = await server.getPrimaryService(0x180a);
        let appleProductId: number | null = null;
        let modelNumber: string | null = null;
        try {
          const pnp = await (await svc.getCharacteristic(0x2a50)).readValue();
          if (pnp.byteLength >= 5) {
            const vid = pnp.getUint16(1, true);
            const pid = pnp.getUint16(3, true);
            if (vid === 0x004c) appleProductId = pid;
          }
        } catch {
          // optional
        }
        try {
          const mod = await (await svc.getCharacteristic(0x2a24)).readValue();
          const txt = new TextDecoder()
            .decode(new Uint8Array(mod.buffer, mod.byteOffset, mod.byteLength))
            .replace(/\0+$/, "")
            .trim();
          if (txt) modelNumber = txt;
        } catch {
          // optional
        }
        if (appleProductId !== null || modelNumber !== null) {
          return { appleProductId, modelNumber };
        }
      } catch {
        // try next permitted device
      } finally {
        if (connectedByUs) {
          try {
            dev.gatt.disconnect();
          } catch {
            // ignore
          }
        }
      }
    }
    return null;
  };

  try {
    return await Promise.race([
      work(),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs)),
    ]);
  } catch {
    return null;
  }
}

export interface BluetrumSettings {
  /** Last ANC mode applied in this session (Bluetrum has no ANC mode readback opcode). */
  ancMode: BluetrumAncMode;
  /** Last FF digital gain trim in 0.2 dB steps (-30..+30 = -6.0..+6.0 dB), RAM-only. */
  ancFfTrimSteps: number;
  /** Last FB digital gain trim in 0.2 dB steps (-30..+30 = -6.0..+6.0 dB), RAM-only. */
  ancFbTrimSteps: number;
  /** Active SCO mic / AEC parameters read from `aec?` (RAM-only writes). */
  aec: BluetrumAecParams | null;
}

export interface BluetrumLogEntry {
  ts: number;
  dir: "TX" | "RX";
  label: string;
  hex: string;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Mask identifying TLV payloads (e.g. FOT `0x05` `EDR_ADDR`) on reassembled Bluetrum
 * RX frames before emitting to the packet/diagnostic log so MAC bytes never leak even
 * when transport chunks arrive split across reads.
 */
export function redactBluetrumRxForLog(frame: Uint8Array): Uint8Array {
  if (frame.length < 4 || frame[0] !== BLUETRUM_FOT_CMD.GET_INFO_TLV) {
    return frame;
  }
  const out = frame.slice();
  let off = 2;
  while (off + 2 <= out.length) {
    const tag = out[off];
    const len = out[off + 1];
    if (off + 2 + len > out.length) break;
    if (tag === BLUETRUM_FOT_TLV.EDR_ADDR) {
      out.fill(0, off + 2, off + 2 + len);
    }
    off += 2 + len;
  }
  return out;
}

/**
 * Bluetrum `calc_crc(buf, len, 0xFFFF)`:
 * CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF, non-reflected, xorout 0x0000).
 * Serialized little-endian on the wire (`[crc & 0xFF, crc >> 8]`).
 */
export function bluetrumCrc16(buf: Uint8Array, seed = 0xffff): number {
  let crc = seed & 0xffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i] << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

export function appendBluetrumCrc16(body: Uint8Array): Uint8Array {
  const crc = bluetrumCrc16(body, 0xffff);
  const out = new Uint8Array(body.length + 2);
  out.set(body, 0);
  out[body.length] = crc & 0xff;
  out[body.length + 1] = (crc >> 8) & 0xff;
  return out;
}

export function verifyBluetrumCrc16(frame: Uint8Array): boolean {
  if (frame.length < 3) return false;
  const expected = bluetrumCrc16(frame.subarray(0, frame.length - 2), 0xffff);
  const got = frame[frame.length - 2] | (frame[frame.length - 1] << 8);
  return expected === got;
}

/** Format a Bluetrum 16-bit FOT version code (e.g. `0x0010` -> `"v0.16"`). */
export function formatBluetrumVersion(ver: number): string {
  const hi = (ver >> 8) & 0xff;
  const lo = ver & 0xff;
  return `v${hi}.${lo} (0x${ver.toString(16).padStart(4, "0")})`;
}

/**
 * Parse a 12-byte `EQ?#` reply:
 * `['E','Q', '0'|'1', '*', sizeLo, sizeHi, maxBands, b7, b8, flags, crcLo, crcHi]`
 */
export function parseBluetrumEqCaps(frame: Uint8Array): BluetrumEqCaps | null {
  if (frame.length < 12) return null;
  if (
    frame[0] !== 0x45 || // 'E'
    frame[1] !== 0x51 || // 'Q'
    (frame[2] !== 0x30 && frame[2] !== 0x31) || // '0' | '1'
    frame[3] !== 0x2a // '*'
  ) {
    return null;
  }
  const slice = frame.subarray(0, 12);
  if (!verifyBluetrumCrc16(slice)) return null;
  const size = slice[4] | (slice[5] << 8);
  if (size !== 6) return null;
  const protocolVersion: 0 | 1 = slice[2] === 0x31 ? 1 : 0;
  const maxBands = slice[6] || 10;
  const flags = slice[9];
  return {
    protocolVersion,
    maxBands,
    flags,
    ancEqSupported: (flags & 0x01) !== 0,
  };
}

/**
 * Parse a 12-byte `DR?#` reply:
 * `['D','R', verChar, '*', sizeLo, sizeHi, bands, b7, b8, flags, crcLo, crcHi]`
 */
export function parseBluetrumDrcCaps(frame: Uint8Array): BluetrumDrcCaps | null {
  if (frame.length < 12) return null;
  if (frame[0] !== 0x44 || frame[1] !== 0x52 || frame[3] !== 0x2a) return null;
  const slice = frame.subarray(0, 12);
  if (!verifyBluetrumCrc16(slice)) return null;
  return {
    protocolVersion: Math.max(0, slice[2] - 0x30),
    bands: slice[6],
    flags: slice[9],
  };
}

/**
 * Parse an 11-byte `aec?` reply:
 * `['a','e','c', anlGain, digGain, postGain, noiseLo, noiseHi, echoLevel, farOffset, 0]`
 */
export function parseBluetrumAecParams(frame: Uint8Array): BluetrumAecParams | null {
  if (frame.length < 11) return null;
  if (frame[0] !== 0x61 || frame[1] !== 0x65 || frame[2] !== 0x63) return null;
  return {
    micAnalogGain: frame[3],
    micDigitalGain: frame[4],
    micPostGain: frame[5] & 0x0f,
    noiseThreshold: frame[6] | (frame[7] << 8),
    echoLevel: frame[8],
    farOffset: frame[9],
  };
}

/**
 * Build a 10-byte RAM-only `aec` write frame (`"aec"` + 7 parameter bytes, no CRC).
 * Replies with 6-byte `"aec ok"`.
 */
export function buildBluetrumAecFrame(params: BluetrumAecParams): Uint8Array {
  const clamp = (v: number, lo: number, hi: number) =>
    Math.max(lo, Math.min(hi, Math.round(Number.isFinite(v) ? v : lo)));
  const noise = clamp(params.noiseThreshold, 0, 0xffff);
  return new Uint8Array([
    0x61, // 'a'
    0x65, // 'e'
    0x63, // 'c'
    clamp(params.micAnalogGain, 0, 31),
    clamp(params.micDigitalGain, 0, 63),
    clamp(params.micPostGain, 0, 15),
    noise & 0xff,
    (noise >> 8) & 0xff,
    clamp(params.echoLevel, 0, 31),
    clamp(params.farOffset, 0, 255),
  ]);
}

/**
 * Encode one RBJ biquad band into Bluetrum's verified 5 × int32_LE layout
 * (from `libplatform.a(audio_eq.o)` `bass_treble_coef_cal_ext`):
 *   word[0] = +b0, word[1] = +b2, word[2] = -a1, word[3] = +b1, word[4] = -a2
 * Scaled by `2^27` (Q27 for `EQ1*` / BT892x/BT893x) or `2^23` (Q23 for legacy `EQ0*`).
 */
export function encodeBluetrumBiquad(
  band: EqBand,
  sampleRate = BLUETRUM_EQ_SAMPLE_RATE,
  protocolVersion: 0 | 1 = 1,
): Int32Array {
  const shift = protocolVersion === 1 ? 27 : 23;
  const scale = Math.pow(2, shift);
  if (!band.enabled || Math.abs(band.gain) < 0.01) {
    return new Int32Array([scale, 0, 0, 0, 0]);
  }
  const c = designBiquad(band, sampleRate);
  const clamp32 = (v: number) =>
    Math.max(-0x7fffffff, Math.min(0x7fffffff, Math.round(v)));
  return new Int32Array([
    clamp32(c.b0 * scale),
    clamp32(c.b2 * scale),
    clamp32(-c.a1 * scale),
    clamp32(c.b1 * scale),
    clamp32(-c.a2 * scale),
  ]);
}

/**
 * Build a Bluetrum `EQ0#` online parametric EQ frame (RAM-only, TWS-synced on `EQ1*`).
 *
 * Layout (`bsp_eq.c:498-531`):
 *   `[0..3]`   `"EQ0#"`
 *   `[4..5]`   `u16_LE size = 14 + N * 20` (total frame = `size + 6`)
 *   `[6]`      `band_num` (echoed in 4B ACK `['A', band_num, err, chk]`)
 *   `[7]`      `band_cnt = N` (1..12)
 *   `[8..13]`  reserved (`0`)
 *   `[14..17]` `u32_LE total_gain` in Q23 (`0x00800000 = 0 dB`)
 *   `[18..]`   `N × 5` signed `int32_LE` biquad words (`[+b0, +b2, -a1, +b1, -a2]`)
 *   `[end-2..]` `u16_LE` CRC-16/CCITT-FALSE
 */
export function buildBluetrumEqFrame(
  bands: EqBand[],
  opts: {
    protocolVersion?: 0 | 1;
    maxBands?: number;
    preGainDb?: number;
    sampleRate?: number;
    bandNum?: number;
  } = {},
): Uint8Array {
  const protocolVersion = opts.protocolVersion ?? 1;
  const maxBands = Math.max(1, Math.min(12, opts.maxBands ?? 12));
  const used = bands.slice(0, maxBands);
  const n = used.length;
  if (n < 1) throw new Error("Bluetrum EQ requires at least 1 band.");

  // Compute safe master pre-gain in Q23 (`0x00800000 = 1.0 = 0 dB`) to prevent clipping on positive boosts.
  const maxBoost = used.reduce(
    (m, b) => (b.enabled && b.gain > m ? b.gain : m),
    0,
  );
  const gainDb =
    opts.preGainDb !== undefined
      ? opts.preGainDb
      : maxBoost > 0
        ? -Math.min(12, maxBoost)
        : 0;
  const totalGainQ23 = Math.max(
    1,
    Math.min(0x07ffffff, Math.round(Math.pow(10, gainDb / 20) * (1 << 23))),
  );

  const size = 14 + n * 20;
  const body = new Uint8Array(4 + size);
  const view = new DataView(body.buffer);
  body[0] = 0x45; // 'E'
  body[1] = 0x51; // 'Q'
  body[2] = 0x30; // '0'
  body[3] = 0x23; // '#'
  view.setUint16(4, size, true);
  body[6] = (opts.bandNum ?? 0) & 0xff;
  body[7] = n & 0xff;
  view.setUint32(14, totalGainQ23 >>> 0, true);

  let off = 18;
  const sr = opts.sampleRate ?? BLUETRUM_EQ_SAMPLE_RATE;
  for (let i = 0; i < n; i++) {
    const words = encodeBluetrumBiquad(used[i], sr, protocolVersion);
    for (let w = 0; w < 5; w++) {
      view.setInt32(off, words[w], true);
      off += 4;
    }
  }
  return appendBluetrumCrc16(body);
}

/** Validate a 4-byte Bluetrum EQ/DRC ACK frame: `['A'|'D', bandNum, err, (-sum)&0xFF]`. */
export function parseBluetrumEqAck(
  frame: Uint8Array,
): { kind: "eq" | "drc"; bandNum: number; ok: boolean; errorCode: number } | null {
  if (frame.length < 4) return null;
  if (frame[0] !== 0x41 && frame[0] !== 0x44) return null;
  const expectedChk = (-(frame[0] + frame[1] + frame[2])) & 0xff;
  if (frame[3] !== expectedChk) return null;
  return {
    kind: frame[0] === 0x41 ? "eq" : "drc",
    bandNum: frame[1],
    ok: frame[2] === 0,
    errorCode: frame[2],
  };
}

/**
 * Build a 16-byte Bluetrum `ANC` control frame (RAM-only: `save_flag` bit 1 is ALWAYS forced 0).
 *
 * Layout (`anc_test.c:19-105`, `bt8922b/bsp_eq.c:565-645`):
 *   `[0..2]`   `"ANC"`
 *   `[3]`      `0x00`
 *   `[4]`      `11` (`size = 14`, matches TWS CRC recalculation at `[14..15]`)
 *   `[5]`      `channel` (`1=L`, `2=R`, `3=L+R`)
 *   `[6]`      `bit_ctl`: `0x00`=OFF, `0x01`=ANC ON, `0x21`=Transparency ON (`BIT(1)` ALWAYS 0!)
 *   `[7]`      `0x00`
 *   `[8]`      `adjust0` (signed int8, FF digital gain trim in 0.2 dB steps, clamped -30..+30)
 *   `[9]`      `adjust1` (signed int8, FB digital gain trim in 0.2 dB steps, clamped -30..+30)
 *   `[10..13]` `0x00`
 *   `[14..15]` `u16_LE` CRC-16/CCITT-FALSE
 */
export function buildBluetrumAncFrame(opts: {
  mode: BluetrumAncMode;
  channel?: BluetrumAncChannel;
  ffTrimSteps?: number;
  fbTrimSteps?: number;
}): Uint8Array {
  const ch = opts.channel ?? 3;
  const clampTrim = (v: number | undefined) =>
    Math.max(-30, Math.min(30, Math.round(Number.isFinite(v ?? 0) ? (v ?? 0) : 0)));
  const adj0 = clampTrim(opts.ffTrimSteps) & 0xff;
  const adj1 = clampTrim(opts.fbTrimSteps) & 0xff;

  let bitCtl = 0x00;
  if (opts.mode === "anc") bitCtl = 0x01;
  else if (opts.mode === "transparency") bitCtl = 0x21;
  // Hard safety guarantee: never set BIT(1) (`save_flag`) so factory CM flash calibration stays untouched.
  bitCtl &= ~0x02;

  const body = new Uint8Array([
    0x41, // 'A'
    0x4e, // 'N'
    0x43, // 'C'
    0x00,
    11,
    ch,
    bitCtl,
    0x00,
    adj0,
    adj1,
    0x00,
    0x00,
    0x00,
    0x00,
  ]);
  return appendBluetrumCrc16(body);
}

/** Validate a 4-byte Bluetrum ANC ACK frame: `['Y', 0x00, err, (-('Y'+err))&0xFF]`. */
export function parseBluetrumAncAck(
  frame: Uint8Array,
): { ok: boolean; errorCode: number } | null {
  if (frame.length < 4) return null;
  if (frame[0] !== 0x59 || frame[1] !== 0x00) return null;
  const expectedChk = (-(frame[0] + frame[2])) & 0xff;
  if (frame[3] !== expectedChk) return null;
  return { ok: frame[2] === 0, errorCode: frame[2] };
}

/** Parse a Bluetrum `0x92` (`FOT_GET_INFO_TLV`) response into TLV key -> value map. */
export function parseBluetrumFotTlv(
  frame: Uint8Array,
): { seq: number; tlvs: Map<number, Uint8Array> } | null {
  if (frame.length < 2 || frame[0] !== BLUETRUM_FOT_CMD.GET_INFO_TLV) return null;
  const tlvs = new Map<number, Uint8Array>();
  let off = 2;
  while (off + 2 <= frame.length) {
    const tag = frame[off];
    const len = frame[off + 1];
    off += 2;
    if (off + len > frame.length) break;
    tlvs.set(tag, frame.slice(off, off + len));
    off += len;
  }
  return { seq: frame[1], tlvs };
}

interface PendingWaiter {
  match: (buf: Uint8Array) => number | null; // returns consumed byte count if matched
  resolve: (frame: Uint8Array) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Bluetrum SPP protocol client over any `ByteTransport` (Web Serial 0x1101 or macOS Bridge).
 */
export class BluetrumClient {
  private rxBuf = new Uint8Array(0);
  private waiters: PendingWaiter[] = [];
  private logListeners = new Set<(e: BluetrumLogEntry) => void>();
  private unsubData: (() => void) | null = null;
  private unsubDisc: (() => void) | null = null;
  private reqChain: Promise<unknown> = Promise.resolve();
  private fotSeq = 0;
  private fotUnlocked = false;
  private verified = false;
  public lastInfo: BluetrumDeviceInfo | null = null;

  constructor(
    public readonly transport: ByteTransport,
    public readonly mtu = BLUETRUM_DEFAULT_MTU,
  ) {
    this.unsubData = transport.onData((chunk) => this.handleChunk(chunk));
    this.unsubDisc = transport.onDisconnect(() => {
      while (this.waiters.length > 0) {
        const w = this.waiters.pop()!;
        clearTimeout(w.timer);
        w.reject(new Error("Bluetrum SPP transport disconnected"));
      }
    });
  }

  onLog(cb: (e: BluetrumLogEntry) => void): () => void {
    this.logListeners.add(cb);
    return () => this.logListeners.delete(cb);
  }

  private emitLog(dir: "TX" | "RX", label: string, bytes: Uint8Array): void {
    const entry: BluetrumLogEntry = {
      ts: Date.now(),
      dir,
      label,
      hex: toHex(bytes),
    };
    for (const cb of this.logListeners) cb(entry);
  }

  private handleChunk(chunk: Uint8Array): void {
    const merged = new Uint8Array(this.rxBuf.length + chunk.length);
    merged.set(this.rxBuf, 0);
    merged.set(chunk, this.rxBuf.length);
    this.rxBuf = merged;

    for (let i = 0; i < this.waiters.length; i++) {
      const w = this.waiters[i];
      const consumed = w.match(this.rxBuf);
      if (consumed !== null && consumed > 0) {
        this.waiters.splice(i, 1);
        clearTimeout(w.timer);
        const frame = this.rxBuf.slice(0, consumed);
        this.rxBuf = this.rxBuf.slice(consumed);
        this.emitLog("RX", "frame", redactBluetrumRxForLog(frame));
        w.resolve(frame);
        return;
      }
    }
    if (this.rxBuf.length > 4096) {
      this.rxBuf = this.rxBuf.slice(-1024);
    }
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.reqChain.then(fn, fn);
    this.reqChain = next.catch(() => {});
    return next;
  }

  /** Write a frame respecting the SPP MTU (e.g. 256B for 12-band 260B EQ frames). */
  async sendRaw(bytes: Uint8Array, label = "raw"): Promise<void> {
    this.emitLog("TX", label, bytes);
    const step = Math.max(64, this.mtu);
    if (bytes.length <= step) {
      await this.transport.write(bytes);
      return;
    }
    for (let off = 0; off < bytes.length; off += step) {
      await this.transport.write(bytes.subarray(off, Math.min(off + step, bytes.length)));
      if (off + step < bytes.length) {
        await new Promise((r) => setTimeout(r, 25));
      }
    }
  }

  /** Send a command and wait for a matching reply, cleaning up the waiter if `write()` throws. */
  request(
    bytes: Uint8Array,
    label: string,
    match: (buf: Uint8Array) => number | null,
    timeoutMs = 1500,
  ): Promise<Uint8Array> {
    return this.enqueue(async () => {
      // Clear stale rx bytes before a synchronous request/reply exchange
      this.rxBuf = new Uint8Array(0);
      let entry: PendingWaiter;
      const pending = new Promise<Uint8Array>((resolve, reject) => {
        const timer = setTimeout(() => {
          const idx = this.waiters.indexOf(entry);
          if (idx >= 0) this.waiters.splice(idx, 1);
          reject(new Error(`Timeout waiting for Bluetrum response (${label})`));
        }, timeoutMs);
        entry = { match, resolve, reject, timer };
        this.waiters.push(entry);
      });
      try {
        await this.sendRaw(bytes, label);
      } catch (err) {
        clearTimeout(entry!.timer);
        const idx = this.waiters.indexOf(entry!);
        if (idx >= 0) this.waiters.splice(idx, 1);
        throw err;
      }
      return pending;
    });
  }

  /** Wait for an unsolicited or post-block notification (e.g. FOT `0x90` status). */
  waitFor(
    label: string,
    match: (buf: Uint8Array) => number | null,
    timeoutMs = 5000,
  ): Promise<Uint8Array> {
    // Check already-buffered bytes first
    const already = match(this.rxBuf);
    if (already !== null && already > 0) {
      const frame = this.rxBuf.slice(0, already);
      this.rxBuf = this.rxBuf.slice(already);
      return Promise.resolve(frame);
    }
    return new Promise<Uint8Array>((resolve, reject) => {
      let entry: PendingWaiter;
      const timer = setTimeout(() => {
        const idx = this.waiters.indexOf(entry);
        if (idx >= 0) this.waiters.splice(idx, 1);
        reject(new Error(`Timeout waiting for Bluetrum ${label}`));
      }, timeoutMs);
      entry = { match, resolve, reject, timer };
      this.waiters.push(entry);
    });
  }

  /** Unlock Bluetrum standalone FOT mode (`CC AA 55 EE 12 19 E4`) and reset rolling sequence. */
  async unlockFot(): Promise<void> {
    await this.enqueue(async () => {
      this.rxBuf = new Uint8Array(0);
      await this.sendRaw(BLUETRUM_FOT_AUTH_MAGIC, "FOT auth magic");
      this.fotSeq = 0;
      this.fotUnlocked = true;
      await new Promise((r) => setTimeout(r, 80));
    });
  }

  nextFotSeq(): number {
    const s = this.fotSeq & 0xff;
    this.fotSeq = (this.fotSeq + 1) & 0xff;
    return s;
  }

  isFotUnlocked(): boolean {
    return this.fotUnlocked;
  }

  /**
   * Perform read-only Bluetrum SPP handshake & capability discovery:
   *   1. `EQ?#` (mandatory: must return valid CRC-16 `EQ0*` or `EQ1*`)
   *   2. `ANC?` (optional: `"ANC*"`)
   *   3. `DR?#` (optional: valid CRC-16 `DR0*`)
   *   4. `aec?` (optional: 11-byte `"aec..."` call mic params)
   *
   * IMPORTANT: Intentionally does NOT send `BLUETRUM_FOT_AUTH_MAGIC` (`CC AA 55 EE 12 19 E4`)
   * during normal connect! Once Bluetrum firmware enters FOT mode (`fot_sta == 1`), its SPP
   * dispatcher routes `ANC` control frames to `fot_recv_proc()` (replying `90 <seq> 40` instead
   * of `59 00 00 a7`) until SPP disconnects. Call `probeFotInfo()` explicitly from the Firmware
   * tab when checking or flashing `.fot` updates.
   */
  async handshakeAndRead(): Promise<{
    info: BluetrumDeviceInfo;
    settings: BluetrumSettings;
  }> {
    const eqRaw = await this.request(
      new TextEncoder().encode("EQ?#"),
      "EQ?#",
      (b) => (b.length >= 12 && parseBluetrumEqCaps(b) ? 12 : null),
      1500,
    );
    const eqCaps = parseBluetrumEqCaps(eqRaw);
    if (!eqCaps) {
      throw new Error(
        "Device did not answer the Bluetrum EQ?# handshake. Nothing was modified.",
      );
    }

    let ancSupported = false;
    try {
      await this.request(
        new TextEncoder().encode("ANC?"),
        "ANC?",
        (b) =>
          b.length >= 4 &&
          b[0] === 0x41 &&
          b[1] === 0x4e &&
          b[2] === 0x43 &&
          b[3] === 0x2a
            ? 4
            : null,
        700,
      );
      ancSupported = true;
    } catch {
      ancSupported = false;
    }

    let drcCaps: BluetrumDrcCaps | null = null;
    try {
      const drRaw = await this.request(
        new TextEncoder().encode("DR?#"),
        "DR?#",
        (b) => (b.length >= 12 && parseBluetrumDrcCaps(b) ? 12 : null),
        700,
      );
      drcCaps = parseBluetrumDrcCaps(drRaw);
    } catch {
      drcCaps = null;
    }

    let aec: BluetrumAecParams | null = null;
    try {
      const aecRaw = await this.request(
        new TextEncoder().encode("aec?"),
        "aec?",
        (b) => (b.length >= 11 && parseBluetrumAecParams(b) ? 11 : null),
        700,
      );
      aec = parseBluetrumAecParams(aecRaw);
    } catch {
      aec = null;
    }

    this.verified = true;
    const prevFot = this.lastInfo?.fot ?? null;
    const info: BluetrumDeviceInfo = {
      firmwareVersion: prevFot
        ? prevFot.versionLabel
        : `EQv${eqCaps.protocolVersion} (${eqCaps.maxBands}-band)`,
      fotVersionCode: prevFot?.versionCode ?? null,
      chipModel: eqCaps.protocolVersion === 1 ? "Bluetrum BT892x/BT893x" : "Bluetrum AB53xx",
      eqCaps,
      drcCaps,
      ancSupported,
      aecSupported: aec !== null,
      fot: prevFot,
      twsConnected: prevFot ? prevFot.twsConnected : eqCaps.protocolVersion === 1,
      btAddress: prevFot?.edrAddress ?? null,
    };
    this.lastInfo = info;
    return {
      info,
      settings: {
        ancMode: "off",
        ancFfTrimSteps: 0,
        ancFbTrimSteps: 0,
        aec,
      },
    };
  }

  /**
   * Explicitly unlock Bluetrum standalone FOT mode and query firmware version,
   * `FOT_SUPER_TWS` capability, and live dual-bud TWS link status (`0x92` TLV).
   * Note: Entering FOT mode hijacks `ANC` SPP commands on Bluetrum firmware until
   * the Bluetooth SPP link reconnects.
   */
  async probeFotInfo(): Promise<BluetrumFotInfo> {
    this.assertVerified();
    await this.unlockFot();
    const seq = this.nextFotSeq();
    const query = new Uint8Array([
      BLUETRUM_FOT_CMD.GET_INFO_TLV,
      seq,
      BLUETRUM_FOT_TLV.DEV_VER,
      0x00,
      BLUETRUM_FOT_TLV.DEV_FEATURE,
      0x00,
      BLUETRUM_FOT_TLV.DEV_CONNECT_STA,
      0x00,
      BLUETRUM_FOT_TLV.EDR_ADDR,
      0x00,
    ]);
    const rsp = await this.request(
      query,
      "FOT 0x92 info",
      (b) => {
        if (b.length < 6 || b[0] !== BLUETRUM_FOT_CMD.GET_INFO_TLV || b[1] !== seq) {
          return null;
        }
        let off = 2;
        let hasVer = false;
        let hasFeat = false;
        let hasConn = false;
        while (off + 2 <= b.length) {
          const tag = b[off];
          const len = b[off + 1];
          if (off + 2 + len > b.length) return null;
          if (tag === BLUETRUM_FOT_TLV.DEV_VER && len >= 2) hasVer = true;
          else if (tag === BLUETRUM_FOT_TLV.DEV_FEATURE && len >= 2) hasFeat = true;
          else if (tag === BLUETRUM_FOT_TLV.DEV_CONNECT_STA && len >= 2) hasConn = true;
          off += 2 + len;
        }
        if (off !== b.length) return null;
        return hasVer && hasFeat && hasConn ? off : null;
      },
      1200,
    );
    const parsed = parseBluetrumFotTlv(rsp);
    if (!parsed) throw new Error("Invalid Bluetrum FOT 0x92 response.");
    const verBuf = parsed.tlvs.get(BLUETRUM_FOT_TLV.DEV_VER);
    const featBuf = parsed.tlvs.get(BLUETRUM_FOT_TLV.DEV_FEATURE);
    const connBuf = parsed.tlvs.get(BLUETRUM_FOT_TLV.DEV_CONNECT_STA);
    const addrBuf = parsed.tlvs.get(BLUETRUM_FOT_TLV.EDR_ADDR);
    const versionCode =
      verBuf && verBuf.length >= 2 ? verBuf[0] | (verBuf[1] << 8) : 0;
    const features =
      featBuf && featBuf.length >= 2 ? featBuf[0] | (featBuf[1] << 8) : 0;
    const connectState =
      connBuf && connBuf.length >= 2 ? connBuf[0] | (connBuf[1] << 8) : 0;
    const edrAddress =
      addrBuf && addrBuf.length === 6
        ? Array.from(addrBuf, (x) => x.toString(16).padStart(2, "0").toUpperCase()).join(":")
        : null;
    const fot: BluetrumFotInfo = {
      versionCode,
      versionLabel: formatBluetrumVersion(versionCode),
      features,
      superTws: (features & 0x01) !== 0,
      connectState,
      twsConnected: (connectState & 0x01) !== 0,
      edrAddress,
    };
    if (this.lastInfo) {
      this.lastInfo = {
        ...this.lastInfo,
        fot,
        fotVersionCode: fot.versionCode,
        firmwareVersion: fot.versionLabel,
        twsConnected: fot.twsConnected,
        btAddress: fot.edrAddress ?? this.lastInfo.btAddress,
      };
    }
    return fot;
  }

  private assertVerified(): void {
    if (!this.verified) {
      throw new Error("Bluetrum handshake not completed.");
    }
  }

  private assertNotInFotMode(feature: string): void {
    if (this.fotUnlocked) {
      throw new Error(
        `Earbuds are in Bluetrum FOT (OTA) mode from the Firmware tab. Disconnect and reconnect to use ${feature} again.`,
      );
    }
  }

  /** Apply live RAM-only parametric EQ (TWS-synced across both buds on `EQ1*`). */
  async applyLiveEq(bands: EqBand[], preGainDb?: number): Promise<void> {
    this.assertVerified();
    this.assertNotInFotMode("Equalizer");
    const eqCaps = this.lastInfo?.eqCaps;
    const maxBands = Math.max(1, Math.min(12, eqCaps?.maxBands ?? 10));
    if (bands.length > maxBands) {
      throw new Error(
        `Curve has ${bands.length} bands, but these Bluetrum earbuds report a maximum of ${maxBands} bands.`,
      );
    }
    const frame = buildBluetrumEqFrame(bands, {
      protocolVersion: eqCaps?.protocolVersion ?? 1,
      maxBands,
      preGainDb,
    });
    const rsp = await this.request(
      frame,
      `EQ0# (${bands.length} bands)`,
      (b) => (b.length >= 4 && parseBluetrumEqAck(b) ? 4 : null),
      2000,
    );
    const ack = parseBluetrumEqAck(rsp);
    if (!ack || !ack.ok) {
      throw new Error(
        `Bluetrum rejected EQ frame (status 0x${(ack?.errorCode ?? 0xff).toString(16)}).`,
      );
    }
  }

  /** Apply live RAM-only ANC mode & FF/FB digital gain trims (`save_flag` always 0). */
  async setAnc(opts: {
    mode: BluetrumAncMode;
    channel?: BluetrumAncChannel;
    ffTrimSteps?: number;
    fbTrimSteps?: number;
  }): Promise<void> {
    this.assertVerified();
    this.assertNotInFotMode("Noise Control");
    const frame = buildBluetrumAncFrame(opts);
    const rsp = await this.request(
      frame,
      `ANC ${opts.mode}`,
      (b) => (b.length >= 4 && parseBluetrumAncAck(b) ? 4 : null),
      1500,
    );
    const ack = parseBluetrumAncAck(rsp);
    if (!ack || !ack.ok) {
      throw new Error(
        `Bluetrum rejected ANC command (error ${ack?.errorCode ?? "unknown"}).`,
      );
    }
  }

  /** Read current SCO call mic / AEC parameters (`aec?`). */
  async readAec(): Promise<BluetrumAecParams> {
    this.assertVerified();
    this.assertNotInFotMode("Call Mic");
    const raw = await this.request(
      new TextEncoder().encode("aec?"),
      "aec?",
      (b) => (b.length >= 11 && parseBluetrumAecParams(b) ? 11 : null),
      1200,
    );
    const parsed = parseBluetrumAecParams(raw);
    if (!parsed) throw new Error("Invalid Bluetrum aec? response.");
    return parsed;
  }

  /** Write RAM-only SCO call mic / AEC parameters (`aec` -> `"aec ok"`). */
  async writeAec(params: BluetrumAecParams): Promise<BluetrumAecParams> {
    this.assertVerified();
    this.assertNotInFotMode("Call Mic");
    const frame = buildBluetrumAecFrame(params);
    await this.request(
      frame,
      "aec write",
      (b) =>
        b.length >= 6 &&
        b[0] === 0x61 &&
        b[1] === 0x65 &&
        b[2] === 0x63 &&
        b[3] === 0x20 &&
        b[4] === 0x6f &&
        b[5] === 0x6b
          ? 6
          : null,
      1500,
    );
    return this.readAec();
  }

  async close(): Promise<void> {
    this.unsubData?.();
    this.unsubDisc?.();
    this.unsubData = null;
    this.unsubDisc = null;
    while (this.waiters.length > 0) {
      const w = this.waiters.pop()!;
      clearTimeout(w.timer);
      w.reject(new Error("Bluetrum client closed"));
    }
    await this.transport.close();
  }
}

/**
 * In-memory simulator modelled byte-for-byte on real AirPods Pro 3 SE ("XiaoBai")
 * hardware responses (`EQ1*`, `DR0*`, `ANC*`, `aec`, `FOT_SUPER_TWS` v0.16).
 */
export class BluetrumDemoTransport implements ByteTransport {
  readonly kind = "demo" as const;
  readonly name = "AirPods Pro 3 SE (Bluetrum Demo)";
  private _connected = true;
  private dataListeners = new Set<(d: Uint8Array) => void>();
  private discListeners = new Set<() => void>();

  private eqBuf = new Uint8Array(0);
  private fotUnlocked = false;
  private fotExpectedSeq = 0;
  private fotBlockRemain = 0;
  private fotTotalBytesReceived = 0;
  public fotSimulatedFileSize = 0;
  public twsConnected = true;
  public versionCode = 0x0010;
  public lastEqFrame: Uint8Array | null = null;
  public lastAncFrame: Uint8Array | null = null;
  public aec: BluetrumAecParams = {
    micAnalogGain: 8,
    micDigitalGain: 20,
    micPostGain: 8,
    noiseThreshold: 0,
    echoLevel: 0,
    farOffset: 0,
  };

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

  private emit(bytes: Uint8Array): void {
    setTimeout(() => {
      if (!this._connected) return;
      for (const cb of this.dataListeners) cb(bytes.slice());
    }, 5);
  }

  async write(data: Uint8Array): Promise<void> {
    if (!this._connected) throw new Error("Demo Bluetrum transport closed");

    // Reassemble split EQ frames (>256B)
    if (this.eqBuf.length > 0) {
      const next = new Uint8Array(this.eqBuf.length + data.length);
      next.set(this.eqBuf, 0);
      next.set(data, this.eqBuf.length);
      this.eqBuf = next;
      const expected = (this.eqBuf[4] | (this.eqBuf[5] << 8)) + 6;
      if (this.eqBuf.length >= expected) {
        const frame = this.eqBuf.slice(0, expected);
        this.eqBuf = new Uint8Array(0);
        this.handleEqFrame(frame);
      }
      return;
    }

    // 7-byte FOT auth magic
    if (
      data.length === BLUETRUM_FOT_AUTH_MAGIC.length &&
      data.every((b, i) => b === BLUETRUM_FOT_AUTH_MAGIC[i])
    ) {
      this.fotUnlocked = true;
      this.fotExpectedSeq = 0;
      this.fotBlockRemain = 0;
      this.fotTotalBytesReceived = 0;
      return;
    }

    const ascii4 =
      data.length >= 4 ? String.fromCharCode(data[0], data[1], data[2], data[3]) : "";

    if (ascii4 === "EQ?#") {
      // Exact hardware capture from AirPods Pro 3 SE
      this.emit(
        new Uint8Array([0x45, 0x51, 0x31, 0x2a, 0x06, 0x00, 0x0c, 0x04, 0x05, 0x01, 0x27, 0xdb]),
      );
      return;
    }
    if (ascii4 === "DR?#") {
      this.emit(
        new Uint8Array([0x44, 0x52, 0x30, 0x2a, 0x06, 0x00, 0x04, 0x00, 0x00, 0x01, 0x03, 0x78]),
      );
      return;
    }
    if (ascii4 === "ANC?") {
      this.emit(new Uint8Array([0x41, 0x4e, 0x43, 0x2a]));
      return;
    }
    if (ascii4 === "aec?") {
      this.emit(
        new Uint8Array([
          0x61,
          0x65,
          0x63,
          this.aec.micAnalogGain,
          this.aec.micDigitalGain,
          this.aec.micPostGain & 0x0f,
          this.aec.noiseThreshold & 0xff,
          (this.aec.noiseThreshold >> 8) & 0xff,
          this.aec.echoLevel,
          this.aec.farOffset,
          0x00,
        ]),
      );
      return;
    }
    if (
      data.length === 10 &&
      data[0] === 0x61 &&
      data[1] === 0x65 &&
      data[2] === 0x63
    ) {
      this.aec = {
        micAnalogGain: data[3],
        micDigitalGain: data[4],
        micPostGain: data[5] & 0x0f,
        noiseThreshold: data[6] | (data[7] << 8),
        echoLevel: data[8],
        farOffset: data[9],
      };
      this.emit(new TextEncoder().encode("aec ok"));
      return;
    }
    if (ascii4 === "EQ0#" || ascii4 === "EQ1#") {
      const expected = (data[4] | (data[5] << 8)) + 6;
      if (data.length < expected) {
        this.eqBuf = data.slice();
        return;
      }
      this.handleEqFrame(data.subarray(0, expected));
      return;
    }
    if (data.length >= 16 && data[0] === 0x41 && data[1] === 0x4e && data[2] === 0x43) {
      // Faithful hardware behavior: once FOT auth magic has been sent on this SPP link,
      // Bluetrum firmware routes ANC frames to fot_recv_proc() and replies 90 <seq> 40.
      if (this.fotUnlocked) {
        this.emit(new Uint8Array([BLUETRUM_FOT_CMD.NOTIFY_STA, this.fotExpectedSeq & 0xff, 0x40]));
        return;
      }
      const okCrc = verifyBluetrumCrc16(data.subarray(0, 16));
      const ch = data[5];
      const err = !okCrc ? 1 : ch < 1 || ch > 3 ? 2 : 0;
      if (err === 0) this.lastAncFrame = data.slice(0, 16);
      const chk = (-(0x59 + err)) & 0xff;
      this.emit(new Uint8Array([0x59, 0x00, err, chk]));
      return;
    }

    // Standalone FOT commands
    if (this.fotUnlocked && data.length >= 2) {
      const cmd = data[0];
      const seq = data[1];
      if (seq !== (this.fotExpectedSeq & 0xff)) {
        this.emit(new Uint8Array([BLUETRUM_FOT_CMD.NOTIFY_STA, this.fotExpectedSeq & 0xff, 0x40]));
        return;
      }
      this.fotExpectedSeq = (this.fotExpectedSeq + 1) & 0xff;

      if (cmd === BLUETRUM_FOT_CMD.GET_INFO && data.length >= 3) {
        if (data[2] === 0x01) {
          this.emit(
            new Uint8Array([
              0x91,
              seq,
              0x01,
              this.versionCode & 0xff,
              (this.versionCode >> 8) & 0xff,
            ]),
          );
          return;
        }
        if (data[2] === 0x02) {
          const rsp = new Uint8Array(14);
          const v = new DataView(rsp.buffer);
          rsp[0] = 0x91;
          rsp[1] = seq;
          rsp[2] = 0x02;
          v.setUint32(3, 0, true); // start_addr
          v.setUint32(7, 512, true); // block_len
          v.setUint16(11, 256, true); // packet_len
          rsp[13] = 1; // need_update
          this.emit(rsp);
          return;
        }
      }
      if (cmd === BLUETRUM_FOT_CMD.GET_INFO_TLV) {
        const out: number[] = [0x92, seq];
        for (let off = 2; off + 1 < data.length; off += 2) {
          const tag = data[off];
          if (tag === BLUETRUM_FOT_TLV.DEV_VER) {
            out.push(0x01, 0x02, this.versionCode & 0xff, (this.versionCode >> 8) & 0xff);
          } else if (tag === BLUETRUM_FOT_TLV.DEV_FEATURE) {
            out.push(0x03, 0x02, 0x01, 0x00); // FOT_SUPER_TWS
          } else if (tag === BLUETRUM_FOT_TLV.DEV_CONNECT_STA) {
            out.push(0x04, 0x02, this.twsConnected ? 0x01 : 0x00, 0x00);
          }
        }
        this.emit(new Uint8Array(out));
        return;
      }
      if (cmd === BLUETRUM_FOT_CMD.OUT_DATA_START && data.length >= 10) {
        if (!this.twsConnected) {
          this.emit(new Uint8Array([BLUETRUM_FOT_CMD.NOTIFY_STA, seq, 0x80]));
          return;
        }
        const v = new DataView(data.buffer, data.byteOffset, data.byteLength);
        const totalLen = v.getUint32(6, true);
        const chunkLen = data.length - 10;
        this.fotBlockRemain = totalLen - chunkLen;
        this.fotTotalBytesReceived += chunkLen;
        if (this.fotBlockRemain <= 0) {
          const done =
            this.fotSimulatedFileSize > 0 &&
            this.fotTotalBytesReceived >= this.fotSimulatedFileSize;
          this.emit(new Uint8Array([BLUETRUM_FOT_CMD.NOTIFY_STA, seq, done ? 0xff : 0x00]));
        }
        return;
      }
      if (cmd === BLUETRUM_FOT_CMD.OUT_DATA_CONTINUE) {
        const chunkLen = data.length - 2;
        this.fotBlockRemain -= chunkLen;
        this.fotTotalBytesReceived += chunkLen;
        if (this.fotBlockRemain <= 0) {
          const done =
            this.fotSimulatedFileSize > 0 &&
            this.fotTotalBytesReceived >= this.fotSimulatedFileSize;
          this.emit(new Uint8Array([BLUETRUM_FOT_CMD.NOTIFY_STA, seq, done ? 0xff : 0x00]));
        }
        return;
      }
    }
  }

  private handleEqFrame(frame: Uint8Array): void {
    const ok = verifyBluetrumCrc16(frame);
    if (ok) this.lastEqFrame = frame.slice();
    const bank = frame[6];
    const err = ok ? 0 : 1;
    const chk = (-(0x41 + bank + err)) & 0xff;
    this.emit(new Uint8Array([0x41, bank, err, chk]));
  }

  async close(): Promise<void> {
    if (!this._connected) return;
    this._connected = false;
    for (const cb of this.discListeners) cb();
  }
}
