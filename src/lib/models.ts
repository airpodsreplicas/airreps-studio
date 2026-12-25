/**
 * Supported AirReps hardware models & community firmware catalog metadata.
 * Covers TigerBuilder / Airoha YFY, Huilian (StarFun), and HR (Airoha RACE).
 */

export type ChipsetFamily = "airoha-yfy" | "huilian" | "airoha-hr" | "bluetrum";

export interface AirRepsModelSpec {
  id: string;
  name: string;
  category: "pro" | "standard" | "max";
  chipset: ChipsetFamily;
  chipLabel: string;
  chipIcon: string;
  image: string;
  iconSvg: string;
  yfyProject?: string;
  status: "supported" | "beta" | "planned";
  capabilities: {
    popup: boolean;
    serial: boolean;
    eq10Band: boolean;
    empMultipoint: boolean;
    ancControls: boolean;
    stemRemap: boolean;
    fota: boolean;
    findMe: boolean;
    liveTranslationNote: string;
  };
}

export const SUPPORTED_MODELS: AirRepsModelSpec[] = [
  {
    id: "pro3-v7-tb",
    name: "AirPods Pro 3 V7 TB",
    category: "pro",
    chipset: "airoha-yfy",
    chipLabel: "Airoha AB1571AM · YFY",
    chipIcon: "./chips/flycc.png",
    image: "./buds/airpods-pro-3.png",
    iconSvg: "./buds/airpods-pro.svg",
    yfyProject: "S865",
    status: "supported",
    capabilities: {
      popup: true,
      serial: true,
      eq10Band: true,
      empMultipoint: true,
      ancControls: true,
      stemRemap: true,
      fota: true,
      findMe: true,
      liveTranslationNote:
        "V310.1.865.8 supports popup natively; V310.1.865.10.ULTRA restores popup and upgrades 14 chimes to 48 kHz Hi-Fi MP3.",
    },
  },
  {
    id: "pro3-v6-tb",
    name: "AirPods Pro 3 V6 TB",
    category: "pro",
    chipset: "airoha-yfy",
    chipLabel: "Airoha AB1563E · YFY",
    chipIcon: "./chips/flycc.png",
    image: "./buds/airpods-pro-3.png",
    iconSvg: "./buds/airpods-pro.svg",
    yfyProject: "S82",
    status: "supported",
    capabilities: {
      popup: true,
      serial: true,
      eq10Band: true,
      empMultipoint: true,
      ancControls: true,
      stemRemap: true,
      fota: true,
      findMe: true,
      liveTranslationNote:
        "Full FlyCC YFY controls, ANC & Transparency gain, EMP multipoint, stem remapper, 10-band parametric EQ, and official FlyCC OTA.",
    },
  },
  {
    id: "pro3-v7-huilian",
    name: "AirPods Pro 3 V7 / V6 Huilian",
    category: "pro",
    chipset: "huilian",
    chipLabel: "Huilian 377H3 · StarFun SPP",
    chipIcon: "./chips/starfun.png",
    image: "./buds/airpods-pro-3.png",
    iconSvg: "./buds/airpods-pro.svg",
    status: "supported",
    capabilities: {
      popup: true,
      serial: true,
      eq10Band: true,
      empMultipoint: false,
      ancControls: true,
      stemRemap: true,
      fota: true,
      findMe: false,
      liveTranslationNote:
        "Full StarFun 0xC0 parity over Web Serial SPP (0x1101): popup, ANC/Adaptive, Spatial Audio, 3×3 Hearing Assistance, stem remapper, SLEQ flash 10-band EQ on firmware that has it, and experimental .up OTA flashing.",
    },
  },
  {
    id: "pro3-se-bluetrum",
    name: "Bluetrum Replicas (Pro 3 SE · V5.5 · V4.2)",
    category: "pro",
    chipset: "bluetrum",
    chipLabel: "Bluetrum BT892x/BT893x · SPP",
    chipIcon: "./chips/bluetrum.svg",
    image: "./buds/airpods-pro-3.png",
    iconSvg: "./buds/airpods-pro.svg",
    status: "beta",
    capabilities: {
      popup: false,
      serial: false,
      eq10Band: true,
      empMultipoint: false,
      ancControls: true,
      stemRemap: false,
      fota: true,
      findMe: false,
      liveTranslationNote:
        "Bluetrum SPP support (verified on Pro 3 SE, also connects to other Bluetrum BT892x/BT893x replicas such as Pro 2 V4.2 / Pro 3 V5.5): live TWS-synced 10/12-band parametric EQ, RAM-only ANC/Transparency & FF/FB trims, SCO call mic/AEC tuning, and dual-bud .fot OTA flashing. Bluetrum SPP does not report the AirPods model shell.",
    },
  },
  {
    id: "pro2-v53-tb",
    name: "AirPods Pro 2 V5.3 TB",
    category: "pro",
    chipset: "airoha-yfy",
    chipLabel: "Airoha AB1571AM · YFY",
    chipIcon: "./chips/flycc.png",
    image: "./buds/airpods-pro-2.png",
    iconSvg: "./buds/airpods-pro.svg",
    yfyProject: "S705",
    status: "supported",
    capabilities: {
      popup: true,
      serial: true,
      eq10Band: true,
      empMultipoint: true,
      ancControls: true,
      stemRemap: true,
      fota: true,
      findMe: true,
      liveTranslationNote:
        "Shares the exact FlyCC YFY 0x2100 settings, stem remapper, EMP multipoint, and 10-band RACE PEQ stack.",
    },
  },
  {
    id: "pro2-v54-huilian",
    name: "AirPods Pro 2 V5.4 / V5.3 Huilian",
    category: "pro",
    chipset: "huilian",
    chipLabel: "Huilian 277 / 377 · StarFun SPP",
    chipIcon: "./chips/starfun.png",
    image: "./buds/airpods-pro-2.png",
    iconSvg: "./buds/airpods-pro.svg",
    status: "supported",
    capabilities: {
      popup: true,
      serial: true,
      eq10Band: true,
      empMultipoint: false,
      ancControls: true,
      stemRemap: true,
      fota: true,
      findMe: false,
      liveTranslationNote:
        "Full StarFun 0xC0 parity: ANC, Spatial Audio, 3×3 Hearing Assistance, popup toggle, rename, gestures, SLEQ flash 10-band EQ on firmware that has it, and experimental .up OTA flashing.",
    },
  },
  {
    id: "pro2-v52-tb",
    name: "AirPods Pro 2 V5.2 TB",
    category: "pro",
    chipset: "airoha-yfy",
    chipLabel: "Airoha AB1562AE · YFY",
    chipIcon: "./chips/flycc.png",
    image: "./buds/airpods-pro-2.png",
    iconSvg: "./buds/airpods-pro.svg",
    yfyProject: "S505",
    status: "supported",
    capabilities: {
      popup: true,
      serial: true,
      eq10Band: true,
      empMultipoint: true,
      ancControls: true,
      stemRemap: true,
      fota: true,
      findMe: true,
      liveTranslationNote:
        "Full FlyCC parity: YFY 0x2100 toggles, EMP multipoint, stem remapper, 10-band EQ, and AB1562AE dual-bud FOTA over RACE.",
    },
  },
  {
    id: "pro2-v53-hr",
    name: "AirPods Pro 2 V5.3 / V5.2 HR",
    category: "pro",
    chipset: "airoha-hr",
    chipLabel: "Airoha AB1562AE · BullSuper SPP",
    chipIcon: "./chips/bullsuper.png",
    image: "./buds/airpods-pro-2.png",
    iconSvg: "./buds/airpods-pro.svg",
    status: "supported",
    capabilities: {
      popup: true,
      serial: true,
      eq10Band: false,
      empMultipoint: false,
      ancControls: true,
      stemRemap: true,
      fota: true,
      findMe: false,
      liveTranslationNote:
        "Full BullSuper parity: ANC & Transparency strength, built-in EQ presets, stem remapper + 4-mode ANC cycle, per-bud press sensitivity, Game Mode, Voice Wake, iOS popup, Head Gestures, Case/L/R serials, and dual-bud L+R Airoha RACE FOTA with identity backup/restore.",
    },
  },
  {
    id: "airpods4-v3-tb",
    name: "AirPods 4 V3 / V2 TB",
    category: "standard",
    chipset: "airoha-yfy",
    chipLabel: "Airoha AB1571AM / 1562E · YFY",
    chipIcon: "./chips/flycc.png",
    image: "./buds/airpods-4.png",
    iconSvg: "./buds/airpods.svg",
    yfyProject: "S605",
    status: "supported",
    capabilities: {
      popup: true,
      serial: true,
      eq10Band: true,
      empMultipoint: true,
      ancControls: true,
      stemRemap: true,
      fota: true,
      findMe: true,
      liveTranslationNote:
        "Full FlyCC YFY settings, ANC (V3 TB), EMP multipoint, stem remapper, 10-band parametric EQ, and AB1571AM / AB1562E dual-bud FOTA.",
    },
  },
  {
    id: "airpods4-v2-huilian",
    name: "AirPods 4 V2 / Gen 5.1 Huilian",
    category: "standard",
    chipset: "huilian",
    chipLabel: "Huilian 277 / 377 · StarFun SPP",
    chipIcon: "./chips/starfun.png",
    image: "./buds/airpods-4.png",
    iconSvg: "./buds/airpods.svg",
    status: "supported",
    capabilities: {
      popup: true,
      serial: true,
      eq10Band: true,
      empMultipoint: false,
      ancControls: true,
      stemRemap: true,
      fota: true,
      findMe: false,
      liveTranslationNote:
        "Full StarFun Huilian parity: popup, rename, gestures, SLEQ flash custom EQ on firmware that has it, and experimental .up OTA flashing.",
    },
  },
  {
    id: "airpods3-v1e-tb",
    name: "AirPods 3 V1E TB",
    category: "standard",
    chipset: "airoha-yfy",
    chipLabel: "Airoha AB1562E · YFY",
    chipIcon: "./chips/flycc.png",
    image: "./buds/airpods-4.png",
    iconSvg: "./buds/airpods.svg",
    yfyProject: "S45",
    status: "supported",
    capabilities: {
      popup: true,
      serial: true,
      eq10Band: true,
      empMultipoint: true,
      ancControls: false,
      stemRemap: true,
      fota: true,
      findMe: true,
      liveTranslationNote:
        "Full FlyCC YFY settings, EMP multipoint, stem remapper, 10-band EQ, official FlyCC OTA, and AB1562E dual-bud Chime & Identity Pack FOTA.",
    },
  },
  {
    id: "airpods2-v3e-tb",
    name: "AirPods 2 V3E TB",
    category: "standard",
    chipset: "airoha-yfy",
    chipLabel: "Airoha AB1562E · YFY",
    chipIcon: "./chips/flycc.png",
    image: "./buds/airpods-4.png",
    iconSvg: "./buds/airpods.svg",
    yfyProject: "S235",
    status: "supported",
    capabilities: {
      popup: true,
      serial: true,
      eq10Band: true,
      empMultipoint: true,
      ancControls: false,
      stemRemap: true,
      fota: true,
      findMe: true,
      liveTranslationNote:
        "Full FlyCC YFY settings, EMP multipoint, tap remapper, 10-band EQ, official FlyCC OTA, and AB1562E dual-bud Chime & Identity Pack FOTA.",
    },
  },
  {
    id: "max-v3-tb",
    name: "AirPods Max V3 / V2 TB",
    category: "max",
    chipset: "airoha-yfy",
    chipLabel: "Airoha AB1562AE / 1561M · YFY",
    chipIcon: "./chips/flycc.png",
    image: "./buds/airpods-max.svg",
    iconSvg: "./buds/airpods-max.svg",
    status: "supported",
    capabilities: {
      popup: false,
      serial: true,
      eq10Band: true,
      empMultipoint: true,
      ancControls: true,
      stemRemap: false,
      fota: true,
      findMe: false,
      liveTranslationNote:
        "Full FlyCC YFY AirPods Max support: ANC, Digital Crown direction (setting 24), ANC button cycle (setting 25), Headset Style (setting 27), EMP multipoint, 10-band EQ, and single-unit Airoha FOTA.",
    },
  },
];

export interface ChimePreview {
  label: string;
  url: string;
}

export interface ActivePartitionFingerprint {
  /** Internal SPI flash offset (matches FOTA TLV 0x0012 mover destination address). */
  addr: number;
  /** Exact uncompressed partition length in bytes (matches FOTA TLV 0x0012 mover length). */
  length: number;
  /** Lowercase SHA-256 hex digest of the unpacked active partition (matches FOTA TLV 0x0014). */
  sha256: string;
}

export interface ActivePartitionMap {
  /** CM4 application partition (FOTA mover[1], 0x001CA000). */
  cm4: ActivePartitionFingerprint;
  /** ROFS chimes & voice prompts partition (FOTA mover[3], 0x0046F000). */
  rofs: ActivePartitionFingerprint;
}

/**
 * Things a reader should know before choosing a catalog build, kept out of the free-text
 * `notes` so the UI can show them prominently and in both languages:
 *   - `icloudBetaUnconfirmed`: AB156x-family iCloud Connect beta. Not confirmed on
 *     hardware; a sibling build for H25 is pulled pending verification. The
 *     headset problem reported after it was later traced to the case-state reset that
 *     follows every Max flash (fixed by the Smart Case step); it stays unavailable until
 *     re-tested on an H25 with that step.
 *   - `emulationOnly`: verified in an emulator, not on real earbuds.
 *   - `arcadeLoudChimes`: built before the chime padding fix; no lead-in, about 7 dB louder.
 *   - `patchedFallback`: the popup-only build without the pairing module.
 *   - `chimesAndNameOnly`, `chimesOnly`, `nameFixOnly`: packs that carry the ULTRA tag but
 *     hold only what the name says. None of them includes iCloud Connect; readers took
 *     "ULTRA" to mean the full build.
 *   - `previousRelease`: an earlier release of the recommended build, kept so a user can
 *     go back to it.
 *   - `testerBuild`, `testerBuildMax`: nobody has run this build on real hardware yet. It is
 *     offered to find testers (owner decision, 2026-12-22), see `CommunityFirmwareEntry.tester`.
 *   - `testerBuildOne`: one owner runs this tester build on real earbuds. The release notes say
 *     what they found.
 *   - `testerBuildMaxFew`: a Max tester build that only a few real headsets run, and that does what it is for.
 *   - `testerRoughStart`: a tester build that three real pairs run, and that misbehaved right after
 *     the update until the buds had been reset.
 */
export type FirmwareAdvisory =
  | "icloudBetaUnconfirmed"
  | "emulationOnly"
  | "arcadeLoudChimes"
  | "patchedFallback"
  | "chimesAndNameOnly"
  | "chimesOnly"
  | "nameFixOnly"
  | "previousRelease"
  | "testerBuild"
  | "testerBuildOne"
  | "testerBuildMax"
  | "testerBuildMaxFew"
  | "testerRoughStart";

/** Advisories that describe a role rather than a risk are shown in a neutral tone. */
export const INFO_FIRMWARE_ADVISORIES: ReadonlySet<FirmwareAdvisory> = new Set([
  "patchedFallback",
  "chimesAndNameOnly",
  "chimesOnly",
  "nameFixOnly",
  "previousRelease",
]);

export interface CommunityFirmwareEntry {
  id: string;
  modelId: string;
  /** Optional explicit FlyCC project override when one model card covers multiple projects (e.g. H25/H230/H20, S605/S62/S65). */
  targetProject?: string;
  /** Exact BullSuper `deviceType` profile lock for HR community patches (first 5 segments of `VER=`, e.g. `A5G_BY_G23_M03_EQ2`). */
  hrDeviceType?: string;
  /** Exact Huilian `product_mode` lock (`C0 04` / `FIRM` string table, e.g. `"H2S Ultra"`, `"H2SPro"`, `"A10"`, `"A8"`, `"A6 Pro"`). */
  huilianProductMode?: string;
  version: string;
  chip: string;
  channel: "official" | "community-mod";
  recommended?: boolean;
  /** True for newly ported community firmware builds awaiting broader real-hardware field confirmation. */
  experimental?: boolean;
  /**
   * A build nobody has confirmed on real hardware, offered to find testers. It needs its own
   * confirmation before flashing, and it only goes on a device that already runs one of
   * these base versions, so nothing but the listed change is new on it. Written the way the
   * device reports it, which can differ from the file name (see `shownVersionAfterUpdate`).
   * The first one is the version the file was made from; see `testerVersionChange` for the others.
   */
  tester?: { fromVersions: readonly string[] };
  /**
   * The id of the test build that replaced this one. It is no longer listed, but earbuds that run
   * it are still recognised and told about the newer one.
   */
  supersededBy?: string;
  /** Shown as a visible line on the catalog row and before flashing, in both languages. */
  advisories?: FirmwareAdvisory[];
  notes: string;
  /** FOTA header SHA-256 (for dual-LR entries, Left bud header SHA-256). */
  sha256?: string;
  /** Right bud FOTA header SHA-256 for dual-LR AB1562/AB1563 builds. */
  rightSha256?: string;
  /** Active on-bud flash partition SHA-256 fingerprints verified via RACE 0x0431. */
  activePartitions?: ActivePartitionMap;
  bundledUrl?: string;
  /** Paired Left + Right FOTA binaries for dual-LR AB1562/AB1563 builds. */
  bundledLeftUrl?: string;
  bundledRightUrl?: string;
  officialUrl?: string;
  chimePreviews?: ChimePreview[];
  features: string[];
  /** Grouped "What's new" list shown under the card. */
  releaseNotes?: { title: string; items: string[] }[];
}

/**
 * Builds that ship in `public/firmware/` but are not offered anywhere in the app.
 *
 * The AirPods 4 V2 TB (S62 and S65) iCloud Connect betas await a hardware confirmation:
 * nobody has run them on real earbuds yet. Until the fix to the chip check they could not be
 * flashed at all, because no S62 or S65 package passed it. They stay unavailable now that
 * the official and chime packages for those two projects can be flashed. To list one again
 * after it has been confirmed on hardware, move its entry back into `COMMUNITY_FIRMWARES`.
 *
 * The flash card refuses a local file whose header SHA-256 is listed here (see
 * `isWithheldFirmwareSha`), so keeping the files on disk does not make them flashable.
 */
