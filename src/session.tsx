import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  RaceClient,
  type ByteTransport,
  type PacketLogEntry,
} from "./lib/race";
import {
  BridgeUnavailableError,
  LocalBridgeTransport,
  probeLocalBridge,
  type BridgeDeviceInfo,
} from "./lib/bridge";
import {
  DemoTransport,
  WebBluetoothRaceTransport,
  type BleScanMode,
  WebSerialTransport,
  checkWebBluetoothSupport,
  checkWebSerialSupport,
  type DemoFirmwareProfile,
  type WebSerialSupport,
} from "./lib/transport";
import {
  YfyDevice,
  type DeviceInfo,
  type YfySettings,
} from "./lib/yfy";
import {
  HUILIAN_SPP_UUID,
  HuilianClient,
  HuilianDemoTransport,
  decodeHuilianBatteryPayload,
  type HuilianDeviceInfo,
  type HuilianSettings,
} from "./lib/huilian";
import {
  HrClient,
  HrDemoTransport,
  type HrDeviceInfo,
  type HrSettings,
} from "./lib/hr";
import {
  BluetrumClient,
  BluetrumDemoTransport,
  tryReadBluetrumBleDeviceInfo,
  type BluetrumDeviceInfo,
  type BluetrumSettings,
} from "./lib/bluetrum";
import { inspectH22Layout, wantsH22Layout } from "./lib/maxLayout";
import { rememberMaxLayout } from "./maxLayoutStore";
import { PeqController, detectPeqChipFamily } from "./lib/peq";
import {
  ConnectError,
  classifyConnectError,
  detectHostEnv,
  detectHostOs,
  isChooserDismissal,
  isIosNavigator,
  probeBluetoothAvailability,
  type BluetoothAvailability,
  type ConnectFailureReason,
  type ConnectTransport,
  type HostEnv,
} from "./lib/connectGuidance";
import { readStore, writeStore } from "./util";
import { reportLog } from "./report/sessionLog";

export type TabId = "controls" | "eq" | "identity" | "firmware" | "lab";
/** Every addressable tab (`?tab=lab` still deep-links to the tucked-away Advanced Lab). */
export const TAB_IDS: TabId[] = [
  "controls",
  "eq",
  "identity",
  "firmware",
  "lab",
];
/** The four friendly tabs shown in the main tab bar. */
export const MAIN_TAB_IDS: TabId[] = ["controls", "eq", "identity", "firmware"];

export type Chipset = "yfy" | "huilian" | "hr" | "bluetrum";
export type ConnectTarget = "airoha" | "spp" | "ble" | "bridge";
export type DemoProfile =
  | DemoFirmwareProfile
  | "huilian-377h3"
  | "huilian-presets-only"
  | "hr-v53"
  | "bluetrum-pro3-se";

/**
 * Parse `?demo=...` from the URL query string for direct QA / recording access
 * without exposing a demo button in the UI.
 * Supports `?demo=tb`, `?demo=huilian`, `?demo=huilian-presets-only` (a Huilian model
 * without custom EQ), `?demo=hr`, `?demo=1`, `?demo=865.10`, `?demo=865.10-patched`,
 * `?demo=865.10-ultra`, `?demo=705.59-ultra`, or bare `?demo`.
 */
export function parseDemoQuery(search: string): DemoProfile | null {
  const raw = new URLSearchParams(search).get("demo");
  if (raw === null) return null;
  const v = raw.trim().toLowerCase();
  if (v === "0" || v === "false" || v === "off") return null;
  if (v === "huilian-presets-only" || v === "huilian-noeq") {
    return "huilian-presets-only";
  }
  if (
    v === "huilian" ||
    v === "hl" ||
    v === "starfun" ||
    v === "huilian-377h3"
  ) {
    return "huilian-377h3";
  }
  if (v === "hr" || v === "bullsuper" || v === "hr-v53") {
    return "hr-v53";
  }
  if (
    v === "bluetrum" ||
    v === "pro3-se" ||
    v === "pro3se" ||
    v === "xiaobai" ||
    v === "bluetrum-pro3-se"
  ) {
    return "bluetrum-pro3-se";
  }
  if (v === "865.10") return "865.10";
  if (v === "865.10-patched" || v === "patched") return "865.10-patched";
  if (v === "865.10-ultra" || v === "ultra") return "865.10-ultra";
  if (v === "865.10-arcade" || v === "arcade") return "865.10-arcade";
  if (v === "705.59") return "705.59";
  if (v === "705.59-ultra") return "705.59-ultra";
  return "865.8";
}

interface SessionBase {
  id: number;
  kind: "webserial" | "webbluetooth" | "bridge" | "demo";
  transportName: string;
  demoProfile: DemoProfile | null;
  connectedAt: number;
}

export interface YfySession extends SessionBase {
  chipset: "yfy";
  race: RaceClient;
  yfy: YfyDevice;
  peq: PeqController;
  info: DeviceInfo;
  settings: YfySettings;
}

export interface HuilianSession extends SessionBase {
  chipset: "huilian";
  hl: HuilianClient;
  info: HuilianDeviceInfo;
  settings: HuilianSettings;
}

export interface HrSession extends SessionBase {
  chipset: "hr";
  hr: HrClient;
  info: HrDeviceInfo;
  settings: HrSettings;
}

export interface BluetrumSession extends SessionBase {
  chipset: "bluetrum";
  bt: BluetrumClient;
  info: BluetrumDeviceInfo;
  settings: BluetrumSettings;
}

