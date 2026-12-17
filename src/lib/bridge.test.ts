import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  BridgeUnavailableError,
  LOCAL_BRIDGE_INSTALL_CMD,
  LocalBridgeTransport,
  probeLocalBridge,
  type WebSocketLike,
} from "./bridge";

class FakeWebSocket implements WebSocketLike {
  binaryType = "arraybuffer";
  readyState = 0;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  sent: Array<string | Uint8Array> = [];
  closed = false;

  constructor(private readonly handler: (ws: FakeWebSocket, data: string | Uint8Array) => void) {}

  triggerOpen(): void {
    this.readyState = 1;
    this.onopen?.(new Event("open"));
  }

  triggerError(): void {
    this.readyState = 3;
    this.onerror?.(new Event("error"));
  }

  emitJSON(obj: Record<string, unknown>): void {
    this.onmessage?.({ data: JSON.stringify(obj) } as MessageEvent);
  }

  emitBytes(bytes: Uint8Array): void {
    const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    this.onmessage?.({ data: ab } as MessageEvent);
  }

  send(data: string | ArrayBuffer | Uint8Array): void {
    const item =
      typeof data === "string"
        ? data
        : data instanceof Uint8Array
          ? data.slice()
          : new Uint8Array(data).slice();
    this.sent.push(item);
    this.handler(this, item);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.readyState = 3;
    this.onclose?.({} as CloseEvent);
  }
}

it("keeps the documented macOS Bridge command in sync with Studio", () => {
  const guide = readFileSync("bridge/macos/README.md", "utf8");
  expect(guide).toContain(LOCAL_BRIDGE_INSTALL_CMD);
});

describe("LocalBridgeTransport", () => {
  it("throws BridgeUnavailableError when the local bridge is not running", async () => {
    const factory = () => {
      const ws = new FakeWebSocket(() => {});
      queueMicrotask(() => ws.triggerError());
      return ws;
    };
    await expect(
      probeLocalBridge({ wsFactory: factory, connectTimeoutMs: 200 }),
    ).rejects.toBeInstanceOf(BridgeUnavailableError);
  });

  it("lists CoreBluetooth BLE and raw-SDP RFCOMM devices from the bridge", async () => {
    const factory = () => {
      const ws = new FakeWebSocket((sock, raw) => {
        if (typeof raw === "string" && JSON.parse(raw).type === "list") {
          sock.emitJSON({
            type: "devices",
            version: "1.5.1",
            devices: [
              {
                id: "rfcomm:AA:BB:CC:DD:EE:FF:3:spp",
                name: "AirPods Pro",
                mode: "rfcomm",
                protocol: "spp",
                channel: 3,
                address: "AA:BB:CC:DD:EE:FF",
                detail: "IOBluetooth RFCOMM ch 3 (SL_SPP)",
                connected: true,
              },
              {
                id: "ble:11111111-2222-3333-4444-555555555555:airoha",
                name: "AirPods Pro",
                mode: "ble",
                protocol: "airoha",
                channel: null,
                address: "11111111-2222-3333-4444-555555555555",
                detail: "CoreBluetooth BLE GATT (Airoha RACE)",
                connected: true,
              },
            ],
          });
        }
      });
      queueMicrotask(() => ws.triggerOpen());
      return ws;
    };

    const res = await probeLocalBridge({ wsFactory: factory });
    expect(res.version).toBe("1.5.1");
    expect(res.devices).toHaveLength(2);
    expect(res.devices[0].channel).toBe(3);
    expect(res.devices[1].mode).toBe("ble");
  });

  it("opens an RFCOMM ch 3 device and relays binary frames bidirectionally", async () => {
    let sockRef: FakeWebSocket | null = null;
    const factory = () => {
      const ws = new FakeWebSocket((sock, raw) => {
        if (typeof raw === "string") {
          const msg = JSON.parse(raw);
          if (msg.type === "open") {
            sock.emitJSON({
              type: "opened",
              id: msg.id,
              name: "AirPods Pro",
              mode: "rfcomm",
              protocol: "spp",
              channel: 3,
              mtu: 666,
            });
          }
        } else {
          // Echo binary frame back with leading byte flipped
          const out = raw.slice();
          out[0] ^= 0x01;
          sock.emitBytes(out);
        }
      });
      sockRef = ws;
      queueMicrotask(() => ws.triggerOpen());
      return ws;
    };

    const t = await LocalBridgeTransport.connect({
      deviceId: "rfcomm:AA:BB:CC:DD:EE:FF:3:spp",
      wsFactory: factory,
    });
    expect(t.kind).toBe("bridge");
    expect(t.mode).toBe("rfcomm");
    expect(t.channel).toBe(3);
    expect(t.protocol).toBe("spp");

    const received: Uint8Array[] = [];
    t.onData((chunk) => received.push(chunk));
    await t.write(new Uint8Array([0xc0, 0x01, 0x00]));
    await new Promise((r) => setTimeout(r, 15));
    expect(received).toHaveLength(1);
    expect(Array.from(received[0])).toEqual([0xc1, 0x01, 0x00]);

    let disconnected = false;
    t.onDisconnect(() => {
      disconnected = true;
    });
    sockRef!.emitJSON({ type: "closed", reason: "buds disconnected" });
    expect(disconnected).toBe(true);
    expect(t.connected).toBe(false);
  });

  it.each(["airoha", "huilian"])("opens the selected BLE endpoint for %s", async (protocol) => {
    const deviceId = `ble:11111111-2222-3333-4444-555555555555:${protocol}`;
    const socket = new FakeWebSocket((ws, raw) => {
      if (typeof raw === "string" && JSON.parse(raw).type === "open") {
        ws.emitJSON({ type: "opened", id: deviceId, mode: "ble", protocol, mtu: 180 });
      }
    });
    const opening = LocalBridgeTransport.connect({ deviceId, wsFactory: () => socket });
    socket.triggerOpen();
    const bridge = await opening;
    expect(bridge).toMatchObject({ deviceId, mode: "ble", protocol, connected: true });
    await bridge.close();
    expect(socket.closed).toBe(true);
  });

  it.each([
    [{ type: "closed", reason: "Dropped during discovery" }, /dropped during discovery/i],
    [{ type: "opened", id: "ble:other:airoha" }, /different Bluetooth endpoint/],
    [{ type: "opened", mode: "rfcomm", channel: 1 }, /different RFCOMM channel/],
  ] as const)("closes the socket before any handshake on %j", async (reply, message) => {
    const deviceId = "rfcomm:AA:BB:CC:DD:EE:FF:3:spp";
    const socket = new FakeWebSocket((ws) => ws.emitJSON({ id: deviceId, ...reply }));
    const opening = LocalBridgeTransport.connect({ deviceId, wsFactory: () => socket });
    socket.triggerOpen();
    await expect(opening).rejects.toThrow(message);
    expect(socket.closed).toBe(true);
    expect(socket.sent).toEqual([JSON.stringify({ type: "open", id: deviceId })]);
  });

  it("fails cleanly if bridge reports zero connected earbuds", async () => {
    const factory = () => {
      const ws = new FakeWebSocket((sock, raw) => {
        if (typeof raw === "string" && JSON.parse(raw).type === "list") {
          sock.emitJSON({ type: "devices", version: "1.5.1", devices: [] });
        }
      });
      queueMicrotask(() => ws.triggerOpen());
      return ws;
    };
    await expect(
      LocalBridgeTransport.connect({ wsFactory: factory }),
    ).rejects.toThrow(/no connected AirPods replicas/i);
  });
});
