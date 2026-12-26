import {
  AudioLines,
  CircleHelp,
  Headphones,
  RotateCcw,
  ScanSearch,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  TriangleAlert,
  X,
} from "lucide-react";
import type { ReactNode } from "react";
import { DoubleTapGuard } from "../../components/DoubleTapGuard";
import { Button, ProgressBar, type IconType } from "../../components/ui";
import { showSetting } from "../../controls/shown";
import { useI18n, type MessageKey } from "../../i18n";
import { textOf } from "../../lib/say";
import { soundCheckLines } from "../../lib/soundRestore";
import { currentPlace } from "../../navigation";
import { ReportThisButton } from "../../report/ReportButtons";
import { openReport } from "../../report/store";
import { S52_PLACE } from "../../s52/place";
import { S52Pointer } from "../../s52/Pointer";
import { useSession, type YfySession } from "../../session";
import {
  errorKey,
  errorNote,
  isRunning,
  lostItsLink,
  noteSent,
  startChimeCheck,
  stopChimeCheck,
  useChimeCheck,
  type Ended,
} from "./check";
import { Outcome, Result, SentNote } from "./Result";
import { allFine, canComeBack, titleOf, worthAnotherTry } from "./verdict";

/** The engine's own texts for these speak of a repair that was cut off. */
const FAILED: Partial<Record<MessageKey, MessageKey>> = {
  "sounds.err.linkDropped": "sounds.check.err.linkDropped",
  "sounds.err.silent": "sounds.check.err.silent",
  "sounds.err.otherSilent": "sounds.check.err.otherSilent",
  "sounds.err.refused": "sounds.check.err.refused",
};
/** The owner can put these right alone, and the text says how. */
const NO_REPORT: readonly MessageKey[] = ["sounds.err.linkDropped", "sounds.err.needBoth", "sounds.err.download"];

/** The form tells the two apart: only the first brings a result for each earbud. */
const REPORT_SOURCE = { done: "sound-check", failed: "sound-check-failed" };

/** Opens the report form with the answer already in it. */
function SendButton({ check, title, primary }: { check: Ended; title: MessageKey; primary: boolean }) {
  const { t } = useI18n();
  return (
    <Button
      variant={check.sentAs ? "ghost" : primary ? "primary" : "secondary"}
      icon={Send}
      aria-haspopup="dialog"
      onClick={() =>
        openReport({
          source: REPORT_SOURCE[check.state],
          category: "sound",
          description: t("sounds.check.report", { result: t(title) }),
          message: check.state === "done" ? soundCheckLines(check.result).join("\n") : errorNote(check.error),
          onSent: (id) => noteSent(check, id),
        })
      }
    >
      {t(check.sentAs ? "sounds.check.sendAgain" : "sounds.check.send")}
    </Button>
  );
}

function BeforeStart({ stopped }: { stopped: boolean }) {
  const { t } = useI18n();
  return (
    <div className="grid gap-3 text-[14.5px] leading-relaxed text-ink-2">
      {stopped && <p className="font-medium text-ink">{t("sounds.check.stopped")}</p>}
      <p className="flex items-start gap-3">
        <Headphones size={18} aria-hidden className="mt-0.5 flex-none text-ink-3" />
        {t("sounds.check.takeOut")}
      </p>
      <p className="flex items-start gap-3">
        <ShieldCheck size={18} aria-hidden className="mt-0.5 flex-none text-teal" />
        {t("sounds.check.readsOnly")}
      </p>
    </div>
  );
}

function Progress({ label, percent }: { label: string; percent: number }) {
  const { t } = useI18n();
  return (
    <div className="grid gap-2.5">
      <div className="flex items-baseline justify-between gap-3 text-[15px]">
        <span className="font-medium">{label}</span>
        <span aria-hidden className="flex-none font-mono text-[14px] text-ink-2">
          {percent}%
        </span>
      </div>
      <ProgressBar percent={Math.max(percent, 2)} label={label} animated />
      <p className="text-[13px] leading-snug text-ink-3">{t("sounds.check.wait")}</p>
    </div>
  );
}

function Failure({ error }: { error: unknown }) {
  const { t } = useI18n();
  const key = errorKey(error);
  const own = key && FAILED[key];
  return (
    <Outcome icon={TriangleAlert} tone="bad" title="sounds.check.failed">
      <p>{own ? t(own) : textOf(t, error)}</p>
      {!(key && NO_REPORT.includes(key)) && (
        <ReportThisButton
          source={REPORT_SOURCE.failed}
          category="sound"
          message={errorNote(error)}
          variant="link"
          className="justify-self-start"
        />
      )}
    </Outcome>
  );
}

