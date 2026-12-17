/**
 * A stable, non-identifying key for "this pair of earbuds", used to keep per-device
 * local data (battery history, dismissed setup overview). The raw address, serial or
 * name never reaches storage: only a short FNV-1a hash of them does.
 */

export function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

export interface DeviceKeyInput {
  chipset: string;
  isDemo: boolean;
  demoProfile?: string | null;
  mac?: string | null;
  serial?: string | null;
  btName?: string | null;
  modelName?: string | null;
  chipLabel?: string | null;
}

export function deviceKey(d: DeviceKeyInput): string {
  if (d.isDemo) return `demo-${d.chipset}-${d.demoProfile ?? "default"}`;
  const id =
    d.mac?.trim().toUpperCase() ||
    d.serial?.trim() ||
    d.btName?.trim() ||
    `${d.modelName ?? ""}|${d.chipLabel ?? ""}`;
  return `${d.chipset}-${fnv1a(`${d.chipset}|${id}`)}`;
}