export const WITHHELD_FIRMWARES: CommunityFirmwareEntry[] = [
  {
    id: "s62-62.15-icloud-beta",
    modelId: "airpods4-v3-tb",
    targetProject: "S62",
    version: "V31.6.62.15.ULTRA_ICLOUD (AirPods 4 V2 TB AB1563E · iCloud Connect + Chimes)",
    chip: "AB1563E",
    channel: "community-mod",
    experimental: true,
    advisories: ["icloudBetaUnconfirmed"],
    notes:
      "Experimental Beta: adds real Apple iCloud Connect (Xtensa LX6 MagicPairing CID 0x0030, Flash L2CAP InfoReq/InfoRsp wrapper, RFC 5297 AES-SIV, dual-bud AWS-MCE key sync, and BLE RPA rotation) plus 10 padded 48 kHz AirPods chimes and \"AirPods\" default name fix on AirPods 4 V2 TB (S62 / AB1563E). Host & static verified; flash at your own discretion or use the zero-code-edit Chimes Pack below.",
    sha256: "f4490e67494b610fef4c6704f8671edc2d05f5e3553bab62d54e2eaf194f6a88",
    rightSha256: "6d2c6ee4bdbcf97542406b3c10953f2617da2429214403cb9cc8b3d874a8fc10",
    bundledLeftUrl: "./firmware/S62_V31.6.62.15_icloud_beta_L_fota.bin?v=f4490e67",
    bundledRightUrl: "./firmware/S62_V31.6.62.15_icloud_beta_R_fota.bin?v=6d2c6ee4",
    features: [
      "Apple iCloud Connect (Xtensa MagicPairing Beta)",
      "AirPods 4 V2 TB (S62 / AB1563E) dual L+R",
      "Dual-bud AWS-MCE key sync",
      "10 padded 48 kHz AirPods chimes",
      "Default name fixed (AirPods)",
    ],
  },
  {
    id: "s65-65.6-icloud-beta",
    modelId: "airpods4-v3-tb",
    targetProject: "S65",
    version: "V31.6.65.6.ULTRA_ICLOUD (AirPods 4 V2 TB AB1562E · iCloud Connect + Chimes)",
    chip: "AB1562E",
    channel: "community-mod",
    experimental: true,
    advisories: ["icloudBetaUnconfirmed"],
    notes:
      "Experimental Beta: adds real Apple iCloud Connect (Xtensa LX6 MagicPairing CID 0x0030, Flash L2CAP InfoReq/InfoRsp wrapper, RFC 5297 AES-SIV, dual-bud AWS-MCE key sync, and BLE RPA rotation) plus 10 padded 48 kHz AirPods chimes and \"AirPods\" default name fix on AirPods 4 V2 TB (S65 / AB1562E). Host & static verified; flash at your own discretion or use the zero-code-edit Chimes Pack below.",
    sha256: "93389634ef34ba950d3e76d2fb01366a6404c0851ea552f707d1c1697bd1b8b4",
    rightSha256: "3bd6bce5eddcb6494722b7fadd6fdedf0e4d78af27cede6b9d5538d6fd2e3850",
    bundledLeftUrl: "./firmware/S65_V31.6.65.6_icloud_beta_L_fota.bin?v=93389634",
    bundledRightUrl: "./firmware/S65_V31.6.65.6_icloud_beta_R_fota.bin?v=3bd6bce5",
    features: [
      "Apple iCloud Connect (Xtensa MagicPairing Beta)",
      "AirPods 4 V2 TB (S65 / AB1562E) dual L+R",
      "Dual-bud AWS-MCE key sync",
      "10 padded 48 kHz AirPods chimes",
      "Default name fixed (AirPods)",
    ],
  },
];

const WITHHELD_FIRMWARE_SHAS: ReadonlySet<string> = new Set(
  WITHHELD_FIRMWARES.flatMap((f) => [f.sha256, f.rightSha256])
    .filter((sha): sha is string => Boolean(sha))
    .map((sha) => sha.toLowerCase()),
);

/** True when a package's header SHA-256 belongs to a build that is deliberately not offered. */
export function isWithheldFirmwareSha(sha256: string | null | undefined): boolean {
  return Boolean(sha256 && WITHHELD_FIRMWARE_SHAS.has(sha256.toLowerCase()));
}

/**
 * The ULTRA v1.7.0 package for Pro 2 V5.3 TB (S705). Shares the same v1.7.0 MagicPairing
 * module and sound partition as Pro 3 V7 TB (S865), built natively on stock V310.1.705.59.
 */
export const S705_ULTRA_V170_BUILD = {
  /** File in `public/firmware/`. */
  file: "V310.1.705.59_ultra_v1.7.0_fota.bin",
  /** SHA-256 of the whole file. */
  fileSha256: "24dcbdd8f5d242f9708578276eb83927bc08bdd95dac3a97c091a7431d4b79c7",
  /** FOTA header SHA-256, what Studio shows and checks before flashing. */
  headerSha256: "b2d50976374b9a7a2c861a5e8c33248d39b90361c1720d16d9031869be91d6d3",
  /** Active CM4 partition SHA-256 (FOTA mover[1]). */
  cm4Sha256: "1790124e0f7a525acaef616b731d8b06d785f1ecfe1e5bea02f8592f60d9916f",
  /** Active ROFS (sounds) partition SHA-256 (FOTA mover[3]). */
  rofsSha256: "b35fefee1f0e331f6d7f15c7e66da4100707d0816d1f22da52c1f0067d41dd7a",
} as const;

/**
 * The ULTRA v1.7.0 package for Pro 3 V7 TB (S865). Swapping in a rebuilt package is this
 * block plus the file in `public/firmware/`: the catalog entry and its tests read from here.
 * An earlier internal build reported the same version string, so the build is identified by
 * these hashes, never by the version alone.
 */
export const S865_ULTRA_V170_BUILD = {
  /** File in `public/firmware/`. */
  file: "V310.1.865.10_ultra_v1.7.0_fota.bin",
  /** SHA-256 of the whole file. */
  fileSha256: "a850748433a7964193827d4a6d7c744f2268cc19f2bb91d478219970c91ad252",
  /** FOTA header SHA-256, what Studio shows and checks before flashing. */
  headerSha256: "9b81948cbf49e714e39f4ad6e132ba8c2daea3c74d51551ef0ec817f31b7f75c",
  /** Active CM4 partition SHA-256 (FOTA mover[1]). */
  cm4Sha256: "6268a8a6feef894b65d07bf1fe287d20956281b11dcb17fe55d647a66e9a632c",
  /** Active ROFS (sounds) partition SHA-256 (FOTA mover[3]). */
  rofsSha256: "b35fefee1f0e331f6d7f15c7e66da4100707d0816d1f22da52c1f0067d41dd7a",
} as const;

/**
 * The first test build of ULTRA v1.8.0 for Pro 3 V7 TB (S865), offered under "testers wanted".
 * Made from v1.7.0: same sounds and DSP, only the CM4 code and the version text differ. The
 * earbuds report `V310.1.865.10.ULTRA.v1.8T1`. Never run on real earbuds when it was added.
 */
export const S865_ULTRA_V180_TEST1_BUILD = {
  file: "V310.1.865.10_ultra_v1.8.0_TEST1_fota.bin",
  fileSha256: "0f8a1a067f21837c1894e274e8042b2ee6ea7ee741f62a8161452a7cacbdab1e",
  headerSha256: "788f82d29a00b65fb585c2f7f0fade5b8bc1e2a96d990b59c88fbc7d5173b926",
  cm4Sha256: "4b7435ad9a4f23ed6ad99558abab7e7c760a27cf7e719d5c36b683ca68f9c497",
  rofsSha256: S865_ULTRA_V170_BUILD.rofsSha256,
} as const;

/**
 * The first test build after ULTRA v1.7.0 for Pro 2 V5.3 TB (S705), offered under "testers
 * wanted". Made from v1.7.0: same sounds, DSP and settings, only the CM4 code and the version text
 * differ. The earbuds report `V310.1.705.59.ULTRA.v1.7T1`. One owner runs it on a real pair (#74).
 */
export const S705_ULTRA_V17T1_BUILD = {
  file: "V310.1.705.59_ultra_v1.7T1_TEST1_fota.bin",
  fileSha256: "99b9ee520dd91dddb20c13e23a749301f3ed52140f89c02576408b2591cc0401",
  headerSha256: "024bcc9d01ffc6c06d8424b3b3bd31a81b1615c3190000b96c100240bc983a44",
  cm4Sha256: "05f242de1fc81ac692bca42954215d9f19513ecbd53e08ff7f73fd00e9fa0309",
  rofsSha256: S705_ULTRA_V170_BUILD.rofsSha256,
} as const;

/**
 * The first test build of ULTRA v1.8.0 for Pro 2 V5.3 TB (S705): `S705_ULTRA_V17T1_BUILD` plus the
 * Apple mode repair and the second handshake slot of `S865_ULTRA_V180_TEST1_BUILD`, from the same
 * source. Unlike there, a factory reset does not clear the iCloud pairing. The earbuds report
 * `V310.1.705.59.ULTRA.v1.8T1`. Never run on real earbuds when it was added.
 */
export const S705_ULTRA_V180_TEST1_BUILD = {
  file: "V310.1.705.59_ultra_v1.8T1_TEST1_fota.bin",
  fileSha256: "3e951c9f90fd67bbfb979ce2a703af465810bb57fb01206bc336e4df14f07672",
  headerSha256: "ffee981ea4ca5f32196e9d5ba049a6d7c116f67c3f16e52d0eafb731728b25c8",
  cm4Sha256: "d38d8ffdc1baf10c0bddba8b9f3cecb2fd559bd64335f48ad4c334aba77c8956",
  rofsSha256: S705_ULTRA_V170_BUILD.rofsSha256,
} as const;

/**
 * The second test build of ULTRA v1.8.0 for Pro 3 V7 TB (S865), in place of the first. Test 1 plus
 * the Conversation Awareness change of `S705_ULTRA_V17T1_BUILD`, which works on a real S705 (#74).
 * The earbuds report `V310.1.865.10.ULTRA.v1.8T2`. Never run on real earbuds when it was added.
 */
export const S865_ULTRA_V180_TEST2_BUILD = {
  file: "V310.1.865.10_ultra_v1.8T2_TEST2_fota.bin",
  fileSha256: "8dd7ae8608f6afe698a4d288f0f803a4c64fdafee684d1f0395924c2071344ae",
  headerSha256: "9272d64f6100280ea36b8e7a2388e3bac035fb641ab146a8cef4349a2fa475c1",
  cm4Sha256: "245e1f87d1e5513dd2f0e17e6fe200566ab687de2f6fb1ef9a1cf529d5cf0854",
  rofsSha256: S865_ULTRA_V170_BUILD.rofsSha256,
} as const;

/**
 * The second test build of ULTRA v1.8.0 for Pro 2 V5.3 TB (S705): the first plus two changes for
 * #76. An Apple host of device class "Audio/Video" (an Apple TV) sets the volume itself instead of
 * getting a fixed full level, and head movement goes to the iPhone every 40 ms instead of 100 ms.
 * For the log only, the earbuds also send vendor status `0D 40` with the host's vendor, product and
 * class. They report `V310.1.705.59.ULTRA.v1.8T2`. Never run on real earbuds when it was added.
 */
export const S705_ULTRA_V180_TEST2_BUILD = {
  file: "V310.1.705.59_ultra_v1.8T2_TEST2_fota.bin",
  fileSha256: "f3a2ef9cb8c5999912078bc4213d21566e004e6896046889015212b27130e65a",
  headerSha256: "a05d9d6027802330bb74b77ac5c634fedff375f10ebeab7cd889eb88f9c5ea90",
  cm4Sha256: "9d0ee333abd05d52a96d5f674174f1e0725d8df34ab9be0762f36efcf7764f5a",
  rofsSha256: S705_ULTRA_V170_BUILD.rofsSha256,
} as const;

/**
 * The third test build of ULTRA v1.8.0 for Pro 3 V7 TB (S865), in place of the second. Test 2 plus
 * the two changes of `S705_ULTRA_V180_TEST2_BUILD`, from the same source. The earbuds report
 * `V310.1.865.10.ULTRA.v1.8T3`. Never run on real earbuds when it was added.
 */
export const S865_ULTRA_V180_TEST3_BUILD = {
  file: "V310.1.865.10_ultra_v1.8T3_TEST3_fota.bin",
  fileSha256: "21169ec3b18ee9d1f9d3c429f8f0a249d868380436856acd30d4b5d38660a45c",
  headerSha256: "06051d7419b27533b9c6c20092104f5cce02073b36ede348df4c167ff714f89d",
  cm4Sha256: "e655eb3516f64d703c2258ec6f3b8a0c58f2681082a0aa84390d72c4f61d7407",
  rofsSha256: S865_ULTRA_V170_BUILD.rofsSha256,
} as const;

const v170Chime = (file: string) =>
  `./chimes/ultra-v170/${file}?v=${S865_ULTRA_V170_BUILD.rofsSha256.slice(0, 8)}`;

