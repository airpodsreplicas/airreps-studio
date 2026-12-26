import {
  DEFAULT_ANC_STATUS_RAW,
  ENV_DETECT_TYPE_WIND,
  NVKEY_A2DP_LATENCY,
  NVKEY_ANC_STATUS,
  NVKEY_CHIME_VOLUME,
  STOCK_A2DP_LATENCY_RAW,
  STOCK_CHIME_VOLUME_RAW,
} from "../dspControls";
import { COMMUNITY_FIRMWARES } from "../models";
import { NOD_SETTING_ID } from "../nodCorrection";
import { getPeqNvkeyMap, groupToPresetIndex, parsePeqGroups, presetIndexToGroup } from "../peq";
import {
  AWS_PEER_TYPE,
  type ByteTransport,
  RACE_CMD,
  RACE_TYPE_INDICATION,
  RACE_TYPE_RESPONSE,
  RaceStreamParser,
  buildRaceFrame,
  crc8Airoha,
  fromHex,
} from "../race";
import { demoSoundRecords } from "./sounds";

export type DemoFirmwareProfile =
  | "865.8"
  | "865.10"
  | "865.10-patched"
  | "865.10-ultra"
  | "865.10-arcade"
  | "705.59"
  | "705.59-ultra"
  | "705.59-t8"
  | "505.190";

/**
 * Full binary-accurate virtual V7 TB earbuds simulator.
 * Speaks genuine Airoha RACE + YFY 0x2100 + PEQ + FOTA frames over ByteTransport.
 */
export class DemoTransport implements ByteTransport {
  readonly kind = "demo" as const;
  readonly name: string;
  private _connected = true;
  private dataListeners = new Set<(chunk: Uint8Array) => void>();
  private discListeners = new Set<() => void>();
  private parser = new RaceStreamParser();

  // Simulated 44-byte YFY settings array (index matches payload offset, payload[0] = 0x0A).
  private settings = new Uint8Array([
    0x0a, // 0: subcommand
    0x01, // 1: in-ear detection ON
    0x00, // 2: hey siri OFF
    0x00, // 3: popup OFF flag (0 = popup ON)
    0x02, // 4: g-sensor L
    0x01, // 5: g-sensor R
    0x02, // 6: press L
    0x02, // 7: press R
    0x01, // 8: anc filter 1
    0x02, // 9: anc mode = ANC ON
    0x00, // 10: eq preset, idx=0; the count comes from the list of sounds (see countSounds)
    0x00, // 11: game mode OFF
    0x01, // 12: triple tap L
    0x01, // 13: triple tap R
    0x01, // 14: five tap L
    0x01, // 15: five tap R
    0x01, // 16: wind noise ON
    0x4b, // 17: press sensitivity L (75%)
    0x4b, // 18: press sensitivity R (75%)
    0x20, // 19: press speed / long press
    0x01, // 20: head tracking OFF
    0x00, // 21: EMP mode (0 = Smart)
    0x01, // 22: wind noise sensitivity
    0x01, // 23: case chime ON
    0x00, // 24: crown
    0x00, // 25: anc button
    0x00, // 26: call control
    0xff, // 27: max color (n/a)
    0x01, // 28: adaptive anc ON
    0x01, // 29: vivid transparency ON
    0x00, // 30: sensor in-ear control
    0x28, // 31: in-ear sens L (40%)
    0x28, // 32: in-ear sens R (40%)
    0x01, // 33: conversation awareness ON
    0x10, // 34: head gestures ON (bit 4)
    0x00, // 35: left/right adapt OFF
    0x01, // 36: EMP multipoint ON (1=on, 2=off)
    0x00, // 37: reserved / live translation experimental
  ]);

