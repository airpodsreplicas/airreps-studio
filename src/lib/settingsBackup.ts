/**
 * One-click pre-flash settings backup & post-flash restore for TigerBuilder / Airoha (YFY) earbuds.
 *
 * Captures user-configurable YFY settings, Pro DSP NVKEYs (A2DP latency `0xE440`,
 * chime volume `0xE084`, ANC/Transparency gain trim `0xE1E0`), Bluetooth name (`0xF203`),
 * and saved custom PEQ coefficient NVKEYs (`0xE42C..0xE42F` on AB157x / `0xF27C..0xF27F` on AB1562)
 * into a versioned JSON snapshot.
 *
 * Intentionally excludes serial numbers (`0xFB01`) so restoring a preferences snapshot
 * never overwrites another unit's hardware identity.
 */

import {
  A2DP_LATENCY_BOUNDS,
  ANC_GAIN_BOUNDS,
  CHIME_VOLUME_MAX_LEVEL,
  NVKEY_ANC_STATUS,
  parseAncRuntimeGain,
  readA2dpLatency,
  readAncRuntimeGain,
  readChimeVolume,
  setAncRuntimeGain,
  setChimeVolume,
  snapA2dpLatencyMs,
  writeA2dpLatency,
} from "./dspControls";
import { isFactoryName } from "./identityGuard";
import {
  getPeqNvkeyMap,
  MissingEarlierPeqGroupError,
  parsePeqAudioPathSubsetKey,
  parsePeqGroups,
  preparePeqGroupUpdate,
  upsertPeqSubsetNvkey,
  type PeqChipFamily,
  type PeqController,
} from "./peq";
import { RACE_CMD, RaceTimeoutError, buildWriteNvkeyFrame, type RaceClient } from "./race";
import {
  YFY_SETTING_ID,
  type AncMode,
  type DeviceInfo,
  type EmpSwitchMode,
  type EndCallMode,
  type HeadTrackingMode,
  type YfyDevice,
  type YfySettings,
} from "./yfy";

export const SETTINGS_BACKUP_FORMAT = "airreps-studio-backup-v1" as const;

export interface CustomPeqSlotBackup {
  slot: 1 | 2 | 3 | 4;
  /** Exact raw Airoha PEQ NVKEY coefficient payload in lowercase hex. */
  coefHex: string;
}

export interface SettingsBackupSettings {
  popupEnabled?: boolean;
  inEarDetection?: boolean;
  heySiri?: boolean;
  doubleTapL?: number;
  doubleTapR?: number;
  pressL?: number;
  pressR?: number;
  tripleTapL?: number;
  tripleTapR?: number;
  fiveTapL?: number;
  fiveTapR?: number;
  ancMode?: AncMode;
  ancFilter?: 1 | 2 | 3;
  eqPresetIndex?: number;
  gameMode?: boolean;
  windNoiseReduction?: boolean;
  windSensitivity?: number;
  pressSensitivityL?: number;
  pressSensitivityR?: number;
  pressSpeed?: number;
  holdDuration?: number;
  headTracking?: HeadTrackingMode;
  caseChime?: boolean;
  endCall?: EndCallMode;
  adaptiveAnc?: boolean;
  vividTransparency?: boolean;
  touchWhileWorn?: boolean;
  inEarSensitivityL?: number;
  inEarSensitivityR?: number;
  leftRightAdapt?: boolean;
  conversationAwareness?: boolean;
  headGestures?: boolean;
  headGestureAcceptShake?: boolean;
  empEnabled?: boolean;
  empMode?: EmpSwitchMode;
}

export interface SettingsBackupDsp {
  a2dpLatency?: { normalMs: number; gameMs: number };
  chimeVolumeLevel?: number;
  ancRuntimeGain?: { ancGainDb: number; passthruGainDb: number };
}

export interface SettingsBackupSnapshot {
  format: typeof SETTINGS_BACKUP_FORMAT;
  version: 1;
  createdAt: string;
  device: {
    chipset: "yfy";
    chipFamily: PeqChipFamily;
    firmwareVersion: string | null;
    sdkVersion: string | null;
    modelNumber: string | null;
    bluetoothName: string | null;
  };
  settings: SettingsBackupSettings;
  dsp?: SettingsBackupDsp;
  customPeqSlots?: CustomPeqSlotBackup[];
}

export interface RestoreBackupOptions {
  /** Also restore the saved Bluetooth name when non-factory and different (default: true). */
  restoreBluetoothName?: boolean;
  /** Also restore custom PEQ NVKEY slots when chip families match (default: true). */
  restoreCustomPeq?: boolean;
}

export interface RestoreBackupResult {
  settings: YfySettings;
  bluetoothNameRestored: string | null;
  restored: string[];
  unchanged: string[];
  skipped: string[];
  failed: Array<{ item: string; error: string }>;
}

