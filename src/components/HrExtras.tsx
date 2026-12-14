import { useEffect, useRef, useState } from "react";
import {
  AudioLines,
  Check,
  CircleOff,
  Ear,
  Gamepad2,
  Hand,
  Headphones,
  Info,
  Mic,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Waves,
} from "lucide-react";
import { asHr, useSession } from "../session";
import {
  HR_EQ_CUSTOM_ID,
  HR_EQ_PRESETS,
  HR_PRO_GESTURE_OPTIONS,
  HR_TAP_GESTURE_OPTIONS,
  decodeAncCycleMask,
  encodeAncCycleMask,
  type HrAncCycleModes,
  type HrClient,
  type HrHeadGestureAction,
  type HrSettings,
} from "../lib/hr";
import {
  Card,
  RangeSlider,
  Segmented,
  Select,
  ToggleRow,
  type SegOption,
  type SelectOption,
} from "./ui";
import { BudGlyph } from "./Earbuds";
import { cx } from "../util";
import { useI18n, type MessageKey } from "../i18n";

const EQ_OPTIONS: SelectOption<number>[] = HR_EQ_PRESETS.map((p) => ({
  value: p.id,
  label: p.label,
}));

const PRO_KEY_OPTIONS: SelectOption<number>[] = HR_PRO_GESTURE_OPTIONS.map(
  (o) => ({ value: o.value, label: o.label }),
);

const TAP_KEY_OPTIONS: SelectOption<number>[] = HR_TAP_GESTURE_OPTIONS.map(
  (o) => ({ value: o.value, label: o.label }),
);

const CYCLE_ITEMS: Array<{
  key: keyof HrAncCycleModes;
  labelKey: MessageKey;
  icon: typeof CircleOff;
}> = [
  { key: "off", labelKey: "common.off", icon: CircleOff },
  { key: "anc", labelKey: "controls.ancOn", icon: Headphones },
  { key: "transparency", labelKey: "controls.transparency", icon: Ear },
  { key: "adaptive", labelKey: "controls.adaptive", icon: Sparkles },
];

/** Read-only BullSuper hardware info pill strip (`PRO=`, `MANU=`, `HD=`, `CHGHD=`, `CHGSF=`). */
export function HrInfoStrip() {
  const { session } = useSession();
  const { t } = useI18n();
  if (session?.chipset !== "hr") return null;
  const { info } = session;
  const infoItems: Array<[string, string]> = [];
  if (info.productModel) infoItems.push([t("extras.infoProduct"), info.productModel]);
  if (info.manufacturer) infoItems.push([t("extras.infoMaker"), info.manufacturer]);
  if (info.hardwareVersion)
    infoItems.push([t("extras.infoEarbudHw"), info.hardwareVersion]);
  if (info.caseHardwareVersion)
    infoItems.push([t("extras.infoCaseHw"), info.caseHardwareVersion]);
  if (info.caseSoftwareVersion)
    infoItems.push([t("extras.infoCaseFw"), info.caseSoftwareVersion]);
  if (infoItems.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-2 text-[12px] lg:col-span-12">
      <Info size={13} className="text-ink-3" />
      {infoItems.map(([k, v]) => (
        <span
          key={k}
          className="rounded-md border border-line bg-well px-2 py-1 font-mono text-ink-2"
        >
          <span className="text-ink-3">{k}</span> {v}
        </span>
      ))}
    </div>
  );
}

/**
 * Full BullSuper (HR) controls beyond basic ANC / In-Ear / VAD / Head toggle:
 *   - ANC & Transparency strength sliders (`AT+CF=`, `AT+CG=`)
 *   - Built-in EQ presets (`AT+CH=0..5`)
 *   - Game Mode (`AT+CL=`), Voice Wake (`AT+CK=`), iOS Connect Popup (`AT+CO=`)
 *   - Head Gesture Accept/Decline mapping (`AT+YES=`, `AT+NO=`)
 *   - Stem gesture remapper + 4-mode ANC cycle mask (`AT+CI=`)
 *   - Per-bud press sensitivity (`AT+CJ=`)
 *
 * Drop `<HrExtras />` directly inside the 12-column grid in `ControlsTab.tsx` (`HrControls`).
 */
