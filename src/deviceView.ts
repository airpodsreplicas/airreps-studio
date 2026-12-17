import {
  COMMUNITY_FIRMWARES,
  SUPPORTED_MODELS,
  type AirRepsModelSpec,
  type ChipsetFamily,
} from "./lib/models";
import { normalizeHuilianProductMode } from "./lib/huilianFota";
import { resolveBluetrumAppleModel } from "./lib/bluetrum";
import type { HuilianDeviceInfo } from "./lib/huilian";
import { hrIcForChipCode, type HrDeviceInfo } from "./lib/hr";
import { hrProfileFamily } from "./lib/hrFota";
import type { Chipset, Session } from "./session";
import { resolveModel } from "./util";
import { deviceKey } from "./lib/deviceKey";

/** Chipset-agnostic snapshot of the connected earbuds, used by hero, QC card and tabs. */
export interface DeviceView {
  chipset: Chipset;
  /** Catalog chipset family (drives the yellow TB / blue Huilian / teal HR accents). */
  family: ChipsetFamily;
  model: AirRepsModelSpec | null;
  modelName: string;
  /** Large store render — hero showcases only. */
  image: string;
  /** Small Apple-style white SVG glyph — inline icons and diagrams. */
  iconSvg: string;
  /** Rounded chipset app logo. */
  chipIcon: string;
  chipLabel: string;
  firmware: string | null;
  sdk: string | null;
  buildDate: string | null;
  serial: string | null;
  btName: string | null;
  modelNumber: string | null;
  mac: string | null;
  battery: {
    left: number | null;
    right: number | null;
    case: number | null;
    /** True when the device reported real left/right values (not just primary/partner). */
    hasLR: boolean;
    primary: number | null;
    partner: number | null;
  };
  linked: boolean;
  /** True for single-unit over-ear headsets (e.g. AB1561M AirPods Max H20/H21/H22/H23/H230). */
  singleUnit: boolean;
  verifiedLabel: string;
  isDemo: boolean;
  /**
   * Huilian and HR: the product mode (Huilian) or OTA board profile / chip code (HR) the
   * earbuds reported when Studio does not know which model it is (`""` when they reported
   * none). `null` whenever the model is known.
   */
  unrecognizedModelCode: string | null;
}

/**
 * Huilian `product_mode` values (normalized) with a known model. Built from the catalog's
 * `huilianProductMode` locks, the only product modes the repo ties to a model. A mode that
 * two models claimed would be left out rather than guessed.
 */
export const HUILIAN_PRODUCT_MODE_MODELS: ReadonlyMap<string, string> = (() => {
  const byMode = new Map<string, Set<string>>();
  for (const f of COMMUNITY_FIRMWARES) {
    if (!f.huilianProductMode) continue;
    const mode = normalizeHuilianProductMode(f.huilianProductMode);
    if (!byMode.has(mode)) byMode.set(mode, new Set());
    byMode.get(mode)!.add(f.modelId);
  }
  const table = new Map<string, string>();
  for (const [mode, ids] of byMode) {
    if (ids.size === 1) table.set(mode, [...ids][0]);
  }
  return table;
})();

/** `AB1562AE` → `AB1562`: the silicon line, without the package/revision letters. */
const icLine = (ic: string | null | undefined) =>
  /^(AB\d{4})/i.exec((ic ?? "").trim())?.[1]?.toUpperCase() ?? null;

/**
 * HR OTA profile families with a known model, and the silicon line their catalog builds
 * target. Built from the catalog's `hrDeviceType` locks, the only profiles the repo ties to a
 * model (`A5G_BY_G23` → AirPods Pro 2 V5.3 / V5.2 HR on AB1562AE). A family that two models
 * claimed would be left out rather than guessed.
 */
export const HR_PROFILE_FAMILY_MODELS: ReadonlyMap<
  string,
  { modelId: string; icLine: string | null }
> = (() => {
  const byFamily = new Map<string, { ids: Set<string>; lines: Set<string | null> }>();
  for (const f of COMMUNITY_FIRMWARES) {
    if (!f.hrDeviceType) continue;
    const family = hrProfileFamily(f.hrDeviceType);
    if (!family) continue;
    if (!byFamily.has(family)) byFamily.set(family, { ids: new Set(), lines: new Set() });
    const e = byFamily.get(family)!;
    e.ids.add(f.modelId);
    e.lines.add(icLine(f.chip));
  }
  const table = new Map<string, { modelId: string; icLine: string | null }>();
  for (const [family, { ids, lines }] of byFamily) {
    if (ids.size !== 1) continue;
    table.set(family, { modelId: [...ids][0], icLine: lines.size === 1 ? [...lines][0] : null });
  }
  return table;
})();

/**
 * Which HR (BullSuper) model the connected earbuds are, or `null` with the code to show when
 * Studio cannot tell.
 *
 * The OTA profile (`VER=`) decides when it has one: a family from the catalog table, as long
 * as the `AT+CB` chip code does not name another silicon line. An unlisted profile, such as
 * `A6E_BY_G02_*` on AB1563E, is unrecognised. Without a profile, only an ANC-class AB1562A*
 * chip code keeps the Pro 2 V5.3 label HR units have always had.
 */
