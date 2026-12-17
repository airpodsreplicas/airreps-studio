import { useEffect, useState, type ReactNode } from "react";
import {
  BatteryWarning,
  CircleCheck,
  CircleOff,
  Ear,
  Headphones,
  Link2,
  Mic,
  Minus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Unlink,
  Waves,
} from "lucide-react";
import { asBluetrum, useSession, type BluetrumSession } from "../session";
import type {
  BluetrumAecParams,
  BluetrumAncMode,
  BluetrumDeviceInfo,
  BluetrumSettings,
} from "../lib/bluetrum";
import { Button, Card, RangeSlider, Segmented, type SegOption } from "./ui";
import { cx } from "../util";
import { useI18n, type MessageKey } from "../i18n";

/** Public RE notes for the Bluetrum protocol (shipped in the repo). */
export const BLUETRUM_DOCS_URL =
  "https://github.com/airpodsreplicas/airreps-studio/blob/main/docs/bluetrum-pro3-se.md";

/** ANC gain trims travel as signed 0.2 dB steps (-30..+30 = -6.0..+6.0 dB). */
export const BT_TRIM_MIN = -30;
export const BT_TRIM_MAX = 30;
export const BT_TRIM_DB_PER_STEP = 0.2;

export function formatTrimDb(steps: number): string {
  const db = steps * BT_TRIM_DB_PER_STEP;
  if (Math.abs(db) < 0.05) return "0.0 dB";
  return `${db > 0 ? "+" : "−"}${Math.abs(db).toFixed(1)} dB`;
}

/* ------------------------------------------------------------------ */
/* Capability pills                                                    */
/* ------------------------------------------------------------------ */

/** Short, honest capability list derived from the read-only handshake. */
export function bluetrumCapabilities(
  info: BluetrumDeviceInfo,
): Array<{ key: string; labelKey: MessageKey; on: boolean; detail?: string }> {
  return [
    {
      key: "eq",
      labelKey: "bt.capEq",
      on: true,
      detail: `${info.eqCaps.protocolVersion === 1 ? "EQ1* Q27" : "EQ0* Q23"} · ${info.eqCaps.maxBands}`,
    },
    {
      key: "drc",
      labelKey: "bt.capDrc",
      on: info.drcCaps !== null,
      detail: info.drcCaps ? `${info.drcCaps.bands}` : undefined,
    },
    { key: "anc", labelKey: "bt.capAnc", on: info.ancSupported },
    { key: "aec", labelKey: "bt.capAec", on: info.aecSupported },
    { key: "fot", labelKey: "bt.capFot", on: Boolean(info.fot?.superTws) },
  ];
}

/**
 * Right-hand column of the device hero for Bluetrum sessions. The debug SPP channel has
 * no battery opcode, so instead of empty rings this shows what the handshake did verify.
 */
export function BluetrumHeroStatus({ info }: { info: BluetrumDeviceInfo }) {
  const { t } = useI18n();
  const caps = bluetrumCapabilities(info);
  return (
    <div className="flex w-full max-w-[21rem] min-w-0 flex-col gap-3" data-bluetrum-hero>
      <div
        className={cx(
          "flex items-center gap-3 rounded-2xl border px-3.5 py-3",
          info.twsConnected
            ? "border-teal/30 bg-teal/[0.06]"
            : "border-warn/35 bg-warn/[0.07]",
        )}
      >
        <span
          className={cx(
            "grid size-9 flex-none place-items-center rounded-xl",
            info.twsConnected ? "bg-teal/15 text-teal" : "bg-warn/15 text-warn",
          )}
        >
          {info.twsConnected ? <Link2 size={17} /> : <Unlink size={17} />}
        </span>
        <div className="min-w-0">
          <div className="text-[13.5px] font-medium text-ink">
            {info.twsConnected ? t("bt.twsLinked") : t("bt.twsNotLinked")}
          </div>
          <div className="text-[11.5px] leading-snug text-ink-3">
            {info.fot ? t("bt.twsSourceFot") : t("bt.twsSourceEq")}
          </div>
        </div>
      </div>
      <ul className="grid grid-cols-2 gap-1.5">
        {caps.map((c) => (
          <li
            key={c.key}
            className={cx(
              "flex min-w-0 items-center gap-1.5 rounded-lg border border-line bg-well px-2.5 py-1.5 text-[12px]",
              c.on ? "text-ink-2" : "text-ink-3/70",
            )}
          >
            {c.on ? (
              <CircleCheck size={13} className="flex-none text-ok" />
            ) : (
              <Minus size={13} className="flex-none" />
            )}
            <span className="truncate">{t(c.labelKey)}</span>
          </li>
        ))}
      </ul>
      <p className="flex items-start gap-1.5 text-[11.5px] leading-snug text-ink-3">
        <BatteryWarning size={13} className="mt-px flex-none" />
        {t("bt.batteryNotOverSpp")}
      </p>
    </div>
  );
}

