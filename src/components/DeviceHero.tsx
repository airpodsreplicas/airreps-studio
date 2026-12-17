import { useEffect, useRef, useState } from "react";
import {
  BadgeCheck,
  BatteryLow,
  BellRing,
  ChevronDown,
  History,
  Link2,
  Power,
  RefreshCw,
  Share2,
  Unlink,
} from "lucide-react";
import type { BatterySnapshot } from "../lib/battery";
import { asYfy, useSession, type Session } from "../session";
import { describeSession, type DeviceView } from "../deviceView";
import { stableDeviceKey } from "../lib/deviceKey";
import type { BatteryPoint } from "../lib/batteryHistory";
import {
  BatteryHistoryPanel,
  DrainSummary,
  useBatteryHistory,
  useDrainEstimate,
} from "./BatteryHistory";
import { SetupGuideReopenLink } from "./SetupGuide";
import { Button } from "./ui";
import {
  BatteryRing,
  LOW_BATTERY_PERCENT,
  ProductRender,
  formatBatteryAge,
} from "./Earbuds";
import { CHIP_THEME, ChipBadge, ChipLogo } from "./Chipset";
import { BluetrumHeroStatus } from "./BluetrumExtras";
import { cx } from "../util";
import { ReportThisButton } from "../report/ReportDialog";
import { useI18n, type MessageKey } from "../i18n";
import { PHONE_QUERY, useMediaQuery } from "../useMediaQuery";

const FIND_ME_MS = 8000;
/** Left/right gap (points) worth pointing out, only while both buds are discharging. */
const LR_GAP_POINTS = 15;
/** Battery readings arrive passively (no polling); past this age they may be out of date. */
const BATTERY_STALE_MS = 15 * 60_000;
const BATTERY_FRESH_MS = 2 * 60_000;

type BatterySource = BatterySnapshot["batterySource"];

const SOURCE_LABEL_KEY: Record<BatterySource, MessageKey> = {
  check: "hero.sourceCheck",
  event: "hero.sourceEvent",
  race: "hero.sourceRace",
  unavailable: "hero.sourceUnavailable",
};

const SOURCE_HINT: Record<BatterySource, string> = {
  check: "Read with the YFY device check (left, right, case and charging).",
  event: "Sent by the earbuds when a level or charging state changed.",
  race: "Read per role. This path doesn’t say which bud is left or right, or whether anything is charging.",
  unavailable: "The earbuds didn’t answer a battery check.",
};

/** The battery reading the hero shows, in history form (null when there is none). */
function historyReading(
  session: Session,
  view: DeviceView,
): Omit<BatteryPoint, "t"> | null {
  if (session.chipset === "bluetrum") return null;
  const b = view.battery;
  if (b.left === null && b.right === null && b.case === null) return null;
  const ch =
    session.chipset === "huilian"
      ? {
          left: session.info.leftCharging ?? null,
          right: session.info.rightCharging ?? null,
          case: session.info.caseCharging ?? null,
        }
      : session.info.batteryCharging;
  return {
    l: b.left, r: b.right, c: b.case,
    chL: ch.left, chR: ch.right, chC: ch.case,
  };
}

/** Re-render on a slow clock so "4 min ago" stays honest. UI only, no device traffic. */
function useNow(intervalMs: number, enabled: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    setNow(Date.now());
    const t = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(t);
  }, [intervalMs, enabled]);
  return now;
}

