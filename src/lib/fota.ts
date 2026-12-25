/**
 * Airoha AB157x Dual-Bud TWS FOTA package parser, SHA-256 verifier,
 * FlyCC manifest parser, and RACE flasher state machine.
 *
 * Package format & RACE stages verified directly from:
 *   - Official `V310.1.865.10_fota.bin`
 *   - Bootloader `bl_fota_move_data` in `v7tb-reference-8B41-full.bin`
 *   - FlyCC `YFY157xTwsFotaFragment.java` & `libfota1568`
 */

import {
  AWS_PEER_TYPE,
  type PeerDestination,
  RACE_CMD,
  RACE_TYPE_INDICATION,
  RACE_TYPE_REQUEST,
  RACE_TYPE_RESPONSE,
  RaceClient,
  type RaceFrame,
  buildRaceFrame,
  RACE_HEAD_FOTA,
  toHex,
} from "./race";
import {
  type MaxFlashGuard,
  evaluateMaxLayout,
  flashOffset,
  readMaxLayout,
  verifyPinnedOfficialMaxPackage,
} from "./maxLayout";
import {
  acceptStagedCopy,
  buildStagedPages,
  countStagedPages,
  mayContinueFrom,
  mayResume,
  planResume,
  rejectStagedCopy,
  stagedPageReader,
} from "./fotaResume";

export const FLYCC_AB157X_BASE_URL =
  "http://twsfota.198509.xyz/tws_fota_bin/AB157x/";

export interface FotaMover {
  srcOffset: number;
  length: number;
  dstAddress: number;
}

export type AirohaChipFamily =
  | "AB1562"
  | "AB1568"
  | "AB157x"
  | "AB155x"
  | "unknown";

export interface FotaPackageInfo {
  fileSize: number;
  headerSha256: string;
  computedSha256: string;
  sha256Valid: boolean;
  compressionType: number;
  version: string | null;
  targetProject: string | null;
  targetChip: string | null;
  targetBoard: string | null;
  movers: FotaMover[];
  regionShaCount: number;
  /** Per-mover uncompressed partition SHA-256 digests parsed from TLV 0x0014. */
  regionShas: string[];
  nvdmIncompatible: boolean;
  isAB1571Compatible: boolean;
  /** True for any recognized Airoha FOTA image (AB155x / AB1562 / AB1565 / AB1568 / AB157x). */
  isAirohaFotaCompatible: boolean;
  /** Parsed Airoha silicon family for safe cross-chipset gating. */
  chipFamily: AirohaChipFamily;
}

export function classifyAirohaChipFamily(
  chip: string | null | undefined,
): AirohaChipFamily {
  if (!chip) return "unknown";
  const u = chip.toUpperCase();
  // "AB157X" covers what the earbuds themselves report in build info ("ab157x_evk").
  if (/AB157[\dX]|AB158[\dX]/.test(u)) return "AB157x";
  if (/AB156[58]|MT\d{4}/.test(u)) return "AB1568";
  if (/AB156[123]/.test(u)) return "AB1562";
  if (/AB155\d/.test(u)) return "AB155x";
  return "unknown";
}

/**
 * True when a parsed Airoha FOTA package only writes the ROFS chime/voice-prompt
 * partition (leaving the OS/CM4 partition and its 0x1C07 version string untouched).
 */
export function isRofsOnlyFotaPackage(
  pkg: Pick<FotaPackageInfo, "movers" | "version"> | null | undefined,
): boolean {
  if (!pkg) return false;
  if (pkg.movers.length === 1) {
    const dst = pkg.movers[0].dstAddress;
    if (dst === 0x1ea000 || dst === 0x1a6000 || dst === 0x46f000) return true;
  }
  return Boolean(pkg.version && /(?:^|[._-])FS$/i.test(pkg.version.trim()));
}

/**
 * Projects built from two independent chips, one per ear cup, with different left and
 * right images. They report as an AirPods Max style headset but must be flashed as a pair.
 */
const DUAL_CUP_PROJECTS = new Set(["H25"]);

export function isDualCupProject(project: string | null | undefined): boolean {
  return Boolean(project && DUAL_CUP_PROJECTS.has(project.trim().toUpperCase()));
}

/**
 * Detect whether a BullSuper / Airoha FOTA filename or version string hints Left vs Right bud
 * (e.g. `G3P_A17_V204_20220322_L_FotaPackage.bin` / `..._R_FotaPackage.bin`).
 */
export function detectFotaSideHint(
  filename?: string | null,
  pkg?: Pick<FotaPackageInfo, "version" | "targetBoard"> | null,
): "left" | "right" | null {
  const haystacks = [filename ?? "", pkg?.version ?? "", pkg?.targetBoard ?? ""];
  for (const h of haystacks) {
    if (!h) continue;
    if (/(?:^|[_\-\s.])(L|LEFT)(?:[_\-\s.]|$)/i.test(h)) return "left";
    if (/(?:^|[_\-\s.])(R|RIGHT)(?:[_\-\s.]|$)/i.test(h)) return "right";
  }
  return null;
}

/**
 * Extract the YFY project code (e.g. `S865` for Pro 3 V7 TB, `S705` for Pro 2 V5.3 TB,
 * `S505` for Pro 2 V5.2 TB, `H20`/`H230` for AirPods Max) from a firmware version string,
 * company tag (`S505_cc ultra`), or official filename (`S505_cc ultra_AB1562AE_V310.6.505.153_left_FotaPackage.bin`).
 */
export function extractProjectCode(version: string | null | undefined): string | null {
  if (!version) return null;
  const trimmed = version.trim();
  const explicitPrefix = /^(S\d{2,4}|F01|H\d{2,3})(?:[_\s-]|$)/i.exec(trimmed);
  if (explicitPrefix) return explicitPrefix[1].toUpperCase();
  const dotted = /V?(\d+)\.(\d+)\.(\d+)\.(\d+)/i.exec(trimmed);
  if (dotted) {
    const [, major, , projNum] = dotted;
    if (projNum === "1") return "F01";
    if (
      major === "152" ||
      projNum === "20" ||
      projNum === "22" ||
      projNum === "230" ||
      (projNum === "25" && (major === "31" || major === "310"))
    ) {
      return `H${projNum}`;
    }
    return `S${projNum}`;
  }
  const parts = trimmed.split(".");
  if (parts.length < 4 || !/^\d+$/.test(parts[2])) return null;
  return parts[2] === "1" ? "F01" : `S${parts[2]}`;
}

/**
 * AB1562F/U/A earbuds with 2 MB of flash. A package is parked where their sounds are stored,
 * because nothing else is big enough, and the maker ships those sounds as a separate raw image
 * that its own app writes afterwards. Studio cannot write that image yet, so an update leaves
 * the earbuds without chimes. Seen on a real S52: `.125` to `.128` in Studio, chime gone
 * (AR-NB65Y6), while the same owner's untouched `.29` still has it (AR-Q4EM24). The others have
 * the same package layout and the same separate image on the maker's server.
 */
const SOUND_WIPING_PROJECTS = new Set(["S25", "S30", "S32", "S52", "S230", "S400", "S410"]);

/** Whether installing a package on this project erases the earbuds' sounds for good. */
export function updateWipesSounds(project: string | null | undefined): boolean {
  return SOUND_WIPING_PROJECTS.has((project ?? "").trim().toUpperCase());
}

export interface FotaProjectMatch {
  ok: boolean;
  deviceProject: string | null;
  pkgProject: string | null;
  reason?: string;
  /**
   * Set when the only problem is that the earbuds did not report a project while the
   * package names one. The caller may then offer the recovery override: the owner types
   * this exact project code to state which model they are recovering.
   */
  recoveryToken?: string;
  /** True when `ok` comes from the typed recovery confirmation, not from a device match. */
  viaRecoveryOverride?: boolean;
}

/** Compare a typed recovery confirmation against the code it must name (case-insensitive). */
export function matchesRecoveryConfirmation(
  typed: string | null | undefined,
  token: string | null | undefined,
): boolean {
  if (!typed || !token) return false;
  return typed.trim().toUpperCase() === token.trim().toUpperCase();
}

/**
 * Hard safety check preventing cross-model flashing (e.g. flashing Pro 3 V7 TB `S865`
 * firmware onto AirPods Pro 2 V5.3 TB `S705`, which share AB1571AM silicon but differ in
 * acoustics, sensors, and board layout).
 *
 * `fallbackPkgHint` (e.g. the loaded filename or official OTA project code) is only used
 * when older AB1562 packages omit a real version in TLV `0x0013` (storing the placeholder
 * `"version_string"` instead).
 *
 * An unknown device project is a refusal, never a pass: the three AB1571AM models (S865,
 * S705, S605) carry identical chip and board identifiers, so the project code is the only
 * thing that separates their packages. Earbuds that cannot report a version (for example
 * after an interrupted or wrong update) stay recoverable through `recoveryConfirmation`:
 * the owner types the project code the package is for. That names one model, it is not a
 * general bypass, and it never overrides a mismatch the earbuds did report.
 */
export function checkFotaProjectMatch(
  deviceVersion: string | null | undefined,
  pkgVersion: string | null | undefined,
  fallbackPkgHint?: string | null,
  deviceCompanyHint?: string | null,
  recoveryConfirmation?: string | null,
): FotaProjectMatch {
  const deviceProject =
    extractProjectCode(deviceCompanyHint) ?? extractProjectCode(deviceVersion);
  const pkgProject =
    extractProjectCode(pkgVersion) ?? extractProjectCode(fallbackPkgHint);
  if (updateWipesSounds(pkgProject)) {
    return {
      ok: false,
      deviceProject,
      pkgProject,
      reason: `Installing a ${pkgProject} package erases the sounds on these earbuds, and Studio cannot put them back yet. Nothing was written.`,
    };
  }
  if (!deviceProject) {
    if (!pkgProject) {
      return {
        ok: false,
        deviceProject: null,
        pkgProject: null,
        reason:
          "Neither the earbuds nor this package report a model code, so Studio cannot check that they belong together. Nothing was written.",
      };
    }
    if (matchesRecoveryConfirmation(recoveryConfirmation, pkgProject)) {
      return {
        ok: true,
        deviceProject: null,
        pkgProject,
        recoveryToken: pkgProject,
        viaRecoveryOverride: true,
      };
    }
    return {
      ok: false,
      deviceProject: null,
      pkgProject,
      recoveryToken: pkgProject,
      reason: `The earbuds did not report their model, so Studio cannot confirm that this ${pkgProject} package is for them. Nothing was written.`,
    };
  }
  if (!pkgProject) {
    return {
      ok: false,
      deviceProject,
      pkgProject: null,
      reason: `Package doesn’t declare a project code matching your earbuds (${deviceProject}).`,
    };
  }
  if (deviceProject !== pkgProject) {
    return {
      ok: false,
      deviceProject,
      pkgProject,
      reason: `Wrong model: this firmware is for ${pkgProject}, but your earbuds are ${deviceProject}. Flashing cross-model firmware can brick your earbuds.`,
    };
  }
  return { ok: true, deviceProject, pkgProject };
}

export interface CatalogCompatibilityInput {
  sessionChipset: "yfy" | "huilian" | "hr" | "bluetrum" | null;
  connectedProject: string | null;
  /** Connected HR BullSuper `deviceType` (first 5 segments of `VER=`, e.g. `A5G_BY_G23_M03_EQ2`). */
  connectedHrDeviceType?: string | null;
  /** Connected Huilian `product_mode` from `C0 04` (e.g. `"H2S Ultra"`, `"H2SPro"`, `"A10"`, `"A8"`, `"A6 Pro"`). */
  connectedHuilianProductMode?: string | null;
  entryChipset:
    | "airoha-yfy"
    | "airoha-hr"
    | "huilian"
    | "bluetrum"
    | "unknown"
    | null
    | undefined;
  entryProject: string | null | undefined;
  /** Exact HR BullSuper `deviceType` required by an HR catalog entry. */
  entryHrDeviceType?: string | null;
  /** Exact Huilian `product_mode` required by a Huilian catalog entry. */
  entryHuilianProductMode?: string | null;
}

function normalizeHuilianModeTag(s: string): string {
  return s.replace(/[\s_-]+/g, "").toLowerCase();
}

/**
 * Determine whether a firmware catalog entry is compatible with the currently connected
 * earbuds. Prevents loading TigerBuilder (`airoha-yfy`) FOTA binaries onto HR (BullSuper)
 * or Huilian sessions, enforces exact BullSuper `deviceType` profile locks on HR community
 * patches, enforces strict `product_mode` locks on Huilian `.up` builds, and blocks
 * cross-project TigerBuilder flashing (e.g. S865 vs S705).
 */
export function isCatalogEntryCompatible(
  input: CatalogCompatibilityInput,
): boolean {
  const {
    sessionChipset,
    connectedProject,
    connectedHrDeviceType,
    connectedHuilianProductMode,
    entryChipset,
    entryProject,
    entryHrDeviceType,
    entryHuilianProductMode,
  } = input;
  if (!sessionChipset) return true;
  if (sessionChipset === "hr") {
    if (entryChipset !== "airoha-hr") return false;
    if (entryHrDeviceType) {
      if (!connectedHrDeviceType) return false;
      return (
        connectedHrDeviceType.trim().toUpperCase() ===
        entryHrDeviceType.trim().toUpperCase()
      );
    }
    return true;
  }
  if (sessionChipset === "huilian") {
    if (entryChipset !== "huilian") return false;
    if (entryHuilianProductMode) {
      if (!connectedHuilianProductMode) return false;
      return (
        normalizeHuilianModeTag(connectedHuilianProductMode) ===
        normalizeHuilianModeTag(entryHuilianProductMode)
      );
    }
    return true;
  }
  if (sessionChipset === "bluetrum") {
    return entryChipset === "bluetrum";
  }
  if (entryChipset && entryChipset !== "airoha-yfy") {
    return false;
  }
  if (!connectedProject || !entryProject) return true;
  return entryProject === connectedProject;
}

