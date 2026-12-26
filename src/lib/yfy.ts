/**
 * YFY (TigerBuilder / AirPods Pro 3 V7 TB) vendor protocol & device controller.
 *
 * All setting IDs verified directly from FlyCC SettingFragment.java (RACE 0x2100).
 * Every write (including serial NVKEY 0xFB01) is strictly gated behind a verified
 * YFY 0x2100/0x0A settings-array response so non-YFY Airoha devices are never touched.
 */

import { noReply, StudioError } from "./say";
import {
  type PeerDestination,
  RACE_CMD,
  RACE_TYPE_RESPONSE,
  RaceClient,
  buildRaceFrame,
  buildWriteNvkeyFrame,
} from "./race";

import { batteryEvent, parseYfyBattery, readRoleBatteries, type BatterySnapshot } from "./battery";
import { iphoneIdentityCheckApplies } from "./appleModeBuilds";
import {
  verifyInstalledFirmware as runVerifyInstalledFirmware,
  type FirmwareVerificationResult,
  type FirmwareVerificationStatus,
  type VerifyInstalledFirmwareOptions,
} from "./firmwareVerify";
import { extractProjectCode } from "./airohaProject";
import { NOD_SETTING_ID, isNodTestBuild, parseNodReport, type NodReport } from "./nodCorrection";

export type {
  FirmwareVerificationResult,
  FirmwareVerificationStatus,
  VerifyInstalledFirmwareOptions,
};

export const YFY_SUB = {
  CHECK_DEVICE: 0x09,
  GET_SETTINGS: 0x0a,
  SET_CONFIG_LEGACY: 0x0b,
  STATUS: 0x0d,
  SET_SETTING: 0x0f,
} as const;

export const YFY_SETTING_ID = {
  IN_EAR_DETECTION: 1,
  HEY_SIRI: 2,
  POPUP_OFF: 3,
  DOUBLE_TAP_L: 4,
  DOUBLE_TAP_R: 5,
  PRESS_SENSOR_L: 6,
  PRESS_SENSOR_R: 7,
  ANC_FILTER: 8,
  ANC_MODE: 9,
  EQ_PRESET: 10,
  GAME_MODE: 11,
  TRIPLE_TAP_L: 12,
  TRIPLE_TAP_R: 13,
  FIVE_TAP_L: 14,
  FIVE_TAP_R: 15,
  WIND_NOISE: 16,
  PRESS_SENSITIVITY_L: 17,
  PRESS_SENSITIVITY_R: 18,
  PRESS_TIMING: 19,
  SPATIAL_HEAD_TRACKING: 20,
  EMP_MODE: 21,
  WIND_NOISE_SENSITIVITY: 22,
  CASE_CHIME: 23,
  DIGITAL_CROWN: 24,
  ANC_BUTTON: 25,
  END_CALL: 26,
  MAX_COLOR: 27,
  ADAPTIVE_ANC: 28,
  VIVID_TRANSPARENCY: 29,
  TOUCH_WHILE_WORN: 30,
  IN_EAR_SENSITIVITY_L: 31,
  IN_EAR_SENSITIVITY_R: 32,
  CONVERSATION_AWARENESS: 33,
  HEAD_GESTURES: 34,
  LEFT_RIGHT_ADAPT: 35,
  EMP_MULTIPOINT: 36,
  /** FlyCC YfyGlobalConfig.SETTING_CUSTOM_EQ_COUNT (37). */
  EXTENDED_FLAGS: 37,
  /** Actions, not stored settings (FlyCC gyroCalibrationBt / gyroCalibrationSynchronize). */
  GYRO_CALIBRATE: 100,
  GYRO_SYNC: 101,
} as const;

/** FlyCC default reset targets (SettingFragment.java: press=75%, in-ear=40%). */
export const PRESS_SENSITIVITY_DEFAULT = 75;
export const IN_EAR_SENSITIVITY_DEFAULT = 40;

/** FlyCC project IDs that represent AirPods Max (over-ear) units. */
export const YFY_PROJECT_MAX_1MIC = 0x80; // H20 (-128)
export const YFY_PROJECT_MAX_2MIC = 0x81; // H25 (-127)

/** FlyCC press_speed_select / press_longpress_select / wind_noise_sensitivity_select. */
export const PRESS_SPEED_LABELS = ["Faster", "Medium", "Slower"] as const;
export const HOLD_DURATION_LABELS = ["Shorter", "Medium", "Longer"] as const;
export const WIND_SENSITIVITY_LABELS = ["Low", "Medium", "High"] as const;
/** FlyCC end_call_select ("Click" / "Double click") + strings endCallType1/2 ("Press Once" / "Press Twice"). */
export const END_CALL_LABELS = ["Press Once", "Press Twice"] as const;
/** FlyCC digital_crown_select (setting 24, AirPods Max). */
export const DIGITAL_CROWN_LABELS = ["Back to Front", "Front to Back"] as const;
/** FlyCC max_color_select (setting 27, AirPods Max Gen 1). */
export const MAX_COLOR_LABELS = [
  "Black",
  "White",
  "Green",
  "Blue",
  "Pink",
] as const;
/** FlyCC max2_color_select (setting 27, AirPods Max Gen 2 when CHECK_DEVICE flags2 bit 6 is set). */
export const MAX2_COLOR_LABELS = [
  "Black",
  "White",
  "Green",
  "Blue",
  "Pink",
  "Midnight",
  "Starlight",
  "Blue 2",
  "Orange",
  "Purple",
] as const;
/** FlyCC PressSensor_Control_Pro2 (settings 6 & 7 on S705/S605/S62). */
export const PRESS_SENSOR_PRO2_LABELS = [
  "Voice Control",
  "ANC / Transparency",
  "ANC / Off / Transparency",
  "Off / Transparency / Adaptive",
  "Off / Adaptive / ANC",
  "Transparency / Adaptive / ANC",
  "Off / Transparency",
  "Off / Adaptive",
  "Off / ANC",
  "Transparency / Adaptive",
  "Adaptive / ANC",
  "Off / Transparency / Adaptive / ANC",
] as const;
/**
 * Legacy export kept for backwards compatibility.
 * Note: FlyCC SettingFragment.java uses ANC_Select / ANC_7X_Select for setting 8
 * (see ANC_SCENE_LABELS / ANC_SCENE_7X_LABELS), not Airoha UT's ANC_Filter_Control.
 */
export const ANC_FILTER_LABELS: Record<number, string> = {
  1: "Hybrid",
  2: "Feedforward",
  3: "Feedback",
};
/** FlyCC R.array.ANC_Select (setting 8 on AB1562x projects). */
export const ANC_SCENE_LABELS: Record<number, string> = {
  1: "Traffic",
  2: "Indoor",
  3: "Meditation",
};
/** FlyCC R.array.ANC_7X_Select (setting 8 on AB157x projects S705 / S605). */
export const ANC_SCENE_7X_LABELS: Record<number, string> = {
  1: "Traffic",
  2: "Original",
  3: "Meditation",
};

export const YFY_NVKEY = {
  BT_DEVICE_NAME: 0xf203,
  BT_LE_NAME: 0xf202,
  /** Name the Apple-emulation ("Newton") layer reports to iPhones/Macs over AACP. */
  APPLE_NAME: 0x3901,
  /**
   * AAC codec enable flag — NOT multipoint. FlyCC's Airoha SDK reads this key in
   * `MmiStageGetNV_AACEnabled` (`FieldTrialRelatedNV.setIsAACEnabled(data[0] == 1)`), and
   * 865.10 reads it once at BT init to build the A2DP codec capability list. Never treat it as
   * an EMP / multipoint flag and never write it from a multipoint control.
   */
  AAC_ENABLE: 0xf204,
  /**
   * YFY user-config record (10 bytes) that backs settings 17/18 (press sensitivity) and
   * 20 (spatial / head tracking, byte 5) on 865.10 (`0x0825b00c` persists ctx+40..49 here).
   */
  USER_CONFIG: 0xfb05,
  SERIAL_MAIN: 0xfb01,
  MODEL_NUMBER: 0xfb02,
  SERIAL_LEFT: 0xfb17,
  SERIAL_RIGHT: 0xfb18,
  FW_VERSION: 0xfc06,
  APPLE_MODE: 0xfb00,
} as const;

/**
 * Main serial (`0xFB01`) length that works on every YFY model, read from their firmware.
 *
 * - S865, S705 and S605 hold 12 bytes. One byte more and the firmware drops the model and all
 *   serials, so the iPhone shows none of them. They pass on the first 10 characters.
 * - The AB156x models cut a longer value to 10 or 12, and replace one that is too short.
 *
 * Studio allowed 30 until v1.16.9.
 */
export const SERIAL_MIN_LEN = 10;
export const SERIAL_MAX_LEN = 12;

/** Models that stop sending model and serial number when the stored main serial is too long. */
const SERIAL_LENGTH_STRICT_PROJECTS: ReadonlySet<string> = new Set(["S865", "S705", "S605"]);

/** True when the serial stored on this model is so long that the iPhone gets no identity at all. */
export function serialBlocksIdentity(
  project: string | null | undefined,
  serial: string | null | undefined,
): boolean {
  return Boolean(
    project && serial && SERIAL_LENGTH_STRICT_PROJECTS.has(project) && serial.length > SERIAL_MAX_LEN,
  );
}

/**
 * `0x2100/0x0F` setting IDs that the 865.10 (S865, Pro 3 V7 TB) firmware ACKs but ignores.
 * Decoded from the SET_SETTING jump table at `0x081f9e66` (`tbb` on `id - 1`, default case
 * `0x081f9e96` = ACK only). IDs above 38 (FlyCC gyro calibrate 100 / sync 101) also fall
 * through to the ACK-only default on this build.
 */