  /** Partner bud NVKEY records (test hook). A key that is not in the map does not exist. */
  readonly peerNvkeys = new Map<number, Uint8Array>();
  /** Connected bud NVKEY records (test hook). A key that is not in the map does not exist. */
  readonly nvkeys = new Map<number, Uint8Array>();
  /** Test hook: NVKEY ids whose read gets no reply from either bud (a lost frame). */
  readonly silentNvkeyReads = new Set<number>();
  private profile: DemoFirmwareProfile;
  /** Test hook: what a live preview is playing, until another sound is picked. */
  livePeq: Uint8Array | null = null;
  /** Test hook: refuse live previews (0x0E03, status 1) as a Pro 3 V7 TB did in two reports. */
  liveEqRefused = false;
  /** Test hook: milliseconds a live preview takes to be answered. */
  liveEqDelayMs = 0;
  /** Test hook: answer this many dual-erase commands with status 0x2 (busy) first. */
  eraseBusyReplies = 0;
  /** Simulated blank 4 KB sectors per role (0 agent, 1 partner), for 0x0433. */
  erased: [Set<number>, Set<number>] = [new Set(), new Set()];
  /**
   * Simulated FOTA flash per bud (4 KB sector address → bytes). A sector never touched holds
   * old data (0x00) unless it is in `erased`, like a real partition left over from an earlier
   * update.
   */
  flash: [Map<number, Uint8Array>, Map<number, Uint8Array>] = [
    new Map(),
    new Map(),
  ];
  /** Partner page writes received through 0x0D01 relay (test hook). */
  relayedWrites = 0;
  /** Test hook: page addresses whose next program is acknowledged but silently lost. */
  dropWrites = new Set<number>();
  /** Test hook: simulate AWS partner connected (true) or disconnected/in-case (false). */
  peerConnected = true;
  /**
   * Test hooks for RACE_FIND_ME (0x2C01), modelled on the S865 handler at 0x081F7834
   * (checked by emulating stock and ULTRA v1.7.0):
   * - the connected bud's own side (`findMeSide`: 0 left, 1 right) rings locally, always;
   * - any other target needs `findMeLinkReady`, else the reply is status 1 and nothing rings;
   * - `findMeSilent` drops the request without a reply (a build that never answers).
   */
  findMeSide = 0;
  findMeLinkReady = true;
  findMeSilent = false;
  /** Every accepted RACE_FIND_ME request: [blink, ring, target] and who rang. */
  readonly findMeRequests: Array<{
    blink: number;
    ring: number;
    target: number;
    status: number;
    rang: Array<"agent" | "partner">;
  }> = [];
  /**
   * ULTRA v1.8T8 for S705 (`nodCorrection.ts`), modelled on its source: the angles in degrees and
   * `side` (0 left, 1 right), the earbud that answers. All of it is lost with the connection.
   */
  readonly nod = { upright: 0, right: 0, left: 0, side: 1 };
  /** Test hook: head movements sent between two commands. 0: the iPhone does not ask for any. */
  headMovements = 214;
  /**
   * Test hook for RACE 0x0431 behavior:
   * - `"ok"`: normal SHA-256 responses
   * - `"error"`: return non-zero 0x5B status without an indication
   * - `"timeout"`: drop 0x0431 silently (simulates firmware lacking 0x0431)
   */
  sha256Mode: "ok" | "error" | "timeout" = "ok";
  /**
   * Simulated active-partition SHA-256 digests per role (`${addr}:${length}` → 64-char hex).
   * Used by `0x0431` for active CM4/ROFS regions without allocating 2 MB of virtual sectors.
   */
  activePartitionHashes: [Map<string, string>, Map<string, string>] = [
    new Map(),
    new Map(),
  ];

  setActivePartitionSha256(
    role: 0 | 1,
    addr: number,
    length: number,
    sha256Hex: string,
  ): void {
    this.activePartitionHashes[role].set(
      `${addr >>> 0}:${length >>> 0}`,
      sha256Hex.toLowerCase(),
    );
  }

  setActiveFirmwareEntry(role: 0 | 1, entryId: string): void {
    const entry = COMMUNITY_FIRMWARES.find((f) => f.id === entryId);
    if (!entry?.activePartitions) {
      throw new Error(`Unknown firmware catalog entry: ${entryId}`);
    }
    const { cm4, rofs } = entry.activePartitions;
    this.setActivePartitionSha256(role, cm4.addr, cm4.length, cm4.sha256);
    this.setActivePartitionSha256(role, rofs.addr, rofs.length, rofs.sha256);
  }

  /** The list of sounds this pair keeps, by the chip's NVKEY map. */
  private get peqKeys() {
    return getPeqNvkeyMap(this.profile === "505.190" ? "ab1562" : "ab157x");
  }

  /** The key of the coefficients that play, or null while a live preview covers them. */
  get playingPeqKey(): number | null {
    if (this.livePeq) return null;
    return parsePeqGroups(this.nvkeys.get(this.peqKeys.groupBase)!)[this.presetIndex]?.coefKeys[0] ?? null;
  }

  /** 0-based entry of the list that plays; `livePeq` covers it while a preview runs. */
  private get presetIndex(): number {
    return this.settings[10] & 0x0f;
  }