export type Session =
  | YfySession
  | HuilianSession
  | HrSession
  | BluetrumSession;

/** Packet log line — RACE, Huilian 0xC0, HR AT, and Bluetrum SPP frames share one console. */
export type LogEntry = PacketLogEntry & {
  proto: "race" | "huilian" | "hr" | "bluetrum";
};

export type ToastTone = "success" | "error" | "info" | "warning";
export interface Toast {
  id: number;
  tone: ToastTone;
  title: string;
  body?: string;
}

export interface ActOptions<T> {
  success?: string | ((result: T) => string | null);
  errorTitle?: string;
  quiet?: boolean;
}

export interface BatteryReading {
  left: number | null;
  right: number | null;
  case: number | null;
  agent: number | null;
  partner: number | null;
}

/** Why the last connect attempt did not produce a session (also set for a dismissed picker). */
export interface ConnectFailure {
  transport: ConnectTransport | "demo";
  reason: ConnectFailureReason;
  /** Raw technical error text; empty for a dismissed picker. */
  detail: string;
  /** Web Bluetooth only: whether the device list was filtered to earbuds. */
  bleScan?: BleScanMode;
}

/**
 * The device list a plain "Connect via BLE" opens. Android starts with the list filtered
 * to earbuds, because the unfiltered one shows every speaker, phone and genuine AirPods in
 * range. iPhone and iPad (Bluefy) start with the full list: in problem reports the filtered
 * list there never led to a picked device, also for people who saw their earbuds in the
 * full one. Computers keep the full list too (Bluetooth there is the fallback path, and its
 * users already know the earbuds' name).
 */
export function defaultBleScan(os: HostEnv["os"]): BleScanMode {
  return os === "android" ? "filtered" : "all";
}

interface SessionContextValue {
  support: WebSerialSupport;
  bleSupport: WebSerialSupport;
  /** Operating system and Brave detection, for platform-specific connect guidance. */
  host: HostEnv;
  /** Whether the browser says Web Bluetooth is usable right now (probed on Brave only). */
  bleAvailability: BluetoothAvailability;
  isMacOs: boolean;
  /** The last failed or abandoned connect attempt; `connectGuidance()` turns it into next steps. */
  connectFailure: ConnectFailure | null;
  bridgeDetected: { version: string; deviceCount: number } | null;
  bridgeNeedsSetup: boolean;
  bridgeDevices: BridgeDeviceInfo[];
  session: Session | null;
  connecting: "airoha" | "spp" | "ble" | "bridge" | "demo" | null;
  connectError: string | null;
  connect(
    kind: "webserial" | "webbluetooth" | "bridge" | "demo",
    opts?: {
      target?: ConnectTarget;
      profile?: DemoProfile;
      bridgeDeviceId?: string;
      /** Web Bluetooth: filtered or full device list. Defaults to `defaultBleScan()`. */
      bleScan?: BleScanMode;
    },
  ): Promise<void>;
  disconnect(): Promise<void>;
  /** Replace the YFY settings array (no-op on non-YFY sessions). */
  setSettings(settings: YfySettings): void;
  /** Merge Huilian settings after a confirmed write (no-op on non-Huilian sessions). */
  patchHlSettings(patch: Partial<HuilianSettings>): void;
  /** Merge HR settings after a confirmed write (no-op on non-HR sessions). */
  patchHrSettings(patch: Partial<HrSettings>): void;
  /** Merge Bluetrum settings after a confirmed write (no-op on non-Bluetrum sessions). */
  patchBluetrumSettings(patch: Partial<BluetrumSettings>): void;
  patchInfo(patch: Partial<DeviceInfo>): void;
  patchHlInfo(patch: Partial<HuilianDeviceInfo>): void;
  patchHrInfo(patch: Partial<HrDeviceInfo>): void;
  patchBluetrumInfo(patch: Partial<BluetrumDeviceInfo>): void;
  refreshBattery(): Promise<void>;
  pending: Record<string, boolean>;
  act<T>(
    key: string,
    fn: (s: Session) => Promise<T>,
    opts?: ActOptions<T>,
  ): Promise<T | undefined>;
  logs: LogEntry[];
  clearLogs(): void;
  toasts: Toast[];
  toast(t: Omit<Toast, "id">): void;
  dismissToast(id: number): void;
  tab: TabId;
  setTab(tab: TabId): void;
  modelsOpen: boolean;
  setModelsOpen(open: boolean): void;
  qcOpen: boolean;
  setQcOpen(open: boolean): void;
  /** Chipset detected on the last real connection, for friendlier copy. */
  lastChipset: Chipset | null;
  /** True while a firmware update is writing / staged / committing: tabs, writes and disconnect are locked. */
  fotaLock: boolean;
  setFotaLock(locked: boolean): void;
  /**
   * The firmware lock as it is right now, not as of the last render. For an action that
   * sends many requests: `act` checks the lock once, when the action starts.
   */
  isFotaLocked(): boolean;
}

const SessionContext = createContext<SessionContextValue | null>(null);

const LOG_CAP = 500;

function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}

/**
 * The device chooser was closed without a choice. Chromium also uses `NotFoundError` when
 * the chooser never opened (Web Bluetooth disabled, no adapter); those are real failures.
 */
function isUserCancel(e: unknown): boolean {
  return e instanceof DOMException && isChooserDismissal(e);
}

