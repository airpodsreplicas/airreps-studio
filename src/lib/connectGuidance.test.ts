import { describe, expect, it } from "vitest";
import { MESSAGES, translate, type MessageKey } from "../i18n";
import {
  bareNumericRejectionCode,
  IOS_CONNECT_PREP,
  BRAVE_WEB_BLUETOOTH_FLAG,
  ConnectError,
  classifyConnectError,
  connectFailureReportText,
  connectGuidance,
  detectHostEnv,
  detectHostOs,
  isBraveNavigator,
  isChooserDismissal,
  isIosNavigator,
  probeBluetoothAvailability,
  shouldShowBraveBluetoothNotice,
  type ConnectFailureReason,
  type ConnectGuidance,
  type ConnectGuidanceInput,
  type ConnectTransport,
  type HostOs,
  type NavigatorLike,
} from "./connectGuidance";

const CHROME = "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";

/** User-agent and capability fixtures for every host the Connect panel has to recognise. */
const HOSTS = {
  macChrome: {
    userAgent: `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${CHROME}`,
    platform: "MacIntel",
    maxTouchPoints: 0,
  },
  // iPadOS Safari in its default "desktop website" mode: a Mac user agent with a touch screen.
  ipadDesktopMode: {
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
    platform: "MacIntel",
    maxTouchPoints: 5,
  },
  iphoneBluefy: {
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Bluefy/3.8",
    platform: "iPhone",
    maxTouchPoints: 5,
  },
  windowsChrome: {
    userAgent: `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${CHROME}`,
    platform: "Win32",
    maxTouchPoints: 0,
  },
  windowsBrave: {
    userAgent: `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${CHROME}`,
    platform: "Win32",
    maxTouchPoints: 0,
    brave: { isBrave: async () => true },
  },
  androidChrome: {
    userAgent: `Mozilla/5.0 (Linux; Android 14; Pixel 8) ${CHROME.replace("Safari", "Mobile Safari")}`,
    platform: "Linux armv81",
    maxTouchPoints: 5,
  },
  // Android Chrome with "Desktop site" ticked: no "Android" in the user agent.
  androidDesktopSite: {
    userAgent: `Mozilla/5.0 (X11; Linux x86_64) ${CHROME}`,
    platform: "Linux aarch64",
    maxTouchPoints: 5,
  },
  androidBrave: {
    userAgent: `Mozilla/5.0 (Linux; Android 14; Pixel 8) ${CHROME.replace("Safari", "Mobile Safari")}`,
    platform: "Linux armv81",
    maxTouchPoints: 5,
    userAgentData: { brands: [{ brand: "Chromium" }, { brand: "Brave" }] },
  },
  linuxChrome: {
    userAgent: `Mozilla/5.0 (X11; Linux x86_64) ${CHROME}`,
    platform: "Linux x86_64",
    maxTouchPoints: 0,
  },
  chromeOs: {
    userAgent: `Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) ${CHROME}`,
    platform: "Linux x86_64",
    maxTouchPoints: 0,
  },
} satisfies Record<string, NavigatorLike>;

function guide(over: Partial<ConnectGuidanceInput>): ConnectGuidance {
  return connectGuidance({
    os: "windows",
    brave: false,
    transport: "webserial",
    reason: "picker-dismissed",
    serialSupported: true,
    bleSupported: true,
    bridgeRunning: false,
    ...over,
  });
}

/** Everything a piece of guidance shows as text, in English. */
function textOf(g: ConnectGuidance): string {
  return [g.title, g.summary, ...g.steps]
    .map((key) => translate("en", key, { flag: BRAVE_WEB_BLUETOOTH_FLAG }))
    .join("\n");
}