export const YFY_865_10_NOOP_SETTING_IDS: readonly number[] = [
  YFY_SETTING_ID.DOUBLE_TAP_L,
  YFY_SETTING_ID.DOUBLE_TAP_R,
  YFY_SETTING_ID.TRIPLE_TAP_L,
  YFY_SETTING_ID.TRIPLE_TAP_R,
  YFY_SETTING_ID.FIVE_TAP_L,
  YFY_SETTING_ID.FIVE_TAP_R,
  YFY_SETTING_ID.EMP_MODE,
  YFY_SETTING_ID.DIGITAL_CROWN,
  YFY_SETTING_ID.ANC_BUTTON,
  YFY_SETTING_ID.MAX_COLOR,
  YFY_SETTING_ID.ADAPTIVE_ANC,
  YFY_SETTING_ID.VIVID_TRANSPARENCY,
  YFY_SETTING_ID.IN_EAR_SENSITIVITY_L,
  YFY_SETTING_ID.IN_EAR_SENSITIVITY_R,
  YFY_SETTING_ID.LEFT_RIGHT_ADAPT,
  YFY_SETTING_ID.EMP_MULTIPOINT,
  YFY_SETTING_ID.EXTENDED_FLAGS,
  YFY_SETTING_ID.GYRO_CALIBRATE,
  YFY_SETTING_ID.GYRO_SYNC,
];

/** True when `firmwareVersion` is the 865.10 build whose YFY handler was decoded above. */
export function isYfy86510(firmwareVersion: string | null | undefined): boolean {
  return /865\.10\b/.test(firmwareVersion ?? "");
}

/**
 * 865.10 implements "Fixed" spatial audio (setting 20 = 3) by switching the DSP PEQ group
 * rather than starting a spatializer (`0x0825f0b0`, mode 3 path). Given the PEQ group count
 * (`eqPresetCount`, high nibble of setting 10) and the 0-based preset that was active,
 * this returns the 0-based preset index the firmware jumps to:
 *   count > 3: group 4 (index 3), or group 3 (index 2) when group 4 was already active
 *   count = 3: group 3 (index 2), or group 2 (index 1) when group 3 was already active
 *   count = 2: group 2 (index 1), or group 1 (index 0) when group 2 was already active
 */
export function spatialEqSlotIndex(count: number, currentIndex: number): number | null {
  if (count > 3) return currentIndex === 3 ? 2 : 3;
  if (count === 3) return currentIndex === 2 ? 1 : 2;
  if (count === 2) return currentIndex === 1 ? 0 : 1;
  return null;
}

/**
 * Inverse of `spatialEqSlotIndex`: the preset that was active before "Fixed" when it can be
 * derived from the slot the firmware picked, otherwise `null` (any other preset was possible).
 */
export function inferPreSpatialEqIndex(count: number, spatialIndex: number): number | null {
  if (count > 3) return spatialIndex === 2 ? 3 : null;
  if (count === 3) return spatialIndex === 1 ? 2 : null;
  if (count === 2) return spatialIndex === 0 ? 1 : null;
  return null;
}

function isPlausibleSpatialEqSlot(count: number, index: number): boolean {
  if (count > 3) return index === 3 || index === 2;
  if (count === 3) return index === 2 || index === 1;
  if (count === 2) return index === 1 || index === 0;
  return false;
}

export type AncMode = "off" | "anc" | "transparency" | "adaptive";
export type HeadTrackingMode = "off" | "head-tracked" | "fixed";
export type EmpSwitchMode = "smart" | "normal";
export type EndCallMode = 0 | 1;
export type DigitalCrownDirection = 0 | 1;
export type AncButtonMode = 0 | 1 | 2 | 3;
export type FindMeTarget = "left" | "right" | "both";

/** How long to wait for the 0x5B status of one `RACE_FIND_ME` request. */
const FIND_ME_REPLY_MS = 1500;

/** What `triggerFindMe` learned from the firmware. */
export interface FindMeOutcome {
  /** Targets whose reply carried status 0. */
  acked: FindMeTarget[];
  /** Every request sent, with the status byte of its reply (`null` = no reply). */
  attempts: Array<{ target: FindMeTarget; status: number | null }>;
  /** True when no request was answered at all (firmware that never replies). */
  unconfirmed: boolean;
}
export type GyroCalStatus = "none" | "pass" | "fail" | "disconnected";

/**
 * Capability flags parsed from YFY `0x2100/0x09` (`CHECK_DEVICE`) response.
 * Byte offsets verified against FlyCC `SettingFragment.YfyCheckDeviceListener`
 * (where `bArr[6 + i] === payload[i]`):
 *   payload[1] (`bArr[7]`): project ID
 *   payload[2] (`bArr[8]`): flags1 bitmask
 *   payload[5] (`bArr[11]`): chipset model code
 *   payload[6] (`bArr[12]`): case firmware major version
 *   payload[7] (`bArr[13]`): flags2 bitmask
 */
export interface YfyCapabilities {
  projectId: number;
  chipModel: number;
  caseVersion: number;
  flags1: number;
  flags2: number;
  /** True when CHECK_DEVICE populated projectId or flags2 (vs minimal stubbed frames). */
  hasExtendedFlags: boolean;
  useNewProtocol: boolean;
  isAirPodsMax: boolean;
  /** True on S705 (-111 / 0x91) and S605 (-110 / 0x92), which use ANC_7X_Select. */
  isAb157xAncScene: boolean;
  heySiri: boolean;
  batterySupported: boolean;
  gameMode: boolean;
  fiveTap: boolean;
  windNoise: boolean;
  /** Inverted bit 6 of flags1: bit set hides In-Ear Detection in FlyCC. */
  inEarDetection: boolean;
  pressSensitivity: boolean;
  pressTiming: boolean;
  emp: boolean;
  windSensitivity: boolean;
  flyccPopup: boolean;
  maxColorIsGen2: boolean;
}

export interface YfySettings {
  raw: Uint8Array;
  popupEnabled: boolean; // true = popup ON (flag 0), false = suppressed (flag 1)
  inEarDetection: boolean;
  inEarDetectionSupported: boolean;
  heySiri: boolean;
  heySiriSupported: boolean;
  doubleTapL: number;
  doubleTapR: number;
  pressL: number;
  pressR: number;
  tripleTapL: number;
  tripleTapR: number;
  fiveTapL: number;
  fiveTapR: number;
  fiveTapSupported: boolean;
  ancMode: AncMode;
  ancFilter: number;
  eqPresetIndex: number;
  eqPresetCount: number;
  gameMode: boolean;
  gameModeSupported: boolean;
  windNoiseReduction: boolean;
  windNoiseSupported: boolean;
  pressSensitivityL: number;
  pressSensitivityR: number;
  pressSensitivitySupported: boolean;
  headTracking: HeadTrackingMode;
  headTrackingSupported: boolean;
  empEnabled: boolean | null;
  empSwitchSupported: boolean;
  empModeSupported: boolean;
  empMode: EmpSwitchMode;
  caseChime: boolean;
  caseChimeSupported: boolean;
  /** Setting 24 (AirPods Max): 0 = Back to Front, 1 = Front to Back. */
  digitalCrown: DigitalCrownDirection;
  digitalCrownSupported: boolean;
  /** Setting 25 (AirPods Max): 0..3 ANC button cycle mode. */
  ancButton: AncButtonMode;
  ancButtonSupported: boolean;
  /** Setting 26 (Call Control): 0 = Press Once (Click), 1 = Press Twice (Double click). */
  endCall: EndCallMode;
  endCallSupported: boolean;
  /** Setting 27 (AirPods Max): headset style/color index. */
  maxColor: number;
  maxColorSupported: boolean;
  maxColorIsGen2: boolean;
  isAirPodsMax: boolean;
  adaptiveAnc: boolean;
  adaptiveAncSupported: boolean;
  vividTransparency: boolean;
  vividTransparencySupported: boolean;
  /** Settings 31 & 32: In-Ear Detection sensitivity L/R (0–100%, default reset 40%). */
  inEarSensitivityL: number;
  inEarSensitivityR: number;
  inEarSensitivitySupported: boolean;
  conversationAwareness: boolean;
  conversationAwarenessSupported: boolean;
  headGestures: boolean;
  headGesturesSupported: boolean;
  headGesturesRaw: number;
  leftRightAdapt: boolean;
  leftRightAdaptSupported: boolean;
  /** Setting 37: FlyCC SETTING_CUSTOM_EQ_COUNT. */
  customEqCount: number;
  extendedFlagsRaw: number;
  /** Setting 19: low nibble press speed (0–2), high nibble press-and-hold duration (0–2). */
  pressSpeed: number;
  holdDuration: number;
  pressTimingSupported: boolean;
  /** Setting 22: 0 Low / 1 Medium / 2 High. */
  windSensitivity: number;
  windSensitivitySupported: boolean;
  /** Setting 30: touch controls only respond while the bud is worn. */
  touchWhileWorn: boolean;
  touchWhileWornSupported: boolean;
  /** Setting 34 low nibble: 0 = nod (up/down) accepts, 1 = shake (side to side) accepts. */
  headGestureAcceptShake: boolean;
}

export interface DeviceInfo extends BatterySnapshot {
  compatible: boolean;
  firmwareVersion: string | null;
  sdkVersion: string | null;
  buildInfo: string[];
  modelNumber: string | null;
  bluetoothName: string | null;
  nameMismatch: boolean;
  serial: string | null;
  serialLeft: string | null;
  serialRight: string | null;
  peer: PeerDestination | null;
  isUnpatched86510: boolean;
  /**
   * True when the connected bud's Apple mode switch (`0xFB00`) reads 0 or was never stored.
   * Undefined on models where Studio doesn't know its meaning, and when the read got no answer.
   */
  appleModeOff?: boolean;
  /** Optional AB1562 AE company tag from `RACE 0x1C09` (e.g. `S505_cc ultra`). */
  fotaCompany?: string | null;
  /** Optional AB1562 AE module tag from `RACE 0x1C09` (e.g. `AB1562AE_ENC+_L`). */
  fotaModule?: string | null;
}

