/**
 * Huilian (StarFun / SmartLinkCore) OTA firmware parser, validator, and flasher.
 *
 * Wire protocol and `.up` container format verified directly from StarFun:
 * - `com.sjbt.base.ui.SettingMoreActivity` (live OTA state machine & framing)
 * - `com.shenju.ota.BtOtaHelper` & `com.shenju.ota.OtaCmdConfig` (preflight & chunk packing)
 * - `com.shenju.ota.utils.BtUtils` (`getUploadContent` `.up` parser)
 * - `libuparser-lib.so` (`SmartLinkCore::CLFSR::crc8_maxim`, `SmartLinkCore::CLFSR::get_crc`)
 *
 * Wire summary (over Bluetooth Classic SPP 0x1101):
 * - Preflight (`0xC0`): `C009` battery/charging, `C013` OTA support (`0x01`/`0x03`),
 *   `C012` dual-bud status (`0x02` = single bud blocked), `C011` work/OTA mode.
 * - OTA control (`55 AA`): `[55, AA, cmd, side, 00, crc8]` for `0x80` Enter, `0x81` Prepare,
 *   `0x84` Verify CRC-16, `0x04` Reboot.
 * - OTA metadata (`55 AA 82`): `[55, AA, 82, side, 08, crc16 LE32, totalLen LE32, crc8]`
 *   where `crc16` is CRC-16/CCITT (init `0xFFFF`, poly `0x1021`) over `[indexPosition..otaPosition)`.
 * - OTA data (`55 AA 83`): `[55, AA, 83, (len+8) LE16, offset LE32, len LE32, data..., crc8]`
 *   sent in 512-byte chunks across `[firmwarePosition..otaPosition)`, followed LAST by the
 *   partition index table at `indexPosition`.
 *
 * IMPORTANT: Unlike TigerBuilder / Airoha TWS FOTA (which relays to the partner bud in a single
 * transaction), StarFun flashes Huilian buds sequentially (Left `0x11`, then Right `0x22`,
 * unless firmware reports dual-sync `0x33`). After the first bud finishes and reboots, reconnect
 * and run the same `.up` image to update the second bud.
 */

import {
  FlashError,
  hexAddress,
  hexStatus,
  refusal,
  refusalError,
  sayWith,
  whyOf,
  type Refusal,
} from "./flashText";
import type { InstallResult } from "./fota";
import { say, type Said } from "./say";
import type { MessageKey } from "../i18n/en";
import type { TextParams } from "../i18n/format";
import {
  crc16Ccitt,
  crc8Maxim,
  type HuilianClient,
  type HuilianDeviceInfo,
  normalizeHuilianProductMode,
} from "./huilian";
import {
  partialDumps,
  resumableRead,
  type PartialDumpDiscardReason,
  type PartialDumpStore,
  type ResumeEvent,
} from "./partialDump";

export const HUILIAN_OTA_HEADER_0 = 0x55;
export const HUILIAN_OTA_HEADER_1 = 0xaa;

export const HUILIAN_OTA_CMD = {
  REBOOT: 0x04,
  ENTER: 0x80,
  PREPARE: 0x81,
  METADATA: 0x82,
  DATA: 0x83,
  VERIFY: 0x84,
} as const;

export const HUILIAN_OTA_SIDE = {
  LEFT: 0x11,
  RIGHT: 0x22,
  BOTH: 0x33,
} as const;

export type HuilianOtaSide =
  | typeof HUILIAN_OTA_SIDE.LEFT
  | typeof HUILIAN_OTA_SIDE.RIGHT
  | typeof HUILIAN_OTA_SIDE.BOTH
  | number;

export const HUILIAN_UP_MAGIC = "CONFIG";
export const HUILIAN_UP_HEADER_LENGTH = 256;
export const HUILIAN_OTA_CHUNK_SIZE = 512;
export const HUILIAN_OTA_MAX_RETRIES = 6;
export const HUILIAN_OTA_TIMEOUT_MS = 6000;
/** StarFun `BtOtaHelper.java:146` requires >= 50% on both earbuds before OTA. */
export const HUILIAN_MIN_BATTERY_PERCENT = 50;
/**
 * Enough to finish an update that was cut off. Charging means the case, and that is the one place
 * a half-written earbud must not go.
 */
export const HUILIAN_FINISH_BATTERY_PERCENT = 20;
export const HUILIAN_MAX_UP_FILE_BYTES = 16 * 1024 * 1024;
export const HUILIAN_INDEX_START_ADDRESS = 0x3000;
export const HUILIAN_INDEX_READ_LENGTH = 200;
export const HUILIAN_FLASH_READ_CHUNK_SIZE = 100;
export const HUILIAN_SECTOR_SIZE = 0x1000;
/**
 * The updater erases from 0x4000 to 0x3000 plus the announced length, and does not check it.
 * Below this the end lies before the start, and then it erases the whole chip.
 */
export const HUILIAN_MIN_OTA_REGION_BYTES = 0xd000;
export const HUILIAN_SUPPORTED_CHIP_ID = "SL6801";

const HUILIAN_IMMUTABLE_PARTITIONS = new Set(["FIRM", "OTAP", "PSMP"]);

/**
 * Exact SHA-256 of the official StarFun A10 stock `_RYEQ` release where StarFun's
 * factory hotfix left `FIRM`/`CONFIG@0x14` CRC drift while `HLKJ`, `FIRM 48B`,
 * `OTAP 48B`, `SENC`, `TONE`, `EQ2P`, and `OTAP` CRCs remain 100% valid.
 * Any other file with a single flipped bit will fail strict CRC verification.
 */
export const KNOWN_STARFUN_FIRM_CRC_DRIFT_SHA256 = new Set([
  "b088c716b8485a848de42c050c69b303d394948dc0bc5ce08f795314c63a57ca",
]);

export interface HuilianUpPartition {
  tag: string;
  offset: number;
  length: number;
  crc: number;
  /** Computed CRC-16/CCITT for in-file partitions (`null` for external NV regions like `PSMP`). */
  calcCrc?: number | null;
  /** `true` if computed CRC matches stored `crc`, `null` for external NV regions past EOF. */
  crcValid?: boolean | null;
}

export interface HuilianUpContainerIntegrity {
  configTrailerValid: boolean;
  configBodyLengthValid: boolean;
  configBodyCrcValid: boolean;
  hlkjHeaderCrcValid: boolean;
  hlkjBootCrcValid: boolean;
  firmBoot4kCrcValid: boolean;
  otapBoot4kCrcValid: boolean;
  allPartitionCrcsValid: boolean;
  /** True only for the verified StarFun factory stock A10 `_RYEQ` FIRM CRC quirk. */
  firmCrcDrift: boolean;
  failedPartitions: string[];
  ok: boolean;
}

export interface HuilianUpPackageInfo {
  magic: string;
  /** Chip identifier from `CONFIG[0x16..0x30]` (e.g. `"SL6801"`). */
  chipId: string;
  /** Target product mode extracted from `FIRM` string table (`"product_mode\\0..."`), e.g. `"H2S Ultra"`. */
  productMode: string | null;
  fileSize: number;
  version: string;
  indexPosition: number;
  indexLength: number;
  partitionCount: number;
  partitions: HuilianUpPartition[];
  firmwarePosition: number;
  firmwareLength: number;
  otaPosition: number;
  /** Fixed `PSMP` NV partition offset (`0x1FC000` on 2 MB flash, `0x0FC000` on 1 MB flash), or `null` if absent. */
  psmpPosition: number | null;
  /** Flash density derived from `OTAP` offset (`>= 0x100000` => 2 MB, else 1 MB). */
  flashSizeMb: 1 | 2;
  /** Full container CRC audit (`CONFIG`, `HLKJ` header/boot, per-partition CRCs, `FIRM`/`OTAP` 48B bootstrap). */
  integrity: HuilianUpContainerIntegrity;
  /** Length of `[indexPosition .. otaPosition)` covered by CRC-16/CCITT in `55AA82`. */
  transferRegionLength: number;
  /** Length of `[firmwarePosition .. otaPosition)` transferred in 512-byte chunks before the index table. */
  dataRegionLength: number;
  /** Total `55AA83` frames: ceil(dataRegionLength / 512) + 1 trailing index table frame. */
  chunkCount: number;
  /** CRC-16/CCITT (init 0xFFFF, poly 0x1021) over `[indexPosition .. otaPosition)`. */
  crc16Ccitt: number;
  /** Full-file lowercase hex SHA-256 digest. */
  sha256: string;
  /** Partition index table bytes (`(partitionCount + 1) * 16` bytes), written LAST. */
  indexBytes: Uint8Array;
  /** Firmware payload region (`[firmwarePosition .. otaPosition)`). */
  dataRegionBytes: Uint8Array;
  /** Full indexed region (`[indexPosition .. otaPosition)`). */
  withIndexBytes: Uint8Array;
  /** Complete `.up` container bytes (used when preserving live `EQ2P` before flashing). */
  rawBytes: Uint8Array;
}

export interface HuilianParseOptions {
  /** Reject even the known StarFun factory stock A10 `_RYEQ` FIRM CRC drift. */
  strictCrc?: boolean;
  /** Allow `FIRM` & outer `CONFIG@0x14` CRC drift for inspection tools. */
  allowStockFirmCrcDrift?: boolean;
}

export interface HuilianLivePartitionTable {
  indexPosition: number;
  partitionCount: number;
  version: string;
  partitions: HuilianUpPartition[];
  firm: HuilianUpPartition | null;
  tone: HuilianUpPartition | null;
  eq2p: HuilianUpPartition | null;
  otap: HuilianUpPartition | null;
  psmp: HuilianUpPartition | null;
  flashSizeMb: 1 | 2 | null;
  rawIndexBytes: Uint8Array;
}

export interface HuilianFlashReadProgress {
  bytesRead: number;
  bytesTotal: number;
  percent: number;
  etaSeconds: number | null;
}

export interface HuilianSafetyGateInput {
  pkg: HuilianUpPackageInfo;
  livePartitionTable: HuilianLivePartitionTable | null;
  deviceProductModel: string | null | undefined;
  deviceChipModel: string | null | undefined;
  deviceFirmwareVersion: string | null | undefined;
  /** When true, allows Demo Mode's synthetic `377H3` chip model to pass chip lock for simulated demo flashes. */
  isDemo?: boolean;
}

/** The outcome of one check: `message` for the log, `text` for the screen. */
export interface HuilianGate extends Said {
  ok: boolean;
}

export interface HuilianSafetyGateResult {
  ok: boolean;
  /** Every check that failed, in the order an owner should hear about them. */
  refusals: Refusal[];
  gates: {
    partitionLock: HuilianGate;
    productMode: HuilianGate;
    chipLock: HuilianGate;
    crcIntegrity: HuilianGate;
    versionDate: HuilianGate;
  };
  partitionLockOk: boolean;
  partitionLockDetail: string;
  productModeOk: boolean;
  productModeDetail: string;
  chipLockOk: boolean;
  chipLockDetail: string;
  versionDateOk: boolean;
  versionDateDetail: string;
  crcIntegrityOk: boolean;
  crcIntegrityDetail: string;
}

export interface HuilianOtaChunk {
  index: number;
  offset: number;
  length: number;
  isIndexChunk: boolean;
  frame: Uint8Array;
}

export interface HuilianOtaResponse {
  cmd: number;
  side: number;
  payloadLength: number;
  status: number;
  payload: Uint8Array;
  /** Echoed offset (u32 LE) when `cmd === 0x83` and payload length >= 9. */
  echoedOffset?: number;
  /** Echoed data length (u32 LE) when `cmd === 0x83` and payload length >= 9. */
  echoedLength?: number;
  /** `true` if trailing CRC-8 matched, `false` if mismatched, `null` if omitted by device. */
  crcValid: boolean | null;
  raw: Uint8Array;
}

export interface HuilianOtaPreflightResult {
  ok: boolean;
  /** Everything that keeps the update from starting, in the order an owner should fix it. */
  refusals: Refusal[];
  minBatteryPercent: number;
  leftConnected: boolean;
  rightConnected: boolean;
  leftBattery: number | null;
  rightBattery: number | null;
  caseBattery: number | null;
  leftCharging: boolean;
  rightCharging: boolean;
  otaSupported: boolean | null;
  otaSupportRaw: number | null;
  inOtaMode: boolean | null;
  dualStatusRaw: number | null;
  singleBudOnly: boolean;
  versionMismatch: boolean;
}

export type HuilianOtaStage =
  | "preflight"
  | "enter-ota"
  | "prepare"
  | "metadata"
  | "transfer"
  | "verify"
  | "reboot"
  | "complete";

