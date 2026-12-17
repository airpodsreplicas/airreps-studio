import { describe, expect, it } from "vitest";
import type { Session } from "../session";
import {
  normalizeAddress,
  normalizeSerial,
  stableDeviceKey,
  stableDeviceKeyFrom,
  uiDeviceKey,
} from "./deviceKey";

const ADDR = "00:11:22:33:44:55";

function session(chipset: Session["chipset"], info: Record<string, unknown>, kind = "webserial"): Session {
  return { id: 1, kind, chipset, demoProfile: null, info } as unknown as Session;
}

describe("stableDeviceKeyFrom", () => {
  it("keys on the address first and hashes it", () => {
    const key = stableDeviceKeyFrom({ chipset: "huilian", isDemo: false, mac: ADDR, serial: "SN12345" });
    expect(key).toMatch(/^huilian-a[0-9a-f]{8}$/);
    expect(key).not.toContain("00:11");
    // The serial does not change an address key (serials can be cloned or rewritten).
    expect(stableDeviceKeyFrom({ chipset: "huilian", isDemo: false, mac: ADDR, serial: "OTHER999" })).toBe(key);
    // Address formatting does not matter.
    expect(stableDeviceKeyFrom({ chipset: "huilian", isDemo: false, mac: "001122334455" })).toBe(key);
    expect(stableDeviceKeyFrom({ chipset: "huilian", isDemo: false, mac: "00:11:22:33:44:56" })).not.toBe(key);
  });

  it("falls back to the serial, then to null", () => {
    const key = stableDeviceKeyFrom({ chipset: "yfy", isDemo: false, serial: "SN12345" });
    expect(key).toMatch(/^yfy-s[0-9a-f]{8}$/);
    expect(key).not.toContain("SN12345");
    expect(stableDeviceKeyFrom({ chipset: "yfy", isDemo: false })).toBeNull();
    expect(stableDeviceKeyFrom({ chipset: "yfy", isDemo: false, mac: "00:00:00:00:00:00", serial: "0000000" })).toBeNull();
  });

  it("gives demo sessions a fixed key", () => {
    expect(stableDeviceKeyFrom({ chipset: "yfy", isDemo: true, demoProfile: "865.8" })).toBe("demo-yfy-865.8");
  });

  it("rejects placeholder identifiers", () => {
    expect(normalizeAddress("FF:FF:FF:FF:FF:FF")).toBeNull();
    expect(normalizeAddress("12:34")).toBeNull();
    expect(normalizeSerial("  ")).toBeNull();
    expect(normalizeSerial("unknown")).toBeNull();
    expect(normalizeSerial("AAAAAAAA")).toBeNull();
    expect(normalizeSerial(" sn12345 ")).toBe("SN12345");
  });
});

describe("stableDeviceKey(session)", () => {
  it("never keys on name or model alone", () => {
    const named = session("yfy", { serial: null, bluetoothName: "Buds" });
    expect(stableDeviceKey(named)).toBeNull();
    const hr = session("hr", { serial: "", bluetoothName: "Buds" });
    expect(stableDeviceKey(hr)).toBeNull();
  });

  it("uses the address on Huilian and Bluetrum, the serial on YFY and HR", () => {
    expect(stableDeviceKey(session("huilian", { btAddress: ADDR, serial: "SN1" }))).toMatch(/^huilian-a/);
    expect(stableDeviceKey(session("bluetrum", { btAddress: ADDR }))).toMatch(/^bluetrum-a/);
    expect(stableDeviceKey(session("yfy", { serial: "SN12345" }))).toMatch(/^yfy-s/);
    expect(stableDeviceKey(session("hr", { serial: "SN12345" }))).toMatch(/^hr-s/);
  });

  it("lets UI state fall back to model details when there is no stable key", () => {
    const s = session("yfy", { serial: null });
    const key = uiDeviceKey(s, { modelName: "Model", chipLabel: "Chip" });
    expect(key).toMatch(/^yfy-u[0-9a-f]{8}$/);
    const withSerial = session("yfy", { serial: "SN12345" });
    expect(uiDeviceKey(withSerial, { modelName: "Model" })).toBe(stableDeviceKey(withSerial));
  });
});
