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
  crc8Airoha,
  RACE_HEAD_FOTA,
  toHex,
} from "./race";
import { type Said, say } from "./say";
import {
  type EarbudName,
  FlashError,
  type FlashTarget,
  type Refusal,
  earbudNames,
  hexAddress,
  hexStatus,
  noAnswer,
  refusal,
  refusalError,
  refusedStep,
  sayWith,
  whyOf,
} from "./flashText";
import { borrowsVersion, extractProjectCode, isDualCupProject, knownChipForProject } from "./airohaProject";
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
import { type S52Pass, passLifts } from "../s52/pass";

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
 * AB1562F/U/A earbuds with 2 MB of flash. A package is parked where their sounds are stored,
 * because nothing else is big enough, and the maker ships those sounds as a separate raw image
 * that its own app writes afterwards. Seen on a real S52: `.125` to `.128` in Studio, chime gone
 * (AR-NB65Y6), while the same owner's untouched `.29` still has it (AR-Q4EM24). The others have
 * the same package layout and the same separate image on the maker's server.
 *
 * Studio can write that image only on an S52, which has a guided page of its own (`src/s52`).
 * Every other way to install something is closed for all of them.
 */
const SOUND_WIPING_PROJECTS = new Set(["S25", "S30", "S32", "S52", "S230", "S400", "S410"]);

/** Whether installing a package on this project erases the earbuds' sounds. */
export function updateWipesSounds(project: string | null | undefined): boolean {
  return SOUND_WIPING_PROJECTS.has((project ?? "").trim().toUpperCase());
}

