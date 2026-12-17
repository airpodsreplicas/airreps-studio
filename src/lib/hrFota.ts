/**
 * HR (BullSuper) Dual-Bud TWS FOTA engine — Airoha RACE over SPP / BLE / macOS Bridge.
 *
 * Verified byte-for-byte against decompiled BullSuper (`BtOtaManager`, `OtaUpgradePresenter`,
 * `AirohaConnector`, `Airoha1562FotaMgr`, `libfota1562`, and `libfota1568`):
 *
 *   - Secondary RACE SPP UUID: `00000000-0000-0000-0099-aabbccddeeff`
 *   - Chip auto-detection: NVKEY `0x1002` (`CommonStageReadChipName`)
 *     * `AB1562*` (AB1562A / AB1562E / AB1562M / AB1562AE) -> `libfota1562` relay protocol
 *     * `AB1565*` / `AB1568*` / `AB1571*` / `AB1577*` -> `libfota1568` relay protocol
 *   - Dual-file L/R packages: Agent Left/Right side probed via `0x0CD4` or NVKEY `0xF2B5`
 *     (`val[1] === 2` -> Agent is Right, `1` -> Agent is Left) so Left `.bin` ALWAYS goes to
 *     the Left bud and Right `.bin` ALWAYS goes to the Right bud.
 *   - Post-OTA identity backup/restore (`RecoverBean`): saves `AT+CA` (BT name), `AT+SN`,
 *     `AT+SNL`, `AT+SNR`, `AT+ICON` (`CM`), and `AT+EQE` (`CN`) before commit and restores
 *     them on reconnect if the firmware update resets NVDM.
 */

import {
  type ByteTransport,
  type PeerDestination,
  RACE_CMD,
  RACE_TYPE_INDICATION,
  RACE_TYPE_RESPONSE,
  RaceClient,
  type RaceFrame,
  buildRaceFrame,
  buildRelayFrame,
  toHex,
} from "./race";
import {
  type AirohaChipFamily,
  type FlashOptions,
  type FotaPackageInfo,
  type FotaProgress,
  classifyAirohaChipFamily,
  isDualCupProject,
  crc8Airoha,
  flashTwsFota,
  matchesRecoveryConfirmation,
  parseFotaPackage,
  requireBatteryLevels,
  requireProjectMatch,
} from "./fota";
import { hrIcForChipCode, type HrClient, type HrDeviceInfo, type HrSettings } from "./hr";

/** Airoha RACE SPP UUID opened by BullSuper `BtOtaManager.AIROHA_SPP_UUID` for OTA. */
export const HR_RACE_SPP_UUID = "00000000-0000-0000-0099-aabbccddeeff";

/** BullSuper official OTA version lookup endpoint (`Net.java` / `RequestInterface.java`). */
export const BULLSUPER_OTA_BASE_URL = "http://43.138.251.38/upgrade";

export type HrFotaProtocol = "ab1562" | "ab1568";

export interface HrFotaProbe {
  chipName: string | null;
  /** Where `chipName` was read: NVKEY `0x1002` (what BullSuper checks) or the build info. */
  chipNameSource?: "nvkey-0x1002" | "build-info" | null;
  chipFamily: AirohaChipFamily;
  /**
   * `null`: Studio has not confirmed how this chip takes firmware updates (AB1563, or a chip
   * it cannot map), so flashing is refused before anything is sent.
   */
  protocol: HrFotaProtocol | null;
  agentSide: "left" | "right" | null;
  peer: PeerDestination | null;
  batteryAgent: number | null;
  batteryPartner: number | null;
}

export interface HrFotaCompatibility {
  ok: boolean;
  reason?: string;
}

export type HrFotaInput =
  | { mode: "dual"; leftData: Uint8Array; rightData: Uint8Array }
  | { mode: "unified"; data: Uint8Array };

export interface HrFotaOptions {
  signal?: AbortSignal;
  onProgress: (p: FotaProgress) => void;
  minBatteryPercent?: number;
  hrChipModel?: string | null;
  probe?: HrFotaProbe | null;
  /**
   * Board check for the packages being flashed. Required: `flashHrTwsFota` refuses to run
   * without it, so no caller can skip the check by leaving it out.
   */
  boardGate?: HrBoardGate;
}

/** A catalog HR image and the one board profile it was built for. */
export interface HrKnownImage {
  /** FOTA payload SHA-256 (the header hash the catalog pins). */
  sha256: string;
  /** BullSuper `deviceType` (first 5 `VER=` segments), e.g. `A5G_BY_G23_M03_EQ2`. */
  deviceType: string;
  label: string;
}

/**
 * Where a package came from, as far as the board check is concerned:
 *   - `"file"`: chosen from disk or loaded from the catalog. Only its hash can vouch for it.
 *   - `"vendor-lookup"`: returned by the vendor's OTA server for the board profile the
 *     connected earbuds reported. The server made the board choice.
 *   - `"demo"`: synthetic package on the simulated demo transport.
 */
export type HrPackageSource = "file" | "vendor-lookup" | "demo";

export interface HrBoardGate {
  /** Board profile the connected earbuds report, or null when `VER=` was not readable. */
  connectedDeviceType: string | null;
  knownImages: ReadonlyArray<HrKnownImage>;
  source: HrPackageSource;
  /** What the owner typed into the confirmation field, if anything. */
  confirmation?: string | null;
  /**
   * Catalog images that are known not to be HR firmware: builds for the other product
   * families, and builds that are withheld. A match is a hard block.
   */
  foreignImages?: ReadonlyArray<{ sha256: string; label: string }>;
}

/** Every catalog image hash that does not belong to an HR board (see `foreignImages`). */
export function hrForeignImagesFromCatalog(
  entries: ReadonlyArray<{
    version: string;
    sha256?: string;
    rightSha256?: string;
    hrDeviceType?: string;
  }>,
): Array<{ sha256: string; label: string }> {
  return entries.flatMap((e) =>
    e.hrDeviceType
      ? []
      : [e.sha256, e.rightSha256]
          .filter((sha): sha is string => Boolean(sha))
          .map((sha256) => ({ sha256, label: e.version })),
  );
}

/** Catalog entries that pin an HR image to one board profile. */
export function hrKnownImagesFromCatalog(
  entries: ReadonlyArray<{
    version: string;
    sha256?: string;
    hrDeviceType?: string;
  }>,
): HrKnownImage[] {
  return entries.flatMap((e) =>
    e.sha256 && e.hrDeviceType
      ? [{ sha256: e.sha256, deviceType: e.hrDeviceType, label: e.version }]
      : [],
  );
}

/** Typed when neither the earbuds nor the file can name a board. */
export const HR_UNVERIFIED_BOARD_PHRASE = "FLASH WITHOUT BOARD CHECK";

export type HrBoardVerdict =
  /** Every package is a catalog image for the connected board, or the vendor chose it. */
  | { status: "verified"; via: "catalog" | "vendor-lookup" | "demo" }
  /**
   * Never flashable from the HR card, whatever is typed:
   * - `two-boards`: the packages are catalog images for two different boards;
   * - `not-hr`: a package is a catalog image for another product family, or one that
   *   is withheld.
   */
  | {
      status: "blocked";
      /** - `other-family`: a catalog image for another HR board line (e.g. A5G on A6E). */
      kind: "two-boards" | "not-hr" | "other-family";
      reason: string;
    }
  /**
   * Studio cannot show that the package fits the connected board. The owner may still
   * proceed by typing `token`, which names the board they take responsibility for.
   */
  | {
      status: "needs-confirmation";
      /**
       * - `other-board`: a catalog image for a board the earbuds do not report.
       * - `unlisted`: not a catalog image; the earbuds report `connectedDeviceType`.
       * - `nothing-known`: not a catalog image and the earbuds report no board.
       */
      kind: "other-board" | "unlisted" | "nothing-known";
      token: string;
      /** Board the package is known to be for (`other-board` only). */
      packageDeviceType: string | null;
      connectedDeviceType: string | null;
      reason: string;
    };

/**
 * HR board line: the first three `VER=` / `deviceType` segments, e.g. `A5G_BY_G23` from
 * `A5G_BY_G23_M03_EQ2_012_20250715_L` or `A6E_BY_G02` from `A6E_BY_G02_A6F_ST`. Boards of
 * one line share a chip; different lines can use different silicon (A5G is AB1562AE, A6E is
 * AB1563E). `null` when there is no profile, or the string starts with a chip code
 * (`03E_HR_V53_…`) instead.
 */
export function hrProfileFamily(profile: string | null | undefined): string | null {
  const parts = (profile ?? "")
    .trim()
    .toUpperCase()
    .split("_")
    .filter((p) => p.length > 0);
  if (parts.length < 3 || hrIcForChipCode(parts[0])) return null;
  return parts.slice(0, 3).join("_");
}

