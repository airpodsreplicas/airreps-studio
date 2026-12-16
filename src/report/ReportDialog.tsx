import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  AppWindow,
  AudioLines,
  BluetoothSearching,
  Check,
  ChevronDown,
  CircleCheck,
  CircleHelp,
  Copy,
  Download,
  HardDriveDownload,
  ImagePlus,
  LifeBuoy,
  ShieldCheck,
  SlidersHorizontal,
  TriangleAlert,
  X,
} from "lucide-react";
import { Button, ProgressBar, type IconType } from "../components/ui";
import { useI18n, type MessageKey } from "../i18n";
import { dumpFlashRegion, getDumpPresetsForDevice } from "../lib/dumper";
import { YFY_NVKEY } from "../lib/yfy";
import { identityCheckFor } from "../identityCheckStore";
import { hrRaceProbeFor } from "../hrRaceProbeStore";
import { maxLayoutFor } from "../maxLayoutStore";
import { useSession, type Session } from "../session";
import { copyText, cx, formatBytes } from "../util";
import { APP_COMMIT, APP_VERSION, REPORT_ENDPOINT, TURNSTILE_SITE_KEY } from "./config";
import {
  collectDiagnostics,
  sessionIdentifiers,
  type CollectedDiagnostics,
} from "./diagnostics";
import { prepareScreenshot } from "./image";
import "./report.css";
import {
  REPORT_CATEGORIES,
  REPORT_LIMITS,
  REPORT_RETENTION_DAYS,
  type ReportCategory,
  type ReportDiagnostics,
  type ReportPayload,
} from "./schema";
import { installGlobalErrorCapture, reportLog } from "./sessionLog";
import { closeReport, openReport, useReportUi, type ReportOpenRequest } from "./store";
import {
  buildReportPayload,
  fallbackFileName,
  serializeReportForFallback,
  submitReport,
  type ReportAttachment,
  type SubmitFailureReason,
} from "./submit";
import { useTurnstile } from "./turnstile";

const CATEGORY_UI: Record<
  ReportCategory,
  { icon: IconType; title: MessageKey; hint: MessageKey; placeholder: MessageKey }
> = {
  connect: {
    icon: BluetoothSearching,
    title: "report.cat.connect",
    hint: "report.cat.connectHint",
    placeholder: "report.descPlaceholder.connect",
  },
  firmware: {
    icon: HardDriveDownload,
    title: "report.cat.firmware",
    hint: "report.cat.firmwareHint",
    placeholder: "report.descPlaceholder.firmware",
  },
  settings: {
    icon: SlidersHorizontal,
    title: "report.cat.settings",
    hint: "report.cat.settingsHint",
    placeholder: "report.descPlaceholder.settings",
  },
  sound: {
    icon: AudioLines,
    title: "report.cat.sound",
    hint: "report.cat.soundHint",
    placeholder: "report.descPlaceholder.sound",
  },
  app: {
    icon: AppWindow,
    title: "report.cat.app",
    hint: "report.cat.appHint",
    placeholder: "report.descPlaceholder.app",
  },
  other: {
    icon: CircleHelp,
    title: "report.cat.other",
    hint: "report.cat.otherHint",
    placeholder: "report.descPlaceholder.other",
  },
};

const FAILURE_KEYS: Record<SubmitFailureReason, MessageKey> = {
  offline: "report.failed.offline",
  network: "report.failed.network",
  "rate-limited": "report.failed.rateLimited",
  "too-large": "report.failed.tooLarge",
  rejected: "report.failed.rejected",
  server: "report.failed.server",
};

const FAMILY_KEYS = {
  yfy: "chipset.tbFull",
  huilian: "chipset.hlFull",
  hr: "chipset.hrFull",
  bluetrum: "chipset.btFull",
} as const satisfies Record<string, MessageKey>;

const DRAFT_KEY = "airreps.reportDraft";

interface Draft {
  category: ReportCategory | null;
  description: string;
  contact: string;
}

function loadDraft(): Draft {
  const empty: Draft = { category: null, description: "", contact: "" };
  try {
    const raw = window.sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return empty;
    const v = JSON.parse(raw) as Partial<Draft>;
    return {
      category: (REPORT_CATEGORIES as readonly unknown[]).includes(v.category)
        ? (v.category as ReportCategory)
        : null,
      description: typeof v.description === "string" ? v.description.slice(0, REPORT_LIMITS.descriptionMax) : "",
      contact: typeof v.contact === "string" ? v.contact.slice(0, REPORT_LIMITS.contactMax) : "",
    };
  } catch {
    return empty;
  }
}

function saveDraft(draft: Draft | null): void {
  try {
    if (draft) window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    else window.sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    // storage blocked: the draft still lives in memory while the tab is open
  }
}

