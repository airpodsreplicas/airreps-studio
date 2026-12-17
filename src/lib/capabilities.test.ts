import { describe, expect, it } from "vitest";
import { deriveCapabilities } from "./capabilities";
import { SUPPORTED_MODELS } from "./models";

const ids = (items: ReturnType<typeof deriveCapabilities>, available = true) =>
  items.filter((i) => i.available === available).map((i) => i.id);

describe("deriveCapabilities", () => {
  it("follows the catalog model flags on TigerBuilder", () => {
    const model = SUPPORTED_MODELS.find((m) => m.chipset === "airoha-yfy" && m.capabilities.findMe)!;
    const items = deriveCapabilities({
      chipset: "yfy",
      model: { ...model, capabilities: { ...model.capabilities, popup: false } },
      yfy: { inEarDetectionSupported: true },
    });
    expect(ids(items)).toContain("findMe");
    expect(ids(items)).toContain("inEar");
    expect(ids(items, false)).toContain("popup");
    // The optional sound step comes last.
    expect(items[items.length - 1]).toMatchObject({ id: "personalSound", optional: true, target: "eq" });
  });

  it("leaves out custom EQ and the sound step on HR, and battery on Bluetrum", () => {
    const hr = deriveCapabilities({ chipset: "hr", model: null });
    expect(ids(hr, false)).toEqual(expect.arrayContaining(["eq", "findMe"]));
    expect(hr.some((i) => i.id === "personalSound")).toBe(false);
    const bt = deriveCapabilities({ chipset: "bluetrum", model: null });
    expect(ids(bt, false)).toEqual(expect.arrayContaining(["battery", "popup", "gestures"]));
    expect(ids(bt)).toContain("eq");
  });
});

