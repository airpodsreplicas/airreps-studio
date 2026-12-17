/**
 * Turns the live app state into the diagnostics block of a problem report.
 *
 * Pure function of its input (no `window`, no device I/O) so it is unit-tested
 * and so opening the report form never talks to earbuds that may be misbehaving.
 * Everything that leaves this module has been through the {@link Redactor}.
 */

import { describeSession } from "../deviceView";
import type { BudIdentity, IphoneIdentityResult } from "../lib/iphoneIdentity";
import type { HrRaceProbeSummary } from "../hrRaceProbeStore";
import type { MaxLayoutRecord } from "../maxLayoutStore";
import type { Chipset, Session } from "../session";
import {
  REDACTION_VERSION,
  Redactor,
  isGenericDeviceName,
  type KnownIdentifiers,
} from "./redact";
import {
  REPORT_LIMITS,
  type JsonValue,
  type ReportDevice,
  type ReportDiagnostics,
  type ReportIdentityBud,
  type ReportIdentityCheck,
  type ReportLogEntry,
  type ReportMaxLayout,
} from "./schema";
import type { RawLogEntry, SessionLog } from "./sessionLog";

/** Bytes of each frame that make it into a report. */
export const REPORT_FRAME_BYTES = 64;
/** Upper bound for the serialized log so the JSON part stays well under its cap. */
const LOG_JSON_BUDGET = 150 * 1024;

export interface DiagnosticsInput {
  app: { version: string; commit: string | null; mode: string; path: string; tab: string };
  env: {
    userAgent: string;
    language: string;
    viewport: { width: number; height: number; dpr: number };
    touch: boolean;
    online: boolean;
    secureContext: boolean;
    webSerial: boolean;
    webBluetooth: boolean;
  };
  session: Session | null;
  connecting: string | null;
  connectError: string | null;
  lastChipset: Chipset | null;
  bridgeDetected: { version: string; deviceCount: number } | null;
  fotaLock: boolean;
  /** Firmware string read from the partner bud, when the form managed to ask for it. */
  partnerFirmware?: string | null;
  /** The iPhone identity check of this connection, when it was run. */
  identityCheck?: IphoneIdentityResult | null;
  /** HR only: what the card's read-only RACE probe read on this connection, when it ran. */
  hrRace?: HrRaceProbeSummary | null;
  /** The read-only AirPods Max flash-layout check of this connection, when it was run. */
  maxLayout?: MaxLayoutRecord | null;
  log: SessionLog;
  now?: number;
}

export interface CollectedDiagnostics {
  diagnostics: ReportDiagnostics;
  /** The same redactor, for masking what the user types into the form. */
  redactor: Redactor;
}

export { isGenericDeviceName };

export function parseUserAgent(ua: string): { browser: string; os: string } {
  const pick = (re: RegExp) => re.exec(ua)?.[1] ?? null;
  let browser = "Unknown browser";
  const bluefy = pick(/Bluefy\/([\d.]+)/);
  const edge = pick(/Edg(?:A|iOS)?\/(\d+)/);
  const opera = pick(/OPR\/(\d+)/);
  const samsung = pick(/SamsungBrowser\/(\d+)/);
  const firefox = pick(/(?:Firefox|FxiOS)\/(\d+)/);
  const chrome = pick(/(?:Chrome|CriOS)\/(\d+)/);
  const safari = pick(/Version\/(\d+(?:\.\d+)?).*Safari/);
  if (bluefy) browser = `Bluefy ${bluefy}`;
  else if (edge) browser = `Edge ${edge}`;
  else if (opera) browser = `Opera ${opera}`;
  else if (samsung) browser = `Samsung Internet ${samsung}`;
  else if (firefox) browser = `Firefox ${firefox}`;
  else if (chrome) browser = `Chrome ${chrome}`;
  else if (safari) browser = `Safari ${safari}`;

  let os = "Unknown OS";
  const android = pick(/Android ([\d.]+)/);
  const ios = pick(/(?:iPhone OS|CPU OS) ([\d_]+)/);
  const mac = pick(/Mac OS X ([\d_.]+)/);
  const windows = pick(/Windows NT ([\d.]+)/);
  if (android) os = `Android ${android}`;
  else if (ios) os = `iOS ${ios.replace(/_/g, ".")}`;
  else if (/CrOS/.test(ua)) os = "ChromeOS";
  else if (windows) os = windows === "10.0" ? "Windows 10/11" : `Windows NT ${windows}`;
  else if (mac) os = `macOS ${mac.replace(/_/g, ".")}`;
  else if (/Linux/.test(ua)) os = "Linux";
  return { browser, os };
}

