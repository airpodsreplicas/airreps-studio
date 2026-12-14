/**
 * Read-only active-firmware SHA-256 verification over Airoha RACE (`0x0431`).
 *
 * Queries `RACE_STORAGE_GET_PARTITION_SHA256` (`0x0431`) on internal SPI flash
 * (`storageType = 0`) for the immutable active CM4 (`0x001CA000`, FOTA mover[1])
 * and ROFS chimes (`0x0046F000`, FOTA mover[3]) partitions, then compares the
 * cryptographic digests against `COMMUNITY_FIRMWARES` in `models.ts`.
 *
 * Verified against AB1571AM `race_cmd_storage` (`0x0400..0x0433`): `0x0431` calls
 * `hal_flash_read` directly (masking bit 27 / `0x08000000`) with no staging-only
 * restriction, and `role = 1` relays the hash request to the AWS partner bud.
 * Never writes to flash or NVDM.
 */

import {
  type PeerDestination,
  RACE_CMD,
  RACE_TYPE_INDICATION,
  RACE_TYPE_RESPONSE,
  type RaceClient,
  buildRaceFrame,
  toHex,
} from "./race";
import { extractProjectCode } from "./fota";
import {
  COMMUNITY_FIRMWARES,
  type CommunityFirmwareEntry,
  SUPPORTED_MODELS,
} from "./models";

const YFY_NVKEY_FW_VERSION = 0xfc06;

export type FirmwareVerificationStatus =
  | "latest"
  | "outdated-community"
  | "stock"
  | "unrecognized"
  | "unsupported";

export interface FirmwareVerificationResult {
  status: FirmwareVerificationStatus;
  matchedEntry: CommunityFirmwareEntry | null;
  latestRecommended: CommunityFirmwareEntry | null;
  cm4Sha256: string | null;
  rofsSha256: string | null;
  partnerMatchesAgent: boolean | null;
  partnerCm4Sha256?: string | null;
  partnerRofsSha256?: string | null;
  detail: string;
}

export interface VerifyInstalledFirmwareOptions {
  /** Reported firmware version (e.g. NVKEY 0xFC06); read on demand if omitted. */
  firmwareVersion?: string | null;
  /** Explicit catalog model ID override (e.g. "pro3-v7-tb", "pro2-v53-tb"). */
  modelId?: string | null;
  /** Also hash the AWS partner bud (`role = 1`) when a peer is linked (default: true). */
  checkPartner?: boolean;
  /** Known AWS peer destination; queried via `0x0D00` if omitted while `checkPartner` is true. */
  peer?: PeerDestination | null;
  /** Airoha storage type (`0` = internal SPI flash). */
  storageType?: number;
  /** Optional per-query timeout override in milliseconds (useful in tests). */
  timeoutMs?: number;
}

function u32le(buf: Uint8Array, offset: number): number {
  return (
    (buf[offset] |
      (buf[offset + 1] << 8) |
      (buf[offset + 2] << 16) |
      (buf[offset + 3] << 24)) >>>
    0
  );
}

function decodeAscii(bytes: Uint8Array | null): string | null {
  if (!bytes || bytes.length === 0) return null;
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  if (end === 0) return null;
  let s = "";
  for (let i = 0; i < end; i++) {
    const b = bytes[i];
    if (b >= 32 && b < 127) s += String.fromCharCode(b);
  }
  return s.trim() || null;
}

/**
 * Build a read-only `RACE_STORAGE_GET_PARTITION_SHA256` (`0x0431`) request frame.
 * Payload layout: `[storageType(1), role(1), addr LE32, length LE32]`.
 */
export function buildPartitionSha256Frame(
  role: 0 | 1,
  addr: number,
  length: number,
  storageType = 0,
): Uint8Array {
  const payload = new Uint8Array(10);
  const dv = new DataView(payload.buffer);
  payload[0] = storageType & 0xff;
  payload[1] = role & 0xff;
  dv.setUint32(2, addr >>> 0, true);
  dv.setUint32(6, length >>> 0, true);
  return buildRaceFrame(RACE_CMD.STORAGE_PARTITION_SHA256, payload);
}

/**
 * Query a single active flash region SHA-256 over RACE `0x0431`.
 *
 * Returns a lowercase 64-character SHA-256 hex string on success, or `null` if the
 * command is unsupported, rejected with a non-zero status, or times out.
 */
