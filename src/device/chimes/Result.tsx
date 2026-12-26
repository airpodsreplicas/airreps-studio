import { Check, CircleCheck, CircleHelp, Inbox, TriangleAlert, X } from "lucide-react";
import type { ReactNode } from "react";
import { Button, type IconType } from "../../components/ui";
import { useI18n, type MessageKey } from "../../i18n";
import { soundCheckLines, type EarbudSounds, type SoundsFound } from "../../lib/soundRestore";
import { useMyReports } from "../../report/myReports";
import { REPORT_RETENTION_DAYS } from "../../report/schema";
import { openYourReports } from "../../report/store";
import { useTechNames } from "../../techNames";
import { cx } from "../../util";
import type { Done } from "./check";
import { allFine, canComeBack, reasonOf, titleOf, verdictOf, worthAnotherTry, type Verdict } from "./verdict";

const NOTE = "text-[14px] leading-relaxed text-ink-2";

const TONE = { good: "bg-ok/15 text-ok", bad: "bg-warn/15 text-warn", open: "bg-white/[0.07] text-ink-2" };

const LOOK: Record<Verdict, { icon: IconType; tone: keyof typeof TONE; body?: MessageKey }> = {
  present: { icon: Check, tone: "good", body: "sounds.check.presentBody" },
  missing: { icon: TriangleAlert, tone: "bad", body: "sounds.check.missingBody" },
  damaged: { icon: TriangleAlert, tone: "bad", body: "sounds.check.damagedBody" },
  other: { icon: CircleHelp, tone: "open", body: "sounds.check.otherBody" },
  unsure: { icon: CircleHelp, tone: "open" },
};

const FOUND: Record<SoundsFound, { label: MessageKey; icon: IconType; color: string }> = {
  present: { label: "sounds.check.has.present", icon: Check, color: "text-ok" },
  missing: { label: "sounds.check.has.missing", icon: X, color: "text-warn" },
  damaged: { label: "sounds.check.has.damaged", icon: TriangleAlert, color: "text-warn" },
  other: { label: "sounds.check.has.other", icon: CircleHelp, color: "text-ink-2" },
};

/** The outcome in one line, and under it what it means. */
export function Outcome({
  icon: Icon,
  tone,
  title,
  children,
}: {
  icon: IconType;
  tone: keyof typeof TONE;
  title: MessageKey;
  children: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <div>
      <span className={cx("grid size-12 place-items-center rounded-[16px]", TONE[tone])}>
        <Icon size={22} />
      </span>
      <h2 className="mt-4 text-[22px] leading-tight font-semibold tracking-[-0.03em] text-balance">{t(title)}</h2>
      <div className="mt-2 grid gap-2 text-[14.5px] leading-relaxed text-ink-2">{children}</div>
    </div>
  );
}

function EarbudRow({ earbud }: { earbud: EarbudSounds }) {
  const { t } = useI18n();
  const { label, icon: Icon, color } = FOUND[earbud.found];
  return (
    <div className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-0.5 px-4 py-2.5 text-[14.5px]">
      <dt className="text-ink-2">{t(earbud.side === "left" ? "common.leftEarbud" : "common.rightEarbud")}</dt>
      <dd className="flex items-center gap-2 font-medium">
        <Icon size={16} className={cx("flex-none", color)} />
        {t(label)}
      </dd>
    </div>
  );
}

/** Takes the place of every request to send the result, once its owner has done that. */
export function SentNote({ id }: { id: string }) {
  const { t } = useI18n();
  const reports = t("reports2.mine.title");
  // Not where the browser stores nothing, or when it was taken off the list.
  const listed = useMyReports().some((r) => r.id === id);
  return (
    <div className="border-t border-line pt-5">
      <h3 className="flex items-center gap-2 text-[15px] font-semibold">
        <CircleCheck size={17} className="flex-none text-ok" />
        {t("sounds.check.sent")}
      </h3>
      <p className={cx("mt-1.5", NOTE)}>
        {listed
          ? t("sounds.check.sentBody", { id, reports, days: REPORT_RETENTION_DAYS })
          : t("sounds.check.sentUnlisted", { id })}
      </p>
      {listed && (
        <Button icon={Inbox} aria-haspopup="dialog" className="mt-3 max-sm:w-full" onClick={openYourReports}>
          {reports}
        </Button>
      )}
    </div>
  );
}

/** What was found on each earbud, what it means and what can be done. */
export function Result({ check, caseSwitch }: { check: Done; caseSwitch: boolean }) {
  const { t } = useI18n();
  const tech = useTechNames();
  const { result, hasVolume, sentAs } = check;
  const verdict = verdictOf(result);
  const { icon, tone, body } = LOOK[verdict];
  const reason = reasonOf(result);
  const fine = allFine(result);
  const sides = [...result.earbuds].sort((a, b) => a.side.localeCompare(b.side));
  return (
    <>
      <Outcome icon={icon} tone={tone} title={titleOf(result)}>
        {body && <p>{t(body)}</p>}
        {reason && <p>{t(reason)}</p>}
        {reason && !sentAs && !worthAnotherTry(result) && <p>{t("sounds.check.sendWhy")}</p>}
      </Outcome>
      {verdict !== "unsure" && (
        <dl className="well divide-y divide-line">
          {sides.map((earbud) => (
            <EarbudRow key={earbud.which} earbud={earbud} />
          ))}
        </dl>
      )}
      {canComeBack(result) && (
        <div>
          <h3 className="text-[15px] font-semibold">{t("sounds.check.outlook")}</h3>
          <p className={cx("mt-1.5", NOTE)}>{t("sounds.check.outlookBody")}</p>
        </div>
      )}
      {fine && hasVolume && (
        <p className={NOTE}>{t("sounds.check.stillQuiet", { volume: t("dsp.chimeTitle") })}</p>
      )}
      {fine && !hasVolume && !sentAs && <p className={NOTE}>{t("sounds.check.stillQuietSend")}</p>}
      {fine && caseSwitch && (
        <p className={NOTE}>{t("sounds.check.caseSwitch", { switch: t("controls.caseChime") })}</p>
      )}
      {sentAs && <SentNote id={sentAs} />}
      {tech && (
        <div
          lang="en"
          dir="ltr"
          className="grid gap-1.5 font-mono text-[12px] leading-relaxed [overflow-wrap:anywhere] text-ink-3"
        >
          {soundCheckLines(result).map((line) => (
            <p key={line}>{line}</p>
          ))}
        </div>
      )}
    </>
  );
}