function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (const b of bytes) out += b.toString(16).padStart(2, "0");
  return out;
}

/** Copy a settings object into plain JSON: byte arrays become hex, functions vanish. */
export function toJsonSnapshot(value: unknown, depth = 0): JsonValue | undefined {
  if (value === null) return null;
  if (typeof value === "string") return value.slice(0, 400);
  if (typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (value instanceof Uint8Array) return bytesToHex(value.subarray(0, 256));
  if (depth >= 4) return undefined;
  if (Array.isArray(value)) {
    return value
      .slice(0, 64)
      .map((v) => toJsonSnapshot(v, depth + 1))
      .filter((v): v is JsonValue => v !== undefined);
  }
  if (typeof value === "object") {
    const out: Record<string, JsonValue> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>).slice(0, 100)) {
      const copied = toJsonSnapshot(v, depth + 1);
      if (copied !== undefined) out[key] = copied;
    }
    return out;
  }
  return undefined;
}

/** Every identifier the current session exposes, for the known-value masking layer. */
export function sessionIdentifiers(session: Session | null): KnownIdentifiers {
  const out: KnownIdentifiers = { addresses: [], serials: [], names: [] };
  if (!session) return out;
  const info = session.info as unknown as Record<string, unknown>;
  for (const key of ["serial", "serialLeft", "serialRight"]) {
    const v = info[key];
    if (typeof v === "string" && v.trim()) out.serials.push(v.trim());
  }
  const address = info.btAddress;
  if (typeof address === "string" && address.trim()) out.addresses.push(address.trim());
  const name = info.bluetoothName;
  if (typeof name === "string" && !isGenericDeviceName(name)) out.names.push(name.trim());
  return out;
}

function clip(value: string | null | undefined, max = 200): string | null {
  if (value === null || value === undefined) return null;
  const clean = String(value).trim();
  return clean ? clean.slice(0, max) : null;
}