  /** Setting 10 as the earbuds report it: how many sounds there are, and which one plays. */
  private countSounds(): number {
    const count = this.nvkeys.get(this.peqKeys.groupBase)?.[0] ?? 0;
    this.settings[10] = (Math.min(15, count) << 4) | (this.presetIndex < count ? this.presetIndex : 0);
    return count;
  }

  /** Real earbuds ignore a number that isn't on the list. */
  private playPreset(index: number): boolean {
    const count = this.countSounds();
    if (index < count) {
      this.settings[10] = (count << 4) | index;
      this.livePeq = null;
    }
    return index < count;
  }

  /** Whether `value` is one of the nod commands. Then the report goes out, in front of the usual answer. */
  private nodCommand(value: number): boolean {
    const step = value & 0x1f;
    if (value < 0x40 || value > 0xc0 || step > 24) return false;
    const { nod } = this;
    const angle = nod.side === 0 ? nod.left : nod.right;
    const changed = nod.upright || angle ? this.headMovements : 0;
    const calm = nod.upright && this.headMovements ? 8 : 0;
    if (value < 0x80) nod[value < 0x60 ? "right" : "left"] = (step - 12) * 5;
    else if (value <= 0x81) nod.upright = step;
    const report = [0x0d, 0x43, 0x01, nod.side, nod.upright, nod.right, nod.left, calm, changed, changed >> 8];
    this.emit(buildRaceFrame(RACE_CMD.YFY_VENDOR, new Uint8Array(report), RACE_TYPE_RESPONSE));
    return true;
  }

  private sector(role: 0 | 1, addr: number): Uint8Array {
    const base = addr - (addr % 4096);
    let sec = this.flash[role].get(base);
    if (!sec) {
      sec = new Uint8Array(4096).fill(
        this.erased[role].has(base) ? 0xff : 0x00,
      );
      this.flash[role].set(base, sec);
    }
    return sec;
  }

  constructor(profile: DemoFirmwareProfile = "865.8") {
    this.profile = profile;
    const isS505 = profile === "505.190";
    const isS705 = profile.startsWith("705.59");
    const model = isS505 ? "AirPods Pro 2 V5.2 TB" : isS705 ? "AirPods Pro 2 V5.3 TB" : "AirPods Pro 3 V7 TB";
    this.name = `${model} (Demo · ${profile})`;
    if (isS505) this.nvkeys.set(0x1002, new TextEncoder().encode("AB1562AE\0"));
    for (const [key, value] of demoSoundRecords(isS505 ? "ab1562" : "ab157x")) this.nvkeys.set(key, value);
    const enc = new TextEncoder();
    this.nvkeys.set(0xfb01, enc.encode("D499MQFGQ1"));
    this.nvkeys.set(0xfb02, enc.encode(isS705 || isS505 ? "A3047" : "A3065"));
    // The S705 has room for 12 characters in its left and right serial, the S865 for 18.
    this.nvkeys.set(0xfb17, enc.encode("GMPHK302SKG0000UHZ".slice(0, isS705 ? 12 : 18)));
    this.nvkeys.set(0xfb18, enc.encode("GFGHKW0B5A30000UHY".slice(0, isS705 ? 12 : 18)));
    // The rest of the identity set a fully provisioned pair stores (1, 10, 8 and 2 bytes).
    // Synthetic values: only their presence and length matter to the iPhone identity check.
    this.nvkeys.set(0xfb00, new Uint8Array([0x01]));
    this.nvkeys.set(0xfb07, enc.encode("DEMO BUDS "));
    this.nvkeys.set(0xfb19, enc.encode("DEMO001\0"));
    this.nvkeys.set(0xfb24, new Uint8Array([0x00, 0x00]));
    const fwTag = isS505
      ? "V310.6.505.190"
      : profile === "865.8"
        ? "V310.1.865.8"
        : profile === "865.10-ultra"
          ? "V310.1.865.10.ULTRA"
          : profile === "865.10-arcade"
            ? "V310.1.865.10.ARCADE"
            : profile === "705.59"
              ? "V310.1.705.59"
              : profile === "705.59-ultra"
                ? "V310.1.705.59.ULTRA"
                : profile === "705.59-t8"
                  ? "V310.1.705.59.ULTRA.v1.8T8"
                  : "V310.1.865.10";
    this.nvkeys.set(0xfc06, enc.encode(fwTag));
    const defaultName = isS705 || isS505 ? "AirPods Pro" : "AirPods Pro 3";
    this.nvkeys.set(0xf203, enc.encode(defaultName));
    this.nvkeys.set(0xf204, new Uint8Array([0x01]));
    this.nvkeys.set(0xf202, enc.encode(defaultName));
    if (profile !== "865.8") {
      this.nvkeys.set(0x3901, enc.encode(defaultName));
      this.settings[36] = 0xff;
    }
    this.nvkeys.set(NVKEY_A2DP_LATENCY, STOCK_A2DP_LATENCY_RAW.slice());
    this.nvkeys.set(NVKEY_ANC_STATUS, DEFAULT_ANC_STATUS_RAW.slice());
    this.nvkeys.set(NVKEY_CHIME_VOLUME, STOCK_CHIME_VOLUME_RAW.slice());
    for (const [k, v] of this.nvkeys) this.peerNvkeys.set(k, v.slice());

    const catalogIdByProfile: Partial<Record<DemoFirmwareProfile, string>> = {
      "865.10": "s865-865.10-official",
      "865.10-patched": "s865-865.10-patched",
      "865.10-ultra": "s865-865.10-ultra",
      "865.10-arcade": "s865-865.10-arcade",
      "705.59": "s705-705.59-official",
      "705.59-ultra": "s705-705.59-ultra",
      "705.59-t8": "s705-705.59-ultra-v180t8-tester",
    };
    const entryId = catalogIdByProfile[profile];
    if (entryId) {
      this.setActiveFirmwareEntry(0, entryId);
      this.setActiveFirmwareEntry(1, entryId);
    } else {
      // Older stock 865.8 is not in the bundled community catalog (unrecognized SHA-256).
      for (const role of [0, 1] as const) {
        this.setActivePartitionSha256(
          role,
          0x001ca000,
          0x0019d000,
          "8658000000000000000000000000000000000000000000000000000000000865",
        );
        this.setActivePartitionSha256(
          role,
          0x0046f000,
          0x00032000,
          "865800000000000000000000000000000000000000000000000000000000f000",
        );
      }
    }
  }