export interface FotaProgress {
  stage:
    | "preflight"
    | "query-partition"
    | "start-transaction"
    | "erase"
    | "program"
    | "integrity-check"
    | "ready-to-commit"
    | "committing"
    | "complete";
  percent: number;
  message: string;
  pagesWritten?: number;
  pagesTotal?: number;
}

/**
 * Airoha FOTA page CRC-8, exactly as FlyCC's `com.airoha.libutils.CRC8` computes it for
 * `StoragePageData`: table-driven CRC-8 (poly 0x31, init 0x00), then the 8-bit result is
 * BIT-REVERSED (its `ByteReverse_Table` nibble swap). Without the reversal every 0x0402
 * page write is rejected with status 0x0A.
 */
const CRC8_TABLE = (() => {
  const table = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    let crc = i;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 0x80) !== 0 ? ((crc << 1) ^ 0x31) & 0xff : (crc << 1) & 0xff;
    }
    table[i] = crc;
  }
  return table;
})();
const NIBBLE_REVERSE = [0, 8, 4, 12, 2, 10, 6, 14, 1, 9, 5, 13, 3, 11, 7, 15];

export function crc8Airoha(data: Uint8Array): number {
  let crc = 0;
  for (let i = 0; i < data.length; i++) {
    crc = CRC8_TABLE[(crc ^ data[i]) & 0xff];
  }
  return (NIBBLE_REVERSE[crc >> 4] | (NIBBLE_REVERSE[crc & 0x0f] << 4)) & 0xff;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  return toHex(new Uint8Array(digest));
}

function readAscii(bytes: Uint8Array): string {
  let end = bytes.length;
  while (end > 0 && (bytes[end - 1] === 0 || bytes[end - 1] === 0xff)) end--;
  let s = "";
  for (let i = 0; i < end; i++) {
    const b = bytes[i];
    if (b >= 32 && b < 127) s += String.fromCharCode(b);
  }
  return s.trim();
}

// Payload hashes from the AB1562AE iCloud beta withdrawn in cd70531. The S505 (Pro 2 V5.2 TB) half
// came back as a tester build after two owners confirmed it on three real pairs.
// The supported chime packs use the same base versions but different payloads.
const WITHDRAWN_ICLOUD_PAYLOADS = new Set([
  // H25, left and right
  "30a22cd1b4d8459f9d88e3fe0e55355bb6812d829367447621829b7cec6f264c",
  "777e22579b7ce0a12049111de61030ce1e58c5860b8db6882fc63293d84d2e4a",
]);

/** Shared by file import and flash preflight, including previously downloaded files. */
export async function parseFotaPackage(data: Uint8Array): Promise<FotaPackageInfo> {
  const pkg = await inspectFotaPackage(data);
  if (WITHDRAWN_ICLOUD_PAYLOADS.has(pkg.computedSha256)) {
    throw new Error(
      "This iCloud Connect beta was withdrawn after reports of device problems. Choose a current package from the firmware catalog.",
    );
  }
  return pkg;
}

/** Read-only inspection for the offline build verifier. Does not authorize installation. */
export async function inspectFotaPackage(data: Uint8Array): Promise<FotaPackageInfo> {
  if (data.length < 0x1100) {
    throw new Error("File is too small to be a valid Airoha FOTA package.");
  }

  const headerSha256 = toHex(data.slice(0, 32));
  const computedSha256 = await sha256Hex(data.slice(0x100));
  const sha256Valid = headerSha256 === computedSha256;

  let compressionType = -1;
  let version: string | null = null;
  let targetChip: string | null = null;
  let targetBoard: string | null = null;
  const movers: FotaMover[] = [];
  let regionShaCount = 0;
  const regionShas: string[] = [];
  let nvdmIncompatible = false;

  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let off = 0x100;
  while (off + 4 <= Math.min(data.length, 0x1000)) {
    const rtype = dv.getUint16(off, true);
    const rlen = dv.getUint16(off + 2, true);
    if (rtype === 0xffff || rtype === 0 || off + 4 + rlen > 0x1000) {
      break;
    }
    const val = data.slice(off + 4, off + 4 + rlen);
    const vdv = new DataView(val.buffer, val.byteOffset, val.byteLength);

    if (rtype === 0x0011 && val.length >= 2) {
      compressionType = val[0];
    } else if (rtype === 0x0013) {
      version = readAscii(val);
    } else if (rtype === 0x0012 && val.length >= 4) {
      const count = vdv.getUint32(0, true);
      for (let i = 0; i < count && 4 + (i + 1) * 12 <= val.length; i++) {
        movers.push({
          srcOffset: vdv.getUint32(4 + i * 12, true),
          length: vdv.getUint32(4 + i * 12 + 4, true),
          dstAddress: vdv.getUint32(4 + i * 12 + 8, true),
        });
      }
    } else if (rtype === 0x0014 && val.length >= 4) {
      regionShaCount = vdv.getUint32(0, true);
      for (let i = 0; i < regionShaCount && 4 + (i + 1) * 32 <= val.length; i++) {
        regionShas.push(toHex(val.subarray(4 + i * 32, 4 + (i + 1) * 32)));
      }
    } else if (rtype === 0x0020) {
      targetChip = readAscii(val);
    } else if (rtype === 0x0021) {
      targetBoard = readAscii(val);
    } else if (rtype === 0x00f0 && val.length >= 1) {
      nvdmIncompatible = val[0] !== 0;
    }

    off += 4 + rlen;
  }

  const isAB1571Compatible = Boolean(targetChip && /AB1571/i.test(targetChip));
  const chipFamily = classifyAirohaChipFamily(targetChip);
  // Older AB1562 FOTA bins sometimes omit TLV 0x0020 (targetChip), so accept valid SHA-256 + movers too.
  const isAirohaFotaCompatible =
    chipFamily !== "unknown" || (sha256Valid && movers.length > 0);
  const targetProject = extractProjectCode(version);

  return {
    fileSize: data.length,
    headerSha256,
    computedSha256,
    sha256Valid,
    compressionType,
    version,
    targetProject,
    targetChip,
    targetBoard,
    movers,
    regionShaCount,
    regionShas,
    nvdmIncompatible,
    isAB1571Compatible,
    isAirohaFotaCompatible,
    chipFamily,
  };
}

/**
 * Parse a FlyCC XML `fota` manifest (`<properties><entry key="V310.1.865.8">V310.1.865.10_fota</entry></properties>`).
 */
export function parseFlyccFotaManifest(xml: string): Record<string, string> {
  const entries: Record<string, string> = {};
  const regex = /<entry\s+key="([^"]+)">([^<]+)<\/entry>/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(xml)) !== null) {
    entries[m[1].trim()] = m[2].trim();
  }
  return entries;
}

/** Chip and download folder per FlyCC project, as the vendor's own tree names them. */
const FLYCC_PROJECT_CHIPS: Record<string, { chip: string; baseDir: string }> = {
  S865: { chip: "AB1571AM", baseDir: "tws_fota_bin/AB157x/" },
  S705: { chip: "AB1571AM", baseDir: "tws_fota_bin/AB157x/" },
  S605: { chip: "AB1571AM", baseDir: "tws_fota_bin/AB157x/" },
  F01: { chip: "AB1571", baseDir: "tws_fota_bin/AB157x/" },
  S505: { chip: "AB1562AE", baseDir: "tws_fota_bin/" },
  S82: { chip: "AB1563E", baseDir: "tws_fota_bin/" },
  S62: { chip: "AB1563E", baseDir: "tws_fota_bin/" },
  S65: { chip: "AB1562E", baseDir: "tws_fota_bin/" },
  H25: { chip: "AB1562AE", baseDir: "tws_fota_bin/" },
  S400: { chip: "AB1562U", baseDir: "tws_fota_bin/" },
  S305: { chip: "AB1562AE", baseDir: "tws_fota_bin/" },
  S45: { chip: "AB1562E", baseDir: "tws_fota_bin/" },
  S235: { chip: "AB1562E", baseDir: "tws_fota_bin/" },
  H230: { chip: "AB1561M", baseDir: "headset_fota_bin/" },
  H23: { chip: "AB1561M", baseDir: "headset_fota_bin/" },
  H22: { chip: "AB1561M", baseDir: "headset_fota_bin/" },
  H21: { chip: "AB1561M", baseDir: "headset_fota_bin/" },
  H20: { chip: "AB1561M", baseDir: "headset_fota_bin/" },
};

/** The chip a FlyCC project is built on, or null for a project this app has no record of. */
export function knownChipForProject(
  project: string | null | undefined,
): string | null {
  if (!project) return null;
  return FLYCC_PROJECT_CHIPS[project.trim().toUpperCase()]?.chip ?? null;
}

export interface DeviceChipEvidence {
  /**
   * Strings the connected device itself sent: SDK version, build info lines and the
   * FOTA module name. Each is classified on its own, never as one joined blob.
   */
  reported: ReadonlyArray<string | null | undefined>;
  /** FlyCC project the device reported, or null when it reported none. */
  project: string | null | undefined;
}

export interface DeviceChipVerdict {
  family: AirohaChipFamily;
  /** Where the answer came from; "none" means nothing identified the chip. */
  source: "device" | "project" | "none";
}

/**
 * Work out which Airoha family the connected device is.
 *
 * What the device says about itself comes first. When it names no chip, the project it
 * reported decides, through the same table the vendor download paths use. A model card's
 * display label is never an input: one card can cover projects on different chips (the
 * AirPods 4 card covers S605 on AB1571AM and S62/S65 on AB156x), and parsing its label
 * made every S62 and S65 look like an AB1571 device, so no package could pass the chip check.
 *
 * Device strings that name two different families cancel out and the project decides.
 */
export function resolveDeviceChipFamily(
  evidence: DeviceChipEvidence,
): DeviceChipVerdict {
  const reported = new Set<AirohaChipFamily>();
  for (const text of evidence.reported) {
    const family = classifyAirohaChipFamily(text);
    if (family !== "unknown") reported.add(family);
  }
  if (reported.size === 1) {
    return { family: [...reported][0], source: "device" };
  }
  const fromProject = classifyAirohaChipFamily(
    knownChipForProject(evidence.project),
  );
  if (fromProject !== "unknown") {
    return { family: fromProject, source: "project" };
  }
  return { family: "unknown", source: "none" };
}

/**
 * Derive the official FlyCC FOTA server URLs for a given YFY firmware version
 * (e.g. `V310.1.865.8` → `S865/AB1571AM`, `31.6.505.109` → `S505/AB1562AE`).
 */
export function getFlyccFotaUrls(
  currentVersion: string,
  companyHint?: string | null,
): {
  project: string;
  chip: string;
  manifestUrl: string;
  buildBinUrl: (folderName: string) => string;
} | null {
  const project =
    extractProjectCode(companyHint) ?? extractProjectCode(currentVersion);
  if (!project) return null;
  const dotted = /V?(\d+)\.(\d+)\.(\d+)\.(\d+)/i.exec(currentVersion.trim());
  const minor = dotted?.[2] ?? "";
  const known = FLYCC_PROJECT_CHIPS[project];
  const chip =
    known?.chip ?? (minor.startsWith("77") ? "AB1577S" : "AB1571AM");
  const baseDir = known?.baseDir ?? "tws_fota_bin/AB157x/";

  const base = `http://twsfota.198509.xyz/${baseDir}${project}/${chip}/`;
  return {
    project,
    chip,
    manifestUrl: `${base}fota`,
    buildBinUrl: (folderName: string) => {
      const shortName = folderName.endsWith("_fota")
        ? folderName.slice(0, -"_fota".length)
        : folderName;
      return `${base}${folderName}/${shortName}_fota.bin`;
    },
  };
}

function isAllFF(page: Uint8Array): boolean {
  for (let i = 0; i < page.length; i++) {
    if (page[i] !== 0xff) return false;
  }
  return true;
}

/** FlyCC Active-mode FOTA: `pageCountOfWriteFlashCmd = 2`. */
const PAGES_PER_WRITE = 2;
const SECTOR = 4096;
/** Gap between dual-erase commands; widened after the buds report busy. */
const ERASE_PACE_MS = 40;
const ERASE_PACE_BUSY_MS = 250;

/** FotaModeId (libfota1568): 0 background, 1 active, 2 adaptive. Active = no throttling needed. */
const FOTA_MODE_ACTIVE = 0x01;

/**
 * `0x0402` storage page program: `[storageType] [pageCount] { [crc8] [addr LE32] [256 bytes] } × pageCount`
 * (matches `RaceCmdStoragePageProgram` / `StoragePageData`).
 */
/** Re-head a frame for the FOTA channel (start byte 0x15), like FlyCC after FOTA start. */
export function asFotaFrame(frame: Uint8Array): Uint8Array {
  frame[0] = RACE_HEAD_FOTA;
  return frame;
}

