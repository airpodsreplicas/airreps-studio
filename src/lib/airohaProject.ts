/**
 * What an Airoha / FlyCC firmware string says about the board: project, chip and vendor
 * folder. Apart from the flasher, because every connection needs it and the flasher is only
 * loaded with the Firmware section.
 */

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
    // The number alone does not tell: 152.6.230.x is an AirPods Max (H230), 130.6.230.x are
    // small earbuds (S230), and a Max package would destroy them.
    if (major === "152" || (projNum === "25" && (major === "31" || major === "310"))) {
      return `H${projNum}`;
    }
    return `S${projNum}`;
  }
  const parts = trimmed.split(".");
  if (parts.length < 4 || !/^\d+$/.test(parts[2])) return null;
  return parts[2] === "1" ? "F01" : `S${parts[2]}`;
}

/**
 * Earbuds that name a company, but no project in front of it ("Airoha_L" instead of
 * "S45_cc ultra"). The maker's own update lists have the project there for every board, more than
 * 300 entries, and a pair without one (AR-4QHTK8) borrowed the version number of another model:
 * it named another chip and answered none of the update commands. The number then says nothing
 * about what these earbuds are. AB157x earbuds name no company at all, and that is fine.
 */
export function borrowsVersion(company: string | null | undefined): boolean {
  return Boolean(company?.trim()) && extractProjectCode(company) === null;
}

/**
 * Projects built from two independent chips, one per ear cup, with different left and
 * right images. They report as an AirPods Max style headset but must be flashed as a pair.
 */
const DUAL_CUP_PROJECTS = new Set(["H25"]);

export function isDualCupProject(project: string | null | undefined): boolean {
  return Boolean(project && DUAL_CUP_PROJECTS.has(project.trim().toUpperCase()));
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