describe("host detection", () => {
  it("recognises each operating system from its user agent and platform", () => {
    expect(detectHostOs(HOSTS.macChrome)).toBe("macos");
    expect(detectHostOs(HOSTS.windowsChrome)).toBe("windows");
    expect(detectHostOs(HOSTS.linuxChrome)).toBe("linux");
    expect(detectHostOs(HOSTS.chromeOs)).toBe("chromeos");
    expect(detectHostOs(HOSTS.androidChrome)).toBe("android");
    expect(detectHostOs(HOSTS.androidDesktopSite)).toBe("android");
    expect(detectHostOs(HOSTS.iphoneBluefy)).toBe("ios");
    expect(detectHostOs({})).toBe("unknown");
  });

  it("treats a desktop-mode iPad as iOS, never as a Mac", () => {
    expect(isIosNavigator(HOSTS.ipadDesktopMode)).toBe(true);
    expect(detectHostOs(HOSTS.ipadDesktopMode)).toBe("ios");
    // A real Mac has the same user agent but no touch screen.
    expect(isIosNavigator(HOSTS.macChrome)).toBe(false);
  });

  it("detects Brave by navigator.brave or its user-agent brand, and nothing else", () => {
    expect(isBraveNavigator(HOSTS.windowsBrave)).toBe(true);
    expect(isBraveNavigator(HOSTS.androidBrave)).toBe(true);
    expect(isBraveNavigator(HOSTS.windowsChrome)).toBe(false);
    expect(isBraveNavigator(HOSTS.macChrome)).toBe(false);
    expect(detectHostEnv(HOSTS.androidBrave)).toEqual({
      os: "android",
      brave: true,
    });
  });
});

describe("classifyConnectError", () => {
  const notFound = (message: string) => new DOMException(message, "NotFoundError");

  it("tells a dismissed chooser apart from a chooser that never opened", () => {
    const cancelled = notFound("User cancelled the requestDevice() chooser.");
    expect(isChooserDismissal(cancelled)).toBe(true);
    expect(classifyConnectError(cancelled)).toBe("picker-dismissed");
    expect(classifyConnectError(notFound("No port selected by the user."))).toBe(
      "picker-dismissed",
    );
    expect(
      classifyConnectError(new DOMException("The user aborted a request.", "AbortError")),
    ).toBe("picker-dismissed");

    // Brave's default: Chromium reports it as NotFoundError too, but it is not a cancel.
    const disabled = notFound("Web Bluetooth API globally disabled.");
    expect(isChooserDismissal(disabled)).toBe(false);
    expect(classifyConnectError(disabled)).toBe("ble-disabled");

    for (const message of [
      "Bluetooth adapter not available.",
      "User or their enterprise policy has disabled Web Bluetooth.",
      "User denied the browser permission to scan for Bluetooth devices.",
    ]) {
      expect(isChooserDismissal(notFound(message)), message).toBe(false);
      expect(classifyConnectError(notFound(message)), message).toBe(
        "ble-unavailable",
      );
    }
  });

  it("keeps the reason a transport already attached, and splits the rest by stage", () => {
    expect(classifyConnectError(new ConnectError("port-open", "x"))).toBe("port-open");
    expect(classifyConnectError(new ConnectError("ble-no-service", "x"), true)).toBe(
      "ble-no-service",
    );
    expect(classifyConnectError(new Error("Timeout waiting for response"), true)).toBe(
      "handshake",
    );
    expect(classifyConnectError(new Error("boom"), false)).toBe("unknown");
    expect(
      classifyConnectError(new DOMException("Must be handling a user gesture.", "SecurityError")),
    ).toBe("unknown");
  });
});

