import { describe, expect, it, vi } from "vitest";
import {
  NVKEY_A2DP_LATENCY,
  NVKEY_ANC_STATUS,
  NVKEY_CHIME_VOLUME,
  readA2dpLatency,
  readAncRuntimeGain,
  readChimeVolume,
  setAncRuntimeGain,
  setChimeVolume,
  writeA2dpLatency,
} from "./dspControls";
import {
  PEQ_NVKEY_AB157X,
  PeqController,
  buildSavePeqCoefPayload,
  createDefaultBands,
  upsertPeqSubsetNvkey,
} from "./peq";
import { RACE_CMD, RaceClient } from "./race";
import {
  SETTINGS_BACKUP_FORMAT,
  captureYfySettingsBackup,
  isValidAirohaPeqBlob,
  parseSettingsBackup,
  restoreYfySettingsBackup,
  serializeSettingsBackup,
} from "./settingsBackup";
import { DemoTransport } from "./transport";
import { YfyDevice, YFY_PROJECT_MAX_1MIC, type YfyCapabilities } from "./yfy";

describe("Pre-flash settings backup & post-flash restore", () => {
  it("captures, validates, and restores YFY settings, DSP NVKEYs, custom PEQ, and BT name after NVDM reset", async () => {
    const srcTransport = new DemoTransport("865.8");
    const srcRace = new RaceClient(srcTransport);
    const srcYfy = new YfyDevice(srcRace);
    const srcPeq = new PeqController(srcRace, "ab157x");
    const { info } = await srcYfy.handshakeAndRead();
    const srcPeer = await srcRace.getPeerDestination();

    // Customize earbuds before flashing
    await srcYfy.setCaseChime(false);
    await srcYfy.setGameMode(true);
    await srcYfy.setPressTiming(1, 2);
    await srcYfy.setPressSensitivity("L", 85);
    await srcYfy.setBluetoothName("Shad’s AirPods Pro");
    await writeA2dpLatency(srcRace, srcPeer, { normalMs: 120, gameMs: 80 });
    await setChimeVolume(srcRace, srcPeer, 9);
    await setAncRuntimeGain(srcRace, srcPeer, {
      ancGainDb: 1.5,
      passthruGainDb: -2.0,
      persist: true,
    });
    const customBands = createDefaultBands([2, 1.5, 0.5, -1, -0.5, 0.5, 1.5, 1, 0.5, 1]);
    await srcPeq.saveCustomSlotDetailed(1, customBands, undefined, { activate: true });
    await srcYfy.setEqPreset(1);

    const backup = await captureYfySettingsBackup(srcYfy, srcRace, srcPeq, {
      ...info,
      bluetoothName: "Shad’s AirPods Pro",
    });

    expect(backup.format).toBe(SETTINGS_BACKUP_FORMAT);
    expect(backup.device.chipFamily).toBe("ab157x");
    expect(backup.device.bluetoothName).toBe("Shad’s AirPods Pro");
    expect(backup.settings.caseChime).toBe(false);
    expect(backup.settings.gameMode).toBe(true);
    expect(backup.settings.pressSpeed).toBe(1);
    expect(backup.settings.holdDuration).toBe(2);
    expect(backup.settings.pressSensitivityL).toBe(85);
    expect(backup.settings.eqPresetIndex).toBe(1);
    expect(backup.dsp?.a2dpLatency).toEqual({ normalMs: 120, gameMs: 80 });
    expect(backup.dsp?.chimeVolumeLevel).toBe(9);
    expect(backup.dsp?.ancRuntimeGain).toEqual({
      ancGainDb: 1.5,
      passthruGainDb: -2.0,
    });
    expect(backup.customPeqSlots).toHaveLength(1);
    expect(backup.customPeqSlots?.[0].slot).toBe(1);

    // Round-trip serialize -> parse
    const parsed = parseSettingsBackup(serializeSettingsBackup(backup));
    expect(parsed).toEqual(backup);
    await srcRace.close();

    // Fresh "post-flash" earbuds with reset NVDM defaults
    const dstTransport = new DemoTransport("865.8");
    const dstRace = new RaceClient(dstTransport);
    const dstYfy = new YfyDevice(dstRace);
    const dstPeq = new PeqController(dstRace, "ab157x");
    await dstYfy.handshakeAndRead();

    const firstRestore = await restoreYfySettingsBackup(
      parsed,
      dstYfy,
      dstRace,
      dstPeq,
    );
    expect(firstRestore.failed).toEqual([]);
    expect(firstRestore.settings.caseChime).toBe(false);
    expect(firstRestore.settings.gameMode).toBe(true);
    expect(firstRestore.settings.pressSpeed).toBe(1);
    expect(firstRestore.settings.holdDuration).toBe(2);
    expect(firstRestore.settings.pressSensitivityL).toBe(85);
    expect(firstRestore.settings.eqPresetIndex).toBe(1);
    expect(firstRestore.bluetoothNameRestored).toBe("Shad’s AirPods Pro");
    expect(firstRestore.restored).toContain("Custom EQ Slot 1");
    expect(firstRestore.restored).toContain("A2DP latency");
    expect(firstRestore.restored).toContain("Chime volume");
    expect(firstRestore.restored).toContain("ANC / Transparency gain trim");

    // Verify DSP NVKEYs and custom PEQ actually landed on target
    expect(await readA2dpLatency(dstRace)).toMatchObject({
      normalMs: 120,
      gameMs: 80,
    });
    expect((await readChimeVolume(dstRace)).level).toBe(9);
    expect(await readAncRuntimeGain(dstRace)).toMatchObject({
      ancGainDb: 1.5,
      passthruGainDb: -2.0,
    });
    expect(
      await dstRace.readNvkey(PEQ_NVKEY_AB157X.customCoefBase, 1200),
    ).toBeTruthy();

    // Second restore is completely idempotent (zero redundant writes)
    const secondRestore = await restoreYfySettingsBackup(
      parsed,
      dstYfy,
      dstRace,
      dstPeq,
    );
    expect(secondRestore.failed).toEqual([]);
    expect(secondRestore.restored).toEqual([]);
    expect(secondRestore.unchanged).toContain("Case Chime");
    expect(secondRestore.unchanged).toContain("A2DP latency");
    expect(secondRestore.unchanged).toContain("Custom EQ Slot 1");
    expect(secondRestore.unchanged).toContain("Bluetooth Name");

    // Sanity-check NVKEYs remain populated
    expect(await dstRace.readNvkey(NVKEY_A2DP_LATENCY, 1200)).toBeTruthy();
    expect(await dstRace.readNvkey(NVKEY_CHIME_VOLUME, 1200)).toBeTruthy();
    expect(await dstRace.readNvkey(NVKEY_ANC_STATUS, 1200)).toBeTruthy();

    await dstRace.close();
  });

  it("skips raw custom PEQ NVKEY writes when backup chipFamily mismatches target device", async () => {
    const transport = new DemoTransport("865.8");
    const race = new RaceClient(transport);
    const yfy = new YfyDevice(race);
    const peq = new PeqController(race, "ab157x");
    await yfy.handshakeAndRead();

    const validPeqHex = Array.from(
      buildSavePeqCoefPayload(createDefaultBands([1, 0, 0, 0, 0, 0, 0, 0, 0, 0])),
      (b) => b.toString(16).padStart(2, "0"),
    ).join("");

    const ab1562Backup = parseSettingsBackup(
      JSON.stringify({
        format: SETTINGS_BACKUP_FORMAT,
        version: 1,
        createdAt: "2026-12-13T12:00:00.000Z",
        device: {
          chipset: "yfy",
          chipFamily: "ab1562",
          firmwareVersion: "V152.6.22.23",
          sdkVersion: null,
          modelNumber: null,
          bluetoothName: null,
        },
        settings: { caseChime: false },
        customPeqSlots: [{ slot: 1, coefHex: validPeqHex }],
      }),
    );

    const res = await restoreYfySettingsBackup(ab1562Backup, yfy, race, peq);
    expect(res.failed).toEqual([]);
    expect(res.restored).toContain("Case Chime");
    expect(res.skipped.some((s) => s.includes("chip mismatch"))).toBe(true);
    expect(
      (await race.readNvkey(PEQ_NVKEY_AB157X.customCoefBase, 1200))?.length ?? 0,
    ).toBe(0);

    await race.close();
  });

  async function slotBackup(count: number) {
    const race = new RaceClient(new DemoTransport("865.8"));
    const yfy = new YfyDevice(race);
    const peq = new PeqController(race, "ab157x");
    const { info } = await yfy.handshakeAndRead();
    for (let slot = 1; slot <= count; slot++) await peq.saveCustomSlot(slot, createDefaultBands());
    const backup = await captureYfySettingsBackup(yfy, race, peq, info);
    return { race, yfy, peq, backup };
  }

  async function resetToFactoryGroups(race: RaceClient) {
    let groups: Uint8Array | null = null;
    for (let i = 0; i < 4; i++) {
      groups = upsertPeqSubsetNvkey(groups, PEQ_NVKEY_AB157X.coefBase + i).bytes;
    }
    await race.writeNvkey(PEQ_NVKEY_AB157X.groupBase, groups!);
    return groups;
  }

  it("can activate a newly registered group beyond the reported preset count", async () => {
    const { race, yfy, peq, backup } = await slotBackup(1);
    backup.settings = { eqPresetIndex: 5 };

    // Four factory groups, with the fifth group added during restore.
    await resetToFactoryGroups(race);
    const result = await restoreYfySettingsBackup(backup, yfy, race, peq);
    expect(result.restored).toContain("Active EQ Preset");
    expect(result.settings.eqPresetIndex).toBe(5);
    await race.close();
  });

  it("selects a group that is already registered when the custom slots are not restored", async () => {
    const race = new RaceClient(new DemoTransport("865.8"));
    const yfy = new YfyDevice(race);
    const peq = new PeqController(race, "ab157x");
    const { info } = await yfy.handshakeAndRead();
    const backup = await captureYfySettingsBackup(yfy, race, peq, info);
    // Four factory groups plus a custom one registered before this restore.
    let groups: Uint8Array | null = null;
    for (let i = 0; i < 4; i++) {
      groups = upsertPeqSubsetNvkey(groups, PEQ_NVKEY_AB157X.coefBase + i).bytes;
    }
    groups = upsertPeqSubsetNvkey(groups, PEQ_NVKEY_AB157X.customCoefBase).bytes;
    await race.writeNvkey(PEQ_NVKEY_AB157X.groupBase, groups);
    const write = vi.spyOn(race, "writeNvkey");

    backup.settings = { eqPresetIndex: 5 };
    const known = await restoreYfySettingsBackup(backup, yfy, race, peq, {
      restoreCustomPeq: false,
    });
    expect(known.restored).toContain("Active EQ Preset");
    expect(known.settings.eqPresetIndex).toBe(5);

    // A group the earbuds' list does not hold stays refused.
    backup.settings = { eqPresetIndex: 6 };
    const unknown = await restoreYfySettingsBackup(backup, yfy, race, peq, {
      restoreCustomPeq: false,
    });
    expect(unknown.skipped).toContain("Active EQ Preset");
    expect(unknown.settings.eqPresetIndex).toBe(5);
    expect(write).not.toHaveBeenCalledWith(PEQ_NVKEY_AB157X.groupBase, expect.anything());
    await race.close();
  });

  async function partialRestore() {
    const { race, yfy, peq, backup } = await slotBackup(2);
    backup.settings = { eqPresetIndex: 5 };
    const groups = await resetToFactoryGroups(race);
    const read = race.readNvkey.bind(race);
    let fail = true;
    vi.spyOn(race, "readNvkey").mockImplementation((id) => {
      if (fail && id === PEQ_NVKEY_AB157X.audioPath) {
        fail = false;
        return Promise.reject(new Error("Timeout"));
      }
      return read(id);
    });

    const partial = await restoreYfySettingsBackup(backup, yfy, race, peq);
    expect(partial.skipped).toContain("Custom EQ Slot 2");
    expect(partial.skipped).toContain("Active EQ Preset");
    expect(await read(PEQ_NVKEY_AB157X.groupBase)).toEqual(groups);
    return { race, yfy, peq, backup };
  }

  it("keeps a failed slot's position free until restore can retry in order", async () => {
    const { race, yfy, peq, backup } = await partialRestore();
    const retry = await restoreYfySettingsBackup(backup, yfy, race, peq);
    expect(retry.settings.eqPresetIndex).toBe(5);
    const list = await race.readNvkey(PEQ_NVKEY_AB157X.groupBase);
    expect(upsertPeqSubsetNvkey(list, PEQ_NVKEY_AB157X.customCoefBase)).toMatchObject({
      groupIndex: 5, added: false,
    });
    await race.close();
  });

  it("skips an ambiguous selection if a manual save took the missing group before retry", async () => {
    const { race, yfy, peq, backup } = await partialRestore();
    const saved = await peq.saveCustomSlotDetailed(2, createDefaultBands());
    expect(saved.groupIndex).toBe(5);
    const select = vi.spyOn(peq, "setGroupIndex");
    const retry = await restoreYfySettingsBackup(backup, yfy, race, peq);
    expect(retry.skipped).toContain("Active EQ Preset");
    expect(select).not.toHaveBeenCalled();
    const list = await race.readNvkey(PEQ_NVKEY_AB157X.groupBase);
    expect(upsertPeqSubsetNvkey(list, PEQ_NVKEY_AB157X.customCoefBase)).toMatchObject({
      groupIndex: 6, added: false,
    });
    await race.close();
  });

  it("skips a numeric selection shifted by an unrelated slot before retry", async () => {
    const { race, yfy, peq, backup } = await partialRestore();
    backup.settings.eqPresetIndex = 6;
    await peq.saveCustomSlot(3, createDefaultBands());
    const retry = await restoreYfySettingsBackup(backup, yfy, race, peq);
    expect(retry.skipped).toContain("Active EQ Preset");
    expect(retry.settings.eqPresetIndex).not.toBe(6);
    await race.close();
  });

  it("counts interleaved phases of the same group only once", async () => {
    const { race, yfy, peq, backup } = await slotBackup(3);
    backup.settings = { eqPresetIndex: 1 };
    await race.writeNvkey(PEQ_NVKEY_AB157X.groupBase, new Uint8Array([
      2, 0,
      2, 0, 0, 0, 0x2c, 0xe4, 1, 0, 0x2e, 0xe4,
      1, 0, 0, 0, 0x2d, 0xe4,
    ]));
    const result = await restoreYfySettingsBackup(backup, yfy, race, peq);
    expect(result.skipped).not.toContain("Active EQ Preset");
    expect(result.settings.eqPresetIndex).toBe(1);
    await race.close();
  });

  it("keeps restoring later slots after a locally committed group fails to relay", async () => {
    const { race, yfy, peq, backup } = await slotBackup(2);
    backup.settings = { eqPresetIndex: 5 };
    await resetToFactoryGroups(race);
    const relay = race.relayFrame.bind(race);
    const spy = vi.spyOn(race, "relayFrame").mockImplementation((...args) => {
      if (args[2] === RACE_CMD.NVKEY_WRITE) {
        spy.mockRestore();
        return Promise.reject(new Error("Partner rejected the setting."));
      }
      return relay(...args);
    });
    const result = await restoreYfySettingsBackup(backup, yfy, race, peq);
    expect(result.failed).toContainEqual(expect.objectContaining({ item: "Custom EQ Slot 1" }));
    expect(result.restored).toContain("Custom EQ Slot 2");
    expect(result.skipped).toContain("Active EQ Preset");
    await race.close();
  });

  it("only allows a shared group after both phases restore successfully", async () => {
    const { race, yfy, peq, backup } = await slotBackup(2);
    backup.settings = { eqPresetIndex: 1 };
    const map = PEQ_NVKEY_AB157X;
    await race.writeNvkey(map.groupBase, new Uint8Array([
      1, 0, 2, 0, 0, 0, 0x2c, 0xe4, 1, 0, 0x2d, 0xe4,
    ]));
    const read = race.readNvkey.bind(race);
    let paths = 0;
    vi.spyOn(race, "readNvkey").mockImplementation((id) =>
      id === map.audioPath && ++paths === 2 ? Promise.resolve(null) : read(id),
    );
    const result = await restoreYfySettingsBackup(backup, yfy, race, peq);
    expect(result.unchanged).toContain("Custom EQ Slot 1");
    expect(result.failed).toContainEqual(expect.objectContaining({ item: "Custom EQ Slot 2" }));
    expect(result.skipped).toContain("Active EQ Preset");

    const retry = await restoreYfySettingsBackup(backup, yfy, race, peq);
    expect(retry.skipped).not.toContain("Active EQ Preset");
    expect(retry.settings.eqPresetIndex).toBe(1);
    await race.close();
  });

  it("prevents a save from overwriting an overlapping restore and releases the guard", async () => {
    const { race, yfy, peq, backup } = await slotBackup(1);
    const restore = restoreYfySettingsBackup(backup, yfy, race, peq);
    await expect(peq.saveCustomSlot(2, createDefaultBands())).rejects.toThrow(/in progress/i);
    await restore;
    expect(await peq.saveCustomSlot(2, createDefaultBands())).toBe(true);
    await race.close();
  });

  it("reports an unreadable EQ group without replacing it or blocking other settings", async () => {
    const { race, yfy, peq, backup } = await slotBackup(1);
    backup.settings = { caseChime: false, eqPresetIndex: 15 };
    const activate = vi.spyOn(peq, "setGroupIndex");
    const select = vi.spyOn(yfy, "setEqPreset");
    const read = race.readNvkey.bind(race);
    vi.spyOn(race, "readNvkey").mockImplementation((id) =>
      id === PEQ_NVKEY_AB157X.groupBase ? Promise.resolve(null) : read(id),
    );
    const write = vi.spyOn(race, "writeNvkey");

    const result = await restoreYfySettingsBackup(backup, yfy, race, peq);
    expect(result.failed).toContainEqual(expect.objectContaining({ item: "Custom EQ Slot 1" }));
    expect(result.restored).toContain("Case Chime");
    expect(write).not.toHaveBeenCalledWith(PEQ_NVKEY_AB157X.groupBase, expect.anything());
    expect(activate).not.toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();
    expect(result.skipped).toContain("Active EQ Preset");
    await race.close();
  });

  it("reports silent firmware rejections (e.g. unpatched 865.10 popup) in failed[] instead of restored[]", async () => {
    const transport = new DemoTransport("865.10");
    const race = new RaceClient(transport);
    const yfy = new YfyDevice(race);
    const peq = new PeqController(race, "ab157x");
    await yfy.handshakeAndRead();

    const backup = parseSettingsBackup(
      JSON.stringify({
        format: SETTINGS_BACKUP_FORMAT,
        version: 1,
        createdAt: "2026-12-13T12:00:00.000Z",
        device: { chipset: "yfy", chipFamily: "ab157x", bluetoothName: null },
        settings: { popupEnabled: false },
      }),
    );

    const res = await restoreYfySettingsBackup(backup, yfy, race, peq);
    expect(res.restored).not.toContain("iOS Connect Popup");
    expect(res.failed.some((f) => f.item === "iOS Connect Popup")).toBe(true);
    await race.close();
  });

  it("rejects malformed, out-of-range, or invalid Airoha PEQ header blobs in backup files", () => {
    expect(isValidAirohaPeqBlob(new Uint8Array([0x01, 0x00, 0x02, 0x00, 0x03, 0x00, 0x04, 0x00, 0x05, 0x00, 0x06, 0x00, 0x07, 0x00, 0x08, 0x00]))).toBe(false);
    expect(isValidAirohaPeqBlob(buildSavePeqCoefPayload(createDefaultBands()))).toBe(true);

    expect(() => parseSettingsBackup("not json")).toThrow(/valid JSON/);
    expect(() =>
      parseSettingsBackup(JSON.stringify({ format: "other", version: 1 })),
    ).toThrow(/Unsupported backup format/);
    expect(() =>
      parseSettingsBackup(
        JSON.stringify({
          format: SETTINGS_BACKUP_FORMAT,
          version: 1,
          createdAt: "2026-12-13T12:00:00.000Z",
          device: { chipset: "yfy", chipFamily: "ab157x", bluetoothName: null },
          settings: { ancMode: "bogus" },
        }),
      ),
    ).toThrow(/Invalid ancMode/);
    expect(() =>
      parseSettingsBackup(
        JSON.stringify({
          format: SETTINGS_BACKUP_FORMAT,
          version: 1,
          createdAt: "2026-12-13T12:00:00.000Z",
          device: { chipset: "yfy", chipFamily: "ab157x", bluetoothName: null },
          settings: {},
          dsp: { chimeVolumeLevel: 99 },
        }),
      ),
    ).toThrow(/chimeVolumeLevel/);
    expect(() =>
      parseSettingsBackup(
        JSON.stringify({
          format: SETTINGS_BACKUP_FORMAT,
          version: 1,
          createdAt: "2026-12-13T12:00:00.000Z",
          device: { chipset: "yfy", chipFamily: "ab157x", bluetoothName: null },
          settings: {},
          customPeqSlots: [{ slot: 1, coefHex: "zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz" }],
        }),
      ),
    ).toThrow(/Invalid hex/);
    // Syntactically valid hex but corrupted Airoha PEQ header must be rejected before flash write
    expect(() =>
      parseSettingsBackup(
        JSON.stringify({
          format: SETTINGS_BACKUP_FORMAT,
          version: 1,
          createdAt: "2026-12-13T12:00:00.000Z",
          device: { chipset: "yfy", chipFamily: "ab157x", bluetoothName: null },
          settings: {},
          customPeqSlots: [{ slot: 1, coefHex: "01000200030004000500060007000800" }],
        }),
      ),
    ).toThrow(/Airoha binary header validation/);
  });
});

