import { useEffect, useRef, useState, type ReactNode } from "react";
import { PostFlashRestore } from "../components/PostFlashRestore";
import {
  ArrowLeftRight,
  ArrowRight,
  AudioLines,
  Bell,
  Check,
  CircleCheck,
  CircleHelp,
  CircleOff,
  Ear,
  EyeOff,
  Gamepad2,
  Hand,
  Headphones,
  Laptop,
  MessageCircle,
  Mic,
  MonitorSmartphone,
  Rotate3d,
  RotateCcw,
  Timer,
  TouchpadOff,
  ShieldCheck,
  Smartphone,
  Sparkles,
  TriangleAlert,
  Volume1,
  Volume2,
  Waves,
  Wind,
} from "lucide-react";
import {
  asHl,
  asHr,
  asYfy,
  useSession,
  type HrSession,
  type HuilianSession,
  type YfySession,
} from "../session";
import type { HrAncMode, HrClient, HrSettings } from "../lib/hr";
import {
  PRESS_SENSITIVITY_DEFAULT,
  YFY_SETTING_ID,
  type AncMode,
  type EmpSwitchMode,
  type HeadTrackingMode,
  type YfyDevice,
  type YfySettings,
} from "../lib/yfy";
import {
  HUILIAN_DOUBLE_TAP_OPTIONS,
  getHuilianLongPressOptions,
  type HuilianClient,
  type HuilianNoiseMode,
  type HuilianSettings,
  type HuilianSpatialMode,
} from "../lib/huilian";
import { HuilianHearingCard, HuilianInfoStrip } from "../components/HuilianExtras";
import { YfyExtras } from "../components/YfyExtras";
import { ProDspControls } from "../components/ProDspControls";
import { HrExtras, HrInfoStrip } from "../components/HrExtras";
import { BluetrumControls } from "../components/BluetrumExtras";
import {
  Button,
  Card,
  RangeSlider,
  Segmented,
  Select,
  Spinner,
  Switch,
  ToggleRow,
  type SegOption,
  type SelectOption,
} from "../components/ui";
import { BudGlyph, ProductRender } from "../components/Earbuds";
import { ModelIcon } from "../components/Chipset";
import { IPhonePopup } from "../components/IPhonePopup";
import { describeSession } from "../deviceView";
import { cx } from "../util";
import { useI18n, type MessageKey } from "../i18n";

/* ------------------------------------------------------------------ */
/* Option tables                                                       */
/* ------------------------------------------------------------------ */

/**
 * What the EMP diagram shows:
 *   - "on" / "off": reported by the firmware (setting 36, or a future NVKEY read)
 *   - "builtin": setting 36 reads 0xFF on a build where multipoint is known to be
 *     always on (865.10 / S865 / ULTRA): there is no off-switch to report
 *   - "unknown": setting 36 reads 0xFF on any other firmware
 */
type EmpLinkState = "on" | "off" | "builtin" | "unknown";

const EMP_CAPTION_KEY: Record<EmpLinkState, MessageKey> = {
  on: "controls.empCaptionOn",
  off: "controls.empCaptionOff",
  builtin: "controls.empCaptionBuiltIn",
  unknown: "controls.empCaptionUnknown",
};

/**
 * 865.10-family builds (incl. S865 and ULTRA variants) keep 2–3 device multipoint
 * and iCloud Connect permanently active and answer 0xFF for setting 36.
 */
const MULTIPOINT_BUILTIN_FW = /865\.10\b|\bS865/i;

function isMultipointBuiltInFirmware(info: YfySession["info"]): boolean {
  const tags = [
    info.firmwareVersion,
    info.fotaCompany,
    info.modelNumber,
    ...(info.buildInfo ?? []),
  ]
    .filter(Boolean)
    .join(" ");
  return MULTIPOINT_BUILTIN_FW.test(tags);
}

const HL_DOUBLE_TAP: SelectOption<string>[] = HUILIAN_DOUBLE_TAP_OPTIONS.map(
  (o) => ({ value: o.code, label: o.label }),
);

/* ------------------------------------------------------------------ */
/* Shared pieces                                                       */
/* ------------------------------------------------------------------ */

