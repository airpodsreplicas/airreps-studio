import { describe, expect, it, vi } from "vitest";
import {
  A2DP_LATENCY_BOUNDS,
  ANC_RUNTIME_GAIN_SUBCMD,
  DEFAULT_ANC_STATUS_RAW,
  ENV_DETECT_TYPE_AMBIENT,
  ENV_DETECT_TYPE_WIND,
  NVKEY_A2DP_LATENCY,
  NVKEY_ANC_STATUS,
  NVKEY_CHIME_VOLUME,
  STOCK_A2DP_LATENCY,
  STOCK_A2DP_LATENCY_RAW,
  STOCK_CHIME_VOLUME_RAW,
  buildAncRuntimeGainFrame,
  buildEnvironmentDetectionQueryFrame,
  buildLeakageDetectionFrame,
  buildWindInfoQueryFrame,
  clampAncGainDb,
  clampChimeVolumeLevel,
  clampPassthruGainDb,
  classifyEarTipFitCode,
  encodeA2dpLatency,
  encodeAncStatusNvkey,
  encodeChimeVolume,
  isValidA2dpLatencyMs,
  parseA2dpLatency,
  parseAncRuntimeGain,
  parseAncRuntimeGainResponse,
  parseChimeVolume,
  parseEnvironmentDetectionPayload,
  parseLeakageDetectionResult,
  parseWindInfoPayload,
  readA2dpLatency,
  readAncRuntimeGain,
  readChimeVolume,
  readEnvironmentDetection,
  runEarTipFitTest,
  setAncRuntimeGain,
  setChimeVolume,
  snapA2dpLatencyMs,
  writeA2dpLatency,
} from "./dspControls";
import {
  PEQ_NVKEY_AB1562,
  PEQ_NVKEY_AB157X,
  PeqController,
  createDefaultBands,
  designBiquad,
  detectPeqChipFamily,
  packAirohaCoefShorts,
  parsePeqAudioPathSubsetKey,
  upsertPeqSubsetNvkey,
} from "./peq";
import {
  AWS_PEER_TYPE,
  type ByteTransport,
  type PeerDestination,
  RACE_CMD,
  RACE_TYPE_INDICATION,
  RACE_TYPE_RESPONSE,
  RaceClient,
  type RaceFrame,
  RaceStreamParser,
  buildRaceFrame,
  buildWriteNvkeyFrame,
} from "./race";

/** Programmable mock RACE transport for Agent + Partner NVKEY & live DSP tests. */
class MockRaceTransport implements ByteTransport {
  readonly kind = "demo" as const;
  readonly name = "MockAB157x";
  connected = true;

  private readonly dataCbs = new Set<(chunk: Uint8Array) => void>();
  private readonly discCbs = new Set<() => void>();
  private readonly parser = new RaceStreamParser();

  readonly agentNvkeys = new Map<number, Uint8Array>();
  readonly partnerNvkeys = new Map<number, Uint8Array>();
  readonly txFrames: RaceFrame[] = [];

  chipName = "AB1571AM";
  agentChannel: "left" | "right" = "left";
  peerConnected = true;
  customHandler?: (frame: RaceFrame, emit: (raw: Uint8Array) => void) => boolean;

  constructor() {
    this.agentNvkeys.set(NVKEY_A2DP_LATENCY, new Uint8Array(STOCK_A2DP_LATENCY_RAW));
    this.partnerNvkeys.set(NVKEY_A2DP_LATENCY, new Uint8Array(STOCK_A2DP_LATENCY_RAW));
    this.agentNvkeys.set(NVKEY_ANC_STATUS, new Uint8Array(DEFAULT_ANC_STATUS_RAW));
    this.partnerNvkeys.set(NVKEY_ANC_STATUS, new Uint8Array(DEFAULT_ANC_STATUS_RAW));
    this.agentNvkeys.set(NVKEY_CHIME_VOLUME, new Uint8Array(STOCK_CHIME_VOLUME_RAW));
    this.partnerNvkeys.set(NVKEY_CHIME_VOLUME, new Uint8Array(STOCK_CHIME_VOLUME_RAW));
    // Real 865.10 0xE401: numPaths=1, audioPathId=0 (A2DP), subsetNvkey=0xE402
    this.agentNvkeys.set(0xe401, new Uint8Array([0x01, 0x00, 0x00, 0x00, 0x02, 0xe4]));
  }

  onData(cb: (chunk: Uint8Array) => void): () => void {
    this.dataCbs.add(cb);
    return () => this.dataCbs.delete(cb);
  }

  onDisconnect(cb: () => void): () => void {
    this.discCbs.add(cb);
    return () => this.discCbs.delete(cb);
  }

  emit(raw: Uint8Array): void {
    queueMicrotask(() => {
      for (const cb of this.dataCbs) cb(raw);
    });
  }

  async write(data: Uint8Array): Promise<void> {
    const frames = this.parser.feed(data);
    for (const f of frames) {
      this.txFrames.push(f);
      if (this.customHandler?.(f, (raw) => this.emit(raw))) {
        continue;
      }
      this.handleFrame(f);
    }
  }

