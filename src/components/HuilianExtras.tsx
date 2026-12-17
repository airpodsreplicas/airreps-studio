import { useEffect, useRef, useState } from "react";
import {
  BatteryCharging,
  Ear,
  HardDriveDownload,
  HeartPulse,
  Info,
  MessageCircle,
  RefreshCw,
  SlidersHorizontal,
  TriangleAlert,
  Volume2,
} from "lucide-react";
import { useSession } from "../session";
import {
  HUILIAN_EQ_CUSTOM_ID,
  HUILIAN_EQ_PRESET_NAMES,
  HUILIAN_HEARING_TUNES,
  hearingGains,
  hearingSliders,
  huilianFlashSaveState,
  huilianProductTypeName,
  type HuilianCustomEqBand,
  type HuilianCustomEqCapabilities,
  type HuilianCustomEqConfig,
  type HuilianEqPresets,
  type HuilianExtraInfo,
  type HuilianHearing,
} from "../lib/huilian";
import { createDefaultBands } from "../lib/peq";
import { cx, readStore } from "../util";
import { useI18n } from "../i18n";
import {
  Button,
  Card,
  RangeSlider,
  Segmented,
  Select,
  Spinner,
  Switch,
  ToggleRow,
} from "./ui";

const EQ_STORE_KEY = "airreps.eq.v1";

/** Load something from the connected Huilian once per connection. */
function useHlRead<T>(
  key: string,
  fn: (hl: import("../lib/huilian").HuilianClient) => Promise<T>,
) {
  const { session, act } = useSession();
  const hl = session?.chipset === "huilian" ? session.hl : null;
  const [value, setValue] = useState<T | null | undefined>(undefined);
  useEffect(() => {
    if (!hl) return;
    let live = true;
    setValue(undefined);
    void act(
      key,
      async (s) => (s.chipset === "huilian" ? fn(s.hl) : null),
      { quiet: true },
    ).then((v) => live && setValue(v ?? null));
    return () => {
      live = false;
    };
    // fn is stable per call site
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hl, key]);
  return [value, setValue] as const;
}

function tuneName(t: number[]): string {
  for (const [name, curve] of Object.entries(HUILIAN_HEARING_TUNES)) {
    if (curve.every((v, i) => Math.abs(v - (t[i] ?? 0)) < 0.01)) return name;
  }
  return "Custom";
}

function splitTuneKey(name: string): {
  family: "Balanced" | "Volume" | "Brightness";
  strength: "Soft" | "Mid" | "Strong";
  isCustom: boolean;
} {
  const parts = name.split(" · ");
  if (
    parts.length === 2 &&
    (parts[0] === "Balanced" || parts[0] === "Volume" || parts[0] === "Brightness") &&
    (parts[1] === "Soft" || parts[1] === "Mid" || parts[1] === "Strong")
  ) {
    return { family: parts[0], strength: parts[1], isCustom: false };
  }
  return { family: "Balanced", strength: "Mid", isCustom: true };
}

function readStoredEqBands(): HuilianCustomEqBand[] {
  const raw = readStore(EQ_STORE_KEY);
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as { bands?: HuilianCustomEqBand[] };
      if (Array.isArray(parsed.bands) && parsed.bands.length > 0) {
        return parsed.bands;
      }
    } catch {
      // fall back to flat default bands
    }
  }
  return createDefaultBands();
}

/**
 * Keeps live unsolicited Huilian `0xC0` events (stem ANC/Spatial switches,
 * battery/charging updates, setting changes) synchronized with the active session.
 */
export function HuilianLiveEventBridge() {
  const { session, patchHlInfo, patchHlSettings } = useSession();
  const hl = session?.chipset === "huilian" ? session.hl : null;

  useEffect(() => {
    if (!hl) return;
    return hl.onEvent((ev) => {
      if (ev.type === "battery") {
        patchHlInfo({
          batteryLeft: ev.batteryLeft,
          batteryRight: ev.batteryRight,
          batteryCase: ev.batteryCase,
          leftConnected: ev.leftConnected,
          rightConnected: ev.rightConnected,
          leftCharging: ev.leftCharging,
          rightCharging: ev.rightCharging,
          caseCharging: ev.caseCharging,
        });
      } else if (ev.type === "noiseMode") {
        patchHlSettings({ noiseMode: ev.mode });
      } else if (ev.type === "spatialMode") {
        patchHlSettings({ spatialMode: ev.mode });
      } else if (ev.type === "settings") {
        patchHlSettings(ev.patch);
      }
    });
  }, [hl, patchHlInfo, patchHlSettings]);

  return null;
}

