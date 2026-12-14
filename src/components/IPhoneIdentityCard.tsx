import {
  CircleCheck,
  CircleHelp,
  CircleX,
  Lock,
  ScanSearch,
  ShieldCheck,
  Smartphone,
  TriangleAlert,
} from "lucide-react";
import {
  identityCheckStarted,
  rememberIdentityCheck,
  useIdentityCheck,
} from "../identityCheckStore";
import { useI18n, type MessageKey } from "../i18n";
import {
  IDENTITY_RECORDS,
  IdentityCheckStoppedError,
  runIphoneIdentityCheck,
  summarizeIdentityResult,
  type BudIdentity,
  type IdentityRecordId,
  type IdentityRecordResult,
  type IphoneIdentityResult,
} from "../lib/iphoneIdentity";
import { ReportThisButton } from "../report/ReportDialog";
import { asYfy, useSession, type YfySession } from "../session";
import { cx, hex16 } from "../util";
import { Button, Card, type IconType } from "./ui";

const RECORD_LABEL: Record<IdentityRecordId, MessageKey> = {
  mode: "identity.check.rec.mode",
  serial: "identity.check.rec.serial",
  serialLeft: "identity.check.rec.serialLeft",
  serialRight: "identity.check.rec.serialRight",
  model: "identity.check.rec.model",
  maker: "identity.check.rec.maker",
  build: "identity.check.rec.build",
  extra: "identity.check.rec.extra",
};

const byteHex = (n: number) => n.toString(16).toUpperCase().padStart(2, "0");

/** One bud's answer for one record. Serial and build-number values are never available here. */
function RecordCell({
  record,
  bud,
  empty,
}: {
  record: IdentityRecordResult | undefined;
  bud: BudIdentity | null;
  /** What to say when this bud has no result: not checked yet, or not reached. */
  empty: string;
}) {
  const { t } = useI18n();
  if (!record || !bud) {
    return (
      <span className="text-ink-3" title={empty}>
        <span aria-hidden>—</span>
        <span className="sr-only">{empty}</span>
      </span>
    );
  }
  let Icon: IconType = CircleCheck;
  let tone = "text-ok";
  let text: string;
  if (record.state === "missing") {
    Icon = CircleX;
    tone = "text-bad";
    text = t("identity.check.cellMissing");
  } else if (record.state === "unreadable") {
    Icon = CircleHelp;
    tone = "text-ink-3";
    text = t("identity.check.cellUnread");
  } else if (record.id === "mode" && bud.mode !== null) {
    const off = bud.mode === 0;
    if (off) {
      Icon = TriangleAlert;
      tone = "text-warn";
    }
    text = t(off ? "identity.check.cellModeOff" : "identity.check.cellModeOn", {
      hex: byteHex(bud.mode),
    });
  } else if (record.id === "model" && bud.model) {
    text = bud.model;
  } else {
    // Presence and size are all that is known about this record: its bytes were not kept.
    text =
      record.length === 1
        ? t("identity.check.cellOneByte")
        : t("identity.check.cellBytes", { n: record.length ?? 0 });
  }
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <Icon size={14} className={cx("flex-none", tone)} />
      {record.state === "present" && (
        <span className="sr-only">{t("identity.check.cellStored")}</span>
      )}
      <span
        className={cx(
          "font-mono text-[12px]",
          record.state === "present"
            ? "text-ink"
            : record.state === "missing"
              ? "text-[#ff9194]"
              : "text-ink-3",
        )}
      >
        {text}
      </span>
    </span>
  );
}

function Verdict({ result }: { result: IphoneIdentityResult }) {
  const { t, locale } = useI18n();
  const partnerChecked = result.partnerStatus === "checked";
  const buds: Array<[string, BudIdentity | null]> = [
    [t("identity.check.colConnected"), result.connected],
    [t("identity.check.colPartner"), result.partner],
  ];
  const recordName = (key: number) => {
    const id = IDENTITY_RECORDS.find((r) => r.key === key)?.id;
    return id ? `${t(RECORD_LABEL[id])} (${hex16(key)})` : hex16(key);
  };

  // What was found, per bud. Record names only: there are no values to show.
  const findings: string[] = [];
  let unread = 0;
  for (const [label, bud] of buds) {
    if (!bud) continue;
    unread += bud.unreadable.length;
    if (bud.missing.length) {
      findings.push(
        t("identity.check.budMissing", {
          bud: label,
          list: bud.missing.map(recordName).join(locale === "zh" ? "、" : ", "),
        }),
      );
    }
    if (bud.mode === 0) findings.push(t("identity.check.budModeOff", { bud: label }));
  }

  const report = (variant: "button" | "link") => (
    <ReportThisButton
      source="identity-check"
      category="other"
      message={summarizeIdentityResult(result)}
      variant={variant}
    />
  );

  if (result.verdict === "ok") {
    return partnerChecked ? (
      <div className="notice notice-ok">
        <CircleCheck size={17} className="mt-0.5 flex-none" />
        <div>
          <div className="font-medium">{t("identity.check.okTitle")}</div>
          <div className="mt-0.5 opacity-85">{t("identity.check.okBody")}</div>
          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] opacity-85">
            <span>{t("identity.check.okStill")}</span>
            {report("link")}
          </div>
        </div>
      </div>
    ) : (
      <div className="notice notice-info">
        <CircleCheck size={17} className="mt-0.5 flex-none" />
        <div>
          <div className="font-medium">{t("identity.check.okOneTitle")}</div>
          <div className="mt-0.5 opacity-85">{t("identity.check.okOneBody")}</div>
        </div>
      </div>
    );
  }

  if (result.verdict === "inconclusive") {
    return (
      <div className="notice notice-info">
        <CircleHelp size={17} className="mt-0.5 flex-none" />
        <div>
          <div className="font-medium">{t("identity.check.inconclusiveTitle")}</div>
          <div className="mt-0.5 opacity-85">
            {t("identity.check.inconclusiveBody", { count: unread })}
          </div>
          {!partnerChecked && (
            <div className="mt-1.5 opacity-85">{t("identity.check.partnerNotChecked")}</div>
          )}
          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] opacity-85">
            <span>{t("identity.check.inconclusiveStill")}</span>
            {report("link")}
          </div>
        </div>
      </div>
    );
  }

  const missing = result.verdict === "missing";
  return (
    <div className="notice notice-warn">
      <TriangleAlert size={17} className="mt-0.5 flex-none" />
      <div className="min-w-0">
        <div className="font-medium text-[#f6d48f]">
          {t(missing ? "identity.check.missingTitle" : "identity.check.modeOffTitle")}
        </div>
        <ul className="mt-1.5 grid gap-1 text-ink">
          {findings.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <div className="mt-2 opacity-85">
          {t(missing ? "identity.check.missingBody" : "identity.check.modeOffBody")}
        </div>
        {!partnerChecked && (
          <div className="mt-1.5 opacity-85">{t("identity.check.partnerNotChecked")}</div>
        )}
        <div className="mt-2 opacity-85">{t("identity.check.noRepair")}</div>
        <div className="mt-3">{report("button")}</div>
      </div>
    </div>
  );
}

