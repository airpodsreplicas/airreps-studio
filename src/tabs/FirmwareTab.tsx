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
  flashSingleFota,
  flashTwsFota,
  getFlyccFotaUrls,
  isCatalogEntryCompatible,
  parseFotaPackage,
  isRofsOnlyFotaPackage,
  resolveDeviceChipFamily,
  type FotaPackageInfo,
  type FotaProgress,
} from "../lib/fota";
import {
  assignLeftRightImages,
  isPackageChipAccepted,
  planYfyFlash,
} from "../lib/flashGates";
import { flashYfy1562TwsFota, getBullSuperOtaLookup } from "../lib/hrFota";
import {
  normalizeHuilianProductMode,
  parseHuilianUpPackage,
} from "../lib/huilianFota";
import {
  checkFlyccOfficialOta,
  downloadOtaBinary,
  type FlyccOtaCheckResult,
} from "../lib/otaClient";
import { rememberIdentity } from "../lib/identityGuard";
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
import { RACE_CMD, buildRaceFrame } from "../lib/race";
import type { FirmwareVerificationResult } from "../lib/yfy";
import { Button, Card, CheckItem, ProgressBar } from "../components/ui";
import { ChipBadge, ModelIcon } from "../components/Chipset";
import {
  HuilianFotaCard,
  type HuilianCatalogPackage,
} from "../components/HuilianFotaCard";
import { HrFotaCard, type HrCatalogPackage } from "../components/HrFotaCard";
import { SettingsBackupCard } from "../components/SettingsBackupCard";
import { PostFlashChecklist } from "../components/PostFlashChecklist";
import { buildDemoFotaPackage } from "../demoFota";
import { describeSession } from "../deviceView";
import { useI18n, type MessageKey } from "../i18n";
import { copyText, cx, formatBytes, hex32 } from "../util";

type FlashState =
  | { phase: "idle" }
  | { phase: "flashing"; progress: FotaProgress }
  | { phase: "staged"; progress: FotaProgress; commit: () => Promise<void> }
  | { phase: "committing"; progress: FotaProgress }
  | {
      phase: "done";
      progress: FotaProgress;
      /** Captured at the moment of success: the session is gone once the device reboots. */
      after: { headset: boolean; chimePackOnly: boolean };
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
};

/** Known limits of a catalog build, always visible and never truncated. */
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

