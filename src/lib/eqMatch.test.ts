import { describe, expect, it } from "vitest";
import { CURATED_PRESETS, createDefaultBands, type EqPreset } from "./peq";
import { matchPercent, offsetFreeRmsDb, rankPresetsByMatch } from "./eqMatch";

const preset = (id: string, gains: number[]): EqPreset => ({ id, name: id, description: "", gains });

describe("offset-free RMS", () => {
  it("ignores a constant level offset", () => {
    expect(offsetFreeRmsDb([1, 2, 3], [4, 5, 6])).toBeCloseTo(0, 10);
  });

  it("measures shape differences in dB", () => {
    // diff [+2, -2]: mean 0, RMS 2
    expect(offsetFreeRmsDb([2, -2], [0, 0])).toBeCloseTo(2, 10);
    // diff [3, -1]: mean 1, residual [2, -2], RMS 2
    expect(offsetFreeRmsDb([3, -1], [0, 0])).toBeCloseTo(2, 10);
  });

  it("maps RMS to a clamped percentage", () => {
    expect(matchPercent(0)).toBe(100);
    expect(matchPercent(3)).toBe(50);
    expect(matchPercent(12)).toBe(0);
  });
});

describe("rankPresetsByMatch", () => {
  it("puts an identical curve first at 100 % and sorts by distance", () => {
    const target = CURATED_PRESETS.find((p) => p.id === "bass-boost")!;
    const ranked = rankPresetsByMatch(createDefaultBands(target.gains), CURATED_PRESETS);
    expect(ranked[0].preset.id).toBe("bass-boost");
    expect(ranked[0].percent).toBe(100);
    expect(ranked).toHaveLength(CURATED_PRESETS.length);
    for (let i = 1; i < ranked.length; i++) {
      expect(ranked[i].rmsDb).toBeGreaterThanOrEqual(ranked[i - 1].rmsDb);
    }
  });

  it("treats a louder copy of a preset as the same shape", () => {
    const gains = [4, 3, 1, -1, -2, -1, 1, 3, 4, 3];
    const louder = gains.map((g) => g + 2);
    const ranked = rankPresetsByMatch(louder, [preset("flat", Array(10).fill(0)), preset("v", gains)]);
    expect(ranked[0].preset.id).toBe("v");
    expect(ranked[0].percent).toBeGreaterThanOrEqual(95);
    expect(ranked[1].percent).toBeLessThan(ranked[0].percent);
  });

  it("accepts plain gains and can exclude presets", () => {
    const ranked = rankPresetsByMatch(Array(10).fill(0), CURATED_PRESETS, {
      exclude: (p) => p.id === "flat",
    });
    expect(ranked.some((m) => m.preset.id === "flat")).toBe(false);
    expect(ranked).toHaveLength(CURATED_PRESETS.length - 1);
  });
});