const CHECK_DEVICE_PAYLOAD = new Uint8Array([
  YFY_SUB.CHECK_DEVICE,
  0x44,
  0x45,
  0x56,
  0x49,
  0x43,
  0x45, // "DEVICE"
]);

export function buildCheckDeviceFrame(): Uint8Array {
  return buildRaceFrame(RACE_CMD.YFY_VENDOR, CHECK_DEVICE_PAYLOAD);
}

export function buildReadSettingsFrame(): Uint8Array {
  return buildRaceFrame(
    RACE_CMD.YFY_VENDOR,
    new Uint8Array([YFY_SUB.GET_SETTINGS]),
  );
}

export function decodeAncMode(code: number): AncMode {
  return code === 2
    ? "anc"
    : code === 3
      ? "transparency"
      : code === 4
        ? "adaptive"
        : "off";
}

export function encodeAncMode(mode: AncMode): number {
  return mode === "anc"
    ? 2
    : mode === "transparency"
      ? 3
      : mode === "adaptive"
        ? 4
        : 1;
}

export function parseYfyCheckDevice(payload: Uint8Array): YfyCapabilities | null {
  if (payload.length < 3 || payload[0] !== YFY_SUB.CHECK_DEVICE) return null;
  const projectId = payload[1];
  const flags1 = payload[2];
  const chipModel = payload.length > 5 ? payload[5] : 0;
  const caseVersion = payload.length > 6 ? (payload[6] === 0 ? 1 : payload[6]) : 1;
  const flags2 = payload.length > 7 ? payload[7] : 0;
  // Every real FlyCC project ID is non-zero; projectId===0 && flags2===0 indicates a minimal stub.
  const hasExtendedFlags = payload.length > 7 && (projectId !== 0 || flags2 !== 0);
  return {
    projectId,
    chipModel,
    caseVersion,
    flags1,
    flags2,
    hasExtendedFlags,
    useNewProtocol: (flags1 & 0x80) === 0x80,
    isAirPodsMax: projectId === YFY_PROJECT_MAX_1MIC || projectId === YFY_PROJECT_MAX_2MIC,
    isAb157xAncScene: projectId === 0x91 || projectId === 0x92,
    heySiri: (flags1 & 0x01) === 0x01,
    batterySupported: (flags1 & 0x04) === 0x04,
    gameMode: (flags1 & 0x08) === 0x08,
    fiveTap: (flags1 & 0x10) === 0x10,
    windNoise: (flags1 & 0x20) === 0x20 && projectId !== 50,
    inEarDetection: (flags1 & 0x40) === 0,
    pressSensitivity: (flags2 & 0x01) === 0x01,
    pressTiming: (flags2 & 0x02) === 0x02,
    emp: (flags2 & 0x04) === 0x04,
    windSensitivity: (flags2 & 0x08) === 0x08,
    flyccPopup: (flags2 & 0x10) === 0x10,
    maxColorIsGen2: (flags2 & 0x40) === 0x40,
  };
}

export type YfyStatusPatch = Partial<
  Pick<YfySettings, "ancMode" | "gameMode" | "empEnabled" | "conversationAwareness">
>;

export function parseYfyStatusEvent(
  payload: Uint8Array,
): YfyStatusPatch | null {
  if (payload.length < 3 || payload[0] !== YFY_SUB.STATUS) return null;
  // Verified from FlyCC SettingFragment.UpdateOtherPacketListener:
  // bArr[6]=0x0D (payload[0]), bArr[7]=type (payload[1]), bArr[8]=value (payload[2]).
  if (payload[1] === 0x08 && payload[2] >= 1 && payload[2] <= 4) {
    return { ancMode: decodeAncMode(payload[2]) };
  }
  if (payload[1] === 0x07 && (payload[2] === 0 || payload[2] === 1)) {
    return { gameMode: payload[2] === 1 };
  }
  if (payload[1] === 0x09 && (payload[2] === 1 || payload[2] === 2)) {
    return { empEnabled: payload[2] === 1 };
  }
  // Not a vendor type: ULTRA v1.7T1 for the S705 is the first firmware to send it, when a phone
  // switches Conversation Awareness (type = setting 33, same values as the setting).
  if (
    payload[1] === YFY_SETTING_ID.CONVERSATION_AWARENESS &&
    (payload[2] === 1 || payload[2] === 2)
  ) {
    return { conversationAwareness: payload[2] === 1 };
  }
  // Legacy combined battery/status 0x0D push (SettingFragment.java:4895-4919):
  // bArr[12] (payload[6]) = ANC mode 1..4, bArr[13] (payload[7]) = game mode 0..1.
  if ((payload[1] === 0x00 || payload[1] === 0x05) && payload.length > 6) {
    const patch: Partial<Pick<YfySettings, "ancMode" | "gameMode">> = {};
    if (payload[6] >= 1 && payload[6] <= 4) {
      patch.ancMode = decodeAncMode(payload[6]);
    }
    if (payload.length > 7 && (payload[7] === 0 || payload[7] === 1)) {
      patch.gameMode = payload[7] === 1;
    }
    return Object.keys(patch).length > 0 ? patch : null;
  }
  return null;
}

function decodeGyroCalNibble(n: number): GyroCalStatus {
  if (n === 1) return "pass";
  if (n === 2) return "fail";
  if (n === 3) return "disconnected";
  return "none";
}

/** Parse unsolicited 0x2100/0x0D subtype 0x02 gyro calibration status (SettingFragment.java:4850-4868). */
export function parseYfyGyroCalEvent(
  payload: Uint8Array,
): { left: GyroCalStatus; right: GyroCalStatus } | null {
  if (payload.length < 3 || payload[0] !== YFY_SUB.STATUS || payload[1] !== 0x02) {
    return null;
  }
  return {
    left: decodeGyroCalNibble((payload[2] >> 4) & 0x0f),
    right: decodeGyroCalNibble(payload[2] & 0x0f),
  };
}

/**
 * Parse unsolicited `0x2100/0x0D` subtype `0x03` head-tracking wear status
 * (FlyCC `SettingFragment.UpdateOtherPacketListener`, `bArr[7] == 3`):
 * `payload[2] === 0x11` means both buds are in-ear, so the stored head-tracking mode is live.
 * Any other value means FlyCC shows "Off" (tracking suspended) while keeping the stored mode.
 * This push never carries the mode itself; setting 20 only reports it via `0x0A`.
 */
export function parseYfyHeadTrackingWearEvent(
  payload: Uint8Array,
): { bothInEar: boolean; raw: number } | null {
  if (payload.length < 3 || payload[0] !== YFY_SUB.STATUS || payload[1] !== 0x03) {
    return null;
  }
  return { bothInEar: payload[2] === 0x11, raw: payload[2] };
}

/** Build a verified `RACE_FIND_ME` (0x2C01) frame matching `MmiStageFindMe.java` & `AB158xDeviceControl.java`. */
export function buildFindMeFrame(
  enable: boolean,
  target: FindMeTarget = "both",
  blink = false,
): Uint8Array {
  const targetByte = target === "left" ? 0 : target === "right" ? 1 : 2;
  const payload = new Uint8Array([
    blink ? 1 : 0,
    enable ? 1 : 0,
    targetByte,
  ]);
  return buildRaceFrame(0x2c01, payload);
}

export function buildLegacyConfigFrame(
  rawSettings: Uint8Array,
  settingId: number,
  value: number,
): Uint8Array {
  const payload = new Uint8Array(Math.max(38, rawSettings.length, settingId + 1));
  payload.set(rawSettings);
  payload[0] = YFY_SUB.SET_CONFIG_LEGACY;
  payload[settingId] = value & 0xff;
  return buildRaceFrame(RACE_CMD.YFY_VENDOR, payload);
}

export function buildSetSettingFrame(
  settingId: number,
  value: number,
): Uint8Array {
  return buildRaceFrame(
    RACE_CMD.YFY_VENDOR,
    new Uint8Array([
      YFY_SUB.SET_SETTING,
      settingId & 0xff,
      0,
      0,
      value & 0xff,
      0,
    ]),
  );
}

function byteAt(buf: Uint8Array, idx: number, fallback = 0): number {
  if (idx >= buf.length) return fallback;
  const v = buf[idx];
  return v === 0xff ? fallback : v;
}

function supports(buf: Uint8Array, idx: number): boolean {
  return buf.length > idx && buf[idx] !== 0xff;
}

function pressTiming(buf: Uint8Array, capabilities?: YfyCapabilities | null) {
  const v = byteAt(buf, YFY_SETTING_ID.PRESS_TIMING, 0x11);
  const rawSupported = supports(buf, YFY_SETTING_ID.PRESS_TIMING);
  return {
    pressSpeed: Math.min(2, v & 0x0f),
    holdDuration: Math.min(2, v >> 4),
    pressTimingSupported: capabilities?.hasExtendedFlags
      ? capabilities.pressTiming && rawSupported
      : rawSupported,
  };
}