  private handleFrame(f: RaceFrame): void {
    const { cmd, payload } = f;

    if (cmd === RACE_CMD.NVKEY_READ && payload.length >= 2) {
      const key = payload[0] | (payload[1] << 8);
      if (key === 0x1002) {
        const bytes = new TextEncoder().encode(`${this.chipName}\0`);
        const out = new Uint8Array(2 + bytes.length);
        out[0] = bytes.length & 0xff;
        out[1] = (bytes.length >> 8) & 0xff;
        out.set(bytes, 2);
        this.emit(buildRaceFrame(cmd, out, RACE_TYPE_RESPONSE));
        return;
      }
      const val = this.agentNvkeys.get(key) ?? new Uint8Array(0);
      const out = new Uint8Array(2 + val.length);
      out[0] = val.length & 0xff;
      out[1] = (val.length >> 8) & 0xff;
      out.set(val, 2);
      this.emit(buildRaceFrame(cmd, out, RACE_TYPE_RESPONSE));
      return;
    }

    if (cmd === RACE_CMD.NVKEY_WRITE && payload.length >= 2) {
      const key = payload[0] | (payload[1] << 8);
      this.agentNvkeys.set(key, payload.slice(2));
      this.emit(buildRaceFrame(cmd, new Uint8Array([0x00]), RACE_TYPE_RESPONSE));
      return;
    }

    if (cmd === RACE_CMD.RELAY_GET_AVA_DST) {
      this.emit(
        buildRaceFrame(
          cmd,
          this.peerConnected
            ? new Uint8Array([AWS_PEER_TYPE, 0x06])
            : new Uint8Array(0),
          RACE_TYPE_RESPONSE,
        ),
      );
      return;
    }

    if (cmd === RACE_CMD.RELAY_PASS_TO_DST && payload.length >= 8) {
      const dstType = payload[0];
      const dstId = payload[1];
      const innerCmd = payload[6] | (payload[7] << 8);
      const innerPayload = payload.slice(8);
      let result: Uint8Array = new Uint8Array([0x00]);
      if (innerCmd === RACE_CMD.NVKEY_WRITE && innerPayload.length >= 2) {
        const key = innerPayload[0] | (innerPayload[1] << 8);
        this.partnerNvkeys.set(key, innerPayload.slice(2));
      } else if (innerCmd === RACE_CMD.NVKEY_READ && innerPayload.length >= 2) {
        const key = innerPayload[0] | (innerPayload[1] << 8);
        const val = this.partnerNvkeys.get(key) ?? new Uint8Array(0);
        result = new Uint8Array(2 + val.length);
        result[0] = val.length & 0xff;
        result[1] = (val.length >> 8) & 0xff;
        result.set(val, 2);
      }
      const innerResp = buildRaceFrame(innerCmd, result, RACE_TYPE_RESPONSE);
      const wrapped = new Uint8Array(2 + innerResp.length);
      wrapped[0] = dstType;
      wrapped[1] = dstId;
      wrapped.set(innerResp, 2);
      this.emit(buildRaceFrame(cmd, wrapped, RACE_TYPE_INDICATION));
      return;
    }

    if (cmd === RACE_CMD.GET_AUDIO_CHANNEL) {
      this.emit(
        buildRaceFrame(
          cmd,
          new Uint8Array([0x00, this.agentChannel === "right" ? 0x01 : 0x00]),
          RACE_TYPE_RESPONSE,
        ),
      );
      return;
    }

    if (
      cmd === RACE_CMD.DSP_REALTIME_ANC &&
      payload.length >= 4 &&
      payload[1] === ANC_RUNTIME_GAIN_SUBCMD
    ) {
      // Echo back status=0, subcmd=0x0F, applied gain int16 LE
      this.emit(
        buildRaceFrame(
          cmd,
          new Uint8Array([0x00, ANC_RUNTIME_GAIN_SUBCMD, payload[2], payload[3]]),
          RACE_TYPE_RESPONSE,
        ),
      );
      return;
    }

    if (cmd === RACE_CMD.HOSTAUDIO_MMI_SET_ENUM && payload.length >= 3) {
      this.emit(
        buildRaceFrame(
          cmd,
          new Uint8Array([payload[0], payload[1], 0x00]),
          RACE_TYPE_RESPONSE,
        ),
      );
      return;
    }
  }

  async close(): Promise<void> {
    this.connected = false;
  }
}

const PEER: PeerDestination = { type: AWS_PEER_TYPE, id: 0x06 };

describe("A2DP Latency Tuner (NVKEY 0xE440)", () => {
  it("decodes stock 865.10 21-byte NVKEY 0xE440 accurately", () => {
    const parsed = parseA2dpLatency(STOCK_A2DP_LATENCY_RAW);
    expect(parsed.normalMs).toBe(STOCK_A2DP_LATENCY.normalMs);
    expect(parsed.normalExtMs).toBe(STOCK_A2DP_LATENCY.normalExtMs);
    expect(parsed.gameMs).toBe(STOCK_A2DP_LATENCY.gameMs);
    expect(parsed.gameExtMs).toBe(STOCK_A2DP_LATENCY.gameExtMs);
    expect(parsed.raw.length).toBe(21);
  });

  it("enforces the hardware 5 ms multiple rule ((ms * 1000) % 1250 === 0)", () => {
    for (const good of [60, 65, 80, 100, 140, 200]) {
      expect(isValidA2dpLatencyMs(good)).toBe(true);
    }
    for (const bad of [0, -5, 61, 62, 63, 64, 99, 102.5, 123, Number.NaN]) {
      expect(isValidA2dpLatencyMs(bad)).toBe(false);
    }

    expect(() =>
      encodeA2dpLatency(STOCK_A2DP_LATENCY_RAW, { normalMs: 123 }),
    ).toThrow(RangeError);
    expect(() =>
      encodeA2dpLatency(STOCK_A2DP_LATENCY_RAW, { gameMs: 72 }),
    ).toThrow(RangeError);
    expect(() =>
      encodeA2dpLatency(STOCK_A2DP_LATENCY_RAW, { gameExtMs: 101 }),
    ).toThrow(RangeError);

    expect(
      snapA2dpLatencyMs(
        123,
        A2DP_LATENCY_BOUNDS.normalMinMs,
        A2DP_LATENCY_BOUNDS.normalMaxMs,
      ),
    ).toBe(125);
    expect(
      snapA2dpLatencyMs(
        30,
        A2DP_LATENCY_BOUNDS.gameMinMs,
        A2DP_LATENCY_BOUNDS.gameMaxMs,
      ),
    ).toBe(60);
  });

  it("clamps to safe bounds and preserves bytes 0 and 9..20", () => {
    const customBase = new Uint8Array(STOCK_A2DP_LATENCY_RAW);
    customBase[0] = 0x55;
    customBase[9] = 0xaa;
    customBase[20] = 0xbb;

    const encoded = encodeA2dpLatency(customBase, {
      normalMs: 50, // clamps to 80
      gameMs: 180, // clamps to 140
      gameExtMs: 250, // clamps to 200
    });
    const decoded = parseA2dpLatency(encoded);
    expect(decoded.normalMs).toBe(80);
    expect(decoded.normalExtMs).toBe(80);
    expect(decoded.gameMs).toBe(140);
    expect(decoded.gameExtMs).toBe(200);
    expect(encoded[0]).toBe(0x55);
    expect(encoded.slice(9)).toEqual(customBase.slice(9));
  });

  it("round-trips readA2dpLatency and writeA2dpLatency across Agent + Partner with read-back", async () => {
    const transport = new MockRaceTransport();
    const race = new RaceClient(transport);

    const initial = await readA2dpLatency(race);
    expect(initial.normalMs).toBe(140);
    expect(initial.gameMs).toBe(100);

    const updated = await writeA2dpLatency(race, PEER, {
      normalMs: 120,
      gameMs: 65,
      gameExtMs: 100,
    });
    expect(updated.normalMs).toBe(120);
    expect(updated.normalExtMs).toBe(120);
    expect(updated.gameMs).toBe(65);
    expect(updated.gameExtMs).toBe(100);

    // Both Agent and Partner received identical 21-byte payload with bytes 9..20 preserved
    const agentBytes = transport.agentNvkeys.get(NVKEY_A2DP_LATENCY)!;
    const partnerBytes = transport.partnerNvkeys.get(NVKEY_A2DP_LATENCY)!;
    expect(partnerBytes).toEqual(agentBytes);
    expect(agentBytes.slice(9)).toEqual(STOCK_A2DP_LATENCY_RAW.slice(9));

    await race.close();
  });
});