/**
 * Read-only "iPhone identity check" for Pro 3 V7 TB (S865): are the eight records
 * iOS depends on stored on each bud, and is Apple mode on? Rendered only for models
 * the finding is verified on (see `iphoneIdentityCheckApplies`).
 */
export function IPhoneIdentityCard({
  session,
  className,
}: {
  session: YfySession;
  className?: string;
}) {
  const { act, pending, isFotaLocked } = useSession();
  const { t } = useI18n();
  const result = useIdentityCheck(session.id);

  const run = async () => {
    const out = await act(
      "identityCheck",
      async (s) => {
        // The Firmware tab will not start an update until this is called.
        const finished = identityCheckStarted();
        try {
          // `act` checks the firmware lock once. This is a sweep of up to sixteen reads,
          // so it asks again before each one and stops if an update has started.
          const result = await runIphoneIdentityCheck(asYfy(s).race, {
            shouldStop: isFotaLocked,
          });
          return { id: s.id, result };
        } catch (e) {
          // Stopped for a firmware update: nothing to report, the last result stays.
          if (e instanceof IdentityCheckStoppedError) return null;
          throw e;
        } finally {
          finished();
        }
      },
      { errorTitle: t("identity.check.failed") },
    );
    if (out) rememberIdentityCheck(out.id, out.result);
  };

  const notChecked = t("identity.check.cellNotChecked");
  const partnerEmpty = result ? t("identity.check.cellNotReached") : notChecked;

  return (
    <Card
      icon={Smartphone}
      eyebrow={t("identity.check.eyebrow")}
      title={t("identity.check.title")}
      className={className}
      actions={
        <span className="badge badge-ok">
          <ShieldCheck size={12} /> {t("lab.readOnly")}
        </span>
      }
    >
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <div className="min-w-0">
          <p className="text-[13.5px] leading-relaxed text-ink-2">{t("identity.check.intro")}</p>
          <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2">
            <Button
              variant={result ? "secondary" : "primary"}
              icon={ScanSearch}
              loading={pending.identityCheck}
              onClick={() => void run()}
            >
              {t(result ? "identity.check.rerun" : "identity.check.run")}
            </Button>
            <span className="text-[12.5px] text-ink-3">{t("identity.check.hint")}</span>
          </div>
          {result && (
            <div className="mt-5" role="status">
              <Verdict result={result} />
            </div>
          )}
        </div>

        <div className="min-w-0">
          <div className="well overflow-x-auto">
            <table className="w-full border-collapse text-left text-[13px]">
              <thead>
                <tr className="border-b border-line">
                  <th scope="col" className="eyebrow px-3.5 py-3 !leading-snug">
                    {t("identity.check.colRecord")}
                  </th>
                  <th scope="col" className="eyebrow px-2 py-3 !leading-snug">
                    {t("identity.check.colConnected")}
                  </th>
                  <th scope="col" className="eyebrow py-3 pr-3.5 pl-2 !leading-snug">
                    {t("identity.check.colPartner")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {IDENTITY_RECORDS.map(({ key, id }, i) => (
                  <tr key={key}>
                    <th scope="row" className="px-3.5 py-2.5 font-normal">
                      <span className="text-ink-2">{t(RECORD_LABEL[id])}</span>{" "}
                      <span className="font-mono text-[11px] whitespace-nowrap text-ink-3 opacity-80">
                        {hex16(key)}
                      </span>
                    </th>
                    <td className="px-2 py-2.5">
                      <RecordCell
                        record={result?.connected.records[i]}
                        bud={result?.connected ?? null}
                        empty={notChecked}
                      />
                    </td>
                    <td className="py-2.5 pr-3.5 pl-2">
                      <RecordCell
                        record={result?.partner?.records[i]}
                        bud={result?.partner ?? null}
                        empty={partnerEmpty}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2.5 flex items-start gap-2 text-[12px] leading-snug text-ink-3">
            <Lock size={12} className="mt-0.5 flex-none" />
            <span>{t("identity.check.valuesHidden")}</span>
          </p>
        </div>
      </div>
    </Card>
  );
}
