import { describe, expect, it, vi } from "vitest";
import { RACE_CMD, RaceClient, RaceStreamParser, fromHex, toHex } from "./race";
import { DemoTransport } from "./transport";
import {
  ANC_BUTTON_LABELS,
  ANC_SCENE_7X_LABELS,
  ANC_SCENE_LABELS,
  DIGITAL_CROWN_LABELS,
  END_CALL_LABELS,
  IN_EAR_SENSITIVITY_DEFAULT,
  MAX2_COLOR_LABELS,
  MAX_COLOR_LABELS,
  PRESS_SENSITIVITY_DEFAULT,
  YFY_PROJECT_MAX_1MIC,
  YFY_PROJECT_MAX_2MIC,
  YFY_865_10_NOOP_SETTING_IDS,
  YFY_NVKEY,
  YFY_SETTING_ID,
  YfyDevice,
  buildFindMeFrame,
  buildSetSettingFrame,
  inferPreSpatialEqIndex,
  isYfy86510,
  parseYfyHeadTrackingWearEvent,
  spatialEqSlotIndex,
  buildLegacyConfigFrame,
  parseYfyCheckDevice,
  parseYfyGyroCalEvent,
  parseYfySettings,
  parseYfyStatusEvent,
} from "./yfy";
import {
  CUSTOM_PEQ_COEF_NVKEY_BASE,
  PeqController,
  createDefaultBands,
} from "./peq";
import { resolveModel } from "../util";

