import { Bluetooth } from "lucide-react";
import { useCallback, useEffect, useRef, type ReactNode } from "react";
import { ProgressBar, Subpage } from "../components/ui";
import { describeSession, reportedVersion } from "../deviceView";
import { controlsIn, useKeepFocus } from "../controls/keepFocus";
import { BuildList } from "../firmware/BuildList";
import { MODEL_PAGE, buildsForModel, modelName } from "../firmware/builds";
import { modelUnread } from "../firmware/compatible";
import { FirmwareCopyPage } from "../firmware/FirmwareCopyPage";
import { useFlashers, type Flashers } from "../firmware/flashers";
import { GetReadyPage } from "../firmware/GetReadyPage";
import { InstalledPage } from "../firmware/InstalledPage";
import { rememberInstall } from "../firmware/installs";
import { LookInsidePage } from "../firmware/LookInsidePage";
import { MakerServerPage } from "../firmware/MakerServerPage";
import { MaxOverrideCard } from "../firmware/MaxOverrideCard";
import { ModelPicker } from "../firmware/ModelPicker";
import { OwnFilePage } from "../firmware/OwnFilePage";
import { judgeUpdate } from "../firmware/receipt";
import { clearRun, hideRun, isReturn, markBack, useFlashRun, waitsForVersion, type FlashRun } from "../firmware/run";
import { StatusPage } from "../firmware/StatusPage";
import { useFirmwareStatus } from "../firmware/summary";
import { UpdateLayer } from "../firmware/UpdateLayer";
import { useUnfinished } from "../firmware/secondEarbud";
import { EarbudWaits, PausedUpdate, SecondEarbudNote } from "../firmware/UpdateNotes";
import { useI18n } from "../i18n";
import { detectHostOs } from "../lib/connectGuidance";
import { stableDeviceKey } from "../lib/deviceKey";
import { COMMUNITY_FIRMWARES, type CommunityFirmwareEntry } from "../lib/models";
import { reportLog } from "../report/sessionLog";
import { S52Pointer } from "../s52/Pointer";
import { useSession, type Session } from "../session";
import { useChimePlayer } from "../useChimePlayer";

/** Whether to remember this build as installed, by what the earbuds report. */
function tookOver({ device, result, failure }: FlashRun, after: string): boolean {
  const sent = result ?? failure?.maybe;
  // One of two earbuds may have been left out, and the one that answers does not say so.
  if (!sent || sent.nextSide) return false;
  const verdict = judgeUpdate({ before: device.versionBefore, after, expected: sent.expected });
  // After a normal restart it is enough that nothing speaks against it.
  return failure ? verdict === "confirmed" || verdict === "changed" : verdict !== "old" && verdict !== "other";
}

/**
 * Notes what the earbuds report once they are back after an update. True from the moment they are
 * connected until that is known.
 */
export function useReturn(run: FlashRun | null, session: Session | null, bluetrum: Flashers["bluetrum"]): boolean {
  const { patchInfo, patchHlInfo } = useSession();
  const asked = useRef<number | null>(null);
  const reading =
    run !== null &&
    waitsForVersion(run) &&
    session !== null &&
    session.id !== run.after?.sessionId &&
    isReturn(run, session, describeSession(session).model?.id ?? null);
  useEffect(() => {
    if (!run) return;
    if (run.phase === "back" && session?.id !== run.after?.sessionId) {
      // The receipt stays when the connection drops, for example because a headset goes into its
      // case. It ends with the next earbuds, and before a second earbud, which has its own note.
      if (session || run.result?.nextSide) clearRun();
      return;
    }
    if (!reading) return;
    if (bluetrum?.notAsked) {
      // The answer, or that there is none, changes the session or the flasher. Then this goes on.
      if (asked.current !== session.id) bluetrum.flasher.recheck?.();
      asked.current = session.id;
      return;
    }
    let version = reportedVersion(session);
    const { entryId } = run.build;
    const expected = run.result?.expected ?? null;
    if (session.kind === "demo" && run.phase === "restarting") {
      // There is no demo of every build. Pretend it took, as real earbuds would. While one
      // earbud still waits for its turn, that one answers, with the old version.
      const pretend = { yfy: patchInfo, huilian: patchHlInfo, hr: null, bluetrum: null }[session.chipset];
      if (pretend && expected && !run.result?.nextSide) {
        pretend({ firmwareVersion: expected });
        version = expected;
      }
    } else if (session.kind === "demo") {
      // Nothing was installed.
    } else if (!entryId) {
      // A file of one's own can report the same number as what was there before.
      rememberInstall(stableDeviceKey(session), null);
    } else if (version && tookOver(run, version)) {
      rememberInstall(stableDeviceKey(session), { entryId, reported: version, at: Date.now() });
    }
    markBack(session.id, version);
  }, [run, session, reading, bluetrum, patchInfo, patchHlInfo]);
  return reading;
}

