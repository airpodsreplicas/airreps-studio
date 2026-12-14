/**
 * What to expect after a successful flash, shown in the success state of each flash card.
 *
 * Every line states something the app already knows about that vendor family: how the
 * device restarts, which values an update is known to reset, and where the one-click
 * restore for them lives. Nothing here is a guess about a particular build.
 */
import { ListChecks } from "lucide-react";
import { useI18n, type MessageKey } from "../i18n";
import { cx } from "../util";

export type PostFlashFamily = "yfy" | "hr" | "huilian";

export interface PostFlashContext {
  family: PostFlashFamily;
  /** Single-unit or dual-cup headset: there is no charging case to reset it with. */
  headset?: boolean;
  /** ROFS-only chime pack: the reported version stays the same after a successful flash. */
  chimePackOnly?: boolean;
}

/** The checklist lines for a flash that just succeeded, in the order they are shown. */
export function postFlashSteps(ctx: PostFlashContext): MessageKey[] {
  switch (ctx.family) {
    case "yfy":
      return [
        ctx.headset ? "postFlash.yfyReconnectHeadset" : "postFlash.yfyReconnect",
        // A chime pack leaves the version as it was, so it is confirmed by ear instead.
        ctx.chimePackOnly ? "postFlash.yfyChimePack" : "postFlash.yfyCheckVersion",
        ...(ctx.headset ? [] : (["postFlash.yfyCase"] as const)),
        "postFlash.yfyIdentity",
        "postFlash.yfySettings",
        "postFlash.repair",
      ];
    case "hr":
      return ["postFlash.hrReconnect", "postFlash.hrRestore", "postFlash.repair"];
    case "huilian":
      return [
        "postFlash.huilianCase",
        "postFlash.huilianReconnect",
        "postFlash.repair",
      ];
  }
}

export function PostFlashChecklist({
  className,
  ...ctx
}: PostFlashContext & { className?: string }) {
  const { t } = useI18n();
  // Names of the places a line points at, so they always match the real labels.
  const params: Partial<Record<MessageKey, Record<string, string>>> = {
    "postFlash.yfyIdentity": {
      tab: t("tabs.identity"),
      restore: t("common.restore"),
    },
    "postFlash.yfySettings": {
      backup: t("backup.title"),
      tab: t("tabs.controls"),
    },
    "postFlash.hrRestore": {
      restore: t("common.restore"),
      banner: t("hrFota.backupSavedTitle"),
    },
  };
  return (
    <div className={cx("notice notice-info", className)} data-post-flash={ctx.family}>
      <ListChecks size={16} className="mt-0.5 flex-none" />
      <div className="min-w-0">
        <div className="font-medium text-ink">{t("postFlash.title")}</div>
        <ol className="mt-1.5 list-decimal space-y-1.5 pl-4 text-[12.5px] leading-snug">
          {postFlashSteps(ctx).map((key) => (
            <li key={key}>{t(key, params[key])}</li>
          ))}
        </ol>
      </div>
    </div>
  );
}