function buildPageProgramFrame(
  storageType: number,
  pages: Array<{ addr: number; data: Uint8Array }>,
  fotaHead = true,
): Uint8Array {
  const payload = new Uint8Array(2 + pages.length * 261);
  const dv = new DataView(payload.buffer);
  payload[0] = storageType & 0xff;
  payload[1] = pages.length;
  pages.forEach((p, i) => {
    const o = 2 + i * 261;
    payload[o] = crc8Airoha(p.data);
    dv.setUint32(o + 1, p.addr, true);
    payload.set(p.data, o + 5);
  });
  const frame = buildRaceFrame(RACE_CMD.STORAGE_PAGE_PROGRAM, payload);
  return fotaHead ? asFotaFrame(frame) : frame;
}

/**
 * FlyCC's FotaStage.createWrappedRelayPacket hardcodes Dst {Type 0, Id 2}, but YFY 865.x
 * buds reject that (0x0D01 → 5B [01]). They advertise the partner via 0x0D00 as AWS peer
 * {Type 5, Id 6} — the same destination NVKEY relays use — so ask, and fall back to it.
 */
const FOTA_PARTNER_DST_FALLBACK = { type: AWS_PEER_TYPE, id: 0x06 };

export interface FlashOptions {
  signal?: AbortSignal;
  onProgress: (p: FotaProgress) => void;
  minBatteryPercent?: number;
  allowSkipCommit?: boolean;
  /** Connected earbuds' current firmware version; blocks cross-project flashing (e.g. S865 onto S705). */
  expectedDeviceVersion?: string | null;
  /** Optional device company/project tag (e.g. `H20_cc pro max`) for project matching. */
  expectedDeviceCompany?: string | null;
  /** Optional filename/OTA hint used when official AB1561M/AB1562 packages store `"version_string"` in TLV 0x0013. */
  fallbackPkgHint?: string | null;
  /**
   * Recovery override for earbuds that cannot report their version: the project code the
   * owner typed. It must equal the package's project and is ignored when the device
   * project is known.
   */
  recoveryProjectConfirmation?: string | null;
  /**
   * Which model gate protects this flash. The default `"yfy-project"` compares FlyCC
   * project codes and refuses when the device project is unknown. `"hr-board"` may only
   * be passed by `flashHrTwsFota`, which has already applied the HR board gate: BullSuper
   * packages and devices carry no FlyCC project code to compare.
   */
  modelGate?: "yfy-project" | "hr-board";
  /**
   * Optional distinct firmware image for the Partner bud (used by HR / BullSuper dual-file
   * L+R FOTA packages on AB1568/AB157x). Defaults to `fotaData` when omitted.
   */
  partnerFotaData?: Uint8Array;
  /**
   * Allow non-AB1571 Airoha targets (e.g. AB1568 / AB1565 / AB1577 HR devices) when the caller
   * has already verified chip compatibility.
   */
  allowNonAB1571?: boolean;
  /**
   * Single-unit FOTA wire protocol selector (`libfota1562` for AB1561M / AB1562 / AB1563 vs
   * `libfota1568` for AB1568 / AB157x). Defaults to `"auto"` (selects AB1562 when the package
   * or device version indicates AB1561M/AB1562, and falls back to AB1562 if `0x1C00 [0x00]`
   * returns the 2-byte `[0x00, 0x00]` zero-count reply).
   */
  singleProtocol?: "auto" | "ab1562" | "ab1568";
  /**
   * Install an AB1561M Max build the vendor's manifest does not offer this headset,
   * only after the headset's own layout matches the package (see `maxLayout.ts`): the
   * pinned package, the partition table at flash 0, the image header at 0x12000 and the
   * FOTA staging partition. Checked after the partition query and before anything is
   * erased; any mismatch or unreadable value refuses the flash. Single-unit AB1562 route only.
   */
  maxLayoutGuard?: MaxFlashGuard;
}

/** Shared by every Airoha flasher: an unknown device project is a refusal. */
export function requireProjectMatch(pkg: FotaPackageInfo, options: FlashOptions): FotaProjectMatch {
  const projectMatch = checkFotaProjectMatch(
    options.expectedDeviceVersion,
    pkg.version,
    options.fallbackPkgHint,
    options.expectedDeviceCompany,
    options.recoveryProjectConfirmation,
  );
  if (!projectMatch.ok) {
    throw new Error(
      projectMatch.reason ??
        `Project mismatch: package ${projectMatch.pkgProject ?? "unknown"} != device ${projectMatch.deviceProject ?? "unknown"}.`,
    );
  }
  return projectMatch;
}

// Keep the two-cup rule at the transfer boundary as well as in the UI.
// Older stock packages may identify the project only through the file hint.
function requireSingleImageProject(pkg: FotaPackageInfo, options: FlashOptions): void {
  if (isDualCupProject(requireProjectMatch(pkg, options).pkgProject)) {
    throw new Error("H25 requires a matching left and right pair. Nothing was written.");
  }
}

/**
 * Battery gate shared by every flasher. A level that could not be read is unknown,
 * never a pass: a bud that browns out during the commit cannot be rescued from the app.
 */
export function requireBatteryLevels(
  levels: Array<{ label: string; value: number | null }>,
  minBatteryPercent: number,
  unit: "earbuds" | "headset",
): void {
  const shown = levels
    .map((l) => `${l.label}: ${l.value === null ? "unknown" : `${l.value}%`}`)
    .join(", ");
  if (levels.some((l) => l.value === null)) {
    throw new Error(
      `Battery level could not be read (${shown}). Nothing was written. ` +
        (unit === "headset"
          ? "Wake the headset, refresh the battery reading and try again."
          : "Take both earbuds out of the case, refresh the battery reading and try again."),
    );
  }
  if (levels.some((l) => (l.value as number) < minBatteryPercent)) {
    throw new Error(
      unit === "headset"
        ? `Battery too low (${shown}). Charge the headset above ${minBatteryPercent}% before flashing.`
        : `Battery too low (${shown}). Charge both earbuds above ${minBatteryPercent}% before flashing.`,
    );
  }
}

/**
 * Poll `0x0D00` (`RELAY_GET_AVA_DST`) up to `attempts` times so transient post-connect /
 * post-RHO empty replies don't prematurely abort a dual-bud FOTA update.
 */