describe("Live ANC & Transparency Runtime Gain (0x0E06 subcmd 0x0F + 0xE1E0)", () => {
  it("encodes & parses RACE 0x0E06 subcmd 0x0F frames with signed 0.01 dB int16 LE", () => {
    const frame = buildAncRuntimeGainFrame(-3.5);
    expect(frame[0]).toBe(0x05);
    expect(frame[4] | (frame[5] << 8)).toBe(RACE_CMD.DSP_REALTIME_ANC);
    // payload: [0x00, 0x0F, low(-350), high(-350)] -> -350 = 0xFEA2 -> [0xA2, 0xFE]
    expect(Array.from(frame.slice(6))).toEqual([0x00, 0x0f, 0xa2, 0xfe]);

    const okResp = parseAncRuntimeGainResponse(
      new Uint8Array([0x00, 0x0f, 0xa2, 0xfe]),
    );
    expect(okResp).toEqual({ ok: true, gainDb: -3.5 });

    const badResp = parseAncRuntimeGainResponse(
      new Uint8Array([0x01, 0x0f, 0x00, 0x00]),
    );
    expect(badResp.ok).toBe(false);
  });

  it("clamps safely and round-trips 0xE1E0 bytes 4..7 without touching calibration NVKEYs", async () => {
    expect(clampAncGainDb(10)).toBe(3);
    expect(clampAncGainDb(-12)).toBe(-6);
    expect(clampPassthruGainDb(12)).toBe(6);
    expect(clampPassthruGainDb(-12)).toBe(-6);

    const base = new Uint8Array([
      0x01, 0x02, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x03, 0x00, 0x00, 0x00,
    ]);
    const encoded = encodeAncStatusNvkey(base, {
      ancGainDb: 5.0, // clamps to +3.00 dB -> +300 (0x012C)
      passthruGainDb: -2.25, // -225 (0xFF1F)
    });
    expect(encoded.slice(0, 4)).toEqual(base.slice(0, 4));
    expect(encoded.slice(8, 12)).toEqual(base.slice(8, 12));
    const parsed = parseAncRuntimeGain(encoded);
    expect(parsed.ancGainDb).toBe(3);
    expect(parsed.passthruGainDb).toBe(-2.25);

    const transport = new MockRaceTransport();
    transport.agentNvkeys.set(NVKEY_ANC_STATUS, new Uint8Array(base));
    transport.partnerNvkeys.set(NVKEY_ANC_STATUS, new Uint8Array(base));
    const race = new RaceClient(transport);

    // Live-only update must NOT write any NVKEY
    const writeSpy = vi.spyOn(race, "writeNvkey");
    const liveRes = await setAncRuntimeGain(race, PEER, {
      ancGainDb: -1.5,
      persist: false,
    });
    expect(liveRes.appliedLive).toBe(true);
    expect(liveRes.persisted).toBe(false);
    expect(liveRes.ancGainDb).toBe(-1.5);
    expect(writeSpy).not.toHaveBeenCalled();

    // Persisted update writes ONLY 0xE1E0 on Agent + Partner (never 0xE1E5 / 0xE1C0)
    const persistRes = await setAncRuntimeGain(race, PEER, {
      ancGainDb: 2.5,
      passthruGainDb: 4.0,
      persist: true,
    });
    expect(persistRes.appliedLive).toBe(true);
    expect(persistRes.persisted).toBe(true);
    expect(writeSpy).toHaveBeenCalledTimes(1);
    expect(writeSpy.mock.calls[0][0]).toBe(NVKEY_ANC_STATUS);
    expect(transport.agentNvkeys.has(0xe1e5)).toBe(false);
    expect(transport.agentNvkeys.has(0xe1c0)).toBe(false);

    const readBack = await readAncRuntimeGain(race);
    expect(readBack.ancGainDb).toBe(2.5);
    expect(readBack.passthruGainDb).toBe(4);
    expect(transport.partnerNvkeys.get(NVKEY_ANC_STATUS)).toEqual(
      transport.agentNvkeys.get(NVKEY_ANC_STATUS),
    );

    await race.close();
  });
});