function describeDevice(
  session: Session,
  redactor: Redactor,
  partnerFirmware: string | null | undefined,
  hrRace?: HrRaceProbeSummary | null,
): ReportDevice {
  const view = describeSession(session);
  const identifiers: Record<string, string> = {};
  const put = (key: string, masked: string | null) => {
    if (masked) identifiers[key] = masked;
  };
  const firmware: Record<string, string | null> = {};
  const battery: Record<string, number | boolean | null> = {
    left: view.battery.left,
    right: view.battery.right,
    case: view.battery.case,
  };
  const flags: Record<string, string | number | boolean | null> = {
    singleUnit: view.singleUnit,
  };

  if (session.chipset === "yfy") {
    const i = session.info;
    firmware.primary = clip(i.firmwareVersion);
    // `undefined` = never asked; `null` = asked and the partner did not answer.
    if (partnerFirmware !== undefined) firmware.partner = clip(partnerFirmware);
    firmware.sdk = clip(i.sdkVersion);
    firmware.build = clip(i.buildInfo.join(" | "), 600);
    if (i.fotaCompany) firmware.fotaCompany = clip(i.fotaCompany);
    if (i.fotaModule) firmware.fotaModule = clip(i.fotaModule);
    put("serial", redactor.serial(i.serial));
    put("serialLeft", redactor.serial(i.serialLeft));
    put("serialRight", redactor.serial(i.serialRight));
    battery.primary = i.batteryAgent;
    battery.partner = i.batteryPartner;
    battery.chargingLeft = i.batteryCharging?.left ?? null;
    battery.chargingRight = i.batteryCharging?.right ?? null;
    battery.chargingCase = i.batteryCharging?.case ?? null;
    flags.compatible = i.compatible;
    flags.nameMismatch = i.nameMismatch;
    flags.unpatched86510 = i.isUnpatched86510;
    flags.partnerLinked = Boolean(i.peer);
    flags.batterySource = i.batterySource ?? null;
    flags.airpodsMax = session.settings.isAirPodsMax;
  } else if (session.chipset === "huilian") {
    const i = session.info;
    firmware.reported = clip(i.firmwareVersion);
    put("serial", redactor.serial(i.serial));
    put("address", redactor.address(i.btAddress));
    battery.chargingLeft = i.leftCharging ?? null;
    battery.chargingRight = i.rightCharging ?? null;
    battery.chargingCase = i.caseCharging ?? null;
    flags.productType = clip(i.productType, 20);
    flags.leftConnected = i.leftConnected;
    flags.rightConnected = i.rightConnected;
    flags.supportsAnc = i.supportsAnc;
    flags.supportsAdaptive = i.supportsAdaptive;
    flags.supportsSpatial = i.supportsSpatial;
    flags.supportsEq = i.supportsEq;
  } else if (session.chipset === "bluetrum") {
    const i = session.info;
    firmware.reported = clip(i.firmwareVersion);
    if (i.btAddress) put("address", redactor.address(i.btAddress));
    flags.eqProtocolVersion = i.eqCaps.protocolVersion;
    flags.eqMaxBands = i.eqCaps.maxBands;
    flags.ancEqSupported = i.eqCaps.ancEqSupported;
    flags.supportsAnc = i.ancSupported;
    flags.supportsAec = i.aecSupported;
    flags.supportsDrc = i.drcCaps !== null;
    flags.fotSuperTws = i.fot?.superTws ?? false;
    flags.twsConnected = i.twsConnected;
  } else {
    const i = session.info;
    firmware.reported = clip(i.firmwareVersion);
    firmware.ota = clip(i.otaVersion);
    firmware.hardware = clip(i.hardwareVersion);
    firmware.caseHardware = clip(i.caseHardwareVersion);
    firmware.caseSoftware = clip(i.caseSoftwareVersion);
    put("serial", redactor.serial(i.serial));
    put("serialLeft", redactor.serial(i.serialLeft));
    put("serialRight", redactor.serial(i.serialRight));
    battery.chargingLeft = i.batteryCharging?.left ?? null;
    battery.chargingRight = i.batteryCharging?.right ?? null;
    battery.chargingCase = i.batteryCharging?.case ?? null;
    flags.chipCode = clip(i.chipCode, 20);
    flags.manufacturer = clip(i.manufacturer, 60);
    flags.productModel = clip(i.productModel, 60);
    flags.leftConnected = i.leftConnected;
    flags.rightConnected = i.rightConnected;
    flags.tapLayout = i.isTapLayout;
    flags.supportsAnc = i.supportsAnc;
    flags.supportsHeadGestures = i.supportsHeadGestures;
    flags.supportsConversationAwareness = i.supportsConversationAwareness;
    // The chip name BullSuper's Airoha SDK reads (NVKEY 0x1002) to choose its update
    // method, from the HR card's read-only RACE probe. Absent until that probe has run.
    if (hrRace) {
      flags.raceChipName = clip(hrRace.chipName, 60);
      flags.raceChipNameSource = hrRace.chipNameSource;
      flags.fotaProtocol = hrRace.protocol ?? "unconfirmed";
    }
  }

  const rawName = view.btName;
  return {
    family: session.chipset,
    model: clip(view.modelName),
    modelId: view.model?.id ?? null,
    modelNumber: clip(view.modelNumber, 40),
    chip: clip(view.chipLabel),
    firmware,
    bluetoothName: !rawName
      ? null
      : isGenericDeviceName(rawName)
        ? clip(rawName, 60)
        : redactor.name(rawName),
    identifiers,
    battery,
    linked: view.linked,
    flags,
  };
}

function describeIdentityBud(bud: BudIdentity, redactor: Redactor): ReportIdentityBud {
  const records: ReportIdentityBud["records"] = {};
  for (const r of bud.records) {
    records[r.key.toString(16).toUpperCase().padStart(4, "0")] = {
      state: r.state,
      length: r.length,
    };
  }
  return {
    verdict: bud.verdict,
    mode: bud.mode === null ? null : bud.mode & 0xff,
    // A model number is not personal, but it is device text: mask it like any other.
    modelNumber: bud.model === null ? null : redactor.text(bud.model).slice(0, 40),
    records,
  };
}

