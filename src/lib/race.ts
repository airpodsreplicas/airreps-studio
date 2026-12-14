/**
 * Airoha RACE (Remote Airoha Control Entity) binary protocol codec & client.
 *
 * Frame layout (little-endian):
 *   [0]      0x05              RACE head
 *   [1]      0x5A | 0x5B | 0x5D  Request | Response | Indication
 *   [2..3]   uint16 LE         length = 2 + payload.length
 *   [4..5]   uint16 LE         command ID
 *   [6..]    bytes             payload
 */

export const RACE_HEAD = 0x05;
/**
 * Start byte FlyCC uses for every frame once a FOTA session has started (0x05 | 0x10,
 * `RacePacket.getRawFotaMode`). The firmware routes these through its FOTA path; with plain
 * 0x05 frames the agent stops accepting page writes after ~1,100 pages (count 0 replies).
 */
export const RACE_HEAD_FOTA = 0x15;
export const RACE_TYPE_REQUEST = 0x5a;
export const RACE_TYPE_RESPONSE = 0x5b;
export const RACE_TYPE_INDICATION = 0x5d;

export const RACE_CMD = {
  GET_SDK_VERSION: 0x0301,
  STORAGE_PAGE_PROGRAM: 0x0402,
  STORAGE_PAGE_READ: 0x0403,
  STORAGE_PARTITION_ERASE: 0x0404,
  STORAGE_LOCK_UNLOCK: 0x0430,
  STORAGE_PARTITION_SHA256: 0x0431,
  STORAGE_DUAL_ERASE: 0x0432,
  STORAGE_ERASE_STATUS: 0x0433,
  FLASH_SET_PROTECT_BIT: 0x0702,
  HOSTAUDIO_MMI_SET_ENUM: 0x0900,
  HOSTAUDIO_MMI_GET_ENUM: 0x0901,
  HOSTAUDIO_PEQ_SAVE_STATUS: 0x09fd,
  NVKEY_READ: 0x0a00,
  NVKEY_WRITE: 0x0a01,
  NVKEY_RECLAIM: 0x0a03,
  GET_BATTERY: 0x0c02,
  GET_AUDIO_CHANNEL: 0x0cd4,
  TWS_GET_BATTERY: 0x0cd6,
  RELAY_GET_AVA_DST: 0x0d00,
  RELAY_PASS_TO_DST: 0x0d01,
  DSP_REALTIME_PEQ: 0x0e03,
  DSP_REALTIME_ANC: 0x0e06,
  DSP_REALTIME_LEAKAGE: 0x0e13,
  DSP_REALTIME_LEAKAGE_STATUS: 0x0e14,
  DSP_REALTIME_ENV_DETECT: 0x0e15,
  DSP_REALTIME_ENV_DETECT_1562: 0x0e18,
  FOTA_PARTITION_INFO: 0x1c00,
  FOTA_INTEGRITY_CHECK: 0x1c01,
  FOTA_COMMIT: 0x1c02,
  FOTA_STOP: 0x1c03,
  FOTA_DETACH_RESET: 0x1c05,
  FOTA_WRITE_STATE: 0x1c06,
  FOTA_GET_VERSION: 0x1c07,
  FOTA_START: 0x1c08,
  FOTA_GET_AE_INFO: 0x1c09,
  FOTA_START_TRANSACTION: 0x1c0a,
  FOTA_TWS_START_TRANSACTION: 0x1c10,
  FOTA_TWS_COMMIT: 0x1c11,
  FOTA_TWS_QUERY_STATE: 0x1c12,
  FOTA_TWS_WRITE_STATE: 0x1c13,
  FOTA_TWS_QUERY_PARTITION: 0x1c14,
  FOTA_QUERY_TRANSMIT_INTERVAL: 0x1c1c,
  FOTA_TWS_CANCEL: 0x1c15,
  GET_BUILD_INFO: 0x1e08,
  YFY_VENDOR: 0x2100,
} as const;

export const AWS_PEER_TYPE = 5;

