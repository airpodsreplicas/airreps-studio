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
import { extractProjectCode } from "./fota";
import { detectPeqChipFamily } from "./peq";
import {
  backupSettingsFromCurrent,
  parseSettingsBackup,
  SETTINGS_BACKUP_FORMAT,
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
  serial: string;
  project: string;
  id: string;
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

type Identity = Pick<DeviceInfo, "serial" | "modelNumber" | "firmwareVersion" | "fotaCompany">;

// Session counters restart on page load. Only suppress the originating connection
// in the page which captured it, never a new page whose counter also starts at 1.
let origin: { id: string; session: number } | null = null;

function projectOf(info: Identity): string | null {
  const company = extractProjectCode(info.fotaCompany);
  const version = extractProjectCode(info.firmwareVersion);
  if (company && version && company !== version) return null;
  return company ?? version;
}

function usableSerial(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9]{6,24}$/i.test(value) && !/^(.)\1+$/.test(value);
}

/** Snapshot only the controls listed in the offer. Avoid extra Bluetooth traffic
 * during preflight. Raw DSP and custom preset data stay in manual backups only. */
export function capturePreFlashSettings(info: DeviceInfo, current: YfySettings): SettingsBackupSnapshot {
  return {
    format: SETTINGS_BACKUP_FORMAT,
    version: 1,
    createdAt: new Date().toISOString(),
    device: {
      chipset: "yfy",
      chipFamily: detectPeqChipFamily([info.sdkVersion, ...info.buildInfo, info.fotaModule].join(" ")),
      firmwareVersion: info.firmwareVersion,
      sdkVersion: info.sdkVersion,
      modelNumber: info.modelNumber,
      bluetoothName: isFactoryName(info.bluetoothName) ? null : info.bluetoothName,
    },
    settings: backupSettingsFromCurrent(current),
  };
}

/** Publish the captured controls only after commit succeeds. Storage is optional. */
export function savePreFlashSettings(
  snapshot: SettingsBackupSnapshot,
  info: Identity,
  now = Date.now(),
  sessionId?: number,
): boolean {
  const project = projectOf(info);
  if (!project || !usableSerial(info.serial)) return false;
  try {
    const id = crypto.randomUUID();
    const record: PreFlashSettings = {
      id, savedAt: now, serial: info.serial, project,
      modelNumber: info.modelNumber,
      snapshot: parseSettingsBackup(JSON.stringify(snapshot)),
    };
    localStorage.setItem(KEY, JSON.stringify(record));
    origin = sessionId === undefined ? null : { id, session: sessionId };
    return true;
  } catch {
    return false;
  }
}

export function loadPreFlashSettings(now = Date.now()): PreFlashSettings | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<PreFlashSettings>;
    if (typeof v.savedAt !== "number" || !Number.isSafeInteger(v.savedAt) ||
        now - v.savedAt > MAX_AGE_MS || now < v.savedAt) {
      if (localStorage.getItem(KEY) === raw) localStorage.removeItem(KEY);
      return null;
    }
    if (!usableSerial(v.serial) || typeof v.id !== "string" || !v.id ||
        typeof v.project !== "string" || !v.project) return null;
    const snapshot = parseSettingsBackup(JSON.stringify(v.snapshot));
    if (snapshot.dsp || snapshot.customPeqSlots || snapshot.device.modelNumber !== v.modelNumber) return null;
    const versionProject = extractProjectCode(snapshot.device.firmwareVersion);
    if (versionProject && versionProject !== v.project) return null;
    return {
      id: v.id, savedAt: v.savedAt, serial: v.serial, project: v.project,
      modelNumber: snapshot.device.modelNumber, snapshot,
    };
  } catch {
    return null;
  }
}

export function clearPreFlashSettings(saved: PreFlashSettings): void {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw && JSON.parse(raw)?.id === saved.id) localStorage.removeItem(KEY);
  } catch {
    // Browser storage may be unavailable.
  }
}

/** A model alone cannot identify a pair. When identifiers change or cannot
 * be confirmed, leave the manual backup workflow available instead. */
export function preFlashSettingsMatch(
  saved: PreFlashSettings,
  info: Identity,
  sessionId?: number,
): boolean {
  if (origin?.id === saved.id && origin.session === sessionId) return false;
  return usableSerial(info.serial) && saved.serial === info.serial &&
    saved.project === projectOf(info) && saved.modelNumber === info.modelNumber;
}