export const COMMUNITY_FIRMWARES: CommunityFirmwareEntry[] = [
  {
    id: "s705-705.59-ultra",
    modelId: "pro2-v53-tb",
    version: "V310.1.705.59.ULTRA.v1.7.0 (iCloud Connect + Popup + Quieter Chimes)",
    chip: "AB1571AM_Earbuds",
    channel: "community-mod",
    recommended: true,
    notes:
      "ULTRA v1.7.0 for Pro 2 V5.3 TB (S705): full feature parity with Pro 3 V7 TB ULTRA v1.7.0. Quieter chimes with natural-decay Connect, Disconnect and Transparency tails (no cutoffs), AirPods-style volume swipe ticks, stem swipes that no longer jump to about 75 % on an iPhone connected through iCloud, a working Forget This Device, pairing that can start on a Mac, and several smaller fixes. Stock Pro 2 V5.3 TB DSP and ANC calibration remain bit-identical to official 705.59. Flashing resets the earbuds' name and settings to defaults; pairing stays. v1.5.0 stays in the catalog if you want to go back.",
    sha256: S705_ULTRA_V170_BUILD.headerSha256,
    activePartitions: {
      cm4: {
        addr: 0x001ca000,
        length: 0x00195000,
        sha256: S705_ULTRA_V170_BUILD.cm4Sha256,
      },
      rofs: {
        addr: 0x0046f000,
        length: 0x00032000,
        sha256: S705_ULTRA_V170_BUILD.rofsSha256,
      },
    },
    bundledUrl: `./firmware/${S705_ULTRA_V170_BUILD.file}?v=${S705_ULTRA_V170_BUILD.headerSha256.slice(0, 8)}`,
    chimePreviews: [
      { label: "Connect", url: v170Chime("YFY_NT_Connect_or_InEar.mp3") },
      { label: "Disconnect", url: v170Chime("YFY_NT_Disconnected.mp3") },
      { label: "ANC On", url: v170Chime("YFY_NT_Noise_Anc_On.mp3") },
      { label: "ANC Off", url: v170Chime("YFY_NT_Noise_Anc_Off.mp3") },
      { label: "Transparency", url: v170Chime("YFY_NT_Noise_Trans.mp3") },
      { label: "Adaptive", url: v170Chime("YFY_NT_Noise_Adaptive.mp3") },
      { label: "Low Battery", url: v170Chime("YFY_NT_Low_Bat.mp3") },
      { label: "Find My", url: v170Chime("Doorbell.mp3") },
      { label: "Volume up", url: v170Chime("YFY_NT_Slide_up.mp3") },
      { label: "Volume down", url: v170Chime("YFY_NT_Slide_normal.mp3") },
      { label: "Volume max", url: v170Chime("YFY_NT_Slide_max.mp3") },
      { label: "Volume min", url: v170Chime("YFY_NT_Slide_min.mp3") },
    ],
    features: [
      "Apple iCloud Connect (MagicPairing)",
      "Pro 2 V5.3 TB (S705) native",
      "Quieter chimes & uncut tails",
      "AirPods-style volume swipe ticks",
      "Stem swipe volume fix for iCloud-connected iPhones",
      "Forget This Device works",
      "Pairing can start on a Mac",
      "Popup defaults ON",
    ],
    releaseNotes: [
      {
        title: "Sound",
        items: [
          "Connect, Disconnect and Transparency chimes now ring out naturally instead of being cut short.",
          "Quieter chimes that sound like the real AirPods ones: connect, disconnect, noise control, low battery, volume clicks, Find My and the other prompts (~9 dB quieter on average than v1.5.0).",
          "Volume swipe ticks that sound like real AirPods: swiping up and down now plays the same soft tick, with a slightly higher tick when the volume is already at max and a slightly lower one at min.",
          "Stock Pro 2 V5.3 TB DSP and ANC calibration remain 100% bit-identical to official 705.59.",
        ],
      },
      {
        title: "Volume",
        items: [
          "Stem swipes no longer jump to about 75 % on an iPhone that is connected through iCloud (paired on another of your Apple devices). A swipe now steps from the phone's current volume. The earbuds remember one such Apple device at a time, and the first swipe right after the earbuds restart can still jump until you change the volume on the phone.",
          "Intel Macs: when you connect the earbuds from the Mac's Bluetooth menu, the volume slider should now change the volume instead of acting like an on/off switch. If the earbuds reconnect on their own, connect them again from the Mac. Not confirmed: nobody has tested this on a real Intel Mac yet, and part of the problem may be on the Mac's side. Apple TV is not covered.",
          "Volume on Apple Silicon Macs, Android, Windows and normally paired iPhones works as before.",
        ],
      },
      {
        title: "Pairing & Identity",
        items: [
          "Forget This Device now gives the earbuds a fresh identity, so you can set them up again cleanly. Do it with both earbuds out of the case.",
          "iCloud pairing that starts on a Mac now completes when the Mac sends the pairing data in separate steps.",
          "After you re-pair with the case button, the earbuds use the new pairing key instead of an old cached one.",
          "Earbuds whose iPhone About page showed \"unknown\" for model and serial can now report them, on units that still have both stored and have Apple mode on (Identity → iPhone identity check shows both). Not confirmed: this has not been tested on an affected pair yet.",
          "Live Translation works on a Pro 2 V5.3 TB once Apple mode is on, confirmed by an owner. If your iPhone shows \"unknown\", run Identity → iPhone identity check: it can switch Apple mode on without flashing.",
          "Stock AACP capability packet kept intact (0x24 & 0x25 enabled, standard HFP/SCO mic transport preserved for Live Translation), popup unlocked and defaults ON, and default name fixed to \"AirPods Pro\".",
        ],
      },
      {
        title: "Other fixes",
        items: [
          "Fixed a memory leak that built up while one earbud was in the case or out of range.",
          "Two leftover factory test commands that pointed at replaced code are now safely disabled.",
        ],
      },
      {
        title: "Install",
        items: [
          "Installs on both buds in one go with SHA-256 checks on each bud, then commits and reboots into V310.1.705.59.ULTRA.v1.7.0.",
          "Flashing resets the earbuds' name and settings to defaults. Pairing and iCloud keys stay. Rename the earbuds afterwards if you want.",
          "You can go back to v1.5.0 from this catalog at any time; the same name and settings reset applies.",
          "Targets S705 (AirPods Pro 2 V5.3 TB) only — Studio blocks flashing onto Pro 3 V7 TB (S865) and vice versa.",
        ],
      },
    ],
  },
  {
    id: "s705-705.59-ultra-v180t2-tester",
    modelId: "pro2-v53-tb",
    version: "V310.1.705.59.ULTRA.v1.8T2 (ULTRA v1.8.0 · Test 2)",
    chip: "AB1571AM_Earbuds",
    channel: "community-mod",
    experimental: true,
    tester: { fromVersions: ["310.1.705.59"] },
    advisories: ["testerBuild"],
    notes:
      "Test build of the next ULTRA: v1.8.0 Test 1, which runs on one real pair, plus two changes. An Apple TV should now control the volume instead of playing everything at full level, and the iPhone gets head movement more often, so nodding to accept a call should work better. Sounds and noise cancelling are the same. Flashing resets the earbuds' name and settings to defaults; pairing stays. To go back, flash v1.8.0 Test 1, ULTRA v1.7.0 or the official firmware.",
    sha256: S705_ULTRA_V180_TEST2_BUILD.headerSha256,
    activePartitions: {
      cm4: {
        addr: 0x001ca000,
        length: 0x00195000,
        sha256: S705_ULTRA_V180_TEST2_BUILD.cm4Sha256,
      },
      rofs: {
        addr: 0x0046f000,
        length: 0x00032000,
        sha256: S705_ULTRA_V180_TEST2_BUILD.rofsSha256,
      },
    },
    bundledUrl: `./firmware/${S705_ULTRA_V180_TEST2_BUILD.file}?v=${S705_ULTRA_V180_TEST2_BUILD.headerSha256.slice(0, 8)}`,
    chimePreviews: [
      { label: "Connect", url: v170Chime("YFY_NT_Connect_or_InEar.mp3") },
      { label: "Disconnect", url: v170Chime("YFY_NT_Disconnected.mp3") },
      { label: "ANC On", url: v170Chime("YFY_NT_Noise_Anc_On.mp3") },
      { label: "ANC Off", url: v170Chime("YFY_NT_Noise_Anc_Off.mp3") },
      { label: "Transparency", url: v170Chime("YFY_NT_Noise_Trans.mp3") },
      { label: "Adaptive", url: v170Chime("YFY_NT_Noise_Adaptive.mp3") },
      { label: "Low Battery", url: v170Chime("YFY_NT_Low_Bat.mp3") },
      { label: "Find My", url: v170Chime("Doorbell.mp3") },
      { label: "Volume up", url: v170Chime("YFY_NT_Slide_up.mp3") },
      { label: "Volume down", url: v170Chime("YFY_NT_Slide_normal.mp3") },
      { label: "Volume max", url: v170Chime("YFY_NT_Slide_max.mp3") },
      { label: "Volume min", url: v170Chime("YFY_NT_Slide_min.mp3") },
    ],
    features: [
      "Everything in ULTRA v1.8.0 Test 1",
      "Volume control on an Apple TV",
      "Nodding should be recognised better",
    ],
    releaseNotes: [
      {
        title: "What is new",
        items: [
          "Apple TV: in Apple mode the earbuds play an iPhone or Apple TV at a fixed level and expect it to lower the sound itself. The Apple TV doesn't seem to do that, so everything plays at full volume. If it identifies itself as a TV device, the earbuds now follow its volume. This can only make them quieter, never louder. iPhone, iPad and Mac behave as before.",
          "Nodding: the iPhone recognises a nod from the head movement the earbuds send. They now send it 25 times a second instead of 10, but only while the iPhone asks for it.",
          "From Test 1: Apple mode switches itself on once if that is why the iPhone shows no model or serial number, an iPhone and a Mac can connect at the same moment, and Conversation Awareness stays in step between Studio and the iPhone.",
        ],
      },
      {
        title: "Not supported by these earbuds",
        items: [
          "Personalized Volume and Pause Media When Falling Asleep (the iPhone's switches turn themselves off again), the Ear Tip Fit Test and the Hearing Test. It is the same with the official firmware, so there is no need to report them.",
        ],
      },
      {
        title: "Please check",
        items: [
          "Both earbuds show ULTRA.v1.8T2 in Studio after the update.",
          "iPhone: is music as loud as before, and does the volume follow?",
          "Nodding: with Head Gestures on, how many of ten nods and ten shakes are recognised? Try it looking straight ahead and looking down.",
          "Apple TV, if you have one: connect the earbuds from the Apple TV's own Bluetooth menu, set the volume low first, then change it. Does it follow? If it sounds too quiet even at the top, tell us.",
          "With the Apple TV still playing, connect Studio, switch Conversation Awareness on and off and press Send your result. The log then shows how the Apple TV identifies itself.",
          "Recording: turn Conversation Awareness off and record a voice memo. Are the first seconds silent?",
          "Noise control, volume swipes and a short call work as before.",
        ],
      },
      {
        title: "Stop and go back if",
        items: [
          "an earbud restarts or doesn't start, anything plays louder than before, a switch flips by itself, or a device no longer connects.",
        ],
      },
    ],
  },
  {
    id: "s705-705.59-ultra-v180t1-tester",
    modelId: "pro2-v53-tb",
    version: "V310.1.705.59.ULTRA.v1.8T1 (ULTRA v1.8.0 · Test 1)",
    chip: "AB1571AM_Earbuds",
    channel: "community-mod",
    experimental: true,
    tester: { fromVersions: ["310.1.705.59"] },
    // First real pair: report of 2026-12-24, both earbuds, linked on #65.
    advisories: ["testerBuildOne"],
    notes:
      "Test build of the next ULTRA: v1.7 Test 1, which works on one real pair, plus two changes. Earbuds that show no model or serial number on the iPhone because Apple mode is off switch it on by themselves, and an iPhone and a Mac can connect at the same moment. Sounds, noise cancelling and volume are the same. Flashing resets the earbuds' name and settings to defaults; pairing stays. To go back, flash v1.7 Test 1, ULTRA v1.7.0 or the official firmware.",
    sha256: S705_ULTRA_V180_TEST1_BUILD.headerSha256,
    activePartitions: {
      cm4: {
        addr: 0x001ca000,
        length: 0x00195000,
        sha256: S705_ULTRA_V180_TEST1_BUILD.cm4Sha256,
      },
      rofs: {
        addr: 0x0046f000,
        length: 0x00032000,
        sha256: S705_ULTRA_V180_TEST1_BUILD.rofsSha256,
      },
    },
    bundledUrl: `./firmware/${S705_ULTRA_V180_TEST1_BUILD.file}?v=${S705_ULTRA_V180_TEST1_BUILD.headerSha256.slice(0, 8)}`,
    chimePreviews: [
      { label: "Connect", url: v170Chime("YFY_NT_Connect_or_InEar.mp3") },
      { label: "Disconnect", url: v170Chime("YFY_NT_Disconnected.mp3") },
      { label: "ANC On", url: v170Chime("YFY_NT_Noise_Anc_On.mp3") },
      { label: "ANC Off", url: v170Chime("YFY_NT_Noise_Anc_Off.mp3") },
      { label: "Transparency", url: v170Chime("YFY_NT_Noise_Trans.mp3") },
      { label: "Adaptive", url: v170Chime("YFY_NT_Noise_Adaptive.mp3") },
      { label: "Low Battery", url: v170Chime("YFY_NT_Low_Bat.mp3") },
      { label: "Find My", url: v170Chime("Doorbell.mp3") },
      { label: "Volume up", url: v170Chime("YFY_NT_Slide_up.mp3") },
      { label: "Volume down", url: v170Chime("YFY_NT_Slide_normal.mp3") },
      { label: "Volume max", url: v170Chime("YFY_NT_Slide_max.mp3") },
      { label: "Volume min", url: v170Chime("YFY_NT_Slide_min.mp3") },
    ],
    features: [
      "Everything in ULTRA v1.7 Test 1",
      "Apple mode repairs itself once",
      "iPhone and Mac can connect at the same time",
    ],
    releaseNotes: [
      {
        title: "What is new",
        items: [
          "Model and serial number on the iPhone: some earbuds have Apple mode switched off although their serial numbers are all stored. They now switch it on once, by themselves. If anything is missing or damaged nothing is changed, and if you switch Apple mode off later it stays off.",
          "Two Apple devices at once: when an iPhone and a Mac on the same iCloud account reach for the earbuds at the same moment, both can finish connecting. In v1.7.0 the second one pushed out the first.",
          "From v1.7 Test 1: Conversation Awareness stays in step between Studio and the iPhone. If the earbud controls are already open in the iPhone's Control Center, close and reopen them to see a change made in Studio.",
        ],
      },
      {
        title: "What one owner found",
        items: [
          "It runs on one real pair, on both earbuds, and a Conversation Awareness change made on the iPhone reached Studio.",
          "Not supported by these earbuds, with any firmware we know: Personalized Volume and Pause Media When Falling Asleep (the iPhone's switches turn themselves off again), the Ear Tip Fit Test and the Hearing Test. The iPhone may show them, but the earbuds don't answer.",
          "Nodding to accept a call rarely worked for that owner, shaking did. On an Apple TV the sound was always at full volume. Test 2 tries to improve both.",
        ],
      },
      {
        title: "Please check",
        items: [
          "Both earbuds show ULTRA.v1.8T1 in Studio after the update.",
          "The iPhone still connects, and shows model and serial number under Settings, Bluetooth, (i).",
          "With an iPhone and a Mac or iPad: open the case next to both a few times. Does either fail to connect?",
          "Conversation Awareness still follows on both sides.",
          "Music, noise control, volume swipes and a short call work as before.",
        ],
      },
      {
        title: "Stop and go back if",
        items: [
          "an earbud restarts or doesn't start, a switch flips by itself, or a device no longer connects.",
        ],
      },
    ],
  },
  {
    id: "s705-705.59-ultra-v17t1-tester",
    modelId: "pro2-v53-tb",
    version: "V310.1.705.59.ULTRA.v1.7T1 (ULTRA v1.7 · Test 1)",
    chip: "AB1571AM_Earbuds",
    channel: "community-mod",
    experimental: true,
    tester: { fromVersions: ["310.1.705.59"] },
    // kingwangeve, #74 (8040222349): both directions, each earbud alone, no regressions.
    advisories: ["testerBuildOne"],
    supersededBy: "s705-705.59-ultra-v180t1-tester",
    notes:
      "Test build of the next ULTRA, made from v1.7.0 above. One thing is new: when you switch Conversation Awareness in Studio, the earbuds tell the iPhone, and when you switch it on the iPhone, they tell Studio. Sounds, noise cancelling and volume are the same. Flashing resets the earbuds' name and settings to defaults; pairing stays. To go back, flash ULTRA v1.7.0 or the official firmware.",
    sha256: S705_ULTRA_V17T1_BUILD.headerSha256,
    activePartitions: {
      cm4: {
        addr: 0x001ca000,
        length: 0x00195000,
        sha256: S705_ULTRA_V17T1_BUILD.cm4Sha256,
      },
      rofs: {
        addr: 0x0046f000,
        length: 0x00032000,
        sha256: S705_ULTRA_V17T1_BUILD.rofsSha256,
      },
    },
    bundledUrl: `./firmware/${S705_ULTRA_V17T1_BUILD.file}?v=${S705_ULTRA_V17T1_BUILD.headerSha256.slice(0, 8)}`,
    chimePreviews: [
      { label: "Connect", url: v170Chime("YFY_NT_Connect_or_InEar.mp3") },
      { label: "Disconnect", url: v170Chime("YFY_NT_Disconnected.mp3") },
      { label: "ANC On", url: v170Chime("YFY_NT_Noise_Anc_On.mp3") },
      { label: "ANC Off", url: v170Chime("YFY_NT_Noise_Anc_Off.mp3") },
      { label: "Transparency", url: v170Chime("YFY_NT_Noise_Trans.mp3") },
      { label: "Adaptive", url: v170Chime("YFY_NT_Noise_Adaptive.mp3") },
      { label: "Low Battery", url: v170Chime("YFY_NT_Low_Bat.mp3") },
      { label: "Find My", url: v170Chime("Doorbell.mp3") },
      { label: "Volume up", url: v170Chime("YFY_NT_Slide_up.mp3") },
      { label: "Volume down", url: v170Chime("YFY_NT_Slide_normal.mp3") },
      { label: "Volume max", url: v170Chime("YFY_NT_Slide_max.mp3") },
      { label: "Volume min", url: v170Chime("YFY_NT_Slide_min.mp3") },
    ],
    features: [
      "Everything in ULTRA v1.7.0",
      "Conversation Awareness stays in step between Studio and the iPhone",
    ],
    releaseNotes: [
      {
        title: "What is new",
        items: [
          "Conversation Awareness has a switch in Studio and one on the iPhone. In v1.7.0 the earbuds tell neither side when the other one changes it, so one of them can show the wrong state until you reconnect. This build tells the other side right away.",
          "Works on one real pair: Studio follows the iPhone right away. The iPhone gets changes from Studio too, but if its earbud controls are already open in Control Center, the button only shows them after you close and reopen them.",
          "Known limits: a change made at the very moment the earbuds hand over from one to the other isn't reported to the iPhone, and two Apple devices that are connected at once don't hear about each other's changes.",
        ],
      },
      {
        title: "Please check",
        items: [
          "Both earbuds show ULTRA.v1.7T1 in Studio after the update.",
          "Switch Conversation Awareness in Studio, then open the earbud controls in the iPhone's Control Center. Does the button show the right state?",
          "Keep the Controls page open in Studio and switch it on the iPhone. Does Studio follow by itself?",
          "Put one earbud in the case, wait ten seconds and try both again. Then the same with the other earbud.",
          "Music, noise control, volume swipes and a short call work as before.",
        ],
      },
      {
        title: "Stop and go back to v1.7.0 if",
        items: [
          "an earbud restarts or doesn't start, the switch flips by itself, or the iPhone no longer connects.",
        ],
      },
    ],
  },
  {
    id: "s705-705.59-ultra-v150",
    modelId: "pro2-v53-tb",
    version: "V310.1.705.59.ULTRA.v1.5.0 (Previous release · Rollback)",
    chip: "AB1571AM_Earbuds",
    channel: "community-mod",
    advisories: ["previousRelease"],
    notes:
      "The previous ULTRA release for Pro 2 V5.3 TB (S705), kept so you can go back from v1.7.0. Built from official 705.59 with Apple iCloud Connect (MagicPairing CID 0x0030 with AES-SIV key ratcheting, L/R bud AWS key sync, and BLE RPA rotation), stock Pro 2 ANC/acoustic drivers untouched, 14 padded 48 kHz AirPods Pro chimes, directional up/down volume clicks, \"AirPods Pro\" default name, and popup default ON. Flashing resets the earbuds' name and settings to defaults; pairing stays.",
    sha256: "bfbd4a7ef6f36d8b154837185b111bd355b777373b8f8baeba1098e98ddf1c18",
    activePartitions: {
      cm4: {
        addr: 0x001ca000,
        length: 0x00195000,
        sha256:
          "9ee2c4efb55f0269c81ef31e15faa5b3a2e019127e40b119e9122167ab5e98da",
      },
      rofs: {
        addr: 0x0046f000,
        length: 0x00032000,
        sha256:
          "82edc4e29cdc5e13b5419d78c64dd20b17e2e1d3b62404ca112987db7ab5395e",
      },
    },
    bundledUrl: "./firmware/V310.1.705.59_ultra_fota.bin?v=bfbd4a7e",
    chimePreviews: [
      { label: "Connect", url: "./chimes/ultra/YFY_NT_Connect_or_InEar.mp3?v=82edc4e2" },
      { label: "Disconnect", url: "./chimes/ultra/YFY_NT_Disconnected.mp3?v=82edc4e2" },
      { label: "ANC On", url: "./chimes/ultra/YFY_NT_Noise_Anc_On.mp3?v=82edc4e2" },
      { label: "ANC Off", url: "./chimes/ultra/YFY_NT_Noise_Anc_Off.mp3?v=82edc4e2" },
      { label: "Transparency", url: "./chimes/ultra/YFY_NT_Noise_Trans.mp3?v=82edc4e2" },
      { label: "Adaptive", url: "./chimes/ultra/YFY_NT_Noise_Adaptive.mp3?v=82edc4e2" },
      { label: "Low Battery", url: "./chimes/ultra/YFY_NT_Low_Bat.mp3?v=82edc4e2" },
      { label: "Find My", url: "./chimes/ultra/Doorbell.mp3?v=82edc4e2" },
      { label: "Volume click", url: "./chimes/ultra/YFY_NT_Slide_normal.mp3?v=82edc4e2" },
      { label: "Volume max", url: "./chimes/ultra/YFY_NT_Slide_max.mp3?v=82edc4e2" },
      { label: "Volume min", url: "./chimes/ultra/YFY_NT_Slide_min.mp3?v=82edc4e2" },
    ],
    features: [
      "Apple iCloud Connect (MagicPairing)",
      "Pro 2 V5.3 TB (S705) native",
      "Padded zero-cutoff 48 kHz chimes",
      "Directional up/down volume clicks",
      "Default name fixed (AirPods Pro)",
      "Popup defaults ON",
    ],
    releaseNotes: [
      {
        title: "Apple iCloud Connect (MagicPairing)",
        items: [
          "Native Apple MagicPairing over L2CAP Fixed Channel CID 0x0030 with RFC 5297 AES-SIV, key ratcheting, and dynamic BR/EDR Link Key injection — pair once on iPhone and your Mac/iPad syncs via iCloud Keychain for seamless switching.",
          "Per-unit random MagicAccIRK & MagicAccEncKey generated locally via hardware TRNG, synced Left ↔ Right over AWS-MCE (so role handovers keep iCloud keys in sync), with BLE privacy-address (RPA) rotation.",
        ],
      },
      {
        title: "Sound",
        items: [
          "14 chimes upgraded to 48 kHz AirPods Pro tones (connect, disconnect, ANC on/off, Adaptive, Transparency, low battery, mic mute, error, Find My), with Airoha-safe leading DAC pre-roll, trailing DSP EOF padding, and smooth fade-outs so chimes never cut off early. The build lowers the non-slider chimes by 1.5 dB as one of its steps; that is not a measured difference from stock, and the finished chimes play at close to stock level (some slightly louder, some quieter).",
          "Directional stem volume clicks: +1 semitone when swiping up, -1 semitone when swiping down, with distinct max and min clicks.",
          "Stock Pro 2 V5.3 TB DSP and ANC calibration remain 100% bit-identical to official 705.59.",
        ],
      },
      {
        title: "iPhone & Identity",
        items: [
          "Stock AACP capability packet kept intact (0x24 & 0x25 enabled, standard HFP/SCO mic transport preserved for Live Translation).",
          "Default Bluetooth name fixed from \"cc ultimate\" to \"AirPods Pro\" across all 4 firmware locations, with explicit V310.1.705.59.ULTRA.v1.5.0 revision tag in both FOTA header and NVDM 0xFC06.",
          "Popup card unlocked unconditionally (0xFC04 gate bypassed so NVDM resets never lock popup off) and defaults ON while preserving the FlyCC/Studio toggle.",
        ],
      },
      {
        title: "Install",
        items: [
          "Targets S705 (AirPods Pro 2 V5.3 TB) only — Studio blocks flashing onto Pro 3 V7 TB (S865) and vice versa.",
          "Both buds are SHA-256 verified and reboot automatically into V310.1.705.59.ULTRA.v1.5.0.",
        ],
      },
    ],
  },
  {
    id: "s705-705.59-official",
    modelId: "pro2-v53-tb",
    version: "V310.1.705.59.CC (Official Stock)",
    chip: "AB1571AM_Earbuds",
    channel: "official",
    notes:
      "Untouched official FlyCC/CloudCC release for AirPods Pro 2 V5.3 TB (S705). Keep as a one-click stock revert.",
    sha256: "65fed16752268def939662fa419bb23eb45925d910f79778bae5c8b106a7613e",
    activePartitions: {
      cm4: {
        addr: 0x001ca000,
        length: 0x00195000,
        sha256:
          "540a8375b143df90c20f73570c557b97065af79c15a837b00eda770687cd1afe",
      },
      rofs: {
        addr: 0x0046f000,
        length: 0x00032000,
        sha256:
          "2f7b8123263d8531f03c0a3aacbcbbdd48a3230a76eca56a428954ee5777dde1",
      },
    },
    bundledUrl: "./firmware/V310.1.705.59_fota.bin",
    officialUrl:
      "http://twsfota.198509.xyz/tws_fota_bin/AB157x/S705/AB1571AM/V310.1.705.59_fota/V310.1.705.59_fota.bin",
    features: [
      "Untouched FlyCC S705 build",
      "One-click stock revert",
      "SHA-256 verified",
    ],
  },
  {
    id: "s865-865.10-ultra",
    modelId: "pro3-v7-tb",
    version: "V310.1.865.10.ULTRA.v1.7.0 (iCloud Connect + Popup + Quieter Chimes)",
    chip: "AB1571AM_Earbuds",
    channel: "community-mod",
    recommended: true,
    notes:
      `ULTRA v1.7.0 for Pro 3 V7 TB: quieter chimes and volume swipe ticks that sound like the real ones, stem swipes that no longer jump to about 75 % on an iPhone connected through iCloud, a working Forget This Device, pairing that can start on a Mac, and several smaller fixes. iCloud Connect, the popup and audio are the same as v1.5.0. Flashing resets the earbuds' name and settings to defaults; pairing stays. v1.5.0 stays in the catalog if you want to go back. An earlier internal test build reported the same version, so Studio identifies this one by its header SHA-256 (${S865_ULTRA_V170_BUILD.headerSha256.slice(0, 8)}…).`,
    sha256: S865_ULTRA_V170_BUILD.headerSha256,
    activePartitions: {
      cm4: {
        addr: 0x001ca000,
        length: 0x0019d000,
        sha256: S865_ULTRA_V170_BUILD.cm4Sha256,
      },
      rofs: {
        addr: 0x0046f000,
        length: 0x00032000,
        sha256: S865_ULTRA_V170_BUILD.rofsSha256,
      },
    },
    bundledUrl: `./firmware/${S865_ULTRA_V170_BUILD.file}?v=${S865_ULTRA_V170_BUILD.headerSha256.slice(0, 8)}`,
    chimePreviews: [
      { label: "Connect", url: v170Chime("YFY_NT_Connect_or_InEar.mp3") },
      { label: "Disconnect", url: v170Chime("YFY_NT_Disconnected.mp3") },
      { label: "ANC On", url: v170Chime("YFY_NT_Noise_Anc_On.mp3") },
      { label: "ANC Off", url: v170Chime("YFY_NT_Noise_Anc_Off.mp3") },
      { label: "Transparency", url: v170Chime("YFY_NT_Noise_Trans.mp3") },
      { label: "Adaptive", url: v170Chime("YFY_NT_Noise_Adaptive.mp3") },
      { label: "Low Battery", url: v170Chime("YFY_NT_Low_Bat.mp3") },
      { label: "Find My", url: v170Chime("Doorbell.mp3") },
      { label: "Volume up", url: v170Chime("YFY_NT_Slide_up.mp3") },
      { label: "Volume down", url: v170Chime("YFY_NT_Slide_normal.mp3") },
      { label: "Volume max", url: v170Chime("YFY_NT_Slide_max.mp3") },
      { label: "Volume min", url: v170Chime("YFY_NT_Slide_min.mp3") },
    ],
    features: [
      "Apple iCloud Connect (MagicPairing)",
      "Quieter chimes",
      "AirPods-style volume swipe ticks",
      "Stem swipe volume fix for iCloud-connected iPhones",
      "Forget This Device works",
      "Pairing can start on a Mac",
      "Popup restored & defaults ON",
      "Default name fixed (AirPods Pro)",
    ],
    releaseNotes: [
      {
        title: "Sound",
        items: [
          "Volume swipe ticks that sound like real AirPods: swiping up and down now plays the same soft tick, with a slightly higher tick when the volume is already at max and a slightly lower one at min.",
          "Quieter chimes that sound like the real AirPods ones: connect, disconnect, noise control, low battery, volume clicks, Find My and the other prompts. On average the eight main chimes measure about 9 dB quieter than in v1.5.0. Tested on real earbuds.",
          "Connect, Disconnect and Transparency chimes now ring out naturally instead of being cut short.",
          "The audio path (DSP) is identical to v1.5.0 and stock 865.10.",
        ],
      },
      {
        title: "Volume",
        items: [
          "Stem swipes no longer jump to about 75 % on an iPhone that is connected through iCloud (paired on another of your Apple devices). A swipe now steps from the phone's current volume. The earbuds remember one such Apple device at a time, and the first swipe right after the earbuds restart can still jump until you change the volume on the phone.",
          "Intel Macs: when you connect the earbuds from the Mac's Bluetooth menu, the volume slider should now change the volume instead of acting like an on/off switch. If the earbuds reconnect on their own, connect them again from the Mac. Not confirmed: nobody has tested this on a real Intel Mac yet, and part of the problem may be on the Mac's side. If you have an Intel Mac, please report how it behaves. Apple TV is not covered.",
          "Volume on Apple Silicon Macs, Android, Windows and normally paired iPhones works as before. With an iPhone and a Mac connected at the same time, the Mac behaves as it already does next to a normally paired iPhone.",
        ],
      },
      {
        title: "Pairing & Identity",
        items: [
          "Forget This Device now gives the earbuds a fresh identity, so you can set them up again cleanly. Do it with both earbuds out of the case.",
          "iCloud pairing that starts on a Mac now completes when the Mac sends the pairing data in separate steps.",
          "After you re-pair with the case button, the earbuds use the new pairing key instead of an old cached one.",
          "Earbuds whose iPhone About page showed \"unknown\" for model and serial can now report them, on units that still have both stored and have Apple mode on (Identity → iPhone identity check shows both). Not confirmed: this has not been tested on an affected pair yet.",
          "iCloud Connect, the popup and the \"AirPods Pro\" default name are the same as v1.5.0. About still shows the model and serial on units that showed them before.",
        ],
      },
      {
        title: "Other fixes",
        items: [
          "Fixed a memory leak that built up while one earbud was in the case or out of range.",
          "Two leftover factory test commands that pointed at replaced code are now safely disabled.",
        ],
      },
      {
        title: "Install",
        items: [
          "Installs on both buds in one go with SHA-256 checks on each bud, then commits and reboots into V310.1.865.10.ULTRA.v1.7.0.",
          "Flashing resets the earbuds' name and settings to defaults. Pairing and iCloud keys stay. Rename the earbuds afterwards if you want.",
          "You can go back to v1.5.0 from this catalog at any time; the same name and settings reset applies.",
          "Targets S865 (AirPods Pro 3 V7 TB) only. Flashing onto another model is blocked.",
        ],
      },
    ],
  },
  {
    id: "s865-865.10-ultra-v180t3-tester",
    modelId: "pro3-v7-tb",
    version: "V310.1.865.10.ULTRA.v1.8T3 (ULTRA v1.8.0 · Test 3)",
    chip: "AB1571AM_Earbuds",
    channel: "community-mod",
    experimental: true,
    tester: { fromVersions: ["310.1.865.10"] },
    advisories: ["testerBuild"],
    notes:
      "Test build of the next ULTRA, made from v1.7.0 above. Sounds and noise cancelling are the same. New: an Apple TV should control the volume instead of playing everything at full level, nodding to accept a call should work better, earbuds that show no model or serial number on the iPhone because Apple mode is off switch it on by themselves, an iPhone and a Mac can connect at the same moment, and Conversation Awareness stays in step between Studio and the iPhone. Flashing resets the earbuds' name and settings to defaults; pairing stays. It replaces Test 2. To go back, flash ULTRA v1.7.0 or the official firmware.",
    sha256: S865_ULTRA_V180_TEST3_BUILD.headerSha256,
    activePartitions: {
      cm4: {
        addr: 0x001ca000,
        length: 0x0019d000,
        sha256: S865_ULTRA_V180_TEST3_BUILD.cm4Sha256,
      },
      rofs: {
        addr: 0x0046f000,
        length: 0x00032000,
        sha256: S865_ULTRA_V180_TEST3_BUILD.rofsSha256,
      },
    },
    bundledUrl: `./firmware/${S865_ULTRA_V180_TEST3_BUILD.file}?v=${S865_ULTRA_V180_TEST3_BUILD.headerSha256.slice(0, 8)}`,
    chimePreviews: [
      { label: "Connect", url: v170Chime("YFY_NT_Connect_or_InEar.mp3") },
      { label: "Disconnect", url: v170Chime("YFY_NT_Disconnected.mp3") },
      { label: "ANC On", url: v170Chime("YFY_NT_Noise_Anc_On.mp3") },
      { label: "ANC Off", url: v170Chime("YFY_NT_Noise_Anc_Off.mp3") },
      { label: "Transparency", url: v170Chime("YFY_NT_Noise_Trans.mp3") },
      { label: "Adaptive", url: v170Chime("YFY_NT_Noise_Adaptive.mp3") },
      { label: "Low Battery", url: v170Chime("YFY_NT_Low_Bat.mp3") },
      { label: "Find My", url: v170Chime("Doorbell.mp3") },
      { label: "Volume up", url: v170Chime("YFY_NT_Slide_up.mp3") },
      { label: "Volume down", url: v170Chime("YFY_NT_Slide_normal.mp3") },
      { label: "Volume max", url: v170Chime("YFY_NT_Slide_max.mp3") },
      { label: "Volume min", url: v170Chime("YFY_NT_Slide_min.mp3") },
    ],
    features: [
      "Everything in ULTRA v1.7.0",
      "Apple mode repairs itself once",
      "iPhone and Mac can connect at the same time",
      "Conversation Awareness stays in step between Studio and the iPhone",
      "Volume control on an Apple TV",
      "Nodding should be recognised better",
    ],
    releaseNotes: [
      {
        title: "What is new",
        items: [
          "New in Test 3, Apple TV: in Apple mode the earbuds play an iPhone or Apple TV at a fixed level and expect it to lower the sound itself. The Apple TV doesn't seem to do that, so everything plays at full volume. If it identifies itself as a TV device, the earbuds now follow its volume. This can only make them quieter, never louder. iPhone, iPad and Mac behave as before.",
          "New in Test 3, nodding: the iPhone recognises a nod from the head movement the earbuds send. They now send it 25 times a second instead of 10, but only while the iPhone asks for it.",
          "From Test 2, Conversation Awareness: when you switch it in Studio, the earbuds tell the iPhone, and when you switch it on the iPhone, they tell Studio. The same change works on a real Pro 2 V5.3 TB. If the earbud controls are already open in the iPhone's Control Center, close and reopen them to see a change made in Studio.",
          "Model and serial number on the iPhone: some earbuds have Apple mode switched off although their serial numbers are all stored. They now switch it on once, by themselves. If anything is missing or damaged nothing is changed, and if you switch Apple mode off later it stays off.",
          "Two Apple devices at once: when an iPhone and a Mac on the same iCloud account reach for the earbuds at the same moment, both can finish connecting. In v1.7.0 the second one pushed out the first.",
          "The firmware's own full reset also clears the iCloud pairing now. Holding the button on the case does not start that reset, so it leaves the iCloud pairing alone, as before. To clear it, tap Forget This Device on the iPhone while the earbuds are connected and out of the case.",
        ],
      },
      {
        title: "Please check",
        items: [
          "Both earbuds show ULTRA.v1.8T3 in Studio after the update.",
          "The iPhone still connects, and shows model and serial number under Settings, Bluetooth, (i).",
          "iPhone: is music as loud as before, and does the volume follow?",
          "Nodding: with Head Gestures on, how many of ten nods and ten shakes are recognised? Try it looking straight ahead and looking down.",
          "Apple TV, if you have one: connect the earbuds from the Apple TV's own Bluetooth menu, set the volume low first, then change it. Does it follow? If it sounds too quiet even at the top, tell us.",
          "With the Apple TV still playing, connect Studio, switch Conversation Awareness on and off and press Send your result. The log then shows how the Apple TV identifies itself.",
          "Conversation Awareness still follows on both sides, and it lowers your music when you start talking.",
          "With an iPhone and a Mac or iPad: open the case next to both a few times. Does either fail to connect?",
          "Noise cancelling, transparency, volume swipes and a short call work as before, without new hiss.",
        ],
      },
      {
        title: "Stop and go back to v1.7.0 if",
        items: [
          "an earbud restarts or doesn't start, anything plays louder than before, a switch flips by itself, or a device no longer connects.",
        ],
      },
    ],
  },
  {
    id: "s865-865.10-ultra-v180t2-tester",
    modelId: "pro3-v7-tb",
    version: "V310.1.865.10.ULTRA.v1.8T2 (ULTRA v1.8.0 · Test 2)",
    chip: "AB1571AM_Earbuds",
    channel: "community-mod",
    experimental: true,
    tester: { fromVersions: ["310.1.865.10"] },
    advisories: ["testerBuild"],
    supersededBy: "s865-865.10-ultra-v180t3-tester",
    notes:
      "Test build of the next ULTRA, made from v1.7.0 above. Sounds, noise cancelling and volume are the same. New: earbuds that show no model or serial number on the iPhone because Apple mode is off switch it on by themselves, an iPhone and a Mac can connect at the same moment, and Conversation Awareness stays in step between Studio and the iPhone. Flashing resets the earbuds' name and settings to defaults; pairing stays. It replaces Test 1. To go back, flash ULTRA v1.7.0 or the official firmware.",
    sha256: S865_ULTRA_V180_TEST2_BUILD.headerSha256,
    activePartitions: {
      cm4: {
        addr: 0x001ca000,
        length: 0x0019d000,
        sha256: S865_ULTRA_V180_TEST2_BUILD.cm4Sha256,
      },
      rofs: {
        addr: 0x0046f000,
        length: 0x00032000,
        sha256: S865_ULTRA_V180_TEST2_BUILD.rofsSha256,
      },
    },
    bundledUrl: `./firmware/${S865_ULTRA_V180_TEST2_BUILD.file}?v=${S865_ULTRA_V180_TEST2_BUILD.headerSha256.slice(0, 8)}`,
    chimePreviews: [
      { label: "Connect", url: v170Chime("YFY_NT_Connect_or_InEar.mp3") },
      { label: "Disconnect", url: v170Chime("YFY_NT_Disconnected.mp3") },
      { label: "ANC On", url: v170Chime("YFY_NT_Noise_Anc_On.mp3") },
      { label: "ANC Off", url: v170Chime("YFY_NT_Noise_Anc_Off.mp3") },
      { label: "Transparency", url: v170Chime("YFY_NT_Noise_Trans.mp3") },
      { label: "Adaptive", url: v170Chime("YFY_NT_Noise_Adaptive.mp3") },
      { label: "Low Battery", url: v170Chime("YFY_NT_Low_Bat.mp3") },
      { label: "Find My", url: v170Chime("Doorbell.mp3") },
      { label: "Volume up", url: v170Chime("YFY_NT_Slide_up.mp3") },
      { label: "Volume down", url: v170Chime("YFY_NT_Slide_normal.mp3") },
      { label: "Volume max", url: v170Chime("YFY_NT_Slide_max.mp3") },
      { label: "Volume min", url: v170Chime("YFY_NT_Slide_min.mp3") },
    ],
    features: [
      "Everything in ULTRA v1.7.0",
      "Apple mode repairs itself once",
      "iPhone and Mac can connect at the same time",
      "Conversation Awareness stays in step between Studio and the iPhone",
    ],
    releaseNotes: [
      {
        title: "What is new",
        items: [
          "New in Test 2, Conversation Awareness: when you switch it in Studio, the earbuds tell the iPhone, and when you switch it on the iPhone, they tell Studio. The same change works on a real Pro 2 V5.3 TB. If the earbud controls are already open in the iPhone's Control Center, close and reopen them to see a change made in Studio.",
          "Model and serial number on the iPhone: some earbuds have Apple mode switched off although their serial numbers are all stored. They now switch it on once, by themselves. If anything is missing or damaged nothing is changed, and if you switch Apple mode off later it stays off.",
          "Two Apple devices at once: when an iPhone and a Mac on the same iCloud account reach for the earbuds at the same moment, both can finish connecting. In v1.7.0 the second one pushed out the first.",
          "The firmware's own full reset also clears the iCloud pairing now. Holding the button on the case does not start that reset, so it leaves the iCloud pairing alone, as before. To clear it, tap Forget This Device on the iPhone while the earbuds are connected and out of the case.",
        ],
      },
      {
        title: "Please check",
        items: [
          "Both earbuds show ULTRA.v1.8T2 in Studio after the update.",
          "The iPhone still connects, and shows model and serial number under Settings, Bluetooth, (i).",
          "Switch Conversation Awareness in Studio, then open the earbud controls in Control Center. Then switch it on the iPhone with Studio's Controls page open. Is it right on both sides?",
          "Music, volume swipes, noise cancelling, transparency and a short call work as before, without new hiss.",
          "With an iPhone and a Mac or iPad: open the case next to both a few times. Does either fail to connect?",
        ],
      },
      {
        title: "Stop and go back to v1.7.0 if",
        items: [
          "an earbud restarts or doesn't start, the switch flips by itself, or a device no longer connects.",
        ],
      },
    ],
  },
  {
    id: "s865-865.10-ultra-v180-tester",
    modelId: "pro3-v7-tb",
    version: "V310.1.865.10.ULTRA.v1.8T1 (ULTRA v1.8.0 · Test 1)",
    chip: "AB1571AM_Earbuds",
    channel: "community-mod",
    experimental: true,
    tester: { fromVersions: ["310.1.865.10"] },
    advisories: ["testerBuild"],
    supersededBy: "s865-865.10-ultra-v180t3-tester",
    notes:
      "Test build of the next ULTRA, made from v1.7.0 above. Sounds, noise cancelling and volume are the same. New: earbuds that show no model or serial number on the iPhone because Apple mode is off switch it on by themselves, and an iPhone and a Mac can connect at the same moment. Flashing resets the earbuds' name and settings to defaults; pairing stays. To go back, flash ULTRA v1.7.0 or the official firmware.",
    sha256: S865_ULTRA_V180_TEST1_BUILD.headerSha256,
    activePartitions: {
      cm4: {
        addr: 0x001ca000,
        length: 0x0019d000,
        sha256: S865_ULTRA_V180_TEST1_BUILD.cm4Sha256,
      },
      rofs: {
        addr: 0x0046f000,
        length: 0x00032000,
        sha256: S865_ULTRA_V180_TEST1_BUILD.rofsSha256,
      },
    },
    bundledUrl: `./firmware/${S865_ULTRA_V180_TEST1_BUILD.file}?v=${S865_ULTRA_V180_TEST1_BUILD.headerSha256.slice(0, 8)}`,
    chimePreviews: [
      { label: "Connect", url: v170Chime("YFY_NT_Connect_or_InEar.mp3") },
      { label: "Disconnect", url: v170Chime("YFY_NT_Disconnected.mp3") },
      { label: "ANC On", url: v170Chime("YFY_NT_Noise_Anc_On.mp3") },
      { label: "ANC Off", url: v170Chime("YFY_NT_Noise_Anc_Off.mp3") },
      { label: "Transparency", url: v170Chime("YFY_NT_Noise_Trans.mp3") },
      { label: "Adaptive", url: v170Chime("YFY_NT_Noise_Adaptive.mp3") },
      { label: "Low Battery", url: v170Chime("YFY_NT_Low_Bat.mp3") },
      { label: "Find My", url: v170Chime("Doorbell.mp3") },
      { label: "Volume up", url: v170Chime("YFY_NT_Slide_up.mp3") },
      { label: "Volume down", url: v170Chime("YFY_NT_Slide_normal.mp3") },
      { label: "Volume max", url: v170Chime("YFY_NT_Slide_max.mp3") },
      { label: "Volume min", url: v170Chime("YFY_NT_Slide_min.mp3") },
    ],
    features: [
      "Everything in ULTRA v1.7.0",
      "Apple mode repairs itself once",
      "iPhone and Mac can connect at the same time",
    ],
    releaseNotes: [
      {
        title: "What is new",
        items: [
          "Model and serial number on the iPhone: some earbuds have Apple mode switched off although their serial numbers are all stored. They now switch it on once, by themselves. If anything is missing or damaged nothing is changed, and if you switch Apple mode off later it stays off.",
          "Two Apple devices at once: when an iPhone and a Mac on the same iCloud account reach for the earbuds at the same moment, both can finish connecting. In v1.7.0 the second one pushed out the first.",
          "The firmware's own full reset also clears the iCloud pairing now. Holding the button on the case does not start that reset, so it leaves the iCloud pairing alone, as before. To clear it, tap Forget This Device on the iPhone while the earbuds are connected and out of the case.",
        ],
      },
      {
        title: "Please check",
        items: [
          "Both earbuds show ULTRA.v1.8T1 in Studio after the update.",
          "The iPhone still connects, and shows model and serial number under Settings, Bluetooth, (i).",
          "Music, volume swipes, noise cancelling, transparency and a short call work as before, without new hiss.",
          "With an iPhone and a Mac or iPad: open the case next to both a few times. Does either fail to connect?",
        ],
      },
    ],
  },
  {
    id: "s865-865.10-ultra-v150",
    modelId: "pro3-v7-tb",
    version: "V310.1.865.10.ULTRA.v1.5.0 (Previous release · Rollback)",
    chip: "AB1571AM_Earbuds",
    channel: "community-mod",
    advisories: ["previousRelease"],
    notes:
      "The previous ULTRA release, kept so you can go back from v1.7.0. Official 865.10 with Apple iCloud Connect (MagicPairing CID 0x0030 with AES-SIV key ratcheting, L/R bud AWS sync, and BLE RPA rotation), Live Translation verified working, popup restored (default ON), 14 padded zero-cutoff 48 kHz AirPods Pro chimes, directional up/down volume clicks, and the \"cc ultimate\" default name fixed to \"AirPods Pro\". Flashing resets the earbuds' name and settings to defaults; pairing stays.",
    sha256: "b3338c11501c75234e7951f665732349230c578405b9600715e8bd7d61bf7264",
    activePartitions: {
      cm4: {
        addr: 0x001ca000,
        length: 0x0019d000,
        sha256:
          "3b9599afaa52ee55b763e5a5cda70655aa6c5ebd516bb3c7a18e71ad71ac93f6",
      },
      rofs: {
        addr: 0x0046f000,
        length: 0x00032000,
        sha256:
          "82edc4e29cdc5e13b5419d78c64dd20b17e2e1d3b62404ca112987db7ab5395e",
      },
    },
    bundledUrl: "./firmware/V310.1.865.10_ultra_fota.bin?v=b3338c11",
    chimePreviews: [
      { label: "Connect", url: "./chimes/ultra/YFY_NT_Connect_or_InEar.mp3?v=82edc4e2" },
      { label: "Disconnect", url: "./chimes/ultra/YFY_NT_Disconnected.mp3?v=82edc4e2" },
      { label: "ANC On", url: "./chimes/ultra/YFY_NT_Noise_Anc_On.mp3?v=82edc4e2" },
      { label: "ANC Off", url: "./chimes/ultra/YFY_NT_Noise_Anc_Off.mp3?v=82edc4e2" },
      { label: "Transparency", url: "./chimes/ultra/YFY_NT_Noise_Trans.mp3?v=82edc4e2" },
      { label: "Adaptive", url: "./chimes/ultra/YFY_NT_Noise_Adaptive.mp3?v=82edc4e2" },
      { label: "Low Battery", url: "./chimes/ultra/YFY_NT_Low_Bat.mp3?v=82edc4e2" },
      { label: "Find My", url: "./chimes/ultra/Doorbell.mp3?v=82edc4e2" },
      { label: "Volume click", url: "./chimes/ultra/YFY_NT_Slide_normal.mp3?v=82edc4e2" },
      { label: "Volume max", url: "./chimes/ultra/YFY_NT_Slide_max.mp3?v=82edc4e2" },
      { label: "Volume min", url: "./chimes/ultra/YFY_NT_Slide_min.mp3?v=82edc4e2" },
    ],
    features: [
      "Previous ULTRA release",
      "Apple iCloud Connect (MagicPairing)",
      "Live Translation verified",
      "Padded zero-cutoff 48 kHz chimes",
      "Directional up/down volume clicks",
      "Popup restored & defaults ON",
      "Default name fixed (AirPods Pro)",
    ],
    releaseNotes: [
      {
        title: "Apple iCloud Connect (MagicPairing)",
        items: [
          "Native Apple MagicPairing over L2CAP Fixed Channel CID 0x0030 with RFC 5297 AES-SIV, key ratcheting, and dynamic BR/EDR Link Key injection — pair once on iPhone and your Mac/iPad syncs via iCloud Keychain for smooth automatic switching.",
          "Per-unit random MagicAccIRK & MagicAccEncKey generated locally via hardware TRNG, synced Left ↔ Right over AWS-MCE (so role handovers keep iCloud keys in sync), with BLE privacy-address (RPA) rotation.",
        ],
      },
      {
        title: "Sound",
        items: [
          "New chime set that sounds like real AirPods Pro: connect, disconnect, ANC on/off, Adaptive, Transparency, low battery, mic mute, error and Find My.",
          "Every chime re-encoded at 48 kHz / 64–80 kbps (stock is 32 kbps), with Airoha-safe leading DAC pre-roll, trailing DSP EOF padding, and smooth fade-outs so chimes never cut off early. The build lowers the non-slider chimes by 1.5 dB as one of its steps; that is not a measured difference from stock, and the finished chimes play at close to stock level (some slightly louder, some quieter).",
          "Idle noise is whatever official 865.10 gives you: the DSP image is bit-identical to stock 865.10 and this build does not touch the idle path.",
          "Directional stem volume clicks: +1 semitone going up, -1 semitone going down, with distinct max and min clicks.",
        ],
      },
      {
        title: "iPhone & Identity",
        items: [
          "Stock AACP capability packet kept intact (0x24 & 0x25 enabled, Live Translation verified working on iOS).",
          "Popup card unlocked unconditionally on all stock FlyCC V7 TB units (0xFC04 gate bypassed + 0xFB03 default ON) while preserving the FlyCC/Studio toggle.",
          "Fixed default Bluetooth name from \"cc ultimate\" to \"AirPods Pro\" across all 4 firmware locations, with explicit V310.1.865.10.ULTRA.v1.5.0 revision tag in both FOTA header and NVDM 0xFC06.",
        ],
      },
      {
        title: "Install",
        items: [
          "Installs on both buds in one go (~8.5 min) with dual-bud SHA-256 verification and automatic commit & reboot.",
          "Flashing resets the earbuds' name and settings to defaults. Pairing and iCloud keys stay.",
          "Targets S865 (AirPods Pro 3 V7 TB) only — cross-model flashing onto S705 is blocked.",
        ],
      },
    ],
  },
  {
    id: "s865-865.10-patched",
    modelId: "pro3-v7-tb",
    version: "V310.1.865.10.PATCH (Stock Chimes + Popup)",
    chip: "AB1571AM_Earbuds",
    channel: "community-mod",
    advisories: ["patchedFallback"],
    notes:
      "Minimal patch on top of official 865.10, without the iCloud Connect pairing module that ULTRA adds: unlocks the iOS popup unconditionally (0xFC04 gate bypassed + default ON), fixes the \"cc ultimate\" default name to \"AirPods Pro\", tags NVDM 0xFC06 as V310.1.865.10.PATCH, and keeps stock chimes untouched.",
    sha256: "38793ed3141774f75d27fd039815ceca15a1539c0a24161f38970a4d51b44f99",
    activePartitions: {
      cm4: {
        addr: 0x001ca000,
        length: 0x0019d000,
        sha256:
          "bb65f5cd0e0ed47b92d31c84538b4197b8f36dcd93b8029d7fc3ba495b78a381",
      },
      rofs: {
        addr: 0x0046f000,
        length: 0x00032000,
        sha256:
          "2f7b8123263d8531f03c0a3aacbcbbdd48a3230a76eca56a428954ee5777dde1",
      },
    },
    bundledUrl: "./firmware/V310.1.865.10_popup_patched_fota.bin?v=38793ed3",
    features: [
      "Unconditional popup unlock",
      "Default name fixed (AirPods Pro)",
      "Stock ROFS chimes",
      "No pairing module",
    ],
  },
  {
    id: "s865-865.10-arcade",
    modelId: "pro3-v7-tb",
    version: "V310.1.865.10.ARCADE (Popup + 8-Bit Meme Chimes)",
    chip: "AB1571AM_Earbuds",
    channel: "community-mod",
    advisories: ["arcadeLoudChimes"],
    notes:
      "Fun 8-bit retro arcade sound pack (coin connect, power-up ANC, retro disconnect) with unconditional popup unlock, default name fixed to \"AirPods Pro\", and NVDM 0xFC06 tagged as V310.1.865.10.ARCADE.",
    sha256: "1f5ba9c5954fcf07886fbdeceb82b477767630ce07a52792c7494c4ae1d13ae6",
    activePartitions: {
      cm4: {
        addr: 0x001ca000,
        length: 0x0019d000,
        sha256:
          "bb65f5cd0e0ed47b92d31c84538b4197b8f36dcd93b8029d7fc3ba495b78a381",
      },
      rofs: {
        addr: 0x0046f000,
        length: 0x00032000,
        sha256:
          "cadda4dc169afe2763d0a1e63907899850f210a814a4669adca391dd2e0065ec",
      },
    },
    bundledUrl: "./firmware/V310.1.865.10_arcade_fota.bin?v=1f5ba9c5",
    chimePreviews: [
      {
        label: "Coin Connect",
        url: "./chimes/arcade/YFY_NT_Connect_or_InEar.mp3",
      },
      { label: "Power-Up ANC", url: "./chimes/arcade/YFY_NT_Noise_Anc_On.mp3" },
      { label: "Transparency", url: "./chimes/arcade/YFY_NT_Noise_Trans.mp3" },
      { label: "Low Battery", url: "./chimes/arcade/YFY_NT_Low_Bat.mp3" },
    ],
    features: [
      "Unconditional popup unlock",
      "Default name fixed (AirPods Pro)",
      "Retro 8-bit sound pack",
      "Audition before flashing",
    ],
  },
  {
    id: "s865-865.10-official",
    modelId: "pro3-v7-tb",
    version: "V310.1.865.10.CC (Official Stock)",
    chip: "AB1571AM_Earbuds",
    channel: "official",
    notes:
      "Untouched official FlyCC/CloudCC release for Pro 3 V7 TB (S865). Note: stock 865.10 ignores popup writes until patched.",
    sha256: "501929cdaa99ecb82fff7d6f1c1aef5aee372d15c0bd63cc085697d2c9ecd89b",
    activePartitions: {
      cm4: {
        addr: 0x001ca000,
        length: 0x0019d000,
        sha256:
          "cc95be57057c00970c665756c29eb94c9d071a2f4734bdf1f289ededecb10f20",
      },
      rofs: {
        addr: 0x0046f000,
        length: 0x00032000,
        sha256:
          "2f7b8123263d8531f03c0a3aacbcbbdd48a3230a76eca56a428954ee5777dde1",
      },
    },
    bundledUrl: "./firmware/V310.1.865.10_fota.bin",
    officialUrl:
      "http://twsfota.198509.xyz/tws_fota_bin/AB157x/S865/AB1571AM/V310.1.865.10_fota/V310.1.865.10_fota.bin",
    features: [
      "Untouched FlyCC build",
      "One-click in-app load",
      "SHA-256 verified",
    ],
  },
  {
    id: "s605-605.27-ultra",
    modelId: "airpods4-v3-tb",
    targetProject: "S605",
    version: "V310.1.605.27.ULTRA.v1.5.0 (iCloud Connect + Popup + Chimes)",
    chip: "AB1571AM_Earbuds",
    channel: "community-mod",
    // Checked in an emulator only. No test on real S605 earbuds is on record, and the first
    // field attempt (2026-12-15, over BLE from an iPhone) stalled in the page writes before
    // the build was ever installed, so it says nothing about the image itself. Not
    // `recommended` until a desktop flash on real S605 earbuds is confirmed.
    experimental: true,
    advisories: ["emulationOnly"],
    notes:
      "Built natively from official AirPods 4 V3 TB (S605) 605.27: adds real Apple iCloud Connect (MagicPairing CID 0x0030 with AES-SIV key ratcheting, L/R bud AWS sync, and BLE RPA rotation), unlocks iOS popup (default ON), upgrades 14 chimes to padded zero-cutoff 48 kHz AirPods tones, adds directional up/down volume clicks, fixes the default Bluetooth name to \"AirPods\", and keeps stock S605 DSP/ANC 100% bit-identical.",
    sha256: "be717533814403b6129b1bec3486d35f3594c1bde00ce4c9638afded317d6bae",
    activePartitions: {
      cm4: {
        addr: 0x001ca000,
        length: 0x00199000,
        sha256:
          "dc58f7f478cad6b99ed997500fdad33b54059c13804adc6c1cca5c934447eadc",
      },
      rofs: {
        addr: 0x0046f000,
        length: 0x00032000,
        sha256:
          "82edc4e29cdc5e13b5419d78c64dd20b17e2e1d3b62404ca112987db7ab5395e",
      },
    },
    bundledUrl: "./firmware/V310.1.605.27_ultra_fota.bin?v=be717533",
    chimePreviews: [
      { label: "Connect", url: "./chimes/ultra/YFY_NT_Connect_or_InEar.mp3?v=82edc4e2" },
      { label: "Disconnect", url: "./chimes/ultra/YFY_NT_Disconnected.mp3?v=82edc4e2" },
      { label: "ANC On", url: "./chimes/ultra/YFY_NT_Noise_Anc_On.mp3?v=82edc4e2" },
      { label: "ANC Off", url: "./chimes/ultra/YFY_NT_Noise_Anc_Off.mp3?v=82edc4e2" },
      { label: "Transparency", url: "./chimes/ultra/YFY_NT_Noise_Trans.mp3?v=82edc4e2" },
      { label: "Adaptive", url: "./chimes/ultra/YFY_NT_Noise_Adaptive.mp3?v=82edc4e2" },
      { label: "Low Battery", url: "./chimes/ultra/YFY_NT_Low_Bat.mp3?v=82edc4e2" },
      { label: "Find My", url: "./chimes/ultra/Doorbell.mp3?v=82edc4e2" },
      { label: "Volume click", url: "./chimes/ultra/YFY_NT_Slide_normal.mp3?v=82edc4e2" },
      { label: "Volume max", url: "./chimes/ultra/YFY_NT_Slide_max.mp3?v=82edc4e2" },
      { label: "Volume min", url: "./chimes/ultra/YFY_NT_Slide_min.mp3?v=82edc4e2" },
    ],
    features: [
      "Apple iCloud Connect (MagicPairing)",
      "AirPods 4 V3 TB (S605) native",
      "Padded zero-cutoff 48 kHz chimes",
      "Directional up/down volume clicks",
      "Popup unlocked & defaults ON",
      "Default name fixed (AirPods)",
      "Stock S605 DSP & ANC untouched",
    ],
    releaseNotes: [
      {
        title: "Apple iCloud Connect (MagicPairing)",
        items: [
          "Native Apple MagicPairing over L2CAP Fixed Channel CID 0x0030 with RFC 5297 AES-SIV, key ratcheting, dynamic BR/EDR Link Key injection, L/R AWS-MCE sync, and BLE RPA rotation — pair once on iPhone and your Mac/iPad syncs via iCloud Keychain.",
        ],
      },
      {
        title: "Sound & Identity",
        items: [
          "14 chimes upgraded to 48 kHz AirPods tones with padded zero-cutoff tails. The build lowers the non-slider chimes by 1.5 dB as one of its steps; that is not a measured difference from stock.",
          "Directional stem volume clicks: +1 semitone going up, -1 semitone going down, with distinct max and min clicks.",
          "Default Bluetooth name fixed from \"cc ultimate\" to \"AirPods\" across rodata and NVDM, with popup unlocked & default ON and NVDM 0xFC06 tagged V310.1.605.27.ULTRA.v1.5.0.",
        ],
      },
    ],
  },
  {
    id: "s605-605.27-chimes-tester",
    modelId: "airpods4-v3-tb",
    targetProject: "S605",
    version: "V310.1.605.27.ULTRA.TST1 (AirPods 4 V3 TB · v1.7.0 chimes)",
    chip: "AB1571AM_Earbuds",
    channel: "community-mod",
    experimental: true,
    tester: { fromVersions: ["310.1.605.27"] },
    advisories: ["testerBuild"],
    notes:
      "Test build of ULTRA v1.5.0 above, with the sounds of ULTRA v1.7.0: quieter chimes, and Connect, Disconnect and Transparency ring out instead of stopping short. Only the sound partition differs, iCloud Connect and the popup are the same. ULTRA v1.5.0 itself is not confirmed on real AirPods 4 V3 TB yet either. The earbuds keep reporting v1.5.0 after this update. To go back, flash ULTRA v1.5.0 or the official firmware.",
    sha256: "632a20df730c561174b6da8e17eacabbf2bf4254ab5efcb00f8f6eb68df0d682",
    bundledUrl: "./firmware/V310.1.605.27_ultra_chimes_TEST1_fota.bin?v=632a20df",
    chimePreviews: [
      { label: "Connect", url: v170Chime("YFY_NT_Connect_or_InEar.mp3") },
      { label: "Disconnect", url: v170Chime("YFY_NT_Disconnected.mp3") },
      { label: "ANC On", url: v170Chime("YFY_NT_Noise_Anc_On.mp3") },
      { label: "ANC Off", url: v170Chime("YFY_NT_Noise_Anc_Off.mp3") },
      { label: "Transparency", url: v170Chime("YFY_NT_Noise_Trans.mp3") },
      { label: "Adaptive", url: v170Chime("YFY_NT_Noise_Adaptive.mp3") },
      { label: "Low Battery", url: v170Chime("YFY_NT_Low_Bat.mp3") },
      { label: "Find My", url: v170Chime("Doorbell.mp3") },
      { label: "Volume up", url: v170Chime("YFY_NT_Slide_up.mp3") },
      { label: "Volume down", url: v170Chime("YFY_NT_Slide_normal.mp3") },
      { label: "Volume max", url: v170Chime("YFY_NT_Slide_max.mp3") },
      { label: "Volume min", url: v170Chime("YFY_NT_Slide_min.mp3") },
    ],
    features: [
      "AirPods 4 V3 TB (S605) native",
      "Quieter chimes with a natural ending",
      "Zero code changes against ULTRA v1.5.0",
      "Includes iCloud Connect and the popup",
    ],
  },
  {
    id: "s605-605.27-official",
    modelId: "airpods4-v3-tb",
    targetProject: "S605",
    version: "V310.1.605.27.CC (Official Stock)",
    chip: "AB1571AM_Earbuds",
    channel: "official",
    notes:
      "Untouched official FlyCC/CloudCC release for AirPods 4 V3 TB (S605). Bundled for instant one-click flashing and stock revert.",
    sha256: "2a5f3630ffd8ab705ace5e21b19a1c0e3cef8d50826a3366cfbd4abbc1201a53",
    activePartitions: {
      cm4: {
        addr: 0x001ca000,
        length: 0x00199000,
        sha256:
          "2b0bf0f0aca897b95a891007908bf9b2da41d933ad34c0c68748a78710f5653b",
      },
      rofs: {
        addr: 0x0046f000,
        length: 0x00032000,
        sha256:
          "2f7b8123263d8531f03c0a3aacbcbbdd48a3230a76eca56a428954ee5777dde1",
      },
    },
    bundledUrl: "./firmware/V310.1.605.27_fota.bin",
    officialUrl:
      "http://twsfota.198509.xyz/tws_fota_bin/AB157x/S605/AB1571AM/V310.1.605.27_fota/V310.1.605.27_fota.bin",
    features: [
      "Untouched FlyCC S605 build",
      "One-click in-app load",
      "SHA-256 verified",
    ],
  },
  {
    id: "h25-25.13-ultra-chimes",
    modelId: "max-v3-tb",
    targetProject: "H25",
    version: "V310.6.25.13.ULTRA (AirPods Max V3 Metal · Chimes + Name)",
    chip: "AB1562AE",
    channel: "community-mod",
    advisories: ["chimesAndNameOnly"],
    recommended: true,
    notes:
      "Chime & Identity Pack for AirPods Max V3 TB Metal (H25, dual AB1562AE): upgrades 10 YFY chimes to padded 48 kHz AirPods tones and fixes the default Bluetooth name from \"cc ultra max\" to \"AirPods Max\" with zero executable code edits.",
    sha256: "9d1c7b85db68a4bf652ef0d965f895019086b963d154cfcf24f0e306faff9c14",
    rightSha256: "ca4946db7157f4fd7caa2a2687f170e826440c73cd65513bcaf614c7da2f5b67",
    bundledLeftUrl: "./firmware/H25_V310.6.25.13_ultra_chimes_L_fota.bin?v=9d1c7b85",
    bundledRightUrl: "./firmware/H25_V310.6.25.13_ultra_chimes_R_fota.bin?v=ca4946db",
    chimePreviews: [
      { label: "Connect", url: "./chimes/ultra/YFY_NT_Connect_or_InEar.mp3?v=82edc4e2" },
      { label: "ANC On", url: "./chimes/ultra/YFY_NT_Noise_Anc_On.mp3?v=82edc4e2" },
      { label: "Transparency", url: "./chimes/ultra/YFY_NT_Noise_Trans.mp3?v=82edc4e2" },
      { label: "Low Battery", url: "./chimes/ultra/YFY_NT_Low_Bat.mp3?v=82edc4e2" },
    ],
    features: [
      "AirPods Max V3 Metal (H25) dual L+R",
      "10 padded 48 kHz AirPods chimes",
      "Default name fixed (AirPods Max)",
      "Zero executable code changes",
      "Does not include iCloud Connect",
    ],
  },
  {
    id: "h230-230.5-icloud-beta",
    modelId: "max-v3-tb",
    targetProject: "H230",
    version: "V152.6.230.5.ULTRA_ICLOUD (AirPods Max V3P · iCloud Connect + Name)",
    chip: "AB1561M",
    channel: "community-mod",
    experimental: true,
    advisories: ["icloudBetaUnconfirmed"],
    notes:
      "Experimental Beta: adds real Apple iCloud Connect (Xtensa LX6 MagicPairing CID 0x0030, RFC 5297 AES-SIV, dynamic BR/EDR Link Key injection, NVKEY 0xFC20 persistence, and BLE RPA rotation) plus \"AirPods Max\" default name fix on AirPods Max V3P USB-C (H230, single-unit AB1561M). Pair with the standalone ROFS Chimes Pack below for upgraded chimes.",
    sha256: "3da85f9c3d1f7f61518e85930f4905e723068651a914a42da176e4ef8fdf7412",
    bundledUrl: "./firmware/H230_V152.6.230.5_icloud_beta_fota.bin?v=3da85f9c",
    features: [
      "Apple iCloud Connect (Xtensa MagicPairing Beta)",
      "AirPods Max V3P (H230) single-unit OS",
      "Default name fixed (AirPods Max)",
    ],
  },
  {
    id: "h230-230.5-ultra-chimes-fs",
    modelId: "max-v3-tb",
    targetProject: "H230",
    version: "V152.6.230.5.ULTRA_FS (AirPods Max V3P · Chimes Pack)",
    chip: "AB1561M",
    channel: "community-mod",
    advisories: ["chimesOnly"],
    recommended: true,
    notes:
      "Standalone ROFS chime pack for AirPods Max V3P USB-C (H230, single-unit AB1561M): upgrades 9 chimes (including gentle Digital Crown click) to padded 16 kHz 64 kbps AirPods tones without touching the headset OS.",
    sha256: "cfcd1040ce746259a00d83674996c25c77c586fc41d751f8137741f2c4c9bbc4",
    bundledUrl: "./firmware/H230_V152.6.230.5_ultra_chimes_fs.bin?v=cfcd1040",
    features: [
      "AirPods Max V3P (H230) ROFS only",
      "9 padded 64 kbps AirPods chimes",
      "OS & calibration untouched",
      "Does not include iCloud Connect",
    ],
  },
  {
    id: "h230-230.5-ultra-name",
    modelId: "max-v3-tb",
    targetProject: "H230",
    version: "V152.6.230.5.ULTRA (AirPods Max V3P · Name Fix)",
    chip: "AB1561M",
    channel: "community-mod",
    advisories: ["nameFixOnly"],
    notes:
      "OS FOTA for AirPods Max V3P (H230): fixes default Bluetooth name from \"cc pro max\" to \"AirPods Max\" across NVKEYs 0xF202/0x3900/0x3901 and rodata with zero Xtensa instruction edits.",
    sha256: "a49b69f92dd86a81de856bf2c8412a55ee0f25db4ed2ec117e1a2a88264481ad",
    bundledUrl: "./firmware/H230_V152.6.230.5_ultra_name_fota.bin?v=a49b69f9",
    features: [
      "AirPods Max V3P (H230) OS FOTA",
      "Default name fixed (AirPods Max)",
      "Zero executable code changes",
      "Does not include iCloud Connect",
    ],
  },
  {
    id: "h20-20.126-icloud-beta",
    modelId: "max-v3-tb",
    targetProject: "H20",
    version: "V152.6.20.126.ULTRA_ICLOUD (AirPods Max V2 .126 · iCloud Connect + Name)",
    chip: "AB1561M",
    channel: "community-mod",
    experimental: true,
    advisories: ["icloudBetaUnconfirmed"],
    notes:
      "Experimental Beta: adds real Apple iCloud Connect (Xtensa LX6 MagicPairing CID 0x0030, RFC 5297 AES-SIV, dynamic BR/EDR Link Key injection, and BLE RPA rotation) plus \"AirPods Max\" default name fix on AirPods Max V2 (H20 .126 branch). Pair with the standalone ROFS Chimes Pack below for upgraded chimes.",
    sha256: "2ad977e6ce35c2d0bd09e4e4e56a42e4d8ac0e54f506929345ef66e80bdfd76d",
    bundledUrl: "./firmware/H20_V152.6.20.126_icloud_beta_fota.bin?v=2ad977e6",
    features: [
      "Apple iCloud Connect (Xtensa MagicPairing Beta)",
      "AirPods Max V2 (H20 .126 branch)",
      "Default name fixed (AirPods Max)",
    ],
  },
  {
    id: "h20-20.125-icloud-beta",
    modelId: "max-v3-tb",
    targetProject: "H20",
    version: "V152.6.20.125.ULTRA_ICLOUD (AirPods Max V2 .125 · iCloud Connect + Name)",
    chip: "AB1561M",
    channel: "community-mod",
    experimental: true,
    advisories: ["icloudBetaUnconfirmed"],
    notes:
      "Experimental Beta: adds real Apple iCloud Connect (Xtensa LX6 MagicPairing CID 0x0030, RFC 5297 AES-SIV, dynamic BR/EDR Link Key injection, and BLE RPA rotation) plus \"AirPods Max\" default name fix on AirPods Max V2 (H20 .125 branch). Pair with the standalone ROFS Chimes Pack below for upgraded chimes.",
    sha256: "d60da8e189d31b5557d8801a0df684eb49f744aebd39e0865a8509464aee660d",
    bundledUrl: "./firmware/H20_V152.6.20.125_icloud_beta_fota.bin?v=d60da8e1",
    features: [
      "Apple iCloud Connect (Xtensa MagicPairing Beta)",
      "AirPods Max V2 (H20 .125 branch)",
      "Default name fixed (AirPods Max)",
    ],
  },
  {
    id: "h20-20.126-ultra-chimes-fs",
    modelId: "max-v3-tb",
    targetProject: "H20",
    version: "V152.6.20.126.ULTRA_FS (AirPods Max V2 · Chimes Pack)",
    chip: "AB1561M",
    channel: "community-mod",
    advisories: ["chimesOnly"],
    recommended: true,
    notes:
      "Standalone ROFS chime pack for AirPods Max V2 Lightning (H20, works on both .125 & .126 branches): upgrades 9 chimes to padded 16 kHz 64 kbps AirPods tones without touching the headset OS.",
    sha256: "4b9377e71a2bf60b0626cb7894c42ceea37e9f037747a13ec60ad6550db2b437",
    bundledUrl: "./firmware/H20_V152.6.20.126_ultra_chimes_fs.bin?v=4b9377e7",
    features: [
      "AirPods Max V2 (H20 .125/.126) ROFS only",
      "9 padded 64 kbps AirPods chimes",
      "OS & calibration untouched",
      "Does not include iCloud Connect",
    ],
  },
  {
    id: "h20-20.126-ultra-name",
    modelId: "max-v3-tb",
    targetProject: "H20",
    version: "V152.6.20.126.ULTRA (AirPods Max V2 .126 · Name Fix)",
    chip: "AB1561M",
    channel: "community-mod",
    advisories: ["nameFixOnly"],
    notes:
      "OS FOTA for AirPods Max V2 (H20 .126 branch): fixes default Bluetooth name from \"cc pro max\" to \"AirPods Max\" in NVKEYs 0xF202/0x3900/0x3901 with 0 bytes changed in executable firmware.",
    sha256: "2bb31fce8f9349c966ff3e7dd00dd7e61fe495e70874ba2e4786bec9d3b8c02c",
    bundledUrl: "./firmware/H20_V152.6.20.126_ultra_name_fota.bin?v=2bb31fce",
    features: [
      "AirPods Max V2 (H20 .126 branch)",
      "Default name fixed (AirPods Max)",
      "Zero executable code changes",
      "Does not include iCloud Connect",
    ],
  },
  {
    id: "h20-20.125-ultra-name",
    modelId: "max-v3-tb",
    targetProject: "H20",
    version: "V152.6.20.125.ULTRA (AirPods Max V2 .125 · Name Fix)",
    chip: "AB1561M",
    channel: "community-mod",
    advisories: ["nameFixOnly"],
    notes:
      "OS FOTA for AirPods Max V2 (H20 .125 branch): fixes default Bluetooth name from \"cc pro max\" to \"AirPods Max\" in NVKEYs 0xF202/0x3900/0x3901 with 0 bytes changed in executable firmware.",
    sha256: "529481dac8974a922810dcb44e819242b7a10dfc1cc6d952e9e7336ef8132eac",
    bundledUrl: "./firmware/H20_V152.6.20.125_ultra_name_fota.bin?v=529481da",
    features: [
      "AirPods Max V2 (H20 .125 branch)",
      "Default name fixed (AirPods Max)",
      "Zero executable code changes",
      "Does not include iCloud Connect",
    ],
  },
  {
    id: "h20-20.126-ios27-tester",
    modelId: "max-v3-tb",
    targetProject: "H20",
    version: "V152.6.20.126.ULTRA.TST1 (AirPods Max V2 .126 · iOS 26/27 pairing)",
    chip: "AB1561M",
    channel: "community-mod",
    experimental: true,
    tester: { fromVersions: ["152.6.20.126"] },
    advisories: ["testerBuildMax"],
    notes:
      "Test build for AirPods Max V2 (H20 .126 branch) that can't be found or paired by an iPhone on iOS 26 or 27. The headset turns newer iPhones away because of a version check; this build relaxes it the way the vendor did on newer models. Two code bytes differ from the Name Fix build above and nothing else. The same change fixed pairing on a real H22 (#36). Whether it does on this board is what this test is for.",
    sha256: "9e088ab175442829ee215a0baaf5a19da0afe83033af2f4e9cc707ba2343caf4",
    bundledUrl: "./firmware/H20_V152.6.20.126_ultra_name_ios27_TEST1_fota.bin?v=9e088ab1",
    features: [
      "AirPods Max V2 (H20 .126 branch)",
      "Accepts newer iPhones (iOS 26/27)",
      "Two code bytes changed",
      "Default name fixed (AirPods Max)",
      "Does not include iCloud Connect",
    ],
  },
  {
    id: "h20-20.125-ios27-tester",
    modelId: "max-v3-tb",
    targetProject: "H20",
    version: "V152.6.20.125.ULTRA.TST1 (AirPods Max V2 .125 · iOS 26/27 pairing)",
    chip: "AB1561M",
    channel: "community-mod",
    experimental: true,
    tester: { fromVersions: ["152.6.20.125"] },
    advisories: ["testerBuildMax"],
    notes:
      "Test build for AirPods Max V2 (H20 .125 branch) that can't be found or paired by an iPhone on iOS 26 or 27. The headset turns newer iPhones away because of a version check; this build relaxes it the way the vendor did on newer models. Two code bytes differ from the Name Fix build above and nothing else. The same change fixed pairing on a real H22 (#36). Whether it does on this board is what this test is for.",
    sha256: "b636333389bbe572702c452fad3d33bdeda4a3edcd53da0b29ff6bf04285cc1a",
    bundledUrl: "./firmware/H20_V152.6.20.125_ultra_name_ios27_TEST1_fota.bin?v=b6363333",
    features: [
      "AirPods Max V2 (H20 .125 branch)",
      "Accepts newer iPhones (iOS 26/27)",
      "Two code bytes changed",
      "Default name fixed (AirPods Max)",
      "Does not include iCloud Connect",
    ],
  },
  {
    id: "h22-22.131-ios27-tester",
    modelId: "max-v3-tb",
    targetProject: "H22",
    version: "V152.6.22.131.TST1 (AirPods Max H22 .31/.131 · iOS 26/27 pairing)",
    chip: "AB1561M",
    channel: "community-mod",
    experimental: true,
    // .31 is the same code under another number: a real .31 headset returned the vendor's .131
    // firmware byte for byte (#36, comment 7964068360). See H22_IOS27_TESTER_GUARD.
    tester: { fromVersions: ["152.6.22.131", "152.6.22.31"] },
    advisories: ["testerBuildMaxFew"],
    notes:
      "Test build for AirPods Max with the H22 board on 152.6.22.131 or 152.6.22.31 that can't be found or paired by an iPhone on iOS 26 or 27. The headset turns newer iPhones away because of a version check; this build relaxes it the way the vendor did on newer models. Two code bytes differ from the official 152.6.22.131 and nothing else, so sounds and Bluetooth name stay stock. 152.6.22.31 runs the same code under another number: afterwards the headset shows 152.6.22.131 and uses that version's default noise-cancelling tuning, and there is no official 152.6.22.31 file to go back to. Studio compares the headset's flash layout before it writes anything and stops if something doesn't match. GitHub issue #65 has the way back to the official file. Two owners confirmed that it pairs with iOS 27 again, one on each version (#36). Neither can switch automatically between an iPhone and a Mac: for one the Mac connects after the iPhone is disconnected, for the other it refuses while the headset is paired with the iPhone.",
    sha256: "1d4ed55fc846d44e9ac60f76f5c6f0dc580c573fe67e9bc9827021974b252065",
    bundledUrl: "./firmware/H22_V152.6.22.131_ios27_TEST1_fota.bin?v=1d4ed55f",
    features: [
      "AirPods Max with the H22 board, .31 and .131",
      "Accepts newer iPhones (iOS 26/27)",
      "Two code bytes changed",
      "Flash layout checked before writing",
      "Stock sounds and name, no iCloud Connect",
    ],
  },
  {
    id: "s505-505.190-ultra-chimes",
    modelId: "pro2-v52-tb",
    targetProject: "S505",
    version: "V310.6.505.190.ULTRA (Pro 2 V5.2 TB · Chimes + Name)",
    chip: "AB1562AE",
    channel: "community-mod",
    advisories: ["chimesAndNameOnly"],
    recommended: true,
    notes:
      "Chime & Identity Pack built from official latest Pro 2 V5.2 TB (S505) 505.190: upgrades 10 chimes to padded 48 kHz AirPods Pro tones and fixes default Bluetooth name from \"cc ultra\" to \"AirPods Pro\" with zero executable code edits.",
    sha256: "205bf934b0aed09ef3ac07e3d145397ca9a90b87a60740e95b62a9de29a6a129",
    rightSha256: "b5bc1d37fe6c9e5092da1fa5b0d4e65d2be67f7cbc84166f999e9511866a375a",
    bundledLeftUrl: "./firmware/S505_V310.6.505.190_ultra_chimes_L_fota.bin?v=205bf934",
    bundledRightUrl: "./firmware/S505_V310.6.505.190_ultra_chimes_R_fota.bin?v=b5bc1d37",
    chimePreviews: [
      { label: "Connect", url: "./chimes/ultra/YFY_NT_Connect_or_InEar.mp3?v=82edc4e2" },
      { label: "ANC On", url: "./chimes/ultra/YFY_NT_Noise_Anc_On.mp3?v=82edc4e2" },
      { label: "Transparency", url: "./chimes/ultra/YFY_NT_Noise_Trans.mp3?v=82edc4e2" },
      { label: "Low Battery", url: "./chimes/ultra/YFY_NT_Low_Bat.mp3?v=82edc4e2" },
    ],
    features: [
      "Pro 2 V5.2 TB (S505) dual L+R",
      "10 padded 48 kHz AirPods Pro chimes",
      "Default name fixed (AirPods Pro)",
      "Zero executable code changes",
      "Does not include iCloud Connect",
    ],
  },
  {
    id: "s505-505.190-chimes-tester",
    modelId: "pro2-v52-tb",
    targetProject: "S505",
    version: "V310.6.505.190.ULTRA.TST1 (Pro 2 V5.2 TB · Longer chimes)",
    chip: "AB1562AE",
    channel: "community-mod",
    experimental: true,
    tester: { fromVersions: ["31.6.505.190"] },
    advisories: ["testerBuild", "chimesAndNameOnly"],
    notes:
      "Test build of the Chimes + Name pack above. Connect, Disconnect and Transparency ring out instead of stopping short, and the swipe ticks are softer. Six sound files differ from that pack and nothing else. To go back, flash that pack or the official firmware.",
    sha256: "f9a3270c0170605d0744dc2039658553af7b090402148c653d7097091904efb7",
    rightSha256: "7ed9cc29c7fab6795165922d5181d8adf58cfb687c366efdb4c76d96f57ecbfb",
    bundledLeftUrl: "./firmware/S505_V310.6.505.190_ultra_chimes_TEST1_L_fota.bin?v=f9a3270c",
    bundledRightUrl: "./firmware/S505_V310.6.505.190_ultra_chimes_TEST1_R_fota.bin?v=7ed9cc29",
    features: [
      "Pro 2 V5.2 TB (S505) dual L+R",
      "Three chimes with a natural ending",
      "Softer swipe ticks",
      "Zero executable code changes",
      "Does not include iCloud Connect",
    ],
  },
  {
    id: "s505-505.190-icloud-tester",
    modelId: "pro2-v52-tb",
    targetProject: "S505",
    version: "V310.6.505.190.U_ICLOUD (Pro 2 V5.2 TB · iCloud Connect + Chimes)",
    chip: "AB1562AE",
    channel: "community-mod",
    experimental: true,
    tester: { fromVersions: ["31.6.505.190"] },
    advisories: ["testerRoughStart"],
    notes:
      "Test build with Apple iCloud Connect, ten 48 kHz chimes and the \"AirPods Pro\" name. It was withdrawn in v1.10.1 and is back to find more testers. If the buds glitch after the update: forget them on every device, put both in the case with the lid open, hold the button until the light turns amber and then white, and pair again. If the iPhone popup stays away, turn on iOS Connect Popup under Controls. To go back, flash the Chimes + Name pack above or the official firmware.",
    sha256: "7d50a27fba3383dea640adb41f68256d1dd9a994e7c5a5ea5b886734af680284",
    rightSha256: "d2c859209d4ecf1031ed7837dc886820f81f51c0de78d2d0c56a022c134d9204",
    bundledLeftUrl: "./firmware/S505_V310.6.505.190_icloud_beta_L_fota.bin?v=7d50a27f",
    bundledRightUrl: "./firmware/S505_V310.6.505.190_icloud_beta_R_fota.bin?v=d2c85920",
    features: [
      "Pro 2 V5.2 TB (S505) dual L+R",
      "Apple iCloud Connect (beta)",
      "10 padded 48 kHz AirPods Pro chimes",
      "Default name fixed (AirPods Pro)",
    ],
  },
  {
    // The test build that found its confirmation: two real S62 pairs run it (AR-HX7R5K, 2026-12-23,
    // "every thing works normally", and AR-JJ9MR4, 2026-12-24, "went well"). In both logs each bud
    // passed the integrity check and the commit, and came back linked. These are the exact files
    // they flashed, so the package still calls itself TST1.
    id: "s62-62.15-ultra-chimes-long",
    modelId: "airpods4-v3-tb",
    targetProject: "S62",
    version: "V31.6.62.15.ULTRA (AirPods 4 V2 TB AB1563E · Longer Chimes + Name)",
    chip: "AB1563E",
    channel: "community-mod",
    advisories: ["chimesAndNameOnly"],
    notes:
      "Chime & Identity Pack with longer chimes for AirPods 4 V2 TB (S62, AB1563E), confirmed on two real pairs. Connect, Disconnect and Transparency ring out instead of stopping short, and the swipe ticks are softer. Six sound files differ from the pack below and nothing else. Owners tested these exact files, so the file itself still says TST1.",
    sha256: "d34e3cef0861fe7af7663eac6d9952f3f9b62f1b6e32a1c0a8b1e116873745c7",
    rightSha256: "db42f65bb8e3598b205919714d5691983d39b253cd2128cf9a5a8dd611923fa7",
    bundledLeftUrl: "./firmware/S62_V31.6.62.15_ultra_chimes_TEST1_L_fota.bin?v=d34e3cef",
    bundledRightUrl: "./firmware/S62_V31.6.62.15_ultra_chimes_TEST1_R_fota.bin?v=db42f65b",
    features: [
      "AirPods 4 V2 TB (S62 / AB1563E) dual L+R",
      "10 padded 48 kHz AirPods chimes, three with a natural ending",
      "Softer swipe ticks",
      "Default name fixed (AirPods)",
      "Zero executable code changes",
      "Does not include iCloud Connect",
    ],
  },
  {
    id: "s62-62.15-ultra-chimes",
    modelId: "airpods4-v3-tb",
    targetProject: "S62",
    version: "V31.6.62.15.ULTRA (AirPods 4 V2 TB AB1563E · Chimes + Name)",
    chip: "AB1563E",
    channel: "community-mod",
    advisories: ["chimesAndNameOnly"],
    notes:
      "Chime & Identity Pack for AirPods 4 V2 TB (S62, AB1563E): upgrades 10 chimes to padded 48 kHz AirPods tones and fixes default Bluetooth name from \"cc pro\" to \"AirPods\" with zero executable code edits. The pack above is newer: its chimes ring out and its ticks are softer.",
    sha256: "6e6414540a321d7f5271ee722c524a71059f161021e7cb432413dfd5f8693ab1",
    rightSha256: "863da50f72ed1c8f920c54bb65c912b9860ca253da4090d5036a9335611364b4",
    bundledLeftUrl: "./firmware/S62_V31.6.62.15_ultra_chimes_L_fota.bin?v=6e641454",
    bundledRightUrl: "./firmware/S62_V31.6.62.15_ultra_chimes_R_fota.bin?v=863da50f",
    features: [
      "AirPods 4 V2 TB (S62 / AB1563E) dual L+R",
      "10 padded 48 kHz AirPods chimes",
      "Default name fixed (AirPods)",
      "Zero executable code changes",
      "Does not include iCloud Connect",
    ],
  },
  {
    id: "s65-65.6-ultra-chimes",
    modelId: "airpods4-v3-tb",
    targetProject: "S65",
    version: "V31.6.65.6.ULTRA (AirPods 4 V2 TB AB1562E · Chimes + Name)",
    chip: "AB1562E",
    channel: "community-mod",
    advisories: ["chimesAndNameOnly"],
    notes:
      "Chime & Identity Pack for AirPods 4 V2 TB (S65, AB1562E): upgrades 10 chimes to padded 48 kHz AirPods tones and fixes default Bluetooth name from \"cc ultra\" to \"AirPods\" with zero executable code edits.",
    sha256: "fe79de582a17e45aee63af5456398bb29ff8cb54d203c60e6c96394fee7bfe5c",
    rightSha256: "8a5998726d31634fea4e40fec8dfd516b2e96be0edaf1747b021752385eb9611",
    bundledLeftUrl: "./firmware/S65_V31.6.65.6_ultra_chimes_L_fota.bin?v=fe79de58",
    bundledRightUrl: "./firmware/S65_V31.6.65.6_ultra_chimes_R_fota.bin?v=8a599872",
    features: [
      "AirPods 4 V2 TB (S65 / AB1562E) dual L+R",
      "10 padded 48 kHz AirPods chimes",
      "Default name fixed (AirPods)",
      "Zero executable code changes",
      "Does not include iCloud Connect",
    ],
  },
  {
    id: "s65-65.6-chimes-tester",
    modelId: "airpods4-v3-tb",
    targetProject: "S65",
    version: "V31.6.65.6.ULTRA.TST1 (AirPods 4 V2 TB AB1562E · Longer chimes)",
    chip: "AB1562E",
    channel: "community-mod",
    experimental: true,
    tester: { fromVersions: ["31.6.65.6"] },
    advisories: ["testerBuild", "chimesAndNameOnly"],
    notes:
      "Test build of the Chimes + Name pack above. Connect, Disconnect and Transparency ring out instead of stopping short, and the swipe ticks are softer. Six sound files differ from that pack and nothing else. To go back, flash that pack or the official firmware.",
    sha256: "8fb737c482f33bde748db08155774adea88a29cd658e57c5ff8fb5dca5469239",
    rightSha256: "083220291ac8759539282754286fb81729e29f987fccf2872c86409c1bb89694",
    bundledLeftUrl: "./firmware/S65_V31.6.65.6_ultra_chimes_TEST1_L_fota.bin?v=8fb737c4",
    bundledRightUrl: "./firmware/S65_V31.6.65.6_ultra_chimes_TEST1_R_fota.bin?v=08322029",
    features: [
      "AirPods 4 V2 TB (S65) dual L+R",
      "Three chimes with a natural ending",
      "Softer swipe ticks",
      "Zero executable code changes",
      "Does not include iCloud Connect",
    ],
  },
  {
    id: "s45-45.153-icloud-beta",
    modelId: "airpods3-v1e-tb",
    targetProject: "S45",
    version: "V31.6.45.153.ULTRA_ICLOUD (AirPods 3 V1E TB · iCloud Connect + Chimes)",
    chip: "AB1562E",
    channel: "community-mod",
    experimental: true,
    advisories: ["icloudBetaUnconfirmed"],
    notes:
      "Experimental Beta: adds real Apple iCloud Connect (Xtensa LX6 MagicPairing CID 0x0030, Flash L2CAP InfoReq/InfoRsp wrapper, RFC 5297 AES-SIV, dual-bud AWS-MCE key sync, and BLE RPA rotation) plus 10 padded 48 kHz AirPods chimes and \"AirPods\" default name fix on AirPods 3 V1E TB (S45). Host & static verified; flash at your own discretion or use the zero-code-edit Chimes Pack below.",
    sha256: "15447ed10d77eccebdccb10f8fb6071c178f6a7b8d798016866a41607bdbe5a4",
    rightSha256: "e1316805fac6edf36b964549d529d0a6ba2af46c1f9031c2d05e2cdcbec07060",
    bundledLeftUrl: "./firmware/S45_V31.6.45.153_icloud_beta_L_fota.bin?v=15447ed1",
    bundledRightUrl: "./firmware/S45_V31.6.45.153_icloud_beta_R_fota.bin?v=e1316805",
    features: [
      "Apple iCloud Connect (Xtensa MagicPairing Beta)",
      "AirPods 3 V1E TB (S45) dual L+R",
      "Dual-bud AWS-MCE key sync",
      "10 padded 48 kHz AirPods chimes",
      "Default name fixed (AirPods)",
    ],
  },
  {
    id: "s45-45.153-ultra-chimes",
    modelId: "airpods3-v1e-tb",
    targetProject: "S45",
    version: "V31.6.45.153.ULTRA (AirPods 3 V1E TB · Chimes + Name)",
    chip: "AB1562E",
    channel: "community-mod",
    advisories: ["chimesAndNameOnly"],
    recommended: true,
    notes:
      "Chime & Identity Pack for AirPods 3 V1E TB (S45, AB1562E): upgrades 10 chimes to padded 48 kHz AirPods tones and fixes default Bluetooth name from \"cc ultra\" to \"AirPods\" with zero executable code edits.",
    sha256: "d594ac650665f182ae2606bc21c43bad4c0945cbece38802811fd2a5ce349e6f",
    rightSha256: "a771a11b203704d811c4a73100998c0bf88822f726738a64aa75ee62642cccea",
    bundledLeftUrl: "./firmware/S45_V31.6.45.153_ultra_chimes_L_fota.bin?v=d594ac65",
    bundledRightUrl: "./firmware/S45_V31.6.45.153_ultra_chimes_R_fota.bin?v=a771a11b",
    features: [
      "AirPods 3 V1E TB (S45) dual L+R",
      "10 padded 48 kHz AirPods chimes",
      "Default name fixed (AirPods)",
      "Zero executable code changes",
      "Does not include iCloud Connect",
    ],
  },
  {
    id: "s45-45.153-chimes-tester",
    modelId: "airpods3-v1e-tb",
    targetProject: "S45",
    version: "V31.6.45.153.ULTRA.TST1 (AirPods 3 V1E TB · Longer chimes)",
    chip: "AB1562E",
    channel: "community-mod",
    experimental: true,
    tester: { fromVersions: ["31.6.45.153"] },
    advisories: ["testerBuild", "chimesAndNameOnly"],
    notes:
      "Test build of the Chimes + Name pack above. Connect, Disconnect and Transparency ring out instead of stopping short, and the swipe ticks are softer. Six sound files differ from that pack and nothing else. To go back, flash that pack or the official firmware.",
    sha256: "9e5ed1ce9c7d60ef6b5031cf155ef04356a85ea15b2a53a12e0ca5aca11c173c",
    rightSha256: "469825706ca3d451aae2dd3b44577ec144464912240bbdd134360d3c93af2664",
    bundledLeftUrl: "./firmware/S45_V31.6.45.153_ultra_chimes_TEST1_L_fota.bin?v=9e5ed1ce",
    bundledRightUrl: "./firmware/S45_V31.6.45.153_ultra_chimes_TEST1_R_fota.bin?v=46982570",
    features: [
      "AirPods 3 V1E TB (S45) dual L+R",
      "Three chimes with a natural ending",
      "Softer swipe ticks",
      "Zero executable code changes",
      "Does not include iCloud Connect",
    ],
  },
  {
    id: "s235-235.138-icloud-beta",
    modelId: "airpods2-v3e-tb",
    targetProject: "S235",
    version: "V31.6.235.138.ULTRAICLOUD (AirPods 2 V3E TB · iCloud Connect + Chimes)",
    chip: "AB1562E",
    channel: "community-mod",
    experimental: true,
    advisories: ["icloudBetaUnconfirmed"],
    notes:
      "Experimental Beta: adds real Apple iCloud Connect (Xtensa LX6 MagicPairing CID 0x0030, Flash L2CAP InfoReq/InfoRsp wrapper, RFC 5297 AES-SIV, dual-bud AWS-MCE key sync, and BLE RPA rotation) plus 10 padded 48 kHz AirPods chimes and \"AirPods\" default name fix on Classic AirPods 2 V3E TB (S235). Host & static verified; flash at your own discretion or use the zero-code-edit Chimes Pack below.",
    sha256: "1656d3a2b699c5ccb2802720736723864b650722131d872f385f2a6682e8f5cc",
    rightSha256: "b9f2cea5545cf5a984e57bdbc82f0fe0de623a21bda2a19c29ff20a44b6c40c5",
    bundledLeftUrl: "./firmware/S235_V31.6.235.138_icloud_beta_L_fota.bin?v=1656d3a2",
    bundledRightUrl: "./firmware/S235_V31.6.235.138_icloud_beta_R_fota.bin?v=b9f2cea5",
    features: [
      "Apple iCloud Connect (Xtensa MagicPairing Beta)",
      "Classic AirPods 2 V3E TB (S235) dual L+R",
      "Dual-bud AWS-MCE key sync",
      "10 padded 48 kHz AirPods chimes",
      "Default name fixed (AirPods)",
    ],
  },
  {
    id: "s235-235.138-ultra-chimes",
    modelId: "airpods2-v3e-tb",
    targetProject: "S235",
    version: "V31.6.235.138.ULTRA (AirPods 2 V3E TB · Chimes + Name)",
    chip: "AB1562E",
    channel: "community-mod",
    advisories: ["chimesAndNameOnly"],
    recommended: true,
    notes:
      "Chime & Identity Pack for Classic AirPods 2 V3E TB (S235, AB1562E): upgrades 10 chimes to padded 48 kHz AirPods tones and fixes default Bluetooth name from \"cc ultra\" to \"AirPods\" with zero executable code edits.",
    sha256: "42a24e8ea230b0279784975be9e1c21b8def65a4f03b42d5cc2084646b8f1ec4",
    rightSha256: "f0ea51cbf5b377b73dc130e88d9682bea1c7ea500a7c79c2fef2beefe7ad4731",
    bundledLeftUrl: "./firmware/S235_V31.6.235.138_ultra_chimes_L_fota.bin?v=42a24e8e",
    bundledRightUrl: "./firmware/S235_V31.6.235.138_ultra_chimes_R_fota.bin?v=f0ea51cb",
    features: [
      "Classic AirPods 2 V3E TB (S235) dual L+R",
      "10 padded 48 kHz AirPods chimes",
      "Default name fixed (AirPods)",
      "Zero executable code changes",
      "Does not include iCloud Connect",
    ],
  },
  {
    id: "s235-235.138-chimes-tester",
    modelId: "airpods2-v3e-tb",
    targetProject: "S235",
    version: "V31.6.235.138.ULTRA.TST1 (AirPods 2 V3E TB · Longer chimes)",
    chip: "AB1562E",
    channel: "community-mod",
    experimental: true,
    tester: { fromVersions: ["31.6.235.138"] },
    advisories: ["testerBuild", "chimesAndNameOnly"],
    notes:
      "Test build of the Chimes + Name pack above. Connect, Disconnect and Transparency ring out instead of stopping short, and the swipe ticks are softer. Six sound files differ from that pack and nothing else. To go back, flash that pack or the official firmware.",
    sha256: "eebd31d0c9e5c00b98200cd64d7e202ac24b20cb3f1ada0d53c5dd642584cccd",
    rightSha256: "5ceeab979532e408c210b606c421cac7cd9729af5335ffdf5f7a4d1d74f5dab6",
    bundledLeftUrl: "./firmware/S235_V31.6.235.138_ultra_chimes_TEST1_L_fota.bin?v=eebd31d0",
    bundledRightUrl: "./firmware/S235_V31.6.235.138_ultra_chimes_TEST1_R_fota.bin?v=5ceeab97",
    features: [
      "AirPods 2 V3E TB (S235) dual L+R",
      "Three chimes with a natural ending",
      "Softer swipe ticks",
      "Zero executable code changes",
      "Does not include iCloud Connect",
    ],
  },
  {
    id: "hr-m03-eq2-v012-ios27",
    modelId: "pro2-v53-hr",
    hrDeviceType: "A5G_BY_G23_M03_EQ2",
    version: "HR_M03_EQ2_V012.iOS27 (HR M03 EQ2 · iOS 27 Compatibility Patch)",
    chip: "AB1562AE",
    channel: "community-mod",
    experimental: true,
    notes:
      "Community iOS 27 compatibility patch by DDDIABLE (ported from Niaktou / NoRiCKaB3) built on official BullSuper A5G_BY_G23_M03_EQ2_012_20250715. Applies a minimal 18-byte negotiation patch (accepts 0x80 alongside 0x00) to fix iOS 27 pairing & playback. Strictly profile-locked to exact board A5G_BY_G23_M03_EQ2 (V12) — NEVER flash onto M05 (HR+) or M03_ST units.",
    sha256: "a5dd40a93ce9fbc0981c03fd744a606b39debcf738331d998f0b7e031145c39f",
    bundledUrl: "./firmware/HR_M03_EQ2_V012_iOS27_fota.bin?v=a5dd40a9",
    officialUrl: "https://github.com/DDDIABLE/hr-m03-eq2-ios27-patch",
    features: [
      "Fixes iOS 27 pairing & playback",
      "Exact profile lock: A5G_BY_G23_M03_EQ2",
      "18-byte minimal negotiation patch",
      "Community build by DDDIABLE",
    ],
    releaseNotes: [
      {
        title: "Compatibility & Safety",
        items: [
          "Targets ONLY HR earbuds reporting OTA profile A5G_BY_G23_M03_EQ2 (e.g. A5G_BY_G23_M03_EQ2_012_20250715_L). Studio blocks flashing onto M05 (HR+), M03_ST, or unknown HR boards.",
          "Confirmed working on iPhone 17 / iOS 27.1 and verified flashing directly through AirReps Studio. Firmware version remains V12 intentionally after flashing.",
        ],
      },
      {
        title: "Credits",
        items: [
          "Ported and packaged by DDDIABLE from Niaktou (HR+ V007) and NoRiCKaB3 (HR M03 ST V012).",
        ],
      },
    ],
  },
  {
    id: "hrplus-v007-ios27",
    modelId: "pro2-v53-hr",
    hrDeviceType: "A5G_BY_G23_M05_ST",
    version: "HRplus_V007.iOS27 (HR+ V5.3 M05 ST · iOS 27 Compatibility Patch)",
    chip: "AB1562AE",
    channel: "community-mod",
    experimental: true,
    notes:
      "Community iOS 27 compatibility patch by Niaktou built on official BullSuper A5G_BY_G23_M05_ST_007_20260122. Applies a minimal 18-byte negotiation patch (accepts 0x80 alongside 0x00) to fix iOS 27 pairing & playback. Strictly profile-locked to exact board A5G_BY_G23_M05_ST (V007) — NEVER flash onto M03_EQ2 or M03_ST units.",
    sha256: "b416a2ab0621b40e5977fe12e60b886148c804be43218ef3c6c6abeb1e1290fb",
    bundledUrl: "./firmware/HRplus_V007_iOS27_fota.bin?v=b416a2ab",
    officialUrl: "https://github.com/Niaktou/hrplus-ios27-patch",
    features: [
      "Fixes iOS 27 pairing & playback",
      "Exact profile lock: A5G_BY_G23_M05_ST",
      "18-byte minimal negotiation patch",
      "Community build by Niaktou",
    ],
    releaseNotes: [
      {
        title: "Compatibility & Safety",
        items: [
          "Targets ONLY Pro 2 V5.3 HR+ earbuds reporting OTA profile A5G_BY_G23_M05_ST (e.g. A5G_BY_G23_M05_ST_007_20260122_L). Studio blocks flashing onto M03_EQ2, M03_ST, or unknown HR boards.",
          "Validated on iPhone 17 / iOS 27.0 for initial pairing and stereo playback. Firmware version remains V007 intentionally after flashing.",
        ],
      },
      {
        title: "Credits",
        items: [
          "Created and published by Niaktou (github.com/Niaktou/hrplus-ios27-patch).",
        ],
      },
    ],
  },
  {
    id: "huilian-h2sultra-ultra-chimes",
    modelId: "pro2-v54-huilian",
    huilianProductMode: "H2S Ultra",
    version: "2312191611.ULTRA (H2S Ultra · 48 kHz AirPods Pro Chime Pack)",
    chip: "SL6801 (2 MB)",
    channel: "community-mod",
    advisories: ["chimesOnly"],
    experimental: true,
    notes:
      "Zero-code-edit 48 kHz AirPods Pro Chime Pack built on official StarFun H2S Ultra (2312191611, 6B34 / A3048, 2 MB SL6801). Replaces TONE chimes with padded 48 kHz AirPods Pro tones and mono 16-bit volume clicks while keeping FIRM, OTAP (0x1D2000), and PSMP (0x1FC000) strictly untouched. Preserves live EQ2P calibration automatically.",
    sha256: "f04c99178cb7dbd4a22b5d19f3eec44735cb8b7bed4e30573358f47f80431bca",
    bundledUrl: "./firmware/huilian_h2sultra_ultra_chimes.up?v=f04c9917",
    chimePreviews: [
      { label: "Connect", url: "./chimes/ultra/YFY_NT_Connect_or_InEar.mp3?v=82edc4e2" },
      { label: "Disconnect", url: "./chimes/ultra/YFY_NT_Disconnected.mp3?v=82edc4e2" },
      { label: "ANC On", url: "./chimes/ultra/YFY_NT_Noise_Anc_On.mp3?v=82edc4e2" },
      { label: "ANC Off", url: "./chimes/ultra/YFY_NT_Noise_Anc_Off.mp3?v=82edc4e2" },
      { label: "Transparency", url: "./chimes/ultra/YFY_NT_Noise_Trans.mp3?v=82edc4e2" },
      { label: "Adaptive", url: "./chimes/ultra/YFY_NT_Noise_Adaptive.mp3?v=82edc4e2" },
      { label: "Low Battery", url: "./chimes/ultra/YFY_NT_Low_Bat.mp3?v=82edc4e2" },
    ],
    features: [
      "48 kHz AirPods Pro Chime Pack",
      "Zero executable code edits (FIRM untouched)",
      "Exact lock: H2S Ultra · SL6801 · 2 MB",
      "Auto-preserves live EQ2P calibration",
      "Does not include iCloud Connect",
    ],
    releaseNotes: [
      {
        title: "Chimes & Safety",
        items: [
          "Replaces connect, disconnect, ANC on/off, Transparency, Adaptive, low battery, and stem slide clicks inside the Huilian TONE partition.",
          "FIRM, SENC, OTAP (0x1D2000), and PSMP (0x1FC000) remain bit-identical to official StarFun H2S Ultra 2312191611. Studio enforces live C0 83 OTAP/PSMP lock, product_mode lock, SL6801 chip lock, and >=50% battery before flashing.",
        ],
      },
    ],
  },
  {
    id: "huilian-h2sultra-stock",
    modelId: "pro2-v54-huilian",
    huilianProductMode: "H2S Ultra",
    version: "2312191611 (H2S Ultra · Official StarFun Stock)",
    chip: "SL6801 (2 MB)",
    channel: "official",
    notes:
      "Untouched official StarFun release for Huilian H2S Ultra (6B34-A3048, 2 MB SL6801, OTAP 0x1D2000 / PSMP 0x1FC000). Keep as a one-click stock revert.",
    sha256: "23b299fa9d683c080908c0c1cf5c1324231357a6525ca0f65d324f7fb158e770",
    bundledUrl: "./firmware/huilian_h2sultra_stock.up?v=23b299fa",
    features: [
      "Official StarFun H2S Ultra stock .up",
      "2 MB SL6801 (OTAP 0x1D2000 / PSMP 0x1FC000)",
      "One-click stock revert",
    ],
  },
  {
    id: "huilian-h2spro-ultra-chimes",
    modelId: "pro2-v54-huilian",
    huilianProductMode: "H2SPro",
    version: "2311131723.ULTRA (H2SPro · 48 kHz AirPods Pro Chime Pack)",
    chip: "SL6801 (2 MB)",
    channel: "community-mod",
    advisories: ["chimesOnly"],
    experimental: true,
    notes:
      "Zero-code-edit 48 kHz AirPods Pro Chime Pack built on official StarFun H2SPro (2311131723, 6B32 / A2698, 2 MB SL6801). Upgrades TONE chimes while keeping FIRM, SENC, SEN2, OTAP (0x1D2000), and PSMP (0x1FC000) strictly untouched.",
    sha256: "a6565e23a49ed1adced916dce490dbe811300068fcd218053ae715a5a778d6b5",
    bundledUrl: "./firmware/huilian_h2spro_ultra_chimes.up?v=a6565e23",
    chimePreviews: [
      { label: "Connect", url: "./chimes/ultra/YFY_NT_Connect_or_InEar.mp3?v=82edc4e2" },
      { label: "Disconnect", url: "./chimes/ultra/YFY_NT_Disconnected.mp3?v=82edc4e2" },
      { label: "ANC On", url: "./chimes/ultra/YFY_NT_Noise_Anc_On.mp3?v=82edc4e2" },
      { label: "ANC Off", url: "./chimes/ultra/YFY_NT_Noise_Anc_Off.mp3?v=82edc4e2" },
      { label: "Transparency", url: "./chimes/ultra/YFY_NT_Noise_Trans.mp3?v=82edc4e2" },
      { label: "Adaptive", url: "./chimes/ultra/YFY_NT_Noise_Adaptive.mp3?v=82edc4e2" },
      { label: "Low Battery", url: "./chimes/ultra/YFY_NT_Low_Bat.mp3?v=82edc4e2" },
    ],
    features: [
      "48 kHz AirPods Pro Chime Pack",
      "Zero executable code edits (FIRM untouched)",
      "Exact lock: H2SPro · SL6801 · 2 MB",
      "Auto-preserves live EQ2P calibration",
      "Does not include iCloud Connect",
    ],
  },
  {
    id: "huilian-h2spro-stock",
    modelId: "pro2-v54-huilian",
    huilianProductMode: "H2SPro",
    version: "2311131723 (H2SPro · Official StarFun Stock)",
    chip: "SL6801 (2 MB)",
    channel: "official",
    notes:
      "Untouched official StarFun release for Huilian H2SPro (6B32-A2698, 2 MB SL6801, OTAP 0x1D2000 / PSMP 0x1FC000). Keep as a one-click stock revert.",
    sha256: "b1eaf0cf6f4665ed6986f1106491bce4b0f7df7105b609c26c821d3f3d599ae4",
    bundledUrl: "./firmware/huilian_h2spro_stock.up?v=b1eaf0cf",
    features: [
      "Official StarFun H2SPro stock .up",
      "2 MB SL6801 (OTAP 0x1D2000 / PSMP 0x1FC000)",
      "One-click stock revert",
    ],
  },
  {
    id: "huilian-a10-ultra-chimes",
    modelId: "pro2-v54-huilian",
    huilianProductMode: "A10",
    version: "2311090955.ULTRA (A10 · 48 kHz AirPods Pro Chime Pack)",
    chip: "SL6801 (1 MB)",
    channel: "community-mod",
    advisories: ["chimesOnly"],
    experimental: true,
    notes:
      "Zero-code-edit 48 kHz AirPods Pro Chime Pack built on official StarFun A10 (2311090955, 1 MB SL6801). Upgrades TONE chimes and recomputes clean container CRCs while keeping FIRM, OTAP (0x0D2000), and PSMP (0x0FC000) strictly untouched.",
    sha256: "76e7abbe637d4a6d16baa9eb9ceb8640487b3cd90d625672099dcfd49f70dcd4",
    bundledUrl: "./firmware/huilian_a10_ultra_chimes.up?v=76e7abbe",
    chimePreviews: [
      { label: "Connect", url: "./chimes/ultra/YFY_NT_Connect_or_InEar.mp3?v=82edc4e2" },
      { label: "Disconnect", url: "./chimes/ultra/YFY_NT_Disconnected.mp3?v=82edc4e2" },
      { label: "ANC On", url: "./chimes/ultra/YFY_NT_Noise_Anc_On.mp3?v=82edc4e2" },
      { label: "ANC Off", url: "./chimes/ultra/YFY_NT_Noise_Anc_Off.mp3?v=82edc4e2" },
      { label: "Transparency", url: "./chimes/ultra/YFY_NT_Noise_Trans.mp3?v=82edc4e2" },
      { label: "Low Battery", url: "./chimes/ultra/YFY_NT_Low_Bat.mp3?v=82edc4e2" },
    ],
    features: [
      "48 kHz AirPods Pro Chime Pack",
      "Zero executable code edits (FIRM untouched)",
      "Exact lock: A10 · SL6801 · 1 MB",
      "Auto-preserves live EQ2P calibration",
      "Does not include iCloud Connect",
    ],
  },
  {
    id: "huilian-a10-stock",
    modelId: "pro2-v54-huilian",
    huilianProductMode: "A10",
    version: "2311090955 (A10 · Official StarFun Stock)",
    chip: "SL6801 (1 MB)",
    channel: "official",
    notes:
      "Untouched official StarFun release for Huilian A10 (1 MB SL6801, OTAP 0x0D2000 / PSMP 0x0FC000). Keep as a one-click stock revert.",
    sha256: "b088c716b8485a848de42c050c69b303d394948dc0bc5ce08f795314c63a57ca",
    bundledUrl: "./firmware/huilian_a10_stock.up?v=b088c716",
    features: [
      "Official StarFun A10 stock .up",
      "1 MB SL6801 (OTAP 0x0D2000 / PSMP 0x0FC000)",
      "One-click stock revert",
    ],
  },
  {
    id: "huilian-a8-ultra-chimes",
    modelId: "airpods4-v2-huilian",
    huilianProductMode: "A8",
    version: "2307011406.ULTRA (A8 · 48 kHz AirPods Pro Chime Pack)",
    chip: "SL6801 (1 MB)",
    channel: "community-mod",
    advisories: ["chimesOnly"],
    experimental: true,
    notes:
      "Zero-code-edit 48 kHz AirPods Pro Chime Pack built on official StarFun A8 (2307011406, 1 MB SL6801). Upgrades TONE chimes while keeping FIRM, OTAP (0x0D2000), and PSMP (0x0FC000) strictly untouched.",
    sha256: "9729e463d59ef4a82be8cf1da56160c3166fde969d55c721ab13e72e49704afe",
    bundledUrl: "./firmware/huilian_a8_ultra_chimes.up?v=9729e463",
    chimePreviews: [
      { label: "Connect", url: "./chimes/ultra/YFY_NT_Connect_or_InEar.mp3?v=82edc4e2" },
      { label: "Disconnect", url: "./chimes/ultra/YFY_NT_Disconnected.mp3?v=82edc4e2" },
      { label: "ANC On", url: "./chimes/ultra/YFY_NT_Noise_Anc_On.mp3?v=82edc4e2" },
      { label: "ANC Off", url: "./chimes/ultra/YFY_NT_Noise_Anc_Off.mp3?v=82edc4e2" },
      { label: "Transparency", url: "./chimes/ultra/YFY_NT_Noise_Trans.mp3?v=82edc4e2" },
      { label: "Low Battery", url: "./chimes/ultra/YFY_NT_Low_Bat.mp3?v=82edc4e2" },
    ],
    features: [
      "48 kHz AirPods Pro Chime Pack",
      "Zero executable code edits (FIRM untouched)",
      "Exact lock: A8 · SL6801 · 1 MB",
      "Auto-preserves live EQ2P calibration",
      "Does not include iCloud Connect",
    ],
  },
  {
    id: "huilian-a8-stock",
    modelId: "airpods4-v2-huilian",
    huilianProductMode: "A8",
    version: "2307011406 (A8 · Official StarFun Stock)",
    chip: "SL6801 (1 MB)",
    channel: "official",
    notes:
      "Untouched official StarFun release for Huilian A8 (1 MB SL6801, OTAP 0x0D2000 / PSMP 0x0FC000). Keep as a one-click stock revert.",
    sha256: "7de94c4dadd392e5feca41c7f2c3593c27fd25a84c59f4f624b529dc78a07037",
    bundledUrl: "./firmware/huilian_a8_stock.up?v=7de94c4d",
    features: [
      "Official StarFun A8 stock .up",
      "1 MB SL6801 (OTAP 0x0D2000 / PSMP 0x0FC000)",
      "One-click stock revert",
    ],
  },
  {
    id: "huilian-a6pro-ultra-chimes",
    modelId: "pro2-v54-huilian",
    huilianProductMode: "A6 Pro",
    version: "2307011406.ULTRA (A6 Pro · 48 kHz AirPods Pro Chime Pack)",
    chip: "SL6801 (1 MB)",
    channel: "community-mod",
    advisories: ["chimesOnly"],
    experimental: true,
    notes:
      "Zero-code-edit 48 kHz AirPods Pro Chime Pack built on official StarFun A6 Pro (2307011406, 1 MB SL6801). Upgrades TONE chimes while keeping FIRM, OTAP (0x0D2000), and PSMP (0x0FC000) strictly untouched.",
    sha256: "04fdca9d447882518feda4b5135dc104ecd641ca0566c509c718d91bd0b08b09",
    bundledUrl: "./firmware/huilian_a6pro_ultra_chimes.up?v=04fdca9d",
    chimePreviews: [
      { label: "Connect", url: "./chimes/ultra/YFY_NT_Connect_or_InEar.mp3?v=82edc4e2" },
      { label: "Disconnect", url: "./chimes/ultra/YFY_NT_Disconnected.mp3?v=82edc4e2" },
      { label: "ANC On", url: "./chimes/ultra/YFY_NT_Noise_Anc_On.mp3?v=82edc4e2" },
      { label: "ANC Off", url: "./chimes/ultra/YFY_NT_Noise_Anc_Off.mp3?v=82edc4e2" },
      { label: "Transparency", url: "./chimes/ultra/YFY_NT_Noise_Trans.mp3?v=82edc4e2" },
      { label: "Low Battery", url: "./chimes/ultra/YFY_NT_Low_Bat.mp3?v=82edc4e2" },
    ],
    features: [
      "48 kHz AirPods Pro Chime Pack",
      "Zero executable code edits (FIRM untouched)",
      "Exact lock: A6 Pro · SL6801 · 1 MB",
      "Auto-preserves live EQ2P calibration",
      "Does not include iCloud Connect",
    ],
  },
  {
    id: "huilian-a6pro-stock",
    modelId: "pro2-v54-huilian",
    huilianProductMode: "A6 Pro",
    version: "2307011406 (A6 Pro · Official StarFun Stock)",
    chip: "SL6801 (1 MB)",
    channel: "official",
    notes:
      "Untouched official StarFun release for Huilian A6 Pro (1 MB SL6801, OTAP 0x0D2000 / PSMP 0x0FC000). Keep as a one-click stock revert.",
    sha256: "65f06a6a024ddb95a41b9060b0caf6cd9edce3d4297f2dc237b98d791fea156d",
    bundledUrl: "./firmware/huilian_a6pro_stock.up?v=65f06a6a",
    features: [
      "Official StarFun A6 Pro stock .up",
      "1 MB SL6801 (OTAP 0x0D2000 / PSMP 0x0FC000)",
      "One-click stock revert",
    ],
  },
];