describe("Global Chime / Voice Prompt Volume (NVKEY 0xE084)", () => {
  it("clamps 0..15, preserves all other bytes, and round-trips across Agent + Partner", async () => {
    expect(clampChimeVolumeLevel(-4)).toBe(0);
    expect(clampChimeVolumeLevel(20)).toBe(15);
    expect(clampChimeVolumeLevel(7.6)).toBe(8);

    const stock = parseChimeVolume(STOCK_CHIME_VOLUME_RAW);
    expect(stock.level).toBe(13);
    expect(stock.maxLevel).toBe(15);

    const enc = encodeChimeVolume(STOCK_CHIME_VOLUME_RAW, 6);
    expect(enc[0]).toBe(STOCK_CHIME_VOLUME_RAW[0]);
    expect(enc[1]).toBe(6);
    expect(enc.slice(2)).toEqual(STOCK_CHIME_VOLUME_RAW.slice(2));

    const transport = new MockRaceTransport();
    const race = new RaceClient(transport);

    const initial = await readChimeVolume(race);
    expect(initial.level).toBe(13);
    expect(initial.maxLevel).toBe(15);

    const updated = await setChimeVolume(race, PEER, 9);
    expect(updated.level).toBe(9);
    expect(updated.raw.slice(2)).toEqual(STOCK_CHIME_VOLUME_RAW.slice(2));
    expect(transport.partnerNvkeys.get(NVKEY_CHIME_VOLUME)).toEqual(
      transport.agentNvkeys.get(NVKEY_CHIME_VOLUME),
    );

    await race.close();
  });
});

describe("Ear Tip Fit / Leakage Test (RACE 0x0E13 / 0x0E14)", () => {
  it("parses exact 21-byte 0x0E13 indication and maps L/R by agent channel", () => {
    const startFrame = buildLeakageDetectionFrame(true);
    expect(startFrame[4] | (startFrame[5] << 8)).toBe(
      RACE_CMD.DSP_REALTIME_LEAKAGE,
    );
    expect(Array.from(startFrame.slice(6))).toEqual([0x00, 0x01]);

    const stopFrame = buildLeakageDetectionFrame(false);
    expect(Array.from(stopFrame.slice(6))).toEqual([0x00, 0x00]);

    expect(classifyEarTipFitCode(0)).toBe("good");
    expect(classifyEarTipFitCode(2)).toBe("adjust");
    expect(classifyEarTipFitCode(3)).toBe("adjust");
    expect(classifyEarTipFitCode(6)).toBe("unknown");

    // 15-byte payload (21-byte full RACE frame): [status=0, mode=0, ...11 bytes, agent=0(good), partner=2(adjust)]
    const payload = new Uint8Array(15);
    payload[0] = 0x00;
    payload[1] = 0x00;
    payload[13] = 0; // agent = READY (good)
    payload[14] = 2; // partner = FAIL_CASE_1 (adjust)
    const indFrame: RaceFrame = {
      type: RACE_TYPE_INDICATION,
      cmd: RACE_CMD.DSP_REALTIME_LEAKAGE,
      payload,
      raw: buildRaceFrame(
        RACE_CMD.DSP_REALTIME_LEAKAGE,
        payload,
        RACE_TYPE_INDICATION,
      ),
    };

    expect(parseLeakageDetectionResult(indFrame, "left")).toEqual({
      left: "good",
      right: "adjust",
      leftScore: 0,
      rightScore: 2,
    });
    expect(parseLeakageDetectionResult(indFrame, "right")).toEqual({
      left: "adjust",
      right: "good",
      leftScore: 2,
      rightScore: 0,
    });

    // Compact 0x0E14 variant
    const compact: RaceFrame = {
      type: RACE_TYPE_INDICATION,
      cmd: RACE_CMD.DSP_REALTIME_LEAKAGE_STATUS,
      payload: new Uint8Array([0x00, 0x00, 0x06]),
      raw: new Uint8Array(0),
    };
    expect(parseLeakageDetectionResult(compact, "left")).toEqual({
      left: "good",
      right: "unknown",
      leftScore: 0,
      rightScore: 6,
    });
  });

  it("runs ear tip fit test end-to-end and supports AbortSignal cancellation", async () => {
    const transport = new MockRaceTransport();
    transport.agentChannel = "right";
    transport.customHandler = (f, emit) => {
      if (
        f.cmd === RACE_CMD.DSP_REALTIME_LEAKAGE &&
        f.payload[0] === 0x00 &&
        f.payload[1] === 0x01
      ) {
        const p = new Uint8Array(15);
        p[13] = 0; // agent (right) -> good
        p[14] = 3; // partner (left) -> adjust
        emit(
          buildRaceFrame(
            RACE_CMD.DSP_REALTIME_LEAKAGE,
            p,
            RACE_TYPE_INDICATION,
          ),
        );
        return true;
      }
      return false;
    };
    const race = new RaceClient(transport);

    const statuses: string[] = [];
    const res = await runEarTipFitTest(race, {
      onStatus: (s) => statuses.push(s),
    });
    expect(res).toEqual({
      left: "adjust",
      right: "good",
      leftScore: 3,
      rightScore: 0,
    });
    expect(statuses).toEqual(["running", "done"]);

    // Cancellation sends stop frame [0x00, 0x00]
    transport.customHandler = (f) => f.cmd === RACE_CMD.DSP_REALTIME_LEAKAGE; // hold leakage without replying
    const ac = new AbortController();
    const pending = runEarTipFitTest(race, { signal: ac.signal, timeoutMs: 2000 });
    await new Promise((r) => setTimeout(r, 10));
    ac.abort();
    const abortedRes = await pending;
    expect(abortedRes).toEqual({ left: "unknown", right: "unknown" });
    const stopTx = transport.txFrames.find(
      (f) =>
        f.cmd === RACE_CMD.DSP_REALTIME_LEAKAGE &&
        f.payload[0] === 0x00 &&
        f.payload[1] === 0x00,
    );
    expect(stopTx).toBeDefined();

    await race.close();
  });
});