export async function queryPartitionSha256(
  race: RaceClient,
  role: 0 | 1,
  addr: number,
  length: number,
  options?: { storageType?: number; timeoutMs?: number },
): Promise<string | null> {
  const storageType = options?.storageType ?? 0;
  const targetAddr = addr >>> 0;
  const timeoutMs =
    options?.timeoutMs ?? Math.max(8000, Math.ceil(length / 65536) * 1000);

  try {
    const frame = await race.request(
      buildPartitionSha256Frame(role, targetAddr, length, storageType),
      (f) => {
        if (f.cmd !== RACE_CMD.STORAGE_PARTITION_SHA256) return false;
        // Real AB1571AM sends a 1-byte 0x5B status response first; a non-zero status
        // means no 0x5D indication will ever follow, so fail fast instead of timing out.
        if (f.type === RACE_TYPE_RESPONSE) {
          return f.payload.length >= 1 && f.payload[0] !== 0;
        }
        if (f.type !== RACE_TYPE_INDICATION) return false;
        return (
          f.payload.length < 7 ||
          (f.payload[2] === role && u32le(f.payload, 3) === targetAddr)
        );
      },
      timeoutMs,
    );

    if (
      frame.type === RACE_TYPE_INDICATION &&
      frame.payload[0] === 0 &&
      frame.payload.length >= 43
    ) {
      return toHex(frame.payload.subarray(11, 43)).toLowerCase();
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Resolve a catalog `modelId` (e.g. `"pro3-v7-tb"` or `"pro2-v53-tb"`) from either an
 * explicit override or the device's YFY firmware version string (`S865`, `S705`).
 */
export function resolveModelIdForVerification(options: {
  modelId?: string | null;
  firmwareVersion?: string | null;
}): { modelId: string | null; projectCode: string | null } {
  const projectCode = extractProjectCode(options.firmwareVersion);
  if (options.modelId) {
    return { modelId: options.modelId, projectCode };
  }
  if (!projectCode) {
    return { modelId: null, projectCode: null };
  }
  const spec = SUPPORTED_MODELS.find((m) => m.yfyProject === projectCode);
  return { modelId: spec?.id ?? null, projectCode };
}

/**
 * Cryptographically verify the firmware currently installed on connected Airoha YFY buds
 * by hashing active CM4 + ROFS flash partitions via `RACE 0x0431` and matching against
 * the bundled `COMMUNITY_FIRMWARES` catalog.
 */
export async function verifyInstalledFirmware(
  race: RaceClient,
  options: VerifyInstalledFirmwareOptions = {},
): Promise<FirmwareVerificationResult> {
  const storageType = options.storageType ?? 0;
  const checkPartner = options.checkPartner ?? true;

  let firmwareVersion = options.firmwareVersion;
  if (firmwareVersion === undefined && !options.modelId) {
    firmwareVersion = decodeAscii(
      await race.readNvkey(YFY_NVKEY_FW_VERSION, 1200).catch(() => null),
    );
    if (!firmwareVersion && race.localReadTimedOut) {
      throw new Error("Reconnect the earbuds to read the model and verify firmware.");
    }
  }

  const { modelId, projectCode } = resolveModelIdForVerification({
    modelId: options.modelId,
    firmwareVersion,
  });

  const catalogEntries = modelId
    ? COMMUNITY_FIRMWARES.filter(
        (e) => e.modelId === modelId && Boolean(e.activePartitions),
      )
    : [];
  const latestRecommended =
    catalogEntries.find((e) => e.recommended) ??
    catalogEntries.find((e) => e.channel === "community-mod") ??
    null;

  if (!modelId || catalogEntries.length === 0) {
    return {
      status: "unsupported",
      matchedEntry: null,
      latestRecommended: null,
      cm4Sha256: null,
      rofsSha256: null,
      partnerMatchesAgent: null,
      detail: projectCode
        ? `No active-flash SHA-256 catalog entries are available for project ${projectCode}.`
        : "Could not identify a supported AB1571AM model (S865 / S705) for SHA-256 verification.",
    };
  }

  const layout = (latestRecommended ?? catalogEntries[0]).activePartitions!;
  const modelName =
    SUPPORTED_MODELS.find((m) => m.id === modelId)?.name ?? modelId;

  // Query ROFS (200 KB) first so devices without 0x0431 fail fast before hashing 1.69 MB CM4.
  const rofsSha256 = await queryPartitionSha256(
    race,
    0,
    layout.rofs.addr,
    layout.rofs.length,
    { storageType, timeoutMs: options.timeoutMs },
  );
  if (!rofsSha256) {
    return {
      status: "unsupported",
      matchedEntry: null,
      latestRecommended,
      cm4Sha256: null,
      rofsSha256: null,
      partnerMatchesAgent: null,
      detail:
        "Earbuds did not support RACE 0x0431 active-flash SHA-256 hashing.",
    };
  }

  const cm4Sha256 = await queryPartitionSha256(
    race,
    0,
    layout.cm4.addr,
    layout.cm4.length,
    { storageType, timeoutMs: options.timeoutMs },
  );
  if (!cm4Sha256) {
    return {
      status: "unsupported",
      matchedEntry: null,
      latestRecommended,
      cm4Sha256: null,
      rofsSha256,
      partnerMatchesAgent: null,
      detail:
        "Earbuds hashed ROFS but did not return a valid CM4 SHA-256 over RACE 0x0431.",
    };
  }

  const matchedEntry =
    catalogEntries.find((entry) => {
      const p = entry.activePartitions!;
      return (
        p.cm4.addr === layout.cm4.addr &&
        p.cm4.length === layout.cm4.length &&
        p.rofs.addr === layout.rofs.addr &&
        p.rofs.length === layout.rofs.length &&
        p.cm4.sha256.toLowerCase() === cm4Sha256 &&
        p.rofs.sha256.toLowerCase() === rofsSha256
      );
    }) ?? null;

  let partnerMatchesAgent: boolean | null = null;
  let partnerCm4Sha256: string | null = null;
  let partnerRofsSha256: string | null = null;

  if (checkPartner) {
    const peer =
      options.peer !== undefined
        ? options.peer
        : await race.getPeerDestination(1200);
    if (peer) {
      partnerRofsSha256 = await queryPartitionSha256(
        race,
        1,
        layout.rofs.addr,
        layout.rofs.length,
        { storageType, timeoutMs: options.timeoutMs },
      );
      if (partnerRofsSha256) {
        partnerCm4Sha256 = await queryPartitionSha256(
          race,
          1,
          layout.cm4.addr,
          layout.cm4.length,
          { storageType, timeoutMs: options.timeoutMs },
        );
      }
      if (partnerRofsSha256 && partnerCm4Sha256) {
        partnerMatchesAgent =
          partnerCm4Sha256 === cm4Sha256 && partnerRofsSha256 === rofsSha256;
      }
    }
  }

  let status: FirmwareVerificationStatus;
  let detail: string;

  if (matchedEntry) {
    if (matchedEntry.channel === "official") {
      status = "stock";
      detail = latestRecommended
        ? `Verified stock firmware (${matchedEntry.version}). Recommended community update available: ${latestRecommended.version}.`
        : `Verified stock firmware (${matchedEntry.version}).`;
    } else if (latestRecommended && matchedEntry.id === latestRecommended.id) {
      status = "latest";
      detail = `Verified latest recommended community firmware (${matchedEntry.version}).`;
    } else {
      status = "outdated-community";
      detail = latestRecommended
        ? `Verified older/alternate community firmware (${matchedEntry.version}). Latest recommended build is ${latestRecommended.version}.`
        : `Verified community firmware (${matchedEntry.version}).`;
    }
  } else {
    status = "unrecognized";
    const cm4OnlyMatch = catalogEntries.find(
      (e) => e.activePartitions!.cm4.sha256.toLowerCase() === cm4Sha256,
    );
    if (cm4OnlyMatch) {
      detail = `CM4 matches ${cm4OnlyMatch.version}, but ROFS chimes SHA-256 is unrecognized (custom chime pack or older revision).`;
    } else {
      const verSuffix = firmwareVersion
        ? ` (reported version: ${firmwareVersion})`
        : "";
      detail = `Active flash SHA-256 did not match any cataloged ${modelName} build${verSuffix}.`;
    }
  }

  if (partnerMatchesAgent === false) {
    detail +=
      " Warning: partner bud flash SHA-256 does not match the primary bud — re-flash both buds to sync.";
  } else if (partnerMatchesAgent === true) {
    detail += " Both earbuds match.";
  }

  return {
    status,
    matchedEntry,
    latestRecommended,
    cm4Sha256,
    rofsSha256,
    partnerMatchesAgent,
    partnerCm4Sha256,
    partnerRofsSha256,
    detail,
  };
}