describe("connectGuidance on macOS", () => {
  const macReasons: ConnectFailureReason[] = [
    "picker-dismissed",
    "port-open",
    "handshake",
    "unknown",
  ];

  it("leads every failed or empty serial connect straight to the Bridge steps", () => {
    for (const reason of macReasons) {
      const g = guide({ os: "macos", reason });
      expect(g.bridge, reason).toBe("setup");
      expect(g.actions[0], reason).toBe("bridge");
      expect(g.tone, reason).toBe(reason === "picker-dismissed" ? "hint" : "error");
    }
    expect(guide({ os: "macos", reason: "picker-dismissed" }).title).toBe(
      "guide.macPickerTitle",
    );
  });

  it("says the Bridge is already running instead of repeating the setup", () => {
    const g = guide({ os: "macos", reason: "port-open", bridgeRunning: true });
    expect(g.bridge).toBe("ready");
    expect(g.actions[0]).toBe("bridge");
  });

  it("sends a failed BLE attempt to the Bridge too, and never to another operating system", () => {
    const reasons: ConnectFailureReason[] = [
      "picker-dismissed",
      "ble-connect",
      "ble-no-service",
      "ble-unavailable",
    ];
    for (const reason of reasons) {
      const g = guide({ os: "macos", transport: "webbluetooth", reason });
      expect(g.bridge, reason).toBe("setup");
      expect(g.actions, reason).toEqual(["bridge", "ble"]);
    }
    for (const transport of ["webserial", "webbluetooth", "bridge"] as const) {
      for (const reason of [...macReasons, ...reasons, "bridge-no-devices"] as const) {
        const text = textOf(guide({ os: "macos", transport, reason }));
        expect(text, `${transport}/${reason}`).not.toMatch(/Windows|Linux|Android/);
      }
    }
  });

  it("explains a Bridge that found no earbuds, or could not reach them", () => {
    const none = guide({ os: "macos", transport: "bridge", reason: "bridge-no-devices" });
    expect(none.summary).toBe("guide.bridgeNoDevicesSummary");
    expect(none.steps[0]).toBe("guide.bridgeNoDevicesStep");
    expect(none.actions).toEqual(["bridge"]);
    expect(none.bridge).toBe("hidden");

    const failed = guide({ os: "macos", transport: "bridge", reason: "handshake" });
    expect(failed.summary).toBe("guide.bridgeFailedSummary");
    expect(failed.steps).toContain("guide.bridgeRestartStep");
  });

  it("never offers the Bridge on a desktop-mode iPad", () => {
    const os = detectHostOs(HOSTS.ipadDesktopMode);
    for (const reason of ["picker-dismissed", "ble-connect", "handshake"] as const) {
      const g = guide({ os, transport: "webbluetooth", reason, serialSupported: false });
      expect(g.bridge, reason).toBe("hidden");
      expect(g.actions, reason).toEqual(["ble"]);
      expect(textOf(g), reason).not.toMatch(/macOS|Bridge|Terminal/);
    }
  });
});

describe("connectGuidance on Windows and Linux", () => {
  it("gives Windows the picker guidance macOS already had", () => {
    const g = guide({ os: detectHostOs(HOSTS.windowsChrome) });
    expect(g.tone).toBe("hint");
    expect(g.title).toBe("guide.pickerTitle");
    expect(g.steps).toEqual([
      "guide.winPair",
      "guide.pickEntry",
      "guide.winRepair",
      "guide.stepCloseApps",
      "guide.bleAlt",
    ]);
    expect(g.actions).toEqual(["serial", "ble"]);
    expect(g.bridge).toBe("hidden");

    const text = textOf(g);
    // Pair first so the port exists, which entry to pick, and what to do with an empty list.
    expect(text).toContain("Windows Settings → Bluetooth & devices");
    expect(text).toContain("0099-aabbccddeeff");
    expect(text).toContain("No compatible devices found");
    expect(text).toContain("Remove device");
    expect(text).not.toMatch(/macOS|Bridge/);
  });

  it("explains the nameless rows in the Bluetooth LE chooser", () => {
    const g = guide({ os: "windows", transport: "webbluetooth" });
    expect(g.tone).toBe("hint");
    expect(g.steps).toEqual([
      "guide.bleStepName",
      "guide.bleStepPairingMode",
      "guide.bleStepChipsets",
      "guide.serialAlt",
    ]);
    expect(g.actions).toEqual(["ble", "serial"]);
    expect(textOf(g)).toContain("Unknown or unsupported device");
  });

  it("covers a port that will not open and a port that opens but stays silent", () => {
    const open = guide({ os: "windows", reason: "port-open" });
    expect(open.tone).toBe("error");
    expect(open.summary).toBe("guide.portOpenSummary");
    expect(open.steps[0]).toBe("guide.portBusy");
    expect(open.steps).toContain("guide.winRepair");

    const silent = guide({ os: "windows", reason: "handshake" });
    expect(silent.summary).toBe("guide.handshakeSummary");
    expect(silent.steps).toContain("guide.handshakeWrongDevice");
  });

  it("uses system-neutral wording on Linux and ChromeOS, and drops BLE when unavailable", () => {
    for (const os of ["linux", "chromeos"] as const) {
      const g = guide({ os, bleSupported: false });
      expect(g.steps).toEqual([
        "guide.linuxPair",
        "guide.pickEntry",
        "guide.linuxRepair",
        "guide.stepCloseApps",
      ]);
      expect(g.actions).toEqual(["serial"]);
      expect(textOf(g)).not.toMatch(/Windows|macOS/);
    }
  });
});