describe("YFY extended settings (FlyCC SettingFragment)", () => {
  it("reads and writes press timing, wind sensitivity, ANC filter, touch-when-worn and gesture direction", async () => {
    const race = new RaceClient(new DemoTransport("865.8"));
    const dev = new YfyDevice(race);
    const { settings } = await dev.handshakeAndRead();
    expect(settings.pressTimingSupported).toBe(true);
    // Demo byte 19 = 0x20: speed Faster (0), hold Longer (2).
    expect(settings.pressSpeed).toBe(0);
    expect(settings.holdDuration).toBe(2);

    let s = await dev.setPressTiming(2, 1);
    expect(s.pressSpeed).toBe(2);
    expect(s.holdDuration).toBe(1);
    expect(s.raw[19]).toBe(0x12);

    s = await dev.setWindSensitivity(2);
    expect(s.windSensitivity).toBe(2);

    s = await dev.setAncFilter(2);
    expect(s.ancFilter).toBe(2);

    s = await dev.setTouchWhileWorn(true);
    expect(s.touchWhileWorn).toBe(true);

    // Keeps the 0x10 "gestures on" bit while flipping the accept motion.
    s = await dev.setHeadGestureAccept(true, s.headGesturesRaw);
    expect(s.headGestureAcceptShake).toBe(true);
    expect(s.headGestures).toBe(true);
    s = await dev.setHeadGestureAccept(false, s.headGesturesRaw);
    expect(s.headGestureAcceptShake).toBe(false);
    expect(s.headGestures).toBe(true);

    // Gyro actions are acknowledged without touching stored settings.
    const before = s.raw.slice();
    s = await dev.calibrateGyro();
    s = await dev.syncGyro();
    expect(Array.from(s.raw)).toEqual(Array.from(before));
    await race.close();
  });

  it("reads, writes, and resets Call Control (26), In-Ear Sensitivity L/R (31/32), Press Sensitivity (17/18), Left/Right Adapt (35), and standard toggles", async () => {
    const race = new RaceClient(new DemoTransport("865.8"));
    const dev = new YfyDevice(race);
    const { settings } = await dev.handshakeAndRead();

    expect(settings.endCallSupported).toBe(true);
    expect(settings.endCall).toBe(0);
    expect(settings.inEarSensitivitySupported).toBe(true);
    expect(settings.inEarSensitivityL).toBe(40);
    expect(settings.inEarSensitivityR).toBe(40);
    // Demo is not an AirPods Max unit — no ghost Max controls.
    expect(settings.isAirPodsMax).toBe(false);
    expect(settings.digitalCrownSupported).toBe(false);
    expect(settings.ancButtonSupported).toBe(false);
    expect(settings.maxColorSupported).toBe(false);

    // Setting 26: End Call (0 = Press Once, 1 = Press Twice)
    let s = await dev.setEndCall(1);
    expect(s.endCall).toBe(1);
    expect(s.raw[YFY_SETTING_ID.END_CALL]).toBe(1);
    s = await dev.setEndCall(0);
    expect(s.endCall).toBe(0);

    // Settings 31 & 32: In-Ear Detection Sensitivity L/R + reset to 40%
    s = await dev.setInEarSensitivity("L", 72);
    expect(s.inEarSensitivityL).toBe(72);
    expect(s.raw[YFY_SETTING_ID.IN_EAR_SENSITIVITY_L]).toBe(72);
    s = await dev.setInEarSensitivity("R", 120); // clamped to 100
    expect(s.inEarSensitivityR).toBe(100);
    s = await dev.resetInEarSensitivity("both");
    expect(s.inEarSensitivityL).toBe(IN_EAR_SENSITIVITY_DEFAULT);
    expect(s.inEarSensitivityR).toBe(IN_EAR_SENSITIVITY_DEFAULT);

    // Settings 17 & 18: Press Sensitivity L/R + reset to 75%
    s = await dev.setPressSensitivity("L", 30);
    s = await dev.setPressSensitivity("R", 90);
    expect(s.pressSensitivityL).toBe(30);
    expect(s.pressSensitivityR).toBe(90);
    s = await dev.resetPressSensitivity("both");
    expect(s.pressSensitivityL).toBe(PRESS_SENSITIVITY_DEFAULT);
    expect(s.pressSensitivityR).toBe(PRESS_SENSITIVITY_DEFAULT);

    // Setting 35: Left/Right Ear Adapt (bit 0 = enable, bit 1 = non-Chinese voice prompt)
    s = await dev.setLeftRightAdapt(true, true);
    expect(s.leftRightAdapt).toBe(true);
    expect(s.raw[YFY_SETTING_ID.LEFT_RIGHT_ADAPT]).toBe(0x03);
    s = await dev.setLeftRightAdapt(false, true);
    expect(s.leftRightAdapt).toBe(false);
    expect(s.raw[YFY_SETTING_ID.LEFT_RIGHT_ADAPT]).toBe(0x02);
    s = await dev.setLeftRightAdapt(true, false);
    expect(s.leftRightAdapt).toBe(true);
    expect(s.raw[YFY_SETTING_ID.LEFT_RIGHT_ADAPT]).toBe(0x01);

    // Standard 0/1 vs 1/2 toggle semantics verified against SettingFragment.java
    s = await dev.setInEarDetection(false);
    expect(s.inEarDetection).toBe(false);
    expect(s.raw[YFY_SETTING_ID.IN_EAR_DETECTION]).toBe(0);
    s = await dev.setHeySiri(true);
    expect(s.heySiri).toBe(true);
    expect(s.raw[YFY_SETTING_ID.HEY_SIRI]).toBe(1);
    s = await dev.setGameMode(true);
    expect(s.gameMode).toBe(true);
    expect(s.raw[YFY_SETTING_ID.GAME_MODE]).toBe(1);
    s = await dev.setWindNoiseReduction(false);
    expect(s.windNoiseReduction).toBe(false);
    expect(s.raw[YFY_SETTING_ID.WIND_NOISE]).toBe(0);
    s = await dev.setCaseChime(false);
    expect(s.caseChime).toBe(false);
    expect(s.raw[YFY_SETTING_ID.CASE_CHIME]).toBe(0);
    s = await dev.setAdaptiveAnc(false);
    expect(s.adaptiveAnc).toBe(false);
    expect(s.raw[YFY_SETTING_ID.ADAPTIVE_ANC]).toBe(0);
    s = await dev.setVividTransparency(false);
    expect(s.vividTransparency).toBe(false);
    expect(s.raw[YFY_SETTING_ID.VIVID_TRANSPARENCY]).toBe(0);
    // Conversation Awareness uses 1 = ON, 2 = OFF (SettingFragment.java:827-835)
    s = await dev.setConversationAwareness(false);
    expect(s.conversationAwareness).toBe(false);
    expect(s.raw[YFY_SETTING_ID.CONVERSATION_AWARENESS]).toBe(2);
    s = await dev.setConversationAwareness(true);
    expect(s.conversationAwareness).toBe(true);
    expect(s.raw[YFY_SETTING_ID.CONVERSATION_AWARENESS]).toBe(1);

    // AirPods Max direct setting writes (24, 25, 27)
    s = await dev.setDigitalCrown(1);
    expect(s.digitalCrown).toBe(1);
    expect(s.raw[YFY_SETTING_ID.DIGITAL_CROWN]).toBe(1);
    s = await dev.setAncButton(3);
    expect(s.ancButton).toBe(3);
    expect(s.raw[YFY_SETTING_ID.ANC_BUTTON]).toBe(3);
    s = await dev.setMaxColor(4);
    expect(s.raw[YFY_SETTING_ID.MAX_COLOR]).toBe(4);

    await race.close();
  });

  it("decodes CHECK_DEVICE (0x09) capability bitmasks and suppresses unsupported 0xFF ghost controls", () => {
    // S705 (0x91 / -111): flags1 = 0xFD (siri, battery, game, 5tap, wind, bit6=1 hides inEar!, newProto)
    // flags2 = 0x05 (pressSens=1, pressTiming=0, emp=1, windSens=0)
    const s705Chk = new Uint8Array([
      0x09, 0x91, 0xfd, 0x00, 0x00, 33, 0x02, 0x05, 0x00, 80, 82, 70, 0x05,
    ]);
    const caps = parseYfyCheckDevice(s705Chk)!;
    expect(caps).toMatchObject({
      projectId: 0x91,
      chipModel: 33,
      caseVersion: 2,
      hasExtendedFlags: true,
      useNewProtocol: true,
      isAirPodsMax: false,
      isAb157xAncScene: true,
      heySiri: true,
      batterySupported: true,
      gameMode: true,
      fiveTap: true,
      windNoise: true,
      inEarDetection: false, // bit 6 set hides In-Ear Detection
      pressSensitivity: true,
      pressTiming: false,
      emp: true,
      windSensitivity: false,
    });

    // S32 (projectId=50): FlyCC hides Wind Noise even when flags1 bit 5 is set.
    const s32Caps = parseYfyCheckDevice(
      new Uint8Array([0x09, 50, 0xa0, 0, 0, 2, 0, 0]),
    )!;
    expect(s32Caps.windNoise).toBe(false);

    // Real V7 TB Pro 3 0x0A settings capture with 0xFF unsupported sentinels
    const v7Raw = fromHex(
      "0a010000020102020101500001010101014b4b2001000101000000ffffff01ffff0200ffff0000",
    );
    const parsed = parseYfySettings(v7Raw, caps)!;
    expect(parsed.inEarDetectionSupported).toBe(false); // hidden by CHECK_DEVICE bit 6
    expect(parsed.pressSensitivitySupported).toBe(true);
    expect(parsed.pressTimingSupported).toBe(false); // hidden by flags2 bit 1 = 0
    expect(parsed.windSensitivitySupported).toBe(false); // hidden by flags2 bit 3 = 0
    expect(parsed.empModeSupported).toBe(true); // flags2 bit 2 = 1 and byte 21 = 0
    expect(parsed.empSwitchSupported).toBe(false); // byte 36 = 0xFF
    expect(parsed.endCallSupported).toBe(true); // byte 26 = 0x00
    expect(parsed.endCall).toBe(0);
    expect(parsed.digitalCrownSupported).toBe(false); // byte 24 = 0x00, NOT AirPods Max
    expect(parsed.ancButtonSupported).toBe(false); // byte 25 = 0x00, NOT AirPods Max
    expect(parsed.maxColorSupported).toBe(false); // byte 27 = 0xFF
    expect(parsed.adaptiveAncSupported).toBe(false); // byte 28 = 0xFF
    expect(parsed.vividTransparencySupported).toBe(false); // byte 29 = 0xFF
    expect(parsed.touchWhileWornSupported).toBe(true); // byte 30 = 0x01
    expect(parsed.inEarSensitivitySupported).toBe(false); // bytes 31/32 = 0xFF
    expect(parsed.conversationAwarenessSupported).toBe(true); // byte 33 = 0x02
    expect(parsed.conversationAwareness).toBe(false);
    expect(parsed.headGesturesSupported).toBe(true); // byte 34 = 0x00
    expect(parsed.leftRightAdaptSupported).toBe(false); // byte 35 = 0xFF
    expect(parsed.headTrackingSupported).toBe(true); // byte 20 = 0x01

    // Head tracking byte 20 === 0 hides head tracking (SettingFragment.java:4466)
    const noHt = v7Raw.slice();
    noHt[YFY_SETTING_ID.SPATIAL_HEAD_TRACKING] = 0;
    noHt[YFY_SETTING_ID.CONVERSATION_AWARENESS] = 0xff;
    noHt[YFY_SETTING_ID.HEAD_GESTURES] = 0xff;
    noHt[YFY_SETTING_ID.END_CALL] = 0xff;
    const parsedNoHt = parseYfySettings(noHt)!;
    expect(parsedNoHt.headTrackingSupported).toBe(false);
    expect(parsedNoHt.conversationAwarenessSupported).toBe(false);
    expect(parsedNoHt.headGesturesSupported).toBe(false);
    expect(parsedNoHt.endCallSupported).toBe(false);
  });

  it("exposes AirPods Max Crown (24), ANC button (25), Color (27), and single head-detection slider on H20/H25", () => {
    const h20Caps = parseYfyCheckDevice(
      new Uint8Array([0x09, YFY_PROJECT_MAX_1MIC, 0x89, 0, 0, 5, 1, 0x40]),
    )!;
    expect(h20Caps.isAirPodsMax).toBe(true);
    expect(h20Caps.maxColorIsGen2).toBe(true);

    const h25Caps = parseYfyCheckDevice(
      new Uint8Array([0x09, YFY_PROJECT_MAX_2MIC, 0x89, 0, 0, 5, 1, 0x00]),
    )!;
    expect(h25Caps.isAirPodsMax).toBe(true);
    expect(h25Caps.maxColorIsGen2).toBe(false);

    const maxSettings = new Uint8Array(38).fill(0xff);
    maxSettings[0] = 0x0a;
    maxSettings[1] = 1;
    maxSettings[3] = 0;
    maxSettings[9] = 2;
    maxSettings[24] = 1; // Front to Back
    maxSettings[25] = 2; // ANC / Transparency
    maxSettings[27] = 7; // Blue 2 (Max Gen 2)
    maxSettings[31] = 55; // single head-detection sensor (32 stays 0xFF)

    const sH20 = parseYfySettings(maxSettings, h20Caps)!;
    expect(sH20.isAirPodsMax).toBe(true);
    expect(sH20.digitalCrownSupported).toBe(true);
    expect(sH20.digitalCrown).toBe(1);
    expect(sH20.ancButtonSupported).toBe(true);
    expect(sH20.ancButton).toBe(2);
    expect(sH20.maxColorSupported).toBe(true);
    expect(sH20.maxColorIsGen2).toBe(true);
    expect(sH20.maxColor).toBe(7);
    expect(sH20.inEarSensitivitySupported).toBe(true);
    expect(sH20.inEarSensitivityL).toBe(55);

    // H25 hides Headset Style even if byte 27 != 0xFF (SettingFragment.java:4516).
    const sH25 = parseYfySettings(maxSettings, h25Caps)!;
    expect(sH25.digitalCrownSupported).toBe(true);
    expect(sH25.ancButtonSupported).toBe(true);
    expect(sH25.maxColorSupported).toBe(false);
    expect(sH25.maxColor).toBe(0); // out-of-range for 5-color Gen 1 clamps to 0

    // Verify FlyCC label tables match arrays.xml / strings.xml
    expect(END_CALL_LABELS).toEqual(["Press Once", "Press Twice"]);
    expect(DIGITAL_CROWN_LABELS).toEqual(["Back to Front", "Front to Back"]);
    expect(ANC_BUTTON_LABELS).toHaveLength(4);
    expect(MAX_COLOR_LABELS).toHaveLength(5);
    expect(MAX2_COLOR_LABELS).toHaveLength(10);
    expect(ANC_SCENE_LABELS[2]).toBe("Indoor");
    expect(ANC_SCENE_7X_LABELS[2]).toBe("Original");
  });

  it("builds verified RACE_FIND_ME (0x2C01) frames matching MmiStageFindMe & AB158xDeviceControl", () => {
    // [05 5A 05 00 01 2C] + [blink, ring, target(0=L, 1=R, 2=both)]
    expect(toHex(buildFindMeFrame(true, "both", false))).toBe("055a0500012c000102");
    expect(toHex(buildFindMeFrame(false, "both", false))).toBe("055a0500012c000002");
    expect(toHex(buildFindMeFrame(true, "left", false))).toBe("055a0500012c000100");
    expect(toHex(buildFindMeFrame(true, "right", true))).toBe("055a0500012c010101");
  });

  describe("Find My Buds reads the firmware's 0x5B status", () => {
    async function setup() {
      const transport = new DemoTransport("865.10");
      const race = new RaceClient(transport);
      const dev = new YfyDevice(race);
      await dev.handshakeAndRead();
      return { transport, race, dev };
    }

    it("starts with ring + blink on both buds when the firmware accepts `both`", async () => {
      const { transport, race, dev } = await setup();
      const out = await dev.triggerFindMe(true);
      expect(out.acked).toEqual(["both"]);
      expect(transport.findMeRequests).toEqual([
        { blink: 1, ring: 1, target: 2, status: 0, rang: ["agent", "partner"] },
      ]);
      await race.close();
    });

    it("asks each bud on its own when `both` is refused, so the connected bud still rings", async () => {
      const { transport, race, dev } = await setup();
      // Firmware refuses anything but the connected bud's own side (status 1, nothing rings).
      transport.findMeLinkReady = false;
      transport.findMeSide = 1; // connected over the right bud
      const out = await dev.triggerFindMe(true);
      expect(out.attempts).toEqual([
        { target: "both", status: 1 },
        { target: "left", status: 1 },
        { target: "right", status: 0 },
      ]);
      expect(out.acked).toEqual(["right"]);
      expect(
        transport.findMeRequests.filter((r) => r.status === 0 && r.ring === 1),
      ).toEqual([
        { blink: 1, ring: 1, target: 1, status: 0, rang: ["agent"] },
      ]);
      await race.close();
    });

    it("throws a readable error when every request is refused", async () => {
      const { transport, race, dev } = await setup();
      // Link not ready and the connected bud is neither side: all three requests are refused.
      transport.findMeLinkReady = false;
      transport.findMeSide = 9;
      await expect(dev.triggerFindMe(true)).rejects.toThrow(
        /refused Find My \(both: status 0x1, left: status 0x1, right: status 0x1\)/,
      );
      await race.close();
    });

    it("keeps fire-and-forget behaviour on a build that never answers", async () => {
      const { transport, race, dev } = await setup();
      transport.findMeSilent = true;
      const out = await dev.triggerFindMe(true);
      expect(out.unconfirmed).toBe(true);
      expect(out.acked).toEqual([]);
      await race.close();
    }, 15000);

    it("preserves partial success when a later fallback write fails after an earlier bud accepted", async () => {
      const { transport, race, dev } = await setup();
      transport.findMeLinkReady = false;
      transport.findMeSide = 0; // left accepts, then right write fails
      const origWrite = transport.write.bind(transport);
      let findMeWrites = 0;
      transport.write = async (bytes: Uint8Array) => {
        if (bytes.length >= 6 && bytes[4] === 0x01 && bytes[5] === 0x2c) {
          findMeWrites++;
          if (findMeWrites === 3) throw new Error("write failed on right bud");
        }
        return origWrite(bytes);
      };
      const out = await dev.triggerFindMe(true);
      expect(out.acked).toEqual(["left"]);
      expect(out.attempts).toEqual([
        { target: "both", status: 1 },
        { target: "left", status: 0 },
        { target: "right", status: null },
      ]);
      await race.close();
    });

    it("never throws when a stop is refused", async () => {
      const { transport, race, dev } = await setup();
      transport.findMeLinkReady = false;
      transport.findMeSide = 9;
      const out = await dev.triggerFindMe(false);
      expect(out.acked).toEqual([]);
      expect(transport.findMeRequests.map((r) => [r.blink, r.ring])).toEqual([
        [0, 0],
        [0, 0],
        [0, 0],
      ]);
      await race.close();
    });
  });

  it("parses unsolicited 0x0D ANC, game mode, EMP, legacy combined, and gyro calibration notifications + builds legacy 0x0B frames", () => {
    expect(parseYfyStatusEvent(new Uint8Array([0x0d, 0x08, 2]))).toEqual({
      ancMode: "anc",
    });
    expect(parseYfyStatusEvent(new Uint8Array([0x0d, 0x08, 3]))).toEqual({
      ancMode: "transparency",
    });
    expect(parseYfyStatusEvent(new Uint8Array([0x0d, 0x08, 4]))).toEqual({
      ancMode: "adaptive",
    });
    expect(parseYfyStatusEvent(new Uint8Array([0x0d, 0x07, 1]))).toEqual({
      gameMode: true,
    });
    // 0x0D subtype 0x09 = EMP multipoint switch update (1=ON, 2=OFF, SettingFragment.java:4888)
    expect(parseYfyStatusEvent(new Uint8Array([0x0d, 0x09, 1]))).toEqual({
      empEnabled: true,
    });
    expect(parseYfyStatusEvent(new Uint8Array([0x0d, 0x09, 2]))).toEqual({
      empEnabled: false,
    });
    // Legacy combined battery + status push (payload[6]=ANC, payload[7]=gameMode)
    expect(
      parseYfyStatusEvent(new Uint8Array([0x0d, 0x00, 80, 82, 70, 5, 3, 1])),
    ).toEqual({ ancMode: "transparency", gameMode: true });
    expect(parseYfyStatusEvent(new Uint8Array([0x0d, 0x0f, 1]))).toBeNull();
    // 0x0D subtype 0x21 = Conversation Awareness, sent by ULTRA v1.7T1 on the S705 (1=ON, 2=OFF)
    expect(parseYfyStatusEvent(new Uint8Array([0x0d, 0x21, 1]))).toEqual({
      conversationAwareness: true,
    });
    expect(parseYfyStatusEvent(new Uint8Array([0x0d, 0x21, 2]))).toEqual({
      conversationAwareness: false,
    });
    for (const v of [0, 3, 0xff]) {
      expect(parseYfyStatusEvent(new Uint8Array([0x0d, 0x21, v]))).toBeNull();
    }

    // Gyro calibration result event (0x0D subtype 0x02: hi nibble L, lo nibble R)
    expect(parseYfyGyroCalEvent(new Uint8Array([0x0d, 0x02, 0x12]))).toEqual({
      left: "pass",
      right: "fail",
    });
    expect(parseYfyGyroCalEvent(new Uint8Array([0x0d, 0x02, 0x03]))).toEqual({
      left: "none",
      right: "disconnected",
    });
    expect(parseYfyGyroCalEvent(new Uint8Array([0x0d, 0x08, 0x02]))).toBeNull();

    const base = new Uint8Array(38);
    base[0] = 0x0a;
    base[9] = 1;
    const frame = buildLegacyConfigFrame(base, 9, 2);
    // 6-byte RACE header + payload starting with 0x0B and byte 9 updated to 2
    expect(frame[6]).toBe(0x0b);
    expect(frame[6 + 9]).toBe(2);
  });

  it("saves PEQ custom slots 1..4 to exact AB157x NVKEYs 0xE42C..0xE42F + 0xE402 on agent & peer", async () => {
    const transport = new DemoTransport("865.8");
    const race = new RaceClient(transport);
    const peq = new PeqController(race, "ab157x");
    const writeSpy = vi.spyOn(race, "writeNvkey");
    const relaySpy = vi.spyOn(race, "relayFrame");

    const bands = createDefaultBands();
    expect(await peq.saveCustomSlot(1, bands)).toBe(true);
    expect(await peq.saveCustomSlot(4, bands)).toBe(true);

    const writtenKeys = writeSpy.mock.calls.map((c) => c[0]);
    expect(writtenKeys).toContain(CUSTOM_PEQ_COEF_NVKEY_BASE); // 0xE42C
    expect(writtenKeys).toContain(CUSTOM_PEQ_COEF_NVKEY_BASE + 3); // 0xE42F
    expect(writtenKeys).toContain(0xe402); // AB157x PEQ subset group table
    expect(
      relaySpy.mock.calls.filter((c) => c[2] === RACE_CMD.NVKEY_WRITE).length,
    ).toBeGreaterThanOrEqual(4);
    await race.close();
  });

  it("recognizes AirPods Max V2/V3 TB via isAirPodsMax capability or H20/H21/H22/H23/H25/H230 firmware tag", () => {
    expect(resolveModel(null, { isAirPodsMax: true })?.id).toBe("max-v3-tb");
    expect(resolveModel("V310.1.999.1", { isAirPodsMax: true })?.id).toBe("max-v3-tb");
    expect(resolveModel("152.6.230.5")?.id).toBe("max-v3-tb");
    expect(resolveModel("H230_cc pro max")?.id).toBe("max-v3-tb");
    expect(resolveModel("V152.6.22.23")?.id).toBe("max-v3-tb");
    expect(resolveModel("152.6.23.41")?.id).toBe("max-v3-tb");
    expect(resolveModel("V152.6.21.124")?.id).toBe("max-v3-tb");
    expect(resolveModel(null, { modelNumber: "A2096" })?.id).toBe("max-v3-tb");
    expect(resolveModel("V152.6.20.22", { fotaCompany: "H22_cc pro max" })?.id).toBe("max-v3-tb");
    expect(resolveModel("V310.1.865.10.ULTRA")?.id).toBe("pro3-v7-tb");
    expect(resolveModel("V310.1.705.59.ULTRA")?.id).toBe("pro2-v53-tb");
    expect(
      resolveModel(null, { modelNumber: "A3063", fotaModule: "AB1563E" })?.id,
    ).toBe("pro3-v6-tb");
    expect(
      resolveModel(null, { modelNumber: "A3065", sdkVersion: "AB1563E_YFY" })
        ?.id,
    ).toBe("pro3-v6-tb");
    // A real pair: the board says Pro 3 V6 TB, the model number is an AirPods Pro 2 one (AR-Z4GB89).
    expect(
      resolveModel("31.6.82.8", {
        modelNumber: "A3048",
        sdkVersion: "AB1562E_SDK_",
        fotaCompany: "S82_cc pro",
        fotaModule: "AB1563E_ENC+_R",
      })?.id,
    ).toBe("pro3-v6-tb");
  });

  it("never reports NVKEY 0xF204 (AAC codec flag) as multipoint and confirms spatial modes through readback", async () => {
    const transport = new DemoTransport("865.10");
    const race = new RaceClient(transport);
    const dev = new YfyDevice(race);
    const nvkeyReads = vi.spyOn(race, "readNvkey");

    const { settings } = await dev.handshakeAndRead();
    // 865.10 hard-codes setting 36 = 0xFF and ignores writes to it; multipoint state is unknown.
    expect(settings.empSwitchSupported).toBe(false);
    expect(settings.empEnabled).toBeNull();
    expect(YFY_NVKEY.AAC_ENABLE).toBe(0xf204);

    // Flipping the AAC flag must not change the multipoint report, and readSettings never reads it.
    await race.writeNvkey(0xf204, new Uint8Array([0x00]));
    nvkeyReads.mockClear();
    const refreshed = await dev.readSettings();
    expect(refreshed?.empSwitchSupported).toBe(false);
    expect(refreshed?.empEnabled).toBeNull();
    expect(nvkeyReads.mock.calls.map((c) => c[0])).not.toContain(0xf204);

    // Spatial head-tracking transitions confirm through settle polling.
    const htFixed = await dev.setHeadTracking("fixed");
    expect(htFixed.headTracking).toBe("fixed");
    const htTracked = await dev.setHeadTracking("head-tracked");
    expect(htTracked.headTracking).toBe("head-tracked");
    const htOff = await dev.setHeadTracking("off");
    expect(htOff.headTracking).toBe("off");

    await race.close();
  });
});