/** Firmware cannot be sent from an iPhone or iPad. */
const canUpdateHere = () => detectHostOs() !== "ios";

/** Say so before a version is chosen. */
function IosNotice() {
  const { t } = useI18n();
  if (canUpdateHere()) return null;
  return (
    <div className="notice notice-warn text-[13px]" role="status" data-ios-firmware-notice>
      <Bluetooth size={16} aria-hidden className="mt-0.5 flex-none" />
      <span>{t("firmware.gateBleIos")}</span>
    </div>
  );
}

function HeadsetPage({ tb, onReady }: { tb: Flashers["tb"]; onReady: () => void }) {
  const { fotaLock } = useSession();
  const { maxOverride: max, flasher } = tb;
  if (!max) return null;
  const { loading, problem } = flasher;
  return (
    <>
      <MaxOverrideCard
        target={max.target}
        current={max.current}
        locked={fotaLock}
        checking={max.checking}
        verdict={max.result}
        error={max.error ?? problem}
        optIn={max.optIn}
        onOptIn={max.setOptIn}
        downloading={loading !== null}
        onCheck={() => void max.check()}
        onDownload={async () => {
          if (await max.load()) onReady();
        }}
      />
      {loading?.percent != null && <ProgressBar percent={loading.percent} animated />}
    </>
  );
}

