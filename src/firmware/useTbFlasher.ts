import { useEffect, useState } from "react";
import { describeSession, reportedVersion } from "../deviceView";
import { buildDemoFotaPackage } from "../demoFota";
import { useI18n } from "../i18n";
import { identityCheckRunning } from "../identityCheckStore";
import { installUpdate } from "../lib/afterUpdate";
import { getFlyccFotaUrls } from "../lib/airohaProject";
import { budsChargingInCase } from "../lib/battery";
import { detectHostOs } from "../lib/connectGuidance";
import {
  assignLeftRightImages,
  confirmationKey,
  deviceProjectForChipCheck,
  isBleFlashOnIos,
  isPackageChipAccepted,
  officialUpdateWipesSounds,
  planYfyFlash,
} from "../lib/flashGates";
import {
  asFotaFrame,
  checkFotaProjectMatch,
  flashSingleFota,
  flashTwsFota,
  isRofsOnlyFotaPackage,
  parseFotaPackage,
  resolveDeviceChipFamily,
  updateWipesSounds,
  waitForPeerDestination,
  type FotaPackageInfo,
  type FotaProgress,
} from "../lib/fota";
import { flashYfy1562TwsFota } from "../lib/hrFota";
import {
  isOfficialMaxOverrideCandidate,
  officialMaxProxyPath,
  pinnedMaxTargetFor,
  requiresMaxLayoutGuard,
  testerFlashGuardFor,
  verifyPinnedOfficialMaxPackage,
} from "../lib/maxLayout";
import {
  isWithheldFirmwareSha,
  readBaseVersion,
  runsTesterBase,
  SUPPORTED_MODELS,
  testerAckKeyFor,
  testerBuildForSha,
  testerVersionChange,
  type CommunityFirmwareEntry,
} from "../lib/models";
import { checkFlyccOfficialOta, downloadOtaBinary, type FlyccOtaCheckResult } from "../lib/otaClient";
import { capturePreFlashSettings, loadPreFlashSettings } from "../lib/postFlashSettings";
import { buildRaceFrame, RACE_CMD } from "../lib/race";
import { StudioError, textKey, textOf } from "../lib/say";
import type { SettingsBackupSnapshot } from "../lib/settingsBackup";
import { isS52 } from "../s52/place";
import { useSession } from "../session";
import { rememberTesterInstall } from "../testerResultStore";
import { sentences } from "../util";
import { bringsNewSounds } from "./benefits";
import { buildLabel, MIN_BATTERY, modelName, olderBase, shortVersion, testerBase } from "./builds";
import { boardUnknown, buildsForPair, fitsPair } from "./compatible";
import { fetchWithProgress } from "./download";
import type { Confirmation, FlashCheck, Flasher, Loading } from "./flasher";
import { followAiroha } from "./progress";
import { expectedVersion } from "./receipt";
import { keptFile } from "./keptFile";
import { beginRun } from "./run";
import { runDevice } from "./runDevice";
import { useMakerServer } from "./useMakerServer";
import { useMaxLayout } from "./useMaxLayout";

/** A left and a right file, for models whose earbuds take different ones. */
interface LeftRightFiles {
  left: Uint8Array;
  right: Uint8Array;
  leftName: string;
  rightName: string;
}

interface TbPackage {
  file: File;
  data: Uint8Array;
  pkg: FotaPackageInfo;
  entry: CommunityFirmwareEntry | null;
  pair: LeftRightFiles | null;
}

const fileOf = (name: string, bytes: Uint8Array<ArrayBuffer>) =>
  new File([bytes], name, { type: "application/octet-stream" });

const fileNameOf = (url: string, fallback: string) => url.split("?")[0].split("/").pop() || fallback;

const sameSha = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const { choice, set: setLoaded, use: useLoaded } = keptFile<TbPackage | null>(null);

