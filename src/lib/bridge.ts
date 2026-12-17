import type { ByteTransport } from "./race";

export const LOCAL_BRIDGE_URL = "ws://127.0.0.1:47321";
// Studio releases can ship without a Bridge. Update the asset and digest together.
const BRIDGE_DOWNLOAD = "https://github.com/airpodsreplicas/airreps-studio/releases/download/v1.12.3/airreps-macos-bridge";
const BRIDGE_SHA256 = "f90675be407fa29122bd21a2d54e5145fd433e4bc54c0103f38e5aececabc11c";
export const LOCAL_BRIDGE_INSTALL_CMD =
  `(bridge=$(mktemp -t airreps-macos-bridge.XXXXXXXX) && trap 'rm -f "$bridge"' EXIT && ` +
  `curl -fsSL ${BRIDGE_DOWNLOAD} -o "$bridge" && ` +
  `echo "${BRIDGE_SHA256}  $bridge" | shasum -a 256 -c - && chmod u+x "$bridge" && "$bridge")`;

export type BridgeDeviceMode = "ble" | "rfcomm";
export type BridgeDeviceProtocol = "airoha" | "huilian" | "spp";

export interface BridgeDeviceInfo {
  id: string;
  name: string;
  mode: BridgeDeviceMode;
  protocol: BridgeDeviceProtocol;
  channel: number | null;
  address: string | null;
  detail: string;
  connected: boolean;
  /** Optional Bluetooth Classic SDP PnP Vendor ID (e.g. `0x004C` = Apple). */
  pnpVendorId?: number | null;
  /** Optional Bluetooth Classic SDP PnP Product ID (e.g. `0x2027` = AirPods Pro 3, `0x2024` = Pro 2 USB-C). */
  pnpProductId?: number | null;
}

export interface BridgeProbeResult {
  version: string;
  devices: BridgeDeviceInfo[];
}

export interface WebSocketLike {
  binaryType: string;
  readonly readyState: number;
  onopen: ((ev: Event) => void) | null;
  onmessage: ((ev: MessageEvent) => void) | null;
  onerror: ((ev: Event) => void) | null;
  onclose: ((ev: CloseEvent) => void) | null;
  send(data: string | ArrayBuffer | Uint8Array): void;
  close(code?: number, reason?: string): void;
}

export type WebSocketFactory = (url: string) => WebSocketLike;

const WS_OPEN = 1;

function defaultWsFactory(url: string): WebSocketLike {
  return new WebSocket(url) as unknown as WebSocketLike;
}

export class BridgeUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BridgeUnavailableError";
  }
}

async function normalizeBinaryPayload(raw: unknown): Promise<Uint8Array | null> {
  if (raw instanceof Uint8Array) return raw.slice();
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw).slice();
  if (typeof Blob !== "undefined" && raw instanceof Blob) {
    return new Uint8Array(await raw.arrayBuffer());
  }
  return null;
}

function openSocket(
  url: string,
  timeoutMs: number,
  factory: WebSocketFactory,
): Promise<WebSocketLike> {
  return new Promise<WebSocketLike>((resolve, reject) => {
    let settled = false;
    let ws: WebSocketLike;
    try {
      ws = factory(url);
      ws.binaryType = "arraybuffer";
    } catch (e) {
      reject(
        new BridgeUnavailableError(
          `Could not open local macOS Bridge (${e instanceof Error ? e.message : String(e)}).`,
        ),
      );
      return;
    }

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        ws.close();
      } catch {
        // ignore
      }
      reject(
        new BridgeUnavailableError(
          "AirReps macOS Bridge isn’t running on 127.0.0.1:47321 yet.",
        ),
      );
    }, timeoutMs);

    ws.onopen = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(ws);
    };

    ws.onerror = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        ws.close();
      } catch {
        // ignore
      }
      reject(
        new BridgeUnavailableError(
          "AirReps macOS Bridge isn’t running on 127.0.0.1:47321 yet.",
        ),
      );
    };

    ws.onclose = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(
        new BridgeUnavailableError(
          "AirReps macOS Bridge closed before completing handshake.",
        ),
      );
    };
  });
}

