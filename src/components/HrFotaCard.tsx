import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent,
} from "react";
import {
  ArrowLeftRight,
  Bluetooth,
  CircleCheck,
  CloudDownload,
  Copy,
  ExternalLink,
  FileUp,
  FlaskConical,
  HardDriveDownload,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  TriangleAlert,
  X,
} from "lucide-react";
import { errorMessage, useSession } from "../session";
import {
  checkBullsuperOfficialOta,
  downloadOtaBinary,
  type BullsuperOtaCheckResult,
} from "../lib/otaClient";
import {
  detectFotaSideHint,
  parseFotaPackage,
  type FotaPackageInfo,
  type FotaProgress,
} from "../lib/fota";
import {
  DemoHrRaceTransport,
  assessHrBoard,
  buildDemoHrFotaPackage,
  checkHrFotaCompatibility,
  clearHrOtaRecovery,
  flashHrTwsFota,
  getBullSuperOtaLookup,
  hrConsentKey,
  hrForeignImagesFromCatalog,
  hrKnownImagesFromCatalog,
  hrProbeBatteryFor,
  isHrBoardCleared,
  loadHrOtaRecovery,
  probeHrRaceChannel,
  restoreHrOtaRecovery,
  saveHrOtaRecovery,
  type HrFotaProbe,
  type HrOtaRecoverySnapshot,
  type HrPackageSource,
} from "../lib/hrFota";
import { RaceClient } from "../lib/race";
import { hrIcForChipCode } from "../lib/hr";
import { rememberHrRaceProbe } from "../hrRaceProbeStore";
import {
  WebBluetoothRaceTransport,
  WebSerialTransport,
  checkWebBluetoothSupport,
  checkWebSerialSupport,
} from "../lib/transport";
import { LocalBridgeTransport, probeLocalBridge } from "../lib/bridge";
import { Button, Card, CheckItem, ProgressBar } from "./ui";
import { PostFlashChecklist } from "./PostFlashChecklist";
import { copyText, cx, formatBytes } from "../util";
import { useI18n, type MessageKey } from "../i18n";
import {
  COMMUNITY_FIRMWARES,
  WITHHELD_FIRMWARES,
  type CommunityFirmwareEntry,
} from "../lib/models";

const MIN_BATTERY = 20;
const HR_KNOWN_IMAGES = hrKnownImagesFromCatalog(COMMUNITY_FIRMWARES);
// Builds for the other product families, and withheld ones: never flashable from here.
const HR_FOREIGN_IMAGES = hrForeignImagesFromCatalog([
  ...COMMUNITY_FIRMWARES,
  ...WITHHELD_FIRMWARES,
]);

export interface HrCatalogPackage {
  entry: CommunityFirmwareEntry;
  fileName: string;
  bytes: Uint8Array<ArrayBuffer>;
  loadedAt: number;
}

type PackageMode = "dual" | "unified";

interface LoadedBin {
  file: File;
  data: Uint8Array;
  pkg: FotaPackageInfo;
  sideHint: "left" | "right" | null;
  /** Decides how the board check treats this package. */
  source: HrPackageSource;
  /** Board profile the vendor lookup was made for (`vendor-lookup` only). */
  lookedUpFor?: string;
}

type FlashState =
  | { phase: "idle" }
  | { phase: "flashing"; progress: FotaProgress }
  | { phase: "committing"; progress: FotaProgress }
  | { phase: "done"; progress: FotaProgress }
  | { phase: "error"; message: string; progress: FotaProgress | null };

const STEPS: Array<{ labelKey: MessageKey; stages: FotaProgress["stage"][] }> = [
  {
    labelKey: "hrFota.stepVerify",
    stages: ["preflight", "query-partition", "start-transaction"],
  },
  { labelKey: "hrFota.stepErase", stages: ["erase"] },
  { labelKey: "hrFota.stepWrite", stages: ["program"] },
  { labelKey: "hrFota.stepIntegrity", stages: ["integrity-check"] },
  {
    labelKey: "hrFota.stepCommit",
    stages: ["ready-to-commit", "committing", "complete"],
  },
];

function stepIndex(stage: FotaProgress["stage"]): number {
  return STEPS.findIndex((s) => s.stages.includes(stage));
}

