import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import {
  DRAIN_MAX_GAP_MS,
  appendBatteryPoint,
  estimateBudsDrain,
  loadBatteryHistory,
  recordBatteryReading,
  saveBatteryHistory,
  splitHoursMinutes,
  type BatteryPoint,
  type DrainEstimate,
} from "../lib/batteryHistory";
import { Button, Segmented, type SegOption } from "./ui";
import { useI18n } from "../i18n";
import { cx } from "../util";

/** Series colours, validated as a categorical set against the dark surface (#1c1c1c). */
const SERIES = [
  { key: "l", color: "#ec645d", labelKey: "common.left", dashed: false },
  { key: "r", color: "#3f9fe0", labelKey: "common.right", dashed: false },
  { key: "c", color: "#b8901c", labelKey: "common.case", dashed: true },
] as const;

type SeriesKey = (typeof SERIES)[number]["key"];

/**
 * Record each battery reading the app already has, per device, and return the history.
 * Readings only change when the earbuds report something, so this adds no radio traffic.
 * With `persist` off (no address or serial to key on) the history lives in memory only.
 */
export function useBatteryHistory(
  deviceKey: string | null,
  reading: Omit<BatteryPoint, "t"> | null,
  readAt: number,
  persist: boolean,
): [BatteryPoint[], () => void] {
  const [points, setPoints] = useState<BatteryPoint[]>([]);
  useEffect(() => {
    setPoints(deviceKey && persist ? loadBatteryHistory(deviceKey) : []);
  }, [deviceKey, persist]);

  const sig = reading
    ? [reading.l, reading.r, reading.c, reading.chL, reading.chR, reading.chC].join(",")
    : "";
  useEffect(() => {
    if (!deviceKey || !reading) return;
    const point = { t: readAt > 0 ? readAt : Date.now(), ...reading };
    if (persist) setPoints(recordBatteryReading(deviceKey, point));
    else setPoints((prev) => appendBatteryPoint(prev, point));
    // `sig` captures every field of `reading`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deviceKey, sig, readAt, persist]);

  const clear = () => {
    if (deviceKey && persist) saveBatteryHistory(deviceKey, []);
    setPoints([]);
  };
  return [points, clear];
}

export function useDrainEstimate(points: BatteryPoint[]): DrainEstimate | null {
  return useMemo(() => estimateBudsDrain(points), [points]);
}

export function useFormatDuration() {
  const { t } = useI18n();
  return (hours: number) => {
    const { h, m } = splitHoursMinutes(hours);
    return h === 0
      ? t("battHist.durM", { m })
      : m === 0
        ? t("battHist.durH", { h })
        : t("battHist.durHM", { h, m });
  };
}

/** One-line drain summary for the hero meta row. */
export function DrainSummary({ estimate }: { estimate: DrainEstimate }) {
  const { t } = useI18n();
  const fmt = useFormatDuration();
  return (
    <span
      className="text-[11.5px] leading-tight text-ink-3"
      title={t("battHist.estimateNote")}
    >
      {t("battHist.drainShort", {
        rate: estimate.ratePerHour.toFixed(estimate.ratePerHour < 10 ? 1 : 0),
        time: fmt(estimate.hoursLeft),
      })}
    </span>
  );
}

const RANGES = { day: 24 * 60 * 60_000, week: 7 * 24 * 60 * 60_000 } as const;
type RangeId = keyof typeof RANGES;

interface Segment {
  x0: number;
  x1: number;
  y: number;
}

function stepSegments(
  points: BatteryPoint[],
  key: SeriesKey,
  start: number,
  end: number,
): Segment[] {
  const span = end - start;
  const out: Segment[] = [];
  const known = points.filter((p) => p[key] !== null);
  for (let i = 0; i < known.length; i++) {
    const p = known[i];
    const next = known[i + 1];
    // Hold a level until the next reading, but not across a long silence.
    const until = Math.min(next ? next.t : end, p.t + DRAIN_MAX_GAP_MS, end);
    if (until <= start) continue;
    const from = Math.max(p.t, start);
    out.push({ x0: (from - start) / span, x1: (until - start) / span, y: p[key] as number });
  }
  return out;
}

function segmentsToPath(segs: Segment[], w: number, h: number): string {
  let d = "";
  let prev: Segment | null = null;
  for (const s of segs) {
    const x0 = s.x0 * w;
    const x1 = s.x1 * w;
    const y = h - (s.y / 100) * h;
    if (prev && Math.abs(prev.x1 - s.x0) < 1e-9) d += `V${y.toFixed(2)}H${x1.toFixed(2)}`;
    else d += `M${x0.toFixed(2)},${y.toFixed(2)}H${x1.toFixed(2)}`;
    prev = s;
  }
  return d;
}

function chargingSpans(points: BatteryPoint[], start: number, end: number) {
  const span = end - start;
  const out: Array<{ x0: number; x1: number }> = [];
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (p.chL !== true && p.chR !== true) continue;
    const until = Math.min(points[i + 1]?.t ?? end, p.t + DRAIN_MAX_GAP_MS, end);
    if (until <= start) continue;
    out.push({ x0: (Math.max(p.t, start) - start) / span, x1: (until - start) / span });
  }
  return out;
}

function formatTick(t: number, range: RangeId): string {
  const d = new Date(t);
  return range === "day"
    ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString([], { weekday: "short", day: "numeric" });
}

const W = 600;
const H = 140;

export function BatteryHistoryPanel({
  points,
  estimate,
  charging,
  onClear,
  now,
}: {
  points: BatteryPoint[];
  estimate: DrainEstimate | null;
  charging: boolean;
  onClear: () => void;
  now: number;
}) {
  const { t } = useI18n();
  const fmt = useFormatDuration();
  const [range, setRange] = useState<RangeId>("day");
  const [hover, setHover] = useState<number | null>(null);
  const plotRef = useRef<HTMLDivElement>(null);
  const rangeOptions: SegOption<RangeId>[] = [
    { value: "day", label: t("battHist.range24h") },
    { value: "week", label: t("battHist.range7d") },
  ];

  const end = Math.max(now, points[points.length - 1]?.t ?? now);
  const start = end - RANGES[range];
  const visible = points.filter((p) => p.t >= start);
  const series = SERIES.filter((s) => points.some((p) => p[s.key] !== null));
  const paths = series.map((s) => ({
    ...s,
    d: segmentsToPath(stepSegments(points, s.key, start, end), W, H),
  }));
  const chargeSpans = chargingSpans(points, start, end);
  const latest = points[points.length - 1] ?? null;

  const hoverPoint =
    hover === null
      ? null
      : [...points].reverse().find((p) => p.t <= start + hover * (end - start)) ?? null;

  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const r = plotRef.current?.getBoundingClientRect();
    if (!r || r.width === 0) return;
    setHover(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)));
  };

  return (
    <div className="grid gap-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="eyebrow mb-1.5">{t("battHist.title")}</div>
          <div className="text-[13px] text-ink-2">
            {charging
              ? t("battHist.charging")
              : estimate
                ? t("battHist.drainLong", {
                    rate: estimate.ratePerHour.toFixed(estimate.ratePerHour < 10 ? 1 : 0),
                    time: fmt(estimate.hoursLeft),
                  })
                : t("battHist.noEstimate")}
          </div>
        </div>
        <Segmented
          options={rangeOptions}
          value={range}
          onChange={setRange}
          label={t("battHist.rangeAria")}
          className="w-[11rem]"
        />
      </div>

      {/* Legend: always present, values in text ink beside the colour swatch. */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12px] text-ink-2">
        {series.map((s) => (
          <span key={s.key} className="inline-flex items-center gap-1.5">
            <svg width="16" height="6" aria-hidden>
              <line
                x1="1" x2="15" y1="3" y2="3"
                stroke={s.color} strokeWidth="2" strokeLinecap="round"
                strokeDasharray={s.dashed ? "3 3" : undefined}
              />
            </svg>
            {t(s.labelKey)}
            {latest?.[s.key] != null && <span className="text-ink-3">{latest[s.key]}%</span>}
          </span>
        ))}
        {chargeSpans.length > 0 && (
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden className="h-1.5 w-3.5 rounded-sm bg-ok/50" />
            {t("battHist.chargingLegend")}
          </span>
        )}
      </div>

      {visible.length === 0 && points.length === 0 ? (
        <div className="well px-4 py-6 text-center text-[12.5px] text-ink-3">
          {t("battHist.empty")}
        </div>
      ) : (
        <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2">
          <div className="relative h-[140px] w-7 text-right font-mono text-[10.5px] text-ink-3" aria-hidden>
            <span className="absolute top-0 right-0 -translate-y-1/2">100</span>
            <span className="absolute top-1/2 right-0 -translate-y-1/2">50</span>
            <span className="absolute bottom-0 right-0 translate-y-1/2">0</span>
          </div>
          <div
            ref={plotRef}
            className="relative h-[140px] touch-none"
            onPointerMove={onMove}
            onPointerDown={onMove}
            onPointerLeave={() => setHover(null)}
          >
            <svg
              viewBox={`0 0 ${W} ${H}`}
              preserveAspectRatio="none"
              className="absolute inset-0 size-full overflow-visible"
              role="img"
              aria-label={t("battHist.chartAria")}
            >
              {[0, 0.5, 1].map((f) => (
                <line
                  key={f}
                  x1={0} x2={W} y1={f * H} y2={f * H}
                  stroke="rgba(255,255,255,0.07)"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              {chargeSpans.map((c, i) => (
                <rect
                  key={i}
                  x={c.x0 * W}
                  width={Math.max(1, (c.x1 - c.x0) * W)}
                  y={H - 6}
                  height={6}
                  rx={2}
                  className="fill-ok/40"
                />
              ))}
              {paths.map((s) => (
                <path
                  key={s.key}
                  d={s.d}
                  fill="none"
                  stroke={s.color}
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeDasharray={s.dashed ? "4 4" : undefined}
                  vectorEffect="non-scaling-stroke"
                />
              ))}
            </svg>
            {hover !== null && (
              <div
                aria-hidden
                className="pointer-events-none absolute inset-y-0 w-px bg-white/25"
                style={{ left: `${hover * 100}%` }}
              />
            )}
            {hover !== null && hoverPoint && (
              <div
                className={cx(
                  "pointer-events-none absolute top-1 z-10 min-w-[8.5rem] rounded-xl border border-line-strong bg-raised/95 px-3 py-2 text-[12px] shadow-lg backdrop-blur",
                  hover > 0.6 ? "-translate-x-[calc(100%+10px)]" : "translate-x-[10px]",
                )}
                style={{ left: `${hover * 100}%` }}
              >
                <div className="mb-1 text-ink-3">
                  {new Date(hoverPoint.t).toLocaleString([], {
                    weekday: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </div>
                {series.map((s) =>
                  hoverPoint[s.key] === null ? null : (
                    <div key={s.key} className="flex items-center justify-between gap-3 text-ink">
                      <span className="inline-flex items-center gap-1.5 text-ink-2">
                        <span aria-hidden className="size-2 rounded-full" style={{ background: s.color }} />
                        {t(s.labelKey)}
                      </span>
                      <span className="font-mono">{hoverPoint[s.key]}%</span>
                    </div>
                  ),
                )}
                {(hoverPoint.chL || hoverPoint.chR) && (
                  <div className="mt-1 text-ok">{t("battHist.chargingLegend")}</div>
                )}
              </div>
            )}
          </div>
          <div />
          <div className="mt-1.5 flex justify-between font-mono text-[10.5px] text-ink-3" aria-hidden>
            <span>{formatTick(start, range)}</span>
            <span>{t("battHist.now")}</span>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-ink-3">
        <span>{t("battHist.passiveNote", { n: points.length })}</span>
        {points.length > 0 && (
          <Button size="sm" variant="ghost" onClick={onClear} className="!h-7 !px-2 text-[12px]">
            {t("battHist.clear")}
          </Button>
        )}
      </div>

      {/* Table view for screen readers. */}
      <table className="sr-only">
        <caption>{t("battHist.chartAria")}</caption>
        <thead>
          <tr>
            <th scope="col">{t("battHist.time")}</th>
            {series.map((s) => (
              <th key={s.key} scope="col">{t(s.labelKey)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {visible.slice(-50).map((p) => (
            <tr key={p.t}>
              <td>{new Date(p.t).toLocaleString()}</td>
              {series.map((s) => (
                <td key={s.key}>{p[s.key] === null ? "–" : `${p[s.key]}%`}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