/** Boot-region dump offered for connected Airoha earbuds: bootloader + partition table only. */
function bootDumpPreset(session: Session | null) {
  if (!session || session.chipset !== "yfy") return null;
  const hint = [
    session.info.sdkVersion ?? "",
    session.info.fotaModule ?? "",
    session.info.fotaCompany ?? "",
    ...session.info.buildInfo,
  ].join(" ");
  return (
    getDumpPresetsForDevice(hint, session.info.firmwareVersion).find(
      (p) => p.id === "bootloader",
    ) ?? null
  );
}

function hexRange(start: number, length: number): string {
  const h = (n: number) => `0x${n.toString(16).toUpperCase().padStart(6, "0")}`;
  return `${h(start)}-${h(start + length)}`;
}

/** Records session identifiers and uncaught errors for later reports. Renders nothing. */
function ReportRecorder() {
  const { session } = useSession();
  useEffect(() => installGlobalErrorCapture(), []);
  useEffect(() => {
    reportLog.noteIdentifiers(sessionIdentifiers(session));
  }, [session]);
  return null;
}

/** Header entry point: one click from anywhere, connected or not. */
export function ReportHeaderButton() {
  const { t } = useI18n();
  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm -ml-1.5 !px-2 sm:ml-0 lg:!px-[11px]"
      aria-haspopup="dialog"
      aria-label={t("report.open")}
      title={t("report.open")}
      onClick={() => openReport({ source: "header" })}
    >
      <LifeBuoy size={15} />
      <span className="hidden lg:inline">{t("report.open")}</span>
    </button>
  );
}

/** Footer entry point. */
export function ReportFooterLink() {
  const { t } = useI18n();
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      onClick={() => openReport({ source: "footer" })}
      className="inline-flex cursor-pointer items-center gap-1.5 text-ink-2 hover:text-ink"
    >
      <LifeBuoy size={12} /> {t("report.open")}
    </button>
  );
}

/** Contextual entry point shown next to an error. Carries the error text into the report. */
export function ReportThisButton({
  source,
  category,
  message,
  variant = "button",
  className,
  onOpen,
}: ReportOpenRequest & {
  variant?: "button" | "link";
  className?: string;
  onOpen?: () => void;
}) {
  const { t } = useI18n();
  const open = () => {
    openReport({ source, category, message });
    onOpen?.();
  };
  if (variant === "link") {
    return (
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={open}
        className={cx(
          "inline-flex cursor-pointer items-center gap-1.5 text-[12.5px] font-medium text-ink-2 underline decoration-white/25 underline-offset-[3px] hover:text-ink",
          className,
        )}
      >
        <LifeBuoy size={12} /> {t("report.reportThis")}
      </button>
    );
  }
  return (
    <Button size="sm" variant="secondary" icon={LifeBuoy} aria-haspopup="dialog" onClick={open} className={className}>
      {t("report.reportThis")}
    </Button>
  );
}

function readEnvironment() {
  const nav = navigator as Navigator & { serial?: unknown; bluetooth?: unknown };
  return {
    userAgent: nav.userAgent ?? "",
    language: nav.language ?? "",
    viewport: {
      width: window.innerWidth,
      height: window.innerHeight,
      dpr: window.devicePixelRatio || 1,
    },
    touch: (nav.maxTouchPoints ?? 0) > 0,
    online: nav.onLine !== false,
    secureContext: window.isSecureContext === true,
    webSerial: "serial" in nav,
    webBluetooth: "bluetooth" in nav,
  };
}

function decodeFirmwareString(raw: Uint8Array | null): string | null {
  if (!raw || raw.length === 0) return null;
  let out = "";
  for (const b of raw) if (b >= 0x20 && b <= 0x7e) out += String.fromCharCode(b);
  return out.trim() || null;
}