export interface HuilianOtaProgress {
  stage: HuilianOtaStage;
  percent: number;
  /** English, for the log. The screen shows `text`: spread `say(...)` to fill both. */
  message: string;
  text?: Said["text"];
  activeSide?: number;
  /** Which earbud this pass is about, to name it on the screen: `flash.earbud.*`. */
  earbud?: HuilianEarbud;
  /** English, for the log. */
  sideLabel?: string;
  chunksSent?: number;
  chunksTotal?: number;
  bytesSent?: number;
  bytesTotal?: number;
}

export interface HuilianOtaOptions {
  signal?: AbortSignal;
  minBatteryPercent?: number;
  timeoutMs?: number;
  maxRetries?: number;
  /** Skip `55AA04` reboot at the end (for diagnostics/tests only; defaults to false). */
  skipReboot?: boolean;
  /** Pre-read live partition table (from `readHuilianLivePartitionTable`). */
  livePartitionTable?: HuilianLivePartitionTable | null;
  /** Enforce live `OTAP`/`PSMP` partition lock via `C0 83` before entering OTA mode. */
  enforceLivePartitionLock?: boolean;
  /** When provided, enforces strict `product_mode` + `SL6801` + `isVersionDateOk` gates inside `flashHuilianOta`. */
  expectedProductModel?: string | null;
  expectedChipModel?: string | null;
  expectedDeviceVersion?: string | null;
  isDemo?: boolean;
  /** Preserve the connected earbuds' live `EQ2P` partition via `C0 83` before flashing. */
  preserveLiveEq2p?: boolean;
  /** What earlier tries left behind, where the caller knows it. Left out, only `C0 11` counts. */
  before?: HuilianBefore;
  /** The earbud took the start command and said which one it is. `inOtaMode`: `C0 11` before that. */
  onAnswer?: (earbud: HuilianEarbud, inOtaMode: boolean | null) => void;
  /**
   * The EQ calibration read from this earbud before, for one that no longer gives it away.
   * `finishes`: it is the one that was cut off, not one that only cannot be read right now.
   */
  savedEq2p?: (earbud: HuilianEarbud, finishes: boolean) => Uint8Array | null;
  /** The EQ calibration that goes onto the earbud, right before its own is erased. */
  onEq2p?: (eq2p: Uint8Array, earbud: HuilianEarbud) => void;
  onProgress?: (progress: HuilianOtaProgress) => void;
}

export interface HuilianOtaResult {
  activeSide: number;
  /** Which earbud was updated, to name it on the screen: `flash.earbud.*`. */
  earbud: HuilianEarbud;
  /** English, for the log. */
  sideLabel: string;
  version: string;
  chunksSent: number;
  bytesTransferred: number;
  crc16Ccitt: number;
  /**
   * How the restart ended. `link-closed`: the earbud left right after the restart command,
   * without confirming it. The update on it passed its check, but nobody saw it start.
   */
  restart: InstallResult["outcome"] | "skipped";
  needsSecondBudPass: boolean;
  eq2pPreserved: boolean;
  /** Why the EQ calibration was not kept although that was asked for, or `null`. */
  eqNotKept: Refusal | null;
}

/** `connected`: the earbud did not say which side it is. */
export type HuilianEarbud = "left" | "right" | "both" | "connected";

export interface HuilianBefore {
  /**
   * Left half-written by an earlier update. The one that answers can be the other one, and then
   * it says nothing about it.
   */
  halfWritten: HuilianEarbud | null;
  /** That is certain to be about these earbuds. Otherwise it only keeps them out of the case. */
  sure: boolean;
  /**
   * Told to wait for an update by a try that wrote nothing after that. `C0 11` then says the
   * same as for an earbud that is half-written.
   */
  onlyAsked: HuilianEarbud | null;
}

const NOTHING_BEFORE: HuilianBefore = { halfWritten: null, sure: false, onlyAsked: null };

/** Left and right are two earbuds. Every other name can stand for either of them. */
const canBeSame = (a: HuilianEarbud, b: HuilianEarbud) =>
  a === b || ![a, b].every((e) => e === "left" || e === "right");

/**
 * The earbud waits for the rest of an update, and not because an earlier try told it to.
 * `earbud`: left out until it has said which one it is.
 */
export const huilianWaits = (
  { onlyAsked }: HuilianBefore,
  inOtaMode: boolean | null,
  earbud: HuilianEarbud = "connected",
): boolean => inOtaMode === true && !(onlyAsked && canBeSame(onlyAsked, earbud));

/**
 * Whether an update finishes the one that was cut off, so that it may start from
 * `HUILIAN_FINISH_BATTERY_PERCENT`. Without `earbud`: whether it can be that one.
 */
export function huilianFinishes(
  before: HuilianBefore,
  inOtaMode: boolean | null,
  earbud?: HuilianEarbud,
): boolean {
  if (huilianWaits(before, inOtaMode, earbud)) return true;
  const { halfWritten, sure } = before;
  if (!halfWritten || !sure) return false;
  if (halfWritten === "both") return true;
  // Where a side is missing, only an earbud that says it is not waiting is known to be the other one.
  if (halfWritten === "connected" || earbud === "connected") return inOtaMode !== false;
  return !earbud || halfWritten === earbud;
}

function huilianEarbud(side: number): HuilianEarbud {
  if (side === HUILIAN_OTA_SIDE.LEFT) return "left";
  if (side === HUILIAN_OTA_SIDE.RIGHT) return "right";
  if (side === HUILIAN_OTA_SIDE.BOTH) return "both";
  return "connected";
}

/** What a pass is about: the raw side for the wire, a name for the screen and the log. */
const passOf = (activeSide: number, earbud: HuilianEarbud) => ({
  activeSide,
  earbud,
  sideLabel: say(`flash.earbud.${earbud}`).message,
});

function bytesToHexLower(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}

function decodeAsciiTag(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === 0) break;
    if (b < 0x20 || b > 0x7e) return "";
    out += String.fromCharCode(b);
  }
  return out;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy.buffer);
  return bytesToHexLower(new Uint8Array(digest));
}

function alignUp(value: number, alignment = HUILIAN_SECTOR_SIZE): number {
  const rem = value % alignment;
  return rem === 0 ? value : value + (alignment - rem);
}

/**
 * Exact StarFun `BtOtaHelper.isVersionDateOk()` floor check (`BtOtaHelper.java:180-194`):
 * - Extracts the leading 6-digit `YYMMDD` date code from firmware version
 * - Requires `> 220411` for `A10` and `> 220408` for all other Huilian models.
 */
export function isHuilianVersionDateOk(
  version: string | null | undefined,
  productModel: string | null | undefined,
): boolean {
  const ver = (version ?? "").trim();
  const model = normalizeHuilianProductMode(productModel);
  if (!ver || !model) return false;
  const m = /^(\d{6})/.exec(ver);
  if (!m) return false;
  const dateNum = Number(m[1]);
  if (!Number.isFinite(dateNum)) return false;
  const floor = model === "a10" ? 220411 : 220408;
  return dateNum > floor;
}

/** Extract `"product_mode\\0<value>\\0"` from the `FIRM` partition string table. */
function extractProductModeFromFirm(firmBytes: Uint8Array): string | null {
  const needle = [
    0x70, 0x72, 0x6f, 0x64, 0x75, 0x63, 0x74, 0x5f, 0x6d, 0x6f, 0x64, 0x65,
    0x00,
  ]; // "product_mode\0"
  const limit = firmBytes.length - needle.length;
  for (let i = 0; i <= limit; i++) {
    let matched = true;
    for (let j = 0; j < needle.length; j++) {
      if (firmBytes[i + j] !== needle[j]) {
        matched = false;
        break;
      }
    }
    if (!matched) continue;
    const start = i + needle.length;
    const maxEnd = Math.min(firmBytes.length, start + 35);
    let end = start;
    while (end < maxEnd && firmBytes[end] !== 0) end++;
    if (end > start) {
      const val = decodeAsciiTag(firmBytes.subarray(start, end)).trim();
      if (val) return val;
    }
  }
  return null;
}

const crcMismatch = (stored: number, calculated: number) =>
  `CRC-16 mismatch, stored ${hexAddress(stored)}, calculated ${hexAddress(calculated)}`;

/**
 * Strictly parse and validate a Huilian / StarFun `.up` firmware package.
 * Matches `BtOtaHelper.getUpInfo` + `BtUtils.getUploadContent` + SL6801 `HLKJ`
 * bootloader & `OTAP` verifiers byte-for-byte, validating:
 * - Outer `CONFIG` header magic, `0x55 0xAA` trailer, body length, and CRC-16/CCITT
 * - `chipId` (`CONFIG[0x16..0x30]`) and `productMode` (`FIRM` string table)
 * - `HLKJ` boot header CRC-16 (`body[0..0x5C]`) & bootloader CRC-16
 * - Per-partition CRC-16/CCITT and `FIRM`/`OTAP` 48-byte bootstrap CRC-16
 * - Wire OTA CRC-16/CCITT over `[indexPosition .. otaPosition)`
 */