describe("connectGuidance on phones", () => {
  const reasons = [
    "picker-dismissed",
    "ble-nothing-found",
    "ble-connect",
    "ble-no-service",
    "handshake",
    "unknown",
  ] as const;

  it.each(["ios", "android"] as const)(
    "never tells %s users to switch off the Bluetooth the page itself needs",
    (os) => {
      for (const reason of reasons) {
        const g = guide({ os, transport: "webbluetooth", reason, serialSupported: false });
        expect(textOf(g), reason).not.toMatch(/switch the phone’s Bluetooth off/);
      }
    },
  );

  it("gives one consistent route when an iPhone connection does not complete", () => {
    const g = guide({
      os: "ios",
      transport: "webbluetooth",
      reason: "ble-connect",
      serialSupported: false,
    });
    expect(g.steps).toEqual([
      "guide.iosDisconnectFirst",
      "guide.iosPickName",
      "guide.phoneCloseApps",
      "guide.bleKeepClose",
      "guide.iosUseComputer",
    ]);
    // Out of the case and disconnected, not also "in the case, lid open".
    expect(textOf(g)).not.toMatch(/lid open/);
  });
});

describe("connectGuidance on Android", () => {
  it("starts with the permissions Android needs and offers only BLE", () => {
    const g = guide({
      os: detectHostOs(HOSTS.androidChrome),
      transport: "webbluetooth",
      serialSupported: false,
    });
    expect(g.steps).toEqual([
      "guide.androidPerms",
      "guide.androidBuds",
      "guide.bleStepName",
      "guide.bleStepPairingMode",
      "guide.bleStepChipsets",
    ]);
    expect(g.actions).toEqual(["ble"]);
  });

  it("says what a picked device was missing", () => {
    const g = guide({
      os: "android",
      transport: "webbluetooth",
      reason: "ble-no-service",
      serialSupported: false,
    });
    expect(g.summary).toBe("guide.bleNoServiceSummary");
    expect(textOf(g)).toContain("HR (BullSuper)");
  });
});