/**
 * Borrow a shared byte transport for one protocol probe. `release()` drops every
 * listener the probing client registered without closing the underlying port, so a
 * failed TigerBuilder (RACE) probe can hand the same open port to the Huilian client
 * (or vice versa) without a second device prompt.
 */
class LeasedTransport implements ByteTransport {
  readonly kind: ByteTransport["kind"];
  readonly name: string;
  private offs = new Set<() => void>();

  constructor(private readonly inner: ByteTransport) {
    this.kind = inner.kind;
    this.name = inner.name;
  }

  get connected(): boolean {
    return this.inner.connected;
  }

  private track(off: () => void): () => void {
    this.offs.add(off);
    return () => {
      off();
      this.offs.delete(off);
    };
  }

  onData(cb: (chunk: Uint8Array) => void): () => void {
    return this.track(this.inner.onData(cb));
  }

  onDisconnect(cb: () => void): () => void {
    return this.track(this.inner.onDisconnect(cb));
  }

  write(data: Uint8Array): Promise<void> {
    return this.inner.write(data);
  }

  release(): void {
    for (const off of this.offs) off();
    this.offs.clear();
  }

  close(): Promise<void> {
    this.release();
    return this.inner.close();
  }
}

// iPadOS in desktop mode reports MacIntel, but cannot run the macOS Bridge.
export function isIosHost(): boolean {
  return isIosNavigator();
}

function isMacOsHost(): boolean {
  return detectHostOs() === "macos";
}

/**
 * Format the error shown when auto-connect opened a port but none of the three
 * chipsets answered its handshake. Includes the macOS IOBluetooth SL_SPP cause
 * when a standard SPP (0x1101) port timed out on macOS (Issue #6), and points
 * Mac users at the Bridge rather than at another operating system.
 */
export function formatAutoHandshakeError(
  hint: "airoha" | "spp",
  failures: string[],
  isMac = isMacOsHost(),
): string {
  const macSppNote =
    isMac && hint === "spp"
      ? " On macOS, IOBluetooth misreads Huilian’s SL_SPP SDP record (opening RFCOMM channel 1 / Handsfree instead of channel 3), causing all handshakes to time out. Connect via macOS Bridge opens the right channel."
      : "";
  return (
    "These earbuds didn’t answer the TigerBuilder (YFY), Huilian (StarFun), or HR (BullSuper) handshake, so nothing was modified. " +
    "Check that both buds are out of the case and FlyCC / StarFun / BullSuper is closed on your phone." +
    macSppNote +
    (failures.length ? `\n${failures.join("\n")}` : "")
  );
}

const CHIPSET_NAME: Record<Chipset, string> = {
  yfy: "TigerBuilder (Airoha)",
  huilian: "Huilian (StarFun)",
  hr: "HR (BullSuper)",
  bluetrum: "Bluetrum",
};

/** Narrow a session to TigerBuilder / Airoha YFY, or throw a friendly error. */
export function asYfy(s: Session): YfySession {
  if (s.chipset !== "yfy") {
    throw new Error(
      "This control needs a TigerBuilder / Airoha (YFY) connection.",
    );
  }
  return s;
}

/** Narrow a session to Huilian StarFun, or throw a friendly error. */
export function asHl(s: Session): HuilianSession {
  if (s.chipset !== "huilian") {
    throw new Error("This control needs a Huilian (StarFun) connection.");
  }
  return s;
}

/** Narrow a session to HR BullSuper, or throw a friendly error. */
export function asHr(s: Session): HrSession {
  if (s.chipset !== "hr") {
    throw new Error("This control needs an HR (BullSuper) connection.");
  }
  return s;
}