const VALID_ANC_MODES = new Set<AncMode>([
  "off",
  "anc",
  "transparency",
  "adaptive",
]);
const VALID_HEAD_TRACKING = new Set<HeadTrackingMode>([
  "off",
  "head-tracked",
  "fixed",
]);
const VALID_EMP_MODES = new Set<EmpSwitchMode>(["smart", "normal"]);

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex: string): Uint8Array {
  if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length % 2 !== 0) {
    throw new Error("Invalid hex payload in backup.");
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/**
 * Structurally validate an Airoha PEQ coefficient NVKEY payload before storing or
 * writing to flash (`0xE42C..0xE42F` / `0xF27C..0xF27F`):
 *   `[numRates: u16 LE][reserved=0: u16 LE]` followed by `numRates` blocks of
 *   `[rateId: u16 LE][shortCount: u16 LE][numBands: i16 LE][coef shorts...]`
 *   where `shortCount === numBands * 10 + 3` and total consumed bytes match exactly.
 */
export function isValidAirohaPeqBlob(bytes: Uint8Array | null): bytes is Uint8Array {
  if (!bytes || bytes.length < 14 || bytes.length > 1024) return false;
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const numRates = dv.getUint16(0, true);
  const reserved = dv.getUint16(2, true);
  if (numRates < 1 || numRates > 4 || reserved !== 0) return false;

  let offset = 4;
  for (let r = 0; r < numRates; r++) {
    if (offset + 6 > bytes.length) return false;
    const rateId = dv.getUint16(offset, true);
    const shortCount = dv.getUint16(offset + 2, true);
    offset += 4;
    const blockBytes = shortCount * 2;
    if (rateId === 0 || rateId > 16 || shortCount < 3 || offset + blockBytes > bytes.length) {
      return false;
    }
    const numBands = dv.getInt16(offset, true);
    if (numBands < 0 || numBands > 12 || shortCount !== numBands * 10 + 3) {
      return false;
    }
    offset += blockBytes;
  }
  return offset === bytes.length;
}

function isPopulatedPeqBlob(bytes: Uint8Array | null): bytes is Uint8Array {
  return isValidAirohaPeqBlob(bytes);
}

function bytesEqual(a: Uint8Array | null, b: Uint8Array): boolean {
  if (!a || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function assertOptionalBool(
  obj: Record<string, unknown>,
  key: string,
): boolean | undefined {
  const v = obj[key];
  if (v === undefined) return undefined;
  if (typeof v !== "boolean") {
    throw new Error(`Invalid boolean field "${key}" in settings backup.`);
  }
  return v;
}

function assertOptionalInt(
  obj: Record<string, unknown>,
  key: string,
  min: number,
  max: number,
): number | undefined {
  const v = obj[key];
  if (v === undefined) return undefined;
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) {
    throw new Error(
      `Invalid integer field "${key}" in settings backup (expected ${min}..${max}).`,
    );
  }
  return v;
}

/**
 * Capture a portable JSON snapshot of all user-configurable TigerBuilder / Airoha settings,
 * Pro DSP NVKEYs, Bluetooth name, and saved custom PEQ slots.
 */
export async function captureYfySettingsBackup(
  yfy: YfyDevice,
  race: RaceClient,
  peq: PeqController,
  info: DeviceInfo,
): Promise<SettingsBackupSnapshot> {
  const current = await yfy.readSettings();
  if (!current) {
    throw new Error("Could not read current settings from earbuds.");
  }

  const chipFamily = await peq.resolveChipFamily();
  const s: SettingsBackupSettings = {
    popupEnabled: current.popupEnabled,
    doubleTapL: current.doubleTapL,
    doubleTapR: current.doubleTapR,
    pressL: current.pressL,
    pressR: current.pressR,
    tripleTapL: current.tripleTapL,
    tripleTapR: current.tripleTapR,
    ancMode: current.ancMode,
    ancFilter: (current.ancFilter === 2 || current.ancFilter === 3
      ? current.ancFilter
      : 1) as 1 | 2 | 3,
    eqPresetIndex: current.eqPresetIndex,
  };

  if (current.inEarDetectionSupported) s.inEarDetection = current.inEarDetection;
  if (current.heySiriSupported) s.heySiri = current.heySiri;
  if (current.fiveTapSupported) {
    s.fiveTapL = current.fiveTapL;
    s.fiveTapR = current.fiveTapR;
  }
  if (current.gameModeSupported) s.gameMode = current.gameMode;
  if (current.windNoiseSupported) {
    s.windNoiseReduction = current.windNoiseReduction;
  }
  if (current.windSensitivitySupported) {
    s.windSensitivity = current.windSensitivity;
  }
  if (current.pressSensitivitySupported) {
    s.pressSensitivityL = current.pressSensitivityL;
    s.pressSensitivityR = current.pressSensitivityR;
  }
  if (current.pressTimingSupported) {
    s.pressSpeed = current.pressSpeed;
    s.holdDuration = current.holdDuration;
  }
  if (current.headTrackingSupported) s.headTracking = current.headTracking;
  if (current.caseChimeSupported) s.caseChime = current.caseChime;
  if (current.endCallSupported) s.endCall = current.endCall;
  if (current.adaptiveAncSupported) s.adaptiveAnc = current.adaptiveAnc;
  if (current.vividTransparencySupported) {
    s.vividTransparency = current.vividTransparency;
  }
  if (current.touchWhileWornSupported) s.touchWhileWorn = current.touchWhileWorn;
  if (current.inEarSensitivitySupported) {
    s.inEarSensitivityL = current.inEarSensitivityL;
    s.inEarSensitivityR = current.inEarSensitivityR;
  }
  if (current.leftRightAdaptSupported) s.leftRightAdapt = current.leftRightAdapt;
  if (current.conversationAwarenessSupported) {
    s.conversationAwareness = current.conversationAwareness;
  }
  if (current.headGesturesSupported) {
    s.headGestures = current.headGestures;
    s.headGestureAcceptShake = current.headGestureAcceptShake;
  }
  if (current.empSwitchSupported && current.empEnabled !== null) {
    s.empEnabled = current.empEnabled;
  }
  if (current.empModeSupported) s.empMode = current.empMode;

  const dsp: SettingsBackupDsp = {};
  if (chipFamily === "ab157x") {
    try {
      const latency = await readA2dpLatency(race);
      dsp.a2dpLatency = { normalMs: latency.normalMs, gameMs: latency.gameMs };
    } catch {
      // Optional on older chipsets
    }
    try {
      const chime = await readChimeVolume(race);
      dsp.chimeVolumeLevel = chime.level;
    } catch {
      // Optional on older chipsets
    }
    try {
      const rawAnc = await race.readNvkey(NVKEY_ANC_STATUS, 1500);
      if (rawAnc && rawAnc.length >= 8) {
        const gain = parseAncRuntimeGain(rawAnc);
        dsp.ancRuntimeGain = {
          ancGainDb: gain.ancGainDb,
          passthruGainDb: gain.passthruGainDb,
        };
      }
    } catch {
      // Optional on older chipsets
    }
  }

  const map = getPeqNvkeyMap(chipFamily);
  const customPeqSlots: CustomPeqSlotBackup[] = [];
  for (const slot of [1, 2, 3, 4] as const) {
    try {
      const raw = await race.readNvkey(map.customCoefBase + (slot - 1), 1200);
      if (isPopulatedPeqBlob(raw)) {
        customPeqSlots.push({ slot, coefHex: bytesToHex(raw) });
      }
    } catch {
      // Slot absent or unreadable
    }
  }

  if (race.localReadTimedOut) {
    throw new Error("Backup incomplete. Reconnect the earbuds and export the settings again.");
  }

  const btName =
    info.bluetoothName && !isFactoryName(info.bluetoothName)
      ? info.bluetoothName.trim()
      : null;

  return {
    format: SETTINGS_BACKUP_FORMAT,
    version: 1,
    createdAt: new Date().toISOString(),
    device: {
      chipset: "yfy",
      chipFamily,
      firmwareVersion: info.firmwareVersion ?? null,
      sdkVersion: info.sdkVersion ?? null,
      modelNumber: info.modelNumber ?? null,
      bluetoothName: btName,
    },
    settings: s,
    ...(Object.keys(dsp).length > 0 ? { dsp } : {}),
    ...(customPeqSlots.length > 0 ? { customPeqSlots } : {}),
  };
}

/** Serialize a settings backup snapshot to formatted JSON. */
export function serializeSettingsBackup(
  snapshot: SettingsBackupSnapshot,
): string {
  return JSON.stringify(snapshot, null, 2);
}

/** Strictly parse and validate an AirReps Studio settings backup JSON string. */
export function parseSettingsBackup(rawText: string): SettingsBackupSnapshot {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error("Backup file is not valid JSON.");
  }

  if (!isPlainObject(parsed)) {
    throw new Error("Backup file must contain a JSON object.");
  }
  if (parsed.format !== SETTINGS_BACKUP_FORMAT || parsed.version !== 1) {
    throw new Error(
      `Unsupported backup format (expected "${SETTINGS_BACKUP_FORMAT}" v1).`,
    );
  }
  if (typeof parsed.createdAt !== "string" || !parsed.createdAt.trim()) {
    throw new Error("Backup file is missing a valid createdAt timestamp.");
  }
  if (!isPlainObject(parsed.device)) {
    throw new Error("Backup file is missing device metadata.");
  }
  if (parsed.device.chipset !== "yfy") {
    throw new Error("Only TigerBuilder / Airoha (YFY) backups are supported.");
  }
  const chipFamily = parsed.device.chipFamily;
  if (chipFamily !== "ab157x" && chipFamily !== "ab1562") {
    throw new Error("Backup file has an unrecognized chipFamily.");
  }

  const btNameRaw = parsed.device.bluetoothName;
  if (btNameRaw !== null && btNameRaw !== undefined && typeof btNameRaw !== "string") {
    throw new Error("Invalid device.bluetoothName in backup.");
  }
  const bluetoothName =
    typeof btNameRaw === "string" && btNameRaw.trim().length > 0
      ? btNameRaw.trim()
      : null;
  if (
    bluetoothName !== null &&
    (new TextEncoder().encode(bluetoothName).length > 32 ||
      bluetoothName.includes("\0"))
  ) {
    throw new Error("Backup Bluetooth name exceeds 32 UTF-8 bytes or contains NUL.");
  }

  if (!isPlainObject(parsed.settings)) {
    throw new Error("Backup file is missing the settings section.");
  }
  const rawS = parsed.settings;
  const settings: SettingsBackupSettings = {};

  const assign = <K extends keyof SettingsBackupSettings>(
    key: K,
    val: SettingsBackupSettings[K] | undefined,
  ) => {
    if (val !== undefined) settings[key] = val;
  };

  assign("popupEnabled", assertOptionalBool(rawS, "popupEnabled"));
  assign("inEarDetection", assertOptionalBool(rawS, "inEarDetection"));
  assign("heySiri", assertOptionalBool(rawS, "heySiri"));
  assign("doubleTapL", assertOptionalInt(rawS, "doubleTapL", 0, 255));
  assign("doubleTapR", assertOptionalInt(rawS, "doubleTapR", 0, 255));
  assign("pressL", assertOptionalInt(rawS, "pressL", 0, 255));
  assign("pressR", assertOptionalInt(rawS, "pressR", 0, 255));
  assign("tripleTapL", assertOptionalInt(rawS, "tripleTapL", 0, 255));
  assign("tripleTapR", assertOptionalInt(rawS, "tripleTapR", 0, 255));
  assign("fiveTapL", assertOptionalInt(rawS, "fiveTapL", 0, 255));
  assign("fiveTapR", assertOptionalInt(rawS, "fiveTapR", 0, 255));
  assign("eqPresetIndex", assertOptionalInt(rawS, "eqPresetIndex", 0, 15));
  assign("gameMode", assertOptionalBool(rawS, "gameMode"));
  assign("windNoiseReduction", assertOptionalBool(rawS, "windNoiseReduction"));
  assign("windSensitivity", assertOptionalInt(rawS, "windSensitivity", 0, 2));
  assign("pressSensitivityL", assertOptionalInt(rawS, "pressSensitivityL", 1, 100));
  assign("pressSensitivityR", assertOptionalInt(rawS, "pressSensitivityR", 1, 100));
  assign("pressSpeed", assertOptionalInt(rawS, "pressSpeed", 0, 2));
  assign("holdDuration", assertOptionalInt(rawS, "holdDuration", 0, 2));
  assign("caseChime", assertOptionalBool(rawS, "caseChime"));
  assign("adaptiveAnc", assertOptionalBool(rawS, "adaptiveAnc"));
  assign("vividTransparency", assertOptionalBool(rawS, "vividTransparency"));
  assign("touchWhileWorn", assertOptionalBool(rawS, "touchWhileWorn"));
  assign("inEarSensitivityL", assertOptionalInt(rawS, "inEarSensitivityL", 0, 100));
  assign("inEarSensitivityR", assertOptionalInt(rawS, "inEarSensitivityR", 0, 100));
  assign("leftRightAdapt", assertOptionalBool(rawS, "leftRightAdapt"));
  assign(
    "conversationAwareness",
    assertOptionalBool(rawS, "conversationAwareness"),
  );
  assign("headGestures", assertOptionalBool(rawS, "headGestures"));
  assign(
    "headGestureAcceptShake",
    assertOptionalBool(rawS, "headGestureAcceptShake"),
  );
  assign("empEnabled", assertOptionalBool(rawS, "empEnabled"));

  if (rawS.ancMode !== undefined) {
    if (typeof rawS.ancMode !== "string" || !VALID_ANC_MODES.has(rawS.ancMode as AncMode)) {
      throw new Error("Invalid ancMode in settings backup.");
    }
    settings.ancMode = rawS.ancMode as AncMode;
  }
  if (rawS.ancFilter !== undefined) {
    const f = assertOptionalInt(rawS, "ancFilter", 1, 3);
    if (f !== undefined) settings.ancFilter = f as 1 | 2 | 3;
  }
  if (rawS.headTracking !== undefined) {
    if (
      typeof rawS.headTracking !== "string" ||
      !VALID_HEAD_TRACKING.has(rawS.headTracking as HeadTrackingMode)
    ) {
      throw new Error("Invalid headTracking mode in settings backup.");
    }
    settings.headTracking = rawS.headTracking as HeadTrackingMode;
  }
  if (rawS.endCall !== undefined) {
    const ec = assertOptionalInt(rawS, "endCall", 0, 1);
    if (ec !== undefined) settings.endCall = ec as EndCallMode;
  }
  if (rawS.empMode !== undefined) {
    if (
      typeof rawS.empMode !== "string" ||
      !VALID_EMP_MODES.has(rawS.empMode as EmpSwitchMode)
    ) {
      throw new Error("Invalid empMode in settings backup.");
    }
    settings.empMode = rawS.empMode as EmpSwitchMode;
  }

  let dsp: SettingsBackupDsp | undefined;
  if (parsed.dsp !== undefined) {
    if (!isPlainObject(parsed.dsp)) {
      throw new Error("Invalid dsp section in settings backup.");
    }
    const nextDsp: SettingsBackupDsp = {};
    if (parsed.dsp.a2dpLatency !== undefined) {
      if (!isPlainObject(parsed.dsp.a2dpLatency)) {
        throw new Error("Invalid dsp.a2dpLatency in settings backup.");
      }
      const normalMs = parsed.dsp.a2dpLatency.normalMs;
      const gameMs = parsed.dsp.a2dpLatency.gameMs;
      if (
        typeof normalMs !== "number" ||
        !Number.isFinite(normalMs) ||
        normalMs < A2DP_LATENCY_BOUNDS.normalMinMs ||
        normalMs > A2DP_LATENCY_BOUNDS.normalMaxMs ||
        typeof gameMs !== "number" ||
        !Number.isFinite(gameMs) ||
        gameMs < A2DP_LATENCY_BOUNDS.gameMinMs ||
        gameMs > A2DP_LATENCY_BOUNDS.gameMaxMs
      ) {
        throw new Error("dsp.a2dpLatency values are out of safe bounds.");
      }
      nextDsp.a2dpLatency = {
        normalMs: snapA2dpLatencyMs(
          normalMs,
          A2DP_LATENCY_BOUNDS.normalMinMs,
          A2DP_LATENCY_BOUNDS.normalMaxMs,
        ),
        gameMs: snapA2dpLatencyMs(
          gameMs,
          A2DP_LATENCY_BOUNDS.gameMinMs,
          A2DP_LATENCY_BOUNDS.gameMaxMs,
        ),
      };
    }
    if (parsed.dsp.chimeVolumeLevel !== undefined) {
      const level = assertOptionalInt(
        parsed.dsp,
        "chimeVolumeLevel",
        0,
        CHIME_VOLUME_MAX_LEVEL,
      );
      if (level !== undefined) nextDsp.chimeVolumeLevel = level;
    }
    if (parsed.dsp.ancRuntimeGain !== undefined) {
      if (!isPlainObject(parsed.dsp.ancRuntimeGain)) {
        throw new Error("Invalid dsp.ancRuntimeGain in settings backup.");
      }
      const ancGainDb = parsed.dsp.ancRuntimeGain.ancGainDb;
      const passthruGainDb = parsed.dsp.ancRuntimeGain.passthruGainDb;
      if (
        typeof ancGainDb !== "number" ||
        !Number.isFinite(ancGainDb) ||
        ancGainDb < ANC_GAIN_BOUNDS.ancMinDb ||
        ancGainDb > ANC_GAIN_BOUNDS.ancMaxDb ||
        typeof passthruGainDb !== "number" ||
        !Number.isFinite(passthruGainDb) ||
        passthruGainDb < ANC_GAIN_BOUNDS.passthruMinDb ||
        passthruGainDb > ANC_GAIN_BOUNDS.passthruMaxDb
      ) {
        throw new Error("dsp.ancRuntimeGain values are out of safe bounds.");
      }
      nextDsp.ancRuntimeGain = { ancGainDb, passthruGainDb };
    }
    if (Object.keys(nextDsp).length > 0) dsp = nextDsp;
  }

  let customPeqSlots: CustomPeqSlotBackup[] | undefined;
  if (parsed.customPeqSlots !== undefined) {
    if (!Array.isArray(parsed.customPeqSlots)) {
      throw new Error("Invalid customPeqSlots array in settings backup.");
    }
    const seen = new Set<number>();
    customPeqSlots = [];
    for (const item of parsed.customPeqSlots) {
      if (!isPlainObject(item)) {
        throw new Error("Invalid entry in customPeqSlots.");
      }
      const slot = item.slot;
      const coefHex = item.coefHex;
      if (
        typeof slot !== "number" ||
        !Number.isInteger(slot) ||
        slot < 1 ||
        slot > 4 ||
        seen.has(slot)
      ) {
        throw new Error("customPeqSlots entries must have unique slots 1..4.");
      }
      if (typeof coefHex !== "string" || coefHex.length < 28 || coefHex.length > 2048) {
        throw new Error(`Invalid PEQ coefficient blob for Slot ${slot}.`);
      }
      const decoded = hexToBytes(coefHex);
      if (!isValidAirohaPeqBlob(decoded)) {
        throw new Error(
          `Slot ${slot} PEQ payload failed Airoha binary header validation.`,
        );
      }
      seen.add(slot);
      customPeqSlots.push({
        slot: slot as 1 | 2 | 3 | 4,
        coefHex: coefHex.toLowerCase(),
      });
    }
  }

  return {
    format: SETTINGS_BACKUP_FORMAT,
    version: 1,
    createdAt: parsed.createdAt,
    device: {
      chipset: "yfy",
      chipFamily,
      firmwareVersion:
        typeof parsed.device.firmwareVersion === "string"
          ? parsed.device.firmwareVersion
          : null,
      sdkVersion:
        typeof parsed.device.sdkVersion === "string"
          ? parsed.device.sdkVersion
          : null,
      modelNumber:
        typeof parsed.device.modelNumber === "string"
          ? parsed.device.modelNumber
          : null,
      bluetoothName,
    },
    settings,
    ...(dsp ? { dsp } : {}),
    ...(customPeqSlots && customPeqSlots.length > 0 ? { customPeqSlots } : {}),
  };
}

// A settings-only or partial backup can select a slot without rewriting it.
// Verify the target registration and coefficients independently on each bud.
async function readExistingGroup(
  read: (key: number) => Promise<Uint8Array | null>,
  family: PeqChipFamily,
  index: number,
) {
  const map = getPeqNvkeyMap(family);
  const path = await read(map.audioPath);
  if (!path) return null;
  const groups = await read(parsePeqAudioPathSubsetKey(path, map.groupBase));
  if (!groups || groups.length < 2) return null;
  const group = parsePeqGroups(groups)[index - 1];
  if (!group?.byteLength) return null;
  const coefficients = new Map<number, Uint8Array>();
  for (let offset = 2; offset < group.byteLength; offset += 4) {
    const key = group.getUint16(offset, true);
    if (key >= map.coefBase && key < map.customCoefBase) continue;
    const slot = key - map.customCoefBase + 1;
    if (slot < 1 || slot > 4) return null;
    if (coefficients.has(slot)) continue;
    const bytes = await read(key);
    if (!isValidAirohaPeqBlob(bytes)) return null;
    coefficients.set(slot, bytes);
  }
  const phases = new Uint8Array(group.buffer, group.byteOffset, group.byteLength);
  return { phases, coefficients };
}

/**
 * Diff-based, capability-gated restore of a TigerBuilder / Airoha settings backup.
 *
 * Restores custom PEQ slots (when chipFamily matches) BEFORE `eqPresetIndex` so
 * custom EQ presets (e.g. Preset 5) are registered in `0xE402` / `0xF234` prior to
 * selecting them.
 */
export async function restoreYfySettingsBackup(
  snapshot: SettingsBackupSnapshot,
  yfy: YfyDevice,
  race: RaceClient,
  peq: PeqController,
  options: RestoreBackupOptions = {},
): Promise<RestoreBackupResult> {
  return peq.withPresetWrite(() => restoreSettings(snapshot, yfy, race, peq, options));
}

async function restoreSettings(
  snapshot: SettingsBackupSnapshot,
  yfy: YfyDevice,
  race: RaceClient,
  peq: PeqController,
  options: RestoreBackupOptions,
): Promise<RestoreBackupResult> {
  let current = await yfy.readSettings();
  if (!current) {
    throw new Error("Could not read current settings from earbuds.");
  }

  const restored: string[] = [];
  const unchanged: string[] = [];
  const skipped: string[] = [];
  const failed: Array<{ item: string; error: string }> = [];

  const assertConnected = () => {
    if (!race.transport.connected) {
      throw new Error("Earbuds disconnected during settings restore.");
    }
  };

  const runSetting = async (
    label: string,
    supported: boolean,
    differs: boolean,
    fn: () => Promise<YfySettings>,
    verify?: (next: YfySettings) => boolean,
  ) => {
    assertConnected();
    if (!supported) {
      skipped.push(label);
      return;
    }
    if (!differs) {
      unchanged.push(label);
      return;
    }
    try {
      const next = await fn();
      current = next;
      if (verify && !verify(next)) {
        failed.push({
          item: label,
          error: "Firmware did not confirm the updated value.",
        });
        return;
      }
      restored.push(label);
    } catch (e) {
      assertConnected();
      failed.push({
        item: label,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  };

  const s = snapshot.settings;
  const peer = await race.getPeerDestination();
  const targetFamily = await peq.resolveChipFamily();

  const confirmedKeys = new Set<number>();
  const requestedKeys = new Set<number>();
  let requestedGroupMismatch = false;
  const failuresBeforeSlots = failed.length;

  // 1. Restore custom PEQ slots BEFORE selecting eqPresetIndex so registered custom slots exist.
  if (
    options.restoreCustomPeq !== false &&
    snapshot.customPeqSlots &&
    snapshot.customPeqSlots.length > 0
  ) {
    assertConnected();
    if (targetFamily !== snapshot.device.chipFamily) {
      skipped.push(
        `Custom PEQ slots (chip mismatch: backup ${snapshot.device.chipFamily} vs device ${targetFamily})`,
      );
    } else {
      const map = getPeqNvkeyMap(targetFamily);
      // Each phase in the requested group can reference a different slot.
      // Keep that evidence even if a later timeout prevents another table read.
      let requestedGroup: Uint8Array | undefined;
      const rememberGroup = (table: Uint8Array) => {
        if (!s.eqPresetIndex) return;
        const group = parsePeqGroups(table)[s.eqPresetIndex - 1];
        if (!group) return;
        const phases = new Uint8Array(group.buffer, group.byteOffset, group.byteLength);
        if (requestedGroup && !bytesEqual(requestedGroup, phases)) {
          requestedGroupMismatch = true;
          return;
        }
        requestedGroup = phases;
        for (let offset = 2; offset < group.byteLength; offset += 4) {
          const key = group.getUint16(offset, true);
          if (key >= map.customCoefBase && key < map.customCoefBase + 4) requestedKeys.add(key);
        }
      };
      const pendingRelays = new Map<number, {
        subsetNvkey: number;
        groupIndex: number;
        item: string;
        error: string;
      }>();
      const confirmRegistrations = (subsetNvkey: number, groups: Uint8Array) => {
        for (const [key, pending] of pendingRelays) {
          if (pending.subsetNvkey !== subsetNvkey) continue;
          const match = upsertPeqSubsetNvkey(groups, key);
          if (match.added || match.groupIndex !== pending.groupIndex) continue;
          if (match.groupIndex === s.eqPresetIndex) rememberGroup(groups);
          confirmedKeys.add(key);
          restored.push(pending.item);
          pendingRelays.delete(key);
        }
      };
      // Backup slot order can differ from registration order. Defer only before
      // any write, and stop rotating once a full pass makes no progress.
      const slots = [...snapshot.customPeqSlots];
      let deferred = 0;
      while (slots.length) {
        const entry = slots.shift()!;
        assertConnected();
        const label = `Custom EQ Slot ${entry.slot}`;
        try {
          const coefBytes = hexToBytes(entry.coefHex);
          if (!isValidAirohaPeqBlob(coefBytes)) {
            throw new Error("Invalid Airoha PEQ coefficient header.");
          }
          const nvkey = map.customCoefBase + (entry.slot - 1);
          const existingCoef = await race.readNvkey(nvkey, 1200);
          const updatedSubset = await preparePeqGroupUpdate(race, map, nvkey, peer, pendingRelays);
          deferred = 0;
          const { subsetNvkey, partner } = updatedSubset;
          if (updatedSubset.groupIndex === s.eqPresetIndex) {
            rememberGroup(updatedSubset.bytes);
            if (partner && !updatedSubset.relay) rememberGroup(partner);
          }
          // A lost reply can hide a successful write until the next read.
          if (partner) confirmRegistrations(subsetNvkey, partner);

          const writeCoef = !bytesEqual(existingCoef, coefBytes);
          const relayCoef = peer && (writeCoef || !bytesEqual(await race.readPeerNvkey(nvkey, peer), coefBytes));
          if (!writeCoef && !relayCoef && !updatedSubset.added && !updatedSubset.relay) {
            confirmedKeys.add(nvkey);
            unchanged.push(label);
            continue;
          }

          if (writeCoef) {
            const ok = await race.writeNvkey(nvkey, coefBytes);
            if (!ok) throw new Error(`Earbuds rejected NVKEY 0x${nvkey.toString(16)}`);
          }
          if (peer && relayCoef) {
            await race.relayFrame(
              buildWriteNvkeyFrame(nvkey, coefBytes),
              peer,
              RACE_CMD.NVKEY_WRITE,
              2000,
            );
          }

          if (updatedSubset.added) {
            const subOk = await race.writeNvkey(
              subsetNvkey, updatedSubset.bytes, undefined, writeCoef || Boolean(relayCoef),
            ).catch(async (error) => {
              if (!(error instanceof RaceTimeoutError)) throw error;
              const actual = await race.readNvkey(subsetNvkey);
              if (!bytesEqual(actual, updatedSubset.bytes)) throw error;
              return true;
            });
            if (!subOk) {
              throw new Error(
                `Earbuds rejected PEQ group NVKEY 0x${subsetNvkey.toString(16)}`,
              );
            }
          }
          if (peer && updatedSubset.relay) {
            try {
              await race.relayFrame(
                buildWriteNvkeyFrame(subsetNvkey, updatedSubset.relay),
                peer,
                RACE_CMD.NVKEY_WRITE,
                2000,
              );
            } catch (e) {
              assertConnected();
              pendingRelays.set(nvkey, {
                subsetNvkey,
                groupIndex: updatedSubset.groupIndex,
                item: label,
                error: e instanceof Error ? e.message : String(e),
              });
              continue;
            }
            confirmRegistrations(subsetNvkey, updatedSubset.relay);
          }

          confirmedKeys.add(nvkey);
          restored.push(label);
        } catch (e) {
          assertConnected();
          if (e instanceof MissingEarlierPeqGroupError && deferred < slots.length) {
            slots.push(entry);
            deferred++;
            continue;
          }
          failed.push({
            item: label,
            error: e instanceof Error ? e.message : String(e),
          });
        }
      }
      // A timeout on the last write leaves no subsequent slot to confirm it.
      if (peer && pendingRelays.size) {
        const keys = new Set(Array.from(pendingRelays.values(), (slot) => slot.subsetNvkey));
        for (const key of keys) {
          try {
            const groups = await race.readPeerNvkey(key, peer);
            if (groups) confirmRegistrations(key, groups);
          } catch {
            // Keep the original relay error if readback fails or is malformed.
            assertConnected();
          }
        }
      }
      for (const { item, error } of pendingRelays.values()) {
        failed.push({ item, error });
      }
    }
  }

  const slotFailed = failed.length > failuresBeforeSlots;

  // 2. Restore Pro DSP NVKEYs (AB157x-only: 0xE440 latency, 0xE084 chime volume, 0xE1E0 ANC gain trim).
  if (snapshot.dsp) {
    assertConnected();
    if (targetFamily !== "ab157x") {
      skipped.push(
        `Pro DSP NVKEYs (AB157x only; connected device is ${targetFamily})`,
      );
    } else {
      if (snapshot.dsp.a2dpLatency) {
        assertConnected();
        const target = snapshot.dsp.a2dpLatency;
        try {
          const cur = await readA2dpLatency(race);
          if (cur.normalMs === target.normalMs && cur.gameMs === target.gameMs) {
            unchanged.push("A2DP latency");
          } else {
            await writeA2dpLatency(race, peer, target);
            restored.push("A2DP latency");
          }
        } catch (e) {
          assertConnected();
          failed.push({
            item: "A2DP latency",
            error: e instanceof Error ? e.message : String(e),
          });
        }
      }

      if (snapshot.dsp.chimeVolumeLevel !== undefined) {
        assertConnected();
        const level = snapshot.dsp.chimeVolumeLevel;
        try {
          const cur = await readChimeVolume(race);
          if (cur.level === level) {
            unchanged.push("Chime volume");
          } else {
            await setChimeVolume(race, peer, level);
            restored.push("Chime volume");
          }
        } catch (e) {
          assertConnected();
          failed.push({
            item: "Chime volume",
            error: e instanceof Error ? e.message : String(e),
          });
        }
      }

      if (snapshot.dsp.ancRuntimeGain) {
        assertConnected();
        const target = snapshot.dsp.ancRuntimeGain;
        try {
          const cur = await readAncRuntimeGain(race);
          if (
            Math.abs(cur.ancGainDb - target.ancGainDb) < 0.05 &&
            Math.abs(cur.passthruGainDb - target.passthruGainDb) < 0.05
          ) {
            unchanged.push("ANC / Transparency gain trim");
          } else {
            await setAncRuntimeGain(race, peer, {
              ancGainDb: target.ancGainDb,
              passthruGainDb: target.passthruGainDb,
              persist: true,
            });
            restored.push("ANC / Transparency gain trim");
          }
        } catch (e) {
          assertConnected();
          failed.push({
            item: "ANC / Transparency gain trim",
            error: e instanceof Error ? e.message : String(e),
          });
        }
      }
    }
  }

  // 3. Restore YFY controls (gated on target device capability flags, diff-only).
  if (s.popupEnabled !== undefined) {
    await runSetting("iOS Connect Popup", true, current.popupEnabled !== s.popupEnabled, async () => {
      const res = await yfy.setPopup(s.popupEnabled!);
      if (!res.confirmed) throw new Error("Firmware did not confirm popup state.");
      return res.settings;
    });
  }
  if (s.caseChime !== undefined) {
    await runSetting("Case Chime", current.caseChimeSupported, current.caseChime !== s.caseChime, () =>
      yfy.setCaseChime(s.caseChime!),
    );
  }
  if (s.inEarDetection !== undefined) {
    await runSetting(
      "In-Ear Detection",
      current.inEarDetectionSupported,
      current.inEarDetection !== s.inEarDetection,
      () => yfy.setInEarDetection(s.inEarDetection!),
    );
  }
  if (s.heySiri !== undefined) {
    await runSetting("Hey Siri", current.heySiriSupported, current.heySiri !== s.heySiri, () =>
      yfy.setHeySiri(s.heySiri!),
    );
  }
  if (s.gameMode !== undefined) {
    await runSetting("Game Mode", current.gameModeSupported, current.gameMode !== s.gameMode, () =>
      yfy.setGameMode(s.gameMode!),
    );
  }
  if (s.windNoiseReduction !== undefined) {
    await runSetting(
      "Wind Noise Reduction",
      current.windNoiseSupported,
      current.windNoiseReduction !== s.windNoiseReduction,
      () => yfy.setWindNoiseReduction(s.windNoiseReduction!),
    );
  }
  if (s.windSensitivity !== undefined) {
    await runSetting(
      "Wind Sensitivity",
      current.windSensitivitySupported,
      current.windSensitivity !== s.windSensitivity,
      () => yfy.setWindSensitivity(s.windSensitivity!),
    );
  }
  if (s.conversationAwareness !== undefined) {
    await runSetting(
      "Conversation Awareness",
      current.conversationAwarenessSupported,
      current.conversationAwareness !== s.conversationAwareness,
      () => yfy.setConversationAwareness(s.conversationAwareness!),
      (next) => next.conversationAwareness === s.conversationAwareness,
    );
  }
  if (s.touchWhileWorn !== undefined) {
    await runSetting(
      "Touch Only When Worn",
      current.touchWhileWornSupported,
      current.touchWhileWorn !== s.touchWhileWorn,
      () => yfy.setTouchWhileWorn(s.touchWhileWorn!),
      (next) => next.touchWhileWorn === s.touchWhileWorn,
    );
  }
  if (s.inEarSensitivityL !== undefined) {
    await runSetting(
      "Left In-Ear Sensitivity",
      current.inEarSensitivitySupported,
      current.inEarSensitivityL !== s.inEarSensitivityL,
      () => yfy.setInEarSensitivity("L", s.inEarSensitivityL!),
    );
  }
  if (s.inEarSensitivityR !== undefined) {
    await runSetting(
      "Right In-Ear Sensitivity",
      current.inEarSensitivitySupported,
      current.inEarSensitivityR !== s.inEarSensitivityR,
      () => yfy.setInEarSensitivity("R", s.inEarSensitivityR!),
    );
  }
  if (s.leftRightAdapt !== undefined) {
    await runSetting(
      "Auto-Switch L/R",
      current.leftRightAdaptSupported,
      current.leftRightAdapt !== s.leftRightAdapt,
      () => yfy.setLeftRightAdapt(s.leftRightAdapt!),
    );
  }
  if (s.adaptiveAnc !== undefined) {
    await runSetting(
      "Adaptive ANC",
      current.adaptiveAncSupported,
      current.adaptiveAnc !== s.adaptiveAnc,
      () => yfy.setAdaptiveAnc(s.adaptiveAnc!),
    );
  }
  if (s.vividTransparency !== undefined) {
    await runSetting(
      "Vivid Transparency",
      current.vividTransparencySupported,
      current.vividTransparency !== s.vividTransparency,
      () => yfy.setVividTransparency(s.vividTransparency!),
    );
  }
  if (s.headTracking !== undefined) {
    await runSetting(
      "Spatial Audio",
      current.headTrackingSupported,
      current.headTracking !== s.headTracking,
      () => yfy.setHeadTracking(s.headTracking!),
    );
  }
  if (s.headGestures !== undefined) {
    await runSetting(
      "Head Gestures",
      current.headGesturesSupported,
      current.headGestures !== s.headGestures,
      () => yfy.setHeadGestures(s.headGestures!, current!.headGesturesRaw),
    );
  }
  if (s.headGestureAcceptShake !== undefined) {
    await runSetting(
      "Head Gesture Motion",
      current.headGesturesSupported,
      current.headGestureAcceptShake !== s.headGestureAcceptShake,
      () =>
        yfy.setHeadGestureAccept(
          s.headGestureAcceptShake!,
          current!.headGesturesRaw,
        ),
    );
  }
  if (s.pressSensitivityL !== undefined) {
    await runSetting(
      "Left Press Sensitivity",
      current.pressSensitivitySupported,
      current.pressSensitivityL !== s.pressSensitivityL,
      () => yfy.setPressSensitivity("L", s.pressSensitivityL!),
    );
  }
  if (s.pressSensitivityR !== undefined) {
    await runSetting(
      "Right Press Sensitivity",
      current.pressSensitivitySupported,
      current.pressSensitivityR !== s.pressSensitivityR,
      () => yfy.setPressSensitivity("R", s.pressSensitivityR!),
    );
  }
  if (s.pressSpeed !== undefined || s.holdDuration !== undefined) {
    const speed = s.pressSpeed ?? current.pressSpeed;
    const hold = s.holdDuration ?? current.holdDuration;
    await runSetting(
      "Press Timing",
      current.pressTimingSupported,
      current.pressSpeed !== speed || current.holdDuration !== hold,
      () => yfy.setPressTiming(speed, hold),
    );
  }
  if (s.endCall !== undefined) {
    await runSetting("End Call Gesture", current.endCallSupported, current.endCall !== s.endCall, () =>
      yfy.setEndCall(s.endCall!),
    );
  }
  if (s.doubleTapL !== undefined) {
    await runSetting("Double-tap Left", true, current.doubleTapL !== s.doubleTapL, () =>
      yfy.setSetting(YFY_SETTING_ID.DOUBLE_TAP_L, s.doubleTapL!),
    );
  }
  if (s.doubleTapR !== undefined) {
    await runSetting("Double-tap Right", true, current.doubleTapR !== s.doubleTapR, () =>
      yfy.setSetting(YFY_SETTING_ID.DOUBLE_TAP_R, s.doubleTapR!),
    );
  }
  if (s.pressL !== undefined) {
    await runSetting("Press & hold Left", true, current.pressL !== s.pressL, () =>
      yfy.setSetting(YFY_SETTING_ID.PRESS_SENSOR_L, s.pressL!),
    );
  }
  if (s.pressR !== undefined) {
    await runSetting("Press & hold Right", true, current.pressR !== s.pressR, () =>
      yfy.setSetting(YFY_SETTING_ID.PRESS_SENSOR_R, s.pressR!),
    );
  }
  if (s.tripleTapL !== undefined) {
    await runSetting("Triple-tap Left", true, current.tripleTapL !== s.tripleTapL, () =>
      yfy.setSetting(YFY_SETTING_ID.TRIPLE_TAP_L, s.tripleTapL!),
    );
  }
  if (s.tripleTapR !== undefined) {
    await runSetting("Triple-tap Right", true, current.tripleTapR !== s.tripleTapR, () =>
      yfy.setSetting(YFY_SETTING_ID.TRIPLE_TAP_R, s.tripleTapR!),
    );
  }
  if (s.fiveTapL !== undefined) {
    await runSetting(
      "5-tap Left",
      current.fiveTapSupported,
      current.fiveTapL !== s.fiveTapL,
      () => yfy.setSetting(YFY_SETTING_ID.FIVE_TAP_L, s.fiveTapL!),
    );
  }
  if (s.fiveTapR !== undefined) {
    await runSetting(
      "5-tap Right",
      current.fiveTapSupported,
      current.fiveTapR !== s.fiveTapR,
      () => yfy.setSetting(YFY_SETTING_ID.FIVE_TAP_R, s.fiveTapR!),
    );
  }
  if (s.ancFilter !== undefined) {
    await runSetting(
      "ANC Scene",
      true,
      current.ancFilter !== s.ancFilter,
      () => yfy.setAncFilter(s.ancFilter!),
      (next) => next.ancFilter === s.ancFilter,
    );
  }
  if (s.ancMode !== undefined) {
    await runSetting(
      "Noise Control",
      true,
      current.ancMode !== s.ancMode,
      () => yfy.setAncMode(s.ancMode!),
      (next) => next.ancMode === s.ancMode,
    );
  }
  if (s.empEnabled !== undefined) {
    await runSetting(
      "Multipoint",
      current.empSwitchSupported,
      current.empEnabled !== s.empEnabled,
      () => yfy.setEmpMultipoint(s.empEnabled!),
    );
  }
  if (s.empMode !== undefined) {
    await runSetting(
      "Multipoint Mode",
      current.empModeSupported,
      current.empMode !== s.empMode,
      () => yfy.setEmpMode(s.empMode!),
    );
  }

  // 4. Restore active EQ preset AFTER custom PEQ slots have been registered.
  if (s.eqPresetIndex !== undefined) {
    assertConnected();
    const refreshedBeforeEq = await yfy.readSettings().catch(() => current);
    if (refreshedBeforeEq) current = refreshedBeforeEq;
    const eqIdx = s.eqPresetIndex;
    // A newly registered group may not be reflected in the preset count yet.
    // The advertised count alone cannot confirm a slot whose restore failed.
    const confirmed = requestedKeys.size > 0 &&
      Array.from(requestedKeys).every((key) => confirmedKeys.has(key));
    let inRange = eqIdx === 0 || (!requestedGroupMismatch &&
      (confirmed || (!slotFailed && eqIdx < current.eqPresetCount)));
    if (!inRange && !requestedGroupMismatch && targetFamily === snapshot.device.chipFamily) {
      const group = await readExistingGroup((key) => race.readNvkey(key), targetFamily, eqIdx)
        .catch(() => null);
      // A failed slot restore must not activate the previous contents of that slot.
      const failedDependency = options.restoreCustomPeq !== false &&
        snapshot.customPeqSlots?.some(({ slot }) =>
          group?.coefficients.has(slot) &&
          !confirmedKeys.has(getPeqNvkeyMap(targetFamily).customCoefBase + slot - 1),
        );
      if (group && !failedDependency && (group.coefficients.size || eqIdx < current.eqPresetCount)) {
        const partner = peer
          ? await readExistingGroup((key) => race.readPeerNvkey(key, peer), targetFamily, eqIdx)
              .catch(() => null)
          : group;
        inRange = !!partner && bytesEqual(partner.phases, group.phases) &&
          Array.from(group.coefficients).every(([slot, bytes]) =>
            bytesEqual(partner.coefficients.get(slot) ?? null, bytes),
          );
      }
    }
    await runSetting(
      "Active EQ Preset",
      inRange,
      current.eqPresetIndex !== eqIdx,
      async () => {
        await peq.setGroupIndex(eqIdx).catch(() => false);
        return yfy.setEqPreset(eqIdx);
      },
      (next) => next.eqPresetIndex === eqIdx,
    );
  }

  // 5. Optionally restore Bluetooth name (only when non-factory and different).
  let bluetoothNameRestored: string | null = null;
  if (
    options.restoreBluetoothName !== false &&
    snapshot.device.bluetoothName &&
    !isFactoryName(snapshot.device.bluetoothName)
  ) {
    assertConnected();
    try {
      const { records } = await yfy.readNameRecords();
      const targetName = snapshot.device.bluetoothName;
      const alreadySynced =
        records.length > 0 &&
        records.every((r) => r.agent === targetName && r.partner === targetName);
      if (alreadySynced) {
        unchanged.push("Bluetooth Name");
      } else {
        await yfy.setBluetoothName(targetName);
        bluetoothNameRestored = targetName;
        restored.push("Bluetooth Name");
      }
    } catch (e) {
      assertConnected();
      failed.push({
        item: "Bluetooth Name",
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }

  assertConnected();
  const finalSettings = (await yfy.readSettings().catch(() => current)) ?? current;
  return {
    settings: finalSettings,
    bluetoothNameRestored,
    restored,
    unchanged,
    skipped,
    failed,
  };
}