export function resolveHrModel(
  info: Pick<HrDeviceInfo, "otaVersion" | "chipCode">,
): { model: AirRepsModelSpec | null; code: string } {
  const byId = (id: string) => SUPPORTED_MODELS.find((m) => m.id === id) ?? null;
  const ic = hrIcForChipCode(info.chipCode);
  const family = hrProfileFamily(info.otaVersion);
  if (family) {
    const parts = (info.otaVersion ?? "").trim().toUpperCase().split("_").filter(Boolean);
    const profile = parts.slice(0, 5).join("_");
    const known = HR_PROFILE_FAMILY_MODELS.get(family);
    if (known && (!ic || !known.icLine || icLine(ic) === known.icLine)) {
      return { model: byId(known.modelId), code: profile };
    }
    return { model: null, code: profile };
  }
  if (ic && /^AB1562A/.test(ic)) return { model: byId("pro2-v53-hr"), code: "" };
  return { model: null, code: (info.chipCode ?? "").trim().toUpperCase() };
}

/**
 * Which Huilian model the connected earbuds are, or `null` when Studio cannot tell.
 *
 * In order: the Pro 3 chip and names; a product mode from the catalog table; the Apple
 * names and model numbers some firmware reports instead of a product mode. Anything else,
 * such as an unlisted product mode that merely contains "Pro", is unrecognised: Studio
 * does not guess a model from a substring.
 */
export function resolveHuilianModel(
  info: Pick<HuilianDeviceInfo, "productModel" | "productType"> & {
    chipModel?: string;
  },
): AirRepsModelSpec | null {
  const raw = (info.productModel ?? "").trim();
  const p = raw.toLowerCase();
  const c = (info.chipModel ?? "").toLowerCase();
  const byId = (id: string) => SUPPORTED_MODELS.find((m) => m.id === id) ?? null;
  // AirPods Pro 3 V7/V6 Huilian uses the H3Pro / 377H3 chip, even when firmware still reports
  // generic productType "03" ("AirPods Pro") or productModel "AirPods Pro" without "3".
  if (
    /pro\s*3|\bv7\b|\bv6\b|a306[345]/i.test(p) ||
    /\bh3\s*pro\b|377\s*h3|\bh3\b/i.test(c)
  ) {
    return byId("pro3-v7-huilian");
  }
  const known = HUILIAN_PRODUCT_MODE_MODELS.get(normalizeHuilianProductMode(raw));
  if (known) return byId(known);
  // Apple names and model numbers, matched whole. Pro 3 is already handled above.
  if (/^airpods\s*4$/.test(p) || /^a305\d$/.test(p)) {
    return byId("airpods4-v2-huilian");
  }
  if (/^airpods\s*pro(\s*2)?$/.test(p)) {
    return byId("pro2-v54-huilian");
  }
  return null;
}