function Summary({ diagnostics }: { diagnostics: ReportDiagnostics }) {
  const { t } = useI18n();
  const { app, platform, connection, device, identityCheck, maxLayout, settings, log, errors } =
    diagnostics;
  const rows: Array<[string, string]> = [
    [t("report.row.app"), app.commit ? `${app.version} (${app.commit})` : app.version],
    [t("report.row.browser"), `${platform.browser}, ${platform.os}`],
  ];
  if (!device) {
    rows.push([
      t("report.row.device"),
      connection.lastFamily
        ? t("report.value.notConnectedAfter", { family: t(FAMILY_KEYS[connection.lastFamily]) })
        : t("report.value.notConnected"),
    ]);
    if (connection.lastError) {
      rows.push([
        t("report.row.connection"),
        t("report.value.lastError", {
          message: connection.lastError.split("\n")[0].slice(0, 140),
        }),
      ]);
    }
  } else {
    rows.push([
      t("report.row.device"),
      [device.model, t(FAMILY_KEYS[device.family])].filter(Boolean).join(", "),
    ]);
    rows.push([
      t("report.row.connection"),
      connection.demo ? t("report.value.demo") : (connection.transportName ?? "-"),
    ]);
    const fw = device.firmware;
    const firmware = [
      fw.primary ?? fw.reported,
      fw.partner ? t("report.value.partner", { version: fw.partner }) : null,
    ].filter(Boolean);
    if (firmware.length) rows.push([t("report.row.firmware"), firmware.join(", ")]);
    const pct = (v: number | boolean | null | undefined) =>
      typeof v === "number" ? `${v}%` : "-";
    const b = device.battery;
    rows.push([
      t("report.row.battery"),
      `${t("common.left")} ${pct(b.left)}, ${t("common.right")} ${pct(b.right)}, ${t("common.case")} ${pct(b.case)}`,
    ]);
    if (settings) {
      rows.push([
        t("report.row.settings"),
        t("report.value.settingsIncluded", { count: Object.keys(settings).length }),
      ]);
    }
  }
  if (identityCheck) {
    rows.push([t("report.row.identityCheck"), t("report.value.identityCheck")]);
  }
  if (maxLayout) {
    rows.push([
      t("report.row.maxLayout"),
      t(maxLayout.ok ? "report.value.maxLayoutOk" : "report.value.maxLayoutFailed"),
    ]);
  }
  rows.push([
    t("report.row.activity"),
    log.length === 0 && errors.length === 0
      ? t("report.value.activityEmpty")
      : t("report.value.activity", { lines: log.length, errors: errors.length }),
  ]);
  return (
    <dl className="kv">
      {rows.map(([label, value]) => (
        <div key={label} className="contents">
          <dt>{label}</dt>
          <dd className="!font-sans">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function ReportDialogPanel({
  request,
  nonce,
}: {
  request: ReportOpenRequest | null;
  nonce: number;
}) {
  const { t, locale } = useI18n();
  const { session, connecting, connectError, lastChipset, bridgeDetected, fotaLock, tab, toast } =
    useSession();
  const titleId = useId();
  const descId = useId();
  const descHintId = useId();
  const contactId = useId();
  const contactHintId = useId();
  const previewId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  /** Bumped whenever the screenshot choice changes, so a slower earlier pick cannot overwrite it. */
  const shotPickRef = useRef(0);

  const [draft, setDraft] = useState<Draft>(() => {
    const saved = loadDraft();
    return request?.category ? { ...saved, category: request.category } : saved;
  });
  const [honeypot, setHoneypot] = useState("");
  const [screenshot, setScreenshot] = useState<{ blob: Blob; url: string } | null>(null);
  const [screenshotOn, setScreenshotOn] = useState(false);
  const [screenshotError, setScreenshotError] = useState(false);
  const [includeDump, setIncludeDump] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [phase, setPhase] = useState<"form" | "sending" | "sent">("form");
  const [progress, setProgress] = useState<{ step: "dump" | "upload"; percent: number }>({
    step: "upload",
    percent: 0,
  });
  const [failure, setFailure] = useState<{ reason: SubmitFailureReason; payload: ReportPayload } | null>(null);
  const [sent, setSent] = useState<{
    id: string;
    category: ReportCategory;
    dumpError: string | null;
  } | null>(null);
  const copyIdRef = useRef<HTMLButtonElement>(null);
  const [copied, setCopied] = useState<"id" | "report" | "preview" | null>(null);
  const [partnerFirmware, setPartnerFirmware] = useState<string | null | undefined>(undefined);

  const turnstile = useTurnstile(TURNSTILE_SITE_KEY, phase !== "sent", locale);
  const dumpPreset = bootDumpPreset(session);
  const dumpAllowed = dumpPreset !== null && !fotaLock;

  // One diagnostics snapshot per opening, so the preview is exactly what gets sent.
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const liveRef = useRef({ connecting, connectError, lastChipset, bridgeDetected, fotaLock, tab });
  liveRef.current = { connecting, connectError, lastChipset, bridgeDetected, fotaLock, tab };
  const snapshot = useCallback(
    (partner: string | null | undefined): CollectedDiagnostics =>
      collectDiagnostics({
        app: {
          version: APP_VERSION,
          commit: APP_COMMIT,
          mode: import.meta.env.MODE,
          path: `${window.location.pathname}${window.location.search}`,
          tab: liveRef.current.tab,
        },
        env: readEnvironment(),
        session: sessionRef.current,
        connecting: liveRef.current.connecting,
        connectError: liveRef.current.connectError,
        lastChipset: liveRef.current.lastChipset,
        bridgeDetected: liveRef.current.bridgeDetected,
        fotaLock: liveRef.current.fotaLock,
        partnerFirmware: partner,
        identityCheck: identityCheckFor(sessionRef.current?.id),
        hrRace: hrRaceProbeFor(sessionRef.current?.id),
        maxLayout: maxLayoutFor(sessionRef.current?.id),
        log: reportLog,
      }),
    [],
  );
  const [collected, setCollected] = useState<CollectedDiagnostics>(() => snapshot(undefined));

  // Ask the partner bud for its firmware string: one read-only NVKEY, best effort.
  useEffect(() => {
    const s = sessionRef.current;
    if (!s || s.chipset !== "yfy" || !s.info.peer || liveRef.current.fotaLock) return;
    let cancelled = false;
    s.race
      .readPeerNvkey(YFY_NVKEY.FW_VERSION, s.info.peer)
      .then((raw) => decodeFirmwareString(raw))
      .catch(() => null)
      .then((version) => {
        if (cancelled) return;
        setPartnerFirmware(version);
        setCollected(snapshot(version));
      });
    return () => {
      cancelled = true;
    };
  }, [nonce, snapshot]);

  useEffect(() => {
    saveDraft(draft.category || draft.description || draft.contact ? draft : null);
  }, [draft]);

  const dumpManifestNote = dumpPreset
    ? hexRange(dumpPreset.startAddr, dumpPreset.length)
    : "";
  const payload = useMemo(() => {
    const attachments: ReportAttachment[] = [];
    if (screenshotOn && screenshot) attachments.push({ kind: "screenshot", blob: screenshot.blob });
    const built = buildReportPayload({
      category: draft.category ?? "other",
      description: draft.description,
      contact: draft.contact,
      locale,
      context: request,
      diagnostics: collected.diagnostics,
      redactor: collected.redactor,
      attachments,
    });
    if (includeDump && dumpAllowed && dumpPreset) {
      // Read when the report is sent; listed here so the preview stays honest.
      built.attachments.push({
        kind: "bootdump",
        contentType: "application/octet-stream",
        size: dumpPreset.length,
        note: dumpManifestNote,
      });
    }
    return built;
  }, [
    collected,
    draft,
    dumpAllowed,
    dumpManifestNote,
    dumpPreset,
    includeDump,
    locale,
    request,
    screenshot,
    screenshotOn,
  ]);
  const previewText = useMemo(
    () => (previewOpen ? JSON.stringify(payload, null, 2) : ""),
    [payload, previewOpen],
  );

  const sending = phase === "sending";
  const close = useCallback(() => {
    if (phase === "sending") return;
    closeReport();
  }, [phase]);

  // Focus: remember the opener, move into the dialog, restore on close.
  useEffect(() => {
    restoreFocusRef.current = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    const first =
      panel?.querySelector<HTMLElement>("input[type=radio]:checked") ??
      panel?.querySelector<HTMLElement>("input[type=radio]");
    (draft.category ? panel?.querySelector<HTMLElement>("textarea") : first)?.focus({
      preventScroll: true,
    });
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = overflow;
      restoreFocusRef.current?.focus?.({ preventScroll: true });
    };
    // Runs once per opening: the panel is remounted for each one.
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Escape closes even if focus has drifted out of the panel.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !panelRef.current?.contains(document.activeElement)) close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  useEffect(() => {
    if (phase === "sent") copyIdRef.current?.focus({ preventScroll: true });
  }, [phase]);

  useEffect(
    () => () => {
      abortRef.current?.abort();
      shotPickRef.current++;
    },
    [],
  );
  useEffect(
    () => () => {
      if (screenshot) URL.revokeObjectURL(screenshot.url);
    },
    [screenshot],
  );

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      close();
      return;
    }
    if (e.key !== "Tab") return;
    const nodes = Array.from(
      panelRef.current?.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]):not([tabindex="-1"]), [tabindex="0"]',
      ) ?? [],
    ).filter((el) => el.offsetParent !== null);
    if (nodes.length === 0) return;
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    const active = document.activeElement;
    if (e.shiftKey && (active === first || !panelRef.current?.contains(active))) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const flash = (what: "id" | "report" | "preview") => {
    setCopied(what);
    window.setTimeout(() => setCopied((c) => (c === what ? null : c)), 1800);
  };

  const pickImage = async (file: File | undefined) => {
    if (!file) return;
    const pick = ++shotPickRef.current;
    setScreenshotError(false);
    try {
      const blob = await prepareScreenshot(file);
      // Removed, unticked or replaced while the image was being prepared: drop this one.
      if (pick !== shotPickRef.current) return;
      setScreenshot({ blob, url: URL.createObjectURL(blob) });
      setScreenshotOn(true);
    } catch {
      if (pick !== shotPickRef.current) return;
      setScreenshot(null);
      setScreenshotError(true);
    }
  };

  const clearScreenshot = () => {
    shotPickRef.current++;
    setScreenshot(null);
    setScreenshotOn(false);
  };

  const descriptionOk = draft.description.trim().length >= REPORT_LIMITS.descriptionMin;
  const categoryMissing = showErrors && !draft.category;
  const descriptionMissing = showErrors && !descriptionOk;

  const send = async () => {
    if (sending) return;
    if (!draft.category || !descriptionOk) {
      setShowErrors(true);
      const target = !draft.category
        ? panelRef.current?.querySelector<HTMLElement>("input[type=radio]")
        : panelRef.current?.querySelector<HTMLElement>("textarea");
      target?.focus();
      return;
    }
    setFailure(null);
    setPhase("sending");
    const controller = new AbortController();
    abortRef.current = controller;
    const attachments: ReportAttachment[] = [];
    if (screenshotOn && screenshot) attachments.push({ kind: "screenshot", blob: screenshot.blob });

    let dumpError: string | null = null;
    const s = sessionRef.current;
    if (includeDump && dumpPreset && s?.chipset === "yfy" && !liveRef.current.fotaLock) {
      setProgress({ step: "dump", percent: 0 });
      try {
        const bytes = await dumpFlashRegion(s.race, dumpPreset.startAddr, dumpPreset.length, {
          signal: controller.signal,
          onProgress: (p) => setProgress({ step: "dump", percent: p.percent }),
        });
        attachments.push({
          kind: "bootdump",
          blob: new Blob([bytes as BlobPart], { type: "application/octet-stream" }),
          note: dumpManifestNote,
        });
      } catch (e) {
        if (controller.signal.aborted) {
          setPhase("form");
          return;
        }
        dumpError = e instanceof Error ? e.message : String(e);
      }
      // Cancelled just as the read finished: nothing may be uploaded after a cancel.
      if (controller.signal.aborted) {
        setPhase("form");
        return;
      }
    }

    setProgress({ step: "upload", percent: 100 });
    const diagnostics: ReportDiagnostics = dumpError
      ? {
          ...collected.diagnostics,
          errors: [
            ...collected.diagnostics.errors,
            {
              ago: 0,
              source: "report.bootdump",
              message: collected.redactor.text(dumpError).slice(0, 400),
            },
          ].slice(-REPORT_LIMITS.errorsMaxEntries),
        }
      : collected.diagnostics;
    const outgoing = buildReportPayload({
      category: draft.category,
      description: draft.description,
      contact: draft.contact,
      locale,
      context: request,
      diagnostics,
      redactor: collected.redactor,
      attachments,
    });
    const result = await submitReport(outgoing, attachments, {
      endpoint: REPORT_ENDPOINT,
      turnstileToken: turnstile.takeToken(),
      honeypot,
      signal: controller.signal,
      online: navigator.onLine,
    });
    abortRef.current = null;
    if (result.ok) {
      reportLog.event("report.sent", result.id);
      saveDraft(null);
      setDraft({ category: null, description: "", contact: "" });
      setSent({ id: result.id, category: draft.category, dumpError });
      setPhase("sent");
      return;
    }
    if (controller.signal.aborted) {
      setPhase("form");
      return;
    }
    reportLog.event("report.failed", `${result.reason}${result.status ? ` ${result.status}` : ""}`);
    turnstile.refresh();
    setFailure({ reason: result.reason, payload: outgoing });
    setPhase("form");
    requestAnimationFrame(() => bodyRef.current?.scrollTo({ top: bodyRef.current.scrollHeight }));
  };

  const copyFallback = async () => {
    if (!failure) return;
    if (await copyText(serializeReportForFallback(failure.payload))) flash("report");
    else toast({ tone: "warning", title: t("common.clipboardBlocked") });
  };

  const downloadFallback = () => {
    if (!failure) return;
    const blob = new Blob([serializeReportForFallback(failure.payload)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fallbackFileName(failure.payload);
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  const startOver = () => {
    setSent(null);
    setFailure(null);
    setShowErrors(false);
    setIncludeDump(false);
    clearScreenshot();
    setPreviewOpen(false);
    setCollected(snapshot(partnerFirmware));
    setPhase("form");
  };

  const masked = payload.diagnostics.redaction.masked;

  return (
    <div className="report-overlay" role="presentation">
      <div className="report-backdrop" onClick={close} />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="report-panel"
        onKeyDown={onKeyDown}
      >
        <div className="report-head">
          <div className="min-w-0">
            <h2 id={titleId} className="text-[18px] font-semibold tracking-[-0.02em]">
              {phase === "sent" ? t("report.sentTitle") : t("report.title")}
            </h2>
            {phase !== "sent" && (
              <p className="mt-1 text-[13px] leading-snug text-ink-3">{t("report.intro")}</p>
            )}
          </div>
          <button
            type="button"
            className="icon-btn -mr-1.5 flex-none"
            onClick={close}
            disabled={sending}
            aria-label={t("common.close")}
          >
            <X size={17} />
          </button>
        </div>

        {phase === "sent" && sent ? (
          <>
            <div ref={bodyRef} className="report-body scroll-thin">
              <div className="flex items-start gap-3">
                <span className="mt-0.5 grid size-8 flex-none place-items-center rounded-full bg-ok/15 text-ok">
                  <CircleCheck size={18} />
                </span>
                <p className="text-[14px] leading-relaxed text-ink-2">{t("report.sentBody")}</p>
              </div>

              <div className="report-ticket mt-5" role="group" aria-label={t("report.idLabel")}>
                <div className="report-ticket-main">
                  <div className="text-[12.5px] text-ink-3">{t("report.idLabel")}</div>
                  <div className="mt-2 flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
                    <output className="report-ticket-id" aria-live="polite">
                      {sent.id}
                    </output>
                    <button
                      ref={copyIdRef}
                      type="button"
                      className="btn btn-primary"
                      onClick={async () => {
                        if (await copyText(sent.id)) flash("id");
                        else toast({ tone: "warning", title: t("common.clipboardBlocked") });
                      }}
                    >
                      {copied === "id" ? <Check size={16} /> : <Copy size={16} />}
                      {copied === "id" ? t("report.idCopied") : t("report.copyId")}
                    </button>
                  </div>
                </div>
                <div className="report-ticket-tear" aria-hidden />
                <div className="report-ticket-stub">
                  <span>{t(CATEGORY_UI[sent.category].title)}</span>
                  <span>{t("report.sentKept", { days: REPORT_RETENTION_DAYS })}</span>
                </div>
              </div>

              {sent.dumpError && (
                <div className="notice notice-warn mt-4 text-[13px]">
                  <TriangleAlert size={16} className="mt-0.5 flex-none" />
                  <span>{t("report.dumpFailedNote", { error: sent.dumpError.slice(0, 120) })}</span>
                </div>
              )}
              <p className="mt-4 text-[13px] leading-relaxed text-ink-3">
                {t("report.sentNoReply")}
              </p>
            </div>
            <div className="report-footer">
              <Button variant="ghost" onClick={startOver}>
                {t("report.another")}
              </Button>
              <Button variant="secondary" onClick={closeReport}>
                {t("report.done")}
              </Button>
            </div>
          </>
        ) : (
          <form
            className="flex min-h-0 flex-1 flex-col"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <div ref={bodyRef} className="report-body scroll-thin">
              <fieldset disabled={sending}>
                <legend className="report-label mb-2.5">{t("report.categoryLabel")}</legend>
                <div className="report-cats" aria-invalid={categoryMissing || undefined}>
                  {REPORT_CATEGORIES.map((id) => {
                    const ui = CATEGORY_UI[id];
                    const Icon = ui.icon;
                    return (
                      <label key={id} className="report-cat">
                        <input
                          type="radio"
                          name="report-category"
                          value={id}
                          checked={draft.category === id}
                          onChange={() => setDraft((d) => ({ ...d, category: id }))}
                        />
                        <span className="report-cat-icon">
                          <Icon size={16} />
                        </span>
                        <span className="min-w-0">
                          <span className="report-cat-title block">{t(ui.title)}</span>
                          <span className="report-cat-hint block">{t(ui.hint)}</span>
                        </span>
                      </label>
                    );
                  })}
                </div>
                {categoryMissing && (
                  <p className="mt-2 text-[12.5px] text-[#ff9194]" role="alert">
                    {t("report.needCategory")}
                  </p>
                )}
              </fieldset>

              <div className="mt-6">
                <label htmlFor={descId} className="report-label mb-2">
                  {t("report.descLabel")}
                </label>
                <textarea
                  id={descId}
                  className="input"
                  rows={4}
                  maxLength={REPORT_LIMITS.descriptionMax}
                  value={draft.description}
                  disabled={sending}
                  aria-invalid={descriptionMissing || undefined}
                  aria-describedby={descHintId}
                  placeholder={t(CATEGORY_UI[draft.category ?? "other"].placeholder)}
                  onChange={(e) => setDraft((d) => ({ ...d, description: e.target.value }))}
                />
                <p id={descHintId} className="report-hint">
                  {descriptionMissing ? (
                    <span className="text-[#ff9194]" role="alert">
                      {t("report.needDescription")}
                    </span>
                  ) : (
                    t("report.descHint")
                  )}
                </p>
              </div>

              <div className="mt-5">
                <label htmlFor={contactId} className="report-label mb-2">
                  {t("report.contactLabel")} <small>{t("report.optional")}</small>
                </label>
                <input
                  id={contactId}
                  type="text"
                  className="input"
                  maxLength={REPORT_LIMITS.contactMax}
                  value={draft.contact}
                  disabled={sending}
                  autoComplete="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  aria-describedby={contactHintId}
                  placeholder={t("report.contactPlaceholder")}
                  onChange={(e) => setDraft((d) => ({ ...d, contact: e.target.value }))}
                />
                <p id={contactHintId} className="report-hint">
                  {t("report.contactHint")}
                </p>
              </div>

              <div className="report-hp" aria-hidden="true">
                <label>
                  Website
                  <input
                    type="text"
                    name="website"
                    tabIndex={-1}
                    autoComplete="off"
                    value={honeypot}
                    onChange={(e) => setHoneypot(e.target.value)}
                  />
                </label>
              </div>

              <section className="mt-6" aria-labelledby={`${previewId}-title`}>
                <h3 id={`${previewId}-title`} className="report-label">
                  {t("report.includedTitle")}
                </h3>
                <p className="report-hint !mt-1">{t("report.includedHint")}</p>
                <div className="well mt-3 px-4 py-3.5">
                  <Summary diagnostics={payload.diagnostics} />
                  <div className="divider my-3" />
                  <p className="flex items-start gap-2 text-[12.5px] leading-snug text-ink-2">
                    <ShieldCheck size={15} className="mt-px flex-none text-teal" />
                    <span>
                      {t("report.maskedNote")}
                      {masked > 0 && <> {t("report.maskedCount", { count: masked })}</>}
                    </span>
                  </p>
                  <div className="mt-3 flex min-h-[30px] flex-wrap items-center justify-between gap-x-3 gap-y-2">
                    <button
                      type="button"
                      className="inline-flex cursor-pointer items-center gap-1.5 text-[13px] font-medium text-[#9bd6e6] hover:text-white"
                      aria-expanded={previewOpen}
                      aria-controls={previewId}
                      onClick={() => setPreviewOpen((v) => !v)}
                    >
                      <ChevronDown
                        size={15}
                        className={cx("transition-transform", previewOpen && "rotate-180")}
                      />
                      {previewOpen ? t("report.previewHide") : t("report.previewShow")}
                    </button>
                    {previewOpen && (
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={async () => {
                          if (await copyText(previewText)) flash("preview");
                        }}
                      >
                        {copied === "preview" ? <Check size={13} /> : <Copy size={13} />}
                        {copied === "preview" ? t("common.copied") : t("report.previewCopy")}
                      </button>
                    )}
                  </div>
                  {previewOpen && (
                    <pre
                      id={previewId}
                      className="report-preview scroll-thin mt-2.5"
                      tabIndex={0}
                      aria-label={t("report.previewAria")}
                    >
                      {previewText}
                    </pre>
                  )}
                </div>
              </section>

              <fieldset className="mt-6" disabled={sending}>
                <legend className="report-label mb-1">{t("report.extrasTitle")}</legend>
                <div className="report-option">
                  <input
                    id={`${previewId}-shot`}
                    type="checkbox"
                    checked={screenshotOn}
                    aria-describedby={`${previewId}-shot-hint`}
                    onChange={(e) => {
                      // Unticking also cancels a pick that is still being prepared.
                      if (!e.target.checked) shotPickRef.current++;
                      setScreenshotOn(e.target.checked);
                      if (e.target.checked && !screenshot) fileRef.current?.click();
                    }}
                  />
                  <div className="min-w-0 flex-1">
                    <label htmlFor={`${previewId}-shot`} className="cursor-pointer text-[14px] font-medium">
                      {t("report.screenshotLabel")}
                    </label>
                    <p id={`${previewId}-shot-hint`} className="mt-0.5 text-[12.5px] leading-snug text-ink-3">
                      {t("report.screenshotHint")}
                    </p>
                    <input
                      ref={fileRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/*"
                      className="sr-only"
                      tabIndex={-1}
                      aria-hidden="true"
                      onChange={(e) => {
                        void pickImage(e.target.files?.[0]);
                        e.target.value = "";
                      }}
                    />
                    {screenshotOn && (
                      <div className="mt-2.5 flex flex-wrap items-center gap-2.5">
                        {screenshot && (
                          <img
                            src={screenshot.url}
                            alt=""
                            className="h-12 w-16 flex-none rounded-lg border border-line-strong object-cover"
                          />
                        )}
                        {screenshot && (
                          <span className="text-[12.5px] text-ink-2">
                            {t("report.screenshotReady", { size: formatBytes(screenshot.blob.size) })}
                          </span>
                        )}
                        <span className="inline-flex flex-none items-center gap-1">
                          <Button size="sm" icon={ImagePlus} onClick={() => fileRef.current?.click()}>
                            {screenshot ? t("report.screenshotChange") : t("report.screenshotChoose")}
                          </Button>
                          {screenshot && (
                            <button
                              type="button"
                              className="icon-btn !size-[30px]"
                              aria-label={t("report.screenshotRemove")}
                              title={t("report.screenshotRemove")}
                              onClick={clearScreenshot}
                            >
                              <X size={14} />
                            </button>
                          )}
                        </span>
                      </div>
                    )}
                    {screenshotError && (
                      <p className="mt-2 text-[12.5px] text-[#ff9194]" role="alert">
                        {t("report.screenshotFailed")}
                      </p>
                    )}
                  </div>
                </div>
                {dumpPreset && (
                  <div className="report-option">
                    <input
                      id={`${previewId}-dump`}
                      type="checkbox"
                      checked={includeDump && dumpAllowed}
                      disabled={!dumpAllowed}
                      aria-describedby={`${previewId}-dump-hint`}
                      onChange={(e) => setIncludeDump(e.target.checked)}
                    />
                    <div className="min-w-0 flex-1">
                      <label
                        htmlFor={`${previewId}-dump`}
                        className={cx("text-[14px] font-medium", dumpAllowed ? "cursor-pointer" : "text-ink-3")}
                      >
                        {t("report.dumpLabel")}
                      </label>
                      <p id={`${previewId}-dump-hint`} className="mt-0.5 text-[12.5px] leading-snug text-ink-3">
                        {dumpAllowed
                          ? t("report.dumpHint", { size: formatBytes(dumpPreset.length) })
                          : t("report.dumpLocked")}
                      </p>
                    </div>
                  </div>
                )}
              </fieldset>

              <p className="mt-4 text-[12.5px] leading-relaxed text-ink-3">
                {t("report.privacy", { days: REPORT_RETENTION_DAYS })}
              </p>
              <div ref={turnstile.containerRef} className="mt-2 empty:hidden" />

              {failure && (
                <div className="notice notice-bad mt-4" role="alert">
                  <TriangleAlert size={17} className="mt-0.5 flex-none" />
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">{t("report.failedTitle")}</div>
                    <p className="mt-0.5 text-[13px]">
                      {t(FAILURE_KEYS[failure.reason])} {t("report.failedKept")}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button size="sm" icon={copied === "report" ? Check : Copy} onClick={() => void copyFallback()}>
                        {copied === "report" ? t("report.reportCopied") : t("report.copyReport")}
                      </Button>
                      <Button size="sm" icon={Download} onClick={downloadFallback}>
                        {t("report.downloadReport")}
                      </Button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="report-footer">
              {sending && (
                <div className="mr-auto min-w-[150px] flex-1" aria-live="polite">
                  <div className="mb-1.5 text-[12.5px] text-ink-2">
                    {progress.step === "dump"
                      ? t("report.readingDump", { percent: progress.percent })
                      : t("report.sending")}
                  </div>
                  <ProgressBar
                    percent={progress.step === "dump" ? progress.percent : 100}
                    animated
                  />
                </div>
              )}
              <Button
                variant="ghost"
                onClick={() => {
                  if (sending) abortRef.current?.abort();
                  else closeReport();
                }}
              >
                {t("common.cancel")}
              </Button>
              <Button type="submit" variant="primary" loading={sending}>
                {sending ? t("report.sending") : failure ? t("report.retry") : t("report.send")}
              </Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

/** Mount once near the app root: records context for reports and renders the dialog. */
export function ReportHost() {
  const ui = useReportUi();
  // Deep link for support replies and QA: `?report` opens the form on load.
  useEffect(() => {
    const param = new URLSearchParams(window.location.search).get("report");
    if (param === null) return;
    const category = (REPORT_CATEGORIES as readonly string[]).includes(param)
      ? (param as ReportCategory)
      : undefined;
    openReport({ source: "link", category });
  }, []);
  return (
    <>
      <ReportRecorder />
      {ui.open && <ReportDialogPanel key={ui.nonce} request={ui.request} nonce={ui.nonce} />}
    </>
  );
}