export interface RaceFrame {
  type: number;
  cmd: number;
  payload: Uint8Array;
  raw: Uint8Array;
}

export interface PeerDestination {
  type: number;
  id: number;
}

export interface ByteTransport {
  readonly kind: "webserial" | "webbluetooth" | "bridge" | "demo";
  readonly name: string;
  readonly connected: boolean;
  onData(cb: (chunk: Uint8Array) => void): () => void;
  onDisconnect(cb: () => void): () => void;
  write(data: Uint8Array): Promise<void>;
  close(): Promise<void>;
}

export interface PacketLogEntry {
  ts: number;
  dir: "tx" | "rx";
  cmd: number;
  type: number;
  hex: string;
}

export function buildRaceFrame(
  cmd: number,
  payload: Uint8Array = new Uint8Array(0),
  type: number = RACE_TYPE_REQUEST,
): Uint8Array {
  const length = 2 + payload.length;
  const out = new Uint8Array(6 + payload.length);
  out[0] = RACE_HEAD;
  out[1] = type & 0xff;
  out[2] = length & 0xff;
  out[3] = (length >> 8) & 0xff;
  out[4] = cmd & 0xff;
  out[5] = (cmd >> 8) & 0xff;
  out.set(payload, 6);
  return out;
}

export function toHex(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) {
    s += bytes[i].toString(16).padStart(2, "0");
  }
  return s;
}

