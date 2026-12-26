import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import { flashHr1562TwsFota, flashYfy1562TwsFota, requireCupPair } from "./hrFota";
import {
  AWS_PEER_TYPE,
  RACE_CMD,
  RACE_TYPE_INDICATION,
  RACE_TYPE_RESPONSE,
  RaceClient,
  RaceStreamParser,
  buildRaceFrame,
  fromHex,
  parseFotaAeInfo1562Payload,
  parseFotaVersion1562Payload,
  parseNullStrings,
  toHex,
  crc8Airoha,
} from "./race";
import { resolveModel } from "../util";
import {
  AIROHA_GATT_RX_UUID,
  AIROHA_GATT_SERVICE_UUID,
  AIROHA_GATT_TX_UUID,
  HUILIAN_GATT_RX_UUID,
  HUILIAN_GATT_SERVICE_UUID,
  HUILIAN_GATT_TX_UUID,
  WebBluetoothRaceTransport,
  formatWebSerialOpenError,
} from "./transport";
import { DemoTransport } from "./demo/airoha";
import {
  YFY_SETTING_ID,
  YfyDevice,
  buildSetSettingFrame,
  parseYfySettings,
  parseYfyCheckDevice,
  parseYfyStatusEvent,
} from "./yfy";
import {
  CURATED_PRESETS,
  buildRealtimeCoefFrame,
  buildSavePeqCoefPayload,
  computeFrequencyResponse,
  createDefaultBands,
  designBiquad,
  packAirohaCoefShorts,
} from "./peq";
import {
  checkFotaProjectMatch,
  isRofsOnlyFotaPackage,
  flashSingle1562Fota,
  flashSingleFota,
  flashTwsFota,
  isCatalogEntryCompatible,
  parseFlyccFotaManifest,
  parseFotaPackage,
  updateWipesSounds,
} from "./fota";
import {
  HuilianClient,
  crc16Ccitt,
  crc8Maxim,
  huilianLfsrEncrypt,
  normalizeHuilianProductMode,
} from "./huilian";
import { HuilianDemoTransport } from "./demo/huilian";
import {
  parseHuilianUpPackage,
} from "./huilianFota";
import {
  buildPartitionSha256Frame,
  queryPartitionSha256,
  verifyInstalledFirmware,
} from "./firmwareVerify";
import {
  DUMP_PRESETS,
  DUMP_PRESETS_AB1561M,
  DUMP_PRESETS_AB1562,
  dumpFlashRegion,
  getDumpPresetsForDevice,
} from "./dumper";

// The flashers refuse when either side of the model check is unknown, so flash fixtures
// name both: DemoTransport("865.8") is an S865, and the bare test packages (chip TLV only,
// no version TLV) are identified by file name the way an official download is.
const S865_FLASH = {
  expectedDeviceVersion: "V310.1.865.8",
  fallbackPkgHint: "V310.1.865.10_fota.bin",
};

describe("RACE codec & stream parser", () => {
  it("builds and parses fragmented + noisy RACE frames", () => {
    const f1 = buildRaceFrame(RACE_CMD.YFY_VENDOR, new Uint8Array([0x0a]));
    expect(toHex(f1)).toBe("055a030000210a");

    const f2 = buildSetSettingFrame(YFY_SETTING_ID.POPUP_OFF, 1);
    expect(toHex(f2)).toBe("055a080000210f0300000100");

    const stream = new Uint8Array([
      0xff,
      0x11,
      ...f1,
      0x05,
      0x5b,
      0xff,
      0xff,
      ...f2,
    ]);
    const parser = new RaceStreamParser();
    const out = [
      ...parser.feed(stream.slice(0, 5)),
      ...parser.feed(stream.slice(5, 11)),
      ...parser.feed(stream.slice(11)),
    ];
    expect(out.map((f) => f.cmd)).toEqual([
      RACE_CMD.YFY_VENDOR,
      RACE_CMD.YFY_VENDOR,
    ]);
  });

  it("strips leading length prefix on SDK version strings", () => {
    const sdk = "IoT_SDK_for_BT_Audio_V3.10.0.c43sp_YFY_1\0";
    const bytes = new Uint8Array(1 + sdk.length);
    bytes[0] = sdk.length;
    for (let i = 0; i < sdk.length; i++) bytes[i + 1] = sdk.charCodeAt(i);
    expect(parseNullStrings(bytes, true)).toEqual([
      "IoT_SDK_for_BT_Audio_V3.10.0.c43sp_YFY_1",
    ]);
  });
});

describe("YFY device controller & safety gates", () => {
  it("parses real 0x2100/0x0A payload from V7 TB", () => {
    const raw = fromHex(
      "055b290000210a010000020102020101500001010101014b4b2001000101000000ffffff01ffff0200ffff0000",
    );
    const parsed = parseYfySettings(raw.slice(6));
    expect(parsed).not.toBeNull();
    expect(parsed!.popupEnabled).toBe(true);
    expect(parsed!.inEarDetection).toBe(true);
    expect(parsed!.pressSensitivityL).toBe(0x4b);
  });

  it("completes handshake, toggles popup, EMP, ANC, and writes serial on Demo 865.8", async () => {
    const transport = new DemoTransport("865.8");
    const race = new RaceClient(transport);
    const dev = new YfyDevice(race);

    const { info, settings } = await dev.handshakeAndRead();
    expect(info.compatible).toBe(true);
    expect(info.firmwareVersion).toBe("V310.1.865.8");
    expect(info.serial).toBe("D499MQFGQ1");
    expect(settings.popupEnabled).toBe(true);

    const popupOff = await dev.setPopup(false);
    expect(popupOff.confirmed).toBe(true);
    expect(popupOff.settings.popupEnabled).toBe(false);

    const empOff = await dev.setEmpMultipoint(false);
    expect(empOff.empEnabled).toBe(false);

    const ancTrans = await dev.setAncMode("transparency");
    expect(ancTrans.ancMode).toBe("transparency");

    const sn = await dev.setSerial("QXNRHHYXP6");
    expect(sn.serial).toBe("QXNRHHYXP6");
    expect(sn.syncedBothBuds).toBe(true);
    // The firmware keeps 12 bytes. With one more it drops the model and every serial.
    expect((await dev.setSerial("TESTSERIAL12")).serial).toBe("TESTSERIAL12");
    await expect(dev.setSerial("TESTSERIAL123")).rejects.toThrow(/1–12 characters/);

    expect(info.bluetoothName).toBe("AirPods Pro 3");
    expect(await dev.setBluetoothName("Towy Pods")).toBe(true);
    await dev.triggerFindMe(true);
    await dev.triggerFindMe(false);

    await race.close();
  });

  it("detects unpatched 865.10 ignoring popup flag writes", async () => {
    const transport = new DemoTransport("865.10");
    const race = new RaceClient(transport);
    const dev = new YfyDevice(race);

    const { info } = await dev.handshakeAndRead();
    expect(info.isUnpatched86510).toBe(true);

    const res = await dev.setPopup(false);
    expect(res.confirmed).toBe(false);
    await race.close();
  });

  it("refuses serial write before YFY compatibility gate", async () => {
    const transport = new DemoTransport("865.8");
    const race = new RaceClient(transport);
    const dev = new YfyDevice(race);
    await expect(dev.setSerial("ABC123")).rejects.toThrow(
      /compatibility gate/i,
    );
    await race.close();
  });
});

describe("865.10 YFY handler shapes (decoded from the S865 firmware)", () => {
  // CHECK_DEVICE response built at 0x081f9c98: [09, FB08, AD, 63, 63, 21, case, 1B|20|80, 00, ...].
  const CHECK_86510 = fromHex("09 94 ad 63 63 21 01 bb 00 54 58 4c 00");
  // GET_SETTINGS response built at 0x081f9d7c (39 bytes). Hard-coded: [4]=2, [5]=1, [12..15]=1,
  // [21]=0, [24]=[25]=0, [27..29]=FF, [31]=[32]=FF, [35]=[36]=FF, [37]=[38]=0.
  const GET_86510 = fromHex(
    "0a 01 00 00 02 01 02 02 01 02 30 00 01 01 01 01 01 4b 4b 11 03 00 01 01 00 00 00 ff ff ff 00 ff ff 01 10 ff ff 00 00",
  );

  it("reports no EMP capability, new protocol and in-ear detection on 865.10", () => {
    const caps = parseYfyCheckDevice(CHECK_86510)!;
    expect(caps.projectId).toBe(0x94);
    expect(caps.useNewProtocol).toBe(true);
    expect(caps.emp).toBe(false); // flags2 bit 2 is never set by this build
    expect(caps.inEarDetection).toBe(true);
    expect(caps.fiveTap).toBe(false);
    expect(caps.pressSensitivity).toBe(true);
    expect(caps.pressTiming).toBe(true);
    expect(caps.windSensitivity).toBe(true);
    expect(caps.flyccPopup).toBe(true);
  });

  it("parses the real 39-byte 865.10 settings array at FlyCC offsets", () => {
    expect(GET_86510.length).toBe(39);
    const caps = parseYfyCheckDevice(CHECK_86510)!;
    const s = parseYfySettings(GET_86510, caps)!;
    expect(s.headTrackingSupported).toBe(true);
    expect(s.headTracking).toBe("fixed"); // byte 20 = 3
    expect(s.eqPresetCount).toBe(3);
    expect(s.eqPresetIndex).toBe(0);
    expect(s.empSwitchSupported).toBe(false); // byte 36 = 0xFF
    expect(s.empEnabled).toBeNull();
    expect(s.empModeSupported).toBe(false); // byte 21 = 0 but CHECK_DEVICE flags2 bit 2 = 0
    expect(s.pressSensitivityL).toBe(75);
    expect(s.pressSensitivityR).toBe(75);
    expect(s.pressSpeed).toBe(1);
    expect(s.holdDuration).toBe(1);
    expect(s.inEarSensitivitySupported).toBe(false);
    expect(s.leftRightAdaptSupported).toBe(false);
    expect(s.adaptiveAncSupported).toBe(false);
    expect(s.vividTransparencySupported).toBe(false);
    expect(s.digitalCrownSupported).toBe(false);
    expect(s.ancButtonSupported).toBe(false);
    expect(s.maxColorSupported).toBe(false);
    expect(s.conversationAwarenessSupported).toBe(true);
    expect(s.conversationAwareness).toBe(true);
    expect(s.headGesturesSupported).toBe(true);
    expect(s.headGestures).toBe(true);
    expect(s.touchWhileWornSupported).toBe(true);
    expect(s.caseChimeSupported).toBe(true);
    expect(s.fiveTapSupported).toBe(false);
  });

  it("does not turn a head-tracking wear push into an ANC / game / EMP patch", () => {
    expect(parseYfyStatusEvent(fromHex("0d 03 11"))).toBeNull();
    expect(parseYfyStatusEvent(fromHex("0d 09 01"))).toEqual({ empEnabled: true });
    // Which device is connected, for the log only (ULTRA v1.8T2 for S705, v1.8T3 for S865).
    expect(parseYfyStatusEvent(fromHex("0d 40 01 4c 00 10 70 0c 02 7a 01 01"))).toBeNull();
    // The same line with 04: disconnected because a fourth device came (v1.8T5 for S705, v1.8T6 for S865).
    expect(parseYfyStatusEvent(fromHex("0d 40 01 4c 00 11 75 00 00 68 00 04"))).toBeNull();
    // Gravity and the strongest head movement, for the log only (v1.8T4 for S705, v1.8T5 for S865).
    expect(
      parseYfyStatusEvent(fromHex("0d 41 01 ff d7 00 00 00 bc 02 c6 02 b1 01 fc 00 fd fe 00 00 00 00 00 00 00")),
    ).toBeNull();
    // How a waiting sound ended, for the log only (v1.8T6 for S705, v1.8T7 for S865).
    expect(parseYfyStatusEvent(fromHex("0d 42 01 02 1a 04 5d 01 2b 01 00 01 3c 02"))).toBeNull();
    // How nods are corrected, read by `nodCorrection.ts` and no setting of its own (v1.8T8 for S705).
    expect(parseYfyStatusEvent(fromHex("0d 43 01 01 01 0f dd 08 d6 00"))).toBeNull();
    expect(parseYfyStatusEvent(fromHex("0d 08 03"))).toEqual({ ancMode: "transparency" });
  });
});

