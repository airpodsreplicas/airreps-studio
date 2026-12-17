import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import { RaceClient } from "./race";
import { DemoTransport } from "./transport";
import { PeqController } from "./peq";
import { YfyDevice } from "./yfy";
import { MESSAGES, type MessageKey } from "../i18n";
import { parseYfyCheckDevice, parseYfySettings, YFY_SETTING_ID, type YfySettings } from "./yfy";
import {
  backupSettingsFromCurrent,
  restoreYfySettingsBackup,
  SETTINGS_BACKUP_FORMAT,
  type SettingsBackupSnapshot,
} from "./settingsBackup";
import {
  capturePreFlashSettings,
  clearPreFlashSettings,
  hasResetSettings,
  loadPreFlashSettings,
  preFlashSettingsMatch,
  RESET_GROUPS,
  savePreFlashSettings,
  settingsResetReport,
} from "./postFlashSettings";

// CHECK_DEVICE as S865 builds it: flags1 is the constant 0xAD in stock 865.10, ULTRA v1.5.0
// and v1.7.0 alike (bit 0 set: Hey Siri / Voice Control is offered).
const S865_CAPS = parseYfyCheckDevice(
  new Uint8Array([0x09, 0x94, 0xad, 0x63, 0x63, 0x21, 0x00, 0x1b]),
);

/** A GET_SETTINGS payload: index = YFY setting id, 0xFF = not offered. */
function payload(overrides: Record<number, number> = {}): Uint8Array {
  const p = new Uint8Array(38).fill(0xff);
  const base: Record<number, number> = {
    0: 0x0a,
    1: 1, // in-ear detection on
    2: 0, // Hey Siri off (the firmware default: NVKEY 0xFB09 = 0)
    3: 0, // popup on
    4: 2,
    5: 1,
    6: 0x0b,
    7: 0x0b,
    8: 1,
    9: 1,
    10: 0x30,
    11: 0,
    12: 1,
    13: 1,
    14: 1,
    15: 1,
    16: 1,
    17: 0x4b,
    18: 0x4b,
    19: 0x20,
    20: 1,
    21: 0,
    22: 1,
    23: 1,
  };
  for (const [i, v] of Object.entries({ ...base, ...overrides })) p[Number(i)] = v;
  return p;
}

const settings = (overrides: Record<number, number> = {}): YfySettings => {
  const s = parseYfySettings(payload(overrides), S865_CAPS);
  if (!s) throw new Error("payload did not parse");
  return s;
};

const snapshotOf = (s: YfySettings, name: string | null = "My test buds"): SettingsBackupSnapshot => ({
  format: SETTINGS_BACKUP_FORMAT,
  version: 1,
  createdAt: "2026-12-15T12:00:00.000Z",
  device: {
    chipset: "yfy",
    chipFamily: "ab157x",
    firmwareVersion: "V310.1.865.10.ULTRA.v1.5.0",
    sdkVersion: null,
    modelNumber: "A3065",
    bluetoothName: name,
  },
  settings: backupSettingsFromCurrent(s),
});

describe("settings reset by a firmware update", () => {
  it("offers Hey Siri on S865 and reads setting 2 as the Voice Control switch", () => {
    expect(S865_CAPS?.heySiri).toBe(true);
    const on = settings({ [YFY_SETTING_ID.HEY_SIRI]: 1 });
    expect(on.heySiriSupported).toBe(true);
    expect(on.heySiri).toBe(true);
    expect(backupSettingsFromCurrent(on).heySiri).toBe(true);
  });

  it("names Hey Siri, gestures and the name when the update put them back to defaults", () => {
    const before = settings({ [YFY_SETTING_ID.HEY_SIRI]: 1, 4: 3, [YFY_SETTING_ID.GAME_MODE]: 1 });
    const after = settings();
    const report = settingsResetReport(snapshotOf(before), after, "AirPods Pro");
    expect(report.reset).toEqual(["heySiri", "gestures", "gameMode"]);
    expect(report.heySiriTurnedOff).toBe(true);
    expect(report.name).toBe("My test buds");
    expect(report.unsupported).toEqual([]);
    expect(hasResetSettings(report)).toBe(true);
  });

  it("lists settings the new firmware no longer offers instead of restoring them", () => {
    const before = settings({ [YFY_SETTING_ID.HEY_SIRI]: 1 });
    const after = settings({ [YFY_SETTING_ID.HEY_SIRI]: 0xff });
    const report = settingsResetReport(snapshotOf(before), after, "My test buds");
    expect(report.reset).toEqual([]);
    expect(report.unsupported).toEqual(["heySiri"]);
    expect(report.heySiriTurnedOff).toBe(false);
    expect(hasResetSettings(report)).toBe(false);
  });

  it("offers nothing when the settings and name came through unchanged", () => {
    const same = settings({ [YFY_SETTING_ID.HEY_SIRI]: 1 });
    const report = settingsResetReport(snapshotOf(same), same, "My test buds");
    expect(hasResetSettings(report)).toBe(false);
    // A factory name is never "restored".
    const factory = settingsResetReport(snapshotOf(same, null), same, "cc ultimate");
    expect(factory.name).toBeNull();
  });

  it("has an English and a Chinese label for every group", () => {
    for (const g of RESET_GROUPS) {
      const key = `postFlashRestore.group.${g}` as MessageKey;
      expect(MESSAGES.en[key], key).toBeTruthy();
      expect(MESSAGES.zh[key], key).toMatch(/[一-鿿]|Siri|EQ|iOS/);
    }
    expect(MESSAGES.en["postFlashRestore.heySiriNote"]).toMatch(/Voice Control in FlyCC/);
  });
});