/** Narrow a session to Bluetrum SPP, or throw a friendly error. */
export function asBluetrum(s: Session): BluetrumSession {
  if (s.chipset !== "bluetrum") {
    throw new Error("This control needs a Bluetrum connection.");
  }
  return s;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [support] = useState<WebSerialSupport>(() => checkWebSerialSupport());
  const [bleSupport] = useState<WebSerialSupport>(() =>
    checkWebBluetoothSupport(),
  );
  const [host] = useState<HostEnv>(() => detectHostEnv());
  const isMacOs = host.os === "macos";
  const [bleAvailability, setBleAvailability] =
    useState<BluetoothAvailability>("unknown");
  const [connectFailure, setConnectFailure] = useState<ConnectFailure | null>(
    null,
  );
  // A dismissed picker is a hint, not an error, so it never shows as error text.
  const connectError =
    connectFailure && connectFailure.reason !== "picker-dismissed"
      ? connectFailure.detail
      : null;
  const [bridgeDetected, setBridgeDetected] = useState<{
    version: string;
    deviceCount: number;
  } | null>(null);
  const [bridgeNeedsSetup, setBridgeNeedsSetup] = useState(false);
  const [bridgeDevices, setBridgeDevices] = useState<BridgeDeviceInfo[]>([]);
  const [session, setSession] = useState<Session | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const [connecting, setConnecting] = useState<
    "airoha" | "spp" | "ble" | "bridge" | "demo" | null
  >(null);
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const logBuffer = useRef<LogEntry[]>([]);
  const logFrame = useRef<number | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastSeq = useRef(0);
  const sessionSeq = useRef(0);
  const manualDisconnect = useRef(false);
  const autoDemoStarted = useRef(false);
  const [tab, setTabState] = useState<TabId>(() => {
    const fromUrl = new URLSearchParams(window.location.search).get("tab");
    if (fromUrl && (TAB_IDS as string[]).includes(fromUrl))
      return fromUrl as TabId;
    const saved = readStore("airreps.tab");
    return saved && (TAB_IDS as string[]).includes(saved)
      ? (saved as TabId)
      : "controls";
  });
  const [modelsOpen, setModelsOpen] = useState(false);
  const [qcOpen, setQcOpen] = useState(false);
  const [fotaLock, setFotaLockState] = useState(false);
  const fotaLockRef = useRef(false);
  const setFotaLock = useCallback((locked: boolean) => {
    fotaLockRef.current = locked;
    setFotaLockState(locked);
  }, []);
  const isFotaLocked = useCallback(() => fotaLockRef.current, []);
  const [lastChipset, setLastChipset] = useState<Chipset | null>(() => {
    const v = readStore("airreps.chipset");
    return v === "huilian" || v === "yfy" || v === "hr" || v === "bluetrum"
      ? v
      : null;
  });

  const setTab = useCallback((t: TabId) => {
    // Leaving the Firmware tab mid-update would hide progress and the Commit button.
    if (fotaLockRef.current && t !== "firmware") return;
    setTabState(t);
    writeStore("airreps.tab", t);
  }, []);

  const commitSession = useCallback((next: Session | null) => {
    sessionRef.current = next;
    setSession(next);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((ts) => ts.filter((t) => t.id !== id));
  }, []);

  const toast = useCallback(
    (t: Omit<Toast, "id">) => {
      const id = ++toastSeq.current;
      if (t.tone === "error") reportLog.error("toast", [t.title, t.body].filter(Boolean).join(": "));
      else if (t.tone === "warning") reportLog.event("toast.warning", [t.title, t.body].filter(Boolean).join(": "));
      setToasts((ts) => [...ts.slice(-3), { ...t, id }]);
      const ttl = t.tone === "error" || t.tone === "warning" ? 7000 : 3600;
      window.setTimeout(() => dismissToast(id), ttl);
    },
    [dismissToast],
  );

  const pushLog = useCallback((entry: LogEntry) => {
    reportLog.packet(entry);
    logBuffer.current.push(entry);
    if (logFrame.current !== null) return;
    logFrame.current = window.requestAnimationFrame(() => {
      logFrame.current = null;
      const batch = logBuffer.current;
      logBuffer.current = [];
      setLogs((prev) => {
        const merged = prev.concat(batch);
        return merged.length > LOG_CAP
          ? merged.slice(merged.length - LOG_CAP)
          : merged;
      });
    });
  }, []);

  const clearLogs = useCallback(() => {
    logBuffer.current = [];
    setLogs([]);
  }, []);

  const connect = useCallback(
    async (
      kind: "webserial" | "webbluetooth" | "bridge" | "demo",
      opts: {
        target?: ConnectTarget;
        profile?: DemoProfile;
        bridgeDeviceId?: string;
        bleScan?: BleScanMode;
      } = {},
    ) => {
      const bleScan = opts.bleScan ?? defaultBleScan(host.os);
      if (sessionRef.current || connecting) return;
      const profile: DemoProfile = opts.profile ?? "865.8";
      const target: ConnectTarget =
        kind === "webbluetooth"
          ? "ble"
          : kind === "bridge"
            ? "bridge"
            : (opts.target ?? "airoha");
      setConnectFailure(null);
      if (kind !== "bridge") {
        setBridgeNeedsSetup(false);
        setBridgeDevices([]);
      }
      setConnecting(kind === "demo" ? "demo" : target);
      reportLog.event(
        "connect.start",
        kind === "demo"
          ? `demo ${profile}`
          : kind === "webbluetooth"
            ? `${kind} ${target} (${bleScan} list)`
            : `${kind} ${target}`,
      );
      let closer: (() => Promise<void>) | null = null;
      // True once a transport is open, so a later failure is a handshake failure.
      let linkOpened = false;
      try {
        const id = ++sessionSeq.current;
        const base: SessionBase = {
          id,
          kind,
          transportName: "",
          demoProfile: kind === "demo" ? profile : null,
          connectedAt: Date.now(),
        };

        /** Run the StarFun 0xC0 handshake + full state read over `transport`. */
        const openHuilian = async (
          transport: ByteTransport,
          name: string,
        ): Promise<HuilianSession> => {
          const hl = new HuilianClient(transport);
          hl.onLog((e) =>
            pushLog({
              ts: e.ts,
              dir: e.dir === "TX" ? "tx" : "rx",
              cmd: e.cmd ? parseInt(e.cmd, 16) : 0,
              type: 0,
              hex: e.hex,
              proto: "huilian",
            }),
          );
          const { info, settings } = await hl.handshakeAndRead();
          return {
            ...base,
            chipset: "huilian",
            transportName: name,
            hl,
            info,
            settings,
          };
        };

        /** Run the BullSuper HR AT+CB handshake + full state read over `transport`. */
        const openHr = async (
          transport: ByteTransport,
          name: string,
        ): Promise<HrSession> => {
          const hr = new HrClient(transport);
          hr.onLog((e) =>
            pushLog({
              ts: e.ts,
              dir: e.dir === "TX" ? "tx" : "rx",
              cmd: 0x4154,
              type: 0,
              hex: e.hex,
              proto: "hr",
            }),
          );
          const { info, settings } = await hr.handshakeAndRead();
          return {
            ...base,
            chipset: "hr",
            transportName: name,
            hr,
            info,
            settings,
          };
        };

        /** Run the Bluetrum SPP (`EQ?#` + `ANC?` + `aec?` + `DR?#`) handshake over `transport`. */
        const openBluetrum = async (
          transport: ByteTransport,
          name: string,
          pnpHint?: { vendorId?: number | null; productId?: number | null; modelNumber?: string | null },
        ): Promise<BluetrumSession> => {
          const bt = new BluetrumClient(transport);
          bt.onLog((e) =>
            pushLog({
              ts: e.ts,
              dir: e.dir === "TX" ? "tx" : "rx",
              cmd: 0x4551,
              type: 0,
              hex: e.hex,
              proto: "bluetrum",
            }),
          );
          const { info, settings } = await bt.handshakeAndRead();
          let appleProductId: number | null =
            pnpHint && (pnpHint.vendorId === undefined || pnpHint.vendorId === null || pnpHint.vendorId === 0x004c)
              ? (pnpHint.productId ?? null)
              : null;
          let modelNumber: string | null = pnpHint?.modelNumber ?? null;
          // On Web Serial (no SDP PnP), silently check already-permitted BLE 0x180A devices (zero prompts).
          if (appleProductId === null && modelNumber === null && kind === "webserial") {
            const bleInfo = await tryReadBluetrumBleDeviceInfo(700);
            if (!transport.connected) {
              throw new Error("Bluetooth SPP disconnected during handshake.");
            }
            if (bleInfo) {
              appleProductId = bleInfo.appleProductId;
              modelNumber = bleInfo.modelNumber;
            }
          }
          return {
            ...base,
            chipset: "bluetrum",
            transportName: name,
            bt,
            info: { ...info, appleProductId, modelNumber },
            settings,
          };
        };

        /** Run the YFY 0x2100 handshake + compatibility gate over `transport`. */
        const openYfy = async (
          transport: ByteTransport,
          name: string,
        ): Promise<YfySession> => {
          const race = new RaceClient(transport);
          race.onLog((e) => pushLog({ ...e, proto: "race" }));
          const yfy = new YfyDevice(race);
          const { info, settings } = await yfy.handshakeAndRead();
          return {
            ...base,
            chipset: "yfy",
            transportName: name,
            race,
            yfy,
            peq: new PeqController(
              race,
              detectPeqChipFamily(
                [info.sdkVersion ?? "", ...info.buildInfo].join(" "),
              ),
            ),
            info,
            settings,
          };
        };

        let next: Session;
        let transport: ByteTransport;

        if (kind === "demo") {
          if (
            profile === "huilian-377h3" ||
            profile === "huilian-presets-only"
          ) {
            transport = new HuilianDemoTransport({
              customEq: profile !== "huilian-presets-only",
            });
            closer = () => transport.close();
            next = await openHuilian(transport, transport.name);
          } else if (profile === "hr-v53") {
            transport = new HrDemoTransport();
            closer = () => transport.close();
            next = await openHr(transport, transport.name);
          } else if (profile === "bluetrum-pro3-se") {
            transport = new BluetrumDemoTransport();
            closer = () => transport.close();
            next = await openBluetrum(transport, transport.name, {
              vendorId: 0x004c,
              productId: 0x2027,
              modelNumber: "A3065",
            });
          } else {
            transport = new DemoTransport(profile as DemoFirmwareProfile);
            closer = () => transport.close();
            next = await openYfy(transport, transport.name);
          }
        } else if (kind === "bridge") {
          let chosenId = opts.bridgeDeviceId;
          if (!chosenId) {
            const probe = await probeLocalBridge();
            reportLog.noteBridgeDevices(probe.devices);
            setBridgeDetected({
              version: probe.version,
              deviceCount: probe.devices.length,
            });
            setBridgeNeedsSetup(false);
            if (probe.devices.length === 0) {
              setBridgeDevices([]);
              throw new ConnectError(
                "bridge-no-devices",
                "macOS Bridge is running, but no connected AirPods replicas were found. " +
                  "Connect your earbuds in macOS Bluetooth Settings with both buds out of the case, close FlyCC / StarFun / BullSuper on your phone, then retry.",
              );
            }
            if (probe.devices.length > 1) {
              setBridgeDevices(probe.devices);
              return;
            }
            chosenId = probe.devices[0].id;
          }
          const bridgeTransport = await LocalBridgeTransport.connect({
            deviceId: chosenId,
          });
          setBridgeNeedsSetup(false);
          setBridgeDevices([]);
          transport = bridgeTransport;
          closer = () => bridgeTransport.close();
          linkOpened = true;
          if (bridgeTransport.protocol === "huilian") {
            next = await openHuilian(bridgeTransport, bridgeTransport.name);
          } else if (bridgeTransport.protocol === "airoha") {
            next = await openYfy(bridgeTransport, bridgeTransport.name);
          } else {
            const failures: string[] = [];
            let found: Session | null = null;
            for (const chip of ["huilian", "hr", "bluetrum", "yfy"] as Chipset[]) {
              if (!bridgeTransport.connected) break;
              const lease = new LeasedTransport(bridgeTransport);
              try {
                found =
                  chip === "huilian"
                    ? await openHuilian(lease, bridgeTransport.name)
                    : chip === "hr"
                      ? await openHr(lease, bridgeTransport.name)
                      : chip === "bluetrum"
                        ? await openBluetrum(lease, bridgeTransport.name, {
                            vendorId: bridgeTransport.pnpVendorId,
                            productId: bridgeTransport.pnpProductId,
                          })
                        : await openYfy(lease, bridgeTransport.name);
                break;
              } catch (e) {
                lease.release();
                failures.push(`${CHIPSET_NAME[chip]}: ${errorMessage(e)}`);
              }
            }
            if (!found) {
              throw new Error(
                "Connected through macOS Bridge, but these earbuds didn’t answer Huilian (StarFun), HR (BullSuper), Bluetrum, or TigerBuilder (YFY).\n" +
                  failures.join("\n"),
              );
            }
            next = found;
          }
        } else if (kind === "webbluetooth") {
          const bleTransport = await WebBluetoothRaceTransport.connect({
            scan: bleScan,
          });
          transport = bleTransport;
          closer = () => bleTransport.close();
          linkOpened = true;
          next =
            bleTransport.protocol === "huilian"
              ? await openHuilian(
                  bleTransport,
                  "Bluetooth LE GATT · StarFun 0xC0 (Beta)",
                )
              : await openYfy(
                  bleTransport,
                  "Bluetooth LE GATT · Airoha RACE (Beta)",
                );
        } else if (opts.target === "airoha") {
          const serialTransport = await WebSerialTransport.connect();
          transport = serialTransport;
          closer = () => serialTransport.close();
          linkOpened = true;
          next = await openYfy(
            serialTransport,
            "Bluetooth RFCOMM · Airoha RACE",
          );
        } else {
          // One device prompt for all chipsets; auto-detects TigerBuilder (YFY), Huilian (StarFun), and HR (BullSuper).
          const auto = await WebSerialTransport.connectAuto(HUILIAN_SPP_UUID);
          transport = auto.transport;
          closer = () => auto.transport.close();
          linkOpened = true;
          const order: Chipset[] =
            auto.hint === "spp"
              ? ["huilian", "hr", "bluetrum", "yfy"]
              : ["yfy", "huilian", "hr", "bluetrum"];
          const failures: string[] = [];
          let found: Session | null = null;
          for (const chip of order) {
            if (!auto.transport.connected) break;
            const lease = new LeasedTransport(auto.transport);
            try {
              found =
                chip === "huilian"
                  ? await openHuilian(lease, "Bluetooth SPP · StarFun 0xC0")
                  : chip === "hr"
                    ? await openHr(lease, "Bluetooth SPP · BullSuper AT")
                    : chip === "bluetrum"
                      ? await openBluetrum(lease, "Bluetooth SPP · Bluetrum")
                      : await openYfy(lease, "Bluetooth RFCOMM · Airoha RACE");
              break;
            } catch (e) {
              lease.release();
              failures.push(`${CHIPSET_NAME[chip]}: ${errorMessage(e)}`);
            }
          }
          if (!found) {
            throw new Error(formatAutoHandshakeError(auto.hint, failures));
          }
          next = found;
        }

        // A dedicated diagnostic link only. Complete before exposing the session so a
        // report opened immediately includes this connection's result. No auto-submit.
        if (kind !== "demo" && next.chipset === "yfy" && wantsH22Layout(window.location.search, next.info)) {
          // inspectH22Layout owns cleanup on failure. Do not await a stalled
          // transport close a second time in the connection error handler.
          const closeAfterCheck = closer;
          closer = null;
          const layout = await inspectH22Layout(next.race, next.info.firmwareVersion);
          closer = closeAfterCheck;
          if (!transport.connected) throw new Error("Bluetooth disconnected during the layout check.");
          rememberMaxLayout(id, layout);
        }

        manualDisconnect.current = false;
        transport.onDisconnect(() => {
          if (sessionRef.current?.id !== id) return;
          reportLog.event("disconnect", manualDisconnect.current ? "by user" : "link dropped");
          commitSession(null);
          setPending({});
          if (!manualDisconnect.current) {
            toast({
              tone: "warning",
              title: "Earbuds disconnected",
              body: "The Bluetooth link dropped. Take the buds out of the case and reconnect.",
            });
          }
        });
        commitSession(next);
        reportLog.event("connect.ok", `${next.chipset} via ${next.kind}`);
        if (kind === "webserial" || kind === "webbluetooth" || kind === "bridge") {
          setLastChipset(next.chipset);
          writeStore("airreps.chipset", next.chipset);
        }
        toast({
          tone: "success",
          title:
            kind === "demo"
              ? "Demo earbuds connected"
              : `${CHIPSET_NAME[next.chipset]} detected`,
          body: next.info.firmwareVersion ?? undefined,
        });
      } catch (e) {
        if (isUserCancel(e)) reportLog.event("connect.cancelled", `${kind}: device picker closed without a choice`);
        else reportLog.error(`connect.${kind}`, errorMessage(e));
        if (closer) {
          try {
            await closer();
          } catch {
            // ignore
          }
        }
        if (e instanceof BridgeUnavailableError) {
          setBridgeDetected(null);
          setBridgeNeedsSetup(true);
          setBridgeDevices([]);
        } else {
          // Every failure, and a picker closed without a choice, becomes platform- and
          // transport-specific guidance in the Connect panel (see lib/connectGuidance.ts).
          setConnectFailure({
            transport: kind,
            reason: isUserCancel(e)
              ? "picker-dismissed"
              : classifyConnectError(e, linkOpened, host.os),
            detail: isUserCancel(e) ? "" : errorMessage(e),
            ...(kind === "webbluetooth" ? { bleScan } : {}),
          });
          // On a Mac the guidance leads to the Bridge, so find out whether it is running.
          if (isMacOs && (kind === "webserial" || kind === "webbluetooth")) {
            void probeLocalBridge({ connectTimeoutMs: 450, openTimeoutMs: 1200 })
              .then((res) => {
                setBridgeDetected({
                  version: res.version,
                  deviceCount: res.devices.length,
                });
                setBridgeNeedsSetup(false);
              })
              .catch(() => {
                setBridgeDetected(null);
              });
          }
        }
      } finally {
        setConnecting(null);
      }
    },
    [commitSession, connecting, host.os, isMacOs, pushLog, toast],
  );

  const disconnect = useCallback(async () => {
    const s = sessionRef.current;
    if (!s) return;
    if (fotaLockRef.current) {
      toast({
        tone: "warning",
        title: "Firmware update in progress",
        body: "Disconnecting now would interrupt the update. Cancel it first.",
      });
      return;
    }
    manualDisconnect.current = true;
    commitSession(null);
    setPending({});
    setQcOpen(false);
    try {
      if (s.chipset === "huilian") await s.hl.close();
      else if (s.chipset === "hr") await s.hr.close();
      else if (s.chipset === "bluetrum") await s.bt.close();
      else await s.race.close();
    } catch {
      // ignore
    }
  }, [commitSession, toast]);

  const setSettings = useCallback(
    (settings: YfySettings) => {
      const s = sessionRef.current;
      if (!s || s.chipset !== "yfy") return;
      commitSession({ ...s, settings });
    },
    [commitSession],
  );

  const patchHlSettings = useCallback(
    (patch: Partial<HuilianSettings>) => {
      const s = sessionRef.current;
      if (!s || s.chipset !== "huilian") return;
      commitSession({ ...s, settings: { ...s.settings, ...patch } });
    },
    [commitSession],
  );

  const patchHrSettings = useCallback(
    (patch: Partial<HrSettings>) => {
      const s = sessionRef.current;
      if (!s || s.chipset !== "hr") return;
      commitSession({ ...s, settings: { ...s.settings, ...patch } });
    },
    [commitSession],
  );

  const patchBluetrumSettings = useCallback(
    (patch: Partial<BluetrumSettings>) => {
      const s = sessionRef.current;
      if (!s || s.chipset !== "bluetrum") return;
      commitSession({ ...s, settings: { ...s.settings, ...patch } });
    },
    [commitSession],
  );

  const patchInfo = useCallback(
    (patch: Partial<DeviceInfo>) => {
      const s = sessionRef.current;
      if (!s || s.chipset !== "yfy") return;
      commitSession({ ...s, info: { ...s.info, ...patch } });
    },
    [commitSession],
  );

  const patchHlInfo = useCallback(
    (patch: Partial<HuilianDeviceInfo>) => {
      const s = sessionRef.current;
      if (!s || s.chipset !== "huilian") return;
      commitSession({ ...s, info: { ...s.info, ...patch } });
    },
    [commitSession],
  );

  const patchHrInfo = useCallback(
    (patch: Partial<HrDeviceInfo>) => {
      const s = sessionRef.current;
      if (!s || s.chipset !== "hr") return;
      commitSession({ ...s, info: { ...s.info, ...patch } });
    },
    [commitSession],
  );

  const patchBluetrumInfo = useCallback(
    (patch: Partial<BluetrumDeviceInfo>) => {
      const s = sessionRef.current;
      if (!s || s.chipset !== "bluetrum") return;
      commitSession({ ...s, info: { ...s.info, ...patch } });
    },
    [commitSession],
  );

  const act = useCallback(
    async <T,>(
      key: string,
      fn: (s: Session) => Promise<T>,
      opts: ActOptions<T> = {},
    ): Promise<T | undefined> => {
      const s = sessionRef.current;
      if (!s) {
        toast({ tone: "info", title: "Connect your earbuds first" });
        return undefined;
      }
      if (fotaLockRef.current) {
        toast({
          tone: "info",
          title: "Firmware update in progress",
          body: "Finish or cancel the update before changing other settings.",
        });
        return undefined;
      }
      setPending((p) => ({ ...p, [key]: true }));
      try {
        const result = await fn(s);
        const msg =
          typeof opts.success === "function"
            ? opts.success(result)
            : opts.success;
        if (msg && !opts.quiet) toast({ tone: "success", title: msg });
        return result;
      } catch (e) {
        toast({
          tone: "error",
          title: opts.errorTitle ?? "Write failed",
          body: errorMessage(e),
        });
        return undefined;
      } finally {
        setPending((p) => {
          const n = { ...p };
          delete n[key];
          return n;
        });
      }
    },
    [toast],
  );

  const liveYfy = session?.chipset === "yfy" ? session.yfy : null;
  useEffect(() => liveYfy?.onBattery((snapshot) => {
    const s = sessionRef.current;
    if (s?.chipset === "yfy" && s.yfy === liveYfy) patchInfo(snapshot);
  }), [liveYfy, patchInfo]);

  useEffect(() => liveYfy?.onStatus((patch) => {
    const s = sessionRef.current;
    if (s?.chipset === "yfy" && s.yfy === liveYfy) {
      setSettings({ ...s.settings, ...patch });
    }
  }), [liveYfy, setSettings]);

  const refreshBattery = useCallback(async () => {
    const previous = sessionRef.current;
    if (previous?.chipset === "yfy") {
      const result = await act("battery", () => previous.yfy.readBatterySnapshot(),
        { errorTitle: "Battery read failed" });
      const current = sessionRef.current;
      if (result && current?.chipset === "yfy" && current.yfy === previous.yfy &&
          (current.info.batteryUpdatedAt === previous.info.batteryUpdatedAt ||
           result.batteryUpdatedAt >= current.info.batteryUpdatedAt)) patchInfo(result);
      return;
    }
    if (previous?.chipset === "hr") {
      const result = await act(
        "battery",
        (s) => {
          if (s.chipset !== "hr") throw new Error("Device changed during refresh.");
          return s.hr.refreshBattery();
        },
        { errorTitle: "Battery read failed" },
      );
      if (result && previous.id === sessionRef.current?.id) {
        patchHrInfo({
          batteryLeft: result.left,
          batteryRight: result.right,
          batteryCase: result.case,
          batteryCharging: result.charging,
          leftConnected: result.left !== null,
          rightConnected: result.right !== null,
        });
      }
      return;
    }
    if (previous?.chipset === "huilian") {
      const snap = await act(
        "battery",
        async (s) => {
          if (s.chipset !== "huilian") {
            throw new Error("Device changed during refresh.");
          }
          const r = await s.hl.sendHex("C009", 1500);
          return decodeHuilianBatteryPayload(r.length >= 6 ? r.subarray(3, 6) : null);
        },
        { errorTitle: "Battery read failed" },
      );
      if (snap && previous.id === sessionRef.current?.id) {
        patchHlInfo(snap);
      }
      return;
    }
  }, [act, patchHlInfo, patchHrInfo, patchInfo]);

  useEffect(() => {
    return () => {
      if (logFrame.current !== null) cancelAnimationFrame(logFrame.current);
    };
  }, []);

  // URL-based demo trigger for QA & recording: ?demo=tb | ?demo=huilian | ?demo=hr | ?demo=1.
  useEffect(() => {
    if (autoDemoStarted.current) return;
    const profile = parseDemoQuery(window.location.search);
    if (!profile) return;
    autoDemoStarted.current = true;
    void connect("demo", { profile });
  }, [connect]);

  // Dev-only test hook (stripped from production builds): window.__studio.demo("865.8").
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const w = window as unknown as { __studio?: unknown };
    w.__studio = {
      demo: (profile?: DemoProfile) => connect("demo", { profile }),
      disconnect,
    };
    return () => {
      delete w.__studio;
    };
  }, [connect, disconnect]);

  // Closing or reloading mid-update leaves the buds in FOTA mode — ask first.
  useEffect(() => {
    if (!fotaLock) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [fotaLock]);

  // On macOS, detect an already-running local AirReps Bridge once on mount & window focus
  // so clicking the primary Connect button routes straight through Bridge instead of hitting
  // Web Serial's IOBluetooth port-open error.
  useEffect(() => {
    if (!isMacOs || session) return;
    let cancelled = false;
    let inFlight = false;
    const probe = async () => {
      if (inFlight || cancelled) return;
      inFlight = true;
      try {
        const res = await probeLocalBridge({
          connectTimeoutMs: 450,
          openTimeoutMs: 1200,
        });
        if (!cancelled) {
          setBridgeDetected({
            version: res.version,
            deviceCount: res.devices.length,
          });
          setBridgeNeedsSetup(false);
        }
      } catch {
        if (!cancelled) setBridgeDetected(null);
      } finally {
        inFlight = false;
      }
    };
    void probe();
    const onFocus = () => {
      void probe();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onFocus);
    };
  }, [isMacOs, session]);

  // Brave ships with Web Bluetooth disabled; ask the browser up front so the Connect
  // panel can say so before the first click instead of after a failed one.
  useEffect(() => {
    if (!host.brave) return;
    let cancelled = false;
    void probeBluetoothAvailability().then((availability) => {
      if (!cancelled) setBleAvailability(availability);
    });
    return () => {
      cancelled = true;
    };
  }, [host.brave]);

  const value = useMemo<SessionContextValue>(
    () => ({
      support,
      bleSupport,
      host,
      bleAvailability,
      isMacOs,
      connectFailure,
      bridgeDetected,
      bridgeNeedsSetup,
      bridgeDevices,
      session,
      connecting,
      connectError,
      connect,
      disconnect,
      setSettings,
      patchHlSettings,
      patchHrSettings,
      patchBluetrumSettings,
      patchInfo,
      patchHlInfo,
      patchHrInfo,
      patchBluetrumInfo,
      refreshBattery,
      pending,
      act,
      logs,
      clearLogs,
      toasts,
      toast,
      dismissToast,
      tab,
      setTab,
      modelsOpen,
      setModelsOpen,
      qcOpen,
      setQcOpen,
      lastChipset,
      fotaLock,
      setFotaLock,
      isFotaLocked,
    }),
    [
      support,
      bleSupport,
      host,
      bleAvailability,
      isMacOs,
      connectFailure,
      bridgeDetected,
      bridgeNeedsSetup,
      bridgeDevices,
      session,
      connecting,
      connectError,
      connect,
      disconnect,
      setSettings,
      patchHlSettings,
      patchHrSettings,
      patchBluetrumSettings,
      patchInfo,
      patchHlInfo,
      patchHrInfo,
      patchBluetrumInfo,
      refreshBattery,
      pending,
      act,
      logs,
      clearLogs,
      toasts,
      toast,
      dismissToast,
      tab,
      setTab,
      modelsOpen,
      qcOpen,
      lastChipset,
      fotaLock,
      setFotaLock,
      isFotaLocked,
    ],
  );

  return (
    <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
  );
}

export function useSession(): SessionContextValue {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession must be used inside <SessionProvider>");
  return ctx;
}

export { errorMessage };