export function DeviceHero() {
  const {
    session,
    disconnect,
    act,
    pending,
    setModelsOpen,
    refreshBattery,
    patchHrInfo,
    setQcOpen,
    fotaLock,
  } = useSession();
  const { t } = useI18n();
  // Phones: a smaller render beside the name instead of a big one stacked above it.
  const phone = useMediaQuery(PHONE_QUERY);
  const [chiming, setChiming] = useState(false);
  const stopTimer = useRef<number | null>(null);
  const sessionId = session?.id ?? null;
  const sessionIdRef = useRef<number | null>(sessionId);
  sessionIdRef.current = sessionId;
  const [nonYfyUpdatedAt, setNonYfyUpdatedAt] = useState<number>(0);

  const batteryStamp =
    session?.chipset === "yfy"
      ? session.info.batteryUpdatedAt
      : nonYfyUpdatedAt;
  const now = useNow(30_000, batteryStamp > 0);

  // Battery history: record what the app already received, per device. No extra reads.
  // Persisted only under an address/serial key; otherwise kept for this session only.
  const heroView = session ? describeSession(session) : null;
  const stableKey = session ? stableDeviceKey(session) : null;
  const histKey =
    session && heroView && session.chipset !== "bluetrum"
      ? (stableKey ?? `session-${session.id}`)
      : null;
  const [history, clearHistory] = useBatteryHistory(
    histKey,
    session && heroView ? historyReading(session, heroView) : null,
    session?.chipset === "yfy" ? session.info.batteryUpdatedAt : 0,
    stableKey !== null,
  );
  const drain = useDrainEstimate(history);
  const [historyOpen, setHistoryOpen] = useState(false);

  useEffect(() => {
    setChiming(false);
    setNonYfyUpdatedAt(
      session && session.chipset !== "yfy" ? session.connectedAt : 0,
    );
    if (stopTimer.current !== null) {
      window.clearTimeout(stopTimer.current);
      stopTimer.current = null;
    }
    return () => {
      if (stopTimer.current !== null) {
        window.clearTimeout(stopTimer.current);
        stopTimer.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  if (!session || !heroView) return null;
  const view = heroView;
  const theme = CHIP_THEME[view.family];
  const findMe =
    session.chipset === "yfy" && view.model?.capabilities.findMe !== false;
  const unpatched = session.chipset === "yfy" && session.info.isUnpatched86510;

  const stopChime = async (expectedSessionId = sessionId) => {
    if (stopTimer.current !== null) window.clearTimeout(stopTimer.current);
    stopTimer.current = null;
    if (sessionIdRef.current !== expectedSessionId) {
      setChiming(false);
      return;
    }
    const ok = await act(
      "findme",
      async (s) => {
        await asYfy(s).yfy.triggerFindMe(false);
        return true;
      },
      { errorTitle: "Couldn’t stop chime" },
    );
    if (ok || sessionIdRef.current !== expectedSessionId) {
      setChiming(false);
    }
  };

  const toggleChime = async () => {
    if (chiming) {
      await stopChime(sessionId);
      return;
    }
    const activeId = sessionId;
    const ok = await act(
      "findme",
      async (s) => {
        await asYfy(s).yfy.triggerFindMe(true);
        return true;
      },
      { errorTitle: "Find My Buds failed" },
    );
    if (ok && sessionIdRef.current === activeId) {
      setChiming(true);
      stopTimer.current = window.setTimeout(
        () => void stopChime(activeId),
        FIND_ME_MS,
      );
    }
  };

  const handleRefreshBattery = async () => {
    const activeId = sessionId;
    if (session.chipset === "hr") {
      const res = await act(
        "battery",
        (s) => {
          if (s.chipset !== "hr")
            throw new Error("Device changed during refresh.");
          return s.hr.refreshBattery();
        },
        { errorTitle: "Battery read failed" },
      );
      if (res && sessionIdRef.current === activeId) {
        patchHrInfo({
          batteryLeft: res.left,
          batteryRight: res.right,
          batteryCase: res.case,
          batteryCharging: res.charging,
          leftConnected: res.left !== null,
          rightConnected: res.right !== null,
        });
        setNonYfyUpdatedAt(Date.now());
      }
      return;
    }
    await refreshBattery();
    if (sessionIdRef.current === activeId && session.chipset !== "yfy") {
      setNonYfyUpdatedAt(Date.now());
    }
  };

  const b = view.battery;
  const yfyInfo = session.chipset === "yfy" ? session.info : null;
  // Bluetrum's debug SPP channel has no battery opcode: no rings, no charging state.
  const bluetrum = session.chipset === "bluetrum" ? session : null;
  const charging =
    session.chipset === "yfy"
      ? session.info.batteryCharging
      : session.chipset === "hr"
        ? session.info.batteryCharging
        : session.chipset === "huilian"
          ? {
              left: session.info.leftCharging ?? null,
              right: session.info.rightCharging ?? null,
              case: session.info.caseCharging ?? null,
            }
          : { left: null, right: null, case: null };
  const rings: Array<{
    label: string;
    value: number | null;
    kind: "L" | "R" | "case" | "max";
    charging: boolean | null;
  }> = view.singleUnit
    ? [
        {
          label: t("common.headphones"),
          value: b.right ?? b.left ?? b.primary,
          kind: "max",
          charging:
            b.right !== null
              ? charging.right
              : b.left !== null
                ? charging.left
                : null,
        },
      ]
    : b.hasLR
    ? [
        { label: t("common.left"), value: b.left, kind: "L", charging: charging.left },
        { label: t("common.right"), value: b.right, kind: "R", charging: charging.right },
        { label: t("common.case"), value: b.case, kind: "case", charging: charging.case },
      ]
    : [
        // Role readings can't say which side is which, so charging stays unknown.
        { label: t("common.primary"), value: b.primary, kind: "L", charging: null },
        { label: t("common.partner"), value: b.partner, kind: "R", charging: null },
        ...(b.case !== null
          ? [
              {
                label: t("common.case"),
                value: b.case,
                kind: "case" as const,
                charging: charging.case,
              },
            ]
          : []),
      ];

  // Freshness: YFY reports passive + check timestamps; Huilian & HR track connect/refresh time.
  const hasAnyBattery =
    b.left !== null ||
    b.right !== null ||
    b.case !== null ||
    b.primary !== null ||
    b.partner !== null;
  const updatedAt = yfyInfo
    ? yfyInfo.batteryUpdatedAt
    : hasAnyBattery
      ? nonYfyUpdatedAt
      : 0;
  const source: BatterySource | null = yfyInfo
    ? updatedAt > 0
      ? yfyInfo.batterySource
      : "unavailable"
    : hasAnyBattery
      ? "check"
      : "unavailable";
  const age = updatedAt > 0 ? Math.max(0, now - updatedAt) : null;
  const stale = age !== null && age >= BATTERY_STALE_MS;
  const fresh = age !== null && age < BATTERY_FRESH_MS;

  // Quiet, inline notes only. Unknown values never count as low or uneven.
  const low = rings.filter(
    (r) =>
      r.value !== null && r.value <= LOW_BATTERY_PERCENT && r.charging !== true,
  );
  const gap =
    !view.singleUnit &&
    b.hasLR &&
    b.left !== null &&
    b.right !== null &&
    charging.left === false &&
    charging.right === false
      ? Math.abs(b.left - b.right)
      : 0;
  const showGap = gap >= LR_GAP_POINTS;
  const showBatteryMeta =
    source !== null || Boolean(pending.battery) || low.length > 0 || showGap;

  const sourceHint =
    source === null
      ? ""
      : source === "check" && session.chipset === "hr"
        ? "Read via BullSuper AT+CC (left, right, case and charging)."
        : source === "check" && session.chipset === "huilian"
          ? "Read via StarFun command 0x09 (left, right and case)."
          : SOURCE_HINT[source];

  return (
    <section className="card rise isolate overflow-hidden">
      {/* Chipset accent: yellow hairline + glow for TigerBuilder, blue for Huilian */}
      <div
        className="pointer-events-none absolute inset-x-0 top-0 h-[2px]"
        style={{
          background: `linear-gradient(90deg, rgb(${theme.rgb} / 0), rgb(${theme.rgb} / 0.9) 30%, rgb(${theme.rgb} / 0.9) 70%, rgb(${theme.rgb} / 0))`,
        }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -top-24 left-10 -z-10 size-72 rounded-full opacity-[0.16] blur-3xl"
        style={{ background: theme.color }}
      />
      <div className="grid gap-6 px-5 py-6 sm:px-8 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center lg:gap-10">
        {/* Render + identity */}
        <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-3.5 sm:gap-x-7 sm:gap-y-0">
          <div className="relative flex-none sm:row-span-3 sm:self-center">
            <ProductRender
              src={view.image}
              alt={view.modelName}
              size={phone ? 92 : 148}
            />
            <ChipLogo
              family={view.family}
              src={view.chipIcon}
              size={phone ? 26 : 34}
              className={cx(
                "absolute ring-[3px] ring-surface",
                phone ? "right-0 bottom-1.5" : "right-1 bottom-3",
              )}
            />
          </div>
          <div className="min-w-0 sm:self-end">
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              {view.isDemo ? (
                <span className="badge badge-warn">{t("hero.demoSimulated")}</span>
              ) : (
                <>
                  <span className="badge badge-ok">
                    <span className="dot dot-live" /> {t("header.connected")}
                  </span>
                  <span className="badge">{t("hero.bluetoothSpp")}</span>
                </>
              )}
              <ChipBadge
                family={view.family}
                icon={view.chipIcon}
                label={
                  session.chipset === "huilian"
                    ? t("chipset.hlFull")
                    : session.chipset === "hr"
                      ? t("chipset.hrFull")
                      : session.chipset === "bluetrum"
                        ? t("chipset.btFull")
                        : t("chipset.tbFull")
                }
              />
              {unpatched && (
                <span className="badge badge-warn">{t("hero.unpatched86510")}</span>
              )}
            </div>
            <h1 className="mt-2 text-[23px] leading-tight font-semibold tracking-[-0.03em] text-balance sm:mt-3 sm:text-[30px]">
              {view.unrecognizedModelCode === null
                ? view.modelName
                : view.chipset === "hr"
                  ? view.unrecognizedModelCode
                    ? t("hero.hrUnknownModel", { code: view.unrecognizedModelCode })
                    : t("hero.hrUnknownModelNoCode")
                  : view.unrecognizedModelCode
                    ? t("hero.huilianUnknownModel", { code: view.unrecognizedModelCode })
                    : t("hero.huilianUnknownModelNoCode")}
            </h1>
          </div>
          {view.unrecognizedModelCode !== null && (
            <div
              className="notice notice-info col-span-2 block text-[12.5px] leading-snug sm:col-span-1 sm:col-start-2 sm:mt-3"
              data-unrecognized-model
            >
              <p>
                {t(
                  view.chipset === "hr"
                    ? "hero.hrUnknownNote"
                    : "hero.huilianUnknownNote",
                )}
              </p>
              <ReportThisButton
                variant="link"
                className="mt-1.5"
                source={view.chipset === "hr" ? "hr-unknown-model" : "huilian-unknown-model"}
                category="connect"
                message={
                  view.chipset === "hr"
                    ? `Unrecognised HR board profile: "${view.unrecognizedModelCode}"`
                    : `Unrecognised Huilian product mode: "${view.unrecognizedModelCode}"`
                }
              />
            </div>
          )}
          <div className="scroll-row col-span-2 flex gap-1.5 sm:flex-wrap sm:col-span-1 sm:col-start-2 sm:mt-3 sm:self-start">
            <span className="chip">
              <b>{t("hero.fw")}</b>
              {view.firmware ?? t("common.unknown")}
            </span>
            <button
              type="button"
              className="chip hover:border-line-strong"
              onClick={() => setModelsOpen(true)}
              title={t("hero.showCompat")}
            >
              <ChipLogo
                family={view.family}
                src={view.chipIcon}
                size={14}
                className="-ml-0.5"
              />
              <b>{t("hero.chip")}</b>
              {view.chipLabel}
            </button>
            {view.sdk && (
              <span className="chip">
                <b>{t("hero.sdk")}</b>
                {view.sdk}
              </span>
            )}
            {view.modelNumber && session.chipset === "yfy" && (
              <span className="chip">
                <b>{t("hero.model")}</b>
                {view.modelNumber}
              </span>
            )}
            {view.buildDate && (
              <span className="chip">
                <b>{t("hero.built")}</b>
                {view.buildDate}
              </span>
            )}
            {view.mac && (
              <span className="chip">
                <b>{t("hero.mac")}</b>
                {view.mac}
              </span>
            )}
          </div>
        </div>

        {/* Battery (Bluetrum: verified link + capability status instead) */}
        {bluetrum ? (
          <div className="flex min-w-0 justify-center lg:pr-2">
            <BluetrumHeroStatus info={bluetrum.info} />
          </div>
        ) : (
        <div className="flex min-w-0 flex-col items-center gap-3.5 lg:pr-2">
          <div className="flex items-start justify-center gap-6 sm:gap-8">
            {rings.map((r) => (
              <BatteryRing
                key={r.label}
                label={r.label}
                value={r.value}
                kind={r.kind}
                charging={r.charging}
                stale={stale}
                size={68}
              />
            ))}
          </div>
          {showBatteryMeta && (
            <div className="flex w-full max-w-[19rem] flex-wrap items-center justify-center gap-x-2 gap-y-1.5">
              {source !== null && (
                <span
                  className={cx(
                    "inline-flex min-w-0 items-center gap-1.5 text-[11.5px] leading-tight",
                    stale || source === "unavailable" ? "text-warn" : "text-ink-3",
                  )}
                  title={
                    updatedAt > 0
                      ? `${sourceHint} Read at ${new Date(updatedAt).toLocaleTimeString()}.`
                      : sourceHint
                  }
                >
                  <span
                    aria-hidden
                    className={cx(
                      "size-1.5 flex-none rounded-full",
                      pending.battery
                        ? "bg-teal"
                        : stale || source === "unavailable"
                          ? "bg-warn"
                          : fresh
                            ? "bg-ok"
                            : "bg-ink-3",
                    )}
                  />
                  {pending.battery
                    ? t("hero.readingBattery")
                    : source === "unavailable"
                      ? t("hero.batteryNotReported")
                      : t("hero.updated", {
                          age: formatBatteryAge(updatedAt, now) ?? "",
                          detail: stale
                            ? t("hero.mayBeStale")
                            : t(SOURCE_LABEL_KEY[source]),
                        })}
                </span>
              )}
              {low.length > 0 && (
                <span
                  className="badge badge-bad"
                  title={`At or below ${LOW_BATTERY_PERCENT}% and not charging.`}
                >
                  <BatteryLow size={12} />
                  {t("hero.lowBattery", {
                    items: low.map((r) => `${r.label} ${r.value}%`).join(" · "),
                  })}
                </span>
              )}
              {showGap && (
                <span
                  className="badge badge-warn"
                  title={`Left ${b.left}% and right ${b.right}% differ by ${gap} points while both are discharging.`}
                >
                  {t("hero.lrGap", { gap })}
                </span>
              )}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1">
            {drain && charging.left !== true && charging.right !== true && (
              <DrainSummary estimate={drain} />
            )}
            <button
              type="button"
              className="inline-flex items-center gap-1 rounded-md text-[11.5px] font-medium text-ink-2 hover:text-ink"
              aria-expanded={historyOpen}
              aria-controls="battery-history"
              onClick={() => setHistoryOpen((o) => !o)}
            >
              <History size={12} />
              {t("battHist.toggle")}
              <ChevronDown
                size={12}
                className={cx("transition-transform", historyOpen && "rotate-180")}
              />
            </button>
          </div>
        </div>
        )}
      </div>

      {historyOpen && !bluetrum && (
        <div
          id="battery-history"
          className="border-t border-line px-5 py-5 sm:px-8"
        >
          <BatteryHistoryPanel
            points={history}
            estimate={drain}
            charging={charging.left === true || charging.right === true}
            onClear={clearHistory}
            now={now}
          />
        </div>
      )}

      {/* Action bar — wraps instead of clipping at any width */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-t border-line bg-white/[0.012] px-5 py-3 sm:px-8">
        <div
          className={cx(
            "flex min-w-0 items-center gap-2 text-[12.5px]",
            view.singleUnit || view.linked ? "text-ink-2" : "text-warn",
          )}
        >
          <span
            className={cx(
              "grid size-6 flex-none place-items-center rounded-full border",
              view.singleUnit || view.linked
                ? "border-teal/40 bg-teal/10 text-teal"
                : "border-warn/40 bg-warn/10 text-warn",
            )}
          >
            {view.singleUnit || view.linked ? <Link2 size={12} /> : <Unlink size={12} />}
          </span>
          <span className="min-w-0">
            {view.singleUnit
              ? t("hero.singleUnitConnected")
              : view.linked
                ? t("hero.bothLinked")
                : t("hero.partnerNotLinked")}
          </span>
          <span className="hidden items-center gap-1 text-ink-3 xl:inline-flex">
            · <BadgeCheck size={13} className="text-ok" /> {view.verifiedLabel}
          </span>
          <SetupGuideReopenLink />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {findMe && (
            <Button
              size="sm"
              variant={chiming ? "primary" : "secondary"}
              icon={BellRing}
              loading={pending.findme}
              disabled={fotaLock}
              title={fotaLock ? t("tabs.fotaLockHint") : t("hero.findMyBudsHint")}
              onClick={() => void toggleChime()}
            >
              {chiming ? t("hero.stopChime") : t("hero.findMyBuds")}
            </Button>
          )}
          <Button
            size="sm"
            variant="teal"
            icon={Share2}
            onClick={() => setQcOpen(true)}
          >
            {t("hero.shareQcCard")}
          </Button>
          {!bluetrum && (
          <Button
            size="sm"
            variant="ghost"
            icon={RefreshCw}
            loading={pending.battery}
            disabled={fotaLock}
            onClick={() => void handleRefreshBattery()}
            aria-label={t("hero.refreshBattery")}
            title={fotaLock ? t("tabs.fotaLockHint") : t("hero.refreshBattery")}
            className="!px-2.5"
          />
          )}
          <Button
            size="sm"
            variant="ghost"
            icon={Power}
            disabled={fotaLock}
            title={fotaLock ? t("hero.disconnectFotaWarn") : undefined}
            onClick={() => void disconnect()}
          >
            {view.isDemo ? t("hero.exitDemo") : t("hero.disconnect")}
          </Button>
        </div>
      </div>
    </section>
  );
}
