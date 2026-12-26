import type { Ref } from "react";
import {
  Bluetooth,
  CircleCheck,
  CircleDashed,
  ExternalLink,
  FlaskConical,
  HardDriveDownload,
  LifeBuoy,
  Smartphone,
  SmartphoneNfc,
  Wrench,
} from "lucide-react";
import { Button, type IconType } from "../components/ui";
import { useI18n, type I18nContextValue, type MessageKey } from "../i18n";
import { iphoneIdentityCheckApplies } from "../lib/appleModeBuilds";
import { H23_IOS27_CANDIDATE } from "../lib/maxLayout";
import { testerVersionChange, type FirmwareAdvisory } from "../lib/models";
import { openReport } from "../report/store";
import { isIosHost, useSession } from "../session";
import { cx, issueUrl, sentences } from "../util";
import {
  H230_IOS_VERSION,
  IOS_FACTS_CHECKED,
  confirmedOnIos,
  iosVerdict,
  isMax,
  type BoardOption,
  type IosVerdict,
} from "./iosPairing";
import { ComputerStep, Next, OtherPair, Steps, SubjectHead, useOpenGoal } from "./parts";
import { decodeFirmwareText, subjectToken, type Subject } from "./subject";

type T = I18nContextValue["t"];
type Tone = "ok" | "warn" | "teal" | "plain";

const LOOK: Record<IosVerdict["kind"], { icon: IconType; tone: Tone; title: MessageKey }> = {
  fix: { icon: Wrench, tone: "ok", title: "help.ios.fix" },
  test: { icon: FlaskConical, tone: "warn", title: "help.ios.test" },
  maker: { icon: HardDriveDownload, tone: "ok", title: "help.ios.maker" },
  included: { icon: CircleCheck, tone: "ok", title: "help.ios.included" },
  none: { icon: CircleDashed, tone: "plain", title: "help.ios.none" },
  fine: { icon: CircleCheck, tone: "teal", title: "help.ios.fine" },
  depends: { icon: Smartphone, tone: "teal", title: "help.ios.depends" },
};

const TONE: Record<Tone, string> = {
  ok: "bg-ok/12 text-ok",
  warn: "bg-warn/12 text-warn",
  teal: "bg-teal/14 text-teal",
  plain: "bg-white/[0.06] text-ink-2",
};

/** What the Firmware section says about a test build, word for word. */
const TEST_FACTS: Partial<Record<FirmwareAdvisory, MessageKey>> = {
  testerBuild: "firmware.advisoryTester",
  testerBuildOne: "firmware.advisoryTesterOne",
  testerBuildMax: "firmware.advisoryTesterMax",
  testerBuildMaxFew: "firmware.advisoryTesterMaxFew",
  testerRoughStart: "firmware.advisoryTesterRough",
  erasesChimes: "firmware.advisoryErasesChimes",
};

export function verdictTitle(v: IosVerdict, s: Subject): MessageKey {
  if (v.kind === "maker" && v.thenFix) return "help.ios.makerFirst";
  // HR pairs show a number that doesn't name the board.
  if (v.kind === "depends" && !isMax(s)) return "help.ios.dependsBoard";
  return LOOK[v.kind].title;
}

function dependsBody(s: Subject, live: boolean): MessageKey {
  if (live) return "help.ios.dependsUnread";
  if (isMax(s)) return "help.ios.dependsMax";
  if (s.maker === "airoha-yfy") return "help.ios.dependsS52";
  return s.version ? "help.ios.dependsHrNumber" : "help.ios.dependsHr";
}

function bodyOf(t: T, v: IosVerdict, s: Subject, live: boolean): string {
  switch (v.kind) {
    case "fix":
      return v.entry ? t("help.ios.fixBody") : t("help.ios.fixH23Body", { version: H23_IOS27_CANDIDATE.toVersion });
    case "test":
      return sentences(v.entry.advisories?.flatMap((a) => (TEST_FACTS[a] ? [t(TEST_FACTS[a])] : [])) ?? []);
    case "maker":
      return t(v.thenFix ? "help.ios.makerFirstBody" : "help.ios.makerBody", { version: v.version });
    case "included":
      return t("help.ios.includedBody", { version: H230_IOS_VERSION });
    case "none":
      return t("help.ios.noneBody");
    case "fine":
      return t(s.models.length ? "help.ios.fineBody" : "help.ios.fineBodyMaker");
    case "depends":
      return t(dependsBody(s, live));
  }
}

/** The number shown after the update, or null when these earbuds keep theirs. */
function newNumber(v: IosVerdict, s: Subject): string | null {
  if (v.kind === "test") return testerVersionChange(v.entry, s.version)?.to ?? null;
  const to = v.kind === "fix" && !v.entry ? H23_IOS27_CANDIDATE.toVersion : null;
  return to === s.version ? null : to;
}