export interface FotaProjectMatch extends Partial<Refusal> {
  ok: boolean;
  deviceProject: string | null;
  pkgProject: string | null;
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
  // First: nothing lifts this one, and what follows trusts the version number.
  if (borrowsVersion(deviceCompanyHint)) {
    return { ok: false, deviceProject, pkgProject, ...refusal("flash.model.borrowed", {}, deviceCompanyHint ?? undefined) };
  }
  if (updateWipesSounds(pkgProject)) {
    return {
      ok: false,
      deviceProject,
      pkgProject,
      ...refusal("flash.model.wipesSounds", {}, pkgProject ?? undefined),
    };
  }
  if (!deviceProject) {
    if (!pkgProject) {
      return {
        ok: false,
        deviceProject: null,
        pkgProject: null,
        ...refusal("flash.model.bothUnknown"),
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
      ...refusal("flash.model.deviceUnknown", { file: pkgProject }),
    };
  }
  if (!pkgProject) {
    return {
      ok: false,
      deviceProject,
      pkgProject: null,
      ...refusal("flash.model.fileUnknown", { device: deviceProject }),
    };
  }
  if (deviceProject !== pkgProject) {
    return {
      ok: false,
      deviceProject,
      pkgProject,
      ...refusal("flash.model.wrong", { file: pkgProject, device: deviceProject }),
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
  /** English, for the log. The screen shows `text`: spread `say(...)` to fill both. */
  message: string;
  text?: Said["text"];
  /** Which earbud is being written, where the protocol does one after the other. */
  bud?: 1 | 2;
  pagesWritten?: number;
  pagesTotal?: number;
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
    throw new FlashError("flash.file.withdrawn");
  }
  return pkg;
}

/** Read-only inspection for the offline build verifier. Does not authorize installation. */
export async function inspectFotaPackage(data: Uint8Array): Promise<FotaPackageInfo> {
  if (data.length < 0x1100) {
    throw new FlashError("flash.file.tooSmall", {}, `${data.length} bytes`);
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
  /** Which side the connected earbud is on, to call the earbuds by their side in messages. */
  agentSide?: "left" | "right" | null;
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
  /** From the guided page for S52 earbuds, for its own two packages only: see `src/s52/pass.ts`. */
  s52Pass?: S52Pass;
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
  if (passLifts(options.s52Pass, pkg, projectMatch)) {
    return { ok: true, deviceProject: projectMatch.deviceProject, pkgProject: projectMatch.pkgProject };
  }
  if (!projectMatch.ok) {
    throw refusalError({ ...refusal("flash.model.bothUnknown"), ...projectMatch });
  }
  return projectMatch;
}

// Keep the two-cup rule at the transfer boundary as well as in the UI.
// Older stock packages may identify the project only through the file hint.
function requireSingleImageProject(pkg: FotaPackageInfo, options: FlashOptions): void {
  if (isDualCupProject(requireProjectMatch(pkg, options).pkgProject)) {
    throw new FlashError("flash.file.needsPair");
  }
}

/**
 * Battery gate shared by every flasher. A level that could not be read is unknown,
 * never a pass: a bud that browns out during the commit cannot be rescued from the app.
 */
export function requireBatteryLevels(
  levels: Array<{ label: string; value: number | null }>,
  minBatteryPercent: number,
  target: "both" | "headset",
): void {
  const shown = levels
    .map((l) => `${l.label}: ${l.value === null ? "unknown" : `${l.value}%`}`)
    .join(", ");
  const known = levels.flatMap((l) => (l.value === null ? [] : [l.value]));
  if (known.length < levels.length || known.length === 0) {
    throw new FlashError(`flash.batteryUnknown.${target}`, {}, shown);
  }
  const lowest = Math.min(...known);
  if (lowest < minBatteryPercent) {
    throw new FlashError(
      `flash.batteryLow.${target}`,
      { lowest, needed: minBatteryPercent },
      shown,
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
      throw new FlashError("flash.cancelled");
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

/** What only the log says about a line of progress: a repeated pass, and why. */
const logNote = (...parts: string[]) => parts.filter(Boolean).join(", ");

const tooBig = (target: "both" | "headset", detail: string) =>
  new FlashError(`flash.file.tooBig.${target}`, {}, detail);

function requireAB1571(pkg: FotaPackageInfo): void {
  if (pkg.isAB1571Compatible) return;
  throw new FlashError(
    "flash.file.wrongChip",
    {},
    `file is for ${pkg.targetChip ?? "an unknown chip"}, expected AB1571`,
  );
}

/** How sure Studio is that an install went through. */
export interface InstallResult {
  /**
   * - `acknowledged`: the earbuds accepted the install command and then restarted.
   * - `link-closed`: the command was sent completely and then the link closed. That is what a
   *   restart looks like, but nothing else confirmed it.
   *
   * Neither proves the new version runs. Only reading it after the restart does.
   */
  outcome: "acknowledged" | "link-closed";
}

/** The earbuds copy the update into place themselves; 10 minutes is far more than they need. */
const INSTALL_WAIT_MS = 10 * 60_000;

/**
 * Send the one command that starts the install, and wait for the restart. FlyCC
 * (`FotaStageTwsCommit`) keeps the link open too: the answer is only the start, and closing
 * the link or the case right after it interrupts the install.
 */
async function installAndWait(
  race: RaceClient,
  target: "both" | "headset",
  options: {
    cmd: number;
    frame: Uint8Array;
    onProgress: (p: FotaProgress) => void;
    accepted: (status: number) => boolean;
    refused: (status: number) => FlashError;
    /** A frame that announces the restart, besides the link closing. */
    restarting?: (f: RaceFrame) => boolean;
  },
): Promise<InstallResult> {
  const { cmd, frame, onProgress, accepted, refused, restarting } = options;
  onProgress({ stage: "committing", percent: 99, ...say(`flash.installing.${target}`) });
  if (!race.transport.connected) throw new FlashError("flash.commit.notSent");
  const result = await new Promise<InstallResult>((resolve, reject) => {
    // A closed link only means "restarting" once the command has left completely, or was
    // answered.
    let sent = false;
    let acknowledged = false;
    const settle = (finish: () => void) => {
      clearTimeout(timer);
      unsubFrame();
      unsubDisc();
      finish();
    };
    const fail = (e: FlashError) => settle(() => reject(e));
    const restarted = () =>
      settle(() => resolve({ outcome: acknowledged ? "acknowledged" : "link-closed" }));
    const timer = setTimeout(
      () =>
        fail(
          new FlashError(
            `flash.commit.${acknowledged ? "noRestart" : "noRestartUnconfirmed"}.${target}`,
          ),
        ),
      INSTALL_WAIT_MS,
    );
    const unsubDisc = race.transport.onDisconnect(() =>
      sent || acknowledged ? restarted() : fail(new FlashError("flash.commit.unknown")),
    );
    const unsubFrame = race.onFrame((f) => {
      if (f.cmd === cmd && f.payload.length > 0) {
        if (!accepted(f.payload[0])) {
          fail(refused(f.payload[0]));
          return;
        }
        if (f.type !== RACE_TYPE_REQUEST) acknowledged = true;
      }
      if (restarting?.(f)) {
        restarted();
      }
    });
    race.sendRaw(frame).then(
      () => {
        sent = true;
      },
      (e) => {
        if (!acknowledged) fail(new FlashError("flash.commit.unknown", {}, whyOf(e)));
      },
    );
  });
  onProgress({
    stage: "complete",
    percent: 100,
    ...say(
      `flash.${result.outcome === "acknowledged" ? "done" : "doneUnconfirmed"}.${target}`,
    ),
  });
  return result;
}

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
): Promise<{ pkg: FotaPackageInfo; commit: () => Promise<InstallResult> }> {
  const { onProgress, signal, minBatteryPercent = 20 } = options;
  const [first, second] = earbudNames(options.agentSide);

  const checkAbort = () => {
    if (signal?.aborted) {
      throw new FlashError("flash.cancelled");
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
    target: FlashTarget = "both",
  ): Promise<RaceFrame> => {
    checkAbort();
    try {
      return await race.request(
        frameOf(cmd, payload),
        (f) =>
          f.cmd === cmd &&
          (type === undefined ? f.type !== RACE_TYPE_REQUEST : f.type === type),
        timeoutMs,
      );
    } catch (e) {
      throw noAnswer(race.transport, target, label, e);
    }
  };

  const requireOk = (label: string, resp: RaceFrame) => {
    if (resp.payload.length > 0 && resp.payload[0] !== 0) {
      throw refusedStep("both", label, resp.payload[0]);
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
    target: FlashTarget,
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
    let answered = false;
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
        answered = true;
        lastWhy =
          resp.payload[0] !== 0
            ? hexStatus(resp.payload[0])
            : "write queue full (0 pages accepted)";
      } catch (e) {
        if (signal?.aborted) throw e;
        if (!race.transport.connected) throw new FlashError("flash.linkDropped");
        answered = false;
        lastWhy = whyOf(e);
      }
    }
    throw new FlashError(
      `flash.${answered ? "refused" : "noAnswer"}.${target}`,
      {},
      `${label} failed after ${RETRY_WAITS_MS.length + 1} tries: ${lastWhy}`,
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
    let answered = false;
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
        answered = true;
        lastWhy = status !== 0 ? hexStatus(status) : "relay queue full (0 pages accepted)";
      } catch (e) {
        if (signal?.aborted) throw e;
        if (!race.transport.connected) throw new FlashError("flash.linkDropped");
        answered = false;
        lastWhy = whyOf(e);
      }
    }
    throw new FlashError(
      `flash.${answered ? "refused" : "noAnswer"}.${second}`,
      {},
      `${label} failed after ${RETRY_WAITS_MS.length + 1} tries: ${lastWhy}`,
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
    ...say("flash.checkingFile"),
  });
  const pkg = await parseFotaPackage(fotaData);
  if (!pkg.sha256Valid) throw new FlashError("flash.file.damaged", {}, "SHA-256 mismatch");
  if (partnerData !== fotaData) {
    const partnerPkg = await parseFotaPackage(partnerData);
    if (!partnerPkg.sha256Valid) {
      throw new FlashError("flash.file.damaged", {}, "second file, SHA-256 mismatch");
    }
    if (!options.allowNonAB1571) requireAB1571(partnerPkg);
  }
  if (!options.allowNonAB1571) requireAB1571(pkg);
  if (options.modelGate !== "hr-board") requireSingleImageProject(pkg, options);
  requireBatteryLevels(
    [
      { label: "Agent", value: batteryAgent },
      { label: "Partner", value: batteryPartner },
    ],
    minBatteryPercent,
    "both",
  );

  const peer = await waitForPeerDestination(race, {
    signal,
    attempts: 4,
    timeoutMs: 1500,
    delayMs: 500,
  });
  if (!peer) {
    throw new FlashError("flash.needBoth");
  }

  // ── Query partition ───────────────────────────────────────────────────────
  onProgress({
    stage: "query-partition",
    percent: 2,
    ...sayWith("query partitions", "flash.prepare.both"),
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
    throw new FlashError(
      "flash.badReply.both",
      {},
      `Query FOTA partition: ${partResp.payload.length} bytes`,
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
    throw new FlashError("flash.badReply.both", {}, "empty FOTA partition");
  }
  const agentEraseLen = Math.ceil(fotaData.length / SECTOR) * SECTOR;
  const partnerEraseLen = Math.ceil(partnerData.length / SECTOR) * SECTOR;
  if (agentLen - SECTOR > 0 && agentEraseLen > agentLen - SECTOR) {
    throw tooBig("both", `first earbud: ${agentEraseLen} of ${agentLen - SECTOR} bytes`);
  }
  if (partnerLen - SECTOR > 0 && partnerEraseLen > partnerLen - SECTOR) {
    throw tooBig("both", `second earbud: ${partnerEraseLen} of ${partnerLen - SECTOR} bytes`);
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
    ...sayWith("enter update mode", "flash.prepare.both"),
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
    ...sayWith("start transaction", "flash.prepare.both"),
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
      first,
      `Write ${hexAddress(batch[0].addr)}`,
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
    onBlock: (who: EarbudName) => (done: number) => void,
  ): Promise<[SectorState[] | null, SectorState[] | null]> => {
    const agentFirst = await sectorState(0, 0);
    if (agentFirst === null) return [null, null];
    const partnerFirst = await sectorState(1, 0);
    // Only the partner's reply was missing: the connected bud can still be compared.
    if (partnerFirst === null) sha0431 = true;
    if (agentFirst !== "file" && partnerFirst !== "file") return [null, null];
    const agent = agentFirst === "dirty" ? null : await classify(0, onBlock(first), true);
    const partner =
      partnerFirst === null || partnerFirst === "dirty"
        ? null
        : await classify(1, onBlock(second), true);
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
      ...say("flash.again.both"),
    });
    return flashTwsFota(race, fotaData, batteryAgent, batteryPartner, options, false);
  };

  // ── Erase → program → read back, repeated for any sector that didn't take ──
  const MAX_PASSES = 3;
  let agentMatches: boolean | null = null;
  let repairedSectors = 0;
  for (let pass = 1; pass <= MAX_PASSES; pass++) {
    const note = (more = "") => logNote(pass > 1 ? `pass ${pass}` : "", more);
    if (pass > 1) {
      await writeState(0x0300);
      await writeTwsState(0x0300);
    }
    // What is actually in flash right now?
    const scan = (who: EarbudName) => (b: number) =>
      onProgress({
        stage: "erase",
        percent: 5,
        ...sayWith(note(), `flash.scan.${who}`, {
          percent: Math.round((b / fotaData.length) * 100),
        }),
      });
    // Pass 1 looks for an interrupted attempt with this file. Without one, every sector on
    // both buds is erased and written, like FlyCC. Later passes only redo what didn't take.
    const [agentFound, partnerFound] =
      pass > 1
        ? [await classify(0, scan(first)), await classify(1, scan(second))]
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
          ...say("flash.resume.both", { percent: share }),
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
      const label = `Erase sector ${hexAddress((aAddr ?? pAddr)!)}`;
      const done = skipped + c;
      try {
        // 0x0432 indication: [status][storage][len LE32][agentAddr LE32]…
        await retrying(
          "both",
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
              ...sayWith(note(`sector ${done + 1}/${sectors}, ${why}`), "flash.busy.both", {
                attempt: n,
                attempts: RETRY_WAITS_MS.length,
              }),
            });
          },
        );
      } catch (e) {
        // Continuing can need an erase on one bud only, which not every firmware may accept.
        if (canStartOver() && (aAddr === undefined || pAddr === undefined)) return startOver();
        throw e;
      }
      if (c % 8 === 0 || c + 1 === eraseCmds) {
        onProgress({
          stage: "erase",
          percent: 5 + Math.round(((done + 1) / sectors) * 10),
          ...sayWith(
            note(skipped > 0 ? `${skipped} already blank or correct` : ""),
            "flash.clear.both",
            { done: done + 1, total: sectors },
          ),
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
          bud: 1,
          ...sayWith(note(`page ${written + 1}/${todo.length}, ${why}`), `flash.busy.${first}`, {
            attempt: n,
            attempts: RETRY_WAITS_MS.length,
          }),
          pagesWritten: written,
          pagesTotal: todo.length,
        }),
      );
      written += batch.length;
      if ((i / PAGES_PER_WRITE) % 8 === 0 || written === todo.length) {
        onProgress({
          stage: "program",
          percent: progressFor(written),
          bud: 1,
          ...sayWith(note(), `flash.write.${first}`, { done: written, total: todo.length }),
          pagesWritten: written,
          pagesTotal: todo.length,
        });
      }
    }

    // ── Read back the agent ─────────────────────────────────────────────────
    onProgress({
      stage: "integrity-check",
      percent: 55,
      bud: 1,
      ...sayWith(note(), `flash.readBack.${first}`),
    });
    const h = await deviceSha(0, 0, fotaData.length);
    agentMatches =
      h === null ? null : h === (await fileHash(0, 0, fotaData.length));
    if (agentMatches !== false) break;
    if (pass === MAX_PASSES) {
      if (canStartOver()) return startOver();
      throw new FlashError(
        `flash.checkFailed.${first}`,
        {},
        `flash still differs from the file after ${MAX_PASSES} passes`,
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
    const label = `Partner write ${hexAddress(batch[0].addr)}`;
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
        throw new FlashError(
          `flash.noAnswer.${second}`,
          {},
          `${label}: relay refused on every known address, ` +
            dstCandidates.map((d) => `${d.type}/${d.id}`).join(", "),
        );
      }
    }
  };
  const partnerFileMatches = async (h: string | null) =>
    h === null ? null : h === (await fileHash(1, 0, partnerData.length));
  let partnerMatches = await partnerFileMatches(await deviceSha(1, 0, partnerData.length));
  let relayedPages = 0;
  for (let rpass = 1; partnerMatches !== true && rpass <= MAX_PASSES; rpass++) {
    const note = (more = "") => logNote(rpass > 1 ? `partner pass ${rpass}` : "", more);
    await writeState(0x0310);
    // Which partner sectors still need work? (sha unsupported → trust the pass-1 erase)
    const st =
      (await classify(1, (b) =>
        onProgress({
          stage: "program",
          percent: 55,
          bud: 2,
          ...sayWith(note(), `flash.scan.${second}`, {
            percent: Math.round((b / partnerData.length) * 100),
          }),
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
        second,
        `Erase partner sector ${hexAddress(pAddr)}`,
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
          bud: 2,
          ...sayWith(note(`page ${written + 1}/${todo.length}, ${why}`), `flash.busy.${second}`, {
            attempt: n,
            attempts: RETRY_WAITS_MS.length,
          }),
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
          bud: 2,
          ...sayWith(note(), `flash.write.${second}`, { done: written, total: todo.length }),
          pagesWritten: written,
          pagesTotal: todo.length,
        });
      }
    }
    onProgress({
      stage: "integrity-check",
      percent: 92,
      bud: 2,
      ...sayWith(note(), `flash.readBack.${second}`),
    });
    partnerMatches = await partnerFileMatches(await deviceSha(1, 0, partnerData.length));
    if (partnerMatches === null) break; // can't read back: rely on its integrity check
  }
  if (partnerMatches === false) {
    if (canStartOver()) return startOver();
    throw new FlashError(
      `flash.checkFailed.${second}`,
      {},
      `flash still differs from the file after ${MAX_PASSES} relay passes`,
    );
  }
  /** For the log. */
  const readBack =
    `read-back: first earbud ${agentMatches === null ? "not checked" : "matches the file"}` +
    `, second earbud ${partnerMatches === null ? "not checked" : "matches the file"}` +
    (relayedPages > 0 ? `, ${relayedPages} pages relayed` : "") +
    (repairedSectors > 0 ? `, ${repairedSectors} sectors written again` : "");

