import { describe, expect, it } from "vitest";
import {
  MAX_EQ_IMPORT_CHARS,
  createDefaultBands,
  decodeAutoEqText,
  decodeEqImport,
  encodeEqShareCode,
} from "./peq";

describe("AutoEQ / Squiglink / EqualizerAPO .txt parser", () => {
  it("parses standard Squiglink / AutoEQ ParametricEQ output including Preamp and shelves", () => {
    const sample = `
# Apple AirPods Pro 2 (Harman 2019)
Preamp: -4.6 dB
Filter 1: ON LSC Fc 105 Hz Gain 3.5 dB Q 0.71
Filter 2: ON PK Fc 250 Hz Gain -1.8 dB Q 1.40
Filter 3: ON PK Fc 1800 Hz Gain +2.4 dB Q 2.10
Filter 4: OFF PK Fc 4000 Hz Gain 1.0 dB Q 3.00
Filter 5: ON HSC Fc 9500 Hz Gain -1.5 dB Q 0.70
`;
    const res = decodeAutoEqText(sample);
    expect(res.format).toBe("autoeq");
    expect(res.name).toBe("Apple AirPods Pro 2 (Har");
    expect(res.preampDb).toBe(-4.6);
    expect(res.truncatedCount).toBe(0);
    expect(res.skippedUnsupported).toBe(0);
    expect(res.bands).toEqual([
      { freq: 105, gain: 3.5, q: 0.71, type: "lowshelf", enabled: true },
      { freq: 250, gain: -1.8, q: 1.4, type: "peaking", enabled: true },
      { freq: 1800, gain: 2.4, q: 2.1, type: "peaking", enabled: true },
      { freq: 4000, gain: 1.0, q: 3.0, type: "peaking", enabled: false },
      { freq: 9500, gain: -1.5, q: 0.7, type: "highshelf", enabled: true },
    ]);
  });

  it("handles Peace / European decimal commas, LS/HS without Q, None slots, and filename fallback", () => {
    const peaceExport = `
Preamp: -2,5 dB
Filter: ON LS 6dB Fc 80Hz Gain 4,2dB
Filter 2: ON PEQ Fc 500 Hz Gain -1,5 dB Q 1,41
Filter 3: ON HS Fc 10000 Hz Gain -2,0 dB
Filter 4: ON None
Filter 5: ON LPQ Fc 18000 Hz Q 0.71
`;
    const res = decodeAutoEqText(peaceExport, "V5_3_TB_ParametricEQ.txt");
    expect(res.name).toBe("V5 3 TB");
    expect(res.preampDb).toBe(-2.5);
    expect(res.skippedUnsupported).toBe(1);
    expect(res.bands).toEqual([
      { freq: 80, gain: 4.2, q: 0.71, type: "lowshelf", enabled: true },
      { freq: 500, gain: -1.5, q: 1.41, type: "peaking", enabled: true },
      { freq: 10000, gain: -2.0, q: 0.71, type: "highshelf", enabled: true },
    ]);
  });

  it("prioritizes enabled filters and truncates cleanly when more than 10 filters are present", () => {
    const lines = [
      "Filter 1: OFF PK Fc 30 Hz Gain 1.0 dB Q 1.0",
      ...Array.from(
        { length: 11 },
        (_, i) =>
          `Filter ${i + 2}: ON PK Fc ${100 * (i + 1)} Hz Gain ${(i - 5) * 0.5} dB Q 1.41`,
      ),
    ].join("\n");

    const res = decodeAutoEqText(lines);
    expect(res.bands).toHaveLength(10);
    expect(res.bands.every((b) => b.enabled)).toBe(true);
    expect(res.bands[0].freq).toBe(100);
    expect(res.truncatedCount).toBe(2);
  });

  it("clamps out-of-range frequency, gain, and Q values safely", () => {
    const extreme = `
Filter 1: ON PK Fc 5 Hz Gain 25 dB Q 0.05
Filter 2: ON PK Fc 35000 Hz Gain -24 dB Q 50
`;
    const res = decodeAutoEqText(extreme);
    expect(res.bands).toEqual([
      { freq: 20, gain: 12, q: 0.3, type: "peaking", enabled: true },
      { freq: 20000, gain: -12, q: 10, type: "peaking", enabled: true },
    ]);
  });

  it("auto-detects AIRREPS-EQ1 share codes vs AutoEQ text in decodeEqImport", () => {
    const code = encodeEqShareCode(createDefaultBands([2, 1, 0, -1, 0, 0, 1, 1, 0, 0]), "Balanced");
    const fromCode = decodeEqImport(code, "ignored.txt");
    expect(fromCode.format).toBe("share-code");
    expect(fromCode.name).toBe("Balanced");
    expect(fromCode.bands).toHaveLength(10);
    expect(fromCode.preampDb).toBeNull();

    const fromAutoEq = decodeEqImport("Filter 1: ON PK Fc 1000 Hz Gain 2.0 dB Q 1.41");
    expect(fromAutoEq.format).toBe("autoeq");
    expect(fromAutoEq.bands).toHaveLength(1);
  });

  it("rejects non-text preset names before previewing a share code", () => {
    const code = (n?: unknown) =>
      "AIRREPS-EQ1:" + btoa(JSON.stringify({ v: 1, n, b: [[1000, 2, 1, 1]] }));

    expect(() => decodeEqImport(code({}))).toThrow(/preset name/i);
    expect(() => decodeEqImport(code(42))).toThrow(/preset name/i);
    expect(decodeEqImport(code()).name).toBe("Imported");
    expect(decodeEqImport(code("")).name).toBe("Imported");
  });

  it("supports kHz units, leading-dot decimals, BW Oct conversion, and hyphenated model names", () => {
    const sample = `
Preamp: -.5 dB
Filter 1: ON PK Fc 1.5 kHz Gain -.5 dB Q .71
Filter 2: ON PK Fc 4kHz Gain +2.0 dB BW Oct 0.5
`;
    const res = decodeAutoEqText(sample, "Sony_WF-1000XM5_ParametricEQ.txt");
    expect(res.name).toBe("Sony WF-1000XM5");
    expect(res.preampDb).toBe(-0.5);
    expect(res.bands).toEqual([
      { freq: 1500, gain: -0.5, q: 0.71, type: "peaking", enabled: true },
      { freq: 4000, gain: 2.0, q: 2.87, type: "peaking", enabled: true },
    ]);
  });

  it("preserves lowshelf and highshelf filter types across AIRREPS-EQ1 share code round-trip", () => {
    const imported = decodeAutoEqText(`
Filter 1: ON LSC Fc 105 Hz Gain 3.0 dB Q 0.71
Filter 2: ON PK Fc 1000 Hz Gain -1.0 dB Q 1.41
Filter 3: ON HSC Fc 9000 Hz Gain -2.0 dB Q 0.70
`);
    const code = encodeEqShareCode(imported.bands, "Harman Shelf");
    const decoded = decodeEqImport(code);
    expect(decoded.format).toBe("share-code");
    expect(decoded.bands.map((b) => b.type)).toEqual([
      "lowshelf",
      "peaking",
      "highshelf",
    ]);
  });

  it("handles huge BW Oct values without producing NaN and rejects oversized inputs", () => {
    const res = decodeAutoEqText(
      "Filter 1: ON PK Fc 1000 Hz Gain 2.0 dB BW Oct 2000 # extreme bandwidth",
    );
    expect(Number.isFinite(res.bands[0].q)).toBe(true);
    expect(res.bands[0].q).toBe(1.41);

    const oversized = " ".repeat(MAX_EQ_IMPORT_CHARS + 1);
    expect(() => decodeAutoEqText(oversized)).toThrow(/too large/i);
    expect(() => decodeEqImport(oversized)).toThrow(/too large/i);
  });

  it("gives clear hints for GraphicEQ and unsupported-only filter files", () => {
    expect(() =>
      decodeAutoEqText("GraphicEQ: 25 0; 40 1.2; 63 2.0"),
    ).toThrow(/GraphicEQ/i);
    expect(() =>
      decodeAutoEqText("Filter 1: ON LPQ Fc 18000 Hz Q 0.71"),
    ).toThrow(/unsupported filter types/i);
    expect(() => decodeAutoEqText("not an eq file")).toThrow(/AIRREPS-EQ1/);
  });
});
