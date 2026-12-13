import { useRef, useState } from "react";
import {
  Archive,
  CircleCheck,
  Download,
  FileUp,
  RotateCcw,
  TriangleAlert,
  X,
} from "lucide-react";
import { asYfy, errorMessage, useSession } from "../session";
import {
  captureYfySettingsBackup,
  parseSettingsBackup,
  restoreYfySettingsBackup,
  serializeSettingsBackup,
  type RestoreBackupResult,
  type SettingsBackupSnapshot,
} from "../lib/settingsBackup";
import { Button, Card } from "./ui";
import { useI18n } from "../i18n";

function triggerJsonDownload(filename: string, content: string): void {
  const blob = new Blob([content], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const MAX_BACKUP_FILE_BYTES = 256 * 1024;

export function SettingsBackupCard() {
  const { session, act, pending, setSettings, patchInfo, toast, fotaLock } =
    useSession();
  const { t } = useI18n();
  const fileRef = useRef<HTMLInputElement | null>(null);
  const sessionIdRef = useRef<number | null>(session?.id ?? null);
  sessionIdRef.current = session?.id ?? null;
  const [loaded, setLoaded] = useState<SettingsBackupSnapshot | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [restoreName, setRestoreName] = useState(true);
  const [report, setReport] = useState<RestoreBackupResult | null>(null);

  if (!session || session.chipset !== "yfy") return null;

  const busy = Boolean(pending.backupExport || pending.backupRestore || fotaLock);

  const exportBackup = async () => {
    setReport(null);
    const snapshot = await act(
      "backupExport",
      (s) => {
        const y = asYfy(s);
        return captureYfySettingsBackup(y.yfy, y.race, y.peq, y.info);
      },
      { errorTitle: t("backup.exportFailed") },
    );
    if (!snapshot) return;
    const stamp = snapshot.createdAt.slice(0, 10);
    const tag = (snapshot.device.modelNumber ?? snapshot.device.chipFamily)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-");
    triggerJsonDownload(
      `airreps-settings-${tag}-${stamp}.json`,
      serializeSettingsBackup(snapshot),
    );
    toast({
      tone: "success",
      title: t("backup.exportSuccess"),
    });
  };

  const runRestore = async () => {
    if (!loaded || !session) return;
    const activeSessionId = session.id;
    setReport(null);
    const res = await act(
      "backupRestore",
      (s) => {
        const y = asYfy(s);
        return restoreYfySettingsBackup(loaded, y.yfy, y.race, y.peq, {
          restoreBluetoothName: restoreName,
        });
      },
      { errorTitle: t("backup.restoreFailed") },
    );
    if (!res || sessionIdRef.current !== activeSessionId) return;
    setSettings(res.settings);
    if (res.bluetoothNameRestored) {
      patchInfo({ bluetoothName: res.bluetoothNameRestored, nameMismatch: false });
    }
    setReport(res);
    toast({
      tone: res.failed.length > 0 ? "warning" : "success",
      title: t("backup.restoreSummaryToast", {
        restored: res.restored.length,
        unchanged: res.unchanged.length,
      }),
    });
  };

  const settingCount = loaded ? Object.keys(loaded.settings).length : 0;
  const dspCount = loaded?.dsp ? Object.keys(loaded.dsp).length : 0;
  const eqSlotCount = loaded?.customPeqSlots?.length ?? 0;

  return (
    <Card
      icon={Archive}
      eyebrow={t("backup.eyebrow")}
      title={t("backup.title")}
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              setReport(null);
              if (file.size > MAX_BACKUP_FILE_BYTES) {
                setLoaded(null);
                setLoadError(t("backup.fileTooLarge"));
                return;
              }
              try {
                const parsed = parseSettingsBackup(await file.text());
                setLoaded(parsed);
                setRestoreName(Boolean(parsed.device.bluetoothName));
                setLoadError(null);
              } catch (err) {
                setLoaded(null);
                setLoadError(errorMessage(err));
              }
            }}
          />
          <Button
            size="sm"
            variant="secondary"
            icon={Download}
            disabled={busy}
            loading={pending.backupExport}
            onClick={() => void exportBackup()}
          >
            {t("backup.exportBtn")}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            icon={FileUp}
            disabled={busy}
            onClick={() => fileRef.current?.click()}
          >
            {t("backup.loadBtn")}
          </Button>
        </div>
      }
    >
      <p className="text-[13px] leading-relaxed text-ink-2">
        {t("backup.desc")}
      </p>

      {loadError && (
        <div className="notice notice-bad mt-3">
          <TriangleAlert size={16} className="mt-0.5 flex-none" />
          <span>{loadError}</span>
        </div>
      )}

      {loaded && (
        <div className="well mt-4 space-y-3 px-4 py-3.5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[13.5px] font-medium">
                {loaded.device.bluetoothName ?? loaded.device.modelNumber ?? loaded.device.chipFamily.toUpperCase()}
                {loaded.device.firmwareVersion && (
                  <span className="ml-2 font-mono text-[11.5px] text-ink-3">
                    {loaded.device.firmwareVersion}
                  </span>
                )}
              </div>
              <div className="mt-1 text-[12px] text-ink-3">
                {t("backup.loadedMeta", {
                  settings: settingCount,
                  dsp: dspCount,
                  eqSlots: eqSlotCount,
                })}
              </div>
            </div>
            <button
              type="button"
              aria-label={t("common.close")}
              className="btn btn-ghost btn-sm !px-2"
              disabled={busy}
              onClick={() => {
                setLoaded(null);
                setReport(null);
              }}
            >
              <X size={14} />
            </button>
          </div>

          {loaded.device.bluetoothName && (
            <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-ink-2">
              <input
                type="checkbox"
                checked={restoreName}
                disabled={busy}
                onChange={(e) => setRestoreName(e.target.checked)}
              />
              <span>
                {t("backup.restoreNameOption", {
                  name: loaded.device.bluetoothName,
                })}
              </span>
            </label>
          )}

          <Button
            size="sm"
            variant="primary"
            icon={RotateCcw}
            disabled={busy}
            loading={pending.backupRestore}
            onClick={() => void runRestore()}
          >
            {t("backup.restoreBtn")}
          </Button>
        </div>
      )}

      {report && (
        <div
          className={`notice mt-3 ${report.failed.length > 0 ? "notice-warn" : "notice-ok"}`}
        >
          {report.failed.length > 0 ? (
            <TriangleAlert size={16} className="mt-0.5 flex-none" />
          ) : (
            <CircleCheck size={16} className="mt-0.5 flex-none" />
          )}
          <div className="min-w-0 space-y-1 text-[12.5px]">
            <div>
              {t("backup.restoreReportLine", {
                restored: report.restored.length,
                unchanged: report.unchanged.length,
                skipped: report.skipped.length,
              })}
            </div>
            {report.restored.length > 0 && (
              <div className="text-[11.5px] opacity-85">
                {report.restored.join(" · ")}
              </div>
            )}
            {report.failed.length > 0 && (
              <div className="text-[11.5px] text-bad">
                {report.failed.map((f) => `${f.item}: ${f.error}`).join(" · ")}
              </div>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}