/** Read-only hardware pill strip shown above the Bluetrum controls. */
export function BluetrumInfoStrip({ info }: { info: BluetrumDeviceInfo }) {
  const items: Array<[string, string]> = [
    ["FW", info.firmwareVersion],
    ["EQ", `${info.eqCaps.protocolVersion === 1 ? "EQ1*" : "EQ0*"} · ${info.eqCaps.maxBands}-band`],
  ];
  if (info.drcCaps) items.push(["DRC", `${info.drcCaps.bands}-band`]);
  if (info.fot?.superTws) items.push(["OTA", "FOT_SUPER_TWS"]);
  return (
    <div className="flex flex-wrap items-center gap-2 text-[12px] lg:col-span-12">
      {items.map(([k, v]) => (
        <span
          key={k}
          className="rounded-md border border-bt/25 bg-bt/[0.06] px-2 py-1 font-mono text-ink-2"
        >
          <span className="text-[#c4b5fd]">{k}</span> {v}
        </span>
      ))}
    </div>
  );
}

/** Subtle "live in RAM" note used by every Bluetrum write surface. */
export function RamOnlyNote({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <p
      className={cx(
        "flex items-start gap-2 rounded-xl border border-bt/20 bg-bt/[0.05] px-3 py-2.5 text-[12px] leading-snug text-ink-2",
        className,
      )}
    >
      <ShieldCheck size={14} className="mt-px flex-none text-[#c4b5fd]" />
      <span>{children}</span>
    </p>
  );
}

/* ------------------------------------------------------------------ */
/* Controls                                                            */
/* ------------------------------------------------------------------ */

function TrimRow({
  label,
  tag,
  value,
  disabled,
  busy,
  onChange,
  onCommit,
}: {
  label: string;
  tag: string;
  value: number;
  disabled: boolean;
  busy: boolean;
  onChange: (v: number) => void;
  onCommit: (v: number) => void;
}) {
  const { t } = useI18n();
  return (
    <div className={cx("transition-opacity", disabled && !busy && "opacity-50")}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-2 text-[13.5px] font-medium">
          <span className="truncate">{label}</span>
          <span className="font-mono text-[11px] text-ink-3">{tag}</span>
        </span>
        <span className="flex flex-none items-center gap-2">
          <span className="font-mono text-[13px] tabular-nums text-ink-2">
            {busy && (
              <span className="mr-1.5 text-[11px] text-ink-3">{t("common.saving")}</span>
            )}
            {formatTrimDb(value)}
          </span>
          <Button
            size="sm"
            variant="ghost"
            icon={RotateCcw}
            disabled={disabled || value === 0}
            aria-label={t("bt.trimResetAria", { label })}
            title={t("bt.trimResetAria", { label })}
            onClick={() => {
              onChange(0);
              onCommit(0);
            }}
            className="!px-2"
          />
        </span>
      </div>
      <RangeSlider
        label={label}
        min={BT_TRIM_MIN}
        max={BT_TRIM_MAX}
        step={1}
        value={value}
        disabled={disabled}
        onChange={onChange}
        onCommit={onCommit}
      />
      <div className="mt-1 flex justify-between gap-2 font-mono text-[10.5px] text-ink-3">
        <span>−6.0 dB</span>
        <span>0</span>
        <span>+6.0 dB</span>
      </div>
    </div>
  );
}

type AecField = {
  key: keyof BluetrumAecParams;
  labelKey: MessageKey;
  descKey: MessageKey;
  min: number;
  max: number;
  /** Wide u16 values get a number box instead of a slider. */
  numeric?: boolean;
};

const AEC_FIELDS: AecField[] = [
  { key: "micAnalogGain", labelKey: "bt.aecAnalog", descKey: "bt.aecAnalogDesc", min: 0, max: 31 },
  { key: "micDigitalGain", labelKey: "bt.aecDigital", descKey: "bt.aecDigitalDesc", min: 0, max: 63 },
  { key: "micPostGain", labelKey: "bt.aecPost", descKey: "bt.aecPostDesc", min: 0, max: 15 },
  { key: "echoLevel", labelKey: "bt.aecEcho", descKey: "bt.aecEchoDesc", min: 0, max: 31 },
  { key: "farOffset", labelKey: "bt.aecFarOffset", descKey: "bt.aecFarOffsetDesc", min: 0, max: 255 },
  {
    key: "noiseThreshold",
    labelKey: "bt.aecNoise",
    descKey: "bt.aecNoiseDesc",
    min: 0,
    max: 0xffff,
    numeric: true,
  },
];