/** Everything the TigerBuilder (YFY) update needs: the loaded file, its gates and the run itself. */
export function useTbFlasher() {
  const { session, toast, fotaLock, setFotaLock, expectRestart, patchInfo, act, pending } = useSession();
  const { t } = useI18n();
  const loaded = useLoaded();
  const [loading, setLoading] = useState<Loading | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // What each box was ticked for, see `confirming`.
  const [ackFor, setAckFor] = useState<string | null>(null);
  const [testerAckFor, setTesterAckFor] = useState<string | null>(null);
  const [olderAckFor, setOlderAckFor] = useState<string | null>(null);
  // Typed recovery confirmation for earbuds that cannot report their model.
  const [recoveryText, setRecoveryText] = useState("");

  const yfy = session?.chipset === "yfy" ? session : null;
  const info = yfy?.info ?? null;
  const view = session ? describeSession(session) : null;
  const urls = info?.firmwareVersion
    ? getFlyccFotaUrls(info.firmwareVersion, info.fotaCompany)
    : null;
  const connectedProject = urls?.project ?? null;
  const isMaxHeadset = Boolean(yfy?.settings.isAirPodsMax || view?.model?.category === "max");
  const layout = useMaxLayout(yfy, connectedProject, isMaxHeadset);
  const { target: activeMaxTarget, result: layoutResult, optIn: maxOptIn } = layout;
  const sessionId = session?.id ?? null;

  const { file, data, pkg, entry: catalogEntry, pair: dualSideData } = loaded ?? {
    file: null,
    data: null,
    pkg: null,
    entry: null,
    pair: null,
  };

  const forget = () => {
    choice.current++;
    setLoaded(null);
    setLoading(null);
    setProblem(null);
    setAckFor(null);
    setTesterAckFor(null);
    setOlderAckFor(null);
    setRecoveryText("");
  };

  useEffect(() => {
    // A recovery confirmation is for one device and one package, never carried over.
    setRecoveryText("");
    if (!session) return;
    // The file stays for the next try, unless other earbuds were connected.
    if (loaded && (session.chipset !== "yfy" || (loaded.entry && !fitsPair(session, loaded.entry)))) forget();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  /** Runs one load. Whatever was chosen before is gone, and a newer choice wins. */
  const load = async (
    entry: CommunityFirmwareEntry | null,
    fetchPackage: (onProgress: (loaded: number, total: number) => void) => Promise<TbPackage>,
  ): Promise<boolean> => {
    if (fotaLock) return false;
    forget();
    const mine = choice.current;
    const entryId = entry?.id ?? null;
    setLoading({ entryId, percent: null });
    try {
      const next = await fetchPackage((done, total) => {
        if (choice.current === mine && total > 0) {
          setLoading({ entryId, percent: Math.round((done / total) * 100) });
        }
      });
      if (choice.current !== mine) return false;
      setLoaded(next);
      return true;
    } catch (e) {
      if (choice.current === mine) setProblem(textOf(t, e));
      return false;
    } finally {
      if (choice.current === mine) setLoading(null);
    }
  };

  /** Parses the left (or only) file, and the right one when the model needs both. */
  const read = async (
    left: { name: string; bytes: Uint8Array<ArrayBuffer> },
    right: { name: string; bytes: Uint8Array<ArrayBuffer> } | null,
    entry: CommunityFirmwareEntry | null,
  ): Promise<TbPackage> => {
    if (right) {
      const parsed = await parseFotaPackage(right.bytes);
      if (!parsed.sha256Valid || (entry?.rightSha256 && !sameSha(parsed.headerSha256, entry.rightSha256))) {
        throw new StudioError("fw.problem.damaged");
      }
    }
    const parsed = await parseFotaPackage(left.bytes);
    const leftOk = parsed.sha256Valid && (!entry?.sha256 || sameSha(parsed.headerSha256, entry.sha256));
    return {
      file: fileOf(left.name, left.bytes),
      data: left.bytes,
      pkg: parsed,
      entry,
      pair:
        right && leftOk
          ? { left: left.bytes, right: right.bytes, leftName: left.name, rightName: right.name }
          : null,
    };
  };

  const loadBuild = async (entry: CommunityFirmwareEntry): Promise<boolean> => {
    if (!fitsPair(session, entry)) {
      forget();
      setProblem(t("fw.problem.otherModel"));
      return false;
    }
    return load(entry, async (onProgress) => {
      const { bundledUrl, bundledLeftUrl, bundledRightUrl } = entry;
      if (bundledLeftUrl && bundledRightUrl) {
        const left = await fetchWithProgress(bundledLeftUrl, (done, total) => onProgress(done, total * 2));
        const right = await fetchWithProgress(bundledRightUrl, (done, total) =>
          onProgress(left.length + done, left.length + (total || left.length)),
        );
        return read(
          { name: fileNameOf(bundledLeftUrl, `${entry.version}_L.bin`), bytes: left },
          { name: fileNameOf(bundledRightUrl, `${entry.version}_R.bin`), bytes: right },
          entry,
        );
      }
      const bytes = await fetchWithProgress(bundledUrl ?? "", onProgress);
      return read({ name: fileNameOf(bundledUrl ?? "", `${entry.version}.bin`), bytes }, null, entry);
    });
  };

  const loadFiles = (files: File[]): Promise<boolean> =>
    load(null, async () =>
      read({ name: files[0].name, bytes: new Uint8Array(await files[0].arrayBuffer()) }, null, null),
    );

  /** Why an update that erases the sounds is not installed, and what these earbuds can have instead. */
  const noUpdates = () => {
    if (!isS52(session)) return t("firmware.officialWipesSounds");
    const guided = buildsForPair(session).some((b) => b.guide);
    return sentences([t("s52.offer.why"), ...(guided ? [t("s52.offer.instead", { list: t("fw.row.all") })] : [])]);
  };

  const version = info?.firmwareVersion;
  const maker = useMakerServer<FlyccOtaCheckResult>({
    name: "FlyCC",
    sessionId,
    ask:
      info && version
        ? () => {
            const firstPart = (v: string | null | undefined) =>
              v?.includes("_") ? v.slice(0, v.indexOf("_")).trim() : null;
            const moduleChip = firstPart(info.fotaModule);
            const chip =
              moduleChip && /^AB15\d{2}[A-Z0-9]*$/i.test(moduleChip) ? moduleChip : (urls?.chip ?? undefined);
            return checkFlyccOfficialOta(version, chip, {
              project: firstPart(info.fotaCompany) ?? urls?.project ?? undefined,
              company: info.fotaCompany ?? undefined,
              module: info.fotaModule ?? undefined,
            });
          }
        : null,
    read: (r) => ({
      version: r.latestVersion,
      isNewer: r.isUpdateAvailable,
      notes: r.releaseNotes ?? null,
      fileNames: r.files.map((f) => f.filename),
      blocked: officialUpdateWipesSounds(r) ? noUpdates() : null,
    }),
    fetchFiles: (r, onProgress) =>
      load(null, async (report) => {
        const both = (done: number, total: number) => {
          onProgress(done, total);
          report(done, total);
        };
        if (r.mode !== "dual-lr") {
          const only = r.files.find((f) => f.role === "unified") ?? r.files[0];
          if (!only) throw new StudioError("fw.problem.noMakerFile");
          return read({ name: only.filename, bytes: await downloadOtaBinary(only.proxyPath, both) }, null, null);
        }
        const leftFile = r.files.find((f) => f.role === "left");
        const rightFile = r.files.find((f) => f.role === "right");
        if (!leftFile || !rightFile) throw new StudioError("firmware.errOfficialMissingSide");
        const left = await downloadOtaBinary(leftFile.proxyPath, (done, total) => both(done, total * 2));
        const right = await downloadOtaBinary(rightFile.proxyPath, (done, total) =>
          both(left.length + done, left.length + (total || left.length)),
        );
        return read({ name: leftFile.filename, bytes: left }, { name: rightFile.filename, bytes: right }, null);
      }),
  });

  const loadMaxOverride = (): Promise<boolean> => {
    if (!layoutResult?.ok || !maxOptIn || !activeMaxTarget) return Promise.resolve(false);
    const target = activeMaxTarget;
    return load(null, async (onProgress) => {
      // The vendor's own file goes through Studio's OTA proxy, the route the official update
      // uses. The tester build is served by Studio itself, like its other community builds.
      const bytes =
        target.variant === "official"
          ? await downloadOtaBinary(officialMaxProxyPath(target), onProgress)
          : await fetchWithProgress(target.bundledUrl ?? "", onProgress);
      const next = await read({ name: target.fileName, bytes }, null, null);
      // Either way it must be exactly the pinned file before anything else touches it.
      const mismatch = verifyPinnedOfficialMaxPackage(next.pkg, target);
      if (mismatch) throw new Error(mismatch);
      return next;
    });
  };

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
      ? [{ label: t("common.headset"), value: info.batteryAgent ?? info.batteryLeft }]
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
  const batteryLevels = batteryBuds
    .map((bud) =>
      t("firmware.batteryLevel", {
        label: bud.label,
        value: bud.value === null ? t("common.unknown") : `${bud.value}%`,
      }),
    )
    .join(" · ");
  const batteryDetail = batteryOk
    ? batteryLevels
    : !batteryRead || batteryMissing.length === batteryBuds.length
      ? t("fw.check.batteryUnread")
      : t(batteryMissing.length > 0 ? "fw.check.batteryOneMissing" : "fw.check.batteryLow", {
          levels: batteryLevels,
          min: MIN_BATTERY,
        });
  const projectMatch = pkg
    ? checkFotaProjectMatch(
        info?.firmwareVersion,
        pkg.version,
        file?.name ?? maker.raw?.project ?? null,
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
  // Looked up by hash, so a tester build keeps its rules when it is loaded as a local file.
  const testerBuild = testerBuildForSha(pkg?.headerSha256);
  const testerVersions = testerBuild?.tester?.fromVersions.join(" / ") ?? "";
  const testerIsMax =
    testerBuild?.advisories?.some((a) => a === "testerBuildMax" || a === "testerBuildMaxFew") ?? false;
  const testerAckKey = testerAckKeyFor(testerBuild);
  const testerChange = testerVersionChange(testerBuild, info?.firmwareVersion);
  const testerBaseOk = testerBuild
    ? runsTesterBase(testerBuild, info?.firmwareVersion)
    : undefined;
  // A headset is not to be changed for a test, so only earbuds get a version to start from.
  const testerFirst =
    testerBuild && !testerBaseOk && !testerIsMax ? testerBase(testerBuild, buildsForPair(session)) : undefined;
  const testerVersionMessage = !readBaseVersion(info?.firmwareVersion)
    ? t("firmware.gateTesterUnread")
    : testerIsMax
      ? t("firmware.gateTesterVersionMax", {
          version: testerVersions,
          current: readBaseVersion(info?.firmwareVersion) ?? "",
        })
      : t(testerFirst ? "firmware.gateTesterVersion" : "firmware.gateTesterVersionOnly", {
          version: testerVersions,
          name: testerFirst ? buildLabel(testerFirst) : "",
        });
  // A confirmation counts for this connection and these exact files. After a new connection or
  // with another file the boxes are empty again.
  const confirming = confirmationKey(sessionId, pkg?.headerSha256, dualSideData);
  const ack = ackFor === confirming;
  const testerAck = testerAckFor === confirming;
  // Which flasher runs, or why none may: a single image must never stand in for a pair.
  const hostOs = detectHostOs();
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
    testerBaseOk,
    transport: yfy?.kind ?? null,
    hostOs: detectHostOs(),
  });
  const bleOnIos = isBleFlashOnIos({
    transport: yfy?.kind ?? null,
    hostOs,
  });
  const flashPlanMessage = flashPlan.ok
    ? null
    : flashPlan.refusal === "ble-ios"
      ? t("firmware.gateBleIos")
      : flashPlan.refusal === "withheld-build"
      ? t("firmware.gateWithheldBuild")
      : flashPlan.refusal === "tester-other-version"
      ? testerVersionMessage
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
  // H23 .50 outside the vendor's manifest (the verified one-byte iOS 27 fix, or the
  // official file on a .41 unit behind `?tester=h23-50`): layout check passed + explicit opt-in.
  // Versions the manifest lists never need the official override. The package loaded must match
  // the active target.
  const maxOverrideCandidate =
    activeMaxTarget !== null &&
    isOfficialMaxOverrideCandidate(
      {
        testerEnabled: true,
        isMaxHeadset,
        project: connectedProject,
        module: info?.fotaModule,
        firmwareVersion: info?.firmwareVersion,
      },
      activeMaxTarget,
    );
  const guardTarget = pinnedMaxTargetFor(pkg);
  const layoutGuardRequired = requiresMaxLayoutGuard(pkg, info?.firmwareVersion, guardTarget);
  // A tester build can bring its own check. The flasher runs it, there is no card for it.
  const flashGuard = (layoutGuardRequired ? guardTarget : null) ?? testerFlashGuardFor(pkg?.headerSha256);
  const layoutGuardOk =
    !layoutGuardRequired ||
    (maxOverrideCandidate &&
      guardTarget?.id === activeMaxTarget?.id &&
      maxOptIn &&
      Boolean(layoutResult?.ok));
  const shaOk = Boolean(pkg?.sha256Valid);
  const catalogOk =
    !catalogEntry?.sha256 ||
    (pkg
      ? pkg.headerSha256.toLowerCase() === catalogEntry.sha256.toLowerCase()
      : false);
  const packageLoading = loading !== null;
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
    catalogOk;

  const name = catalogEntry
    ? buildLabel(catalogEntry)
    : pkg?.version && readBaseVersion(pkg.version)
      ? shortVersion(pkg.version)
      : (file?.name ?? "");
  // Not a gate: the maker's own older version is a valid choice, but nobody should end up there
  // without having read what it means.
  const older = olderBase(info?.firmwareVersion, catalogEntry?.version ?? pkg?.version);
  const olderAck = !older || olderAckFor === confirming;

  const waitingFor = (ready: boolean, ok: boolean) => (!ready ? "waiting" : ok ? "ok" : "failed");
  const charging = !isMaxHeadset && budsChargingInCase(info?.batteryCharging);
  // These two refusals have a line of their own below.
  const planIsAboutTheFile =
    !flashPlan.ok && flashPlan.refusal !== "ble-ios" && flashPlan.refusal !== "tester-other-version";
  /** Not firmware, or damaged: then nothing the file says about itself can be believed. */
  const unreadable = pkg !== null && !shaOk;
  /** Why the file is not for these earbuds, or that the owner vouched for it. */
  const modelDetail = () => {
    // Another file does not help these earbuds, so nothing here may ask for one.
    if (pkg && boardUnknown(session)) return t("flash.model.borrowed");
    if (!projectOk && updateWipesSounds(projectMatch?.deviceProject ?? projectMatch?.pkgProject)) {
      return noUpdates();
    }
    if (!chipOk) return t("fw.check.otherChip");
    if (!projectOk) {
      return recoveryToken
        ? t("firmware.projectUnknownDevice", { project: recoveryToken })
        : t("firmware.projectMismatch");
    }
    if (planIsAboutTheFile) return flashPlanMessage ?? undefined;
    return projectMatch?.viaRecoveryOverride
      ? t("firmware.recoveryActive", { project: projectMatch.pkgProject ?? "" })
      : undefined;
  };
  const checks: FlashCheck[] = [
    {
      id: "buds",
      title: t(isMaxHeadset ? "fw.check.headset" : "fw.check.buds"),
      state: !yfy ? "waiting" : !isMaxHeadset && !linked ? "failed" : charging ? "warning" : "ok",
      detail: !isMaxHeadset && yfy && !linked ? t("fw.check.oneBud") : charging ? t("firmware.budsInCase") : undefined,
    },
    {
      id: "battery",
      title: t("fw.check.battery", { min: MIN_BATTERY }),
      state: waitingFor(Boolean(yfy), batteryOk),
      detail: yfy ? batteryDetail : undefined,
    },
    {
      id: "model",
      title: t("fw.check.model"),
      state: waitingFor(Boolean(pkg && yfy) && !unreadable, chipOk && projectOk && !planIsAboutTheFile),
      detail: pkg && yfy && !unreadable ? modelDetail() : undefined,
    },
    {
      id: "file",
      title: t("fw.check.file"),
      state: waitingFor(Boolean(pkg), shaOk && catalogOk),
      detail:
        pkg && !(shaOk && catalogOk)
          ? t(unreadable && !catalogEntry ? "fw.check.notFirmware" : "fw.problem.damaged")
          : undefined,
    },
  ];
  if (bleOnIos) {
    checks.push({
      id: "transport",
      title: t("firmware.checkTransport"),
      state: "failed",
      detail: t("firmware.transportBleIosDetail"),
    });
  }
  if (testerBuild) {
    checks.push({
      id: "tester",
      title: t("firmware.checkTesterVersion", { version: testerVersions }),
      state: waitingFor(Boolean(yfy), testerBaseOk === true),
      detail: yfy && !testerBaseOk ? testerVersionMessage : undefined,
      first: readBaseVersion(info?.firmwareVersion) ? testerFirst : undefined,
    });
  }
  if (layoutGuardRequired) {
    checks.push({
      id: "layout",
      title: t("firmware.checkMaxLayout", { version: guardTarget?.toVersion ?? "" }),
      state: waitingFor(Boolean(yfy), layoutGuardOk),
      detail:
        !maxOverrideCandidate || guardTarget?.id !== activeMaxTarget?.id
          ? t("firmware.maxLayoutNeedsTester")
          : !layoutResult?.ok
            ? t("firmware.maxLayoutNeedsCheck")
            : !maxOptIn
              ? t("firmware.maxLayoutNeedsOptIn")
              : t("firmware.maxLayoutReady"),
    });
  }

  const confirmations: Confirmation[] = [
    {
      id: "risk",
      text: t("firmware.ackText"),
      checked: ack,
      disabled: fotaLock || packageLoading || !pkg,
      onChange: (on) => setAckFor(on ? confirming : null),
    },
  ];
  if (testerBuild) {
    confirmations.push({
      id: "tester",
      text: t(testerAckKey),
      checked: testerAck,
      disabled: fotaLock || packageLoading || !pkg,
      onChange: (on) => setTesterAckFor(on ? confirming : null),
      tester: true,
    });
  }
  if (older) {
    confirmations.push({
      id: "older",
      text: t("fw.older.ack", older),
      checked: olderAck,
      disabled: fotaLock || packageLoading || !pkg,
      onChange: (on) => setOlderAckFor(on ? confirming : null),
    });
  }

  /**
   * Cancel active FOTA transaction so the next attempt starts clean:
   * - `libfota1562` (AB1561M / AB1562 / AB1563): plain `0x05` `0x1C03 [7, 1, 0xFF, reason]`
   * - `libfota1568` (AB1568 / AB157x): `0x15`-headed `0x1C03 [7, 1 = Single / 3 = TWS, reason]`
   */
  const sendCancel = async (reason: 0 | 1) => {
    if (!yfy || !yfy.race.transport.connected) return;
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

  const install = async () => {
    if (!yfy || !data || !allOk || !ack || (testerBuild && !testerAck)) return;
    if (!olderAck) return;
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
    const soundsOnly = isRofsOnlyFotaPackage(pkg);
    const run = beginRun({
      family: "yfy",
      build: {
        name,
        entryId: (catalogEntry ?? testerBuild)?.id ?? null,
        sha256: pkg?.headerSha256 ?? "",
        soundsOnly,
        newSounds: soundsOnly || bringsNewSounds((catalogEntry ?? testerBuild)?.benefits),
        tester: Boolean(testerBuild),
      },
      ...runDevice(yfy, isMaxHeadset ? "headset" : "pair"),
    });
    const update = followAiroha();
    let started = false;
    let committing = 0;
    let before: SettingsBackupSnapshot | null = null;
    const expected = expectedVersion(pkg?.version, soundsOnly, reportedVersion(yfy));
    setFotaLock(true);
    try {
      // The saved sounds are read before the update starts. A sound pack resets nothing.
      before = soundsOnly ? null : await capturePreFlashSettings(yfy, run.signal);
      const snapshot = yfy.kind === "demo" ? null : before;
      const flashOpts = {
        signal: run.signal,
        minBatteryPercent: MIN_BATTERY,
        expectedDeviceVersion: yfy.info.firmwareVersion,
        expectedDeviceCompany: yfy.info.fotaCompany,
        fallbackPkgHint: file?.name ?? maker.raw?.project ?? null,
        recoveryProjectConfirmation: recoveryText,
        onProgress: (p: FotaProgress) => run.report(update.report(p)),
      };
      // The route was fixed by `planYfyFlash`. A refusal never gets here: `allOk` includes
      // `flashPlan.ok`, which is also what lets `flashPlan.route` type-check below.
      const peer = yfy.info.peer;
      if ((layoutGuardRequired || flashGuard) && flashPlan.route !== "single-unit") {
        throw new StudioError("firmware.maxLayoutNeedsTester");
      }
      // A two-cup headset reports one battery level; earbuds report one per bud.
      const pairBatteries = isMaxHeadset
        ? batteryBuds
        : [
            { label: "Primary", value: yfy.info.batteryAgent },
            { label: "Partner", value: yfy.info.batteryPartner },
          ];
      started = true;
      const { commit } =
        flashPlan.route === "left-right-pair"
          ? await (async () => {
              if (!dualSideData || !peer) {
                throw new StudioError("firmware.gatePairNeedsPartner");
              }
              // Never guess: writing the left image to the right bud (or the
              // reverse) is not recoverable from the app.
              const sides = assignLeftRightImages(
                await yfy.race.getAudioChannel(1500),
                dualSideData,
                isMaxHeadset,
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
                  agentSide: sides.agentSide,
                  headset: isMaxHeadset,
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
                  singleProtocol: isDeviceAb1562 || flashGuard ? "ab1562" : "auto",
                  // Read again inside the flasher, after the partition query and before any erase.
                  ...(flashGuard ? { maxLayoutGuard: flashGuard } : {}),
                },
              )
            : flashPlan.route === "same-image-both-buds"
              ? await (async () => {
                  if (!peer) throw new StudioError("firmware.gatePairNeedsPartner");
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
      // Stop was pressed while the last comparison ran.
      if (run.signal.aborted) throw new StudioError("firmware.statusCancelled");
      // Commit & reboot immediately after integrity passes so the earbuds'
      // FOTA transaction never times out waiting for a second manual button click.
      committing = Date.now();
      run.installing();
      expectRestart({ build: name });
      const { outcome, settingsSaved } = await installUpdate(yfy, commit, snapshot);
      if (testerBuild && yfy.kind !== "demo") rememberTesterInstall(testerBuild.id);
      run.finish({
        expected,
        restartConfirmed: outcome === "acknowledged",
        settings: { kept: settingsSaved, snapshot: before },
      });
    } catch (error) {
      expectRestart(null);
      const stopped = run.signal.aborted;
      const { aftermath, canContinue } = update.ending(error, committing > 0);
      const refused = textKey(error) === "flash.buildRefused";
      // Where each earbud gets its own command, only one of them may have heard it, and the one
      // that answers cannot speak for the other.
      const oneCommand = flashPlan.ok && (flashPlan.route === "tws" || flashPlan.route === "single-unit");
      if (started) await sendCancel(stopped ? 0 : 1);
      run.fail({
        error,
        stopped,
        aftermath,
        canContinue: canContinue && !refused,
        refused,
        maybe:
          aftermath === "unknown" && oneCommand
            ? {
                expected,
                restartConfirmed: false,
                settings: { kept: (loadPreFlashSettings()?.savedAt ?? 0) >= committing, snapshot: before },
              }
            : undefined,
      });
    } finally {
      setFotaLock(false);
    }
  };

  /** Both earbuds can wake up at any time: ask again who answers and how full they are. */
  const recheck = async () => {
    await act("firmwareRecheck", async () => {
      if (!yfy) return;
      // One empty answer is normal right after they connect.
      const peer = await waitForPeerDestination(yfy.race);
      patchInfo({ peer, ...(await yfy.yfy.readBatterySnapshot()) });
    });
  };

  const flasher: Flasher = {
    family: "yfy",
    chosen: pkg && file ? {
      name,
      entry: catalogEntry,
      fileNames: dualSideData ? [dualSideData.leftName, dualSideData.rightName] : [file.name],
      size: dualSideData ? dualSideData.left.length + dualSideData.right.length : file.size,
      sha256: pkg.headerSha256,
    } : null,
    loading,
    problem,
    checks,
    confirmations,
    canInstall: allOk && ack && !(testerBuild && !testerAck) && olderAck,
    install,
    loadBuild,
    loadFiles,
    forget,
    recheck: yfy ? () => void recheck() : null,
    rechecking: Boolean(pending.firmwareRecheck),
    files: {
      accept: ".bin,application/octet-stream",
      leftAndRight: false,
      demo: yfy?.kind === "demo" ? async () => loadFiles([await buildDemoFotaPackage()]) : null,
    },
    maker: yfy ? maker : null,
  };

  return {
    flasher,
    pkg,
    /** The build the file belongs to, also when it was opened as a file. */
    entry: catalogEntry ?? testerBuild ?? null,
    testerChange,
    recovery:
      recoveryToken && pkg
        ? {
            project: recoveryToken,
            model: recoveryModelName,
            text: recoveryText,
            setText: (text: string) => {
              setRecoveryText(text);
              setAckFor(null);
              setTesterAckFor(null);
              setOlderAckFor(null);
            },
          }
        : null,
    maxOverride:
      maxOverrideCandidate && activeMaxTarget
        ? { ...layout, target: activeMaxTarget, current: info?.firmwareVersion ?? "", load: loadMaxOverride }
        : null,
  };
}

export type TbFlasher = ReturnType<typeof useTbFlasher>;