/** What else to know before an update. Test builds bring their own warning in the text above. */
function factsOf(t: T, v: IosVerdict, s: Subject): string[] {
  const facts: string[] = [];
  if (v.kind === "fix" && v.entry) {
    const ios = confirmedOnIos(v.entry);
    if (ios) facts.push(t("help.ios.fixConfirmed", { ios }));
    if (v.entry.experimental) facts.push(t("help.ios.fixExperimental"));
  }
  if ((v.kind === "fix" || v.kind === "maker") && isMax(s)) facts.push(t("help.fact.noRescue"));
  if (v.kind === "fix" && !v.entry) facts.push(t("help.fact.popup"));
  if (v.kind === "fix" || v.kind === "test") {
    const version = newNumber(v, s);
    facts.push(version ? t("help.fact.newNumber", { version }) : t("help.fact.sameNumber"));
  }
  const updates = v.kind === "fix" || v.kind === "test" || v.kind === "maker";
  // On an iPhone the next step already says so.
  if (updates && !isIosHost()) facts.push(t("help.fact.computer"));
  return facts;
}

function stepsOf(v: IosVerdict, s: Subject): { title: MessageKey; steps: MessageKey[] } | null {
  const max = isMax(s);
  if (v.kind === "fine" || v.kind === "included") {
    return {
      title: "help.ios.startFresh",
      steps: ["help.step.forget", max ? "help.step.caseMax" : "help.step.case", max ? "help.step.pairMax" : "help.step.pair"],
    };
  }
  if (v.kind !== "fix" && v.kind !== "test" && !(v.kind === "maker" && !v.thenFix)) return null;
  return {
    title: "help.next.after",
    steps: max
      ? ["help.step.caseMax", "help.step.forgetBoth", "help.step.iphoneFirst", "help.step.macMissing"]
      : ["help.step.forget", "help.step.case", "help.step.pair"],
  };
}

/** For the report form, in English like the rest of a report. */
const aboutPair = (v: IosVerdict, s: Subject): string =>
  `Looked up ${[s.models.map((m) => m.name).join(" or "), subjectToken(s)].filter(Boolean).join(", ")}. iOS 26/27 answer: ${v.kind}.`;

/** Not as `help`: the report form would send people who come from this answer straight back to it. */
const reportPair = (v: IosVerdict, s: Subject) => openReport({ source: "help-iphone", message: aboutPair(v, s) });

/** The one thing to do now. */
function NextStep({
  verdict,
  subject,
  live,
  onBack,
}: {
  verdict: IosVerdict;
  subject: Subject;
  live: boolean;
  onBack: () => void;
}) {
  const { session, setTab } = useSession();
  const { t } = useI18n();
  const openGoal = useOpenGoal();
  const updates = verdict.kind === "fix" || verdict.kind === "test" || verdict.kind === "maker";
  const unread = verdict.kind === "depends" && live;
  if (verdict.kind === "none" && verdict.issue) {
    return (
      <Next hint={t("help.ios.noneKnown")}>
        <a className="btn btn-primary" href={issueUrl(verdict.issue)} target="_blank" rel="noreferrer">
          <ExternalLink size={16} aria-hidden />
          {t("reports2.known.issue")}
        </a>
      </Next>
    );
  }
  if (verdict.kind === "none" || unread) {
    return (
      <Next hint={unread ? undefined : t("help.ios.noneNext")}>
        <Button variant="primary" icon={LifeBuoy} onClick={() => reportPair(verdict, subject)}>
          {t("report.open")}
        </Button>
      </Next>
    );
  }
  if (!updates && verdict.kind !== "depends") return null;
  const nothingToInstall = verdict.kind === "depends" && verdict.boards.length === 0;
  if (isIosHost() && !nothingToInstall) {
    return <ComputerStep hint={t("help.note.updateIos")} subject={subject} />;
  }
  if (live) {
    const guide = verdict.kind === "test" ? verdict.entry.guide : undefined;
    return (
      <Next hint={t("help.next.firmwareBody")}>
        <Button variant="primary" icon={HardDriveDownload} onClick={() => setTab("firmware", guide)}>
          {t(guide ? "s52.offer.open" : "common.openFirmware")}
        </Button>
      </Next>
    );
  }
  if (session) return <OtherPair onBack={onBack} />;
  return (
    <Next hint={t("help.next.connectBody")}>
      <Button variant="primary" icon={Bluetooth} onClick={() => openGoal("pair")}>
        {t("help.next.connect")}
      </Button>
    </Next>
  );
}

/** After starting fresh: say so, or look at what else the iPhone may be missing. */
function StillNot({ verdict, subject, live }: { verdict: IosVerdict; subject: Subject; live: boolean }) {
  const { session, setTab } = useSession();
  const { t } = useI18n();
  const openGoal = useOpenGoal();
  return (
    <div className="wrap-buttons -ms-4 mt-3 flex flex-wrap [&_.btn]:text-start">
      <Button variant="ghost" icon={LifeBuoy} onClick={() => reportPair(verdict, subject)}>
        {t("help.ios.stillNot")}
      </Button>
      {(live || !session) && (
        <Button variant="ghost" icon={SmartphoneNfc} onClick={() => (live ? openGoal("popup") : setTab("help", "popup"))}>
          {t("help.ios.noPopup")}
        </Button>
      )}
      {live && iphoneIdentityCheckApplies(subject.board) && (
        <Button variant="ghost" icon={Smartphone} onClick={() => setTab("identity", "iphone")}>
          {t("help.next.identity")}
        </Button>
      )}
    </div>
  );
}