/**
 * DemoTransport that reproduces the decoded 865.10 setting-20 handler (`0x0825b91c`):
 * "Fixed" saves the active PEQ group to RAM and jumps to the reserved spatial group; Off /
 * Head Tracked restore the RAM copy only when it is non-zero. `reboot()` drops that RAM copy,
 * which is what happens when the buds go back into the case.
 */
class Spatial86510Transport extends DemoTransport {
  private readonly spy = new RaceStreamParser();
  /** RAM-only saved PEQ group (1-based), lost on reboot. */
  savedGroup = 0;
  eqWrites: number[] = [];

  constructor(profile: "865.10" | "705.59" = "865.10", private readonly emulateEqSlot = true) {
    super(profile);
  }

  private get cfg(): Uint8Array {
    return (this as unknown as { settings: Uint8Array }).settings;
  }

  set eqIndex(idx: number) {
    this.cfg[10] = (this.cfg[10] & 0xf0) | (idx & 0x0f);
  }

  get eqIndex(): number {
    return this.cfg[10] & 0x0f;
  }

  set storedHeadTracking(mode: number) {
    this.cfg[20] = mode;
  }

  reboot(): void {
    this.savedGroup = 0;
  }

  async write(data: Uint8Array): Promise<void> {
    for (const f of this.spy.feed(data)) {
      if (f.cmd !== RACE_CMD.YFY_VENDOR || f.payload[0] !== 0x0f) continue;
      const id = f.payload[1];
      const mode = f.payload[4];
      if (id === YFY_SETTING_ID.EQ_PRESET) this.eqWrites.push(mode);
      if (id !== YFY_SETTING_ID.SPATIAL_HEAD_TRACKING || !this.emulateEqSlot) continue;
      if (this.cfg[20] === mode) continue; // firmware early-returns when unchanged
      const count = this.cfg[10] >> 4;
      const group = this.eqIndex + 1;
      if (mode === 3) {
        this.savedGroup = group;
        const slot = spatialEqSlotIndex(count, this.eqIndex);
        if (slot !== null) this.eqIndex = slot;
      } else if ((mode === 1 || mode === 2) && this.savedGroup !== 0) {
        if (this.savedGroup !== group && this.savedGroup <= count) {
          this.eqIndex = this.savedGroup - 1;
        }
      }
    }
    return super.write(data);
  }
}

