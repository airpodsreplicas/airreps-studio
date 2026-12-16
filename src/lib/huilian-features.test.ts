import { describe, expect, it } from "vitest";
import { resolveHuilianModel } from "../deviceView";
import {
  HUILIAN_EQ_CUSTOM_ID,
  HUILIAN_EQ_PARAM_TYPE,
  HUILIAN_HEARING_TUNES,
  HuilianClient,
  HuilianDemoTransport,
  HuilianStreamParser,
  buildSleqBuffer,
  decodeHuilianBatteryByte,
  decodeHuilianBatteryPayload,
  decodeHuilianHearing,
  encodeHuilianHearing,
  getHuilianLongPressOptions,
  hearingGains,
  hearingSliders,
  huilianCustomEqSendState,
  huilianFlashSaveState,
  huilianCustomEqSupport,
  huilianProductTypeName,
  isHuilianTimeout,
  parseSleqBuffer,
  type HuilianEvent,
} from "./huilian";

describe("Huilian (StarFun) extended features", () => {
  it("encodes hearing assistance as C0 82 64 + 25 LE floats and round-trips", () => {
    const h = {
      enable: true,
      aTune: HUILIAN_HEARING_TUNES["Volume · Strong"],
      aGain: 0.25,
      aTone: -0.5,
      aConvBoost: true,
      aAmbientNr: 0.75,
      bTune: HUILIAN_HEARING_TUNES["Volume · Strong"],
      bGain: 0.5,
      bTone: -0.5,
      bConvBoost: true,
      bAmbientNr: 0.75,
    };
    const f = encodeHuilianHearing(h);
    expect(Array.from(f.subarray(0, 3))).toEqual([0xc0, 0x82, 100]);
    expect(f.length).toBe(103);
    const back = decodeHuilianHearing(f.subarray(3))!;
    expect(back.enable).toBe(true);
    expect(back.aGain).toBeCloseTo(0.25);
    expect(back.bAmbientNr).toBeCloseTo(0.75);
    expect(back.aTune[3]).toBeCloseTo(67.298, 2);
  });

  it("matches the vendor app's amplify/balance math", () => {
    expect(hearingGains(0.2, -0.3)).toEqual({ aGain: 0.5, bGain: 0.2 });
    expect(hearingGains(0.2, 0.3)).toEqual({ aGain: 0.2, bGain: 0.5 });
    const s = hearingSliders({ aGain: 0.2, bGain: 0.5 });
    expect(s.amplify).toBeCloseTo(0.2);
    expect(s.balance).toBeCloseTo(0.3);
  });

  it("reassembles fragmented and coalesced 0xC0 frames while skipping 55 AA OTA frames", () => {
    const parser = new HuilianStreamParser();
    const hearingFrame = encodeHuilianHearing({
      enable: true,
      aTune: HUILIAN_HEARING_TUNES["Balanced · Mid"],
      aGain: 0.1,
      aTone: 0,
      aConvBoost: false,
      aAmbientNr: 0.2,
      bTune: HUILIAN_HEARING_TUNES["Balanced · Mid"],
      bGain: 0.1,
      bTone: 0,
      bConvBoost: false,
      bAmbientNr: 0.2,
    });
    hearingFrame[1] = 0x72; // response opcode

    const otaFrame = new Uint8Array([0x55, 0xaa, 0x80, 0x11, 0x01, 0x00, 0x42]);
    const ancFrame = new Uint8Array([0xc0, 0x59, 0x01, 0x02]);
    const noise = new Uint8Array([0x00, 0xff, 0x12]);

    const stream = new Uint8Array(
      noise.length + otaFrame.length + hearingFrame.length + ancFrame.length,
    );
    let o = 0;
    stream.set(noise, o);
    o += noise.length;
    stream.set(otaFrame, o);
    o += otaFrame.length;
    stream.set(hearingFrame, o);
    o += hearingFrame.length;
    stream.set(ancFrame, o);

    // Feed in awkward small slices (simulating real Bluetooth SPP fragmentation)
    const out: Uint8Array[] = [];
    for (let i = 0; i < stream.length; i += 7) {
      out.push(...parser.feed(stream.subarray(i, Math.min(stream.length, i + 7))));
    }
    expect(out).toHaveLength(2);
    expect(out[0][1]).toBe(0x72);
    expect(out[0].length).toBe(103);
    expect(out[1]).toEqual(ancFrame);
  });

  it("strips the 0x80 charging bit and handles 0xFF / 0x7F in C0 09 battery frames", async () => {
    expect(decodeHuilianBatteryByte(0x80 | 85)).toEqual({
      percent: 85,
      charging: true,
      connected: true,
    });
    expect(decodeHuilianBatteryByte(0xff)).toEqual({
      percent: null,
      charging: false,
      connected: false,
    });
    expect(decodeHuilianBatteryByte(0x7f)).toEqual({
      percent: null,
      charging: false,
      connected: false,
    });

    const snap = decodeHuilianBatteryPayload(
      new Uint8Array([0x80 | 64, 91, 0x80 | 100]),
    );
    expect(snap).toEqual({
      batteryLeft: 91,
      batteryRight: 64,
      batteryCase: 100,
      leftConnected: true,
      rightConnected: true,
      leftCharging: false,
      rightCharging: true,
      caseCharging: true,
    });

    const t = new HuilianDemoTransport();
    t.setState(0x09, new Uint8Array([0x80 | 72, 0x80 | 88, 0xff])); // R=72% chg, L=88% chg, Case disconnected
    const c = new HuilianClient(t);
    const { info } = await c.handshakeAndRead();
    expect(info.batteryRight).toBe(72);
    expect(info.rightCharging).toBe(true);
    expect(info.batteryLeft).toBe(88);
    expect(info.leftCharging).toBe(true);
    expect(info.batteryCase).toBeNull();
    expect(info.caseCharging).toBe(false);

    const fresh = await c.readBattery();
    expect(fresh.batteryLeft).toBe(88);
    expect(fresh.leftCharging).toBe(true);
    await c.close();
  });

  it("decodes C0 11..15 extras accurately matching StarFun SettingMoreActivity", async () => {
    const t = new HuilianDemoTransport();
    t.setState(0x13, new Uint8Array([0x03])); // StarFun accepts 0x01 and 0x03
    t.setState(0x12, new Uint8Array([0x02])); // single-bud only
    t.setState(0x11, new Uint8Array([0x01])); // incomplete OTA recovery mode
    // 4-byte LE product ID 0x1234ABCD
    t.setState(0x14, new Uint8Array([0xcd, 0xab, 0x34, 0x12]));
    // 4-byte LE production date 20261212
    const dateBuf = new Uint8Array(4);
    new DataView(dateBuf.buffer).setUint32(0, 20261212, true);
    t.setState(0x15, dateBuf);

    const c = new HuilianClient(t);
    await c.handshakeAndRead();
    const x = await c.readExtraInfo();
    expect(x.otaSupported).toBe(true);
    expect(x.versionMismatch).toBe(false);
    expect(x.singleBudOnly).toBe(true);
    expect(x.inOtaMode).toBe(true);
    expect(x.product).toBe("0x1234ABCD");
    expect(x.productionDate).toBe("20261212");
    await c.close();
  });

  it("verifies ANC & Spatial writes via read-back and surfaces both-in-ear errors", async () => {
    const t = new HuilianDemoTransport();
    t.enforceBothInEar = true;
    t.setState(0x0a, new Uint8Array([0x00])); // buds NOT both in ear
    t.setState(0x59, new Uint8Array([0x00])); // currently Wind/Off
    t.setState(0x58, new Uint8Array([0x00])); // Spatial Off

    const c = new HuilianClient(t);
    await c.handshakeAndRead();

    const events: HuilianEvent[] = [];
    c.onEvent((e) => events.push(e));

    // Transparency and Adaptive work without both buds in ear (matches StarFun HomeActivity2:727-734)
    await c.setNoiseMode("transparency");
    await c.setNoiseMode("adaptive");

    // Switching to ANC while out of ear fails read-back and gives actionable guidance
    await expect(c.setNoiseMode("anc")).rejects.toThrow(
      /both earbuds in your ears/i,
    );
    expect(events.some((e) => e.type === "noiseMode" && e.mode === "adaptive")).toBe(
      true,
    );

    // Spatial Audio while out of ear fails read-back with actionable guidance
    await expect(c.setSpatialMode("head-tracked")).rejects.toThrow(
      /both earbuds in your ears/i,
    );

    // Put both buds in ear -> both succeed immediately
    t.setState(0x0a, new Uint8Array([0x01]));
    await c.setNoiseMode("anc");
    await c.setSpatialMode("head-tracked");
    await c.close();
  });

  it("dispatches live unsolicited 0xC0 push events for stem ANC, spatial, battery, and in-ear", async () => {
    const t = new HuilianDemoTransport();
    const c = new HuilianClient(t);
    await c.handshakeAndRead();

    const received: HuilianEvent[] = [];
    const off = c.onEvent((e) => received.push(e));

    t.emitUnsolicited(0x59, new Uint8Array([0x02])); // Transparency
    t.emitUnsolicited(0x58, new Uint8Array([0x01])); // Fixed spatial
    t.emitUnsolicited(0x0a, new Uint8Array([0x00])); // Bud removed
    t.emitUnsolicited(0x09, new Uint8Array([0x80 | 55, 80, 60])); // R charging 55%, L 80%, Case 60%
    t.emitUnsolicited(0x57, new Uint8Array([0x01])); // Game mode on

    expect(received).toEqual([
      { type: "noiseMode", mode: "transparency" },
      { type: "spatialMode", mode: "fixed" },
      { type: "inEarStatus", bothInEar: false },
      {
        type: "battery",
        batteryLeft: 80,
        batteryRight: 55,
        batteryCase: 60,
        leftConnected: true,
        rightConnected: true,
        leftCharging: false,
        rightCharging: true,
        caseCharging: false,
      },
      { type: "settings", patch: { gameMode: true } },
    ]);

    off();
    await c.close();
  });

  it("encodes & parses StarFun SLEQ .eq2 binary with CRC-16/CCITT and round-trips C092/C093/C094/C0A4", async () => {
    const curve = {
      preGain: -2.5,
      bands: [
        { freq: 32, gain: 4.5, q: 1.0, enabled: true, type: "lowshelf" as const },
        { freq: 64, gain: 3.0, q: 1.4, enabled: true, type: "peaking" as const },
        { freq: 125, gain: 1.5, q: 1.4, enabled: true, type: "peaking" as const },
        { freq: 250, gain: 0, q: 1.4, enabled: true, type: "peaking" as const },
        { freq: 500, gain: -1.0, q: 1.4, enabled: true, type: "peaking" as const },
        { freq: 1000, gain: 0.5, q: 1.4, enabled: true, type: "peaking" as const },
        { freq: 2000, gain: 1.5, q: 1.4, enabled: false, type: "peaking" as const },
        { freq: 4000, gain: 2.0, q: 1.4, enabled: true, type: "peaking" as const },
        { freq: 8000, gain: 2.5, q: 1.4, enabled: true, type: "peaking" as const },
        { freq: 16000, gain: 3.0, q: 0.9, enabled: true, type: "highshelf" as const },
      ],
    };

    const sleq = buildSleqBuffer(curve);
    expect(new TextDecoder().decode(sleq.subarray(0, 4))).toBe("SLEQ");
    expect(sleq[4]).toBe(2); // version 2
    const parsed = parseSleqBuffer(sleq)!;
    expect(parsed).not.toBeNull();
    expect(parsed.preGain).toBeCloseTo(-2.5, 2);
    expect(parsed.bands).toHaveLength(10);
    expect(parsed.bands[0].type).toBe("lowshelf");
    expect(parsed.bands[0].gain).toBeCloseTo(4.5, 2);
    expect(parsed.bands[6].enabled).toBe(false);
    expect(parsed.bands[9].type).toBe("highshelf");

    // Corrupted payload byte must fail CRC-16 verification
    const corrupted = sleq.slice();
    corrupted[corrupted.length - 1] ^= 0xff;
    expect(parseSleqBuffer(corrupted)).toBeNull();

    // End-to-end C092 / C0A3 pre-gain / C0A4 flash save / C093+C094 paginated flash read on Demo
    const t = new HuilianDemoTransport();
    const c = new HuilianClient(t);
    await c.handshakeAndRead();

    const caps = (await c.readCustomEqCapabilities())!;
    expect(caps.freqCount).toBe(10);
    expect(caps.supportsPreGain).toBe(true);
    expect(caps.supportsFilterType).toBe(true);
    expect(caps.paramTypes).toContain(HUILIAN_EQ_PARAM_TYPE.INPUT_VOLUME);

    await c.setCustomEqPreGain(-3.0);
    await c.applyCustomEqGains(curve.bands, {
      preGain: -2.5,
      paramTypes: caps.paramTypes,
    });

    const saved = await c.saveCustomEq(curve, { paramTypes: caps.paramTypes });
    expect(saved.bytesWritten).toBe(sleq.length);
    expect(saved.packets).toBe(Math.ceil(sleq.length / 64));

    const readBack = (await c.readCustomEq())!;
    expect(readBack).not.toBeNull();
    expect(readBack.rawLength).toBe(sleq.length);
    expect(readBack.preGain).toBeCloseTo(-2.5, 2);
    expect(readBack.bands[0].gain).toBeCloseTo(4.5, 2);
    expect(readBack.bands[9].gain).toBeCloseTo(3.0, 2);
    await c.close();
  });

  it("offers custom EQ only when the C0 92 capability read lists it", () => {
    const caps = (over: Partial<{ freqCount: number; paramTypes: number[] }>) => ({
      freqCount: 10,
      paramTypes: [HUILIAN_EQ_PARAM_TYPE.FREQ, HUILIAN_EQ_PARAM_TYPE.GAIN],
      supportsPreGain: false,
      supportsFilterType: false,
      ...over,
    });
    expect(huilianCustomEqSupport(undefined)).toBe("checking");
    expect(huilianCustomEqSupport(null)).toBe("unsupported");
    expect(huilianCustomEqSupport(caps({}))).toBe("supported");
    // An empty list is not "everything": the vendor app would send nothing.
    expect(huilianCustomEqSupport(caps({ paramTypes: [] }))).toBe("unsupported");
    expect(huilianCustomEqSupport(caps({ freqCount: 0 }))).toBe("unsupported");
    expect(
      huilianCustomEqSupport(caps({ paramTypes: [HUILIAN_EQ_PARAM_TYPE.FREQ] })),
    ).toBe("unsupported");

    // The Equalizer tab sends only in "ready".
    expect(huilianCustomEqSendState(undefined, false)).toBe("checking");
    expect(huilianCustomEqSendState(null, false)).toBe("unsupported");
    expect(huilianCustomEqSendState(caps({}), false)).toBe("ready");
    expect(huilianCustomEqSendState(caps({}), true)).toBe("stalled");
    expect(huilianCustomEqSendState(null, true)).toBe("unsupported");
  });

  it("offers the capability read again when the flash panel's own read got no answer", () => {
    const caps = {
      freqCount: 10,
      paramTypes: [HUILIAN_EQ_PARAM_TYPE.FREQ, HUILIAN_EQ_PARAM_TYPE.GAIN],
      supportsPreGain: true,
      supportsFilterType: false,
    };
    // Still reading: Save is off, nothing to retry yet.
    expect(huilianFlashSaveState(undefined)).toBe("checking");
    // The read failed. Save stays off (it needs the list), and the read is offered again
    // instead of staying disabled until the next connection.
    expect(huilianFlashSaveState(null)).toBe("retry");
    expect(huilianFlashSaveState(caps)).toBe("ready");
  });

  it("keeps live custom EQ working on a model that supports it", async () => {
    const t = new HuilianDemoTransport();
    const c = new HuilianClient(t);
    await c.handshakeAndRead();
    const caps = await c.readCustomEqCapabilities();
    expect(huilianCustomEqSendState(caps, false)).toBe("ready");

    const sent: Uint8Array[] = [];
    const write = t.write.bind(t);
    t.write = async (data: Uint8Array) => {
      if (data[1] === 0xa3) sent.push(data.slice());
      await write(data);
    };
    const bands = Array.from({ length: 10 }, (_, i) => ({
      freq: 32 * 2 ** i,
      gain: i === 3 ? 6 : 1,
      q: 1.4,
      enabled: i !== 3,
    }));
    await c.applyCustomEqGains(bands, { paramTypes: caps?.paramTypes });
    // Two bands per packet, as the vendor app sends them.
    expect(sent).toHaveLength(5);
    await c.close();
  });

  it("sends only the parameter types the earbuds listed, and flattens a band it cannot disable", async () => {
    const t = new HuilianDemoTransport();
    const c = new HuilianClient(t);
    await c.handshakeAndRead();

    const sent: Uint8Array[] = [];
    const write = t.write.bind(t);
    t.write = async (data: Uint8Array) => {
      if (data[1] === 0xa3) sent.push(data.slice());
      await write(data);
    };
    const bands = [
      { freq: 100, gain: 6, q: 1.4, enabled: false },
      { freq: 1000, gain: -3, q: 1.4, enabled: true },
    ];
    await c.applyCustomEqGains(bands, {
      paramTypes: [HUILIAN_EQ_PARAM_TYPE.GAIN],
    });
    expect(sent).toHaveLength(1);
    // [C0 A3 len] then one 8-byte record per band: [0][type][index][0][float32 LE].
    const frame = sent[0];
    const records = frame.subarray(3);
    expect(frame[2]).toBe(16);
    expect(records).toHaveLength(16);
    const view = new DataView(records.buffer, records.byteOffset, records.byteLength);
    expect([records[1], records[2]]).toEqual([HUILIAN_EQ_PARAM_TYPE.GAIN, 0]);
    expect(view.getFloat32(4, true)).toBe(0); // switched off, no enable parameter
    expect([records[9], records[10]]).toEqual([HUILIAN_EQ_PARAM_TYPE.GAIN, 1]);
    expect(view.getFloat32(12, true)).toBe(-3);
    await c.close();
  });

  it("stores a switched-off band the same way the live preview sends it", () => {
    const config = {
      preGain: 0,
      bands: [
        { freq: 100, gain: 6, q: 1.4, enabled: false, type: "peaking" as const },
        { freq: 1000, gain: -3, q: 1.4, enabled: true, type: "peaking" as const },
      ],
    };

    // No enable parameter: the saved curve must not bring the band back.
    const gainOnly = parseSleqBuffer(
      buildSleqBuffer(config, [
        HUILIAN_EQ_PARAM_TYPE.FREQ,
        HUILIAN_EQ_PARAM_TYPE.GAIN,
        HUILIAN_EQ_PARAM_TYPE.Q,
      ]),
    )!;
    expect(gainOnly.bands[0].gain).toBe(0);
    expect(gainOnly.bands[1].gain).toBe(-3);

    // With an enable parameter the gain is kept and the band is stored as off.
    const withEnable = parseSleqBuffer(
      buildSleqBuffer(config, [
        HUILIAN_EQ_PARAM_TYPE.FREQ,
        HUILIAN_EQ_PARAM_TYPE.GAIN,
        HUILIAN_EQ_PARAM_TYPE.Q,
        HUILIAN_EQ_PARAM_TYPE.ENABLE,
      ]),
    )!;
    expect(withEnable.bands[0].gain).toBe(6);
    expect(withEnable.bands[0].enabled).toBe(false);

    // No capability list at all keeps the full encoding.
    const full = parseSleqBuffer(buildSleqBuffer(config))!;
    expect(full.bands[0].gain).toBe(6);
    expect(full.bands[0].enabled).toBe(false);
  });

  it("reports a presets-only model as unsupported and never needs the 0xA3 write", async () => {
    const t = new HuilianDemoTransport({ customEq: false });
    const c = new HuilianClient(t);
    await c.handshakeAndRead();

    // Built-in presets still work.
    const presets = (await c.readEqPresets())!;
    expect(presets.ids.length).toBeGreaterThan(0);
    await c.selectEqPreset(presets.ids[1]);
    expect((await c.readEqPresets())!.current).toBe(presets.ids[1]);

    // The capability read goes unanswered, so the gate closes.
    const caps = await c.readCustomEqCapabilities();
    expect(caps).toBeNull();
    expect(huilianCustomEqSendState(caps, false)).toBe("unsupported");

    // What the ungated path did: the write times out with the error users reported.
    const unanswered = await c
      .applyCustomEqGains([{ freq: 100, gain: 3, q: 1.4, enabled: true }])
      .then(() => null, (e: unknown) => e);
    expect((unanswered as Error).message).toMatch(/Timeout waiting for Huilian response 0xa3/);
    // Only an unanswered command pauses live preview; other errors do not.
    expect(isHuilianTimeout(unanswered)).toBe(true);
    expect(isHuilianTimeout(new Error("Transport closed"))).toBe(false);
    await c.close();
  }, 15_000);

  it("validates UTF-8 byte length on rename and provides context-aware StarFun labels", async () => {
    const t = new HuilianDemoTransport();
    const c = new HuilianClient(t);
    await c.handshakeAndRead();

    // 11 four-byte emoji = 44 UTF-8 bytes (> 32 bytes even though .length is 22)
    await expect(
      c.setBluetoothName("🎧🎧🎧🎧🎧🎧🎧🎧🎧"),
    ).rejects.toThrow(/32 UTF-8 bytes/i);

    await c.setBluetoothName("Towy Pods 3");
    expect(huilianProductTypeName("03")).toBe("AirPods Pro (TWS Pro)");
    expect(huilianProductTypeName("02")).toBe("AirPods 2 (TWS Gen 2)");
    expect(huilianProductTypeName("04")).toBe("AirPods 3 (TWS Gen 3)");

    const optsFull = getHuilianLongPressOptions(true, true);
    expect(optsFull[1].label).toContain("Adaptive");
    expect(optsFull[2].label).toContain("Spatial Audio");

    const optsBasic = getHuilianLongPressOptions(false, false);
    expect(optsBasic[1].label).not.toContain("Adaptive");
    expect(optsBasic[2].label).toBe("Low Latency Mode");

    await c.close();
  });

  it("reads/selects EQ presets by id, writes hearing, reads status on the demo", async () => {
    const c = new HuilianClient(new HuilianDemoTransport());
    await c.handshakeAndRead();
    const p = (await c.readEqPresets())!;
    expect(p.ids).toEqual([0, 1, 2, 6, 17, 18, HUILIAN_EQ_CUSTOM_ID]);
    expect(p.current).toBe(0);
    await c.selectEqPreset(18);
    expect((await c.readEqPresets())!.current).toBe(18);

    const h = (await c.readHearing())!;
    expect(h.enable).toBe(false);
    await c.writeHearing({ ...h, enable: true, aGain: 0.4 });
    const h2 = (await c.readHearing())!;
    expect(h2.enable).toBe(true);
    expect(h2.aGain).toBeCloseTo(0.4);

    expect(await c.readBothInEar()).toBe(true);
    const x = await c.readExtraInfo();
    expect(x.otaSupported).toBe(true);
    expect(x.versionMismatch).toBe(false);
    expect(x.singleBudOnly).toBe(false);
    expect(x.inOtaMode).toBe(false);
    expect(x.product).toBe("0x00000377");
    expect(x.productionDate).toBe("20261118");
    await c.close();
  });

  it("identifies Huilian H3Pro / 377H3 as AirPods Pro 3 V7 even when productType is 03", () => {
    expect(
      resolveHuilianModel({
        chipModel: "H3Pro",
        productModel: "AirPods Pro",
        productType: "03",
      })?.id,
    ).toBe("pro3-v7-huilian");
    expect(
      resolveHuilianModel({
        chipModel: "377H3",
        productModel: "",
        productType: "03",
      })?.id,
    ).toBe("pro3-v7-huilian");
    expect(
      resolveHuilianModel({
        chipModel: "H2S Pro",
        productModel: "AirPods Pro",
        productType: "03",
      })?.id,
    ).toBe("pro2-v54-huilian");
    expect(
      resolveHuilianModel({
        chipModel: "277",
        productModel: "AirPods 4",
        productType: "04",
      })?.id,
    ).toBe("airpods4-v2-huilian");
  });

  it("clears pending waiters without unhandled rejections when transport.write fails", async () => {
    const { RaceClient } = await import("./race");
    const { HrClient } = await import("./hr");
    const unhandled: unknown[] = [];
    const onUnhandled = (err: unknown) => unhandled.push(err);
    process.on("unhandledRejection", onUnhandled);
    try {
      const makeFailing = () => ({
        kind: "demo" as const,
        name: "failing",
        connected: true,
        write: async () => {
          throw new Error("error writing data");
        },
        onData: () => () => {},
        onDisconnect: () => () => {},
        close: async () => {},
      });
      const huilian = new HuilianClient(makeFailing());
      await expect(huilian.sendHex("C009", 40)).rejects.toThrow("error writing data");
      const race = new RaceClient(makeFailing());
      await expect(
        race.request(new Uint8Array([0x05, 0x5a, 0x02, 0x00, 0x00, 0x0d]), () => true, 40),
      ).rejects.toThrow("error writing data");
      const hr = new HrClient(makeFailing());
      await expect(hr.sendAt("AT+CB", "CB=", 40)).rejects.toThrow("error writing data");

      await new Promise((r) => setTimeout(r, 100));
      expect(unhandled).toEqual([]);
      await huilian.close();
      await race.close();
      await hr.close();
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});