export function HrFotaCard({
  catalogPackage,
  catalogLoading = false,
  onClearCatalogPackage,
}: {
  catalogLoading?: boolean;
  catalogPackage?: HrCatalogPackage | null;
  onClearCatalogPackage?: () => void;
} = {}) {
  const { session, toast, setFotaLock, patchHrInfo, patchHrSettings, isMacOs } =
    useSession();
  const { t } = useI18n();
  const hr = session?.chipset === "hr" ? session : null;
  const isDemo = hr?.kind === "demo";

  const [mode, setMode] = useState<PackageMode>("dual");
  const [leftBin, setLeftBin] = useState<LoadedBin | null>(null);
  const [rightBin, setRightBin] = useState<LoadedBin | null>(null);
  const [unifiedBin, setUnifiedBin] = useState<LoadedBin | null>(null);
  const [loadedCatalogEntry, setLoadedCatalogEntry] =
    useState<CommunityFirmwareEntry | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [parsingFile, setParsingFile] = useState(false);

  const [raceClient, setRaceClient] = useState<RaceClient | null>(null);
  const [raceProbe, setRaceProbe] = useState<HrFotaProbe | null>(null);
  const [raceConnecting, setRaceConnecting] = useState<
    "spp" | "ble" | "bridge" | "demo" | null
  >(null);
  const [raceError, setRaceError] = useState<string | null>(null);

  const [ackRaw, setAck] = useState(false);
  // Typed board confirmation for packages the catalog cannot vouch for.
  const [boardConfirmRaw, setBoardConfirm] = useState("");
  // Which selection (mode and exact images) the two values above were given for.
  const [consentFor, setConsentFor] = useState<string | null>(null);
  const [flash, setFlash] = useState<FlashState>({ phase: "idle" });
  const [recovery, setRecovery] = useState<HrOtaRecoverySnapshot | null>(() =>
    loadHrOtaRecovery(),
  );
  const [restoring, setRestoring] = useState(false);
  const [otaChecking, setOtaChecking] = useState(false);
  const [otaResult, setOtaResult] = useState<BullsuperOtaCheckResult | null>(
    null,
  );
  const [otaError, setOtaError] = useState<string | null>(null);
  const [otaDownloading, setOtaDownloading] = useState<{
    label: string;
    loaded: number;
    total: number;
  } | null>(null);

  const raceClientRef = useRef<RaceClient | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const leftInputRef = useRef<HTMLInputElement>(null);
  const rightInputRef = useRef<HTMLInputElement>(null);
  const unifiedInputRef = useRef<HTMLInputElement>(null);

  const busy = flash.phase === "flashing" || flash.phase === "committing";
  useEffect(() => {
    setFotaLock(busy);
  }, [busy, setFotaLock]);

  const closeRaceChannel = useCallback(async () => {
    const cur = raceClientRef.current;
    raceClientRef.current = null;
    setRaceClient(null);
    setRaceProbe(null);
    if (cur) {
      try {
        await cur.close();
      } catch {
        // Ignore close errors
      }
    }
  }, []);

  useEffect(() => {
    return () => {
      setFotaLock(false);
      void closeRaceChannel();
    };
  }, [setFotaLock, closeRaceChannel]);

  const [appliedCatalogAt, setAppliedCatalogAt] = useState<number | null>(null);
  const catalogPending = Boolean(catalogPackage && appliedCatalogAt !== catalogPackage.loadedAt);
  const parsing = parsingFile || catalogPending;
  const hrOtaVersion = hr?.info.otaVersion ?? null;
  useEffect(() => {
    if (!catalogPackage || !catalogPending || busy) return;
    let cancelled = false;
    void (async () => {
      setParseError(null);
      setFlash({ phase: "idle" });
      setAck(false);
      setBoardConfirm("");
      try {
        const connectedDeviceType =
          getBullSuperOtaLookup(hrOtaVersion)?.deviceType ?? null;
        if (
          catalogPackage.entry.hrDeviceType &&
          (!connectedDeviceType ||
            connectedDeviceType.toUpperCase() !==
              catalogPackage.entry.hrDeviceType.toUpperCase())
        ) {
          throw new Error(
            `Blocked: ${catalogPackage.entry.version} requires exact HR board profile ${catalogPackage.entry.hrDeviceType}, but your earbuds report ${connectedDeviceType ?? "an unknown profile"}.`,
          );
        }
        const pkg = await parseFotaPackage(catalogPackage.bytes);
        if (
          !pkg.sha256Valid ||
          (catalogPackage.entry.sha256 &&
            pkg.headerSha256.toLowerCase() !==
              catalogPackage.entry.sha256.toLowerCase())
        ) {
          throw new Error(
            "Catalog HR binary failed SHA-256 verification. Do not flash it.",
          );
        }
        if (cancelled) return;
        const file = new File([catalogPackage.bytes], catalogPackage.fileName, {
          type: "application/octet-stream",
        });
        setMode("unified");
        setUnifiedBin({
          file,
          data: catalogPackage.bytes,
          pkg,
          sideHint: detectFotaSideHint(file.name, pkg),
          source: "file",
        });
        setLoadedCatalogEntry(catalogPackage.entry);
      } catch (e) {
        if (!cancelled) {
          setParseError(errorMessage(e));
        }
      } finally {
        if (!cancelled) {
          setAppliedCatalogAt(catalogPackage.loadedAt);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [catalogPackage, catalogPending, busy, hrOtaVersion]);

  if (!hr) return null;

  const serialSupport = checkWebSerialSupport();
  const bleSupport = checkWebBluetoothSupport();
  const otaLookup = getBullSuperOtaLookup(hr.info.otaVersion);

  const checkBullsuperOta = async () => {
    if (!hr.info.otaVersion || busy || otaChecking) return;
    setOtaChecking(true);
    setOtaError(null);
    try {
      const res = await checkBullsuperOfficialOta(hr.info.otaVersion);
      setOtaResult(res);
    } catch (e) {
      setOtaError(errorMessage(e));
    } finally {
      setOtaChecking(false);
    }
  };

  const downloadOfficialBullsuper = async (res: BullsuperOtaCheckResult) => {
    if (busy || otaDownloading || res.files.length === 0) return;
    setParseError(null);
    setFlash({ phase: "idle" });
    setAck(false);
    setBoardConfirm("");
    const parseDownload = async (bytes: Uint8Array<ArrayBuffer>, filename: string) => {
      const loaded: LoadedBin = {
        ...(await parseFile(
          new File([bytes], filename, { type: "application/octet-stream" }),
        )),
        // The vendor's server chose these files for the board profile in the lookup.
        source: "vendor-lookup",
        lookedUpFor: res.deviceType,
      };
      if (!loaded.pkg.sha256Valid) {
        throw new Error(`${filename} failed SHA-256 verification.`);
      }
      return loaded;
    };
    try {
      const leftFile = res.files.find((f) => f.role === "left");
      const rightFile = res.files.find((f) => f.role === "right");
      if (leftFile && rightFile) {
        setOtaDownloading({ label: "Left bud (.bin)", loaded: 0, total: 0 });
        const lBytes = await downloadOtaBinary(leftFile.proxyPath, (loaded, total) =>
          setOtaDownloading({ label: "Left bud (.bin)", loaded, total }),
        );
        setOtaDownloading({ label: "Right bud (.bin)", loaded: 0, total: 0 });
        const rBytes = await downloadOtaBinary(rightFile.proxyPath, (loaded, total) =>
          setOtaDownloading({ label: "Right bud (.bin)", loaded, total }),
        );
        const [lLoaded, rLoaded] = await Promise.all([
          parseDownload(lBytes, leftFile.filename),
          parseDownload(rBytes, rightFile.filename),
        ]);
        setMode("dual");
        setLeftBin(lLoaded);
        setRightBin(rLoaded);
        toast({
          tone: "success",
          title: "Official BullSuper L + R loaded",
          body: `Left v${res.leftVersion ?? "?"} · Right v${res.rightVersion ?? "?"} passed SHA-256 verification.`,
        });
      } else {
        const primary = res.files[0];
        setOtaDownloading({ label: primary.filename, loaded: 0, total: 0 });
        const bytes = await downloadOtaBinary(primary.proxyPath, (loaded, total) =>
          setOtaDownloading({ label: primary.filename, loaded, total }),
        );
        const loaded = await parseDownload(bytes, primary.filename);
        setMode("unified");
        setUnifiedBin(loaded);
        toast({
          tone: "success",
          title: "Official BullSuper package loaded",
          body: `${primary.filename} passed SHA-256 verification.`,
        });
      }
    } catch (e) {
      toast({
        tone: "error",
        title: "BullSuper download failed",
        body: errorMessage(e),
      });
    } finally {
      setOtaDownloading(null);
    }
  };

  const parseFile = async (f: File): Promise<LoadedBin> => {
    const bytes = new Uint8Array(await f.arrayBuffer());
    const pkg = await parseFotaPackage(bytes);
    return {
      file: f,
      data: bytes,
      pkg,
      sideHint: detectFotaSideHint(f.name, pkg),
      source: "file",
    };
  };

  const handleLoadSlot = async (
    slot: "left" | "right" | "unified",
    f: File,
  ) => {
    if (busy) return;
    setParsingFile(true);
    setParseError(null);
    setFlash({ phase: "idle" });
    setAck(false);
    setBoardConfirm("");
    setLoadedCatalogEntry(null);
    onClearCatalogPackage?.();
    try {
      const loaded = await parseFile(f);
      if (slot === "left") setLeftBin(loaded);
      else if (slot === "right") setRightBin(loaded);
      else setUnifiedBin(loaded);
    } catch (e) {
      setParseError(errorMessage(e));
    } finally {
      setParsingFile(false);
    }
  };

  const handleDropSlot =
    (slot: "left" | "right" | "unified") => (e: DragEvent) => {
      e.preventDefault();
      if (busy || parsing) return;
      const files = Array.from(e.dataTransfer.files ?? []);
      if (files.length === 0) return;
      if (slot !== "unified" && files.length >= 2) {
        // Smart auto-assign if user drops both L + R files at once!
        void (async () => {
          setParsingFile(true);
          setParseError(null);
          setAck(false);
          setBoardConfirm("");
          try {
            const [a, b] = await Promise.all([
              parseFile(files[0]),
              parseFile(files[1]),
            ]);
            if (a.sideHint === "right" && b.sideHint === "left") {
              setLeftBin(b);
              setRightBin(a);
            } else {
              setLeftBin(a);
              setRightBin(b);
            }
          } catch (err) {
            setParseError(errorMessage(err));
          } finally {
            setParsingFile(false);
          }
        })();
        return;
      }
      void handleLoadSlot(slot, files[0]);
    };

  const loadDemoPackages = async () => {
    if (busy) return;
    setParsingFile(true);
    setParseError(null);
    try {
      const chip = raceProbe?.chipName || hr.info.chipModel || "AB1562AE";
      const [lBytes, rBytes] = await Promise.all([
        buildDemoHrFotaPackage({
          chip,
          version: "HR_1562AE_V208_L",
          fillByte: 0x4c,
        }),
        buildDemoHrFotaPackage({
          chip,
          version: "HR_1562AE_V208_R",
          fillByte: 0x52,
        }),
      ]);
      const lFile = new File([lBytes], "HR_Demo_V208_L_FotaPackage.bin");
      const rFile = new File([rBytes], "HR_Demo_V208_R_FotaPackage.bin");
      const [lPkg, rPkg] = await Promise.all([
        parseFotaPackage(lBytes),
        parseFotaPackage(rBytes),
      ]);
      setMode("dual");
      setLeftBin({
        file: lFile,
        data: lBytes,
        pkg: lPkg,
        sideHint: "left",
        source: "demo",
      });
      setRightBin({
        file: rFile,
        data: rBytes,
        pkg: rPkg,
        sideHint: "right",
        source: "demo",
      });
      toast({
        tone: "info",
        title: "Demo HR L + R packages loaded",
        body: `${chip} dual-file FOTA packages verified.`,
      });
    } catch (e) {
      setParseError(errorMessage(e));
    } finally {
      setParsingFile(false);
    }
  };

  const openRaceChannel = async (kind: "spp" | "ble" | "bridge" | "demo") => {
    if (busy || raceConnecting) return;
    setRaceConnecting(kind);
    setRaceError(null);
    await closeRaceChannel();
    try {
      let client: RaceClient;
      if (kind === "demo" || isDemo) {
        const transport = new DemoHrRaceTransport({
          chipName: hr.info.chipModel || "AB1562AE",
          agentSide: "right",
        });
        client = new RaceClient(transport);
      } else if (kind === "spp") {
        const transport = await WebSerialTransport.connect({ secondary: true });
        client = new RaceClient(transport);
      } else if (kind === "ble") {
        const transport = await WebBluetoothRaceTransport.connect({
          secondary: true,
        });
        client = new RaceClient(transport);
      } else {
        const probed = await probeLocalBridge();
        const airohaDev = probed.devices.find(
          (d) =>
            d.protocol === "airoha" ||
            (d.mode === "ble" && /airoha/i.test(d.protocol)),
        );
        if (!airohaDev) {
          throw new Error(
            "macOS Bridge is running, but no Airoha RACE channel was found. Make sure both HR earbuds are connected in macOS Bluetooth Settings and out of the case.",
          );
        }
        const transport = await LocalBridgeTransport.connect({
          deviceId: airohaDev.id,
        });
        client = new RaceClient(transport);
      }

      const unsub = client.transport.onDisconnect(() => {
        if (raceClientRef.current === client) {
          raceClientRef.current = null;
          setRaceClient(null);
          setRaceProbe(null);
        }
      });
      // Keep track cleanly if closed later
      void unsub;

      const probe = await probeHrRaceChannel(client, hr.info.chipModel);
      raceClientRef.current = client;
      setRaceClient(client);
      setRaceProbe(probe);
      rememberHrRaceProbe(hr.id, probe);
      toast({
        tone: probe.protocol ? "success" : "info",
        title: "Airoha RACE OTA channel ready",
        body: `${probe.chipName ?? hr.info.chipModel} · ${probe.protocol?.toUpperCase() ?? t("hrFota.protocolUnconfirmedShort")} · Agent is ${probe.agentSide ?? "detected"}`,
      });
    } catch (e) {
      setRaceError(errorMessage(e));
    } finally {
      setRaceConnecting(null);
    }
  };

  const reprobeRace = async () => {
    if (!raceClient || busy) return;
    setRaceError(null);
    try {
      const probe = await probeHrRaceChannel(raceClient, hr.info.chipModel);
      setRaceProbe(probe);
      rememberHrRaceProbe(hr.id, probe);
    } catch (e) {
      setRaceError(errorMessage(e));
    }
  };

  // Compatibility checks
  const leftCompat = leftBin
    ? checkHrFotaCompatibility(
        leftBin.pkg,
        hr.info.chipModel,
        raceProbe?.chipName,
      )
    : null;
  const rightCompat = rightBin
    ? checkHrFotaCompatibility(
        rightBin.pkg,
        hr.info.chipModel,
        raceProbe?.chipName,
      )
    : null;
  const unifiedCompat = unifiedBin
    ? checkHrFotaCompatibility(
        unifiedBin.pkg,
        hr.info.chipModel,
        raceProbe?.chipName,
      )
    : null;

  const packagesLoaded =
    mode === "dual" ? Boolean(leftBin && rightBin) : Boolean(unifiedBin);
  const packagesOk =
    mode === "dual"
      ? Boolean(leftCompat?.ok && rightCompat?.ok)
      : Boolean(unifiedCompat?.ok);

  const sideSwapWarning =
    mode === "dual" &&
    ((leftBin?.sideHint === "right" && rightBin?.sideHint !== "right") ||
      (rightBin?.sideHint === "left" && leftBin?.sideHint !== "left"));

  // Same rule as the flasher: a probe reading is only assigned to a side it belongs to.
  const battL = hr.info.batteryLeft ?? hrProbeBatteryFor("left", raceProbe);
  const battR = hr.info.batteryRight ?? hrProbeBatteryFor("right", raceProbe);
  // An unread battery level is not a pass: a bud that dies mid-write is the failure
  // this check exists to prevent, so both levels must be known and high enough.
  const batteryKnown = battL !== null && battR !== null;
  const batteryOk =
    battL !== null &&
    battR !== null &&
    battL >= MIN_BATTERY &&
    battR >= MIN_BATTERY;

  const raceReady = Boolean(raceClient && raceProbe);
  const peerLinked = Boolean(raceProbe?.peer);
  const sideOk = mode === "unified" || Boolean(raceProbe?.agentSide);

  // Board check: is this package known to be for the connected board?
  const activeBins: LoadedBin[] =
    mode === "dual"
      ? leftBin && rightBin
        ? [leftBin, rightBin]
        : []
      : unifiedBin
        ? [unifiedBin]
        : [];
  // The typed confirmation and the risk acknowledgement count for one selection only.
  // Switching between a single image and a pair, or changing an image, voids both, so a
  // confirmation given for one package can never clear a different one.
  const selectionKey = hrConsentKey(
    mode,
    activeBins.map((b) => b.pkg.headerSha256),
  );
  const consentCurrent = consentFor === selectionKey;
  const boardConfirm = consentCurrent ? boardConfirmRaw : "";
  const ack = consentCurrent && ackRaw;
  const connectedDeviceType = otaLookup?.deviceType ?? null;
  const boardSource: HrPackageSource =
    isDemo && activeBins.every((b) => b.source === "demo")
      ? "demo"
      : connectedDeviceType !== null &&
          activeBins.every(
            (b) =>
              b.source === "vendor-lookup" &&
              b.lookedUpFor?.toUpperCase() === connectedDeviceType.toUpperCase(),
          )
        ? "vendor-lookup"
        : "file";
  const boardGate = {
    connectedDeviceType,
    knownImages: HR_KNOWN_IMAGES,
    foreignImages: HR_FOREIGN_IMAGES,
    source: boardSource,
  };
  const boardVerdict =
    activeBins.length > 0
      ? assessHrBoard(
          activeBins.map((b) => b.pkg),
          boardGate,
        )
      : null;
  const boardOk = Boolean(
    boardVerdict && isHrBoardCleared(boardVerdict, boardConfirm),
  );

  const packageLoading = catalogLoading || Boolean(otaDownloading) || parsing;
  // AB1563 (or a chip Studio cannot map) takes updates in a way Studio has not confirmed:
  // flashing stays off. Before the RACE probe, the AT+CB chip code already tells for AB1563.
  const fotaUnconfirmed = raceProbe
    ? raceProbe.protocol === null
    : /AB1563/i.test(hrIcForChipCode(hr.info.chipCode) ?? hr.info.chipModel ?? "");
  const allOk =
    !busy && !packageLoading && !fotaUnconfirmed &&
    packagesLoaded && packagesOk && raceReady && peerLinked && sideOk &&
    batteryOk && boardOk;

  const startFlash = async () => {
    if (!allOk || !ack || !raceClient || !raceProbe) return;
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setFlash({
      phase: "flashing",
      progress: {
        stage: "preflight",
        percent: 0,
        message: "Saving HR identity backup & starting FOTA…",
      },
    });

    // Save BullSuper RecoverBean identity snapshot before flashing!
    const snap = saveHrOtaRecovery(hr.info, hr.settings);
    setRecovery(snap);

    try {
      const input =
        mode === "dual"
          ? {
              mode: "dual" as const,
              leftData: leftBin!.data,
              rightData: rightBin!.data,
            }
          : { mode: "unified" as const, data: unifiedBin!.data };

      const { commit } = await flashHrTwsFota(
        raceClient,
        input,
        battL,
        battR,
        {
          signal: ctrl.signal,
          minBatteryPercent: MIN_BATTERY,
          hrChipModel: hr.info.chipModel,
          probe: raceProbe,
          boardGate: { ...boardGate, confirmation: boardConfirm },
          onProgress: (p) => {
            setFlash((prev) =>
              prev.phase === "committing"
                ? { phase: "committing", progress: p }
                : { phase: "flashing", progress: p },
            );
          },
        },
      );

      // Auto-commit & reboot immediately once both buds pass SHA-256 integrity
      setFlash({
        phase: "committing",
        progress: {
          stage: "committing",
          percent: 99,
          message:
            "Verified on both HR buds — committing and rebooting automatically…",
        },
      });
      await commit();
      setFlash({
        phase: "done",
        progress: {
          stage: "complete",
          percent: 100,
          message:
            "Both HR earbuds rebooted into the new firmware. Reconnect to verify version or restore your saved name/serials if reset.",
        },
      });
      toast({
        tone: "success",
        title: "HR firmware update complete",
        body: "Both earbuds verified & rebooted.",
      });
    } catch (e) {
      setFlash((prev) => ({
        phase: "error",
        message: errorMessage(e),
        progress: "progress" in prev ? prev.progress : null,
      }));
    } finally {
      abortRef.current = null;
    }
  };

  const handleRestoreRecovery = async () => {
    if (!recovery || restoring) return;
    setRestoring(true);
    try {
      const { restored } = await restoreHrOtaRecovery(hr.hr, recovery);
      patchHrInfo({
        ...(recovery.btName ? { bluetoothName: recovery.btName } : {}),
        ...(recovery.serial ? { serial: recovery.serial } : {}),
        ...(recovery.serialLeft ? { serialLeft: recovery.serialLeft } : {}),
        ...(recovery.serialRight ? { serialRight: recovery.serialRight } : {}),
      });
      patchHrSettings({
        ...(recovery.iconId !== null ? { iconId: recovery.iconId } : {}),
        ...(recovery.eqEnable !== null ? { eqEnable: recovery.eqEnable } : {}),
      });
      clearHrOtaRecovery();
      setRecovery(null);
      toast({
        tone: "success",
        title: "HR settings restored",
        body: restored.length
          ? `Restored ${restored.join(", ")}.`
          : "No fields needed restoring.",
      });
    } catch (e) {
      toast({
        tone: "error",
        title: "Restore failed",
        body: errorMessage(e),
      });
    } finally {
      setRestoring(false);
    }
  };

  const progress = "progress" in flash ? flash.progress : null;
  const curStep = progress ? stepIndex(progress.stage) : -1;

  const renderBinSlot = (
    slot: "left" | "right" | "unified",
    label: string,
    loaded: LoadedBin | null,
    compat: { ok: boolean; reason?: string } | null,
    inputRef: React.RefObject<HTMLInputElement | null>,
  ) => (
    <div
      className={cx(
        "rounded-xl border p-3.5 transition-colors",
        loaded
          ? compat?.ok
            ? "border-ok/35 bg-ok/[0.04]"
            : "border-bad/40 bg-bad/[0.04]"
          : "border-dashed border-line-strong bg-well hover:border-white/25",
      )}
      onDragOver={(e) => e.preventDefault()}
      onDrop={handleDropSlot(slot)}
    >
      <input
        ref={inputRef}
        type="file"
        accept=".bin"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleLoadSlot(slot, f);
          e.target.value = "";
        }}
      />
      <div className="flex items-center justify-between gap-2">
        <span className="text-[12.5px] font-semibold text-ink">{label}</span>
        {loaded ? (
          <button
            type="button"
            disabled={busy}
            className="text-[11.5px] text-ink-3 hover:text-ink disabled:opacity-40"
            onClick={() => {
              if (slot === "left") setLeftBin(null);
              else if (slot === "right") setRightBin(null);
              else {
                setUnifiedBin(null);
                setLoadedCatalogEntry(null);
                onClearCatalogPackage?.();
              }
              setFlash({ phase: "idle" });
              setAck(false);
              setBoardConfirm("");
            }}
          >
            {t("common.clear")}
          </button>
        ) : (
          <Button
            size="sm"
            variant="secondary"
            icon={FileUp}
            disabled={busy || parsing}
            onClick={() => inputRef.current?.click()}
          >
            {t("hrFota.chooseBin")}
          </Button>
        )}
      </div>

      {!loaded ? (
        <p className="mt-1.5 text-[12px] text-ink-3">
          {slot !== "unified"
            ? t("hrFota.dropBinDual")
            : t("hrFota.dropBinSingle")}
        </p>
      ) : (
        <div className="mt-2 space-y-1 text-[12px]">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate font-mono text-ink-2">
              {loaded.file.name}
            </span>
            <span className="flex-none font-mono text-[11px] text-ink-3">
              {formatBytes(loaded.pkg.fileSize)}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="badge">
              {loaded.pkg.targetChip ?? "Airoha FOTA"}
            </span>
            {loaded.pkg.version && (
              <span className="badge font-mono">{loaded.pkg.version}</span>
            )}
            {slot === "unified" && loadedCatalogEntry && (
              <span className="badge badge-teal">From AirReps catalog</span>
            )}
            {loaded.pkg.sha256Valid ? (
              <span className="badge badge-ok">
                <ShieldCheck size={11} /> {t("hrFota.shaValid")}
              </span>
            ) : (
              <span className="badge badge-bad">
                <ShieldAlert size={11} /> {t("hrFota.shaBad")}
              </span>
            )}
          </div>
          {compat && !compat.ok && (
            <div className="mt-1.5 text-[12px] text-bad">{compat.reason}</div>
          )}
        </div>
      )}
    </div>
  );

  return (
    <Card
      icon={HardDriveDownload}
      eyebrow={t("hrFota.eyebrow")}
      title={t("hrFota.title")}
      actions={
        isDemo ? (
          <Button
            size="sm"
            variant="ghost"
            icon={FlaskConical}
            disabled={busy || parsing}
            onClick={() => void loadDemoPackages()}
          >
            {t("hrFota.loadDemoBins")}
          </Button>
        ) : undefined
      }
    >
      {fotaUnconfirmed && (
        <div className="notice notice-warn mb-5" data-hr-fota-unconfirmed>
          <TriangleAlert size={15} className="mt-0.5 flex-none" />
          <span className="text-[12.5px]">{t("hrFota.protocolUnconfirmed")}</span>
        </div>
      )}
      {/* Post-OTA BullSuper RecoverBean banner */}
      {recovery && !busy && (
        <div className="notice notice-info mb-5 items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-[12.5px]">
            <RotateCcw size={15} className="mt-0.5 flex-none" />
            <div>
              <div className="font-medium text-ink">
                {t("hrFota.backupSavedTitle")}
              </div>
              <div className="text-ink-2">
                <code className="font-mono">{recovery.btName || "—"}</code>
                {recovery.serial && (
                  <>
                    {" · "}SN <code className="font-mono">{recovery.serial}</code>
                  </>
                )}
                {" · "}
                {t("hrFota.backupSavedHint")}
              </div>
            </div>
          </div>
          <div className="flex flex-none items-center gap-1.5">
            <Button
              size="sm"
              variant="secondary"
              loading={restoring}
              onClick={() => void handleRestoreRecovery()}
            >
              {t("common.restore")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                clearHrOtaRecovery();
                setRecovery(null);
              }}
            >
              {t("common.dismiss")}
            </Button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        {/* 1 · Packages */}
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="eyebrow">{t("hrFota.step1")}</div>
            <div className="inline-flex rounded-lg border border-line bg-well p-0.5 text-[12px]">
              <button
                type="button"
                disabled={busy}
                className={cx(
                  "rounded-md px-2.5 py-1 font-medium transition-colors",
                  mode === "dual"
                    ? "bg-white/10 text-ink"
                    : "text-ink-3 hover:text-ink",
                )}
                onClick={() => setMode("dual")}
              >
                {t("hrFota.modeDual")}
              </button>
              <button
                type="button"
                disabled={busy}
                className={cx(
                  "rounded-md px-2.5 py-1 font-medium transition-colors",
                  mode === "unified"
                    ? "bg-white/10 text-ink"
                    : "text-ink-3 hover:text-ink",
                )}
                onClick={() => setMode("unified")}
              >
                {t("hrFota.modeSingle")}
              </button>
            </div>
          </div>

          {mode === "dual" ? (
            <div className="space-y-2.5">
              {renderBinSlot(
                "left",
                t("hrFota.leftBin"),
                leftBin,
                leftCompat,
                leftInputRef,
              )}
              {renderBinSlot(
                "right",
                t("hrFota.rightBin"),
                rightBin,
                rightCompat,
                rightInputRef,
              )}
              {(leftBin || rightBin) && (
                <div className="flex items-center justify-between gap-2">
                  {sideSwapWarning ? (
                    <span className="flex items-center gap-1.5 text-[12px] text-warn">
                      <TriangleAlert size={13} /> {t("hrFota.swappedWarn")}
                    </span>
                  ) : (
                    <span className="text-[11.5px] text-ink-3">
                      {t("hrFota.autoMapHint")}
                    </span>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={ArrowLeftRight}
                    disabled={busy}
                    onClick={() => {
                      const prevL = leftBin;
                      setLeftBin(rightBin);
                      setRightBin(prevL);
                    }}
                  >
                    {t("hrFota.swapLr")}
                  </Button>
                </div>
              )}
            </div>
          ) : (
            renderBinSlot(
              "unified",
              t("hrFota.unifiedBin"),
              unifiedBin,
              unifiedCompat,
              unifiedInputRef,
            )
          )}

          {parseError && (
            <div className="notice notice-bad">
              <ShieldAlert size={15} className="mt-0.5 flex-none" />
              <span>{parseError}</span>
            </div>
          )}

          {/* BullSuper official server lookup & 1-click download */}
          {otaLookup && (
            <div className="rounded-xl border border-line bg-well px-3.5 py-3 text-[12px] text-ink-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="font-medium text-ink">
                    {t("hrFota.officialServer")}
                  </span>
                  <div className="mt-0.5 truncate font-mono text-[11px] text-ink-3">
                    deviceType={otaLookup.deviceType}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={otaResult ? RefreshCw : CloudDownload}
                    loading={otaChecking}
                    disabled={busy || otaChecking || Boolean(otaDownloading)}
                    onClick={() => void checkBullsuperOta()}
                  >
                    {otaChecking
                      ? t("common.checking")
                      : otaResult
                        ? t("common.recheck")
                        : t("firmware.checkOfficialUpdate")}
                  </Button>
                </div>
              </div>

              {otaError && (
                <div className="notice notice-bad mt-2.5 text-[12px]">
                  <TriangleAlert size={14} className="mt-0.5 flex-none" />
                  <span>{otaError}</span>
                </div>
              )}

              {otaResult && (
                <div className="mt-2.5 border-t border-line pt-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-ink">
                      {otaResult.files.length > 0
                        ? t("hrFota.officialFound")
                        : t("hrFota.noOfficial")}
                    </span>
                    {(otaResult.leftVersion !== null ||
                      otaResult.rightVersion !== null) && (
                      <span className="badge badge-teal font-mono">
                        L {otaResult.leftVersion ?? "—"} · R{" "}
                        {otaResult.rightVersion ?? "—"}
                      </span>
                    )}
                  </div>
                  {otaResult.remark && (
                    <p className="mt-1 text-ink-3">{otaResult.remark}</p>
                  )}
                  {otaResult.files.length > 0 && (
                    <div className="mt-2">
                      <Button
                        size="sm"
                        variant="primary"
                        icon={CloudDownload}
                        loading={Boolean(otaDownloading)}
                        disabled={busy || Boolean(otaDownloading)}
                        onClick={() => void downloadOfficialBullsuper(otaResult)}
                      >
                        {otaDownloading
                          ? t("firmware.downloading", {
                              label: otaDownloading.label,
                              pct:
                                otaDownloading.total > 0
                                  ? ` ${Math.round((otaDownloading.loaded / otaDownloading.total) * 100)}%`
                                  : "…",
                            })
                          : otaResult.files.length >= 2
                            ? t("hrFota.downloadOfficialLr")
                            : t("hrFota.downloadOfficialSingle")}
                      </Button>
                    </div>
                  )}
                  {otaDownloading && (
                    <ProgressBar
                      className="mt-2 !h-1.5"
                      percent={
                        otaDownloading.total > 0
                          ? (otaDownloading.loaded / otaDownloading.total) * 100
                          : 12
                      }
                      animated
                    />
                  )}
                </div>
              )}

              <div className="mt-2 flex items-center gap-3 border-t border-line/60 pt-2 text-[11px] text-ink-3">
                <button
                  type="button"
                  className="inline-flex items-center gap-1 hover:text-ink"
                  onClick={() => {
                    void copyText(otaLookup.url);
                    toast({ tone: "success", title: t("common.copied") });
                  }}
                >
                  <Copy size={11} /> {t("hrFota.copyDirectUrl")}
                </button>
                <a
                  href={otaLookup.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-teal hover:underline"
                >
                  {t("hrFota.openRawJson")} <ExternalLink size={11} />
                </a>
              </div>
            </div>
          )}
        </div>

        {/* 2 · Airoha RACE Channel + Pre-flight + 3 · Flash */}
        <div>
          <div className="eyebrow mb-2">{t("hrFota.step2")}</div>
          {!raceReady ? (
            <div className="mb-4 rounded-xl border border-line bg-well p-3.5 text-[12.5px] text-ink-2">
              <p className="leading-relaxed">{t("hrFota.raceDesc")}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {isDemo ? (
                  <Button
                    variant="primary"
                    size="sm"
                    icon={FlaskConical}
                    loading={raceConnecting === "demo"}
                    onClick={() => void openRaceChannel("demo")}
                  >
                    {t("hrFota.openDemoRace")}
                  </Button>
                ) : (
                  <>
                    <Button
                      variant="primary"
                      size="sm"
                      icon={Bluetooth}
                      disabled={!serialSupport.supported || Boolean(raceConnecting)}
                      loading={raceConnecting === "spp"}
                      onClick={() => void openRaceChannel("spp")}
                    >
                      {t("hrFota.openRaceSpp")}
                    </Button>
                    {bleSupport.supported && (
                      <Button
                        variant="secondary"
                        size="sm"
                        icon={Bluetooth}
                        disabled={Boolean(raceConnecting)}
                        loading={raceConnecting === "ble"}
                        onClick={() => void openRaceChannel("ble")}
                      >
                        {t("hrFota.raceViaBle")}
                      </Button>
                    )}
                    {isMacOs && (
                      <Button
                        variant="secondary"
                        size="sm"
                        icon={Terminal}
                        disabled={Boolean(raceConnecting)}
                        loading={raceConnecting === "bridge"}
                        onClick={() => void openRaceChannel("bridge")}
                      >
                        {t("hrFota.macBridge")}
                      </Button>
                    )}
                  </>
                )}
              </div>
              {raceError && (
                <div className="notice notice-bad mt-3">
                  <ShieldAlert size={14} className="mt-0.5 flex-none" />
                  <span className="whitespace-pre-line text-[12px]">
                    {raceError}
                  </span>
                </div>
              )}
            </div>
          ) : (
            <div className="mb-4 flex items-center justify-between gap-2 rounded-xl border border-ok/30 bg-ok/[0.04] px-3.5 py-2.5 text-[12.5px]">
              <div className="min-w-0">
                <div className="font-medium text-ink">
                  {t("hrFota.raceLive")} ·{" "}
                  <span className="font-mono">
                    {raceProbe?.chipName ?? hr.info.chipModel}
                  </span>{" "}
                  ({raceProbe?.protocol?.toUpperCase() ?? t("hrFota.protocolUnconfirmedShort")})
                </div>
                <div className="text-[11.5px] text-ink-3">
                  {t("common.primary")}:{" "}
                  {raceProbe?.agentSide === "left"
                    ? t("common.left")
                    : raceProbe?.agentSide === "right"
                      ? t("common.right")
                      : t("common.unknown")}{" "}
                  · {t("common.partner")}:{" "}
                  {raceProbe?.peer ? t("header.connected") : t("dsp.notDetected")}
                </div>
              </div>
              <div className="flex flex-none items-center gap-1">
                <Button
                  size="sm"
                  variant="ghost"
                  icon={RefreshCw}
                  disabled={busy}
                  onClick={() => void reprobeRace()}
                >
                  {t("common.recheck")}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void closeRaceChannel()}
                >
                  {t("common.close")}
                </Button>
              </div>
            </div>
          )}

          <ul className="divide-y divide-line">
            <CheckItem
              ok={raceReady && peerLinked}
              waiting={!raceReady}
              title={t("hrFota.checkRaceLinked")}
              detail={
                !raceReady
                  ? t("hrFota.openRaceAbove")
                  : peerLinked
                    ? `${raceProbe?.protocol?.toUpperCase() ?? t("hrFota.protocolUnconfirmedShort")} · ${t("firmware.partnerRelayUp")}`
                    : t("hrFota.partnerNotAnswering")
              }
            />
            {mode === "dual" && (
              <CheckItem
                ok={raceReady && Boolean(raceProbe?.agentSide)}
                waiting={!raceReady}
                title={t("hrFota.checkSides")}
                detail={
                  !raceReady
                    ? t("hrFota.sidesAuto")
                    : raceProbe?.agentSide
                      ? t("hrFota.sidesConfirmed", {
                          side:
                            raceProbe.agentSide === "right"
                              ? t("common.right")
                              : t("common.left"),
                        })
                      : t("hrFota.sidesBlocked")
                }
              />
            )}
            <CheckItem
              ok={batteryOk}
              title={t("hrFota.checkBattery", { min: MIN_BATTERY })}
              detail={
                batteryKnown
                  ? `L ${battL}% · R ${battR}%`
                  : battL !== null || battR !== null
                    ? `L ${battL ?? "?"}% · R ${battR ?? "?"}% · ${t("hrFota.batteryUnknownBlocks")}`
                    : t("hrFota.batteryUnknownBlocks")
              }
            />
            <CheckItem
              ok={packagesLoaded && packagesOk}
              waiting={!packagesLoaded}
              title={t("hrFota.checkPkgs")}
              detail={
                !packagesLoaded
                  ? mode === "dual"
                    ? t("hrFota.chooseBothBins")
                    : t("hrFota.chooseSingleBin")
                  : packagesOk
                    ? t("hrFota.pkgsPassed")
                    : (leftCompat?.reason ??
                      rightCompat?.reason ??
                      unifiedCompat?.reason ??
                      t("firmware.projectMismatch"))
              }
            />
            <CheckItem
              ok={boardOk}
              waiting={!boardVerdict}
              title={t("hrFota.checkBoard")}
              detail={
                !boardVerdict
                  ? t("hrFota.boardWaiting")
                  : boardVerdict.status === "verified"
                    ? boardVerdict.via === "catalog"
                      ? t("hrFota.boardViaCatalog", {
                          board: connectedDeviceType ?? "",
                        })
                      : boardVerdict.via === "vendor-lookup"
                        ? t("hrFota.boardViaVendor", {
                            board: connectedDeviceType ?? "",
                          })
                        : t("hrFota.boardViaDemo")
                    : boardVerdict.status === "blocked"
                      ? t(
                          boardVerdict.kind === "not-hr"
                            ? "hrFota.boardNotHr"
                            : boardVerdict.kind === "other-family"
                              ? "hrFota.boardOtherFamily"
                              : "hrFota.boardTwoBoards",
                        )
                      : boardOk
                        ? t("hrFota.boardConfirmedByYou", {
                            token: boardVerdict.token,
                          })
                        : t("hrFota.boardNeedsConfirm")
              }
            />
          </ul>

          {boardVerdict?.status === "needs-confirmation" && !busy && (
            <div className="notice notice-warn mt-3 block">
              <div className="flex items-start gap-2.5">
                <TriangleAlert size={16} className="mt-0.5 flex-none" />
                <div className="min-w-0 text-[12.5px]">
                  <div className="text-[13px] font-medium text-[#f6d48f]">
                    {t("hrFota.boardConfirmTitle")}
                  </div>
                  <p className="mt-1 leading-relaxed">
                    {boardVerdict.kind === "other-board"
                      ? boardVerdict.connectedDeviceType
                        ? t("hrFota.boardOtherBoard", {
                            pkgBoard: boardVerdict.packageDeviceType ?? "",
                            board: boardVerdict.connectedDeviceType,
                          })
                        : t("hrFota.boardOtherBoardUnknown", {
                            pkgBoard: boardVerdict.packageDeviceType ?? "",
                          })
                      : boardVerdict.kind === "unlisted"
                        ? t("hrFota.boardUnlisted", {
                            board: boardVerdict.connectedDeviceType ?? "",
                          })
                        : t("hrFota.boardNothingKnown")}
                  </p>
                  <p className="mt-1 leading-relaxed">
                    {t("hrFota.boardConfirmRisk")}
                  </p>
                  <label className="mt-2.5 block font-medium">
                    {t("hrFota.boardConfirmPrompt", {
                      token: boardVerdict.token,
                    })}
                    <input
                      className="input mt-1.5 font-mono uppercase"
                      value={boardConfirm}
                      spellCheck={false}
                      autoComplete="off"
                      aria-label={t("hrFota.boardConfirmInputLabel")}
                      disabled={packageLoading}
                      onChange={(e) => {
                        setBoardConfirm(e.target.value);
                        setAck(false);
                        setConsentFor(selectionKey);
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
              disabled={busy || packageLoading}
              onChange={(e) => {
                // Anything typed for an earlier selection does not carry over.
                if (!consentCurrent) setBoardConfirm("");
                setAck(e.target.checked);
                setConsentFor(selectionKey);
              }}
            />
            <span>{t("hrFota.ackBody")}</span>
          </label>

          <div className="eyebrow mt-6 mb-3">{t("hrFota.step3")}</div>
          {flash.phase === "idle" && (
            <Button
              variant="primary"
              size="lg"
              icon={HardDriveDownload}
              className="w-full"
              disabled={!allOk || !ack}
              onClick={() => void startFlash()}
            >
              {t("hrFota.flashBtn")}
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
            </div>
          )}

          {flash.phase === "flashing" && (
            <Button
              variant="danger"
              icon={X}
              className="mt-4 w-full"
              onClick={() => abortRef.current?.abort()}
            >
              {t("common.cancel")}
            </Button>
          )}

          {flash.phase === "done" && (
            <div className="mt-4 grid gap-2.5">
              <div className="notice notice-ok">
                <CircleCheck size={16} className="mt-0.5 flex-none" />
                <span>{flash.progress.message}</span>
              </div>
              <PostFlashChecklist family="hr" />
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
  );
}