export async function parseHuilianUpPackage(
  bytes: Uint8Array,
  options: HuilianParseOptions = {},
): Promise<HuilianUpPackageInfo> {
  if (bytes.length < HUILIAN_UP_HEADER_LENGTH + 96) {
    throw new FlashError(
      "flash.hl.notAnUpFile",
      {},
      `${bytes.length} bytes, at least ${HUILIAN_UP_HEADER_LENGTH + 96} expected`,
    );
  }
  if (bytes.length > HUILIAN_MAX_UP_FILE_BYTES) {
    throw new FlashError("flash.hl.notAnUpFile", {}, `${bytes.length} bytes, more than 16 MB`);
  }

  const magic = decodeAsciiTag(bytes.subarray(0, 6));
  if (magic.toUpperCase() !== HUILIAN_UP_MAGIC) {
    throw new FlashError("flash.hl.notAnUpFile", {}, `starts with "${magic}", not "CONFIG"`);
  }

  const hdrDv = new DataView(bytes.buffer, bytes.byteOffset, HUILIAN_UP_HEADER_LENGTH);
  const configTrailerValid = bytes[0xfe] === 0x55 && bytes[0xff] === 0xaa;
  if (!configTrailerValid) {
    throw new FlashError(
      "flash.file.damaged",
      {},
      "CONFIG header trailer at 0xFE is not 55 AA",
    );
  }

  const body = bytes.subarray(HUILIAN_UP_HEADER_LENGTH);
  const bodyDv = new DataView(body.buffer, body.byteOffset, body.byteLength);

  const hdrBodyLength = hdrDv.getUint32(0x10, true);
  const configBodyLengthValid = hdrBodyLength === body.length;
  if (!configBodyLengthValid) {
    throw new FlashError(
      "flash.file.damaged",
      {},
      `${body.length} bytes after the header, which announces ${hdrBodyLength}`,
    );
  }

  const chipId = decodeAsciiTag(bytes.subarray(0x16, 0x30)).trim();

  // Verify HLKJ boot header & bootloader CRCs (checked on-chip by SL6801 ROM)
  const hlkjMagic = decodeAsciiTag(body.subarray(0, 4));
  if (hlkjMagic !== "HLKJ") {
    throw new FlashError(
      "flash.file.damaged",
      {},
      `boot header starts with "${hlkjMagic}", not "HLKJ"`,
    );
  }
  const bootOff = bodyDv.getUint32(0x0c, true);
  const bootLen = bodyDv.getUint32(0x10, true);
  const bootCrcStored = bodyDv.getUint32(0x14, true);
  const hlkjCrcStored = bodyDv.getUint32(0x5c, true);
  const hlkjHeaderCrcValid = crc16Ccitt(0xffff, body.subarray(0, 0x5c)) === hlkjCrcStored;
  if (!hlkjHeaderCrcValid) {
    throw new FlashError("flash.file.damaged", {}, "HLKJ boot header CRC-16 mismatch");
  }
  const hlkjBootCrcValid =
    bootLen > 0 &&
    bootOff + bootLen <= body.length &&
    crc16Ccitt(0xffff, body.subarray(bootOff, bootOff + bootLen)) === bootCrcStored;
  if (!hlkjBootCrcValid) {
    throw new FlashError("flash.file.damaged", {}, "HLKJ bootloader CRC-16 mismatch");
  }

  // BtUtils.getUploadContent: body[32..36] (u32 LE) = indexPosition
  const indexPosition = bodyDv.getUint32(32, true);
  if (indexPosition < 96 || indexPosition + 16 > body.length) {
    throw new FlashError(
      "flash.file.damaged",
      {},
      `partition index at ${hexAddress(indexPosition)}, past the end at ${hexAddress(body.length)}`,
    );
  }

  const partitionCount = bodyDv.getUint32(indexPosition, true);
  if (partitionCount < 2 || partitionCount > 64) {
    throw new FlashError("flash.file.damaged", {}, `partition count ${partitionCount}`);
  }

  const indexLength = (partitionCount + 1) * 16;
  if (indexPosition + indexLength > body.length) {
    throw new FlashError(
      "flash.file.damaged",
      {},
      `partition index of ${indexLength} bytes at ${hexAddress(indexPosition)} runs past the end`,
    );
  }

  const versionNum = bodyDv.getUint32(indexPosition + 4, true);
  const version = String(versionNum);

  const partitions: HuilianUpPartition[] = [];
  let firmPart: HuilianUpPartition | null = null;
  let otapPart: HuilianUpPartition | null = null;
  let psmpPart: HuilianUpPartition | null = null;

  for (let i = 1; i <= partitionCount; i++) {
    const entryOff = indexPosition + i * 16;
    const tag = decodeAsciiTag(body.subarray(entryOff, entryOff + 4));
    if (!tag) {
      throw new FlashError("flash.file.damaged", {}, `partition ${i} has no readable name`);
    }
    const offset = bodyDv.getUint32(entryOff + 4, true);
    const length = bodyDv.getUint32(entryOff + 8, true);
    const crc = bodyDv.getUint32(entryOff + 12, true);
    let calcCrc: number | null = null;
    let crcValid: boolean | null = null;
    if (length > 0 && offset + length <= body.length) {
      calcCrc = crc16Ccitt(0xffff, body.subarray(offset, offset + length));
      crcValid = calcCrc === (crc & 0xffff);
    }
    const part: HuilianUpPartition = { tag, offset, length, crc, calcCrc, crcValid };
    partitions.push(part);
    if (tag === "FIRM") firmPart = part;
    if (tag === "OTAP") otapPart = part;
    if (tag === "PSMP") psmpPart = part;
  }

  if (!firmPart) {
    throw new FlashError("flash.file.damaged", {}, "no FIRM partition");
  }
  if (!otapPart) {
    throw new FlashError("flash.file.damaged", {}, "no OTAP partition");
  }

  const firmwarePosition = firmPart.offset;
  const firmwareLength = firmPart.length;
  const otaPosition = otapPart.offset;
  const psmpPosition = psmpPart ? psmpPart.offset : null;
  const flashSizeMb: 1 | 2 = otaPosition >= 0x100000 ? 2 : 1;

  if (firmwareLength <= 0) {
    throw new FlashError("flash.file.damaged", {}, "FIRM partition is empty");
  }
  if (firmwarePosition < indexPosition + indexLength) {
    throw new FlashError(
      "flash.file.damaged",
      {},
      `FIRM at ${hexAddress(firmwarePosition)} overlaps the partition index`,
    );
  }
  if (otaPosition <= firmwarePosition || otaPosition > body.length) {
    throw new FlashError(
      "flash.file.damaged",
      {},
      `OTAP at ${hexAddress(otaPosition)} does not fit after FIRM at ${hexAddress(firmwarePosition)}`,
    );
  }
  if (firmwarePosition + firmwareLength > otaPosition) {
    throw new FlashError(
      "flash.file.damaged",
      {},
      `FIRM of ${firmwareLength} bytes runs past OTAP at ${hexAddress(otaPosition)}`,
    );
  }

  // Verify FIRM & OTAP 48-byte bootstrap CRCs (checked by HLKJ bootloader on boot)
  const check48bBootCrc = (part: HuilianUpPartition, label: string): boolean => {
    if (part.length < 0x34 || part.offset + part.length > body.length) {
      throw new FlashError(
        "flash.file.damaged",
        {},
        `${label} is too small for its 48-byte bootstrap header`,
      );
    }
    const boot4kLen = bodyDv.getUint32(part.offset + 0x18, true);
    const boot4kCrcStored = bodyDv.getUint32(part.offset + 0x1c, true);
    if (boot4kLen <= 0 || 0x30 + boot4kLen > part.length) {
      throw new FlashError(
        "flash.file.damaged",
        {},
        `${label} 48-byte bootstrap length ${hexAddress(boot4kLen)} is out of bounds`,
      );
    }
    const calc = crc16Ccitt(
      0xffff,
      body.subarray(part.offset + 0x30, part.offset + 0x30 + boot4kLen),
    );
    if (calc !== (boot4kCrcStored & 0xffff)) {
      throw new FlashError(
        "flash.file.damaged",
        {},
        `${label} 48-byte bootstrap ${crcMismatch(boot4kCrcStored, calc)}`,
      );
    }
    return true;
  };

  const firmBoot4kCrcValid = check48bBootCrc(firmPart, "FIRM");
  const otapBoot4kCrcValid =
    otapPart.offset + otapPart.length <= body.length
      ? check48bBootCrc(otapPart, "OTAP")
      : true;

  const sha256 = await sha256Hex(bytes);
  const allowKnownDrift =
    !options.strictCrc &&
    (Boolean(options.allowStockFirmCrcDrift) ||
      KNOWN_STARFUN_FIRM_CRC_DRIFT_SHA256.has(sha256));

  const hdrBodyCrcStored = hdrDv.getUint16(0x14, true);
  const hdrBodyCrcCalc = crc16Ccitt(0xffff, body);
  const configBodyCrcValid = hdrBodyCrcStored === hdrBodyCrcCalc;

  const failedPartitions = partitions
    .filter((p) => p.crcValid === false)
    .map((p) => p.tag);
  const allPartitionCrcsValid = failedPartitions.length === 0;
  const nonFirmFailed = failedPartitions.filter((t) => t !== "FIRM");
  const firmCrcDrift =
    nonFirmFailed.length === 0 &&
    (!configBodyCrcValid || failedPartitions.includes("FIRM"));

  if (nonFirmFailed.length > 0) {
    throw new FlashError(
      "flash.file.damaged",
      {},
      `CRC-16 mismatch on ${nonFirmFailed.join(", ")}`,
    );
  }
  if (!allPartitionCrcsValid && !allowKnownDrift) {
    throw new FlashError(
      "flash.file.damaged",
      {},
      `FIRM ${crcMismatch(firmPart.crc, firmPart.calcCrc ?? 0)}`,
    );
  }
  if (!configBodyCrcValid && !allowKnownDrift) {
    throw new FlashError(
      "flash.file.damaged",
      {},
      `CONFIG ${crcMismatch(hdrBodyCrcStored, hdrBodyCrcCalc)}`,
    );
  }

  const productMode = extractProductModeFromFirm(
    body.subarray(firmwarePosition, firmwarePosition + firmwareLength),
  );

  const indexBytes = body.slice(indexPosition, indexPosition + indexLength);
  const withIndexBytes = body.slice(indexPosition, otaPosition);
  const dataRegionBytes = body.slice(firmwarePosition, otaPosition);

  // Exact match to StarFun BtOtaHelper / SettingMoreActivity:
  // CRC-16/CCITT (poly 0x1021, init 0xFFFF) streamed over upPartByteArrayWithIndex.
  const crc16 = crc16Ccitt(0xffff, withIndexBytes);
  const chunkCount =
    Math.ceil(dataRegionBytes.length / HUILIAN_OTA_CHUNK_SIZE) + 1;

  const integrity: HuilianUpContainerIntegrity = {
    configTrailerValid,
    configBodyLengthValid,
    configBodyCrcValid,
    hlkjHeaderCrcValid,
    hlkjBootCrcValid,
    firmBoot4kCrcValid,
    otapBoot4kCrcValid,
    allPartitionCrcsValid,
    firmCrcDrift,
    failedPartitions,
    ok:
      configTrailerValid &&
      configBodyLengthValid &&
      hlkjHeaderCrcValid &&
      hlkjBootCrcValid &&
      firmBoot4kCrcValid &&
      otapBoot4kCrcValid &&
      nonFirmFailed.length === 0 &&
      (configBodyCrcValid && allPartitionCrcsValid ? true : allowKnownDrift),
  };

  return {
    magic: magic.toUpperCase(),
    chipId,
    productMode,
    fileSize: bytes.length,
    version,
    indexPosition,
    indexLength,
    partitionCount,
    partitions,
    firmwarePosition,
    firmwareLength,
    otaPosition,
    psmpPosition,
    flashSizeMb,
    integrity,
    transferRegionLength: withIndexBytes.length,
    dataRegionLength: dataRegionBytes.length,
    chunkCount,
    crc16Ccitt: crc16,
    sha256,
    indexBytes,
    dataRegionBytes,
    withIndexBytes,
    rawBytes: bytes.slice(),
  };
}

/**
 * Build StarFun's exact 20-byte `C0 83` read-only SPI flash read command
 * (`CMDConfig.getReadFlashCmdArray(addr, len)` / `OtaCmdConfig.java:56`).
 */
export function buildHuilianReadFlashFrame(
  addr: number,
  length: number,
): Uint8Array {
  const frame = new Uint8Array(20);
  const dv = new DataView(frame.buffer);
  frame[0] = 0xc0;
  frame[1] = 0x83;
  dv.setUint32(2, addr >>> 0, true);
  dv.setUint32(6, length >>> 0, true);
  return frame;
}

/**
 * Read a contiguous SPI flash range from connected Huilian earbuds via StarFun's
 * read-only `C0 83` command (`[C0, 83, addr LE32, len LE32, 10 zero bytes]`).
 */
export interface HuilianFlashReadOptions {
  chunkSize?: number;
  timeoutMs?: number;
  /** Extra attempts per chunk before the read fails (default 4). */
  maxRetries?: number;
  signal?: AbortSignal;
  onProgress?: (p: HuilianFlashReadProgress) => void;
}

export async function readHuilianFlashRange(
  client: HuilianClient,
  addr: number,
  length: number,
  opts: HuilianFlashReadOptions = {},
): Promise<Uint8Array> {
  if (length <= 0) return new Uint8Array(0);
  const out = new Uint8Array(length);
  await readHuilianFlashInto(client, addr, length, out, 0, opts);
  return out;
}

/**
 * Same as `readHuilianFlashRange`, but writes into `into` at `offset` and reports each
 * completed chunk through `onChunk(bytesDone)`, so a caller keeps what was read before a
 * disconnect.
 */
export async function readHuilianFlashInto(
  client: HuilianClient,
  addr: number,
  length: number,
  into: Uint8Array,
  offset: number,
  opts: HuilianFlashReadOptions & { onChunk?: (bytesDone: number) => void } = {},
): Promise<void> {
  if (length <= 0) return;
  if (offset < 0 || offset + length > into.length) {
    throw new RangeError("Huilian flash read target is too small.");
  }
  const chunkSize = Math.max(
    1,
    Math.min(200, opts.chunkSize ?? HUILIAN_FLASH_READ_CHUNK_SIZE),
  );
  const timeoutMs = opts.timeoutMs ?? 2500;
  const maxRetries = opts.maxRetries ?? 4;
  const startedAt = Date.now();
  const checkCancelled = () => {
    if (opts.signal?.aborted) throw new FlashError("flash.read.cancelled");
  };

  let done = 0;
  while (done < length) {
    checkCancelled();
    const reqAddr = (addr + done) >>> 0;
    const reqLen = Math.min(chunkSize, length - done);
    const frame = buildHuilianReadFlashFrame(reqAddr, reqLen);

    const badReply = (detail: string) =>
      new FlashError("flash.read.badReply", {}, `C0 83 at ${hexAddress(reqAddr)}: ${detail}`);

    let lastErr = badReply("no attempt made");
    let payload: Uint8Array | null = null;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      checkCancelled();
      try {
        const resp = await client.sendCommand(frame, timeoutMs);
        if (resp.length < 10 + reqLen || resp[0] !== 0xc0 || resp[1] !== 0x83) {
          throw badReply(`unexpected reply of ${resp.length} bytes`);
        }
        const rdv = new DataView(resp.buffer, resp.byteOffset, resp.byteLength);
        const echoedAddr = rdv.getUint32(2, true);
        const echoedLen = rdv.getUint32(6, true);
        if (echoedAddr !== reqAddr || echoedLen !== reqLen) {
          throw badReply(
            `asked for ${reqLen} bytes, got ${echoedLen} from ${hexAddress(echoedAddr)}`,
          );
        }
        payload = resp.subarray(10, 10 + reqLen);
        break;
      } catch (e) {
        const linked = client.transport.connected;
        lastErr =
          e instanceof FlashError
            ? e
            : new FlashError(
                linked ? "flash.read.noAnswer" : "flash.read.linkDropped",
                {},
                `C0 83 at ${hexAddress(reqAddr)}: ${whyOf(e)}`,
              );
        if (opts.signal?.aborted) checkCancelled();
        if (!linked) throw lastErr;
      }
    }
    if (!payload) throw lastErr;

    into.set(payload, offset + done);
    done += reqLen;
    opts.onChunk?.(done);

    if (opts.onProgress) {
      const elapsedSec = Math.max(0.05, (Date.now() - startedAt) / 1000);
      const rate = done / elapsedSec;
      const eta = rate > 0 ? Math.ceil((length - done) / rate) : null;
      opts.onProgress({
        bytesRead: done,
        bytesTotal: length,
        percent: Math.min(100, Math.round((done / length) * 100)),
        etaSeconds: eta,
      });
    }
  }
}

