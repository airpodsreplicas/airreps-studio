/**
 * Routing and refusal rules for the TigerBuilder (FlyCC) flash card.
 *
 * The card can reach four different flashers. Which one runs used to be decided inline by
 * a chain of fallbacks, and two of those fallbacks wrote the wrong image:
 *
 *   - a single side-specific file on dual AB156x buds was written to both buds;
 *   - a single image on the dual-cup H25 took the single-unit path and updated one cup.
 *
 * `planYfyFlash` makes the decision explicit and refuses instead of falling through.
 * It is pure so every refusal can be tested without a device.
 *
 * It also refuses the one transport that has failed in the field: a firmware write over
 * Web Bluetooth from an iPhone or iPad (Bluefy). See `"ble-ios"` below.
 */

import type { HostOs } from "./connectGuidance";
import {
  checkFotaProjectMatch,
  detectFotaSideHint,
  extractProjectCode,
  isDualCupProject,
  type AirohaChipFamily,
  type FotaPackageInfo,
  type FotaProjectMatch,
} from "./fota";

export { isDualCupProject } from "./fota";

export type YfyFlashRoute =
  /** Left and right images, each written to its own bud or cup (`flashHr1562TwsFota`). */
  | "left-right-pair"
  /** One image on a single-chip headset (`flashSingleFota`). */
  | "single-unit"
  /** One side-neutral image written to both AB156x buds (`flashHr1562TwsFota`). */
  | "same-image-both-buds"
  /** One unified AB157x image mirrored by the agent (`flashTwsFota`). */
  | "tws";

export type YfyFlashRefusal =
  /**
   * Firmware write over Web Bluetooth LE from iOS or iPadOS (Bluefy). A real report shows the
   * earbuds stop answering about 30% into the page writes, the cancel goes unanswered, and
   * the earbuds then no longer connect to Studio. Settings and EQ over BLE
   * are unaffected; only the 1.6 MB write is blocked.
   */
  | "ble-ios"
  | "dual-cup-needs-pair"
  | "dual-cup-needs-partner"
  | "pair-needs-partner"
  | "side-specific-file"
  /** A build that is deliberately not offered until it is confirmed on hardware. */
  | "withheld-build";

export interface YfyFlashPlanInput {
  /** Project the connected device reports, or null when it could not be read. */
  deviceProject: string | null;
  /** Project the loaded package is for (version TLV, else filename hint). */
  packageProject: string | null;
  isMaxHeadset: boolean;
  isDeviceAb1562: boolean;
  partnerLinked: boolean;
  /** True when a verified left + right pair is loaded. */
  hasLeftRightPair: boolean;
  /** Name of the single loaded file (ignored when a pair is loaded). */
  fileName: string | null;
  pkg: Pick<FotaPackageInfo, "version" | "targetBoard"> | null;
  /** True when the loaded image is on the catalog's withheld list (`isWithheldFirmwareSha`). */
  packageWithheld?: boolean;
  /** How Studio is connected to the earbuds. Left out in tests that do not care. */
  transport?: "webserial" | "webbluetooth" | "bridge" | "demo" | null;
  /** The host the page runs on (`detectHostOs()`). Left out when unknown. */
  hostOs?: HostOs | null;
}

export type YfyFlashPlan =
  | { ok: true; route: YfyFlashRoute; dualCup: boolean }
  | {
      ok: false;
      refusal: YfyFlashRefusal;
      dualCup: boolean;
      /** Side the single file is for, when `refusal` is `side-specific-file`. */
      side?: "left" | "right";
      /** English fallback; the UI shows a translated message keyed on `refusal`. */
      reason: string;
    };

/** True for a firmware write that would go over Web Bluetooth from iOS or iPadOS. */
export function isBleFlashOnIos(
  input: Pick<YfyFlashPlanInput, "transport" | "hostOs">,
): boolean {
  return input.transport === "webbluetooth" && input.hostOs === "ios";
}

