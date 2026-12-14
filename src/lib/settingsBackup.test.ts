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
import { RaceClient, RaceTimeoutError, RACE_CMD } from "./race";
import {
  SETTINGS_BACKUP_FORMAT,
  captureYfySettingsBackup,
  isValidAirohaPeqBlob,
  parseSettingsBackup,
  restoreYfySettingsBackup,
  serializeSettingsBackup,
} from "./settingsBackup";
import { verifyInstalledFirmware } from "./firmwareVerify";
import { DemoTransport } from "./transport";
import { YfyDevice } from "./yfy";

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

  it.each([
    { failFirst: false, secondSlot: false, active: true },
    { failFirst: true, secondSlot: false, active: false },
    { failFirst: true, secondSlot: true, active: true },
  ])("checks restored group activation (relay failure: $failFirst, second slot: $secondSlot)", async ({ failFirst, secondSlot, active }) => {
    const transport = new DemoTransport("865.8");
    const race = new RaceClient(transport);
    const yfy = new YfyDevice(race);
    const peq = new PeqController(race, "ab157x");
    const { info } = await yfy.handshakeAndRead();
    await peq.saveCustomSlot(1, createDefaultBands());
    if (secondSlot) await peq.saveCustomSlot(2, createDefaultBands());
    const backup = await captureYfySettingsBackup(yfy, race, peq, info);
    backup.settings = { eqPresetIndex: 5 };

    // Four factory groups, with the fifth group added during restore.
    let groups: Uint8Array | null = null;
    for (let i = 0; i < 4; i++) {
      groups = upsertPeqSubsetNvkey(groups, PEQ_NVKEY_AB157X.coefBase + i).bytes;
    }
    const key = PEQ_NVKEY_AB157X.groupBase;
    await race.writeNvkey(key, groups!);
    transport.peerNvkeys.set(key, groups!);
    if (failFirst) {
      const relay = race.relayFrame.bind(race);
      const spy = vi.spyOn(race, "relayFrame").mockImplementation((...args) => {
        if (args[2] === RACE_CMD.NVKEY_WRITE) {
          spy.mockRestore();
          return Promise.reject(new Error("Partner rejected the setting."));
        }
        return relay(...args);
      });
    }
    const restore = restoreYfySettingsBackup(backup, yfy, race, peq);
    await expect(peq.saveCustomSlot(3, createDefaultBands())).rejects.toThrow(/in progress/i);
    const result = await restore;
    if (active) {
      expect(result.failed).toEqual([]);
      expect(result.restored).toContain("Custom EQ Slot 1");
      expect(result.restored).toContain("Active EQ Preset");
      expect(result.settings.eqPresetIndex).toBe(5);
    } else {
      expect(result.failed).toContainEqual({
        item: "Custom EQ Slot 1",
        error: "Partner rejected the setting.",
      });
      expect(result.skipped).toContain("Active EQ Preset");
      expect(result.settings.eqPresetIndex).not.toBe(5);
      expect(transport.peerNvkeys.get(key)).toEqual(groups);
      const retry = await restoreYfySettingsBackup(backup, yfy, race, peq);
      expect(retry.failed).toEqual([]);
      expect(retry.restored).toContain("Custom EQ Slot 1");
      expect(retry.settings.eqPresetIndex).toBe(5);
    }
    expect(transport.peerNvkeys.get(key)).toEqual(await race.readNvkey(key));
    await race.close();
  });

  it("restores offline groups in registration order even when slot numbers are reversed", async () => {
    const transport = new DemoTransport("865.8");
    const race = new RaceClient(transport);
    const yfy = new YfyDevice(race);
    const peq = new PeqController(race, "ab157x");
    const { info } = await yfy.handshakeAndRead();
    vi.spyOn(race, "getPeerDestination").mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    await peq.saveCustomSlot(2, createDefaultBands());
    await peq.saveCustomSlot(1, createDefaultBands());
    const backup = await captureYfySettingsBackup(yfy, race, peq, info);
    const result = await restoreYfySettingsBackup(backup, yfy, race, peq);
    expect(result.failed).toEqual([]);
    const { groupBase, customCoefBase } = PEQ_NVKEY_AB157X;
    for (const key of [groupBase, customCoefBase, customCoefBase + 1]) {
      expect(transport.peerNvkeys.get(key)).toEqual(await race.readNvkey(key));
    }
    await race.close();
  });

  it.each([false, true])("confirms a lost group reply (later unchanged slot: %s)", async (laterSlot) => {
    const transport = new DemoTransport("865.8");
    const race = new RaceClient(transport);
    const yfy = new YfyDevice(race);
    const peq = new PeqController(race, "ab157x");
    const { info } = await yfy.handshakeAndRead();
    await peq.saveCustomSlot(1, createDefaultBands());
    await peq.saveCustomSlot(2, createDefaultBands());
    const backup = await captureYfySettingsBackup(yfy, race, peq, info);
    if (!laterSlot) backup.customPeqSlots = backup.customPeqSlots!.filter((slot) => slot.slot === 1);
    backup.settings = { eqPresetIndex: 6 };
    const { groupBase, coefBase, customCoefBase } = PEQ_NVKEY_AB157X;
    let groups: Uint8Array | null = null;
    for (const key of [coefBase, coefBase + 1, coefBase + 2, coefBase + 3, customCoefBase + 1]) {
      groups = upsertPeqSubsetNvkey(groups, key).bytes;
    }
    await race.writeNvkey(groupBase, groups!);
    transport.peerNvkeys.set(groupBase, groups!);
    const relay = race.relayFrame.bind(race);
    const spy = vi.spyOn(race, "relayFrame").mockImplementation(async (...args) => {
      const reply = await relay(...args);
      if (args[2] === RACE_CMD.NVKEY_WRITE) {
        spy.mockRestore();
        throw new Error("Timeout");
      }
      return reply;
    });
    const result = await restoreYfySettingsBackup(backup, yfy, race, peq);
    expect(result.failed).toEqual([]);
    expect(result.restored).toContain("Custom EQ Slot 1");
    if (laterSlot) expect(result.unchanged).toContain("Custom EQ Slot 2");
    expect(result.settings.eqPresetIndex).toBe(6);
    await race.close();
  });

  it("repairs missing partner coefficients even when the agent slot is unchanged", async () => {
    const transport = new DemoTransport("865.8");
    const race = new RaceClient(transport);
    const yfy = new YfyDevice(race);
    const peq = new PeqController(race, "ab157x");
    const { info } = await yfy.handshakeAndRead();
    await peq.saveCustomSlot(1, createDefaultBands());
    const backup = await captureYfySettingsBackup(yfy, race, peq, info);
    const key = PEQ_NVKEY_AB157X.customCoefBase;
    transport.peerNvkeys.delete(key);
    const result = await restoreYfySettingsBackup(backup, yfy, race, peq);
    expect(result.restored).toContain("Custom EQ Slot 1");
    expect(transport.peerNvkeys.get(key)).toEqual(await race.readNvkey(key));
    await race.close();
  });

  it.each(["settings only", "partial backup", "missing partner group", "different coefficients", "extra phase"])(
    "verifies an existing out-of-count preset without rewriting slots (%s)",
    async (scenario) => {
      const transport = new DemoTransport("865.8");
      const race = new RaceClient(transport);
      const yfy = new YfyDevice(race);
      const peq = new PeqController(race, "ab157x");
      const { info } = await yfy.handshakeAndRead();
      const { groupBase, coefBase, customCoefBase } = PEQ_NVKEY_AB157X;
      let groups: Uint8Array | null = null;
      for (let i = 0; i < 4; i++) groups = upsertPeqSubsetNvkey(groups, coefBase + i).bytes;
      await race.writeNvkey(groupBase, groups!);
      transport.peerNvkeys.set(groupBase, groups!);
      await peq.saveCustomSlot(1, createDefaultBands());
      const backup = await captureYfySettingsBackup(yfy, race, peq, info);
      backup.settings = { eqPresetIndex: 5 };
      delete backup.dsp;
      if (scenario === "partial backup") delete backup.customPeqSlots;
      if (scenario === "missing partner group") transport.peerNvkeys.set(groupBase, groups!);
      if (scenario === "different coefficients") {
        transport.peerNvkeys.set(customCoefBase, buildSavePeqCoefPayload(createDefaultBands(), -2));
      }
      if (scenario === "extra phase") {
        const original = transport.peerNvkeys.get(groupBase)!;
        const extended = new Uint8Array([...original, 1, 0, 0x2d, 0xe4]);
        extended[original.length - 6] = 2;
        transport.peerNvkeys.set(groupBase, extended);
      }
      const write = vi.spyOn(race, "writeNvkey");
      const result = await restoreYfySettingsBackup(backup, yfy, race, peq, {
        restoreCustomPeq: scenario === "partial backup",
        restoreBluetoothName: false,
      });
      expect(write).not.toHaveBeenCalled();
      if (scenario === "settings only" || scenario === "partial backup") {
        expect(result.settings.eqPresetIndex).toBe(5);
      } else {
        expect(result.skipped).toContain("Active EQ Preset");
      }
      await race.close();
    },
  );

  it("does not export an incomplete backup or start unverifiable operations after a read timeout", async () => {
    const race = new RaceClient(new DemoTransport("865.8"));
    const yfy = new YfyDevice(race);
    const peq = new PeqController(race, "ab157x");
    const { info } = await yfy.handshakeAndRead();
    const read = race.readNvkey.bind(race);
    vi.spyOn(race, "readNvkey").mockImplementation((key, timeout) => {
      if (key === PEQ_NVKEY_AB157X.customCoefBase) {
        vi.spyOn(race, "waitFor").mockRejectedValueOnce(new RaceTimeoutError("Read timeout"));
      }
      return read(key, timeout);
    });
    await expect(captureYfySettingsBackup(yfy, race, peq, info)).rejects.toThrow(/reconnect/i);
    const send = vi.spyOn(race, "sendRaw");
    await expect(yfy.setSerial("ABC123")).rejects.toThrow(/reconnect/i);
    expect(send.mock.calls.some(([frame]) => (frame[4] | (frame[5] << 8)) === RACE_CMD.NVKEY_WRITE)).toBe(false);
    await expect(verifyInstalledFirmware(race)).rejects.toThrow(/reconnect/i);
    await race.close();
  });

  it("reports an unconfirmed serial write when its verification read fails", async () => {
    const race = new RaceClient(new DemoTransport("865.8"));
    const yfy = new YfyDevice(race);
    await yfy.handshakeAndRead();
    vi.spyOn(race, "readNvkey").mockRejectedValueOnce(new RaceTimeoutError("Read timeout"));
    await expect(yfy.setSerial("ABC123")).rejects.toThrow(/may have changed.*reconnect/i);
    await race.close();
  });

  it("stops preset writes after a partner read timeout can leave an unkeyed reply in flight", async () => {
    const transport = new DemoTransport("865.8");
    const race = new RaceClient(transport);
    const yfy = new YfyDevice(race);
    const peq = new PeqController(race, "ab157x");
    const { info } = await yfy.handshakeAndRead();
    await peq.saveCustomSlot(1, createDefaultBands());
    await peq.saveCustomSlot(2, createDefaultBands());
    const backup = await captureYfySettingsBackup(yfy, race, peq, info);
    backup.settings = { caseChime: false };
    delete backup.dsp;
    const { customCoefBase, groupBase } = PEQ_NVKEY_AB157X;
    const original = transport.peerNvkeys.get(groupBase)!.slice();
    const read = race.readPeerNvkey.bind(race);
    vi.spyOn(race, "readPeerNvkey").mockImplementation(async (key, peer) => {
      if (key === customCoefBase) {
        vi.spyOn(race, "waitFor").mockImplementationOnce(async () => {
          throw new RaceTimeoutError("RACE response timed out after 2500ms");
        });
      }
      return read(key, peer);
    });
    const result = await restoreYfySettingsBackup(backup, yfy, race, peq);
    expect(result.restored).toContain("Case Chime");
    expect(result.failed).toContainEqual(expect.objectContaining({
      item: "Custom EQ Slot 2", error: expect.stringMatching(/reconnect/i),
    }));
    await expect(peq.saveCustomSlot(1, createDefaultBands())).rejects.toThrow(/reconnect/i);
    expect(transport.peerNvkeys.get(groupBase)).toEqual(original);
    await race.close();
  });

  it("confirms a local group registration after a lost single-bud write reply", async () => {
    const race = new RaceClient(new DemoTransport("865.8"));
    const yfy = new YfyDevice(race);
    const peq = new PeqController(race, "ab157x");
    const { info } = await yfy.handshakeAndRead();
    await peq.saveCustomSlot(1, createDefaultBands());
    const backup = await captureYfySettingsBackup(yfy, race, peq, info);
    backup.settings = { eqPresetIndex: 5 };
    const { groupBase, coefBase } = PEQ_NVKEY_AB157X;
    let groups: Uint8Array | null = null;
    for (let i = 0; i < 4; i++) groups = upsertPeqSubsetNvkey(groups, coefBase + i).bytes;
    await race.writeNvkey(groupBase, groups!);
    vi.spyOn(race, "getPeerDestination").mockResolvedValue(null);
    const write = race.writeNvkey.bind(race);
    vi.spyOn(race, "writeNvkey").mockImplementation(async (key, bytes) => {
      const ok = await write(key, bytes);
      if (key === groupBase) throw new RaceTimeoutError("RACE response timed out after 1800ms");
      return ok;
    });
    const result = await restoreYfySettingsBackup(backup, yfy, race, peq, { restoreBluetoothName: false });
    expect(result.failed).toEqual([]);
    expect(result.restored).toContain("Custom EQ Slot 1");
    expect(result.settings.eqPresetIndex).toBe(5);
    await race.close();
  });

  it.each(["single", "multi", "mismatched"])("checks a %s group after an unrelated read timeout", async (layout) => {
    const transport = new DemoTransport("865.8");
    const race = new RaceClient(transport);
    const yfy = new YfyDevice(race);
    const peq = new PeqController(race, "ab157x");
    const { info } = await yfy.handshakeAndRead();
    const { groupBase, coefBase, customCoefBase } = PEQ_NVKEY_AB157X;
    let groups: Uint8Array | null = null;
    for (let i = 0; i < 4; i++) groups = upsertPeqSubsetNvkey(groups, coefBase + i).bytes;
    await race.writeNvkey(groupBase, groups!);
    transport.peerNvkeys.set(groupBase, groups!);
    await peq.saveCustomSlot(1, createDefaultBands());
    if (layout !== "single") {
      const current = transport.peerNvkeys.get(groupBase)!;
      const extended = new Uint8Array([...current, 1, 0, 0x10, 0xe4]);
      extended[current.length - 6] = 2;
      await race.writeNvkey(groupBase, extended);
      transport.peerNvkeys.set(groupBase, extended.slice());
    }
    await peq.saveCustomSlot(2, createDefaultBands());
    if (layout === "mismatched") {
      const table = transport.peerNvkeys.get(groupBase)!;
      table[table.length - 10] = 2; // The second phase uses a different ID.
    }
    const backup = await captureYfySettingsBackup(yfy, race, peq, info);
    backup.settings = { eqPresetIndex: 5 };
    const read = race.readNvkey.bind(race);
    vi.spyOn(race, "readNvkey").mockImplementation((key, timeout) => {
      if (key === customCoefBase + 1) {
        vi.spyOn(race, "waitFor").mockRejectedValueOnce(new RaceTimeoutError("Read timeout"));
      }
      return read(key, timeout);
    });
    const result = await restoreYfySettingsBackup(backup, yfy, race, peq);
    expect(result.failed).toContainEqual(expect.objectContaining({ item: "Custom EQ Slot 2" }));
    if (layout === "mismatched") {
      expect(result.skipped).toContain("Active EQ Preset");
    } else {
      expect(result.settings.eqPresetIndex).toBe(5);
    }
    await race.close();
  });

  it.each(["shared", "independent", "factory", "stale"])("checks a %s preset after another slot fails", async (layout) => {
    const transport = new DemoTransport("865.8");
    const race = new RaceClient(transport);
    const yfy = new YfyDevice(race);
    const peq = new PeqController(race, "ab157x");
    const { info } = await yfy.handshakeAndRead();
    const { groupBase, coefBase, customCoefBase } = PEQ_NVKEY_AB157X;
    const groups = layout === "factory"
      ? upsertPeqSubsetNvkey(null, coefBase).bytes
      : new Uint8Array([1, 0, 2, 0, 0, 0, layout === "shared" ? 0x2c : 0x10, 0xe4, 1, 0, 0x2d, 0xe4]);
    await race.writeNvkey(groupBase, groups);
    transport.peerNvkeys.set(groupBase, groups);
    await peq.saveCustomSlot(1, createDefaultBands());
    if (layout !== "factory") await peq.saveCustomSlot(2, createDefaultBands());
    const backup = await captureYfySettingsBackup(yfy, race, peq, info);
    if (layout === "independent" || layout === "stale") {
      backup.customPeqSlots = backup.customPeqSlots!.filter((entry) => entry.slot === 1);
    }
    if (layout === "stale") transport.peerNvkeys.delete(customCoefBase + 1);
    backup.settings = { eqPresetIndex: 1 };
    const read = race.readPeerNvkey.bind(race);
    vi.spyOn(race, "readPeerNvkey").mockImplementation((key, peer) =>
      key === customCoefBase ? Promise.reject(new Error("Partner read rejected")) : read(key, peer),
    );
    const result = await restoreYfySettingsBackup(backup, yfy, race, peq);
    expect(result.failed).toContainEqual(expect.objectContaining({ item: "Custom EQ Slot 1" }));
    if (layout === "shared" || layout === "stale") {
      expect(result.skipped).toContain("Active EQ Preset");
      expect(result.settings.eqPresetIndex).not.toBe(1);
    } else {
      expect(result.settings.eqPresetIndex).toBe(1);
    }
    await race.close();
  });

  it.each([1, 15])("skips preset %i when its slot cannot be confirmed without blocking other settings", async (eqPresetIndex) => {
    const race = new RaceClient(new DemoTransport("865.8"));
    const yfy = new YfyDevice(race);
    const peq = new PeqController(race, "ab157x");
    const { info } = await yfy.handshakeAndRead();
    await peq.saveCustomSlot(1, createDefaultBands());
    const backup = await captureYfySettingsBackup(yfy, race, peq, info);
    backup.settings = { caseChime: false, eqPresetIndex };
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