describe("connectGuidance on Brave", () => {
  it("names the exact flag and offers the serial path on a desktop", () => {
    const env = detectHostEnv(HOSTS.windowsBrave);
    const g = guide({ ...env, transport: "webbluetooth", reason: "ble-disabled" });
    expect(g.title).toBe("guide.braveTitle");
    expect(g.braveFlag).toBe(true);
    expect(g.steps).toEqual([
      "guide.braveStep1",
      "guide.braveStep2",
      "guide.braveStep3",
      "guide.braveAltSerial",
    ]);
    expect(g.actions).toEqual(["ble", "serial"]);
    expect(textOf(g)).toContain("brave://flags/#brave-web-bluetooth-api");
  });

  it("points Android at another browser, and a Mac at the Bridge", () => {
    const android = guide({
      ...detectHostEnv(HOSTS.androidBrave),
      transport: "webbluetooth",
      reason: "ble-disabled",
      serialSupported: false,
    });
    expect(android.steps.at(-1)).toBe("guide.braveAltOther");
    expect(android.actions).toEqual(["ble"]);

    const mac = guide({
      os: "macos",
      brave: true,
      transport: "webbluetooth",
      reason: "ble-disabled",
    });
    expect(mac.steps.at(-1)).toBe("guide.braveAltBridge");
    expect(mac.actions).toEqual(["ble", "bridge"]);
  });

  it("does not blame Brave when another browser has Web Bluetooth switched off", () => {
    const g = guide({ transport: "webbluetooth", reason: "ble-disabled" });
    expect(g.title).toBe("guide.bleOffTitle");
    expect(g.braveFlag).toBe(false);
    expect(textOf(g)).not.toContain("Brave");
  });

  it("shows the notice up front only when Bluetooth is Brave's one way in", () => {
    const base = {
      brave: true,
      serialSupported: false,
      bleSupported: true,
      bleAvailability: "unavailable",
    } as const;
    expect(shouldShowBraveBluetoothNotice(base)).toBe(true);
    // navigator.bluetooth missing altogether.
    expect(
      shouldShowBraveBluetoothNotice({ ...base, bleSupported: false, bleAvailability: "unknown" }),
    ).toBe(true);
    // The flag is already on.
    expect(shouldShowBraveBluetoothNotice({ ...base, bleAvailability: "available" })).toBe(false);
    expect(shouldShowBraveBluetoothNotice({ ...base, bleAvailability: "unknown" })).toBe(false);
    // Desktop Brave connects over Web Serial, so there is nothing to warn about.
    expect(shouldShowBraveBluetoothNotice({ ...base, serialSupported: true })).toBe(false);
    expect(shouldShowBraveBluetoothNotice({ ...base, brave: false })).toBe(false);
  });
});

describe("probeBluetoothAvailability", () => {
  it("reads getAvailability() and treats a globally disabled API as unavailable", async () => {
    expect(await probeBluetoothAvailability({})).toBe("unavailable");
    expect(await probeBluetoothAvailability({ bluetooth: {} })).toBe("unknown");
    expect(
      await probeBluetoothAvailability({ bluetooth: { getAvailability: async () => true } }),
    ).toBe("available");
    // Brave with the flag off: Chromium resolves false rather than rejecting.
    expect(
      await probeBluetoothAvailability({ bluetooth: { getAvailability: async () => false } }),
    ).toBe("unavailable");
    expect(
      await probeBluetoothAvailability({
        bluetooth: {
          getAvailability: async () => {
            throw new DOMException("Web Bluetooth API globally disabled.", "NotFoundError");
          },
        },
      }),
    ).toBe("unavailable");
    expect(
      await probeBluetoothAvailability({
        bluetooth: {
          getAvailability: async () => {
            throw new Error("something else");
          },
        },
      }),
    ).toBe("unknown");
  });
});

describe("connectFailureReportText", () => {
  it("says what was attempted and how it was classified, with the raw error when there is one", () => {
    expect(
      connectFailureReportText({
        transport: "webserial",
        reason: "port-open",
        detail: "Failed to open serial port.\n",
      }),
    ).toBe("[webserial: port-open] Failed to open serial port.");
    // A dismissed picker has no error text: the tag alone still tells the two apart.
    expect(
      connectFailureReportText({
        transport: "webbluetooth",
        reason: "picker-dismissed",
        detail: "",
      }),
    ).toBe("[webbluetooth: picker-dismissed]");
  });
});