export function planYfyFlash(input: YfyFlashPlanInput): YfyFlashPlan {
  // Either side naming a dual-cup project is enough: during a recovery the device may not
  // report a project at all, and then the package is the only thing that says "H25".
  const dualCup =
    isDualCupProject(input.deviceProject) ||
    isDualCupProject(input.packageProject);

  if (isBleFlashOnIos(input)) {
    return {
      ok: false,
      refusal: "ble-ios",
      dualCup,
      reason:
        "Firmware cannot be written over Bluetooth LE from an iPhone or iPad. The update can stall part-way, and the earbuds may then refuse to connect to Studio until they are reset. Use a computer (Chrome or Edge) instead. Nothing was written.",
    };
  }
  if (input.packageWithheld) {
    return {
      ok: false,
      refusal: "withheld-build",
      dualCup,
      reason:
        "This build has not been confirmed on real hardware yet and is not available to flash from this app.",
    };
  }
  if (dualCup && !input.hasLeftRightPair) {
    return {
      ok: false,
      refusal: "dual-cup-needs-pair",
      dualCup,
      reason:
        "This headset has a separate chip in each ear cup, and the two cups take different images. A single image would update only one cup. Load the matching left and right pair.",
    };
  }
  if (dualCup && !input.partnerLinked) {
    return {
      ok: false,
      refusal: "dual-cup-needs-partner",
      dualCup,
      reason:
        "The second ear cup is not answering. Both cups must be linked so each one receives its own image. Nothing was written.",
    };
  }
  if (input.hasLeftRightPair) {
    if (!input.partnerLinked) {
      return {
        ok: false,
        refusal: "pair-needs-partner",
        dualCup,
        reason:
          "A left and right pair is loaded, but the partner bud is not answering. Both buds must be linked so each one receives its own image. Nothing was written.",
      };
    }
    return { ok: true, route: "left-right-pair", dualCup };
  }
  if (input.isMaxHeadset) {
    return { ok: true, route: "single-unit", dualCup };
  }
  if (input.isDeviceAb1562) {
    // Checked whether or not the partner answers: a one-sided file is never a
    // candidate for a single-file flash of a two-bud AB156x set.
    const side = detectFotaSideHint(input.fileName, input.pkg);
    if (side) {
      return {
        ok: false,
        refusal: "side-specific-file",
        dualCup,
        side,
        reason: `This file is for the ${side} bud only. Writing it to both buds would give the other bud the wrong image. Load the matching left and right pair instead.`,
      };
    }
    if (input.partnerLinked) {
      return { ok: true, route: "same-image-both-buds", dualCup };
    }
  }
  return { ok: true, route: "tws", dualCup };
}

/**
 * Which project stands for the connected device when its chip family has to come from the
 * project table. In order: the project its version string names; the project the model
 * check resolved (it also reads the company tag, which is all some devices report); and,
 * only during a typed recovery, the project the owner confirmed.
 */
export function deviceProjectForChipCheck(input: {
  connectedProject: string | null;
  projectMatch: Pick<
    FotaProjectMatch,
    "deviceProject" | "pkgProject" | "viaRecoveryOverride"
  > | null;
}): string | null {
  const { connectedProject, projectMatch } = input;
  return (
    connectedProject ??
    projectMatch?.deviceProject ??
    (projectMatch?.viaRecoveryOverride ? projectMatch.pkgProject : null)
  );
}

/**
 * The "Target chip matches" check. The device family comes from `resolveDeviceChipFamily`,
 * so it reflects what the device reported or the project it reported, never a display label.
 *
 *   - AB156x device: the package must be tagged AB156x, or carry no chip tag at all but be a
 *     valid Airoha image (older AB1562 packages omit the tag);
 *   - single-chip headset whose family is not known: any valid Airoha image;
 *   - everything else: the package must be tagged AB1571.
 */