export async function waitForPeerDestination(
  race: RaceClient,
  options: {
    signal?: AbortSignal;
    attempts?: number;
    timeoutMs?: number;
    delayMs?: number;
    requireAwsType?: boolean;
  } = {},
): Promise<PeerDestination | null> {
  const {
    signal,
    attempts = 4,
    timeoutMs = 1500,
    delayMs = 500,
    requireAwsType = false,
  } = options;
  for (let i = 0; i < attempts; i++) {
    if (signal?.aborted) {
      throw new Error("Firmware update cancelled by user.");
    }
    if (!race.transport.connected) {
      return null;
    }
    const d = await race.getPeerDestination(timeoutMs);
    if (d && (!requireAwsType || d.type === AWS_PEER_TYPE)) {
      return d;
    }
    if (i + 1 < attempts) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  return null;
}

export const FOTA_LINK_DROPPED_MSG =
  "The Bluetooth link dropped mid-update. Nothing was installed. Reconnect and start the same update again.";

/**
 * Dual-Bud (MCSync) TWS FOTA, mirroring the exact stage queue FlyCC runs for AB157x:
 * `AB1568FotaControl` → `AirohaFotaMgr1568.startTwsResumableEraseFotaV2Storage()`.
 *
 *   0x1C14 TWS query partition            (0x5D)
 *   0x1C08 FOTA start [3, mode]           (0x5D, non-zero status is tolerated like FlyCC)
 *   0x1C0A start transaction (agent)      (0x5B)
 *   0x1C10 TWS start transaction          (0x5D)
 *   0x1C06 write state 0x0300             (0x5B)
 *   0x1C13 TWS write state 0x0300 ×2      (0x5D)
 *   0x0432 dual erase, one 4 KB sector per command, both buds     (0x5D)
 *   0x1C06 / 0x1C13 write state 0x0301
 *   0x1C06 write state 0x0310
 *   0x0402 page program on the AGENT only, 2 pages per command  (0x5B)
 *          — the agent firmware mirrors the writes to the partner in a TWS transaction
 *   0x1C01 integrity check [1, 0, storage] (0x5D)
 *   0x1C06 write state 0x0311
 *   0x1C12 TWS query state                (0x5D, informational)
 *   … user confirms …
 *   0x1C11 TWS commit — the buds reboot, so silence / disconnect means success.
 */
export async function flashTwsFota(
  race: RaceClient,
  fotaData: Uint8Array,
  batteryAgent: number | null,
  batteryPartner: number | null,
  options: FlashOptions,
  allowResume = true,
): Promise<{ pkg: FotaPackageInfo; commit: () => Promise<void> }> {
  const { onProgress, signal, minBatteryPercent = 20 } = options;

  const checkAbort = () => {
    if (signal?.aborted) {
      throw new Error("Firmware update cancelled by user.");
    }
  };

  // FlyCC FotaStage_00_Start: from FOTA start on, every frame uses the 0x15 FOTA head.
  let fotaStarted = false;
  const frameOf = (cmd: number, payload?: Uint8Array) => {
    const f = buildRaceFrame(cmd, payload);
    return fotaStarted ? asFotaFrame(f) : f;
  };

  /** One RACE round trip. `type` undefined = any reply (not our own request echo). */
  const step = async (
    label: string,
    cmd: number,
    payload: Uint8Array | undefined,
    type: number | undefined,
    timeoutMs: number,
    frame?: Uint8Array,
  ): Promise<RaceFrame> => {
    checkAbort();
    try {
      return await race.request(
        frame ?? frameOf(cmd, payload),
        (f) =>
          f.cmd === cmd &&
          (type === undefined ? f.type !== RACE_TYPE_REQUEST : f.type === type),
        timeoutMs,
      );
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      throw new Error(`${label}: ${why}`);
    }
  };

  const requireOk = (label: string, resp: RaceFrame) => {
    if (resp.payload.length > 0 && resp.payload[0] !== 0) {
      throw new Error(
        `${label} rejected by the earbuds (status 0x${resp.payload[0].toString(16)}).`,
      );
    }
  };

  /**
   * Erase/program: FlyCC treats a non-zero status (e.g. 0x2 while the partner bud is still busy)
   * or a missing reply as "not done yet" — it waits (RetryTask, 9 s) and resends, up to 3 times.
   * We back off a little more gradually, and match the reply's flash address so a late reply
   * to an earlier attempt can't be mistaken for this one.
   */
  const RETRY_WAITS_MS = [600, 2000, 5000, 9000];
  const retrying = async (
    label: string,
    cmd: number,
    frame: Uint8Array,
    type: number,
    timeoutMs: number,
    addrOffset: number,
    addr: number,
    onWait: (attempt: number, why: string) => void,
  ): Promise<void> => {
    let lastWhy = "";
    for (let attempt = 0; attempt <= RETRY_WAITS_MS.length; attempt++) {
      if (attempt > 0) {
        onWait(attempt, lastWhy);
        await new Promise((r) => setTimeout(r, RETRY_WAITS_MS[attempt - 1]));
      }
      checkAbort();
      try {
        const resp = await race.request(
          frame,
          (f) => {
            if (f.cmd !== cmd || f.type !== type) return false;
            if (f.payload.length < addrOffset + 4) return true;
            const a =
              (f.payload[addrOffset] |
                (f.payload[addrOffset + 1] << 8) |
                (f.payload[addrOffset + 2] << 16) |
                (f.payload[addrOffset + 3] << 24)) >>>
              0;
            return a === addr;
          },
          timeoutMs,
        );
        // 0x0402 [status][storage][count]…: count 0 means "accepted nothing" — the
        // agent's write queue is full. FlyCC keeps such pages pending and resends them.
        const pagesAccepted =
          cmd !== RACE_CMD.STORAGE_PAGE_PROGRAM ||
          (resp.payload.length >= 3 && resp.payload[2] > 0);
        if (
          (resp.payload.length === 0 || resp.payload[0] === 0) &&
          pagesAccepted
        )
          return;
        lastWhy =
          resp.payload[0] !== 0
            ? `status 0x${resp.payload[0].toString(16)}`
            : "write queue full (0 pages accepted)";
      } catch (e) {
        if (signal?.aborted) throw e;
        if (!race.transport.connected) {
          throw new Error(FOTA_LINK_DROPPED_MSG);
        }
        lastWhy = e instanceof Error ? e.message : String(e);
      }
    }
    throw new Error(
      `${label} failed after ${RETRY_WAITS_MS.length + 1} tries (${lastWhy}).`,
    );
  };

  /**
   * Like `retrying`, for 0x0D01-wrapped 0x0402 writes to the partner. Resolves "rejected"
   * when the agent refuses the relay outright (0x0D01 5B [status≠0]) so the caller can try
   * another destination instead of waiting out every retry.
   */
  const retryingRelay = async (
    label: string,
    frame: () => Uint8Array,
    addr: number,
    onWait: (attempt: number, why: string) => void,
  ): Promise<"ok" | "rejected"> => {
    let lastWhy = "";
    for (let attempt = 0; attempt <= RETRY_WAITS_MS.length; attempt++) {
      if (attempt > 0) {
        onWait(attempt, lastWhy);
        await new Promise((r) => setTimeout(r, RETRY_WAITS_MS[attempt - 1]));
      }
      checkAbort();
      try {
        const resp = await race.request(
          frame(),
          (f) => {
            if (f.cmd !== RACE_CMD.RELAY_PASS_TO_DST) return false;
            const p = f.payload;
            if (f.type === RACE_TYPE_RESPONSE) return p.length === 1 && p[0] !== 0;
            if (f.type !== RACE_TYPE_INDICATION) return false;
            if (p.length < 8 || (p[6] | (p[7] << 8)) !== RACE_CMD.STORAGE_PAGE_PROGRAM)
              return false;
            return p.length < 15 || u32(p, 11) === addr;
          },
          9000,
        );
        const p = resp.payload;
        if (resp.type === RACE_TYPE_RESPONSE) return "rejected";
        const innerType = p[3];
        const status = p[8] ?? 0xff;
        const count = p[10] ?? 0;
        if (innerType === RACE_TYPE_RESPONSE && status === 0 && count > 0) return "ok";
        lastWhy =
          status !== 0
            ? `status 0x${status.toString(16)}`
            : "relay queue full (0 pages accepted)";
      } catch (e) {
        if (signal?.aborted) throw e;
        if (!race.transport.connected) {
          throw new Error(FOTA_LINK_DROPPED_MSG);
        }
        lastWhy = e instanceof Error ? e.message : String(e);
      }
    }
    throw new Error(
      `${label} failed after ${RETRY_WAITS_MS.length + 1} tries (${lastWhy}).`,
    );
  };

  const writeState = async (state: number) => {
    const lo = state & 0xff;
    const hi = (state >> 8) & 0xff;
    const label = `Write FOTA state 0x${state.toString(16)}`;
    requireOk(
      label,
      await step(
        label,
        RACE_CMD.FOTA_WRITE_STATE,
        new Uint8Array([lo, hi]),
        RACE_TYPE_RESPONSE,
        5000,
      ),
    );
  };

  const writeTwsState = async (state: number) => {
    const lo = state & 0xff;
    const hi = (state >> 8) & 0xff;
    const label = `Write TWS FOTA state 0x${state.toString(16)}`;
    requireOk(
      label,
      await step(
        label,
        RACE_CMD.FOTA_TWS_WRITE_STATE,
        new Uint8Array([lo, hi, lo, hi]),
        RACE_TYPE_INDICATION,
        5000,
      ),
    );
  };

  const partnerData = options.partnerFotaData ?? fotaData;

  onProgress({
    stage: "preflight",
    percent: 0,
    message: "Verifying FOTA package SHA-256…",
  });
  const pkg = await parseFotaPackage(fotaData);
  if (!pkg.sha256Valid) {
    throw new Error(
      "FOTA package failed SHA-256 integrity check — file may be corrupt.",
    );
  }
  if (partnerData !== fotaData) {
    const partnerPkg = await parseFotaPackage(partnerData);
    if (!partnerPkg.sha256Valid) {
      throw new Error(
        "Partner FOTA package failed SHA-256 integrity check — file may be corrupt.",
      );
    }
    if (!options.allowNonAB1571 && !partnerPkg.isAB1571Compatible) {
      throw new Error(
        `Partner target chip mismatch: package is for "${partnerPkg.targetChip ?? "unknown"}", expected AB1571*.`,
      );
    }
  }
  if (!options.allowNonAB1571 && !pkg.isAB1571Compatible) {
    throw new Error(
      `Target chip mismatch: package is for "${pkg.targetChip ?? "unknown"}", expected AB1571*.`,
    );
  }
  if (options.modelGate !== "hr-board") requireSingleImageProject(pkg, options);
  requireBatteryLevels(
    [
      { label: "Agent", value: batteryAgent },
      { label: "Partner", value: batteryPartner },
    ],
    minBatteryPercent,
    "earbuds",
  );

  const peer = await waitForPeerDestination(race, {
    signal,
    attempts: 4,
    timeoutMs: 1500,
    delayMs: 500,
  });
  if (!peer) {
    throw new Error(
      "Both buds must be connected. Take both out of the case and wait until Studio shows both batteries. Nothing was written.",
    );
  }

  // ── Query partition ───────────────────────────────────────────────────────
  onProgress({
    stage: "query-partition",
    percent: 2,
    message: "Querying FOTA flash partitions…",
  });
  const partResp = await step(
    "Query FOTA partition",
    RACE_CMD.FOTA_TWS_QUERY_PARTITION,
    new Uint8Array([0x00]),
    RACE_TYPE_INDICATION,
    5000,
  );
  requireOk("Query FOTA partition", partResp);
  if (partResp.payload.length < 20) {
    throw new Error(
      `Query FOTA partition: short reply (${partResp.payload.length} bytes).`,
    );
  }
  const pdv = new DataView(
    partResp.payload.buffer,
    partResp.payload.byteOffset,
    partResp.payload.byteLength,
  );
  // FlyCC uses the agent's storage type for both buds (byte 11 is not a storage type).
  const storage = partResp.payload[2];
  const agentStart = pdv.getUint32(3, true);
  const agentLen = pdv.getUint32(7, true);
  const partnerStart = pdv.getUint32(12, true) || agentStart;
  const partnerLen = pdv.getUint32(16, true);
  const startFor = (role: 0 | 1) => (role === 0 ? agentStart : partnerStart);
  if (storage !== 1 && agentStart === 0) {
    throw new Error("Earbuds reported an empty FOTA partition.");
  }
  const agentEraseLen = Math.ceil(fotaData.length / SECTOR) * SECTOR;
  const partnerEraseLen = Math.ceil(partnerData.length / SECTOR) * SECTOR;
  if (agentLen - SECTOR > 0 && agentEraseLen > agentLen - SECTOR) {
    throw new Error("FOTA package exceeds the agent earbud's FOTA partition size.");
  }
  if (partnerLen - SECTOR > 0 && partnerEraseLen > partnerLen - SECTOR) {
    throw new Error("FOTA package exceeds the partner earbud's FOTA partition size.");
  }
  const agentSectors = agentEraseLen / SECTOR;
  const partnerSectors = partnerEraseLen / SECTOR;
  const sectors = Math.max(agentSectors, partnerSectors);
  const dataFor = (role: 0 | 1) => (role === 0 ? fotaData : partnerData);
  const eraseLenFor = (role: 0 | 1) => (role === 0 ? agentEraseLen : partnerEraseLen);

  // ── Start ─────────────────────────────────────────────────────────────────
  onProgress({
    stage: "start-transaction",
    percent: 3,
    message: "Entering TWS FOTA mode…",
  });
  // Partner relay address (0x0D00). Reuse the preflight AWS peer if already confirmed;
  // otherwise give the link a few tries to report it.
  const partnerDst: PeerDestination =
    peer.type === AWS_PEER_TYPE
      ? peer
      : ((await waitForPeerDestination(race, {
          signal,
          attempts: 4,
          timeoutMs: 1500,
          delayMs: 500,
          requireAwsType: true,
        })) ?? FOTA_PARTNER_DST_FALLBACK);
  try {
    // FlyCC FotaStage_00_Start: enable 0x15 FOTA head before sending 0x1C08, and fall back
    // to 0x05 only if the earbuds answer with a non-zero status.
    fotaStarted = true;
    const startResp = await step(
      "FOTA start",
      RACE_CMD.FOTA_START,
      new Uint8Array([0x03, FOTA_MODE_ACTIVE]),
      RACE_TYPE_INDICATION,
      5000,
    );
    if (startResp.payload.length > 0 && startResp.payload[0] !== 0) {
      fotaStarted = false;
    }
  } catch (e) {
    if (signal?.aborted) throw e;
  }
  // FotaStage_07_TwsQueryTransmitInterval [1, agent]: informational, sent like FlyCC.
  try {
    await step(
      "Query transmit interval",
      RACE_CMD.FOTA_QUERY_TRANSMIT_INTERVAL,
      new Uint8Array([0x01, 0x00]),
      RACE_TYPE_INDICATION,
      3000,
    );
  } catch (e) {
    if (signal?.aborted) throw e;
  }

  // FlyCC asks for the erased-sector bitmap here (FotaStage_23_TwsGetPartitionEraseStatusStorage):
  // 0x0433 [storage][role 0 agent / 1 partner][addr LE32][len LE32]. The question is kept so the
  // command order stays the one proven on hardware, but the answer is not used: real buds
  // reported sectors as blank that still held old data. Flash contents are hashed instead.
  for (const role of [0, 1] as const) {
    const q = new Uint8Array(10);
    const qdv = new DataView(q.buffer);
    q[0] = storage;
    q[1] = role;
    qdv.setUint32(2, startFor(role), true);
    qdv.setUint32(6, eraseLenFor(role), true);
    try {
      await race.request(
        frameOf(RACE_CMD.STORAGE_ERASE_STATUS, q),
        (f) =>
          f.cmd === RACE_CMD.STORAGE_ERASE_STATUS &&
          f.type === RACE_TYPE_INDICATION &&
          f.payload.length >= 3 &&
          f.payload[2] === role,
        6000,
      );
    } catch (e) {
      if (signal?.aborted) throw e;
      // Older firmware does not answer.
    }
  }

  onProgress({
    stage: "start-transaction",
    percent: 4,
    message: "Starting FOTA transaction…",
  });
  requireOk(
    "Start transaction",
    await step(
      "Start transaction",
      RACE_CMD.FOTA_START_TRANSACTION,
      undefined,
      RACE_TYPE_RESPONSE,
      5000,
    ),
  );
  requireOk(
    "Start TWS transaction",
    await step(
      "Start TWS transaction",
      RACE_CMD.FOTA_TWS_START_TRANSACTION,
      undefined,
      RACE_TYPE_INDICATION,
      5000,
    ),
  );
  await writeState(0x0300);
  await writeTwsState(0x0300);

  // ── Helpers for erase / program / read-back ─────────────────────────────
  /** 0x0432 [storage][len LE32][agentAddr LE32][storage][len LE32][partnerAddr LE32] */
  const dualEraseFrame = (aAddr?: number, pAddr?: number) => {
    const erasePayload = new Uint8Array(18);
    const edv = new DataView(erasePayload.buffer);
    erasePayload[0] = storage;
    edv.setUint32(1, aAddr === undefined ? 0 : SECTOR, true);
    edv.setUint32(5, aAddr ?? 0, true);
    erasePayload[9] = storage;
    edv.setUint32(10, pAddr === undefined ? 0 : SECTOR, true);
    edv.setUint32(14, pAddr ?? 0, true);
    return frameOf(RACE_CMD.STORAGE_DUAL_ERASE, erasePayload);
  };
  const pages: Array<{ addr: number; data: Uint8Array }> = [];
  const partnerPages: Array<{ addr: number; data: Uint8Array }> = [];
  for (let off = 0; off < fotaData.length; off += 256) {
    const page = new Uint8Array(256).fill(0xff);
    page.set(fotaData.subarray(off, Math.min(off + 256, fotaData.length)));
    if (!isAllFF(page)) {
      pages.push({ addr: agentStart + off, data: page });
    }
  }
  for (let off = 0; off < partnerData.length; off += 256) {
    const page = new Uint8Array(256).fill(0xff);
    page.set(partnerData.subarray(off, Math.min(off + 256, partnerData.length)));
    if (!isAllFF(page)) {
      partnerPages.push({ addr: partnerStart + off, data: page });
    }
  }
  /** 0x0402 response: [status][storage][count][addr LE32]… */
  const programBatch = (
    batch: Array<{ addr: number; data: Uint8Array }>,
    onWait: (attempt: number, why: string) => void,
  ) =>
    retrying(
      `Write 0x${batch[0].addr.toString(16)}`,
      RACE_CMD.STORAGE_PAGE_PROGRAM,
      buildPageProgramFrame(storage, batch),
      RACE_TYPE_RESPONSE,
      5000,
      3,
      batch[0].addr,
      onWait,
    );

  // 0x0431 partition SHA-256 (FlyCC's compare stage):
  // [storage][role][addr LE32][len LE32] → 0x5D [status][storage][role][addr][len][sha256 ×32]
  // Hashing the real flash contents tells us which sectors are blank, already correct, or
  // dirty. Programming over a dirty sector fails (NOR flash can only clear bits).
  const u32 = (b: Uint8Array, o: number) =>
    (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
  let sha0431 = true;
  const deviceSha = async (
    role: 0 | 1,
    off: number,
    len: number,
  ): Promise<string | null> => {
    if (!sha0431) return null;
    const q = new Uint8Array(10);
    const qdv = new DataView(q.buffer);
    const base = startFor(role);
    q[0] = storage;
    q[1] = role;
    qdv.setUint32(2, base + off, true);
    qdv.setUint32(6, len, true);
    checkAbort();
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const r = await race.request(
          frameOf(RACE_CMD.STORAGE_PARTITION_SHA256, q),
          (f) =>
            f.cmd === RACE_CMD.STORAGE_PARTITION_SHA256 &&
            f.type === RACE_TYPE_INDICATION &&
            (f.payload.length < 7 ||
              (f.payload[2] === role &&
                u32(f.payload, 3) === base + off)),
          Math.max(5000, Math.ceil(len / 65536) * 1000),
        );
        if (r.payload[0] === 0 && r.payload.length >= 43) {
          return toHex(r.payload.subarray(11, 43));
        }
      } catch (e) {
        if (signal?.aborted) throw e;
      }
    }
    sha0431 = false; // firmware without 0x0431: fall back to the 0x0433 bitmap
    return null;
  };
  const ffHashes = new Map<number, string>();
  const ffHash = async (len: number) => {
    let h = ffHashes.get(len);
    if (!h) {
      h = await sha256Hex(new Uint8Array(len).fill(0xff));
      ffHashes.set(len, h);
    }
    return h;
  };
  const fileHash = (role: 0 | 1, off: number, len: number) =>
    sha256Hex(dataFor(role).subarray(off, off + len));
  const BLOCK = 16 * SECTOR;
  type SectorState = "file" | "blank" | "dirty";
  const sectorState = async (role: 0 | 1, off: number): Promise<SectorState | null> => {
    const len = Math.min(SECTOR, dataFor(role).length - off);
    const h = await deviceSha(role, off, len);
    if (h === null) return null;
    if (h === (await fileHash(role, off, len))) return "file";
    return h === (await ffHash(len)) ? "blank" : "dirty";
  };
  /**
   * Classify every sector of one bud: 64 KB blocks first, sectors only inside mixed blocks.
   * `quick` stops looking inside a block at its first dirty sector and calls the rest dirty.
   * That is always safe (a dirty sector is erased and written again) and keeps the check
   * before a transfer short.
   */
  const classify = async (
    role: 0 | 1,
    onBlock: (done: number) => void,
    quick = false,
  ): Promise<SectorState[] | null> => {
    const roleData = dataFor(role);
    const out: SectorState[] = [];
    for (let b = 0; b < roleData.length; b += BLOCK) {
      onBlock(b);
      const blockLen = Math.min(BLOCK, roleData.length - b);
      const h = await deviceSha(role, b, blockLen);
      if (h === null) return null;
      const n = Math.ceil(blockLen / SECTOR);
      if (h === (await fileHash(role, b, blockLen))) {
        for (let i = 0; i < n; i++) out.push("file");
        continue;
      }
      if (h === (await ffHash(blockLen))) {
        for (let i = 0; i < n; i++) out.push("blank");
        continue;
      }
      let restDirty = false;
      for (let o = b; o < b + blockLen; o += SECTOR) {
        const st = restDirty ? "dirty" : await sectorState(role, o);
        if (st === null) return null;
        out.push(st);
        if (quick && st === "dirty") restDirty = true;
      }
    }
    return out;
  };
  /**
   * What an interrupted attempt with this same file left behind, per bud. The first sector
   * holds the package's own SHA-256, so it only matches when this exact file was being
   * written. When neither bud has it, nothing is resumed and both are written in full.
   */
  const interruptedStates = async (
    onBlock: (who: string) => (done: number) => void,
  ): Promise<[SectorState[] | null, SectorState[] | null]> => {
    const agentFirst = await sectorState(0, 0);
    if (agentFirst === null) return [null, null];
    const partnerFirst = await sectorState(1, 0);
    // Only the partner's reply was missing: the connected bud can still be compared.
    if (partnerFirst === null) sha0431 = true;
    if (agentFirst !== "file" && partnerFirst !== "file") return [null, null];
    const agent = agentFirst === "dirty" ? null : await classify(0, onBlock("agent"), true);
    const partner =
      partnerFirst === null || partnerFirst === "dirty"
        ? null
        : await classify(1, onBlock("partner"), true);
    return [agent, partner];
  };

  // Both buds count as one unit here: they are written together, and either can be the agent.
  const PAIR = "pair";
  let resumed = false;
  /** A continued attempt that can't finish is written once more in full, like a first attempt. */
  const canStartOver = () => resumed && !signal?.aborted && race.transport.connected;
  const startOver = () => {
    rejectStagedCopy(fotaData, PAIR);
    onProgress({
      stage: "start-transaction",
      percent: 3,
      message: "The part that was already there could not be continued. Writing everything again…",
    });
    return flashTwsFota(race, fotaData, batteryAgent, batteryPartner, options, false);
  };

  // ── Erase → program → read back, repeated for any sector that didn't take ──
  const MAX_PASSES = 3;
  let agentMatches: boolean | null = null;
  let repairedSectors = 0;
  for (let pass = 1; pass <= MAX_PASSES; pass++) {
    const tag = pass > 1 ? `Pass ${pass}: ` : "";
    if (pass > 1) {
      await writeState(0x0300);
      await writeTwsState(0x0300);
    }
    // What is actually in flash right now?
    const scan = (who: string) => (b: number) =>
      onProgress({
        stage: "erase",
        percent: 5,
        message: `${tag}Checking ${who} flash contents (${Math.round((b / fotaData.length) * 100)}%)…`,
      });
    // Pass 1 looks for an interrupted attempt with this file. Without one, every sector on
    // both buds is erased and written, like FlyCC. Later passes only redo what didn't take.
    const [agentFound, partnerFound] =
      pass > 1
        ? [await classify(0, scan("agent")), await classify(1, scan("partner"))]
        : allowResume && mayResume(fotaData, PAIR)
          ? await interruptedStates(scan)
          : [null, null];
    const allDirty = (n: number) => Array.from({ length: n }, (): SectorState => "dirty");
    let agentState = agentFound ?? allDirty(agentSectors);
    let partnerState = partnerFound ?? allDirty(partnerSectors);
    if (pass === 1) {
      // Answers missed while looking must not switch off the read-back after the write.
      sha0431 = true;
      const kept = [...agentState, ...partnerState].filter((v) => v === "file").length;
      resumed = mayContinueFrom(fotaData, PAIR, kept);
      // The agent only relays writes to partner sectors that were erased in this transaction,
      // so sectors left blank by the earlier attempt are erased again as well.
      const redo = (st: SectorState[]) =>
        st.map((v): SectorState => (resumed && v === "file" ? "file" : "dirty"));
      agentState = redo(agentState);
      partnerState = redo(partnerState);
      if (resumed) {
        const share = Math.max(1, Math.floor((kept / (agentSectors + partnerSectors)) * 100));
        onProgress({
          stage: "erase",
          percent: 5,
          message: `${share}% of this update is already on the earbuds. Continuing from there…`,
        });
      }
    }

    // ── Erase: one 4 KB sector per side per 0x0432 (FotaStage_21) ────────
    // Each command pairs the next dirty agent sector with the next dirty partner sector;
    // a side with nothing left is sent with length 0.
    const dirty = (st: SectorState[], base: number) =>
      st.flatMap((v, i) => (v === "dirty" ? [base + i * SECTOR] : []));
    // Page writes (0x0402) only reach the agent; the partner is programmed afterwards
    // through 0x0D01 relay frames (FlyCC's doRelayFOTA).
    const agentTodo = dirty(agentState, agentStart);
    const partnerTodo = dirty(partnerState, partnerStart);
    const eraseCmds = Math.max(agentTodo.length, partnerTodo.length);
    const skipped = sectors - eraseCmds;
    if (pass > 1) repairedSectors += agentTodo.length;
    // Pace the dual erases: the partner erases over the air and runs out of buffers
    // (status 0x2) if commands arrive faster than it can finish them.
    let paceMs = ERASE_PACE_MS;
    for (let c = 0; c < eraseCmds; c++) {
      const aAddr = agentTodo[c];
      const pAddr = partnerTodo[c];
      const label = `Erase sector 0x${(aAddr ?? pAddr)!.toString(16)}`;
      const done = skipped + c;
      try {
        // 0x0432 indication: [status][storage][len LE32][agentAddr LE32]…
        await retrying(
          label,
          RACE_CMD.STORAGE_DUAL_ERASE,
          dualEraseFrame(aAddr, pAddr),
          RACE_TYPE_INDICATION,
          8000,
          6,
          aAddr ?? 0,
          (n, why) => {
            paceMs = ERASE_PACE_BUSY_MS;
            onProgress({
              stage: "erase",
              percent: 5 + Math.round((done / sectors) * 10),
              message: `${tag}Earbuds busy at sector ${done + 1}/${sectors} (${why}) — retrying ${n}/${RETRY_WAITS_MS.length}…`,
            });
          },
        );
      } catch (e) {
        // Continuing can need an erase on one bud only, which not every firmware may accept.
        if (canStartOver() && (aAddr === undefined || pAddr === undefined)) return startOver();
        const why = e instanceof Error ? e.message : String(e);
        throw new Error(
          `${why} Put both buds in the case for 5 s, take them out, reconnect and start again.`,
        );
      }
      if (c % 8 === 0 || c + 1 === eraseCmds) {
        onProgress({
          stage: "erase",
          percent: 5 + Math.round(((done + 1) / sectors) * 10),
          message:
            `${tag}Erasing staging flash on both buds (${done + 1}/${sectors})…` +
            (skipped > 0 ? ` · ${skipped} already blank or correct` : ""),
        });
      }
      if (paceMs > 0) await new Promise((r) => setTimeout(r, paceMs));
    }
    await writeState(0x0301);
    await writeTwsState(0x0301);
    await writeState(0x0310);

    // ── Program the agent ───────────────────────────────────────────────────
    // Everything that is not already right: sectors just erased, and sectors that were blank.
    const sectorOf = (addr: number) => Math.floor((addr - agentStart) / SECTOR);
    const todo = pages.filter((p) => agentState[sectorOf(p.addr)] !== "file");
    let written = 0;
    const progressFor = (w: number) =>
      15 + Math.round((w / Math.max(1, todo.length)) * 40);
    for (let i = 0; i < todo.length; i += PAGES_PER_WRITE) {
      const batch = todo.slice(i, i + PAGES_PER_WRITE);
      await programBatch(batch, (n, why) =>
        onProgress({
          stage: "program",
          percent: progressFor(written),
          message: `${tag}Earbuds busy at page ${written + 1}/${todo.length} (${why}) — retrying ${n}/${RETRY_WAITS_MS.length}…`,
          pagesWritten: written,
          pagesTotal: todo.length,
        }),
      );
      written += batch.length;
      if ((i / PAGES_PER_WRITE) % 8 === 0 || written === todo.length) {
        onProgress({
          stage: "program",
          percent: progressFor(written),
          message: `${tag}Writing firmware to the first bud (${written}/${todo.length} pages)…`,
          pagesWritten: written,
          pagesTotal: todo.length,
        });
      }
    }

    // ── Read back the agent ─────────────────────────────────────────────────
    onProgress({
      stage: "integrity-check",
      percent: 55,
      message: `${tag}Reading back the first bud to confirm every page landed…`,
    });
    const h = await deviceSha(0, 0, fotaData.length);
    agentMatches =
      h === null ? null : h === (await fileHash(0, 0, fotaData.length));
    if (agentMatches !== false) break;
    if (pass === MAX_PASSES) {
      if (canStartOver()) return startOver();
      throw new Error(
        `The agent bud's flash still differs from the firmware file after ${MAX_PASSES} erase-and-write passes. ` +
          "Put both buds in the case for 5 s, take them out, reconnect and start again.",
      );
    }
  }
  // ── Program the partner through the agent (FlyCC doRelayFOTA) ─────────────
  // The agent never forwards 0x0402 writes on its own: without this stage the partner's
  // staging stays blank, its integrity check (0x1C01 [1,1,storage]) answers 01 and the
  // buds accept the commit but never install. FlyCC: WriteState 0x0310 →
  // FotaStage_22_TwsProgramDiffFotaStorageRelay → FotaStage_04 partner integrity →
  // TwsWriteState 0x0311 → agent integrity → WriteState 0x0311 → TwsQueryState → commit.
  //
  // Each write is RACE_RELAY_PASS_TO_DST 0x0D01 [0x00, 0x02] + a normal-mode 0x0402 frame;
  // the reply is 0x0D01 type 0x5D whose payload[2..] is the partner's 0x0402 0x5B frame:
  // payload [8]=status [9]=storage [10]=count [11..]=addr LE32.
  const dstCandidates: PeerDestination[] = [
    partnerDst,
    FOTA_PARTNER_DST_FALLBACK,
    { type: 0x00, id: 0x02 }, // FlyCC's hardcoded Dst
  ].filter(
    (d, i, a) => a.findIndex((x) => x.type === d.type && x.id === d.id) === i,
  );
  let dstIdx = 0;
  const relayBatch = async (
    batch: Array<{ addr: number; data: Uint8Array }>,
    onWait: (attempt: number, why: string) => void,
  ) => {
    const inner = buildPageProgramFrame(storage, batch, false);
    const label = `Partner write 0x${batch[0].addr.toString(16)}`;
    for (;;) {
      const dst = dstCandidates[dstIdx];
      const r = await retryingRelay(
        label,
        () => {
          const outer = new Uint8Array(2 + inner.length);
          outer[0] = dst.type;
          outer[1] = dst.id;
          outer.set(inner, 2);
          return frameOf(RACE_CMD.RELAY_PASS_TO_DST, outer);
        },
        batch[0].addr,
        onWait,
      );
      if (r === "ok") return;
      if (++dstIdx >= dstCandidates.length) {
        throw new Error(
          `${label}: the first bud refused to relay to the second bud on every known address ` +
            `(${dstCandidates.map((d) => `${d.type}/${d.id}`).join(", ")}).`,
        );
      }
    }
  };
  const partnerFileMatches = async (h: string | null) =>
    h === null ? null : h === (await fileHash(1, 0, partnerData.length));
  let partnerMatches = await partnerFileMatches(await deviceSha(1, 0, partnerData.length));
  let relayedPages = 0;
  for (let rpass = 1; partnerMatches !== true && rpass <= MAX_PASSES; rpass++) {
    const tag = rpass > 1 ? `Partner pass ${rpass}: ` : "";
    await writeState(0x0310);
    // Which partner sectors still need work? (sha unsupported → trust the pass-1 erase)
    const st =
      (await classify(1, (b) =>
        onProgress({
          stage: "program",
          percent: 55,
          message: `${tag}Checking the second bud's flash (${Math.round((b / partnerData.length) * 100)}%)…`,
        }),
      )) ??
      Array.from({ length: partnerSectors }, (): SectorState =>
        rpass === 1 ? "blank" : "dirty",
      );
    const dirtyP = st.flatMap((v, i) =>
      v === "dirty" ? [partnerStart + i * SECTOR] : [],
    );
    for (const pAddr of dirtyP) {
      await retrying(
        `Erase partner sector 0x${pAddr.toString(16)}`,
        RACE_CMD.STORAGE_DUAL_ERASE,
        dualEraseFrame(undefined, pAddr),
        RACE_TYPE_INDICATION,
        8000,
        6,
        0,
        () => {},
      );
      if (ERASE_PACE_MS > 0) await new Promise((r) => setTimeout(r, ERASE_PACE_MS));
    }
    const partnerSectorOf = (addr: number) => Math.floor((addr - partnerStart) / SECTOR);
    const todo = partnerPages.filter((p) => st[partnerSectorOf(p.addr)] !== "file");
    let written = 0;
    const pct = (w: number) => 56 + Math.round((w / Math.max(1, todo.length)) * 36);
    for (let i = 0; i < todo.length; i += PAGES_PER_WRITE) {
      const batch = todo.slice(i, i + PAGES_PER_WRITE);
      await relayBatch(batch, (n, why) =>
        onProgress({
          stage: "program",
          percent: pct(written),
          message: `${tag}Second bud busy at page ${written + 1}/${todo.length} (${why}) — retrying ${n}/${RETRY_WAITS_MS.length}…`,
          pagesWritten: written,
          pagesTotal: todo.length,
        }),
      );
      written += batch.length;
      relayedPages += batch.length;
      if ((i / PAGES_PER_WRITE) % 8 === 0 || written === todo.length) {
        onProgress({
          stage: "program",
          percent: pct(written),
          message: `${tag}Writing firmware to the second bud through the first (${written}/${todo.length} pages)…`,
          pagesWritten: written,
          pagesTotal: todo.length,
        });
      }
    }
    onProgress({
      stage: "integrity-check",
      percent: 92,
      message: `${tag}Reading back the second bud…`,
    });
    partnerMatches = await partnerFileMatches(await deviceSha(1, 0, partnerData.length));
    if (partnerMatches === null) break; // can't read back: rely on its integrity check
  }
  if (partnerMatches === false) {
    if (canStartOver()) return startOver();
    throw new Error(
      `The second bud's flash still differs from the firmware file after ${MAX_PASSES} relay passes. ` +
        "Put both buds in the case for 5 s, take them out, reconnect and start again.",
    );
  }
  const readBack =
    `Read-back: first bud ${agentMatches === null ? "not checked" : "matches the file"}` +
    `, second bud ${partnerMatches === null ? "not checked" : "matches the file"}` +
    (relayedPages > 0 ? ` (${relayedPages} pages relayed)` : "") +
    (repairedSectors > 0 ? `, ${repairedSectors} sector(s) re-done` : "") +
    ".";

  // ── Verify (FlyCC order: partner first, then agent) ─────────────────────────
  onProgress({
    stage: "integrity-check",
    percent: 94,
    message: "Verifying staged firmware SHA-256 on both buds…",
  });
  // FlyCC FotaStage_04_CheckIntegrityRelay: ONLY status 0x00 is valid (payload[2] is the
  // recipient ID 0=agent / 1=partner, so checking payload[2] === 1 accepted failed partners!).
  const integrityOk = (p: Uint8Array) => p.length > 0 && p[0] === 0;
  const partnerCheck = await step(
    "Second bud integrity check",
    RACE_CMD.FOTA_INTEGRITY_CHECK,
    new Uint8Array([0x01, 0x01, storage]),
    RACE_TYPE_INDICATION,
    30000,
  );
  if (!integrityOk(partnerCheck.payload)) {
    if (canStartOver()) return startOver();
    throw new Error(
      `The second bud rejected its staged firmware (status 0x${partnerCheck.payload[0].toString(16)}) — ` +
        `installing now would leave the buds on mismatched firmware. ${readBack}`,
    );
  }
  await writeTwsState(0x0311);
  const check = await step(
    "Integrity check",
    RACE_CMD.FOTA_INTEGRITY_CHECK,
    new Uint8Array([0x01, 0x00, storage]),
    RACE_TYPE_INDICATION,
    30000,
  );
  if (!integrityOk(check.payload)) {
    if (canStartOver()) return startOver();
    const status = `status 0x${check.payload[0].toString(16)}`;
    throw new Error(
      agentMatches
        ? `The earbuds refused this firmware build (${status}) even though their flash matches the file byte-for-byte. ${readBack}`
        : `Earbuds rejected the staged firmware integrity check (${status}). ${readBack}`,
    );
  }
  acceptStagedCopy(fotaData, PAIR);
  await writeState(0x0311);
  // FlyCC AirohaFotaMgr1568.handleTwsQueriedStates: both agent and partner must report
  // state 0x0311 (785) before TwsCommit (0x1C11) will arm the bootloader upgrade flag.
  let queryStateResp: RaceFrame | null = null;
  try {
    queryStateResp = await step(
      "Query TWS state",
      RACE_CMD.FOTA_TWS_QUERY_STATE,
      undefined,
      RACE_TYPE_INDICATION,
      3000,
    );
  } catch (e) {
    if (signal?.aborted) throw e;
  }
  if (
    queryStateResp &&
    queryStateResp.payload.length >= 5 &&
    queryStateResp.payload[0] === 0
  ) {
    const agentState =
      queryStateResp.payload[1] | (queryStateResp.payload[2] << 8);
    const partnerState =
      queryStateResp.payload[3] | (queryStateResp.payload[4] << 8);
    if (agentState !== 0x0311 || partnerState !== 0x0311) {
      throw new Error(
        `Earbuds did not latch FOTA ready state before commit (agent 0x${agentState.toString(16)}, partner 0x${partnerState.toString(16)}, expected 0x311/0x311). ` +
          "Nothing was committed — put both buds in the case for 5 s, reconnect, and retry.",
      );
    }
  }

  onProgress({
    stage: "ready-to-commit",
    percent: 98,
    message: "Staged & verified on both buds. Ready to commit and reboot.",
  });

  const commit = async () => {
    onProgress({
      stage: "committing",
      percent: 99,
      message: "Committing firmware — earbuds will reboot automatically…",
    });
    // FlyCC FotaStageTwsCommit: the ack is only the start. The agent then finishes the
    // partner and the buds reboot; FlyCC keeps the link open and waits for that reboot
    // (disconnect / role-handover) before calling it done. Closing the link or casing the
    // buds right after the ack interrupts it, so wait here.
    const COMMIT_WAIT_MS = 10 * 60_000;
    const outcome = await new Promise<"rebooted" | "timeout" | Error>(
      (resolve) => {
        let settled = false;
        const done = (v: "rebooted" | "timeout" | Error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          unsubFrame();
          unsubDisc();
          resolve(v);
        };
        const started = Date.now();
        const timer = setTimeout(() => done("timeout"), COMMIT_WAIT_MS);
        const unsubDisc = race.transport.onDisconnect(() => done("rebooted"));
        const unsubFrame = race.onFrame((f) => {
          if (
            f.cmd === RACE_CMD.FOTA_TWS_COMMIT &&
            f.payload.length > 0 &&
            f.payload[0] !== 0
          ) {
            done(
              new Error(
                f.payload[0] === 1
                  ? "Commit rejected by the earbuds (status 0x1 — the FOTA session timed out or a bud lost sync). Your earbuds are still safe on their previous firmware; click Flash again to resume and commit."
                  : `Commit rejected by the earbuds (status 0x${f.payload[0].toString(16)}). Your previous firmware is untouched.`,
              ),
            );
            return;
          }
          if (f.cmd === 0x0900 && f.type === RACE_TYPE_REQUEST)
            done("rebooted"); // RHO done
          onProgress({
            stage: "committing",
            percent: 99,
            message: `Installing — the buds finish the update and reboot on their own (${Math.round((Date.now() - started) / 1000)} s). Keep them out of the case.`,
          });
        });
        void race
          .sendRaw(frameOf(RACE_CMD.FOTA_TWS_COMMIT))
          .catch((e) => done(e as Error));
      },
    );
    if (outcome instanceof Error) throw outcome;
    if (outcome === "timeout") {
      throw new Error(
        "The earbuds accepted the install but didn't reboot within 10 minutes.",
      );
    }
    onProgress({
      stage: "complete",
      percent: 100,
      message: "Earbuds rebooted into the new firmware.",
    });
  };

  return { pkg, commit };
}