function sameBoard(a: string | null | undefined, b: string | null | undefined) {
  return Boolean(a && b && a.trim().toUpperCase() === b.trim().toUpperCase());
}

/**
 * HR board check. The board a BullSuper image was built for is only visible after LZMA
 * decompression, which Studio cannot do, and the two HR images in the catalog are almost
 * entirely different code. So a package counts as right for the connected board only when
 * its hash is one the catalog pins for that board (or the vendor's server picked it for
 * that board). Everything else needs a typed confirmation that names a board: that keeps
 * a wrongly flashed or half-updated pair recoverable without ever passing silently.
 */
export function assessHrBoard(
  pkgs: ReadonlyArray<Pick<FotaPackageInfo, "computedSha256" | "sha256Valid">>,
  gate: Pick<
    HrBoardGate,
    "connectedDeviceType" | "knownImages" | "source" | "foreignImages"
  >,
): HrBoardVerdict {
  // A file the catalog knows as something other than HR firmware is certainly wrong for
  // these earbuds. That is not a case for a typed confirmation.
  for (const pkg of pkgs) {
    const hash = pkg.computedSha256.toLowerCase();
    const foreign = gate.foreignImages?.find(
      (k) => k.sha256.toLowerCase() === hash,
    );
    if (foreign) {
      return {
        status: "blocked",
        kind: "not-hr",
        reason: `This file is the catalog build "${foreign.label}", which is not firmware for HR earbuds. It cannot be flashed from the HR card.`,
      };
    }
  }
  const connected = gate.connectedDeviceType?.trim() || null;
  // A catalog image for another board line is never right, whatever is typed and wherever
  // the file came from: A5G iOS 27 patches must not reach an A6E (AB1563E) board.
  const connectedFamily = hrProfileFamily(connected);
  if (connectedFamily && gate.source !== "demo") {
    for (const pkg of pkgs) {
      if (!pkg.sha256Valid) continue;
      const hash = pkg.computedSha256.toLowerCase();
      const known = gate.knownImages.find((k) => k.sha256.toLowerCase() === hash);
      const family = hrProfileFamily(known?.deviceType);
      if (known && family && family !== connectedFamily) {
        return {
          status: "blocked",
          kind: "other-family",
          reason: `This file is the catalog build "${known.label}" for ${known.deviceType}, a different board line from the earbuds (${connected}). It cannot be flashed onto them.`,
        };
      }
    }
  }
  if (gate.source === "demo") return { status: "verified", via: "demo" };
  if (gate.source === "vendor-lookup" && connected) {
    return { status: "verified", via: "vendor-lookup" };
  }

  const boards = pkgs.map((pkg) => {
    if (!pkg.sha256Valid) return null;
    const hash = pkg.computedSha256.toLowerCase();
    return (
      gate.knownImages.find((k) => k.sha256.toLowerCase() === hash)
        ?.deviceType ?? null
    );
  });
  const named = Array.from(
    new Set(boards.filter((b): b is string => b !== null).map((b) => b.toUpperCase())),
  );
  if (named.length > 1) {
    return {
      status: "blocked",
      kind: "two-boards",
      reason: `The loaded files are catalog builds for two different boards (${named.join(" and ")}). Load two files for the same board.`,
    };
  }
  const allKnown = boards.length > 0 && boards.every((b) => b !== null);
  const packageBoard = boards.find((b): b is string => b !== null) ?? null;

  if (allKnown && sameBoard(packageBoard, connected)) {
    return { status: "verified", via: "catalog" };
  }
  if (packageBoard && !sameBoard(packageBoard, connected)) {
    return {
      status: "needs-confirmation",
      kind: "other-board",
      token: packageBoard,
      packageDeviceType: packageBoard,
      connectedDeviceType: connected,
      reason: connected
        ? `This is the catalog build for ${packageBoard}, but the earbuds report ${connected}.`
        : `This is the catalog build for ${packageBoard}, and the earbuds did not report a board.`,
    };
  }
  if (connected) {
    return {
      status: "needs-confirmation",
      kind: "unlisted",
      token: connected,
      packageDeviceType: null,
      connectedDeviceType: connected,
      reason: `This file is not a catalog build for ${connected}, and Studio cannot read which board it was built for.`,
    };
  }
  return {
    status: "needs-confirmation",
    kind: "nothing-known",
    token: HR_UNVERIFIED_BOARD_PHRASE,
    packageDeviceType: null,
    connectedDeviceType: null,
    reason:
      "The earbuds did not report a board and this file is not a catalog build, so nothing ties the two together.",
  };
}

/** True when the verdict lets the flash go ahead, given what the owner typed. */
export function isHrBoardCleared(
  verdict: HrBoardVerdict,
  confirmation: string | null | undefined,
): boolean {
  if (verdict.status === "verified") return true;
  if (verdict.status === "blocked") return false;
  return matchesRecoveryConfirmation(confirmation, verdict.token);
}

export interface HrOtaRecoverySnapshot {
  btName: string;
  serial: string;
  serialLeft: string;
  serialRight: string;
  iconId: number | null;
  eqEnable: number | null;
  savedAt: number;
}

const HR_RECOVERY_STORAGE_KEY = "airreps.hrOtaRecovery.v1";
const SECTOR = 4096;

/**
 * Derive BullSuper's `deviceType` & direct official OTA metadata URL from `VER=`.
 * Matches `OtaFragmentPresenter.java`: first 5 underscore-separated segments.
 */
export function getBullSuperOtaLookup(
  otaVersion: string | null | undefined,
): { deviceType: string; url: string } | null {
  if (!otaVersion) return null;
  const parts = otaVersion
    .trim()
    .split("_")
    .filter((s) => s.length > 0);
  if (parts.length < 5) return null;
  const deviceType = parts.slice(0, 5).join("_");
  return {
    deviceType,
    url: `${BULLSUPER_OTA_BASE_URL}?deviceType=${encodeURIComponent(deviceType)}&gray=`,
  };
}

/** Shown when HR firmware updates are refused for a chip whose update method is unconfirmed. */
export const HR_FOTA_UNCONFIRMED_MESSAGE =
  "Firmware updates for this HR board are not supported yet: Studio hasn't confirmed its update protocol. Reading and settings still work.";

/**
 * Which FOTA library an HR unit takes, or `null` to refuse flashing.
 *
 * BullSuper's `AirohaConnector` reads the chip name (NVKEY `0x1002`) and picks:
 * `AB1562*` → `libfota1562`; `AB1565*` / `AB1568*` / `MT*` → `libfota1568`; anything else,
 * including AB1563, → `libfota155x`, which Studio does not implement. Studio follows the
 * first two and refuses the rest until a protocol is confirmed on hardware:
 * - any AB1563 in the RACE chip name or the `AT+CB` chip (e.g. code `15E`);
 * - a chip name, or with none an `AT+CB` chip, that maps to neither library.
 */
export function selectHrFotaProtocol(
  chipName: string | null | undefined,
  hrChipModel?: string | null,
): HrFotaProtocol | null {
  const race = (chipName ?? "").trim().toUpperCase();
  const atcb = (hrChipModel ?? "").trim().toUpperCase();
  if (/AB1563/.test(`${race} ${atcb}`)) return null;
  const pick = (chip: string): HrFotaProtocol | null => {
    if (/AB1562/.test(chip)) return "ab1562";
    if (/AB156[58]|\bMT\d{4}/.test(chip)) return "ab1568";
    return null;
  };
  return race ? pick(race) : pick(atcb);
}

/**
 * Safety check preventing TigerBuilder (`FlyCC` `V310.*` / `S865` / `S705`) or wrong-silicon
 * FOTA binaries from being flashed onto HR (BullSuper) earbuds.
 */
export function checkHrFotaCompatibility(
  pkg: FotaPackageInfo,
  hrChipModel?: string | null,
  raceChipName?: string | null,
): HrFotaCompatibility {
  if (!pkg.sha256Valid) {
    return {
      ok: false,
      reason:
        "FOTA package failed SHA-256 verification — file may be corrupt or incomplete.",
    };
  }
  if (!pkg.isAirohaFotaCompatible) {
    return {
      ok: false,
      reason: `Not a recognized Airoha FOTA package (target chip: ${pkg.targetChip ?? "unknown"}).`,
    };
  }
  // Hard block TigerBuilder / FlyCC builds (`V310.*` with YFY project code S865/S705/S605/F01).
  if (
    pkg.version &&
    (/^V310\./i.test(pkg.version) ||
      /\b(YFY|FLYCC|ULTRA)\b/i.test(pkg.version))
  ) {
    return {
      ok: false,
      reason: `Blocked: "${pkg.version}" is a TigerBuilder (FlyCC) build, not an HR (BullSuper) firmware. Flashing cross-vendor firmware will brick your earbuds.`,
    };
  }
  if (pkg.targetBoard && /YFY/i.test(pkg.targetBoard)) {
    return {
      ok: false,
      reason: `Blocked: package board "${pkg.targetBoard}" belongs to TigerBuilder (YFY), not HR (BullSuper).`,
    };
  }

  const deviceFamily = classifyAirohaChipFamily(raceChipName || hrChipModel);
  if (
    deviceFamily !== "unknown" &&
    pkg.chipFamily !== "unknown" &&
    deviceFamily !== pkg.chipFamily
  ) {
    return {
      ok: false,
      reason: `Chipset mismatch: package targets ${pkg.targetChip ?? pkg.chipFamily}, but your HR earbuds use ${raceChipName || hrChipModel} (${deviceFamily}).`,
    };
  }

  return { ok: true };
}