export function isPackageChipAccepted(input: {
  deviceFamily: AirohaChipFamily;
  isMaxHeadset: boolean;
  pkg: Pick<
    FotaPackageInfo,
    "chipFamily" | "isAirohaFotaCompatible" | "isAB1571Compatible"
  > | null;
}): boolean {
  const { deviceFamily, isMaxHeadset, pkg } = input;
  if (!pkg) return false;
  if (deviceFamily === "AB1562") {
    return (
      pkg.chipFamily === "AB1562" ||
      (pkg.chipFamily === "unknown" && pkg.isAirohaFotaCompatible)
    );
  }
  if (isMaxHeadset) return pkg.isAirohaFotaCompatible;
  return pkg.isAB1571Compatible;
}

export interface LeftRightImages<T> {
  left: T;
  right: T;
}

/**
 * Map a left/right pair onto agent and partner. An unknown side is a refusal: guessing
 * writes one side's image to the other bud.
 */
export function assignLeftRightImages<T>(
  agentSide: "left" | "right" | null,
  pair: LeftRightImages<T>,
): {
  agent: T;
  partner: T;
  agentSide: "left" | "right";
  partnerSide: "left" | "right";
} {
  if (!agentSide) {
    throw new Error(
      "Could not tell whether the connected earbud is left or right. Nothing was written. Reconnect and try again.",
    );
  }
  return agentSide === "right"
    ? { agent: pair.right, partner: pair.left, agentSide, partnerSide: "left" }
    : { agent: pair.left, partner: pair.right, agentSide, partnerSide: "right" };
}

export interface ValidateLeftRightPairInput {
  leftPkg: Pick<
    FotaPackageInfo,
    | "sha256Valid"
    | "headerSha256"
    | "computedSha256"
    | "version"
    | "targetChip"
    | "chipFamily"
    | "isAirohaFotaCompatible"
    | "isAB1571Compatible"
  >;
  rightPkg: Pick<
    FotaPackageInfo,
    | "sha256Valid"
    | "headerSha256"
    | "computedSha256"
    | "version"
    | "targetChip"
    | "chipFamily"
    | "isAirohaFotaCompatible"
    | "isAB1571Compatible"
  >;
  leftName: string;
  rightName: string;
  /** Connected device context; omit when inspecting a pair offline before connecting. */
  device?: {
    deviceFamily: AirohaChipFamily;
    deviceChipIds?: string | null;
    deviceVersion?: string | null;
    deviceCompany?: string | null;
    isMaxHeadset: boolean;
    recoveryConfirmation?: string | null;
  } | null;
  isWithheld?: (headerSha256: string) => boolean;
}

export type LeftRightPairValidation =
  | { ok: true }
  | { ok: false; reason: string };

/**
 * Validate both halves of a dual L+R firmware pair before pairing or flashing.
 *
 * Works both offline (when inspecting local files before connecting) and live
 * against a connected device. Rejects explicit incompatible chip families
 * (e.g. AB1571 or single-unit AB1561M) on either half even when the connected
 * headset cannot report its own chip ID during recovery, while preserving
 * valid H25/AB1562 pairs and legacy images whose chip tags are missing.
 */