function PopupCard({
  enabled,
  pending,
  onToggle,
  eyebrow,
  image,
  warning,
}: {
  enabled: boolean;
  pending?: boolean;
  onToggle: (v: boolean) => void;
  eyebrow: string;
  image: string;
  warning?: ReactNode;
}) {
  const { t } = useI18n();
  return (
    <Card
      className="min-w-0 lg:col-span-12"
      icon={Smartphone}
      eyebrow={eyebrow}
      title={t("controls.popupTitle")}
      actions={
        <Switch
          label={t("controls.popupTitle")}
          checked={enabled}
          pending={pending}
          onChange={onToggle}
        />
      }
    >
      <div className="grid items-center gap-6 md:grid-cols-[minmax(0,640px)_minmax(232px,1fr)] lg:gap-10 lg:px-2">
        <div className="grid grid-cols-1 gap-4">
          <div>
            <div className="eyebrow mb-2">{t("controls.popupNearbyLabel")}</div>
            <div
              className={cx(
                "text-[24px] leading-tight font-semibold tracking-[-0.025em]",
                enabled ? "text-ink" : "text-ink-2",
              )}
            >
              {enabled
                ? t("controls.popupOnHeadline")
                : t("controls.popupOffHeadline")}
            </div>
            <p className="mt-1.5 text-[14px] leading-relaxed text-ink-2">
              {enabled
                ? t("controls.popupOnDesc")
                : t("controls.popupOffDesc")}
            </p>
          </div>
          <div
            role="radiogroup"
            aria-label={t("controls.popupTitle")}
            className="grid grid-cols-1 gap-2.5 sm:grid-cols-2"
          >
            {(
              [
                {
                  v: true,
                  title: t("controls.popupShow"),
                  desc: t("controls.popupShowDesc"),
                  icon: Smartphone,
                },
                {
                  v: false,
                  title: t("controls.popupHide"),
                  desc: t("controls.popupHideDesc"),
                  icon: EyeOff,
                },
              ] as const
            ).map((o) => {
              const selected = enabled === o.v;
              const Icon = o.icon;
              return (
                <button
                  key={o.title}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={pending}
                  onClick={() => !selected && onToggle(o.v)}
                  className={cx(
                    "flex items-center gap-3 rounded-2xl border px-3.5 py-3 text-left transition-colors disabled:cursor-progress",
                    selected
                      ? "border-coral/55 bg-coral/[0.07] shadow-[inset_0_1px_0_rgb(255_255_255/0.04)]"
                      : "border-line bg-well hover:border-line-strong",
                  )}
                >
                  <span
                    className={cx(
                      "grid size-9 flex-none place-items-center rounded-xl transition-colors",
                      selected
                        ? "bg-coral/15 text-coral"
                        : "bg-white/[0.04] text-ink-3",
                    )}
                  >
                    {pending && !selected ? (
                      <Spinner size={16} />
                    ) : (
                      <Icon size={17} />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[14px] font-medium text-ink">
                      {o.title}
                    </span>
                    <span className="block text-[12px] text-ink-3">
                      {o.desc}
                    </span>
                  </span>
                  <span
                    className={cx(
                      "grid size-5 flex-none place-items-center rounded-full border",
                      selected
                        ? "border-coral bg-coral text-white"
                        : "border-ink-3/50",
                    )}
                  >
                    {selected && <Check size={12} strokeWidth={3} />}
                  </span>
                </button>
              );
            })}
          </div>
          <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-[12.5px] text-ink-2">
            {[
              t("controls.popupBullet1"),
              t("controls.popupBullet2"),
              t("controls.popupBullet3"),
            ].map((item) => (
              <li key={item} className="flex items-center gap-1.5">
                <CircleCheck size={14} className="flex-none text-ok" /> {item}
              </li>
            ))}
          </ul>
          {warning}
        </div>
        <IPhonePopup on={enabled} image={image} />
      </div>
    </Card>
  );
}

/**
 * Connection line in the EMP diagram: solid teal when linked, dashed and dim
 * when off, short grey dots when the firmware doesn't report the state.
 */
function EmpLink({ state }: { state: EmpLinkState }) {
  return (
    <span className="relative h-[2px] w-9 sm:w-11" aria-hidden>
      <span
        className={cx(
          "absolute inset-0 rounded-full bg-teal transition-opacity duration-300",
          state === "on" || state === "builtin" ? "opacity-100" : "opacity-0",
        )}
      />
      <span
        className={cx(
          "absolute inset-0 transition-opacity duration-300",
          state === "off" ? "opacity-100" : "opacity-0",
        )}
        style={{
          background:
            "repeating-linear-gradient(90deg, rgb(255 255 255 / 0.18) 0 4px, transparent 4px 8px)",
        }}
      />
      <span
        className={cx(
          "absolute inset-0 text-ink-3 transition-opacity duration-300",
          state === "unknown" ? "opacity-100" : "opacity-0",
        )}
        style={{
          background:
            "repeating-linear-gradient(90deg, currentColor 0 2px, transparent 2px 6px)",
        }}
      />
    </span>
  );
}

interface RemapRow<T extends string | number> {
  key: string;
  badge: string;
  title: string;
  desc: string;
  options: SelectOption<T>[];
  left: T;
  right: T;
  onLeft: (v: T) => void;
  onRight: (v: T) => void;
  pendingLeft?: boolean;
  pendingRight?: boolean;
}

function StemRemapper<T extends string | number>({
  eyebrow,
  rows,
  image,
}: {
  eyebrow: string;
  rows: RemapRow<T>[];
  image: string;
}) {
  const { t } = useI18n();
  return (
    <Card
      className="min-w-0 lg:col-span-12"
      icon={Hand}
      eyebrow={eyebrow}
      title={t("controls.stemRemapperTitle")}
    >
      <div className="grid gap-6 lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-10">
        <div className="hidden flex-col items-center justify-center gap-3 lg:flex">
          <ProductRender src={image} alt="" size={170} />
          <p className="text-center text-[12.5px] leading-relaxed text-ink-3">
            {t("controls.stemRemapperDesc")}
          </p>
        </div>
        <div className="min-w-0">
          <p className="mb-3 rounded-xl border border-line bg-well px-3 py-2 text-[12px] text-ink-3">
            {t("controls.remapCaveat")}
          </p>
          <div className="hidden grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1fr)] gap-4 border-b border-line pb-3 sm:grid">
            <div className="eyebrow">{t("controls.gesture")}</div>
            <div className="eyebrow flex items-center gap-2">
              <BudGlyph side="L" size={16} className="text-ink-2" />{" "}
              {t("controls.leftBud")}
            </div>
            <div className="eyebrow flex items-center gap-2">
              <BudGlyph side="R" size={16} className="text-ink-2" />{" "}
              {t("controls.rightBud")}
            </div>
          </div>
          <div className="divide-y divide-line">
            {rows.map((r) => (
              <div
                key={r.key}
                className="grid grid-cols-2 items-center gap-x-3 gap-y-3 py-3.5 sm:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1fr)] sm:gap-4"
              >
                <div className="col-span-2 flex items-center gap-3 sm:col-span-1">
                  <span className="grid h-8 min-w-10 flex-none place-items-center rounded-[10px] border border-line bg-well px-2 font-mono text-[12px] font-medium text-ink-2">
                    {r.badge}
                  </span>
                  <div className="min-w-0">
                    <div className="text-[14px] font-medium text-ink">
                      {r.title}
                    </div>
                    <div className="text-[12px] leading-snug text-ink-3">
                      {r.desc}
                    </div>
                  </div>
                </div>
                <label className="grid gap-1">
                  <span className="text-[11px] text-ink-3 sm:hidden">
                    {t("common.left")}
                  </span>
                  <Select
                    label={`${r.title}, ${t("controls.leftBud")}`}
                    value={r.left}
                    options={r.options}
                    pending={r.pendingLeft}
                    onChange={r.onLeft}
                  />
                </label>
                <label className="grid gap-1">
                  <span className="text-[11px] text-ink-3 sm:hidden">
                    {t("common.right")}
                  </span>
                  <Select
                    label={`${r.title}, ${t("controls.rightBud")}`}
                    value={r.right}
                    options={r.options}
                    pending={r.pendingRight}
                    onChange={r.onRight}
                  />
                </label>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------------ */
/* TigerBuilder / Airoha (YFY)                                         */
/* ------------------------------------------------------------------ */

function useYfyWriter() {
  const { act, setSettings, pending } = useSession();
  const write = async (
    key: string,
    fn: (y: YfyDevice) => Promise<YfySettings>,
  ) => {
    const next = await act(key, (s) => fn(asYfy(s).yfy));
    if (next) setSettings(next);
    return next;
  };
  return { write, pending };
}

function YfyControls({ session }: { session: YfySession }) {
  const { setTab, toast } = useSession();
  const { t } = useI18n();
  const { write, pending } = useYfyWriter();
  const [popupRejected, setPopupRejected] = useState(false);
  const [switchSetup, setSwitchSetup] = useState<
    "confirmed" | "unconfirmed" | null
  >(null);
  const [pressL, setPressL] = useState(PRESS_SENSITIVITY_DEFAULT);
  const [pressR, setPressR] = useState(PRESS_SENSITIVITY_DEFAULT);
  const pressTimers = useRef<Record<string, number>>({});
  const settings = session.settings;
  const view = describeSession(session);

  const ancOptions: SegOption<AncMode>[] = [
    { value: "off", label: t("controls.ancOff"), icon: CircleOff },
    { value: "anc", label: t("controls.ancOn"), icon: Headphones },
    { value: "transparency", label: t("controls.transparency"), icon: Ear },
    { value: "adaptive", label: t("controls.adaptive"), icon: Sparkles },
  ];
  const pressSpeedOptions: SegOption<number>[] = [
    { value: 0, label: t("controls.speedDefault") },
    { value: 1, label: t("controls.speedSlow") },
    { value: 2, label: t("controls.speedSlowest") },
  ];
  const holdOptions: SegOption<number>[] = [
    { value: 0, label: t("controls.holdDefault") },
    { value: 1, label: t("controls.holdShorter") },
    { value: 2, label: t("controls.holdShortest") },
  ];
  const windSensOptions: SegOption<number>[] = [
    { value: 0, label: t("controls.windSensLow") },
    { value: 1, label: t("controls.windSensMedium") },
    { value: 2, label: t("controls.windSensHigh") },
  ];
  const ancSceneOptions: SegOption<number>[] = session.yfy.capabilities
    ?.isAb157xAncScene
    ? [
        { value: 1, label: t("controls.ancSceneDefault") },
        { value: 2, label: t("controls.ancSceneIndoor") },
        { value: 3, label: t("controls.ancSceneOutdoor") },
      ]
    : [
        { value: 1, label: t("controls.ancSceneDeep") },
        { value: 2, label: t("controls.ancSceneBalanced") },
        { value: 3, label: t("controls.ancSceneMild") },
      ];
  const gestureAcceptOptions: SegOption<"nod" | "shake">[] = [
    { value: "nod", label: t("controls.nodAccepts") },
    { value: "shake", label: t("controls.shakeAccepts") },
  ];
  const htOptions: SegOption<HeadTrackingMode>[] = [
    { value: "off", label: t("common.off") },
    { value: "head-tracked", label: t("controls.htHeadTracked") },
    { value: "fixed", label: t("controls.htFixed") },
  ];
  const empOptions: SegOption<EmpSwitchMode>[] = [
    { value: "smart", label: t("controls.smartEmp"), hint: t("controls.smartEmpHint") },
    { value: "normal", label: t("controls.normalEmp"), hint: t("controls.normalEmpHint") },
  ];
  const yfyDoubleTap: SelectOption<number>[] = [
    { value: 0, label: t("controls.actVoiceControl") },
    { value: 1, label: t("controls.actPlayPause") },
    { value: 2, label: t("controls.actNextTrack") },
    { value: 3, label: t("controls.actPrevTrack") },
    { value: 4, label: t("common.off") },
  ];
  const yfyLongPress: SelectOption<number>[] = [
    { value: 0, label: t("controls.actVoiceControl") },
    { value: 1, label: t("controls.actAncTrans") },
    { value: 2, label: t("controls.actAncOffTrans") },
    { value: 3, label: t("controls.actOffTransAdaptive") },
    { value: 11, label: t("controls.actCycleAll4") },
  ];
  const yfyTripleTap: SelectOption<number>[] = [
    { value: 0, label: t("common.off") },
    { value: 1, label: t("controls.actAncTrans") },
    { value: 2, label: t("controls.actAncOffTrans") },
  ];
  const yfyFiveTap: SelectOption<number>[] = [
    { value: 0, label: t("common.off") },
    { value: 1, label: t("controls.actToggleGameMode") },
  ];

  useEffect(() => {
    setPopupRejected(false);
    setSwitchSetup(null);
  }, [session.id]);

  useEffect(() => {
    setPressL(settings.pressSensitivityL);
    setPressR(settings.pressSensitivityR);
  }, [settings.pressSensitivityL, settings.pressSensitivityR]);

  // Pending debounced writes; flushed (not dropped) if the tab unmounts mid-drag.
  const pressPending = useRef<Record<string, () => void>>({});
  useEffect(() => {
    const timers = pressTimers.current;
    const pendingWrites = pressPending.current;
    return () => {
      Object.values(timers).forEach((tId) => window.clearTimeout(tId));
      Object.values(pendingWrites).forEach((run) => run());
    };
  }, []);

  const unpatched = session.info.isUnpatched86510;

  const setPopup = (enabled: boolean) =>
    write("popup", async (y) => {
      const r = await y.setPopup(enabled);
      if (!r.confirmed) {
        setPopupRejected(true);
        toast({
          tone: "warning",
          title: t("controls.popupIgnoredToast"),
          body: t("controls.popupIgnoredToastBody"),
        });
      } else {
        setPopupRejected(false);
        toast({
          tone: "success",
          title: enabled
            ? t("controls.popupTurnedOn")
            : t("controls.popupTurnedOff"),
        });
      }
      return r.settings;
    });

  const bool = (key: string, id: number) => (v: boolean) =>
    void write(key, (y) => y.setSetting(id, v ? 1 : 0));
  const num = (key: string, id: number) => (v: number) =>
    void write(key, (y) => y.setSetting(id, v));

  const pressSideLabel = (side: "L" | "R") =>
    side === "L" ? t("controls.leftStem") : t("controls.rightStem");

  /** Confirms a press-sensitivity write with a brief toast (or a warning if it didn't stick). */
  const reportPress = (
    side: "L" | "R",
    requested: number,
    next: YfySettings | undefined | null,
    reset = false,
  ) => {
    if (!next) return;
    const actual = side === "L" ? next.pressSensitivityL : next.pressSensitivityR;
    if (actual !== requested) {
      toast({
        tone: "warning",
        title: t("controls.pressNotApplied", { side: pressSideLabel(side) }),
        body: t("controls.pressNotAppliedBody", { value: actual }),
      });
      return;
    }
    toast({
      tone: "success",
      title: reset
        ? t("controls.pressResetDone", { side: pressSideLabel(side), value: actual })
        : t("controls.pressSaved", { side: pressSideLabel(side), value: actual }),
    });
  };

  const schedulePress = (side: "L" | "R", v: number) => {
    if (side === "L") setPressL(v);
    else setPressR(v);
    const key = `press${side}`;
    window.clearTimeout(pressTimers.current[key]);
    const run = () => {
      delete pressPending.current[key];
      delete pressTimers.current[key];
      void write(key, (y) => y.setPressSensitivity(side, v)).then((next) =>
        reportPress(side, v, next),
      );
    };
    pressPending.current[key] = run;
    pressTimers.current[key] = window.setTimeout(run, 450);
  };

  /** Pointer-up / key-up on the slider: write right away instead of waiting for the debounce. */
  const flushPress = (side: "L" | "R") => {
    const key = `press${side}`;
    const run = pressPending.current[key];
    if (!run) return;
    window.clearTimeout(pressTimers.current[key]);
    run();
  };

  const resetPress = (side: "L" | "R") => {
    const key = `press${side}`;
    window.clearTimeout(pressTimers.current[key]);
    delete pressTimers.current[key];
    delete pressPending.current[key];
    if (side === "L") setPressL(PRESS_SENSITIVITY_DEFAULT);
    else setPressR(PRESS_SENSITIVITY_DEFAULT);
    void write(key, (y) => y.resetPressSensitivity(side)).then((next) =>
      reportPress(side, PRESS_SENSITIVITY_DEFAULT, next, true),
    );
  };

  // Setting 36 reads 0xFF on builds like 865.10: the firmware has no multipoint
  // switch to report. On 865.10 / S865 / ULTRA builds multipoint is always on;
  // anywhere else show "unknown" rather than a guessed state. A reported
  // empEnabled (setting 36 or a future NVKEY read) always wins.
  const empKnown =
    settings.empSwitchSupported && settings.empEnabled !== null;
  const empReported = settings.empEnabled !== null;
  const multipointBuiltIn =
    !empReported && isMultipointBuiltInFirmware(session.info);
  const empState: EmpLinkState = empReported
    ? settings.empEnabled
      ? "on"
      : "off"
    : multipointBuiltIn
      ? "builtin"
      : "unknown";

  // One-click setup: only offered when Smart EMP exists and something is left to write.
  const multipointOff = settings.empSwitchSupported && settings.empEnabled === false;
  const smartPending = settings.empMode !== "smart";
  const needsSwitchSetup =
    settings.empModeSupported && (smartPending || multipointOff);
  const switchSetupSteps = [
    multipointOff && t("controls.switchingStepMultipoint"),
    smartPending && t("controls.switchingStepSmartEmp"),
  ].filter(Boolean);
  const switchBusy = Boolean(
    pending.switchSetup || pending.emp || pending.empMode,
  );
  const setUpSwitching = async () => {
    const next = await write("switchSetup", (y) =>
      y.configureSmartSwitching(),
    );
    if (next) {
      setSwitchSetup(next.empEnabled === true ? "confirmed" : "unconfirmed");
    }
  };
  const showSwitchSetupResult =
    switchSetup !== null && !needsSwitchSetup && settings.empMode === "smart";

  const remapRows: RemapRow<number>[] = [
    {
      key: "dt",
      badge: "2×",
      title: t("controls.doubleTap"),
      desc: t("controls.doubleTapDesc"),
      options: yfyDoubleTap,
      left: settings.doubleTapL,
      right: settings.doubleTapR,
      onLeft: num("dtL", 4),
      onRight: num("dtR", 5),
      pendingLeft: pending.dtL,
      pendingRight: pending.dtR,
    },
    {
      key: "lp",
      badge: t("controls.badgeHold"),
      title: t("controls.pressHold"),
      desc: t("controls.pressHoldDesc"),
      options: yfyLongPress,
      left: settings.pressL,
      right: settings.pressR,
      onLeft: num("lpL", 6),
      onRight: num("lpR", 7),
      pendingLeft: pending.lpL,
      pendingRight: pending.lpR,
    },
    {
      key: "tt",
      badge: "3×",
      title: t("controls.tripleTap"),
      desc: t("controls.tripleTapDesc"),
      options: yfyTripleTap,
      left: settings.tripleTapL,
      right: settings.tripleTapR,
      onLeft: num("ttL", 12),
      onRight: num("ttR", 13),
      pendingLeft: pending.ttL,
      pendingRight: pending.ttR,
    },
    ...(settings.fiveTapSupported
      ? [
          {
            key: "ft",
            badge: "5×",
            title: t("controls.fiveTaps"),
            desc: t("controls.fiveTapsDesc"),
            options: yfyFiveTap,
            left: settings.fiveTapL,
            right: settings.fiveTapR,
            onLeft: num("ftL", 14),
            onRight: num("ftR", 15),
            pendingLeft: pending.ftL,
            pendingRight: pending.ftR,
          },
        ]
      : []),
  ];

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <PopupCard
        enabled={settings.popupEnabled}
        pending={pending.popup}
        onToggle={(v) => void setPopup(v)}
        eyebrow={t("controls.popupEyebrowYfy")}
        image={view.image}
        warning={
          (unpatched || popupRejected) && (
            <div className="notice notice-warn">
              <TriangleAlert size={17} className="mt-0.5 flex-none" />
              <div className="flex-1">
                <div className="font-medium text-[#f6d48f]">
                  {popupRejected
                    ? t("controls.popupRejectedTitle")
                    : t("controls.popupUnpatchedTitle")}
                </div>
                <div className="mt-0.5 opacity-85">
                  {t("controls.popupUnpatchedBody")}
                </div>
                <button
                  type="button"
                  onClick={() => setTab("firmware")}
                  className="mt-2.5 inline-flex items-center gap-1.5 text-[13px] font-medium text-warn hover:underline"
                >
                  {t("controls.openFirmwareUpdater")} <ArrowRight size={14} />
                </button>
              </div>
            </div>
          )
        }
      />

      {/* Noise control */}
      <Card
        className="min-w-0 lg:col-span-7"
        icon={Waves}
        eyebrow="Setting 9"
        title={t("controls.noiseControl")}
      >
        <Segmented
          tall
          label={t("controls.noiseControlMode")}
          options={ancOptions}
          value={settings.ancMode}
          pending={pending.anc}
          onChange={(m) =>
            void write("anc", async (y) => {
              const next = await y.setAncMode(m);
              if (next.ancMode !== m) {
                const label =
                  ancOptions.find((o) => o.value === m)?.label ?? m;
                toast({
                  tone: "warning",
                  title: t("controls.ancNotSwitched", { label }),
                  body: next.inEarDetection
                    ? t("controls.ancNotSwitchedInEar")
                    : t("controls.ancNotSwitchedKept"),
                });
              }
              return next;
            })
          }
        />
        <div className="mt-3 grid grid-cols-1 gap-x-8 sm:grid-cols-2">
          <div className="divide-y divide-line">
            {settings.adaptiveAncSupported && (
              <ToggleRow
                icon={Sparkles}
                title={t("controls.adaptiveAnc")}
                desc={t("controls.adaptiveAncDesc")}
                checked={settings.adaptiveAnc}
                pending={pending.adaptiveAnc}
                onChange={bool("adaptiveAnc", YFY_SETTING_ID.ADAPTIVE_ANC)}
              />
            )}
            {settings.vividTransparencySupported && (
              <ToggleRow
                icon={Ear}
                title={t("controls.vividTransparency")}
                desc={t("controls.vividTransparencyDesc")}
                checked={settings.vividTransparency}
                pending={pending.vivid}
                onChange={bool("vivid", YFY_SETTING_ID.VIVID_TRANSPARENCY)}
              />
            )}
            {!settings.adaptiveAncSupported &&
              !settings.vividTransparencySupported &&
              settings.windNoiseSupported && (
                <ToggleRow
                  icon={Wind}
                  title={t("controls.windNoise")}
                  desc={t("controls.windNoiseDesc")}
                  checked={settings.windNoiseReduction}
                  pending={pending.wind}
                  onChange={bool("wind", YFY_SETTING_ID.WIND_NOISE)}
                />
              )}
          </div>
          <div className="divide-y divide-line border-t border-line sm:border-t-0">
            {(settings.adaptiveAncSupported ||
              settings.vividTransparencySupported) &&
              settings.windNoiseSupported && (
              <ToggleRow
                icon={Wind}
                title={t("controls.windNoise")}
                desc={t("controls.windNoiseDesc")}
                checked={settings.windNoiseReduction}
                pending={pending.wind}
                onChange={bool("wind", YFY_SETTING_ID.WIND_NOISE)}
              />
            )}
            {settings.conversationAwarenessSupported && (
              <ToggleRow
                icon={MessageCircle}
                title={t("controls.conversationAwareness")}
                desc={t("controls.conversationAwarenessDesc")}
                checked={settings.conversationAwareness}
                pending={pending.conv}
                onChange={(v) =>
                  void write("conv", async (y) => {
                    const next = await y.setConversationAwareness(v);
                    if (next.conversationAwareness !== v) {
                      toast({
                        tone: "warning",
                        title: t("controls.conversationAwarenessFailed"),
                        body: t("controls.conversationAwarenessKept"),
                      });
                    }
                    return next;
                  })
                }
              />
            )}
          </div>
        </div>
        {(settings.windSensitivitySupported || !settings.adaptiveAnc) && (
          <div className="mt-4 grid gap-4 border-t border-line pt-4 sm:grid-cols-2">
            {settings.windSensitivitySupported && (
              <div>
                <div className="eyebrow mb-2.5">{t("controls.windSensitivity")}</div>
                <Segmented
                  label={t("controls.windSensitivity")}
                  options={windSensOptions}
                  value={settings.windSensitivity}
                  pending={pending.windSens}
                  disabled={!settings.windNoiseReduction}
                  onChange={(v) => void write("windSens", (y) => y.setWindSensitivity(v))}
                />
              </div>
            )}
            {!settings.adaptiveAnc && (
              <div>
                <div className="eyebrow mb-2.5">{t("controls.ancScene")}</div>
                <Segmented
                  label={t("controls.ancScene")}
                  options={ancSceneOptions}
                  value={settings.ancFilter}
                  pending={pending.ancFilter}
                  onChange={(v) =>
                    void write("ancFilter", async (y) => {
                      const next = await y.setAncFilter(v as 1 | 2 | 3);
                      if (next.ancFilter !== v) {
                        toast({
                          tone: "warning",
                          title: t("controls.ancSceneNotChanged"),
                          body: t("controls.ancSceneNotChangedBody"),
                        });
                      }
                      return next;
                    })
                  }
                />
                <p className="mt-1.5 text-[11.5px] leading-snug text-ink-3">
                  {t("controls.ancSceneHint")}
                </p>
              </div>
            )}
          </div>
        )}
      </Card>

      {/* Multipoint */}
      <Card
        className="min-w-0 lg:col-span-5"
        icon={MonitorSmartphone}
        eyebrow="EMP · settings 21 & 36"
        title={t("controls.multipoint")}
        actions={
          empKnown ? (
            <Switch
              label={t("controls.multipoint")}
              checked={settings.empEnabled === true}
              pending={pending.emp}
              disabled={Boolean(pending.switchSetup)}
              onChange={(v) => void write("emp", (y) => y.setEmpMultipoint(v))}
            />
          ) : empState === "builtin" ? (
            <span className="badge badge-ok whitespace-nowrap">
              {t("controls.empAlwaysOn")}
            </span>
          ) : empState === "on" || empState === "off" ? (
            <span
              className={cx(
                "badge whitespace-nowrap",
                empState === "on" && "badge-ok",
              )}
            >
              {empState === "on"
                ? t("controls.empOnBadge")
                : t("controls.empOffBadge")}
            </span>
          ) : (
            <span className="badge whitespace-nowrap">
              {t("common.notReported")}
            </span>
          )
        }
      >
        <p className="text-[13.5px] leading-relaxed text-ink-2">
          {t("controls.multipointDesc")}
        </p>
        <div className="mt-5 mb-2 flex items-center justify-center gap-2.5 text-ink-2">
          <span className="grid size-11 place-items-center rounded-xl border border-line bg-well">
            <Smartphone size={18} />
          </span>
          <EmpLink state={empState} />
          <ModelIcon
            glyph={view.iconSvg}
            family={view.family}
            size={52}
            logo
            label={view.modelName}
          />
          <EmpLink state={empState} />
          <span
            className={cx(
              "relative grid size-11 place-items-center rounded-xl border border-line bg-well transition-opacity",
              empState === "off" && "opacity-35",
              empState === "unknown" && "text-ink-3",
            )}
          >
            <Laptop size={18} />
            {empState === "unknown" && (
              <span
                className="absolute -top-1.5 -right-1.5 grid size-[18px] place-items-center rounded-full border border-line-strong bg-raised font-mono text-[10.5px] font-semibold text-ink-2"
                aria-hidden
              >
                ?
              </span>
            )}
          </span>
        </div>
        <div className="mb-5 text-center text-[12px] text-ink-3">
          {t(EMP_CAPTION_KEY[empState])}
        </div>
        {needsSwitchSetup && (
          <div className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2.5 rounded-xl border border-teal/25 bg-teal/[0.06] px-3.5 py-3">
            <span className="grid size-8 flex-none place-items-center rounded-[10px] bg-teal/12 text-teal">
              <ArrowLeftRight size={16} />
            </span>
            <div className="min-w-0 flex-1 basis-40">
              <div className="text-[13.5px] font-medium text-ink">
                {t("controls.switchingSetup")}
              </div>
              <div className="mt-0.5 text-[12.5px] leading-snug text-ink-3">
                {t("controls.switchingSetupDesc", {
                  steps: switchSetupSteps.join(" + "),
                })}
              </div>
            </div>
            <Button
              size="sm"
              variant="teal"
              loading={pending.switchSetup}
              disabled={switchBusy}
              onClick={() => void setUpSwitching()}
            >
              {t("controls.setUpSwitching")}
            </Button>
          </div>
        )}
        {showSwitchSetupResult && (
          <div
            role="status"
            className={cx(
              "notice mb-5 !py-2.5 !text-[13px]",
              switchSetup === "confirmed" ? "notice-ok" : "notice-info",
            )}
          >
            <Check size={15} className="mt-[3px] flex-none" />
            <span>
              {switchSetup === "confirmed"
                ? t("controls.switchingConfirmed")
                : t("controls.switchingUnconfirmed")}
            </span>
          </div>
        )}
        {!empKnown &&
          !showSwitchSetupResult &&
          (empState === "builtin" || empState === "on") && (
            <div className="notice notice-ok mb-5">
              <CircleCheck size={16} className="mt-0.5 flex-none" />
              <span>{t("controls.empBuiltInNotice")}</span>
            </div>
          )}
        {!empKnown && !showSwitchSetupResult && empState === "unknown" && (
          <div className="notice notice-info mb-5">
            <CircleHelp size={16} className="mt-0.5 flex-none" />
            <span>{t("controls.empUnknownNotice")}</span>
          </div>
        )}
        {settings.empModeSupported ? (
          <>
            <div className="eyebrow mb-2.5">{t("controls.switchingMode")}</div>
            <Segmented
              label={t("controls.switchingMode")}
              options={empOptions}
              value={settings.empMode}
              pending={pending.empMode}
              disabled={empState === "off" || Boolean(pending.switchSetup)}
              onChange={(m) => void write("empMode", (y) => y.setEmpMode(m))}
            />
            <p className="mt-2.5 text-[12.5px] leading-snug text-ink-3">
              {settings.empMode === "smart"
                ? t("controls.smartEmpHint")
                : t("controls.normalEmpHint")}
              {empState === "unknown"
                ? t("controls.empUnknownSuffix")
                : settings.empMode === "smart" && empState !== "builtin"
                  ? t("controls.empSmartSuffix")
                  : ""}
            </p>
          </>
        ) : (
          <p className="text-[12.5px] leading-snug text-ink-3">
            {t("controls.empNoMode")}
          </p>
        )}
      </Card>

      <StemRemapper
        eyebrow="FlyCC · settings 4–7 & 12–15"
        rows={remapRows}
        image={view.image}
      />

      {/* Spatial & gestures */}
      <Card
        className={
          settings.pressSensitivitySupported || settings.pressTimingSupported
            ? "min-w-0 lg:col-span-7"
            : "min-w-0 lg:col-span-12"
        }
        icon={Rotate3d}
        eyebrow="Settings 20, 30 & 34"
        title={t("controls.spatialAndFeatures")}
      >
        {settings.headTrackingSupported && (
          <>
            <div className="eyebrow mb-2.5">
              {t("controls.spatialHeadTracking")}
            </div>
            <Segmented
              label={t("controls.spatialHeadTracking")}
              options={htOptions}
              value={settings.headTracking}
              pending={pending.ht}
              onChange={(m) =>
                void write("ht", async (y) => {
                  const next = await y.setHeadTracking(m);
                  if (next.headTracking !== m) {
                    const label =
                      htOptions.find((o) => o.value === m)?.label ?? m;
                    const kept =
                      htOptions.find((o) => o.value === next.headTracking)
                        ?.label ?? next.headTracking;
                    toast({
                      tone: "warning",
                      title: t("controls.htNotSwitched", { label }),
                      body: t("controls.htNotSwitchedBody", { kept }),
                    });
                  }
                  return next;
                })
              }
            />
            <p className="mt-1.5 flex items-start gap-1.5 text-[11.5px] leading-snug text-ink-3">
              <Ear size={12} className="mt-[2px] flex-none" />
              <span>{t("controls.htBothBudsHint")}</span>
            </p>
          </>
        )}
        <div
          className={cx(
            "grid grid-cols-1 gap-x-8 sm:grid-cols-2",
            settings.headTrackingSupported && "mt-3",
          )}
        >
          <div className="divide-y divide-line">
            {settings.headGesturesSupported && (
              <ToggleRow
                icon={Hand}
                title={t("controls.headGestures")}
                desc={t("controls.headGesturesDesc")}
                checked={settings.headGestures}
                pending={pending.gestures}
                onChange={(v) =>
                  void write("gestures", (y) =>
                    y.setHeadGestures(v, settings.headGesturesRaw),
                  )
                }
              />
            )}
            {settings.gameModeSupported && (
              <ToggleRow
                icon={Gamepad2}
                title={t("controls.gameMode")}
                desc={t("controls.gameModeDesc")}
                checked={settings.gameMode}
                pending={pending.game}
                onChange={bool("game", YFY_SETTING_ID.GAME_MODE)}
              />
            )}
            {settings.inEarDetectionSupported && (
              <ToggleRow
                icon={Ear}
                title={t("controls.inEarDetection")}
                desc={t("controls.inEarDetectionDesc")}
                checked={settings.inEarDetection}
                pending={pending.inEar}
                onChange={bool("inEar", YFY_SETTING_ID.IN_EAR_DETECTION)}
              />
            )}
          </div>
          <div className="divide-y divide-line border-t border-line sm:border-t-0">
            {settings.heySiriSupported && (
              <ToggleRow
                icon={Mic}
                title={t("controls.heySiri")}
                desc={t("controls.heySiriDesc")}
                checked={settings.heySiri}
                pending={pending.siri}
                onChange={bool("siri", YFY_SETTING_ID.HEY_SIRI)}
              />
            )}
            {settings.caseChimeSupported && (
              <ToggleRow
                icon={Bell}
                title={t("controls.caseChime")}
                desc={t("controls.caseChimeDesc")}
                checked={settings.caseChime}
                pending={pending.chime}
                onChange={bool("chime", YFY_SETTING_ID.CASE_CHIME)}
              />
            )}
            {settings.leftRightAdaptSupported && (
              <ToggleRow
                icon={ArrowLeftRight}
                title={t("controls.autoSwitchLr")}
                desc={t("controls.autoSwitchLrDesc")}
                checked={settings.leftRightAdapt}
                pending={pending.lr}
                onChange={(v) =>
                  void write("lr", (y) => y.setLeftRightAdapt(v, true))
                }
              />
            )}
            {settings.touchWhileWornSupported && (
              <ToggleRow
                icon={TouchpadOff}
                title={t("controls.touchOnlyWhenWorn")}
                desc={t("controls.touchOnlyWhenWornDesc")}
                checked={settings.touchWhileWorn}
                pending={pending.touchWorn}
                onChange={(v) => void write("touchWorn", (y) => y.setTouchWhileWorn(v))}
              />
            )}
          </div>
        </div>
        {settings.headGesturesSupported && (
          <div className="mt-4 grid gap-4 border-t border-line pt-4 sm:grid-cols-2">
            <div>
              <div className="eyebrow mb-2.5">
                {t("controls.answerCallsWith")}
              </div>
              <Segmented
                label={t("controls.answerCallsWith")}
                options={gestureAcceptOptions}
                value={settings.headGestureAcceptShake ? "shake" : "nod"}
                pending={pending.gestureAccept}
                disabled={!settings.headGestures}
                onChange={(v) =>
                  void write("gestureAccept", (y) =>
                    y.setHeadGestureAccept(v === "shake", settings.headGesturesRaw),
                  )
                }
              />
              <p className="mt-1.5 text-[11.5px] leading-snug text-ink-3">
                {t("controls.otherMotionDeclines")}
              </p>
            </div>
          </div>
        )}
      </Card>

      {/* Press sensitivity */}
      {(settings.pressSensitivitySupported || settings.pressTimingSupported) && (
        <Card
          className="min-w-0 lg:col-span-5"
          icon={AudioLines}
          eyebrow="Settings 17, 18 & 19"
          title={t("controls.pressSensTiming")}
        >
          {settings.pressSensitivitySupported && (
            <>
              <p className="text-[13.5px] leading-relaxed text-ink-2">
                {t("controls.pressSensDesc")}
              </p>
              <div className="mt-5 grid gap-6">
                {(
                  [
                    ["L", t("controls.leftStem"), pressL],
                    ["R", t("controls.rightStem"), pressR],
                  ] as const
                ).map(([side, label, val]) => {
                  const busy = Boolean(pending[`press${side}`]);
                  return (
                  <div key={side}>
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-2.5 text-[13.5px] font-medium">
                        <span className="grid size-7 flex-none place-items-center rounded-lg border border-line bg-well text-ink-2">
                          <BudGlyph side={side} size={16} />
                        </span>
                        <span className="truncate">{label}</span>
                      </span>
                      <span className="flex flex-none items-center gap-2">
                        <span className="font-mono text-[13px] tabular-nums text-ink-2">
                          {busy && (
                            <span className="mr-1.5 text-[11px] text-ink-3">
                              {t("common.saving")}
                            </span>
                          )}
                          {val}%
                        </span>
                        <Button
                          size="sm"
                          variant="ghost"
                          icon={RotateCcw}
                          disabled={busy || val === PRESS_SENSITIVITY_DEFAULT}
                          title={t("controls.pressResetTitle", {
                            side: label,
                            value: PRESS_SENSITIVITY_DEFAULT,
                          })}
                          onClick={() => resetPress(side)}
                        >
                          {t("controls.pressResetBtn", {
                            value: PRESS_SENSITIVITY_DEFAULT,
                          })}
                        </Button>
                      </span>
                    </div>
                    <RangeSlider
                      label={`${label} · ${t("controls.pressSensTiming")}`}
                      min={1}
                      max={100}
                      value={val}
                      onChange={(v) => schedulePress(side, v)}
                      onCommit={() => flushPress(side)}
                    />
                    {/* 1% = firmest press, 100% = lightest press (FlyCC, verified on Pro 3 V7 TB). */}
                    <div className="mt-1 flex justify-between gap-2 text-[11px] text-ink-3">
                      <span>{t("controls.firm")} (1%)</span>
                      <span>
                        {t("controls.pressDefaultMark", {
                          value: PRESS_SENSITIVITY_DEFAULT,
                        })}
                      </span>
                      <span>{t("controls.light")} (100%)</span>
                    </div>
                  </div>
                  );
                })}
              </div>
            </>
          )}
          {settings.pressTimingSupported && (
            <div
              className={cx(
                "grid gap-4",
                settings.pressSensitivitySupported && "mt-5 border-t border-line pt-4",
              )}
            >
              <div>
                <div className="eyebrow mb-2.5 flex items-center gap-1.5">
                  <Timer size={12} /> {t("controls.pressSpeed")}
                </div>
                <Segmented
                  label={t("controls.pressSpeed")}
                  options={pressSpeedOptions}
                  value={settings.pressSpeed}
                  pending={pending.pressTiming}
                  onChange={(v) =>
                    void write("pressTiming", (y) => y.setPressTiming(v, settings.holdDuration))
                  }
                />
                <p className="mt-1.5 text-[11.5px] leading-snug text-ink-3">
                  {t("controls.pressSpeedHint")}
                </p>
              </div>
              <div>
                <div className="eyebrow mb-2.5">
                  {t("controls.pressHoldDuration")}
                </div>
                <Segmented
                  label={t("controls.pressHoldDuration")}
                  options={holdOptions}
                  value={settings.holdDuration}
                  pending={pending.pressTiming}
                  onChange={(v) =>
                    void write("pressTiming", (y) => y.setPressTiming(settings.pressSpeed, v))
                  }
                />
              </div>
            </div>
          )}
        </Card>
      )}

      <YfyExtras session={session} />
      <ProDspControls session={session} />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Huilian (StarFun)                                                   */
/* ------------------------------------------------------------------ */

function useHlWriter() {
  const { act, patchHlSettings, pending } = useSession();
  const write = async (
    key: string,
    patch: Partial<HuilianSettings>,
    fn: (hl: HuilianClient) => Promise<void>,
    success?: string,
  ) => {
    const ok = await act(
      key,
      async (s) => {
        await fn(asHl(s).hl);
        return true;
      },
      { success },
    );
    if (ok) patchHlSettings(patch);
    return ok;
  };
  return { write, pending };
}

function HuilianControls({ session }: { session: HuilianSession }) {
  const { write, pending } = useHlWriter();
  const { t } = useI18n();
  const { settings, info } = session;
  const view = describeSession(session);

  const hlNoiseOptions: SegOption<HuilianNoiseMode>[] = [
    {
      value: "wind",
      label: t("controls.wind"),
      icon: Wind,
      hint: t("controls.windHint"),
    },
    { value: "anc", label: t("controls.ancOn"), icon: Headphones },
    { value: "transparency", label: t("controls.transparency"), icon: Ear },
    { value: "adaptive", label: t("controls.adaptive"), icon: Sparkles },
  ];
  const hlSpatialOptions: SegOption<HuilianSpatialMode>[] = [
    { value: "off", label: t("common.off") },
    { value: "fixed", label: t("controls.htFixed") },
    { value: "head-tracked", label: t("controls.htHeadTracked") },
  ];

  const noiseOptions = hlNoiseOptions.filter(
    (o) => o.value !== "adaptive" || info.supportsAdaptive,
  );
  const hlLongPressOptions: SelectOption<string>[] = getHuilianLongPressOptions(
    info.supportsAdaptive,
    info.supportsSpatial,
  ).map((o) => ({ value: o.code, label: o.label }));

  const remapRows: RemapRow<string>[] = [
    {
      key: "dt",
      badge: "2×",
      title: t("controls.doubleTap"),
      desc: t("controls.doubleTapDesc"),
      options: HL_DOUBLE_TAP,
      left: settings.doubleTapLeft,
      right: settings.doubleTapRight,
      onLeft: (v) =>
        void write("hlDtL", { doubleTapLeft: v }, (hl) =>
          hl.setDoubleTap("L", v),
        ),
      onRight: (v) =>
        void write("hlDtR", { doubleTapRight: v }, (hl) =>
          hl.setDoubleTap("R", v),
        ),
      pendingLeft: pending.hlDtL,
      pendingRight: pending.hlDtR,
    },
    {
      key: "lp",
      badge: t("controls.badgeHold"),
      title: t("controls.pressHold"),
      desc: t("controls.pressHoldDesc"),
      options: hlLongPressOptions,
      left: settings.longPressLeft,
      right: settings.longPressRight,
      onLeft: (v) =>
        void write("hlLpL", { longPressLeft: v }, (hl) =>
          hl.setLongPress("L", v),
        ),
      onRight: (v) =>
        void write("hlLpR", { longPressRight: v }, (hl) =>
          hl.setLongPress("R", v),
        ),
      pendingLeft: pending.hlLpL,
      pendingRight: pending.hlLpR,
    },
  ];

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <HuilianInfoStrip />
      <PopupCard
        enabled={settings.popupEnabled}
        pending={pending.hlPopup}
        onToggle={(v) =>
          void write(
            "hlPopup",
            { popupEnabled: v },
            (hl) => hl.setPopup(v),
            v ? t("controls.popupTurnedOn") : t("controls.popupTurnedOff"),
          )
        }
        eyebrow={t("controls.popupEyebrowHl")}
        image={view.image}
      />

      {info.supportsAnc && (
        <Card
          className="min-w-0 lg:col-span-7"
          icon={Waves}
          eyebrow="StarFun · command 0x69"
          title={t("controls.noiseControl")}
        >
          <Segmented
            tall
            label={t("controls.noiseControlMode")}
            options={noiseOptions}
            value={settings.noiseMode}
            pending={pending.hlNoise}
            onChange={(m) =>
              void write("hlNoise", { noiseMode: m }, (hl) =>
                hl.setNoiseMode(m),
              )
            }
          />
          <div className="mt-3 divide-y divide-line">
            <ToggleRow
              icon={MessageCircle}
              title={t("controls.conversationAwareness")}
              desc={t("controls.conversationAwarenessHlDesc")}
              checked={settings.conversationAwareness}
              pending={pending.hlConv}
              onChange={(v) =>
                void write("hlConv", { conversationAwareness: v }, (hl) =>
                  hl.setConversationAwareness(v),
                )
              }
            />
            <ToggleRow
              icon={Volume2}
              title={t("controls.personalizedVolume")}
              desc={t("controls.personalizedVolumeDesc")}
              checked={settings.personalizedVolume}
              pending={pending.hlPvol}
              onChange={(v) =>
                void write("hlPvol", { personalizedVolume: v }, (hl) =>
                  hl.setPersonalizedVolume(v),
                )
              }
            />
            <ToggleRow
              icon={Volume1}
              title={t("controls.loudSoundReduction")}
              desc={t("controls.loudSoundReductionDesc")}
              checked={settings.loudSoundReduction}
              pending={pending.hlLoud}
              onChange={(v) =>
                void write("hlLoud", { loudSoundReduction: v }, (hl) =>
                  hl.setLoudSoundReduction(v),
                )
              }
            />
          </div>
        </Card>
      )}

      <Card
        className={cx("min-w-0", info.supportsAnc ? "lg:col-span-5" : "lg:col-span-12")}
        icon={Rotate3d}
        eyebrow="StarFun · commands 0x62–0x68"
        title={t("controls.spatialAndFeatures")}
      >
        {info.supportsSpatial && (
          <>
            <div className="eyebrow mb-2.5">{t("controls.spatialAudio")}</div>
            <Segmented
              label={t("controls.spatialAudio")}
              options={hlSpatialOptions}
              value={settings.spatialMode}
              pending={pending.hlSpatial}
              onChange={(m) =>
                void write("hlSpatial", { spatialMode: m }, (hl) =>
                  hl.setSpatialMode(m),
                )
              }
            />
          </>
        )}
        <div
          className={cx("divide-y divide-line", info.supportsSpatial && "mt-3")}
        >
          <ToggleRow
            icon={Ear}
            title={t("controls.inEarDetection")}
            desc={t("controls.inEarDetectionDesc")}
            checked={settings.inEarDetection}
            pending={pending.hlInEar}
            onChange={(v) =>
              void write("hlInEar", { inEarDetection: v }, (hl) =>
                hl.setInEar(v),
              )
            }
          />
          <ToggleRow
            icon={Mic}
            title={t("controls.voiceWake")}
            desc={t("controls.voiceWakeDesc")}
            checked={settings.voiceWake}
            pending={pending.hlVoice}
            onChange={(v) =>
              void write("hlVoice", { voiceWake: v }, (hl) =>
                hl.setVoiceWake(v),
              )
            }
          />
          <ToggleRow
            icon={Gamepad2}
            title={t("controls.gameMode")}
            desc={t("controls.gameModeDesc")}
            checked={settings.gameMode}
            pending={pending.hlGame}
            onChange={(v) =>
              void write("hlGame", { gameMode: v }, (hl) => hl.setGameMode(v))
            }
          />
        </div>
      </Card>

      <StemRemapper
        eyebrow="StarFun · commands 0x6A–0x6D"
        rows={remapRows}
        image={view.image}
      />

      <div className="notice notice-info lg:col-span-12">
        <ShieldCheck size={16} className="mt-0.5 flex-none" />
        <span>{t("controls.huilianHandshakeNote")}</span>
      </div>
      <HuilianHearingCard className="min-w-0 lg:col-span-12" />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* HR (BullSuper AT)                                                   */
/* ------------------------------------------------------------------ */

function HrControls({ session }: { session: HrSession }) {
  const { act, patchHrSettings, pending } = useSession();
  const { t } = useI18n();
  const { settings, info } = session;

  const hrAncOptions: SegOption<HrAncMode>[] = [
    { value: "off", label: t("controls.ancOff"), icon: CircleOff },
    { value: "anc", label: t("controls.ancOn"), icon: Headphones },
    { value: "transparency", label: t("controls.transparency"), icon: Ear },
    { value: "adaptive", label: t("controls.adaptive"), icon: Sparkles },
  ];

  const write = async (
    key: string,
    patch: Partial<HrSettings>,
    fn: (hr: HrClient) => Promise<void>,
  ) => {
    const ok = await act(
      key,
      async (s) => {
        await fn(asHr(s).hr);
        return true;
      },
      { errorTitle: t("controls.hrUpdateFailed") },
    );
    if (ok) patchHrSettings(patch);
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <HrInfoStrip />
      {info.supportsAnc && (
        <Card
          className="min-w-0 lg:col-span-7"
          icon={Waves}
          eyebrow="BullSuper AT · AT+CE="
          title={t("controls.noiseControl")}
        >
          <Segmented
            tall
            label={t("controls.noiseControlMode")}
            options={hrAncOptions}
            value={settings.ancMode}
            pending={pending.hrAnc}
            onChange={(m) =>
              void write("hrAnc", { ancMode: m }, (hr) => hr.setAncMode(m))
            }
          />
        </Card>
      )}

      <Card
        className={cx("min-w-0", info.supportsAnc ? "lg:col-span-5" : "lg:col-span-12")}
        icon={Headphones}
        eyebrow="BullSuper AT"
        title={t("controls.sensorsAndFeatures")}
      >
        <div className="divide-y divide-line">
          <ToggleRow
            icon={Ear}
            title={t("controls.inEarDetection")}
            desc={t("controls.inEarDetectionDesc")}
            checked={settings.inEarDetection}
            pending={pending.hrInEar}
            onChange={(v) =>
              void write("hrInEar", { inEarDetection: v }, (hr) =>
                hr.setInEarDetection(v),
              )
            }
          />
          {info.supportsConversationAwareness && (
            <ToggleRow
              icon={MessageCircle}
              title={t("controls.conversationAwareness")}
              desc={t("controls.conversationAwarenessHrDesc")}
              checked={settings.conversationAwareness}
              pending={pending.hrVad}
              onChange={(v) =>
                void write("hrVad", { conversationAwareness: v }, (hr) =>
                  hr.setConversationAwareness(v),
                )
              }
            />
          )}
          {info.supportsHeadGestures && (
            <ToggleRow
              icon={Hand}
              title={t("controls.headGestures")}
              desc={t("controls.headGesturesHrDesc")}
              checked={settings.headGestures}
              pending={pending.hrHead}
              onChange={(v) =>
                void write("hrHead", { headGestures: v }, (hr) =>
                  hr.setHeadGestures(v),
                )
              }
            />
          )}
        </div>
      </Card>

      <HrExtras />
    </div>
  );
}

export function ControlsTab() {
  const { session } = useSession();
  if (!session) return null;
  if (session.chipset === "huilian")
    return <HuilianControls session={session} />;
  if (session.chipset === "hr") return <HrControls session={session} />;
  if (session.chipset === "bluetrum") return <BluetrumControls session={session} />;
  return (
    <>
      <PostFlashRestore className="mb-6" />
      <YfyControls session={session} />
    </>
  );
}