export function parseYfySettings(
  payload: Uint8Array,
  capabilities?: YfyCapabilities | null,
): YfySettings | null {
  if (payload.length < 10 || payload[0] !== YFY_SUB.GET_SETTINGS) {
    return null;
  }
  const popupFlag = payload[YFY_SETTING_ID.POPUP_OFF];
  if (popupFlag !== 0 && popupFlag !== 1) {
    return null;
  }

  const ancCode = byteAt(payload, YFY_SETTING_ID.ANC_MODE, 1);
  const ancMode: AncMode = decodeAncMode(ancCode);

  // FlyCC SettingFragment.java:4466 hides head tracking when payload[20] === 0 or absent/0xFF.
  const htRaw = payload.length > YFY_SETTING_ID.SPATIAL_HEAD_TRACKING
    ? payload[YFY_SETTING_ID.SPATIAL_HEAD_TRACKING]
    : 0;
  const headTrackingSupported = htRaw !== 0 && htRaw !== 0xff;
  const htCode = byteAt(payload, YFY_SETTING_ID.SPATIAL_HEAD_TRACKING, 1);
  const headTracking: HeadTrackingMode =
    htCode === 2 ? "head-tracked" : htCode === 3 ? "fixed" : "off";

  const eqByte = payload.length > 10 ? payload[10] : 0;
  const eqPresetCount = (eqByte & 0xf0) >> 4 || 3;
  const eqPresetIndex = eqByte & 0x0f;

  const headGesturesRaw = byteAt(payload, YFY_SETTING_ID.HEAD_GESTURES, 0);
  const empStart = payload[YFY_SETTING_ID.EMP_MULTIPOINT];
  const empSwitchSupported = empStart === 1 || empStart === 2;
  const empModeByte = payload[YFY_SETTING_ID.EMP_MODE];
  const empModeRawSupported = empModeByte === 0 || empModeByte === 1;
  const empModeSupported = capabilities?.hasExtendedFlags
    ? capabilities.emp && empModeRawSupported
    : empModeRawSupported;
  const convByte = byteAt(payload, YFY_SETTING_ID.CONVERSATION_AWARENESS, 2);

  const isAirPodsMax = Boolean(capabilities?.isAirPodsMax);
  const inEarSensRawL = supports(payload, YFY_SETTING_ID.IN_EAR_SENSITIVITY_L);
  const inEarSensRawR = supports(payload, YFY_SETTING_ID.IN_EAR_SENSITIVITY_R);
  const inEarSensitivitySupported = isAirPodsMax
    ? inEarSensRawL
    : inEarSensRawL && inEarSensRawR;

  const pressSensRaw =
    supports(payload, YFY_SETTING_ID.PRESS_SENSITIVITY_L) &&
    supports(payload, YFY_SETTING_ID.PRESS_SENSITIVITY_R);
  const windSensRaw = supports(payload, YFY_SETTING_ID.WIND_NOISE_SENSITIVITY);

  const maxColorIsGen2 = Boolean(capabilities?.maxColorIsGen2);
  const maxColorLimit = maxColorIsGen2
    ? MAX2_COLOR_LABELS.length - 1
    : MAX_COLOR_LABELS.length - 1;
  const maxColorRaw = byteAt(payload, YFY_SETTING_ID.MAX_COLOR, 0);

  const customEqCount = byteAt(payload, YFY_SETTING_ID.EXTENDED_FLAGS, 0);

  return {
    raw: payload.slice(),
    popupEnabled: popupFlag === 0,
    inEarDetection: byteAt(payload, YFY_SETTING_ID.IN_EAR_DETECTION) === 1,
    inEarDetectionSupported: capabilities
      ? capabilities.inEarDetection && supports(payload, YFY_SETTING_ID.IN_EAR_DETECTION)
      : supports(payload, YFY_SETTING_ID.IN_EAR_DETECTION),
    heySiri: byteAt(payload, YFY_SETTING_ID.HEY_SIRI) === 1,
    heySiriSupported: capabilities
      ? capabilities.heySiri && supports(payload, YFY_SETTING_ID.HEY_SIRI)
      : supports(payload, YFY_SETTING_ID.HEY_SIRI),
    doubleTapL: byteAt(payload, 4, 2),
    doubleTapR: byteAt(payload, 5, 1),
    pressL: byteAt(payload, 6, 2),
    pressR: byteAt(payload, 7, 2),
    tripleTapL: byteAt(payload, 12, 1),
    tripleTapR: byteAt(payload, 13, 1),
    fiveTapL: byteAt(payload, 14, 1),
    fiveTapR: byteAt(payload, 15, 1),
    fiveTapSupported: capabilities
      ? capabilities.fiveTap && supports(payload, 14) && supports(payload, 15)
      : supports(payload, 14) && supports(payload, 15),
    ancMode,
    ancFilter: Math.max(
      1,
      Math.min(3, byteAt(payload, YFY_SETTING_ID.ANC_FILTER, 1)),
    ),
    eqPresetIndex,
    eqPresetCount,
    gameMode: byteAt(payload, YFY_SETTING_ID.GAME_MODE) === 1,
    gameModeSupported: capabilities
      ? capabilities.gameMode && supports(payload, YFY_SETTING_ID.GAME_MODE)
      : supports(payload, YFY_SETTING_ID.GAME_MODE),
    windNoiseReduction: byteAt(payload, YFY_SETTING_ID.WIND_NOISE) === 1,
    windNoiseSupported: capabilities
      ? capabilities.windNoise && supports(payload, YFY_SETTING_ID.WIND_NOISE)
      : supports(payload, YFY_SETTING_ID.WIND_NOISE),
    pressSensitivityL: byteAt(
      payload,
      YFY_SETTING_ID.PRESS_SENSITIVITY_L,
      PRESS_SENSITIVITY_DEFAULT,
    ),
    pressSensitivityR: byteAt(
      payload,
      YFY_SETTING_ID.PRESS_SENSITIVITY_R,
      PRESS_SENSITIVITY_DEFAULT,
    ),
    pressSensitivitySupported: capabilities?.hasExtendedFlags
      ? capabilities.pressSensitivity && pressSensRaw
      : pressSensRaw,
    headTracking,
    headTrackingSupported,
    empEnabled: empSwitchSupported ? empStart === 1 : null,
    empSwitchSupported,
    empModeSupported,
    empMode: empModeByte === 1 ? "normal" : "smart",
    caseChime: byteAt(payload, YFY_SETTING_ID.CASE_CHIME) === 1,
    caseChimeSupported: supports(payload, YFY_SETTING_ID.CASE_CHIME),
    digitalCrown: (byteAt(payload, YFY_SETTING_ID.DIGITAL_CROWN, 0) === 1 ? 1 : 0) as DigitalCrownDirection,
    digitalCrownSupported: isAirPodsMax && supports(payload, YFY_SETTING_ID.DIGITAL_CROWN),
    ancButton: Math.min(3, byteAt(payload, YFY_SETTING_ID.ANC_BUTTON, 0)) as AncButtonMode,
    ancButtonSupported: isAirPodsMax && supports(payload, YFY_SETTING_ID.ANC_BUTTON),
    endCall: (byteAt(payload, YFY_SETTING_ID.END_CALL, 0) === 1 ? 1 : 0) as EndCallMode,
    endCallSupported: supports(payload, YFY_SETTING_ID.END_CALL),
    maxColor: maxColorRaw > maxColorLimit ? 0 : maxColorRaw,
    maxColorSupported:
      supports(payload, YFY_SETTING_ID.MAX_COLOR) &&
      capabilities?.projectId !== YFY_PROJECT_MAX_2MIC,
    maxColorIsGen2,
    isAirPodsMax,
    // FlyCC SettingFragment.java:4534/4549 checks != 0 (not strictly === 1).
    adaptiveAnc: byteAt(payload, YFY_SETTING_ID.ADAPTIVE_ANC) !== 0,
    adaptiveAncSupported: supports(payload, YFY_SETTING_ID.ADAPTIVE_ANC),
    vividTransparency: byteAt(payload, YFY_SETTING_ID.VIVID_TRANSPARENCY) !== 0,
    vividTransparencySupported: supports(payload, YFY_SETTING_ID.VIVID_TRANSPARENCY),
    inEarSensitivityL: Math.min(
      100,
      byteAt(payload, YFY_SETTING_ID.IN_EAR_SENSITIVITY_L, IN_EAR_SENSITIVITY_DEFAULT),
    ),
    inEarSensitivityR: Math.min(
      100,
      byteAt(payload, YFY_SETTING_ID.IN_EAR_SENSITIVITY_R, IN_EAR_SENSITIVITY_DEFAULT),
    ),
    inEarSensitivitySupported,
    conversationAwareness: convByte === 1,
    conversationAwarenessSupported: supports(payload, YFY_SETTING_ID.CONVERSATION_AWARENESS),
    headGestures: (headGesturesRaw & 0x10) === 0x10,
    headGesturesSupported: supports(payload, YFY_SETTING_ID.HEAD_GESTURES),
    headGesturesRaw,
    leftRightAdapt:
      (byteAt(payload, YFY_SETTING_ID.LEFT_RIGHT_ADAPT) & 1) === 1,
    leftRightAdaptSupported: supports(payload, YFY_SETTING_ID.LEFT_RIGHT_ADAPT),
    customEqCount,
    extendedFlagsRaw: customEqCount,
    ...pressTiming(payload, capabilities),
    windSensitivity: Math.min(2, byteAt(payload, YFY_SETTING_ID.WIND_NOISE_SENSITIVITY, 1)),
    windSensitivitySupported: capabilities?.hasExtendedFlags
      ? capabilities.windSensitivity && windSensRaw
      : windSensRaw,
    touchWhileWorn: byteAt(payload, YFY_SETTING_ID.TOUCH_WHILE_WORN) === 1,
    touchWhileWornSupported: supports(payload, YFY_SETTING_ID.TOUCH_WHILE_WORN),
    headGestureAcceptShake: (headGesturesRaw & 0x0f) === 1,
  };
}

function decodeAscii(bytes: Uint8Array | null): string | null {
  if (!bytes || bytes.length === 0) return null;
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  if (end === 0) return null;
  let s = "";
  for (let i = 0; i < end; i++) {
    const b = bytes[i];
    if (b >= 32 && b < 127) s += String.fromCharCode(b);
  }
  return s.trim() || null;
}

const NAME_KEYS = [YFY_NVKEY.BT_DEVICE_NAME, YFY_NVKEY.BT_LE_NAME, YFY_NVKEY.APPLE_NAME];

function decodeName(bytes: Uint8Array | null): string | null {
  if (!bytes?.length) return null;
  return new TextDecoder().decode(bytes).replace(/\0+$/, "").trim() || null;
}