describe("Backup name restore on a single-unit AirPods Max", () => {
  it("restores the name without a partner, then reports it unchanged", async () => {
    const srcRace = new RaceClient(new DemoTransport("865.8"));
    const srcYfy = new YfyDevice(srcRace);
    const srcPeq = new PeqController(srcRace, "ab157x");
    const { info } = await srcYfy.handshakeAndRead();
    const backup = await captureYfySettingsBackup(srcYfy, srcRace, srcPeq, {
      ...info,
      bluetoothName: "Studio Max",
    });
    await srcRace.close();

    const dstRace = new RaceClient(new DemoTransport("865.8"));
    const dstYfy = new YfyDevice(dstRace);
    const dstPeq = new PeqController(dstRace, "ab157x");
    await dstYfy.handshakeAndRead();
    const caps = {
      ...(dstYfy.capabilities ?? {}),
      projectId: YFY_PROJECT_MAX_1MIC,
      isAirPodsMax: true,
    } as YfyCapabilities;
    vi.spyOn(dstYfy, "capabilities", "get").mockReturnValue(caps);
    vi.spyOn(dstRace, "getPeerDestination").mockResolvedValue(null);

    const first = await restoreYfySettingsBackup(backup, dstYfy, dstRace, dstPeq);
    expect(first.failed.map((f) => f.item)).not.toContain("Bluetooth Name");
    expect(first.bluetoothNameRestored).toBe("Studio Max");
    const second = await restoreYfySettingsBackup(backup, dstYfy, dstRace, dstPeq);
    expect(second.unchanged).toContain("Bluetooth Name");
    await dstRace.close();
  });
});
