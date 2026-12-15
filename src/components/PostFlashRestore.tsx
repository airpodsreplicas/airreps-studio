import { useMemo, useRef, useState } from "react";
import { RotateCcw, X } from "lucide-react";
import { asYfy, useSession } from "../session";
import { restoreYfySettingsBackup } from "../lib/settingsBackup";
import {
  clearPreFlashSettings,
  hasResetSettings,
  loadPreFlashSettings,
  preFlashSettingsMatch,
  settingsResetReport,
  type ResetGroup,
} from "../lib/postFlashSettings";
import { Button } from "./ui";
import { cx } from "../util";
import { useI18n, type MessageKey } from "../i18n";

const GROUP_LABEL: Record<ResetGroup, MessageKey> = {
  heySiri: "postFlashRestore.group.heySiri",
  inEarDetection: "postFlashRestore.group.inEarDetection",
  popup: "postFlashRestore.group.popup",
  gestures: "postFlashRestore.group.gestures",
  noiseControl: "postFlashRestore.group.noiseControl",
  eq: "postFlashRestore.group.eq",
  gameMode: "postFlashRestore.group.gameMode",
  windNoise: "postFlashRestore.group.windNoise",
  pressFeel: "postFlashRestore.group.pressFeel",
  spatial: "postFlashRestore.group.spatial",
  caseChime: "postFlashRestore.group.caseChime",
  endCall: "postFlashRestore.group.endCall",
  touchWhileWorn: "postFlashRestore.group.touchWhileWorn",
  inEarSensitivity: "postFlashRestore.group.inEarSensitivity",
  leftRightAdapt: "postFlashRestore.group.leftRightAdapt",
  conversationAwareness: "postFlashRestore.group.conversationAwareness",
  headGestures: "postFlashRestore.group.headGestures",
  multipoint: "postFlashRestore.group.multipoint",
};

/**
 * After a firmware update, the next time the same earbuds connect: names the settings
 * the update reset and restores the backup Studio took right before it, in one click.
 * Settings the new firmware does not offer are listed and skipped.
 */
export function PostFlashRestore({ className }: { className?: string }) {
  const { session, act, pending, setSettings, patchInfo, toast, fotaLock } = useSession();
  const { t } = useI18n();
  const [dismissedAt, setDismissedAt] = useState<number | null>(null);
  const yfy = session?.chipset === "yfy" ? session : null;
  // The connection as it is now, not as of this render: a restore must not report into
  // a session that replaced the one it ran on.
  const sessionIdRef = useRef<number | null>(session?.id ?? null);
  sessionIdRef.current = session?.id ?? null;

  const saved = useMemo(
    () => (yfy ? loadPreFlashSettings() : null),
    // Read again for every new connection, and after a restore or dismissal.
    [yfy?.id, dismissedAt],
  );
  if (!yfy || fotaLock || !saved || !preFlashSettingsMatch(saved, yfy.info)) return null;

  const report = settingsResetReport(saved.snapshot, yfy.settings, yfy.info.bluetoothName);
  if (!hasResetSettings(report)) return null;

  const items = [
    ...(report.name ? [t("postFlashRestore.nameItem", { name: report.name })] : []),
    ...report.reset.map((g) => t(GROUP_LABEL[g])),
  ];
  const join = (list: string[]) => list.join(t("postFlashRestore.listSep"));

  const dismiss = () => {
    clearPreFlashSettings();
    setDismissedAt(Date.now());
  };

  const restore = async () => {
    const sessionId = yfy.id;
    const res = await act(
      "postFlashRestore",
      (s) => {
        const y = asYfy(s);
        return restoreYfySettingsBackup(saved.snapshot, y.yfy, y.race, y.peq, {
          restoreBluetoothName: report.name !== null,
        });
      },
      { errorTitle: t("postFlashRestore.restoreFailed") },
    );
    if (!res || sessionIdRef.current !== sessionId) return;
    setSettings(res.settings);
    if (res.bluetoothNameRestored) {
      patchInfo({ bluetoothName: res.bluetoothNameRestored, nameMismatch: false });
    }
    toast({
      tone: res.failed.length > 0 ? "warning" : "success",
      title:
        res.failed.length > 0 ? t("postFlashRestore.restorePartial") : t("postFlashRestore.restoreDone"),
      body:
        res.failed.length > 0
          ? res.failed.map((f) => `${f.item}: ${f.error}`).join(" · ")
          : undefined,
    });
    if (res.failed.length === 0) dismiss();
  };

  const busy = Boolean(pending.postFlashRestore || pending.backupRestore);

  return (
    <div className={cx("notice notice-warn", className)} role="status" data-testid="post-flash-restore">
      <RotateCcw size={16} className="mt-0.5 flex-none" />
      <div className="min-w-0 flex-1 space-y-2 text-[13px]">
        <div className="font-medium">{t("postFlashRestore.title")}</div>
        <div>{t("postFlashRestore.resetList", { items: join(items) })}</div>
        {report.heySiriTurnedOff && (
          <div className="text-[12.5px]">{t("postFlashRestore.heySiriNote")}</div>
        )}
        {report.unsupported.length > 0 && (
          <div className="text-[12px] opacity-85">
            {t("postFlashRestore.unsupported", {
              items: join(report.unsupported.map((g) => t(GROUP_LABEL[g]))),
            })}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button
            size="sm"
            variant="primary"
            icon={RotateCcw}
            disabled={busy}
            loading={pending.postFlashRestore}
            onClick={() => void restore()}
          >
            {t("postFlashRestore.restoreBtn")}
          </Button>
          <Button size="sm" variant="ghost" icon={X} disabled={busy} onClick={dismiss}>
            {t("postFlashRestore.dismissBtn")}
          </Button>
        </div>
      </div>
    </div>
  );
}