export function HrExtras() {
  const { session, act, patchHrSettings, pending, toast } = useSession();
  const { t } = useI18n();
  const isHr = session?.chipset === "hr";
  const hrSession = isHr ? session : null;
  const settings = hrSession?.settings ?? null;
  const info = hrSession?.info ?? null;

  const [ancStrength, setAncStrength] = useState(settings?.ancStrength ?? 80);
  const [transStrength, setTransStrength] = useState(
    settings?.transparencyStrength ?? 65,
  );
  const [pressL, setPressL] = useState(settings?.pressSensitivityLeft ?? 50);
  const [pressR, setPressR] = useState(settings?.pressSensitivityRight ?? 50);

  const timers = useRef<Record<string, number>>({});
  const pendingFlushes = useRef<Record<string, () => void>>({});

  useEffect(() => {
    if (!settings) return;
    setAncStrength(settings.ancStrength);
  }, [settings?.ancStrength, settings]);

  useEffect(() => {
    if (!settings) return;
    setTransStrength(settings.transparencyStrength);
  }, [settings?.transparencyStrength, settings]);

  useEffect(() => {
    if (!settings) return;
    setPressL(settings.pressSensitivityLeft);
    setPressR(settings.pressSensitivityRight);
  }, [settings?.pressSensitivityLeft, settings?.pressSensitivityRight, settings]);

  useEffect(() => {
    const t = timers.current;
    const f = pendingFlushes.current;
    return () => {
      Object.values(t).forEach((id) => window.clearTimeout(id));
      Object.values(f).forEach((run) => run());
    };
  }, []);

  if (!hrSession || !settings || !info) return null;

  const write = async (
    key: string,
    patch: Partial<HrSettings>,
    fn: (hr: HrClient) => Promise<void>,
    success?: string,
  ) => {
    const ok = await act(
      key,
      async (s) => {
        await fn(asHr(s).hr);
        return true;
      },
      { errorTitle: "HR setting update failed", success },
    );
    if (ok) patchHrSettings(patch);
    return ok;
  };

  const schedule = (key: string, run: () => void, delayMs = 350) => {
    window.clearTimeout(timers.current[key]);
    const wrapped = () => {
      delete pendingFlushes.current[key];
      run();
    };
    pendingFlushes.current[key] = wrapped;
    timers.current[key] = window.setTimeout(wrapped, delayMs);
  };

  const commitNow = (key: string) => {
    const run = pendingFlushes.current[key];
    if (!run) return;
    window.clearTimeout(timers.current[key]);
    delete timers.current[key];
    run();
  };

  const onAncStrengthChange = (v: number) => {
    setAncStrength(v);
    schedule("hrAncStr", () => {
      void write("hrAncStr", { ancStrength: v }, (hr) => hr.setAncStrength(v));
    });
  };

  const onTransStrengthChange = (v: number) => {
    setTransStrength(v);
    schedule("hrTransStr", () => {
      void write("hrTransStr", { transparencyStrength: v }, (hr) =>
        hr.setTransparencyStrength(v),
      );
    });
  };

  const onPressChange = (side: "L" | "R", v: number) => {
    const nextL = side === "L" ? v : pressL;
    const nextR = side === "R" ? v : pressR;
    if (side === "L") setPressL(v);
    else setPressR(v);
    schedule("hrPress", () => {
      void write(
        "hrPress",
        { pressSensitivityLeft: nextL, pressSensitivityRight: nextR },
        (hr) => hr.setPressSensitivity(nextL, nextR),
      );
    });
  };

  const cycleModes = decodeAncCycleMask(settings.ancCycleMask);
  const toggleCycleMode = (modeKey: keyof HrAncCycleModes) => {
    const next: HrAncCycleModes = {
      ...cycleModes,
      [modeKey]: !cycleModes[modeKey],
    };
    if (!next.off && !next.anc && !next.transparency && !next.adaptive) {
      toast({
        tone: "info",
        title: t("extras.hrKeepOneMode"),
        body: t("extras.hrKeepOneModeBody"),
      });
      return;
    }
    const nextMask = encodeAncCycleMask(next);
    void write(
      "hrKeyMask",
      { ancCycleMask: nextMask },
      (hr) => hr.setKeyMapping(settings.keyLeft, settings.keyRight, nextMask),
    );
  };

  const keyOptions = info.isTapLayout ? TAP_KEY_OPTIONS : PRO_KEY_OPTIONS;
  const eqOptions: SelectOption<number>[] =
    settings.eqPreset === HR_EQ_CUSTOM_ID
      ? [{ value: HR_EQ_CUSTOM_ID, label: "Custom (from earbuds)" }, ...EQ_OPTIONS]
      : EQ_OPTIONS;

  const showAncCycle =
    !info.isTapLayout &&
    info.supportsAnc &&
    (settings.keyLeft === 5 || settings.keyRight === 5);

  return (
    <>
      {info.supportsAnc && (
        <Card
          className="min-w-0 lg:col-span-7"
          icon={Waves}
          eyebrow="BullSuper AT · AT+CF= & AT+CG="
          title={t("extras.hrNoiseStrengthTitle")}
        >
          <p className="text-[13.5px] leading-relaxed text-ink-2">
            {t("extras.hrStrengthDesc")}
          </p>
          <div className="mt-5 grid gap-6">
            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-[13.5px] font-medium">
                  <Headphones size={15} className="text-ink-2" />
                  {t("extras.hrAncStrength")}
                  {settings.ancMode === "anc" && (
                    <span className="badge badge-ok">{t("common.active")}</span>
                  )}
                </span>
                <span className="flex items-center gap-2 font-mono text-[13px] tabular-nums text-ink-2">
                  {pending.hrAncStr && (
                    <span className="text-[11px] text-ink-3">{t("common.saving")}</span>
                  )}
                  {ancStrength}%
                </span>
              </div>
              <RangeSlider
                label={t("extras.hrAncStrength")}
                min={0}
                max={100}
                value={ancStrength}
                onChange={onAncStrengthChange}
                onCommit={() => commitNow("hrAncStr")}
              />
              <div className="mt-1 flex justify-between text-[11px] text-ink-3">
                <span>{t("extras.hrGentle")}</span>
                <span>{t("extras.hrMaximum")}</span>
              </div>
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-[13.5px] font-medium">
                  <Ear size={15} className="text-ink-2" />
                  {t("extras.hrTransLevel")}
                  {settings.ancMode === "transparency" && (
                    <span className="badge badge-ok">{t("common.active")}</span>
                  )}
                </span>
                <span className="flex items-center gap-2 font-mono text-[13px] tabular-nums text-ink-2">
                  {pending.hrTransStr && (
                    <span className="text-[11px] text-ink-3">{t("common.saving")}</span>
                  )}
                  {transStrength}%
                </span>
              </div>
              <RangeSlider
                label={t("extras.hrTransLevel")}
                min={0}
                max={100}
                value={transStrength}
                onChange={onTransStrengthChange}
                onCommit={() => commitNow("hrTransStr")}
              />
              <div className="mt-1 flex justify-between text-[11px] text-ink-3">
                <span>{t("extras.hrSubtle")}</span>
                <span>{t("extras.hrFullPassThrough")}</span>
              </div>
            </div>
          </div>
        </Card>
      )}

      <Card
        className={cx("min-w-0", info.supportsAnc ? "lg:col-span-5" : "lg:col-span-12")}
        icon={SlidersHorizontal}
        eyebrow="BullSuper AT · CH / CK / CL / CO"
        title={t("extras.hrAudioExtrasTitle")}
      >
        <div className="mb-4">
          <div className="eyebrow mb-2">{t("eq.builtInEqPreset")} · AT+CH=</div>
          <Select
            label={t("eq.builtInEqPreset")}
            value={settings.eqPreset}
            options={eqOptions}
            pending={pending.hrEq}
            onChange={(id) => {
              if (id === HR_EQ_CUSTOM_ID) return;
              void write(
                "hrEq",
                { eqPreset: id },
                (hr) => hr.setEqPreset(id),
                t("extras.hrEqSet", {
                  name: HR_EQ_PRESETS[id]?.label ?? `#${id}`,
                }),
              );
            }}
          />
        </div>

        <div className="divide-y divide-line border-t border-line">
          <ToggleRow
            icon={Gamepad2}
            title={t("controls.gameMode")}
            desc={t("controls.gameModeDesc")}
            checked={settings.gameMode}
            pending={pending.hrGame}
            onChange={(v) =>
              void write("hrGame", { gameMode: v }, (hr) => hr.setGameMode(v))
            }
          />
          <ToggleRow
            icon={Mic}
            title={t("controls.voiceWake")}
            desc={t("controls.voiceWakeDesc")}
            checked={settings.voiceWake}
            pending={pending.hrVoice}
            onChange={(v) =>
              void write("hrVoice", { voiceWake: v }, (hr) => hr.setVoiceWake(v))
            }
          />
          <ToggleRow
            icon={Smartphone}
            title={t("controls.popupTitle")}
            desc={t("controls.popupShowDesc")}
            checked={settings.popupEnabled}
            pending={pending.hrPopup}
            onChange={(v) =>
              void write(
                "hrPopup",
                { popupEnabled: v },
                (hr) => hr.setPopup(v),
                v ? t("controls.popupTurnedOn") : t("controls.popupTurnedOff"),
              )
            }
          />
        </div>

        <div className="mt-4 border-t border-line pt-4">
          <div className="eyebrow mb-2.5">
            {t("controls.answerCallsWith")} · AT+YES= & AT+NO=
          </div>
          <Segmented
            label={t("controls.answerCallsWith")}
            options={[
              { value: "nod", label: t("controls.nodAccepts") },
              { value: "shake", label: t("controls.shakeAccepts") },
            ] satisfies SegOption<HrHeadGestureAction>[]}
            value={settings.headGestureAccept}
            pending={pending.hrHeadAction}
            disabled={!settings.headGestures}
            onChange={(action) =>
              void write("hrHeadAction", { headGestureAccept: action }, (hr) =>
                hr.setHeadGestureAccept(action),
              )
            }
          />
          <p className="mt-1.5 text-[11.5px] leading-snug text-ink-3">
            {settings.headGestures
              ? t("controls.otherMotionDeclines")
              : t("extras.hrGestureOff")}
          </p>
        </div>
      </Card>

      <Card
        className="min-w-0 lg:col-span-12"
        icon={Hand}
        eyebrow="BullSuper AT · AT+CI= & AT+CJ="
        title={t("extras.hrStemPressTitle")}
      >
        <div className="grid gap-6 lg:grid-cols-2 lg:gap-10">
          {/* Stem action remapping + ANC cycle mask */}
          <div className="min-w-0">
            <div className="eyebrow mb-3">
              {info.isTapLayout
                ? t("extras.hrDoubleTapAction")
                : t("extras.hrHoldAction")}
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <label className="grid gap-1.5">
                <span className="flex items-center gap-2 text-[13px] font-medium text-ink-2">
                  <BudGlyph side="L" size={16} /> {t("extras.leftBud")}
                </span>
                <Select
                  label={t("extras.hrStemActionAria", { side: t("extras.leftBud") })}
                  value={settings.keyLeft}
                  options={keyOptions}
                  pending={pending.hrKeyL}
                  disabled={!info.isTapLayout && !info.supportsAnc}
                  onChange={(v) =>
                    void write("hrKeyL", { keyLeft: v }, (hr) =>
                      hr.setKeyMapping(v, settings.keyRight, settings.ancCycleMask),
                    )
                  }
                />
              </label>
              <label className="grid gap-1.5">
                <span className="flex items-center gap-2 text-[13px] font-medium text-ink-2">
                  <BudGlyph side="R" size={16} /> {t("extras.rightBud")}
                </span>
                <Select
                  label={t("extras.hrStemActionAria", { side: t("extras.rightBud") })}
                  value={settings.keyRight}
                  options={keyOptions}
                  pending={pending.hrKeyR}
                  disabled={!info.isTapLayout && !info.supportsAnc}
                  onChange={(v) =>
                    void write("hrKeyR", { keyRight: v }, (hr) =>
                      hr.setKeyMapping(settings.keyLeft, v, settings.ancCycleMask),
                    )
                  }
                />
              </label>
            </div>

            {showAncCycle && (
              <div className="mt-5">
                <div className="eyebrow mb-2.5">
                  {t("extras.hrCycleModes")}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {CYCLE_ITEMS.map(({ key, labelKey, icon: Icon }) => {
                    const label = t(labelKey);
                    const active = cycleModes[key];
                    return (
                      <button
                        key={key}
                        type="button"
                        role="checkbox"
                        aria-checked={active}
                        disabled={pending.hrKeyMask}
                        onClick={() => toggleCycleMode(key)}
                        className={cx(
                          "flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-[13px] font-medium transition-colors disabled:cursor-progress",
                          active
                            ? "border-coral/55 bg-coral/[0.08] text-ink"
                            : "border-line bg-well text-ink-3 hover:border-line-strong",
                        )}
                      >
                        <span className="flex min-w-0 items-center gap-1.5">
                          <Icon
                            size={14}
                            className={active ? "text-coral" : undefined}
                          />
                          <span className="truncate">{label}</span>
                        </span>
                        <span
                          className={cx(
                            "grid size-4 flex-none place-items-center rounded border",
                            active
                              ? "border-coral bg-coral text-white"
                              : "border-ink-3/40",
                          )}
                        >
                          {active && <Check size={10} strokeWidth={3} />}
                        </span>
                      </button>
                    );
                  })}
                </div>
                <p className="mt-2 text-[12px] text-ink-3">
                  {t("extras.hrCycleDesc")}
                </p>
              </div>
            )}
          </div>

          {/* Per-bud press sensitivity */}
          <div className="min-w-0 border-t border-line pt-5 lg:border-t-0 lg:border-l lg:pt-0 lg:pl-8">
            <div className="eyebrow mb-3 flex items-center gap-1.5">
              <AudioLines size={12} />{" "}
              {info.isTapLayout ? t("extras.hrTapSens") : t("extras.hrPressSens")} ·
              AT+CJ=
            </div>
            <div className="grid gap-5">
              {(
                [
                  ["L", t("controls.leftStem"), pressL],
                  ["R", t("controls.rightStem"), pressR],
                ] as const
              ).map(([side, label, val]) => (
                <div key={side}>
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-2 text-[13.5px] font-medium">
                      <span className="grid size-7 flex-none place-items-center rounded-lg border border-line bg-well text-ink-2">
                        <BudGlyph side={side} size={15} />
                      </span>
                      <span className="truncate">{label}</span>
                    </span>
                    <span className="flex flex-none items-center gap-2 font-mono text-[13px] tabular-nums text-ink-2">
                      {pending.hrPress && (
                        <span className="text-[11px] text-ink-3">{t("common.saving")}</span>
                      )}
                      {val}%
                    </span>
                  </div>
                  <RangeSlider
                    label={t("extras.hrSensAria", { side: label })}
                    min={0}
                    max={100}
                    value={val}
                    onChange={(v) => onPressChange(side, v)}
                    onCommit={() => commitNow("hrPress")}
                  />
                  <div className="mt-1 flex justify-between text-[11px] text-ink-3">
                    <span>{t("controls.firm")}</span>
                    <span>{t("controls.sensitive")}</span>
                  </div>
                </div>
              ))}
            </div>
            <p className="mt-3 text-[12px] leading-snug text-ink-3">
              {t("extras.hrSensDesc")}
            </p>
          </div>
        </div>
      </Card>
    </>
  );
}