function waitForControlMessage(
  ws: WebSocketLike,
  predicate: (msg: Record<string, unknown>) => boolean,
  timeoutMs: number,
  timeoutMsg: string,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let done = false;
    const prevMsg = ws.onmessage;
    const prevClose = ws.onclose;
    const prevErr = ws.onerror;

    const cleanup = () => {
      clearTimeout(timer);
      ws.onmessage = prevMsg;
      ws.onclose = prevClose;
      ws.onerror = prevErr;
    };

    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      cleanup();
      reject(new Error(timeoutMsg));
    }, timeoutMs);

    ws.onmessage = (ev: MessageEvent) => {
      if (typeof ev.data !== "string") return;
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(ev.data) as Record<string, unknown>;
      } catch {
        return;
      }
      if (parsed.type === "error") {
        done = true;
        cleanup();
        reject(new Error(String(parsed.message ?? "macOS Bridge returned an error.")));
        return;
      }
      if (predicate(parsed)) {
        done = true;
        cleanup();
        resolve(parsed);
      }
    };

    ws.onclose = () => {
      if (done) return;
      done = true;
      cleanup();
      reject(new Error("macOS Bridge connection closed unexpectedly."));
    };

    ws.onerror = () => {
      if (done) return;
      done = true;
      cleanup();
      reject(new Error("macOS Bridge socket error."));
    };
  });
}

export interface BridgeConnectOptions {
  url?: string;
  deviceId?: string;
  connectTimeoutMs?: number;
  openTimeoutMs?: number;
  wsFactory?: WebSocketFactory;
}

/**
 * Probe the local macOS companion bridge (`ws://127.0.0.1:47321`) and list
 * connected Bluetooth earbuds exposed via CoreBluetooth BLE GATT or raw-SDP
 * IOBluetooth RFCOMM.
 */
export async function probeLocalBridge(
  opts: Omit<BridgeConnectOptions, "deviceId"> = {},
): Promise<BridgeProbeResult> {
  const url = opts.url ?? LOCAL_BRIDGE_URL;
  const factory = opts.wsFactory ?? defaultWsFactory;
  const ws = await openSocket(url, opts.connectTimeoutMs ?? 2000, factory);
  try {
    const replyPromise = waitForControlMessage(
      ws,
      (m) => m.type === "devices",
      opts.openTimeoutMs ?? 5000,
      "Timed out waiting for device list from macOS Bridge.",
    );
    ws.send(JSON.stringify({ type: "list" }));
    const reply = await replyPromise;
    const devices = Array.isArray(reply.devices)
      ? (reply.devices as BridgeDeviceInfo[])
      : [];
    return {
      version: String(reply.version ?? "unknown"),
      devices,
    };
  } finally {
    try {
      ws.close();
    } catch {
      // ignore
    }
  }
}

/**
 * ByteTransport backed by the optional local AirReps macOS Companion Bridge
 * (`ws://127.0.0.1:47321`). Keeps all RACE / StarFun / BullSuper protocol logic
 * inside Studio while bypassing macOS IOBluetooth SDP bugs (#6) and Chrome's
 * Web Bluetooth connect() stall on already-connected AB1562AE buds (#1).
 */
export class LocalBridgeTransport implements ByteTransport {
  readonly kind = "bridge" as const;
  readonly name: string;
  readonly protocol: BridgeDeviceProtocol;
  readonly mode: BridgeDeviceMode;
  readonly channel: number | null;
  readonly deviceId: string;
  readonly pnpVendorId: number | null;
  readonly pnpProductId: number | null;

  private ws: WebSocketLike;
  private dataListeners = new Set<(chunk: Uint8Array) => void>();
  private discListeners = new Set<() => void>();
  private _connected = true;
  private closing = false;

  private constructor(
    ws: WebSocketLike,
    meta: {
      id: string;
      name: string;
      mode: BridgeDeviceMode;
      protocol: BridgeDeviceProtocol;
      channel: number | null;
      pnpVendorId: number | null;
      pnpProductId: number | null;
    },
  ) {
    this.ws = ws;
    this.deviceId = meta.id;
    this.name = meta.name;
    this.mode = meta.mode;
    this.protocol = meta.protocol;
    this.channel = meta.channel;
    this.pnpVendorId = meta.pnpVendorId;
    this.pnpProductId = meta.pnpProductId;

    this.ws.onmessage = (ev: MessageEvent) => {
      if (typeof ev.data === "string") {
        try {
          const msg = JSON.parse(ev.data) as Record<string, unknown>;
          if (msg.type === "closed") {
            this.handleDisconnect();
          }
        } catch {
          // ignore malformed control messages
        }
        return;
      }
      void normalizeBinaryPayload(ev.data).then((bytes) => {
        if (!bytes || bytes.length === 0 || !this._connected) return;
        for (const cb of this.dataListeners) cb(bytes);
      });
    };

    this.ws.onclose = () => {
      if (!this.closing) this.handleDisconnect();
    };
    this.ws.onerror = () => {
      if (!this.closing) this.handleDisconnect();
    };
  }

  get connected(): boolean {
    return this._connected && this.ws.readyState === WS_OPEN;
  }

