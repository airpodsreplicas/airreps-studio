import { useChimePlayer, type ChimePlayer } from "../useChimePlayer";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
} from "react";
import {
  Bluetooth,
  Check,
  ChevronRight,
  CircleCheck,
  CloudDownload,
  Copy,
  Cpu,
  Download,
  ExternalLink,
  FileUp,
  FlaskConical,
  GitPullRequest,
  HardDriveDownload,
  Layers,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  TriangleAlert,
  Volume2,
  X,
} from "lucide-react";
import { useSession, errorMessage } from "../session";
import {
  asFotaFrame,
  checkFotaProjectMatch,
  detectFotaSideHint,
  flashSingleFota,
  flashTwsFota,
  getFlyccFotaUrls,
  isCatalogEntryCompatible,
  isDualCupProject,
  parseFotaPackage,
  isRofsOnlyFotaPackage,
  resolveDeviceChipFamily,
  type FotaPackageInfo,
  type FotaProgress,
} from "../lib/fota";
import { detectHostOs } from "../lib/connectGuidance";
import {
  assignLeftRightImages,
  deviceProjectForChipCheck,
  isBleFlashOnIos,
  isPackageChipAccepted,
  planYfyFlash,
  validateLeftRightPair,
} from "../lib/flashGates";
import { flashYfy1562TwsFota, getBullSuperOtaLookup } from "../lib/hrFota";
import {
  normalizeHuilianProductMode,
  parseHuilianUpPackage,
} from "../lib/huilianFota";
import {
  checkFlyccOfficialOta,
  downloadOtaBinary,
  sameFlyccReleaseVersion,
  type FlyccOtaCheckResult,
} from "../lib/otaClient";
import { rememberIdentity } from "../lib/identityGuard";
import { capturePreFlashSettings, savePreFlashSettings } from "../lib/postFlashSettings";
import { PostFlashRestore } from "../components/PostFlashRestore";
import { identityCheckRunning } from "../identityCheckStore";
import {
  H23_OFFICIAL_50,
  evaluateMaxLayout,
  isOfficialMaxOverrideCandidate,
  maxTesterTargetFromUrl,
  officialMaxProxyPath,
  pinnedMaxTargetFor,
  readMaxLayout,
  requiresMaxLayoutGuard,
  summarizeMaxLayout,
  verifyPinnedOfficialMaxPackage,
  type MaxLayoutCheckId,
  type MaxLayoutVerdict,
  type OfficialMaxTarget,
} from "../lib/maxLayout";
import { rememberMaxLayout } from "../maxLayoutStore";
import { openReport } from "../report/store";
import {
  COMMUNITY_FIRMWARES,
  INFO_FIRMWARE_ADVISORIES,
  SUPPORTED_MODELS,
  isWithheldFirmwareSha,
  type AirRepsModelSpec,
  type ChimePreview,
  type CommunityFirmwareEntry,
  type FirmwareAdvisory,
} from "../lib/models";
import {
  RACE_CMD,
  RACE_TYPE_INDICATION,
  buildRaceFrame,
  parseFotaVersion1562Payload,
} from "../lib/race";
import type { FirmwareVerificationResult } from "../lib/yfy";
import { Button, Card, CheckItem, ProgressBar } from "../components/ui";
import { ChipBadge, ModelIcon } from "../components/Chipset";
import {
  HuilianFotaCard,
  type HuilianCatalogPackage,
} from "../components/HuilianFotaCard";
import { HrFotaCard, type HrCatalogPackage } from "../components/HrFotaCard";
import { BluetrumFotaCard } from "../components/BluetrumFotaCard";
import { SettingsBackupCard } from "../components/SettingsBackupCard";
import { PostFlashChecklist } from "../components/PostFlashChecklist";
import { buildDemoFotaPackage } from "../demoFota";
import { describeSession } from "../deviceView";
import { useI18n, type MessageKey } from "../i18n";
import { copyText, cx, formatBytes, hex32 } from "../util";
import { ReportThisButton } from "../report/ReportDialog";

type FlashState =
  | { phase: "idle" }
  | { phase: "flashing"; progress: FotaProgress }
  | { phase: "staged"; progress: FotaProgress; commit: () => Promise<void> }
  | { phase: "committing"; progress: FotaProgress }
  | {
      phase: "done";
      progress: FotaProgress;
      /** Captured at the moment of success: the session is gone once the device reboots. */
      after: { headset: boolean; chimePackOnly: boolean; settingsSaved: boolean };
    }
  | { phase: "error"; message: string; progress: FotaProgress | null };

const STEPS: Array<{ labelKey: MessageKey; stages: FotaProgress["stage"][] }> = [
  {
    labelKey: "firmware.stepVerify",
    stages: ["preflight", "query-partition", "start-transaction"],
  },
  { labelKey: "firmware.stepErase", stages: ["erase"] },
  { labelKey: "firmware.stepWrite", stages: ["program"] },
  { labelKey: "firmware.stepIntegrity", stages: ["integrity-check"] },
  { labelKey: "firmware.stepCommit", stages: ["ready-to-commit", "committing", "complete"] },
];

function stepIndex(stage: FotaProgress["stage"]): number {
  return STEPS.findIndex((s) => s.stages.includes(stage));
}

const MIN_BATTERY = 20;

function modelOf(id: string): AirRepsModelSpec | null {
  return SUPPORTED_MODELS.find((m) => m.id === id) ?? null;
}

function modelName(id: string): string {
  return modelOf(id)?.name ?? id;
}

/** "V310.1.865.10.ULTRA (Popup + Hi-Fi Chimes)" → code + friendly subtitle. */
function splitVersion(version: string): {
  code: string;
  subtitle: string | null;
} {
  const m = /^(.*?)\s*\((.+)\)\s*$/.exec(version);
  return m ? { code: m[1], subtitle: m[2] } : { code: version, subtitle: null };
}

/* ------------------------------------------------------------------ */
/* Chime audition                                                      */
/* ------------------------------------------------------------------ */