export function validateLeftRightPair(
  input: ValidateLeftRightPairInput,
): LeftRightPairValidation {
  const { leftPkg, rightPkg, leftName, rightName, device, isWithheld } = input;
  if (!leftPkg.sha256Valid) {
    return { ok: false, reason: `Left image failed SHA-256 verification (${leftName}).` };
  }
  if (!rightPkg.sha256Valid) {
    return { ok: false, reason: `Right image failed SHA-256 verification (${rightName}).` };
  }
  if (isWithheld?.(leftPkg.headerSha256) || isWithheld?.(rightPkg.headerSha256)) {
    return {
      ok: false,
      reason:
        "This build has not been confirmed on real hardware yet and is not available to flash from this app.",
    };
  }
  if (leftPkg.computedSha256 === rightPkg.computedSha256) {
    return {
      ok: false,
      reason:
        "Left and right files are identical. Select distinct left and right images from the same build.",
    };
  }

  // Tagged builds must agree on the base build and name opposite sides; stock
  // images can both carry the same version string (or "version_string").
  const splitSideVersion = (v: string | null) =>
    /^(.*?)[_. -](LEFT|RIGHT|L|R)$/i.exec(v?.trim() ?? "");
  const leftSplit = splitSideVersion(leftPkg.version);
  const rightSplit = splitSideVersion(rightPkg.version);
  const versionsMatch =
    leftSplit && rightSplit
      ? leftSplit[1] === rightSplit[1] &&
        leftSplit[2][0].toUpperCase() !== rightSplit[2][0].toUpperCase()
      : !leftSplit && !rightSplit && leftPkg.version === rightPkg.version;
  if (!versionsMatch) {
    return {
      ok: false,
      reason: `Left (${leftPkg.version ?? "unknown"}) and right (${rightPkg.version ?? "unknown"}) images are not from the same build.`,
    };
  }

  // Dual L+R flashing targets AB1562/AB1563 hardware only. Reject any explicit
  // non-AB1562/AB1563 chip tag (such as AB1571 or single-unit AB1561M) on
  // either half, while still accepting legacy images with missing chip tags.
  const checkDualChipTag = (
    pkg: ValidateLeftRightPairInput["leftPkg"],
    name: string,
  ): string | null => {
    if (!pkg.isAirohaFotaCompatible) {
      return `${name} is not a compatible Airoha FOTA package.`;
    }
    const chip = pkg.targetChip ?? "";
    if (/AB1561/i.test(chip)) {
      return `Incompatible chip in pair: ${name} targets single-unit ${chip}, not dual-chip AB1562/AB1563.`;
    }
    if (/AB15\d{2}/i.test(chip) && !/AB1562|AB1563/i.test(chip)) {
      return `Incompatible chip family in pair: ${name} targets ${chip}, not dual-chip AB1562/AB1563.`;
    }
    if (pkg.chipFamily !== "AB1562" && pkg.chipFamily !== "unknown") {
      return `Incompatible chip family in pair: ${name} targets ${pkg.targetChip ?? pkg.chipFamily}, not dual-chip AB1562/AB1563.`;
    }
    return null;
  };
  const leftChipErr = checkDualChipTag(leftPkg, leftName);
  if (leftChipErr) return { ok: false, reason: leftChipErr };
  const rightChipErr = checkDualChipTag(rightPkg, rightName);
  if (rightChipErr) return { ok: false, reason: rightChipErr };

  const leftProject =
    extractProjectCode(leftPkg.version) ?? extractProjectCode(leftName);
  const rightProject =
    extractProjectCode(rightPkg.version) ?? extractProjectCode(rightName);
  if (leftProject && rightProject && leftProject !== rightProject) {
    return {
      ok: false,
      reason: `Left (${leftProject}) and right (${rightProject}) images target different models.`,
    };
  }

  if (device) {
    if (/AB1561/i.test(device.deviceChipIds ?? "")) {
      return {
        ok: false,
        reason:
          "Connected headset uses single-unit AB1561M and cannot be flashed with a dual L+R pair.",
      };
    }
    for (const [side, pkg, name] of [
      ["Left", leftPkg, leftName],
      ["Right", rightPkg, rightName],
    ] as const) {
      if (
        !isPackageChipAccepted({
          deviceFamily: device.deviceFamily,
          isMaxHeadset: device.isMaxHeadset,
          pkg,
        })
      ) {
        return {
          ok: false,
          reason: `${side} image (${name}) does not match the connected device chipset.`,
        };
      }
      const match = checkFotaProjectMatch(
        device.deviceVersion,
        pkg.version,
        name,
        device.deviceCompany,
        device.recoveryConfirmation,
      );
      if (!match.ok) {
        return {
          ok: false,
          reason:
            match.reason ??
            `${side} image (${name}) does not match the connected model.`,
        };
      }
    }
  }

  return { ok: true };
}