describe("pre-update settings store", () => {
  let store: Map<string, string>;
  beforeEach(() => {
    store = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  const info = { serial: "TESTSERIAL01", modelNumber: "A3065", firmwareVersion: "V310.1.865.10" };

  it("keeps the backup for the same earbuds and drops it when stale or dismissed", () => {
    const snap = snapshotOf(settings({ [YFY_SETTING_ID.HEY_SIRI]: 1 }));
    const t0 = Date.UTC(2026, 11, 15);
    savePreFlashSettings(snap, info, t0);
    const loaded = loadPreFlashSettings(t0 + 60_000);
    expect(loaded?.snapshot.settings.heySiri).toBe(true);
    expect(loaded && preFlashSettingsMatch(loaded, info)).toBe(true);
    expect(loaded && preFlashSettingsMatch(loaded, { ...info, serial: "OTHERSERIAL9" })).toBe(false);
    if (!loaded) throw new Error("Missing test backup");
    expect(preFlashSettingsMatch(loaded, { ...info, serial: null })).toBe(false);
    expect(preFlashSettingsMatch(loaded, { ...info, modelNumber: "A2698" })).toBe(false);
    expect(preFlashSettingsMatch(loaded, { ...info, firmwareVersion: "V310.1.705.59" })).toBe(false);
    expect(preFlashSettingsMatch(loaded, { ...info, fotaCompany: "S705_cc" })).toBe(false);
    expect(savePreFlashSettings(snap, { ...info, serial: null }, t0)).toBe(false);
    expect(savePreFlashSettings(snap, { ...info, serial: "0000000000" }, t0)).toBe(false);
    expect(loadPreFlashSettings(t0 + 15 * 24 * 3600 * 1000)).toBeNull();
    expect(store.size).toBe(0);
  });

  it("protects the original connection and a replacement from stale actions, even in one millisecond", async () => {
    const snap = snapshotOf(settings());
    const now = Date.now();
    expect(savePreFlashSettings(snap, info, now, 1)).toBe(true);
    const first = loadPreFlashSettings(now)!;
    expect(preFlashSettingsMatch(first, info, 1)).toBe(false);
    expect(preFlashSettingsMatch(first, info, 2)).toBe(true);
    vi.resetModules();
    const reloaded = await import("./postFlashSettings");
    expect(reloaded.preFlashSettingsMatch(first, info, 1)).toBe(true);
    savePreFlashSettings(snap, info, now, 2);
    clearPreFlashSettings(first);
    const second = loadPreFlashSettings(now)!;
    expect(second.id).not.toBe(first.id);
    clearPreFlashSettings(second);
    expect(loadPreFlashSettings(now)).toBeNull();
  });

  it("never promises a saved backup when browser storage is blocked", () => {
    vi.stubGlobal("localStorage", { setItem() { throw new Error("blocked"); } });
    expect(savePreFlashSettings(snapshotOf(settings()), info)).toBe(false);
    expect(loadPreFlashSettings()).toBeNull();
  });

  it("restores only after explicit action on a reconnected simulated pair", async () => {
    const before = new RaceClient(new DemoTransport("865.8"));
    const device = new YfyDevice(before);
    const start = await device.handshakeAndRead();
    const current = await device.setGameMode(!start.settings.gameMode);
    const snap = capturePreFlashSettings({ ...start.info, serial: info.serial }, current);
    expect(snap.dsp).toBeUndefined();
    expect(snap.customPeqSlots).toBeUndefined();
    expect(savePreFlashSettings(snap, { ...start.info, serial: info.serial }, Date.now(), 1)).toBe(true);
    await before.close();

    const after = new RaceClient(new DemoTransport("865.8"));
    const fresh = new YfyDevice(after);
    const reset = await fresh.handshakeAndRead();
    const writes = vi.spyOn(after, "sendRaw");
    const saved = loadPreFlashSettings()!;
    expect(preFlashSettingsMatch(saved, { ...reset.info, serial: info.serial }, 2)).toBe(true);
    expect(settingsResetReport(saved.snapshot, reset.settings, reset.info.bluetoothName).reset).toContain("gameMode");
    expect(writes).not.toHaveBeenCalled();
    const result = await restoreYfySettingsBackup(saved.snapshot, fresh, after, new PeqController(after, "ab157x"));
    expect(result.failed).toEqual([]);
    expect(result.settings.gameMode).toBe(current.gameMode);
    await after.close();
  });

  it("ignores a stored value that is not a valid backup", () => {
    store.set("studio.settingsBeforeUpdate", JSON.stringify({ savedAt: Date.now(), snapshot: { format: "x" } }));
    expect(loadPreFlashSettings()).toBeNull();
  });
});

describe("wiring", () => {
  it("saves the settings before a firmware update and offers the restore on two tabs", () => {
    const fw = fs.readFileSync("src/tabs/FirmwareTab.tsx", "utf8");
    const capture = fw.indexOf("capturePreFlashSettings(yfy.info, yfy.settings)");
    const save = fw.indexOf("savePreFlashSettings(snapshot, yfy.info, Date.now(), yfy.id)");
    const flash = fw.indexOf("await flashTwsFota(");
    expect(capture).toBeGreaterThan(0);
    expect(flash).toBeGreaterThan(capture);
    const commit = fw.indexOf("await commit()", flash);
    expect(commit).toBeGreaterThan(flash);
    expect(save).toBeGreaterThan(commit);
    expect(fw).toContain('yfy.kind !== "demo" && pkg && !isRofsOnlyFotaPackage(pkg)');
    expect(fw).toMatch(/<PostFlashRestore \/>/);
    expect(fs.readFileSync("src/tabs/ControlsTab.tsx", "utf8")).toMatch(/<PostFlashRestore className=/);
  });
});