/** Parse a raw 200-byte Huilian partition index table read from flash `0x3000`. */
export function parseHuilianPartitionTable(
  bytes: Uint8Array,
  indexPosition = HUILIAN_INDEX_START_ADDRESS,
): HuilianLivePartitionTable {
  const unreadable = (detail: string) => new FlashError("flash.hl.layoutUnreadable", {}, detail);
  if (bytes.length < 32) {
    throw unreadable(`partition table of only ${bytes.length} bytes`);
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const partitionCount = dv.getUint32(0, true);
  if (partitionCount < 2 || partitionCount > 32) {
    throw unreadable(`${partitionCount} partitions at ${hexAddress(indexPosition)}`);
  }
  const indexLength = (partitionCount + 1) * 16;
  if (bytes.length < indexLength) {
    throw unreadable(
      `${bytes.length} bytes read, ${indexLength} needed for ${partitionCount} partitions`,
    );
  }
  const version = String(dv.getUint32(4, true));
  const partitions: HuilianUpPartition[] = [];
  for (let i = 1; i <= partitionCount; i++) {
    const off = i * 16;
    const tag = decodeAsciiTag(bytes.subarray(off, off + 4));
    if (!tag) {
      throw unreadable(`partition ${i} has no readable name`);
    }
    partitions.push({
      tag,
      offset: dv.getUint32(off + 4, true),
      length: dv.getUint32(off + 8, true),
      crc: dv.getUint32(off + 12, true),
    });
  }
  const byTag = (t: string) =>
    partitions.find((p) => p.tag.toUpperCase() === t) ?? null;
  const firm = byTag("FIRM");
  const tone = byTag("TONE");
  const eq2p = byTag("EQ2P");
  const otap = byTag("OTAP");
  const psmp = byTag("PSMP");
  const flashSizeMb: 1 | 2 | null = otap
    ? otap.offset >= 0x100000
      ? 2
      : 1
    : psmp
      ? psmp.offset >= 0x100000
        ? 2
        : 1
      : null;

  return {
    indexPosition,
    partitionCount,
    version,
    partitions,
    firm,
    tone,
    eq2p,
    otap,
    psmp,
    flashSizeMb,
    rawIndexBytes: bytes.slice(0, indexLength),
  };
}

/**
 * Read and parse the live on-chip partition index table via `C0 83` at `0x3000` (200 bytes),
 * matching `SettingMoreActivity.java:1561` (`C08300300000`).
 */
export async function readHuilianLivePartitionTable(
  client: HuilianClient,
  opts: { timeoutMs?: number; maxRetries?: number; signal?: AbortSignal } = {},
): Promise<HuilianLivePartitionTable> {
  const raw = await readHuilianFlashRange(
    client,
    HUILIAN_INDEX_START_ADDRESS,
    HUILIAN_INDEX_READ_LENGTH,
    {
      chunkSize: HUILIAN_INDEX_READ_LENGTH,
      timeoutMs: opts.timeoutMs ?? 2500,
      maxRetries: opts.maxRetries ?? 4,
      signal: opts.signal,
    },
  );
  return parseHuilianPartitionTable(raw, HUILIAN_INDEX_START_ADDRESS);
}

/**
 * Replace a mutable partition (e.g. `EQ2P`) inside a validated `.up` container,
 * relocating only subsequent mutable partitions on 4 KB boundaries while keeping
 * `FIRM`, `OTAP`, and `PSMP` offsets strictly immutable, then recomputing all CRCs.
 */
export async function patchHuilianUpPartition(
  rawBytes: Uint8Array,
  tag: string,
  newData: Uint8Array,
): Promise<HuilianUpPackageInfo> {
  const upperTag = tag.toUpperCase();
  const noFit = (detail: string) => new FlashError("flash.hl.eq.noFit", {}, detail);
  if (HUILIAN_IMMUTABLE_PARTITIONS.has(upperTag)) {
    throw noFit(`${upperTag} must not be replaced`);
  }
  const orig = await parseHuilianUpPackage(rawBytes);
  const targetIdx = orig.partitions.findIndex(
    (p) => p.tag.toUpperCase() === upperTag,
  );
  if (targetIdx === -1) {
    throw noFit(`no ${upperTag} partition in this file`);
  }
  const otap = orig.partitions.find((p) => p.tag === "OTAP");
  if (!otap) {
    throw noFit("no OTAP partition in this file");
  }

  const origBody = rawBytes.subarray(HUILIAN_UP_HEADER_LENGTH);
  const body = new Uint8Array(origBody.length); // zero-filled gap padding
  body.set(origBody.subarray(0, orig.indexPosition), 0);

  // Clone partition descriptors & data slices
  const nextParts = orig.partitions.map((p) => ({
    ...p,
    data:
      p.offset + p.length <= origBody.length
        ? origBody.slice(p.offset, p.offset + p.length)
        : null,
  }));

  const target = nextParts[targetIdx];
  const oldAlloc = alignUp(target.length, HUILIAN_SECTOR_SIZE);
  const newAlloc = alignUp(newData.length, HUILIAN_SECTOR_SIZE);
  const delta = newAlloc - oldAlloc;

  target.data = newData.slice();
  target.length = newData.length;
  target.crc = crc16Ccitt(0xffff, newData);

  if (delta !== 0) {
    for (let i = targetIdx + 1; i < nextParts.length; i++) {
      if (HUILIAN_IMMUTABLE_PARTITIONS.has(nextParts[i].tag.toUpperCase())) {
        break;
      }
      nextParts[i].offset += delta;
    }
  }

  // Write all in-file partitions & verify strict non-overflow before fixed OTAP boundary
  let prevEnd = orig.indexPosition + orig.indexLength;
  for (const p of nextParts) {
    if (!p.data) continue;
    if (p.offset < prevEnd) {
      throw noFit(
        `${p.tag} at ${hexAddress(p.offset)} would overlap the one before it, up to ${hexAddress(prevEnd)}`,
      );
    }
    const endCheck =
      (otap.offset & (HUILIAN_SECTOR_SIZE - 1)) === 0
        ? alignUp(p.offset + p.length, HUILIAN_SECTOR_SIZE)
        : p.offset + p.length;
    if (p.tag !== "OTAP" && endCheck > otap.offset) {
      throw noFit(`${p.tag} would run past OTAP at ${hexAddress(otap.offset)}`);
    }
    if (p.offset + p.length > body.length) {
      throw noFit(`${p.tag} would run past the end of the file`);
    }
    body.set(p.data, p.offset);
    p.crc = crc16Ccitt(0xffff, p.data);
    prevEnd = p.offset + p.length;
  }

  // Rewrite partition index table at indexPosition
  const bdv = new DataView(body.buffer, body.byteOffset, body.byteLength);
  const enc = new TextEncoder();
  body.set(origBody.subarray(orig.indexPosition, orig.indexPosition + 16), orig.indexPosition);
  bdv.setUint32(orig.indexPosition, nextParts.length, true);
  for (let i = 0; i < nextParts.length; i++) {
    const p = nextParts[i];
    const off = orig.indexPosition + (i + 1) * 16;
    body.set(enc.encode(p.tag.slice(0, 4)), off);
    bdv.setUint32(off + 4, p.offset >>> 0, true);
    bdv.setUint32(off + 8, p.length >>> 0, true);
    bdv.setUint32(off + 12, p.crc >>> 0, true);
  }

  // Rebuild 256-byte CONFIG header with fresh body length & CRC-16
  const out = new Uint8Array(HUILIAN_UP_HEADER_LENGTH + body.length);
  out.set(rawBytes.subarray(0, HUILIAN_UP_HEADER_LENGTH), 0);
  out.set(body, HUILIAN_UP_HEADER_LENGTH);
  const hdv = new DataView(out.buffer);
  hdv.setUint32(0x10, body.length >>> 0, true);
  hdv.setUint16(0x14, crc16Ccitt(0xffff, body), true);

  return parseHuilianUpPackage(out);
}

/**
 * Deterministic brick-proof safety gate evaluation for Huilian `.up` flashing:
 * 1. Live on-chip partition lock (`live.OTAP.offset === pkg.otaPosition` & `live.PSMP.offset === pkg.psmpPosition`)
 * 2. Strict `product_mode` (`H2S Ultra`, `H2SPro`, `A10`, `A8`, `A6 Pro`) + `SL6801` chip lock
 * 3. Full container CRC integrity + StarFun `isVersionDateOk()` floor
 */
export function checkHuilianSafetyGates(
  input: HuilianSafetyGateInput,
): HuilianSafetyGateResult {
  const {
    pkg,
    livePartitionTable,
    deviceProductModel,
    deviceChipModel,
    deviceFirmwareVersion,
    isDemo = false,
  } = input;

  // Gate 1: Live on-chip partition lock (blocks 2 MB 0x1D2000 <-> 1 MB 0x0D2000 cross-flashes)
  const partitionLock = checkPartitionLock(pkg, livePartitionTable);

  // Gate 2a: Strict product_mode lock
  const pkgMode = pkg.productMode?.trim() || "";
  const devMode = deviceProductModel?.trim() || "";
  const productMode = checkProductMode(pkgMode, devMode);

  // Gate 2b: SL6801 chip lock
  const chipLock = checkChipLock(pkg, (deviceChipModel ?? "").trim(), isDemo);

  // Gate 3a: Full container CRC integrity
  const crcIntegrity = pkg.integrity.ok
    ? passed(
        "flash.hl.file.ok",
        {},
        pkg.integrity.firmCrcDrift
          ? "HLKJ, FIRM 48B, OTAP and partition CRCs, with the known A10 stock header"
          : "CONFIG, HLKJ, FIRM 48B and all partition CRCs",
      )
    : failed(
        "flash.file.damaged",
        {},
        `CRC of ${pkg.integrity.failedPartitions.join(", ") || "the header"}`,
      );

  // Gate 3b: StarFun isVersionDateOk() floor
  const floor =
    normalizeHuilianProductMode(deviceProductModel) === "a10" ? "> 220411" : "> 220408";
  const version = deviceFirmwareVersion?.trim() ?? "";
  const versionDate = isHuilianVersionDateOk(deviceFirmwareVersion, deviceProductModel)
    ? passed("flash.hl.version.ok", { version }, floor)
    : /^\d{6}/.test(version)
      ? failed("flash.hl.version.tooOld", { version }, floor)
      : failed("flash.hl.version.unknown", {}, `"${version}", ${floor}`);

  const refusals = [partitionLock, productMode, chipLock, crcIntegrity, versionDate]
    .filter((gate) => !gate.ok)
    .map(({ message, text }) => ({ reason: message, text }));

  return {
    ok: refusals.length === 0,
    refusals,
    gates: { partitionLock, productMode, chipLock, crcIntegrity, versionDate },
    partitionLockOk: partitionLock.ok,
    partitionLockDetail: partitionLock.message,
    productModeOk: productMode.ok,
    productModeDetail: productMode.message,
    chipLockOk: chipLock.ok,
    chipLockDetail: chipLock.message,
    versionDateOk: versionDate.ok,
    versionDateDetail: versionDate.message,
    crcIntegrityOk: crcIntegrity.ok,
    crcIntegrityDetail: crcIntegrity.message,
  };
}

const passed = (...args: Parameters<typeof gate>) => ({ ...gate(...args), ok: true });
const failed = (...args: Parameters<typeof gate>) => ({ ...gate(...args), ok: false });
const gate = (key: MessageKey, params: TextParams, detail?: string): Said =>
  sayWith(detail, key, params);

const layoutOf = (otap: number, psmp: number | null) =>
  `OTAP ${hexAddress(otap)}${psmp === null ? "" : `, PSMP ${hexAddress(psmp)}`}`;

function checkPartitionLock(
  pkg: HuilianUpPackageInfo,
  live: HuilianLivePartitionTable | null,
): HuilianGate {
  if (!live) return failed("flash.hl.layoutUnreadable", {}, "no partition table");
  if (!live.otap) return failed("flash.hl.layoutUnreadable", {}, "partition table without OTAP");

  const livePsmp = live.psmp?.offset ?? null;
  const inEarbuds = layoutOf(live.otap.offset, livePsmp);
  if (live.otap.offset !== pkg.otaPosition || livePsmp !== pkg.psmpPosition) {
    const inFile = layoutOf(pkg.otaPosition, pkg.psmpPosition);
    return failed("flash.hl.layout.other", {}, `earbuds: ${inEarbuds}; file: ${inFile}`);
  }
  const outside = outsideUpdaterRegion(pkg, live.otap.offset);
  if (outside) return failed("flash.hl.layout.other", {}, outside);
  return passed("flash.hl.layout.ok", {}, `${pkg.flashSizeMb} MB, ${inEarbuds}`);
}

/**
 * What the update would erase and write has to start at the partition index and end before the
 * updater in the earbud (`otap`). Returns what is wrong with that, or null.
 */
function outsideUpdaterRegion(pkg: HuilianUpPackageInfo, otap: number): string | null {
  const { indexPosition: start, transferRegionLength: length } = pkg;
  const fits =
    start === HUILIAN_INDEX_START_ADDRESS &&
    length >= HUILIAN_MIN_OTA_REGION_BYTES &&
    start + length <= otap;
  return fits
    ? null
    : `${length} bytes from ${hexAddress(start)}, OTAP at ${hexAddress(otap)}`;
}

function checkProductMode(pkgMode: string, devMode: string): HuilianGate {
  if (!pkgMode) {
    return devMode
      ? failed("flash.model.fileUnknown", { device: devMode })
      : failed("flash.model.bothUnknown", {});
  }
  if (!devMode) return failed("flash.model.deviceUnknown", { file: pkgMode });
  if (normalizeHuilianProductMode(pkgMode) !== normalizeHuilianProductMode(devMode)) {
    return failed("flash.model.wrong", { file: pkgMode, device: devMode });
  }
  return passed("flash.hl.model.ok", { model: pkgMode });
}

function checkChipLock(pkg: HuilianUpPackageInfo, devChip: string, isDemo: boolean): HuilianGate {
  const chip = HUILIAN_SUPPORTED_CHIP_ID;
  const known = devChip.toUpperCase();
  if (pkg.chipId.trim().toUpperCase() !== chip) {
    return failed("flash.file.wrongChip", {}, `file: ${pkg.chipId || "no chip id"}`);
  }
  if (known === chip) return passed("flash.hl.chip.ok", { chip });
  if (!known) return passed("flash.hl.chip.notReported", { chip });
  if (!isDemo && (/^SL\d+/.test(known) || /\b377H3\b|\bH3\s*PRO\b/.test(known))) {
    return failed("flash.file.wrongChip", {}, `file: ${chip}, earbuds: ${devChip}`);
  }
  // Many earbuds report a product code here instead of a chip. The other checks decide then.
  return passed("flash.hl.chip.other", { chip, earbudChip: devChip });
}

export type HuilianDumpMode = "partition-table" | "tone-eq" | "full-flash";

export interface HuilianFirmwareDumpResult {
  mode: HuilianDumpMode;
  liveTable: HuilianLivePartitionTable;
  bytes: Uint8Array;
  startAddr: number;
  sha256: string;
  suggestedFileName: string;
  /** Percent of the region this dump continued from, or `null` when read from the start. */
  resumedAtPercent: number | null;
  /** Why a partial dump from earlier was thrown away, if one was. */
  discardedPartial: PartialDumpDiscardReason | null;
}

/** Slot name for Huilian partial dumps in the shared store. */
export const HUILIAN_PARTIAL_DUMP_FAMILY = "huilian";

const blankId = (s: string) => {
  const t = s.trim().toLowerCase();
  return (
    t === "" ||
    t === "unknown" ||
    t === "n/a" ||
    /^[0:\-]+$/.test(t) ||
    /^[f:\-]+$/.test(t)
  );
};

/**
 * Per-unit id used to resume a dump, from the Bluetooth address and/or serial reported by
 * the earbuds. `null` when neither is usable: then a dump is never resumed, because two
 * units could not be told apart.
 */
export function huilianDumpDeviceId(
  info: Pick<
    HuilianDeviceInfo,
    "btAddress" | "serial" | "chipModel" | "productModel" | "firmwareVersion"
  >,
): string | null {
  const mac = blankId(info.btAddress ?? "")
    ? ""
    : info.btAddress.replace(/[^0-9a-f]/gi, "").toUpperCase();
  const serial = blankId(info.serial ?? "") ? "" : info.serial.trim();
  if (!mac && !serial) return null;
  return [
    mac,
    serial,
    info.chipModel?.trim() ?? "",
    info.productModel?.trim() ?? "",
    info.firmwareVersion?.trim() ?? "",
  ].join("|");
}

const labelled = ({ message, text }: Said) => ({ label: message, text });

/**
 * Read-only `C0 83` firmware & partition-table dumper for Huilian earbuds
 * (including newer Pro 3 V7 / Pro 2 V5.4 / AirPods 4 Huilian `377H3` units).
 */
export async function dumpHuilianFirmware(
  client: HuilianClient,
  opts: {
    mode: HuilianDumpMode;
    chipModel?: string;
    productModel?: string;
    firmwareVersion?: string;
    /**
     * Per-unit id from `huilianDumpDeviceId`. With an id, the bytes read before a
     * disconnect are kept for this page session and a later dump can continue from them.
     */
    deviceId?: string | null;
    /** Continue a kept partial dump of this unit (default). `false` starts over. */
    resume?: boolean;
    /** Store for partial dumps (tests pass their own). */
    store?: PartialDumpStore;
    /** Chunk read attempts before failing (default 4 retries). */
    maxRetries?: number;
    /** Called when a kept partial dump is continued or discarded. */
    onResume?: (event: ResumeEvent) => void;
    signal?: AbortSignal;
    /** `label` is English, for the log; the screen shows `text`. */
    onProgress?: (p: HuilianFlashReadProgress & { label: string; text: Said["text"] }) => void;
  },
): Promise<HuilianFirmwareDumpResult> {
  const { mode, signal, onProgress } = opts;
  const store = opts.store ?? partialDumps;
  let resumedAtPercent: number | null = null;
  let discardedPartial: PartialDumpDiscardReason | null = null;
  onProgress?.({
    bytesRead: 0,
    bytesTotal: HUILIAN_INDEX_READ_LENGTH,
    percent: 0,
    etaSeconds: null,
    ...labelled(sayWith("C0 83 at 0x3000", "flash.read.layout")),
  });
  const liveTable = await readHuilianLivePartitionTable(client, { signal });

  const slug = (s: string | undefined, fallback: string) =>
    (s ?? "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "") || fallback;
  const chipSlug = slug(opts.chipModel, "huilian");
  const modelSlug = slug(opts.productModel, "unknown");
  const verSlug = slug(opts.firmwareVersion || liveTable.version, "0");

  let startAddr = HUILIAN_INDEX_START_ADDRESS;
  let bytes: Uint8Array;
  let suffix: string;

  // The live partition table and flash size identify the layout: a partial dump is only
  // continued when they are unchanged.
  const fingerprint = `${liveTable.flashSizeMb ?? "?"}:${await sha256Hex(liveTable.rawIndexBytes)}`;
  const readRegion = async (regionStart: number, regionLen: number, line: Said) => {
    const result = await resumableRead({
      store,
      family: HUILIAN_PARTIAL_DUMP_FAMILY,
      deviceId: opts.deviceId ?? null,
      mode,
      startAddr: regionStart,
      total: regionLen,
      fingerprint,
      resume: opts.resume ?? true,
      verifyLength: HUILIAN_FLASH_READ_CHUNK_SIZE,
      onResume: opts.onResume,
      readInto: (addr, length, into, offset, advanced) => {
        const regionOffset = addr - regionStart;
        return readHuilianFlashInto(client, addr, length, into, offset, {
          chunkSize: HUILIAN_FLASH_READ_CHUNK_SIZE,
          maxRetries: opts.maxRetries,
          signal,
          onChunk: advanced,
          onProgress: (p) => {
            const read = Math.min(regionLen, regionOffset + p.bytesRead);
            onProgress?.({
              ...p,
              bytesRead: read,
              bytesTotal: regionLen,
              percent: Math.min(100, Math.round((read / regionLen) * 100)),
              ...labelled(line),
            });
          },
        });
      },
    });
    if (result.resumedAtBytes !== null) {
      resumedAtPercent = Math.floor((result.resumedAtBytes / regionLen) * 100);
    }
    discardedPartial = result.discarded;
    return result.bytes;
  };

  if (mode === "partition-table") {
    startAddr = HUILIAN_INDEX_START_ADDRESS;
    bytes = liveTable.rawIndexBytes.slice();
    suffix = "parttable.bin";
    onProgress?.({
      bytesRead: bytes.length,
      bytesTotal: bytes.length,
      percent: 100,
      etaSeconds: 0,
      ...labelled(say("flash.read.layoutDone")),
    });
  } else if (mode === "tone-eq") {
    const startPart = liveTable.tone ?? liveTable.eq2p;
    const endPart = liveTable.eq2p ?? liveTable.tone;
    if (!startPart || !endPart) {
      throw new FlashError("flash.read.noSounds", {}, "no TONE or EQ2P partition");
    }
    const regionStart = Math.min(startPart.offset, endPart.offset);
    const regionEnd = Math.max(
      startPart.offset + startPart.length,
      endPart.offset + endPart.length,
    );
    const regionLen = regionEnd - regionStart;
    startAddr = regionStart;
    bytes = await readRegion(
      regionStart,
      regionLen,
      sayWith(`${regionLen} bytes at ${hexAddress(regionStart)}`, "flash.read.sounds"),
    );
    suffix = "tone_eq2p.bin";
  } else {
    // Full flash body from 0x0000 through OTAP end (or 1 MB / 2 MB fallback)
    startAddr = 0x0000;
    const totalLength = liveTable.otap
      ? liveTable.otap.offset + liveTable.otap.length
      : (liveTable.flashSizeMb ?? 2) * 1024 * 1024;
    bytes = await readRegion(
      0,
      totalLength,
      sayWith(`${totalLength} bytes`, "flash.read.everything"),
    );
    suffix = `${liveTable.flashSizeMb ?? 2}mb_flash_dump.bin`;
  }

  const sha256 = await sha256Hex(bytes);
  return {
    mode,
    liveTable,
    bytes,
    startAddr,
    sha256,
    suggestedFileName: `huilian_${chipSlug}_${modelSlug}_${verSlug}_${suffix}`,
    resumedAtPercent,
    discardedPartial,
  };
}

/**
 * Build a 6-byte StarFun `55 AA` OTA control command (`0x80`, `0x81`, `0x84`, `0x04`).
 * Wire format: `[0x55, 0xAA, cmd, side, 0x00, crc8Maxim(bytes[0..5])]`.
 */
export function buildHuilianOtaControlFrame(
  cmd: number,
  side: number = HUILIAN_OTA_SIDE.LEFT,
): Uint8Array {
  const frame = new Uint8Array(6);
  frame[0] = HUILIAN_OTA_HEADER_0;
  frame[1] = HUILIAN_OTA_HEADER_1;
  frame[2] = cmd & 0xff;
  frame[3] = side & 0xff;
  frame[4] = 0x00;
  frame[5] = crc8Maxim(frame.subarray(0, 5));
  return frame;
}

/**
 * Build the 14-byte StarFun `55 AA 82` OTA metadata frame (CRC-16/CCITT + length).
 * Wire format: `[0x55, 0xAA, 0x82, side, 0x08, crc16(u32 LE), totalLength(u32 LE), crc8]`.
 */
export function buildHuilianOtaMetadataFrame(
  crc16: number,
  totalLength: number,
  side: number = HUILIAN_OTA_SIDE.LEFT,
): Uint8Array {
  const frame = new Uint8Array(14);
  const dv = new DataView(frame.buffer);
  frame[0] = HUILIAN_OTA_HEADER_0;
  frame[1] = HUILIAN_OTA_HEADER_1;
  frame[2] = HUILIAN_OTA_CMD.METADATA;
  frame[3] = side & 0xff;
  frame[4] = 0x08;
  dv.setUint32(5, crc16 & 0xffff, true);
  dv.setUint32(9, totalLength >>> 0, true);
  frame[13] = crc8Maxim(frame.subarray(0, 13));
  return frame;
}

/**
 * Build a StarFun `55 AA 83` data chunk frame.
 * Wire format: `[0x55, 0xAA, 0x83, (len+8)(u16 LE), offset(u32 LE), len(u32 LE), data..., crc8]`.
 */
export function buildHuilianOtaChunkFrame(
  offset: number,
  data: Uint8Array,
): Uint8Array {
  const frame = new Uint8Array(13 + data.length + 1);
  const dv = new DataView(frame.buffer);
  frame[0] = HUILIAN_OTA_HEADER_0;
  frame[1] = HUILIAN_OTA_HEADER_1;
  frame[2] = HUILIAN_OTA_CMD.DATA;
  dv.setUint16(3, (data.length + 8) & 0xffff, true);
  dv.setUint32(5, offset >>> 0, true);
  dv.setUint32(9, data.length >>> 0, true);
  frame.set(data, 13);
  frame[frame.length - 1] = crc8Maxim(frame.subarray(0, frame.length - 1));
  return frame;
}

/**
 * Pack a validated `.up` package into ordered `55 AA 83` chunk frames matching
 * `OtaCmdConfig.packCmd83Data` / `SettingMoreActivity.packCmd83Data`:
 * 1. All 512-byte slices of `dataRegionBytes` starting at `firmwarePosition`.
 * 2. The partition index table (`indexBytes`) at `indexPosition` written LAST.
 */
export function packHuilianOtaChunks(
  pkg: HuilianUpPackageInfo,
): HuilianOtaChunk[] {
  const chunks: HuilianOtaChunk[] = [];
  const data = pkg.dataRegionBytes;
  let idx = 0;

  for (let off = 0; off < data.length; off += HUILIAN_OTA_CHUNK_SIZE) {
    const slice = data.subarray(
      off,
      Math.min(off + HUILIAN_OTA_CHUNK_SIZE, data.length),
    );
    const flashOffset = pkg.firmwarePosition + off;
    chunks.push({
      index: idx++,
      offset: flashOffset,
      length: slice.length,
      isIndexChunk: false,
      frame: buildHuilianOtaChunkFrame(flashOffset, slice),
    });
  }

  chunks.push({
    index: idx,
    offset: pkg.indexPosition,
    length: pkg.indexBytes.length,
    isIndexChunk: true,
    frame: buildHuilianOtaChunkFrame(pkg.indexPosition, pkg.indexBytes),
  });

  return chunks;
}

/**
 * Parse a single complete `55 AA` OTA response frame.
 */
export function parseHuilianOtaResponse(
  frame: Uint8Array,
): HuilianOtaResponse | null {
  if (
    frame.length < 6 ||
    frame[0] !== HUILIAN_OTA_HEADER_0 ||
    frame[1] !== HUILIAN_OTA_HEADER_1
  ) {
    return null;
  }
  const cmd = frame[2];
  const side = frame[3];
  const payloadLength = frame[4];
  if (frame.length < 5 + payloadLength || payloadLength < 1) {
    return null;
  }

  const payload = frame.slice(5, 5 + payloadLength);
  const status = payload[0];

  let crcValid: boolean | null = null;
  if (frame.length >= 5 + payloadLength + 1) {
    const expectedCrc = crc8Maxim(frame.subarray(0, 5 + payloadLength));
    crcValid = expectedCrc === frame[5 + payloadLength];
  }

  let echoedOffset: number | undefined;
  let echoedLength: number | undefined;
  if (cmd === HUILIAN_OTA_CMD.DATA && payload.length >= 9) {
    const dv = new DataView(
      payload.buffer,
      payload.byteOffset,
      payload.byteLength,
    );
    echoedOffset = dv.getUint32(1, true);
    echoedLength = dv.getUint32(5, true);
  }

  return {
    cmd,
    side,
    payloadLength,
    status,
    payload,
    echoedOffset,
    echoedLength,
    crcValid,
    raw: frame.slice(),
  };
}

/**
 * Stateful byte-stream parser for `55 AA` Huilian OTA responses over RFCOMM/SPP.
 * Safely skips non-OTA (`0xC0`) bytes and reassembles fragmented responses.
 */
export class HuilianOtaStreamParser {
  private buf: Uint8Array = new Uint8Array(0);

  reset(): void {
    this.buf = new Uint8Array(0);
  }

  feed(chunk: Uint8Array): HuilianOtaResponse[] {
    if (chunk.length === 0) return [];
    const merged = new Uint8Array(this.buf.length + chunk.length);
    merged.set(this.buf, 0);
    merged.set(chunk, this.buf.length);
    this.buf = merged;

    const out: HuilianOtaResponse[] = [];
    while (this.buf.length >= 2) {
      // Scan forward to `55 AA`
      let start = -1;
      for (let i = 0; i <= this.buf.length - 2; i++) {
        if (
          this.buf[i] === HUILIAN_OTA_HEADER_0 &&
          this.buf[i + 1] === HUILIAN_OTA_HEADER_1
        ) {
          start = i;
          break;
        }
      }
      if (start === -1) {
        // Keep trailing 0x55 in case next chunk starts with 0xAA
        this.buf =
          this.buf[this.buf.length - 1] === HUILIAN_OTA_HEADER_0
            ? this.buf.slice(this.buf.length - 1)
            : new Uint8Array(0);
        break;
      }
      if (start > 0) {
        this.buf = this.buf.slice(start);
      }

      if (this.buf.length < 6) break;

      const payloadLen = this.buf[4];
      if (payloadLen === 0 || payloadLen > 64) {
        // Not a valid OTA response header; advance past 0x55
        this.buf = this.buf.slice(1);
        continue;
      }

      const bodyEnd = 5 + payloadLen;
      if (this.buf.length < bodyEnd) break;

      // Determine whether a trailing CRC-8 byte is present
      let frameEnd = bodyEnd;
      if (this.buf.length >= bodyEnd + 1) {
        const expectedCrc = crc8Maxim(this.buf.subarray(0, bodyEnd));
        const nextIsHeader =
          this.buf.length >= bodyEnd + 2 &&
          this.buf[bodyEnd] === HUILIAN_OTA_HEADER_0 &&
          this.buf[bodyEnd + 1] === HUILIAN_OTA_HEADER_1;
        if (this.buf[bodyEnd] === expectedCrc || !nextIsHeader) {
          frameEnd = bodyEnd + 1;
        }
      }

      const parsed = parseHuilianOtaResponse(this.buf.subarray(0, frameEnd));
      this.buf = this.buf.slice(frameEnd);
      if (parsed) out.push(parsed);
    }

    return out;
  }
}

/**
 * Run live Huilian OTA preflight checks over `0xC0`:
 * - `C0 09` battery & connection state (both buds connected, not charging, >= minBatteryPercent)
 * - `C0 13` OTA support flag (`0x01` or `0x03`, matching `BtOtaHelper.java`)
 * - `C0 12` dual-bud link & version status (`0x02` = single bud blocked; `0x01` = L/R mismatch warning)
 * - `C0 11` work / OTA mode status (`0x01` = already in OTA mode)
 */
export async function checkHuilianOtaPreflight(
  client: HuilianClient,
  opts: Pick<HuilianOtaOptions, "minBatteryPercent" | "before"> = {},
): Promise<HuilianOtaPreflightResult> {
  const refusals: Refusal[] = [];

  const safeCmd = async (hex: string): Promise<Uint8Array | null> => {
    try {
      return await client.sendHex(hex, 2000);
    } catch {
      return null;
    }
  };

  const battResp = await safeCmd("C009");
  const otaCapResp = await safeCmd("C013");
  const dualResp = await safeCmd("C012");
  const workResp = await safeCmd("C011");

  const rightRaw = battResp && battResp.length >= 6 ? battResp[3] : 0xff;
  const leftRaw = battResp && battResp.length >= 6 ? battResp[4] : 0xff;
  const caseRaw = battResp && battResp.length >= 6 ? battResp[5] : 0xff;

  const rightConnected = rightRaw !== 0xff;
  const leftConnected = leftRaw !== 0xff;
  const rightCharging = rightConnected && rightRaw >= 0x80;
  const leftCharging = leftConnected && leftRaw >= 0x80;
  const rightBattery = rightConnected
    ? rightCharging
      ? rightRaw & 0x7f
      : rightRaw
    : null;
  const leftBattery = leftConnected
    ? leftCharging
      ? leftRaw & 0x7f
      : leftRaw
    : null;
  const caseBattery =
    caseRaw === 0xff ? null : caseRaw >= 0x80 ? caseRaw & 0x7f : caseRaw;

  const otaSupportRaw =
    otaCapResp && otaCapResp.length >= 4 ? otaCapResp[3] : null;
  const otaSupported =
    otaSupportRaw === null
      ? null
      : otaSupportRaw === 0x01 || otaSupportRaw === 0x03;

  const dualStatusRaw = dualResp && dualResp.length >= 4 ? dualResp[3] : null;
  const singleBudOnly = dualStatusRaw === 0x02;
  const versionMismatch = dualStatusRaw === 0x01;

  const inOtaMode =
    workResp && workResp.length >= 4 ? workResp[3] === 0x01 : null;

  const { before = NOTHING_BEFORE } = opts;
  const finishing = huilianFinishes(before, inOtaMode);
  const minBatteryPercent = finishing
    ? HUILIAN_FINISH_BATTERY_PERCENT
    : (opts.minBatteryPercent ?? HUILIAN_MIN_BATTERY_PERCENT);

  if (!battResp || battResp.length < 6) {
    refusals.push(refusal("flash.batteryUnknown.both", {}, "C009"));
  } else {
    if (!leftConnected || !rightConnected) {
      const missing = leftConnected ? "right" : rightConnected ? "left" : "both";
      refusals.push(refusal(`flash.hl.missing.${missing}`, {}, "C009"));
    }
    if (leftCharging || rightCharging) {
      refusals.push(refusal("flash.hl.inCase"));
    }
    const levels = [leftBattery, rightBattery].filter((level) => level !== null);
    const lowest = Math.min(...levels);
    if (lowest < minBatteryPercent) {
      refusals.push(
        refusal(
          finishing
            ? "flash.hl.finishLow"
            : before.halfWritten
              ? "flash.hl.otherLow.connected"
              : "flash.batteryLow.both",
          { lowest, needed: minBatteryPercent },
          `L: ${leftBattery ?? "?"}%, R: ${rightBattery ?? "?"}%`,
        ),
      );
    }
  }

  if (singleBudOnly) {
    refusals.push(refusal("flash.needBoth", {}, "C012: only one earbud"));
  }

  if (otaSupportRaw === null) {
    refusals.push(refusal("flash.hl.noUpdateReply", {}, "C013: no reply"));
  } else if (!otaSupported) {
    refusals.push(refusal("flash.hl.noUpdates", {}, `C013: ${hexStatus(otaSupportRaw)}`));
  }

  return {
    ok: refusals.length === 0,
    refusals,
    minBatteryPercent,
    leftConnected,
    rightConnected,
    leftBattery,
    rightBattery,
    caseBattery,
    leftCharging,
    rightCharging,
    otaSupported,
    otaSupportRaw,
    inOtaMode,
    dualStatusRaw,
    singleBudOnly,
    versionMismatch,
  };
}

/** What keeps the EQ calibration that is on the earbuds from surviving an update. */
export function huilianEqRefusal(input: {
  pkg: HuilianUpPackageInfo;
  livePartitionTable: HuilianLivePartitionTable | null;
  inOtaMode: boolean | null;
}): Refusal | null {
  const { pkg, livePartitionTable: live, inOtaMode } = input;
  if (inOtaMode === true) return refusal("flash.hl.eq.interrupted", {}, "C011: update mode");
  if (!pkg.partitions.some((p) => p.tag.toUpperCase() === "EQ2P")) {
    return refusal("flash.hl.eq.notInFile", {}, "no EQ2P partition in this file");
  }
  const size = live?.eq2p?.length ?? 0;
  if (size <= 0 || size > 65536) {
    return refusal("flash.hl.eq.notOnEarbuds", {}, `EQ2P of ${size} bytes`);
  }
  return null;
}

/**
 * How far an update got. A Huilian earbud has no room for a second copy: from the metadata
 * command on its old firmware may be damaged, and only the full update makes it whole again.
 */
type HuilianWriteState = "untouched" | "partway" | "complete";

type HuilianStop = "cancelled" | "linkDropped" | "noAnswer" | "refused" | "checkFailed";

/**
 * The error an owner gets, by what stopped the update and what that means for the earbuds.
 * `halfWritten` is the one an earlier update left behind: it needs the rest whatever happens now.
 */
function huilianStopped(
  state: HuilianWriteState,
  earbud: HuilianEarbud,
  halfWritten: HuilianEarbud | null,
  why: HuilianStop,
  detail?: string,
): FlashError {
  if (state === "complete") {
    return new FlashError(`flash.hl.notRestarted.${earbud}`, {}, detail);
  }
  if (why === "checkFailed") return new FlashError(`flash.hl.checkFailed.${earbud}`, {}, detail);
  if (state === "partway") {
    const both = halfWritten !== null && halfWritten !== earbud;
    return new FlashError(`flash.hl.partway.${both ? "both" : earbud}`, {}, detail);
  }
  if (halfWritten) return new FlashError(`flash.hl.partway.${halfWritten}`, {}, detail);
  if (why === "cancelled") return new FlashError("flash.cancelledEarly", {}, detail);
  if (why === "linkDropped") return new FlashError("flash.linkDropped", {}, detail);
  return new FlashError(
    why === "noAnswer" ? "flash.noAnswer.both" : "flash.refused.both",
    {},
    detail,
  );
}

/**
 * Execute the verified StarFun `55 AA` OTA flash state machine on a connected Huilian device.
 *
 * Stages:
 * 1. `preflight` — Validate `.up` package + query `C009`, `C013`, `C012`, `C011`
 * 2. `enter-ota` — Send `55 AA 80` (detect active side `0x11`/`0x22`/`0x33`, reject `0x03` multipoint)
 * 3. `prepare` — Send `55 AA 81` (prepare/erase target OTA slot)
 * 4. `metadata` — Send `55 AA 82` (CRC-16/CCITT + transfer region length)
 * 5. `transfer` — Send `55 AA 83` 512-byte chunks + trailing index table, verifying echoed offset+length
 * 6. `verify` — Send `55 AA 84` (on-bud CRC-16/CCITT integrity verification)
 * 7. `reboot` — Send `55 AA 04` (reboot updated bud to apply image)
 */
export async function flashHuilianOta(
  client: HuilianClient,
  pkgOrBytes: HuilianUpPackageInfo | Uint8Array,
  options: HuilianOtaOptions = {},
): Promise<HuilianOtaResult> {
  const {
    signal,
    minBatteryPercent = HUILIAN_MIN_BATTERY_PERCENT,
    timeoutMs = HUILIAN_OTA_TIMEOUT_MS,
    maxRetries = HUILIAN_OTA_MAX_RETRIES,
    skipReboot = false,
    livePartitionTable: providedLiveTable,
    enforceLivePartitionLock = false,
    expectedProductModel,
    expectedChipModel,
    expectedDeviceVersion,
    isDemo = false,
    preserveLiveEq2p = false,
    before = NOTHING_BEFORE,
    onAnswer,
    savedEq2p,
    onEq2p,
    onProgress,
  } = options;

  const emit = (p: HuilianOtaProgress) => onProgress?.(p);

  let written: HuilianWriteState = "untouched";
  let earbud = "connected" as HuilianEarbud;
  let { halfWritten } = before;
  const stopped = (why: HuilianStop, detail?: string) =>
    huilianStopped(written, earbud, halfWritten, why, detail);
  const throwIfAborted = () => {
    if (signal?.aborted) throw stopped("cancelled");
  };

  throwIfAborted();
  emit({ stage: "preflight", percent: 0, ...say("flash.hl.checking") });

  let pkg =
    pkgOrBytes instanceof Uint8Array
      ? await parseHuilianUpPackage(pkgOrBytes)
      : pkgOrBytes;

  throwIfAborted();
  const preflight = await checkHuilianOtaPreflight(client, { minBatteryPercent, before });
  const { inOtaMode } = preflight;
  /** The earbud that answers waits for the rest of an update, whichever one it is. */
  const waiting = huilianWaits(before, inOtaMode);
  // Left behind by an update that was cut off: stopping now does not make it whole.
  if (waiting) halfWritten ??= "connected";
  if (!preflight.ok) {
    // Without a link every check comes back empty, which would read as a battery fault.
    if (!client.transport.connected) throw stopped("linkDropped", "preflight: not connected");
    throw refusalError(preflight.refusals[0]);
  }

  let liveTable = providedLiveTable ?? null;
  if (!liveTable && (enforceLivePartitionLock || preserveLiveEq2p)) {
    emit({
      stage: "preflight",
      percent: 1,
      ...sayWith("C0 83 at 0x3000", "flash.read.layout"),
    });
    try {
      liveTable = await readHuilianLivePartitionTable(client, { signal });
    } catch (e) {
      // Finishing an update does not depend on the tuning, so a table read for it alone may fail.
      if (enforceLivePartitionLock || !waiting || signal?.aborted) throw e;
    }
  }

  if (
    enforceLivePartitionLock ||
    expectedProductModel !== undefined ||
    expectedChipModel !== undefined ||
    expectedDeviceVersion !== undefined
  ) {
    const gates = checkHuilianSafetyGates({
      pkg,
      livePartitionTable: liveTable,
      deviceProductModel: expectedProductModel ?? pkg.productMode,
      deviceChipModel: expectedChipModel ?? pkg.chipId,
      deviceFirmwareVersion: expectedDeviceVersion ?? "2312191611",
      isDemo,
    });
    if (!gates.ok) {
      throw refusalError(gates.refusals[0]);
    }
  }
  // Checked on every path, before the command that sends the earbud into its updater.
  const outside = outsideUpdaterRegion(pkg, liveTable?.otap?.offset ?? pkg.otaPosition);
  if (outside) throw refusalError(refusal("flash.hl.layout.other", {}, outside));

  let eqNotKept = preserveLiveEq2p
    ? huilianEqRefusal({ pkg, livePartitionTable: liveTable, inOtaMode: waiting })
    : null;
  /** Until the earbud says which one it is, nobody knows whether there is a copy from before. */
  const askForCopy =
    preserveLiveEq2p &&
    savedEq2p &&
    (halfWritten || inOtaMode === true) &&
    eqNotKept?.text.key !== "flash.hl.eq.notInFile"
      ? savedEq2p
      : null;
  const sayNotKept = ({ reason, text }: Refusal) =>
    emit({ stage: "preflight", percent: 2, message: reason, text });
  /**
   * An earbud that waits for the rest of an update still has its tuning while nothing was erased,
   * and only a checksum that matches tells that.
   */
  const eqToKeep =
    preserveLiveEq2p &&
    !huilianEqRefusal({ pkg, livePartitionTable: liveTable, inOtaMode: false }) &&
    !(waiting && liveTable?.eq2p?.crc === 0)
      ? liveTable?.eq2p
      : null;
  /** The calibration that goes onto the earbud with this update. */
  let eq2p = null as Uint8Array | null;
  /** It was read from the earbud just now and matches its checksum. */
  let eqIntact = false;
  let eqProblem: unknown = null;
  const pkgAsItIs = pkg;
  const keepEq2p = async (calibration: Uint8Array) => {
    pkg = await patchHuilianUpPartition(pkg.rawBytes, "EQ2P", calibration);
    eq2p = calibration;
  };
  if (eqToKeep) {
    emit({
      stage: "preflight",
      percent: 2,
      ...sayWith(`${eqToKeep.length} bytes of EQ2P via C0 83`, "flash.hl.eq.saving"),
    });
    try {
      const liveEq2p = await readHuilianFlashRange(client, eqToKeep.offset, eqToKeep.length, {
        signal,
      });
      if (eqToKeep.crc !== 0) {
        const calcEqCrc = crc16Ccitt(0xffff, liveEq2p);
        if (calcEqCrc !== (eqToKeep.crc & 0xffff)) {
          throw new FlashError(
            "flash.hl.eq.unreadable",
            {},
            `EQ2P ${crcMismatch(eqToKeep.crc, calcEqCrc)}`,
          );
        }
      }
      await keepEq2p(liveEq2p);
      eqNotKept = null;
      // Without a checksum, nothing tells the calibration from what a cut-off update left there.
      eqIntact = eqToKeep.crc !== 0;
    } catch (e) {
      if (!(askForCopy || waiting) || signal?.aborted || !client.transport.connected) throw e;
      // One that waits and cannot give its tuning away is finished without it, as before.
      if (!waiting) eqProblem = e;
    }
  }
  if (eqNotKept && !askForCopy) sayNotKept(eqNotKept);

  let activeSide: number = HUILIAN_OTA_SIDE.LEFT;
  let chunks = packHuilianOtaChunks(pkg);
  const parser = new HuilianOtaStreamParser();
  const pendingWaiters: Array<{
    cmd: number;
    resolve: (res: HuilianOtaResponse) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];

  const rejectAll = (err: Error) => {
    while (pendingWaiters.length > 0) {
      const w = pendingWaiters.shift()!;
      clearTimeout(w.timer);
      w.reject(err);
    }
  };

  const unsubData = client.transport.onData((chunk) => {
    const frames = parser.feed(chunk);
    for (const f of frames) {
      const idx = pendingWaiters.findIndex((w) => w.cmd === f.cmd);
      if (idx !== -1) {
        const [w] = pendingWaiters.splice(idx, 1);
        clearTimeout(w.timer);
        w.resolve(f);
      }
    }
  });

  let linkDropped = false;
  const unsubDisc = client.transport.onDisconnect(() => {
    linkDropped = true;
    rejectAll(stopped("linkDropped"));
  });

  const onAbort = () => rejectAll(stopped("cancelled"));
  signal?.addEventListener("abort", onAbort, { once: true });

  const sendOtaAndWait = async (
    frame: Uint8Array,
    expectedCmd: number,
    onSent?: () => void,
  ): Promise<HuilianOtaResponse> => {
    const step = `55 AA ${expectedCmd.toString(16).toUpperCase().padStart(2, "0")}`;
    throwIfAborted();
    if (!client.transport.connected) {
      throw stopped("linkDropped", `${step}: not connected`);
    }
    const respPromise = new Promise<HuilianOtaResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = pendingWaiters.findIndex((w) => w.timer === timer);
        if (idx !== -1) pendingWaiters.splice(idx, 1);
        reject(stopped("noAnswer", `${step}: no reply`));
      }, timeoutMs);
      pendingWaiters.push({ cmd: expectedCmd, resolve, reject, timer });
    });
    // The link can close while the frame is still being written. The rejection is picked up
    // below either way.
    respPromise.catch(() => {});
    await client.transport.write(frame);
    onSent?.();
    const resp = await respPromise;
    if (resp.crcValid === false) {
      throw stopped("noAnswer", `${step}: reply with a wrong CRC-8`);
    }
    return resp;
  };

  const sendWithRetry = async (
    buildFrame: () => Uint8Array,
    expectedCmd: number,
    opts: {
      validate?: (resp: HuilianOtaResponse) => string | null;
      /** The frame has left. Not the same as an answer. */
      onSent?: () => void;
    } = {},
  ): Promise<HuilianOtaResponse> => {
    for (let attempt = 0; ; attempt++) {
      throwIfAborted();
      try {
        const resp = await sendOtaAndWait(buildFrame(), expectedCmd, opts.onSent);
        const mismatch = opts.validate?.(resp);
        if (mismatch) throw stopped("refused", mismatch);
        return resp;
      } catch (e) {
        throwIfAborted();
        const linked = client.transport.connected;
        const error =
          e instanceof FlashError ? e : stopped(linked ? "noAnswer" : "linkDropped", whyOf(e));
        if (!linked || attempt >= maxRetries) throw error;
      }
    }
  };

  const follow = (resp: HuilianOtaResponse) => {
    activeSide = resp.side || activeSide;
    if (resp.side) earbud = huilianEarbud(resp.side);
  };

  try {
    // Stage 1: Enter OTA mode (`55 AA 80`)
    emit({ stage: "enter-ota", percent: 4, ...sayWith("55 AA 80", "flash.prepare.both") });

    const enterResp = await sendWithRetry(
      () => buildHuilianOtaControlFrame(HUILIAN_OTA_CMD.ENTER, activeSide),
      HUILIAN_OTA_CMD.ENTER,
    );
    follow(enterResp);

    if (enterResp.status === 0x03) {
      throw new FlashError("flash.hl.otherDevice", {}, "55 AA 80: status 0x3, multipoint");
    }
    if (enterResp.status !== 0x00) {
      throw stopped("refused", `55 AA 80: ${hexStatus(enterResp.status)}`);
    }

    onAnswer?.(earbud, inOtaMode);
    if (huilianWaits(before, inOtaMode, earbud) && (!halfWritten || halfWritten === "connected")) {
      halfWritten = earbud;
    }
    /** This earbud is the one that needs the rest of an update, not the other one. */
    const finishes = huilianFinishes(before, inOtaMode, earbud);
    const lowest = Math.min(preflight.leftBattery ?? 0, preflight.rightBattery ?? 0);
    if (!finishes && lowest < minBatteryPercent) {
      throw new FlashError(
        earbud === "both" ? "flash.hl.finishLow" : `flash.hl.otherLow.${earbud}`,
        { lowest, needed: minBatteryPercent },
      );
    }

    if (askForCopy) {
      const copy = askForCopy(earbud, finishes);
      const doubtful = finishes && !eqIntact;
      // What the updater still holds can be from an earlier file. A saved copy is older than that.
      if (copy && (!eq2p || doubtful || (finishes && waiting))) {
        await keepEq2p(copy);
        eqNotKept = null;
      } else if (doubtful && !eqNotKept && (eq2p || inOtaMode === true)) {
        pkg = pkgAsItIs;
        eq2p = null;
        eqNotKept = refusal("flash.hl.eq.interrupted", {}, "EQ2P without a valid checksum, no copy");
      } else if (!eq2p && eqProblem) {
        throw eqProblem;
      }
      chunks = packHuilianOtaChunks(pkg);
      if (eqNotKept) sayNotKept(eqNotKept);
    }
    throwIfAborted();

    // Stage 2: Prepare / erase OTA slot (`55 AA 81`)
    emit({
      stage: "prepare",
      percent: 8,
      ...passOf(activeSide, earbud),
      ...sayWith("55 AA 81", `flash.prepare.${earbud}`),
    });

    throwIfAborted();
    if (eq2p) onEq2p?.(eq2p, earbud);
    // Nothing is erased yet: the updater only acknowledges this, and an earbud that is still on
    // its way into it does not answer at all.
    const prepResp = await sendWithRetry(
      () => buildHuilianOtaControlFrame(HUILIAN_OTA_CMD.PREPARE, activeSide),
      HUILIAN_OTA_CMD.PREPARE,
    );
    follow(prepResp);
    if (prepResp.status !== 0x00) {
      throw stopped("refused", `55 AA 81: ${hexStatus(prepResp.status)}`);
    }

    // Before the report too: who keeps a note of it takes the earbud for half-written from there on.
    throwIfAborted();

    // Stage 3: Send CRC-16/CCITT + length metadata (`55 AA 82`)
    emit({
      stage: "metadata",
      percent: 12,
      ...passOf(activeSide, earbud),
      ...sayWith(
        `55 AA 82, CRC-16 ${hexAddress(pkg.crc16Ccitt)}, ${pkg.transferRegionLength} bytes`,
        `flash.prepare.${earbud}`,
      ),
    });

    throwIfAborted();
    // This command erases, so from here on the old firmware is no longer safe.
    written = "partway";
    const metaResp = await sendWithRetry(
      () =>
        buildHuilianOtaMetadataFrame(
          pkg.crc16Ccitt,
          pkg.transferRegionLength,
          activeSide,
        ),
      HUILIAN_OTA_CMD.METADATA,
    );
    follow(metaResp);
    if (metaResp.status !== 0x00) {
      throw stopped("refused", `55 AA 82: ${hexStatus(metaResp.status)}`);
    }

    // Stage 4: Chunked data transfer (`55 AA 83`, 512 B chunks + trailing index table)
    const totalBytes = chunks.reduce((sum, c) => sum + c.length, 0);
    let bytesSent = 0;

    for (let i = 0; i < chunks.length; i++) {
      throwIfAborted();
      const chunk = chunks[i];
      const pass = passOf(activeSide, earbud);
      const part = `55 AA 83, part ${i + 1} of ${chunks.length}`;

      const resp = await sendWithRetry(() => chunk.frame, HUILIAN_OTA_CMD.DATA, {
        validate: (r) => {
          if (r.status !== 0x00) return `${part}: ${hexStatus(r.status)}`;
          if (r.echoedOffset !== chunk.offset || r.echoedLength !== chunk.length) {
            return `${part}: sent ${chunk.length} bytes at ${hexAddress(chunk.offset)}, confirmed ${r.echoedLength ?? 0} at ${hexAddress(r.echoedOffset ?? 0)}`;
          }
          return null;
        },
      });

      follow(resp);
      bytesSent += chunk.length;
      const pct = Math.min(
        92,
        Math.round(12 + ((i + 1) / chunks.length) * 80),
      );
      emit({
        stage: "transfer",
        percent: pct,
        ...pass,
        chunksSent: i + 1,
        chunksTotal: chunks.length,
        bytesSent,
        bytesTotal: totalBytes,
        ...sayWith(
          chunk.isIndexChunk ? "partition table" : undefined,
          `flash.write.${pass.earbud}`,
          { done: i + 1, total: chunks.length },
        ),
      });
    }

    // Stage 5: Verify CRC-16 on earbuds (`55 AA 84`)
    emit({
      stage: "verify",
      percent: 95,
      ...passOf(activeSide, earbud),
      chunksSent: chunks.length,
      chunksTotal: chunks.length,
      bytesSent: totalBytes,
      bytesTotal: totalBytes,
      ...sayWith("55 AA 84", `flash.verify.${earbud}`),
    });

    const verifyResp = await sendWithRetry(
      () => buildHuilianOtaControlFrame(HUILIAN_OTA_CMD.VERIFY, activeSide),
      HUILIAN_OTA_CMD.VERIFY,
    );
    follow(verifyResp);
    if (verifyResp.status !== 0x00) {
      throw stopped("checkFailed", `55 AA 84: ${hexStatus(verifyResp.status)}`);
    }
    written = "complete";

    // Stage 6: Reboot to apply (`55 AA 04`)
    let restart: HuilianOtaResult["restart"] = "skipped";
    if (!skipReboot) {
      emit({
        stage: "reboot",
        percent: 98,
        ...passOf(activeSide, earbud),
        chunksSent: chunks.length,
        chunksTotal: chunks.length,
        bytesSent: totalBytes,
        bytesTotal: totalBytes,
        ...sayWith("55 AA 04", `flash.hl.restarting.${earbud}`),
      });
      let asked = false;
      try {
        const rebootResp = await sendWithRetry(
          () => buildHuilianOtaControlFrame(HUILIAN_OTA_CMD.REBOOT, activeSide),
          HUILIAN_OTA_CMD.REBOOT,
          { onSent: () => (asked = true) },
        );
        if (rebootResp.status !== 0x00) {
          throw stopped("refused", `55 AA 04: ${hexStatus(rebootResp.status)}`);
        }
        restart = "acknowledged";
      } catch (e) {
        // An earbud that restarts at once has no time to answer: once the command is out, a
        // closed link is the expected end. Only the version after reconnecting proves it.
        if (!asked || !linkDropped) throw e;
        restart = "link-closed";
      }
    }

    const finalPass = passOf(activeSide, earbud);
    const needsSecondBudPass = activeSide !== HUILIAN_OTA_SIDE.BOTH;
    emit({
      stage: "complete",
      percent: 100,
      ...finalPass,
      chunksSent: chunks.length,
      chunksTotal: chunks.length,
      bytesSent: totalBytes,
      bytesTotal: totalBytes,
      ...sayWith(
        `version ${pkg.version}`,
        restart === "acknowledged"
          ? `flash.hl.done.${earbud}`
          : `flash.hl.doneUnconfirmed.${earbud}`,
      ),
    });

    return {
      ...finalPass,
      version: pkg.version,
      chunksSent: chunks.length,
      bytesTransferred: totalBytes,
      crc16Ccitt: pkg.crc16Ccitt,
      restart,
      needsSecondBudPass,
      eq2pPreserved: eq2p !== null,
      eqNotKept,
    };
  } finally {
    signal?.removeEventListener("abort", onAbort);
    unsubData();
    unsubDisc();
    rejectAll(stopped("cancelled", "session ended"));
  }
}