describe("10-band Parametric EQ (PEQ)", () => {
  it("computes accurate peaking biquad response and exact Airoha short count", () => {
    const bands = createDefaultBands(CURATED_PRESETS[2].gains); // Deep Bass
    const bq = designBiquad(bands[0], 48000);
    expect(Number.isFinite(bq.b0)).toBe(true);

    const resp = computeFrequencyResponse(bands, [32, 1000, 16000], 48000);
    expect(resp[0]).toBeGreaterThan(4.5); // strong boost at 32 Hz

    const packed = packAirohaCoefShorts(bands, 44100);
    expect(packed.length).toBe((10 * 10 + 3) * 2);

    const frame = buildRealtimeCoefFrame(buildSavePeqCoefPayload(bands));
    expect(frame[0]).toBe(0x05);
    expect(frame[4] | (frame[5] << 8)).toBe(RACE_CMD.DSP_REALTIME_PEQ);
  });
});

describe("Airoha AB157x FOTA parser & flasher", () => {
  it("parses FlyCC XML manifest and builds AB157x URLs", () => {
    const xml = `<properties><entry key="V310.1.865.8">V310.1.865.10_fota</entry></properties>`;
    const map = parseFlyccFotaManifest(xml);
    expect(map["V310.1.865.8"]).toBe("V310.1.865.10_fota");

    const urls = getFlyccFotaUrls("V310.1.865.8")!;
    expect(urls.manifestUrl).toBe(
      "http://twsfota.198509.xyz/tws_fota_bin/AB157x/S865/AB1571AM/fota",
    );
    expect(urls.buildBinUrl("V310.1.865.10_fota")).toBe(
      "http://twsfota.198509.xyz/tws_fota_bin/AB157x/S865/AB1571AM/V310.1.865.10_fota/V310.1.865.10_fota.bin",
    );
  });

  it("verifies the real downloaded official V310.1.865.10_fota.bin if present", async () => {
    const binPath = "/tmp/airreps-re/fota-865.10/V310.1.865.10_fota.bin";
    if (!fs.existsSync(binPath)) return;
    const data = new Uint8Array(fs.readFileSync(binPath));
    const info = await parseFotaPackage(data);
    expect(info.sha256Valid).toBe(true);
    expect(info.version).toBe("V310.1.865.10.CC");
    expect(info.targetChip).toBe("AB1571AM_Earbuds");
    expect(info.isAB1571Compatible).toBe(true);
    expect(info.movers.length).toBe(4);
  });

  it("completes full dual-bud FOTA flash flow against DemoTransport", async () => {
    // Build a synthetic valid minimal FOTA package (0x1200 bytes) with valid SHA-256 & AB1571AM TLV.
    const pkg = new Uint8Array(0x1200).fill(0xff);
    const dv = new DataView(pkg.buffer);
    let off = 0x100;
    // TLV 0x0011 basic info
    dv.setUint16(off, 0x0011, true);
    dv.setUint16(off + 2, 10, true);
    pkg[off + 4] = 2;
    off += 14;
    // TLV 0x0013 version
    const ver = new TextEncoder().encode("V310.1.865.10.PATCH");
    dv.setUint16(off, 0x0013, true);
    dv.setUint16(off + 2, ver.length, true);
    pkg.set(ver, off + 4);
    off += 4 + ver.length;
    // TLV 0x0020 chip
    const chip = new TextEncoder().encode("AB1571AM_Earbuds");
    dv.setUint16(off, 0x0020, true);
    dv.setUint16(off + 2, chip.length, true);
    pkg.set(chip, off + 4);
    off += 4 + chip.length;
    // Payload data at 0x1000
    pkg[0x1000] = 0x42;
    pkg[0x1100] = 0x99;

    const hash = new Uint8Array(
      await crypto.subtle.digest("SHA-256", pkg.slice(0x100)),
    );
    pkg.set(hash, 0);

    const transport = new DemoTransport("865.8");
    const race = new RaceClient(transport);
    const stages: string[] = [];
    const tx: string[] = [];
    race.onLog((e) => {
      if (e.dir === "tx") tx.push(e.hex);
    });

    const { pkg: parsed, commit } = await flashTwsFota(race, pkg, 88, 84, {
      expectedDeviceVersion: "V310.1.865.8",
      onProgress: (p) => stages.push(p.stage),
    });
    expect(parsed.version).toBe("V310.1.865.10.PATCH");
    expect(stages).toContain("ready-to-commit");

    // FlyCC (AirohaFotaMgr1568) TWS order; each 0x0432 erases exactly one 4 KB sector,
    // 0x0402 pages go to the agent, then the partner is programmed through 0x0D01 relay.
    const cmdOf = (hex: string) =>
      hex.replace(/\s/g, "").slice(10, 12) +
      hex.replace(/\s/g, "").slice(8, 10);
    const cmds = tx.map(cmdOf).filter((c) => c !== "0d00");
    const firstWrite = cmds.indexOf("0402");
    expect(cmds.slice(0, 8)).toEqual([
      "1c14",
      "1c08",
      "1c1c",
      "0433",
      "0433",
      "1c0a",
      "1c10",
      "1c06",
    ]);
    expect(cmds.filter((c) => c === "0432").length).toBe(2);
    const firstRelay = cmds.indexOf("0d01");
    expect(firstRelay).toBeGreaterThan(cmds.lastIndexOf("0402"));
    // Partner relay writes go to the AWS peer from 0x0D00 ({5, 6}; FlyCC's hardcoded {0, 2}
    // is rejected by YFY buds) and wrap a normal-mode (0x05) 0x0402 frame.
    const relayHex = tx.find((h) => cmdOf(h) === "0d01")!.replace(/\s/g, "");
    expect(relayHex.slice(0, 2)).toBe("15");
    expect(relayHex.slice(12, 16)).toBe("0506");
    expect(relayHex.slice(16, 18)).toBe("05");
    expect(relayHex.slice(24, 28)).toBe("0204");
    expect(transport.relayedWrites).toBe(4); // every non-blank page, once
    expect(transport.flash[1].get(0x4a1000)![0]).toBe(0x42);
    expect(cmds.slice(firstWrite - 3, firstWrite)).toEqual([
      "1c06",
      "1c13",
      "1c06",
    ]);
    const eraseHex = tx.find((h) => cmdOf(h) === "0432")!.replace(/\s/g, "");
    expect(eraseHex.slice(14, 22)).toBe("00100000");
    // FlyCC doRelayFOTA tail: partner read-back → partner integrity → TWS 0x0311 →
    // agent integrity → agent 0x0311 → TWS query.
    expect(cmds.slice(-7)).toEqual([
      "0d01",
      "0431",
      "1c01",
      "1c13",
      "1c01",
      "1c06",
      "1c12",
    ]);
    await commit();
    expect(stages).toContain("complete");
    await race.close();
  });

  it("waits and retries when an erase comes back busy (status 0x2)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, advanceTimeDelta: 50 });
    try {
      const pkg = new Uint8Array(0x1200).fill(0xff);
      const dv = new DataView(pkg.buffer);
      const chip = new TextEncoder().encode("AB1571AM_Earbuds");
      dv.setUint16(0x100, 0x0020, true);
      dv.setUint16(0x102, chip.length, true);
      pkg.set(chip, 0x104);
      pkg[0x1000] = 0x42;
      pkg.set(
        new Uint8Array(await crypto.subtle.digest("SHA-256", pkg.slice(0x100))),
        0,
      );

      const transport = new DemoTransport("865.8");
      transport.eraseBusyReplies = 2;
      const race = new RaceClient(transport);
      const messages: string[] = [];
      const run = flashTwsFota(race, pkg, 88, 84, {
        ...S865_FLASH,
        onProgress: (p) => messages.push(lineOf(p)),
      });
      await vi.advanceTimersByTimeAsync(10_000);
      const { pkg: parsed } = await run;
      expect(parsed.isAB1571Compatible).toBe(true);
      expect(messages.some((m) => /^flash\.busy\.\w+ .*2 of 4/.test(m))).toBe(true);
      expect(transport.eraseBusyReplies).toBe(0);
      await race.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it("dual-erases every sector on pass 1 so the partner receives the image", async () => {
    const pkg = new Uint8Array(0x3000).fill(0xff);
    const dv = new DataView(pkg.buffer);
    const chip = new TextEncoder().encode("AB1571AM_Earbuds");
    dv.setUint16(0x100, 0x0020, true);
    dv.setUint16(0x102, chip.length, true);
    pkg.set(chip, 0x104);
    pkg[0x2000] = 0x42;
    pkg.set(
      new Uint8Array(await crypto.subtle.digest("SHA-256", pkg.slice(0x100))),
      0,
    );

    const transport = new DemoTransport("865.8");
    // A previous attempt already erased sector 0 on both buds and sector 1 on the agent.
    transport.erased[0].add(0x4a0000).add(0x4a1000);
    transport.erased[1].add(0x4a0000);
    const race = new RaceClient(transport);
    const erases: string[] = [];
    race.onLog((e) => {
      const h = e.hex.replace(/\s/g, "");
      if (e.dir === "tx" && h.slice(8, 12) === "3204") erases.push(h.slice(12));
    });
    await flashTwsFota(race, pkg, 88, 84, {
      ...S865_FLASH,
      onProgress: () => {},
    });
    // Like FlyCC, pass 1 dual-erases every sector even if a previous attempt already
    // erased some: the agent only relays page writes to partner sectors erased in
    // this transaction, so skipping them leaves the partner blank (install never runs).
    expect(erases.length).toBe(3);
    for (const [i, addr] of ["00004a00", "00104a00", "00204a00"].entries()) {
      expect(erases[i].slice(10, 18)).toBe(addr);
      expect(erases[i].slice(28, 36)).toBe(addr);
    }
    // …and the partner ends up holding the same image as the agent.
    expect(transport.flash[1].get(0x4a2000)![0]).toBe(0x42);
    await race.close();
  });

  it("finds a sector whose write was lost, re-erases and rewrites it", async () => {
    const pkg = new Uint8Array(0x1200).fill(0xff);
    const dv = new DataView(pkg.buffer);
    const chip = new TextEncoder().encode("AB1571AM_Earbuds");
    dv.setUint16(0x100, 0x0020, true);
    dv.setUint16(0x102, chip.length, true);
    pkg.set(chip, 0x104);
    pkg[0x1000] = 0x42;
    pkg[0x1100] = 0x99;
    pkg.set(
      new Uint8Array(await crypto.subtle.digest("SHA-256", pkg.slice(0x100))),
      0,
    );

    const transport = new DemoTransport("865.8");
    transport.dropWrites.add(0x4a1000); // acknowledged, but never reaches flash
    const race = new RaceClient(transport);
    const erases: string[] = [];
    race.onLog((e) => {
      const h = e.hex.replace(/\s/g, "");
      if (e.dir === "tx" && h.slice(8, 12) === "3204") erases.push(h.slice(12));
    });
    const messages: string[] = [];
    const { pkg: parsed } = await flashTwsFota(race, pkg, 88, 84, {
      ...S865_FLASH,
      onProgress: (p) => messages.push(lineOf(p)),
    });
    expect(parsed.isAB1571Compatible).toBe(true);
    expect(messages.some((m) => /\(pass 2/.test(m))).toBe(true);
    // 2 sectors erased up front + sector 0x4a1000 erased again on the agent only
    // (the partner is still blank there; it is written later through the relay).
    expect(erases.length).toBe(3);
    expect(erases[2].slice(10, 18)).toBe("00104a00");
    expect(erases[2].slice(20, 28)).toBe("00000000");
    expect(transport.flash[0].get(0x4a1000)![0]).toBe(0x42);
    expect(transport.flash[1].get(0x4a1000)![0]).toBe(0x42);
    await race.close();
  });

  it("erases a sector the bitmap calls blank when its real contents are stale", async () => {
    const pkg = new Uint8Array(0x2000).fill(0xff);
    const dv = new DataView(pkg.buffer);
    const chip = new TextEncoder().encode("AB1571AM_Earbuds");
    dv.setUint16(0x100, 0x0020, true);
    dv.setUint16(0x102, chip.length, true);
    pkg.set(chip, 0x104);
    pkg[0x1000] = 0x42;
    pkg.set(
      new Uint8Array(await crypto.subtle.digest("SHA-256", pkg.slice(0x100))),
      0,
    );
    const transport = new DemoTransport("865.8");
    // 0x0433 claims everything is blank on both buds…
    for (const role of [0, 1] as const)
      transport.erased[role].add(0x4a0000).add(0x4a1000);
    // …but the agent's second sector still holds an old image.
    transport.flash[0].set(0x4a1000, new Uint8Array(4096).fill(0x5a));
    const race = new RaceClient(transport);
    const erases: string[] = [];
    race.onLog((e) => {
      const h = e.hex.replace(/\s/g, "");
      if (e.dir === "tx" && h.slice(8, 12) === "3204") erases.push(h.slice(12));
    });
    const messages: string[] = [];
    await flashTwsFota(race, pkg, 88, 84, {
      ...S865_FLASH,
      onProgress: (p) => messages.push(lineOf(p)),
    });
    // Pass 1 erases both sectors on both buds regardless of what the bitmap claims.
    expect(erases.length).toBe(2);
    expect(erases[1].slice(10, 18)).toBe("00104a00");
    expect(erases[1].slice(2, 10)).toBe("00100000"); // agent side erased
    expect(erases[1].slice(20, 28)).toBe("00100000"); // partner side erased too
    expect(transport.flash[0].get(0x4a1000)![0]).toBe(0x42);
    expect(transport.flash[1].get(0x4a1000)![0]).toBe(0x42);
    expect(messages.some((m) => /pass 2/.test(m))).toBe(false);
    await race.close();
  });

  it("blocks cross-model FOTA flashing (e.g. Pro 3 S865 package onto Pro 2 S705)", async () => {
    expect(extractProjectCode("V310.1.705.59")).toBe("S705");
    expect(extractProjectCode("V310.1.705.59.ULTRA")).toBe("S705");
    expect(extractProjectCode("V310.1.705.59.ULTRA.v1.4.1")).toBe("S705");
    expect(extractProjectCode("V310.1.865.10.ULTRA")).toBe("S865");
    expect(extractProjectCode("V310.1.865.10.ULTRA.v1.4.1")).toBe("S865");
    expect(checkFotaProjectMatch("V310.1.705.59", "V310.1.705.59.ULTRA").ok).toBe(true);
    expect(checkFotaProjectMatch("V310.1.705.59", "V310.1.705.59.ULTRA.v1.4.1").ok).toBe(true);
    expect(checkFotaProjectMatch("V310.1.865.10", "V310.1.865.10.ULTRA.v1.4.1").ok).toBe(true);
    expect(checkFotaProjectMatch("V310.1.705.59", "V310.1.865.10.ULTRA").ok).toBe(false);
    expect(checkFotaProjectMatch("V310.1.705.59", "V310.1.865.10.ULTRA.v1.4.1").ok).toBe(false);
    expect(checkFotaProjectMatch("V310.1.865.8", "V310.1.705.59.ULTRA").ok).toBe(false);
    expect(checkFotaProjectMatch("V310.1.865.8", "V310.1.705.59.ULTRA.v1.4.1").ok).toBe(false);

    // Chipset-level catalog gating: never offer TigerBuilder builds for HR (BullSuper) or Huilian
    expect(
      isCatalogEntryCompatible({
        sessionChipset: "hr",
        connectedProject: null,
        entryChipset: "airoha-yfy",
        entryProject: "S865",
      }),
    ).toBe(false);
    expect(
      isCatalogEntryCompatible({
        sessionChipset: "huilian",
        connectedProject: null,
        entryChipset: "airoha-yfy",
        entryProject: "S865",
      }),
    ).toBe(false);
    expect(
      isCatalogEntryCompatible({
        sessionChipset: "yfy",
        connectedProject: "S865",
        entryChipset: "airoha-yfy",
        entryProject: "S865",
      }),
    ).toBe(true);
    expect(
      isCatalogEntryCompatible({
        sessionChipset: "yfy",
        connectedProject: "S865",
        entryChipset: "airoha-yfy",
        entryProject: "S705",
      }),
    ).toBe(false);
    expect(
      isCatalogEntryCompatible({
        sessionChipset: null,
        connectedProject: null,
        entryChipset: "airoha-yfy",
        entryProject: "S865",
      }),
    ).toBe(true);

    const pkg = new Uint8Array(0x1200).fill(0xff);
    const dv = new DataView(pkg.buffer);
    const enc = new TextEncoder();
    const ver = enc.encode("V310.1.865.10.ULTRA");
    dv.setUint16(0x100, 0x0013, true);
    dv.setUint16(0x102, ver.length, true);
    pkg.set(ver, 0x104);
    const off2 = 0x104 + ver.length;
    const chip = enc.encode("AB1571AM_Earbuds");
    dv.setUint16(off2, 0x0020, true);
    dv.setUint16(off2 + 2, chip.length, true);
    pkg.set(chip, off2 + 4);
    pkg[0x1000] = 0x42;
    pkg.set(
      new Uint8Array(await crypto.subtle.digest("SHA-256", pkg.slice(0x100))),
      0,
    );

    const parsed = await parseFotaPackage(pkg);
    expect(parsed.targetProject).toBe("S865");

    const transport = new DemoTransport("865.8");
    const race = new RaceClient(transport);
    await expect(
      flashTwsFota(race, pkg, 88, 84, {
        expectedDeviceVersion: "V310.1.705.59",
        onProgress: () => {},
      }),
    ).rejects.toEqual(saying("flash.model.wrong"));
    await race.close();
  });

  it("never takes small earbuds for an AirPods Max with the same number", () => {
    // Both numbers are real: the maker has an S230 and an H230 project.
    expect(extractProjectCode("130.6.230.10")).toBe("S230");
    expect(extractProjectCode("152.6.230.5")).toBe("H230");
    expect(extractProjectCode("152.6.20.126")).toBe("H20");
    expect(extractProjectCode("152.6.22.131")).toBe("H22");
    expect(extractProjectCode("31.6.25.13")).toBe("H25");
    expect(extractProjectCode("130.6.25.10")).toBe("S25");
    const wrong = checkFotaProjectMatch("130.6.230.10", "152.6.230.5");
    expect(wrong.ok).toBe(false);
    expect(updateWipesSounds(wrong.deviceProject)).toBe(true);
  });

  it("computes FlyCC's bit-reversed page CRC-8 (com.airoha.libutils.CRC8)", () => {
    expect(crc8Airoha(new Uint8Array([0x01, 0x02, 0x03]))).toBe(0x33);
    // First page of the real 865.10 PRO header, captured from hardware: we used to send
    // 0xB0 (unreversed) and the buds answered status 0x0A; FlyCC's algorithm gives 0x0D.
    const page = new Uint8Array(256).fill(0xff);
    page.set(
      Uint8Array.from(
        "c6c2bfd3d0e8e21353fa39f443974e5431c7ba1f05cee44eb363d764fa15f298"
          .match(/../g)!
          .map((h) => parseInt(h, 16)),
      ),
    );
    expect(crc8Airoha(page)).toBe(0x0d);
  });

  it("refuses a TWS flash before any FOTA command when the other bud is not linked", async () => {
    const pkg = new Uint8Array(0x1200).fill(0xff);
    const dv = new DataView(pkg.buffer);
    const chip = new TextEncoder().encode("AB1571AM_Earbuds");
    dv.setUint16(0x100, 0x0020, true);
    dv.setUint16(0x102, chip.length, true);
    pkg.set(chip, 0x104);
    pkg.set(new Uint8Array(await crypto.subtle.digest("SHA-256", pkg.slice(0x100))), 0);

    const transport = new DemoTransport("865.8");
    const race = new RaceClient(transport);
    const write = vi.spyOn(transport, "write");
    // One bud in the case or out of range: the relay table lists no partner.
    vi.spyOn(race, "getPeerDestination").mockResolvedValue(null);
    await expect(
      flashTwsFota(race, pkg, 80, 80, { ...S865_FLASH, onProgress: () => {} }),
    ).rejects.toEqual(saying("flash.needBoth"));
    // A bud that reports no battery is refused before the partner is even asked for.
    await expect(
      flashTwsFota(race, pkg, 80, null, { ...S865_FLASH, onProgress: () => {} }),
    ).rejects.toEqual(saying("flash.batteryUnknown.both", "Partner: unknown"));
    // Nothing reached the earbuds: no partition query, no erase, no write.
    expect(write).not.toHaveBeenCalled();
    await race.close();
  });

  it("blocks FOTA flash when battery is below 20%", async () => {
    const pkg = new Uint8Array(0x1200).fill(0xff);
    const dv = new DataView(pkg.buffer);
    const chip = new TextEncoder().encode("AB1571AM_Earbuds");
    dv.setUint16(0x100, 0x0020, true);
    dv.setUint16(0x102, chip.length, true);
    pkg.set(chip, 0x104);
    const hash = new Uint8Array(
      await crypto.subtle.digest("SHA-256", pkg.slice(0x100)),
    );
    pkg.set(hash, 0);

    const transport = new DemoTransport("865.8");
    const race = new RaceClient(transport);
    const write = vi.spyOn(transport, "write");
    await expect(
      flashTwsFota(race, pkg, 15, 80, { ...S865_FLASH, onProgress: () => {} }),
    ).rejects.toEqual(saying("flash.batteryLow.both", "Agent: 15%"));
    // A level that could not be read is unknown, not a pass.
    await expect(
      flashTwsFota(race, pkg, 80, null, { ...S865_FLASH, onProgress: () => {} }),
    ).rejects.toEqual(saying("flash.batteryUnknown.both", "Partner: unknown"));
    await expect(
      flashSingleFota(race, pkg, null, {
        ...S865_FLASH,
        allowNonAB1571: true,
        onProgress: () => {},
      }),
    ).rejects.toEqual(saying("flash.batteryUnknown.headset", "Headset: unknown"));
    expect(write).not.toHaveBeenCalled();
    await race.close();
  });

  it("refuses to flash when the earbuds do not report a model, except through the typed recovery override", async () => {
    // S865, S705 and S605 share the AB1571AM chip and board IDs: the project code is the
    // only thing that tells their packages apart, so an unreadable one must not pass.
    const unknown = checkFotaProjectMatch(null, "V310.1.865.10.ULTRA");
    expect(unknown.ok).toBe(false);
    expect(unknown.recoveryToken).toBe("S865");
    expect(unknown.text?.key).toBe("flash.model.deviceUnknown");
    expect(checkFotaProjectMatch("", "V310.1.705.59").ok).toBe(false);
    // Nothing to compare at all: no override is offered.
    const blind = checkFotaProjectMatch(null, null);
    expect(blind.ok).toBe(false);
    expect(blind.recoveryToken).toBeUndefined();

    // The override must name the model the package is for.
    expect(
      checkFotaProjectMatch(null, "V310.1.865.10.ULTRA", null, null, "S705").ok,
    ).toBe(false);
    expect(
      checkFotaProjectMatch(null, "V310.1.865.10.ULTRA", null, null, "yes").ok,
    ).toBe(false);
    const recovered = checkFotaProjectMatch(
      null,
      "V310.1.865.10.ULTRA",
      null,
      null,
      " s865 ",
    );
    expect(recovered.ok).toBe(true);
    expect(recovered.viaRecoveryOverride).toBe(true);
    // It never overrides a model the earbuds did report.
    expect(
      checkFotaProjectMatch(
        "V310.1.705.59",
        "V310.1.865.10.ULTRA",
        null,
        null,
        "S865",
      ).ok,
    ).toBe(false);
    // A known, matching model still passes untouched.
    const normal = checkFotaProjectMatch("V310.1.865.8", "V310.1.865.10.ULTRA");
    expect(normal.ok).toBe(true);
    expect(normal.viaRecoveryOverride).toBeUndefined();

    const pkg = new Uint8Array(0x1200).fill(0xff);
    const dv = new DataView(pkg.buffer);
    const enc = new TextEncoder();
    const ver = enc.encode("V310.1.865.10.ULTRA");
    dv.setUint16(0x100, 0x0013, true);
    dv.setUint16(0x102, ver.length, true);
    pkg.set(ver, 0x104);
    const off2 = 0x104 + ver.length;
    const chip = enc.encode("AB1571AM_Earbuds");
    dv.setUint16(off2, 0x0020, true);
    dv.setUint16(off2 + 2, chip.length, true);
    pkg.set(chip, off2 + 4);
    pkg[0x1000] = 0x42;
    pkg.set(
      new Uint8Array(await crypto.subtle.digest("SHA-256", pkg.slice(0x100))),
      0,
    );

    const transport = new DemoTransport("865.8");
    const race = new RaceClient(transport);
    const write = vi.spyOn(transport, "write");
    const onProgress = () => {};
    // Every flasher refuses before sending a byte.
    await expect(
      flashTwsFota(race, pkg, 88, 84, { onProgress }),
    ).rejects.toEqual(saying("flash.model.deviceUnknown"));
    await expect(
      flashTwsFota(race, pkg, 88, 84, {
        expectedDeviceVersion: null,
        recoveryProjectConfirmation: "S705",
        onProgress,
      }),
    ).rejects.toEqual(saying("flash.model.deviceUnknown"));
    await expect(
      flashSingleFota(race, pkg, 90, { allowNonAB1571: true, onProgress }),
    ).rejects.toEqual(saying("flash.model.deviceUnknown"));
    await expect(
      flashSingle1562Fota(race, pkg, 90, { onProgress }),
    ).rejects.toEqual(saying("flash.model.deviceUnknown"));
    await expect(
      flashYfy1562TwsFota(
        race,
        pkg,
        pkg,
        { type: AWS_PEER_TYPE, id: 6 },
        [
          { label: "Primary", value: 90 },
          { label: "Partner", value: 90 },
        ],
        { onProgress },
      ),
    ).rejects.toEqual(saying("flash.model.deviceUnknown"));
    // The two-bud AB156x entry point also refuses an unread battery level.
    await expect(
      flashYfy1562TwsFota(
        race,
        pkg,
        pkg,
        { type: AWS_PEER_TYPE, id: 6 },
        [
          { label: "Primary", value: 90 },
          { label: "Partner", value: null },
        ],
        { expectedDeviceVersion: "V310.1.865.8", onProgress },
      ),
    ).rejects.toEqual(saying("flash.batteryUnknown.both", "Partner: unknown"));
    expect(write).not.toHaveBeenCalled();

    // Recovery: typing the package's own model code lets the flash through.
    const { pkg: parsed } = await flashTwsFota(race, pkg, 88, 84, {
      expectedDeviceVersion: null,
      recoveryProjectConfirmation: "S865",
      onProgress,
    });
    expect(parsed.targetProject).toBe("S865");
    expect(write).toHaveBeenCalled();
    await race.close();
  });

  it("rejects partner integrity check when status is non-zero even though payload[2] (recipient) is 1", async () => {
    const pkg = new Uint8Array(0x1200).fill(0xff);
    const dv = new DataView(pkg.buffer);
    const chip = new TextEncoder().encode("AB1571AM_Earbuds");
    const ver = new TextEncoder().encode("V310.1.865.10.ULTRA");
    dv.setUint16(0x100, 0x0020, true);
    dv.setUint16(0x102, chip.length, true);
    pkg.set(chip, 0x104);
    const vOff = 0x104 + chip.length;
    dv.setUint16(vOff, 0x0013, true);
    dv.setUint16(vOff + 2, ver.length, true);
    pkg.set(ver, vOff + 4);
    const hash = new Uint8Array(
      await crypto.subtle.digest("SHA-256", pkg.slice(0x100)),
    );
    pkg.set(hash, 0);

    // Subclass DemoTransport to fail 0x1C01 integrity check for partner (recipient = 1)
    class FailingPartnerIntegrityTransport extends DemoTransport {
      override async write(data: Uint8Array): Promise<void> {
        // Intercept FOTA_INTEGRITY_CHECK (0x1C01) for partner (payload[1] === 1)
        if (
          data.length >= 9 &&
          data[4] === 0x01 &&
          data[5] === 0x1c &&
          data[7] === 0x01
        ) {
          // Reply with status = 0x01 (fail), recipientCount = 1, recipient = 1, storage = 0
          const resp = new Uint8Array([
            0x15, 0x5d, 0x06, 0x00, 0x01, 0x1c, 0x01, 0x01, 0x01, 0x00,
          ]);
          for (const fn of this.extraListeners) queueMicrotask(() => fn(resp));
          return;
        }
        return super.write(data);
      }
      extraListeners: Array<(b: Uint8Array) => void> = [];
      override onData(cb: (data: Uint8Array) => void): () => void {
        this.extraListeners.push(cb);
        const unsub = super.onData(cb);
        return () => {
          this.extraListeners = this.extraListeners.filter((f) => f !== cb);
          unsub();
        };
      }
    }

    // The copy on the second earbud reads back as the file, so it is the earbud that says no.
    const transport = new FailingPartnerIntegrityTransport("865.10");
    const race = new RaceClient(transport);
    await expect(
      flashTwsFota(race, pkg, 90, 90, {
        expectedDeviceVersion: "V310.1.865.10",
        onProgress: () => {},
      }),
    ).rejects.toEqual(saying("flash.buildRefused", "status 0x1"));
    await race.close();
  });

  it("rejects single and duplicate H25 cups before talking to the device", async () => {
    const left = fs.readFileSync("public/firmware/H25_V310.6.25.13_ultra_chimes_L_fota.bin");
    const right = fs.readFileSync("public/firmware/H25_V310.6.25.13_ultra_chimes_R_fota.bin");
    const transport = new DemoTransport("865.8");
    const race = new RaceClient(transport);
    const write = vi.spyOn(transport, "write");
    const options = { onProgress: () => {}, expectedDeviceVersion: "V310.6.25.13", allowNonAB1571: true };
    for (const single of [flashSingle1562Fota, flashSingleFota]) {
      await expect(single(race, left, 90, options)).rejects.toEqual(saying("flash.file.needsPair"));
    }
    await expect(flashTwsFota(race, left, 90, 90, options)).rejects.toEqual(saying("flash.file.needsPair"));
    await expect(flashYfy1562TwsFota(race, left, new Uint8Array(left), { type: AWS_PEER_TYPE, id: 6 },
      [{ label: "Headset", value: 90 }], options)).rejects.toEqual(saying("flash.file.notAPair"));
    expect(write).not.toHaveBeenCalled();
    await race.close();

    const a = await parseFotaPackage(left), b = await parseFotaPackage(right);
    expect(() => requireCupPair(a, b)).not.toThrow();
    expect(() => requireCupPair(b, a)).not.toThrow();
    expect(() => requireCupPair(a, { ...b, version: a.version })).toThrow(/same version/);
    expect(() => requireCupPair(a, { ...b, version: "V310.6.25.14.ULTRA_R" })).toThrow(/same version/);
    const stock = { version: "version_string", computedSha256: a.computedSha256 };
    expect(() => requireCupPair(stock, b)).toThrow(/same version/);
    expect(() => requireCupPair(stock, { ...stock })).toThrow(/same version/);
    expect(() => requireCupPair(stock, { ...stock, computedSha256: b.computedSha256 })).not.toThrow();
  });

  it("keeps the withdrawn H25 iCloud packages out of the public build and rejects saved copies", async () => {
    const archive = "scripts/magicpairing_xtensa_1562ae/withdrawn";
    for (const side of ["L", "R"]) {
      const name = `H25_V310.6.25.13_icloud_beta_${side}_fota.bin`;
      const bytes = new Uint8Array(fs.readFileSync(`${archive}/${name}`));
      await expect(parseFotaPackage(bytes)).rejects.toThrow(/withdrawn/i);
      expect(fs.existsSync(`public/firmware/${name}`)).toBe(false);
    }
  });

  it("stops a withdrawn image before sending any single or paired flash command", async () => {
    const left = fs.readFileSync("public/firmware/H25_V310.6.25.13_ultra_chimes_L_fota.bin");
    const right = fs.readFileSync(
      "scripts/magicpairing_xtensa_1562ae/withdrawn/H25_V310.6.25.13_icloud_beta_R_fota.bin",
    );
    const transport = new DemoTransport("865.8");
    const race = new RaceClient(transport);
    const write = vi.spyOn(transport, "write");
    const options = { onProgress: () => {} };
    await expect(flashSingle1562Fota(race, right, 90, options)).rejects.toThrow(/withdrawn/i);
    await expect(flashHr1562TwsFota(race, left, right, { type: AWS_PEER_TYPE, id: 6 }, options))
      .rejects.toThrow(/withdrawn/i);
    expect(write).not.toHaveBeenCalled();
    await race.close();
  });

  it.each(["705.59", "865.10"])("keeps the stock %s DSP in both ULTRA releases", async (version) => {
    const load = (suffix: string) => parseFotaPackage(
      fs.readFileSync(`public/firmware/V310.1.${version}${suffix}_fota.bin`),
    );
    const stock = await load("");
    expect(stock.regionShas[0]).toMatch(/^[a-f0-9]{64}$/);
    for (const suffix of ["_ultra", "_ultra_v1.7.0"]) {
      const ultra = await load(suffix);
      expect(ultra.regionShas[0]).toBe(stock.regionShas[0]);
      expect(ultra.movers[0]).toEqual(stock.movers[0]);
    }
  });

  it("verifies all bundled FOTA binaries match their catalog SHA-256, project, and version tag", async () => {
    const fs = await import("node:fs");
    const path = await import("node:path");
    const { COMMUNITY_FIRMWARES } = await import("./models");
    const expectedSuffix: Record<string, RegExp> = {
      "s865-865.10-ultra": /\.ULTRA\.v1\.7\.0$/,
      "s865-865.10-ultra-v150": /\.ULTRA\.v1\.5\.0$/,
      "s705-705.59-ultra": /\.ULTRA\.v1\.7\.0$/,
      "s705-705.59-ultra-v150": /\.ULTRA\.v1\.5\.0$/,
      "s605-605.27-ultra": /\.ULTRA(\.v\d+\.\d+\.\d+)?$/,
      "s865-865.10-arcade": /\.ARCADE$/,
      "s865-865.10-patched": /\.PATCH$/,
      "s865-865.10-official": /\.CC$/,
      "s705-705.59-official": /\.CC$/,
      "s605-605.27-official": /\.CC$/,
    };
    for (const [id, suffix] of Object.entries(expectedSuffix)) {
      const entry = COMMUNITY_FIRMWARES.find((f) => f.id === id);
      expect(entry?.bundledUrl).toBeTruthy();
      const rel = entry!.bundledUrl!.split("?")[0].replace(/^\.\//, "");
      const full = path.resolve(process.cwd(), "public", rel);
      const parsed = await parseFotaPackage(new Uint8Array(fs.readFileSync(full)));
      expect(parsed.sha256Valid).toBe(true);
      expect(parsed.isAB1571Compatible).toBe(true);
      expect(parsed.headerSha256).toBe(entry!.sha256);
      expect(parsed.targetProject).toBe(
        id.startsWith("s865") ? "S865" : id.startsWith("s705") ? "S705" : "S605",
      );
      expect(parsed.version).toMatch(suffix);

      // Verify active-partition fingerprints match verified FOTA TLV 0x0012 movers & TLV 0x0014 digests.
      expect(entry!.activePartitions).toBeDefined();
      expect(parsed.movers.length).toBeGreaterThanOrEqual(4);
      expect(parsed.regionShas.length).toBeGreaterThanOrEqual(4);
      expect(entry!.activePartitions!.cm4).toEqual({
        addr: parsed.movers[1].dstAddress,
        length: parsed.movers[1].length,
        sha256: parsed.regionShas[1],
      });
      expect(entry!.activePartitions!.rofs).toEqual({
        addr: parsed.movers[3].dstAddress,
        length: parsed.movers[3].length,
        sha256: parsed.regionShas[3],
      });
    }

    // Verify all additional AB1561/AB1562/AB1563 single & dual-LR catalog binaries (AirPods Max, Pro 2 V5.2, Gen 4 V2, Gen 3 V1E, Gen 2 V3E).
    for (const entry of COMMUNITY_FIRMWARES) {
      if (entry.id in expectedSuffix) continue;
      if (entry.bundledLeftUrl && entry.bundledRightUrl) {
        const lRel = entry.bundledLeftUrl.split("?")[0].replace(/^\.\//, "");
        const rRel = entry.bundledRightUrl.split("?")[0].replace(/^\.\//, "");
        const lParsed = await parseFotaPackage(
          new Uint8Array(fs.readFileSync(path.resolve(process.cwd(), "public", lRel))),
        );
        const rParsed = await parseFotaPackage(
          new Uint8Array(fs.readFileSync(path.resolve(process.cwd(), "public", rRel))),
        );
        expect(lParsed.sha256Valid).toBe(true);
        expect(rParsed.sha256Valid).toBe(true);
        expect(lParsed.isAirohaFotaCompatible).toBe(true);
        expect(rParsed.isAirohaFotaCompatible).toBe(true);
        expect(lParsed.headerSha256).toBe(entry.sha256);
        expect(rParsed.headerSha256).toBe(entry.rightSha256);
        if (entry.targetProject) {
          expect(lParsed.targetProject).toBe(entry.targetProject);
          expect(rParsed.targetProject).toBe(entry.targetProject);
        }
      } else if (entry.bundledUrl) {
        const rel = entry.bundledUrl.split("?")[0].replace(/^\.\//, "");
        const raw = new Uint8Array(
          fs.readFileSync(path.resolve(process.cwd(), "public", rel)),
        );
        if (rel.toLowerCase().endsWith(".up")) {
          const parsed = await parseHuilianUpPackage(raw);
          expect(parsed.magic).toBe("CONFIG");
          expect(parsed.chipId).toBe("SL6801");
          expect(parsed.integrity.ok).toBe(true);
          expect(parsed.integrity.hlkjHeaderCrcValid).toBe(true);
          expect(parsed.integrity.hlkjBootCrcValid).toBe(true);
          expect(parsed.integrity.firmBoot4kCrcValid).toBe(true);
          expect(parsed.integrity.otapBoot4kCrcValid).toBe(true);
          expect(parsed.crc16Ccitt).toBe(crc16Ccitt(0xffff, parsed.withIndexBytes));
          expect(parsed.sha256).toBe(entry.sha256);
          if (entry.huilianProductMode) {
            expect(normalizeHuilianProductMode(parsed.productMode)).toBe(
              normalizeHuilianProductMode(entry.huilianProductMode),
            );
          }
        } else {
          const parsed = await parseFotaPackage(raw);
          expect(parsed.sha256Valid).toBe(true);
          expect(parsed.isAirohaFotaCompatible).toBe(true);
          expect(parsed.headerSha256).toBe(entry.sha256);
          expect(isRofsOnlyFotaPackage(parsed)).toBe(entry.id.endsWith("-fs"));
          if (entry.targetProject) {
            expect(parsed.targetProject).toBe(entry.targetProject);
          }
        }
      }
    }

    // Every bundled entry must be uniquely identifiable by its (modelId, cm4, rofs) tuple.
    const seen = new Set<string>();
    for (const id of Object.keys(expectedSuffix)) {
      const entry = COMMUNITY_FIRMWARES.find((f) => f.id === id)!;
      const key = `${entry.modelId}:${entry.activePartitions!.cm4.sha256}:${entry.activePartitions!.rofs.sha256}`;
      expect(seen.has(key)).toBe(false);
      seen.add(key);
    }
  });
});

describe("Active firmware SHA-256 verification (RACE 0x0431)", () => {
  it("encodes 0x0431 request frames with storageType, role, addr LE32, length LE32", () => {
    const fAgent = buildPartitionSha256Frame(0, 0x001ca000, 0x0019d000);
    expect(toHex(fAgent)).toBe("055a0c003104000000a01c0000d01900");
    const fPartner = buildPartitionSha256Frame(1, 0x0046f000, 0x00032000);
    expect(toHex(fPartner)).toBe("055a0c003104000100f0460000200300");
  });

  it("identifies latest recommended firmware on S865 and S705 with matching partner", async () => {
    for (const [profile, expectedId] of [
      ["865.10-ultra", "s865-865.10-ultra"],
      ["705.59-ultra", "s705-705.59-ultra"],
    ] as const) {
      const transport = new DemoTransport(profile);
      const race = new RaceClient(transport);
      const dev = new YfyDevice(race);
      await dev.handshakeAndRead();

      const res = await dev.verifyInstalledFirmware();
      expect(res.status).toBe("latest");
      expect(res.matchedEntry?.id).toBe(expectedId);
      expect(res.latestRecommended?.id).toBe(expectedId);
      expect(res.cm4Sha256).toBe(res.matchedEntry?.activePartitions?.cm4.sha256);
      expect(res.rofsSha256).toBe(res.matchedEntry?.activePartitions?.rofs.sha256);
      expect(res.partnerMatchesAgent).toBe(true);
      expect(res.partner?.text.key).toBe("flash.installed.bothMatch");
      await race.close();
    }
  });

  it("identifies outdated community builds even when NVDM 0xFC06 still reports stock version", async () => {
    // DemoTransport("865.10-patched") reports V310.1.865.10 in 0xFC06, simulating a pre-tag build.
    const transport = new DemoTransport("865.10-patched");
    const race = new RaceClient(transport);
    const dev = new YfyDevice(race);
    const { info } = await dev.handshakeAndRead();
    expect(info.firmwareVersion).toBe("V310.1.865.10");

    const res = await dev.verifyInstalledFirmware();
    expect(res.status).toBe("outdated-community");
    expect(res.matchedEntry?.id).toBe("s865-865.10-patched");
    expect(res.latestRecommended?.id).toBe("s865-865.10-ultra");
    expect(res.partnerMatchesAgent).toBe(true);
    await race.close();

    // Arcade shares CM4 with PATCH but differs in ROFS — must still resolve uniquely.
    const arcadeTransport = new DemoTransport("865.10-arcade");
    const arcadeRace = new RaceClient(arcadeTransport);
    const arcadeRes = await verifyInstalledFirmware(arcadeRace);
    expect(arcadeRes.status).toBe("outdated-community");
    expect(arcadeRes.matchedEntry?.id).toBe("s865-865.10-arcade");
    expect(arcadeRes.latestRecommended?.id).toBe("s865-865.10-ultra");
    await arcadeRace.close();
  });

  it("tells ULTRA v1.7.0 apart from the v1.5.0 rollback and from an earlier v1.7.0 test build", async () => {
    // v1.5.0 stays listed as the rollback, so it is recognized, and v1.7.0 is offered.
    const v150 = new DemoTransport("865.10-ultra");
    v150.setActiveFirmwareEntry(0, "s865-865.10-ultra-v150");
    v150.setActiveFirmwareEntry(1, "s865-865.10-ultra-v150");
    const v150Race = new RaceClient(v150);
    const v150Res = await verifyInstalledFirmware(v150Race, {
      firmwareVersion: "V310.1.865.10.ULTRA.v1.5.0",
    });
    expect(v150Res.status).toBe("outdated-community");
    expect(v150Res.matchedEntry?.id).toBe("s865-865.10-ultra-v150");
    expect(v150Res.latestRecommended?.id).toBe("s865-865.10-ultra");
    expect(v150Res.latestRecommended?.version).toMatch(/^V310\.1\.865\.10\.ULTRA\.v1\.7\.0 /);
    expect(v150Res.partnerMatchesAgent).toBe(true);
    await v150Race.close();

    // The current v1.8.0 test build is recognized too: neither outdated nor unknown, and never recommended.
    const test9 = new DemoTransport("865.10-ultra");
    test9.setActiveFirmwareEntry(0, "s865-865.10-ultra-v180t9-tester");
    test9.setActiveFirmwareEntry(1, "s865-865.10-ultra-v180t9-tester");
    const test9Race = new RaceClient(test9);
    const test9Res = await verifyInstalledFirmware(test9Race, {
      firmwareVersion: "V310.1.865.10.ULTRA.v1.8T9",
    });
    expect(test9Res.status).toBe("tester-build");
    expect(test9Res.matchedEntry?.id).toBe("s865-865.10-ultra-v180t9-tester");
    expect(test9Res.latestRecommended?.id).toBe("s865-865.10-ultra");
    expect(test9Res.partnerMatchesAgent).toBe(true);
    expect(test9Res.text.key).toBe("flash.installed.testerBack");
    expect(test9Res.text.params?.latest).toMatch(/^V310\.1\.865\.10\.ULTRA\.v1\.7\.0 /);
    expect(test9Res.partner?.text.key).toBe("flash.installed.bothMatch");
    await test9Race.close();

    // Test 1 is no longer listed. Earbuds that run it are told about the newer one.
    const test1 = new DemoTransport("865.10-ultra");
    test1.setActiveFirmwareEntry(0, "s865-865.10-ultra-v180-tester");
    test1.setActiveFirmwareEntry(1, "s865-865.10-ultra-v180-tester");
    const test1Race = new RaceClient(test1);
    const test1Res = await verifyInstalledFirmware(test1Race, {
      firmwareVersion: "V310.1.865.10.ULTRA.v1.8T1",
    });
    expect(test1Res.status).toBe("tester-build");
    expect(test1Res.matchedEntry?.id).toBe("s865-865.10-ultra-v180-tester");
    expect(test1Res.text.key).toBe("flash.installed.testerNewerBack");
    expect(test1Res.text.params?.newer).toMatch(/^V310\.1\.865\.10\.ULTRA\.v1\.8T9 /);
    await test1Race.close();

    // The S705 test builds are recognized as well.
    for (const [id, version] of [
      ["s705-705.59-ultra-v17t1-tester", "V310.1.705.59.ULTRA.v1.7T1"],
      ["s705-705.59-ultra-v180t1-tester", "V310.1.705.59.ULTRA.v1.8T1"],
      ["s705-705.59-ultra-v180t2-tester", "V310.1.705.59.ULTRA.v1.8T2"],
      ["s705-705.59-ultra-v180t4-tester", "V310.1.705.59.ULTRA.v1.8T4"],
      ["s705-705.59-ultra-v180t5-tester", "V310.1.705.59.ULTRA.v1.8T5"],
      ["s705-705.59-ultra-v180t6-tester", "V310.1.705.59.ULTRA.v1.8T6"],
      ["s705-705.59-ultra-v180t8-tester", "V310.1.705.59.ULTRA.v1.8T8"],
      ["s705-705.59-ultra-v180t9-tester", "V310.1.705.59.ULTRA.v1.8T9"],
    ] as const) {
      const s705 = new DemoTransport("705.59-ultra");
      s705.setActiveFirmwareEntry(0, id);
      s705.setActiveFirmwareEntry(1, id);
      const s705Race = new RaceClient(s705);
      const s705Res = await verifyInstalledFirmware(s705Race, { firmwareVersion: version });
      expect(s705Res.status, id).toBe("tester-build");
      expect(s705Res.matchedEntry?.id).toBe(id);
      expect(s705Res.latestRecommended?.id).toBe("s705-705.59-ultra");
      expect(s705Res.partnerMatchesAgent, id).toBe(true);
      await s705Race.close();
    }

    // An internal v1.7.0 test build reported the same version string with a different CM4
    // (and the same ROFS). The version alone must not make it count as the release.
    const earlier = new DemoTransport("865.10-ultra");
    for (const role of [0, 1] as const) {
      earlier.setActivePartitionSha256(
        role,
        0x001ca000,
        0x0019d000,
        "72baacffac630a26e1fcc2490df5cbd753e0d0da84487a0b2759b21f44af38d8",
      );
    }
    const earlierRace = new RaceClient(earlier);
    const earlierRes = await verifyInstalledFirmware(earlierRace, {
      firmwareVersion: "V310.1.865.10.ULTRA.v1.7.0",
    });
    expect(earlierRes.status).toBe("unrecognized");
    expect(earlierRes.matchedEntry).toBeNull();
    expect(earlierRes.latestRecommended?.id).toBe("s865-865.10-ultra");
    await earlierRace.close();
  });

  it("identifies stock official firmware on S865 and S705", async () => {
    for (const [profile, expectedId, recommendedId] of [
      ["865.10", "s865-865.10-official", "s865-865.10-ultra"],
      ["705.59", "s705-705.59-official", "s705-705.59-ultra"],
    ] as const) {
      const transport = new DemoTransport(profile);
      const race = new RaceClient(transport);
      const dev = new YfyDevice(race);
      // Verify standalone call (reads NVKEY 0xFC06 + 0x0D00 without prior handshake).
      const res = await dev.verifyInstalledFirmware();
      expect(res.status).toBe("stock");
      expect(res.matchedEntry?.id).toBe(expectedId);
      expect(res.latestRecommended?.id).toBe(recommendedId);
      expect(res.partnerMatchesAgent).toBe(true);
      await race.close();
    }
  });

  it("reports unrecognized when active flash does not match any catalog build", async () => {
    // Older 865.8 stock build is not in the bundled catalog.
    const transport = new DemoTransport("865.8");
    const race = new RaceClient(transport);
    const dev = new YfyDevice(race);
    await dev.handshakeAndRead();

    const res = await dev.verifyInstalledFirmware();
    expect(res.status).toBe("unrecognized");
    expect(res.matchedEntry).toBeNull();
    expect(res.latestRecommended?.id).toBe("s865-865.10-ultra");
    expect(res.cm4Sha256).toHaveLength(64);
    expect(res.rofsSha256).toHaveLength(64);
    expect(res.partnerMatchesAgent).toBe(true);
    await race.close();

    // Custom chime pack: CM4 matches ULTRA, but ROFS is custom -> still unrecognized with helpful detail.
    const custom = new DemoTransport("865.10-ultra");
    custom.setActivePartitionSha256(
      0,
      0x0046f000,
      0x00032000,
      "deadbeef".repeat(8),
    );
    custom.setActivePartitionSha256(
      1,
      0x0046f000,
      0x00032000,
      "deadbeef".repeat(8),
    );
    const customRace = new RaceClient(custom);
    const customRes = await verifyInstalledFirmware(customRace);
    expect(customRes.status).toBe("unrecognized");
    expect(customRes.text.key).toBe("flash.installed.otherChimes");
    await customRace.close();
  });

  it("detects partner mismatch and handles unlinked partner / checkPartner=false", async () => {
    const transport = new DemoTransport("865.10-ultra");
    // Partner still on stock 865.10 while agent is on ULTRA.
    transport.setActiveFirmwareEntry(1, "s865-865.10-official");
    const race = new RaceClient(transport);
    const dev = new YfyDevice(race);
    await dev.handshakeAndRead();

    const mismatch = await dev.verifyInstalledFirmware();
    expect(mismatch.status).toBe("latest");
    expect(mismatch.matchedEntry?.id).toBe("s865-865.10-ultra");
    expect(mismatch.partnerMatchesAgent).toBe(false);
    expect(mismatch.partner?.text.key).toBe("flash.installed.differ");

    // Explicitly skipping partner check returns partnerMatchesAgent = null.
    const skipped = await dev.verifyInstalledFirmware({ checkPartner: false });
    expect(skipped.partnerMatchesAgent).toBeNull();
    expect(skipped.partner?.text.key).toBe("flash.installed.oneChecked");

    // Single bud (no AWS peer) returns partnerMatchesAgent = null.
    transport.peerConnected = false;
    const single = await verifyInstalledFirmware(race, {
      firmwareVersion: "V310.1.865.10.ULTRA",
    });
    expect(single.partnerMatchesAgent).toBeNull();
    await race.close();
  });

  it("returns unsupported when 0x0431 is rejected, times out, or model is uncataloged", async () => {
    // Immediate non-zero 0x5B status error.
    const errTransport = new DemoTransport("865.10-ultra");
    errTransport.sha256Mode = "error";
    const errRace = new RaceClient(errTransport);
    const errRes = await verifyInstalledFirmware(errRace);
    expect(errRes.status).toBe("unsupported");
    expect(errRes.matchedEntry).toBeNull();
    expect(errRes.cm4Sha256).toBeNull();
    expect(errRes.rofsSha256).toBeNull();
    expect(errRes.partnerMatchesAgent).toBeNull();
    await errRace.close();

    // Silent timeout (firmware without 0x0431 handler).
    const toTransport = new DemoTransport("865.10-ultra");
    toTransport.sha256Mode = "timeout";
    const toRace = new RaceClient(toTransport);
    expect(
      await queryPartitionSha256(toRace, 0, 0x0046f000, 0x00032000, {
        timeoutMs: 60,
      }),
    ).toBeNull();
    const toRes = await verifyInstalledFirmware(toRace, { timeoutMs: 60 });
    expect(toRes.status).toBe("unsupported");
    await toRace.close();

    // Uncataloged YFY project (e.g. S999).
    const otherTransport = new DemoTransport("865.10");
    const otherRace = new RaceClient(otherTransport);
    const otherRes = await verifyInstalledFirmware(otherRace, {
      firmwareVersion: "V310.1.999.12",
    });
    expect(otherRes.status).toBe("unsupported");
    expect(otherRes.detail).toContain("S999");
    await otherRace.close();
  });
});

describe("Huilian (StarFun) protocol & LFSR crypto", () => {
  it("encrypts and decrypts symmetrically with SmartLinkCore LFSR poly 0xD103", () => {
    const plain = new TextEncoder().encode("AirRepsHuilian377H3TestPayload!!");
    const enc = huilianLfsrEncrypt(0x4a7f, plain);
    expect(enc).not.toEqual(plain);
    const dec = huilianLfsrEncrypt(0x4a7f, enc);
    expect(dec).toEqual(plain);
    expect(
      crc8Maxim(new Uint8Array([0x01, 0x02, 0x03])),
    ).toBeGreaterThanOrEqual(0);
    expect(
      crc16Ccitt(0, new Uint8Array([0x01, 0x02, 0x03])),
    ).toBeGreaterThanOrEqual(0);
  });

  it("completes Huilian handshake, reads L/R/Case battery, and writes settings on Demo", async () => {
    const transport = new HuilianDemoTransport();
    const client = new HuilianClient(transport);
    const { info, settings } = await client.handshakeAndRead();
    expect(info.chipModel).toBe("377H3");
    expect(info.batteryLeft).toBe(89);
    expect(info.batteryRight).toBe(92);
    expect(info.batteryCase).toBe(78);
    expect(settings.popupEnabled).toBe(true);

    await client.setPopup(false);
    await client.setNoiseMode("adaptive");
    await client.setSpatialMode("head-tracked");
    await client.setBluetoothName("Towy HL Pro 3");
    await client.applyCustomEqGains([
      { freq: 64, gain: 3.5, q: 1.4, enabled: true },
      { freq: 1000, gain: -1.0, q: 1.4, enabled: true },
    ]);
    await client.close();
  });
});

describe("Browser read-only firmware dumper", () => {
  it("dumps ROFS header region from DemoTransport using hardware-true 8-byte 0x0403 header", async () => {
    const transport = new DemoTransport("865.8");
    const race = new RaceClient(transport);
    const responses: { cmd: number; type: number; payload: Uint8Array }[] = [];
    race.onFrame((f) => {
      if (f.cmd === RACE_CMD.STORAGE_PAGE_READ && f.type === 0x5b) {
        responses.push(f);
      }
    });
    const bytes = await dumpFlashRegion(race, 0x0046f000, 512, {
      onProgress: () => {},
    });
    expect(bytes.length).toBe(512);
    expect(new TextDecoder().decode(bytes.subarray(0, 4))).toBe("ROFS");
    expect(responses.length).toBe(2);
    for (const [i, f] of responses.entries()) {
      expect(f.payload.length).toBe(8 + 256);
      const view = new DataView(f.payload.buffer, f.payload.byteOffset, f.payload.byteLength);
      expect(view.getUint32(4, true)).toBe(0x0046f000 + i * 256);
    }
    await race.close();
  });

  it("selects chip-accurate 4 MB presets for AB1561M/AB1562 and 8 MB presets for AB1571AM", () => {
    const ab1561m = getDumpPresetsForDevice("AB1561M", "V152.6.20.125");
    expect(ab1561m).toBe(DUMP_PRESETS_AB1561M);
    expect(ab1561m.find((p) => p.id === "rofs-chimes")?.startAddr).toBe(0x001ea000);
    expect(ab1561m.find((p) => p.id === "rofs-chimes")?.length).toBe(0x000b9000);
    expect(ab1561m.find((p) => p.id === "full-4mb")?.length).toBe(0x00400000);

    const ab1562 = getDumpPresetsForDevice("AB1562AE", "V310.6.505.190");
    expect(ab1562).toBe(DUMP_PRESETS_AB1562);
    expect(ab1562.find((p) => p.id === "rofs-chimes")?.startAddr).toBe(0x001a6000);
    expect(ab1562.find((p) => p.id === "full-4mb")?.length).toBe(0x00400000);

    const ab1571 = getDumpPresetsForDevice("AB1571AM", "V310.1.865.10");
    expect(ab1571).toBe(DUMP_PRESETS);
    expect(ab1571.find((p) => p.id === "full-8mb")?.length).toBe(0x00800000);
  });
});

// Keep RACE_TYPE_RESPONSE referenced
import { HrClient } from "./hr";
import { HrDemoTransport } from "./demo/hr";
import { lineOf, saying } from "./testing/flashLines";
import { extractProjectCode, getFlyccFotaUrls } from "./airohaProject";

describe("HR (BullSuper) AT-over-SPP protocol & serial writes", () => {
  it("completes AT+CB handshake, reads L/R/Case battery, and writes Case/Left/Right serials", async () => {
    const transport = new HrDemoTransport();
    const hr = new HrClient(transport);
    const { info, settings } = await hr.handshakeAndRead();
    expect(info.chipModel).toContain("AB1562AE");
    expect(info.batteryLeft).toBe(90);
    expect(info.batteryRight).toBe(86);
    expect(info.batteryCase).toBe(78);
    expect(info.serial).toBe("TH54W71MW1");
    expect(settings.ancMode).toBe("anc");

    expect(await hr.setSerial("NEWCASE1234")).toBe("NEWCASE1234");
    expect(await hr.setSerialLeft("NEWLEFT1234")).toBe("NEWLEFT1234");
    expect(await hr.setSerialRight("NEWRIGHT123")).toBe("NEWRIGHT123");
    await hr.close();
  });
});

describe("WebBluetoothRaceTransport (Airoha BLE GATT RACE)", () => {
  it("chunks outgoing RACE frames, falls back to 20 B on GATT write error, and streams RX notifications", async () => {
    const writes: Uint8Array[] = [];
    let failLarge = true;
    const rxListeners = new Set<(ev: Event) => void>();
    const discListeners = new Set<() => void>();

    const txChar = {
      properties: { write: true, writeWithoutResponse: true },
      startNotifications: async () => txChar,
      writeValueWithResponse: async (value: BufferSource) => {
        const bytes =
          value instanceof Uint8Array
            ? value.slice()
            : ArrayBuffer.isView(value)
              ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice()
              : new Uint8Array(value).slice();
        if (failLarge && bytes.length > 20) {
          failLarge = false;
          throw new Error("GATT write length rejected");
        }
        writes.push(bytes);
      },
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    const rxChar = {
      value: null as DataView | null,
      properties: { notify: true },
      startNotifications: async () => rxChar,
      stopNotifications: async () => rxChar,
      addEventListener: (_e: string, cb: (ev: Event) => void) => rxListeners.add(cb),
      removeEventListener: (_e: string, cb: (ev: Event) => void) => rxListeners.delete(cb),
    };
    let gattConnected = true;
    const gattServer = {
      get connected() {
        return gattConnected;
      },
      connect: async () => gattServer,
      disconnect: () => {
        gattConnected = false;
      },
      getPrimaryService: async (uuid: string) => {
        expect(uuid).toBe(AIROHA_GATT_SERVICE_UUID);
        return {
          getCharacteristic: async (cuuid: string) => {
            if (cuuid === AIROHA_GATT_TX_UUID) return txChar;
            if (cuuid === AIROHA_GATT_RX_UUID) return rxChar;
            throw new Error(`Unexpected characteristic ${cuuid}`);
          },
        };
      },
    };
    const fakeDevice = {
      name: "AirPods Pro 2 V5.2 TB",
      gatt: gattServer,
      addEventListener: (_e: string, cb: () => void) => discListeners.add(cb),
      removeEventListener: (_e: string, cb: () => void) => discListeners.delete(cb),
    };

    const origNav = globalThis.navigator;
    vi.stubGlobal("navigator", {
      bluetooth: {
        requestDevice: async (opts: {
          acceptAllDevices?: boolean;
          optionalServices?: string[];
        }) => {
          expect(opts.acceptAllDevices).toBe(true);
          expect(opts.optionalServices).toContain(AIROHA_GATT_SERVICE_UUID);
          return fakeDevice;
        },
      },
    });
    try {
      const transport = await WebBluetoothRaceTransport.connect();
      expect(transport.kind).toBe("webbluetooth");
      expect(transport.connected).toBe(true);

      const received: Uint8Array[] = [];
      transport.onData((chunk) => received.push(chunk));

      // Write 55 bytes -> first 55-byte attempt fails and transport falls back to 20-byte chunks.
      const payload = new Uint8Array(55);
      for (let i = 0; i < payload.length; i++) payload[i] = i & 0xff;
      await transport.write(payload);
      expect(writes.map((w) => w.length)).toEqual([20, 20, 15]);
      const joined = new Uint8Array(55);
      let off = 0;
      for (const w of writes) {
        joined.set(w, off);
        off += w.length;
      }
      expect(joined).toEqual(payload);

      // Simulate RX notification frame.
      const frame = buildRaceFrame(RACE_CMD.GET_SDK_VERSION, new Uint8Array([0x41, 0x42]), RACE_TYPE_RESPONSE);
      rxChar.value = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
      for (const cb of rxListeners) {
        cb({ target: rxChar } as unknown as Event);
      }
      expect(received).toHaveLength(1);
      expect(received[0]).toEqual(frame);

      let disconnected = false;
      transport.onDisconnect(() => {
        disconnected = true;
      });
      await transport.close();
      expect(disconnected).toBe(true);
      expect(transport.connected).toBe(false);
    } finally {
      vi.stubGlobal("navigator", origNav);
    }
  });

  it("bounds stalled device.gatt.connect(), disconnects, and cleans up late resolutions", async () => {
    let disconnectCalls = 0;
    let lateResolve!: (s: unknown) => void;
    const gattServer = {
      connected: false,
      connect: () =>
        new Promise((resolve) => {
          lateResolve = resolve;
        }),
      disconnect: () => {
        disconnectCalls++;
      },
      getPrimaryService: async () => {
        throw new Error("should not reach service discovery");
      },
    };
    const origNav = globalThis.navigator;
    vi.stubGlobal("navigator", {
      bluetooth: {
        requestDevice: async () => ({
          name: "AirPods Pro 2 V5.2 TB",
          gatt: gattServer,
          addEventListener: () => {},
          removeEventListener: () => {},
        }),
      },
    });
    try {
      await expect(
        WebBluetoothRaceTransport.connect({ connectTimeoutMs: 40 }),
      ).rejects.toThrow(/BLE GATT connection timed out/i);
      expect(disconnectCalls).toBe(1);

      // Simulate Chrome resolving gatt.connect() after Studio timed out -> must disconnect cleanly.
      lateResolve(gattServer);
      await new Promise((r) => setTimeout(r, 10));
      expect(disconnectCalls).toBe(2);
    } finally {
      vi.stubGlobal("navigator", origNav);
    }
  });

  it("bounds stalled GATT service discovery and disconnects cleanly", async () => {
    let disconnectCalls = 0;
    const gattServer = {
      connected: true,
      connect: async () => gattServer,
      disconnect: () => {
        disconnectCalls++;
        gattServer.connected = false;
      },
      getPrimaryService: () => new Promise(() => {}),
    };
    const origNav = globalThis.navigator;
    vi.stubGlobal("navigator", {
      bluetooth: {
        requestDevice: async () => ({
          name: "AirPods Pro 2 V5.2 TB",
          gatt: gattServer,
          addEventListener: () => {},
          removeEventListener: () => {},
        }),
      },
    });
    try {
      await expect(
        WebBluetoothRaceTransport.connect({ discoveryTimeoutMs: 40 }),
      ).rejects.toThrow(/service discovery timed out/i);
      expect(disconnectCalls).toBeGreaterThanOrEqual(1);
    } finally {
      vi.stubGlobal("navigator", origNav);
    }
  });

  it("falls back to Huilian StarFun BLE GATT (0xFFF0) when Airoha service is absent", async () => {
    const writes: Uint8Array[] = [];
    const rxListeners = new Set<(ev: Event) => void>();
    const txChar = {
      properties: { write: true, writeWithoutResponse: true },
      startNotifications: async () => txChar,
      writeValueWithResponse: async (buf: BufferSource) => {
        writes.push(
          buf instanceof Uint8Array
            ? buf.slice()
            : new Uint8Array(buf as ArrayBuffer).slice(),
        );
      },
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    const rxChar = {
      value: null as DataView | null,
      properties: { notify: true },
      startNotifications: async () => rxChar,
      stopNotifications: async () => rxChar,
      addEventListener: (_e: string, cb: (ev: Event) => void) => rxListeners.add(cb),
      removeEventListener: (_e: string, cb: (ev: Event) => void) => rxListeners.delete(cb),
    };
    const gattServer = {
      connected: true,
      connect: async () => gattServer,
      disconnect: () => {
        gattServer.connected = false;
      },
      getPrimaryService: async (uuid: string) => {
        if (uuid === AIROHA_GATT_SERVICE_UUID) {
          throw new Error("Service not found");
        }
        if (uuid === HUILIAN_GATT_SERVICE_UUID) {
          return {
            getCharacteristic: async (cUuid: string) => {
              if (cUuid === HUILIAN_GATT_TX_UUID) return txChar;
              if (cUuid === HUILIAN_GATT_RX_UUID) return rxChar;
              throw new Error(`Unexpected char ${cUuid}`);
            },
          };
        }
        throw new Error(`Unexpected service ${uuid}`);
      },
    };
    let requestedServices: string[] = [];
    const origNav = globalThis.navigator;
    vi.stubGlobal("navigator", {
      bluetooth: {
        requestDevice: async (opts: { optionalServices?: string[] }) => {
          requestedServices = opts.optionalServices ?? [];
          return {
            name: "AirPods Pro V5.4 Huilian",
            gatt: gattServer,
            addEventListener: () => {},
            removeEventListener: () => {},
          };
        },
      },
    });
    try {
      const transport = await WebBluetoothRaceTransport.connect();
      expect(requestedServices).toContain(AIROHA_GATT_SERVICE_UUID);
      expect(requestedServices).toContain(HUILIAN_GATT_SERVICE_UUID);
      expect(transport.protocol).toBe("huilian");
      expect(transport.name).toContain("StarFun");

      const received: Uint8Array[] = [];
      transport.onData((chunk) => received.push(chunk));
      const txFrame = new Uint8Array([0xc0, 0x01, 0x02, 0xaa, 0xbb]);
      await transport.write(txFrame);
      expect(writes).toEqual([txFrame]);

      const rxFrame = new Uint8Array([0xc0, 0x01, 0x02, 0x53, 0x4c]);
      rxChar.value = new DataView(rxFrame.buffer);
      for (const cb of rxListeners) {
        cb({ target: rxChar } as unknown as Event);
      }
      expect(received).toEqual([rxFrame]);
      await transport.close();
    } finally {
      vi.stubGlobal("navigator", origNav);
    }
  });

  it("formats macOS IOBluetooth RFCOMM caveats with macOS Bridge guidance", () => {
    const sppMsg = formatWebSerialOpenError(
      "Failed to open serial port.",
      "00001101-0000-1000-8000-00805f9b34fb",
      "macos",
    );
    expect(sppMsg).toContain("SL_SPP");
    expect(sppMsg).toContain("channel 3 as channel 1");
    expect(sppMsg).toContain("Connect via macOS Bridge");

    const raceMsg = formatWebSerialOpenError(
      "Failed to open serial port.",
      "00000000-0000-0000-0099-aabbccddeeff",
      "macos",
    );
    expect(raceMsg).toContain("AB1562AE");
    expect(raceMsg).toContain("Headset_HS");
    expect(raceMsg).toContain("Connect via macOS Bridge");

    // A Mac is never told to switch to another operating system.
    for (const msg of [sppMsg, raceMsg]) {
      expect(msg).not.toMatch(/Windows|Linux|Android/);
    }
    // Other systems get the facts only: the macOS cause does not apply to them.
    for (const os of ["windows", "linux", "chromeos"] as const) {
      expect(
        formatWebSerialOpenError(
          "Failed to open serial port.",
          "00000000-0000-0000-0099-aabbccddeeff",
          os,
        ),
      ).toBe(
        "Failed to open serial port. (service: 00000000-0000-0000-0099-aabbccddeeff)",
      );
    }
  });

  it("parses AB1562 FOTA version (0x1C07) and AE company/module info (0x1C09) payloads", () => {
    const enc = new TextEncoder();
    const verBytes = enc.encode("31.6.505.109");
    const verPayload = new Uint8Array(4 + verBytes.length);
    verPayload.set([0x00, 0x01, 0xff, verBytes.length], 0);
    verPayload.set(verBytes, 4);
    expect(parseFotaVersion1562Payload(verPayload)).toBe("31.6.505.109");
    expect(parseFotaVersion1562Payload(new Uint8Array([0x01, 0x01, 0xff, 3, 65, 66, 67]))).toBeNull();

    const infoBuf = new Uint8Array(49);
    infoBuf.set([23, 5, 15], 6); // 2023/05/15
    infoBuf.set(enc.encode("S505_cc ultra"), 9);
    infoBuf.set(enc.encode("AB1562AE_ENC+_L"), 29);
    const aePayload = new Uint8Array(4 + infoBuf.length);
    aePayload.set([0x00, 0x01, 0xff, infoBuf.length], 0);
    aePayload.set(infoBuf, 4);
    expect(parseFotaAeInfo1562Payload(aePayload)).toEqual({
      companyName: "S505_cc ultra",
      moduleName: "AB1562AE_ENC+_L",
    });

    // Short module-only payload
    const shortMod = enc.encode("AB1562AE");
    const shortPayload = new Uint8Array(4 + shortMod.length);
    shortPayload.set([0x00, 0x01, 0xff, shortMod.length], 0);
    shortPayload.set(shortMod, 4);
    expect(parseFotaAeInfo1562Payload(shortPayload)).toEqual({
      companyName: null,
      moduleName: "AB1562AE",
    });
  });

  it("reads AB1562 firmware version & AE info via 0x1C07/0x1C09 when NVKEY 0xFC06 is empty", async () => {
    const enc = new TextEncoder();
    const listeners = new Set<(chunk: Uint8Array) => void>();
    const transport = {
      kind: "demo" as const,
      name: "Mock AB1562",
      connected: true,
      onData(cb: (chunk: Uint8Array) => void) {
        listeners.add(cb);
        return () => listeners.delete(cb);
      },
      onDisconnect() {
        return () => {};
      },
      async write(data: Uint8Array) {
        const cmd = data[4] | (data[5] << 8);
        const payload = data.slice(6);
        const emit = (frame: Uint8Array) => {
          queueMicrotask(() => {
            for (const cb of listeners) cb(frame);
          });
        };
        if (cmd === RACE_CMD.YFY_VENDOR && payload[0] === 0x09) {
          emit(buildRaceFrame(RACE_CMD.YFY_VENDOR, new Uint8Array([0x09, 0x00, 0x00, 90, 88, 0, 0, 0]), RACE_TYPE_RESPONSE));
        } else if (cmd === RACE_CMD.YFY_VENDOR && payload[0] === 0x0a) {
          const settings = new Uint8Array(38);
          settings[0] = 0x0a;
          settings[1] = 0; // popup on
          emit(buildRaceFrame(RACE_CMD.YFY_VENDOR, settings, RACE_TYPE_RESPONSE));
        } else if (cmd === RACE_CMD.NVKEY_READ) {
          const key = payload[0] | (payload[1] << 8);
          if (key === 0xfb02) {
            const val = enc.encode("A2698");
            const out = new Uint8Array(2 + val.length);
            out[0] = val.length;
            out.set(val, 2);
            emit(buildRaceFrame(RACE_CMD.NVKEY_READ, out, RACE_TYPE_RESPONSE));
          } else {
            // Empty NVKEY (including 0xFC06 on AB1562_SDK_V1.3.0)
            emit(buildRaceFrame(RACE_CMD.NVKEY_READ, new Uint8Array([0, 0]), RACE_TYPE_RESPONSE));
          }
        } else if (cmd === RACE_CMD.GET_SDK_VERSION) {
          emit(buildRaceFrame(RACE_CMD.GET_SDK_VERSION, new Uint8Array([0]), RACE_TYPE_RESPONSE));
        } else if (cmd === RACE_CMD.GET_BUILD_INFO) {
          emit(buildRaceFrame(RACE_CMD.GET_BUILD_INFO, enc.encode("AB1562_SDK_V1.3.0\x002023/05/15 17:51:24\x00"), RACE_TYPE_RESPONSE));
        } else if (cmd === RACE_CMD.FOTA_GET_VERSION) {
          // 0x5B ACK first, then 0x5D indication (matches real AB1562 firmware)
          emit(buildRaceFrame(RACE_CMD.FOTA_GET_VERSION, new Uint8Array([0x00]), RACE_TYPE_RESPONSE));
          const v = enc.encode("31.6.505.109");
          const ind = new Uint8Array(4 + v.length);
          ind.set([0x00, 0x01, 0xff, v.length], 0);
          ind.set(v, 4);
          emit(buildRaceFrame(RACE_CMD.FOTA_GET_VERSION, ind, RACE_TYPE_INDICATION));
        } else if (cmd === RACE_CMD.FOTA_GET_AE_INFO) {
          emit(buildRaceFrame(RACE_CMD.FOTA_GET_AE_INFO, new Uint8Array([0x00]), RACE_TYPE_RESPONSE));
          const infoBuf = new Uint8Array(49);
          infoBuf.set(enc.encode("S505_cc ultra"), 9);
          infoBuf.set(enc.encode("AB1562AE_ENC+_L"), 29);
          const ind = new Uint8Array(4 + infoBuf.length);
          ind.set([0x00, 0x01, 0xff, infoBuf.length], 0);
          ind.set(infoBuf, 4);
          emit(buildRaceFrame(RACE_CMD.FOTA_GET_AE_INFO, ind, RACE_TYPE_INDICATION));
        } else if (cmd === RACE_CMD.RELAY_GET_AVA_DST) {
          emit(buildRaceFrame(RACE_CMD.RELAY_GET_AVA_DST, new Uint8Array([0x05, 0x01]), RACE_TYPE_RESPONSE));
        }
      },
      async close() {},
    };

    const race = new RaceClient(transport);
    const yfy = new YfyDevice(race);
    const { info } = await yfy.handshakeAndRead();
    expect(info.firmwareVersion).toBe("31.6.505.109");
    expect(info.fotaCompany).toBe("S505_cc ultra");
    expect(info.fotaModule).toBe("AB1562AE_ENC+_L");
    expect(info.modelNumber).toBe("A2698");
    await race.close();
  });

  it("resolves Pro 2 V5.2 TB (S505 / A2698 + AB1562) and matches official AB1562 FOTA filenames", () => {
    expect(resolveModel("31.6.505.109")?.id).toBe("pro2-v52-tb");
    expect(
      resolveModel(null, {
        modelNumber: "A2698",
        buildInfo: ["AB1562_SDK_V1.3.0", "2023/05/15 17:51:24"],
      })?.id,
    ).toBe("pro2-v52-tb");

    const s505Urls = getFlyccFotaUrls("31.6.505.109");
    expect(s505Urls?.project).toBe("S505");
    expect(s505Urls?.chip).toBe("AB1562AE");
    expect(s505Urls?.manifestUrl).toBe(
      "http://twsfota.198509.xyz/tws_fota_bin/S505/AB1562AE/fota",
    );

    // Official AB1562 FOTA binaries store literal "version_string" in TLV 0x0013
    expect(
      checkFotaProjectMatch(
        "31.6.505.109",
        "version_string",
        "S505_cc ultra_AB1562AE_V310.6.505.153_left_FotaPackage.bin",
      ).ok,
    ).toBe(true);
    // Cross-model flashing remains strictly blocked
    expect(
      checkFotaProjectMatch(
        "31.6.505.109",
        "version_string",
        "V310.1.705.59_fota.bin",
      ).ok,
    ).toBe(false);
    expect(checkFotaProjectMatch("31.6.505.109", "version_string").ok).toBe(
      false,
    );
  });

  it("resolves AirPods Max V2 TB Metal (H22 / AB1561M) OTA URLs and factory V152.6.20.22 company hint", () => {
    const h22Urls = getFlyccFotaUrls("V152.6.22.23");
    expect(h22Urls?.project).toBe("H22");
    expect(h22Urls?.chip).toBe("AB1561M");
    expect(h22Urls?.manifestUrl).toBe(
      "http://twsfota.198509.xyz/headset_fota_bin/H22/AB1561M/fota",
    );

    // Factory H22 units report V152.6.20.22 with fotaCompany "H22_cc pro max"
    const h22FactoryUrls = getFlyccFotaUrls("V152.6.20.22", "H22_cc pro max");
    expect(h22FactoryUrls?.project).toBe("H22");
    expect(h22FactoryUrls?.chip).toBe("AB1561M");

    expect(
      checkFotaProjectMatch(
        "V152.6.20.22",
        "version_string",
        "H22_cc pro max_AB1561M_V152.6.22.131_FotaPackage.bin",
        "H22_cc pro max",
      ).ok,
    ).toBe(true);
    // H22 must still reject H20 cross-model binaries
    expect(
      checkFotaProjectMatch(
        "V152.6.20.22",
        "version_string",
        "H20_V152.6.20.126_ultra_name_fota.bin",
        "H22_cc pro max",
      ).ok,
    ).toBe(false);
  });

  it("resolves AirPods Max V2 TB (H23 & H21 / AB1561M) OTA URLs, dump presets, and cross-model guards", () => {
    const h23Urls = getFlyccFotaUrls("152.6.23.41");
    expect(h23Urls?.project).toBe("H23");
    expect(h23Urls?.chip).toBe("AB1561M");
    expect(h23Urls?.manifestUrl).toBe(
      "http://twsfota.198509.xyz/headset_fota_bin/H23/AB1561M/fota",
    );

    const h21Urls = getFlyccFotaUrls("V152.6.21.124");
    expect(h21Urls?.project).toBe("H21");
    expect(h21Urls?.chip).toBe("AB1561M");
    expect(h21Urls?.manifestUrl).toBe(
      "http://twsfota.198509.xyz/headset_fota_bin/H21/AB1561M/fota",
    );

    expect(
      checkFotaProjectMatch(
        "152.6.23.41",
        "version_string",
        "H23_cc pro max_AB1561M_V152.6.23.50_FotaPackage.bin",
      ).ok,
    ).toBe(true);
    expect(
      checkFotaProjectMatch(
        "152.6.23.41",
        "version_string",
        "H22_cc pro max_AB1561M_V152.6.22.131_FotaPackage.bin",
      ).ok,
    ).toBe(false);

    const presets = getDumpPresetsForDevice(undefined, "152.6.23.41");
    expect(presets.find((p) => p.id === "full-4mb")?.length).toBe(0x00400000);
  });

  it("resolves S82 (AB1563E) and S400 (AB1562U) FlyCC FOTA URLs without falling back to AB1571AM", () => {
    const s82Urls = getFlyccFotaUrls("31.6.82.8");
    expect(s82Urls?.project).toBe("S82");
    expect(s82Urls?.chip).toBe("AB1563E");
    expect(s82Urls?.manifestUrl).toBe(
      "http://twsfota.198509.xyz/tws_fota_bin/S82/AB1563E/fota",
    );

    const s400Urls = getFlyccFotaUrls("130.32.400.117");
    expect(s400Urls?.project).toBe("S400");
    expect(s400Urls?.chip).toBe("AB1562U");
    expect(s400Urls?.manifestUrl).toBe(
      "http://twsfota.198509.xyz/tws_fota_bin/S400/AB1562U/fota",
    );
  });
});

void RACE_TYPE_RESPONSE;