function ChimeAudition({
  previews,
  player,
}: {
  previews: ChimePreview[];
  player: ChimePlayer;
}) {
  const { t } = useI18n();
  return (
    <div className="mt-3.5">
      <div className="eyebrow mb-2 flex items-center gap-1.5">
        <Volume2 size={12} /> {t("firmware.auditionChimes")}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {previews.map((c) => {
          const on = player.playing === c.url;
          return (
            <button
              key={c.url}
              type="button"
              className="chime-pill"
              aria-pressed={on}
              aria-label={`${on ? "Stop" : "Play"} the ${c.label} chime`}
              title={on ? "Stop" : `Play “${c.label}”`}
              onClick={() => player.toggle(c.url)}
            >
              <span className="chime-pill-icon">
                {on ? (
                  <span className="eq-bars">
                    <i />
                    <i />
                    <i />
                  </span>
                ) : (
                  <Play size={9} className="translate-x-[0.5px] fill-current" />
                )}
              </span>
              {c.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function RecommendedBadge() {
  const { t } = useI18n();
  return (
    <span className="badge badge-rec">
      <Sparkles size={11} /> {t("firmware.recommended")}
    </span>
  );
}

const ADVISORY_KEYS: Record<FirmwareAdvisory, MessageKey> = {
  icloudBetaUnconfirmed: "firmware.advisoryIcloudBeta",
  emulationOnly: "firmware.advisoryEmulationOnly",
  arcadeLoudChimes: "firmware.advisoryArcadeChimes",
  patchedFallback: "firmware.advisoryPatchedFallback",
  chimesAndNameOnly: "firmware.advisoryChimesAndNameOnly",
  chimesOnly: "firmware.advisoryChimesOnly",
  nameFixOnly: "firmware.advisoryNameFixOnly",
  previousRelease: "firmware.advisoryPreviousRelease",
};

/** Known limits of a catalog build, always visible and never truncated. */
const MAX_LAYOUT_CHECK_TITLES: Record<MaxLayoutCheckId, MessageKey> = {
  "header-identity": "firmware.maxLayoutCheckHeaderIdentity",
  "header-records": "firmware.maxLayoutCheckHeaderRecords",
  "header-ext-table": "firmware.maxLayoutCheckExtTable",
  "boot-config": "firmware.maxLayoutCheckBootConfig",
  "fota-partition": "firmware.maxLayoutCheckFotaPartition",
};

/**
 * Tester-only card. Two flavours, picked by the `?tester=` flag:
 *  - `h23-50`: the vendor's official H23 152.6.23.50 for a 152.6.23.41 unit its manifest leaves out;
 *  - `h23-50-ios27`: that same package with the one code byte the vendor changed in its newer
 *    build (untested on hardware), for a .41 or a .50 unit.
 * Read-only layout check first, then an explicit opt-in, then the download.
 */
export function MaxOverrideCard({
  target = H23_OFFICIAL_50,
  current,
  locked,
  checking,
  verdict,
  error,
  optIn,
  onOptIn,
  downloading,
  fetching,
  onCheck,
  onDownload,
}: {
  target?: OfficialMaxTarget;
  current: string;
  locked: boolean;
  checking: boolean;
  verdict: MaxLayoutVerdict | null;
  error: string | null;
  optIn: boolean;
  onOptIn: (v: boolean) => void;
  downloading: { label: string; loaded: number; total: number } | null;
  fetching: boolean;
  onCheck: () => void;
  onDownload: () => void;
}) {
  const { t } = useI18n();
  const passed = Boolean(verdict?.ok);
  const modified = target.variant === "ios27-byte";
  const titleKey = modified ? "firmware.maxCandidateTitle" : "firmware.maxOverrideTitle";
  return (
    <section
      aria-label={t(titleKey, {
        project: target.project,
        version: target.toVersion,
      })}
      className="mt-4 rounded-xl border border-warn/35 bg-warn/[0.06] px-3.5 py-3 text-[12.5px]"
    >
      <div className="flex flex-wrap items-center gap-2">
        <FlaskConical size={14} className="flex-none text-warn" />
        <div className="font-medium text-ink">
          {t(titleKey, {
            project: target.project,
            version: target.toVersion,
          })}
        </div>
        <span className="badge badge-warn">
          {t(modified ? "firmware.maxCandidateBadge" : "firmware.maxOverrideBadge")}
        </span>
      </div>
      <p className="mt-1.5 leading-relaxed text-ink-2">
        {t(modified ? "firmware.maxCandidateIntro" : "firmware.maxOverrideIntro", {
          current,
          version: target.toVersion,
        })}
      </p>

      <div className="mt-3 border-t border-line pt-3">
        <div className="font-medium text-ink">{t("firmware.maxOverrideStep1")}</div>
        <p className="mt-0.5 text-ink-3">{t("firmware.maxOverrideStep1Body")}</p>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="secondary"
            icon={verdict ? RefreshCw : ShieldCheck}
            loading={checking}
            disabled={locked || checking || Boolean(downloading)}
            onClick={onCheck}
          >
            {checking ? t("firmware.maxOverrideChecking") : t("firmware.maxOverrideRunCheck")}
          </Button>
          {(verdict || error) && (
            <Button
              size="sm"
              variant="ghost"
              icon={ShieldAlert}
              disabled={checking}
              onClick={() =>
                openReport({
                  source: "firmware.max-layout",
                  category: "firmware",
                  message: verdict
                    ? `Max layout check for ${target.id}: ${verdict.ok ? "passed" : "failed"}`
                    : (error ?? undefined),
                })
              }
            >
              {t("firmware.maxOverrideSendReport")}
            </Button>
          )}
        </div>
        {error && (
          <div className="notice notice-bad mt-2.5">
            <TriangleAlert size={15} className="mt-0.5 flex-none" />
            <span>{error}</span>
          </div>
        )}
        {verdict && (
          <>
            <div
              className={cx(
                "mt-2.5 flex items-center gap-1.5 font-medium",
                passed ? "text-ok" : "text-bad",
              )}
            >
              {passed ? <CircleCheck size={14} /> : <TriangleAlert size={14} />}
              {passed ? t("firmware.maxOverridePassed") : t("firmware.maxOverrideFailed")}
            </div>
            <ul className="mt-1 divide-y divide-line">
              {verdict.checks.map((c) => (
                <CheckItem
                  key={c.id}
                  ok={c.ok}
                  title={t(MAX_LAYOUT_CHECK_TITLES[c.id])}
                  detail={<span className="font-mono text-[11.5px]">{c.detail}</span>}
                />
              ))}
            </ul>
          </>
        )}
        <p className="mt-2 leading-relaxed text-ink-3">{t("firmware.maxOverrideReportHint")}</p>
      </div>

      <div className="mt-3 border-t border-line pt-3">
        <div className="font-medium text-ink">{t("firmware.maxOverrideStep2")}</div>
        <label
          className={cx(
            "mt-1.5 flex items-start gap-2.5 leading-relaxed",
            passed ? "cursor-pointer text-ink-2" : "cursor-not-allowed text-ink-3",
          )}
        >
          <input
            type="checkbox"
            className="mt-1 size-4 flex-none accent-[var(--color-warn)]"
            checked={optIn}
            disabled={!passed || locked}
            onChange={(e) => onOptIn(e.target.checked)}
          />
          <span>
            {t(modified ? "firmware.maxCandidateOptIn" : "firmware.maxOverrideOptIn", {
              current,
              version: target.toVersion,
            })}
          </span>
        </label>
      </div>

      <div className="mt-3 border-t border-line pt-3">
        <div className="font-medium text-ink">
          {t(modified ? "firmware.maxCandidateStep3" : "firmware.maxOverrideStep3")}
        </div>
        <div className="mt-2">
          <Button
            size="sm"
            variant="primary"
            icon={CloudDownload}
            loading={Boolean(downloading)}
            disabled={!passed || !optIn || locked || fetching || Boolean(downloading)}
            onClick={onDownload}
          >
            {downloading
              ? t("firmware.downloading", {
                  label: downloading.label,
                  pct:
                    downloading.total > 0
                      ? ` ${Math.round((downloading.loaded / downloading.total) * 100)}%`
                      : "…",
                })
              : t(modified ? "firmware.maxCandidateDownload" : "firmware.maxOverrideDownload", {
                  version: target.toVersion,
                })}
          </Button>
        </div>
      </div>
    </section>
  );
}

function FirmwareAdvisories({
  advisories,
  className,
}: {
  advisories: FirmwareAdvisory[] | undefined;
  className?: string;
}) {
  const { t } = useI18n();
  if (!advisories?.length) return null;
  return (
    <ul className={cx("space-y-1 text-[12px] leading-snug", className)}>
      {advisories.map((a) => (
        <li
          key={a}
          className={cx(
            "flex items-start gap-1.5",
            INFO_FIRMWARE_ADVISORIES.has(a) ? "text-ink-2" : "text-warn",
          )}
        >
          {!INFO_FIRMWARE_ADVISORIES.has(a) && (
            <TriangleAlert size={12} className="mt-[2px] flex-none" />
          )}
          <span>{t(ADVISORY_KEYS[a])}</span>
        </li>
      ))}
    </ul>
  );
}

/** A bundled firmware download answered with an HTTP error; the caller words the message. */
class FirmwareHttpError extends Error {
  constructor(readonly status: number) {
    super(`Couldn’t load the firmware (HTTP ${status}).`);
  }
}

/** Download a bundled firmware with streaming progress (same-origin, no external host). */
async function fetchWithProgress(
  url: string,
  onProgress: (loaded: number, total: number) => void,
): Promise<Uint8Array<ArrayBuffer>> {
  const res = await fetch(url, { cache: "no-cache" });
  if (!res.ok) throw new FirmwareHttpError(res.status);
  const total = Number(res.headers.get("content-length")) || 0;
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    onProgress(buf.length, buf.length);
    return buf;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loaded += value.length;
      onProgress(loaded, total);
    }
  }
  const out = new Uint8Array(loaded);
  let o = 0;
  for (const c of chunks) {
    out.set(c, o);
    o += c.length;
  }
  return out;
}

export function FirmwareTab() {
  const { session, toast, fotaLock, setFotaLock, refreshBattery, pending } =
    useSession();
  const { t } = useI18n();
  const [file, setFile] = useState<File | null>(null);
  const [data, setData] = useState<Uint8Array | null>(null);
  const [dualSideData, setDualSideData] = useState<{
    left: Uint8Array;
    right: Uint8Array;
    leftName: string;
    rightName: string;
    leftPkg: FotaPackageInfo;
    rightPkg: FotaPackageInfo;
  } | null>(null);
  const [reinstallVersion, setReinstallVersion] = useState<string | null>(null);
  const [pkg, setPkg] = useState<FotaPackageInfo | null>(null);
  const [catalogEntry, setCatalogEntry] =
    useState<CommunityFirmwareEntry | null>(null);
  const [hrCatalogPkg, setHrCatalogPkg] = useState<HrCatalogPackage | null>(
    null,
  );
  const [huilianCatalogPkg, setHuilianCatalogPkg] =
    useState<HuilianCatalogPackage | null>(null);
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [fetching, setFetching] = useState<{
    id: string;
    loaded: number;
    total: number;
  } | null>(null);
  const [otaChecking, setOtaChecking] = useState(false);
  const [otaResult, setOtaResult] = useState<FlyccOtaCheckResult | null>(null);
  const [otaError, setOtaError] = useState<string | null>(null);
  const [otaDownloading, setOtaDownloading] = useState<{
    label: string;
    loaded: number;
    total: number;
  } | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [ack, setAck] = useState(false);
  // Tester-only paths for H23 152.6.23.50: the vendor's official file on a .41 unit
  // (`?tester=h23-50`), or the one-byte iOS 27 candidate on a .41 or .50 unit (`?tester=h23-50-ios27`).
  const [maxTesterTarget] = useState<OfficialMaxTarget | null>(() =>
    typeof window !== "undefined" ? maxTesterTargetFromUrl(window.location.search) : null,
  );
  const [layoutChecking, setLayoutChecking] = useState(false);
  const [layoutResult, setLayoutResult] = useState<MaxLayoutVerdict | null>(null);
  const [layoutError, setLayoutError] = useState<string | null>(null);
  const [maxOptIn, setMaxOptIn] = useState(false);
  // Typed recovery confirmation for earbuds that cannot report their model.
  const [recoveryText, setRecoveryText] = useState("");
  const [modelFilter, setModelFilter] = useState<string>("all");
  const [expandedFwIds, setExpandedFwIds] = useState<Record<string, boolean>>(
    {},
  );
  const toggleFwExpanded = (id: string) =>
    setExpandedFwIds((prev) => ({ ...prev, [id]: !prev[id] }));
  const [flash, setFlash] = useState<FlashState>({ phase: "idle" });
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] =
    useState<FirmwareVerificationResult | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);
  const [cupVersions, setCupVersions] = useState<{
    side: "left" | "right" | null;
    left: string | null;
    right: string | null;
    connected: string | null;
    other: string | null;
    otherLinked: boolean;
  } | null>(null);
  const [cupVersionError, setCupVersionError] = useState<string | null>(null);
  const [checkingCupVersions, setCheckingCupVersions] = useState(false);
  const [copiedHash, setCopiedHash] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const settingsSavedRef = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const pairInputRef = useRef<HTMLInputElement>(null);
  const loadSeqRef = useRef(0);
  const otaCheckSeqRef = useRef(0);
  const cupProbeSeqRef = useRef(0);
  const otaLoadedSessionRef = useRef<number | null>(null);
  const prevSessionIdRef = useRef<number | null>(null);
  const flashActiveRef = useRef(false);
  const flashRef = useRef<HTMLDivElement>(null);
  const onChimeError = useCallback(
    (msg: string) =>
      toast({ tone: "warning", title: t("firmware.toastChimeFailed"), body: msg }),
    [toast, t],
  );
  const chimes = useChimePlayer(onChimeError);

  const yfy = session?.chipset === "yfy" ? session : null;
  const huilian = session?.chipset === "huilian" ? session : null;
  const hr = session?.chipset === "hr" ? session : null;
  const bluetrum = session?.chipset === "bluetrum" ? session : null;
  const info = yfy?.info ?? null;
  const view = session ? describeSession(session) : null;
  const urls = info?.firmwareVersion
    ? getFlyccFotaUrls(info.firmwareVersion, info.fotaCompany)
    : null;
  const connectedProject = urls?.project ?? null;
  const connectedHrDeviceType = hr
    ? (getBullSuperOtaLookup(hr.info.otaVersion)?.deviceType ?? null)
    : null;
  const connectedHuilianProductMode = huilian
    ? (huilian.info.productModel?.trim() || null)
    : null;
  const connectedFilterLabel =
    connectedProject ??
    (hr
      ? (connectedHrDeviceType ?? "HR (BullSuper)")
      : huilian
        ? (connectedHuilianProductMode ?? "Huilian")
        : bluetrum
          ? "Bluetrum"
          : null);
  const catalogModels = Array.from(
    new Set(COMMUNITY_FIRMWARES.map((f) => f.modelId)),
  );
  const isEntryCompatible = (entry: CommunityFirmwareEntry): boolean => {
    const model = modelOf(entry.modelId);
    return isCatalogEntryCompatible({
      sessionChipset: session?.chipset ?? null,
      connectedProject,
      connectedHrDeviceType,
      connectedHuilianProductMode,
      entryChipset: model?.chipset,
      entryProject: entry.targetProject ?? model?.yfyProject,
      entryHrDeviceType: entry.hrDeviceType,
      entryHuilianProductMode: entry.huilianProductMode,
    });
  };
  const visibleCatalog = COMMUNITY_FIRMWARES.filter((fw) => {
    if (connectedFilterLabel && modelFilter === "all")
      return isEntryCompatible(fw);
    if (modelFilter !== "all") return fw.modelId === modelFilter;
    return true;
  });
  const otherModelCount = connectedFilterLabel
    ? COMMUNITY_FIRMWARES.filter((fw) => !isEntryCompatible(fw)).length
    : 0;
  const recommendedCatalog = visibleCatalog.filter((fw) => fw.recommended);
  const officialCatalog = visibleCatalog.filter(
    (fw) => !fw.recommended && fw.channel === "official",
  );
  const otherModCatalog = visibleCatalog.filter(
    (fw) => !fw.recommended && fw.channel !== "official",
  );
  const busy = flash.phase === "flashing" || flash.phase === "committing";
  flashActiveRef.current = busy;
  const locked = busy || flash.phase === "staged";
  // HR, Huilian and Bluetrum own their transfer state and publish it through the session.
  const catalogLocked = locked || fotaLock;
  useEffect(() => {
    if (!huilian && !hr && !bluetrum) setFotaLock(locked);
  }, [huilian, hr, bluetrum, locked, setFotaLock]);
  useEffect(() => () => setFotaLock(false), [setFotaLock]);
  // Link dropped while staged: the commit closure is dead, so release the lock with a clear message.
  const sessionId = session?.id ?? null;
  const flashSessionRef = useRef<number | null>(null);
  useEffect(() => {
    const prev = prevSessionIdRef.current;
    prevSessionIdRef.current = sessionId;
    otaCheckSeqRef.current++;
    cupProbeSeqRef.current++;
    setVerifyResult(null);
    setVerifyError(null);
    setVerifying(false);
    setCupVersions(null);
    setCupVersionError(null);
    setCheckingCupVersions(false);
    setOtaResult(null);
    setOtaError(null);
    setOtaChecking(false);
    setOtaDownloading(null);
    setHrCatalogPkg(null);
    setHuilianCatalogPkg(null);
    setReinstallVersion(null);
    // Switching away from an active connected session invalidates pending async
    // loads from that session (and clears any OTA download bound to it), while
    // keeping offline-loaded packages intact when connecting from null -> session.
    if (prev !== null && prev !== sessionId) {
      loadSeqRef.current++;
      setParsing(false);
      if (otaLoadedSessionRef.current === prev && !flashActiveRef.current) {
        otaLoadedSessionRef.current = null;
        setFile(null);
        setPkg(null);
        setData(null);
        setDualSideData(null);
        setCatalogEntry(null);
        setParseError(null);
        setAck(false);
      }
    }
    // A recovery confirmation is for one device and one package, never carried over.
    setRecoveryText("");
    // So is a layout check and the tester opt-in that rests on it.
    setLayoutResult(null);
    setLayoutError(null);
    setLayoutChecking(false);
    setMaxOptIn(false);
  }, [sessionId]);

  const runMaxLayoutCheck = async () => {
    if (!yfy || !maxTesterTarget || locked || layoutChecking) return;
    if (identityCheckRunning()) {
      toast({ tone: "info", title: t("firmware.maxOverrideCheckRunning") });
      return;
    }
    setLayoutChecking(true);
    setLayoutError(null);
    setMaxOptIn(false);
    try {
      const reading = await readMaxLayout(yfy.race);
      const verdict = evaluateMaxLayout(reading, yfy.info.firmwareVersion, maxTesterTarget);
      rememberMaxLayout(yfy.id, summarizeMaxLayout(reading, verdict, maxTesterTarget));
      setLayoutResult(verdict);
    } catch (e) {
      setLayoutResult(null);
      setLayoutError(errorMessage(e));
    } finally {
      setLayoutChecking(false);
    }
  };

  const downloadMaxOverride = async () => {
    if (!layoutResult?.ok || !maxOptIn || !maxTesterTarget) return;
    if (busy || fetching || otaDownloading) return;
    const target = maxTesterTarget;
    try {
      setOtaDownloading({ label: target.fileName, loaded: 0, total: 0 });
      const onProgress = (loaded: number, total: number) =>
        setOtaDownloading({ label: target.fileName, loaded, total });
      // The vendor's own file goes through Studio's OTA proxy, the route the official update
      // uses. The tester build is served by Studio itself, like its other community builds.
      const bytes =
        target.variant === "official"
          ? await downloadOtaBinary(officialMaxProxyPath(target), onProgress)
          : await fetchWithProgress(target.bundledUrl ?? "", onProgress);
      // Either way it must be exactly the pinned file before anything else touches it.
      const problem = verifyPinnedOfficialMaxPackage(await parseFotaPackage(bytes), target);
      if (problem) throw new Error(problem);
      const parsed = await loadBytes(
        new File([bytes], target.fileName, { type: "application/octet-stream" }),
        bytes,
        null,
      );
      if (parsed) {
        toast({
          tone: "success",
          title: t(
            target.variant === "official"
              ? "firmware.maxOverrideLoaded"
              : "firmware.maxCandidateLoaded",
            { version: target.toVersion },
          ),
          body: t(
            target.variant === "official"
              ? "firmware.maxOverrideLoadedBody"
              : "firmware.maxCandidateLoadedBody",
          ),
        });
        window.setTimeout(
          () => flashRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
          60,
        );
      }
    } catch (e) {
      toast({
        tone: "error",
        title: t("firmware.toastOfficialDownloadFailed"),
        body: errorMessage(e),
      });
    } finally {
      setOtaDownloading(null);
    }
  };

  const runFlyccOtaCheck = async () => {
    if (!yfy || !info?.firmwareVersion || locked || otaChecking) return;
    const seq = ++otaCheckSeqRef.current;
    setOtaChecking(true);
    setOtaError(null);
    try {
      const companyProject = info.fotaCompany?.includes("_")
        ? info.fotaCompany.slice(0, info.fotaCompany.indexOf("_")).trim()
        : null;
      const moduleChip = info.fotaModule?.includes("_")
        ? info.fotaModule.slice(0, info.fotaModule.indexOf("_")).trim()
        : null;
      const resolvedChip =
        moduleChip && /^AB15\d{2}[A-Z0-9]*$/i.test(moduleChip)
          ? moduleChip
          : urls?.chip ?? undefined;
      const checkOpts = {
        project: companyProject ?? urls?.project ?? undefined,
        company: info.fotaCompany ?? undefined,
        module: info.fotaModule ?? undefined,
      };
      let res = await checkFlyccOfficialOta(
        info.firmwareVersion,
        resolvedChip,
        checkOpts,
      );
      if (seq !== otaCheckSeqRef.current) return;
      // Only advertise "Reflash same version" when the OTA proxy itself
      // confirms a forced same-version package is available for this branch.
      if (!res.isUpdateAvailable && !res.reinstallAvailable) {
        try {
          const forced = await checkFlyccOfficialOta(
            info.firmwareVersion,
            resolvedChip,
            { ...checkOpts, force: true },
          );
          if (seq !== otaCheckSeqRef.current) return;
          if (forced.reinstallAvailable && forced.files.length > 0) {
            res = forced;
          }
        } catch {
          // Worker may not support force=1 yet; keep the up-to-date result.
        }
      }
      if (seq !== otaCheckSeqRef.current) return;
      setOtaResult(res);
    } catch (e) {
      if (seq !== otaCheckSeqRef.current) return;
      setOtaError(errorMessage(e));
    } finally {
      if (seq === otaCheckSeqRef.current) {
        setOtaChecking(false);
      }
    }
  };

  const downloadOfficialFlycc = async (res: FlyccOtaCheckResult) => {
    if (busy || fetching || otaDownloading || res.files.length === 0) return;
    const requestSessionId = sessionId;
    const seq = ++loadSeqRef.current;
    try {
      if (res.mode === "dual-lr") {
        const leftFile = res.files.find((f) => f.role === "left");
        const rightFile = res.files.find((f) => f.role === "right");
        if (!leftFile || !rightFile) {
          throw new Error(t("firmware.errOfficialMissingSide"));
        }
        setOtaDownloading({ label: t("firmware.dlLeftBud"), loaded: 0, total: 0 });
        const leftBytes = await downloadOtaBinary(leftFile.proxyPath, (loaded, total) =>
          setOtaDownloading({ label: t("firmware.dlLeftBud"), loaded, total }),
        );
        if (seq !== loadSeqRef.current || flashActiveRef.current) return;
        setOtaDownloading({ label: t("firmware.dlRightBud"), loaded: 0, total: 0 });
        const rightBytes = await downloadOtaBinary(rightFile.proxyPath, (loaded, total) =>
          setOtaDownloading({ label: t("firmware.dlRightBud"), loaded, total }),
        );
        if (seq !== loadSeqRef.current || flashActiveRef.current) return;
        const [leftParsed, rightParsed] = await Promise.all([
          parseFotaPackage(leftBytes),
          parseFotaPackage(rightBytes),
        ]);
        if (seq !== loadSeqRef.current || flashActiveRef.current) return;
        if (!rightParsed.sha256Valid) {
          throw new Error(t("firmware.errOfficialRightSha"));
        }
        const pairCheck = validateLeftRightPair({
          leftPkg: leftParsed,
          rightPkg: rightParsed,
          leftName: leftFile.filename,
          rightName: rightFile.filename,
          device: yfy
            ? {
                deviceFamily: deviceChipFamily,
                deviceChipIds: [info?.fotaModule, info?.sdkVersion].filter(Boolean).join(" "),
                deviceVersion: info?.firmwareVersion,
                deviceCompany: info?.fotaCompany,
                isMaxHeadset,
                recoveryConfirmation: recoveryText,
              }
            : null,
          isWithheld: isWithheldFirmwareSha,
        });
        if (!pairCheck.ok) {
          throw new Error(pairCheck.reason);
        }
        const parsed = await loadBytes(
          new File([leftBytes], leftFile.filename, { type: "application/octet-stream" }),
          leftBytes,
          null,
          seq,
        );
        if (parsed && seq === loadSeqRef.current && !flashActiveRef.current) {
          otaLoadedSessionRef.current = requestSessionId;
          setReinstallVersion(
            res.reinstallAvailable ? (res.latestVersion ?? res.currentVersion) : null,
          );
          setDualSideData({
            left: leftBytes,
            right: rightBytes,
            leftName: leftFile.filename,
            rightName: rightFile.filename,
            leftPkg: parsed,
            rightPkg: rightParsed,
          });
          toast({
            tone: parsed.sha256Valid ? "success" : "error",
            title: parsed.sha256Valid
              ? t("firmware.toastOfficialPairLoaded", {
                  version: res.latestVersion ?? res.project,
                })
              : t("firmware.toastVerificationFailed"),
            body: parsed.sha256Valid
              ? t("firmware.toastOfficialPairBody")
              : t("firmware.toastDownloadShaFailed"),
          });
        }
      } else {
        const primary = res.files.find((f) => f.role === "unified") ?? res.files[0];
        setOtaDownloading({ label: primary.filename, loaded: 0, total: 0 });
        const bytes = await downloadOtaBinary(primary.proxyPath, (loaded, total) =>
          setOtaDownloading({ label: primary.filename, loaded, total }),
        );
        if (seq !== loadSeqRef.current || flashActiveRef.current) return;
        const parsed = await loadBytes(
          new File([bytes], primary.filename, { type: "application/octet-stream" }),
          bytes,
          null,
          seq,
        );
        if (parsed && seq === loadSeqRef.current && !flashActiveRef.current) {
          otaLoadedSessionRef.current = requestSessionId;
          setReinstallVersion(
            res.reinstallAvailable ? (res.latestVersion ?? res.currentVersion) : null,
          );
          toast({
            tone: parsed.sha256Valid ? "success" : "error",
            title: parsed.sha256Valid
              ? t("firmware.toastOfficialLoaded", {
                  version: res.latestVersion ?? res.project,
                })
              : t("firmware.toastVerificationFailed"),
            body: parsed.sha256Valid
              ? res.mode === "single-rofs" && res.files.some((f) => f.role === "filesystem")
                ? t("firmware.toastOfficialSingleBody")
                : t("firmware.toastOfficialBody")
              : t("firmware.toastDownloadShaFailed"),
          });
        }
      }
      window.setTimeout(
        () =>
          flashRef.current?.scrollIntoView({
            behavior: "smooth",
            block: "start",
          }),
        60,
      );
    } catch (e) {
      if (seq === loadSeqRef.current) {
        toast({
          tone: "error",
          title: t("firmware.toastOfficialDownloadFailed"),
          body: errorMessage(e),
        });
      }
    } finally {
      setOtaDownloading(null);
    }
  };

  const runVerifyInstalled = async () => {
    if (!yfy || locked || verifying) return;
    setVerifying(true);
    setVerifyError(null);
    try {
      const res = await yfy.yfy.verifyInstalledFirmware();
      setVerifyResult(res);
    } catch (e) {
      setVerifyError(errorMessage(e));
    } finally {
      setVerifying(false);
    }
  };

  const runCheckH25CupVersions = async () => {
    if (!yfy || locked || checkingCupVersions) return;
    const seq = ++cupProbeSeqRef.current;
    setCheckingCupVersions(true);
    setCupVersionError(null);
    try {
      const side = await yfy.race.getAudioChannel(1500).catch(() => null);
      if (seq !== cupProbeSeqRef.current) return;
      const connected = await yfy.race.getFotaVersion1562(2500);
      if (seq !== cupProbeSeqRef.current) return;
      const peer = yfy.info.peer;
      let other: string | null = null;
      if (peer) {
        try {
          const resp = await yfy.race.relayRaceFrame(
            buildRaceFrame(RACE_CMD.FOTA_GET_VERSION, new Uint8Array([0x01, 0xff])),
            peer,
            RACE_CMD.FOTA_GET_VERSION,
            RACE_TYPE_INDICATION,
            4000,
          );
          other = parseFotaVersion1562Payload(resp.payload);
        } catch {
          other = null;
        }
      }
      if (seq !== cupProbeSeqRef.current) return;
      setCupVersions({
        side,
        left: side === "left" ? connected : side === "right" ? other : null,
        right: side === "right" ? connected : side === "left" ? other : null,
        connected,
        other,
        otherLinked: Boolean(peer),
      });
    } catch (e) {
      if (seq !== cupProbeSeqRef.current) return;
      setCupVersionError(errorMessage(e));
    } finally {
      if (seq === cupProbeSeqRef.current) {
        setCheckingCupVersions(false);
      }
    }
  };

  const copyHash = async (label: string, hash: string) => {
    const ok = await copyText(hash);
    if (ok) {
      setCopiedHash(label);
      window.setTimeout(() => setCopiedHash((prev) => (prev === label ? null : prev)), 1800);
      toast({ tone: "success", title: t("firmware.toastHashCopied", { label }) });
    }
  };

  useEffect(() => {
    if (flash.phase === "staged" && flashSessionRef.current !== sessionId) {
      setFlash({
        phase: "error",
        message: t("firmware.statusDisconnectedBeforeCommit"),
        progress: flash.progress,
      });
    }
  }, [sessionId, flash, t]);

  const loadBytes = async (
    f: File,
    bytes: Uint8Array,
    entry: CommunityFirmwareEntry | null,
    expectedSeq?: number,
  ) => {
    if (flashActiveRef.current) return null;
    const seq = expectedSeq ?? ++loadSeqRef.current;
    if (seq !== loadSeqRef.current) return null;
    otaLoadedSessionRef.current = null;
    setReinstallVersion(null);
    setFile(f);
    setCatalogEntry(entry);
    setDualSideData(null);
    setPkg(null);
    setData(null);
    setParseError(null);
    setFlash({ phase: "idle" });
    setAck(false);
    setRecoveryText("");
    setParsing(true);
    try {
      const parsed = await parseFotaPackage(bytes);
      if (seq !== loadSeqRef.current || flashActiveRef.current) return null;
      setData(bytes);
      setPkg(parsed);
      return parsed;
    } catch (e) {
      if (seq !== loadSeqRef.current || flashActiveRef.current) return null;
      setParseError(errorMessage(e));
      return null;
    } finally {
      if (seq === loadSeqRef.current) {
        setParsing(false);
      }
    }
  };

  const loadFile = async (f: File) => {
    if (busy) return;
    const seq = ++loadSeqRef.current;
    const bytes = new Uint8Array(await f.arrayBuffer());
    if (seq !== loadSeqRef.current || flashActiveRef.current) return;
    await loadBytes(f, bytes, null, seq);
  };

  const loadPairFiles = async (files: File[]) => {
    if (busy) return;
    if (files.length !== 2) {
      toast({
        tone: "error",
        title: t("firmware.pairBlockedTitle"),
        body: t("firmware.pairNeedsTwo"),
      });
      return;
    }
    const seq = ++loadSeqRef.current;
    setParsing(true);
    try {
      const [bytesA, bytesB] = await Promise.all([
        files[0].arrayBuffer().then((b) => new Uint8Array(b)),
        files[1].arrayBuffer().then((b) => new Uint8Array(b)),
      ]);
      if (seq !== loadSeqRef.current || flashActiveRef.current) return;
      const [pkgA, pkgB] = await Promise.all([
        parseFotaPackage(bytesA),
        parseFotaPackage(bytesB),
      ]);
      if (seq !== loadSeqRef.current || flashActiveRef.current) return;
      const sideA = detectFotaSideHint(files[0].name, pkgA);
      const sideB = detectFotaSideHint(files[1].name, pkgB);
      if (!sideA || !sideB || sideA === sideB) {
        toast({
          tone: "error",
          title: t("firmware.pairBlockedTitle"),
          body: t("firmware.pairSidesAmbiguous"),
        });
        return;
      }
      const left =
        sideA === "left"
          ? { file: files[0], bytes: bytesA, pkg: pkgA }
          : { file: files[1], bytes: bytesB, pkg: pkgB };
      const right =
        sideA === "right"
          ? { file: files[0], bytes: bytesA, pkg: pkgA }
          : { file: files[1], bytes: bytesB, pkg: pkgB };
      const validation = validateLeftRightPair({
        leftPkg: left.pkg,
        rightPkg: right.pkg,
        leftName: left.file.name,
        rightName: right.file.name,
        device: yfy
          ? {
              deviceFamily: deviceChipFamily,
              deviceChipIds: [info?.fotaModule, info?.sdkVersion].filter(Boolean).join(" "),
              deviceVersion: info?.firmwareVersion,
              deviceCompany: info?.fotaCompany,
              isMaxHeadset,
              recoveryConfirmation: recoveryText,
            }
          : null,
        isWithheld: isWithheldFirmwareSha,
      });
      if (!validation.ok) {
        toast({
          tone: "error",
          title: t("firmware.pairBlockedTitle"),
          body: validation.reason,
        });
        return;
      }
      otaLoadedSessionRef.current = null;
      setReinstallVersion(null);
      setFile(left.file);
      setCatalogEntry(null);
      setData(left.bytes);
      setPkg(left.pkg);
      setDualSideData({
        left: left.bytes,
        right: right.bytes,
        leftName: left.file.name,
        rightName: right.file.name,
        leftPkg: left.pkg,
        rightPkg: right.pkg,
      });
      setParseError(null);
      setFlash({ phase: "idle" });
      setAck(false);
      toast({
        tone: "success",
        title: t("firmware.pairLoadedTitle"),
        body: t("firmware.pairLoadedBody", {
          left: left.file.name,
          right: right.file.name,
        }),
      });
    } catch (e) {
      if (seq === loadSeqRef.current) {
        toast({
          tone: "error",
          title: t("firmware.pairBlockedTitle"),
          body: errorMessage(e),
        });
      }
    } finally {
      if (seq === loadSeqRef.current) {
        setParsing(false);
      }
    }
  };

  const hasBundledBinary = (entry: CommunityFirmwareEntry): boolean =>
    Boolean(entry.bundledUrl || (entry.bundledLeftUrl && entry.bundledRightUrl));

  const loadFromCatalog = async (entry: CommunityFirmwareEntry) => {
    if (catalogLocked || !hasBundledBinary(entry) || fetching) return;
    if (!isEntryCompatible(entry)) {
      toast({
        tone: "error",
        title: t("firmware.toastIncompatibleTitle"),
        body: entry.hrDeviceType
          ? t("firmware.toastIncompatibleHr", {
              target: entry.hrDeviceType,
              connected: connectedFilterLabel ?? t("firmware.yourEarbuds"),
            })
          : entry.huilianProductMode
            ? t("firmware.toastIncompatibleHuilian", {
                target: entry.huilianProductMode,
                connected: connectedFilterLabel ?? t("firmware.yourEarbuds"),
              })
            : t("firmware.toastIncompatibleOther"),
      });
      return;
    }
    setFetching({ id: entry.id, loaded: 0, total: 0 });
    try {
      if (entry.bundledLeftUrl && entry.bundledRightUrl) {
        const leftBytes = await fetchWithProgress(
          entry.bundledLeftUrl,
          (loaded, total) => setFetching({ id: entry.id, loaded, total: total * 2 }),
        );
        const rightBytes = await fetchWithProgress(
          entry.bundledRightUrl,
          (loaded, total) =>
            setFetching({
              id: entry.id,
              loaded: leftBytes.length + loaded,
              total: leftBytes.length + (total || leftBytes.length),
            }),
        );
        const leftName =
          entry.bundledLeftUrl.split("?")[0].split("/").pop() ||
          `${entry.version}_L.bin`;
        const rightName =
          entry.bundledRightUrl.split("?")[0].split("/").pop() ||
          `${entry.version}_R.bin`;
        const rightParsed = await parseFotaPackage(rightBytes);
        const rightShaMatch =
          !entry.rightSha256 ||
          rightParsed.headerSha256.toLowerCase() ===
            entry.rightSha256.toLowerCase();
        if (!rightParsed.sha256Valid || !rightShaMatch) {
          throw new Error(t("firmware.errCatalogRightSha"));
        }
        const parsed = await loadBytes(
          new File([leftBytes], leftName, { type: "application/octet-stream" }),
          leftBytes,
          entry,
        );
        if (parsed) {
          const leftShaMatch =
            !entry.sha256 ||
            parsed.headerSha256.toLowerCase() === entry.sha256.toLowerCase();
          if (parsed.sha256Valid && leftShaMatch) {
            setDualSideData({
              left: leftBytes,
              right: rightBytes,
              leftName,
              rightName,
              leftPkg: parsed,
              rightPkg: rightParsed,
            });
          }
          toast(
            parsed.sha256Valid && leftShaMatch
              ? {
                  tone: "success",
                  title: t("firmware.toastPairLoadedVerified", {
                    version: entry.version,
                  }),
                  body: t("firmware.toastPairCatalogBody"),
                }
              : {
                  tone: "error",
                  title: t("firmware.toastVerificationFailed"),
                  body: t("firmware.toastLeftMismatch"),
                },
          );
        }
      } else if (entry.bundledUrl) {
        const bytes = await fetchWithProgress(
          entry.bundledUrl,
          (loaded, total) => setFetching({ id: entry.id, loaded, total }),
        );
        const name =
          entry.bundledUrl.split("?")[0].split("/").pop() ||
          `${entry.version}.bin`;
        const isHuilianUp =
          Boolean(huilian) || name.toLowerCase().endsWith(".up");
        if (isHuilianUp) {
          const parsed = await parseHuilianUpPackage(bytes);
          const shaMatch =
            !entry.sha256 ||
            parsed.sha256.toLowerCase() === entry.sha256.toLowerCase();
          const modeMatch =
            !entry.huilianProductMode ||
            (parsed.productMode !== null &&
              normalizeHuilianProductMode(parsed.productMode) ===
                normalizeHuilianProductMode(entry.huilianProductMode));
          if (shaMatch && modeMatch) {
            setHuilianCatalogPkg({
              entry,
              fileName: name,
              bytes,
              loadedAt: Date.now(),
            });
          }
          toast(
            shaMatch && modeMatch
              ? {
                  tone: "success",
                  title: t("firmware.toastLoadedVerified", {
                    version: entry.version,
                  }),
                  body: huilian
                    ? t("firmware.toastHuilianLoadedBody")
                    : t("firmware.toastHuilianLoadedOffline"),
                }
              : {
                  tone: "error",
                  title: t("firmware.toastVerificationFailed"),
                  body: t("firmware.toastHuilianMismatch"),
                },
          );
        } else if (hr) {
          const parsed = await parseFotaPackage(bytes);
          const shaMatch =
            !entry.sha256 ||
            parsed.headerSha256.toLowerCase() === entry.sha256.toLowerCase();
          if (parsed.sha256Valid && shaMatch) {
            setHrCatalogPkg({
              entry,
              fileName: name,
              bytes,
              loadedAt: Date.now(),
            });
          }
          toast(
            parsed.sha256Valid && shaMatch
              ? {
                  tone: "success",
                  title: t("firmware.toastLoadedVerified", {
                    version: entry.version,
                  }),
                  body: t("firmware.toastHrLoadedBody"),
                }
              : {
                  tone: "error",
                  title: t("firmware.toastVerificationFailed"),
                  body: t("firmware.toastCatalogMismatch"),
                },
          );
        } else {
          const parsed = await loadBytes(
            new File([bytes], name, { type: "application/octet-stream" }),
            bytes,
            entry,
          );
          if (parsed) {
            const shaMatch =
              !entry.sha256 ||
              parsed.headerSha256.toLowerCase() === entry.sha256.toLowerCase();
            toast(
              parsed.sha256Valid && shaMatch
                ? {
                    tone: "success",
                    title: t("firmware.toastLoadedVerified", {
                      version: entry.version,
                    }),
                    body: t("firmware.toastCatalogMatchBody"),
                  }
                : {
                    tone: "error",
                    title: t("firmware.toastVerificationFailed"),
                    body: t("firmware.toastCatalogMismatch"),
                  },
            );
          }
        }
      }
      window.setTimeout(
        () =>
          flashRef.current?.scrollIntoView({
            behavior: "smooth",
            block: "start",
          }),
        60,
      );
    } catch (e) {
      toast({
        tone: "error",
        title: t("firmware.toastLoadFailed"),
        body:
          e instanceof FirmwareHttpError
            ? t("firmware.errLoadHttp", { status: e.status })
            : errorMessage(e),
      });
    } finally {
      setFetching(null);
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const dropped = Array.from(e.dataTransfer.files ?? []);
    if (dropped.length === 2) {
      void loadPairFiles(dropped);
    } else if (dropped[0]) {
      void loadFile(dropped[0]);
    }
  };

  const clearFile = () => {
    loadSeqRef.current++;
    otaLoadedSessionRef.current = null;
    setReinstallVersion(null);
    setFile(null);
    setPkg(null);
    setData(null);
    setDualSideData(null);
    setCatalogEntry(null);
    setParseError(null);
    setFlash({ phase: "idle" });
    setAck(false);
    setRecoveryText("");
  };

  // Pre-flight checks (in-app flashing is TigerBuilder / Airoha AB1571 TWS only)
  const isMaxHeadset = Boolean(
    yfy?.settings.isAirPodsMax || view?.model?.category === "max",
  );
  const isH25 = isDualCupProject(connectedProject);
  const linked = Boolean(info?.peer);
  // Both buds need a real reading at the threshold: a missing partner is unknown, never a pass.
  const batteryRead =
    info !== null &&
    info.batterySource !== "unavailable" &&
    info.batteryUpdatedAt > 0;
  const batteryLR =
    info !== null && (info.batteryLeft !== null || info.batteryRight !== null);
  const batteryBuds: Array<{ label: string; value: number | null }> = !info
    ? []
    : isMaxHeadset
      ? [
          {
            label: t("common.headset"),
            value:
              info.batteryAgent ??
              info.batteryLeft ??
              (isH25 ? info.batteryRight : null),
          },
        ]
      : batteryLR
        ? [
            { label: t("common.left"), value: info.batteryLeft },
            { label: t("common.right"), value: info.batteryRight },
          ]
        : [
            { label: t("common.primary"), value: info.batteryAgent },
            { label: t("common.partner"), value: info.batteryPartner },
          ];
  const atThreshold = (v: number | null) => v !== null && v >= MIN_BATTERY;
  const batteryOk =
    info !== null &&
    batteryRead &&
    (isMaxHeadset
      ? batteryBuds.every((bud) => atThreshold(bud.value))
      : atThreshold(info.batteryAgent) &&
        atThreshold(info.batteryPartner) &&
        batteryBuds.every((bud) => atThreshold(bud.value)));
  const batteryMissing = batteryBuds.filter((bud) => bud.value === null);
  const batteryLow = batteryBuds.filter(
    (bud) => bud.value !== null && bud.value < MIN_BATTERY,
  );
  const batteryReadAt =
    info && info.batteryUpdatedAt > 0
      ? new Date(info.batteryUpdatedAt).toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        })
      : null;
  const batteryLevels = batteryBuds
    .map((bud) =>
      t("firmware.batteryLevel", {
        label: bud.label,
        value: bud.value === null ? t("common.unknown") : `${bud.value}%`,
      }),
    )
    .join(" · ");
  const batteryDetail: ReactNode = !session ? (
    t("firmware.connectFirst")
  ) : !info ? (
    t("firmware.needsTbConnection")
  ) : batteryOk ? (
    batteryReadAt ? (
      t("firmware.batteryReadAt", { levels: batteryLevels, time: batteryReadAt })
    ) : (
      batteryLevels
    )
  ) : (
    <>
      {!batteryRead || batteryMissing.length === batteryBuds.length
        ? t("firmware.batteryNoReading")
        : batteryMissing.length > 0
          ? t("firmware.batteryMissingDetail", {
              levels: batteryLevels,
              buds: batteryMissing
                .map((bud) => bud.label)
                .join(t("firmware.listAnd")),
            })
          : batteryLow.length > 0
            ? t("firmware.batteryLowDetail", {
                levels: batteryLevels,
                buds: batteryLow
                  .map((bud) => bud.label.toLowerCase())
                  .join(t("firmware.listAnd")),
                min: MIN_BATTERY,
              })
            : t("firmware.batteryNeedVerified", { levels: batteryLevels })}{" "}
      {!locked && (
        <button
          type="button"
          className="inline-flex items-center gap-1 font-medium text-teal hover:underline disabled:opacity-60"
          disabled={pending.battery}
          onClick={() => void refreshBattery()}
        >
          {pending.battery ? t("common.reading") : t("firmware.refreshBattery")}
        </button>
      )}
    </>
  );
  const projectMatch = pkg
    ? checkFotaProjectMatch(
        info?.firmwareVersion,
        pkg.version,
        file?.name ?? otaResult?.project ?? null,
        info?.fotaCompany,
        recoveryText,
      )
    : null;
  const projectOk = Boolean(pkg && projectMatch?.ok);
  // The chip family comes from what the earbuds report, then from the project they report.
  // The model card's display label is deliberately not an input (see resolveDeviceChipFamily).
  // The project can also come from the company tag alone (no version string), which only the
  // project check resolves. During a typed recovery the earbuds report no project at all, so
  // the one the user confirmed stands in for it.
  const deviceChipFamily = info
    ? resolveDeviceChipFamily({
        reported: [info.sdkVersion, info.fotaModule, ...info.buildInfo],
        project: deviceProjectForChipCheck({ connectedProject, projectMatch }),
      }).family
    : "unknown";
  const isDeviceAb1562 = deviceChipFamily === "AB1562";
  const chipOk = isPackageChipAccepted({ deviceFamily: deviceChipFamily, isMaxHeadset, pkg });
  // Offered only when the earbuds reported no model at all and the package names one.
  const recoveryToken =
    yfy && projectMatch && !projectMatch.deviceProject
      ? (projectMatch.recoveryToken ?? null)
      : null;
  const recoveryModelName = recoveryToken
    ? (SUPPORTED_MODELS.find((m) => m.yfyProject === recoveryToken)?.name ??
      (catalogEntry && catalogEntry.targetProject === recoveryToken
        ? modelName(catalogEntry.modelId)
        : null))
    : null;
  // Which flasher runs, or why none may: a single image must never stand in for a pair.
  const flashPlan = planYfyFlash({
    deviceProject: projectMatch?.deviceProject ?? connectedProject,
    packageProject: projectMatch?.pkgProject ?? null,
    isMaxHeadset,
    isDeviceAb1562,
    partnerLinked: linked,
    hasLeftRightPair: Boolean(dualSideData),
    fileName: file?.name ?? null,
    pkg,
    packageWithheld: isWithheldFirmwareSha(pkg?.headerSha256),
    transport: yfy?.kind ?? null,
    hostOs: detectHostOs(),
  });
  const bleOnIos = isBleFlashOnIos({
    transport: yfy?.kind ?? null,
    hostOs: detectHostOs(),
  });
  const flashPlanMessage = flashPlan.ok
    ? null
    : flashPlan.refusal === "ble-ios"
      ? t("firmware.gateBleIos")
      : flashPlan.refusal === "withheld-build"
      ? t("firmware.gateWithheldBuild")
      : flashPlan.refusal === "side-specific-file"
      ? t(
          flashPlan.side === "right"
            ? "firmware.gateSideSpecificRight"
            : "firmware.gateSideSpecificLeft",
        )
      : flashPlan.refusal === "dual-cup-needs-pair"
        ? t("firmware.gateDualCupNeedsPair")
        : flashPlan.refusal === "dual-cup-needs-partner"
          ? t("firmware.gateDualCupNeedsPartner")
          : t("firmware.gatePairNeedsPartner");
  // H23 .50 outside the vendor's manifest (the official file on a .41 unit, or the one-byte
  // iOS 27 candidate): tester session, layout check passed, explicit opt-in. Versions the
  // manifest lists never need this. The package loaded must be the one the tester flag is for.
  const maxOverrideCandidate =
    maxTesterTarget !== null &&
    isOfficialMaxOverrideCandidate(
      {
        testerEnabled: true,
        isMaxHeadset,
        project: connectedProject,
        module: info?.fotaModule,
        firmwareVersion: info?.firmwareVersion,
      },
      maxTesterTarget,
    );
  const guardTarget = pinnedMaxTargetFor(pkg);
  const layoutGuardRequired = requiresMaxLayoutGuard(pkg, info?.firmwareVersion, guardTarget);
  const layoutGuardOk =
    !layoutGuardRequired ||
    (maxOverrideCandidate &&
      guardTarget?.id === maxTesterTarget?.id &&
      maxOptIn &&
      Boolean(layoutResult?.ok));
  const shaOk = Boolean(pkg?.sha256Valid);
  const catalogOk =
    !catalogEntry?.sha256 ||
    (pkg
      ? pkg.headerSha256.toLowerCase() === catalogEntry.sha256.toLowerCase()
      : false);
  const pairValidation = dualSideData
    ? validateLeftRightPair({
        leftPkg: dualSideData.leftPkg,
        rightPkg: dualSideData.rightPkg,
        leftName: dualSideData.leftName,
        rightName: dualSideData.rightName,
        device: yfy
          ? {
              deviceFamily: deviceChipFamily,
              deviceChipIds: [info?.fotaModule, info?.sdkVersion].filter(Boolean).join(" "),
              deviceVersion: info?.firmwareVersion,
              deviceCompany: info?.fotaCompany,
              isMaxHeadset,
              recoveryConfirmation: recoveryText,
            }
          : null,
        isWithheld: isWithheldFirmwareSha,
      })
    : null;
  const pairOk = !dualSideData || Boolean(pairValidation?.ok);
  const packageLoading = Boolean(fetching || otaDownloading || parsing);
  const allOk =
    !packageLoading &&
    Boolean(yfy) &&
    (isMaxHeadset || linked) &&
    batteryOk &&
    chipOk &&
    projectOk &&
    flashPlan.ok &&
    layoutGuardOk &&
    shaOk &&
    catalogOk &&
    pairOk;

  /**
   * Cancel active FOTA transaction so the next attempt starts clean:
   * - `libfota1562` (AB1561M / AB1562 / AB1563): plain `0x05` `0x1C03 [7, 1, 0xFF, reason]`
   * - `libfota1568` (AB1568 / AB157x): `0x15`-headed `0x1C03 [7, 1 = Single / 3 = TWS, reason]`
   */
  const sendCancel = async (reason: 0 | 1) => {
    if (!yfy) return;
    try {
      const stopFrame = isDeviceAb1562
        ? buildRaceFrame(
            RACE_CMD.FOTA_STOP,
            new Uint8Array([0x07, 0x01, 0xff, reason]),
          )
        : asFotaFrame(
            buildRaceFrame(
              RACE_CMD.FOTA_STOP,
              new Uint8Array([0x07, isMaxHeadset ? 0x01 : 0x03, reason]),
            ),
          );
      await yfy.race.request(
        stopFrame,
        (f) => f.cmd === RACE_CMD.FOTA_STOP && f.type !== 0x5a,
        3000,
      );
    } catch {
      // best effort — the buds also drop the transaction when they reboot
    }
  };

  const startFlash = async () => {
    if (!yfy || !data || !allOk || !ack) return;
    if (
      reinstallVersion &&
      (!yfy.info.firmwareVersion ||
        !sameFlyccReleaseVersion(yfy.info.firmwareVersion, reinstallVersion))
    ) {
      toast({
        tone: "error",
        title: t("firmware.pairBlockedTitle"),
        body: t("firmware.reinstallVersionChanged"),
      });
      return;
    }
    if (identityCheckRunning()) {
      // The iPhone identity check is still reading from the buds. It stops by itself
      // once the lock is on, but the update should not start while it holds the link.
      toast({
        tone: "info",
        title: t("firmware.identityCheckRunningTitle"),
        body: t("firmware.identityCheckRunningBody"),
      });
      return;
    }
    loadSeqRef.current++;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    flashSessionRef.current = yfy.id;
    setFlash({
      phase: "flashing",
      progress: { stage: "preflight", percent: 0, message: t("firmware.statusStarting") },
    });
    let last: FotaProgress | null = null;
    // 865.10 installs reset the Bluetooth name (and some builds the serial);
    // remember them so the Identity tab can offer a one-click restore.
    rememberIdentity(yfy.info.bluetoothName ?? null, yfy.info.serial ?? null);
    // Snapshot the current session without adding any preflight reads. Publish
    // the offer only after a successful firmware commit, never for a chime pack.
    settingsSavedRef.current = false;
    const snapshot = yfy.kind !== "demo" && pkg && !isRofsOnlyFotaPackage(pkg)
      ? capturePreFlashSettings(yfy.info, yfy.settings)
      : null;
    try {
      const flashOpts = {
        signal: ctrl.signal,
        minBatteryPercent: MIN_BATTERY,
        expectedDeviceVersion: yfy.info.firmwareVersion,
        expectedDeviceCompany: yfy.info.fotaCompany,
        fallbackPkgHint: file?.name ?? otaResult?.project ?? null,
        recoveryProjectConfirmation: recoveryText,
        onProgress: (p: FotaProgress) => {
          last = p;
          setFlash((prev) =>
            prev.phase === "flashing" || prev.phase === "committing"
              ? { ...prev, progress: p }
              : prev,
          );
        },
      };
      // The route was fixed by `planYfyFlash`. A refusal never gets here: `allOk` includes
      // `flashPlan.ok`, which is also what lets `flashPlan.route` type-check below.
      const peer = yfy.info.peer;
      if (layoutGuardRequired && flashPlan.route !== "single-unit") {
        throw new Error(t("firmware.maxLayoutNeedsTester"));
      }
      // A two-cup headset reports one battery level; earbuds report one per bud.
      const pairBatteries = isMaxHeadset
        ? batteryBuds
        : [
            { label: "Primary", value: yfy.info.batteryAgent },
            { label: "Partner", value: yfy.info.batteryPartner },
          ];
      const { commit } =
        flashPlan.route === "left-right-pair"
          ? await (async () => {
              if (!dualSideData || !peer) {
                throw new Error(t("firmware.gatePairNeedsPartner"));
              }
              // Never guess: writing the left image to the right bud (or the
              // reverse) is not recoverable from the app.
              const sides = assignLeftRightImages(
                await yfy.race.getAudioChannel(1500),
                dualSideData,
              );
              const unit = flashPlan.dualCup ? "cup" : "bud";
              return flashYfy1562TwsFota(
                yfy.race,
                sides.agent,
                sides.partner,
                peer,
                pairBatteries,
                {
                  ...flashOpts,
                  agentLabel: `${sides.agentSide} ${unit}`,
                  partnerLabel: `${sides.partnerSide} ${unit}`,
                },
              );
            })()
          : flashPlan.route === "single-unit"
            ? await flashSingleFota(
                yfy.race,
                data,
                yfy.info.batteryAgent ?? yfy.info.batteryLeft,
                {
                  ...flashOpts,
                  allowNonAB1571: true,
                  singleProtocol: isDeviceAb1562 || layoutGuardRequired ? "ab1562" : "auto",
                  // Read again inside the flasher, after the partition query and before any erase.
                  ...(layoutGuardRequired && guardTarget ? { maxLayoutGuard: guardTarget } : {}),
                },
              )
            : flashPlan.route === "same-image-both-buds"
              ? await (async () => {
                  if (!peer) throw new Error(t("firmware.gatePairNeedsPartner"));
                  return flashYfy1562TwsFota(
                    yfy.race,
                    data,
                    data,
                    peer,
                    pairBatteries,
                    flashOpts,
                  );
                })()
              : await flashTwsFota(
                  yfy.race,
                  data,
                  yfy.info.batteryAgent,
                  yfy.info.batteryPartner,
                  flashOpts,
                );
      // Commit & reboot immediately after integrity passes so the earbuds'
      // FOTA transaction never times out waiting for a second manual button click.
      setFlash({
        phase: "committing",
        progress: last ?? {
          stage: "committing",
          percent: 98,
          message: isMaxHeadset
            ? t("firmware.statusCommittingHeadset")
            : t("firmware.statusCommittingBoth"),
        },
      });
      await commit();
      if (snapshot) {
        settingsSavedRef.current = savePreFlashSettings(snapshot, yfy.info, Date.now(), yfy.id);
      }
      const rofsOnly = isRofsOnlyFotaPackage(pkg);
      const rofsSuffix = rofsOnly ? ` ${t("firmware.statusRofsNote")}` : "";
      setFlash({
        phase: "done",
        after: {
          headset: isMaxHeadset,
          chimePackOnly: rofsOnly,
          settingsSaved: settingsSavedRef.current,
        },
        progress: {
          stage: "complete",
          percent: 100,
          message:
            t(
              isMaxHeadset
                ? rofsOnly
                  ? "firmware.statusDoneChimeHeadset"
                  : "firmware.statusDoneFirmwareHeadset"
                : rofsOnly
                  ? "firmware.statusDoneChimeBuds"
                  : "firmware.statusDoneFirmwareBuds",
            ) + rofsSuffix,
        },
      });
      toast({
        tone: "success",
        title: rofsOnly
          ? t("firmware.toastChimeInstalled")
          : t("firmware.toastFirmwareInstalled"),
        body: rofsOnly
          ? t("firmware.toastRofsBody")
          : isMaxHeadset
            ? t("firmware.toastHeadsetBody")
            : t("firmware.toastBudsBody"),
      });
    } catch (e) {
      const cancelled = ctrl.signal.aborted;
      await sendCancel(cancelled ? 0 : 1);
      setFlash({
        phase: "error",
        message: cancelled
          ? t("firmware.statusCancelled")
          : errorMessage(e),
        progress: last,
      });
    } finally {
      abortRef.current = null;
    }
  };

  const commitNow = async () => {
    if (flash.phase !== "staged") return;
    const { commit } = flash;
    setFlash({ phase: "committing", progress: flash.progress });
    try {
      await commit();
      const rofsOnly = isRofsOnlyFotaPackage(pkg);
      setFlash({
        phase: "done",
        after: {
          headset: isMaxHeadset,
          chimePackOnly: rofsOnly,
          settingsSaved: settingsSavedRef.current,
        },
        progress: {
          stage: "complete",
          percent: 100,
          message: rofsOnly
            ? t("firmware.statusCommittedChime")
            : t("firmware.statusCommitted"),
        },
      });
      toast({
        tone: "success",
        title: rofsOnly
          ? t("firmware.toastChimeCommitted")
          : t("firmware.toastFirmwareCommitted"),
        body: t("firmware.toastWillReboot"),
      });
    } catch (e) {
      setFlash({
        phase: "error",
        message: errorMessage(e),
        progress: flash.progress,
      });
    }
  };

  const cancelStaged = async () => {
    await sendCancel(0);
    setFlash({ phase: "idle" });
    toast({ tone: "info", title: t("firmware.toastStagedDiscarded") });
  };

  const progress = flash.phase === "idle" ? null : flash.progress;
  const curStep = progress ? stepIndex(progress.stage) : -1;

  const loadButton = (
    entry: CommunityFirmwareEntry,
    size?: "sm" | "lg",
    className?: string,
  ) => {
    const mine = fetching?.id === entry.id;
    const loaded = hr
      ? hrCatalogPkg?.entry.id === entry.id
      : huilian
        ? huilianCatalogPkg?.entry.id === entry.id
        : catalogEntry?.id === entry.id && pkg !== null;
    const compatible = isEntryCompatible(entry);
    const entryTarget =
      entry.hrDeviceType ??
      entry.huilianProductMode ??
      entry.targetProject ??
      modelOf(entry.modelId)?.yfyProject;
    const pct =
      mine && fetching.total > 0
        ? Math.round((fetching.loaded / fetching.total) * 100)
        : null;
    if (!compatible) {
      return (
        <span
          className={cx("badge badge-warn", className)}
          title={`This build targets ${entryTarget ?? entry.modelId}, while your earbuds are ${connectedFilterLabel ?? "another chipset"}. Cross-model flashing is blocked for safety.`}
        >
          <ShieldAlert size={12} />{" "}
          {t("firmware.forOtherModel", {
            model: entry.hrDeviceType
              ? entry.hrDeviceType
              : entry.huilianProductMode
                ? `Huilian ${entry.huilianProductMode}`
                : `${modelName(entry.modelId).replace(/^AirPods /, "")}${entryTarget ? ` (${entryTarget})` : ""}`,
          })}
        </span>
      );
    }
    return (
      <Button
        variant={loaded || !entry.recommended ? "secondary" : "primary"}
        size={size}
        icon={loaded ? CircleCheck : CloudDownload}
        loading={mine || (parsing && catalogEntry?.id === entry.id)}
        disabled={(!loaded && catalogLocked) || (fetching !== null && !mine)}
        className={className}
        onClick={() =>
          loaded
            ? flashRef.current?.scrollIntoView({
                behavior: "smooth",
                block: "start",
              })
            : void loadFromCatalog(entry)
        }
      >
        {mine
          ? t("firmware.loadingPct", { pct: pct !== null ? ` ${pct}%` : "…" })
          : loaded
            ? t("firmware.loadedGoToFlash")
            : t("firmware.loadAndVerify")}
      </Button>
    );
  };

  return (
    <div className="grid grid-cols-1 gap-6">
      <PostFlashRestore />
      {info?.isUnpatched86510 && (
        <div className="notice notice-warn">
          <TriangleAlert size={17} className="mt-0.5 flex-none" />
          <div>
            <div className="font-medium text-[#f6d48f]">
              {t("firmware.unpatchedTitle")}
            </div>
            <div className="mt-0.5 opacity-85">
              {t("firmware.unpatchedBody")}
            </div>
          </div>
        </div>
      )}

      {bluetrum && (
        <div ref={flashRef} className="scroll-mt-24">
          <BluetrumFotaCard />
        </div>
      )}

      {huilian && (
        <div ref={flashRef} className="scroll-mt-24">
          <HuilianFotaCard
            catalogLoading={Boolean(fetching)}
            catalogPackage={huilianCatalogPkg}
            onClearCatalogPackage={() => setHuilianCatalogPkg(null)}
          />
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
        {/* Installed */}
        <Card
          icon={Cpu}
          eyebrow={t("firmware.installedEyebrow")}
          title={t("firmware.currentFirmware")}
          className="self-start lg:sticky lg:top-[88px]"
        >
          {view ? (
            <>
              <div className="flex items-center gap-4">
                <ModelIcon
                  glyph={view.iconSvg}
                  family={view.family}
                  size={64}
                  logo
                />
                <div className="min-w-0">
                  <div className="text-[13px] text-ink-3">{view.modelName}</div>
                  <div className="mt-1 font-mono text-[24px] leading-none tracking-[-0.01em] break-all">
                    {view.firmware ?? "unknown"}
                  </div>
                </div>
              </div>
              <dl className="kv mt-5">
                {huilian ? (
                  <>
                    <dt>{t("firmware.chip")}</dt>
                    <dd>{huilian.info.chipModel}</dd>
                    <dt>{t("firmware.product")}</dt>
                    <dd>{huilian.info.productModel}</dd>
                    <dt>{t("firmware.protocol")}</dt>
                    <dd>StarFun 0xC0 · SPP 0x1101</dd>
                  </>
                ) : hr ? (
                  <>
                    <dt>{t("firmware.chip")}</dt>
                    <dd>{hr.info.chipModel}</dd>
                    {hr.info.hardwareVersion && (
                      <>
                        <dt>{t("firmware.hardware")}</dt>
                        <dd>{hr.info.hardwareVersion}</dd>
                      </>
                    )}
                    {hr.info.otaVersion && (
                      <>
                        <dt>{t("firmware.otaVersion")}</dt>
                        <dd>{hr.info.otaVersion}</dd>
                      </>
                    )}
                    <dt>{t("firmware.protocol")}</dt>
                    <dd>BullSuper AT · SPP 0x1101</dd>
                  </>
                ) : bluetrum ? (
                  <>
                    <dt>{t("firmware.chip")}</dt>
                    <dd>{bluetrum.info.chipModel}</dd>
                    {bluetrum.info.fotVersionCode !== null && (
                      <>
                        <dt>{t("firmware.otaVersion")}</dt>
                        <dd>
                          0x{bluetrum.info.fotVersionCode.toString(16).padStart(4, "0").toUpperCase()}
                        </dd>
                      </>
                    )}
                    <dt>{t("btFota.dualBudOta")}</dt>
                    <dd>
                      {bluetrum.info.fot?.superTws
                        ? "FOT_SUPER_TWS"
                        : t("common.notReported")}
                    </dd>
                    <dt>{t("firmware.protocol")}</dt>
                    <dd>Bluetrum FOT · SPP 0x1101</dd>
                  </>
                ) : (
                  <>
                    <dt>{t("firmware.project")}</dt>
                    <dd>{urls?.project ?? "—"}</dd>
                    <dt>{t("firmware.chip")}</dt>
                    <dd>{urls?.chip ?? "—"}</dd>
                    <dt>{t("firmware.sdk")}</dt>
                    <dd>{info?.sdkVersion ?? "—"}</dd>
                    {info && info.buildInfo.length > 0 && (
                      <>
                        <dt>{t("firmware.build")}</dt>
                        <dd>{info.buildInfo.join(" · ")}</dd>
                      </>
                    )}
                    {urls && (
                      <>
                        <dt>{t("firmware.flyccFeed")}</dt>
                        <dd className="!text-[11.5px] text-ink-2">
                          {urls.manifestUrl}
                        </dd>
                      </>
                    )}
                  </>
                )}
              </dl>

              {yfy && info?.firmwareVersion && (
                <div className="mt-5 border-t border-line pt-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="eyebrow flex items-center gap-1.5">
                      <CloudDownload size={12} /> {t("firmware.officialFlyccOta")}
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={otaResult ? RefreshCw : CloudDownload}
                      loading={otaChecking}
                      disabled={locked || otaChecking || Boolean(otaDownloading)}
                      onClick={() => void runFlyccOtaCheck()}
                    >
                      {otaChecking
                        ? t("common.checking")
                        : otaResult
                          ? t("common.recheck")
                          : t("firmware.checkOfficialUpdate")}
                    </Button>
                  </div>

                  {!otaResult && !otaError && (
                    <p className="mt-2 text-[12.5px] leading-relaxed text-ink-3">
                      {t("firmware.officialCheckHint", {
                        project: urls?.project ?? info.firmwareVersion,
                      })}
                    </p>
                  )}

                  {otaError && (
                    <div className="notice notice-bad mt-3 text-[12.5px]">
                      <TriangleAlert size={15} className="mt-0.5 flex-none" />
                      <span>{otaError}</span>
                    </div>
                  )}

                  {otaResult && (
                    <div className="mt-3 rounded-xl border border-line bg-well px-3 py-2.5 text-[12.5px]">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-medium text-ink">
                          {otaResult.isUpdateAvailable
                            ? t("firmware.officialUpdateAvailable")
                            : t("firmware.officialServerChecked")}
                        </div>
                        <span
                          className={cx(
                            "badge",
                            otaResult.isUpdateAvailable ? "badge-teal" : "badge-ok",
                          )}
                        >
                          {otaResult.latestVersion ?? t("firmware.upToDate")}
                        </span>
                      </div>
                      <div className="mt-1 text-[12px] text-ink-3">
                        {t("firmware.project")}{" "}
                        <span className="font-mono text-ink-2">{otaResult.project}</span>
                        {" · "}
                        {otaResult.mode === "dual-lr"
                          ? t("firmware.pkgDualLr")
                          : otaResult.mode === "single-rofs"
                            ? t("firmware.pkgSingleRofs")
                            : t("firmware.pkgUnifiedTws")}
                        {otaResult.releaseNotes ? ` · ${otaResult.releaseNotes}` : ""}
                      </div>
                      {otaResult.files.length > 0 && (
                        <div className="mt-2.5">
                          <Button
                            size="sm"
                            variant={otaResult.isUpdateAvailable ? "primary" : "secondary"}
                            icon={CloudDownload}
                            loading={Boolean(otaDownloading)}
                            disabled={locked || Boolean(fetching) || Boolean(otaDownloading)}
                            onClick={() => void downloadOfficialFlycc(otaResult)}
                          >
                            {otaDownloading
                              ? t("firmware.downloading", {
                                  label: otaDownloading.label,
                                  pct:
                                    otaDownloading.total > 0
                                      ? ` ${Math.round((otaDownloading.loaded / otaDownloading.total) * 100)}%`
                                      : "…",
                                })
                              : otaResult.reinstallAvailable
                                ? t("firmware.reflashSameVersion")
                                : otaResult.mode === "dual-lr"
                                  ? t("firmware.downloadOfficialLr")
                                  : t("firmware.downloadOfficialSingle")}
                          </Button>
                        </div>
                      )}
                      {otaDownloading && (
                        <ProgressBar
                          className="mt-2.5 !h-1.5"
                          percent={
                            otaDownloading.total > 0
                              ? (otaDownloading.loaded / otaDownloading.total) * 100
                              : 10
                          }
                          animated
                        />
                      )}
                    </div>
                  )}

                  {maxOverrideCandidate && (
                    <MaxOverrideCard
                      target={maxTesterTarget ?? undefined}
                      current={info.firmwareVersion}
                      locked={locked}
                      checking={layoutChecking}
                      verdict={layoutResult}
                      error={layoutError}
                      optIn={maxOptIn}
                      onOptIn={setMaxOptIn}
                      downloading={otaDownloading}
                      fetching={Boolean(fetching)}
                      onCheck={() => void runMaxLayoutCheck()}
                      onDownload={() => void downloadMaxOverride()}
                    />
                  )}
                </div>
              )}

              {yfy && isH25 && (
                <div className="mt-5 border-t border-line pt-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="eyebrow flex items-center gap-1.5">
                      <ShieldCheck size={12} /> {t("firmware.h25CupVersionsTitle")}
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={cupVersions ? RefreshCw : ShieldCheck}
                      loading={checkingCupVersions}
                      disabled={locked || checkingCupVersions}
                      onClick={() => void runCheckH25CupVersions()}
                    >
                      {checkingCupVersions
                        ? t("firmware.checkingCupVersions")
                        : cupVersions
                          ? t("firmware.reverify")
                          : t("firmware.checkCupVersions")}
                    </Button>
                  </div>

                  {!cupVersions && !cupVersionError && (
                    <p className="mt-2 text-[12.5px] leading-relaxed text-ink-3">
                      {t("firmware.h25CupVersionsHint")}
                    </p>
                  )}

                  {cupVersionError && (
                    <div className="notice notice-bad mt-3 text-[12.5px]">
                      <TriangleAlert size={15} className="mt-0.5 flex-none" />
                      <span>{cupVersionError}</span>
                    </div>
                  )}

                  {cupVersions && (
                    <div className="mt-3 rounded-xl border border-line bg-well px-3 py-2.5 text-[12.5px]">
                      <dl className="kv !text-[12px]">
                        {cupVersions.side ? (
                          <>
                            <dt>{t("firmware.cupLeftVersion")}</dt>
                            <dd className="font-mono">
                              {cupVersions.side === "left" || cupVersions.otherLinked
                                ? (cupVersions.left ?? "—")
                                : t("firmware.cupUnlinked")}
                            </dd>
                            <dt>{t("firmware.cupRightVersion")}</dt>
                            <dd className="font-mono">
                              {cupVersions.side === "right" || cupVersions.otherLinked
                                ? (cupVersions.right ?? "—")
                                : t("firmware.cupUnlinked")}
                            </dd>
                          </>
                        ) : (
                          <>
                            <dt>{t("firmware.cupConnectedVersion")}</dt>
                            <dd className="font-mono">{cupVersions.connected ?? "—"}</dd>
                            <dt>{t("firmware.cupOtherVersion")}</dt>
                            <dd className="font-mono">
                              {cupVersions.otherLinked
                                ? (cupVersions.other ?? "—")
                                : t("firmware.cupUnlinked")}
                            </dd>
                          </>
                        )}
                      </dl>
                      {cupVersions.connected && cupVersions.other && (
                        <div
                          className={cx(
                            "mt-2 inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium",
                            sameFlyccReleaseVersion(cupVersions.connected, cupVersions.other)
                              ? "border-ok/35 bg-ok/10 text-ok"
                              : "border-warn/40 bg-warn/15 text-warn",
                          )}
                        >
                          {sameFlyccReleaseVersion(cupVersions.connected, cupVersions.other) ? (
                            <>
                              <Check size={11} /> {t("firmware.cupsMatch")}
                            </>
                          ) : (
                            <>
                              <TriangleAlert size={11} /> {t("firmware.cupsMismatch")}
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {yfy && !isH25 && (
                <div className="mt-5 border-t border-line pt-4">
                  <div className="flex items-center justify-between gap-3">
                    <div className="eyebrow flex items-center gap-1.5">
                      <ShieldCheck size={12} /> {t("firmware.onBudSha256")}
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={verifyResult ? RefreshCw : ShieldCheck}
                      loading={verifying}
                      disabled={locked || verifying}
                      onClick={() => void runVerifyInstalled()}
                    >
                      {verifying
                        ? t("firmware.hashingFlash")
                        : verifyResult
                          ? t("firmware.reverify")
                          : t("firmware.verifySha256")}
                    </Button>
                  </div>

                  {!verifyResult && !verifyError && (
                    <p className="mt-2 text-[12.5px] leading-relaxed text-ink-3">
                      {t("firmware.verifyHint")}
                    </p>
                  )}

                  {verifyError && (
                    <div className="notice notice-bad mt-3 text-[12.5px]">
                      <TriangleAlert size={15} className="mt-0.5 flex-none" />
                      <span>{verifyError}</span>
                    </div>
                  )}

                  {verifyResult && (
                    <div className="mt-3 space-y-2.5">
                      <div
                        className={cx(
                          "rounded-xl border px-3 py-2.5 text-[12.5px] leading-snug",
                          verifyResult.status === "latest"
                            ? "border-ok/35 bg-ok/10 text-ink"
                            : verifyResult.status === "outdated-community" ||
                                verifyResult.status === "unrecognized"
                              ? "border-warn/35 bg-warn/10 text-ink"
                              : "border-line bg-well text-ink-2",
                        )}
                      >
                        <div className="flex items-start gap-2">
                          {verifyResult.status === "latest" ? (
                            <ShieldCheck
                              size={16}
                              className="mt-0.5 flex-none text-ok"
                            />
                          ) : verifyResult.status === "stock" ? (
                            <CircleCheck
                              size={16}
                              className="mt-0.5 flex-none text-teal"
                            />
                          ) : verifyResult.status === "unsupported" ? (
                            <ShieldAlert
                              size={16}
                              className="mt-0.5 flex-none text-ink-3"
                            />
                          ) : (
                            <TriangleAlert
                              size={16}
                              className="mt-0.5 flex-none text-warn"
                            />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="font-medium text-ink">
                              {verifyResult.status === "latest"
                                ? t("firmware.statusLatest")
                                : verifyResult.status === "outdated-community"
                                  ? t("firmware.statusOutdated")
                                  : verifyResult.status === "stock"
                                    ? t("firmware.statusStock")
                                    : verifyResult.status === "unrecognized"
                                      ? t("firmware.statusUnrecognized")
                                      : t("firmware.statusUnsupported")}
                            </div>
                            <div className="mt-0.5 text-ink-2">
                              {verifyResult.detail}
                            </div>
                            {verifyResult.partnerMatchesAgent !== null && (
                              <div
                                className={cx(
                                  "mt-1.5 inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium",
                                  verifyResult.partnerMatchesAgent
                                    ? "border-ok/35 bg-ok/10 text-ok"
                                    : "border-warn/40 bg-warn/15 text-warn",
                                )}
                              >
                                {verifyResult.partnerMatchesAgent ? (
                                  <>
                                    <Check size={11} /> {t("firmware.bothBudsMatch")}
                                  </>
                                ) : (
                                  <>
                                    <TriangleAlert size={11} /> Partner bud
                                    mismatch
                                  </>
                                )}
                              </div>
                            )}
                            {verifyResult.status !== "latest" &&
                              verifyResult.latestRecommended?.bundledUrl && (
                                <div className="mt-2.5">
                                  <Button
                                    size="sm"
                                    variant="primary"
                                    icon={Sparkles}
                                    disabled={catalogLocked || Boolean(fetching)}
                                    onClick={() =>
                                      void loadFromCatalog(
                                        verifyResult.latestRecommended!,
                                      )
                                    }
                                  >
                                    Load latest{" "}
                                    {
                                      splitVersion(
                                        verifyResult.latestRecommended.version,
                                      ).code
                                    }
                                  </Button>
                                </div>
                              )}
                          </div>
                        </div>
                      </div>

                      {(verifyResult.cm4Sha256 || verifyResult.rofsSha256) && (
                        <details className="rounded-xl border border-line bg-well px-3 py-2 text-[12px]">
                          <summary className="cursor-pointer select-none font-medium text-ink-2">
                            {t("firmware.partitionDigests")}
                          </summary>
                          <div className="mt-2 space-y-1.5 font-mono text-[11.5px]">
                            {verifyResult.cm4Sha256 && (
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-ink-3">CM4</span>
                                <span className="truncate text-ink-2">
                                  {verifyResult.cm4Sha256.slice(0, 12)}…
                                  {verifyResult.cm4Sha256.slice(-8)}
                                </span>
                                <button
                                  type="button"
                                  className="inline-flex items-center gap-1 rounded-md border border-line px-1.5 py-0.5 text-[11px] text-ink-3 hover:text-ink"
                                  onClick={() =>
                                    void copyHash("CM4", verifyResult.cm4Sha256!)
                                  }
                                >
                                  {copiedHash === "CM4" ? (
                                    <Check size={11} className="text-ok" />
                                  ) : (
                                    <Copy size={11} />
                                  )}
                                  Copy
                                </button>
                              </div>
                            )}
                            {verifyResult.rofsSha256 && (
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-ink-3">ROFS</span>
                                <span className="truncate text-ink-2">
                                  {verifyResult.rofsSha256.slice(0, 12)}…
                                  {verifyResult.rofsSha256.slice(-8)}
                                </span>
                                <button
                                  type="button"
                                  className="inline-flex items-center gap-1 rounded-md border border-line px-1.5 py-0.5 text-[11px] text-ink-3 hover:text-ink"
                                  onClick={() =>
                                    void copyHash(
                                      "ROFS",
                                      verifyResult.rofsSha256!,
                                    )
                                  }
                                >
                                  {copiedHash === "ROFS" ? (
                                    <Check size={11} className="text-ok" />
                                  ) : (
                                    <Copy size={11} />
                                  )}
                                  Copy
                                </button>
                              </div>
                            )}
                          </div>
                        </details>
                      )}
                    </div>
                  )}
                </div>
              )}

              {yfy?.kind === "webbluetooth" && bleOnIos && (
                <div className="notice notice-warn mt-4 text-[12.5px]">
                  <Bluetooth size={15} className="mt-0.5 flex-none" />
                  <span>{t("firmware.gateBleIos")}</span>
                </div>
              )}
              {yfy?.kind === "webbluetooth" && !bleOnIos && (
                <div className="notice notice-warn mt-4 text-[12.5px]">
                  <Bluetooth size={15} className="mt-0.5 flex-none" />
                  <span>
                    Connected over <strong>BLE GATT (Beta)</strong>. Settings,
                    EQ, and SHA-256 verification work over BLE; for full 1.6 MB
                    firmware flashing, use standard Bluetooth RFCOMM when
                    available.
                  </span>
                </div>
              )}
            </>
          ) : (
            <p className="text-[13.5px] text-ink-3">
              {t("firmware.offlineHint")}
            </p>
          )}
        </Card>

        {/* Catalog */}
        <Card
          icon={Layers}
          eyebrow={
            connectedFilterLabel
              ? t("firmware.catalogMatchedEyebrow", { target: connectedFilterLabel })
              : t("firmware.catalogEyebrow")
          }
          title={t("firmware.catalogTitle")}
          actions={
            <span className="badge font-mono text-[11px]">
              {visibleCatalog.length}{" "}
              {visibleCatalog.length === 1 ? "build" : "builds"}
            </span>
          }
        >
          {catalogModels.length > 1 && (
            <div className="scroll-row mb-3.5 flex items-center gap-1.5 border-b border-line pb-3.5 sm:flex-wrap">
              <button
                type="button"
                onClick={() => setModelFilter("all")}
                className={cx(
                  "rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                  modelFilter === "all"
                    ? "border-coral/50 bg-coral/15 text-ink"
                    : "border-line bg-well text-ink-3 hover:text-ink-2",
                )}
              >
                {connectedFilterLabel
                  ? t("firmware.forMyBuds", { target: connectedFilterLabel })
                  : t("firmware.allModels")}
              </button>
              {catalogModels.map((mid) => {
                const m = modelOf(mid);
                const label = (m?.name ?? mid).replace(/^AirPods /, "");
                return (
                  <button
                    key={mid}
                    type="button"
                    onClick={() => setModelFilter(mid)}
                    className={cx(
                      "rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                      modelFilter === mid
                        ? "border-coral/50 bg-coral/15 text-ink"
                        : "border-line bg-well text-ink-3 hover:text-ink-2",
                    )}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          )}
          {visibleCatalog.length === 0 ? (
            <div className="notice notice-info">
              <ShieldAlert size={16} className="mt-0.5 flex-none" />
              <span>
                No catalog builds match{" "}
                <strong className="font-mono text-ink">
                  {connectedFilterLabel}
                </strong>{" "}
                yet. Builds for other chipsets or models are hidden to prevent
                accidental cross-model flashing.
              </span>
            </div>
          ) : (
          <div className="max-h-[540px] space-y-4 overflow-y-auto overscroll-contain pr-2">
            {(
              [
                {
                  key: "recommended",
                  label: t("firmware.recommended"),
                  items: recommendedCatalog,
                  accent: true,
                },
                {
                  key: "official",
                  label: t("firmware.officialStockRevert"),
                  items: officialCatalog,
                  accent: false,
                },
                {
                  key: "other",
                  label: t("firmware.otherCommunityMods"),
                  items: otherModCatalog,
                  accent: false,
                },
              ] as const
            )
              .filter((group) => group.items.length > 0)
              .map((group) => (
                <div key={group.key} className="space-y-1.5">
                  <div className="eyebrow">{group.label}</div>
                  <div
                    className={cx(
                      "overflow-hidden rounded-xl border",
                      group.accent
                        ? "border-coral/35 bg-gradient-to-br from-coral/[0.06] via-well to-teal/[0.04]"
                        : "border-line bg-well",
                    )}
                  >
                    {group.items.map((fw, idx) => {
                      const model = modelOf(fw.modelId);
                      const { code, subtitle } = splitVersion(fw.version);
                      const open = Boolean(expandedFwIds[fw.id]);
                      return (
                        <div
                          key={fw.id}
                          className={cx(
                            idx > 0 &&
                              (group.accent
                                ? "border-t border-coral/20"
                                : "border-t border-line"),
                          )}
                        >
                          <div
                            role="button"
                            tabIndex={0}
                            aria-expanded={open}
                            onClick={() => toggleFwExpanded(fw.id)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                toggleFwExpanded(fw.id);
                              }
                            }}
                            className="flex cursor-pointer flex-col gap-2 px-3 py-2.5 transition-colors hover:bg-white/[0.03] sm:flex-row sm:items-center"
                          >
                            <div className="flex min-w-0 flex-1 items-start gap-2">
                              <ChevronRight
                                size={15}
                                className={cx(
                                  "mt-0.5 flex-none text-ink-3 transition-transform duration-150",
                                  open && "rotate-90 text-ink",
                                )}
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <span className="font-mono text-[13px] font-medium text-ink">
                                    {code}
                                  </span>
                                  {fw.recommended && <RecommendedBadge />}
                                  <span
                                    className={cx(
                                      "badge",
                                      fw.channel === "official"
                                        ? "badge-teal"
                                        : "badge-coral",
                                    )}
                                  >
                                    {fw.channel === "official"
                                      ? t("firmware.badgeOfficial")
                                      : t("firmware.badgeMod")}
                                  </span>
                                  {fw.experimental && (
                                    <span className="badge badge-warn">
                                      {t("firmware.badgeBeta")}
                                    </span>
                                  )}
                                  {model && (
                                    <ChipBadge
                                      family={model.chipset}
                                      label={model.name.replace(/^AirPods /, "")}
                                    />
                                  )}
                                </div>
                                <div className="mt-0.5 truncate text-[12px] text-ink-3">
                                  {subtitle ?? fw.notes}
                                </div>
                                <FirmwareAdvisories
                                  advisories={fw.advisories}
                                  className="mt-1.5"
                                />
                              </div>
                            </div>
                            <div
                              className="flex flex-none items-center gap-1.5 pl-6 sm:pl-0"
                              onClick={(e) => e.stopPropagation()}
                              onKeyDown={(e) => e.stopPropagation()}
                            >
                              {hasBundledBinary(fw) ? (
                                loadButton(fw, "sm")
                              ) : (
                                <Button
                                  size="sm"
                                  icon={FileUp}
                                  onClick={() =>
                                    flashRef.current?.scrollIntoView({
                                      behavior: "smooth",
                                      block: "start",
                                    })
                                  }
                                >
                                  {t("firmware.useCustomUploader")}
                                </Button>
                              )}
                            </div>
                          </div>

                          {fetching?.id === fw.id && (
                            <div className="px-3 pb-2.5">
                              <ProgressBar
                                className="!h-1.5"
                                percent={
                                  fetching.total
                                    ? (fetching.loaded / fetching.total) * 100
                                    : 8
                                }
                                animated
                              />
                            </div>
                          )}

                          {open && (
                            <div className="border-t border-line/60 bg-black/20 px-4 py-3 text-[12.5px]">
                              <p className="leading-relaxed text-ink-3">
                                {fw.notes}
                              </p>
                              {fw.features.length > 0 && (
                                <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1">
                                  {fw.features.map((f) => (
                                    <span
                                      key={f}
                                      className="text-[11.5px] text-ink-2 before:mr-1.5 before:text-ink-3 before:content-['·']"
                                    >
                                      {f}
                                    </span>
                                  ))}
                                </div>
                              )}
                              {fw.releaseNotes &&
                                fw.releaseNotes.length > 0 && (
                                  <div className="mt-3 space-y-2 rounded-lg border border-line bg-well px-3 py-2.5">
                                    {fw.releaseNotes.map((sec) => (
                                      <div key={sec.title}>
                                        <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-ink-3">
                                          {sec.title}
                                        </div>
                                        <ul className="mt-1 space-y-0.5">
                                          {sec.items.map((it) => (
                                            <li
                                              key={it}
                                              className="text-[12px] leading-relaxed text-ink-2 before:mr-1.5 before:text-ink-3 before:content-['·']"
                                            >
                                              {it}
                                            </li>
                                          ))}
                                        </ul>
                                      </div>
                                    ))}
                                  </div>
                                )}
                              {fw.chimePreviews &&
                                fw.chimePreviews.length > 0 && (
                                  <ChimeAudition
                                    previews={fw.chimePreviews}
                                    player={chimes}
                                  />
                                )}
                              <div className="mt-3 flex flex-wrap items-center gap-2">
                                {fw.sha256 && (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    icon={Copy}
                                    title={fw.sha256}
                                    onClick={async () => {
                                      if (await copyText(fw.sha256!))
                                        toast({
                                          tone: "info",
                                          title: t("firmware.toastShaCopied"),
                                        });
                                    }}
                                  >
                                    SHA-256 {fw.sha256.slice(0, 8)}…
                                  </Button>
                                )}
                                {fw.officialUrl && (
                                  <a
                                    className="btn btn-ghost btn-sm"
                                    href={fw.officialUrl}
                                    target="_blank"
                                    rel="noreferrer"
                                  >
                                    {fw.channel === "official" ? (
                                      <>
                                        <Download size={13} /> Vendor mirror
                                      </>
                                    ) : (
                                      <>
                                        <ExternalLink size={13} /> Source repo
                                      </>
                                    )}
                                  </a>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
          </div>
          )}
          {connectedFilterLabel && modelFilter === "all" && otherModelCount > 0 && (
            <div className="mt-3 text-[12px] text-ink-3">
              Showing builds matched to{" "}
              <span className="font-mono text-ink-2">
                {connectedFilterLabel}
              </span>{" "}
              only ({otherModelCount} build{otherModelCount === 1 ? "" : "s"} for
              other models hidden to prevent cross-model flashing).
            </div>
          )}
          <div className="mt-4 flex items-start gap-2.5 text-[12.5px] leading-relaxed text-ink-3">
            <GitPullRequest size={15} className="mt-0.5 flex-none text-ink-2" />
            <span>
              Builds are added by pull request to{" "}
              <code className="font-mono text-ink-2">
                src/lib/models.ts
              </code>{" "}
              with the version, target chip and SHA-256.{" "}
              <a
                href="https://github.com/airpodsreplicas/airreps-studio/pulls"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-teal hover:underline"
              >
                {t("firmware.openPrs")} <ExternalLink size={12} />
              </a>
            </span>
          </div>
        </Card>
      </div>

      {/* HR (BullSuper) Dual-Bud FOTA */}
      {hr && (
        <div ref={flashRef} className="scroll-mt-24">
          <HrFotaCard
            catalogLoading={Boolean(fetching)}
            catalogPackage={hrCatalogPkg}
            onClearCatalogPackage={() => setHrCatalogPkg(null)}
          />
        </div>
      )}

      {/* Flash workflow (Airoha / TigerBuilder) */}
      {!huilian && !hr && !bluetrum && (
      <div ref={flashRef} className="scroll-mt-24">
        <Card
          icon={HardDriveDownload}
          eyebrow={
            isMaxHeadset
              ? t("firmware.eyebrowMax")
              : isDeviceAb1562
                ? t("firmware.eyebrowAb1562")
                : t("firmware.eyebrowTws")
          }
          title={t("firmware.updateFirmware")}
        >
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
            {/* 1. Package */}
            <div>
              <div className="eyebrow mb-3">{t("firmware.stepPackage")}</div>
              {!file ? (
                <div className="grid gap-3">
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragOver(true);
                    }}
                    onDragLeave={() => setDragOver(false)}
                    onDrop={onDrop}
                    className={cx(
                      "grid place-items-center rounded-2xl border border-dashed px-6 py-7 text-center transition-colors",
                      dragOver
                        ? "border-teal bg-teal/[0.06]"
                        : "border-line-strong bg-well",
                    )}
                  >
                    <span className="mb-2.5 grid size-10 place-items-center rounded-xl border border-line bg-raised text-ink-2">
                      <FileUp size={18} />
                    </span>
                    <div className="text-[14px] font-medium">
                      {t("firmware.dropOrPickTitle")}
                    </div>
                    <div className="mt-1 text-[12.5px] text-ink-3">
                      {t("firmware.dropOrPickDesc")}
                    </div>
                    <div className="mt-3.5 flex flex-wrap justify-center gap-2">
                      <Button
                        size="sm"
                        icon={FileUp}
                        onClick={() => inputRef.current?.click()}
                      >
                        {t("firmware.chooseFile")}
                      </Button>
                      {(isH25 ||
                        isDeviceAb1562 ||
                        (isMaxHeadset && !connectedProject) ||
                        !session) && (
                        <Button
                          size="sm"
                          variant="secondary"
                          icon={Layers}
                          onClick={() => pairInputRef.current?.click()}
                        >
                          {t("firmware.choosePair")}
                        </Button>
                      )}
                      {session?.kind === "demo" && yfy && (
                        <Button
                          size="sm"
                          variant="teal"
                          icon={FlaskConical}
                          onClick={async () => {
                            const f = await buildDemoFotaPackage();
                            void loadFile(f);
                          }}
                        >
                          {t("firmware.useDemoPkg")}
                        </Button>
                      )}
                    </div>
                    <input
                      ref={inputRef}
                      type="file"
                      accept=".bin,application/octet-stream"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void loadFile(f);
                        e.target.value = "";
                      }}
                    />
                    <input
                      ref={pairInputRef}
                      type="file"
                      multiple
                      accept=".bin,application/octet-stream"
                      className="hidden"
                      onChange={(e) => {
                        const picked = Array.from(e.target.files ?? []);
                        if (picked.length > 0) void loadPairFiles(picked);
                        e.target.value = "";
                      }}
                    />
                  </div>
                </div>
              ) : (
                <div className="well p-4">
                  <div className="flex items-start gap-3">
                    <span
                      className={cx(
                        "grid size-10 flex-none place-items-center rounded-xl",
                        parseError || (pkg && (!pkg.sha256Valid || !catalogOk))
                          ? "bg-bad/12 text-bad"
                          : pkg
                            ? "bg-ok/12 text-ok"
                            : "bg-white/5 text-ink-3",
                      )}
                    >
                      {parseError ||
                      (pkg && (!pkg.sha256Valid || !catalogOk)) ? (
                        <ShieldAlert size={18} />
                      ) : (
                        <ShieldCheck size={18} />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[14px] font-medium">
                        {file.name}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 font-mono text-[12px] text-ink-3">
                        {formatBytes(file.size)}
                        {catalogEntry && (
                          <span className="badge badge-teal !font-sans">
                            {t("firmware.fromCatalog")}
                          </span>
                        )}
                        {dualSideData && (
                          <span className="badge badge-teal !font-sans">
                            {t("firmware.dualLrPaired")}
                          </span>
                        )}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label="Remove package"
                      onClick={clearFile}
                      disabled={busy}
                    >
                      <X size={15} />
                    </button>
                  </div>

                  {parsing && (
                    <div className="mt-4 text-[13px] text-ink-3">
                      {t("firmware.hashingParsing")}
                    </div>
                  )}
                  {parseError && (
                    <div className="notice notice-bad mt-4">{parseError}</div>
                  )}
                  {dualSideData && pairValidation && !pairValidation.ok && (
                    <div className="notice notice-bad mt-4">
                      <TriangleAlert size={15} className="mt-0.5 flex-none" />
                      <span>{pairValidation.reason}</span>
                    </div>
                  )}

                  {pkg && (
                    <>
                      <div
                        className={cx(
                          "mt-4 rounded-xl border px-3.5 py-3",
                          pkg.sha256Valid && catalogOk
                            ? "border-ok/30 bg-ok/[0.06]"
                            : "border-bad/35 bg-bad/[0.07]",
                        )}
                      >
                        <div
                          className={cx(
                            "flex items-center gap-2 text-[13px] font-medium",
                            pkg.sha256Valid && catalogOk
                              ? "text-ok"
                              : "text-bad",
                          )}
                        >
                          {pkg.sha256Valid && catalogOk ? (
                            <CircleCheck size={15} />
                          ) : (
                            <ShieldAlert size={15} />
                          )}
                          {!pkg.sha256Valid
                            ? t("firmware.shaMismatch")
                            : !catalogOk
                              ? t("firmware.shaCatalogMismatch")
                              : catalogEntry?.sha256
                                ? t("firmware.shaVerifiedCatalog")
                                : t("firmware.shaVerified")}
                        </div>
                        <div className="mt-1.5 grid gap-0.5 font-mono text-[11px] break-all text-ink-3">
                          <span>
                            <span className="text-ink-3/70">header </span>
                            {pkg.headerSha256}
                          </span>
                          {!pkg.sha256Valid && (
                            <span>
                              <span className="text-ink-3/70">actual </span>
                              {pkg.computedSha256}
                            </span>
                          )}
                        </div>
                      </div>
                      <dl className="kv mt-4">
                        <dt>{t("firmware.version")}</dt>
                        <dd>{pkg.version ?? "—"}</dd>
                        <dt>{t("firmware.targetChip")}</dt>
                        <dd
                          className={
                            (session ? chipOk : pkg.isAirohaFotaCompatible)
                              ? ""
                              : "!text-bad"
                          }
                        >
                          {pkg.targetChip ?? "unknown"}
                        </dd>
                        <dt>{t("firmware.board")}</dt>
                        <dd>{pkg.targetBoard ?? "—"}</dd>
                        <dt>{t("firmware.compression")}</dt>
                        <dd>
                          {pkg.compressionType < 0
                            ? "—"
                            : `type ${pkg.compressionType}`}
                        </dd>
                        <dt>{t("firmware.regionHashes")}</dt>
                        <dd>{pkg.regionShaCount}</dd>
                      </dl>
                      {pkg.movers.length > 0 && (
                        <div className="mt-4 overflow-x-auto">
                          <table className="w-full font-mono text-[11.5px]">
                            <thead>
                              <tr className="text-left text-ink-3">
                                <th className="pb-1.5 font-normal">#</th>
                                <th className="pb-1.5 font-normal">{t("firmware.colSource")}</th>
                                <th className="pb-1.5 font-normal">{t("firmware.colLength")}</th>
                                <th className="pb-1.5 font-normal">
                                  {t("firmware.colDestination")}
                                </th>
                              </tr>
                            </thead>
                            <tbody className="text-ink-2">
                              {pkg.movers.map((m, i) => (
                                <tr key={i} className="border-t border-line">
                                  <td className="py-1.5 text-ink-3">{i + 1}</td>
                                  <td>{hex32(m.srcOffset)}</td>
                                  <td>{formatBytes(m.length)}</td>
                                  <td>{hex32(m.dstAddress)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                      {pkg.nvdmIncompatible && (
                        <div className="notice notice-warn mt-4">
                          <TriangleAlert
                            size={16}
                            className="mt-0.5 flex-none"
                          />
                          <span>{t("firmware.nvdmWarning")}</span>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>

            {/* 2. Pre-flight + 3. Flash */}
            <div>
              <div className="eyebrow mb-1">{t("firmware.stepPreflight")}</div>
              <ul className="divide-y divide-line">
                <CheckItem
                  ok={Boolean(yfy) && (isMaxHeadset || linked)}
                  waiting={!session}
                  title={
                    isMaxHeadset
                      ? t("firmware.checkMaxReady")
                      : t("firmware.checkBothBudsLinked")
                  }
                  detail={
                    !session
                      ? t("firmware.connectFirst")
                      : !yfy
                        ? t("firmware.needsTbConnection")
                        : isMaxHeadset
                          ? t("firmware.singleUnitActive")
                          : linked
                            ? t("firmware.partnerRelayUp")
                            : t("firmware.partnerNotAnswering")
                  }
                />
                <CheckItem
                  ok={Boolean(yfy) && batteryOk}
                  waiting={!session}
                  title={
                    isMaxHeadset
                      ? t("firmware.checkBatteryMax", { min: MIN_BATTERY })
                      : t("firmware.checkBatteryBoth", { min: MIN_BATTERY })
                  }
                  detail={batteryDetail}
                />
                <CheckItem
                  ok={chipOk}
                  waiting={!pkg}
                  title={
                    isDeviceAb1562
                      ? t("firmware.checkChipAb1562")
                      : isMaxHeadset
                        ? t("firmware.checkChipMax")
                        : t("firmware.checkChipAb1571")
                  }
                  detail={
                    pkg
                      ? (pkg.targetChip ?? t("firmware.noChipTag"))
                      : t("firmware.choosePackage")
                  }
                />
                <CheckItem
                  ok={Boolean(yfy) && projectOk}
                  waiting={!pkg || !yfy}
                  title={
                    connectedProject
                      ? t("firmware.checkProjectMatches", {
                          project: connectedProject,
                        })
                      : t("firmware.checkProjectConfirmed")
                  }
                  detail={
                    !pkg
                      ? t("firmware.choosePackage")
                      : !yfy
                        ? t("firmware.projectNeedsDevice")
                        : projectMatch?.viaRecoveryOverride
                          ? t("firmware.recoveryActive", {
                              project: projectMatch.pkgProject ?? "",
                            })
                          : projectMatch?.ok
                            ? t("firmware.projectMatchDetail", {
                                project: projectMatch.pkgProject ?? "",
                              })
                            : recoveryToken
                              ? t("firmware.projectUnknownDevice", {
                                  project: recoveryToken,
                                })
                              : (projectMatch?.reason ??
                                t("firmware.projectMismatch"))
                  }
                />
                {bleOnIos && (
                  <CheckItem
                    ok={false}
                    waiting={false}
                    title={t("firmware.checkTransport")}
                    detail={t("firmware.transportBleIosDetail")}
                  />
                )}
                {(dualSideData || isDeviceAb1562 || flashPlan.dualCup) && (
                  <CheckItem
                    ok={Boolean(yfy) && Boolean(pkg) && flashPlan.ok}
                    waiting={!pkg || !yfy}
                    title={t("firmware.checkSideLayout")}
                    detail={
                      !pkg
                        ? t("firmware.choosePackage")
                        : !yfy
                          ? t("firmware.connectFirst")
                          : flashPlan.ok
                            ? flashPlan.route === "left-right-pair"
                              ? t("firmware.sideLayoutPair")
                              : t("firmware.sideLayoutSingle")
                            : flashPlanMessage
                    }
                  />
                )}
                {layoutGuardRequired && (
                  <CheckItem
                    ok={layoutGuardOk}
                    waiting={!yfy}
                    title={t("firmware.checkMaxLayout", {
                      version: (guardTarget ?? H23_OFFICIAL_50).toVersion,
                    })}
                    detail={
                      !maxOverrideCandidate || guardTarget?.id !== maxTesterTarget?.id
                        ? t("firmware.maxLayoutNeedsTester")
                        : !layoutResult?.ok
                          ? t("firmware.maxLayoutNeedsCheck")
                          : !maxOptIn
                            ? t("firmware.maxLayoutNeedsOptIn")
                            : t("firmware.maxLayoutReady")
                    }
                  />
                )}
                <CheckItem
                  ok={shaOk && catalogOk}
                  waiting={!pkg}
                  title={
                    catalogEntry?.sha256
                      ? t("firmware.checkShaCatalog")
                      : t("firmware.checkSha")
                  }
                  detail={pkg ? undefined : t("firmware.choosePackage")}
                />
              </ul>

              {pkg &&
                !locked &&
                catalogEntry?.advisories?.some(
                  (a) => !INFO_FIRMWARE_ADVISORIES.has(a),
                ) && (
                  <div className="notice notice-warn mt-3 block">
                    <div className="text-[12.5px] font-medium text-[#f6d48f]">
                      {t("firmware.advisoryBeforeFlash")}
                    </div>
                    <FirmwareAdvisories
                      advisories={catalogEntry.advisories.filter(
                        (a) => !INFO_FIRMWARE_ADVISORIES.has(a),
                      )}
                      className="mt-1.5"
                    />
                  </div>
                )}

              {recoveryToken && pkg && !locked && (
                <div className="notice notice-warn mt-3 block">
                  <div className="flex items-start gap-2.5">
                    <TriangleAlert size={16} className="mt-0.5 flex-none" />
                    <div className="min-w-0">
                      <div className="font-medium text-[#f6d48f]">
                        {t("firmware.recoveryTitle")}
                      </div>
                      <p className="mt-1 text-[12.5px] leading-relaxed">
                        {t("firmware.recoveryBody", {
                          project: recoveryToken,
                          model: recoveryModelName
                            ? ` (${recoveryModelName})`
                            : "",
                        })}
                      </p>
                      <label className="mt-2.5 block text-[12.5px] font-medium">
                        {t("firmware.recoveryPrompt", { project: recoveryToken })}
                        <input
                          className="input mt-1.5 !w-[160px] font-mono uppercase"
                          value={recoveryText}
                          spellCheck={false}
                          autoComplete="off"
                          aria-label={t("firmware.recoveryInputLabel")}
                          disabled={packageLoading}
                          onChange={(e) => {
                            setRecoveryText(e.target.value);
                            setAck(false);
                          }}
                        />
                      </label>
                    </div>
                  </div>
                </div>
              )}

              <label className="mt-3 flex cursor-pointer items-start gap-3 rounded-xl border border-line bg-well px-3.5 py-3 text-[13px] text-ink-2">
                <input
                  type="checkbox"
                  className="mt-0.5 size-4 flex-none accent-[#ec645d]"
                  checked={ack}
                  disabled={locked || packageLoading}
                  onChange={(e) => setAck(e.target.checked)}
                />
                <span>{t("firmware.ackText")}</span>
              </label>

              <div className="eyebrow mt-6 mb-3">{t("firmware.stepFlash")}</div>
              {flash.phase === "idle" && (
                <Button
                  variant="primary"
                  size="lg"
                  icon={HardDriveDownload}
                  className="w-full"
                  disabled={!allOk || !ack}
                  onClick={() => void startFlash()}
                >
                  {isMaxHeadset
                    ? t("firmware.flashRebootHeadset")
                    : t("firmware.flashRebootBoth")}
                </Button>
              )}

              {progress && (
                <div>
                  <div className="mb-2 flex items-baseline justify-between gap-3">
                    <span className="text-[13px] text-ink-2">
                      {progress.message}
                    </span>
                    <span className="font-mono text-[13px] tabular-nums">
                      {progress.percent}%
                    </span>
                  </div>
                  <ProgressBar
                    percent={progress.percent}
                    tone={
                      flash.phase === "error"
                        ? "bad"
                        : flash.phase === "done"
                          ? "ok"
                          : "brand"
                    }
                    animated={
                      flash.phase === "flashing" || flash.phase === "committing"
                    }
                  />
                  <ol className="mt-3 grid grid-cols-5 gap-1">
                    {STEPS.map((s, i) => (
                      <li
                        key={s.labelKey}
                        className="flex flex-col items-center gap-1.5 text-center"
                      >
                        <span
                          className={cx(
                            "h-1 w-full rounded-full",
                            i < curStep || flash.phase === "done"
                              ? "bg-ok"
                              : i === curStep
                                ? flash.phase === "error"
                                  ? "bg-bad"
                                  : cx(
                                      "bg-warn",
                                      (flash.phase === "flashing" ||
                                        flash.phase === "committing") &&
                                        "step-active",
                                    )
                                : "bg-white/10",
                          )}
                        />
                        <span
                          className={cx(
                            "text-[10.5px] leading-tight",
                            i === curStep && flash.phase !== "done"
                              ? flash.phase === "error"
                                ? "text-bad"
                                : "text-warn"
                              : i < curStep || flash.phase === "done"
                                ? "text-ink-2"
                                : "text-ink-3",
                          )}
                        >
                          {t(s.labelKey)}
                        </span>
                      </li>
                    ))}
                  </ol>
                  {progress.pagesTotal !== undefined &&
                    flash.phase === "flashing" && (
                      <div className="mt-2 font-mono text-[11.5px] text-ink-3">
                        {progress.pagesWritten}/{progress.pagesTotal} page
                        writes
                      </div>
                    )}
                </div>
              )}

              {flash.phase === "flashing" && (
                <Button
                  variant="danger"
                  icon={X}
                  className="mt-4 w-full"
                  onClick={() => abortRef.current?.abort()}
                >
                  Cancel
                </Button>
              )}

              {flash.phase === "staged" && (
                <div className="mt-4 grid gap-2">
                  <div className="notice notice-ok">
                    <CircleCheck size={16} className="mt-0.5 flex-none" />
                    <span>{t("firmware.stagedNotice")}</span>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      variant="ghost"
                      className="flex-1"
                      onClick={() => void cancelStaged()}
                    >
                      {t("firmware.discard")}
                    </Button>
                    <Button
                      variant="primary"
                      className="flex-[2]"
                      icon={HardDriveDownload}
                      onClick={() => void commitNow()}
                    >
                      {t("firmware.commitReboot")}
                    </Button>
                  </div>
                </div>
              )}

              {flash.phase === "done" && (
                <div className="mt-4 grid gap-2.5">
                  <div className="notice notice-ok">
                    <CircleCheck size={16} className="mt-0.5 flex-none" />
                    <span>{flash.progress.message}</span>
                  </div>
                  <PostFlashChecklist
                    family="yfy"
                    headset={flash.after.headset}
                    chimePackOnly={flash.after.chimePackOnly}
                    settingsSaved={flash.after.settingsSaved}
                  />
                </div>
              )}

              {flash.phase === "error" && (
                <div className="mt-4 grid gap-2">
                  <div className="notice notice-bad">
                    <ShieldAlert size={16} className="mt-0.5 flex-none" />
                    <span>{flash.message}</span>
                  </div>
                  <Button
                    variant="secondary"
                    onClick={() => setFlash({ phase: "idle" })}
                  >
                    {t("common.startOver")}
                  </Button>
                  <ReportThisButton
                    source="flash-error"
                    category="firmware"
                    message={flash.message}
                  />
                </div>
              )}
            </div>
          </div>
        </Card>
      </div>
      )}

      {yfy && <SettingsBackupCard />}
    </div>
  );
}
