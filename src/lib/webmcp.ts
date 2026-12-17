/**
 * Optional WebMCP (`document.modelContext` / `navigator.modelContext`) tool surface
 * for browser-mediated AI assistants.
 *
 * Design & security invariants:
 *   1. Strictly optional and feature-detected — complete no-op when the browser does
 *      not expose `document.modelContext` or `navigator.modelContext`.
 *   2. Read/write safe controls and telemetry only, with verified read-back receipts
 *      and strict runtime input validation (browsers do not enforce JSON Schema bounds).
 *   3. Device pairing (Web Serial / Web Bluetooth / Bridge), FOTA firmware flashing,
 *      serial number mutation, and arbitrary NVKEY writes are NEVER exposed — those
 *      remain 100% human-gated in the UI.
 *   4. All hardware reads/writes are serialized via an internal FIFO queue and refused
 *      while `fotaLock` is active.
 */

import {
  A2DP_LATENCY_BOUNDS,
  ANC_GAIN_BOUNDS,
  CHIME_VOLUME_MAX_LEVEL,
  clampAncGainDb,
  clampChimeVolumeLevel,
  clampPassthruGainDb,
  readA2dpLatency,
  readAncRuntimeGain,
  readChimeVolume,
  setAncRuntimeGain,
  setChimeVolume,
  snapA2dpLatencyMs,
  writeA2dpLatency,
} from "./dspControls";
import type { HrAncMode, HrSettings } from "./hr";
import type { BluetrumSettings } from "./bluetrum";
import {
  HUILIAN_EQ_CUSTOM_ID,
  huilianCustomEqSupport,
  type HuilianNoiseMode,
  type HuilianSettings,
  type HuilianSpatialMode,
} from "./huilian";
import {
  CURATED_PRESETS,
  createDefaultBands,
  decodeEqShareCode,
  type BandFilterType,
  type EqBand,
} from "./peq";
import type {
  AncMode,
  DeviceInfo,
  EndCallMode,
  HeadTrackingMode,
  YfySettings,
} from "./yfy";
import type { Session } from "../session";

export interface WebMcpToolAnnotations {
  readOnlyHint?: boolean;
  consequentialHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
}

export interface WebMcpToolResult {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
}

export interface WebMcpExecuteOptions {
  signal?: AbortSignal;
}

export interface WebMcpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: WebMcpToolAnnotations;
  execute: (
    input: Record<string, unknown>,
    options?: WebMcpExecuteOptions,
  ) => Promise<WebMcpToolResult>;
}

/** Compatible with both W3C `document.modelContext` and early `navigator.modelContext` shapes. */
export interface WebMcpModelContext {
  registerTool?: (
    tool: WebMcpToolDefinition,
    options?: { signal?: AbortSignal },
  ) => void | Promise<void>;
  unregisterTool?: (name: string) => void | Promise<void>;
  provideContext?: (options: {
    tools: WebMcpToolDefinition[];
  }) => void | Promise<void>;
  clearContext?: () => void | Promise<void>;
}

export interface WebMcpHostAdapter {
  getSession: () => Session | null;
  isFotaLocked: () => boolean;
  setYfySettings: (settings: YfySettings) => void;
  patchHlSettings: (patch: Partial<HuilianSettings>) => void;
  patchHrSettings: (patch: Partial<HrSettings>) => void;
  patchBluetrumSettings?: (patch: Partial<BluetrumSettings>) => void;
  patchYfyInfo: (patch: Partial<DeviceInfo>) => void;
}

export interface WebMcpRegistration {
  active: boolean;
  toolNames: string[];
  cleanup: () => void;
}

function okResult(payload: unknown): WebMcpToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
  };
}

function errResult(code: string, message: string): WebMcpToolResult {
  return {
    isError: true,
    content: [
      {
        type: "text",
        text: JSON.stringify({ ok: false, code, error: message }),
      },
    ],
  };
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function stripRawYfySettings(s: YfySettings): Omit<YfySettings, "raw"> {
  const { raw: _raw, ...rest } = s;
  return rest;
}

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new Error("Tool call was cancelled.");
  }
}

function parseOptionalBool(
  input: Record<string, unknown>,
  key: string,
): boolean | undefined {
  if (!(key in input) || input[key] === undefined) return undefined;
  if (typeof input[key] !== "boolean") {
    throw new Error(`"${key}" must be a boolean.`);
  }
  return input[key] as boolean;
}

function parseOptionalInt(
  input: Record<string, unknown>,
  key: string,
  min: number,
  max: number,
): number | undefined {
  if (!(key in input) || input[key] === undefined) return undefined;
  const v = input[key];
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) {
    throw new Error(`"${key}" must be an integer between ${min} and ${max}.`);
  }
  return v;
}

function parseOptionalNumber(
  input: Record<string, unknown>,
  key: string,
  min: number,
  max: number,
): number | undefined {
  if (!(key in input) || input[key] === undefined) return undefined;
  const v = input[key];
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) {
    throw new Error(`"${key}" must be a finite number between ${min} and ${max}.`);
  }
  return v;
}

const VALID_ANC_MODES = new Set<AncMode>([
  "off",
  "anc",
  "transparency",
  "adaptive",
]);
const VALID_HR_ANC_MODES = new Set<HrAncMode>([
  "off",
  "anc",
  "transparency",
  "adaptive",
]);
const VALID_HL_NOISE_MODES = new Set<HuilianNoiseMode>([
  "wind",
  "anc",
  "transparency",
  "adaptive",
]);
const VALID_HL_SPATIAL_MODES = new Set<HuilianSpatialMode>([
  "off",
  "fixed",
  "head-tracked",
]);
const VALID_HEAD_TRACKING = new Set<HeadTrackingMode>([
  "off",
  "head-tracked",
  "fixed",
]);
const VALID_BAND_TYPES = new Set<BandFilterType>([
  "peaking",
  "lowshelf",
  "highshelf",
]);