/** What the catalog lists: every known build except the test builds a newer one replaced. */
export const OFFERED_FIRMWARES: readonly CommunityFirmwareEntry[] = COMMUNITY_FIRMWARES.filter(
  (f) => !f.supersededBy,
);

/** The build that replaced this one, or null. */
export function replacementFor(
  entry: Pick<CommunityFirmwareEntry, "supersededBy"> | null | undefined,
): CommunityFirmwareEntry | null {
  return COMMUNITY_FIRMWARES.find((f) => f.id === entry?.supersededBy) ?? null;
}

const TESTER_BUILDS: ReadonlyMap<string, CommunityFirmwareEntry> = new Map(
  COMMUNITY_FIRMWARES.filter((f) => f.tester).flatMap((f) =>
    [f.sha256, f.rightSha256]
      .filter((sha): sha is string => Boolean(sha))
      .map((sha) => [sha.toLowerCase(), f] as const),
  ),
);

/** Which confirmation a tester build asks for: each text states what is known about that build. */
export function testerAckKeyFor(
  build: Pick<CommunityFirmwareEntry, "advisories"> | null | undefined,
):
  | "firmware.testerAck"
  | "firmware.testerAckOne"
  | "firmware.testerAckMax"
  | "firmware.testerAckMaxFew"
  | "firmware.testerAckRough" {
  if (build?.advisories?.includes("testerBuildOne")) return "firmware.testerAckOne";
  if (build?.advisories?.includes("testerBuildMax")) return "firmware.testerAckMax";
  if (build?.advisories?.includes("testerBuildMaxFew")) return "firmware.testerAckMaxFew";
  if (build?.advisories?.includes("testerRoughStart")) return "firmware.testerAckRough";
  return "firmware.testerAck";
}