/** Download a bundled firmware with streaming progress (same-origin, no external host). */
async function fetchWithProgress(
  url: string,
  onProgress: (loaded: number, total: number) => void,
): Promise<Uint8Array<ArrayBuffer>> {
  const res = await fetch(url, { cache: "no-cache" });
  if (!res.ok)
    throw new Error(`Couldn’t load the firmware (HTTP ${res.status}).`);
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
  } | null>(null);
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
  const [copiedHash, setCopiedHash] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const flashRef = useRef<HTMLDivElement>(null);
  const onChimeError = useCallback(
    (msg: string) =>
      toast({ tone: "warning", title: "Couldn’t play that chime", body: msg }),
    [toast],
  );
  const chimes = useChimePlayer(onChimeError);

  const yfy = session?.chipset === "yfy" ? session : null;
  const huilian = session?.chipset === "huilian" ? session : null;
  const hr = session?.chipset === "hr" ? session : null;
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
  const locked = busy || flash.phase === "staged";
  // HR and Huilian own their transfer state and publish it through the session.
  const catalogLocked = locked || fotaLock;
  useEffect(() => {
    if (!huilian && !hr) setFotaLock(locked);
  }, [huilian, hr, locked, setFotaLock]);
  useEffect(() => () => setFotaLock(false), [setFotaLock]);
  // Link dropped while staged: the commit closure is dead, so release the lock with a clear message.
  const sessionId = session?.id ?? null;
  const flashSessionRef = useRef<number | null>(null);
  useEffect(() => {
    setVerifyResult(null);
    setVerifyError(null);
    setVerifying(false);
    setOtaResult(null);
    setOtaError(null);
    setOtaChecking(false);
    setOtaDownloading(null);
    setHrCatalogPkg(null);
    setHuilianCatalogPkg(null);
    // A recovery confirmation is for one device and one package, never carried over.
    setRecoveryText("");
  }, [sessionId]);

  const runFlyccOtaCheck = async () => {
    if (!yfy || !info?.firmwareVersion || locked || otaChecking) return;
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
      const res = await checkFlyccOfficialOta(
        info.firmwareVersion,
        resolvedChip,
        {
          project: companyProject ?? urls?.project ?? undefined,
          company: info.fotaCompany ?? undefined,
          module: info.fotaModule ?? undefined,
        },
      );
      setOtaResult(res);
    } catch (e) {
      setOtaError(errorMessage(e));
    } finally {
      setOtaChecking(false);
    }
  };

  const downloadOfficialFlycc = async (res: FlyccOtaCheckResult) => {
    if (busy || fetching || otaDownloading || res.files.length === 0) return;
    try {
      if (res.mode === "dual-lr") {
        const leftFile = res.files.find((f) => f.role === "left");
        const rightFile = res.files.find((f) => f.role === "right");
        if (!leftFile || !rightFile) {
          throw new Error("Official FlyCC dual-file response is missing Left or Right binary.");
        }
        setOtaDownloading({ label: "Left bud (.bin)", loaded: 0, total: 0 });
        const leftBytes = await downloadOtaBinary(leftFile.proxyPath, (loaded, total) =>
          setOtaDownloading({ label: "Left bud (.bin)", loaded, total }),
        );
        setOtaDownloading({ label: "Right bud (.bin)", loaded: 0, total: 0 });
        const rightBytes = await downloadOtaBinary(rightFile.proxyPath, (loaded, total) =>
          setOtaDownloading({ label: "Right bud (.bin)", loaded, total }),
        );
        const rightParsed = await parseFotaPackage(rightBytes);
        if (!rightParsed.sha256Valid) {
          throw new Error("Right-bud official firmware failed SHA-256 verification.");
        }
        const parsed = await loadBytes(
          new File([leftBytes], leftFile.filename, { type: "application/octet-stream" }),
          leftBytes,
          null,
        );
        if (parsed) {
          setDualSideData({
            left: leftBytes,
            right: rightBytes,
            leftName: leftFile.filename,
            rightName: rightFile.filename,
          });
          toast({
            tone: parsed.sha256Valid ? "success" : "error",
            title: parsed.sha256Valid
              ? `Official ${res.latestVersion ?? res.project} L + R loaded`
              : "Verification failed",
            body: parsed.sha256Valid
              ? "Both Left and Right FlyCC binaries passed SHA-256 verification."
              : "Downloaded firmware failed SHA-256 check.",
          });
        }
      } else {
        const primary = res.files.find((f) => f.role === "unified") ?? res.files[0];
        setOtaDownloading({ label: primary.filename, loaded: 0, total: 0 });
        const bytes = await downloadOtaBinary(primary.proxyPath, (loaded, total) =>
          setOtaDownloading({ label: primary.filename, loaded, total }),
        );
        const parsed = await loadBytes(
          new File([bytes], primary.filename, { type: "application/octet-stream" }),
          bytes,
          null,
        );
        if (parsed) {
          toast({
            tone: parsed.sha256Valid ? "success" : "error",
            title: parsed.sha256Valid
              ? `Official ${res.latestVersion ?? res.project} loaded`
              : "Verification failed",
            body: parsed.sha256Valid
              ? res.mode === "single-rofs" && res.files.some((f) => f.role === "filesystem")
                ? "Primary OS firmware verified and ready for single-unit flashing."
                : "Official FlyCC firmware passed SHA-256 verification."
              : "Downloaded firmware failed SHA-256 check.",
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
      toast({
        tone: "error",
        title: "Official download failed",
        body: errorMessage(e),
      });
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

  const copyHash = async (label: string, hash: string) => {
    const ok = await copyText(hash);
    if (ok) {
      setCopiedHash(label);
      window.setTimeout(() => setCopiedHash((prev) => (prev === label ? null : prev)), 1800);
      toast({ tone: "success", title: `${label} SHA-256 copied` });
    }
  };

  useEffect(() => {
    if (flash.phase === "staged" && flashSessionRef.current !== sessionId) {
      setFlash({
        phase: "error",
        message:
          "The earbuds disconnected before the update was committed. Nothing was committed — your current firmware still runs. Reconnect and start the update again.",
        progress: flash.progress,
      });
    }
  }, [sessionId, flash]);

  const loadBytes = async (
    f: File,
    bytes: Uint8Array,
    entry: CommunityFirmwareEntry | null,
  ) => {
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
      setData(bytes);
      setPkg(parsed);
      return parsed;
    } catch (e) {
      setParseError(errorMessage(e));
      return null;
    } finally {
      setParsing(false);
    }
  };

  const loadFile = async (f: File) => {
    if (busy) return;
    await loadBytes(f, new Uint8Array(await f.arrayBuffer()), null);
  };

  const hasBundledBinary = (entry: CommunityFirmwareEntry): boolean =>
    Boolean(entry.bundledUrl || (entry.bundledLeftUrl && entry.bundledRightUrl));

  const loadFromCatalog = async (entry: CommunityFirmwareEntry) => {
    if (catalogLocked || !hasBundledBinary(entry) || fetching) return;
    if (!isEntryCompatible(entry)) {
      toast({
        tone: "error",
        title: "Incompatible firmware blocked",
        body: entry.hrDeviceType
          ? `This HR patch strictly targets ${entry.hrDeviceType}, not ${connectedFilterLabel ?? "your earbuds"}.`
          : entry.huilianProductMode
            ? `This Huilian build strictly targets ${entry.huilianProductMode}, not ${connectedFilterLabel ?? "your earbuds"}.`
            : "This firmware targets a different model or chipset.",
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
          throw new Error(
            "Right-bud catalog binary failed SHA-256 verification. Don’t flash it.",
          );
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
            });
          }
          toast(
            parsed.sha256Valid && leftShaMatch
              ? {
                  tone: "success",
                  title: `${entry.version} L + R loaded & verified`,
                  body: "Both Left and Right SHA-256 hashes match the AirReps catalog.",
                }
              : {
                  tone: "error",
                  title: "Verification failed",
                  body: "Left-bud download doesn’t match the catalog hash. Don’t flash it.",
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
                  title: `${entry.version} loaded & verified`,
                  body: huilian
                    ? "SHA-256, CRC-16 & product_mode verified — loaded into the Huilian flasher above."
                    : "SHA-256, CRC-16 & product_mode verified. Connect your Huilian earbuds to flash.",
                }
              : {
                  tone: "error",
                  title: "Verification failed",
                  body: "This Huilian .up download doesn’t match the catalog hash or product_mode. Don’t flash it.",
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
                  title: `${entry.version} loaded & verified`,
                  body: "SHA-256 & HR board profile verified — loaded into the HR flasher below.",
                }
              : {
                  tone: "error",
                  title: "Verification failed",
                  body: "This download doesn’t match the catalog hash. Don’t flash it.",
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
                    title: `${entry.version} loaded & verified`,
                    body: "SHA-256 matches the AirReps catalog.",
                  }
                : {
                    tone: "error",
                    title: "Verification failed",
                    body: "This download doesn’t match the catalog hash. Don’t flash it.",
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
        title: "Couldn’t load firmware",
        body: errorMessage(e),
      });
    } finally {
      setFetching(null);
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer.files?.[0];
    if (f) void loadFile(f);
  };

  const clearFile = () => {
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
      ? [{ label: "Headset", value: info.batteryAgent ?? info.batteryLeft }]
      : batteryLR
        ? [
            { label: "Left", value: info.batteryLeft },
            { label: "Right", value: info.batteryRight },
          ]
        : [
            { label: "Primary", value: info.batteryAgent },
            { label: "Partner", value: info.batteryPartner },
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
    .map((bud) => `${bud.label} ${bud.value === null ? "unknown" : `${bud.value}%`}`)
    .join(" · ");
  const batteryDetail: ReactNode = !session ? (
    "Connect first."
  ) : !info ? (
    "Needs a TigerBuilder (FlyCC) connection."
  ) : batteryOk ? (
    `${batteryLevels}${batteryReadAt ? ` · read ${batteryReadAt}` : ""}`
  ) : (
    <>
      {!batteryRead || batteryMissing.length === batteryBuds.length
        ? "No battery reading from the earbuds yet. Both buds need one before flashing."
        : batteryMissing.length > 0
          ? `${batteryLevels}. ${batteryMissing.map((bud) => bud.label).join(" and ")} didn’t report a level, so it can’t pass. Take both buds out of the case.`
          : batteryLow.length > 0
            ? `${batteryLevels}. Charge ${batteryLow.map((bud) => bud.label.toLowerCase()).join(" and ")} to at least ${MIN_BATTERY}%.`
            : `${batteryLevels}. Both buds need a verified reading before flashing.`}{" "}
      {!locked && (
        <button
          type="button"
          className="inline-flex items-center gap-1 font-medium text-teal hover:underline disabled:opacity-60"
          disabled={pending.battery}
          onClick={() => void refreshBattery()}
        >
          {pending.battery ? "Reading…" : "Refresh battery"}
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
  // During a typed recovery the earbuds report no project, so the one the user confirmed
  // stands in for it.
  const deviceChipFamily = info
    ? resolveDeviceChipFamily({
        reported: [info.sdkVersion, info.fotaModule, ...info.buildInfo],
        project:
          connectedProject ??
          (projectMatch?.viaRecoveryOverride ? projectMatch.pkgProject : null),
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
  });
  const flashPlanMessage = flashPlan.ok
    ? null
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
  const shaOk = Boolean(pkg?.sha256Valid);
  const catalogOk =
    !catalogEntry?.sha256 ||
    (pkg
      ? pkg.headerSha256.toLowerCase() === catalogEntry.sha256.toLowerCase()
      : false);
  const packageLoading = Boolean(fetching || otaDownloading || parsing);
  const allOk =
    !packageLoading &&
    Boolean(yfy) &&
    (isMaxHeadset || linked) &&
    batteryOk &&
    chipOk &&
    projectOk &&
    flashPlan.ok &&
    shaOk &&
    catalogOk;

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
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    flashSessionRef.current = yfy.id;
    setFlash({
      phase: "flashing",
      progress: { stage: "preflight", percent: 0, message: "Starting…" },
    });
    let last: FotaProgress | null = null;
    // 865.10 installs reset the Bluetooth name (and some builds the serial);
    // remember them so the Identity tab can offer a one-click restore.
    rememberIdentity(yfy.info.bluetoothName ?? null, yfy.info.serial ?? null);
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
              return flashYfy1562TwsFota(
                yfy.race,
                sides.agent,
                sides.partner,
                peer,
                pairBatteries,
                {
                  ...flashOpts,
                  agentLabel: `${sides.agentSide} bud`,
                  partnerLabel: `${sides.partnerSide} bud`,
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
                  singleProtocol: isDeviceAb1562 ? "ab1562" : "auto",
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
            ? "Verified on headset — committing and rebooting automatically…"
            : "Verified on both buds — committing and rebooting automatically…",
        },
      });
      await commit();
      const rofsOnly = isRofsOnlyFotaPackage(pkg);
      const rofsSuffix = rofsOnly
        ? " Note: ROFS-only chime packs leave the reported OS firmware version (0x1C07) unchanged — check the ROFS hash (0x0431) or listen for the new chimes."
        : "";
      setFlash({
        phase: "done",
        after: { headset: isMaxHeadset, chimePackOnly: rofsOnly },
        progress: {
          stage: "complete",
          percent: 100,
          message: isMaxHeadset
            ? `${rofsOnly ? "ROFS chime pack" : "Firmware"} installed and rebooting. Wait ~15 seconds for the headset to reconnect.${rofsSuffix}`
            : `${rofsOnly ? "ROFS chime pack" : "Firmware"} installed and rebooting. Wait ~15 seconds for the earbuds to reconnect.${rofsSuffix}`,
        },
      });
      toast({
        tone: "success",
        title: rofsOnly ? "Chime pack installed" : "Firmware installed",
        body: isMaxHeadset
          ? rofsOnly
            ? "ROFS verified and rebooting. The OS version string stays unchanged."
            : "Headset verified and rebooting into the new firmware."
          : rofsOnly
            ? "ROFS verified and rebooting. The OS version string stays unchanged."
            : "Both buds verified and rebooting into the new firmware.",
      });
    } catch (e) {
      const cancelled = ctrl.signal.aborted;
      await sendCancel(cancelled ? 0 : 1);
      setFlash({
        phase: "error",
        message: cancelled
          ? "Update cancelled. Nothing was committed; your current firmware still runs."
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
        after: { headset: isMaxHeadset, chimePackOnly: rofsOnly },
        progress: {
          stage: "complete",
          percent: 100,
          message: rofsOnly
            ? "ROFS chime pack committed. Put both buds in the case and close the lid for 5 seconds. The reported OS firmware version (0x1C07) intentionally stays unchanged."
            : "Firmware committed. Put both buds in the case and close the lid for 5 seconds.",
        },
      });
      toast({
        tone: "success",
        title: rofsOnly ? "Chime pack committed" : "Firmware committed",
        body: "The earbuds will reboot.",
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
    toast({ tone: "info", title: "Staged update discarded" });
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
                    <dt>Chip</dt>
                    <dd>{huilian.info.chipModel}</dd>
                    <dt>Product</dt>
                    <dd>{huilian.info.productModel}</dd>
                    <dt>Protocol</dt>
                    <dd>StarFun 0xC0 · SPP 0x1101</dd>
                  </>
                ) : hr ? (
                  <>
                    <dt>Chip</dt>
                    <dd>{hr.info.chipModel}</dd>
                    {hr.info.hardwareVersion && (
                      <>
                        <dt>Hardware</dt>
                        <dd>{hr.info.hardwareVersion}</dd>
                      </>
                    )}
                    {hr.info.otaVersion && (
                      <>
                        <dt>OTA version</dt>
                        <dd>{hr.info.otaVersion}</dd>
                      </>
                    )}
                    <dt>Protocol</dt>
                    <dd>BullSuper AT · SPP 0x1101</dd>
                  </>
                ) : (
                  <>
                    <dt>Project</dt>
                    <dd>{urls?.project ?? "—"}</dd>
                    <dt>Chip</dt>
                    <dd>{urls?.chip ?? "—"}</dd>
                    <dt>SDK</dt>
                    <dd>{info?.sdkVersion ?? "—"}</dd>
                    {info && info.buildInfo.length > 0 && (
                      <>
                        <dt>Build</dt>
                        <dd>{info.buildInfo.join(" · ")}</dd>
                      </>
                    )}
                    {urls && (
                      <>
                        <dt>FlyCC feed</dt>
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
                </div>
              )}

              {yfy && (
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
                                    <Check size={11} /> Both buds match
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
                            Partition SHA-256 digests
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

              {yfy?.kind === "webbluetooth" && (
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
            <div className="mb-3.5 flex flex-wrap items-center gap-1.5 border-b border-line pb-3.5">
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
                                  Use custom uploader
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
                                          title: "SHA-256 copied",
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
                Open PRs <ExternalLink size={12} />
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
      {!huilian && !hr && (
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
                          Use small demo package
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
                            From AirReps catalog
                          </span>
                        )}
                        {dualSideData && (
                          <span className="badge badge-teal !font-sans">
                            Dual L + R paired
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
                      Hashing and parsing…
                    </div>
                  )}
                  {parseError && (
                    <div className="notice notice-bad mt-4">{parseError}</div>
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
                            ? "SHA-256 mismatch: file is corrupt or modified"
                            : !catalogOk
                              ? "Doesn’t match the catalog SHA-256"
                              : catalogEntry?.sha256
                                ? "SHA-256 verified · matches the AirReps catalog"
                                : "SHA-256 verified"}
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
                        <dt>Version</dt>
                        <dd>{pkg.version ?? "—"}</dd>
                        <dt>Target chip</dt>
                        <dd
                          className={
                            (session ? chipOk : pkg.isAirohaFotaCompatible)
                              ? ""
                              : "!text-bad"
                          }
                        >
                          {pkg.targetChip ?? "unknown"}
                        </dd>
                        <dt>Board</dt>
                        <dd>{pkg.targetBoard ?? "—"}</dd>
                        <dt>Compression</dt>
                        <dd>
                          {pkg.compressionType < 0
                            ? "—"
                            : `type ${pkg.compressionType}`}
                        </dd>
                        <dt>Region hashes</dt>
                        <dd>{pkg.regionShaCount}</dd>
                      </dl>
                      {pkg.movers.length > 0 && (
                        <div className="mt-4 overflow-x-auto">
                          <table className="w-full font-mono text-[11.5px]">
                            <thead>
                              <tr className="text-left text-ink-3">
                                <th className="pb-1.5 font-normal">#</th>
                                <th className="pb-1.5 font-normal">Source</th>
                                <th className="pb-1.5 font-normal">Length</th>
                                <th className="pb-1.5 font-normal">
                                  Destination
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
                          <span>
                            This package flags an NVDM layout change. Your
                            earbud settings may reset after flashing.
                          </span>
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
                      ? "Single-unit headset ready (AirPods Max)"
                      : "Both buds out of the case & linked"
                  }
                  detail={
                    !session
                      ? "Connect first."
                      : !yfy
                        ? "Needs a TigerBuilder (FlyCC) connection."
                        : isMaxHeadset
                          ? "Single-unit Airoha FOTA mode active."
                          : linked
                            ? "Partner relay is up."
                            : "Partner bud isn’t answering."
                  }
                />
                <CheckItem
                  ok={Boolean(yfy) && batteryOk}
                  waiting={!session}
                  title={
                    isMaxHeadset
                      ? `Battery ≥ ${MIN_BATTERY}%`
                      : `Battery ≥ ${MIN_BATTERY}% on both buds`
                  }
                  detail={batteryDetail}
                />
                <CheckItem
                  ok={chipOk}
                  waiting={!pkg}
                  title={
                    isDeviceAb1562
                      ? "Target chip matches (AB1562)"
                      : isMaxHeadset
                        ? "Target chip matches (Airoha FOTA)"
                        : "Target chip matches (AB1571)"
                  }
                  detail={
                    pkg
                      ? (pkg.targetChip ?? "No chip tag in package")
                      : "Choose a package."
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
                <CheckItem
                  ok={shaOk && catalogOk}
                  waiting={!pkg}
                  title={
                    catalogEntry?.sha256
                      ? "SHA-256 verified against catalog"
                      : "SHA-256 verified"
                  }
                  detail={pkg ? undefined : "Choose a package."}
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
                    <span>
                      Staged and verified on both buds. Commit to swap it in and
                      reboot.
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      variant="ghost"
                      className="flex-1"
                      onClick={() => void cancelStaged()}
                    >
                      Discard
                    </Button>
                    <Button
                      variant="primary"
                      className="flex-[2]"
                      icon={HardDriveDownload}
                      onClick={() => void commitNow()}
                    >
                      Commit & Reboot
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
