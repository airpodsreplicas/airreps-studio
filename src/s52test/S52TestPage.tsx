import { Check, CircleX, Download, Send, TriangleAlert, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { DoubleTapGuard } from "../components/DoubleTapGuard";
import { Button, CheckItem, ProgressBar, Subpage } from "../components/ui";
import { ConnectHere } from "../connect/ConnectHere";
import { canCheckSounds } from "../device/pages";
import { saveBytes } from "../device/lab/dumpFiles";
import { openReport } from "../report/store";
import { useSession, type YfySession } from "../session";
import { cx } from "../util";
import { SIDES } from "./files";
import {
  check,
  copy,
  detailOf,
  install,
  markSaved,
  prefer,
  putChimesBack,
  stopJob,
  useFlow,
  verdictFor,
  wordsOf,
  type Flow,
  type JobKind,
} from "./flow";
import { CHECK_IDS, type Inspection, type Verdict, type Way } from "./inspect";
import {
  didNotInstall,
  isUnderWay,
  journalText,
  note,
  patchJournal,
  startOver,
  useJournal,
  waitsForEarbuds,
  wasInstalled,
  type Journal,
} from "./journal";
import { currentStep, stepsFor, waysOf, type StepId } from "./steps";
import { TEXT } from "./texts";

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
  const [asking, setAsking] = useState(false);
  const { job } = flow;
  if (!job) return null;
  return (
    <div className="grid gap-3">
      <div className="flex items-baseline justify-between gap-3 text-[15px]">
        <span className="font-medium">{job.line}</span>
        <span aria-hidden className="flex-none font-mono text-[14px] text-ink-2">
          {Math.floor(job.percent)}%
        </span>
      </div>
      <ProgressBar percent={Math.max(job.percent, 2)} label={job.line} animated />
      {asking && !job.final && !job.stopping ? (
        <div role="alertdialog" aria-label={TEXT.install.stop} className="grid gap-3">
          <P>{TEXT.install.stopAsk}</P>
          <Buttons>
            <Button autoFocus onClick={() => setAsking(false)}>
              {TEXT.install.stopNo}
            </Button>
            <Button variant="danger" onClick={stopJob}>
              {TEXT.install.stopYes}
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
            {TEXT.install.stop}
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

const factsOf = (i: Inspection) =>
  [...i.earbuds]
    .sort((a, b) => a.side.localeCompare(b.side))
    .map((e) =>
      [
        TEXT.found.version(e.side, e.header.version, e.runs === "test"),
        TEXT.found.sounds[e.found],
        TEXT.found.battery(e.battery),
      ].join(", "),
    );

function Rows({ failed, only }: { failed: Verdict["failed"]; only?: boolean }) {
  const ids = only ? failed : CHECK_IDS;
  return (
    <ul className="divide-y divide-line">
      {ids.map((id) => {
        const ok = !failed.includes(id);
        return <CheckItem key={id} ok={ok} title={TEXT.check.title[id]} detail={ok ? undefined : TEXT.check.help[id]} />;
      })}
    </ul>
  );
}

function CheckStep({ pair, flow, journal, verdict }: View) {
  if (flow.job) {
    return (
      <>
        <Working flow={flow} />
        <P className="text-[13px]">{TEXT.check.time}</P>
      </>
    );
  }
  if (!pair) return <Connect text={isUnderWay(journal) ? TEXT.connect.again : TEXT.connect.body} />;
  const again = (
    <Buttons>
      <Button variant="primary" onClick={() => void check(pair)}>
        {verdict || isUnderWay(journal) ? TEXT.check.again : TEXT.check.start}
      </Button>
    </Buttons>
  );
  if (!verdict) {
    return (
      <>
        <P>{TEXT.check.before}</P>
        <P>{TEXT.check.time}</P>
        {again}
      </>
    );
  }
  return (
    <>
      <p className="text-[15px] font-medium text-ink">{TEXT.check.bad}</p>
      <List items={factsOf(flow.inspection!)} />
      <Rows failed={verdict.failed} />
      {again}
    </>
  );
}

function SaveStep({ pair, flow, journal }: View) {
  const { setTab } = useSession();
  const [ticked, setTicked] = useState(false);
  if (!pair) return <Connect text={TEXT.connect.again} />;
  if (flow.job) return <Working flow={flow} />;
  const { copies, saved } = flow;
  return (
    <>
      <P>{copies ? TEXT.save.ready : TEXT.save.why}</P>
      {copies ? (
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
                {TEXT.save.file[side]}
              </Button>
            ))}
          </Buttons>
          {saved.length === SIDES.length && <Tick text={TEXT.save.tick} checked={ticked} onChange={setTicked} />}
        </>
      ) : (
        <Buttons>
          <Button variant="primary" onClick={() => void copy(pair)}>
            {TEXT.save.start}
          </Button>
        </Buttons>
      )}
      <fieldset className="grid gap-3 border-t border-line pt-4">
        <legend className="float-start text-[14.5px] font-medium text-ink">{TEXT.save.dump}</legend>
        <P className="clear-both text-[13.5px]">{TEXT.save.dumpWhy}</P>
        <Buttons>
          {([true, false] as const).map((has) => (
            <Button key={String(has)} aria-pressed={journal.hasDump === has} icon={journal.hasDump === has ? Check : undefined} onClick={() => patchJournal({ hasDump: has })}>
              {has ? TEXT.save.dumpYes : TEXT.save.dumpNo}
            </Button>
          ))}
        </Buttons>
        {journal.hasDump === false && (
          <>
            <P className="text-[13.5px]">{TEXT.save.dumpHow}</P>
            <Buttons>
              <Button onClick={() => setTab("lab")}>{TEXT.save.dumpOpen}</Button>
            </Buttons>
          </>
        )}
      </fieldset>
      {copies && (
        <Buttons>
          <Button
            variant="primary"
            disabled={!ticked || journal.hasDump === null}
            onClick={() => patchJournal({ kept: true })}
          >
            {TEXT.save.next}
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

function AgreeStep({ pair, flow, verdict }: View) {
  const { setFotaLock, expectRestart } = useSession();
  const [ticked, setTicked] = useState<string[]>([]);
  if (!pair || !verdict) return <Connect text={TEXT.connect.again} />;
  return (
    <>
      {verdict.begun && <p className="notice notice-warn">{verdict.installed === 1 ? TEXT.found.one : TEXT.found.begun}</p>}
      <P>{TEXT.agree.intro}</P>
      <List items={TEXT.agree.points} />
      <div className="grid gap-2.5">
        {TEXT.agree.ticks.map(({ id, text }) => (
          <Tick
            key={id}
            text={text}
            checked={ticked.includes(id)}
            onChange={(on) => setTicked((all) => (on ? [...all, id] : all.filter((x) => x !== id)))}
          />
        ))}
      </div>
      <Buttons>
        <Button
          variant="primary"
          disabled={ticked.length < TEXT.agree.ticks.length}
          onClick={() => void install(pair, { setFotaLock, expectRestart })}
        >
          {verdict.begun ? TEXT.agree.continue : TEXT.agree.install}
        </Button>
      </Buttons>
      {waysOf(verdict, flow.prefer).or === "sounds" && (
        <OtherWay way="sounds" label={TEXT.agree.instead} why={TEXT.agree.insteadWhy} />
      )}
    </>
  );
}

function InstallStep({ pair, flow }: View) {
  if (flow.job?.kind === "install") {
    return (
      <>
        <Working flow={flow} ask />
        <P>{flow.job.final ? TEXT.install.restarting : TEXT.install.keep}</P>
      </>
    );
  }
  if (flow.job) {
    return (
      <>
        <P>{TEXT.install.reading}</P>
        <Working flow={flow} />
      </>
    );
  }
  if (!pair) return <Connect text={`${TEXT.install.restarting} ${TEXT.install.restartedConnect}`} />;
  return (
    <Buttons>
      <Button variant="primary" onClick={() => void check(pair)}>
        {TEXT.check.again}
      </Button>
    </Buttons>
  );
}

function ChimesStep({ pair, flow, verdict }: View) {
  const { setFotaLock, expectRestart } = useSession();
  if (flow.job) {
    return (
      <>
        <Working flow={flow} />
        <P>{TEXT.install.keep}</P>
      </>
    );
  }
  if (!pair || !verdict) return <Connect text={TEXT.connect.again} />;
  const installed = verdict.installed === 2;
  const oddState = installed && flow.inspection?.earbuds.some((e) => e.updateState !== 0x0101);
  const install = waysOf(verdict, flow.prefer).or === "install";
  return (
    <>
      <p className="text-[15px] font-medium text-ink">{installed ? TEXT.chimes.after : TEXT.found.missing}</p>
      <P>{TEXT.chimes.alone}</P>
      <P>{TEXT.chimes.warn}</P>
      {oddState && <p className="notice notice-warn">{TEXT.chimes.state}</p>}
      <Buttons>
        <Button variant="primary" onClick={() => void putChimesBack(pair, { setFotaLock, expectRestart })}>
          {TEXT.chimes.start}
        </Button>
      </Buttons>
      {install && <OtherWay way="install" label={TEXT.chimes.orInstall} why={TEXT.chimes.orInstallWhy} />}
    </>
  );
}

function Question<T extends string>({
  steps,
  ask,
  answers,
  onAnswer,
}: {
  steps: readonly string[];
  ask: string;
  answers: readonly (readonly [T, string])[];
  onAnswer: (answer: T) => void;
}) {
  return (
    <>
      <List items={steps} numbered />
      <p className="text-[15px] font-medium text-ink">{ask}</p>
      <Buttons>
        {answers.map(([id, label]) => (
          <Button key={id} onClick={() => onAnswer(id)}>
            {label}
          </Button>
        ))}
      </Buttons>
    </>
  );
}

const CHIME = [
  ["both", TEXT.listen.both],
  ["one", TEXT.listen.one],
  ["none", TEXT.listen.none],
] as const;
const IPHONE = [
  ["yes", TEXT.iphone.yes],
  ["no", TEXT.iphone.no],
  ["skipped", TEXT.iphone.skip],
] as const;
const answerOf = (answers: readonly (readonly [string, string])[], id: string | null) =>
  answers.find(([a]) => a === id)?.[1] ?? TEXT.report.unanswered;

function ListenStep() {
  return (
    <>
      <p className="notice notice-ok">{TEXT.chimes.done}</p>
      <Question
        steps={TEXT.listen.steps}
        ask={TEXT.listen.ask}
        answers={CHIME}
        onAnswer={(chime) => patchJournal({ chime })}
      />
    </>
  );
}

const IphoneStep = () => (
  <Question
    steps={TEXT.iphone.steps}
    ask={TEXT.iphone.ask}
    answers={IPHONE}
    onAnswer={(iphone) => patchJournal({ iphone })}
  />
);

function ReportStep({ journal, verdict }: View) {
  const chime = answerOf(CHIME, journal.chime);
  const iphone = answerOf(IPHONE, journal.iphone);
  const tested = verdict ? verdict.installed === 2 : wasInstalled(journal);
  return (
    <>
      <P>{TEXT.report.body}</P>
      <dl className="grid gap-1.5 text-[14px] text-ink-2">
        <div className="flex flex-wrap gap-x-2">
          <dt>{TEXT.listen.ask}</dt>
          <dd className="font-medium text-ink">{chime}</dd>
        </div>
        {tested && (
          <div className="flex flex-wrap gap-x-2">
            <dt>{TEXT.iphone.ask}</dt>
            <dd className="font-medium text-ink">{iphone}</dd>
          </div>
        )}
      </dl>
      <Buttons>
        <Button onClick={() => patchJournal({ chime: null, iphone: null })}>{TEXT.report.change}</Button>
      </Buttons>
      <P className="text-[13px]">{TEXT.report.what}</P>
      {journal.sentAs && <p className="notice notice-ok">{TEXT.report.sent(journal.sentAs)}</p>}
      <Buttons>
        <Button
          variant={journal.sentAs ? "secondary" : "primary"}
          icon={Send}
          aria-haspopup="dialog"
          onClick={() => sendReport(journal, TEXT.report.description(chime, tested ? iphone : TEXT.report.notInstalled))}
        >
          {journal.sentAs ? TEXT.report.again : TEXT.report.send}
        </Button>
      </Buttons>
      {!tested && verdict?.next !== null && (
        <div className="grid gap-2 border-t border-line pt-4">
          <Buttons>
            <Button onClick={() => note("more")}>{TEXT.report.more}</Button>
          </Buttons>
          <P className="text-[13px]">{TEXT.report.moreWhy}</P>
        </div>
      )}
      <div className="grid gap-2 border-t border-line pt-4">
        <Buttons>
          <Button onClick={startOver}>{TEXT.report.over}</Button>
        </Buttons>
        <P className="text-[13px]">{TEXT.report.overWhy}</P>
      </div>
    </>
  );
}

const sendReport = (journal: Journal, description: string, error = "") =>
  openReport({
    source: "s52-test",
    category: "firmware",
    description,
    message: journalText(journal, error),
    onSent: (sentAs) => patchJournal({ sentAs }),
  });

const FAILED: Record<JobKind, string> = {
  check: TEXT.failed.check,
  copy: TEXT.failed.copy,
  install: TEXT.failed.install,
  sounds: TEXT.failed.sounds,
};

function Failure({ failure, journal }: { failure: NonNullable<Flow["failure"]>; journal: Journal }) {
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
        <p className="font-medium">{FAILED[kind]}</p>
        <p>{wordsOf(error)}</p>
        <p>{readsOnly ? TEXT.failed.nothingLost : TEXT.failed.goOn}</p>
        {!stopped && (
          <div className="mt-1">
            <Button
              aria-haspopup="dialog"
              onClick={() => sendReport(journal, `S52 test. ${FAILED[kind]}.`, `${kind}: ${detailOf(error)}`)}
            >
              {TEXT.failed.report}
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

/** One step of the test. Only the current one is open: the rest is either done or not possible yet. */
function Step({ id, n, at, total, view }: { id: StepId; n: number; at: number; total: number; view: View }) {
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
          {TEXT.steps[id]}
          <span className="sr-only">{`. ${TEXT.step(n + 1, total)}. ${TEXT.state[state]}`}</span>
        </h2>
      </div>
      {now && (
        <div className="mt-4 grid gap-4">
          <Content {...view} />
        </div>
      )}
      {id === "check" && state === "done" && view.verdict && view.flow.inspection && (
        <div className="mt-2 ms-10 text-[13px] leading-relaxed text-ink-2">
          {factsOf(view.flow.inspection).map((fact) => (
            <p key={fact}>{fact}</p>
          ))}
        </div>
      )}
    </li>
  );
}

/** The whole test on one page: `?tab=identity&section=s52test`. */
export function S52TestPage() {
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
  const askNow = pair && !flow.job && flow.sessionId !== pair.id && (isUnderWay(journal) || waitsForEarbuds(journal));
  useEffect(() => {
    if (askNow) void check(pair);
  }, [askNow, pair]);

  return (
    <div lang="en" dir="ltr">
      <Subpage title={TEXT.title} intro={TEXT.intro} onBack={fotaLock ? undefined : goUp}>
        <div className="grid max-w-[720px] gap-3">
          {session && !pair && <p className="notice notice-bad">{TEXT.connect.wrongModel}</p>}
          {flow.failure && !flow.job && <Failure failure={flow.failure} journal={journal} />}
          {didNotInstall(journal) && verdict?.installed === 0 && (
            <p className="notice notice-warn">{TEXT.install.notInstalled}</p>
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
    </div>
  );
}