/**
 * Probe the HR earbuds' Airoha RACE channel for chip family, Agent Left/Right side,
 * AWS Partner relay destination, and per-bud battery levels.
 */
export async function probeHrRaceChannel(
  race: RaceClient,
  hrChipModel?: string | null,
): Promise<HrFotaProbe> {
  const { name: chipName, source: chipNameSource } =
    await race.readChipNameWithSource(1800);
  const chipFamily = classifyAirohaChipFamily(chipName || hrChipModel);
  const protocol = selectHrFotaProtocol(chipName, hrChipModel);
  const agentSide = await race.getAudioChannel(1500);
  const peer = await race.getPeerDestination(1500);

  let batteryAgent: number | null = null;
  let batteryPartner: number | null = null;
  try {
    const r = await race.request(
      buildRaceFrame(RACE_CMD.TWS_GET_BATTERY, new Uint8Array([0x00])),
      (f) =>
        f.cmd === RACE_CMD.TWS_GET_BATTERY && f.type === RACE_TYPE_INDICATION,
      1500,
    );
    if (r.payload.length >= 3 && r.payload[0] === 0 && r.payload[2] <= 100) {
      batteryAgent = r.payload[2];
    }
  } catch {
    // Optional; HR AT+CC already provides live battery
  }
  if (peer) {
    try {
      const inner = buildRaceFrame(
        RACE_CMD.TWS_GET_BATTERY,
        new Uint8Array([0x00]),
      );
      const pr = await race.relayRaceFrame(
        inner,
        peer,
        RACE_CMD.TWS_GET_BATTERY,
        RACE_TYPE_INDICATION,
        1800,
      );
      if (
        pr.payload.length >= 3 &&
        pr.payload[0] === 0 &&
        pr.payload[2] <= 100
      ) {
        batteryPartner = pr.payload[2];
      }
    } catch {
      // Optional
    }
  }

  return {
    chipName,
    chipNameSource,
    chipFamily,
    protocol,
    agentSide,
    peer,
    batteryAgent,
    batteryPartner,
  };
}

function isAllFF(page: Uint8Array): boolean {
  for (let i = 0; i < page.length; i++) {
    if (page[i] !== 0xff) return false;
  }
  return true;
}

/** `libfota1562` treats status 0, -48 (0xD0), and -47 (0xD1) as success on erase/write/commit. */
function is1562OkStatus(status: number): boolean {
  return status === 0 || status === 0xd0 || status === 0xd1;
}

