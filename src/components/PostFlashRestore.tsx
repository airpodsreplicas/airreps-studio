import { useEffect, useMemo, useRef, useState } from "react";
import { RotateCcw, X } from "lucide-react";
import { asYfy, useSession, type Session } from "../session";
import { restoreYfySettingsBackup } from "../lib/settingsBackup";
import {
  clearPreFlashSettings,
  hasResetSettings,
  loadPreFlashSettings,
  preFlashSettingsMatch,
  settingsResetReport,
  type PreFlashSettings,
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

/** Same-window signal: storage events only reach other tabs. */
const OFFER_CHANGED = "studio:pre-flash-settings-changed";
const announceOfferChanged = () => window.dispatchEvent(new Event(OFFER_CHANGED));

/**
 * After a firmware update, the next time the same earbuds connect: names the settings
 * the update reset and restores the backup Studio took right before it, in one click.
 * Settings the new firmware does not offer are listed and skipped. Never shown on the
 * connection that took the backup, nor in the demo, and nothing is written until the
 * user clicks.
 */
export function PostFlashRestore({ className }: { className?: string }) {
  const { session, act, pending, setSettings, patchInfo, toast, fotaLock } = useSession();
  const { t } = useI18n();
  const [offerVersion, setOfferVersion] = useState(0);
  const yfy = session?.chipset === "yfy" && session.kind !== "demo" ? session : null;
  // The connection as it is now, not as of this render: a restore must not report into
  // a session that replaced the one it ran on.
  const sessionRef = useRef<Session | null>(session);
  sessionRef.current = session;

  // Another tab (storage event) or another offer in this one can save, replace or clear
  // the backup: read it again whenever that happens.
  useEffect(() => {
    const refresh = () => setOfferVersion((v) => v + 1);
    window.addEventListener("storage", refresh);
    window.addEventListener(OFFER_CHANGED, refresh);
    return () => {
      window.removeEventListener("storage", refresh);
      window.removeEventListener(OFFER_CHANGED, refresh);
    };
  }, []);

  const saved = useMemo(
    () => (yfy ? loadPreFlashSettings() : null),
    // Read again for every new connection, after an update and when the store changes.
    [yfy?.id, fotaLock, offerVersion],
  );
  if (!yfy || fotaLock || !saved || !preFlashSettingsMatch(saved, yfy.info, yfy.id)) return null;

  const report = settingsResetReport(saved.snapshot, yfy.settings, yfy.info.bluetoothName);
  if (!hasResetSettings(report)) return null;

  const items = [
    ...(report.name ? [t("postFlashRestore.nameItem", { name: report.name })] : []),
    ...report.reset.map((g) => t(GROUP_LABEL[g])),
  ];
  const join = (list: string[]) => list.join(t("postFlashRestore.listSep"));

  const shownSessionId = yfy.id;
  /**
   * The stored backup, only if it is still the one this offer shows and still belongs to
   * the given connection (the one shown, a later one than the backup's, not the demo).
   */
  const stillOffered = (s: Session | null): PreFlashSettings | null => {
    if (!s || s.chipset !== "yfy" || s.kind === "demo" || s.id !== shownSessionId) return null;
    const current = loadPreFlashSettings();
    if (!current || current.id !== saved.id) return null;
    return preFlashSettingsMatch(current, s.info, s.id) ? current : null;
  };
  const offerChanged = () => {
    toast({ tone: "info", title: t("postFlashRestore.offerChanged") });
    announceOfferChanged();
  };

  const dismiss = () => {
    const current = stillOffered(sessionRef.current);
    if (!current) {
      offerChanged();
      return;
    }
    clearPreFlashSettings(current);
    announceOfferChanged();
  };

  const restore = async () => {
    if (!stillOffered(sessionRef.current)) {
      offerChanged();
      return;
    }
    const res = await act(
      "postFlashRestore",
      (s) => {
        // Checked again on the connection that will be written to, right before writing.
        const current = stillOffered(s);
        if (!current) throw new Error(t("postFlashRestore.offerChanged"));
        const y = asYfy(s);
        return restoreYfySettingsBackup(current.snapshot, y.yfy, y.race, y.peq, {
          restoreBluetoothName: report.name !== null,
        });
      },
      { errorTitle: t("postFlashRestore.restoreFailed") },
    );
    if (!res || sessionRef.current?.id !== shownSessionId) return;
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
    // Clears only the backup that was restored, never one saved since.
    if (res.failed.length === 0) clearPreFlashSettings(saved);
    announceOfferChanged();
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