  get connected(): boolean {
    return this._connected;
  }

  onData(cb: (chunk: Uint8Array) => void): () => void {
    this.dataListeners.add(cb);
    return () => this.dataListeners.delete(cb);
  }

  onDisconnect(cb: () => void): () => void {
    this.discListeners.add(cb);
    return () => this.discListeners.delete(cb);
  }

  private emit(frame: Uint8Array): void {
    setTimeout(() => {
      if (!this._connected) return;
      for (const cb of this.dataListeners) cb(frame);
    }, 12);
  }

  async write(data: Uint8Array): Promise<void> {
    if (!this._connected) throw new Error("Demo device disconnected");
    const frames = this.parser.feed(data);
    for (const f of frames) {
      this.handleFrame(f.cmd, f.payload);
    }
  }

  private handleFrame(cmd: number, payload: Uint8Array): void {
    const enc = new TextEncoder();

    if (cmd === RACE_CMD.YFY_VENDOR) {
      const sub = payload[0];
      if (sub === 0x09) {
        // Check device handshake with FlyCC flags & battery bytes:
        // payload[2] bit7=USE_NEW_PROTOCAL (0x0F writes), bit2=battery support, payload[5]=34 (AB1571), payload[9]=R(84), payload[10]=L(88), payload[11]=Case(76)
        const resp = new Uint8Array([
          0x09, 0x00, 0xbd, 0x00, 0x00, 34, 0x00, 0x00, 0x00, 84, 88, 76, 0x85,
        ]);
        this.emit(buildRaceFrame(cmd, resp, RACE_TYPE_RESPONSE));
      } else if (sub === 0x0a) {
        this.countSounds();
        this.emit(
          buildRaceFrame(cmd, this.settings.slice(), RACE_TYPE_RESPONSE),
        );
      } else if (sub === 0x0b && payload.length >= 10) {
        for (let i = 1; i < Math.min(payload.length, this.settings.length); i++) {
          if (i === 10 || (this.profile === "865.10" && i === 3)) continue;
          this.settings[i] = payload[i];
        }
        if ((payload[10] & 0x0f) !== this.presetIndex) this.playPreset(payload[10] & 0x0f);
        const ack = this.settings.slice();
        ack[0] = 0x0b;
        this.emit(buildRaceFrame(cmd, ack, RACE_TYPE_RESPONSE));
      } else if (sub === 0x0f && payload.length >= 6) {
        const id = payload[1];
        const val = payload[4];
        const nod = this.profile === "705.59-t8" && id === NOD_SETTING_ID && this.nodCommand(val);
        // Simulate unpatched 865.10 ignoring popup flag writes!
        const ignored = nod || (this.profile === "865.10" && id === 3);
        if (!ignored && id > 0 && id < this.settings.length) {
          if (id === 10) {
            this.playPreset(val & 0x0f);
          } else {
            this.settings[id] = val;
          }
        }
        this.emit(
          buildRaceFrame(
            cmd,
            new Uint8Array([0x0f, id, 0x00, 0x00, 0x00]),
            RACE_TYPE_RESPONSE,
          ),
        );
      }
      return;
    }

    if (cmd === 0x2c01 && payload.length >= 3) {
      if (this.findMeSilent) return;
      const [blink, ring, target] = payload;
      const rang: Array<"agent" | "partner"> = [];
      let status = 0;
      if (target === this.findMeSide) {
        rang.push("agent");
      } else if (!this.findMeLinkReady) {
        status = 1;
      } else {
        if (target === 2) rang.push("agent");
        rang.push("partner");
      }
      this.findMeRequests.push({ blink, ring, target, status, rang });
      this.emit(
        buildRaceFrame(cmd, new Uint8Array([status]), RACE_TYPE_RESPONSE),
      );
      return;
    }

    if (cmd === RACE_CMD.NVKEY_READ && payload.length >= 2) {
      const key = payload[0] | (payload[1] << 8);
      if (this.silentNvkeyReads.has(key)) return;
      // A record that does not exist is answered with a zero length: the reply the app
      // reads as "nothing stored", as opposed to no reply at all.
      const val = this.nvkeys.get(key) ?? new Uint8Array(0);
      const out = new Uint8Array(2 + val.length);
      out[0] = val.length & 0xff;
      out[1] = (val.length >> 8) & 0xff;
      out.set(val, 2);
      this.emit(buildRaceFrame(cmd, out, RACE_TYPE_RESPONSE));
      return;
    }

    if (cmd === RACE_CMD.NVKEY_WRITE && payload.length >= 2) {
      const key = payload[0] | (payload[1] << 8);
      this.nvkeys.set(key, payload.slice(2));
      this.emit(
        buildRaceFrame(cmd, new Uint8Array([0x00]), RACE_TYPE_RESPONSE),
      );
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
      if (dstType !== AWS_PEER_TYPE) {
        // Real 865.x buds refuse any destination other than the AWS peer.
        this.emit(buildRaceFrame(cmd, new Uint8Array([0x01]), RACE_TYPE_RESPONSE));
        return;
      }
      // Inner frame payload starts at outer payload offset 8 (2 dst bytes + 6 header).
      const innerPayload = payload.slice(8);
      let result: Uint8Array = new Uint8Array([0]);
      const key = innerPayload[0] | (innerPayload[1] << 8);
      if (innerCmd === RACE_CMD.STORAGE_PAGE_PROGRAM) {
        result = this.programPages(1, innerPayload);
      } else if (innerCmd === RACE_CMD.NVKEY_WRITE) {
        this.peerNvkeys.set(key, innerPayload.slice(2));
      } else if (innerCmd === RACE_CMD.NVKEY_READ) {
        if (this.silentNvkeyReads.has(key)) return;
        const value = this.peerNvkeys.get(key) ?? new Uint8Array();
        result = new Uint8Array([value.length & 255, value.length >> 8, ...value]);
      }
      const innerResp = buildRaceFrame(innerCmd, result, RACE_TYPE_RESPONSE);
      const wrapped = new Uint8Array(2 + innerResp.length);
      wrapped[0] = dstType;
      wrapped[1] = dstId;
      wrapped.set(innerResp, 2);
      this.emit(buildRaceFrame(cmd, wrapped, RACE_TYPE_INDICATION));
      return;
    }

    if (cmd === RACE_CMD.GET_BUILD_INFO) {
      const txt =
        (this.profile === "505.190" ? "ab1562_evk" : "ab157x_evk") +
        "\0IoT_SDK_for_BT_Audio_V3.10.0.c43sp_YFY_1\0" +
        (this.profile === "865.8"
          ? "2026/09/14 15:40:24 GMT +08:00\0"
          : "2026/11/28 11:15:02 GMT +08:00\0");
      this.emit(buildRaceFrame(cmd, enc.encode(txt), RACE_TYPE_RESPONSE));
      return;
    }

    if (cmd === RACE_CMD.GET_SDK_VERSION) {
      const sdk = enc.encode("IoT_SDK_for_BT_Audio_V3.10.0.c43sp_YFY_1\0");
      const out = new Uint8Array(1 + sdk.length);
      out[0] = sdk.length;
      out.set(sdk, 1);
      this.emit(buildRaceFrame(cmd, out, RACE_TYPE_RESPONSE));
      return;
    }

    if (cmd === RACE_CMD.TWS_GET_BATTERY) {
      const role = payload[0];
      this.emit(buildRaceFrame(cmd, new Uint8Array([0]), RACE_TYPE_RESPONSE));
      this.emit(buildRaceFrame(cmd, new Uint8Array([0, role, role === 0 ? 88 : 84]), RACE_TYPE_INDICATION));
      return;
    }
    if (cmd === RACE_CMD.GET_BATTERY) {
      this.emit(buildRaceFrame(cmd, new Uint8Array([0, 0, 88]), RACE_TYPE_RESPONSE));
      return;
    }

    if (cmd === RACE_CMD.DSP_REALTIME_PEQ) {
      const refused = this.liveEqRefused;
      if (!refused) this.livePeq = payload.slice(1);
      setTimeout(
        () => this.emit(buildRaceFrame(cmd, new Uint8Array([refused ? 1 : 0]), RACE_TYPE_RESPONSE)),
        this.liveEqDelayMs,
      );
      return;
    }

    if (cmd === RACE_CMD.DSP_REALTIME_ANC) {
      this.emit(
        buildRaceFrame(
          cmd,
          new Uint8Array([0x00, payload[1] ?? 0x0f, payload[2] ?? 0, payload[3] ?? 0]),
          RACE_TYPE_RESPONSE,
        ),
      );
      return;
    }

    if (cmd === RACE_CMD.DSP_REALTIME_LEAKAGE) {
      this.emit(buildRaceFrame(cmd, new Uint8Array([0x00]), RACE_TYPE_RESPONSE));
      if (payload.length >= 2 && payload[1] === 0x01) {
        setTimeout(() => {
          if (!this.connected) return;
          // 15-byte indication: payload[13]=0 (good), payload[14]=0 (good)
          const ind = new Uint8Array(15);
          this.emit(buildRaceFrame(cmd, ind, RACE_TYPE_INDICATION));
        }, 400);
      }
      return;
    }

    if (cmd === RACE_CMD.DSP_REALTIME_ENV_DETECT) {
      if (payload[0] === ENV_DETECT_TYPE_WIND) {
        // [status=0, type=2, gainLo=0, gainHi=0]
        this.emit(
          buildRaceFrame(
            cmd,
            new Uint8Array([0x00, ENV_DETECT_TYPE_WIND, 0x00, 0x00]),
            RACE_TYPE_RESPONSE,
          ),
        );
      } else {
        // [status=0, type=3, level=1, ffLo, ffHi (-42.0 dB), fbLo, fbHi (-48.0 dB)]
        const p = new Uint8Array(7);
        const dv = new DataView(p.buffer);
        p[0] = 0x00;
        p[1] = 0x03;
        p[2] = 0x01;
        dv.setInt16(3, -4200, true);
        dv.setInt16(5, -4800, true);
        this.emit(buildRaceFrame(cmd, p, RACE_TYPE_RESPONSE));
      }
      return;
    }

    if (cmd === RACE_CMD.HOSTAUDIO_MMI_SET_ENUM && payload.length >= 3) {
      const ok = this.playPreset(groupToPresetIndex(payload[2]));
      this.emit(buildRaceFrame(cmd, new Uint8Array([0, 0, ok ? 0 : 1]), RACE_TYPE_RESPONSE));
      return;
    }

    if (cmd === RACE_CMD.HOSTAUDIO_MMI_GET_ENUM) {
      const group = presetIndexToGroup(this.presetIndex);
      this.emit(buildRaceFrame(cmd, new Uint8Array([0, 0, 0, group]), RACE_TYPE_RESPONSE));
      return;
    }

    // FOTA simulation
    if (cmd === RACE_CMD.STORAGE_ERASE_STATUS && payload.length >= 10) {
      const dv = new DataView(
        payload.buffer,
        payload.byteOffset,
        payload.byteLength,
      );
      const role = payload[1] as 0 | 1;
      const addr = dv.getUint32(2, true);
      const len = dv.getUint32(6, true);
      const n = Math.ceil(len / 4096);
      const bitmap = new Uint8Array(Math.ceil(n / 8));
      for (let i = 0; i < n; i++) {
        if (this.erased[role].has(addr + i * 4096))
          bitmap[i >> 3] |= 0x80 >> (i & 7);
      }
      const out = new Uint8Array(13 + bitmap.length);
      const odv = new DataView(out.buffer);
      out[1] = payload[0];
      out[2] = role;
      odv.setUint32(3, addr, true);
      odv.setUint32(7, len, true);
      odv.setUint16(11, bitmap.length, true);
      out.set(bitmap, 13);
      this.emit(buildRaceFrame(cmd, out, RACE_TYPE_INDICATION));
      return;
    }
    if (
      cmd === RACE_CMD.STORAGE_DUAL_ERASE &&
      payload.length >= 18 &&
      this.eraseBusyReplies === 0
    ) {
      const dv = new DataView(
        payload.buffer,
        payload.byteOffset,
        payload.byteLength,
      );
      if (dv.getUint32(1, true) > 0) {
        this.erased[0].add(dv.getUint32(5, true));
        this.sector(0, dv.getUint32(5, true)).fill(0xff);
      }
      if (dv.getUint32(10, true) > 0) {
        this.erased[1].add(dv.getUint32(14, true));
        this.sector(1, dv.getUint32(14, true)).fill(0xff);
      }
    }
    if (cmd === RACE_CMD.STORAGE_DUAL_ERASE && this.eraseBusyReplies > 0) {
      this.eraseBusyReplies--;
      const out = new Uint8Array(19);
      out[0] = 0x02;
      out.set(payload.slice(1, 9), 2);
      this.emit(buildRaceFrame(cmd, out, RACE_TYPE_INDICATION));
      return;
    }
    if (cmd === RACE_CMD.STORAGE_PARTITION_SHA256 && payload.length >= 10) {
      if (this.sha256Mode === "timeout") return;
      if (this.sha256Mode === "error") {
        this.emit(
          buildRaceFrame(cmd, new Uint8Array([0x01]), RACE_TYPE_RESPONSE),
        );
        return;
      }
      const dv = new DataView(
        payload.buffer,
        payload.byteOffset,
        payload.byteLength,
      );
      const role = payload[1] as 0 | 1;
      const addr = dv.getUint32(2, true);
      const len = dv.getUint32(6, true);
      if (role === 1 && !this.peerConnected) {
        this.emit(
          buildRaceFrame(cmd, new Uint8Array([0x01]), RACE_TYPE_RESPONSE),
        );
        return;
      }
      const activeDigest = this.activePartitionHashes[role].get(
        `${addr >>> 0}:${len >>> 0}`,
      );
      if (activeDigest) {
        // Match real AB1571AM behavior: 1-byte 0x5B status=0 ack, then 43-byte 0x5D indication.
        this.emit(
          buildRaceFrame(cmd, new Uint8Array([0x00]), RACE_TYPE_RESPONSE),
        );
        const out = new Uint8Array(43);
        out[0] = 0;
        out[1] = payload[0];
        out[2] = role;
        out.set(payload.slice(2, 10), 3);
        out.set(fromHex(activeDigest), 11);
        this.emit(buildRaceFrame(cmd, out, RACE_TYPE_INDICATION));
        return;
      }
      const data = new Uint8Array(len);
      for (let o = 0; o < len; o += 4096 - ((addr + o) % 4096)) {
        const at = (addr + o) % 4096;
        const n = Math.min(4096 - at, len - o);
        data.set(this.sector(role, addr + o).subarray(at, at + n), o);
      }
      void crypto.subtle.digest("SHA-256", data).then((d) => {
        const out = new Uint8Array(43);
        out[1] = payload[0];
        out[2] = role;
        out.set(payload.slice(2, 10), 3);
        out.set(new Uint8Array(d), 11);
        this.emit(buildRaceFrame(cmd, out, RACE_TYPE_INDICATION));
      });
      return;
    }
    if (cmd === RACE_CMD.FOTA_TWS_COMMIT) {
      // Ack, then the buds reboot into the new image (link drops).
      this.emit(
        buildRaceFrame(cmd, new Uint8Array([0x00]), RACE_TYPE_RESPONSE),
      );
      setTimeout(() => void this.close(), 50);
      return;
    }
    if (cmd === RACE_CMD.FOTA_TWS_QUERY_PARTITION) {
      // status=0, partitionId=0, storageType=0, agentStart=0x4a0000, agentLen=0x260000,
      // partnerStorage=0, partnerStart=0x4a0000, partnerLen=0x260000
      const out = new Uint8Array(20);
      const dv = new DataView(out.buffer);
      out[0] = 0; // status
      out[1] = 0; // id
      out[2] = 0; // agent storage type (internal flash)
      dv.setUint32(3, 0x004a0000, true);
      dv.setUint32(7, 0x00260000, true);
      out[11] = 0; // partner storage type
      dv.setUint32(12, 0x004a0000, true);
      dv.setUint32(16, 0x00260000, true);
      this.emit(buildRaceFrame(cmd, out, RACE_TYPE_INDICATION));
      return;
    }

    if (
      cmd === RACE_CMD.FOTA_START_TRANSACTION ||
      cmd === RACE_CMD.FOTA_WRITE_STATE
    ) {
      this.emit(
        buildRaceFrame(cmd, new Uint8Array([0x00]), RACE_TYPE_RESPONSE),
      );
      return;
    }

    if (cmd === RACE_CMD.FOTA_TWS_QUERY_STATE) {
      this.emit(
        buildRaceFrame(
          cmd,
          new Uint8Array([0x00, 0x11, 0x03, 0x11, 0x03]),
          RACE_TYPE_INDICATION,
        ),
      );
      return;
    }

    if (
      cmd === RACE_CMD.FOTA_QUERY_TRANSMIT_INTERVAL ||
      cmd === RACE_CMD.FOTA_START ||
      cmd === RACE_CMD.FOTA_TWS_START_TRANSACTION ||
      cmd === RACE_CMD.FOTA_TWS_WRITE_STATE ||
      cmd === RACE_CMD.STORAGE_DUAL_ERASE ||
      cmd === RACE_CMD.FOTA_INTEGRITY_CHECK ||
      cmd === RACE_CMD.FOTA_TWS_COMMIT ||
      cmd === RACE_CMD.FOTA_TWS_CANCEL ||
      cmd === RACE_CMD.FOTA_STOP
    ) {
      this.emit(
        buildRaceFrame(cmd, new Uint8Array([0x00]), RACE_TYPE_INDICATION),
      );
      return;
    }

    if (cmd === RACE_CMD.STORAGE_PAGE_READ && payload.length >= 6) {
      const dv = new DataView(
        payload.buffer,
        payload.byteOffset,
        payload.byteLength,
      );
      const storage = payload[0];
      const addr = dv.getUint32(2, true);
      // 0x0403 reply: status, storage, two metadata bytes, address LE32, page.
      const out = new Uint8Array(8 + 256).fill(0xff);
      const odv = new DataView(out.buffer);
      out[0] = 0; // status OK
      out[1] = storage;
      out[2] = 0;
      out[3] = 0xea;
      odv.setUint32(4, addr, true);
      if (addr === 0x0046f000) {
        out.set(enc.encode("ROFS"), 8);
      }
      this.emit(buildRaceFrame(cmd, out, RACE_TYPE_RESPONSE));
      return;
    }

    if (cmd === RACE_CMD.STORAGE_PAGE_PROGRAM && payload.length >= 2 + 261) {
      this.emit(
        buildRaceFrame(cmd, this.programPages(0, payload), RACE_TYPE_RESPONSE),
      );
      return;
    }
  }