function build1562PageProgramFrame(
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

interface Partition1562Info {
  recipient: number;
  partitionId: number;
  storageType: number;
  startAddr: number;
  length: number;
}

function parse1562PartitionResp(payload: Uint8Array): Partition1562Info {
  // RespQueryPartitionInfo.extractRespPartitionInfo:
  // packet[6]=status, packet[7]=count, packet[8]=recipient, packet[9]=partId,
  // packet[10]=storageType, packet[11..14]=addr LE, packet[15..18]=len LE
  // (payload starts at packet[6])
  if (payload.length < 13) {
    throw new Error(
      `AB1562 partition query reply too short (${payload.length} bytes).`,
    );
  }
  const status = payload[0];
  if (status !== 0) {
    throw new Error(
      `AB1562 partition query rejected (status 0x${status.toString(16)}).`,
    );
  }
  const count = payload[1];
  if (count < 1) {
    throw new Error("AB1562 earbuds reported zero FOTA partitions.");
  }
  const dv = new DataView(
    payload.buffer,
    payload.byteOffset,
    payload.byteLength,
  );
  return {
    recipient: payload[2],
    partitionId: payload[3],
    storageType: payload[4],
    startAddr: dv.getUint32(5, true),
    length: dv.getUint32(9, true),
  };
}

/**
 * A duplicated download can have two different file names. Compare the
 * payloads themselves. Tagged builds must agree down to the build suffix
 * and name opposite sides. Stock images can both say "version_string".
 */
export function requireCupPair(
  a: Pick<FotaPackageInfo, "version" | "computedSha256">,
  b: Pick<FotaPackageInfo, "version" | "computedSha256">,
): void {
  const split = (version: string | null) =>
    /^(.*?)[_. -](LEFT|RIGHT|L|R)$/i.exec(version?.trim() ?? "");
  const first = split(a.version);
  const second = split(b.version);
  const match = first && second
    ? first[1] === second[1] && first[2][0].toUpperCase() !== second[2][0].toUpperCase()
    : !first && !second && a.version === b.version;
  if (!match || a.computedSha256 === b.computedSha256) {
    throw new Error("H25 requires distinct left and right images from the same build. Nothing was written.");
  }
}

/**
 * TigerBuilder (FlyCC) entry point for a two-bud AB156x flash. `flashHr1562TwsFota` is the
 * raw transfer and has no model or battery gate of its own, so FlyCC callers go through
 * here: both images must match the connected project (an unknown device project is a
 * refusal) and every battery level must be known and high enough before anything is sent.
 */
export async function flashYfy1562TwsFota(
  race: RaceClient,
  agentData: Uint8Array,
  partnerData: Uint8Array,
  peer: PeerDestination,
  batteries: Array<{ label: string; value: number | null }>,
  options: FlashOptions & { agentLabel?: string; partnerLabel?: string },
): ReturnType<typeof flashHr1562TwsFota> {
  const agentPkg = await parseFotaPackage(agentData);
  const partnerPkg =
    partnerData === agentData ? agentPkg : await parseFotaPackage(partnerData);
  const agentMatch = requireProjectMatch(agentPkg, options);
  const partnerMatch = requireProjectMatch(partnerPkg, options);
  if (isDualCupProject(agentMatch.pkgProject) || isDualCupProject(partnerMatch.pkgProject)) {
    requireCupPair(agentPkg, partnerPkg);
  }
  if (batteries.length === 0) {
    throw new Error(
      "Battery level could not be read. Nothing was written. Reconnect and try again.",
    );
  }
  requireBatteryLevels(batteries, options.minBatteryPercent ?? 20, "earbuds");
  return flashHr1562TwsFota(race, agentData, partnerData, peer, {
    signal: options.signal,
    onProgress: options.onProgress,
    agentLabel: options.agentLabel,
    partnerLabel: options.partnerLabel,
  });
}

/**
 * Dual-Bud AB1562 (`libfota1562`) TWS FOTA matching BullSuper's `Airoha1562FotaMgr.startUpdateDualFotaPartition()`.
 *
 * Uses plain `0x05` RACE frames (`cmd.getRaw()`):
 *   1. Agent: QueryPartition (`0x1C00 [1, 0xFF, 0]`) -> FotaStart (`0x1C08 [1, 0xFF]`) ->
 *      StartTransaction (`0x1C0A [1, rcpt]`) -> Unlock (`0x0430 [1, rcpt, st, 0]`) ->
 *      Erase 4 KB sectors (`0x0404 [1, rcpt, st, addr, 4096]`) ->
 *      Write 256 B pages (`0x0402 [st, 1, crc8, addr, data]`) ->
 *      IntegrityCheck (`0x1C01 [1, rcpt, st]`) -> WriteState `0x0311` (`0x1C06 [1, rcpt, 0x11, 0x03]`)
 *   2. Partner: exact same sequence wrapped in `0x0D01` (`RACE_RELAY_PASS_TO_DST`) to AWS peer.
 *   3. DualCommit (`FotaStageDualCommit`): `0x1C02 [1, rcpt]` to Partner FIRST via relay,
 *      then Agent SECOND direct, and wait for earbuds to reboot.
 */
export async function flashHr1562TwsFota(
  race: RaceClient,
  agentData: Uint8Array,
  partnerData: Uint8Array,
  peer: PeerDestination,
  options: {
    signal?: AbortSignal;
    onProgress: (p: FotaProgress) => void;
    agentLabel?: string;
    partnerLabel?: string;
  },
): Promise<{
  agentPkg: FotaPackageInfo;
  partnerPkg: FotaPackageInfo;
  commit: () => Promise<void>;
}> {
  const {
    signal,
    onProgress,
    agentLabel = "first bud",
    partnerLabel = "second bud",
  } = options;

  const checkAbort = () => {
    if (signal?.aborted) {
      throw new Error("Firmware update cancelled by user.");
    }
  };

  onProgress({
    stage: "preflight",
    percent: 1,
    message: "Verifying SHA-256 on HR FOTA package(s)…",
  });
  const agentPkg = await parseFotaPackage(agentData);
  const partnerPkg =
    partnerData === agentData ? agentPkg : await parseFotaPackage(partnerData);
  if (!agentPkg.sha256Valid || !partnerPkg.sha256Valid) {
    throw new Error("FOTA package failed SHA-256 verification.");
  }

  const RETRY_WAITS_MS = [500, 1500, 3500];

  const sendBudCmd = async (
    isPartner: boolean,
    label: string,
    cmd: number,
    payload: Uint8Array,
    expectedType: number,
    timeoutMs: number,
    matchInner?: (f: RaceFrame) => boolean,
  ): Promise<RaceFrame> => {
    checkAbort();
    const inner = buildRaceFrame(cmd, payload);
    try {
      if (isPartner) {
        return await race.relayRaceFrame(
          inner,
          peer,
          cmd,
          expectedType,
          timeoutMs,
          matchInner,
        );
      }
      return await race.request(
        inner,
        (f) =>
          f.cmd === cmd &&
          f.type === expectedType &&
          (matchInner ? matchInner(f) : true),
        timeoutMs,
      );
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      throw new Error(`${label}: ${why}`);
    }
  };

  const flashSingleSide = async (
    isPartner: boolean,
    data: Uint8Array,
    budName: string,
    basePct: number,
    spanPct: number,
  ): Promise<Partition1562Info> => {
    onProgress({
      stage: "query-partition",
      percent: basePct,
      message: `Querying ${budName} FOTA flash partition…`,
    });
    const partResp = await sendBudCmd(
      isPartner,
      `Query ${budName} partition`,
      RACE_CMD.FOTA_PARTITION_INFO,
      new Uint8Array([0x01, 0xff, 0x00]),
      RACE_TYPE_INDICATION,
      5000,
    );
    const part = parse1562PartitionResp(partResp.payload);
    if (part.storageType !== 1 && part.startAddr === 0) {
      throw new Error(`${budName} reported an empty FOTA partition.`);
    }
    const eraseLen = Math.ceil(data.length / SECTOR) * SECTOR;
    if (part.length > 0 && eraseLen > part.length) {
      throw new Error(
        `FOTA package (${data.length} B) exceeds ${budName} partition (${part.length} B).`,
      );
    }

    onProgress({
      stage: "start-transaction",
      percent: basePct + 1,
      message: `Starting AB1562 FOTA on ${budName}…`,
    });
    const startResp = await sendBudCmd(
      isPartner,
      `Start FOTA on ${budName}`,
      RACE_CMD.FOTA_START,
      new Uint8Array([0x01, 0xff]),
      RACE_TYPE_INDICATION,
      5000,
    );
    if (startResp.payload.length > 0 && !is1562OkStatus(startResp.payload[0])) {
      throw new Error(
        `Start FOTA on ${budName} rejected (status 0x${startResp.payload[0].toString(16)}).`,
      );
    }

    const txResp = await sendBudCmd(
      isPartner,
      `Start transaction on ${budName}`,
      RACE_CMD.FOTA_START_TRANSACTION,
      new Uint8Array([0x01, part.recipient]),
      RACE_TYPE_INDICATION,
      5000,
    );
    if (txResp.payload.length > 0 && !is1562OkStatus(txResp.payload[0])) {
      throw new Error(
        `Start transaction on ${budName} rejected (status 0x${txResp.payload[0].toString(16)}).`,
      );
    }

    // Unlock flash partition (0x0430: [count=1, recipient, storageType, 0=unlock])
    const unlockResp = await sendBudCmd(
      isPartner,
      `Unlock flash on ${budName}`,
      RACE_CMD.STORAGE_LOCK_UNLOCK,
      new Uint8Array([0x01, part.recipient, part.storageType, 0x00]),
      RACE_TYPE_INDICATION,
      5000,
    );
    if (
      unlockResp.payload.length > 0 &&
      !is1562OkStatus(unlockResp.payload[0])
    ) {
      throw new Error(
        `Unlock flash on ${budName} rejected (status 0x${unlockResp.payload[0].toString(16)}).`,
      );
    }

    // Erase 4 KB sectors (0x0404: [count=1, recipient, storageType, addr LE32, len LE32])
    const sectors = eraseLen / SECTOR;
    const eraseSpan = Math.round(spanPct * 0.2);
    for (let s = 0; s < sectors; s++) {
      const addr = part.startAddr + s * SECTOR;
      const erasePayload = new Uint8Array(11);
      const edv = new DataView(erasePayload.buffer);
      erasePayload[0] = 0x01;
      erasePayload[1] = part.recipient;
      erasePayload[2] = part.storageType;
      edv.setUint32(3, addr >>> 0, true);
      edv.setUint32(7, SECTOR, true);

      let lastErr = "";
      let ok = false;
      for (let attempt = 0; attempt <= RETRY_WAITS_MS.length; attempt++) {
        if (attempt > 0) {
          await new Promise((r) => setTimeout(r, RETRY_WAITS_MS[attempt - 1]));
        }
        try {
          const resp = await sendBudCmd(
            isPartner,
            `Erase ${budName} 0x${addr.toString(16)}`,
            RACE_CMD.STORAGE_PARTITION_ERASE,
            erasePayload,
            RACE_TYPE_INDICATION,
            8000,
            (f) => {
              if (f.payload.length < 8) return true;
              const rdv = new DataView(
                f.payload.buffer,
                f.payload.byteOffset,
                f.payload.byteLength,
              );
              return rdv.getUint32(4, true) === addr >>> 0;
            },
          );
          if (resp.payload.length === 0 || is1562OkStatus(resp.payload[0])) {
            ok = true;
            break;
          }
          lastErr = `status 0x${resp.payload[0].toString(16)}`;
        } catch (e) {
          if (signal?.aborted) throw e;
          lastErr = e instanceof Error ? e.message : String(e);
        }
      }
      if (!ok) {
        throw new Error(
          `Failed erasing ${budName} sector 0x${addr.toString(16)} (${lastErr}).`,
        );
      }
      if (s % 8 === 0 || s + 1 === sectors) {
        onProgress({
          stage: "erase",
          percent:
            basePct + 2 + Math.round(((s + 1) / sectors) * eraseSpan),
          message: `Erasing ${budName} staging flash (${s + 1}/${sectors})…`,
        });
      }
    }

    // Build non-0xFF 256-byte pages
    const pages: Array<{ addr: number; data: Uint8Array }> = [];
    for (let off = 0; off < data.length; off += 256) {
      const page = new Uint8Array(256).fill(0xff);
      page.set(data.subarray(off, Math.min(off + 256, data.length)));
      if (!isAllFF(page)) {
        pages.push({ addr: part.startAddr + off, data: page });
      }
    }

    // Write 256-byte pages (`0x0402`), 1 page per packet (matches `libfota1562`)
    const writeStartPct = basePct + 2 + eraseSpan;
    const writeSpan = Math.max(1, spanPct - eraseSpan - 5);
    for (let i = 0; i < pages.length; i++) {
      const pg = pages[i];
      const frame = build1562PageProgramFrame(
        part.storageType,
        pg.addr,
        pg.data,
      );
      let lastErr = "";
      let ok = false;
      for (let attempt = 0; attempt <= RETRY_WAITS_MS.length; attempt++) {
        if (attempt > 0) {
          await new Promise((r) => setTimeout(r, RETRY_WAITS_MS[attempt - 1]));
        }
        checkAbort();
        try {
          const resp = isPartner
            ? await race.relayRaceFrame(
                frame,
                peer,
                RACE_CMD.STORAGE_PAGE_PROGRAM,
                RACE_TYPE_RESPONSE,
                7000,
                (f) => {
                  if (f.payload.length < 7) return true;
                  const rdv = new DataView(
                    f.payload.buffer,
                    f.payload.byteOffset,
                    f.payload.byteLength,
                  );
                  return rdv.getUint32(3, true) === pg.addr >>> 0;
                },
              )
            : await race.request(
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
                  return rdv.getUint32(3, true) === pg.addr >>> 0;
                },
                5000,
              );
          const count = resp.payload.length >= 3 ? resp.payload[2] : 1;
          if (
            (resp.payload.length === 0 || is1562OkStatus(resp.payload[0])) &&
            count > 0
          ) {
            ok = true;
            break;
          }
          lastErr =
            count === 0
              ? "write queue full"
              : `status 0x${resp.payload[0].toString(16)}`;
        } catch (e) {
          if (signal?.aborted) throw e;
          lastErr = e instanceof Error ? e.message : String(e);
        }
      }
      if (!ok) {
        throw new Error(
          `Failed writing ${budName} page 0x${pg.addr.toString(16)} (${lastErr}).`,
        );
      }
      if (i % 16 === 0 || i + 1 === pages.length) {
        onProgress({
          stage: "program",
          percent:
            writeStartPct + Math.round(((i + 1) / Math.max(1, pages.length)) * writeSpan),
          message: `Writing ${budName} firmware (${i + 1}/${pages.length} pages)…`,
          pagesWritten: i + 1,
          pagesTotal: pages.length,
        });
      }
    }

    // Integrity check (`0x1C01`: [count=1, recipient, storageType])
    onProgress({
      stage: "integrity-check",
      percent: basePct + spanPct - 2,
      message: `Verifying ${budName} staged firmware SHA-256…`,
    });
    const checkResp = await sendBudCmd(
      isPartner,
      `Verify ${budName} integrity`,
      RACE_CMD.FOTA_INTEGRITY_CHECK,
      new Uint8Array([0x01, part.recipient, part.storageType]),
      RACE_TYPE_INDICATION,
      30000,
    );
    if (checkResp.payload.length === 0 || checkResp.payload[0] !== 0) {
      throw new Error(
        `${budName} rejected its staged firmware integrity check (status 0x${(checkResp.payload[0] ?? 0xff).toString(16)}).`,
      );
    }

    // Write state `0x0311` (`785`, integrity verified — `0x1C06`: [count=1, recipient, 0x11, 0x03])
    const stateResp = await sendBudCmd(
      isPartner,
      `Write ${budName} ready state`,
      RACE_CMD.FOTA_WRITE_STATE,
      new Uint8Array([0x01, part.recipient, 0x11, 0x03]),
      RACE_TYPE_INDICATION,
      5000,
    );
    if (stateResp.payload.length > 0 && !is1562OkStatus(stateResp.payload[0])) {
      throw new Error(
        `Write state on ${budName} rejected (status 0x${stateResp.payload[0].toString(16)}).`,
      );
    }

    return part;
  };

  // Flash Agent (2% -> 49%), then Partner over 0x0D01 relay (50% -> 97%)
  const agentPart = await flashSingleSide(false, agentData, agentLabel, 2, 47);
  const partnerPart = await flashSingleSide(
    true,
    partnerData,
    partnerLabel,
    50,
    47,
  );

  onProgress({
    stage: "ready-to-commit",
    percent: 98,
    message: "Staged & verified on both HR buds. Committing…",
  });

  const commit = async () => {
    onProgress({
      stage: "committing",
      percent: 99,
      message: "Committing firmware on both buds — earbuds will reboot automatically…",
    });
    const COMMIT_WAIT_MS = 10 * 60_000;
    const outcome = await new Promise<"rebooted" | Error>(
      (resolve) => {
        let settled = false;
        // A dropped link only means "rebooted into the new firmware" once both commit
        // commands have left. Before that it is a failure, and which commands went out
        // decides what state the pair is in.
        let partnerCommit: "pending" | "writing" | "sent" = "pending";
        let agentCommit: "pending" | "writing" | "sent" = "pending";
        const done = (v: "rebooted" | Error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          unsubFrame();
          unsubDisc();
          resolve(v);
        };
        const commitInterrupted = (cause?: unknown): Error => {
          const why =
            cause instanceof Error && cause.message ? ` (${cause.message})` : "";
          if (agentCommit === "writing") {
            return new Error(
              `The connection dropped while the commit was being sent to the connected bud${why}. Studio cannot tell whether it arrived. Reconnect with both buds out of the case and check the installed version before doing anything else.`,
            );
          }
          if (partnerCommit === "writing") {
            return new Error(
              `The connection dropped while the commit was being sent to the partner bud${why}. Studio cannot tell whether it arrived, and the connected bud was not committed. The two buds may now run different firmware. Reconnect with both buds out of the case and run the update again.`,
            );
          }
          if (partnerCommit === "sent") {
            return new Error(
              `The connection dropped after the commit was sent to the partner bud but before it was sent to the connected bud${why}. The two buds may now run different firmware. Reconnect with both buds out of the case and run the update again.`,
            );
          }
          return new Error(
            `The connection dropped before the commit was sent${why}. The new firmware was not activated and the current firmware still runs. Reconnect and run the update again.`,
          );
        };
        // At the deadline, say what was actually sent. No reply was seen either way, so
        // none of these may claim that the earbuds accepted anything.
        const commitTimedOut = (): Error => {
          if (agentCommit === "sent") {
            return new Error(
              "Both commit commands were sent, but the earbuds did not reboot within 10 minutes and nothing confirmed the commit. Reconnect with both buds out of the case and check the installed version before doing anything else.",
            );
          }
          const stuckOn =
            agentCommit === "writing" ? "the connected bud" : "the partner bud";
          return new Error(
            `The commit for ${stuckOn} had still not left after 10 minutes. Studio cannot tell whether it arrived${agentCommit === "writing" ? "" : ", and the connected bud was not committed"}. Reconnect with both buds out of the case and check the installed version before doing anything else.`,
          );
        };
        const timer = setTimeout(() => done(commitTimedOut()), COMMIT_WAIT_MS);
        const unsubDisc = race.transport.onDisconnect(() =>
          done(agentCommit === "sent" ? "rebooted" : commitInterrupted()),
        );
        const commitRejected = (status: number): Error =>
          new Error(
            status === 21
              ? "Commit rejected: earbuds battery is too low."
              : `Commit rejected by the earbuds (status 0x${status.toString(16)}).`,
          );
        const unsubFrame = race.onFrame((f) => {
          // The connected bud answers its own commit directly.
          if (f.cmd === RACE_CMD.FOTA_COMMIT) {
            if (f.payload.length > 0 && !is1562OkStatus(f.payload[0])) {
              done(commitRejected(f.payload[0]));
            }
            return;
          }
          if (f.cmd !== RACE_CMD.RELAY_PASS_TO_DST) return;
          const p = f.payload;
          // The partner's answer arrives wrapped: [peerType, peerId, 05 5B len(2) cmd(2) status…].
          if (
            f.type === RACE_TYPE_INDICATION &&
            p.length >= 9 &&
            (p[6] | (p[7] << 8)) === RACE_CMD.FOTA_COMMIT &&
            !is1562OkStatus(p[8])
          ) {
            done(commitRejected(p[8]));
            return;
          }
          // The connected bud refused to forward the partner's commit at all.
          if (
            f.type === RACE_TYPE_RESPONSE &&
            p.length === 1 &&
            p[0] !== 0 &&
            partnerCommit !== "pending" &&
            agentCommit === "pending"
          ) {
            done(
              new Error(
                `The connected bud could not pass the commit on to the partner bud (relay status 0x${p[0].toString(16)}). Neither bud was committed and the current firmware still runs. Reconnect with both buds out of the case and run the update again.`,
              ),
            );
          }
        });

        // BullSuper `FotaStageDualCommit`: Partner commit via relay FIRST, then Agent commit!
        const partnerCommitInner = buildRaceFrame(
          RACE_CMD.FOTA_COMMIT,
          new Uint8Array([0x01, partnerPart.recipient]),
        );
        const partnerCommitOuter = buildRelayFrame(partnerCommitInner, peer);
        const agentCommitFrame = buildRaceFrame(
          RACE_CMD.FOTA_COMMIT,
          new Uint8Array([0x01, agentPart.recipient]),
        );
        const requireLink = () => {
          if (!race.transport.connected) throw new Error("link already closed");
        };
        void (async () => {
          requireLink();
          partnerCommit = "writing";
          await race.sendRaw(partnerCommitOuter);
          partnerCommit = "sent";
          await new Promise((r) => setTimeout(r, 150));
          // The partner rejected its commit, or the link dropped: do not commit the
          // connected bud on its own.
          if (settled) return;
          requireLink();
          agentCommit = "writing";
          await race.sendRaw(agentCommitFrame);
          agentCommit = "sent";
        })().catch((e) => done(commitInterrupted(e)));
      },
    );
    if (outcome instanceof Error) throw outcome;
    onProgress({
      stage: "complete",
      percent: 100,
      message: "HR earbuds rebooted into the new firmware.",
    });
  };

  return { agentPkg, partnerPkg, commit };
}