/** The tester build a package is, however it was loaded, or null. */
export function testerBuildForSha(
  sha256: string | null | undefined,
): CommunityFirmwareEntry | null {
  return (sha256 && TESTER_BUILDS.get(sha256.toLowerCase())) || null;
}

/**
 * True when the device already runs the base version a tester build is made from. A version
 * that can't be read is a no. Suffixes such as `.CC` or `.ULTRA` name the same base.
 */
export function runsTesterBase(
  entry: Pick<CommunityFirmwareEntry, "tester">,
  deviceVersion: string | null | undefined,
): boolean {
  const base = readBaseVersion(deviceVersion);
  return Boolean(base && entry.tester?.fromVersions.includes(base));
}

/**
 * The version a tester build moves this device away from, when that isn't the one the file was
 * made from. The code is the same, but the device takes over the other version's number and tuning.
 */
export function testerVersionChange(
  entry: Pick<CommunityFirmwareEntry, "tester"> | null | undefined,
  deviceVersion: string | null | undefined,
): { from: string; to: string } | null {
  const from = readBaseVersion(deviceVersion);
  const to = entry?.tester?.fromVersions[0];
  return entry && from && to && from !== to && runsTesterBase(entry, from) ? { from, to } : null;
}

/**
 * The number Studio will show after installing this package, when that isn't simply the
 * package's own version. Null when the package's version is what appears.
 *
 * The AB1571AM models (310.1.x) report their whole tag, `.ULTRA.v1.7.0` included. The older
 * chips only report the bare number, so an installed ULTRA pack looks like the official build.
 * The vendor also names some of those files 310.6.x while the earbuds say 31.6.x: the 505.190
 * file and a pair showing 31.6.505.190 carry the same build time (AR-JJ4H9T), and so do 25.13's.
 */
export function shownVersionAfterUpdate(packageVersion: string | null | undefined): string | null {
  const base = readBaseVersion(packageVersion);
  if (!packageVersion || !base || base.startsWith("310.1.")) return null;
  const shown = base.replace(/^310\.6\./, "31.6.");
  return shown === packageVersion.trim().replace(/^V/i, "") ? null : shown;
}

/** `310.6.505.190` from `V310.6.505.190.ULTRA`, or null when there is no full version. */
export function readBaseVersion(version: string | null | undefined): string | null {
  return /^\s*V?(\d+\.\d+\.\d+\.\d+)(?![\d])/i.exec(version ?? "")?.[1] ?? null;
}