/** `libfota1562` treats status 0, -48 (0xD0), and -47 (0xD1) as success on erase/write/commit. */
function is1562SingleOkStatus(status: number): boolean {
  return status === 0 || status === 0xd0 || status === 0xd1;
}

function build1562SinglePageProgramFrame(
  storageType: number,
  addr: number,
  data: Uint8Array,
): Uint8Array {
  const payload = new Uint8Array(2 + 261);
  const dv = new DataView(payload.buffer);
  payload[0] = storageType & 0xff;
  payload[1] = 1; // libfota1562 FotaStage_12_WriteFlash writes 1 page per packet
  payload[2] = crc8Airoha(data);
  dv.setUint32(3, addr >>> 0, true);
  payload.set(data, 7);
  return buildRaceFrame(RACE_CMD.STORAGE_PAGE_PROGRAM, payload);
}

/**
 * Single-Unit AB1561M / AB1562 / AB1563 Airoha FOTA (`libfota1562`), matching
 * FlyCC / CloudCC `Airoha1562FotaMgr.startUpdateSingleFotaPartition()` + `startSingleCommit()`:
 *
 * Uses plain `0x05` RACE frames (`new RacePacket(0x5A, cmd, payload)`):
 *   - `0x1C00 [0x01, 0xFF, 0x00]` -> 13-byte partition info (`[status, count, rcpt, partId, storage, addr, len]`)
 *   - `0x1C08 [0x01, 0xFF]` -> FOTA start (`0x5D`)
 *   - `0x1C0A [0x01, rcpt]` -> Start transaction (`0x5D`)
 *   - `0x0430 [0x01, rcpt, storage, 0x00]` -> Unlock flash (`0x5D`)
 *   - `0x0404 [0x01, rcpt, storage, addr LE32, 4096 LE32]` -> Erase 4 KB sectors (`0x5D`)
 *   - `0x0402 [storage, 0x01, crc8, addr LE32, 256 B]` -> Write 256 B pages (`0x5B`)
 *   - `0x1C01 [0x01, rcpt, storage]` -> Integrity check (`0x5D`, status must be `0x00`)
 *   - `0x1C06 [0x01, rcpt, 0x11, 0x02]` -> Write single-unit ready state `0x0211` (529) (`0x5D`)
 *   - `0x1C02 [0x01, rcpt]` -> Commit & reboot (`0x5B` / disconnect)
 */