/**
 * Identifies one HR flash selection: the mode and the exact images in their assigned
 * order. The typed board confirmation and the risk acknowledgement are stored against
 * this key, so neither survives a switch between a single image and a pair, a changed
 * image, or left and right being swapped.
 */
export function hrConsentKey(
  mode: "dual" | "unified",
  headerSha256s: readonly string[],
): string {
  return `${mode}:${headerSha256s.map((sha) => sha.toLowerCase()).join(",")}`;
}

/**
 * The RACE probe's battery reading for one side, used when the HR session did not report
 * that side itself.
 *
 * The probe reads "connected bud" and "partner bud". Those map onto left and right only
 * when the probe knows which side the connected bud is. When it does not, a reading
 * cannot be pinned to a bud, so both sides take the lower of the two: otherwise the
 * partner's level stood in for both and a nearly empty connected bud passed the check.
 * One unread level leaves both unknown.
 */
export function hrProbeBatteryFor(
  side: "left" | "right",
  probe:
    | Pick<HrFotaProbe, "agentSide" | "batteryAgent" | "batteryPartner">
    | null
    | undefined,
): number | null {
  if (!probe) return null;
  const agent = probe.batteryAgent ?? null;
  const partner = probe.batteryPartner ?? null;
  if (probe.agentSide) return probe.agentSide === side ? agent : partner;
  if (agent === null || partner === null) return null;
  return Math.min(agent, partner);
}

