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
import type { PacketLogEntry, RaceClient } from "./lib/race";
import type { DemoFirmwareProfile } from "./lib/demo/airoha";
import { StudioError, reasonOf } from "./lib/say";
import { keepScreenAwake } from "./lib/wakeLock";
import type { YfyDevice, DeviceInfo, YfySettings } from "./lib/yfy";
import {
  decodeHuilianBatteryPayload,
  type HuilianClient,
  type HuilianDeviceInfo,
  type HuilianSettings,
} from "./lib/huilian";
import type { HrClient, HrDeviceInfo, HrSettings } from "./lib/hr";
import type { BluetrumClient, BluetrumDeviceInfo, BluetrumSettings } from "./lib/bluetrum";
import type { PeqController } from "./lib/peq";
import { isIosNavigator } from "./lib/connectGuidance";
import { focusConnect } from "./connect/focusConnect";
import type { RestartNote } from "./connect/restart";
import { useConnection } from "./connect/useConnection";
import { MAIN_TAB_IDS, TAB_IDS, useNavigation, type TabId } from "./navigation";
import { useI18n } from "./i18n";
import { isNodTestBuild } from "./lib/nodCorrection";
import { hasUpdateRecords } from "./lib/updateRecords";
import { reportLog } from "./report/sessionLog";

export { MAIN_TAB_IDS, TAB_IDS, type TabId };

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
 * `?demo=865.10-ultra`, `?demo=705.59-ultra`, `?demo=705.59-t8` (corrects nods),
 * `?demo=505` (AB1562), or bare `?demo`.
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
  if (v === "705.59-t8") return "705.59-t8";
  if (v === "505" || v === "505.190") return "505.190";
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
  /** One button, for a message that leaves something to do. */
  action?: { label: string; run(): void };
}

export interface ActOptions<T> {
  success?: string | ((result: T) => string | null);
  errorTitle?: string;
  quiet?: boolean;
  /** Shows what failed in the words of the log. For the lab, where those say more. */
  raw?: boolean;
}

export interface BatteryReading {
  left: number | null;
  right: number | null;
  case: number | null;
  agent: number | null;
  partner: number | null;
}

export type { ConnectFailure } from "./connect/useConnection";

/** Connecting, what went wrong, and getting back: see `connect/useConnection.ts`. */
type Connection = ReturnType<typeof useConnection>;

interface SessionContextValue extends Connection {
  session: Session | null;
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
  /** Page inside the current section (`?section=`), or null for its first page. */
  section: string | null;
  /** Opens a section, or a page inside it, at its top. Refused while firmware is written. */
  setTab(tab: TabId, section?: string | null): void;
  /** Back from a page inside a section. */
  goUp(): void;
  modelsOpen: boolean;
  setModelsOpen(open: boolean): void;
  /** True while a firmware update is writing / staged / committing: tabs, writes and disconnect are locked. */
  fotaLock: boolean;
  setFotaLock(locked: boolean): void;
  /**
   * The firmware lock as it is right now, not as of the last render. For an action that
   * sends many requests: `act` checks the lock once, when the action starts.
   */
  isFotaLocked(): boolean;
  /**
   * Set just before an update restarts the earbuds, so the lost link is shown as a restart
   * and not as a fault. Cleared by the next connection, or with `null`.
   */
  restarting: RestartNote | null;
  expectRestart(note: Omit<RestartNote, "since"> | null): void;
}

const SessionContext = createContext<SessionContextValue | null>(null);

const LOG_CAP = 500;
const TOAST_CAP = 4;

/** The oldest toast makes way, but one that offers a button stays as long as another can go. */
function makeRoom(toasts: Toast[]): Toast[] {
  if (toasts.length < TOAST_CAP) return toasts;
  const oldest = Math.max(toasts.findIndex((t) => !t.action), 0);
  return toasts.filter((_, i) => i !== oldest);
}

function errorMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  return String(e);
}