describe("Live Ambient / Wind Telemetry (RACE 0x0E15)", () => {
  it("parses ambient & wind responses and indications accurately", () => {
    const qAmb = buildEnvironmentDetectionQueryFrame();
    expect(qAmb[4] | (qAmb[5] << 8)).toBe(RACE_CMD.DSP_REALTIME_ENV_DETECT);
    expect(Array.from(qAmb.slice(6))).toEqual([ENV_DETECT_TYPE_AMBIENT]);

    const qWind = buildWindInfoQueryFrame();
    expect(Array.from(qWind.slice(6))).toEqual([ENV_DETECT_TYPE_WIND]);

    // Response (0x5B): status=0, type=3, ff=-450 (-4.50 dB), fb=+125 (+1.25 dB), level=2, agentNoise=-52, partnerNoise=-54
    const respPayload = new Uint8Array(11);
    const dv = new DataView(respPayload.buffer);
    respPayload[0] = 0x00;
    respPayload[1] = ENV_DETECT_TYPE_AMBIENT;
    dv.setInt16(2, -450, true);
    dv.setInt16(4, 125, true);
    respPayload[6] = 2;
    dv.setInt16(7, -52, true);
    dv.setInt16(9, -54, true);

    expect(parseEnvironmentDetectionPayload(respPayload, false)).toEqual({
      level: 2,
      ffDb: -4.5,
      fbDb: 1.25,
      agentNoiseDb: -52,
      partnerNoiseDb: -54,
    });
    // Indication (0x5D) drops leading status byte
    expect(
      parseEnvironmentDetectionPayload(respPayload.slice(1), true),
    ).toEqual({
      level: 2,
      ffDb: -4.5,
      fbDb: 1.25,
      agentNoiseDb: -52,
      partnerNoiseDb: -54,
    });

    // Wind response: status=0, type=2, windGain=-1250 (-12.50 dB)
    const windPayload = new Uint8Array(4);
    const wdv = new DataView(windPayload.buffer);
    windPayload[0] = 0x00;
    windPayload[1] = ENV_DETECT_TYPE_WIND;
    wdv.setInt16(2, -1250, true);
    expect(parseWindInfoPayload(windPayload, false)).toEqual({
      windGainDb: -12.5,
      windDetected: true,
    });

    wdv.setInt16(2, 0, true);
    expect(parseWindInfoPayload(windPayload, false)).toEqual({
      windGainDb: 0,
      windDetected: false,
    });
  });

  it("queries live ambient & wind telemetry and falls back cleanly when unsupported", async () => {
    const transport = new MockRaceTransport();
    transport.customHandler = (f, emit) => {
      if (f.cmd === RACE_CMD.DSP_REALTIME_ENV_DETECT && f.payload[0] === 0x03) {
        const p = new Uint8Array(11);
        const dv = new DataView(p.buffer);
        p[0] = 0;
        p[1] = 3;
        dv.setInt16(2, -325, true);
        dv.setInt16(4, -150, true);
        p[6] = 3;
        dv.setInt16(7, -45, true);
        dv.setInt16(9, -46, true);
        emit(buildRaceFrame(f.cmd, p, RACE_TYPE_RESPONSE));
        return true;
      }
      if (f.cmd === RACE_CMD.DSP_REALTIME_ENV_DETECT && f.payload[0] === 0x02) {
        const p = new Uint8Array(4);
        const dv = new DataView(p.buffer);
        p[0] = 0;
        p[1] = 2;
        dv.setInt16(2, -900, true);
        emit(buildRaceFrame(f.cmd, p, RACE_TYPE_RESPONSE));
        return true;
      }
      return false;
    };
    const race = new RaceClient(transport);

    const live = await readEnvironmentDetection(race, 500);
    expect(live).toEqual({
      supported: true,
      level: 3,
      ffDb: -3.25,
      fbDb: -1.5,
      agentNoiseDb: -45,
      partnerNoiseDb: -46,
      windDetected: true,
      windGainDb: -9,
    });

    // Unsupported firmware returns supported: false
    transport.customHandler = () => false;
    const unsupported = await readEnvironmentDetection(race, 80);
    expect(unsupported).toEqual({ supported: false, level: 0 });

    await race.close();
  });
});