/** StarFun Hearing Assistance / Custom Transparency (`C0 16`, `C0 72`, `C0 82`, `C0 0A`). */
export function HuilianHearingCard({ className }: { className?: string }) {
  const { session, act, patchHlSettings, pending } = useSession();
  const { t } = useI18n();
  const hl = session?.chipset === "huilian" ? session.hl : null;
  const noiseMode =
    session?.chipset === "huilian" ? session.settings.noiseMode : null;
  const [hearing, setHearing] = useHlRead("hlHearingRead", (c) => c.readHearing());
  const [bothIn, setBothIn] = useHlRead("hlInEarRead", (c) => c.readBothInEar());
  const [splitEars, setSplitEars] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  // Stay synced with live C0 0A in-ear pushes
  useEffect(() => {
    if (!hl) return;
    return hl.onEvent((ev) => {
      if (ev.type === "inEarStatus") setBothIn(ev.bothInEar);
    });
  }, [hl, setBothIn]);

  if (hearing === null) return null; // not supported by this firmware

  const push = (next: HuilianHearing, debounce = 0) => {
    setHearing(next);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      void act(
        "hlHearing",
        async (s) => {
          if (s.chipset !== "huilian") throw new Error(t("extras.hlNeedsConnection"));
          await s.hl.writeHearing(next);
          return true;
        },
        { errorTitle: t("extras.hearingNotSaved") },
      );
    }, debounce);
  };

  const recheckInEar = () =>
    void act(
      "hlInEarCheck",
      async (s) => {
        if (s.chipset !== "huilian") return null;
        return s.hl.readBothInEar();
      },
      { quiet: true },
    ).then((v) => v !== undefined && setBothIn(v));

  const switchToTransparency = () =>
    void act(
      "hlNoise",
      async (s) => {
        if (s.chipset !== "huilian") throw new Error(t("extras.hlNeedsConnection"));
        await s.hl.setNoiseMode("transparency");
        return true;
      },
      { success: t("extras.hearingSwitchedTrans") },
    ).then((ok) => ok && patchHlSettings({ noiseMode: "transparency" }));

  const h = hearing;
  const sliders = h ? hearingSliders(h) : { amplify: 0, balance: 0 };
  const setGains = (amplify: number, balance: number) =>
    h && push({ ...h, ...hearingGains(amplify, balance) }, 350);

  const activeTune = h ? splitTuneKey(tuneName(h.aTune)) : null;

  return (
    <Card
      className={className}
      icon={HeartPulse}
      eyebrow="StarFun · commands 0x16, 0x72, 0x82"
      title={t("extras.hearingTitle")}
      actions={
        h && (
          <div className="flex items-center gap-2 text-[12px] text-ink-3">
            <span>{t("extras.hearingSplitLr")}</span>
            <Switch
              label={t("extras.hearingSplitLr")}
              checked={splitEars}
              disabled={!h.enable}
              onChange={setSplitEars}
            />
          </div>
        )
      }
    >
      {h === undefined ? (
        <div className="flex items-center gap-2 text-[13px] text-ink-3">
          <Spinner size={14} /> {t("extras.hearingReading")}
        </div>
      ) : (
        <>
          <p className="text-[13.5px] leading-relaxed text-ink-2">
            {t("extras.hearingDesc")}
          </p>
          {bothIn === false && (
            <div className="notice notice-warn mt-3 flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
              <span className="flex items-center gap-2">
                <Ear size={14} /> {t("extras.hearingPutBothIn")}
              </span>
              <Button
                size="sm"
                variant="ghost"
                icon={RefreshCw}
                loading={pending.hlInEarCheck}
                onClick={recheckInEar}
              >
                {t("common.recheck")}
              </Button>
            </div>
          )}
          {h.enable && noiseMode && noiseMode !== "transparency" && (
            <div className="notice notice-info mt-3 flex flex-wrap items-center justify-between gap-2 text-[12.5px]">
              <span>
                Currently in <span className="font-medium text-ink">{noiseMode}</span> mode.
              </span>
              <Button
                size="sm"
                variant="teal"
                loading={pending.hlNoise}
                onClick={switchToTransparency}
              >
                {t("extras.hearingSwitchTrans")}
              </Button>
            </div>
          )}
          <div className="mt-2 divide-y divide-line">
            <ToggleRow
              icon={HeartPulse}
              title={t("extras.hearingCustomTrans")}
              desc={t("extras.hearingCustomTransDesc")}
              checked={h.enable}
              pending={pending.hlHearing}
              onChange={(v) => push({ ...h, enable: v })}
            />
            {!splitEars && (
              <ToggleRow
                icon={MessageCircle}
                title={t("extras.hearingConvBoost")}
                desc={t("extras.hearingConvBoostDesc")}
                checked={h.aConvBoost}
                disabled={!h.enable}
                onChange={(v) => push({ ...h, aConvBoost: v, bConvBoost: v })}
              />
            )}
          </div>
          <div
            className={cx(
              "mt-4 grid gap-x-10 gap-y-5 sm:grid-cols-2",
              !h.enable && "opacity-50",
            )}
          >
            {/* StarFun 3x3 Tuning Matrix: Family (Balanced / Vocal Range / Brightness) x Strength (Soft / Mid / Strong) */}
            <div className="grid gap-3 sm:col-span-2 sm:grid-cols-2">
              <div>
                <div className="eyebrow mb-2 flex items-center justify-between">
                  <span>{t("extras.hearingTuningProfile")}</span>
                  {activeTune?.isCustom && (
                    <span className="badge text-[10px]">Custom</span>
                  )}
                </div>
                <Segmented
                  label={t("extras.hearingTuningProfile")}
                  options={[
                    { value: "Balanced" as const, label: t("extras.hearingBalanced") },
                    { value: "Volume" as const, label: t("extras.hearingVocalRange") },
                    { value: "Brightness" as const, label: t("extras.hearingBrightness") },
                  ]}
                  value={activeTune?.family ?? "Balanced"}
                  disabled={!h.enable}
                  onChange={(fam) => {
                    const key = `${fam} · ${activeTune?.strength ?? "Mid"}`;
                    const curve = HUILIAN_HEARING_TUNES[key];
                    if (curve) push({ ...h, aTune: [...curve], bTune: [...curve] });
                  }}
                />
              </div>
              <div>
                <div className="eyebrow mb-2">{t("extras.hearingStrength")}</div>
                <Segmented
                  label={t("extras.hearingStrength")}
                  options={[
                    { value: "Soft" as const, label: t("extras.hearingSoft") },
                    { value: "Mid" as const, label: t("extras.hearingMid") },
                    { value: "Strong" as const, label: t("extras.hearingStrong") },
                  ]}
                  value={activeTune?.strength ?? "Mid"}
                  disabled={!h.enable}
                  onChange={(str) => {
                    const key = `${activeTune?.family ?? "Balanced"} · ${str}`;
                    const curve = HUILIAN_HEARING_TUNES[key];
                    if (curve) push({ ...h, aTune: [...curve], bTune: [...curve] });
                  }}
                />
              </div>
            </div>

            {!splitEars ? (
              (
                [
                  [t("extras.hearingAmplification"), t("extras.hearingSofter"), t("extras.hearingLouder"), -1, 1, sliders.amplify, (v: number) => setGains(v, sliders.balance)],
                  [t("extras.hearingBalance"), t("common.left"), t("common.right"), -1, 1, sliders.balance, (v: number) => setGains(sliders.amplify, v)],
                  [t("extras.hearingTone"), t("extras.hearingDarker"), t("extras.hearingBrighter"), -1, 1, h.aTone, (v: number) => push({ ...h, aTone: v, bTone: v }, 350)],
                  [t("extras.hearingAmbientNr"), t("common.off"), t("extras.hearingMax"), 0, 1, h.aAmbientNr, (v: number) => push({ ...h, aAmbientNr: v, bAmbientNr: v }, 350)],
                ] as const
              ).map(([label, lo, hi, min, max, val, on]) => (
                <div key={label}>
                  <div className="mb-1.5 flex justify-between text-[13px]">
                    <span className="font-medium">{label}</span>
                    <span className="font-mono tabular-nums text-ink-3">{val.toFixed(2)}</span>
                  </div>
                  <RangeSlider
                    label={label}
                    min={min}
                    max={max}
                    step={0.05}
                    value={val}
                    disabled={!h.enable}
                    onChange={on}
                  />
                  <div className="mt-1 flex justify-between text-[11px] text-ink-3">
                    <span>{lo}</span>
                    <span>{hi}</span>
                  </div>
                </div>
              ))
            ) : (
              <>
                {(
                  [
                    {
                      key: "a",
                      title: t("extras.hearingEarA"),
                      gain: h.aGain,
                      tone: h.aTone,
                      nr: h.aAmbientNr,
                      conv: h.aConvBoost,
                      onGain: (v: number) => push({ ...h, aGain: v }, 350),
                      onTone: (v: number) => push({ ...h, aTone: v }, 350),
                      onNr: (v: number) => push({ ...h, aAmbientNr: v }, 350),
                      onConv: (v: boolean) => push({ ...h, aConvBoost: v }),
                    },
                    {
                      key: "b",
                      title: t("extras.hearingEarB"),
                      gain: h.bGain,
                      tone: h.bTone,
                      nr: h.bAmbientNr,
                      conv: h.bConvBoost,
                      onGain: (v: number) => push({ ...h, bGain: v }, 350),
                      onTone: (v: number) => push({ ...h, bTone: v }, 350),
                      onNr: (v: number) => push({ ...h, bAmbientNr: v }, 350),
                      onConv: (v: boolean) => push({ ...h, bConvBoost: v }),
                    },
                  ] as const
                ).map((ear) => (
                  <div
                    key={ear.key}
                    className="grid gap-4 rounded-2xl border border-line bg-well p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="eyebrow min-w-0">{ear.title}</span>
                      <label className="flex items-center gap-2 text-[12px] text-ink-2">
                        {t("extras.hearingVoiceBoost")}
                        <Switch
                          label={t("extras.hearingVoiceBoostAria", { ear: ear.title })}
                          checked={ear.conv}
                          disabled={!h.enable}
                          onChange={ear.onConv}
                        />
                      </label>
                    </div>
                    {(
                      [
                        ["Gain", "Softer", "Louder", -1, 1, ear.gain, ear.onGain],
                        ["Tone", "Darker", "Brighter", -1, 1, ear.tone, ear.onTone],
                        ["Ambient NR", "Off", "Max", 0, 1, ear.nr, ear.onNr],
                      ] as const
                    ).map(([label, lo, hi, min, max, val, on]) => (
                      <div key={label}>
                        <div className="mb-1 flex justify-between text-[12.5px]">
                          <span className="font-medium">{label}</span>
                          <span className="font-mono tabular-nums text-ink-3">
                            {val.toFixed(2)}
                          </span>
                        </div>
                        <RangeSlider
                          label={`${ear.title} ${label}`}
                          min={min}
                          max={max}
                          step={0.05}
                          value={val}
                          disabled={!h.enable}
                          onChange={on}
                        />
                        <div className="mt-0.5 flex justify-between text-[10.5px] text-ink-3">
                          <span>{lo}</span>
                          <span>{hi}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                ))}
              </>
            )}
          </div>
        </>
      )}
    </Card>
  );
}

/**
 * Shown in the flash panel when its capability read (`C0 92`) got no answer. Save to Flash
 * needs that list, so this offers the read again instead of a reconnect.
 */
export function HuilianEqCapsRetry({
  loading,
  onRetry,
}: {
  loading?: boolean;
  onRetry: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="notice notice-warn mt-3 flex-wrap items-center" role="status">
      <TriangleAlert size={15} className="flex-none" />
      <span className="min-w-0 flex-1 basis-48 text-[12.5px] leading-snug">
        {t("eq.hlCustomCapsLost")}
      </span>
      <Button
        size="sm"
        variant="secondary"
        icon={RefreshCw}
        loading={loading}
        onClick={onRetry}
      >
        {t("eq.hlCustomRecheck")}
      </Button>
    </div>
  );
}

/**
 * StarFun Custom EQ Pre-Gain (`C0 A3` param `0xDD`) & Flash Storage (`C0 92`/`C0 93`/`C0 94`/`C0 A4`).
 * Lets Huilian users adjust pre-gain and persist their 10-band curve permanently to earbud flash.
 *
 * Rendered only where the Equalizer tab's own capability read found a custom EQ (see
 * `HuilianEqPresetPicker`), so the panel stays up when its reads fail and offers them again.
 */
export function HuilianCustomEqFlashPanel({
  onSelectCustom,
  bands: curve,
}: {
  onSelectCustom?: () => void;
  /** The curve to save, as sent to the earbuds (e.g. with the Personal Tuning layer). Defaults to the stored EQ. */
  bands?: HuilianCustomEqBand[];
}) {
  const { act, pending, toast } = useSession();
  const { t } = useI18n();
  const [caps, setCaps] = useHlRead<HuilianCustomEqCapabilities | null>(
    "hlEqCaps",
    (hl) => hl.readCustomEqCapabilities(),
  );
  const saveState = huilianFlashSaveState(caps);
  const [stored, setStored] = useHlRead<
    (HuilianCustomEqConfig & { rawLength: number }) | null
  >("hlEqStored", (hl) => hl.readCustomEq());
  const [preGain, setPreGain] = useState(0);
  const preGainTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(preGainTimer.current), []);

  useEffect(() => {
    if (stored) setPreGain(Math.round(stored.preGain * 2) / 2);
  }, [stored]);

  const recheckCaps = () =>
    void act(
      "hlEqCaps",
      async (s) => {
        if (s.chipset !== "huilian") throw new Error(t("extras.hlNeedsConnection"));
        return s.hl.readCustomEqCapabilities();
      },
      { quiet: true },
    ).then((res) => setCaps(res ?? null));

  const pushPreGain = (db: number) => {
    setPreGain(db);
    window.clearTimeout(preGainTimer.current);
    preGainTimer.current = window.setTimeout(() => {
      void act(
        "hlEqPreGain",
        async (s) => {
          if (s.chipset !== "huilian") throw new Error(t("extras.hlNeedsConnection"));
          await s.hl.setCustomEqPreGain(db);
          return true;
        },
        { errorTitle: t("hlEq.preGainFailed"), quiet: true },
      );
    }, 280);
  };

  const refreshFlash = () =>
    void act(
      "hlEqReadFlash",
      async (s) => {
        if (s.chipset !== "huilian") throw new Error(t("extras.hlNeedsConnection"));
        return s.hl.readCustomEq();
      },
      { errorTitle: t("hlEq.readSavedFailed") },
    ).then((res) => {
      if (res !== undefined) {
        setStored(res);
        if (res) {
          toast({
            tone: "info",
            title: t("hlEq.readCurveToast", { n: res.bands.length }),
            body: t("hlEq.readCurveBody", {
              gain: `${res.preGain >= 0 ? "+" : ""}${res.preGain.toFixed(1)}`,
              bytes: res.rawLength,
            }),
          });
        }
      }
    });

  const saveToFlash = () =>
    void act(
      "hlEqSaveFlash",
      async (s) => {
        if (s.chipset !== "huilian") throw new Error(t("extras.hlNeedsConnection"));
        const bands = curve ?? readStoredEqBands();
        const res = await s.hl.saveCustomEq(
          { preGain, bands },
          { paramTypes: caps?.paramTypes },
        );
        await s.hl.selectEqPreset(HUILIAN_EQ_CUSTOM_ID);
        const readBack = await s.hl.readCustomEq();
        return { ...res, readBack };
      },
      {
        errorTitle: t("hlEq.saveFlashFailed"),
        success: (r) =>
          t("hlEq.saveFlashDone", { bytes: r.bytesWritten, packets: r.packets }),
      },
    ).then((res) => {
      if (!res) return;
      if (res.readBack) setStored(res.readBack);
      onSelectCustom?.();
    });

  return (
    <div className="mt-4 grid gap-4">
      {caps?.supportsPreGain && (
        <div>
          <div className="mb-1.5 flex items-center justify-between text-[13px]">
            <span className="flex items-center gap-1.5 font-medium">
              <Volume2 size={14} className="text-ink-3" /> {t("hlEq.preGainTitle")}
            </span>
            <span className="font-mono tabular-nums text-ink-2">
              {preGain >= 0 ? `+${preGain.toFixed(1)}` : preGain.toFixed(1)} dB
            </span>
          </div>
          <RangeSlider
            label={t("hlEq.preGainAria")}
            min={-12}
            max={12}
            step={0.5}
            value={preGain}
            onChange={pushPreGain}
          />
          <div className="mt-1 flex justify-between text-[11px] text-ink-3">
            <span>−12 dB</span>
            <span>0 dB</span>
            <span>+12 dB</span>
          </div>
        </div>
      )}

      <div className="rounded-xl border border-line bg-well p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="eyebrow flex items-center gap-1.5">
              <SlidersHorizontal size={12} /> {t("hlEq.flashEyebrow")}
            </div>
            <div className="mt-1 text-[12.5px] text-ink-2">
              {stored === undefined ? (
                <span className="inline-flex items-center gap-1.5 text-ink-3">
                  <Spinner size={12} /> {t("hlEq.checkingSaved")}
                </span>
              ) : stored ? (
                <span>
                  {t("hlEq.savedInFlash")}{" "}
                  <span className="font-mono">
                    {t("hlEq.bands", { n: stored.bands.length })}
                  </span>
                  {" · "}
                  {t("hlEq.preGainWord")}{" "}
                  <span className="font-mono">
                    {stored.preGain >= 0 ? "+" : ""}
                    {stored.preGain.toFixed(1)} dB
                  </span>
                  {" · "}
                  <span className="font-mono text-ink-3">{stored.rawLength} B</span>
                </span>
              ) : (
                <span className="text-ink-3">{t("hlEq.noCurve")}</span>
              )}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="ghost"
              icon={RefreshCw}
              loading={pending.hlEqReadFlash}
              onClick={refreshFlash}
            >
              {t("common.read")}
            </Button>
            <Button
              size="sm"
              variant="teal"
              icon={HardDriveDownload}
              loading={pending.hlEqSaveFlash}
              // Needs the capability list: without it the save would send every parameter type.
              disabled={saveState !== "ready"}
              onClick={saveToFlash}
            >
              {t("hlEq.saveToFlash")}
            </Button>
          </div>
        </div>
        {saveState === "retry" && (
          <HuilianEqCapsRetry loading={pending.hlEqCaps} onRetry={recheckCaps} />
        )}
        <p className="mt-2 text-[11.5px] leading-snug text-ink-3">
          {t("hlEq.flashHelp")}
        </p>
      </div>
    </div>
  );
}

/**
 * StarFun built-in EQ list (C090) + Custom EQ pre-gain & flash persistence (C092–C0A4).
 * `allowCustom` is false on models without a custom EQ: the "Custom" entry and the flash
 * panel are then left out so nothing offers a curve the earbuds cannot take.
 */
export function HuilianEqPresetPicker({
  allowCustom = true,
  bands,
}: {
  allowCustom?: boolean;
  /** Curve for "Save to Flash"; defaults to the stored EQ. */
  bands?: HuilianCustomEqBand[];
}) {
  const { act, pending } = useSession();
  const { t } = useI18n();
  const [presets, setPresets] = useHlRead<HuilianEqPresets | null>(
    "hlEqList",
    (hl) => hl.readEqPresets(),
  );
  if (!presets) return null;
  const ids = allowCustom
    ? presets.ids
    : presets.ids.filter(
        (id) => id !== HUILIAN_EQ_CUSTOM_ID || id === presets.current,
      );
  return (
    <div>
      <div className="eyebrow mb-2.5">{t("hlEq.presetEyebrow")}</div>
      <Select
        label={t("hlEq.presetLabel")}
        value={presets.current}
        pending={pending.hlEqPreset}
        options={ids.map((id) => ({
          value: id,
          label: HUILIAN_EQ_PRESET_NAMES[id] ?? t("hlEq.presetFallback", { id }),
        }))}
        onChange={(id) =>
          void act(
            "hlEqPreset",
            async (s) => {
              if (s.chipset !== "huilian") throw new Error(t("extras.hlNeedsConnection"));
              await s.hl.selectEqPreset(id);
              return true;
            },
            { errorTitle: t("hlEq.presetSwitchFailed") },
          ).then((ok) => ok && setPresets({ ...presets, current: id }))
        }
      />
      {allowCustom && (
        <>
          <p className="mt-2 text-[12px] text-ink-3">
            {presets.current === HUILIAN_EQ_CUSTOM_ID
              ? t("hlEq.customActive")
              : t("hlEq.pickCustom")}
          </p>
          <HuilianCustomEqFlashPanel
            bands={bands}
            onSelectCustom={() =>
              setPresets((p) =>
                p ? { ...p, current: HUILIAN_EQ_CUSTOM_ID } : p,
              )
            }
          />
        </>
      )}
      <div className="divider my-5" />
    </div>
  );
}

/**
 * Extra read-only facts StarFun shows in its device/more page, plus live unsolicited
 * event synchronization (`C0 09` battery/charging, `C0 58` spatial, `C0 59` ANC).
 */
export function HuilianInfoStrip() {
  const { session, setTab } = useSession();
  const { t } = useI18n();
  const [x] = useHlRead<HuilianExtraInfo>("hlExtraInfo", (hl) => hl.readExtraInfo());
  const info = session?.chipset === "huilian" ? session.info : null;

  const items: Array<{ key: string; val: string; tone?: "warn" | "ok"; onClick?: () => void }> = [];
  if (info?.productType) {
    items.push({ key: t("extras.infoForm"), val: huilianProductTypeName(info.productType) });
  }
  if (x?.deviceId) items.push({ key: t("extras.infoDeviceId"), val: x.deviceId });
  if (x?.product) items.push({ key: t("extras.infoProduct"), val: x.product });
  if (x?.productionDate) items.push({ key: t("extras.infoMade"), val: x.productionDate });
  if (x && x.otaSupported !== null) {
    items.push({
      key: t("extras.infoFwUpdates"),
      val: x.otaSupported ? t("common.supported") : t("common.notSupported"),
    });
  }

  const chargingSides: string[] = [];
  if (info?.leftCharging) chargingSides.push("L");
  if (info?.rightCharging) chargingSides.push("R");
  if (info?.caseCharging) chargingSides.push(t("common.case"));

  if (x?.inOtaMode) {
    items.push({
      key: t("extras.infoRecovery"),
      val: t("extras.infoRecoveryVal"),
      tone: "warn",
      onClick: () => setTab("firmware"),
    });
  }
  if (x?.versionMismatch) {
    items.push({
      key: t("extras.infoWarning"),
      val: t("extras.infoVersionMismatch"),
      tone: "warn",
    });
  }
  if (x?.singleBudOnly) {
    items.push({
      key: t("extras.infoWarning"),
      val: t("extras.infoSingleBud"),
      tone: "warn",
    });
  }

  return (
    <>
      <HuilianLiveEventBridge />
      {(items.length > 0 || chargingSides.length > 0) && (
        <div className="flex flex-wrap items-center gap-2 text-[12px] lg:col-span-12">
          <Info size={13} className="text-ink-3" />
          {items.map((item) =>
            item.onClick ? (
              <button
                key={`${item.key}-${item.val}`}
                type="button"
                onClick={item.onClick}
                className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-amber-300 hover:bg-amber-500/20"
              >
                <TriangleAlert size={12} />
                <span className="font-medium">{item.key}:</span> {item.val}
              </button>
            ) : (
              <span
                key={`${item.key}-${item.val}`}
                className={
                  item.tone === "warn"
                    ? "inline-flex items-center gap-1.5 rounded-md border border-amber-500/40 px-2 py-1 text-amber-300"
                    : "rounded-md border border-line bg-well px-2 py-1 font-mono text-ink-2"
                }
              >
                {item.tone === "warn" && <TriangleAlert size={12} />}
                <span className="text-ink-3">{item.key}</span> {item.val}
              </span>
            ),
          )}
          {chargingSides.length > 0 && (
            <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2 py-1 font-mono text-emerald-300">
              <BatteryCharging size={12} />{" "}
              {t("extras.infoCharging", { sides: chargingSides.join(" / ") })}
            </span>
          )}
        </div>
      )}
    </>
  );
}