const sameAec = (a: BluetrumAecParams | null, b: BluetrumAecParams | null) =>
  Boolean(a && b) && AEC_FIELDS.every((f) => a![f.key] === b![f.key]);

function AecCard({ aec }: { aec: BluetrumAecParams }) {
  const { act, patchBluetrumSettings, pending, session } = useSession();
  const { t } = useI18n();
  const [draft, setDraft] = useState<BluetrumAecParams>(aec);
  const sessionId = session?.id ?? null;
  // A fresh read (or a new connection) replaces the draft.
  useEffect(() => {
    setDraft(aec);
  }, [aec, sessionId]);
  const dirty = !sameAec(draft, aec);
  const busy = Boolean(pending.btAecWrite || pending.btAecRead);

  const apply = async () => {
    const next = await act("btAecWrite", (s) => asBluetrum(s).bt.writeAec(draft), {
      errorTitle: t("bt.aecWriteFailed"),
      success: () => t("bt.aecApplied"),
    });
    if (next) patchBluetrumSettings({ aec: next });
  };
  const refresh = async () => {
    const next = await act("btAecRead", (s) => asBluetrum(s).bt.readAec(), {
      errorTitle: t("bt.aecReadFailed"),
    });
    if (next) patchBluetrumSettings({ aec: next });
  };

  return (
    <Card
      className="min-w-0 lg:col-span-12"
      icon={Mic}
      eyebrow="Bluetrum SPP · aec? / aec"
      title={t("bt.aecTitle")}
      actions={
        <div className="flex items-center gap-2">
          {dirty && <span className="badge badge-warn hidden sm:inline-flex">{t("bt.aecUnsaved")}</span>}
          <Button
            size="sm"
            variant="ghost"
            icon={RefreshCw}
            loading={pending.btAecRead}
            disabled={busy}
            onClick={() => void refresh()}
          >
            {t("common.refresh")}
          </Button>
        </div>
      }
    >
      <p className="text-[13.5px] leading-relaxed text-ink-2">{t("bt.aecDesc")}</p>
      <div className="mt-5 grid grid-cols-1 gap-x-8 gap-y-5 md:grid-cols-2 xl:grid-cols-3">
        {AEC_FIELDS.map((f) => {
          const v = draft[f.key];
          const changed = v !== aec[f.key];
          return (
            <div key={f.key} className="min-w-0">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="truncate text-[13.5px] font-medium">{t(f.labelKey)}</span>
                <span
                  className={cx(
                    "font-mono text-[13px] tabular-nums",
                    changed ? "text-[#c4b5fd]" : "text-ink-2",
                  )}
                >
                  {v}
                  <span className="text-ink-3"> / {f.max}</span>
                </span>
              </div>
              {f.numeric ? (
                <input
                  type="number"
                  inputMode="numeric"
                  className="input !h-9 font-mono !text-[13px]"
                  aria-label={t(f.labelKey)}
                  min={f.min}
                  max={f.max}
                  value={v}
                  disabled={busy}
                  onChange={(e) => {
                    const n = Number(e.target.value);
                    if (!Number.isFinite(n)) return;
                    setDraft((d) => ({
                      ...d,
                      [f.key]: Math.max(f.min, Math.min(f.max, Math.round(n))),
                    }));
                  }}
                />
              ) : (
                <RangeSlider
                  label={t(f.labelKey)}
                  min={f.min}
                  max={f.max}
                  value={v}
                  disabled={busy}
                  onChange={(n) => setDraft((d) => ({ ...d, [f.key]: n }))}
                />
              )}
              <p className="mt-1.5 text-[11.5px] leading-snug text-ink-3">{t(f.descKey)}</p>
            </div>
          );
        })}
      </div>
      <div className="mt-6 flex flex-col gap-3 border-t border-line pt-4 sm:flex-row sm:items-center sm:justify-between">
        <RamOnlyNote className="sm:max-w-[34rem]">{t("bt.aecRamNote")}</RamOnlyNote>
        <div className="flex flex-none gap-2">
          <Button variant="ghost" icon={RotateCcw} disabled={!dirty || busy} onClick={() => setDraft(aec)}>
            {t("bt.aecRevert")}
          </Button>
          <Button
            variant="primary"
            icon={Mic}
            loading={pending.btAecWrite}
            disabled={!dirty || busy}
            onClick={() => void apply()}
          >
            {t("bt.aecApply")}
          </Button>
        </div>
      </div>
    </Card>
  );
}