/** iPhone identity records (serials, model, Apple mode switch): 0xFB00–0xFB24. */
export function isIdentityNvkey(key: number | null | undefined): boolean {
  return typeof key === "number" && key >= 0xfb00 && key <= 0xfb24;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * A Lab NVKEY write. `partner`:
 * - `not-relayed`: relay was off (or the connected bud refused, `ok: false`);
 * - `no-partner`: relay was on but no partner bud was connected;
 * - `verified`: the partner reads back the written value;
 * - `mismatch`: the partner reads back something else;
 * - `unreadable`: the partner could not be read back;
 * - `relay-failed`: the partner refused or did not answer the relayed write.
 */
export interface CustomNvkeyWriteResult {
  ok: boolean;
  partner: "not-relayed" | "no-partner" | "verified" | "mismatch" | "unreadable" | "relay-failed";
}

export class YfyDevice {
  private requiresAppleName = false;
  private verifiedYfy = false;
  /** FlyCC SettingFragment: USE_NEW_PROTOCAL = (checkDevice[2] & 0x80) === 0x80. */
  private useNewProtocol = true;
  private lastRawSettings: Uint8Array | null = null;
  private _capabilities: YfyCapabilities | null = null;
  private lastFirmwareVersion: string | null = null;
  private lastPeer: PeerDestination | null = null;
  /** SDK / build / FOTA module strings from the handshake, for chip detection. */
  private chipHint = "";
  /** EQ preset that was active before "Fixed" moved the PEQ group (this session only). */
  private preSpatialEqIndex: number | null = null;
  /** EQ preset the firmware switched to when "Fixed" was applied (this session only). */
  private spatialEqIndex: number | null = null;
  /** Set once a "Fixed" write was seen to move the EQ preset on this connection. */
  private spatialViaEqObserved = false;

  constructor(public readonly race: RaceClient) {}

  get isVerifiedYfy(): boolean {
    return this.verifiedYfy;
  }

  get capabilities(): YfyCapabilities | null {
    return this._capabilities;
  }

  /**
   * A single-unit AB1561M AirPods Max (H20 / H23 / H230, project 0x80): one chip, so there
   * is never a partner. The dual-cup H25 (project 0x81, AB1562AE) is not single-unit.
   */
  get isSingleUnitHeadset(): boolean {
    const caps = this.capabilities;
    if (caps?.projectId === YFY_PROJECT_MAX_2MIC) return false;
    return (
      caps?.projectId === YFY_PROJECT_MAX_1MIC ||
      (/AB1561/i.test(this.chipHint) && caps?.isAirPodsMax !== false)
    );
  }

  /**
   * Perform YFY handshake + compatibility gate and load full device state.
   */
  async handshakeAndRead(): Promise<{
    info: DeviceInfo;
    settings: YfySettings;
  }> {
    const initialBattery = await this.checkBattery();

    const settings = await this.readSettings();
    if (!settings) {
      this.verifiedYfy = false;
      throw new Error(
        "This device did not answer the YFY settings channel (0x2100/0x0A). " +
          "Only YFY / TigerBuilder Airoha units are supported here — nothing was modified.",
      );
    }
    this.verifiedYfy = true;

    // Run sequentially over RFCOMM so earbuds never drop concurrent RACE frames.
    const fwRaw = await this.safeReadNvkey(YFY_NVKEY.FW_VERSION);
    const modelRaw = await this.safeReadNvkey(YFY_NVKEY.MODEL_NUMBER);
    const btNameRaw = await this.safeReadNvkey(YFY_NVKEY.BT_DEVICE_NAME);
    const leNameRaw = await this.safeReadNvkey(YFY_NVKEY.BT_LE_NAME);
    const appleNameRaw = await this.safeReadNvkey(YFY_NVKEY.APPLE_NAME);
    const names = [btNameRaw, leNameRaw, appleNameRaw].map(decodeName).filter(Boolean);
    const serialRaw = await this.safeReadNvkey(YFY_NVKEY.SERIAL_MAIN);
    const leftRaw = await this.safeReadNvkey(YFY_NVKEY.SERIAL_LEFT);
    const rightRaw = await this.safeReadNvkey(YFY_NVKEY.SERIAL_RIGHT);
    const sdkVersion = await this.race.getSdkVersion();
    const buildInfo = await this.race.getBuildInfo();
    const chipHint = [sdkVersion ?? "", ...buildInfo].join(" ");
    const firmware = await this.readFirmware(fwRaw, chipHint);
    const peer = await this.race.getPeerDestination(1800);
    const battery = initialBattery ?? await readRoleBatteries(this.race);
    this.chipHint = [chipHint, firmware.fotaModule ?? ""].join(" ");

    const resolvedSettings: YfySettings = settings;

    this.lastPeer = peer;
    this.requiresAppleName ||= !!appleNameRaw?.length;
    if (peer && this.requiresAppleName) {
      // A stale partner can become primary after a role swap. A missing read
      // is inconclusive, so only report disagreements observed on the wire.
      for (const key of NAME_KEYS) {
        const value = await this.race.readPeerNvkey(key, peer).catch(() => null);
        if (!value) break;
        const name = decodeName(value);
        if (name) names.push(name);
      }
    }

    return {
      settings: resolvedSettings,
      info: {
        compatible: true,
        ...firmware,
        sdkVersion,
        buildInfo,
        modelNumber: decodeAscii(modelRaw),
        bluetoothName: decodeName(btNameRaw) ?? names[0] ?? null,
        nameMismatch: new Set(names).size > 1,
        serial: decodeAscii(serialRaw),
        serialLeft: decodeAscii(leftRaw),
        serialRight: decodeAscii(rightRaw),
        ...battery,
        peer,
      },
    };
  }

  /** What runs on the earbuds, and what only depends on that. `fwRaw` is the first answer. */
  private async readFirmware(fwRaw: Uint8Array | null, chipHint: string) {
    let firmwareVersion = decodeAscii(fwRaw);
    let fotaCompany: string | null = null;
    let fotaModule: string | null = null;
    const looksLikeLegacyAb156x = /AB156[123]/i.test(chipHint);
    if (!firmwareVersion || looksLikeLegacyAb156x) {
      if (!firmwareVersion) {
        firmwareVersion = await this.race.getFotaVersion1562(1500);
      }
      const aeInfo = await this.race.getFotaAeInfo1562(1500);
      if (aeInfo) {
        fotaCompany = aeInfo.companyName;
        fotaModule = aeInfo.moduleName;
      }
    }
    let appleModeOff: boolean | undefined;
    if (iphoneIdentityCheckApplies(extractProjectCode(firmwareVersion))) {
      const mode = await this.safeReadNvkey(YFY_NVKEY.APPLE_MODE);
      if (mode) appleModeOff = !mode[0];
    }
    this.lastFirmwareVersion = firmwareVersion;
    this.requiresAppleName ||= /865\.10\b/.test(firmwareVersion ?? "");
    const isUnpatched86510 = Boolean(
      firmwareVersion &&
      /865\.10\b/i.test(firmwareVersion) &&
      !/patch|ultra|arcade|pro\b/i.test(firmwareVersion),
    );
    return { firmwareVersion, fotaCompany, fotaModule, appleModeOff, isUnpatched86510 };
  }

  /** The version once more, for a connection on which the first answer was lost. */
  async readFirmwareAgain(): Promise<Partial<DeviceInfo>> {
    return this.readFirmware(await this.safeReadNvkey(YFY_NVKEY.FW_VERSION), this.chipHint);
  }

  private async safeReadNvkey(nvkey: number): Promise<Uint8Array | null> {
    try {
      return await this.race.readNvkey(nvkey, 1200);
    } catch {
      return null;
    }
  }

  async readSettings(): Promise<YfySettings | null> {
    try {
      const resp = await this.race.request(
        buildReadSettingsFrame(),
        (f) =>
          f.cmd === RACE_CMD.YFY_VENDOR &&
          f.type === RACE_TYPE_RESPONSE &&
          f.payload.length > 0 &&
          f.payload[0] === YFY_SUB.GET_SETTINGS,
        2000,
      );
      const parsed = parseYfySettings(resp.payload, this._capabilities);
      // No NVKEY fallback for multipoint: 0xF204 is the AAC codec flag, and 865.10 hard-codes
      // setting 21 = 0 / setting 36 = 0xFF, clears CHECK_DEVICE flags2 bit 2, and ignores
      // writes to both IDs. Unknown stays `null` instead of a guessed state.
      if (parsed) this.lastRawSettings = parsed.raw.slice();
      return parsed;
    } catch {
      return null;
    }
  }

  private async checkBattery(): Promise<BatterySnapshot | null> {
    try {
      const chk = await this.race.request(buildCheckDeviceFrame(),
        (f) => f.cmd === RACE_CMD.YFY_VENDOR && f.payload[0] === YFY_SUB.CHECK_DEVICE, 1500);
      const caps = parseYfyCheckDevice(chk.payload);
      if (caps) {
        this._capabilities = caps;
        this.useNewProtocol = caps.useNewProtocol;
      }
      return parseYfyBattery(chk.payload);
    } catch {
      return null;
    }
  }

  async readBatterySnapshot(): Promise<BatterySnapshot> {
    return (await this.checkBattery()) ?? readRoleBatteries(this.race);
  }

  async readBattery() {
    const snapshot = await this.readBatterySnapshot();
    return { agent: snapshot.batteryAgent, partner: snapshot.batteryPartner };
  }

  /** Listen for events already emitted by the buds. No wakeups or polling. */
  onBattery(callback: (snapshot: BatterySnapshot) => void): () => void {
    return this.race.onFrame((frame) => {
      const reading = batteryEvent(frame);
      if (reading) callback(reading);
    });
  }

  /** Listen for unsolicited 0x2100/0x0D status notifications (ANC mode, game mode, EMP, Conversation Awareness). */
  onStatus(callback: (patch: YfyStatusPatch) => void): () => void {
    return this.race.onFrame((frame) => {
      if (frame.cmd !== RACE_CMD.YFY_VENDOR) return;
      const patch = parseYfyStatusEvent(frame.payload);
      if (patch) callback(patch);
    });
  }

  /** Listen for unsolicited 0x2100/0x0D subtype 0x03 head-tracking wear status (both buds in-ear). */
  onHeadTrackingWear(
    callback: (status: { bothInEar: boolean; raw: number }) => void,
  ): () => void {
    return this.race.onFrame((frame) => {
      if (frame.cmd !== RACE_CMD.YFY_VENDOR) return;
      const status = parseYfyHeadTrackingWearEvent(frame.payload);
      if (status) callback(status);
    });
  }

  /** Listen for unsolicited 0x2100/0x0D subtype 0x02 gyro calibration status events. */
  onGyroCalibration(
    callback: (status: { left: GyroCalStatus; right: GyroCalStatus }) => void,
  ): () => void {
    return this.race.onFrame((frame) => {
      if (frame.cmd !== RACE_CMD.YFY_VENDOR) return;
      const status = parseYfyGyroCalEvent(frame.payload);
      if (status) callback(status);
    });
  }

  private assertVerified(): void {
    if (!this.verifiedYfy) {
      throw new Error(
        "Refusing to write before YFY compatibility gate passes.",
      );
    }
  }

  private async sendSettingCommand(settingId: number, value: number): Promise<void> {
    if (this.useNewProtocol || !this.lastRawSettings) {
      await this.race.request(
        buildSetSettingFrame(settingId, value),
        (f) =>
          f.cmd === RACE_CMD.YFY_VENDOR &&
          f.type === RACE_TYPE_RESPONSE &&
          f.payload.length >= 1 &&
          f.payload[0] === YFY_SUB.SET_SETTING,
        2000,
      );
      return;
    }
    try {
      await this.race.request(
        buildLegacyConfigFrame(this.lastRawSettings, settingId, value),
        (f) =>
          f.cmd === RACE_CMD.YFY_VENDOR &&
          f.type === RACE_TYPE_RESPONSE &&
          f.payload.length >= 1 &&
          f.payload[0] === YFY_SUB.SET_CONFIG_LEGACY,
        1500,
      );
    } catch {
      // Fallback to 0x0F if the bud advertises bit 7 clear but still accepts single-setting writes.
      await this.race.request(
        buildSetSettingFrame(settingId, value),
        (f) =>
          f.cmd === RACE_CMD.YFY_VENDOR &&
          f.type === RACE_TYPE_RESPONSE &&
          f.payload.length >= 1 &&
          f.payload[0] === YFY_SUB.SET_SETTING,
        2000,
      );
      this.useNewProtocol = true;
    }
  }

  async setSetting(settingId: number, value: number): Promise<YfySettings> {
    this.assertVerified();
    await this.sendSettingCommand(settingId, value);
    await new Promise((r) => setTimeout(r, 80));
    const refreshed = await this.readSettings();
    if (!refreshed) {
      throw noReply("Could not read back updated settings from earbuds.");
    }
    return refreshed;
  }

  /**
   * One command of `nodCorrection.ts` and what the earbuds report to it. Never sent to other firmware:
   * the values belong to setting 33, which is Conversation Awareness there.
   */
  async nodCommand(code: number): Promise<NodReport> {
    this.assertVerified();
    if (!isNodTestBuild(this.lastFirmwareVersion)) {
      throw new Error("Refusing a nod command on firmware that does not know it.");
    }
    let report: NodReport | null = null;
    let heard = () => {};
    const stopListening = this.race.onFrame((f) => {
      const said = f.cmd === RACE_CMD.YFY_VENDOR ? parseNodReport(f.payload) : null;
      if (!said) return;
      report = said;
      heard();
    });
    try {
      await this.race.request(
        // Always the single write. The old way sends every setting along.
        buildSetSettingFrame(NOD_SETTING_ID, code),
        (f) =>
          f.cmd === RACE_CMD.YFY_VENDOR &&
          f.type === RACE_TYPE_RESPONSE &&
          f.payload[0] === YFY_SUB.SET_SETTING,
        2000,
      );
      // The report comes first. Over Bluetooth LE the two may still change places.
      if (!report) {
        await new Promise<void>((resolve) => {
          heard = resolve;
          setTimeout(resolve, 500);
        });
      }
    } finally {
      stopListening();
    }
    if (!report) throw noReply("The earbuds took the nod command but sent no report.");
    return report;
  }

  async setPopup(
    enabled: boolean,
  ): Promise<{ settings: YfySettings; confirmed: boolean }> {
    const settings = await this.setSetting(
      YFY_SETTING_ID.POPUP_OFF,
      enabled ? 0 : 1,
    );
    return { settings, confirmed: settings.popupEnabled === enabled };
  }

  async setAncMode(mode: AncMode): Promise<YfySettings> {
    this.assertVerified();
    const code = encodeAncMode(mode);
    // ANC DSP transitions run asynchronously and emit 0x0D/0x08 when settled.
    let pushedMode: AncMode | null = null;
    const unsub = this.onStatus((patch) => {
      if (patch.ancMode) pushedMode = patch.ancMode;
    });
    try {
      await this.sendSettingCommand(YFY_SETTING_ID.ANC_MODE, code);
      for (const delayMs of [120, 260, 380]) {
        await new Promise((r) => setTimeout(r, delayMs));
        const refreshed = await this.readSettings();
        if (!refreshed) continue;
        if (refreshed.ancMode === mode) return refreshed;
        if (pushedMode === mode) {
          return { ...refreshed, ancMode: mode };
        }
      }
      const finalRead = await this.readSettings();
      if (!finalRead) {
        throw noReply("Could not read back updated settings from earbuds.");
      }
      return pushedMode === mode ? { ...finalRead, ancMode: mode } : finalRead;
    } finally {
      unsub();
    }
  }

  /** Configure only the controls this build exposes. Apple routing is independent. */
  async configureSmartSwitching(): Promise<YfySettings> {
    this.assertVerified();
    let current = await this.readSettings();
    if (!current?.empModeSupported) throw new Error("Smart switching mode is unavailable.");
    if (current.empSwitchSupported && current.empEnabled === false) {
      current = await this.setEmpMultipoint(true);
    }
    if (!current.empModeSupported || current.empMode !== "smart") {
      current = await this.setEmpMode("smart");
    }
    if (current.empEnabled === false) throw new Error("The earbuds still report multipoint off.");
    return current;
  }

  async setEmpMultipoint(enabled: boolean): Promise<YfySettings> {
    // Verified from FlyCC SettingFragment.java: setting 36 (SETTING_EMP_START), 1 = ON, 2 = OFF.
    this.assertVerified();
    if (!(await this.readSettings())?.empSwitchSupported) {
      throw new Error("This firmware does not expose a multipoint switch.");
    }
    const result = await this.setSetting(YFY_SETTING_ID.EMP_MULTIPOINT, enabled ? 1 : 2);
    if (!result.empSwitchSupported || result.empEnabled !== enabled) {
      throw new Error("The earbuds did not confirm the multipoint change.");
    }
    return result;
  }

  async setEmpMode(mode: EmpSwitchMode): Promise<YfySettings> {
    // Verified from FlyCC R.array.emp_mode_select: 0 = Smart EMP, 1 = Normal EMP.
    this.assertVerified();
    if (!(await this.readSettings())?.empModeSupported) {
      throw new Error("Switching mode unavailable.");
    }
    const result = await this.setSetting(YFY_SETTING_ID.EMP_MODE, mode === "normal" ? 1 : 0);
    if (!result.empModeSupported || result.empMode !== mode) {
      throw new Error("The earbuds did not confirm the switching mode.");
    }
    return result;
  }

  /**
   * Setting 20 (FlyCC `headTrackingSelect`): `[0x0F, 20, 0, 0, mode, 0]`, 1 = Off,
   * 2 = Head Tracked, 3 = Fixed. FlyCC never reads back after this write.
   *
   * None of it is spatial audio (read from 705.59 and 865.10). "Head Tracked" makes left or right
   * louder every 0.1 s as the head turns, and stops as soon as an Apple device connects.
   *
   * 865.10 (`set_head_tracking` @ `0x0825b91c`) stores the mode in RAM + NVKEY 0xFB05 before
   * it ACKs, so the `0x0A` readback is already current. On that build "Fixed" is implemented by
   * switching the PEQ group to a reserved slot (see `spatialEqSlotIndex`); Off / Head Tracked
   * only restore the previous group from a RAM copy, and skip the restore when that copy is 0
   * (after the buds reboot or go back in the case). The EQ then stays on the spatial slot and
   * audio stays muffled. This method restores the EQ preset itself when that happens.
   */
  async setHeadTracking(mode: HeadTrackingMode): Promise<YfySettings> {
    this.assertVerified();
    const code = mode === "head-tracked" ? 2 : mode === "fixed" ? 3 : 1;
    const before = await this.readSettings();
    if (mode === "fixed" && before && before.headTracking !== "fixed") {
      this.preSpatialEqIndex = before.eqPresetIndex;
      this.spatialEqIndex = null;
    }
    await this.sendSettingCommand(YFY_SETTING_ID.SPATIAL_HEAD_TRACKING, code);
    // Other builds may apply the IMU / DSP change after the ACK; poll like setAncMode.
    let current: YfySettings | null = null;
    for (const delayMs of [120, 260, 380]) {
      await new Promise((r) => setTimeout(r, delayMs));
      current = (await this.readSettings()) ?? current;
      if (current?.headTracking === mode) break;
    }
    if (!current) {
      current = await this.readSettings();
      if (!current) {
        throw noReply("Could not read back updated settings from earbuds.");
      }
    }
    if (current.headTracking !== mode) return current;

    if (mode === "fixed") {
      if (before && current.eqPresetIndex !== before.eqPresetIndex) {
        this.spatialEqIndex = current.eqPresetIndex;
        this.spatialViaEqObserved = true;
      }
      return current;
    }
    if (before?.headTracking === "fixed") {
      return this.restoreEqAfterSpatial(before, current);
    }
    return current;
  }

  /** Put the EQ preset back when the firmware left it on the "Fixed" spatial slot. */
  private async restoreEqAfterSpatial(
    whileFixed: YfySettings,
    after: YfySettings,
  ): Promise<YfySettings> {
    const preferred = this.preSpatialEqIndex;
    const known = this.spatialEqIndex;
    this.preSpatialEqIndex = null;
    this.spatialEqIndex = null;
    if (!this.spatialViaEqObserved && !isYfy86510(this.lastFirmwareVersion)) return after;

    const count = after.eqPresetCount;
    const spatialIndex = known ?? whileFixed.eqPresetIndex;
    if (after.eqPresetIndex !== spatialIndex) return after; // firmware restored it already
    if (known === null && !isPlausibleSpatialEqSlot(count, spatialIndex)) return after;

    let target =
      preferred !== null && preferred !== spatialIndex && preferred < count
        ? preferred
        : inferPreSpatialEqIndex(count, spatialIndex);
    if (target === null) target = spatialIndex === 0 ? 1 : 0;
    if (target === spatialIndex || target >= count) return after;

    return this.setSetting(YFY_SETTING_ID.EQ_PRESET, target & 0x0f);
  }

  async setHeadGestures(
    enabled: boolean,
    currentRaw: number,
  ): Promise<YfySettings> {
    const next = enabled ? currentRaw | 0x10 : currentRaw & ~0x10;
    return this.setSetting(YFY_SETTING_ID.HEAD_GESTURES, next);
  }

  /** FlyCC writes both nibbles of setting 19 together. */
  async setPressTiming(speed: number, hold: number): Promise<YfySettings> {
    const v = ((Math.max(0, Math.min(2, hold)) << 4) | Math.max(0, Math.min(2, speed))) & 0xff;
    return this.setSetting(YFY_SETTING_ID.PRESS_TIMING, v);
  }

  async setWindSensitivity(level: number): Promise<YfySettings> {
    return this.setSetting(YFY_SETTING_ID.WIND_NOISE_SENSITIVITY, Math.max(0, Math.min(2, level)));
  }

  async setAncFilter(filter: 1 | 2 | 3): Promise<YfySettings> {
    return this.setSetting(YFY_SETTING_ID.ANC_FILTER, filter);
  }

  async setTouchWhileWorn(enabled: boolean): Promise<YfySettings> {
    return this.setSetting(YFY_SETTING_ID.TOUCH_WHILE_WORN, enabled ? 1 : 0);
  }

  /** Keeps the 0x10 "gestures on" bit; low nibble picks which motion accepts. */
  async setHeadGestureAccept(shake: boolean, currentRaw: number): Promise<YfySettings> {
    return this.setSetting(YFY_SETTING_ID.HEAD_GESTURES, (currentRaw & 0xf0) | (shake ? 1 : 0));
  }

  /**
   * Re-zero the head-tracking gyros (FlyCC "Gyro calibration"). Keep the buds still.
   * 865.10 ACKs IDs 100/101 without acting on them (see `YFY_865_10_NOOP_SETTING_IDS`).
   */
  async calibrateGyro(): Promise<YfySettings> {
    return this.setSetting(YFY_SETTING_ID.GYRO_CALIBRATE, 0);
  }

  /** Sync the gyro calibration between both buds (FlyCC "Synchronize"). */
  async syncGyro(): Promise<YfySettings> {
    return this.setSetting(YFY_SETTING_ID.GYRO_SYNC, 0);
  }

  async setConversationAwareness(enabled: boolean): Promise<YfySettings> {
    // Verified from FlyCC SettingFragment.java:827-835: 1 = ON, 2 = OFF.
    return this.setSetting(
      YFY_SETTING_ID.CONVERSATION_AWARENESS,
      enabled ? 1 : 2,
    );
  }

  async setInEarDetection(enabled: boolean): Promise<YfySettings> {
    return this.setSetting(YFY_SETTING_ID.IN_EAR_DETECTION, enabled ? 1 : 0);
  }

  async setHeySiri(enabled: boolean): Promise<YfySettings> {
    return this.setSetting(YFY_SETTING_ID.HEY_SIRI, enabled ? 1 : 0);
  }

  async setGameMode(enabled: boolean): Promise<YfySettings> {
    return this.setSetting(YFY_SETTING_ID.GAME_MODE, enabled ? 1 : 0);
  }

  async setWindNoiseReduction(enabled: boolean): Promise<YfySettings> {
    return this.setSetting(YFY_SETTING_ID.WIND_NOISE, enabled ? 1 : 0);
  }

  async setCaseChime(enabled: boolean): Promise<YfySettings> {
    return this.setSetting(YFY_SETTING_ID.CASE_CHIME, enabled ? 1 : 0);
  }

  async setAdaptiveAnc(enabled: boolean): Promise<YfySettings> {
    return this.setSetting(YFY_SETTING_ID.ADAPTIVE_ANC, enabled ? 1 : 0);
  }

  async setVividTransparency(enabled: boolean): Promise<YfySettings> {
    return this.setSetting(YFY_SETTING_ID.VIVID_TRANSPARENCY, enabled ? 1 : 0);
  }

  /** Setting 17 (L) / 18 (R): Stem squeeze sensitivity (0–100%, FlyCC default reset 75%). */
  async setPressSensitivity(side: "L" | "R", percent: number): Promise<YfySettings> {
    const clamped = Math.max(0, Math.min(100, Math.round(percent)));
    const id =
      side === "L"
        ? YFY_SETTING_ID.PRESS_SENSITIVITY_L
        : YFY_SETTING_ID.PRESS_SENSITIVITY_R;
    return this.setSetting(id, clamped);
  }

  /** Setting 31 (L) / 32 (R): In-Ear Detection sensitivity (0–100%, FlyCC default reset 40%). */
  async setInEarSensitivity(side: "L" | "R", percent: number): Promise<YfySettings> {
    const clamped = Math.max(0, Math.min(100, Math.round(percent)));
    const id =
      side === "L"
        ? YFY_SETTING_ID.IN_EAR_SENSITIVITY_L
        : YFY_SETTING_ID.IN_EAR_SENSITIVITY_R;
    return this.setSetting(id, clamped);
  }

  /** Setting 26 (Call Control): 0 = Press Once (Click), 1 = Press Twice (Double click). */
  async setEndCall(mode: EndCallMode): Promise<YfySettings> {
    return this.setSetting(YFY_SETTING_ID.END_CALL, mode === 1 ? 1 : 0);
  }

  /** Setting 24 (AirPods Max): 0 = Back to Front, 1 = Front to Back. */
  async setDigitalCrown(direction: DigitalCrownDirection): Promise<YfySettings> {
    return this.setSetting(YFY_SETTING_ID.DIGITAL_CROWN, direction === 1 ? 1 : 0);
  }

  /** Setting 25 (AirPods Max): 0..3 ANC button cycle mode. */
  async setAncButton(mode: AncButtonMode): Promise<YfySettings> {
    const clamped = Math.max(0, Math.min(3, Math.round(mode)));
    return this.setSetting(YFY_SETTING_ID.ANC_BUTTON, clamped);
  }

  /** Setting 27 (AirPods Max): Headset color / theme index. */
  async setMaxColor(index: number): Promise<YfySettings> {
    const max = this._capabilities?.maxColorIsGen2
      ? MAX2_COLOR_LABELS.length - 1
      : MAX_COLOR_LABELS.length - 1;
    const clamped = Math.max(0, Math.min(max, Math.round(index)));
    return this.setSetting(YFY_SETTING_ID.MAX_COLOR, clamped);
  }

  /**
   * Setting 35 (Left/Right Ear Adapt):
   * Verified from FlyCC SettingFragment.java:760-775:
   *   bit 0 (0x01) = enabled (1) / disabled (0)
   *   bit 1 (0x02) = non-Chinese voice prompt flag (set when !isChinese()).
   */
  async setLeftRightAdapt(enabled: boolean, englishPrompt = true): Promise<YfySettings> {
    const val = (enabled ? 1 : 0) | (englishPrompt ? 2 : 0);
    return this.setSetting(YFY_SETTING_ID.LEFT_RIGHT_ADAPT, val);
  }

  async setEqPreset(index: number): Promise<YfySettings> {
    return this.setSetting(YFY_SETTING_ID.EQ_PRESET, index & 0x0f);
  }

  /**
   * Write the main serial number (NVKEY 0xFB01) to BOTH earbuds (agent + peer relay)
   * and read back to verify. Always gated behind YFY compatibility check.
   */
  async setSerial(
    rawSerial: string,
  ): Promise<{ serial: string; syncedBothBuds: boolean }> {
    this.assertVerified();
    const clean = rawSerial.trim();
    if (
      !clean ||
      clean.length > SERIAL_MAX_LEN ||
      !/^[\x20-\x7e]+$/.test(clean)
    ) {
      throw new Error(
        `Serial must be printable ASCII (1–${SERIAL_MAX_LEN} characters).`,
      );
    }

    const bytes = new TextEncoder().encode(clean);
    const peer = await this.race.getPeerDestination();
    const ok = await this.race.writeNvkey(YFY_NVKEY.SERIAL_MAIN, bytes);
    if (!ok) {
      throw new Error("The earbuds rejected the serial write.");
    }

    let syncedBothBuds = false;
    if (peer) {
      const inner = buildWriteNvkeyFrame(YFY_NVKEY.SERIAL_MAIN, bytes);
      try {
        await this.race.relayFrame(inner, peer, RACE_CMD.NVKEY_WRITE, 2000);
        syncedBothBuds = true;
      } catch {
        syncedBothBuds = false;
      }
    }

    const readBack = decodeAscii(
      await this.safeReadNvkey(YFY_NVKEY.SERIAL_MAIN),
    );
    if (readBack !== clean) {
      throw new Error(
        `Read-back mismatch: expected "${clean}", got "${readBack ?? "empty"}".`,
      );
    }
    return { serial: readBack, syncedBothBuds };
  }

  /**
   * Read or write an arbitrary YFY / Airoha NVKEY (advanced / experimental flag lab).
   */
  async readCustomNvkey(nvkey: number): Promise<Uint8Array | null> {
    this.assertVerified();
    return this.race.readNvkey(nvkey);
  }

  /**
   * Write one NVKEY on the connected bud and, when asked, relay the write to the partner.
   * A relayed write is read back from the partner, so the result says what the partner
   * really holds instead of assuming the relay worked.
   */
  async writeCustomNvkey(
    nvkey: number,
    value: Uint8Array,
    relayToPeer = true,
  ): Promise<CustomNvkeyWriteResult> {
    this.assertVerified();
    const ok = await this.race.writeNvkey(nvkey, value);
    if (!ok) return { ok: false, partner: "not-relayed" };
    if (!relayToPeer) return { ok: true, partner: "not-relayed" };
    const peer = await this.race.getPeerDestination();
    if (!peer) return { ok: true, partner: "no-partner" };
    let relayFailed = false;
    try {
      await this.race.relayFrame(
        buildWriteNvkeyFrame(nvkey, value),
        peer,
        RACE_CMD.NVKEY_WRITE,
        2000,
      );
    } catch {
      relayFailed = true;
    }
    let readBack: Uint8Array | null;
    try {
      readBack = await this.race.readPeerNvkey(nvkey, peer, 2500, {
        privateReply: isIdentityNvkey(nvkey),
      });
    } catch {
      return { ok: true, partner: relayFailed ? "relay-failed" : "unreadable" };
    }
    if (readBack && bytesEqual(readBack, value)) return { ok: true, partner: "verified" };
    if (!readBack) return { ok: true, partner: relayFailed ? "relay-failed" : "unreadable" };
    return { ok: true, partner: relayFailed ? "relay-failed" : "mismatch" };
  }

  /**
   * Send one `RACE_FIND_ME` (0x2C01) request and return the status byte of its 0x5B reply,
   * or `null` when no reply arrives in time.
   */
  private async sendFindMe(
    enable: boolean,
    target: FindMeTarget,
    blink: boolean,
  ): Promise<number | null> {
    try {
      const resp = await this.race.request(
        buildFindMeFrame(enable, target, blink),
        (f) => f.cmd === 0x2c01 && f.type === RACE_TYPE_RESPONSE,
        FIND_ME_REPLY_MS,
      );
      return resp.payload.length >= 1 ? resp.payload[0] : null;
    } catch (err) {
      // A missing reply is "no answer"; a failed write must still surface.
      if (err instanceof Error && /timed out/i.test(err.message)) return null;
      throw err;
    }
  }

  /**
   * Trigger (or stop) the Find My Earbuds alert (`RACE_FIND_ME = 0x2C01`: [blink, ring, target]).
   * Target mapping verified from FlyCC `AB158xDeviceControl.doSetFindMyBuds` & `MmiStageFindMe`:
   *   0 = left, 1 = right, 2 = both.
   *
   * The S865 firmware (stock V310.1.865.10 and ULTRA, byte-identical handler at 0x081F7834)
   * answers every request with a 0x5B status and only rings when that status is 0:
   *  - A target that is the connected bud's own side is applied locally, always.
   *  - Any other target, including `both`, is first checked against an internal link state.
   *    If that check fails the reply is status 1 and nothing rings, not even the connected bud.
   * The app used to fire the frame and never read the reply, so that refusal was silent. This
   * now reads the reply and, when `both` is refused, asks each bud on its own (the connected
   * bud accepts its own side; the partner is reached through the relay when the firmware allows).
   * `blink` defaults to `enable` so a start is [1, 1, target], what FlyCC's own Find My sends
   * (behavior 3); the firmware relays [ring, blink] to the partner in swapped order, which is
   * harmless when both are set. A stop is always best-effort and never throws on a refusal.
   *
   * Throws only when a bud explicitly refused every request on a start. A firmware that never
   * answers is treated as sent, as before.
   */
  async triggerFindMe(
    enable: boolean,
    target: FindMeTarget = "both",
    blink: boolean = enable,
  ): Promise<FindMeOutcome> {
    this.assertVerified();
    const attempts: FindMeOutcome["attempts"] = [];
    const acked: FindMeTarget[] = [];
    const ask = async (t: FindMeTarget): Promise<number | null> => {
      const status = await this.sendFindMe(enable, t, blink);
      attempts.push({ target: t, status });
      if (status === 0) acked.push(t);
      return status;
    };

    const first = await ask(target);
    if (first === 0) return { acked, attempts, unconfirmed: false };
    // `both` (or a single side) was refused or unanswered: try each bud on its own.
    const rest: FindMeTarget[] =
      target === "both" ? ["left", "right"] : [];
    for (const t of rest) {
      try {
        await ask(t);
      } catch (err) {
        // If an earlier bud already accepted, preserve that partial success so callers
        // still enable Stop and schedule cleanup rather than discarding the live ring.
        if (acked.length > 0) {
          attempts.push({ target: t, status: null });
          break;
        }
        throw err;
      }
    }

    if (acked.length > 0) return { acked, attempts, unconfirmed: false };
    const refused = attempts.filter((a) => a.status !== null);
    if (refused.length === 0) {
      // No reply at all: an older build that never answers. Keep the fire-and-forget result.
      return { acked, attempts, unconfirmed: true };
    }
    if (!enable) return { acked, attempts, unconfirmed: false };
    const detail = attempts
      .map(
        (a) =>
          `${a.target}: ${a.status === null ? "no reply" : `status 0x${a.status.toString(16)}`}`,
      )
      .join(", ");
    throw new Error(
      `The earbuds refused Find My (${detail}). Take both buds out of the case, make sure both are connected, then try again.`,
    );
  }

  /**
   * Read both copies before writing. Older models may lack optional name records.
   * A single-unit AB1561M AirPods Max has no partner: only its own copy is read, and
   * `partner` is `null` in every record.
   */
  async readNameRecords(): Promise<{
    peer: PeerDestination | null;
    records: Array<{ key: number; agent: string | null; partner: string | null }>;
  }> {
    this.assertVerified();
    let peer = await this.race.getPeerDestination();
    for (let retry = 0; !peer && retry < 2; retry++) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      peer = await this.race.getPeerDestination();
    }
    if (!peer) {
      if (!this.isSingleUnitHeadset) {
        throw new StudioError("identity.nameNeedsBoth");
      }
      const records: Array<{ key: number; agent: string | null; partner: null }> = [];
      for (const key of NAME_KEYS) {
        const agent = await this.race.readNvkey(key);
        if (!agent) throw new StudioError("identity.nameUnread");
        if (!agent.length && key !== YFY_NVKEY.BT_DEVICE_NAME && !this.requiresAppleName) continue;
        records.push({ key, agent: decodeName(agent), partner: null });
      }
      return { peer: null, records };
    }
    const records = [];
    for (const key of NAME_KEYS) {
      const agent = await this.race.readNvkey(key);
      const partner = await this.race.readPeerNvkey(key, peer);
      if (!agent || !partner) throw new StudioError("identity.nameUnread");
      if (!agent.length && !partner.length && key !== YFY_NVKEY.BT_DEVICE_NAME && !this.requiresAppleName) continue;
      records.push({ key, agent: decodeName(agent), partner: decodeName(partner) });
    }
    return { peer, records };
  }

  async setBluetoothName(name: string): Promise<boolean> {
    this.assertVerified();
    const clean = name.trim();
    const bytes = new TextEncoder().encode(clean);
    if (!bytes.length || bytes.length > 32 || clean.includes("\0")) {
      throw new Error("Device name must be 1–32 UTF-8 bytes with no null characters.");
    }
    const { peer, records } = await this.readNameRecords();
    // The factory fields hold the raw UTF-8 bytes without a trailing NUL.
    for (const { key, agent, partner } of records) {
      if (agent !== clean && !(await this.race.writeNvkey(key, bytes))) {
        throw new StudioError("identity.renameRefused");
      }
      if (peer && partner !== clean) {
        await this.race.relayFrame(buildWriteNvkeyFrame(key, bytes), peer, RACE_CMD.NVKEY_WRITE);
      }
    }
    // Some firmware answers "written" and keeps the name that is built into it (seen on an S235).
    const wrong = async () => {
      const keptOld = { agent: false, partner: false };
      for (const { key } of records) {
        if (decodeName(await this.race.readNvkey(key)) !== clean) keptOld.agent = true;
        if (peer && decodeName(await this.race.readPeerNvkey(key, peer)) !== clean) keptOld.partner = true;
      }
      return keptOld;
    };
    let kept = await wrong();
    if (kept.agent || kept.partner) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      kept = await wrong();
    }
    if (kept.agent || kept.partner) {
      throw new StudioError(peer && kept.agent !== kept.partner ? "identity.nameHalf" : "identity.nameKept");
    }
    return true;
  }

  /**
   * Read-only cryptographic verification of the active firmware installed in flash
   * via `RACE 0x0431` (CM4 + ROFS partitions, plus optional partner bud sync check).
   */
  async verifyInstalledFirmware(
    options: VerifyInstalledFirmwareOptions = {},
  ): Promise<FirmwareVerificationResult> {
    return runVerifyInstalledFirmware(this.race, {
      firmwareVersion:
        options.firmwareVersion !== undefined
          ? options.firmwareVersion
          : this.lastFirmwareVersion ?? undefined,
      peer:
        options.peer !== undefined
          ? options.peer
          : this.lastPeer ?? undefined,
      ...options,
    });
  }
}