describe("865.10 spatial audio (setting 20) EQ-slot behaviour", () => {
  it("maps the firmware spatial PEQ slot and its inverse for 2..5 presets", () => {
    expect(spatialEqSlotIndex(5, 0)).toBe(3);
    expect(spatialEqSlotIndex(4, 3)).toBe(2);
    expect(spatialEqSlotIndex(3, 0)).toBe(2);
    expect(spatialEqSlotIndex(3, 2)).toBe(1);
    expect(spatialEqSlotIndex(2, 0)).toBe(1);
    expect(spatialEqSlotIndex(2, 1)).toBe(0);
    expect(spatialEqSlotIndex(1, 0)).toBeNull();
    expect(inferPreSpatialEqIndex(5, 2)).toBe(3);
    expect(inferPreSpatialEqIndex(5, 3)).toBeNull();
    expect(inferPreSpatialEqIndex(3, 1)).toBe(2);
    expect(inferPreSpatialEqIndex(2, 0)).toBe(1);
    expect(isYfy86510("V310.1.865.10.ULTRA.v1.5.0")).toBe(true);
    expect(isYfy86510("V310.1.705.59")).toBe(false);
  });

  it("builds the exact FlyCC setting-20 frame for Off / Head Tracked / Fixed", () => {
    expect(toHex(buildSetSettingFrame(YFY_SETTING_ID.SPATIAL_HEAD_TRACKING, 1))).toBe(
      toHex(fromHex("05 5A 08 00 00 21 0F 14 00 00 01 00")),
    );
    expect(toHex(buildSetSettingFrame(YFY_SETTING_ID.SPATIAL_HEAD_TRACKING, 3))).toBe(
      toHex(fromHex("05 5A 08 00 00 21 0F 14 00 00 03 00")),
    );
  });

  it("parses the 0x0D/0x03 head-tracking wear push (0x11 = both buds in-ear)", () => {
    expect(parseYfyHeadTrackingWearEvent(new Uint8Array([0x0d, 0x03, 0x11]))).toEqual({
      bothInEar: true,
      raw: 0x11,
    });
    expect(parseYfyHeadTrackingWearEvent(new Uint8Array([0x0d, 0x03, 0x10]))).toEqual({
      bothInEar: false,
      raw: 0x10,
    });
    expect(parseYfyHeadTrackingWearEvent(new Uint8Array([0x0d, 0x02, 0x11]))).toBeNull();
    expect(parseYfyHeadTrackingWearEvent(new Uint8Array([0x0a, 0x03, 0x11]))).toBeNull();
  });

  it("lists the setting IDs 865.10 ACKs but ignores (EMP 21/36, double tap, gyro 100/101)", () => {
    for (const id of [4, 5, 21, 36, 100, 101]) {
      expect(YFY_865_10_NOOP_SETTING_IDS).toContain(id);
    }
    for (const id of [1, 3, 9, 10, 17, 18, 20, 22, 23, 26, 30, 33, 34]) {
      expect(YFY_865_10_NOOP_SETTING_IDS).not.toContain(id);
    }
  });

  it("leaves the EQ alone when the firmware restores it within the same session", async () => {
    const transport = new Spatial86510Transport();
    const race = new RaceClient(transport);
    const dev = new YfyDevice(race);
    await dev.handshakeAndRead();
    await dev.setEqPreset(1);
    transport.eqWrites = [];

    const fixed = await dev.setHeadTracking("fixed");
    expect(fixed.headTracking).toBe("fixed");
    expect(fixed.eqPresetIndex).toBe(3); // firmware jumped to the spatial PEQ group

    const off = await dev.setHeadTracking("off");
    expect(off.headTracking).toBe("off");
    expect(off.eqPresetIndex).toBe(1);
    expect(transport.eqWrites).toEqual([]); // no host-side EQ write needed
    await race.close();
  });

  it("restores the pre-spatial EQ when the buds rebooted while in Fixed (Off used to do nothing)", async () => {
    const transport = new Spatial86510Transport();
    const race = new RaceClient(transport);
    const dev = new YfyDevice(race);
    await dev.handshakeAndRead();
    await dev.setEqPreset(1);
    await dev.setHeadTracking("fixed");
    transport.reboot();
    transport.eqWrites = [];

    const off = await dev.setHeadTracking("off");
    expect(off.headTracking).toBe("off");
    expect(off.eqPresetIndex).toBe(1);
    expect(transport.eqWrites).toEqual([1]);
    await race.close();
  });

  it("recovers a stuck spatial EQ on a fresh connection (Head Tracked) without session memory", async () => {
    const transport = new Spatial86510Transport();
    transport.storedHeadTracking = 3;
    transport.eqIndex = 3; // persisted spatial PEQ group from an earlier session
    const race = new RaceClient(transport);
    const dev = new YfyDevice(race);
    const { settings } = await dev.handshakeAndRead();
    expect(settings.headTracking).toBe("fixed");

    const tracked = await dev.setHeadTracking("head-tracked");
    expect(tracked.headTracking).toBe("head-tracked");
    expect(tracked.eqPresetIndex).toBe(0);
    expect(transport.eqWrites).toEqual([0]);
    await race.close();
  });

  it("infers the original preset when the firmware had to use the second spatial slot", async () => {
    const transport = new Spatial86510Transport();
    transport.storedHeadTracking = 3;
    transport.eqIndex = 2; // user was on preset 4 (index 3), so Fixed used index 2
    const race = new RaceClient(transport);
    const dev = new YfyDevice(race);
    await dev.handshakeAndRead();

    const off = await dev.setHeadTracking("off");
    expect(off.eqPresetIndex).toBe(3);
    expect(transport.eqWrites).toEqual([3]);
    await race.close();
  });

  it("does not touch a user-chosen EQ that cannot be the spatial slot", async () => {
    const transport = new Spatial86510Transport();
    transport.storedHeadTracking = 3;
    transport.eqIndex = 1;
    const race = new RaceClient(transport);
    const dev = new YfyDevice(race);
    await dev.handshakeAndRead();

    const off = await dev.setHeadTracking("off");
    expect(off.headTracking).toBe("off");
    expect(off.eqPresetIndex).toBe(1);
    expect(transport.eqWrites).toEqual([]);
    await race.close();
  });

  it("never rewrites the EQ on other firmware unless Fixed was seen moving it", async () => {
    const transport = new Spatial86510Transport("705.59", false);
    transport.storedHeadTracking = 3;
    transport.eqIndex = 3;
    const race = new RaceClient(transport);
    const dev = new YfyDevice(race);
    await dev.handshakeAndRead();

    const off = await dev.setHeadTracking("off");
    expect(off.headTracking).toBe("off");
    expect(off.eqPresetIndex).toBe(3);
    expect(transport.eqWrites).toEqual([]);
    await race.close();
  });
});