export function BluetrumControls({ session }: { session: BluetrumSession }) {
  const { act, patchBluetrumSettings, pending } = useSession();
  const { t } = useI18n();
  const { settings, info } = session;
  const [ff, setFf] = useState(settings.ancFfTrimSteps);
  const [fb, setFb] = useState(settings.ancFbTrimSteps);
  useEffect(() => {
    setFf(settings.ancFfTrimSteps);
    setFb(settings.ancFbTrimSteps);
  }, [settings.ancFfTrimSteps, settings.ancFbTrimSteps, session.id]);

  const modes: SegOption<BluetrumAncMode>[] = [
    { value: "off", label: t("controls.ancOff"), icon: CircleOff },
    { value: "anc", label: t("controls.ancOn"), icon: Headphones },
    { value: "transparency", label: t("controls.transparency"), icon: Ear },
  ];

  const sendAnc = async (key: string, patch: Partial<BluetrumSettings>) => {
    const next = { ...settings, ...patch };
    const ok = await act(
      key,
      async (s) => {
        await asBluetrum(s).bt.setAnc({
          mode: next.ancMode,
          channel: 3,
          ffTrimSteps: next.ancFfTrimSteps,
          fbTrimSteps: next.ancFbTrimSteps,
        });
        return true;
      },
      { errorTitle: t("bt.ancFailed") },
    );
    if (ok) patchBluetrumSettings(patch);
    else {
      // Roll the sliders back to the last confirmed values.
      setFf(settings.ancFfTrimSteps);
      setFb(settings.ancFbTrimSteps);
    }
  };

  const trimsOff = settings.ancMode === "off";
  const trimBusy = Boolean(pending.btTrim || pending.btAnc);

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <BluetrumInfoStrip info={info} />

      {info.ancSupported ? (
        <>
          <Card
            className="min-w-0 lg:col-span-7"
            icon={Waves}
            eyebrow="Bluetrum SPP · ANC (RAM)"
            title={t("controls.noiseControl")}
          >
            <Segmented
              tall
              label={t("controls.noiseControlMode")}
              options={modes}
              value={settings.ancMode}
              pending={pending.btAnc}
              disabled={pending.btTrim}
              onChange={(m) => void sendAnc("btAnc", { ancMode: m })}
            />
            <p className="mt-3 text-[12px] leading-snug text-ink-3">{t("bt.ancNoReadback")}</p>
            <RamOnlyNote className="mt-4">{t("bt.ancRamNote")}</RamOnlyNote>
          </Card>

          <Card
            className="min-w-0 lg:col-span-5"
            icon={SlidersHorizontal}
            eyebrow={t("bt.trimEyebrow")}
            title={t("bt.trimTitle")}
          >
            <div className="grid gap-6">
              <TrimRow
                label={t("bt.trimFf")}
                tag="adjust0"
                value={ff}
                disabled={trimsOff || trimBusy}
                busy={Boolean(pending.btTrim) && ff !== settings.ancFfTrimSteps}
                onChange={setFf}
                onCommit={(v) =>
                  v !== settings.ancFfTrimSteps && void sendAnc("btTrim", { ancFfTrimSteps: v })
                }
              />
              <TrimRow
                label={t("bt.trimFb")}
                tag="adjust1"
                value={fb}
                disabled={trimsOff || trimBusy}
                busy={Boolean(pending.btTrim) && fb !== settings.ancFbTrimSteps}
                onChange={setFb}
                onCommit={(v) =>
                  v !== settings.ancFbTrimSteps && void sendAnc("btTrim", { ancFbTrimSteps: v })
                }
              />
            </div>
            <p className="mt-4 text-[12px] leading-snug text-ink-3">
              {trimsOff ? t("bt.trimNeedsMode") : t("bt.trimDesc")}
            </p>
          </Card>
        </>
      ) : (
        <div className="notice notice-info lg:col-span-12">
          <Waves size={16} className="mt-0.5 flex-none" />
          <span>{t("bt.ancUnsupported")}</span>
        </div>
      )}

      {info.aecSupported && settings.aec ? (
        <AecCard aec={settings.aec} />
      ) : (
        <div className="notice notice-info lg:col-span-12">
          <Mic size={16} className="mt-0.5 flex-none" />
          <span>{t("bt.aecUnsupported")}</span>
        </div>
      )}

      <div className="notice notice-info lg:col-span-12">
        <ShieldCheck size={16} className="mt-0.5 flex-none" />
        <span>{t("bt.controlsHandshakeNote")}</span>
      </div>
    </div>
  );
}