function parseExplicitBands(raw: unknown): EqBand[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 10) {
    throw new Error("bands must be an array of 1 to 10 band objects.");
  }
  const defaults = createDefaultBands();
  return raw.map((item, idx) => {
    if (!isPlainObject(item)) {
      throw new Error(`bands[${idx}] must be an object with freq and gain.`);
    }
    const def = defaults[idx];
    if (
      typeof item.freq !== "number" ||
      !Number.isFinite(item.freq) ||
      item.freq < 20 ||
      item.freq > 20000
    ) {
      throw new Error(`bands[${idx}].freq must be a number in 20..20000 Hz.`);
    }
    if (
      typeof item.gain !== "number" ||
      !Number.isFinite(item.gain) ||
      item.gain < -12 ||
      item.gain > 12
    ) {
      throw new Error(`bands[${idx}].gain must be a number in -12..12 dB.`);
    }
    let q = def.q;
    if (item.q !== undefined) {
      if (
        typeof item.q !== "number" ||
        !Number.isFinite(item.q) ||
        item.q < 0.3 ||
        item.q > 10
      ) {
        throw new Error(`bands[${idx}].q must be a number in 0.3..10.`);
      }
      q = Math.round(item.q * 100) / 100;
    }
    let type: BandFilterType = "peaking";
    if (item.type !== undefined) {
      if (
        typeof item.type !== "string" ||
        !VALID_BAND_TYPES.has(item.type as BandFilterType)
      ) {
        throw new Error(
          `bands[${idx}].type must be "peaking", "lowshelf", or "highshelf".`,
        );
      }
      type = item.type as BandFilterType;
    }
    let enabled = true;
    if (item.enabled !== undefined) {
      if (typeof item.enabled !== "boolean") {
        throw new Error(`bands[${idx}].enabled must be a boolean.`);
      }
      enabled = item.enabled;
    }
    return {
      freq: Math.round(item.freq),
      gain: Math.round(item.gain * 10) / 10,
      q,
      type,
      enabled,
    };
  });
}

function padBandsToTen(bands: EqBand[]): EqBand[] {
  const defaults = createDefaultBands();
  return defaults.map(
    (def, i) => bands[i] ?? { ...def, gain: 0, enabled: false },
  );
}

/**
 * Feature-detect the browser's WebMCP container (`document.modelContext` per latest W3C
 * draft, falling back to `navigator.modelContext` for earlier experimental builds).
 */
export function getWebMcpModelContext(env?: {
  document?: { modelContext?: WebMcpModelContext } | null;
  navigator?: { modelContext?: WebMcpModelContext } | null;
}): WebMcpModelContext | null {
  const doc =
    env && "document" in env
      ? env.document
      : typeof document !== "undefined"
        ? (document as Document & { modelContext?: WebMcpModelContext })
        : null;
  if (doc?.modelContext && typeof doc.modelContext === "object") {
    return doc.modelContext;
  }
  const nav =
    env && "navigator" in env
      ? env.navigator
      : typeof navigator !== "undefined"
        ? (navigator as Navigator & { modelContext?: WebMcpModelContext })
        : null;
  if (nav?.modelContext && typeof nav.modelContext === "object") {
    return nav.modelContext;
  }
  return null;
}

const CONTROLS_ALLOWED_KEYS = new Set([
  "ancMode",
  "ancFilter",
  "popupEnabled",
  "caseChime",
  "inEarDetection",
  "heySiri",
  "gameMode",
  "windNoiseReduction",
  "windSensitivity",
  "conversationAwareness",
  "touchWhileWorn",
  "adaptiveAnc",
  "vividTransparency",
  "headTracking",
  "headGestures",
  "pressSensitivityL",
  "pressSensitivityR",
  "pressSpeed",
  "holdDuration",
  "endCall",
  "eqPresetIndex",
]);

const DSP_ALLOWED_KEYS = new Set([
  "normalLatencyMs",
  "gameLatencyMs",
  "chimeVolumeLevel",
  "ancGainDb",
  "passthruGainDb",
  "persistAncGain",
]);

const EQ_ALLOWED_KEYS = new Set([
  "presetId",
  "shareCode",
  "bands",
  "saveToSlot",
]);

const NAME_ALLOWED_KEYS = new Set(["name"]);
const MAX_SHARE_CODE_CHARS = 8192;

