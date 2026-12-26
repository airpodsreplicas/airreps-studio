import { Check, CircleX, Download, Send, TriangleAlert, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { DoubleTapGuard } from "../components/DoubleTapGuard";
import { Button, CheckItem, ProgressBar, Subpage } from "../components/ui";
import { ConnectHere } from "../connect/ConnectHere";
import { canCheckSounds } from "../device/pages";
import { saveBytes } from "../device/lab/dumpFiles";
import { useI18n, type MessageKey } from "../i18n";
import { textOf } from "../lib/say";
import { openReport } from "../report/store";
import { useSession, type YfySession } from "../session";
import { cx } from "../util";
import { SIDES, TEST_VERSION } from "./files";
import {
  check,
  copy,
  detailOf,
  install,
  markSaved,
  prefer,
  putChimesBack,
  readFlow,
  recognise,
  stopJob,
  useFlow,
  verdictFor,
  type Flow,
} from "./flow";
import { CHECK_IDS, noteOf, type Inspection, type Verdict, type Way } from "./inspect";
import {
  answer,
  didNotInstall,
  isUnderWay,
  journalText,
  note,
  patchJournal,
  readJournal,
  startOver,
  useJournal,
  waitsForEarbuds,
  wasInstalled,
  type Journal,
} from "./journal";
import { currentStep, stepsFor, waysOf, type StepId } from "./steps";

type Translate = ReturnType<typeof useI18n>["t"];

interface View {
  /** The connected pair, if it is an S52. */
  pair: YfySession | null;
  flow: Flow;
  journal: Journal;
  verdict: Verdict | null;
}

const P = ({ children, className }: { children: ReactNode; className?: string }) => (
  <p className={cx("text-[14.5px] leading-relaxed text-ink-2", className)}>{children}</p>
);

const Buttons = ({ children }: { children: ReactNode }) => (
  <div className="wrap-buttons flex flex-wrap gap-2.5 max-sm:flex-col [&_.btn]:min-h-10">{children}</div>
);

function List({ items, numbered }: { items: readonly string[]; numbered?: boolean }) {
  const Box = numbered ? "ol" : "ul";
  return (
    <Box className="grid gap-2 text-[14.5px] leading-relaxed text-ink">
      {items.map((text, i) => (
        <li key={text} className="flex items-start gap-3">
          <span aria-hidden className="flex-none font-mono text-ink-3">
            {numbered ? `${i + 1}.` : "•"}
          </span>
          <span>{text}</span>
        </li>
      ))}
    </Box>
  );
}

function Tick({ text, checked, onChange }: { text: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-[#f6d48f]/35 bg-well px-4 py-3.5 text-[14px] leading-relaxed text-ink-2">
      <input
        type="checkbox"
        className="mt-0.5 size-5 flex-none accent-[#ec645d]"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>{text}</span>
    </label>
  );
}

/** What is going on, and how to end it. `ask` for the one job that should not be stopped by a slip. */
function Working({ flow, ask }: { flow: Flow; ask?: boolean }) {
  const { t } = useI18n();
  const [asking, setAsking] = useState(false);
  const { job } = flow;
  if (!job) return null;
  const line = textOf(t, job.line);
  return (
    <div className="grid gap-3">
      <div className="flex items-baseline justify-between gap-3 text-[15px]">
        <span className="font-medium">{line}</span>
        <span aria-hidden className="flex-none font-mono text-[14px] text-ink-2">
          {Math.floor(job.percent)}%
        </span>
      </div>
      <ProgressBar percent={Math.max(job.percent, 2)} label={line} animated />
      {asking && !job.final && !job.stopping ? (
        <div role="alertdialog" aria-label={t("common.stop")} className="grid gap-3">
          <P>{t(job.holdsCopy ? "s52.install.stopAskCopied" : "s52.install.stopAsk")}</P>
          <Buttons>
            <Button autoFocus onClick={() => setAsking(false)}>
              {t("s52.install.stopNo")}
            </Button>
            <Button variant="danger" onClick={stopJob}>
              {t("s52.install.stopYes")}
            </Button>
          </Buttons>
        </div>
      ) : (
        !job.final && (
          <Button
            icon={X}
            className="justify-self-start"
            loading={job.stopping}
            onClick={() => (ask ? setAsking(true) : stopJob())}
          >
            {t("common.stop")}
          </Button>
        )
      )}
    </div>
  );
}

/** The way back to the earbuds, for a step that needs them. */
function Connect({ text }: { text: string }) {
  return (
    <div className="grid gap-4">
      <P>{text}</P>
      <div>
        <ConnectHere />
      </div>
    </div>
  );
}

const VERSION = {
  left: { maker: "s52.found.left", test: "s52.found.leftTest" },
  right: { maker: "s52.found.right", test: "s52.found.rightTest" },
} as const;

/** Each earbud in one line, the left one first. */
function factsOf(i: Inspection, t: Translate): string[] {
  return [...i.earbuds]
    .sort((a, b) => a.side.localeCompare(b.side))
    .map(({ side, header, runs, found, battery }) =>
      [
        t(VERSION[side][runs === "test" ? "test" : "maker"], { version: header.version }),
        t(`s52.found.sounds.${found}`),
        battery === null ? t("s52.found.batteryUnknown") : t("s52.found.battery", { level: battery }),
      ].join(t("common.listSep")),
    );
}

const notesOf = (i: Inspection) => i.earbuds.map(noteOf);

/** Notes of earlier tries come with words of their own. Of two, the one that has more to say. */
function stateHelp(i: Inspection): MessageKey {
  const notes = notesOf(i);
  const known = (["copied", "failed", "chimesBack"] as const).find((n) => notes.includes(n));
  return known && !notes.includes("unknown") ? `s52.check.note.${known}` : "s52.check.help.state";
}

function Rows({ failed, inspection }: { failed: Verdict["failed"]; inspection: Inspection }) {
  const { t } = useI18n();
  return (
    <ul className="divide-y divide-line">
      {CHECK_IDS.map((id) => {
        const help = id === "state" ? stateHelp(inspection) : (`s52.check.help.${id}` as const);
        const ok = !failed.includes(id);
        return <CheckItem key={id} ok={ok} title={t(`s52.check.title.${id}`)} detail={ok ? undefined : t(help)} />;
      })}
    </ul>
  );
}

/** What an earlier try has left. Not for notes of another update: the check has words for those. */
function Earlier({ verdict, inspection }: { verdict: Verdict; inspection: Inspection }) {
  const { t } = useI18n();
  if (verdict.installed === 2 || verdict.failed.includes("state")) return null;
  const notes = notesOf(inspection);
  const said: MessageKey[] = [];
  if (notes.includes("copied")) said.push("s52.found.copied");
  if (notes.includes("failed")) said.push("s52.found.failed");
  if (verdict.installed === 1) said.push("s52.found.one");
  if (said.length === 0 && verdict.begun) said.push("s52.found.begun");
  return said.map((key) => (
    <p key={key} className="notice notice-warn">
      {t(key)}
    </p>
  ));
}

/** Opens the report form with everything in it, and says so once it was sent. */
function SendResult({ journal, description, primary }: { journal: Journal; description: string; primary?: boolean }) {
  const { t } = useI18n();
  return (
    <>
      {journal.sentAs && <p className="notice notice-ok">{t("s52.report.sent", { id: journal.sentAs })}</p>}
      <Buttons>
        <Button
          variant={primary && !journal.sentAs ? "primary" : "secondary"}
          icon={Send}
          aria-haspopup="dialog"
          onClick={() => sendReport(journal, description)}
        >
          {t(journal.sentAs ? "sounds.check.sendAgain" : "sounds.check.send")}
        </Button>
      </Buttons>
    </>
  );
}

function CheckStep({ pair, flow, journal, verdict }: View) {
  const { t } = useI18n();
  if (flow.job) {
    return (
      <>
        <Working flow={flow} />
        <P className="text-[13px]">{t("s52.check.time")}</P>
      </>
    );
  }
  if (!pair) return <Connect text={t(isUnderWay(journal) ? "s52.connect.again" : "s52.connect.body")} />;
  const again = (
    <Buttons>
      <Button variant="primary" onClick={() => void check(pair)}>
        {t(verdict || isUnderWay(journal) ? "common.checkAgain" : "s52.steps.check")}
      </Button>
    </Buttons>
  );
  if (!verdict) {
    return (
      <>
        <P>{t("s52.check.before")}</P>
        <P>{t("s52.check.time")}</P>
        {again}
      </>
    );
  }
  const inspection = flow.inspection!;
  const untouched = !verdict.begun && !inspection.begunHere;
  return (
    <>
      <p className="text-[15px] font-medium text-ink">{t("s52.check.bad")}</p>
      <P>{t(untouched ? "s52.check.unchanged" : "s52.check.onlyRead")}</P>
      <Earlier verdict={verdict} inspection={inspection} />
      <List items={factsOf(inspection, t)} />
      <Rows failed={verdict.failed} inspection={inspection} />
      {again}
      <P>{t("s52.check.sendWhy")}</P>
      <SendResult journal={journal} description={t("s52.report.about", { what: t("s52.check.bad") })} />
    </>
  );
}

function SaveStep({ pair, flow, journal, verdict }: View) {
  const { t } = useI18n();
  const { setTab } = useSession();
  const [ticked, setTicked] = useState(false);
  if (!pair) return <Connect text={t("s52.connect.again")} />;
  if (flow.job) return <Working flow={flow} />;
  const { copies, saved } = flow;
  const toSave = verdict?.toSave ?? {};
  const needed = Object.keys(toSave).length > 0;
  return (
    <>
      <P>{t(!needed ? "s52.save.notNeeded" : copies ? "s52.save.ready" : "s52.save.why")}</P>
      {!needed ? null : copies ? (
        <>
          <Buttons>
            {SIDES.map((side) => (
              <Button
                key={side}
                icon={saved.includes(side) ? Check : Download}
                onClick={() => {
                  saveBytes(copies[side], `S52_chimes_before_test_${side}.bin`);
                  markSaved(side);
                }}
              >
                {t(`s52.save.file.${side}`)}
              </Button>
            ))}
          </Buttons>
          {saved.length === SIDES.length && <Tick text={t("s52.save.tick")} checked={ticked} onChange={setTicked} />}
        </>
      ) : (
        <Buttons>
          <Button variant="primary" onClick={() => void copy(pair)}>
            {t("s52.save.start")}
          </Button>
        </Buttons>
      )}
      <fieldset className="grid gap-3 border-t border-line pt-4">
        <legend className="float-start text-[14.5px] font-medium text-ink">{t("s52.save.dump")}</legend>
        <P className="clear-both text-[13.5px]">{t("s52.save.dumpWhy")}</P>
        <Buttons>
          {([true, false] as const).map((has) => (
            <Button key={String(has)} aria-pressed={journal.hasDump === has} icon={journal.hasDump === has ? Check : undefined} onClick={() => patchJournal({ hasDump: has })}>
              {t(has ? "s52.save.dumpYes" : "s52.save.dumpNo")}
            </Button>
          ))}
        </Buttons>
        {journal.hasDump === false && (
          <>
            <P className="text-[13.5px]">{t("s52.save.dumpHow", { whole: t("lab.dump.full", { size: "2 MB" }) })}</P>
            <Buttons>
              <Button onClick={() => setTab("lab")}>{t("s52.save.dumpOpen")}</Button>
            </Buttons>
          </>
        )}
      </fieldset>
      {(copies || !needed) && (
        <Buttons>
          <Button
            variant="primary"
            disabled={(needed && !ticked) || journal.hasDump === null}
            onClick={() => patchJournal({ kept: toSave })}
          >
            {t("s52.save.next")}
          </Button>
        </Buttons>
      )}
    </>
  );
}

/** The way that is possible too, and what it means. */
function OtherWay({ way, label, why }: { way: Way; label: string; why: string }) {
  return (
    <div className="grid gap-2 border-t border-line pt-4">
      <Buttons>
        <Button onClick={() => prefer(way)}>{label}</Button>
      </Buttons>
      <P className="text-[13px]">{why}</P>
    </div>
  );
}

function AgreeStep({ pair, flow, journal, verdict }: View) {
  const { t } = useI18n();
  const { setFotaLock, expectRestart } = useSession();
  const [ticked, setTicked] = useState<string[]>([]);
  if (!pair || !verdict) return <Connect text={t("s52.connect.again")} />;
  // The one owner who has done it started from the version the test version is made of.
  const first = flow.inspection!.earbuds.some((e) => e.header.version !== TEST_VERSION);
  const points: MessageKey[] = [
    ...(first ? [] : (["s52.agree.tried"] as const)),
    "s52.agree.worst",
    "s52.agree.erases",
    "s52.agree.resets",
    first ? "s52.agree.noWayBack29" : "s52.agree.noWayBack",
    "s52.agree.time",
  ];
  const ticks: MessageKey[] = [
    first ? "s52.agree.tick.first" : "s52.agree.tick.tried",
    "s52.agree.tick.chimes",
    "s52.agree.tick.ready",
  ];
  return (
    <>
      <Earlier verdict={verdict} inspection={flow.inspection!} />
      {first && <p className="notice notice-warn">{t("s52.agree.first")}</p>}
      <P>{t("s52.agree.intro")}</P>
      <List items={points.map((key) => t(key))} />
      <div className="grid gap-2.5">
        {ticks.map((id) => (
          <Tick
            key={id}
            text={t(id)}
            checked={ticked.includes(id)}
            onChange={(on) => setTicked((all) => (on ? [...all, id] : all.filter((x) => x !== id)))}
          />
        ))}
      </div>
      <Buttons>
        <Button
          variant="primary"
          disabled={ticked.length < ticks.length}
          onClick={() => void install(pair, { setFotaLock, expectRestart })}
        >
          {t(verdict.begun ? "s52.agree.continue" : "s52.steps.install")}
        </Button>
      </Buttons>
      <P>{t(verdict.begun ? "s52.agree.noBegun" : "s52.agree.no")}</P>
      {notesOf(flow.inspection!).includes("failed") && (
        <SendResult journal={journal} description={t("s52.report.about", { what: t("s52.failed.install") })} />
      )}
      {waysOf(verdict, flow.prefer).or === "sounds" && (
        <OtherWay way="sounds" label={t("s52.agree.instead")} why={t("s52.agree.insteadWhy")} />
      )}
    </>
  );
}

function InstallStep({ pair, flow }: View) {
  const { t } = useI18n();
  if (flow.job?.kind === "install") {
    return (
      <>
        <Working flow={flow} ask />
        <P>{t(flow.job.final ? "s52.install.restarting" : "s52.install.keep")}</P>
      </>
    );
  }
  if (flow.job) {
    return (
      <>
        <P>{t("s52.install.reading")}</P>
        <Working flow={flow} />
      </>
    );
  }
  if (!pair) return <Connect text={t("s52.install.restarted")} />;
  return (
    <Buttons>
      <Button variant="primary" onClick={() => void check(pair)}>
        {t("common.checkAgain")}
      </Button>
    </Buttons>
  );
}

/** The test version is installed, and something is in the way of the last step on the earbuds. */
function ChimesBlocked({ pair, verdict, journal }: { pair: YfySession; verdict: Verdict; journal: Journal }) {
  const { t } = useI18n();
  const { blocked } = verdict;
  // An earbud in the case or without power is all there is to it. With the rest nobody knows.
  const simple = blocked.every((b) => b === "case" || b === "battery");
  return (
    <>
      <p className="text-[15px] font-medium text-ink">{t("s52.chimes.blocked")}</p>
      <List items={blocked.map((b) => t(b === "case" ? "s52.check.help.case" : `s52.chimes.help.${b}`))} />
      {!simple && (
        <>
          <P>{t("s52.chimes.meanwhile")}</P>
          <P>{t("s52.chimes.dont")}</P>
        </>
      )}
      <Buttons>
        <Button variant="primary" onClick={() => void check(pair)}>
          {t("common.checkAgain")}
        </Button>
      </Buttons>
      <P>{t("s52.chimes.send")}</P>
      <SendResult journal={journal} description={t("s52.report.about", { what: t("s52.failed.sounds") })} />
    </>
  );
}

function ChimesStep({ pair, flow, journal, verdict }: View) {
  const { t } = useI18n();
  const { setFotaLock, expectRestart } = useSession();
  if (flow.job) {
    return (
      <>
        <Working flow={flow} />
        <P>{t("s52.install.keep")}</P>
      </>
    );
  }
  if (!pair || !verdict) return <Connect text={t("s52.connect.again")} />;
  if (verdict.next === null) return <ChimesBlocked pair={pair} verdict={verdict} journal={journal} />;
  const installed = verdict.installed === 2;
  const oddState = installed && flow.inspection?.earbuds.some((e) => e.updateState !== 0x0101);
  const install = waysOf(verdict, flow.prefer).or === "install";
  return (
    <>
      <p className="text-[15px] font-medium text-ink">{t(installed ? "s52.chimes.after" : "s52.found.missing")}</p>
      <P>{t("s52.chimes.alone")}</P>
      <P>{t(installed ? "s52.chimes.warn" : "s52.chimes.warnLost")}</P>
      {oddState && <p className="notice notice-warn">{t("s52.chimes.state")}</p>}
      <Buttons>
        <Button variant="primary" onClick={() => void putChimesBack(pair, { setFotaLock, expectRestart })}>
          {t("s52.steps.chimes")}
        </Button>
      </Buttons>
      {install && <OtherWay way="install" label={t("s52.chimes.orInstall")} why={t("s52.chimes.orInstallWhy")} />}
    </>
  );
}

type Answers<T> = readonly (readonly [T, MessageKey])[];

function Question<T extends string>({
  steps,
  ask,
  answers,
  onAnswer,
}: {
  steps: readonly MessageKey[];
  ask: MessageKey;
  answers: Answers<T>;
  onAnswer: (answer: T) => void;
}) {
  const { t } = useI18n();
  return (
    <>
      <List items={steps.map((key) => t(key))} numbered />
      <p className="text-[15px] font-medium text-ink">{t(ask)}</p>
      <Buttons>
        {answers.map(([id, label]) => (
          <Button key={id} onClick={() => onAnswer(id)}>
            {t(label)}
          </Button>
        ))}
      </Buttons>
    </>
  );
}

const CHIME = [
  ["both", "s52.listen.both"],
  ["one", "s52.listen.one"],
  ["none", "s52.listen.none"],
] as const;
const IPHONE = [
  ["yes", "s52.iphone.yes"],
  ["no", "s52.iphone.no"],
  ["skipped", "s52.iphone.skipped"],
] as const;
const answerOf = (answers: Answers<string>, id: string | null): MessageKey =>
  answers.find(([a]) => a === id)?.[1] ?? "s52.report.unanswered";

function ListenStep() {
  const { t } = useI18n();
  return (
    <>
      <p className="notice notice-ok">{t("s52.chimes.done")}</p>
      <Question
        steps={["help.step.case", "s52.listen.wear"]}
        ask="s52.listen.ask"
        answers={CHIME}
        onAnswer={(chime) => answer({ chime })}
      />
    </>
  );
}

const IphoneStep = () => (
  <Question
    steps={["help.step.forget", "s52.iphone.pairing"]}
    ask="s52.iphone.ask"
    answers={IPHONE}
    onAnswer={(iphone) => answer({ iphone })}
  />
);

function ReportStep({ journal, verdict }: View) {
  const { t } = useI18n();
  const chime = t(answerOf(CHIME, journal.chime));
  const iphone = t(answerOf(IPHONE, journal.iphone));
  const tested = verdict ? verdict.installed === 2 : wasInstalled(journal);
  return (
    <>
      <P>{t("s52.report.body")}</P>
      <dl className="grid gap-1.5 text-[14px] text-ink-2">
        <div className="flex flex-wrap gap-x-2">
          <dt>{t("s52.listen.ask")}</dt>
          <dd className="font-medium text-ink">{chime}</dd>
        </div>
        {tested && (
          <div className="flex flex-wrap gap-x-2">
            <dt>{t("s52.iphone.ask")}</dt>
            <dd className="font-medium text-ink">{iphone}</dd>
          </div>
        )}
      </dl>
      <Buttons>
        <Button onClick={() => answer({ chime: null, iphone: null })}>{t("s52.report.change")}</Button>
      </Buttons>
      <P className="text-[13px]">{t("s52.report.what")}</P>
      <SendResult
        primary
        journal={journal}
        description={t("s52.report.description", { chime, iphone: tested ? iphone : t("s52.report.notInstalled") })}
      />
      {!tested && verdict?.next !== null && (
        <div className="grid gap-2 border-t border-line pt-4">
          <Buttons>
            <Button onClick={() => note("more")}>{t("s52.report.more")}</Button>
          </Buttons>
          <P className="text-[13px]">{t("s52.report.moreWhy")}</P>
        </div>
      )}
      <div className="grid gap-2 border-t border-line pt-4">
        <Buttons>
          <Button onClick={startOver}>{t("s52.report.over")}</Button>
        </Buttons>
        <P className="text-[13px]">{t(tested ? "s52.report.overDone" : "s52.report.overWhy")}</P>
      </div>
    </>
  );
}

const sendReport = (journal: Journal, description: string, error = "") =>
  openReport({
    source: "s52",
    category: "firmware",
    description,
    message: journalText(journal, error),
    onSent: (sentAs) => patchJournal({ sentAs }),
  });

function Failure({ failure, journal }: { failure: NonNullable<Flow["failure"]>; journal: Journal }) {
  const { t } = useI18n();
  const { kind, error, stopped } = failure;
  const readsOnly = kind === "check" || kind === "copy";
  return (
    <section role="alert" className={cx("notice items-start", stopped ? "notice-info" : "notice-bad")}>
      {stopped ? (
        <TriangleAlert size={17} aria-hidden className="mt-0.5 flex-none" />
      ) : (
        <CircleX size={17} aria-hidden className="mt-0.5 flex-none" />
      )}
      <div className="grid min-w-0 gap-1.5">
        <p className="font-medium">{t(`s52.failed.${kind}`)}</p>
        <p>{textOf(t, error)}</p>
        <p>{t(readsOnly ? "s52.failed.nothingLost" : "s52.failed.goOn")}</p>
        {!stopped && (
          <div className="mt-1">
            <Button
              aria-haspopup="dialog"
              onClick={() =>
                sendReport(journal, t("s52.report.about", { what: t(`s52.failed.${kind}`) }), `${kind}: ${detailOf(error)}`)
              }
            >
              {t("report.reportThis")}
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}

const CONTENT: Record<StepId, (view: View) => ReactNode> = {
  check: CheckStep,
  save: SaveStep,
  agree: AgreeStep,
  install: InstallStep,
  chimes: ChimesStep,
  listen: ListenStep,
  iphone: IphoneStep,
  report: ReportStep,
};

/** One step. Only the current one is open: the rest is either done or not possible yet. */
function Step({ id, n, at, total, view }: { id: StepId; n: number; at: number; total: number; view: View }) {
  const { t } = useI18n();
  const state = n < at ? "done" : n === at ? "now" : "later";
  const Content = CONTENT[id];
  const box = useRef<HTMLLIElement>(null);
  const now = state === "now";
  const first = useRef(true);
  useEffect(() => {
    // What was pressed is gone with the step before. Go on here, and bring it into view.
    if (now && !first.current) {
      if (document.activeElement === document.body) box.current?.focus({ preventScroll: true });
      box.current?.scrollIntoView({ block: "nearest" });
    }
    first.current = false;
  }, [now]);
  return (
    <li
      ref={box}
      tabIndex={-1}
      data-step={id}
      data-state={state}
      aria-current={now ? "step" : undefined}
      className={cx("card scroll-mt-20 p-4 outline-none sm:p-6", state === "later" && "opacity-60")}
    >
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className={cx(
            "grid size-7 flex-none place-items-center rounded-full font-mono text-[13px]",
            state === "done" ? "bg-ok/15 text-ok" : now ? "bg-coral/12 text-coral" : "bg-white/[0.04] text-ink-3",
          )}
        >
          {state === "done" ? <Check size={14} strokeWidth={3} /> : n + 1}
        </span>
        <h2 className="text-[16px] font-semibold">
          {t(id === "report" ? "sounds.check.send" : `s52.steps.${id}`)}
          <span className="sr-only">{`. ${t("common.stepOf", { n: n + 1, total })}. ${t(`s52.state.${state}`)}`}</span>
        </h2>
      </div>
      {now && (
        <div className="mt-4 grid gap-4">
          <Content {...view} />
        </div>
      )}
      {id === "check" && state === "done" && view.verdict && view.flow.inspection && (
        <div className="mt-2 ms-10 text-[13px] leading-relaxed text-ink-2">
          {factsOf(view.flow.inspection, t).map((fact) => (
            <p key={fact}>{fact}</p>
          ))}
        </div>
      )}
    </li>
  );
}

/**
 * From the first look at the earbuds to the report: the way to iOS 27 for S52 earbuds, and for
 * those that only lost their chimes. `S52_PLACE` is its address.
 */
export function S52Page() {
  const { t } = useI18n();
  const { session, goUp, fotaLock } = useSession();
  const flow = useFlow();
  const journal = useJournal();
  const pair = canCheckSounds(session) && session.kind !== "demo" ? session : null;
  const verdict = verdictFor(pair, flow);
  const view: View = { pair, flow, journal, verdict };
  const step = currentStep(flow, journal, verdict);
  const steps = stepsFor(flow, journal, verdict);
  const at = steps.indexOf(step);

  // Halfway through, a new connection is asked at once how far its earbuds are. Not one that
  // was worked on already: the reason why that ended is still on the screen.
  const idle = !flow.job;
  useEffect(() => {
    if (!pair || !idle) return;
    recognise(pair);
    const known = readJournal();
    if (readFlow().sessionId !== pair.id && (isUnderWay(known) || waitsForEarbuds(known))) void check(pair);
  }, [pair, idle]);

  return (
    <Subpage title={t("s52.title")} intro={t("s52.intro")} onBack={fotaLock ? undefined : goUp}>
      <div className="grid max-w-[720px] gap-3">
        {session && !pair && <p className="notice notice-bad">{t("s52.connect.wrongModel")}</p>}
        {flow.failure && !flow.job && <Failure failure={flow.failure} journal={journal} />}
        {didNotInstall(journal) && verdict?.installed === 0 && !notesOf(flow.inspection!).includes("failed") && (
          <p className="notice notice-warn">{t("s52.install.notInstalled")}</p>
        )}
        <DoubleTapGuard screen={`${step} ${flow.job?.kind ?? ""}`}>
          <ol className="grid gap-3">
            {steps.map((id, n) => (
              <Step key={id} id={id} n={n} at={at} total={steps.length} view={view} />
            ))}
          </ol>
        </DoubleTapGuard>
      </div>
    </Subpage>
  );
}