/**
 * The Max flash-layout check as it goes into a report. It holds flash offsets, partition
 * sizes and the image version block (project, chip, version, build date), which name the
 * firmware and not the unit. Text still goes through the redactor, like every other field.
 * When the boot configuration was not recognised it also carries the first bytes of flash 0
 * (bounded and blank-checked by `bootHeadForReport`), so the format can be fixed from them.
 */
export function describeMaxLayout(
  record: MaxLayoutRecord,
  now: number,
  redactor: Redactor,
): ReportMaxLayout {
  const s = record.summary;
  const text = (v: string, max: number) => redactor.text(v).slice(0, max);
  return {
    ranSecAgo: Math.max(0, Math.round((now - record.checkedAt) / 1000)),
    target: text(s.target, 40),
    ok: s.ok,
    checks: s.checks.slice(0, 8).map((c) => ({ id: c.id, ok: c.ok, detail: text(c.detail, 300) })),
    bootConfig: s.bootConfig
      ? { ...s.bootConfig, recordIds: s.bootConfig.recordIds.slice(0, 16) }
      : null,
    bootHead: s.bootHead
      ? {
          hex: redactor.text(s.bootHead.hex).slice(0, 800),
          bytes: Math.min(256, s.bootHead.bytes),
          truncated: s.bootHead.truncated,
        }
      : null,
    headerRecords: s.headerRecords ? s.headerRecords.slice(0, 16) : null,
    headerVersion: s.headerVersion
      ? {
          ...s.headerVersion,
          company: text(s.headerVersion.company, 40),
          module: text(s.headerVersion.module, 40),
        }
      : null,
    headerExtTable: s.headerExtTable ? s.headerExtTable.slice(0, 8) : null,
    fotaPartition: s.fotaPartition,
    readErrors: s.readErrors.slice(0, 6).map((e) => text(e, 200)),
  };
}

/**
 * The identity check as it goes into a report: per record whether it is stored and
 * how long it is, plus the mode byte and the model number. The check itself never
 * keeps serial or build-number bytes, and this copies named fields only.
 */
export function describeIdentityCheck(
  result: IphoneIdentityResult,
  now: number,
  redactor: Redactor,
): ReportIdentityCheck {
  return {
    ranSecAgo: Math.max(0, Math.round((now - result.checkedAt) / 1000)),
    verdict: result.verdict,
    partnerStatus: result.partnerStatus,
    connected: describeIdentityBud(result.connected, redactor),
    partner: result.partner ? describeIdentityBud(result.partner, redactor) : null,
  };
}

function hexToAscii(hex: string): string {
  let out = "";
  for (let i = 0; i + 1 < hex.length; i += 2) {
    const b = parseInt(hex.slice(i, i + 2), 16);
    if (b === 0x0d || b === 0x0a) continue;
    out += b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : ".";
  }
  return out;
}

function convertEntry(entry: RawLogEntry, now: number, redactor: Redactor): ReportLogEntry {
  const ago = Math.max(0, now - entry.ts);
  if (entry.kind !== "packet") {
    return {
      ago,
      kind: entry.kind,
      ...(entry.tag ? { tag: entry.tag.slice(0, 60) } : {}),
      ...(entry.text ? { text: redactor.text(entry.text) } : {}),
    };
  }
  const out: ReportLogEntry = {
    ago,
    kind: "packet",
    proto: entry.proto,
    dir: entry.dir,
    cmd: `0x${(entry.cmd ?? 0).toString(16).toUpperCase().padStart(4, "0")}`,
    len: entry.len ?? 0,
  };
  if (entry.repeat) out.repeat = entry.repeat + 1;
  const raw = entry.hex ?? "";
  const keptBytes = raw.length / 2;
  const maskFrom =
    entry.maskFrom !== undefined ? Math.min(entry.maskFrom, keptBytes) : undefined;
  if (maskFrom !== undefined && maskFrom < keptBytes) redactor.masked++;

  if (entry.proto === "hr") {
    // HR speaks plain `KEY=VALUE` lines: show them as text.
    const visible = hexToAscii(maskFrom !== undefined ? raw.slice(0, maskFrom * 2) : raw);
    const text = redactor.text(visible) + (maskFrom !== undefined ? "[masked]" : "");
    out.text = text.slice(0, 200);
    return out;
  }

  const head = redactor.hex(maskFrom !== undefined ? raw.slice(0, maskFrom * 2) : raw);
  const masked = maskFrom !== undefined ? "xx".repeat(keptBytes - maskFrom) : "";
  const full = head + masked;
  out.hex =
    full.length > REPORT_FRAME_BYTES * 2
      ? `${full.slice(0, REPORT_FRAME_BYTES * 2)}…`
      : full;
  return out;
}

