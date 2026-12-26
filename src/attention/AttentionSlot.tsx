import { useState, type ReactNode } from "react";
import { BatteryLow, ChevronDown, FlaskConical, HardDriveDownload, Smartphone, Sparkles, TriangleAlert, Unlink, X } from "lucide-react";
import { dismissAppleModeHint } from "../appleModeHintStore";
import { PostFlashRestore } from "../components/PostFlashRestore";
import { Button, type IconType } from "../components/ui";
import { useKeepFocus } from "../controls/keepFocus";
import { HrRestoreNotice } from "../firmware/HrRestoreNotice";
import { useFlashRun } from "../firmware/run";
import { longDate } from "../firmware/dates";
import { MAY_NOT_START, noteText, pausedUpdateText } from "../firmware/pausedUpdate";
import { hideNote } from "../firmware/secondEarbud";
import { batteryParts, earbudsTogether, isLow } from "../home/pair";
import { useNewsForPair } from "../help/useNewsForPair";
import { useI18n, type MessageKey } from "../i18n";
import { openReport } from "../report/store";
import { S52_PLACE } from "../s52/place";
import { useSession } from "../session";
import { clearTesterResult, usePendingTesterResult } from "../testerResultStore";
import { cx } from "../util";
import { attentionFor, putAwayAs, type AttentionFacts, type AttentionId } from "./attention";
import { useAttentionFacts } from "./useAttentionFacts";

interface NoticeProps {
  id: AttentionId;
  tone: "warn" | "info" | "bad";
  icon: IconType;
  title: string;
  body?: string;
  action?: { label: string; run: () => void };
  onDismiss?: () => void;
}

function Notice({ id, tone, icon: Icon, title, body, action, onDismiss }: NoticeProps) {
  const { t } = useI18n();
  return (
    <div
      className={cx("notice", { warn: "notice-warn", info: "notice-info", bad: "notice-bad" }[tone])}
      role="status"
      data-attention={id}
    >
      <Icon size={17} aria-hidden className="mt-0.5 flex-none" />
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-52">
          <div className="text-[14px] leading-snug font-medium">{title}</div>
          {body && <p className="mt-0.5 text-[13px] leading-snug opacity-85">{body}</p>}
        </div>
        {action && (
          <Button size="sm" className="flex-none" onClick={action.run}>
            {action.label}
          </Button>
        )}
      </div>
      {onDismiss && (
        <button type="button" className="icon-btn -m-1.5 flex-none" aria-label={t("common.dismiss")} onClick={onDismiss}>
          <X size={16} />
        </button>
      )}
    </div>
  );
}

/** "V310.1.865.10.ULTRA.v1.8T1 (ULTRA v1.8.0 · Test 1)": people know what is in the brackets. */
export const shortBuildName = (version: string): string => /\(([^()]+)\)$/.exec(version)?.[1] ?? version;

const MISSING_TITLE: Partial<Record<ReturnType<typeof earbudsTogether>, MessageKey>> = {
  left: "home.attention.missingLeft",
  right: "home.attention.missingRight",
};

