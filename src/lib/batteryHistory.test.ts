import { describe, expect, it } from "vitest";
import {
  HISTORY_MAX_AGE_MS,
  HISTORY_STORAGE_PREFIX,
  appendBatteryPoint,
  estimateBudsDrain,
  estimateDrain,
  loadBatteryHistory,
  parseHistory,
  pruneHistory,
  recordBatteryReading,
  serializeHistory,
  splitHoursMinutes,
  type BatteryPoint,
} from "./batteryHistory";

const MIN = 60_000;
const HOUR = 60 * MIN;
const T0 = Date.UTC(2026, 0, 1);

function pt(
  t: number,
  l: number | null,
  r: number | null = l,
  c: number | null = 80,
  charging = false,
): BatteryPoint {
  return { t, l, r, c, chL: charging, chR: charging, chC: false };
}

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

describe("battery history ring buffer", () => {
  it("skips unchanged, empty and out-of-order readings", () => {
    let h: BatteryPoint[] = [];
    h = appendBatteryPoint(h, pt(T0, 90));
    expect(appendBatteryPoint(h, pt(T0 + MIN, 90))).toBe(h);
    expect(appendBatteryPoint(h, pt(T0 + MIN, null, null, null))).toBe(h);
    expect(appendBatteryPoint(h, pt(T0 - MIN, 50))).toBe(h);
    h = appendBatteryPoint(h, pt(T0 + 2 * MIN, 89));
    expect(h.map((p) => p.l)).toEqual([90, 89]);
    // A charging change alone is a new reading.
    h = appendBatteryPoint(h, { ...pt(T0 + 3 * MIN, 89), chL: true });
    expect(h).toHaveLength(3);
  });

  it("caps by point count and by age", () => {
    let h: BatteryPoint[] = [];
    for (let i = 0; i < 30; i++) {
      h = appendBatteryPoint(h, pt(T0 + i * MIN, i % 2 ? 50 : 51), { maxPoints: 10 });
    }
    expect(h).toHaveLength(10);
    expect(h[0].t).toBe(T0 + 20 * MIN);

    const old = [pt(T0, 90), pt(T0 + HOUR, 80)];
    const pruned = pruneHistory(old, T0 + HISTORY_MAX_AGE_MS + 30 * MIN);
    expect(pruned.map((p) => p.l)).toEqual([80]);
  });

  it("round-trips through compact storage and survives junk", () => {
    const h: BatteryPoint[] = [
      { t: T0, l: 90, r: null, c: 55, chL: false, chR: null, chC: true },
      { t: T0 + MIN, l: 88, r: 87, c: null, chL: true, chR: false, chC: null },
    ];
    expect(parseHistory(serializeHistory(h))).toEqual(h);
    expect(parseHistory("not json")).toEqual([]);
    expect(parseHistory('{"a":1}')).toEqual([]);
    expect(parseHistory('[[1,500,null,null,0],["x"],[2,50,50,50,0]]')).toEqual([
      { t: 2, l: 50, r: 50, c: 50, chL: null, chR: null, chC: null },
    ]);
  });

  it("stores per device under its own key", () => {
    const s = memoryStorage();
    recordBatteryReading("dev-a", pt(T0, 90), s);
    recordBatteryReading("dev-a", pt(T0 + MIN, 90), s);
    recordBatteryReading("dev-a", pt(T0 + 2 * MIN, 85), s);
    recordBatteryReading("dev-b", pt(T0, 40), s);
    expect(s.data.has(`${HISTORY_STORAGE_PREFIX}dev-a`)).toBe(true);
    expect(loadBatteryHistory("dev-a", T0 + 3 * MIN, s).map((p) => p.l)).toEqual([90, 85]);
    expect(loadBatteryHistory("dev-b", T0 + 3 * MIN, s).map((p) => p.l)).toEqual([40]);
  });
});

describe("drain rate", () => {
  it("fits a steady discharge in %/h and estimates time left", () => {
    // 10 %/h: 100 → 80 over two hours.
    const h = [0, 30, 60, 90, 120].map((m, i) => pt(T0 + m * MIN, 100 - i * 5));
    const est = estimateDrain(h, "l");
    expect(est).not.toBeNull();
    expect(est!.ratePerHour).toBeCloseTo(10, 5);
    expect(est!.level).toBe(80);
    expect(est!.hoursLeft).toBeCloseTo(8, 5);
  });

  it("returns null while charging, with too little data, or when flat", () => {
    expect(estimateDrain([pt(T0, 90)], "l")).toBeNull();
    expect(estimateDrain([pt(T0, 90), pt(T0 + 2 * MIN, 85)], "l")).toBeNull();
    expect(
      estimateDrain([pt(T0, 90), pt(T0 + HOUR, 80), pt(T0 + 2 * HOUR, 81, 81, 80, true)], "l"),
    ).toBeNull();
    expect(estimateDrain([pt(T0, 90), pt(T0 + HOUR, 90, 90, 81)], "l")).toBeNull();
  });

  it("only uses the run since the last charge", () => {
    const h = [
      pt(T0, 40),
      pt(T0 + HOUR, 20),
      pt(T0 + 2 * HOUR, 60, 60, 80, true),
      pt(T0 + 3 * HOUR, 100),
      pt(T0 + 5 * HOUR, 90),
    ];
    expect(estimateDrain(h, "l")!.ratePerHour).toBeCloseTo(5, 5);
  });

  it("stops at a level rise even without a charging flag, and at long gaps", () => {
    const rise = [pt(T0, 50), pt(T0 + HOUR, 40), pt(T0 + 2 * HOUR, 90), pt(T0 + 3 * HOUR, 84)];
    expect(estimateDrain(rise, "l")!.ratePerHour).toBeCloseTo(6, 5);
    const gap = [pt(T0, 90), pt(T0 + 10 * HOUR, 80), pt(T0 + 11 * HOUR, 76)];
    expect(estimateDrain(gap, "l")!.ratePerHour).toBeCloseTo(4, 5);
  });

  it("uses the faster bud for the earbud estimate", () => {
    const h = [pt(T0, 100, 100), pt(T0 + 2 * HOUR, 80, 90)];
    const est = estimateBudsDrain(h)!;
    expect(est.ratePerHour).toBeCloseTo(10, 5);
    expect(est.hoursLeft).toBeCloseTo(8, 5);
  });

  it("splits durations for display", () => {
    expect(splitHoursMinutes(3.5)).toEqual({ h: 3, m: 30 });
    expect(splitHoursMinutes(0.001)).toEqual({ h: 0, m: 1 });
  });
});