export function fromHex(hex: string): Uint8Array {
  const clean = hex.replace(/\s+/g, "");
  if (clean.length % 2 !== 0) {
    throw new Error("Invalid hex length");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/**
 * Stateful streaming RACE frame extractor.
 * Tolerates fragmented RFCOMM reads, interleaved junk, and false syncs.
 */
export class RaceStreamParser {
  private buf: number[] = [];

  feed(chunk: Uint8Array): RaceFrame[] {
    for (let i = 0; i < chunk.length; i++) {
      this.buf.push(chunk[i]);
    }
    const frames: RaceFrame[] = [];

    while (this.buf.length >= 6) {
      if (
        (this.buf[0] !== RACE_HEAD && this.buf[0] !== RACE_HEAD_FOTA) ||
        (this.buf[1] !== RACE_TYPE_REQUEST &&
          this.buf[1] !== RACE_TYPE_RESPONSE &&
          this.buf[1] !== RACE_TYPE_INDICATION)
      ) {
        this.buf.shift();
        continue;
      }

      const length = this.buf[2] | (this.buf[3] << 8);
      if (length < 2 || length > 4096) {
        this.buf.shift();
        continue;
      }

      const total = 4 + length;
      if (this.buf.length < total) {
        break; // wait for remaining bytes
      }

      const raw = new Uint8Array(this.buf.splice(0, total));
      const cmd = raw[4] | (raw[5] << 8);
      frames.push({
        type: raw[1],
        cmd,
        payload: raw.slice(6),
        raw,
      });
    }

    // Prevent unbounded growth on noisy links.
    if (this.buf.length > 8192) {
      this.buf.splice(0, this.buf.length - 4096);
    }
    return frames;
  }

  reset(): void {
    this.buf = [];
  }
}

export function buildReadNvkeyFrame(nvkey: number, maxLen = 1000): Uint8Array {
  const payload = new Uint8Array([
    nvkey & 0xff,
    (nvkey >> 8) & 0xff,
    maxLen & 0xff,
    (maxLen >> 8) & 0xff,
  ]);
  return buildRaceFrame(RACE_CMD.NVKEY_READ, payload);
}

export function buildWriteNvkeyFrame(
  nvkey: number,
  value: Uint8Array,
): Uint8Array {
  const payload = new Uint8Array(2 + value.length);
  payload[0] = nvkey & 0xff;
  payload[1] = (nvkey >> 8) & 0xff;
  payload.set(value, 2);
  return buildRaceFrame(RACE_CMD.NVKEY_WRITE, payload);
}

export function buildRelayFrame(
  inner: Uint8Array,
  peer: PeerDestination,
): Uint8Array {
  const payload = new Uint8Array(2 + inner.length);
  payload[0] = peer.type & 0xff;
  payload[1] = peer.id & 0xff;
  payload.set(inner, 2);
  return buildRaceFrame(RACE_CMD.RELAY_PASS_TO_DST, payload);
}

export function parseNvkeyPayload(payload: Uint8Array): Uint8Array | null {
  if (payload.length < 2) return null;
  const len = payload[0] | (payload[1] << 8);
  if (payload.length < 2 + len) return null;
  return payload.slice(2, 2 + len);
}

export function parsePeerFromDestinations(
  payload: Uint8Array,
): PeerDestination | null {
  for (let i = 0; i + 1 < payload.length; i += 2) {
    if (payload[i] === AWS_PEER_TYPE) {
      return { type: payload[i], id: payload[i + 1] };
    }
  }
  return null;
}

function decodePrintableAscii(bytes: Uint8Array): string | null {
  let end = bytes.length;
  while (end > 0 && (bytes[end - 1] === 0 || bytes[end - 1] === 0xff)) end--;
  if (end === 0) return null;
  let out = "";
  for (let i = 0; i < end; i++) {
    const b = bytes[i];
    if (b >= 32 && b < 127) out += String.fromCharCode(b);
  }
  return out.trim() || null;
}

/**
 * Parse `RACE_FOTA_GET_VERSION` (0x1C07) indication payload (`FotaStage_00_GetVersion.java`):
 *   payload[0] = status (0x00 = OK)
 *   payload[1] = recipientCount (1)
 *   payload[2] = recipient (0xFF = Agent)
 *   payload[3] = asciiLength
 *   payload[4..4+asciiLength] = ASCII firmware version (e.g. `31.6.505.109`)
 */
export function parseFotaVersion1562Payload(payload: Uint8Array): string | null {
  if (payload.length < 5 || payload[0] !== 0) return null;
  if (payload[1] === 1) {
    const len = payload[3];
    if (len > 0 && 4 + len <= payload.length) {
      return decodePrintableAscii(payload.subarray(4, 4 + len));
    }
  }
  return null;
}

export interface FotaAeInfo1562 {
  companyName: string | null;
  moduleName: string | null;
}

/**
 * Parse `RACE_FOTA_GET_AE_INFO` (0x1C09) indication payload (`FotaStage_00_GetFwInfo.java` +
 * `Airoha1562FotaMgr.setAgentFwInfo`):
 *   payload[0] = status (0x00 = OK)
 *   payload[1] = recipientCount
 *   payload[2] = recipient
 *   payload[3] = infoLength
 *   info = payload[4..4+infoLength]:
 *     if info.length > 20:
 *       info[9..29]  = companyName (e.g. `S505_cc ultra`)
 *       info[29..49] = moduleName  (e.g. `AB1562AE_ENC+_L`)
 *     else:
 *       info[0..]    = moduleName
 */
export function parseFotaAeInfo1562Payload(
  payload: Uint8Array,
): FotaAeInfo1562 | null {
  if (payload.length < 5 || payload[0] !== 0) return null;
  const len = payload[3];
  if (len === 0 || 4 + len > payload.length) return null;
  const info = payload.subarray(4, 4 + len);
  if (info.length > 20) {
    const companyName =
      info.length >= 29
        ? decodePrintableAscii(info.subarray(9, 29))
        : decodePrintableAscii(info.subarray(9));
    const moduleName =
      info.length > 29
        ? decodePrintableAscii(
            info.subarray(29, Math.min(49, info.length)),
          )
        : null;
    if (!companyName && !moduleName) return null;
    return { companyName, moduleName };
  }
  const moduleName = decodePrintableAscii(info);
  return moduleName ? { companyName: null, moduleName } : null;
}

export function parseNullStrings(
  payload: Uint8Array,
  stripLeadingLen = false,
): string[] {
  let slice = payload;
  if (stripLeadingLen && slice.length >= 2) {
    const prefix = slice[0];
    const rest = slice.slice(1);
    let trimmed = rest.length;
    while (trimmed > 0 && rest[trimmed - 1] === 0) trimmed--;
    if (
      prefix === rest.length ||
      prefix === trimmed ||
      prefix === trimmed + 1
    ) {
      slice = rest;
    }
  }
  const out: string[] = [];
  let start = 0;
  for (let i = 0; i <= slice.length; i++) {
    if (i === slice.length || slice[i] === 0) {
      if (i > start) {
        let s = "";
        for (let j = start; j < i; j++) s += String.fromCharCode(slice[j]);
        const clean = s.trim();
        if (clean) out.push(clean);
      }
      start = i + 1;
    }
  }
  return out;
}

type Waiter = {
  match: (frame: RaceFrame) => boolean;
  resolve: (frame: RaceFrame) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

export class RaceTimeoutError extends Error {}

export class RaceClient {
  private readonly parser = new RaceStreamParser();
  private readonly waiters: Waiter[] = [];
  private readonly frameListeners = new Set<(frame: RaceFrame) => void>();
  private readonly logListeners = new Set<(entry: PacketLogEntry) => void>();
  // NVKEY replies omit the key. After a timeout, another request with the
  // same reply format cannot distinguish a late response from its own.
  // Treat writes on both buds as one channel. Do not start a local edit
  // when its partner write would already be blocked.
  private relayTimedOut = false;
  private readonly timedOutNvkeys = new Set<string>();
  private reqChain: Promise<unknown> = Promise.resolve();
  private unsubData: (() => void) | null = null;
  private unsubDisc: (() => void) | null = null;

  constructor(public readonly transport: ByteTransport) {
    this.unsubData = transport.onData((chunk) => {
      const frames = this.parser.feed(chunk);
      for (const frame of frames) {
        this.emitLog("rx", frame.cmd, frame.type, frame.raw);
        for (const cb of this.frameListeners) cb(frame);
        for (let i = 0; i < this.waiters.length; i++) {
          const w = this.waiters[i];
          if (w.match(frame)) {
            this.waiters.splice(i, 1);
            clearTimeout(w.timer);
            w.resolve(frame);
            break;
          }
        }
      }
    });
    this.unsubDisc = transport.onDisconnect(() => {
      this.failAllWaiters(new Error("Bluetooth link disconnected"));
    });
  }

  onFrame(cb: (frame: RaceFrame) => void): () => void {
    this.frameListeners.add(cb);
    return () => this.frameListeners.delete(cb);
  }

  onLog(cb: (entry: PacketLogEntry) => void): () => void {
    this.logListeners.add(cb);
    return () => this.logListeners.delete(cb);
  }

  private emitLog(
    dir: "tx" | "rx",
    cmd: number,
    type: number,
    raw: Uint8Array,
  ): void {
    const entry: PacketLogEntry = {
      ts: Date.now(),
      dir,
      cmd,
      type,
      hex: toHex(raw),
    };
    for (const cb of this.logListeners) cb(entry);
  }

  private failAllWaiters(err: Error): void {
    while (this.waiters.length > 0) {
      const w = this.waiters.pop()!;
      clearTimeout(w.timer);
      w.reject(err);
    }
  }

  async sendRaw(frame: Uint8Array): Promise<void> {
    const cmd = frame.length >= 6 ? frame[4] | (frame[5] << 8) : 0;
    const type = frame.length >= 2 ? frame[1] : 0;
    this.emitLog("tx", cmd, type, frame);
    await this.transport.write(frame);
  }

  waitFor(
    match: (frame: RaceFrame) => boolean,
    timeoutMs = 2000,
  ): Promise<RaceFrame> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.findIndex((w) => w.resolve === resolve);
        if (idx >= 0) this.waiters.splice(idx, 1);
        reject(new RaceTimeoutError(`RACE response timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this.waiters.push({ match, resolve, reject, timer });
    });
  }

  request(
    frame: Uint8Array,
    match: (frame: RaceFrame) => boolean,
    timeoutMs = 2000,
    nvkeyChannel?: string,
  ): Promise<RaceFrame> {
    const run = async (): Promise<RaceFrame> => {
      const isRelay = (frame[4] | (frame[5] << 8)) === RACE_CMD.RELAY_PASS_TO_DST;
      // Prepared follow-up writes can finish after a read timeout. A write
      // timeout always blocks both buds, including edits already in progress.
      const channel = nvkeyChannel === "continue-write" ? "write" : nvkeyChannel;
      if (nvkeyChannel === "write" && this.timedOutNvkeys.size > 0) {
        throw new Error("Reconnect the earbuds before writing settings after an NVKEY timeout.");
      }
      if (channel && this.timedOutNvkeys.has(channel)) {
        throw new Error("Reconnect the earbuds before retrying after an NVKEY timeout.");
      }
      const pending = this.waitFor(match, timeoutMs);
      await this.sendRaw(frame);
      try {
        return await pending;
      } catch (error) {
        if (error instanceof RaceTimeoutError) {
          if (channel) this.timedOutNvkeys.add(channel);
          if (isRelay) this.relayTimedOut = true;
        }
        throw error;
      }
    };
    const next = this.reqChain.then(run, run);
    this.reqChain = next.catch(() => {});
    return next;
  }

  get localReadTimedOut(): boolean {
    return this.timedOutNvkeys.has("local-read");
  }

  async readNvkey(nvkey: number, timeoutMs = 1500): Promise<Uint8Array | null> {
    const resp = await this.request(
      buildReadNvkeyFrame(nvkey),
      (f) => f.cmd === RACE_CMD.NVKEY_READ && f.type === RACE_TYPE_RESPONSE,
      timeoutMs,
      "local-read",
    );
    return parseNvkeyPayload(resp.payload);
  }

  async writeNvkey(
    nvkey: number,
    value: Uint8Array,
    timeoutMs = 1800,
    continuation = false,
  ): Promise<boolean> {
    const resp = await this.request(
      buildWriteNvkeyFrame(nvkey, value),
      (f) => f.cmd === RACE_CMD.NVKEY_WRITE && f.type === RACE_TYPE_RESPONSE,
      timeoutMs,
      continuation ? "continue-write" : "write",
    );
    return resp.payload.length > 0 && resp.payload[0] === 0;
  }

  async getPeerDestination(timeoutMs = 1200): Promise<PeerDestination | null> {
    try {
      const resp = await this.request(
        buildRaceFrame(RACE_CMD.RELAY_GET_AVA_DST),
        (f) => f.cmd === RACE_CMD.RELAY_GET_AVA_DST,
        timeoutMs,
      );
      return parsePeerFromDestinations(resp.payload);
    } catch {
      return null;
    }
  }

  async readPeerNvkey(nvkey: number, peer: PeerDestination): Promise<Uint8Array | null> {
    const reply = await this.relayFrame(buildReadNvkeyFrame(nvkey), peer, RACE_CMD.NVKEY_READ);
    if (!reply) throw new Error("Missing partner read response.");
    return parseNvkeyPayload(reply.payload.slice(8));
  }

  async relayFrame(
    inner: Uint8Array,
    peer: PeerDestination,
    expectedInnerCmd?: number,
    timeoutMs = 2500,
  ): Promise<RaceFrame | null> {
    const wrapped = buildRelayFrame(inner, peer);
    if (expectedInnerCmd === undefined) {
      await this.sendRaw(wrapped);
      return null;
    }
    const resp = await this.request(
      wrapped,
      (f) => {
        if (f.cmd !== RACE_CMD.RELAY_PASS_TO_DST) return false;
        const p = f.payload;
        if (f.type === RACE_TYPE_RESPONSE) {
          // Outer errors have no command or peer ID and may belong to a timed-out relay.
          return !this.relayTimedOut && p.length === 1 && p[0] !== 0;
        }
        return f.type === RACE_TYPE_INDICATION && p.length >= 8 &&
          p[0] === peer.type && p[1] === peer.id &&
          p[2] === RACE_HEAD && p[3] === RACE_TYPE_RESPONSE &&
          (p[4] | (p[5] << 8)) === p.length - 6 &&
          (p[6] | (p[7] << 8)) === expectedInnerCmd;
      },
      timeoutMs,
      expectedInnerCmd === RACE_CMD.NVKEY_WRITE
        ? "continue-write"
        : expectedInnerCmd === RACE_CMD.NVKEY_READ ? `read-${peer.type}-${peer.id}` : undefined,
    );
    if (resp.type === RACE_TYPE_RESPONSE) throw new Error("Partner relay rejected.");
    if (expectedInnerCmd === RACE_CMD.NVKEY_WRITE && resp.payload[8] !== 0) {
      throw new Error("Partner rejected the setting.");
    }
    return resp;
  }

  async getBuildInfo(): Promise<string[]> {
    try {
      const resp = await this.request(
        buildRaceFrame(RACE_CMD.GET_BUILD_INFO),
        (f) => f.cmd === RACE_CMD.GET_BUILD_INFO,
        1500,
      );
      return parseNullStrings(resp.payload, false);
    } catch {
      return [];
    }
  }

  async getSdkVersion(): Promise<string | null> {
    try {
      const resp = await this.request(
        buildRaceFrame(RACE_CMD.GET_SDK_VERSION),
        (f) => f.cmd === RACE_CMD.GET_SDK_VERSION,
        1500,
      );
      return parseNullStrings(resp.payload, true)[0] ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Read the AB1562 FOTA firmware version via `RACE_FOTA_GET_VERSION` (`0x1C07`, payload `[0x01, 0xFF]`).
   * Used on AB1562AE / AB1562E / AB1563E units where NVKEY `0xFC06` is not populated.
   */
  async getFotaVersion1562(timeoutMs = 1500): Promise<string | null> {
    try {
      const resp = await this.request(
        buildRaceFrame(RACE_CMD.FOTA_GET_VERSION, new Uint8Array([0x01, 0xff])),
        (f) =>
          f.cmd === RACE_CMD.FOTA_GET_VERSION &&
          f.type === RACE_TYPE_INDICATION,
        timeoutMs,
      );
      return parseFotaVersion1562Payload(resp.payload);
    } catch {
      return null;
    }
  }

  /**
   * Read the AB1562 AE company & module identifiers via `RACE_FOTA_GET_AE_INFO` (`0x1C09`, payload `[0x01, 0xFF]`).
   * Returns strings like `companyName: "S505_cc ultra"`, `moduleName: "AB1562AE_ENC+_L"` needed
   * for exact multi-branch FlyCC OTA manifest matching (S505 / H20).
   */
  async getFotaAeInfo1562(timeoutMs = 1500): Promise<FotaAeInfo1562 | null> {
    try {
      const resp = await this.request(
        buildRaceFrame(RACE_CMD.FOTA_GET_AE_INFO, new Uint8Array([0x01, 0xff])),
        (f) =>
          f.cmd === RACE_CMD.FOTA_GET_AE_INFO &&
          f.type === RACE_TYPE_INDICATION,
        timeoutMs,
      );
      return parseFotaAeInfo1562Payload(resp.payload);
    } catch {
      return null;
    }
  }

  /**
   * Read the Airoha silicon chip name (e.g. `AB1562AE`, `AB1568`, `AB1571AM`) from NVKEY `0x1002`
   * (`CommonStageReadChipName.java` in Airoha SDK / BullSuper), falling back to `GET_BUILD_INFO`.
   */
  async readChipName(timeoutMs = 1500): Promise<string | null> {
    try {
      const raw = await this.readNvkey(0x1002, timeoutMs);
      if (raw && raw.length > 0) {
        const s = parseNullStrings(raw, false)[0];
        if (s) return s;
      }
    } catch {
      // Fallback below
    }
    const build = await this.getBuildInfo();
    const match = build.find((s) => /\b(AB15\w+|MT\d+\w*)\b/i.test(s));
    return match ?? null;
  }

  /**
   * Determine whether the currently connected Agent earbud is the Left or Right bud.
   * Tries `0x0CD4` (`FotaStage_20_CheckAgentChannel`: `payload[1] === 1` -> right, `0` -> left),
   * then falls back to NVKEY `0xF2B5` (`FotaStage_00_GetAudioChannel` on AB1562: byte 1 == 2 -> right, 1 -> left).
   */
  async getAudioChannel(timeoutMs = 1500): Promise<"left" | "right" | null> {
    try {
      const resp = await this.request(
        buildRaceFrame(RACE_CMD.GET_AUDIO_CHANNEL),
        (f) =>
          f.cmd === RACE_CMD.GET_AUDIO_CHANNEL &&
          f.type !== RACE_TYPE_REQUEST,
        timeoutMs,
      );
      if (resp.payload.length >= 2 && resp.payload[0] === 0) {
        if (resp.payload[1] === 1) return "right";
        if (resp.payload[1] === 0) return "left";
      }
    } catch {
      // Try AB1562 NVKEY 0xF2B5 below
    }
    try {
      const nv = await this.readNvkey(0xf2b5, timeoutMs);
      if (nv && nv.length >= 2) {
        // AB1562FotaControl: packet[9] (nvkey byte[1]) == 2 -> Right, 1 -> Left
        if (nv[1] === 2) return "right";
        if (nv[1] === 1) return "left";
      }
    } catch {
      // Unknown
    }
    return null;
  }

  /**
   * Send any RACE frame to the AWS Partner bud via `0x0D01` relay and unwrap the inner reply frame
   * (supports both `0x5B` response and `0x5D` indication inner replies used by AB1562 FOTA).
   */
  async relayRaceFrame(
    inner: Uint8Array,
    peer: PeerDestination,
    expectedInnerCmd: number,
    expectedInnerType?: number,
    timeoutMs = 5000,
    matchInner?: (innerFrame: RaceFrame) => boolean,
  ): Promise<RaceFrame> {
    const wrapped = buildRelayFrame(inner, peer);
    const resp = await this.request(
      wrapped,
      (f) => {
        if (f.cmd !== RACE_CMD.RELAY_PASS_TO_DST) return false;
        const p = f.payload;
        if (f.type === RACE_TYPE_RESPONSE) {
          // Outer errors have no command or peer ID and may belong to a timed-out relay.
          return !this.relayTimedOut && p.length === 1 && p[0] !== 0;
        }
        if (f.type !== RACE_TYPE_INDICATION || p.length < 8) return false;
        if (p[0] !== peer.type || p[1] !== peer.id) return false;
        if (p[2] !== RACE_HEAD && p[2] !== RACE_HEAD_FOTA) return false;
        const innerType = p[3];
        if (expectedInnerType !== undefined && innerType !== expectedInnerType) {
          return false;
        }
        if (expectedInnerType === undefined && innerType === RACE_TYPE_REQUEST) {
          return false;
        }
        const innerLen = p[4] | (p[5] << 8);
        if (innerLen < 2 || p.length < 6 + innerLen) return false;
        const innerCmd = p[6] | (p[7] << 8);
        if (innerCmd !== expectedInnerCmd) return false;
        if (matchInner) {
          const innerRaw = p.slice(2, 6 + innerLen);
          const candidate: RaceFrame = {
            type: innerType,
            cmd: innerCmd,
            payload: innerRaw.slice(6),
            raw: innerRaw,
          };
          return matchInner(candidate);
        }
        return true;
      },
      timeoutMs,
    );
    if (resp.type === RACE_TYPE_RESPONSE) {
      throw new Error(
        `Partner relay rejected (status 0x${(resp.payload[0] ?? 0xff).toString(16)}).`,
      );
    }
    const innerLen = resp.payload[4] | (resp.payload[5] << 8);
    const innerRaw = resp.payload.slice(2, 6 + innerLen);
    return {
      type: innerRaw[1],
      cmd: innerRaw[4] | (innerRaw[5] << 8),
      payload: innerRaw.slice(6),
      raw: innerRaw,
    };
  }

  async close(): Promise<void> {
    this.failAllWaiters(new Error("Client closed"));
    this.unsubData?.();
    this.unsubDisc?.();
    await this.transport.close();
  }
}