/** Build the safe, serialized, human-gated AirReps Studio WebMCP tool definitions. */
export function buildWebMcpTools(
  adapter: WebMcpHostAdapter,
): WebMcpToolDefinition[] {
  // Serialize all Bluetooth hardware operations FIFO so parallel agent tool calls
  // cannot interleave protocol frames or race on read-modify-write state.
  let queue: Promise<void> = Promise.resolve();
  const withLock = async <T>(fn: () => Promise<T>): Promise<T> => {
    let release!: () => void;
    const prev = queue;
    queue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  };

  const requireConnectedForHardware = ():
    | { ok: true; session: Session }
    | { ok: false; res: WebMcpToolResult } => {
    if (adapter.isFotaLocked()) {
      return {
        ok: false,
        res: errResult(
          "FOTA_LOCKED",
          "A firmware update is in progress. Hardware commands are locked until it completes.",
        ),
      };
    }
    const session = adapter.getSession();
    if (!session) {
      return {
        ok: false,
        res: errResult(
          "NOT_CONNECTED",
          "No earbuds connected. Ask the user to connect their earbuds in AirReps Studio first.",
        ),
      };
    }
    return { ok: true, session };
  };

  return [
    {
      name: "airreps_get_device_status",
      description:
        "Read the currently connected earbuds' model, chipset, firmware version, battery levels, and control settings. Read-only; pairing remains user-initiated in the UI.",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      annotations: {
        readOnlyHint: true,
        consequentialHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
      execute: async () => {
        const session = adapter.getSession();
        if (!session) {
          return okResult({
            connected: false,
            fotaLock: adapter.isFotaLocked(),
            message:
              "No earbuds connected. Ask the user to pair/connect via the AirReps Studio UI.",
          });
        }
        if (session.chipset === "yfy") {
          return okResult({
            connected: true,
            chipset: "yfy",
            kind: session.kind,
            fotaLock: adapter.isFotaLocked(),
            firmwareVersion: session.info.firmwareVersion ?? null,
            sdkVersion: session.info.sdkVersion ?? null,
            modelNumber: session.info.modelNumber ?? null,
            bluetoothName: session.info.bluetoothName ?? null,
            battery: {
              left: session.info.batteryLeft,
              right: session.info.batteryRight,
              case: session.info.batteryCase,
            },
            settings: stripRawYfySettings(session.settings),
          });
        }
        if (session.chipset === "huilian") {
          return okResult({
            connected: true,
            chipset: "huilian",
            kind: session.kind,
            fotaLock: adapter.isFotaLocked(),
            firmwareVersion: session.info.firmwareVersion ?? null,
            chipModel: session.info.chipModel,
            bluetoothName: session.info.bluetoothName ?? null,
            battery: {
              left: session.info.batteryLeft,
              right: session.info.batteryRight,
              case: session.info.batteryCase,
            },
            settings: session.settings,
          });
        }
        if (session.chipset === "bluetrum") {
          return okResult({
            connected: true,
            chipset: "bluetrum",
            kind: session.kind,
            fotaLock: adapter.isFotaLocked(),
            firmwareVersion: session.info.firmwareVersion ?? null,
            chipModel: session.info.chipModel,
            eqCaps: session.info.eqCaps,
            ancSupported: session.info.ancSupported,
            aecSupported: session.info.aecSupported,
            fot: session.info.fot,
            twsConnected: session.info.twsConnected,
            settings: session.settings,
          });
        }
        return okResult({
          connected: true,
          chipset: "hr",
          kind: session.kind,
          fotaLock: adapter.isFotaLocked(),
          firmwareVersion: session.info.firmwareVersion ?? null,
          bluetoothName: session.info.bluetoothName ?? null,
          battery: {
            left: session.info.batteryLeft,
            right: session.info.batteryRight,
            case: session.info.batteryCase,
          },
          settings: session.settings,
        });
      },
    },

    {
      name: "airreps_get_dsp_tuning",
      description:
        "Read live TigerBuilder / Airoha Pro DSP NVKEYs: A2DP audio latency (0xE440), global chime/prompt volume (0xE084), and ANC/Transparency gain trim (0xE1E0).",
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: false,
      },
      annotations: {
        readOnlyHint: true,
        consequentialHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
      execute: async () =>
        withLock(async () => {
          const guard = requireConnectedForHardware();
          if (!guard.ok) return guard.res;
          if (guard.session.chipset !== "yfy") {
            return errResult(
              "UNSUPPORTED_CHIPSET",
              "Pro DSP NVKEY reads require a TigerBuilder / Airoha (YFY) connection.",
            );
          }
          const chipFamily = await guard.session.peq.resolveChipFamily();
          if (chipFamily !== "ab157x") {
            return errResult(
              "UNSUPPORTED_CHIPSET",
              `Pro DSP NVKEYs (0xE440/0xE084/0xE1E0) require an AB157x TigerBuilder unit (connected: ${chipFamily}).`,
            );
          }
          const [latency, chime, ancGain] = await Promise.all([
            readA2dpLatency(guard.session.race).catch(() => null),
            readChimeVolume(guard.session.race).catch(() => null),
            readAncRuntimeGain(guard.session.race).catch(() => null),
          ]);
          return okResult({
            ok: true,
            a2dpLatency: latency
              ? { normalMs: latency.normalMs, gameMs: latency.gameMs }
              : null,
            chimeVolume: chime
              ? { level: chime.level, maxLevel: chime.maxLevel }
              : null,
            ancRuntimeGain: ancGain
              ? {
                  ancGainDb: ancGain.ancGainDb,
                  passthruGainDb: ancGain.passthruGainDb,
                }
              : null,
          });
        }),
    },

    {
      name: "airreps_set_controls",
      description:
        "Update safe, non-destructive earbud control toggles and modes (ANC mode, Case Chime, In-Ear Detection, Wind Noise, Conversation Awareness, Spatial Audio, Game Mode, Press Sensitivity, EQ preset index, etc.) and return verified read-back state.",
      inputSchema: {
        type: "object",
        properties: {
          ancMode: {
            type: "string",
            enum: ["off", "anc", "transparency", "adaptive"],
          },
          ancFilter: { type: "integer", minimum: 1, maximum: 3 },
          popupEnabled: { type: "boolean" },
          caseChime: { type: "boolean" },
          inEarDetection: { type: "boolean" },
          heySiri: { type: "boolean" },
          gameMode: { type: "boolean" },
          windNoiseReduction: { type: "boolean" },
          windSensitivity: { type: "integer", minimum: 0, maximum: 2 },
          conversationAwareness: { type: "boolean" },
          touchWhileWorn: { type: "boolean" },
          adaptiveAnc: { type: "boolean" },
          vividTransparency: { type: "boolean" },
          headTracking: {
            type: "string",
            enum: ["off", "head-tracked", "fixed"],
          },
          headGestures: { type: "boolean" },
          pressSensitivityL: { type: "integer", minimum: 1, maximum: 100 },
          pressSensitivityR: { type: "integer", minimum: 1, maximum: 100 },
          pressSpeed: { type: "integer", minimum: 0, maximum: 2 },
          holdDuration: { type: "integer", minimum: 0, maximum: 2 },
          endCall: { type: "integer", enum: [0, 1] },
          eqPresetIndex: { type: "integer", minimum: 0, maximum: 15 },
        },
        additionalProperties: false,
      },
      annotations: {
        readOnlyHint: false,
        consequentialHint: false,
        destructiveHint: false,
        idempotentHint: true,
      },
      execute: async (rawInput, options) =>
        withLock(async () => {
          const guard = requireConnectedForHardware();
          if (!guard.ok) return guard.res;
          if (!isPlainObject(rawInput)) {
            return errResult("INVALID_INPUT", "Input must be a JSON object.");
          }
          for (const key of Object.keys(rawInput)) {
            if (!CONTROLS_ALLOWED_KEYS.has(key)) {
              return errResult("INVALID_INPUT", `Unknown control field "${key}".`);
            }
          }

          let parsed: {
            ancMode?: AncMode;
            ancFilter?: 1 | 2 | 3;
            popupEnabled?: boolean;
            caseChime?: boolean;
            inEarDetection?: boolean;
            heySiri?: boolean;
            gameMode?: boolean;
            windNoiseReduction?: boolean;
            windSensitivity?: number;
            conversationAwareness?: boolean;
            touchWhileWorn?: boolean;
            adaptiveAnc?: boolean;
            vividTransparency?: boolean;
            headTracking?: HeadTrackingMode;
            headGestures?: boolean;
            pressSensitivityL?: number;
            pressSensitivityR?: number;
            pressSpeed?: number;
            holdDuration?: number;
            endCall?: EndCallMode;
            eqPresetIndex?: number;
          };
          try {
            const ancModeRaw = rawInput.ancMode;
            if (
              ancModeRaw !== undefined &&
              (typeof ancModeRaw !== "string" ||
                !VALID_ANC_MODES.has(ancModeRaw as AncMode))
            ) {
              throw new Error(
                '"ancMode" must be "off", "anc", "transparency", or "adaptive".',
              );
            }
            const htRaw = rawInput.headTracking;
            if (
              htRaw !== undefined &&
              (typeof htRaw !== "string" ||
                !VALID_HEAD_TRACKING.has(htRaw as HeadTrackingMode))
            ) {
              throw new Error(
                '"headTracking" must be "off", "head-tracked", or "fixed".',
              );
            }
            parsed = {
              ancMode: ancModeRaw as AncMode | undefined,
              ancFilter: parseOptionalInt(rawInput, "ancFilter", 1, 3) as
                | 1
                | 2
                | 3
                | undefined,
              popupEnabled: parseOptionalBool(rawInput, "popupEnabled"),
              caseChime: parseOptionalBool(rawInput, "caseChime"),
              inEarDetection: parseOptionalBool(rawInput, "inEarDetection"),
              heySiri: parseOptionalBool(rawInput, "heySiri"),
              gameMode: parseOptionalBool(rawInput, "gameMode"),
              windNoiseReduction: parseOptionalBool(
                rawInput,
                "windNoiseReduction",
              ),
              windSensitivity: parseOptionalInt(
                rawInput,
                "windSensitivity",
                0,
                2,
              ),
              conversationAwareness: parseOptionalBool(
                rawInput,
                "conversationAwareness",
              ),
              touchWhileWorn: parseOptionalBool(rawInput, "touchWhileWorn"),
              adaptiveAnc: parseOptionalBool(rawInput, "adaptiveAnc"),
              vividTransparency: parseOptionalBool(
                rawInput,
                "vividTransparency",
              ),
              headTracking: htRaw as HeadTrackingMode | undefined,
              headGestures: parseOptionalBool(rawInput, "headGestures"),
              pressSensitivityL: parseOptionalInt(
                rawInput,
                "pressSensitivityL",
                1,
                100,
              ),
              pressSensitivityR: parseOptionalInt(
                rawInput,
                "pressSensitivityR",
                1,
                100,
              ),
              pressSpeed: parseOptionalInt(rawInput, "pressSpeed", 0, 2),
              holdDuration: parseOptionalInt(rawInput, "holdDuration", 0, 2),
              endCall: parseOptionalInt(rawInput, "endCall", 0, 1) as
                | EndCallMode
                | undefined,
              eqPresetIndex: parseOptionalInt(rawInput, "eqPresetIndex", 0, 15),
            };
          } catch (e) {
            return errResult(
              "INVALID_INPUT",
              e instanceof Error ? e.message : String(e),
            );
          }

          const session = guard.session;
          const sessionId = session.id;

          try {
            if (session.chipset === "yfy") {
              let current = session.settings;
              let mutated = false;
              const applied: string[] = [];
              const skipped: string[] = [];
              const unconfirmed: string[] = [];

              const applyIf = async (
                key: string,
                supported: boolean,
                fn: () => Promise<YfySettings>,
                verify?: (next: YfySettings) => boolean,
              ) => {
                checkAborted(options?.signal);
                if (!supported) {
                  skipped.push(key);
                  return;
                }
                const next = await fn();
                current = next;
                mutated = true;
                if (verify && !verify(next)) {
                  unconfirmed.push(key);
                } else {
                  applied.push(key);
                }
              };

              try {
                if (parsed.popupEnabled !== undefined) {
                  checkAborted(options?.signal);
                  const res = await session.yfy.setPopup(parsed.popupEnabled);
                  current = res.settings;
                  mutated = true;
                  if (res.confirmed) applied.push("popupEnabled");
                  else unconfirmed.push("popupEnabled");
                }
                if (parsed.caseChime !== undefined) {
                  await applyIf(
                    "caseChime",
                    current.caseChimeSupported,
                    () => session.yfy.setCaseChime(parsed.caseChime!),
                    (n) => n.caseChime === parsed.caseChime,
                  );
                }
                if (parsed.inEarDetection !== undefined) {
                  await applyIf(
                    "inEarDetection",
                    current.inEarDetectionSupported,
                    () => session.yfy.setInEarDetection(parsed.inEarDetection!),
                    (n) => n.inEarDetection === parsed.inEarDetection,
                  );
                }
                if (parsed.heySiri !== undefined) {
                  await applyIf(
                    "heySiri",
                    current.heySiriSupported,
                    () => session.yfy.setHeySiri(parsed.heySiri!),
                    (n) => n.heySiri === parsed.heySiri,
                  );
                }
                if (parsed.gameMode !== undefined) {
                  await applyIf(
                    "gameMode",
                    current.gameModeSupported,
                    () => session.yfy.setGameMode(parsed.gameMode!),
                    (n) => n.gameMode === parsed.gameMode,
                  );
                }
                if (parsed.windNoiseReduction !== undefined) {
                  await applyIf(
                    "windNoiseReduction",
                    current.windNoiseSupported,
                    () =>
                      session.yfy.setWindNoiseReduction(
                        parsed.windNoiseReduction!,
                      ),
                    (n) => n.windNoiseReduction === parsed.windNoiseReduction,
                  );
                }
                if (parsed.windSensitivity !== undefined) {
                  await applyIf(
                    "windSensitivity",
                    current.windSensitivitySupported,
                    () => session.yfy.setWindSensitivity(parsed.windSensitivity!),
                    (n) => n.windSensitivity === parsed.windSensitivity,
                  );
                }
                if (parsed.conversationAwareness !== undefined) {
                  await applyIf(
                    "conversationAwareness",
                    current.conversationAwarenessSupported,
                    () =>
                      session.yfy.setConversationAwareness(
                        parsed.conversationAwareness!,
                      ),
                    (n) =>
                      n.conversationAwareness === parsed.conversationAwareness,
                  );
                }
                if (parsed.touchWhileWorn !== undefined) {
                  await applyIf(
                    "touchWhileWorn",
                    current.touchWhileWornSupported,
                    () => session.yfy.setTouchWhileWorn(parsed.touchWhileWorn!),
                    (n) => n.touchWhileWorn === parsed.touchWhileWorn,
                  );
                }
                if (parsed.adaptiveAnc !== undefined) {
                  await applyIf(
                    "adaptiveAnc",
                    current.adaptiveAncSupported,
                    () => session.yfy.setAdaptiveAnc(parsed.adaptiveAnc!),
                    (n) => n.adaptiveAnc === parsed.adaptiveAnc,
                  );
                }
                if (parsed.vividTransparency !== undefined) {
                  await applyIf(
                    "vividTransparency",
                    current.vividTransparencySupported,
                    () =>
                      session.yfy.setVividTransparency(
                        parsed.vividTransparency!,
                      ),
                    (n) => n.vividTransparency === parsed.vividTransparency,
                  );
                }
                if (parsed.headTracking !== undefined) {
                  await applyIf(
                    "headTracking",
                    current.headTrackingSupported,
                    () => session.yfy.setHeadTracking(parsed.headTracking!),
                    (n) => n.headTracking === parsed.headTracking,
                  );
                }
                if (parsed.headGestures !== undefined) {
                  await applyIf(
                    "headGestures",
                    current.headGesturesSupported,
                    () =>
                      session.yfy.setHeadGestures(
                        parsed.headGestures!,
                        current.headGesturesRaw,
                      ),
                    (n) => n.headGestures === parsed.headGestures,
                  );
                }
                if (parsed.pressSensitivityL !== undefined) {
                  await applyIf(
                    "pressSensitivityL",
                    current.pressSensitivitySupported,
                    () =>
                      session.yfy.setPressSensitivity(
                        "L",
                        parsed.pressSensitivityL!,
                      ),
                    (n) => n.pressSensitivityL === parsed.pressSensitivityL,
                  );
                }
                if (parsed.pressSensitivityR !== undefined) {
                  await applyIf(
                    "pressSensitivityR",
                    current.pressSensitivitySupported,
                    () =>
                      session.yfy.setPressSensitivity(
                        "R",
                        parsed.pressSensitivityR!,
                      ),
                    (n) => n.pressSensitivityR === parsed.pressSensitivityR,
                  );
                }
                if (
                  parsed.pressSpeed !== undefined ||
                  parsed.holdDuration !== undefined
                ) {
                  const speed = parsed.pressSpeed ?? current.pressSpeed;
                  const hold = parsed.holdDuration ?? current.holdDuration;
                  await applyIf(
                    "pressTiming",
                    current.pressTimingSupported,
                    () => session.yfy.setPressTiming(speed, hold),
                    (n) => n.pressSpeed === speed && n.holdDuration === hold,
                  );
                }
                if (parsed.endCall !== undefined) {
                  await applyIf(
                    "endCall",
                    current.endCallSupported,
                    () => session.yfy.setEndCall(parsed.endCall!),
                    (n) => n.endCall === parsed.endCall,
                  );
                }
                if (parsed.ancFilter !== undefined) {
                  await applyIf(
                    "ancFilter",
                    true,
                    () => session.yfy.setAncFilter(parsed.ancFilter!),
                    (n) => n.ancFilter === parsed.ancFilter,
                  );
                }
                if (parsed.ancMode !== undefined) {
                  await applyIf(
                    "ancMode",
                    true,
                    () => session.yfy.setAncMode(parsed.ancMode!),
                    (n) => n.ancMode === parsed.ancMode,
                  );
                }
                if (parsed.eqPresetIndex !== undefined) {
                  await applyIf(
                    "eqPresetIndex",
                    true,
                    () => session.yfy.setEqPreset(parsed.eqPresetIndex!),
                    (n) => n.eqPresetIndex === parsed.eqPresetIndex,
                  );
                }
              } finally {
                if (mutated && adapter.getSession()?.id === sessionId) {
                  adapter.setYfySettings(current);
                }
              }

              return okResult({
                ok: unconfirmed.length === 0,
                applied,
                skipped,
                unconfirmed,
                settings: stripRawYfySettings(current),
              });
            }

            if (session.chipset === "huilian") {
              const patch: Partial<HuilianSettings> = {};
              const applied: string[] = [];
              const skipped: string[] = [];
              try {
                if (parsed.ancMode !== undefined) {
                  checkAborted(options?.signal);
                  const mode = (
                    parsed.ancMode === "off" ? "wind" : parsed.ancMode
                  ) as HuilianNoiseMode;
                  if (
                    !session.info.supportsAnc ||
                    (mode === "adaptive" && !session.info.supportsAdaptive) ||
                    !VALID_HL_NOISE_MODES.has(mode)
                  ) {
                    skipped.push("ancMode");
                  } else {
                    await session.hl.setNoiseMode(mode);
                    patch.noiseMode = mode;
                    applied.push("ancMode");
                  }
                }
                if (parsed.headTracking !== undefined) {
                  checkAborted(options?.signal);
                  if (
                    !session.info.supportsSpatial ||
                    !VALID_HL_SPATIAL_MODES.has(
                      parsed.headTracking as HuilianSpatialMode,
                    )
                  ) {
                    skipped.push("headTracking");
                  } else {
                    await session.hl.setSpatialMode(
                      parsed.headTracking as HuilianSpatialMode,
                    );
                    patch.spatialMode =
                      parsed.headTracking as HuilianSpatialMode;
                    applied.push("headTracking");
                  }
                }
                if (parsed.inEarDetection !== undefined) {
                  checkAborted(options?.signal);
                  await session.hl.setInEar(parsed.inEarDetection);
                  patch.inEarDetection = parsed.inEarDetection;
                  applied.push("inEarDetection");
                }
                if (parsed.gameMode !== undefined) {
                  checkAborted(options?.signal);
                  await session.hl.setGameMode(parsed.gameMode);
                  patch.gameMode = parsed.gameMode;
                  applied.push("gameMode");
                }
                if (parsed.popupEnabled !== undefined) {
                  checkAborted(options?.signal);
                  await session.hl.setPopup(parsed.popupEnabled);
                  patch.popupEnabled = parsed.popupEnabled;
                  applied.push("popupEnabled");
                }
                if (parsed.heySiri !== undefined) {
                  checkAborted(options?.signal);
                  await session.hl.setVoiceWake(parsed.heySiri);
                  patch.voiceWake = parsed.heySiri;
                  applied.push("heySiri");
                }
                if (parsed.conversationAwareness !== undefined) {
                  checkAborted(options?.signal);
                  await session.hl.setConversationAwareness(
                    parsed.conversationAwareness,
                  );
                  patch.conversationAwareness = parsed.conversationAwareness;
                  applied.push("conversationAwareness");
                }
                if (parsed.eqPresetIndex !== undefined) {
                  checkAborted(options?.signal);
                  if (!session.info.supportsEq) {
                    skipped.push("eqPresetIndex");
                  } else {
                    await session.hl.selectEqPreset(parsed.eqPresetIndex);
                    applied.push("eqPresetIndex");
                  }
                }
              } finally {
                if (
                  Object.keys(patch).length > 0 &&
                  adapter.getSession()?.id === sessionId
                ) {
                  adapter.patchHlSettings(patch);
                }
              }
              return okResult({
                ok: true,
                applied,
                skipped,
                settings: { ...session.settings, ...patch },
              });
            }

            // HR (BullSuper)
            if (session.chipset === "bluetrum") {
              if (parsed.ancMode !== undefined) {
                const mode = parsed.ancMode;
                if (
                  !session.info.ancSupported ||
                  (mode !== "off" && mode !== "anc" && mode !== "transparency")
                ) {
                  return errResult(
                    "UNSUPPORTED_FEATURE",
                    "Connected Bluetrum earbuds support off, anc, and transparency modes only.",
                  );
                }
                checkAborted(options?.signal);
                await session.bt.setAnc({
                  mode,
                  ffTrimSteps: session.settings.ancFfTrimSteps,
                  fbTrimSteps: session.settings.ancFbTrimSteps,
                });
                if (adapter.getSession()?.id === sessionId) {
                  adapter.patchBluetrumSettings?.({ ancMode: mode });
                }
                return okResult({ ok: true, applied: ["ancMode"], ancMode: mode });
              }
              return errResult(
                "UNSUPPORTED_FEATURE",
                "Only ancMode is supported via set_settings on Bluetrum earbuds.",
              );
            }
            const patch: Partial<HrSettings> = {};
            const applied: string[] = [];
            const skipped: string[] = [];
            try {
              if (parsed.ancMode !== undefined) {
                checkAborted(options?.signal);
                if (
                  !session.info.supportsAnc ||
                  !VALID_HR_ANC_MODES.has(parsed.ancMode as HrAncMode)
                ) {
                  skipped.push("ancMode");
                } else {
                  const confirmed = await session.hr.setAncModeChecked(
                    parsed.ancMode as HrAncMode,
                  );
                  patch.ancMode = confirmed;
                  applied.push("ancMode");
                }
              }
              if (parsed.inEarDetection !== undefined) {
                checkAborted(options?.signal);
                await session.hr.setInEarDetection(parsed.inEarDetection);
                patch.inEarDetection = parsed.inEarDetection;
                applied.push("inEarDetection");
              }
              if (parsed.gameMode !== undefined) {
                checkAborted(options?.signal);
                await session.hr.setGameMode(parsed.gameMode);
                patch.gameMode = parsed.gameMode;
                applied.push("gameMode");
              }
              if (parsed.popupEnabled !== undefined) {
                checkAborted(options?.signal);
                await session.hr.setPopup(parsed.popupEnabled);
                patch.popupEnabled = parsed.popupEnabled;
                applied.push("popupEnabled");
              }
              if (parsed.heySiri !== undefined) {
                checkAborted(options?.signal);
                await session.hr.setVoiceWake(parsed.heySiri);
                patch.voiceWake = parsed.heySiri;
                applied.push("heySiri");
              }
              if (parsed.conversationAwareness !== undefined) {
                checkAborted(options?.signal);
                if (!session.info.supportsConversationAwareness) {
                  skipped.push("conversationAwareness");
                } else {
                  await session.hr.setConversationAwareness(
                    parsed.conversationAwareness,
                  );
                  patch.conversationAwareness = parsed.conversationAwareness;
                  applied.push("conversationAwareness");
                }
              }
              if (parsed.headGestures !== undefined) {
                checkAborted(options?.signal);
                if (!session.info.supportsHeadGestures) {
                  skipped.push("headGestures");
                } else {
                  await session.hr.setHeadGestures(parsed.headGestures);
                  patch.headGestures = parsed.headGestures;
                  applied.push("headGestures");
                }
              }
              if (parsed.eqPresetIndex !== undefined) {
                checkAborted(options?.signal);
                if (parsed.eqPresetIndex > 5) {
                  return errResult(
                    "INVALID_INPUT",
                    "HR eqPresetIndex must be between 0 and 5.",
                  );
                }
                await session.hr.setEqPreset(parsed.eqPresetIndex);
                patch.eqPreset = parsed.eqPresetIndex;
                applied.push("eqPresetIndex");
              }
            } finally {
              if (
                Object.keys(patch).length > 0 &&
                adapter.getSession()?.id === sessionId
              ) {
                adapter.patchHrSettings(patch);
              }
            }
            return okResult({
              ok: true,
              applied,
              skipped,
              settings: { ...session.settings, ...patch },
            });
          } catch (e) {
            return errResult(
              "WRITE_FAILED",
              e instanceof Error ? e.message : String(e),
            );
          }
        }),
    },

    {
      name: "airreps_set_dsp_tuning",
      description:
        "Tune TigerBuilder / Airoha Pro DSP parameters within hardware-safe bounds: A2DP latency (normal 80..200 ms, game 60..140 ms, 5 ms steps), chime/prompt volume (0..15), and ANC/Transparency gain trim (-6..+3 dB / -6..+6 dB). Returns verified read-back.",
      inputSchema: {
        type: "object",
        properties: {
          normalLatencyMs: {
            type: "integer",
            minimum: A2DP_LATENCY_BOUNDS.normalMinMs,
            maximum: A2DP_LATENCY_BOUNDS.normalMaxMs,
          },
          gameLatencyMs: {
            type: "integer",
            minimum: A2DP_LATENCY_BOUNDS.gameMinMs,
            maximum: A2DP_LATENCY_BOUNDS.gameMaxMs,
          },
          chimeVolumeLevel: {
            type: "integer",
            minimum: 0,
            maximum: CHIME_VOLUME_MAX_LEVEL,
          },
          ancGainDb: {
            type: "number",
            minimum: ANC_GAIN_BOUNDS.ancMinDb,
            maximum: ANC_GAIN_BOUNDS.ancMaxDb,
          },
          passthruGainDb: {
            type: "number",
            minimum: ANC_GAIN_BOUNDS.passthruMinDb,
            maximum: ANC_GAIN_BOUNDS.passthruMaxDb,
          },
          persistAncGain: { type: "boolean" },
        },
        additionalProperties: false,
      },
      annotations: {
        readOnlyHint: false,
        consequentialHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      execute: async (rawInput, options) =>
        withLock(async () => {
          const guard = requireConnectedForHardware();
          if (!guard.ok) return guard.res;
          if (guard.session.chipset !== "yfy") {
            return errResult(
              "UNSUPPORTED_CHIPSET",
              "Pro DSP tuning requires a TigerBuilder / Airoha (YFY) connection.",
            );
          }
          const chipFamily = await guard.session.peq.resolveChipFamily();
          if (chipFamily !== "ab157x") {
            return errResult(
              "UNSUPPORTED_CHIPSET",
              `Pro DSP NVKEYs (0xE440/0xE084/0xE1E0) require an AB157x TigerBuilder unit (connected: ${chipFamily}).`,
            );
          }
          if (!isPlainObject(rawInput)) {
            return errResult("INVALID_INPUT", "Input must be a JSON object.");
          }
          for (const key of Object.keys(rawInput)) {
            if (!DSP_ALLOWED_KEYS.has(key)) {
              return errResult("INVALID_INPUT", `Unknown DSP field "${key}".`);
            }
          }

          let normalLatencyMs: number | undefined;
          let gameLatencyMs: number | undefined;
          let chimeVolumeLevel: number | undefined;
          let ancGainDb: number | undefined;
          let passthruGainDb: number | undefined;
          let persistAncGain: boolean | undefined;
          try {
            normalLatencyMs = parseOptionalNumber(
              rawInput,
              "normalLatencyMs",
              A2DP_LATENCY_BOUNDS.normalMinMs,
              A2DP_LATENCY_BOUNDS.normalMaxMs,
            );
            gameLatencyMs = parseOptionalNumber(
              rawInput,
              "gameLatencyMs",
              A2DP_LATENCY_BOUNDS.gameMinMs,
              A2DP_LATENCY_BOUNDS.gameMaxMs,
            );
            chimeVolumeLevel = parseOptionalInt(
              rawInput,
              "chimeVolumeLevel",
              0,
              CHIME_VOLUME_MAX_LEVEL,
            );
            ancGainDb = parseOptionalNumber(
              rawInput,
              "ancGainDb",
              ANC_GAIN_BOUNDS.ancMinDb,
              ANC_GAIN_BOUNDS.ancMaxDb,
            );
            passthruGainDb = parseOptionalNumber(
              rawInput,
              "passthruGainDb",
              ANC_GAIN_BOUNDS.passthruMinDb,
              ANC_GAIN_BOUNDS.passthruMaxDb,
            );
            persistAncGain = parseOptionalBool(rawInput, "persistAncGain");
          } catch (e) {
            return errResult(
              "INVALID_INPUT",
              e instanceof Error ? e.message : String(e),
            );
          }

          const { race } = guard.session;
          try {
            const peer = await race.getPeerDestination();
            const result: Record<string, unknown> = { ok: true };

            if (normalLatencyMs !== undefined || gameLatencyMs !== undefined) {
              checkAborted(options?.signal);
              const update: { normalMs?: number; gameMs?: number } = {};
              if (normalLatencyMs !== undefined) {
                update.normalMs = snapA2dpLatencyMs(
                  normalLatencyMs,
                  A2DP_LATENCY_BOUNDS.normalMinMs,
                  A2DP_LATENCY_BOUNDS.normalMaxMs,
                );
              }
              if (gameLatencyMs !== undefined) {
                update.gameMs = snapA2dpLatencyMs(
                  gameLatencyMs,
                  A2DP_LATENCY_BOUNDS.gameMinMs,
                  A2DP_LATENCY_BOUNDS.gameMaxMs,
                );
              }
              const verified = await writeA2dpLatency(race, peer, update);
              result.a2dpLatency = {
                normalMs: verified.normalMs,
                gameMs: verified.gameMs,
              };
            }

            if (chimeVolumeLevel !== undefined) {
              checkAborted(options?.signal);
              const verified = await setChimeVolume(
                race,
                peer,
                clampChimeVolumeLevel(chimeVolumeLevel),
              );
              result.chimeVolume = {
                level: verified.level,
                maxLevel: verified.maxLevel,
              };
            }

            if (ancGainDb !== undefined || passthruGainDb !== undefined) {
              checkAborted(options?.signal);
              const verified = await setAncRuntimeGain(race, peer, {
                ancGainDb:
                  ancGainDb !== undefined ? clampAncGainDb(ancGainDb) : undefined,
                passthruGainDb:
                  passthruGainDb !== undefined
                    ? clampPassthruGainDb(passthruGainDb)
                    : undefined,
                persist: persistAncGain !== false,
              });
              result.ancRuntimeGain = {
                ancGainDb: verified.ancGainDb,
                passthruGainDb: verified.passthruGainDb,
                appliedLive: verified.appliedLive,
                persisted: verified.persisted,
              };
            }

            return okResult(result);
          } catch (e) {
            return errResult(
              "DSP_WRITE_FAILED",
              e instanceof Error ? e.message : String(e),
            );
          }
        }),
    },

    {
      name: "airreps_apply_eq",
      description:
        "Apply a 10-band parametric EQ curve by curated preset id (flat, airpods-target, bass-boost, vocal, v-shape, treble-smooth), AIRREPS-EQ1 share code, or explicit bands array. Set saveToSlot (1..4) on TigerBuilder to persist to flash and activate immediately.",
      inputSchema: {
        type: "object",
        properties: {
          presetId: {
            type: "string",
            enum: CURATED_PRESETS.map((p) => p.id),
          },
          shareCode: { type: "string" },
          bands: {
            type: "array",
            minItems: 1,
            maxItems: 10,
            items: {
              type: "object",
              properties: {
                freq: { type: "number", minimum: 20, maximum: 20000 },
                gain: { type: "number", minimum: -12, maximum: 12 },
                q: { type: "number", minimum: 0.3, maximum: 10 },
                type: {
                  type: "string",
                  enum: ["peaking", "lowshelf", "highshelf"],
                },
                enabled: { type: "boolean" },
              },
              required: ["freq", "gain"],
            },
          },
          saveToSlot: { type: "integer", minimum: 1, maximum: 4 },
        },
        additionalProperties: false,
      },
      annotations: {
        readOnlyHint: false,
        consequentialHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      execute: async (rawInput, options) =>
        withLock(async () => {
          const guard = requireConnectedForHardware();
          if (!guard.ok) return guard.res;
          const session = guard.session;
          const sessionId = session.id;
          if (session.chipset === "hr") {
            return errResult(
              "UNSUPPORTED_CHIPSET",
              "Custom 10-band EQ is supported on TigerBuilder and Huilian earbuds.",
            );
          }

          if (!isPlainObject(rawInput)) {
            return errResult("INVALID_INPUT", "Input must be a JSON object.");
          }
          for (const key of Object.keys(rawInput)) {
            if (!EQ_ALLOWED_KEYS.has(key)) {
              return errResult("INVALID_INPUT", `Unknown EQ field "${key}".`);
            }
          }
          const input = rawInput;
          let bands: EqBand[];
          let label = "Custom";
          let saveToSlot: number | undefined;
          try {
            saveToSlot = parseOptionalInt(input, "saveToSlot", 1, 4);
            if (input.presetId !== undefined) {
              if (typeof input.presetId !== "string") {
                throw new Error('"presetId" must be a string.');
              }
              const preset = CURATED_PRESETS.find((p) => p.id === input.presetId);
              if (!preset) {
                throw new Error(`Unknown presetId "${input.presetId}".`);
              }
              bands = createDefaultBands(preset.gains);
              label = preset.name;
            } else if (input.shareCode !== undefined) {
              if (typeof input.shareCode !== "string") {
                throw new Error('"shareCode" must be a string.');
              }
              if (input.shareCode.length > MAX_SHARE_CODE_CHARS) {
                throw new Error(
                  `shareCode is too large (max ${MAX_SHARE_CODE_CHARS} characters).`,
                );
              }
              const decoded = decodeEqShareCode(input.shareCode);
              bands = decoded.bands;
              label = decoded.name;
            } else if (input.bands !== undefined) {
              bands = parseExplicitBands(input.bands);
            } else {
              throw new Error("Provide one of presetId, shareCode, or bands.");
            }
          } catch (e) {
            return errResult(
              "INVALID_INPUT",
              e instanceof Error ? e.message : String(e),
            );
          }

          try {
            checkAborted(options?.signal);
            if (session.chipset === "huilian") {
              if (!session.info.supportsEq) {
                return errResult(
                  "UNSUPPORTED_FEATURE",
                  "Connected Huilian earbuds do not advertise custom EQ support.",
                );
              }
              // `supportsEq` (C0 17) only says the earbuds have EQ presets. The custom EQ
              // has its own capability read (C0 92), the same gate the Equalizer tab uses.
              const caps = await session.hl.readCustomEqCapabilities();
              if (huilianCustomEqSupport(caps) !== "supported") {
                return errResult(
                  "UNSUPPORTED_FEATURE",
                  "Connected Huilian earbuds have built-in EQ presets only; they did not report a custom EQ.",
                );
              }
              const padded = padBandsToTen(bands);
              await session.hl.applyCustomEqGains(padded, {
                paramTypes: caps?.paramTypes,
              });
              await session.hl.selectEqPreset(HUILIAN_EQ_CUSTOM_ID);
              return okResult({
                ok: true,
                mode: "live",
                name: label,
                bands: padded.length,
                presetId: HUILIAN_EQ_CUSTOM_ID,
              });
            }

            if (session.chipset === "bluetrum") {
              await session.bt.applyLiveEq(bands);
              return okResult({
                ok: true,
                mode: "live-ram",
                name: label,
                bands: bands.length,
              });
            }

            if (saveToSlot !== undefined) {
              const saved = await session.peq.saveCustomSlotDetailed(
                saveToSlot,
                bands,
                undefined,
                { activate: true },
              );
              if (!saved.ok) {
                return errResult(
                  "EQ_REJECTED",
                  "Earbuds rejected custom EQ slot write.",
                );
              }
              let nextSettings: YfySettings | null = null;
              if (
                saved.groupIndex !== null &&
                saved.groupIndex >= 1 &&
                saved.groupIndex <= 15
              ) {
                nextSettings = await session.yfy
                  .setEqPreset(saved.groupIndex)
                  .catch(() => null);
              }
              if (!nextSettings) {
                nextSettings = await session.yfy.readSettings().catch(() => null);
              }
              if (nextSettings && adapter.getSession()?.id === sessionId) {
                adapter.setYfySettings(nextSettings);
              }
              const confirmedActive =
                saved.groupIndex !== null &&
                (nextSettings
                  ? nextSettings.eqPresetIndex === saved.groupIndex
                  : saved.activated);
              return okResult({
                ok: true,
                mode: "saved",
                name: label,
                slot: saveToSlot,
                groupIndex: saved.groupIndex,
                activated: confirmedActive,
                eqPresetIndex: nextSettings?.eqPresetIndex ?? null,
              });
            }

            const liveOk = await session.peq.applyRealtime(bands);
            if (!liveOk) {
              return errResult("EQ_REJECTED", "Earbuds rejected live EQ curve.");
            }
            return okResult({
              ok: true,
              mode: "live",
              name: label,
              bands: bands.length,
            });
          } catch (e) {
            return errResult(
              "EQ_WRITE_FAILED",
              e instanceof Error ? e.message : String(e),
            );
          }
        }),
    },

    {
      name: "airreps_sync_bluetooth_name",
      description:
        "Sync or update the Bluetooth name stored on both TigerBuilder earbuds (1–32 UTF-8 bytes) and verify on read-back. Omit `name` to reapply the currently stored name across mismatched copies.",
      inputSchema: {
        type: "object",
        properties: {
          name: { type: "string", minLength: 1, maxLength: 32 },
        },
        additionalProperties: false,
      },
      annotations: {
        readOnlyHint: false,
        consequentialHint: true,
        destructiveHint: false,
        idempotentHint: true,
      },
      execute: async (rawInput, options) =>
        withLock(async () => {
          const guard = requireConnectedForHardware();
          if (!guard.ok) return guard.res;
          if (guard.session.chipset !== "yfy") {
            return errResult(
              "UNSUPPORTED_CHIPSET",
              "Multi-copy Bluetooth name sync requires a TigerBuilder / Airoha (YFY) connection.",
            );
          }
          if (!isPlainObject(rawInput)) {
            return errResult("INVALID_INPUT", "Input must be a JSON object.");
          }
          for (const key of Object.keys(rawInput)) {
            if (!NAME_ALLOWED_KEYS.has(key)) {
              return errResult("INVALID_INPUT", `Unknown field "${key}".`);
            }
          }

          const session = guard.session;
          const sessionId = session.id;
          let requested: string;
          if ("name" in rawInput && rawInput.name !== undefined) {
            if (typeof rawInput.name !== "string" || rawInput.name.trim().length === 0) {
              return errResult(
                "INVALID_INPUT",
                '"name" must be a non-empty string (1–32 UTF-8 bytes).',
              );
            }
            requested = rawInput.name.trim();
          } else {
            requested = session.info.bluetoothName?.trim() ?? "";
            if (!requested) {
              return errResult(
                "INVALID_INPUT",
                "Provide a Bluetooth name (1–32 UTF-8 bytes).",
              );
            }
          }

          try {
            checkAborted(options?.signal);
            await session.yfy.setBluetoothName(requested);
            if (adapter.getSession()?.id === sessionId) {
              adapter.patchYfyInfo({
                bluetoothName: requested,
                nameMismatch: false,
              });
            }
            return okResult({
              ok: true,
              bluetoothName: requested,
              verified: true,
            });
          } catch (e) {
            return errResult(
              "NAME_SYNC_FAILED",
              e instanceof Error ? e.message : String(e),
            );
          }
        }),
    },
  ];
}

/**
 * Register AirReps Studio's safe WebMCP tools when supported by the host browser.
 * Returns a cleanup handle; safely no-ops when WebMCP is not available.
 */
export function registerWebMcpTools(
  adapter: WebMcpHostAdapter,
  modelContext: WebMcpModelContext | null = getWebMcpModelContext(),
): WebMcpRegistration {
  if (!modelContext) {
    return { active: false, toolNames: [], cleanup: () => {} };
  }

  const tools = buildWebMcpTools(adapter);
  const toolNames = tools.map((t) => t.name);

  if (typeof modelContext.registerTool === "function") {
    const controller = new AbortController();
    const registered: string[] = [];
    for (const tool of tools) {
      try {
        void Promise.resolve(
          modelContext.registerTool(tool, { signal: controller.signal }),
        ).catch(() => {});
        registered.push(tool.name);
      } catch {
        // Ignore individual registration failures on partial implementations
      }
    }
    return {
      active: registered.length > 0,
      toolNames: registered,
      cleanup: () => {
        controller.abort();
        if (typeof modelContext.unregisterTool === "function") {
          for (const name of registered) {
            try {
              void Promise.resolve(modelContext.unregisterTool(name)).catch(
                () => {},
              );
            } catch {
              // ignore
            }
          }
        }
      },
    };
  }

  if (typeof modelContext.provideContext === "function") {
    try {
      void Promise.resolve(modelContext.provideContext({ tools })).catch(
        () => {},
      );
    } catch {
      return { active: false, toolNames: [], cleanup: () => {} };
    }
    return {
      active: true,
      toolNames,
      cleanup: () => {
        if (typeof modelContext.clearContext === "function") {
          try {
            void Promise.resolve(modelContext.clearContext()).catch(() => {});
          } catch {
            // ignore
          }
        }
      },
    };
  }

  return { active: false, toolNames: [], cleanup: () => {} };
}
