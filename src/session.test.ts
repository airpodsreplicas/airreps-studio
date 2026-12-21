import { describe, expect, it } from "vitest";
import { defaultBleScan, formatAutoHandshakeError, parseDemoQuery } from "./session";

describe("defaultBleScan", () => {
  it("filters the first device list on Android only", () => {
    expect(defaultBleScan("android")).toBe("filtered");
    for (const os of ["ios", "macos", "windows", "linux", "chromeos", "unknown"] as const) {
      expect(defaultBleScan(os), os).toBe("all");
    }
  });
});

describe("parseDemoQuery", () => {
  it("returns null when demo param is absent or disabled", () => {
    expect(parseDemoQuery("")).toBeNull();
    expect(parseDemoQuery("?tab=eq")).toBeNull();
    expect(parseDemoQuery("?demo=0")).toBeNull();
    expect(parseDemoQuery("?demo=false")).toBeNull();
    expect(parseDemoQuery("?demo=off")).toBeNull();
  });

  it("maps tb, 1, and bare ?demo to TigerBuilder 865.8", () => {
    expect(parseDemoQuery("?demo")).toBe("865.8");
    expect(parseDemoQuery("?demo=1")).toBe("865.8");
    expect(parseDemoQuery("?demo=tb")).toBe("865.8");
    expect(parseDemoQuery("?demo=TB")).toBe("865.8");
    expect(parseDemoQuery("?demo=865.8")).toBe("865.8");
  });

  it("supports specific TB firmware profiles, huilian, and hr", () => {
    expect(parseDemoQuery("?demo=865.10")).toBe("865.10");
    expect(parseDemoQuery("?demo=865.10-patched")).toBe("865.10-patched");
    expect(parseDemoQuery("?demo=huilian")).toBe("huilian-377h3");
    expect(parseDemoQuery("?demo=hl")).toBe("huilian-377h3");
    expect(parseDemoQuery("?demo=hr")).toBe("hr-v53");
    expect(parseDemoQuery("?demo=bullsuper")).toBe("hr-v53");
  });

  it("offers a Huilian demo whose firmware has EQ presets only", () => {
    expect(parseDemoQuery("?demo=huilian-presets-only")).toBe("huilian-presets-only");
    expect(parseDemoQuery("?demo=huilian-noeq")).toBe("huilian-presets-only");
  });
});

describe("formatAutoHandshakeError", () => {
  it("adds macOS IOBluetooth SL_SPP guidance when an SPP handshake times out on macOS", () => {
    const msg = formatAutoHandshakeError(
      "spp",
      ["Huilian (StarFun): Timeout waiting for Huilian response 0x1"],
      true,
    );
    expect(msg).toContain("IOBluetooth");
    expect(msg).toContain("SL_SPP");
    expect(msg).toContain("channel 1 / Handsfree instead of channel 3");
    expect(msg).toContain("Timeout waiting for Huilian response 0x1");
    // The way out on a Mac is the Bridge, not another operating system.
    expect(msg).toContain("Connect via macOS Bridge");
    expect(msg).not.toMatch(/Windows|Linux|Android/);
  });

  it("omits macOS SL_SPP note on non-macOS hosts or Airoha ports", () => {
    const winSpp = formatAutoHandshakeError("spp", ["timeout"], false);
    expect(winSpp).not.toContain("SL_SPP");

    const macAiroha = formatAutoHandshakeError("airoha", ["timeout"], true);
    expect(macAiroha).not.toContain("SL_SPP");
  });
});