  // ── Verify (FlyCC order: partner first, then agent) ─────────────────────────
  onProgress({
    stage: "integrity-check",
    percent: 94,
    ...say("flash.verify.both"),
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
    second,
  );
  if (!integrityOk(partnerCheck.payload)) {
    if (canStartOver()) return startOver();
    throw new FlashError(
      partnerMatches ? "flash.buildRefused" : `flash.checkFailed.${second}`,
      {},
      `${hexStatus(partnerCheck.payload[0])}; ${readBack}`,
    );
  }
  await writeTwsState(0x0311);
  const check = await step(
    "Integrity check",
    RACE_CMD.FOTA_INTEGRITY_CHECK,
    new Uint8Array([0x01, 0x00, storage]),
    RACE_TYPE_INDICATION,
    30000,
    first,
  );
  if (!integrityOk(check.payload)) {
    if (canStartOver()) return startOver();
    throw new FlashError(
      agentMatches ? "flash.buildRefused" : `flash.checkFailed.${first}`,
      {},
      `${hexStatus(check.payload[0])}; ${readBack}`,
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
      throw new FlashError(
        "flash.notReady",
        {},
        `state ${hexAddress(agentState)}/${hexAddress(partnerState)}, expected 0x311/0x311`,
      );
    }
  }
  checkAbort();

  onProgress({
    stage: "ready-to-commit",
    percent: 98,
    ...say("flash.ready.both"),
  });

  const commit = async () => {
    checkAbort();
    return installAndWait(race, "both", {
      cmd: RACE_CMD.FOTA_TWS_COMMIT,
      frame: frameOf(RACE_CMD.FOTA_TWS_COMMIT),
      onProgress,
      accepted: (status) => status === 0,
      refused: (status) =>
        new FlashError(
          status === 1 ? "flash.commit.refusedLater" : "flash.commit.refused.both",
          {},
          hexStatus(status),
        ),
      // RACE 0x0900: the earbuds handed the link over, which they do before they restart.
      restarting: (f) => f.cmd === 0x0900 && f.type === RACE_TYPE_REQUEST,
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
): Promise<{ pkg: FotaPackageInfo; commit: () => Promise<InstallResult> }> {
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
): Promise<{ pkg: FotaPackageInfo; commit: () => Promise<InstallResult> }> {
  const { onProgress, signal, minBatteryPercent = 20 } = options;

  const checkAbort = () => {
    if (signal?.aborted) {
      throw new FlashError("flash.cancelled");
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
      throw noAnswer(race.transport, "headset", label, e);
    }
  };

  let pkg = preverifiedPkg;
  if (!pkg) {
    onProgress({
      stage: "preflight",
      percent: 0,
      ...say("flash.checkingFile"),
    });
    pkg = await parseFotaPackage(fotaData);
    if (!pkg.sha256Valid) throw new FlashError("flash.file.damaged", {}, "SHA-256 mismatch");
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
    ...sayWith("AB1562, query partition", "flash.prepare.headset"),
  });
  const partResp = await step(
    "Query FOTA partition",
    RACE_CMD.FOTA_PARTITION_INFO,
    new Uint8Array([0x01, 0xff, 0x00]),
    RACE_TYPE_INDICATION,
    5000,
  );
  if (partResp.payload.length < 13) {
    throw new FlashError(
      "flash.badReply.headset",
      {},
      `Query FOTA partition: ${partResp.payload.length} bytes`,
    );
  }
  if (partResp.payload[0] !== 0) {
    throw refusedStep("headset", "Query FOTA partition", partResp.payload[0]);
  }
  if (partResp.payload[1] < 1) {
    throw new FlashError("flash.badReply.headset", {}, "no FOTA partitions");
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
    throw new FlashError("flash.badReply.headset", {}, "empty FOTA partition");
  }
  const eraseLen = Math.ceil(fotaData.length / SECTOR) * SECTOR;
  if (partLen > 0 && eraseLen > partLen) {
    throw tooBig("headset", `${fotaData.length} of ${partLen} bytes`);
  }

  const guard = options.maxLayoutGuard;
  if (guard) {
    const pkgProblem = verifyPinnedOfficialMaxPackage(pkg, guard);
    if (pkgProblem) {
      throw new FlashError("flash.maxLayout.failed", { version: guard.toVersion }, pkgProblem);
    }
    onProgress({
      stage: "query-partition",
      percent: 4,
      ...say("flash.maxLayout.checking"),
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
      throw new FlashError("flash.maxLayout.failed", { version: guard.toVersion }, failed);
    }
  }

  // What did an interrupted attempt already leave in the staging flash? (read-only)
  const sectors = eraseLen / SECTOR;
  const pages = buildStagedPages(fotaData, partStart);
  const readPage = stagedPageReader(race, {
    storageType: storage,
    signal,
  });
  let staged =
    allowResume && mayResume(fotaData, "headset") ? await countStagedPages(pages, readPage) : 0;

  onProgress({
    stage: "start-transaction",
    percent: 5,
    ...sayWith("AB1562, enter update mode", "flash.prepare.headset"),
  });
  const startResp = await step(
    "FOTA start",
    RACE_CMD.FOTA_START,
    new Uint8Array([0x01, 0xff]),
    RACE_TYPE_INDICATION,
    5000,
  );
  if (startResp.payload.length > 0 && !is1562SingleOkStatus(startResp.payload[0])) {
    throw refusedStep("headset", "FOTA start", startResp.payload[0]);
  }

  const txResp = await step(
    "Start transaction",
    RACE_CMD.FOTA_START_TRANSACTION,
    new Uint8Array([0x01, recipient]),
    RACE_TYPE_INDICATION,
    5000,
  );
  if (txResp.payload.length > 0 && !is1562SingleOkStatus(txResp.payload[0])) {
    throw refusedStep("headset", "Start transaction", txResp.payload[0]);
  }

  const unlockResp = await step(
    "Unlock flash partition",
    RACE_CMD.STORAGE_LOCK_UNLOCK,
    new Uint8Array([0x01, recipient, storage, 0x00]),
    RACE_TYPE_INDICATION,
    5000,
  );
  if (unlockResp.payload.length > 0 && !is1562SingleOkStatus(unlockResp.payload[0])) {
    throw refusedStep("headset", "Unlock flash", unlockResp.payload[0]);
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
      ...say("flash.resume.headset", { percent: plan.keptPercent }),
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
    let answered = false;
    let ok = false;
    for (let attempt = 0; attempt <= RETRY_WAITS_MS.length; attempt++) {
      if (attempt > 0) {
        onProgress({
          stage: "erase",
          percent: 6 + Math.round((i / sectors) * 14),
          ...sayWith(`sector ${i + 1}/${sectors}, ${lastErr}`, "flash.busy.headset", {
            attempt,
            attempts: RETRY_WAITS_MS.length,
          }),
        });
        await new Promise((r) => setTimeout(r, RETRY_WAITS_MS[attempt - 1]));
      }
      checkAbort();
      try {
        const resp = await step(
          `Erase sector ${hexAddress(addr)}`,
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
        answered = true;
        lastErr = hexStatus(resp.payload[0]);
      } catch (e) {
        if (signal?.aborted) throw e;
        if (!race.transport.connected) throw new FlashError("flash.linkDropped");
        answered = false;
        lastErr = whyOf(e);
      }
    }
    if (!ok) {
      throw new FlashError(
        answered ? "flash.refused.headset" : "flash.noAnswer.headset",
        {},
        `Erase sector ${hexAddress(addr)} failed after ${RETRY_WAITS_MS.length + 1} tries: ${lastErr}`,
      );
    }
    if (i % 8 === 0 || i + 1 === sectors) {
      onProgress({
        stage: "erase",
        percent: 6 + Math.round(((i + 1) / sectors) * 14),
        ...say("flash.clear.headset", { done: i + 1, total: sectors }),
      });
    }
  }

  for (let i = plan.firstPage; i < pages.length; i++) {
    const pg = pages[i];
    const frame = build1562SinglePageProgramFrame(storage, pg.addr, pg.data);
    let lastErr = "";
    let answered = false;
    let ok = false;
    for (let attempt = 0; attempt <= RETRY_WAITS_MS.length; attempt++) {
      if (attempt > 0) {
        onProgress({
          stage: "program",
          percent: 20 + Math.round((i / Math.max(1, pages.length)) * 72),
          ...sayWith(`page ${i + 1}/${pages.length}, ${lastErr}`, "flash.busy.headset", {
            attempt,
            attempts: RETRY_WAITS_MS.length,
          }),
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
        answered = true;
        lastErr =
          count === 0 ? "write queue full (0 pages accepted)" : hexStatus(resp.payload[0]);
      } catch (e) {
        if (signal?.aborted) throw e;
        if (!race.transport.connected) throw new FlashError("flash.linkDropped");
        answered = false;
        lastErr = whyOf(e);
      }
    }
    if (!ok) {
      throw new FlashError(
        answered ? "flash.refused.headset" : "flash.noAnswer.headset",
        {},
        `Write ${hexAddress(pg.addr)} failed after ${RETRY_WAITS_MS.length + 1} tries: ${lastErr}`,
      );
    }
    if (i % 16 === 0 || i + 1 === pages.length) {
      onProgress({
        stage: "program",
        percent: 20 + Math.round(((i + 1) / Math.max(1, pages.length)) * 72),
        ...say("flash.write.headset", { done: i + 1, total: pages.length }),
        pagesWritten: i + 1,
        pagesTotal: pages.length,
      });
    }
  }

  onProgress({
    stage: "integrity-check",
    percent: 94,
    ...say("flash.verify.headset"),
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
        ...say("flash.again.headset"),
      });
      return runSingle1562Fota(race, fotaData, battery, options, pkg, false);
    }
    throw new FlashError("flash.checkFailed.headset", {}, hexStatus(check.payload[0]));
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
    throw refusedStep("headset", "Write FOTA state 0x211", stateResp.payload[0]);
  }

  onProgress({
    stage: "ready-to-commit",
    percent: 98,
    ...say("flash.ready.headset"),
  });

  const commit = async () => {
    checkAbort();
    return installAndWait(race, "headset", {
      cmd: RACE_CMD.FOTA_COMMIT,
      frame: buildRaceFrame(RACE_CMD.FOTA_COMMIT, new Uint8Array([0x01, recipient])),
      onProgress,
      accepted: is1562SingleOkStatus,
      refused: (status) =>
        new FlashError(
          status === 21 ? "flash.commit.batteryLow.headset" : "flash.commit.refused.headset",
          {},
          hexStatus(status),
        ),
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
): Promise<{ pkg: FotaPackageInfo; commit: () => Promise<InstallResult> }> {
  const { onProgress, signal, minBatteryPercent = 20, singleProtocol = "auto" } = options;

  const checkAbort = () => {
    if (signal?.aborted) {
      throw new FlashError("flash.cancelled");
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
  ): Promise<RaceFrame> => {
    checkAbort();
    try {
      return await race.request(
        frameOf(cmd, payload),
        (f) =>
          f.cmd === cmd &&
          (type === undefined ? f.type !== RACE_TYPE_REQUEST : f.type === type),
        timeoutMs,
      );
    } catch (e) {
      throw noAnswer(race.transport, "headset", label, e);
    }
  };

  const requireOk = (label: string, resp: RaceFrame) => {
    if (resp.payload.length > 0 && resp.payload[0] !== 0) {
      throw refusedStep("headset", label, resp.payload[0]);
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
    let answered = false;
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
        answered = true;
        lastWhy =
          resp.payload[0] !== 0
            ? hexStatus(resp.payload[0])
            : "write queue full (0 pages accepted)";
      } catch (e) {
        if (signal?.aborted) throw e;
        if (!race.transport.connected) throw new FlashError("flash.linkDropped");
        answered = false;
        lastWhy = whyOf(e);
      }
    }
    throw new FlashError(
      `flash.${answered ? "refused" : "noAnswer"}.headset`,
      {},
      `${label} failed after ${RETRY_WAITS_MS.length + 1} tries: ${lastWhy}`,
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
    ...say("flash.checkingFile"),
  });
  const pkg = await parseFotaPackage(fotaData);
  if (!pkg.sha256Valid) throw new FlashError("flash.file.damaged", {}, "SHA-256 mismatch");
  if (!options.allowNonAB1571) requireAB1571(pkg);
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
    throw new FlashError("flash.maxLayout.wrongRoute");
  }

  onProgress({
    stage: "query-partition",
    percent: 3,
    ...sayWith("query partition", "flash.prepare.headset"),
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
    throw new FlashError(
      "flash.badReply.headset",
      {},
      `Query FOTA partition: ${partResp.payload.length} bytes`,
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
    throw new FlashError("flash.badReply.headset", {}, "empty FOTA partition");
  }
  const eraseLen = Math.ceil(fotaData.length / SECTOR) * SECTOR;
  if (partLen - SECTOR > 0 && eraseLen > partLen - SECTOR) {
    throw tooBig("headset", `${eraseLen} of ${partLen - SECTOR} bytes`);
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
    ...sayWith("enter update mode", "flash.prepare.headset"),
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
      ...say("flash.resume.headset", { percent: plan.keptPercent }),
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
      `Erase sector ${hexAddress(addr)}`,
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
          ...sayWith(`sector ${i + 1}/${sectors}, ${why}`, "flash.busy.headset", {
            attempt: n,
            attempts: RETRY_WAITS_MS.length,
          }),
        }),
    );
    if (i % 8 === 0 || i + 1 === sectors) {
      onProgress({
        stage: "erase",
        percent: 6 + Math.round(((i + 1) / sectors) * 14),
        ...say("flash.clear.headset", { done: i + 1, total: sectors }),
      });
    }
  }

  await writeState(0x0201);
  await writeState(0x0210);

  let written = plan.firstPage;
  for (let i = plan.firstPage; i < pages.length; i += PAGES_PER_WRITE) {
    const batch = pages.slice(i, i + PAGES_PER_WRITE);
    await retrying(
      `Write ${hexAddress(batch[0].addr)}`,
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
          ...sayWith(`page ${written + 1}/${pages.length}, ${why}`, "flash.busy.headset", {
            attempt: n,
            attempts: RETRY_WAITS_MS.length,
          }),
          pagesWritten: written,
          pagesTotal: pages.length,
        }),
    );
    written += batch.length;
    if (((i - plan.firstPage) / PAGES_PER_WRITE) % 8 === 0 || written === pages.length) {
      onProgress({
        stage: "program",
        percent: 20 + Math.round((written / Math.max(1, pages.length)) * 72),
        ...say("flash.write.headset", { done: written, total: pages.length }),
        pagesWritten: written,
        pagesTotal: pages.length,
      });
    }
  }

  onProgress({
    stage: "integrity-check",
    percent: 94,
    ...say("flash.verify.headset"),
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
        ...say("flash.again.headset"),
      });
      return flashSingleFota(race, fotaData, battery, options, false);
    }
    throw new FlashError("flash.checkFailed.headset", {}, hexStatus(check.payload[0]));
  }
  acceptStagedCopy(fotaData, "headset");
  await writeState(0x0211);

  onProgress({
    stage: "ready-to-commit",
    percent: 98,
    ...say("flash.ready.headset"),
  });

  const commit = async () => {
    checkAbort();
    return installAndWait(race, "headset", {
      cmd: RACE_CMD.FOTA_COMMIT,
      frame: frameOf(RACE_CMD.FOTA_COMMIT, new Uint8Array([0x00])),
      onProgress,
      accepted: (status) => status === 0,
      refused: (status) =>
        new FlashError("flash.commit.refused.headset", {}, hexStatus(status)),
    });
  };

  return { pkg, commit };
}