describe("AB157x vs AB1562 PEQ persistence & biquad sign convention", () => {
  it("packs +a1 (Q30) and +a2 (Q31) without negation and normalizes boosted b0 without Q31 clipping", () => {
    const band = {
      freq: 100,
      gain: 12,
      q: 1.41,
      type: "peaking" as const,
      enabled: true,
    };
    const bq = designBiquad(band, 48000);
    expect(bq.a1).toBeLessThan(-1.9);
    expect(bq.a2).toBeGreaterThan(0.9);
    expect(bq.b0).toBeGreaterThan(1.0); // would clip Q31 without numerator scaling

    const packed = packAirohaCoefShorts([band], 48000, 0);
    const dv = new DataView(packed.buffer);
    const readQ = (shortIdx: number, fracBits: number) => {
      const hi = dv.getUint16(shortIdx * 2, true);
      const lo = dv.getUint16((shortIdx + 1) * 2, true);
      const s32 = ((hi << 16) | lo) | 0;
      return s32 / Math.pow(2, fracBits);
    };

    const count = dv.getInt16(0, true);
    expect(count).toBe(1);
    const pB0 = readQ(1, 31);
    const pB1 = readQ(3, 30);
    const pB2 = readQ(5, 31);
    const pA1 = readQ(7, 30);
    const pA2 = readQ(9, 31);
    const pMasterGain = readQ(11, 26);

    // Matches libnative-peq.so & real 865.10 NVKEYs: stored a1 < 0, stored a2 > 0
    expect(pA1).toBeCloseTo(bq.a1, 5);
    expect(pA2).toBeCloseTo(bq.a2, 5);
    // Numerator stays strictly inside Q31 while masterGain restores exact DC/peak gain
    expect(Math.abs(pB0)).toBeLessThan(1.0);
    expect(pB0 * pMasterGain).toBeCloseTo(bq.b0, 4);
    expect(pB1 * pMasterGain).toBeCloseTo(bq.b1, 4);
    expect(pB2 * pMasterGain).toBeCloseTo(bq.b2, 4);
  });

  it("classifies AB157x vs AB1562 chips and updates subset NVKEY 0xE402 cleanly", () => {
    expect(detectPeqChipFamily("AB1571AM")).toBe("ab157x");
    expect(detectPeqChipFamily("ab157x_evk")).toBe("ab157x");
    expect(detectPeqChipFamily("AB1568_V3")).toBe("ab157x");
    expect(detectPeqChipFamily(null)).toBe("ab157x");
    expect(detectPeqChipFamily("AB1562AE")).toBe("ab1562");
    expect(detectPeqChipFamily("AB1562E")).toBe("ab1562");

    // Stock 865.10 0xE401 -> 0xE402
    expect(
      parsePeqAudioPathSubsetKey(
        new Uint8Array([0x01, 0x00, 0x00, 0x00, 0x02, 0xe4]),
        PEQ_NVKEY_AB157X.groupBase,
      ),
    ).toBe(0xe402);

    // Blank 0xE402 initializes with slot 1 (0xE42C)
    const first = upsertPeqSubsetNvkey(null, 0xe42c);
    expect(first.added).toBe(true);
    expect(first.groupIndex).toBe(1);
    expect(Array.from(first.bytes)).toEqual([
      0x01, 0x00, 0x01, 0x00, 0x00, 0x00, 0x2c, 0xe4,
    ]);

    // Re-registering 0xE42C is idempotent
    const dup = upsertPeqSubsetNvkey(first.bytes, 0xe42c);
    expect(dup.added).toBe(false);
    expect(dup.groupIndex).toBe(1);

    // Appending slot 2 (0xE42D) increments count to 2
    const second = upsertPeqSubsetNvkey(first.bytes, 0xe42d);
    expect(second.added).toBe(true);
    expect(second.groupIndex).toBe(2);
    expect(second.bytes[0] | (second.bytes[1] << 8)).toBe(2);
    expect(Array.from(second.bytes.slice(8))).toEqual([
      0x01, 0x00, 0x00, 0x00, 0x2d, 0xe4,
    ]);
  });

  it("does not append to truncated EQ routing data", () => {
    expect(() => parsePeqAudioPathSubsetKey(new Uint8Array([1, 0, 0, 0]), 0xe402))
      .toThrow(/incomplete EQ audio path/i);
    expect(() => upsertPeqSubsetNvkey(new Uint8Array([1, 0, 1, 0]), 0xe42c))
      .toThrow(/incomplete EQ preset list/i);
    const truncated = new Uint8Array([2, 0, 1, 0, 0, 0, 0x2c, 0xe4]);
    expect(() => upsertPeqSubsetNvkey(truncated, 0xe42c))
      .toThrow(/incomplete EQ preset list/i);
  });

  it("repairs a missing partner registration but preserves conflicting partner presets", async () => {
    const transport = new MockRaceTransport();
    const race = new RaceClient(transport);
    const peq = new PeqController(race, "ab157x");
    const { groupBase, customCoefBase } = PEQ_NVKEY_AB157X;
    const bands = createDefaultBands();
    await peq.saveCustomSlot(1, bands);
    transport.partnerNvkeys.delete(groupBase);
    await peq.saveCustomSlot(1, bands);
    expect(transport.partnerNvkeys.get(groupBase)).toEqual(transport.agentNvkeys.get(groupBase));

    const conflicting = upsertPeqSubsetNvkey(null, customCoefBase + 1).bytes;
    transport.partnerNvkeys.set(groupBase, conflicting);
    const write = vi.spyOn(race, "writeNvkey");
    await expect(peq.saveCustomSlot(1, bands)).rejects.toThrow(/conflicting/i);
    expect(write).not.toHaveBeenCalled();
    expect(transport.partnerNvkeys.get(groupBase)).toEqual(conflicting);

    // A conflicting prefix cannot be repaired by saving earlier slots.
    transport.agentNvkeys.set(groupBase, upsertPeqSubsetNvkey(
      transport.agentNvkeys.get(groupBase)!, customCoefBase + 1,
    ).bytes);
    await expect(peq.saveCustomSlot(3, bands)).rejects.toThrow(/conflicting/i);
    expect(write).not.toHaveBeenCalled();
    await race.close();
  });

  it("does not register other offline slots on the partner during a retry", async () => {
    const transport = new MockRaceTransport();
    const race = new RaceClient(transport);
    const peq = new PeqController(race, "ab157x");
    const { groupBase, customCoefBase } = PEQ_NVKEY_AB157X;
    const bands = createDefaultBands();
    vi.spyOn(race, "getPeerDestination").mockResolvedValueOnce(null).mockResolvedValueOnce(null);
    await peq.saveCustomSlot(1, bands);
    await peq.saveCustomSlot(2, bands);

    await expect(peq.saveCustomSlot(2, bands)).rejects.toThrow(/Save Custom EQ Slot 1 first/i);
    expect(transport.partnerNvkeys.has(groupBase)).toBe(false);
    expect(transport.partnerNvkeys.has(customCoefBase + 1)).toBe(false);
    await peq.saveCustomSlot(1, bands);
    expect(transport.partnerNvkeys.get(groupBase)).toEqual(upsertPeqSubsetNvkey(null, customCoefBase).bytes);
    await peq.saveCustomSlot(2, bands);
    expect(transport.partnerNvkeys.get(groupBase)).toEqual(transport.agentNvkeys.get(groupBase));
    await race.close();
  });

  it("does not infer left from an unknown channel when the fallback read is blocked", async () => {
    const transport = new MockRaceTransport();
    const race = new RaceClient(transport);
    transport.customHandler = (frame, emit) => {
      if (frame.cmd === RACE_CMD.NVKEY_READ) return true;
      if (frame.cmd !== RACE_CMD.GET_AUDIO_CHANNEL) return false;
      emit(buildRaceFrame(frame.cmd, new Uint8Array([0, 0xff]), RACE_TYPE_RESPONSE));
      return true;
    };
    await expect(race.readNvkey(0xf2b5, 10)).rejects.toThrow(/timed out/);
    expect(await race.getAudioChannel()).toBeNull();
    await race.close();
  });

  it("ignores a late relay error during readback and prevents a split write on the next save", async () => {
    const transport = new MockRaceTransport();
    const race = new RaceClient(transport);
    const peq = new PeqController(race, "ab157x");
    const peer = (await race.getPeerDestination())!;
    const { groupBase } = PEQ_NVKEY_AB157X;
    const groups = new Uint8Array([0, 0]);
    transport.partnerNvkeys.set(groupBase, groups);
    transport.customHandler = (frame, emit) => {
      if (frame.cmd !== RACE_CMD.RELAY_PASS_TO_DST) return false;
      const cmd = frame.payload[6] | (frame.payload[7] << 8);
      if (cmd === RACE_CMD.NVKEY_WRITE) return true;
      emit(buildRaceFrame(frame.cmd, new Uint8Array([1]), RACE_TYPE_RESPONSE));
      return false;
    };
    await expect(race.relayFrame(
      buildWriteNvkeyFrame(groupBase, groups), peer, RACE_CMD.NVKEY_WRITE, 10,
    )).rejects.toThrow(/timed out/);
    expect(await race.readPeerNvkey(groupBase, peer)).toEqual(groups);
    await expect(peq.saveCustomSlot(1, createDefaultBands())).rejects.toThrow(/reconnect/i);
    expect(transport.txFrames.some((frame) => frame.cmd === RACE_CMD.NVKEY_WRITE)).toBe(false);
    await race.close();
  });

  it("does not register presets against a different partner audio path", async () => {
    const transport = new MockRaceTransport();
    const race = new RaceClient(transport);
    const peq = new PeqController(race, "ab157x");
    transport.partnerNvkeys.set(PEQ_NVKEY_AB157X.audioPath, new Uint8Array([1, 0, 0, 0, 3, 0xe4]));
    await expect(peq.saveCustomSlot(1, createDefaultBands())).rejects.toThrow(/audio path/i);
    expect(transport.txFrames.some((frame) => frame.cmd === RACE_CMD.NVKEY_WRITE)).toBe(false);
    await race.close();
  });

  it("finishes a prepared group after an unrelated read times out, then blocks new edits", async () => {
    const transport = new MockRaceTransport();
    const race = new RaceClient(transport);
    const peq = new PeqController(race, "ab157x");
    const { customCoefBase, groupBase } = PEQ_NVKEY_AB157X;
    const write = race.writeNvkey.bind(race);
    vi.spyOn(race, "writeNvkey").mockImplementationOnce(async (key, bytes) => {
      const ok = await write(key, bytes);
      transport.customHandler = (frame) => frame.cmd === RACE_CMD.NVKEY_READ;
      await expect(race.readNvkey(0x1002, 10)).rejects.toThrow(/timed out/);
      return ok;
    });
    expect(await peq.saveCustomSlot(1, createDefaultBands())).toBe(true);
    const expected = upsertPeqSubsetNvkey(null, customCoefBase).bytes;
    expect(transport.agentNvkeys.get(groupBase)).toEqual(expected);
    expect(transport.partnerNvkeys.get(groupBase)).toEqual(expected);
    await expect(peq.saveCustomSlot(2, createDefaultBands())).rejects.toThrow(/reconnect/i);
    await race.close();
  });

  it("rejects a queued write after an unkeyed timeout but still allows readback", async () => {
    const transport = new MockRaceTransport();
    const race = new RaceClient(transport);
    transport.customHandler = (frame) => frame.cmd === RACE_CMD.NVKEY_WRITE;
    const { groupBase, customCoefBase } = PEQ_NVKEY_AB157X;
    const first = race.writeNvkey(groupBase, new Uint8Array([0, 0]), 10);
    const queued = race.writeNvkey(customCoefBase, new Uint8Array([1]), 20);
    const results = await Promise.allSettled([first, queued]);
    expect(results[0]).toMatchObject({ status: "rejected", reason: expect.objectContaining({
      message: expect.stringMatching(/timed out/),
    }) });
    expect(results[1]).toMatchObject({ status: "rejected", reason: expect.objectContaining({
      message: expect.stringMatching(/reconnect/i),
    }) });
    expect(transport.txFrames.filter((f) => f.cmd === RACE_CMD.NVKEY_WRITE)).toHaveLength(1);
    expect(await race.readNvkey(groupBase)).toEqual(new Uint8Array());
    await race.close();
  });

  it("prevents two saves from overwriting the same group table", async () => {
    const race = new RaceClient(new MockRaceTransport());
    const peq = new PeqController(race, "ab157x");
    const bands = createDefaultBands();
    const first = peq.saveCustomSlotDetailed(1, bands);
    await expect(peq.saveCustomSlot(2, bands)).rejects.toThrow(/in progress/i);
    expect((await first).groupIndex).toBe(1);
    expect((await peq.saveCustomSlotDetailed(2, bands)).groupIndex).toBe(2);
    await race.close();
  });

  it.each(["audioPath", "groupBase"] as const)(
    "leaves existing EQ slots intact when the %s read times out",
    async (key) => {
      const transport = new MockRaceTransport();
      const race = new RaceClient(transport);
      const peq = new PeqController(race, "ab157x");
      const bands = createDefaultBands();
      await peq.saveCustomSlot(1, bands);
      const before = transport.agentNvkeys.get(PEQ_NVKEY_AB157X.groupBase)!.slice();
      const read = race.readNvkey.bind(race);
      vi.spyOn(race, "readNvkey").mockImplementation((id) =>
        id === PEQ_NVKEY_AB157X[key] ? Promise.reject(new Error("Timeout")) : read(id),
      );
      const write = vi.spyOn(race, "writeNvkey");

      await expect(peq.saveCustomSlot(2, bands)).rejects.toThrow("Timeout");
      expect(write).not.toHaveBeenCalled();
      expect(transport.agentNvkeys.get(PEQ_NVKEY_AB157X.groupBase)).toEqual(before);
      expect(transport.partnerNvkeys.get(PEQ_NVKEY_AB157X.groupBase)).toEqual(before);
      await race.close();
    },
  );

  it("saves AB157x custom PEQ to 0xE42C..0xE42F + registers 0xE402 on Agent & Partner", async () => {
    const transport = new MockRaceTransport();
    transport.chipName = "AB1571AM";
    const race = new RaceClient(transport);
    const peq = new PeqController(race);

    const bands = createDefaultBands([3, 2, 1, 0, 0, 0, 1, 2, 1, 0]);
    expect(await peq.saveCustomSlot(1, bands)).toBe(true);
    expect(await peq.saveCustomSlot(4, bands)).toBe(true);

    expect(transport.agentNvkeys.has(PEQ_NVKEY_AB157X.customCoefBase)).toBe(true); // 0xE42C
    expect(transport.partnerNvkeys.has(PEQ_NVKEY_AB157X.customCoefBase)).toBe(true);
    expect(transport.agentNvkeys.has(PEQ_NVKEY_AB157X.customCoefBase + 3)).toBe(true); // 0xE42F
    expect(transport.partnerNvkeys.has(PEQ_NVKEY_AB157X.customCoefBase + 3)).toBe(true);

    // Both slots registered in 0xE402 on both Agent & Partner
    const subsetAgent = transport.agentNvkeys.get(0xe402)!;
    const subsetPartner = transport.partnerNvkeys.get(0xe402)!;
    expect(subsetPartner).toEqual(subsetAgent);
    expect(subsetAgent[0] | (subsetAgent[1] << 8)).toBe(2);
    expect(subsetAgent[6] | (subsetAgent[7] << 8)).toBe(0xe42c);
    expect(subsetAgent[12] | (subsetAgent[13] << 8)).toBe(0xe42f);

    await race.close();
  });

  it("preserves AB1562 custom PEQ NVKEYs 0xF27C..0xF27F + 0xF234 when connected to AB1562", async () => {
    const transport = new MockRaceTransport();
    transport.chipName = "AB1562AE";
    const race = new RaceClient(transport);
    const peq = new PeqController(race);

    const bands = createDefaultBands();
    expect(await peq.saveCustomSlot(1, bands)).toBe(true);

    expect(transport.agentNvkeys.has(PEQ_NVKEY_AB1562.customCoefBase)).toBe(true); // 0xF27C
    expect(transport.partnerNvkeys.has(PEQ_NVKEY_AB1562.customCoefBase)).toBe(true);
    expect(transport.agentNvkeys.has(0xf234)).toBe(true);
    expect(transport.partnerNvkeys.has(0xf234)).toBe(true);
    expect(transport.agentNvkeys.has(0xe42c)).toBe(false);

    await race.close();
  });

  it("saveCustomSlotDetailed returns registered groupIndex and activates it via 0x0900", async () => {
    const transport = new MockRaceTransport();
    transport.chipName = "AB1571AM";
    // Pre-populate 0xE402 with 4 factory presets (0xE410..0xE413), matching Pro 2 V5.3 TB stock layout
    const factorySubset = new Uint8Array([
      0x04, 0x00,
      0x01, 0x00, 0x00, 0x00, 0x10, 0xe4,
      0x01, 0x00, 0x00, 0x00, 0x11, 0xe4,
      0x01, 0x00, 0x00, 0x00, 0x12, 0xe4,
      0x01, 0x00, 0x00, 0x00, 0x13, 0xe4,
    ]);
    transport.agentNvkeys.set(0xe402, factorySubset);
    transport.partnerNvkeys.set(0xe402, new Uint8Array(factorySubset));

    const activatedIndices: number[] = [];
    transport.customHandler = (frame, emit) => {
      if (frame.cmd === RACE_CMD.HOSTAUDIO_MMI_SET_ENUM) {
        activatedIndices.push(frame.payload[2]);
        emit(
          buildRaceFrame(
            frame.cmd,
            new Uint8Array([0x00, 0x00, 0x00]),
            RACE_TYPE_RESPONSE,
          ),
        );
        return true;
      }
      return false;
    };

    const race = new RaceClient(transport);
    const peq = new PeqController(race);
    const bands = createDefaultBands([2, 1.5, 0.5, -1, -0.5, 0.5, 1.5, 1, 0.5, 1]);

    // First save appends 0xE42C as groupIndex 5 and activates it
    const first = await peq.saveCustomSlotDetailed(1, bands, undefined, { activate: true });
    expect(first).toEqual({ ok: true, groupIndex: 5, activated: true });
    expect(activatedIndices).toEqual([5]);

    // Re-saving Slot 1 keeps groupIndex 5 idempotently (no duplicate subset entry)
    const second = await peq.saveCustomSlotDetailed(1, bands, undefined, { activate: true });
    expect(second).toEqual({ ok: true, groupIndex: 5, activated: true });
    expect(activatedIndices).toEqual([5, 5]);
    const updatedSubset = transport.agentNvkeys.get(0xe402)!;
    expect(updatedSubset[0] | (updatedSubset[1] << 8)).toBe(5);

    await race.close();
  });

  it("saveCustomSlotDetailed keeps ok=true when 0x0900 activation is rejected", async () => {
    const transport = new MockRaceTransport();
    transport.chipName = "AB1571AM";
    transport.customHandler = (frame, emit) => {
      if (frame.cmd === RACE_CMD.HOSTAUDIO_MMI_SET_ENUM) {
        emit(
          buildRaceFrame(
            frame.cmd,
            new Uint8Array([0x00, 0x00, 0x01]), // non-zero status
            RACE_TYPE_RESPONSE,
          ),
        );
        return true;
      }
      return false;
    };

    const race = new RaceClient(transport);
    const peq = new PeqController(race);
    const res = await peq.saveCustomSlotDetailed(1, createDefaultBands(), undefined, {
      activate: true,
    });
    expect(res).toEqual({ ok: true, groupIndex: 1, activated: false });
    expect(transport.agentNvkeys.has(PEQ_NVKEY_AB157X.customCoefBase)).toBe(true);

    await race.close();
  });
});