/** "Chimes missing?": looks for the sounds on both earbuds and changes nothing on them. */
export function ChimesPage({ session }: { session: YfySession }) {
  const { fotaLock, setTab, toast } = useSession();
  const { t } = useI18n();
  const check = useChimeCheck(session);
  const running = isRunning(check);
  const ended = check?.state === "done" || check?.state === "failed" ? check : null;
  const button: { label: MessageKey; icon: IconType } = running
    ? { label: "common.stop", icon: X }
    : ended
      ? { label: "common.checkAgain", icon: RotateCcw }
      : { label: "sounds.check.start", icon: ScanSearch };

  const start = async () => {
    const answer = await startChimeCheck(session);
    // On this page it is in plain sight, and a lost connection is announced everywhere as it is.
    if (!answer || lostItsLink(answer) || currentPlace().section === "chimes") return;
    toast({
      tone: "info",
      title: t("sounds.check.reportRow"),
      body: t(answer.state === "done" ? titleOf(answer.result) : "sounds.check.failed"),
      action: { label: t("sounds.check.see"), run: () => setTab("identity", "chimes") },
    });
  };
  const openVolume = () => {
    showSetting("chimeVolume");
    setTab("controls", "wear");
  };

  let content = <BeforeStart stopped={check?.state === "stopped"} />;
  /** What can be done with the result. */
  let next: ReactNode = null;
  /** Whether running the check is the thing to do now. */
  let toRun = !running;

  if (running) {
    content =
      check.state === "reading" ? (
        <Progress label={t("sounds.check.reading", { bud: check.bud })} percent={check.percent} />
      ) : (
        <Progress label={t("sounds.check.download")} percent={0} />
      );
  } else if (check?.state === "done") {
    const { result, hasVolume } = check;
    const fine = allFine(result);
    toRun = worthAnotherTry(result);
    content = <Result check={check} caseSwitch={session.settings.caseChimeSupported} />;
    next =
      fine && hasVolume ? (
        <Button key="next" icon={SlidersHorizontal} disabled={fotaLock} onClick={openVolume}>
          {t("common.openControls")}
        </Button>
      ) : canComeBack(result) ? (
        <Button
          key="next"
          variant="primary"
          icon={AudioLines}
          disabled={fotaLock}
          onClick={() => setTab(S52_PLACE.tab, S52_PLACE.section)}
        >
          {t("s52.steps.chimes")}
        </Button>
      ) : (
        // Sounds that are all there ask for nothing, but some owners still hear none.
        <SendButton key="next" check={check} title={titleOf(result)} primary={!fine && !toRun} />
      );
  } else if (check?.state === "failed" && errorKey(check.error) === "sounds.refuse.model") {
    // They are not what they said they are. Another try would end the same.
    toRun = false;
    content = (
      <>
        <Outcome icon={CircleHelp} tone="open" title="sounds.check.unsure">
          <p>{t("sounds.check.why.model")}</p>
          {!check.sentAs && <p>{t("sounds.check.sendWhy")}</p>}
        </Outcome>
        {check.sentAs && <SentNote id={check.sentAs} />}
      </>
    );
    next = <SendButton key="next" check={check} title="sounds.check.unsure" primary />;
  } else if (check?.state === "failed") {
    content = <Failure error={check.error} />;
  }

  // What is less likely to be needed comes last, such as sending a result once more.
  const nextIsLast = toRun || Boolean(ended?.sentAs);
  return (
    <DoubleTapGuard screen={running ? "running" : (check?.state ?? "new")}>
      <S52Pointer />
      <section className="card grid gap-5 p-5 sm:p-7">
        <div aria-live="polite" className="grid gap-5">
          {content}
        </div>
        <div className="flex flex-wrap gap-2.5 max-sm:flex-col">
          {!nextIsLast && next}
          {/* Both keep their key wherever they stand, so the keyboard stays where it was. */}
          <Button
            key="check"
            variant={toRun ? "primary" : "secondary"}
            icon={button.icon}
            disabled={fotaLock}
            onClick={() => (running ? stopChimeCheck() : void start())}
          >
            {t(button.label)}
          </Button>
          {nextIsLast && next}
        </div>
      </section>
    </DoubleTapGuard>
  );
}