  static async connect(
    opts: BridgeConnectOptions = {},
  ): Promise<LocalBridgeTransport> {
    const url = opts.url ?? LOCAL_BRIDGE_URL;
    const factory = opts.wsFactory ?? defaultWsFactory;
    const ws = await openSocket(url, opts.connectTimeoutMs ?? 2000, factory);

    try {
      let targetDevice: BridgeDeviceInfo | null = null;
      let targetId = opts.deviceId;

      if (!targetId) {
        const listPromise = waitForControlMessage(
          ws,
          (m) => m.type === "devices",
          opts.openTimeoutMs ?? 5000,
          "Timed out waiting for Bluetooth device list from macOS Bridge.",
        );
        ws.send(JSON.stringify({ type: "list" }));
        const listReply = await listPromise;
        const devices = Array.isArray(listReply.devices)
          ? (listReply.devices as BridgeDeviceInfo[])
          : [];
        if (devices.length === 0) {
          throw new Error(
            "macOS Bridge is running, but no connected AirPods replicas were found. " +
              "Connect your earbuds in macOS Bluetooth Settings with both buds out of the case, close FlyCC / StarFun / BullSuper on your phone, then retry.",
          );
        }
        targetDevice = devices[0];
        targetId = targetDevice.id;
      }

      const openPromise = waitForControlMessage(
        ws,
        (m) => m.type === "opened" || m.type === "closed",
        // CoreBluetooth has a 12 s native timeout. Leave time for its
        // stage-specific error to arrive before giving up on the socket.
        opts.openTimeoutMs ?? 15_000,
        "Timed out opening earbuds through macOS Bridge.",
      );
      ws.send(JSON.stringify({ type: "open", id: targetId }));
      const opened = await openPromise;
      if (opened.type === "closed") {
        throw new Error(String(opened.reason || "Bluetooth connection closed during setup."));
      }
      if (opened.id !== targetId) {
        throw new Error("macOS Bridge opened a different Bluetooth endpoint. Reconnect and try again.");
      }
      // On affected Huilian Macs the OS can report Handsfree (1) instead
      // of the selected SL_SPP channel (3). Stop before sending a handshake.
      const rfcomm = /^rfcomm:.+:(\d+):[^:]+$/.exec(targetId);
      if (rfcomm && (opened.mode !== "rfcomm" || opened.channel !== Number(rfcomm[1]))) {
        throw new Error("macOS Bridge opened a different RFCOMM channel than the one selected.");
      }

      const mode =
        opened.mode === "ble" || opened.mode === "rfcomm"
          ? opened.mode
          : (targetDevice?.mode ?? "rfcomm");
      const protocol: BridgeDeviceProtocol =
        opened.protocol === "airoha" ||
        opened.protocol === "huilian" ||
        opened.protocol === "spp"
          ? opened.protocol
          : (targetDevice?.protocol ?? "spp");
      const channel =
        typeof opened.channel === "number"
          ? opened.channel
          : (targetDevice?.channel ?? null);
      const baseName =
        typeof opened.name === "string" && opened.name.trim()
          ? opened.name.trim()
          : (targetDevice?.name ?? "AirPods Replica");
      const label =
        mode === "ble"
          ? `${baseName} · macOS Bridge BLE (${protocol === "huilian" ? "StarFun" : "Airoha RACE"})`
          : `${baseName} · macOS Bridge RFCOMM ch ${channel ?? "?"}`;

      const pnpVendorId =
        typeof opened.pnpVendorId === "number"
          ? opened.pnpVendorId
          : (targetDevice?.pnpVendorId ?? null);
      const pnpProductId =
        typeof opened.pnpProductId === "number"
          ? opened.pnpProductId
          : (targetDevice?.pnpProductId ?? null);

      return new LocalBridgeTransport(ws, {
        id: targetId,
        name: label,
        mode,
        protocol,
        channel,
        pnpVendorId,
        pnpProductId,
      });
    } catch (e) {
      try {
        ws.close();
      } catch {
        // ignore
      }
      throw e;
    }
  }

  onData(cb: (chunk: Uint8Array) => void): () => void {
    this.dataListeners.add(cb);
    return () => this.dataListeners.delete(cb);
  }

  onDisconnect(cb: () => void): () => void {
    this.discListeners.add(cb);
    return () => this.discListeners.delete(cb);
  }

  async write(data: Uint8Array): Promise<void> {
    if (!this.connected) {
      throw new Error("macOS Bridge connection is closed.");
    }
    this.ws.send(data);
  }

  async close(): Promise<void> {
    if (this.closing) return;
    this.closing = true;
    try {
      if (this.ws.readyState === WS_OPEN) {
        this.ws.send(JSON.stringify({ type: "close" }));
      }
    } catch {
      // ignore
    }
    try {
      this.ws.close();
    } catch {
      // ignore
    }
    this.handleDisconnect();
  }

  private handleDisconnect(): void {
    if (!this._connected) return;
    this._connected = false;
    for (const cb of this.discListeners) cb();
  }
}