/**
 * Unified HR (BullSuper) Dual-Bud TWS FOTA entrypoint.
 *
 * Automatically:
 *   1. Probes the RACE channel for silicon (`AB1562` vs `AB1568`/`AB157x`), Agent side (L/R),
 *      and AWS Partner relay destination.
 *   2. Enforces strict HR compatibility checks (blocks TB/FlyCC cross-flashes and chip mismatches).
 *   3. Maps Left `.bin` -> Left bud and Right `.bin` -> Right bud accurately regardless of
 *      which earbud is currently the Bluetooth Agent.
 *   4. Dispatches to `libfota1562` (`flashHr1562TwsFota`) or `libfota1568` (`flashTwsFota`).
 */
export async function flashHrTwsFota(
  race: RaceClient,
  input: HrFotaInput,
  batteryLeft: number | null,
  batteryRight: number | null,
  options: HrFotaOptions,
): Promise<{
  protocol: HrFotaProtocol;
  agentSide: "left" | "right" | null;
  commit: () => Promise<void>;
}> {
  const { onProgress, signal, minBatteryPercent = 20, hrChipModel } = options;

  onProgress({
    stage: "preflight",
    percent: 0,
    message: "Probing HR earbuds over Airoha RACE…",
  });
  const probe =
    options.probe ?? (await probeHrRaceChannel(race, hrChipModel));

  // Before any other check or write: an unconfirmed update method is never tried.
  if (!probe.protocol) {
    throw new Error(
      `${HR_FOTA_UNCONFIRMED_MESSAGE} (Chip: ${probe.chipName ?? hrChipModel ?? "unknown"}.) Nothing was written.`,
    );
  }

  if (!probe.peer) {
    throw new Error(
      "Both earbuds must be out of the case and linked together before flashing HR firmware.",
    );
  }

  const effBattL = batteryLeft ?? hrProbeBatteryFor("left", probe);
  const effBattR = batteryRight ?? hrProbeBatteryFor("right", probe);
  // Unknown is not a pass: same rule as the TigerBuilder flash card.
  requireBatteryLevels(
    [
      { label: "L", value: effBattL },
      { label: "R", value: effBattR },
    ],
    minBatteryPercent,
    "earbuds",
  );

  const requireBoardCleared = (pkgs: FotaPackageInfo[]) => {
    const gate = options.boardGate;
    if (!gate) {
      throw new Error(
        "HR flash refused: no board check was supplied for this package. Nothing was written.",
      );
    }
    const verdict = assessHrBoard(pkgs, gate);
    if (verdict.status === "blocked") {
      throw new Error(`${verdict.reason} Nothing was written.`);
    }
    if (!isHrBoardCleared(verdict, gate.confirmation)) {
      throw new Error(
        `${verdict.status === "needs-confirmation" ? verdict.reason : ""} A wrong HR build can leave the earbuds unusable, so this needs the typed board confirmation. Nothing was written.`.trim(),
      );
    }
  };

  let agentData: Uint8Array;
  let partnerData: Uint8Array;
  let agentLabel = "first bud";
  let partnerLabel = "second bud";

  if (input.mode === "dual") {
    if (!probe.agentSide) {
      throw new Error(
        "Couldn't confirm which earbud is Left vs Right over RACE (0x0CD4 / NVKEY 0xF2B5). Dual L+R flashing was stopped for safety so Left/Right firmware cannot be swapped.",
      );
    }
    const leftPkg = await parseFotaPackage(input.leftData);
    const rightPkg = await parseFotaPackage(input.rightData);
    for (const [side, p] of [
      ["Left", leftPkg],
      ["Right", rightPkg],
    ] as const) {
      const compat = checkHrFotaCompatibility(p, hrChipModel, probe.chipName);
      if (!compat.ok) {
        throw new Error(`${side} package: ${compat.reason}`);
      }
    }
    requireBoardCleared([leftPkg, rightPkg]);
    if (probe.agentSide === "right") {
      agentData = input.rightData;
      partnerData = input.leftData;
      agentLabel = "Right bud (Agent)";
      partnerLabel = "Left bud (Partner)";
    } else {
      agentData = input.leftData;
      partnerData = input.rightData;
      agentLabel = "Left bud (Agent)";
      partnerLabel = "Right bud (Partner)";
    }
  } else {
    const pkg = await parseFotaPackage(input.data);
    const compat = checkHrFotaCompatibility(pkg, hrChipModel, probe.chipName);
    if (!compat.ok) {
      throw new Error(compat.reason ?? "Incompatible HR FOTA package.");
    }
    requireBoardCleared([pkg]);
    agentData = input.data;
    partnerData = input.data;
    if (probe.agentSide === "right") {
      agentLabel = "Right bud (Agent)";
      partnerLabel = "Left bud (Partner)";
    } else if (probe.agentSide === "left") {
      agentLabel = "Left bud (Agent)";
      partnerLabel = "Right bud (Partner)";
    }
  }

  if (probe.protocol === "ab1562") {
    const { commit } = await flashHr1562TwsFota(
      race,
      agentData,
      partnerData,
      probe.peer,
      { signal, onProgress, agentLabel, partnerLabel },
    );
    return { protocol: "ab1562", agentSide: probe.agentSide, commit };
  }

  const battAgent =
    probe.agentSide === "right" ? effBattR : effBattL;
  const battPartner =
    probe.agentSide === "right" ? effBattL : effBattR;
  const { commit } = await flashTwsFota(race, agentData, battAgent, battPartner, {
    signal,
    onProgress,
    minBatteryPercent,
    partnerFotaData: partnerData,
    allowNonAB1571: true,
    // BullSuper packages carry no FlyCC project code; the HR board gate above replaces it.
    modelGate: "hr-board",
  });
  return { protocol: "ab1568", agentSide: probe.agentSide, commit };
}

/* -------------------------------------------------------------------------- */
/* BullSuper RecoverBean: pre-OTA backup & post-OTA restore                   */
/* -------------------------------------------------------------------------- */