describe("connectGuidance coverage", () => {
  const oses: HostOs[] = ["macos", "windows", "linux", "chromeos", "android", "ios", "unknown"];
  const transports: ConnectTransport[] = ["webserial", "webbluetooth", "bridge"];
  const reasons: ConnectFailureReason[] = [
    "picker-dismissed",
    "port-open",
    "handshake",
    "ble-disabled",
    "ble-unavailable",
    "ble-connect",
    "ble-no-service",
    "ble-nothing-found",
    "bridge-no-devices",
    "unsupported",
    "unknown",
  ];

  it("always says what to try next, in both languages, for every platform and transport", () => {
    const en = MESSAGES.en as Record<string, string>;
    const zh = MESSAGES.zh as Record<string, string>;
    for (const os of oses) {
      for (const transport of transports) {
        for (const reason of reasons) {
          for (const brave of [false, true]) {
            for (const serialSupported of [false, true]) {
              for (const bleSupported of [false, true]) {
                const g = connectGuidance({
                  os,
                  brave,
                  transport,
                  reason,
                  serialSupported,
                  bleSupported,
                  bridgeRunning: false,
                });
                const where = `${os}/${transport}/${reason}/brave=${brave}`;
                expect(g.steps.length > 0 || g.bridge !== "hidden", where).toBe(true);
                expect(new Set(g.steps).size, where).toBe(g.steps.length);
                const keys: MessageKey[] = [g.title, g.summary, ...g.steps];
                for (const key of keys) {
                  expect(en[key], `${where}: en ${key}`).toBeTruthy();
                  expect(zh[key], `${where}: zh ${key}`).toBeTruthy();
                }
                // The Bridge is a macOS binary: never offer or mention it anywhere else.
                if (os !== "macos") {
                  expect(g.bridge, where).toBe("hidden");
                  expect(g.actions, where).not.toContain("bridge");
                  for (const key of keys) {
                    expect(en[key] + zh[key], `${where}: ${key}`).not.toMatch(
                      /macOS|Terminal/,
                    );
                  }
                }
                // Never offer a button for an API this browser does not have.
                if (!serialSupported) expect(g.actions, where).not.toContain("serial");
              }
            }
          }
        }
      }
    }
  });
});

describe("Bluefy on iOS", () => {
  it("treats a bare numeric requestDevice rejection on iOS as nothing usable found", () => {
    for (const e of ["2", 2, new Error("2"), { message: " 2 " }]) {
      expect(bareNumericRejectionCode(e)).toBe("2");
      expect(classifyConnectError(e, false, "ios")).toBe("ble-nothing-found");
      // Elsewhere, or once the link was up, it stays what it was.
      expect(classifyConnectError(e, false, "android")).toBe("unknown");
      expect(classifyConnectError(e, true, "ios")).toBe("handshake");
    }
    expect(bareNumericRejectionCode(new Error("GATT error 2"))).toBeNull();
    expect(classifyConnectError(new Error("boom"), false, "ios")).toBe("unknown");
  });

  it("gives the iOS prep steps for nothing found, a dismissed list and no Bluetooth", () => {
    const base = {
      os: "ios" as const,
      brave: false,
      transport: "webbluetooth" as const,
      serialSupported: false,
      bleSupported: true,
      bridgeRunning: false,
    };
    const nothing = connectGuidance({ ...base, reason: "ble-nothing-found" });
    expect(nothing.tone).toBe("hint");
    expect(nothing.summary).toBe("guide.iosNothingFoundSummary");
    const dismissed = connectGuidance({ ...base, reason: "picker-dismissed" });
    const unsupported = connectGuidance({ ...base, bleSupported: false, reason: "unsupported" });
    for (const g of [nothing, dismissed, unsupported]) {
      for (const key of IOS_CONNECT_PREP) expect(g.steps).toContain(key);
    }
    // Android keeps its own steps.
    const android = connectGuidance({ ...base, os: "android", reason: "picker-dismissed" });
    expect(android.steps).not.toContain("guide.iosPickName");
  });
});

describe("Huilian over BLE copy", () => {
  it("never claims Huilian works over BLE: it has not been tested on hardware", () => {
    const keys: MessageKey[] = [
      "connect.readyInBleBrowser",
      "connect.iosBluefyBody",
      "guide.macBleAlt",
      "guide.bleAlt",
      "guide.bleStepChipsets",
    ];
    for (const key of keys) {
      expect(MESSAGES.en[key], key).toMatch(/Huilian over BLE (is untested|hasn’t been tested)/);
      expect(MESSAGES.zh[key], key).toMatch(/慧联.*BLE 连接尚未/);
    }
  });
});
