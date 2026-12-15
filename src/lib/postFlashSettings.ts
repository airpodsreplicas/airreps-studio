/**
 * Keeps the earbuds' settings across a firmware update.
 *
 * A YFY firmware update rewrites the settings area of NVDM from the package's template,
 * so everything stored there returns to its default: the name, and settings such as
 * Hey Siri (FlyCC's "Voice Control", setting 2, NVKEY 0xFB09, default off), gestures,
 * noise control and EQ. Studio saves a settings backup right before an update and, the
 * next time the same earbuds connect, names what the update reset and offers to restore
 * it. The backup stays in this browser only.
 */

import type { DeviceInfo, YfySettings } from "./yfy";
import {
  backupSettingsFromCurrent,
  parseSettingsBackup,
  serializeSettingsBackup,
  type SettingsBackupSettings,
  type SettingsBackupSnapshot,
} from "./settingsBackup";
import { isFactoryName } from "./identityGuard";

const KEY = "studio.settingsBeforeUpdate";
/** An offer older than this belongs to a long-forgotten update. */
const MAX_AGE_MS = 14 * 24 * 3600 * 1000;

export interface PreFlashSettings {
  savedAt: number;
  /** Serial and model the earbuds reported when the backup was taken. */
  serial: string | null;
  modelNumber: string | null;
  snapshot: SettingsBackupSnapshot;
}

/**
 * What a user sees for each group of settings. Several stored values make up one control
 * (left and right gestures, the ANC mode and its filter), and the list names controls.
 */
export const RESET_GROUPS = [
  "heySiri",
  "inEarDetection",
  "popup",
  "gestures",
  "noiseControl",
  "eq",
  "gameMode",
  "windNoise",
  "pressFeel",
  "spatial",
  "caseChime",
  "endCall",
  "touchWhileWorn",
  "inEarSensitivity",
  "leftRightAdapt",
  "conversationAwareness",
  "headGestures",
  "multipoint",
] as const;
export type ResetGroup = (typeof RESET_GROUPS)[number];

const GROUP_OF: Record<keyof SettingsBackupSettings, ResetGroup> = {
  heySiri: "heySiri",
  inEarDetection: "inEarDetection",
  popupEnabled: "popup",
  doubleTapL: "gestures",
  doubleTapR: "gestures",
  pressL: "gestures",
  pressR: "gestures",
  tripleTapL: "gestures",
  tripleTapR: "gestures",
  fiveTapL: "gestures",
  fiveTapR: "gestures",
  ancMode: "noiseControl",
  ancFilter: "noiseControl",
  adaptiveAnc: "noiseControl",
  vividTransparency: "noiseControl",
  eqPresetIndex: "eq",
  gameMode: "gameMode",
  windNoiseReduction: "windNoise",
  windSensitivity: "windNoise",
  pressSensitivityL: "pressFeel",
  pressSensitivityR: "pressFeel",
  pressSpeed: "pressFeel",
  holdDuration: "pressFeel",
  headTracking: "spatial",
  caseChime: "caseChime",
  endCall: "endCall",
  touchWhileWorn: "touchWhileWorn",
  inEarSensitivityL: "inEarSensitivity",
  inEarSensitivityR: "inEarSensitivity",
  leftRightAdapt: "leftRightAdapt",
  conversationAwareness: "conversationAwareness",
  headGestures: "headGestures",
  headGestureAcceptShake: "headGestures",
  empEnabled: "multipoint",
  empMode: "multipoint",
};

export interface SettingsResetReport {
  /** Controls whose saved value differs from what the earbuds report now. */
  reset: ResetGroup[];
  /** Controls that were saved but the connected firmware does not offer: never written. */
  unsupported: ResetGroup[];
  /** The saved name, when the earbuds now report a different one. */
  name: string | null;
  /** Hey Siri / Voice Control was on before the update and is off now. */
  heySiriTurnedOff: boolean;
}

const byGroupOrder = (a: ResetGroup, b: ResetGroup) =>
  RESET_GROUPS.indexOf(a) - RESET_GROUPS.indexOf(b);

/** Compare a saved backup with the settings the earbuds report now. Pure. */
export function settingsResetReport(
  saved: SettingsBackupSnapshot,
  current: YfySettings,
  currentName: string | null,
): SettingsResetReport {
  const now = backupSettingsFromCurrent(current);
  const reset = new Set<ResetGroup>();
  const unsupported = new Set<ResetGroup>();
  for (const key of Object.keys(saved.settings) as Array<keyof SettingsBackupSettings>) {
    const before = saved.settings[key];
    if (before === undefined) continue;
    const group = GROUP_OF[key];
    if (!group) continue;
    const after = now[key];
    if (after === undefined) unsupported.add(group);
    else if (after !== before) reset.add(group);
  }
  // A control counts as unsupported only when none of its values can be written.
  for (const g of reset) unsupported.delete(g);
  const savedName = saved.device.bluetoothName;
  const name =
    savedName && !isFactoryName(savedName) && savedName !== (currentName ?? "").trim()
      ? savedName
      : null;
  return {
    reset: [...reset].sort(byGroupOrder),
    unsupported: [...unsupported].sort(byGroupOrder),
    name,
    heySiriTurnedOff: saved.settings.heySiri === true && now.heySiri === false,
  };
}

/** True when the report has anything to restore. */
export function hasResetSettings(report: SettingsResetReport): boolean {
  return report.reset.length > 0 || report.name !== null;
}

/** Save a backup taken right before an update. Storage errors are ignored. */
export function savePreFlashSettings(
  snapshot: SettingsBackupSnapshot,
  info: Pick<DeviceInfo, "serial" | "modelNumber">,
  now = Date.now(),
): void {
  try {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        savedAt: now,
        serial: info.serial ?? null,
        modelNumber: info.modelNumber ?? null,
        snapshot: JSON.parse(serializeSettingsBackup(snapshot)),
      }),
    );
  } catch {
    // Storage unavailable (private mode): the restore offer just won't appear.
  }
}

/** The saved backup, or null when there is none, it is stale or it does not parse. */
export function loadPreFlashSettings(now = Date.now()): PreFlashSettings | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<PreFlashSettings> & { snapshot?: unknown };
    if (typeof v.savedAt !== "number" || now - v.savedAt > MAX_AGE_MS || now < v.savedAt) {
      return null;
    }
    // Same validation as a backup file the user loads by hand.
    const snapshot = parseSettingsBackup(JSON.stringify(v.snapshot));
    return {
      savedAt: v.savedAt,
      serial: typeof v.serial === "string" ? v.serial : null,
      modelNumber: typeof v.modelNumber === "string" ? v.modelNumber : null,
      snapshot,
    };
  } catch {
    return null;
  }
}

export function clearPreFlashSettings(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Whether a saved backup belongs to the connected earbuds. A serial both sides report
 * decides; otherwise the model numbers must agree. Unknown on both counts is no match.
 */
export function preFlashSettingsMatch(
  saved: Pick<PreFlashSettings, "serial" | "modelNumber">,
  info: Pick<DeviceInfo, "serial" | "modelNumber">,
): boolean {
  if (saved.serial && info.serial) return saved.serial === info.serial;
  if (saved.modelNumber && info.modelNumber) return saved.modelNumber === info.modelNumber;
  return false;
}