// iPadOS in desktop mode reports MacIntel, but cannot run the macOS Bridge.
export function isIosHost(): boolean {
  return isIosNavigator();
}

/** Narrow a session to TigerBuilder / Airoha YFY, or throw a friendly error. */
export function asYfy(s: Session): YfySession {
  if (s.chipset !== "yfy") {
    throw new StudioError("connect2.errOtherFamily", { family: "TigerBuilder" });
  }
  return s;
}

/** Narrow a session to Huilian StarFun, or throw a friendly error. */
export function asHl(s: Session): HuilianSession {
  if (s.chipset !== "huilian") {
    throw new StudioError("connect2.errOtherFamily", { family: "Huilian" });
  }
  return s;
}

/** Narrow a session to HR BullSuper, or throw a friendly error. */
export function asHr(s: Session): HrSession {
  if (s.chipset !== "hr") {
    throw new StudioError("connect2.errOtherFamily", { family: "HR" });
  }
  return s;
}

/** Narrow a session to Bluetrum SPP, or throw a friendly error. */
export function asBluetrum(s: Session): BluetrumSession {
  if (s.chipset !== "bluetrum") {
    throw new StudioError("connect2.errOtherFamily", { family: "Bluetrum" });
  }
  return s;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  // Messages are shown in the language of that moment without rebuilding every callback.
  const tRef = useRef(t);
  tRef.current = t;
  const [session, setSession] = useState<Session | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const [pending, setPending] = useState<Record<string, boolean>>({});
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const logBuffer = useRef<LogEntry[]>([]);
  const logFrame = useRef<number | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastSeq = useRef(0);
  const lastToast = useRef({ text: "", at: 0 });
  const autoDemoStarted = useRef(false);
  const [modelsOpen, setModelsOpen] = useState(false);
  const [fotaLock, setFotaLockState] = useState(false);
  const fotaLockRef = useRef(false);
  const fotaUnlockedAt = useRef<number | null>(null);
  const setFotaLock = useCallback((locked: boolean) => {
    if (fotaLockRef.current && !locked) fotaUnlockedAt.current = Date.now();
    fotaLockRef.current = locked;
    setFotaLockState(locked);
  }, []);
  const isFotaLocked = useCallback(() => fotaLockRef.current, []);
  const [restarting, setRestarting] = useState<RestartNote | null>(null);
  const restartingRef = useRef<RestartNote | null>(null);
  const expectRestart = useCallback((note: Omit<RestartNote, "since"> | null) => {
    restartingRef.current = note && { ...note, since: Date.now() };
    setRestarting(restartingRef.current);
  }, []);
  const commitSession = useCallback((next: Session | null) => {
    sessionRef.current = next;
    setSession(next);
  }, []);

  const sessionId = session?.id;
  useEffect(() => {
    const connected = sessionRef.current;
    if (!connected || !hasUpdateRecords()) return;
    // Without it, what an update reset is settled when the page that offers it opens.
    void import("./lib/afterUpdate").then((m) => m.lookAfterUpdate(connected)).catch(() => {});
  }, [sessionId]);

  // One test build forgets in the case how it corrects nods. Nobody else loads this.
  const correctsNods = session?.chipset === "yfy" && isNodTestBuild(session.info.firmwareVersion);
  useEffect(() => {
    const connected = sessionRef.current;
    if (!correctsNods || connected?.chipset !== "yfy") return;
    void import("./device/lab/nodStore").then((m) => m.restoreNod(connected, isFotaLocked)).catch(() => {});
  }, [sessionId, correctsNods, isFotaLocked]);

  const dismissToast = useCallback((id: number) => {
    setToasts((ts) => ts.filter((t) => t.id !== id));
  }, []);

  const toast = useCallback(
    (t: Omit<Toast, "id">) => {
      const text = [t.title, t.body].filter(Boolean).join(": ");
      const now = Date.now();
      // Several requests that fail together say the same thing once.
      if (text === lastToast.current.text && now - lastToast.current.at < 1000) return;
      lastToast.current = { text, at: now };
      const id = ++toastSeq.current;
      if (t.tone === "error") reportLog.error("toast", text);
      else if (t.tone === "warning") reportLog.event("toast.warning", text);
      setToasts((ts) => [...makeRoom(ts), { ...t, id }]);
      const ttl = t.action ? 12_000 : t.tone === "error" || t.tone === "warning" ? 7000 : 3600;
      window.setTimeout(() => dismissToast(id), ttl);
    },
    [dismissToast],
  );

  // Leaving the Firmware section mid-update would hide the progress, so it is refused.
  const { place, go: setTab, up: goUp, guardLeaving } = useNavigation({
    isLocked: isFotaLocked,
    isConnected: () => sessionRef.current !== null && sessionRef.current.kind !== "demo",
    onLeaveWarning: () =>
      toast({ tone: "warning", title: tRef.current("nav.leaveTitle"), body: tRef.current("nav.leaveBody") }),
  });
  const { tab, section } = place;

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

  const clearPending = useCallback(() => setPending({}), []);
  const connection = useConnection({
    sessionRef,
    commitSession,
    tRef,
    toast,
    pushLog,
    clearPending,
    tab,
    setTab,
    guardLeaving,
    isFotaLocked,
    fotaUnlockedAt,
    restartingRef,
    expectRestart,
  });
  const { connect } = connection;

  const disconnect = useCallback(async () => {
    const s = sessionRef.current;
    if (!s) return;
    if (fotaLockRef.current) {
      toast({
        tone: "warning",
        title: tRef.current("session.updateRunning"),
        body: tRef.current("connect2.disconnectLocked"),
      });
      return;
    }
    if (s.kind !== "demo") reportLog.event("disconnect", "by user");
    commitSession(null);
    clearPending();
    focusConnect();
    try {
      if (s.chipset === "huilian") await s.hl.close();
      else if (s.chipset === "hr") await s.hr.close();
      else if (s.chipset === "bluetrum") await s.bt.close();
      else await s.race.close();
    } catch {
      // ignore
    }
  }, [clearPending, commitSession, toast]);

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
        toast({ tone: "info", title: tRef.current("session.connectFirst") });
        return undefined;
      }
      if (fotaLockRef.current) {
        toast({
          tone: "info",
          title: tRef.current("session.updateRunning"),
          body: tRef.current("session.updateRunningBody"),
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
        // The link dropped under it. That is said once, not once for every request.
        if (sessionRef.current?.id !== s.id) return undefined;
        const body = opts.raw ? errorMessage(e) : reasonOf(tRef.current, e);
        if (body !== errorMessage(e)) reportLog.error(key, errorMessage(e));
        toast({ tone: "error", title: opts.errorTitle ?? tRef.current("session.writeFailed"), body });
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
        { errorTitle: tRef.current("connect2.errBattery") });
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
        { errorTitle: tRef.current("connect2.errBattery") },
      );
      if (result && previous.id === sessionRef.current?.id) {
        patchHrInfo({
          batteryLeft: result.left,
          batteryRight: result.right,
          batteryCase: result.case,
          batteryCharging: result.charging,
          batteryUpdatedAt: Date.now(),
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
        { errorTitle: tRef.current("connect2.errBattery") },
      );
      if (snap && previous.id === sessionRef.current?.id) {
        patchHlInfo({ ...snap, batteryUpdatedAt: Date.now() });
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
  useEffect(() => (fotaLock ? keepScreenAwake() : undefined), [fotaLock]);

  const value = useMemo<SessionContextValue>(
    () => ({
      ...connection,
      session,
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
      section,
      setTab,
      goUp,
      modelsOpen,
      setModelsOpen,
      fotaLock,
      setFotaLock,
      isFotaLocked,
      restarting,
      expectRestart,
    }),
    [
      connection,
      session,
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
      section,
      setTab,
      goUp,
      modelsOpen,
      fotaLock,
      setFotaLock,
      isFotaLocked,
      restarting,
      expectRestart,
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