export function FirmwareTab() {
  const { t } = useI18n();
  const { session, section, setTab, goUp, fotaLock, toast } = useSession();
  const flashers = useFlashers();
  const status = useFirmwareStatus(session);
  const run = useFlashRun();
  const chimes = useChimePlayer(
    useCallback(
      (why: string) => {
        // The reason is the browser's own English.
        reportLog.error("chime.play", why);
        toast({ tone: "error", title: t("firmware.toastChimeFailed") });
      },
      [toast, t],
    ),
  );

  const { tb, hr, huilian, bluetrum, current } = flashers;
  const reading = useReturn(run, session, bluetrum);
  const open = (page: string) => setTab("firmware", page);
  const ready = () => open("ready");
  const wanted = useRef<CommunityFirmwareEntry | null>(null);
  const choose = (build: CommunityFirmwareEntry) => {
    if (!current || fotaLock) return;
    // Its own page downloads and checks everything itself.
    if (build.guide) return open(build.guide);
    wanted.current = build;
    void current.loadBuild(build);
    ready();
  };
  const offer = canUpdateHere() ? choose : undefined;
  useEffect(() => {
    // What went wrong with a file is over once the owner looks at another page.
    if (section !== "ready" && current?.problem) current.forget();
    // Only on the way to another page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section]);
  const closeRun = () => {
    clearRun();
    setTab("firmware");
  };
  /** To the checks with this very file. One that is gone is downloaded, or chosen by the owner. */
  const goOnWith = (file: { entryId: string | null; sha256: string } | null) => {
    if (file && current?.chosen?.sha256 === file.sha256) return ready();
    const build = COMMUNITY_FIRMWARES.find((b) => b.id === file?.entryId);
    if (build) choose(build);
    else open("file");
  };
  /** The other earbud needs the very same file. */
  const finishPair = () => goOnWith(huilian.halfDone);
  /** Back to the checks with the same file. A failure stays known until the next try. */
  const again = () => {
    if (!run) return;
    if (run.phase === "failed") {
      // What the checks say is from before: an earbud that went missing still counts as there.
      // Bluetrum earbuds are only asked at the press of the button for it.
      if (current && !current.rechecking && !bluetrum?.notAsked) current.recheck?.();
      if (!run.failure?.sameSide) {
        hideRun();
        return goOnWith(run.build);
      }
      // It has the update, and the note says which one is next.
      clearRun();
      return finishPair();
    }
    clearRun();
    goOnWith(run.build);
  };

  /** An update that was put aside: only the connection it was sent over takes it further. */
  const paused = run && !run.open ? run : null;
  const { note, waits, onlyAsked } = useUnfinished(session, huilian.inOtaMode);
  const half = run ? null : note;
  /** The page before an update has a way on of its own. */
  const getReady = section === "ready" && session !== null;
  // A file of one's own is not kept: on this page the owner chooses it again.
  const mustChoose = section === "file" && !half?.entryId && huilian.flasher.chosen?.sha256 !== half?.sha256;
  /** Where the same version can come from when nobody noted which one it was. */
  const ways = [
    status?.builds.length ? { page: "versions", label: t("fw.row.all") } : null,
    current?.maker ? { page: "server", label: t("fw.row.maker") } : null,
    { page: "file", label: t("fw.row.file") },
  ].flatMap((way) => (way && way.page !== section && offer ? [{ label: way.label, open: () => open(way.page) }] : []));

  const area = useRef<HTMLDivElement>(null);
  useKeepFocus("[data-firmware]");
  const covered = Boolean(run?.open);
  const wasCovered = useRef(covered);
  useEffect(() => {
    // The update took the focus with it. The page behind it is read out from its heading on, or
    // from the one thing left to do when the earbuds are away.
    if (wasCovered.current && !covered && document.activeElement === document.body) {
      const start = area.current?.querySelector<HTMLElement>("h1") ?? controlsIn(area.current)[0];
      start?.focus({ preventScroll: true });
    }
    wasCovered.current = covered;
  }, [covered]);

  const subpage = (page: { title: string; intro?: string; content: ReactNode }) => (
    <Subpage title={page.title} intro={page.intro} onBack={goUp} backLabel={t("tabs.firmware")}>
      {page.content}
    </Subpage>
  );

  const page = (): ReactNode => {
    if (!session || !status) {
      if (paused) return null;
      if (section === "file") {
        return subpage({
          title: t("fw.look.title"),
          intro: t("fw.look.intro"),
          content: <LookInsidePage onConnect={canUpdateHere() ? () => setTab("home") : undefined} />,
        });
      }
      const model = section?.startsWith(MODEL_PAGE) ? section.slice(MODEL_PAGE.length) : null;
      const builds = model ? buildsForModel(model) : [];
      if (!model || builds.length === 0) {
        return <ModelPicker onPick={(id) => open(MODEL_PAGE + id)} onFile={() => open("file")} />;
      }
      return subpage({
        title: modelName(model),
        intro: t("fw.models.look"),
        content: <BuildList builds={builds} chimes={chimes} />,
      });
    }
    switch (section) {
      case "ready":
        return <GetReadyPage flashers={flashers} onRetry={() => wanted.current && choose(wanted.current)} onChoose={choose} onBack={goUp} />;
      case "versions":
        if (status.builds.length === 0) break;
        return subpage({
          title: t(modelUnread(session) ? "fw.row.anyModel" : "fw.row.all"),
          intro: modelUnread(session) ? t("fw.unread.list") : undefined,
          content: (
            <BuildList
              builds={status.builds}
              chimes={chimes}
              installedId={status.check?.result?.matchedEntry?.id ?? status.noted?.build.id ?? null}
              reported={status.reported}
              locked={fotaLock}
              anyModel={modelUnread(session)}
              onChoose={offer}
            />
          ),
        });
      case "server":
        if (!current?.maker) break;
        return subpage({
          title: t("fw.row.maker"),
          content: (
            <MakerServerPage
              maker={current.maker}
              loadProblem={current.problem}
              reported={status.reported}
              onReady={offer && ready}
            />
          ),
        });
      case "file":
        if (!current) break;
        return subpage({
          title: t("fw.row.file"),
          intro: t("fw.file.intro"),
          content: <OwnFilePage flasher={current} hr={hr} onReady={ready} />,
        });
      case "installed":
        return subpage({
          title: t("fw.row.check"),
          intro: t("fw.verify.intro"),
          content: <InstalledPage session={session} onChoose={offer} />,
        });
      case "headset":
        if (!tb.maxOverride) break;
        return subpage({ title: t("fw.row.headset"), content: <HeadsetPage tb={tb} onReady={ready} /> });
      case "copy":
        if (session.chipset !== "huilian") break;
        return subpage({
          title: t("fw.row.copy"),
          content: <FirmwareCopyPage session={session} table={huilian.liveTable} />,
        });
    }
    return (
      <StatusPage session={session} status={status} flashers={flashers} chimes={chimes} onChoose={offer} onOpen={open} />
    );
  };

  return (
    <>
      <div ref={area} data-firmware className="grid min-w-0 grid-cols-1 gap-3 sm:gap-5">
        <IosNotice />
        <S52Pointer />
        {paused && !getReady && <PausedUpdate run={paused} />}
        {half && !getReady && (
          <SecondEarbudNote note={half} waits={waits} locked={fotaLock} onFinish={mustChoose ? undefined : finishPair} />
        )}
        {!run && !half && !getReady && (waits || onlyAsked) && <EarbudWaits onlyAsked={onlyAsked} ways={ways} />}
        {page()}
      </div>
      {run?.open && (
        <UpdateLayer
          run={run}
          session={session}
          reading={reading}
          onAgain={again}
          onAnyway={() => {
            again();
            // After that: choosing the file takes back what was said about the one before.
            huilian.updateAgain();
          }}
          onOtherVersion={() => {
            clearRun();
            open(run.family === "bluetrum" ? "file" : "versions");
          }}
          onNextEarbud={() => {
            clearRun();
            finishPair();
          }}
          onDevice={() => {
            clearRun();
            setTab("identity");
          }}
          onStatus={() => {
            // They were asked when they came back, and gave no answer. This is a second try.
            if (run.family === "bluetrum" && !run.after?.version) current?.recheck?.();
            closeRun();
          }}
          onDone={closeRun}
        />
      )}
    </>
  );
}
