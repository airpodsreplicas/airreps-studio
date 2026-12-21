import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BRAVE_WEB_BLUETOOTH_FLAG,
  ConnectError,
  classifyConnectError,
  isChooserDismissal,
} from "./connectGuidance";
import {
  AIROHA_GATT_SERVICE_UUID,
  AIROHA_RACE_SPP_UUID,
  HUILIAN_GATT_SERVICE_UUID,
  WebBluetoothRaceTransport,
  WebSerialTransport,
} from "./transport";

const MAC = {
  platform: "MacIntel",
  userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
  maxTouchPoints: 0,
};
const IPHONE_BLUEFY = {
  platform: "iPhone",
  userAgent:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Bluefy/3.9.3",
  maxTouchPoints: 5,
};
const WINDOWS = {
  platform: "Win32",
  userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
  maxTouchPoints: 0,
};

async function failure(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run();
  } catch (e) {
    return e;
  }
  throw new Error("expected the connect attempt to fail");
}

/** A BLE device whose GATT layer behaves as the given overrides say. */
function bleDevice(gatt: {
  connect?: () => Promise<unknown>;
  getPrimaryService?: (uuid: string) => Promise<unknown>;
}) {
  const server: {
    connected: boolean;
    connect: () => Promise<unknown>;
    disconnect: () => void;
    getPrimaryService: (uuid: string) => Promise<unknown>;
  } = {
    connected: true,
    connect: gatt.connect ?? (async () => server),
    disconnect: () => {
      server.connected = false;
    },
    getPrimaryService:
      gatt.getPrimaryService ??
      (async () => {
        throw new Error("Service not found");
      }),
  };
  return {
    name: "AirPods Pro 2",
    gatt: server,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
}

describe("connect failures carry their reason", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("keeps the BLE chooser unfiltered with both control services reachable", async () => {
    let options: Record<string, unknown> = {};
    vi.stubGlobal("navigator", {
      ...WINDOWS,
      bluetooth: {
        requestDevice: async (opts: Record<string, unknown>) => {
          options = opts;
          throw new DOMException("User cancelled the requestDevice() chooser.", "NotFoundError");
        },
      },
    });
    const e = await failure(() => WebBluetoothRaceTransport.connect());
    // No `filters`: supported earbuds that advertise no name or service must stay listed.
    expect(options).toEqual({
      acceptAllDevices: true,
      optionalServices: [
        AIROHA_GATT_SERVICE_UUID,
        HUILIAN_GATT_SERVICE_UUID,
        "0000180a-0000-1000-8000-00805f9b34fb",
      ],
    });
    expect(isChooserDismissal(e)).toBe(true);
    expect(classifyConnectError(e)).toBe("picker-dismissed");
  });

  it("notes what kind of row was picked on iPhone, without the device name", async () => {
    for (const [name, note] of [
      ["AirPods Max von Kim", "is named like AirPods"],
      ["Kitchen Speaker", "is not named like AirPods"],
      [undefined, "has no name"],
    ] as const) {
      vi.stubGlobal("navigator", {
        ...IPHONE_BLUEFY,
        bluetooth: {
          requestDevice: async () => ({
            name,
            gatt: {
              connected: false,
              connect: async () => {
                throw "2";
              },
              disconnect: () => {},
            },
            addEventListener: () => {},
            removeEventListener: () => {},
          }),
        },
      });
      const e = (await failure(() => WebBluetoothRaceTransport.connect())) as Error;
      expect(classifyConnectError(e)).toBe("ble-connect");
      expect(e.message).toContain(note);
      expect(e.message).toContain("out of the case");
      expect(e.message).not.toMatch(/Kim|Kitchen|lid open/);
    }
  });

  it("filters the device list to earbuds when asked, and only then", async () => {
    let options: Record<string, unknown> | null = null;
    vi.stubGlobal("navigator", {
      ...IPHONE_BLUEFY,
      bluetooth: {
        requestDevice: async (opts: Record<string, unknown>) => {
          options = opts;
          throw "2";
        },
      },
    });
    const e = await failure(() => WebBluetoothRaceTransport.connect({ scan: "filtered" }));
    expect(options).toEqual({
      filters: [
        { services: [AIROHA_GATT_SERVICE_UUID] },
        { services: [HUILIAN_GATT_SERVICE_UUID] },
        { namePrefix: "AirPods" },
      ],
      optionalServices: [
        AIROHA_GATT_SERVICE_UUID,
        HUILIAN_GATT_SERVICE_UUID,
        "0000180a-0000-1000-8000-00805f9b34fb",
      ],
    });
    expect(options).not.toHaveProperty("acceptAllDevices");
    expect(classifyConnectError(e)).toBe("ble-nothing-found");
    expect((e as Error).message).toContain("filtered to earbuds");

    await failure(() => WebBluetoothRaceTransport.connect({ scan: "all" }));
    expect(options).toEqual({
      acceptAllDevices: true,
      optionalServices: [
        AIROHA_GATT_SERVICE_UUID,
        HUILIAN_GATT_SERVICE_UUID,
        "0000180a-0000-1000-8000-00805f9b34fb",
      ],
    });
  });

  it("does not mistake Brave's disabled Web Bluetooth for a cancelled chooser", async () => {
    vi.stubGlobal("navigator", {
      ...WINDOWS,
      brave: { isBrave: async () => true },
      bluetooth: {
        requestDevice: async () => {
          throw new DOMException("Web Bluetooth API globally disabled.", "NotFoundError");
        },
      },
    });
    const e = await failure(() => WebBluetoothRaceTransport.connect());
    expect(isChooserDismissal(e)).toBe(false);
    expect(classifyConnectError(e)).toBe("ble-disabled");
  });

  it("names the Brave flag when the browser has no Web Bluetooth at all", async () => {
    vi.stubGlobal("navigator", { ...WINDOWS });
    const e = await failure(() => WebBluetoothRaceTransport.connect());
    expect(e).toBeInstanceOf(ConnectError);
    expect(classifyConnectError(e)).toBe("unsupported");
    expect((e as Error).message).toContain(BRAVE_WEB_BLUETOOTH_FLAG);
  });

  it("points a Mac at the Bridge when GATT will not connect, never at another OS", async () => {
    const connect = async () => {
      throw new Error("Connection attempt failed.");
    };
    vi.stubGlobal("navigator", {
      ...MAC,
      bluetooth: { requestDevice: async () => bleDevice({ connect }) },
    });
    const onMac = await failure(() => WebBluetoothRaceTransport.connect());
    expect(classifyConnectError(onMac)).toBe("ble-connect");
    expect((onMac as Error).message).toContain("Connect via macOS Bridge");
    expect((onMac as Error).message).not.toMatch(/Windows|Linux|Android/);

    vi.stubGlobal("navigator", {
      ...WINDOWS,
      bluetooth: { requestDevice: async () => bleDevice({ connect }) },
    });
    const onWindows = await failure(() => WebBluetoothRaceTransport.connect());
    expect(classifyConnectError(onWindows)).toBe("ble-connect");
    expect((onWindows as Error).message).toContain("pairing mode");
    expect((onWindows as Error).message).not.toMatch(/macOS|Bridge/);
  });

  it("turns Bluefy's bare numeric rejection into iOS guidance and keeps the code", async () => {
    vi.stubGlobal("navigator", {
      ...IPHONE_BLUEFY,
      bluetooth: {
        requestDevice: async () => {
          throw "2";
        },
      },
    });
    const e = await failure(() => WebBluetoothRaceTransport.connect());
    expect(classifyConnectError(e)).toBe("ble-nothing-found");
    expect((e as Error).message).toContain("Bluefy code 2");
  });

  it("tells a device without either control service apart from a stalled discovery", async () => {
    vi.stubGlobal("navigator", {
      ...WINDOWS,
      bluetooth: { requestDevice: async () => bleDevice({}) },
    });
    const missing = await failure(() => WebBluetoothRaceTransport.connect());
    expect(classifyConnectError(missing)).toBe("ble-no-service");
    expect((missing as Error).message).not.toContain("macOS");

    vi.stubGlobal("navigator", {
      ...WINDOWS,
      bluetooth: {
        requestDevice: async () =>
          bleDevice({ getPrimaryService: () => new Promise(() => {}) }),
      },
    });
    const stalled = await failure(() =>
      WebBluetoothRaceTransport.connect({ discoveryTimeoutMs: 30 }),
    );
    expect(classifyConnectError(stalled)).toBe("ble-connect");
  });

  it("reports a serial port that will not open, with the macOS cause only on a Mac", async () => {
    const serial = {
      requestPort: async () => ({
        readable: null,
        writable: null,
        open: async () => {
          throw new Error("Failed to open serial port.");
        },
        close: async () => {},
        getInfo: () => ({ bluetoothServiceClassId: AIROHA_RACE_SPP_UUID }),
      }),
    };
    vi.stubGlobal("window", { isSecureContext: true });

    vi.stubGlobal("navigator", { ...MAC, serial });
    const onMac = await failure(() => WebSerialTransport.connect());
    expect(classifyConnectError(onMac)).toBe("port-open");
    expect((onMac as Error).message).toContain("Connect via macOS Bridge");
    expect((onMac as Error).message).not.toMatch(/Windows|Linux|Android/);

    vi.stubGlobal("navigator", { ...WINDOWS, serial });
    const onWindows = await failure(() => WebSerialTransport.connect());
    expect(classifyConnectError(onWindows)).toBe("port-open");
    expect((onWindows as Error).message).toBe(
      `Failed to open serial port. (service: ${AIROHA_RACE_SPP_UUID})`,
    );
  });

  it("classifies a browser without Web Serial as unsupported", async () => {
    vi.stubGlobal("window", { isSecureContext: true });
    vi.stubGlobal("navigator", { ...WINDOWS });
    const e = await failure(() => WebSerialTransport.connect());
    expect(classifyConnectError(e)).toBe("unsupported");
  });
});