export async function flashSingle1562Fota(
  race: RaceClient,
  fotaData: Uint8Array,
  battery: number | null,
  options: FlashOptions,
): Promise<{ pkg: FotaPackageInfo; commit: () => Promise<void> }> {
  return runSingle1562Fota(race, fotaData, battery, options);
}

// Only the internal dispatcher may reuse the package it just validated.
async function runSingle1562Fota(
  race: RaceClient,
  fotaData: Uint8Array,
  battery: number | null,
  options: FlashOptions,
  preverifiedPkg?: FotaPackageInfo,
  allowResume = true,
): Promise<{ pkg: FotaPackageInfo; commit: () => Promise<void> }> {
  const { onProgress, signal, minBatteryPercent = 20 } = options;

  const checkAbort = () => {
    if (signal?.aborted) {
      throw new Error("Firmware update cancelled by user.");
    }
  };

  const step = async (
    label: string,
    cmd: number,
    payload: Uint8Array,
    type: number,
    timeoutMs: number,
    match?: (f: RaceFrame) => boolean,
  ): Promise<RaceFrame> => {
    checkAbort();
    try {
      return await race.request(
        buildRaceFrame(cmd, payload),
        (f) => f.cmd === cmd && f.type === type && (match ? match(f) : true),
        timeoutMs,
      );
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      throw new Error(`${label}: ${why}`);
    }
  };

  let pkg = preverifiedPkg;
  if (!pkg) {
    onProgress({
      stage: "preflight",
      percent: 0,
      message: "Verifying FOTA package SHA-256…",
    });
    pkg = await parseFotaPackage(fotaData);
    if (!pkg.sha256Valid) {
      throw new Error(
        "FOTA package failed SHA-256 integrity check — file may be corrupt.",
      );
    }
    requireSingleImageProject(pkg, options);
    requireBatteryLevels(
      [{ label: "Headset", value: battery }],
      minBatteryPercent,
      "headset",
    );
  }

  onProgress({
    stage: "query-partition",
    percent: 3,
    message: "Querying AB1561M/AB1562 headset FOTA flash partition…",
  });
  const partResp = await step(
    "Query FOTA partition",
    RACE_CMD.FOTA_PARTITION_INFO,
    new Uint8Array([0x01, 0xff, 0x00]),
    RACE_TYPE_INDICATION,
    5000,
  );
  if (partResp.payload.length < 13) {
    throw new Error(
      `Query FOTA partition: short AB1562 reply (${partResp.payload.length} bytes).`,
    );
  }
  if (partResp.payload[0] !== 0) {
    throw new Error(
      `Query FOTA partition rejected by the headset (status 0x${partResp.payload[0].toString(16)}).`,
    );
  }
  if (partResp.payload[1] < 1) {
    throw new Error("Headset reported zero FOTA partitions.");
  }
  const pdv = new DataView(
    partResp.payload.buffer,
    partResp.payload.byteOffset,
    partResp.payload.byteLength,
  );
  const recipient = partResp.payload[2];
  const storage = partResp.payload[4];
  const partStart = pdv.getUint32(5, true);
  const partLen = pdv.getUint32(9, true);
  if (storage !== 1 && partStart === 0) {
    throw new Error("Headset reported an empty FOTA partition.");
  }
  const eraseLen = Math.ceil(fotaData.length / SECTOR) * SECTOR;
  if (partLen > 0 && eraseLen > partLen) {
    throw new Error(
      `FOTA package (${fotaData.length} B) exceeds the headset's FOTA partition (${partLen} B).`,
    );
  }

  const guard = options.maxLayoutGuard;
  if (guard) {
    const pkgProblem = verifyPinnedOfficialMaxPackage(pkg, guard);
    if (pkgProblem) throw new Error(`${pkgProblem} Nothing was written.`);
    onProgress({
      stage: "query-partition",
      percent: 4,
      message: "Checking the headset's flash layout against the package (read-only)…",
    });
    const reading = await readMaxLayout(race, {
      signal,
      fotaPartition: { storage, offset: flashOffset(partStart), length: partLen },
    });
    const verdict = evaluateMaxLayout(reading, options.expectedDeviceVersion, guard);
    if (!verdict.ok) {
      const failed = verdict.checks
        .filter((c) => !c.ok)
        .map((c) => c.detail)
        .join(" ");
      throw new Error(
        `Flash layout check failed, so ${guard.toVersion} was not installed. ${failed} Nothing was written.`,
      );
    }
  }

  // What did an interrupted attempt already leave in the staging flash? (read-only)
  const sectors = eraseLen / SECTOR;
  const pages = buildStagedPages(fotaData, partStart);
  const readPage = stagedPageReader(race, {
    storageType: storage,
    signal,
    linkDroppedMessage: FOTA_LINK_DROPPED_MSG,
  });
  let staged =
    allowResume && mayResume(fotaData, "headset") ? await countStagedPages(pages, readPage) : 0;

  onProgress({
    stage: "start-transaction",
    percent: 5,
    message: "Entering single-unit AB1562 FOTA mode…",
  });
  const startResp = await step(
    "FOTA start",
    RACE_CMD.FOTA_START,
    new Uint8Array([0x01, 0xff]),
    RACE_TYPE_INDICATION,
    5000,
  );
  if (startResp.payload.length > 0 && !is1562SingleOkStatus(startResp.payload[0])) {
    throw new Error(
      `FOTA start rejected by the headset (status 0x${startResp.payload[0].toString(16)}).`,
    );
  }

  const txResp = await step(
    "Start transaction",
    RACE_CMD.FOTA_START_TRANSACTION,
    new Uint8Array([0x01, recipient]),
    RACE_TYPE_INDICATION,
    5000,
  );
  if (txResp.payload.length > 0 && !is1562SingleOkStatus(txResp.payload[0])) {
    throw new Error(
      `Start transaction rejected by the headset (status 0x${txResp.payload[0].toString(16)}).`,
    );
  }

  const unlockResp = await step(
    "Unlock flash partition",
    RACE_CMD.STORAGE_LOCK_UNLOCK,
    new Uint8Array([0x01, recipient, storage, 0x00]),
    RACE_TYPE_INDICATION,
    5000,
  );
  if (unlockResp.payload.length > 0 && !is1562SingleOkStatus(unlockResp.payload[0])) {
    throw new Error(
      `Unlock flash rejected by the headset (status 0x${unlockResp.payload[0].toString(16)}).`,
    );
  }

  // Starting a transaction must not have cleared the staged pages: look again first.
  if (
    staged > 0 &&
    (await countStagedPages([pages[0], pages[staged - 1]], readPage)) !== 2
  ) {
    staged = 0;
  }
  let plan = planResume(pages, partStart, sectors, staged);
  if (!mayContinueFrom(fotaData, "headset", plan.firstPage)) {
    plan = planResume(pages, partStart, sectors, 0);
  }
  const resumed = plan.firstPage > 0;
  if (resumed) {
    onProgress({
      stage: "start-transaction",
      percent: 5,
      message: `${plan.keptPercent}% of this update is already on the headset. Continuing from there…`,
    });
  }

  const RETRY_WAITS_MS = [500, 1500, 3500, 6000];
  for (let i = plan.firstSector; i < sectors; i++) {
    const addr = (partStart + i * SECTOR) >>> 0;
    const payload = new Uint8Array(11);
    const dv = new DataView(payload.buffer);
    payload[0] = 0x01;
    payload[1] = recipient;
    payload[2] = storage;
    dv.setUint32(3, addr, true);
    dv.setUint32(7, SECTOR, true);

    let lastErr = "";
    let ok = false;
    for (let attempt = 0; attempt <= RETRY_WAITS_MS.length; attempt++) {
      if (attempt > 0) {
        onProgress({
          stage: "erase",
          percent: 6 + Math.round((i / sectors) * 14),
          message: `Headset busy erasing sector ${i + 1}/${sectors} (${lastErr}) — retrying ${attempt}/${RETRY_WAITS_MS.length}…`,
        });
        await new Promise((r) => setTimeout(r, RETRY_WAITS_MS[attempt - 1]));
      }
      checkAbort();
      try {
        const resp = await step(
          `Erase sector 0x${addr.toString(16)}`,
          RACE_CMD.STORAGE_PARTITION_ERASE,
          payload,
          RACE_TYPE_INDICATION,
          8000,
          (f) => {
            if (f.payload.length < 8) return true;
            const rdv = new DataView(
              f.payload.buffer,
              f.payload.byteOffset,
              f.payload.byteLength,
            );
            return rdv.getUint32(4, true) === addr;
          },
        );
        if (resp.payload.length === 0 || is1562SingleOkStatus(resp.payload[0])) {
          ok = true;
          break;
        }
        lastErr = `status 0x${resp.payload[0].toString(16)}`;
      } catch (e) {
        if (signal?.aborted) throw e;
        if (!race.transport.connected) throw new Error(FOTA_LINK_DROPPED_MSG);
        lastErr = e instanceof Error ? e.message : String(e);
      }
    }
    if (!ok) {
      throw new Error(
        `Failed erasing sector 0x${addr.toString(16)} after ${RETRY_WAITS_MS.length + 1} tries (${lastErr}).`,
      );
    }
    if (i % 8 === 0 || i + 1 === sectors) {
      onProgress({
        stage: "erase",
        percent: 6 + Math.round(((i + 1) / sectors) * 14),
        message: `Erasing staging flash (${i + 1}/${sectors} sectors)…`,
      });
    }
  }

  for (let i = plan.firstPage; i < pages.length; i++) {
    const pg = pages[i];
    const frame = build1562SinglePageProgramFrame(storage, pg.addr, pg.data);
    let lastErr = "";
    let ok = false;
    for (let attempt = 0; attempt <= RETRY_WAITS_MS.length; attempt++) {
      if (attempt > 0) {
        onProgress({
          stage: "program",
          percent: 20 + Math.round((i / Math.max(1, pages.length)) * 72),
          message: `Headset busy at page ${i + 1}/${pages.length} (${lastErr}) — retrying ${attempt}/${RETRY_WAITS_MS.length}…`,
          pagesWritten: i,
          pagesTotal: pages.length,
        });
        await new Promise((r) => setTimeout(r, RETRY_WAITS_MS[attempt - 1]));
      }
      checkAbort();
      try {
        const resp = await race.request(
          frame,
          (f) => {
            if (
              f.cmd !== RACE_CMD.STORAGE_PAGE_PROGRAM ||
              f.type !== RACE_TYPE_RESPONSE
            ) {
              return false;
            }
            if (f.payload.length < 7) return true;
            const rdv = new DataView(
              f.payload.buffer,
              f.payload.byteOffset,
              f.payload.byteLength,
            );
            return rdv.getUint32(3, true) === pg.addr;
          },
          5000,
        );
        const count = resp.payload.length >= 3 ? resp.payload[2] : 1;
        if (
          (resp.payload.length === 0 || is1562SingleOkStatus(resp.payload[0])) &&
          count > 0
        ) {
          ok = true;
          break;
        }
        lastErr =
          count === 0
            ? "write queue full (0 pages accepted)"
            : `status 0x${resp.payload[0].toString(16)}`;
      } catch (e) {
        if (signal?.aborted) throw e;
        if (!race.transport.connected) throw new Error(FOTA_LINK_DROPPED_MSG);
        lastErr = e instanceof Error ? e.message : String(e);
      }
    }
    if (!ok) {
      throw new Error(
        `Failed writing page 0x${pg.addr.toString(16)} after ${RETRY_WAITS_MS.length + 1} tries (${lastErr}).`,
      );
    }
    if (i % 16 === 0 || i + 1 === pages.length) {
      onProgress({
        stage: "program",
        percent: 20 + Math.round(((i + 1) / Math.max(1, pages.length)) * 72),
        message: `Writing firmware (${i + 1}/${pages.length} pages)…`,
        pagesWritten: i + 1,
        pagesTotal: pages.length,
      });
    }
  }

  onProgress({
    stage: "integrity-check",
    percent: 94,
    message: "Verifying staged firmware SHA-256…",
  });
  const check = await step(
    "Integrity check",
    RACE_CMD.FOTA_INTEGRITY_CHECK,
    new Uint8Array([0x01, recipient, storage]),
    RACE_TYPE_INDICATION,
    30000,
  );
  if (check.payload.length === 0 || check.payload[0] !== 0) {
    if (resumed) {
      rejectStagedCopy(fotaData, "headset");
      onProgress({
        stage: "start-transaction",
        percent: 5,
        message: "The continued copy did not pass its check. Writing it again from the start…",
      });
      return runSingle1562Fota(race, fotaData, battery, options, pkg, false);
    }
    throw new Error(
      `Headset rejected staged firmware integrity check (status 0x${(check.payload[0] ?? 0xff).toString(16)}).`,
    );
  }

  acceptStagedCopy(fotaData, "headset");

  // Single-unit state 0x0211 (529): staged & verified, ready to commit (`Airoha1562FotaMgr`)
  const stateResp = await step(
    "Write FOTA state 0x211",
    RACE_CMD.FOTA_WRITE_STATE,
    new Uint8Array([0x01, recipient, 0x11, 0x02]),
    RACE_TYPE_INDICATION,
    5000,
  );
  if (stateResp.payload.length > 0 && !is1562SingleOkStatus(stateResp.payload[0])) {
    throw new Error(
      `Write FOTA state 0x211 rejected by the headset (status 0x${stateResp.payload[0].toString(16)}).`,
    );
  }

  onProgress({
    stage: "ready-to-commit",
    percent: 98,
    message: "Staged & verified. Ready to commit and reboot.",
  });

  const commit = async () => {
    onProgress({
      stage: "committing",
      percent: 99,
      message: "Committing firmware — headset will reboot automatically…",
    });
    const COMMIT_WAIT_MS = 10 * 60_000;
    const outcome = await new Promise<"rebooted" | "timeout" | Error>(
      (resolve) => {
        let settled = false;
        const done = (v: "rebooted" | "timeout" | Error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          unsubFrame();
          unsubDisc();
          resolve(v);
        };
        const timer = setTimeout(() => done("timeout"), COMMIT_WAIT_MS);
        const unsubDisc = race.transport.onDisconnect(() => done("rebooted"));
        const unsubFrame = race.onFrame((f) => {
          if (
            f.cmd === RACE_CMD.FOTA_COMMIT &&
            f.payload.length > 0 &&
            !is1562SingleOkStatus(f.payload[0])
          ) {
            done(
              new Error(
                f.payload[0] === 21
                  ? "Commit rejected: headset battery is too low."
                  : `Commit rejected by the headset (status 0x${f.payload[0].toString(16)}). Your previous firmware is untouched.`,
              ),
            );
          }
        });
        void race
          .sendRaw(
            buildRaceFrame(
              RACE_CMD.FOTA_COMMIT,
              new Uint8Array([0x01, recipient]),
            ),
          )
          .catch((e) => done(e as Error));
      },
    );
    if (outcome instanceof Error) throw outcome;
    if (outcome === "timeout") {
      throw new Error(
        "The headset accepted the install but didn't reboot within 10 minutes.",
      );
    }
    onProgress({
      stage: "complete",
      percent: 100,
      message: "Headset rebooted into the new firmware.",
    });
  };

  return { pkg, commit };
}

