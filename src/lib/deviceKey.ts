/**
 * Keys for per-device local data (battery history, setup overview, personal tuning).
 *
 * Only the Bluetooth address, then the serial, identify a pair well enough to persist
 * data under. The name and model are never enough on their own: replica pairs often
 * share names and models, and the Identity tab can rewrite names. Serials can be
 * cloned too, so the address always wins when the earbuds report one.
 *
 * Raw identifiers never reach storage: keys carry only a short FNV-1a hash.
 */
import type { Session } from "../session";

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
  /** Bluetooth (classic / EDR) address. */
  mac?: string | null;
  serial?: string | null;
}

/** A Bluetooth address that identifies something: 6 bytes, not all 00 or all FF. */
export function normalizeAddress(raw: string | null | undefined): string | null {
  const hex = (raw ?? "").replace(/[^0-9a-f]/gi, "").toUpperCase();
  if (hex.length !== 12 || /^0+$/.test(hex) || /^F+$/.test(hex)) return null;
  return hex;
}

/** A serial worth keying on: not blank, not a placeholder of one repeated character. */
export function normalizeSerial(raw: string | null | undefined): string | null {
  const s = (raw ?? "").trim().toUpperCase();
  if (s.length < 4 || /^(.)\1*$/.test(s) || /^(UNKNOWN|NULL|NONE|N\/A)$/.test(s)) return null;
  return s;
}

/**
 * Stable key from an address (preferred) or serial, or `null` when neither is usable.
 * Demo sessions get a fixed key so demo data stays apart from real pairs.
 */
export function stableDeviceKeyFrom(d: DeviceKeyInput): string | null {
  if (d.isDemo) return `demo-${d.chipset}-${d.demoProfile ?? "default"}`;
  const mac = normalizeAddress(d.mac);
  if (mac) return `${d.chipset}-a${fnv1a(`${d.chipset}|addr|${mac}`)}`;
  const serial = normalizeSerial(d.serial);
  if (serial) return `${d.chipset}-s${fnv1a(`${d.chipset}|serial|${serial}`)}`;
  return null;
}

function sessionIdentifiers(s: Session): { mac: string | null; serial: string | null } {
  switch (s.chipset) {
    case "huilian":
      return { mac: s.info.btAddress || null, serial: s.info.serial || null };
    case "bluetrum":
      return { mac: s.info.btAddress, serial: null };
    case "hr":
      return { mac: null, serial: s.info.serial || null };
    default:
      return { mac: null, serial: s.info.serial };
  }
}

/**
 * Shared rule for anything persisted per pair: key on the Bluetooth address, then the
 * serial; `null` means "don't persist, keep it in memory for this session".
 */
export function stableDeviceKey(session: Session): string | null {
  return stableDeviceKeyFrom({
    chipset: session.chipset,
    isDemo: session.kind === "demo",
    demoProfile: session.demoProfile,
    ...sessionIdentifiers(session),
  });
}

/**
 * Looser key for harmless per-pair UI state (the dismissed setup overview): the stable
 * key when there is one, otherwise a hash of model-level details. Pairs that share
 * those details then share the state, which only means one overview is skipped.
 */
export function uiDeviceKey(
  session: Session,
  fallback: { modelName?: string | null; chipLabel?: string | null; btName?: string | null },
): string {
  return (
    stableDeviceKey(session) ??
    `${session.chipset}-u${fnv1a(
      `${session.chipset}|${fallback.btName ?? ""}|${fallback.modelName ?? ""}|${fallback.chipLabel ?? ""}`,
    )}`
  );
}