/** Build the diagnostics block. Never throws for a missing or half-read device. */
export function collectDiagnostics(input: DiagnosticsInput): CollectedDiagnostics {
  const now = input.now ?? Date.now();
  const { session } = input;

  input.log.noteIdentifiers(sessionIdentifiers(session));
  const redactor = new Redactor(input.log.knownIdentifiers());

  const { browser, os } = parseUserAgent(input.env.userAgent);
  const { width, height, dpr } = input.env.viewport;

  let device: ReportDevice | null = null;
  let settings: Record<string, JsonValue> | null = null;
  if (session) {
    try {
      device = describeDevice(session, redactor, input.partnerFirmware, input.hrRace);
    } catch {
      device = null;
    }
    const snapshot = toJsonSnapshot(session.settings);
    settings =
      snapshot && typeof snapshot === "object" && !Array.isArray(snapshot) ? snapshot : null;
    // The YFY parser needs a default mode for the controls. On H23 (#36)
    // that default looked like a confirmed Smart mode in problem reports.
    if (session.chipset === "yfy" && settings?.empModeSupported === false) {
      settings.empMode = null;
    }
  }

  let log = input.log
    .snapshot()
    .slice(-REPORT_LIMITS.logMaxEntries)
    .map((e) => convertEntry(e, now, redactor));
  // Oldest lines go first if the timeline would not fit.
  while (log.length > 0 && JSON.stringify(log).length > LOG_JSON_BUDGET) {
    log = log.slice(Math.ceil(log.length / 8));
  }

  const errors = input.log
    .errorsSnapshot()
    .slice(-REPORT_LIMITS.errorsMaxEntries)
    .map((e) => ({
      ago: Math.max(0, now - e.ts),
      source: e.source.slice(0, 60),
      message: redactor.text(e.message),
    }));

  const diagnostics: ReportDiagnostics = {
    app: {
      version: input.app.version,
      commit: input.app.commit,
      mode: input.app.mode,
      path: redactor.text(input.app.path).slice(0, 200),
      tab: input.app.tab,
    },
    platform: {
      userAgent: input.env.userAgent.slice(0, 500),
      browser,
      os,
      language: input.env.language.slice(0, 40),
      viewport: `${Math.round(width)}x${Math.round(height)}@${Math.round(dpr * 100) / 100}`,
      touch: input.env.touch,
      online: input.env.online,
      secureContext: input.env.secureContext,
      webSerial: input.env.webSerial,
      webBluetooth: input.env.webBluetooth,
    },
    connection: {
      state: session ? "connected" : input.connecting ? "connecting" : "disconnected",
      transport: session?.kind ?? null,
      transportName: !session
        ? null
        : session.kind === "bridge"
          ? "macOS Bridge"
          : redactor.text(session.transportName).slice(0, 120),
      demo: session?.kind === "demo",
      connectedForSec: session ? Math.max(0, Math.round((now - session.connectedAt) / 1000)) : null,
      lastError: input.connectError
        ? redactor.text(input.connectError).slice(0, REPORT_LIMITS.contextMessageMax)
        : null,
      lastFamily: input.lastChipset,
      bridge: input.bridgeDetected
        ? {
            version: String(input.bridgeDetected.version).slice(0, 40),
            deviceCount: input.bridgeDetected.deviceCount,
          }
        : null,
      firmwareUpdateInProgress: input.fotaLock,
    },
    device,
    // Only with the connection it was run on: the form passes the current session's result.
    ...(session && input.identityCheck
      ? { identityCheck: describeIdentityCheck(input.identityCheck, now, redactor) }
      : {}),
    ...(session && input.maxLayout
      ? { maxLayout: describeMaxLayout(input.maxLayout, now, redactor) }
      : {}),
    settings,
    log,
    errors,
    redaction: { version: REDACTION_VERSION, masked: 0 },
  };
  diagnostics.redaction.masked = redactor.masked;
  return { diagnostics, redactor };
}