/**
 * Build a synthetic, structurally valid Huilian `.up` firmware package for Demo Mode
 * and automated unit testing (exact `CONFIG` header + `0x55AA` trailer + `SL6801` chipId +
 * valid `HLKJ` boot header/bootloader CRCs + `FIRM` 48B bootstrap header & `product_mode` +
 * `TONE` + `EQ2P` + `OTAP` + optional `PSMP`).
 */
export async function buildDemoHuilianUpPackage(
  opts: {
    version?: number;
    firmwareKb?: number;
    chipId?: string;
    productMode?: string;
    includePsmp?: boolean;
    otaPosition?: number;
    psmpPosition?: number;
  } = {},
): Promise<File> {
  const version = opts.version ?? 261212;
  const firmwareLen = (opts.firmwareKb ?? 8) * 1024;
  const chipId = opts.chipId ?? HUILIAN_SUPPORTED_CHIP_ID;
  const productMode = opts.productMode ?? "H2S Ultra";
  const includePsmp = opts.includePsmp ?? false;
  const toneLen = 512;
  const eqLen = 512;
  const otapLen = 256;
  const indexPosition = HUILIAN_INDEX_START_ADDRESS; // 0x3000
  const partitionCount = includePsmp ? 5 : 4;
  const indexLength = (partitionCount + 1) * 16;
  const firmOffset = indexPosition + indexLength;
  const toneOffset = firmOffset + firmwareLen;
  const eqOffset = toneOffset + toneLen;
  // The small demo firmware is padded out to the smallest region that an update may announce.
  const otapOffset =
    opts.otaPosition ??
    Math.max(eqOffset + eqLen, HUILIAN_INDEX_START_ADDRESS + HUILIAN_MIN_OTA_REGION_BYTES);
  const psmpOffset = opts.psmpPosition ?? (otapOffset >= 0x100000 ? 0x1fc000 : 0xfc000);
  const bodyLength = otapOffset + otapLen;

  const full = new Uint8Array(HUILIAN_UP_HEADER_LENGTH + bodyLength);
  const enc = new TextEncoder();

  // 256-byte .up CONFIG header
  full.set(enc.encode(HUILIAN_UP_MAGIC), 0);
  full[6] = 0x00;
  full[7] = 0x01;
  full.set(enc.encode(chipId.slice(0, 24)), 0x16);
  full[0xfe] = 0x55;
  full[0xff] = 0xaa;

  const body = full.subarray(HUILIAN_UP_HEADER_LENGTH);
  const dv = new DataView(body.buffer, body.byteOffset, body.byteLength);

  // HLKJ boot header + synthetic bootloader payload at 0x60..0x260
  const bootOff = 0x60;
  const bootLen = 0x200;
  for (let i = 0; i < bootLen; i++) {
    body[bootOff + i] = (i * 37 + 0x5a) & 0xff;
  }
  body.set(enc.encode("HLKJ"), 0);
  dv.setUint32(0x04, 0x00860000, true);
  dv.setUint32(0x08, 0x00860001, true);
  dv.setUint32(0x0c, bootOff, true);
  dv.setUint32(0x10, bootLen, true);
  dv.setUint32(0x14, crc16Ccitt(0xffff, body.subarray(bootOff, bootOff + bootLen)), true);
  dv.setUint32(0x20, indexPosition, true);
  dv.setUint32(0x2c, 0x01, true);
  dv.setUint32(0x5c, crc16Ccitt(0xffff, body.subarray(0, 0x5c)), true);

  // Deterministic pseudo-random payload for FIRM, TONE, EQ2P, OTAP
  let seed = 0x3770a1;
  for (let i = firmOffset; i < bodyLength; i++) {
    seed = (seed * 1103515245 + 12345) >>> 0;
    body[i] = (seed >>> 16) & 0xff;
  }

  // Embed "product_mode\0<productMode>\0" inside FIRM payload
  const modeStr = enc.encode(`product_mode\0${productMode}\0`);
  if (0x60 + modeStr.length <= firmwareLen) {
    body.set(modeStr, firmOffset + 0x60);
  }

  // Populate valid 48-byte SL6801 bootstrap headers for FIRM & OTAP
  const write48bHeader = (partOff: number, partLen: number) => {
    const boot4kLen = Math.min(0x1000, partLen - 0x30);
    for (let i = 0; i < 48; i++) body[partOff + i] = 0;
    dv.setUint32(partOff + 0x00, 0x30, true);
    dv.setUint32(partOff + 0x10, 0x00804c40, true);
    dv.setUint32(partOff + 0x14, 0x00804c41, true);
    dv.setUint32(partOff + 0x18, boot4kLen, true);
    const boot4kCrc = crc16Ccitt(
      0xffff,
      body.subarray(partOff + 0x30, partOff + 0x30 + boot4kLen),
    );
    dv.setUint32(partOff + 0x1c, boot4kCrc, true);
  };
  write48bHeader(firmOffset, firmwareLen);
  write48bHeader(otapOffset, otapLen);

  // Partition index header (entry 0): [partitionCount u32 LE][version u32 LE][reserved 8 B]
  dv.setUint32(indexPosition, partitionCount, true);
  dv.setUint32(indexPosition + 4, version >>> 0, true);

  const writeEntry = (
    idx: number,
    tag: string,
    offset: number,
    length: number,
    external = false,
  ) => {
    const base = indexPosition + idx * 16;
    body.set(enc.encode(tag.slice(0, 4)), base);
    dv.setUint32(base + 4, offset >>> 0, true);
    dv.setUint32(base + 8, length >>> 0, true);
    const partCrc =
      !external && length > 0 && offset + length <= body.length
        ? crc16Ccitt(0xffff, body.subarray(offset, offset + length))
        : 0;
    dv.setUint32(base + 12, partCrc, true);
  };

  writeEntry(1, "FIRM", firmOffset, firmwareLen);
  writeEntry(2, "TONE", toneOffset, toneLen);
  writeEntry(3, "EQ2P", eqOffset, eqLen);
  writeEntry(4, "OTAP", otapOffset, otapLen);
  if (includePsmp) {
    writeEntry(5, "PSMP", psmpOffset, 0x4000, true);
  }

  // Finalize outer CONFIG header body length + CRC-16/CCITT
  const hdv = new DataView(full.buffer);
  hdv.setUint32(0x10, bodyLength >>> 0, true);
  hdv.setUint16(0x14, crc16Ccitt(0xffff, body), true);

  return new File([full], `Huilian_${chipId}_v${version}_demo.up`, {
    type: "application/octet-stream",
  });
}