const OPTION_BADGE: Record<BoardOption["kind"], { cls: string; key: MessageKey }> = {
  fix: { cls: "badge-ok", key: "help.badge.fix" },
  test: { cls: "badge-warn", key: "firmware.badgeBeta" },
  maker: { cls: "badge-teal", key: "help.badge.maker" },
};

/** The numbers with an answer, to tap instead of typing eleven characters on a phone. */
function BoardChoice({
  boards,
  notListed,
  onPick,
}: {
  boards: BoardOption[];
  notListed: MessageKey;
  onPick: (s: Subject) => void;
}) {
  const { t } = useI18n();
  const pick = (number: string) => {
    const decoded = decodeFirmwareText(number);
    if (decoded.kind === "pair") onPick(decoded.subject);
  };
  return (
    <div className="grid gap-4">
      {boards.map((b) => (
        <div key={b.board} className="grid gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {b.versions.length > 0 && <span className="text-[14px] font-medium">{b.board}</span>}
            <span className={cx("badge", OPTION_BADGE[b.kind].cls)}>{t(OPTION_BADGE[b.kind].key)}</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {(b.versions.length ? b.versions : [b.board]).map((number) => (
              <button
                key={number}
                type="button"
                className="btn btn-secondary !h-10 !px-3 font-mono !text-[13px]"
                onClick={() => pick(number)}
              >
                {number}
              </button>
            ))}
          </div>
        </div>
      ))}
      <p className="text-[13px] leading-snug text-ink-3">{t(notListed)}</p>
    </div>
  );
}

/** One verdict, what is known, and one next step. */
export function IosAnswer({
  subject,
  live,
  heading,
  onPick,
  onBack,
}: {
  subject: Subject;
  /** The answer is about the connected pair, not about a number somebody looked up. */
  live: boolean;
  /** The verdict, for whoever scrolls here. */
  heading: Ref<HTMLHeadingElement>;
  onPick: (s: Subject) => void;
  /** Back from a looked-up pair to the connected one. */
  onBack: () => void;
}) {
  const { t, locale } = useI18n();
  const verdict = iosVerdict(subject);
  const { icon: Icon, tone } = LOOK[verdict.kind];
  const facts = factsOf(t, verdict, subject);
  const steps = stepsOf(verdict, subject);
  // Somebody who has typed the number their HR pair shows doesn't know the board either.
  const boards = verdict.kind === "depends" && !live && !subject.version ? verdict.boards : null;
  const checked = new Date(`${IOS_FACTS_CHECKED}T12:00:00`).toLocaleDateString(locale, { dateStyle: "long" });
  return (
    <section className="card rise grid gap-5 p-5 sm:p-6" data-verdict={verdict.kind}>
      <div className="grid gap-5" aria-live="polite">
        <SubjectHead subject={subject} over={t(live ? "help.which.connected" : "help.which.you")} />
        <div className="divider" />
        <div className="flex items-start gap-3.5">
          <span className={cx("grid size-11 flex-none place-items-center rounded-2xl", TONE[tone])}>
            <Icon size={21} />
          </span>
          <div className="min-w-0">
            <h2
              ref={heading}
              tabIndex={-1}
              className="pt-0.5 text-[19px] leading-snug font-semibold tracking-[-0.02em] text-balance !outline-none"
            >
              {t(verdictTitle(verdict, subject))}
            </h2>
            <p className="mt-2 text-[14.5px] leading-relaxed text-ink-2">{bodyOf(t, verdict, subject, live)}</p>
          </div>
        </div>
      </div>
      {boards && boards.length > 0 && (
        <BoardChoice
          boards={boards}
          notListed={isMax(subject) ? "help.ios.notListed" : "help.ios.notListedHr"}
          onPick={onPick}
        />
      )}
      <NextStep verdict={verdict} subject={subject} live={live} onBack={onBack} />
      {facts.length > 0 && (
        <div>
          <h3 className="mb-2.5 text-[14px] font-medium">{t("help.ios.know")}</h3>
          <ul className="grid list-disc gap-2 ps-5 text-[14px] leading-snug text-ink-2 marker:text-ink-3">
            {facts.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
        </div>
      )}
      {steps && (
        <div>
          <h3 className="mb-3 text-[14px] font-medium">{t(steps.title)}</h3>
          <Steps items={steps.steps.map((key) => t(key))} />
          {(verdict.kind === "fine" || verdict.kind === "included") && (
            <StillNot verdict={verdict} subject={subject} live={live} />
          )}
        </div>
      )}
      <p className="text-[12.5px] leading-snug text-ink-3">{t("help.checked", { date: checked })}</p>
    </section>
  );
}
