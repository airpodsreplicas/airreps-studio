/**
 * What a connected pair supports, derived only from what the app already knows:
 * the chip family, the catalog model's capability flags and the settings flags the
 * earbuds reported. No extra device traffic.
 */
import type { AirRepsModelSpec } from "./models";

export type CapabilityId =
  | "noise"
  | "popup"
  | "gestures"
  | "inEar"
  | "eq"
  | "findMe"
  | "battery"
  | "identity"
  | "firmware"
  | "personalSound";

/** Where a feature lives: a tab, or the device card at the top ("hero"). */
export type CapabilityTarget = "controls" | "eq" | "identity" | "firmware" | "hero";

export interface CapabilityItem {
  id: CapabilityId;
  target: CapabilityTarget;
  available: boolean;
  /** Optional extra step (shown last, never counted as "missing"). */
  optional?: boolean;
}

export interface CapabilityInput {
  chipset: "yfy" | "huilian" | "hr" | "bluetrum";
  model: AirRepsModelSpec | null;
  /** YFY settings flags when connected to a YFY pair. */
  yfy?: { inEarDetectionSupported: boolean } | null;
}

export function deriveCapabilities(input: CapabilityInput): CapabilityItem[] {
  const { chipset, model } = input;
  const caps = model?.capabilities;
  const yfy = chipset === "yfy";
  const bluetrum = chipset === "bluetrum";

  const noise = yfy ? (caps?.ancControls ?? true) : true;
  const popup = yfy ? (caps?.popup ?? true) : !bluetrum;
  const gestures = yfy ? (caps?.stemRemap ?? true) : !bluetrum;
  const inEar = yfy ? Boolean(input.yfy?.inEarDetectionSupported) : !bluetrum;
  // Custom EQ: TigerBuilder, Huilian (custom or built-in presets) and Bluetrum; not HR.
  const eq = yfy ? (caps?.eq10Band ?? true) : chipset !== "hr";
  const findMe = yfy && caps?.findMe !== false;
  const battery = !bluetrum;
  const firmware = yfy ? (caps?.fota ?? true) : true;

  const items: CapabilityItem[] = [
    { id: "noise", target: "controls", available: noise },
    { id: "popup", target: "controls", available: popup },
    { id: "gestures", target: "controls", available: gestures },
    { id: "inEar", target: "controls", available: inEar },
    { id: "eq", target: "eq", available: eq },
    { id: "findMe", target: "hero", available: findMe },
    { id: "battery", target: "hero", available: battery },
    { id: "identity", target: "identity", available: true },
    { id: "firmware", target: "firmware", available: firmware },
  ];
  if (eq) items.push({ id: "personalSound", target: "eq", available: true, optional: true });
  return items;
}
