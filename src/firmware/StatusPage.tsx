import {
  Bluetooth,
  CircleCheck,
  ChevronDown,
  CloudDownload,
  DatabaseBackup,
  FileUp,
  FlaskConical,
  Layers,
  Play,
  RefreshCw,
  ShieldCheck,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { PostFlashRestore } from "../components/PostFlashRestore";
import { Button, ListCard, ListRow } from "../components/ui";
import { useI18n } from "../i18n";
import { ChimesOffer } from "../device/chimes/ChimesOffer";
import { canCheckSounds } from "../device/pages";
import { detectHostOs } from "../lib/connectGuidance";
import { hasNewerIosUpdate } from "../lib/maxLayout";
import { replacementFor, type CommunityFirmwareEntry } from "../lib/models";
import { S52Offer } from "../s52/Offer";
import { useSession, type Session, type YfySession } from "../session";
import type { ChimePlayer } from "../useChimePlayer";
import { cx } from "../util";
import { BuildBenefits } from "./BuildBenefits";
import { BuildDetails } from "./BuildDetails";
import { buildLabel, olderBase, shortVersion } from "./builds";
import { ChimeAudition } from "./ChimeAudition";
import { boardUnknown, makerHasNothing, modelUnread, pairFacts, resetsText, updatesEraseSounds } from "./compatible";
import { longDate } from "./dates";
import { FirmwareAdvisories } from "./FirmwareAdvisories";
import "./firmware.css";
import type { Flashers } from "./flashers";
import { HrRestoreNotice } from "./HrRestoreNotice";
import { canCheckInstalled, lacksPopup } from "./installedCheck";
import type { FirmwareStatus } from "./summary";
import { VersionPair } from "./VersionPair";

function Notice({ icon: Icon, title, children }: { icon: LucideIcon; title?: string; children: ReactNode }) {
  return (
    <div className="notice notice-warn text-[13px]" role="status">
      <Icon size={16} aria-hidden className="mt-0.5 flex-none" />
      <div className="min-w-0">
        {title && <div className="font-medium text-ink">{title}</div>}
        {children}
      </div>
    </div>
  );
}

/** A fact about these earbuds that matters before any version is chosen. */
function PairNotices({ session, status }: { session: Session; status: FirmwareStatus }) {
  const { t } = useI18n();
  const info = session.chipset === "yfy" ? session.info : null;
  const ble = session.chipset === "yfy" && session.kind === "webbluetooth";
  return (
    <>
      {lacksPopup(session, status.check) && (
        <Notice icon={TriangleAlert} title={t("firmware.unpatchedTitle")}>
          {t("firmware.unpatchedBody")}
        </Notice>
      )}
      {hasNewerIosUpdate(pairFacts(session).project, info?.firmwareVersion) && (
        <Notice icon={CloudDownload}>{t("firmware.officialNewerIosHint")}</Notice>
      )}
      {ble && detectHostOs() !== "ios" && <Notice icon={Bluetooth}>{t("fw.status.ble")}</Notice>}
    </>
  );
}

function Headline({ test, title, children }: { test?: boolean; title: string; children?: ReactNode }) {
  const Icon = test ? FlaskConical : CircleCheck;
  return (
    <div className="flex items-start gap-3">
      <Icon size={22} aria-hidden className={cx("mt-0.5 flex-none", test ? "text-warn" : "text-ok")} />
      <div className="min-w-0">
        <h2 className="text-[17px] leading-tight font-semibold tracking-[-0.02em]">{title}</h2>
        {children && <p className="mt-1 text-[14px] leading-relaxed text-ink-2">{children}</p>}
      </div>
    </div>
  );
}

/** Everything here depends on the model, so the first thing to do is to ask for it again. */
function ModelUnread({ session }: { session: YfySession }) {
  const { t } = useI18n();
  const { act, patchInfo, pending, fotaLock } = useSession();
  return (
    <>
      <h2 className="mt-5 text-[17px] leading-tight font-semibold tracking-[-0.02em]">{t("fw.unread.title")}</h2>
      <p className="mt-1.5 text-[14px] leading-relaxed text-ink-2">{t("fw.unread.body")}</p>
      <Button
        variant="primary"
        size="lg"
        icon={RefreshCw}
        className="mt-4 w-full sm:w-auto"
        loading={Boolean(pending.readModel)}
        disabled={fotaLock}
        onClick={() => void act("readModel", async () => patchInfo(await session.yfy.readFirmwareAgain()))}
      >
        {t("controls2.readAgain")}
      </Button>
    </>
  );
}

/** One recommendation and one button, or the honest reason why there is none. */
function Recommended({
  session,
  status,
  chimes,
  hasMaker,
  locked,
  onChoose,
}: {
  session: Session;
  status: FirmwareStatus;
  chimes: ChimePlayer;
  /** The maker's server is one of the rows below. */
  hasMaker: boolean;
  locked: boolean;
  /** Leave out where no update can be sent from. */
  onChoose?: (build: CommunityFirmwareEntry) => void;
}) {
  const { t, locale } = useI18n();
  const [listening, setListening] = useState(false);
  const [everything, setEverything] = useState(false);
  const chimesId = useId();
  const detailsId = useId();
  const { recommendation, noted, reported, channel } = status;
  const { state, build } = recommendation;
  if (state === "unread" && session.chipset === "yfy") {
    return (
      <section className="card p-4 sm:p-6">
        <VersionPair reported={reported} channel={null} target={null} />
        <ModelUnread session={session} />
      </section>
    );
  }
  if (!build) {
    const guided = status.builds.find((b) => b.guide);
    return (
      <section className="card p-4 sm:p-6">
        <VersionPair reported={reported} channel={channel} target={null} askedLater={session.chipset === "bluetrum"} />
        <h2 className="mt-5 text-[17px] leading-tight font-semibold tracking-[-0.02em]">
          {t(state === "none" ? "fw.status.none" : "fw.status.choose")}
        </h2>
        <p className="mt-1.5 text-[14px] leading-relaxed text-ink-2">
          {t(
            boardUnknown(session)
              ? "fw.status.boardUnknown"
              : canCheckSounds(session)
                ? "s52.offer.why"
                : updatesEraseSounds(session)
                  ? "firmware.officialWipesSounds"
                  : state !== "none"
                    ? "fw.status.chooseBody"
                    : makerHasNothing(session)
                      ? "fw.status.noneAnywhere"
                      : hasMaker
                        ? "fw.status.noneBodyMaker"
                        : "fw.status.noneBody",
          )}
        </p>
        {guided && <S52Offer build={guided} noted={noted} locked={locked} onChoose={onChoose} />}
        {canCheckSounds(session) && <ChimesOffer session={session} locked={locked} />}
      </section>
    );
  }

  const testing = recommendation.state === "testing";
  /** What this page describes: our pick, or the test build that runs. */
  const about = testing ? recommendation.test : build;
  const testName = about ? buildLabel(about) : reported ? shortVersion(reported) : "";
  /** The test build that took the place of the one that runs. */
  const newerTest = testing && about ? replacementFor(about) : null;
  const older = state === "newer-base" ? olderBase(reported, build.version) : null;
  const installedBefore = state === "update" && noted?.build.id === build.id;
  const offer = state === "update" && !installedBefore;
  const previews = about?.chimePreviews ?? [];
  const resets = (offer || testing) && !build.advisories?.includes("chimesOnly") ? resetsText(session) : null;
  const get = onChoose && (
    <Button
      variant={offer ? "primary" : "secondary"}
      size="lg"
      className="flex-auto px-3.5"
      disabled={locked}
      onClick={() => onChoose(build)}
    >
      {testing
        ? t("fw.status.goBack", { name: buildLabel(build) })
        : t(offer ? "fw.status.get" : older ? "fw.status.getAnyway" : "fw.status.again")}
    </Button>
  );
  return (
    <section className="card grid grid-cols-1 gap-5 p-4 sm:p-6">
      <VersionPair reported={reported} channel={channel} target={state === "installed" || testing ? null : build} />
      {state === "installed" && <Headline title={t("fw.status.latest")}>{t("fw.status.latestBody")}</Headline>}
      {testing && (
        <Headline test title={t("fw.status.testing", { name: testName })}>
          {t("fw.status.testingBody", { recommended: buildLabel(build) })}
        </Headline>
      )}
      {installedBefore && (
        <Headline title={t(noted.found ? "fw.status.found" : "fw.status.noted")}>
          {t(noted.found ? "fw.status.foundBody" : "fw.status.notedBody", { date: longDate(noted.at, locale), version: reported ?? "" })}
        </Headline>
      )}
      {older && (
        <div className="notice notice-warn text-[13px]">
          <TriangleAlert size={16} aria-hidden className="mt-0.5 flex-none" />
          <span>{t("fw.older.note", older)}</span>
        </div>
      )}
      {!noted || installedBefore || state === "installed" ? null : (
        <p className="text-[13px] leading-relaxed text-ink-3">
          {t(noted.found ? "fw.status.lastFound" : "fw.status.lastInstalled", { name: buildLabel(noted.build), date: longDate(noted.at, locale) })}
        </p>
      )}
      {about?.benefits && (
        <div>
          <h2 className="mb-3 text-[16px] leading-tight font-semibold tracking-[-0.02em]">
            {t(state === "installed" || testing ? "fw.status.have" : "fw.status.gets")}
          </h2>
          <BuildBenefits benefits={about.benefits} />
        </div>
      )}
      <FirmwareAdvisories advisories={about?.advisories} />
      <div>
        <div className="flex flex-wrap gap-2.5">
          {newerTest && onChoose && (
            <Button variant="primary" size="lg" className="flex-auto px-3.5" disabled={locked} onClick={() => onChoose(newerTest)}>
              {t("fw.verify.get", { name: buildLabel(newerTest) })}
            </Button>
          )}
          {get}
          {previews.length > 0 && (
            <Button
              size="lg"
              className="flex-auto px-3.5"
              icon={Play}
              aria-expanded={listening}
              aria-controls={chimesId}
              onClick={() => setListening((v) => !v)}
            >
              {t("fw.status.listen")}
            </Button>
          )}
        </div>
        <div id={chimesId} hidden={!listening}>
          <ChimeAudition previews={previews} player={chimes} className="mt-4" />
        </div>
        {onChoose
          ? resets && <p className="mt-3.5 text-[13px] leading-relaxed text-ink-3">{t(resets)}</p>
          : offer && <p className="mt-3.5 text-[14px] leading-relaxed text-ink-2">{t("fw.status.notHere")}</p>}
      </div>
      {about && (
        <div className="border-t border-line pt-1">
          <button
            type="button"
            className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-3 text-start text-[14px] text-ink-2 hover:text-ink"
            aria-expanded={everything}
            aria-controls={detailsId}
            onClick={() => setEverything((v) => !v)}
          >
            {t("fw.status.everything")}
            <ChevronDown size={16} aria-hidden className={cx("transition-transform", everything && "rotate-180")} />
          </button>
          <div id={detailsId} hidden={!everything} className="pb-1">
            <BuildDetails build={about} />
          </div>
        </div>
      )}
    </section>
  );
}

export function StatusPage({
  session,
  status,
  flashers,
  chimes,
  onChoose,
  onOpen,
}: {
  session: Session;
  status: FirmwareStatus;
  flashers: Flashers;
  chimes: ChimePlayer;
  /** Leave out where no update can be sent from. */
  onChoose?: (build: CommunityFirmwareEntry) => void;
  onOpen: (page: string) => void;
}) {
  const { t } = useI18n();
  const { fotaLock } = useSession();
  const { current, tb } = flashers;
  const { builds, recommendation } = status;
  const others = builds.some((b) => b !== recommendation.build);
  const files = current?.files;
  return (
    <>
      <h1 tabIndex={-1} className="sr-only">
        {t("tabs.firmware")}
      </h1>
      <PostFlashRestore />
      <HrRestoreNotice />
      <PairNotices session={session} status={status} />
      <div className="grid grid-cols-1 items-start gap-3 sm:gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        <Recommended
          session={session}
          status={status}
          chimes={chimes}
          hasMaker={Boolean(current?.maker)}
          locked={fotaLock}
          onChoose={onChoose}
        />
        <ListCard>
          {tb.maxOverride && onChoose && (
            <ListRow
              icon={FlaskConical}
              title={t("fw.row.headset")}
              sub={t("fw.row.headsetSub", { version: tb.maxOverride.target.toVersion })}
              onClick={() => onOpen("headset")}
            />
          )}
          {others && (
            <ListRow
              icon={Layers}
              title={t(modelUnread(session) ? "fw.row.anyModel" : "fw.row.all")}
              sub={t(modelUnread(session) ? "fw.row.anyModelSub" : "fw.row.allSub")}
              value={builds.length}
              onClick={() => onOpen("versions")}
            />
          )}
          {current?.maker && (
            <ListRow
              icon={CloudDownload}
              title={t("fw.row.maker")}
              sub={t("fw.row.makerSub", { maker: current.maker.name })}
              onClick={() => onOpen("server")}
            />
          )}
          {files && onChoose && (
            <ListRow
              icon={FileUp}
              title={t("fw.row.file")}
              sub={files.accept.split(",")[0]}
              onClick={() => onOpen("file")}
            />
          )}
          {canCheckInstalled(session) && (
            <ListRow
              icon={ShieldCheck}
              title={t("fw.row.check")}
              sub={t("fw.row.checkSub")}
              onClick={() => onOpen("installed")}
            />
          )}
          {session.chipset === "huilian" && (
            <ListRow
              icon={DatabaseBackup}
              title={t("fw.row.copy")}
              sub={t("fw.row.copySub")}
              onClick={() => onOpen("copy")}
            />
          )}
        </ListCard>
      </div>
    </>
  );
}