export function saveHrOtaRecovery(
  info: HrDeviceInfo,
  settings?: Pick<HrSettings, "iconId" | "eqEnable"> | null,
): HrOtaRecoverySnapshot {
  const snapshot: HrOtaRecoverySnapshot = {
    btName: info.bluetoothName,
    serial: info.serial,
    serialLeft: info.serialLeft,
    serialRight: info.serialRight,
    iconId: settings?.iconId ?? null,
    eqEnable: settings?.eqEnable ?? null,
    savedAt: Date.now(),
  };
  try {
    localStorage.setItem(HR_RECOVERY_STORAGE_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota / SSR errors
  }
  return snapshot;
}

export function loadHrOtaRecovery(): HrOtaRecoverySnapshot | null {
  try {
    const raw = localStorage.getItem(HR_RECOVERY_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<HrOtaRecoverySnapshot>;
    if (typeof parsed.savedAt !== "number") return null;
    return {
      btName: parsed.btName ?? "",
      serial: parsed.serial ?? "",
      serialLeft: parsed.serialLeft ?? "",
      serialRight: parsed.serialRight ?? "",
      iconId: typeof parsed.iconId === "number" ? parsed.iconId : null,
      eqEnable: typeof parsed.eqEnable === "number" ? parsed.eqEnable : null,
      savedAt: parsed.savedAt,
    };
  } catch {
    return null;
  }
}

export function clearHrOtaRecovery(): void {
  try {
    localStorage.removeItem(HR_RECOVERY_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

/**
 * Restore saved BullSuper identity & icon/EQ flags after an HR firmware reboot
 * (mirrors `OtaUpgradePresenter.saveRebootValues()` + reconnect recovery).
 */
export async function restoreHrOtaRecovery(
  hr: HrClient,
  snapshot: HrOtaRecoverySnapshot,
): Promise<{ restored: string[] }> {
  const restored: string[] = [];
  if (snapshot.btName) {
    await hr.setBluetoothName(snapshot.btName);
    restored.push("Bluetooth name");
  }
  if (snapshot.serial) {
    await hr.setSerial(snapshot.serial);
  }
  if (snapshot.serialLeft) {
    await hr.setSerialLeft(snapshot.serialLeft);
  }
  if (snapshot.serialRight) {
    await hr.setSerialRight(snapshot.serialRight);
  }
  if (snapshot.serial || snapshot.serialLeft || snapshot.serialRight) {
    restored.push("serial numbers");
  }
  if (snapshot.iconId !== null) {
    await hr.setIconId(snapshot.iconId);
    restored.push("case icon");
  }
  if (snapshot.eqEnable !== null) {
    await hr.setEqEnable(snapshot.eqEnable);
    restored.push("EQ enable");
  }
  return { restored };
}

/* -------------------------------------------------------------------------- */
/* Demo HR FOTA package + simulated AB1562 / AB1568 RACE transport            */
/* -------------------------------------------------------------------------- */

function tlv(type: number, value: Uint8Array): Uint8Array {
  const out = new Uint8Array(4 + value.length);
  const dv = new DataView(out.buffer);
  dv.setUint16(0, type, true);
  dv.setUint16(2, value.length, true);
  out.set(value, 4);
  return out;
}

function ascii(s: string): Uint8Array {
  return new TextEncoder().encode(s + "\0");
}

/**
 * Synthesize a cryptographically valid Airoha HR FOTA `.bin` (for Demo mode & unit tests).
 */
export async function buildDemoHrFotaPackage(opts?: {
  chip?: string;
  version?: string;
  board?: string;
  fillByte?: number;
}): Promise<Uint8Array<ArrayBuffer>> {
  const chip = opts?.chip ?? "AB1562AE";
  const version = opts?.version ?? "HR_1562AE_V208";
  const board = opts?.board ?? "hr_bullsuper_demo";
  const fillByte = opts?.fillByte ?? 0x5a;

  const size = 0x2000; // 8 KB (2 sectors)
  const buf = new Uint8Array(size);
  buf.fill(0xff);

  const mover = new Uint8Array(16);
  const mdv = new DataView(mover.buffer);
  mdv.setUint32(0, 1, true);
  mdv.setUint32(4, 0x1000, true);
  mdv.setUint32(8, 0x1000, true);
  mdv.setUint32(12, 0x08000000, true);

  const records = [
    tlv(0x0011, new Uint8Array([1, 0])),
    tlv(0x0013, ascii(version)),
    tlv(0x0012, mover),
    tlv(0x0020, ascii(chip)),
    tlv(0x0021, ascii(board)),
  ];
  let off = 0x100;
  for (const r of records) {
    buf.set(r, off);
    off += r.length;
  }
  buf.fill(fillByte, 0x1000, size);

  const body = new Uint8Array(buf.subarray(0x100));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", body));
  buf.set(digest, 0);
  return buf;
}

/**
 * Simulated HR Airoha RACE transport (supports both AB1562 and AB1568 protocols)
 * used by `?demo=hr` and unit tests.
 */
export class DemoHrRaceTransport implements ByteTransport {
  readonly kind = "demo" as const;
  readonly name: string;
  connected = true;
  private dataCbs = new Set<(c: Uint8Array) => void>();
  private discCbs = new Set<() => void>();
  readonly agentFlash = new Map<number, Uint8Array>();
  readonly partnerFlash = new Map<number, Uint8Array>();
  readonly agentErased: number[] = [];
  readonly partnerErased: number[] = [];
  committedAgent = false;
  committedPartner = false;
  readonly chipName: string;
  readonly agentSide: "left" | "right";
  readonly protocol: HrFotaProtocol | null;
  readonly failPartnerIntegrity: boolean;

  constructor(opts?: {
    chipName?: string;
    agentSide?: "left" | "right";
    failPartnerIntegrity?: boolean;
  }) {
    this.chipName = opts?.chipName ?? "AB1562AE";
    this.agentSide = opts?.agentSide ?? "right";
    this.protocol = selectHrFotaProtocol(this.chipName);
    this.failPartnerIntegrity = opts?.failPartnerIntegrity ?? false;
    this.name = `Demo HR RACE (${this.chipName})`;
  }

  onData(cb: (chunk: Uint8Array) => void): () => void {
    this.dataCbs.add(cb);
    return () => this.dataCbs.delete(cb);
  }

  onDisconnect(cb: () => void): () => void {
    this.discCbs.add(cb);
    return () => this.discCbs.delete(cb);
  }

  private emit(frame: Uint8Array): void {
    queueMicrotask(() => {
      if (!this.connected) return;
      for (const cb of this.dataCbs) cb(frame);
    });
  }

  private handleInner(
    cmd: number,
    payload: Uint8Array,
    isPartner: boolean,
  ): Uint8Array | null {
    const flash = isPartner ? this.partnerFlash : this.agentFlash;
    const erased = isPartner ? this.partnerErased : this.agentErased;
    const partBase = 0x08300000;

    if (cmd === RACE_CMD.NVKEY_READ && payload.length >= 2) {
      const nvkey = payload[0] | (payload[1] << 8);
      if (nvkey === 0x1002) {
        const bytes = new TextEncoder().encode(this.chipName);
        const p = new Uint8Array(2 + bytes.length);
        p[0] = bytes.length & 0xff;
        p[1] = (bytes.length >> 8) & 0xff;
        p.set(bytes, 2);
        return buildRaceFrame(RACE_CMD.NVKEY_READ, p, RACE_TYPE_RESPONSE);
      }
      if (nvkey === 0xf2b5) {
        const ch = this.agentSide === "right" ? 2 : 1;
        return buildRaceFrame(
          RACE_CMD.NVKEY_READ,
          new Uint8Array([0x04, 0x00, 0x00, ch, 0x00, 0x00]),
          RACE_TYPE_RESPONSE,
        );
      }
      return buildRaceFrame(
        RACE_CMD.NVKEY_READ,
        new Uint8Array([0x00, 0x00]),
        RACE_TYPE_RESPONSE,
      );
    }

    if (cmd === RACE_CMD.GET_AUDIO_CHANNEL) {
      if (this.protocol === "ab1562") {
        // AB1562 uses NVKEY 0xF2B5 fallback
        return buildRaceFrame(
          RACE_CMD.GET_AUDIO_CHANNEL,
          new Uint8Array([0x01]),
          RACE_TYPE_RESPONSE,
        );
      }
      return buildRaceFrame(
        RACE_CMD.GET_AUDIO_CHANNEL,
        new Uint8Array([0x00, this.agentSide === "right" ? 1 : 0]),
        RACE_TYPE_RESPONSE,
      );
    }

    if (cmd === RACE_CMD.RELAY_GET_AVA_DST) {
      return buildRaceFrame(
        RACE_CMD.RELAY_GET_AVA_DST,
        new Uint8Array([0x05, 0x06]),
        RACE_TYPE_RESPONSE,
      );
    }

    if (cmd === RACE_CMD.TWS_GET_BATTERY) {
      return buildRaceFrame(
        RACE_CMD.TWS_GET_BATTERY,
        new Uint8Array([0x00, isPartner ? 1 : 0, isPartner ? 92 : 95]),
        RACE_TYPE_INDICATION,
      );
    }

    if (cmd === RACE_CMD.FOTA_PARTITION_INFO) {
      // AB1562 format: [status, count=1, rcpt=0xFF, partId=0, storage=0, addr LE32, len LE32]
      const p = new Uint8Array(13);
      const dv = new DataView(p.buffer);
      p[0] = 0x00;
      p[1] = 0x01;
      p[2] = 0xff;
      p[3] = 0x00;
      p[4] = 0x00;
      dv.setUint32(5, partBase, true);
      dv.setUint32(9, 0x100000, true);
      return buildRaceFrame(RACE_CMD.FOTA_PARTITION_INFO, p, RACE_TYPE_INDICATION);
    }

    if (cmd === RACE_CMD.FOTA_TWS_QUERY_PARTITION) {
      const p = new Uint8Array(20);
      const dv = new DataView(p.buffer);
      p[0] = 0x00;
      p[1] = 0x00;
      p[2] = 0x00;
      dv.setUint32(3, partBase, true);
      dv.setUint32(7, 0x100000, true);
      p[11] = 0x00;
      dv.setUint32(12, partBase, true);
      dv.setUint32(16, 0x100000, true);
      return buildRaceFrame(
        RACE_CMD.FOTA_TWS_QUERY_PARTITION,
        p,
        RACE_TYPE_INDICATION,
      );
    }

    if (cmd === RACE_CMD.FOTA_START) {
      return buildRaceFrame(
        RACE_CMD.FOTA_START,
        new Uint8Array([0x00]),
        RACE_TYPE_INDICATION,
      );
    }

    if (cmd === RACE_CMD.FOTA_QUERY_TRANSMIT_INTERVAL) {
      return buildRaceFrame(
        RACE_CMD.FOTA_QUERY_TRANSMIT_INTERVAL,
        new Uint8Array([0x00]),
        RACE_TYPE_INDICATION,
      );
    }

    if (cmd === RACE_CMD.STORAGE_ERASE_STATUS) {
      const role = payload[1] ?? 0;
      const p = new Uint8Array(14);
      p[0] = 0x00;
      p[1] = 0x00;
      p[2] = role;
      p[11] = 0x01;
      p[12] = 0x00;
      p[13] = 0x00;
      return buildRaceFrame(
        RACE_CMD.STORAGE_ERASE_STATUS,
        p,
        RACE_TYPE_INDICATION,
      );
    }

    if (cmd === RACE_CMD.FOTA_START_TRANSACTION) {
      const respType =
        this.protocol === "ab1562" ? RACE_TYPE_INDICATION : RACE_TYPE_RESPONSE;
      return buildRaceFrame(
        RACE_CMD.FOTA_START_TRANSACTION,
        new Uint8Array([0x00]),
        respType,
      );
    }

    if (cmd === RACE_CMD.FOTA_TWS_START_TRANSACTION) {
      return buildRaceFrame(
        RACE_CMD.FOTA_TWS_START_TRANSACTION,
        new Uint8Array([0x00]),
        RACE_TYPE_INDICATION,
      );
    }

    if (cmd === RACE_CMD.STORAGE_LOCK_UNLOCK) {
      return buildRaceFrame(
        RACE_CMD.STORAGE_LOCK_UNLOCK,
        new Uint8Array([0x00]),
        RACE_TYPE_INDICATION,
      );
    }

    if (cmd === RACE_CMD.STORAGE_PARTITION_ERASE) {
      const dv = new DataView(
        payload.buffer,
        payload.byteOffset,
        payload.byteLength,
      );
      const addr = dv.getUint32(3, true);
      erased.push(addr);
      const p = new Uint8Array(12);
      const rdv = new DataView(p.buffer);
      p[0] = 0x00;
      p[1] = 0x01;
      p[2] = payload[1];
      p[3] = payload[2];
      rdv.setUint32(4, addr, true);
      rdv.setUint32(8, SECTOR, true);
      return buildRaceFrame(
        RACE_CMD.STORAGE_PARTITION_ERASE,
        p,
        RACE_TYPE_INDICATION,
      );
    }

    if (cmd === RACE_CMD.STORAGE_DUAL_ERASE) {
      const dv = new DataView(
        payload.buffer,
        payload.byteOffset,
        payload.byteLength,
      );
      const aLen = dv.getUint32(1, true);
      const aAddr = dv.getUint32(5, true);
      const pLen = dv.getUint32(10, true);
      const pAddr = dv.getUint32(14, true);
      if (aLen > 0) this.agentErased.push(aAddr);
      if (pLen > 0) this.partnerErased.push(pAddr);
      const p = new Uint8Array(19);
      const rdv = new DataView(p.buffer);
      p[0] = 0x00;
      p[1] = payload[0];
      rdv.setUint32(2, aLen, true);
      rdv.setUint32(6, aAddr, true);
      p[10] = payload[9];
      rdv.setUint32(11, pLen, true);
      rdv.setUint32(15, pAddr, true);
      return buildRaceFrame(
        RACE_CMD.STORAGE_DUAL_ERASE,
        p,
        RACE_TYPE_INDICATION,
      );
    }

    if (cmd === RACE_CMD.STORAGE_PAGE_PROGRAM) {
      const storageType = payload[0];
      const count = payload[1];
      const dv = new DataView(
        payload.buffer,
        payload.byteOffset,
        payload.byteLength,
      );
      const resp = new Uint8Array(3 + count * 4);
      const rdv = new DataView(resp.buffer);
      resp[0] = 0x00;
      resp[1] = storageType;
      resp[2] = count;
      for (let i = 0; i < count; i++) {
        const o = 2 + i * 261;
        const addr = dv.getUint32(o + 1, true);
        const page = payload.slice(o + 5, o + 261);
        flash.set(addr, page);
        rdv.setUint32(3 + i * 4, addr, true);
      }
      return buildRaceFrame(
        RACE_CMD.STORAGE_PAGE_PROGRAM,
        resp,
        RACE_TYPE_RESPONSE,
      );
    }

    if (cmd === RACE_CMD.STORAGE_PARTITION_SHA256) {
      // Return unsupported status so flashTwsFota falls back cleanly to integrity check
      return buildRaceFrame(
        RACE_CMD.STORAGE_PARTITION_SHA256,
        new Uint8Array([0x01]),
        RACE_TYPE_INDICATION,
      );
    }

    if (cmd === RACE_CMD.FOTA_INTEGRITY_CHECK) {
      const checkingPartner =
        isPartner || (payload.length >= 2 && payload[1] === 1);
      const status =
        checkingPartner && this.failPartnerIntegrity ? 0x02 : 0x00;
      return buildRaceFrame(
        RACE_CMD.FOTA_INTEGRITY_CHECK,
        new Uint8Array([status, 0x01, payload[1] ?? 0, payload[2] ?? 0]),
        RACE_TYPE_INDICATION,
      );
    }

    if (cmd === RACE_CMD.FOTA_WRITE_STATE) {
      const respType =
        this.protocol === "ab1562" ? RACE_TYPE_INDICATION : RACE_TYPE_RESPONSE;
      return buildRaceFrame(
        RACE_CMD.FOTA_WRITE_STATE,
        new Uint8Array([0x00]),
        respType,
      );
    }

    if (cmd === RACE_CMD.FOTA_TWS_WRITE_STATE) {
      return buildRaceFrame(
        RACE_CMD.FOTA_TWS_WRITE_STATE,
        new Uint8Array([0x00]),
        RACE_TYPE_INDICATION,
      );
    }

    if (cmd === RACE_CMD.FOTA_TWS_QUERY_STATE) {
      return buildRaceFrame(
        RACE_CMD.FOTA_TWS_QUERY_STATE,
        new Uint8Array([0x00, 0x11, 0x03, 0x11, 0x03]),
        RACE_TYPE_INDICATION,
      );
    }

    if (cmd === RACE_CMD.FOTA_COMMIT || cmd === RACE_CMD.FOTA_TWS_COMMIT) {
      if (isPartner) {
        this.committedPartner = true;
        return buildRaceFrame(cmd, new Uint8Array([0x00]), RACE_TYPE_RESPONSE);
      }
      this.committedAgent = true;
      if (cmd === RACE_CMD.FOTA_TWS_COMMIT) this.committedPartner = true;
      setTimeout(() => {
        if (!this.connected) return;
        this.connected = false;
        for (const cb of this.discCbs) cb();
      }, 20);
      return buildRaceFrame(cmd, new Uint8Array([0x00]), RACE_TYPE_RESPONSE);
    }

    return buildRaceFrame(cmd, new Uint8Array([0x00]), RACE_TYPE_RESPONSE);
  }

  async write(data: Uint8Array): Promise<void> {
    if (!this.connected) throw new Error("Disconnected");
    if (data.length < 6) return;
    const cmd = data[4] | (data[5] << 8);
    const payload = data.slice(6);

    if (cmd === RACE_CMD.RELAY_PASS_TO_DST && payload.length >= 8) {
      const peerType = payload[0];
      const peerId = payload[1];
      const inner = payload.slice(2);
      const innerCmd = inner[4] | (inner[5] << 8);
      const innerPayload = inner.slice(6);
      const innerResp = this.handleInner(innerCmd, innerPayload, true);
      if (innerResp) {
        const outPayload = new Uint8Array(2 + innerResp.length);
        outPayload[0] = peerType;
        outPayload[1] = peerId;
        outPayload.set(innerResp, 2);
        this.emit(
          buildRaceFrame(
            RACE_CMD.RELAY_PASS_TO_DST,
            outPayload,
            RACE_TYPE_INDICATION,
          ),
        );
      }
      return;
    }

    const resp = this.handleInner(cmd, payload, false);
    if (resp) this.emit(resp);
  }

  async close(): Promise<void> {
    if (!this.connected) return;
    this.connected = false;
    for (const cb of this.discCbs) cb();
  }
}

export { toHex };