  /**
   * 0x0402 [storage][count]{[crc][addr LE32][256]}… → [status][storage][count]{addr LE32}…
   * Writes only the addressed bud: like real 865.x buds, the agent does NOT forward page
   * writes to the partner — the partner is programmed through 0x0D01 relay frames.
   */
  private programPages(role: 0 | 1, payload: Uint8Array): Uint8Array {
    const count = payload[1] ?? 0;
    const out = new Uint8Array(3 + count * 4);
    out[1] = payload[0];
    out[2] = count;
    let ok = true;
    for (let i = 0; i < count; i++) {
      const o = 2 + i * 261;
      if (payload.length < o + 261) {
        ok = false;
        break;
      }
      if (crc8Airoha(payload.slice(o + 5, o + 261)) !== payload[o]) ok = false;
      out.set(payload.slice(o + 1, o + 5), 3 + i * 4);
      const addr = new DataView(
        payload.buffer,
        payload.byteOffset + o + 1,
        4,
      ).getUint32(0, true);
      if (ok && !this.dropWrites.delete(addr)) {
        // NOR flash: programming can only clear bits.
        const at = addr % 4096;
        const sec = this.sector(role, addr);
        for (let b = 0; b < 256; b++) sec[at + b] &= payload[o + 5 + b];
        if (role === 1) this.relayedWrites++;
      }
    }
    out[0] = ok ? 0 : 1;
    return out;
  }

  async close(): Promise<void> {
    if (!this._connected) return;
    this._connected = false;
    for (const cb of this.discListeners) cb();
  }
}