export function describeSession(s: Session): DeviceView {
  if (s.chipset === "bluetrum") {
    const i = s.info;
    // Identify the AirPods shell ONLY when hardware PnP ProductID (macOS Bridge SDP)
    // or BLE Device Information (0x180A) reported it. Never guess from EQ?# alone.
    const shell = resolveBluetrumAppleModel({
      vendorId: 0x004c,
      productId: i.appleProductId,
      modelNumber: i.modelNumber,
    });
    return {
      chipset: "bluetrum",
      family: "bluetrum",
      model: null,
      modelName: shell?.name ?? "Bluetrum earbuds",
      image: shell?.image ?? "./buds/airpods.svg",
      iconSvg: shell?.iconSvg ?? "./buds/airpods.svg",
      chipIcon: "./chips/bluetrum.svg",
      chipLabel: `${i.chipModel} · SPP`,
      firmware: i.firmwareVersion || null,
      sdk:
        i.eqCaps.protocolVersion === 1
          ? `EQ1* (Q27 · ${i.eqCaps.maxBands}-band)`
          : `EQ0* (Q23 · ${i.eqCaps.maxBands}-band)`,
      buildDate: null,
      serial: null,
      btName: null,
      modelNumber: shell?.modelNumber ?? i.modelNumber ?? null,
      mac: i.btAddress,
      battery: {
        left: null,
        right: null,
        case: null,
        hasLR: false,
        primary: null,
        partner: null,
      },
      linked: i.twsConnected,
      singleUnit: false,
      verifiedLabel: i.fot?.superTws
        ? "Bluetrum SPP + FOT_SUPER_TWS verified"
        : "Bluetrum EQ?# SPP handshake verified",
      isDemo: s.kind === "demo",
      unrecognizedModelCode: null,
    };
  }
  if (s.chipset === "hr") {
    const i = s.info;
    const { model, code } = resolveHrModel(i);
    return {
      chipset: "hr",
      family: "airoha-hr",
      model,
      // Unrecognised: a neutral name and a generic picture, never another model's.
      modelName: model?.name ?? (code ? `HR earbuds (${code})` : "HR earbuds"),
      image: model?.image ?? "./buds/airpods.svg",
      iconSvg: model?.iconSvg ?? "./buds/airpods.svg",
      chipIcon: model?.chipIcon ?? "./chips/bullsuper.png",
      chipLabel: i.chipModel,
      firmware: i.firmwareVersion || null,
      sdk: null,
      buildDate: null,
      serial: i.serial || null,
      btName: i.bluetoothName || null,
      modelNumber: null,
      mac: null,
      battery: {
        left: i.batteryLeft,
        right: i.batteryRight,
        case: i.batteryCase,
        hasLR: i.batteryLeft !== null || i.batteryRight !== null,
        primary: i.batteryLeft,
        partner: i.batteryRight,
      },
      linked: i.leftConnected && i.rightConnected,
      singleUnit: false,
      verifiedLabel: "BullSuper HR AT+CB handshake verified",
      isDemo: s.kind === "demo",
      unrecognizedModelCode: model ? null : code,
    };
  }
  if (s.chipset === "huilian") {
    const i = s.info;
    const model = resolveHuilianModel(i);
    const code = (i.productModel ?? "").trim();
    return {
      chipset: "huilian",
      family: "huilian",
      model,
      // Unrecognised: a neutral name and a generic picture, never another model's.
      modelName: model?.name ?? (code ? `Huilian earbuds (${code})` : "Huilian earbuds"),
      image: model?.image ?? "./buds/airpods.svg",
      iconSvg: model?.iconSvg ?? "./buds/airpods.svg",
      chipIcon: model?.chipIcon ?? "./chips/starfun.png",
      chipLabel: `Huilian ${i.chipModel} · StarFun`,
      firmware: i.firmwareVersion || null,
      sdk: null,
      buildDate: null,
      serial: i.serial || null,
      btName: i.bluetoothName || null,
      modelNumber: i.productModel || null,
      mac: i.btAddress || null,
      battery: {
        left: i.batteryLeft,
        right: i.batteryRight,
        case: i.batteryCase,
        hasLR: i.batteryLeft !== null || i.batteryRight !== null,
        primary: i.batteryLeft,
        partner: i.batteryRight,
      },
      linked: i.leftConnected && i.rightConnected,
      singleUnit: false,
      verifiedLabel: "Huilian LFSR handshake verified",
      isDemo: s.kind === "demo",
      unrecognizedModelCode: model ? null : code,
    };
  }
  const i = s.info;
  const model = resolveModel(i.firmwareVersion, {
    isAirPodsMax: s.settings.isAirPodsMax,
    modelNumber: i.modelNumber,
    sdkVersion: i.sdkVersion,
    buildInfo: i.buildInfo,
    fotaCompany: i.fotaCompany,
    fotaModule: i.fotaModule,
  });
  // One model card can cover several chips. Prefer an explicit module ID
  // from the connected hardware and strip board details such as _ENC+_L.
  // This is descriptive only and never feeds firmware compatibility gates.
  const chip = /^(AB15[5678]\d[A-Z0-9]{0,3})(?:_|$)/i.exec(i.fotaModule?.trim() ?? "")?.[1].toUpperCase();
  const build = i.buildInfo.find((x) => /\d{4}\/\d{2}\/\d{2}/.test(x)) ?? null;
  const singleUnit = Boolean(
    (s.settings.isAirPodsMax || model?.category === "max") &&
      (!i.peer || (i.batteryLeft === null) !== (i.batteryRight === null)),
  );
  return {
    chipset: "yfy",
    family: model?.chipset ?? "airoha-yfy",
    model,
    modelName: model?.name ?? "YFY Airoha earbuds",
    image: model?.image ?? "./buds/airpods-pro-3.png",
    iconSvg: model?.iconSvg ?? "./buds/airpods-pro.svg",
    chipIcon: model?.chipIcon ?? "./chips/flycc.png",
    chipLabel: chip ? `Airoha ${chip} · YFY` : model?.chipLabel ?? "Airoha · YFY",
    firmware: i.firmwareVersion,
    sdk: i.sdkVersion?.replace("IoT_SDK_for_BT_Audio_", "") ?? null,
    buildDate: build ? build.slice(0, 10) : null,
    serial: i.serial,
    btName: i.bluetoothName,
    modelNumber: i.modelNumber,
    mac: null,
    battery: {
      left: i.batteryLeft,
      right: i.batteryRight,
      case: i.batteryCase,
      hasLR: i.batteryLeft !== null || i.batteryRight !== null,
      primary: i.batteryAgent,
      partner: i.batteryPartner,
    },
    linked: Boolean(i.peer),
    singleUnit,
    verifiedLabel: "YFY 0x2100 handshake verified",
    isDemo: s.kind === "demo",
    unrecognizedModelCode: null,
  };
}

/** Hashed per-device key for local-only data (battery history, setup overview). */
export function sessionDeviceKey(s: Session, view: DeviceView = describeSession(s)): string {
  return deviceKey({
    chipset: s.chipset,
    isDemo: view.isDemo,
    demoProfile: s.demoProfile,
    mac: view.mac,
    serial: view.serial,
    btName: view.btName,
    modelName: view.modelName,
    chipLabel: view.chipLabel,
  });
}