function Item({ id, facts, putAway }: { id: AttentionId; facts: Omit<AttentionFacts, "putAway">; putAway: () => void }) {
  const { t, locale } = useI18n();
  const { setTab } = useSession();
  const build = usePendingTesterResult();
  const run = useFlashRun();
  const news = useNewsForPair();
  const { session, view, s52 } = facts;
  const { note, waits } = facts.unfinished;
  const openFirmware = { label: t("common.openFirmware"), run: () => setTab("firmware") };
  switch (id) {
    case "updateWaits": {
      if (!run) return null;
      const { title, body } = pausedUpdateText(run);
      const params = { name: run.build.name };
      return (
        <Notice
          id={id}
          tone={run.phase === "failed" ? "warn" : "info"}
          icon={HardDriveDownload}
          title={t(title, params)}
          body={t(body, params)}
          action={openFirmware}
        />
      );
    }
    case "unfinishedUpdate":
    case "secondWaits": {
      const { title, body } = note
        ? noteText(note)
        : { title: "home.attention.unfinished" as const, body: "home.attention.unfinishedBody" as const };
      // Without earbuds the Firmware section has nothing to go on with, so all of it is said here.
      const alone = !session && note?.cutOff;
      return (
        <Notice
          id={id}
          tone={id === "secondWaits" ? "warn" : "bad"}
          icon={TriangleAlert}
          title={t(title)}
          body={
            alone
              ? t(MAY_NOT_START[alone])
              : t(body, note ? { name: note.name, date: longDate(note.at, locale) } : undefined)
          }
          action={session ? openFirmware : undefined}
          onDismiss={note && !waits ? () => hideNote(note) : undefined}
        />
      );
    }
    case "s52Waits":
      return (
        s52 && (
          <Notice
            id={id}
            tone="warn"
            icon={TriangleAlert}
            title={t(s52.title)}
            body={t(s52.body)}
            action={{ label: t(s52.action), run: () => setTab(S52_PLACE.tab, S52_PLACE.section) }}
            onDismiss={putAway}
          />
        )
      );
    case "onlyAsked":
      return (
        <Notice
          id={id}
          tone="warn"
          icon={TriangleAlert}
          title={t("fw.second.askedTitle")}
          body={t("fw.huilian.onlyAsked")}
        />
      );
    case "differentFirmware":
      return (
        <Notice
          id={id}
          tone="warn"
          icon={TriangleAlert}
          title={t("home.attention.differentFirmware")}
          body={t("home.attention.differentFirmwareBody")}
          action={openFirmware}
        />
      );
    case "settingsReset":
      return session?.chipset === "hr" ? <HrRestoreNotice /> : <PostFlashRestore />;
    case "earbudMissing":
      return (
        <Notice
          id={id}
          tone="warn"
          icon={Unlink}
          title={t((session && view && MISSING_TITLE[earbudsTogether(session, view)]) || "home.attention.missingOne")}
          body={t("home.attention.missingBody")}
          onDismiss={putAway}
        />
      );
    case "lowBattery": {
      const low = session && view ? batteryParts(session, view).filter(isLow) : [];
      return (
        <Notice
          id={id}
          tone="warn"
          icon={BatteryLow}
          title={t("home.attention.lowBattery")}
          body={new Intl.ListFormat(locale, { type: "conjunction", style: "narrow" }).format(
            low.map((p) => t("home.attention.lowPart", { part: t(p.labelKey), value: p.value ?? 0 })),
          )}
          onDismiss={putAway}
        />
      );
    }
    case "appleMode":
      return (
        <Notice
          id={id}
          tone="info"
          icon={Smartphone}
          title={t("appleModeHint.title")}
          body={t("appleModeHint.body")}
          action={{
            label: t("appleModeHint.open"),
            run: () => {
              setTab("identity", "iphone");
            },
          }}
          onDismiss={dismissAppleModeHint}
        />
      );
    case "testerResult":
      return (
        build && (
          <Notice
            id={id}
            tone="info"
            icon={FlaskConical}
            title={t("testerResult.title", { build: shortBuildName(build.version) })}
            body={t("testerResult.body")}
            action={{
              label: t("firmware.testerSendResult"),
              run: () => openReport({ source: "tester-result", category: "firmware", message: build.id }),
            }}
            onDismiss={clearTesterResult}
          />
        )
      );
    case "popupNeedsUpdate":
      return (
        <Notice
          id={id}
          tone="info"
          icon={HardDriveDownload}
          title={t("home.attention.popup")}
          body={t("home.attention.popupBody")}
          action={openFirmware}
          onDismiss={putAway}
        />
      );
    case "news":
      return (
        news && (
          <Notice
            id={id}
            tone="info"
            icon={Sparkles}
            title={news.title}
            body={news.body}
            action={{ label: news.action, run: news.open }}
            onDismiss={news.dismiss}
          />
        )
      );
  }
}

/** The notices put away on one connection. The next one may need them again. */
function usePutAway(sessionId: number | null) {
  const [state, setState] = useState<{ sessionId: number | null; ids: ReadonlySet<string> }>({
    sessionId,
    ids: new Set(),
  });
  const ids = state.sessionId === sessionId ? state.ids : new Set<string>();
  return [ids, (id: string) => setState({ sessionId, ids: new Set([...ids, id]) })] as const;
}

/**
 * The one place that asks for something. The most important notice is shown, the rest wait
 * behind a button. Add a kind in `attention.ts` instead of putting another card on a page.
 * Always mounted, so that a notice stays put away when Home is opened again.
 */
export function AttentionSlot(): ReactNode {
  const { t } = useI18n();
  const { tab } = useSession();
  const facts = useAttentionFacts();
  const [putAway, put] = usePutAway(facts.session?.id ?? null);
  const [all, setAll] = useState(false);
  useKeepFocus("[data-attention-slot]");
  const ids = attentionFor({ ...facts, putAway });
  if (tab !== "home" || !ids.length) return null;
  const rest = ids.length - 1;
  return (
    <div
      // Without earbuds the page starts right under the header.
      className={cx("grid grid-cols-1 gap-2", !facts.session && "mt-4 sm:mt-6")}
      data-attention-slot
    >
      {(all ? ids : ids.slice(0, 1)).map((id) => (
        <Item key={id} id={id} facts={facts} putAway={() => put(putAwayAs(id, facts))} />
      ))}
      {rest > 0 && (
        <button
          type="button"
          aria-expanded={all}
          className="-my-1 inline-flex min-h-10 cursor-pointer items-center gap-1.5 justify-self-start px-1 text-[13px] font-medium text-ink-2 hover:text-ink"
          onClick={() => setAll(!all)}
        >
          {all ? t("home.attention.less") : t("home.attention.more", { count: rest })}
          <ChevronDown size={14} aria-hidden className={cx("transition-transform", all && "rotate-180")} />
        </button>
      )}
    </div>
  );
}