/**
 * Single-Unit Airoha FOTA (AirPods Max TB — AB1561M / AB1562 via `libfota1562`,
 * or AB1568 / AB157x via `libfota1568`), auto-selecting the right wire format.
 */
export async function flashSingleFota(
  race: RaceClient,
  fotaData: Uint8Array,
  battery: number | null,
  options: FlashOptions,
  allowResume = true,
): Promise<{ pkg: FotaPackageInfo; commit: () => Promise<void> }> {
  const { onProgress, signal, minBatteryPercent = 20, singleProtocol = "auto" } = options;

  const checkAbort = () => {
    if (signal?.aborted) {
      throw new Error("Firmware update cancelled by user.");
    }
  };

  let fotaStarted = false;
  const frameOf = (cmd: number, payload?: Uint8Array) => {
    const f = buildRaceFrame(cmd, payload);
    return fotaStarted ? asFotaFrame(f) : f;
  };

  const step = async (
    label: string,
    cmd: number,
    payload: Uint8Array | undefined,
    type: number | undefined,
    timeoutMs: number,
    frame?: Uint8Array,
  ): Promise<RaceFrame> => {
    checkAbort();
    try {
      return await race.request(
        frame ?? frameOf(cmd, payload),
        (f) =>
          f.cmd === cmd &&
          (type === undefined ? f.type !== RACE_TYPE_REQUEST : f.type === type),
        timeoutMs,
      );
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      throw new Error(`${label}: ${why}`);
    }
  };

  const requireOk = (label: string, resp: RaceFrame) => {
    if (resp.payload.length > 0 && resp.payload[0] !== 0) {
      throw new Error(
        `${label} rejected by the headset (status 0x${resp.payload[0].toString(16)}).`,
      );
    }
  };

  const RETRY_WAITS_MS = [600, 2000, 5000, 9000];
  const retrying = async (
    label: string,
    cmd: number,
    frame: Uint8Array,
    type: number,
    timeoutMs: number,
    addrOffset: number,
    addr: number,
    onWait: (attempt: number, why: string) => void,
  ): Promise<void> => {
    let lastWhy = "";
    for (let attempt = 0; attempt <= RETRY_WAITS_MS.length; attempt++) {
      if (attempt > 0) {
        onWait(attempt, lastWhy);
        await new Promise((r) => setTimeout(r, RETRY_WAITS_MS[attempt - 1]));
      }
      checkAbort();
      try {
        const resp = await race.request(
          frame,
          (f) => {
            if (f.cmd !== cmd || f.type !== type) return false;
            if (f.payload.length < addrOffset + 4) return true;
            const a =
              (f.payload[addrOffset] |
                (f.payload[addrOffset + 1] << 8) |
                (f.payload[addrOffset + 2] << 16) |
                (f.payload[addrOffset + 3] << 24)) >>>
              0;
            return a === addr;
          },
          timeoutMs,
        );
        const pagesAccepted =
          cmd !== RACE_CMD.STORAGE_PAGE_PROGRAM ||
          (resp.payload.length >= 3 && resp.payload[2] > 0);
        if (
          (resp.payload.length === 0 || resp.payload[0] === 0) &&
          pagesAccepted
        )
          return;
        lastWhy =
          resp.payload[0] !== 0
            ? `status 0x${resp.payload[0].toString(16)}`
            : "write queue full (0 pages accepted)";
      } catch (e) {
        if (signal?.aborted) throw e;
        if (!race.transport.connected) {
          throw new Error(FOTA_LINK_DROPPED_MSG);
        }
        lastWhy = e instanceof Error ? e.message : String(e);
      }
    }
    throw new Error(
      `${label} failed after ${RETRY_WAITS_MS.length + 1} tries (${lastWhy}).`,
    );
  };

  const writeState = async (state: number) => {
    const label = `Write FOTA state 0x${state.toString(16)}`;
    requireOk(
      label,
      await step(
        label,
        RACE_CMD.FOTA_WRITE_STATE,
        new Uint8Array([state & 0xff, (state >> 8) & 0xff]),
        RACE_TYPE_RESPONSE,
        5000,
      ),
    );
  };

  onProgress({
    stage: "preflight",
    percent: 0,
    message: "Verifying FOTA package SHA-256…",
  });
  const pkg = await parseFotaPackage(fotaData);
  if (!pkg.sha256Valid) {
    throw new Error(
      "FOTA package failed SHA-256 integrity check — file may be corrupt.",
    );
  }
  if (!options.allowNonAB1571 && !pkg.isAB1571Compatible) {
    throw new Error(
      `Target chip mismatch: package is for "${pkg.targetChip ?? "unknown"}", expected AB1571*.`,
    );
  }
  requireSingleImageProject(pkg, options);
  requireBatteryLevels(
    [{ label: "Headset", value: battery }],
    minBatteryPercent,
    "headset",
  );

  const versionIndicates1561M = /^V?152\./i.test(
    pkg.version ?? options.expectedDeviceVersion ?? "",
  );
  if (
    singleProtocol === "ab1562" ||
    (singleProtocol === "auto" &&
      (pkg.chipFamily === "AB1562" || versionIndicates1561M))
  ) {
    return runSingle1562Fota(race, fotaData, battery, options, pkg, allowResume);
  }
  if (options.maxLayoutGuard) {
    throw new Error(
      "The flash-layout check only runs on the AB1561M single-unit route. Nothing was written.",
    );
  }

  onProgress({
    stage: "query-partition",
    percent: 3,
    message: "Querying headset FOTA flash partition…",
  });
  const partResp = await step(
    "Query FOTA partition",
    RACE_CMD.FOTA_PARTITION_INFO,
    new Uint8Array([0x00]),
    RACE_TYPE_INDICATION,
    5000,
  );
  requireOk("Query FOTA partition", partResp);
  // AB1561M / AB1562 single-unit chips interpret `0x1C00 [0x00]` as `count = 0` and answer
  // `[status=0x00, count=0x00]` (2 bytes). Automatically switch to the `libfota1562` flow.
  if (
    singleProtocol === "auto" &&
    partResp.payload.length === 2 &&
    partResp.payload[0] === 0 &&
    partResp.payload[1] === 0
  ) {
    return runSingle1562Fota(race, fotaData, battery, options, pkg, allowResume);
  }
  if (partResp.payload.length < 11) {
    throw new Error(
      `Query FOTA partition: short reply (${partResp.payload.length} bytes).`,
    );
  }
  const pdv = new DataView(
    partResp.payload.buffer,
    partResp.payload.byteOffset,
    partResp.payload.byteLength,
  );
  const storage = partResp.payload[2];
  const partStart = pdv.getUint32(3, true);
  const partLen = pdv.getUint32(7, true);
  if (storage !== 1 && partStart === 0) {
    throw new Error("Headset reported an empty FOTA partition.");
  }
  const eraseLen = Math.ceil(fotaData.length / SECTOR) * SECTOR;
  if (partLen - SECTOR > 0 && eraseLen > partLen - SECTOR) {
    throw new Error("FOTA package exceeds the headset's FOTA partition size.");
  }

  // What did an interrupted attempt already leave in the staging flash? (read-only)
  const sectors = eraseLen / SECTOR;
  const pages = buildStagedPages(fotaData, partStart);
  const staged =
    allowResume && mayResume(fotaData, "headset")
      ? await countStagedPages(
          pages,
          stagedPageReader(race, {
            storageType: storage,
            signal,
            linkDroppedMessage: FOTA_LINK_DROPPED_MSG,
          }),
        )
      : 0;
  let plan = planResume(pages, partStart, sectors, staged);
  if (!mayContinueFrom(fotaData, "headset", plan.firstPage)) {
    plan = planResume(pages, partStart, sectors, 0);
  }
  const resumed = plan.firstPage > 0;

  onProgress({
    stage: "start-transaction",
    percent: 5,
    message: "Entering single-unit FOTA mode…",
  });
  try {
    fotaStarted = true;
    const startResp = await step(
      "FOTA start",
      RACE_CMD.FOTA_START,
      new Uint8Array([0x01, FOTA_MODE_ACTIVE]),
      RACE_TYPE_INDICATION,
      5000,
    );
    if (startResp.payload.length > 0 && startResp.payload[0] !== 0) {
      fotaStarted = false;
    }
  } catch (e) {
    if (signal?.aborted) throw e;
  }

  requireOk(
    "Start transaction",
    await step(
      "Start transaction",
      RACE_CMD.FOTA_START_TRANSACTION,
      undefined,
      RACE_TYPE_RESPONSE,
      5000,
    ),
  );
  try {
    await step(
      "Unlock flash protect bit",
      RACE_CMD.FLASH_SET_PROTECT_BIT,
      new Uint8Array([0x00]),
      RACE_TYPE_RESPONSE,
      2000,
    );
  } catch (e) {
    if (signal?.aborted) throw e;
  }
  await writeState(0x0200);

  if (resumed) {
    onProgress({
      stage: "start-transaction",
      percent: 5,
      message: `${plan.keptPercent}% of this update is already on the headset. Continuing from there…`,
    });
  }
  for (let i = plan.firstSector; i < sectors; i++) {
    const addr = partStart + i * SECTOR;
    const payload = new Uint8Array(9);
    const dv = new DataView(payload.buffer);
    payload[0] = storage;
    dv.setUint32(1, SECTOR, true);
    dv.setUint32(5, addr, true);
    await retrying(
      `Erase sector 0x${addr.toString(16)}`,
      RACE_CMD.STORAGE_PARTITION_ERASE,
      frameOf(RACE_CMD.STORAGE_PARTITION_ERASE, payload),
      RACE_TYPE_INDICATION,
      8000,
      6,
      addr,
      (n, why) =>
        onProgress({
          stage: "erase",
          percent: 6 + Math.round((i / sectors) * 14),
          message: `Headset busy erasing sector ${i + 1}/${sectors} (${why}) — retrying ${n}/${RETRY_WAITS_MS.length}…`,
        }),
    );
    if (i % 8 === 0 || i + 1 === sectors) {
      onProgress({
        stage: "erase",
        percent: 6 + Math.round(((i + 1) / sectors) * 14),
        message: `Erasing staging flash (${i + 1}/${sectors} sectors)…`,
      });
    }
  }

  await writeState(0x0201);
  await writeState(0x0210);

  let written = plan.firstPage;
  for (let i = plan.firstPage; i < pages.length; i += PAGES_PER_WRITE) {
    const batch = pages.slice(i, i + PAGES_PER_WRITE);
    await retrying(
      `Write 0x${batch[0].addr.toString(16)}`,
      RACE_CMD.STORAGE_PAGE_PROGRAM,
      buildPageProgramFrame(storage, batch, fotaStarted),
      RACE_TYPE_RESPONSE,
      5000,
      3,
      batch[0].addr,
      (n, why) =>
        onProgress({
          stage: "program",
          percent: 20 + Math.round((written / Math.max(1, pages.length)) * 72),
          message: `Headset busy at page ${written + 1}/${pages.length} (${why}) — retrying ${n}/${RETRY_WAITS_MS.length}…`,
          pagesWritten: written,
          pagesTotal: pages.length,
        }),
    );
    written += batch.length;
    if (((i - plan.firstPage) / PAGES_PER_WRITE) % 8 === 0 || written === pages.length) {
      onProgress({
        stage: "program",
        percent: 20 + Math.round((written / Math.max(1, pages.length)) * 72),
        message: `Writing firmware (${written}/${pages.length} pages)…`,
        pagesWritten: written,
        pagesTotal: pages.length,
      });
    }
  }

  onProgress({
    stage: "integrity-check",
    percent: 94,
    message: "Verifying staged firmware SHA-256…",
  });
  const check = await step(
    "Integrity check",
    RACE_CMD.FOTA_INTEGRITY_CHECK,
    new Uint8Array([0x01, 0x00, storage]),
    RACE_TYPE_INDICATION,
    30000,
  );
  if (check.payload.length === 0 || check.payload[0] !== 0) {
    if (resumed) {
      rejectStagedCopy(fotaData, "headset");
      onProgress({
        stage: "start-transaction",
        percent: 5,
        message: "The continued copy did not pass its check. Writing it again from the start…",
      });
      return flashSingleFota(race, fotaData, battery, options, false);
    }
    throw new Error(
      `Headset rejected staged firmware integrity check (status 0x${(check.payload[0] ?? 0xff).toString(16)}).`,
    );
  }
  acceptStagedCopy(fotaData, "headset");
  await writeState(0x0211);

  onProgress({
    stage: "ready-to-commit",
    percent: 98,
    message: "Staged & verified. Ready to commit and reboot.",
  });

  const commit = async () => {
    onProgress({
      stage: "committing",
      percent: 99,
      message: "Committing firmware — headset will reboot automatically…",
    });
    const COMMIT_WAIT_MS = 10 * 60_000;
    const outcome = await new Promise<"rebooted" | "timeout" | Error>(
      (resolve) => {
        let settled = false;
        const done = (v: "rebooted" | "timeout" | Error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          unsubFrame();
          unsubDisc();
          resolve(v);
        };
        const timer = setTimeout(() => done("timeout"), COMMIT_WAIT_MS);
        const unsubDisc = race.transport.onDisconnect(() => done("rebooted"));
        const unsubFrame = race.onFrame((f) => {
          if (
            f.cmd === RACE_CMD.FOTA_COMMIT &&
            f.payload.length > 0 &&
            f.payload[0] !== 0
          ) {
            done(
              new Error(
                `Commit rejected by the headset (status 0x${f.payload[0].toString(16)}). Your previous firmware is untouched.`,
              ),
            );
          }
        });
        void race
          .sendRaw(frameOf(RACE_CMD.FOTA_COMMIT, new Uint8Array([0x00])))
          .catch((e) => done(e as Error));
      },
    );
    if (outcome instanceof Error) throw outcome;
    if (outcome === "timeout") {
      throw new Error(
        "The headset accepted the install but didn't reboot within 10 minutes.",
      );
    }
    onProgress({
      stage: "complete",
      percent: 100,
      message: "Headset rebooted into the new firmware.",
    });
  };

  return { pkg, commit };
}
