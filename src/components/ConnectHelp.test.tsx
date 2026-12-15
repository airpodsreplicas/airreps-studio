import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider, type Locale } from "../i18n";
import { SessionProvider, type ConnectFailure } from "../session";
import { ConnectFailureView } from "./ConnectHelp";
import { ConnectPanel } from "./ConnectPanel";

const CHROME = "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";
const NAV = {
  mac: {
    platform: "MacIntel",
    userAgent: `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${CHROME}`,
    maxTouchPoints: 0,
    serial: {},
    bluetooth: {},
  },
  windows: {
    platform: "Win32",
    userAgent: `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${CHROME}`,
    maxTouchPoints: 0,
    serial: {},
    bluetooth: {},
  },
  // Brave on Android with its default flags: no Web Serial and no navigator.bluetooth.
  androidBrave: {
    platform: "Linux armv81",
    userAgent: `Mozilla/5.0 (Linux; Android 14; Pixel 8) ${CHROME}`,
    maxTouchPoints: 5,
    brave: { isBrave: async () => true },
  },
  iphoneBluefy: {
    platform: "iPhone",
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Bluefy",
    maxTouchPoints: 5,
    bluetooth: {},
  },
  ipadDesktopMode: {
    platform: "MacIntel",
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
    maxTouchPoints: 5,
    bluetooth: {},
  },
};

function stubHost(nav: object) {
  vi.stubGlobal("window", { isSecureContext: true, location: { search: "" } });
  vi.stubGlobal("navigator", nav);
}

function renderFailure(nav: object, failure: ConnectFailure, locale: Locale = "en") {
  stubHost(nav);
  return renderToStaticMarkup(
    <I18nProvider initialLocale={locale}>
      <SessionProvider>
        <ConnectFailureView connectFailure={failure} />
      </SessionProvider>
    </I18nProvider>,
  );
}

function renderPanel(nav: object) {
  stubHost(nav);
  return renderToStaticMarkup(
    <I18nProvider initialLocale="en">
      <SessionProvider>
        <ConnectPanel />
      </SessionProvider>
    </I18nProvider>,
  );
}

describe("connect failure guidance", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("takes a Mac from a failed serial connect straight to the Bridge steps", () => {
    const html = renderFailure(NAV.mac, {
      transport: "webserial",
      reason: "port-open",
      detail: "Failed to open serial port. (service: 00001101-0000-1000-8000-00805f9b34fb)",
    });
    expect(html).toContain('role="alert"');
    expect(html).toContain("Couldn’t connect");
    expect(html).toContain("macOS would not let the browser open");
    // The exact steps, including the Terminal command, without a second click.
    expect(html).toContain("press ⌘ Space, type Terminal, press Return");
    expect(html).toContain("releases/latest/download/airreps-macos-bridge");
    expect(html).toContain("Copy command");
    expect(html).toContain("Leave that Terminal window open");
    expect(html).toContain("Connect via macOS Bridge");
    expect(html).toContain("Technical details");
    expect(html).toContain("Failed to open serial port.");
    expect(html).not.toMatch(/Windows|Linux|Android/);
  });

  it("treats an empty or closed picker on a Mac as a hint towards the Bridge", () => {
    const html = renderFailure(NAV.mac, {
      transport: "webserial",
      reason: "picker-dismissed",
      detail: "",
    });
    expect(html).toContain('role="status"');
    expect(html).toContain("Earbuds not in the list? Use the macOS Bridge");
    expect(html).toContain("releases/latest/download/airreps-macos-bridge");
    expect(html).not.toContain("Technical details");

    const zh = renderFailure(
      NAV.mac,
      { transport: "webserial", reason: "picker-dismissed", detail: "" },
      "zh",
    );
    expect(zh).toContain("列表里没有耳机？请使用 macOS 蓝牙桥接");
    expect(zh).toContain("releases/latest/download/airreps-macos-bridge");
  });

  it("gives Windows its own picker guidance for the serial list", () => {
    const html = renderFailure(NAV.windows, {
      transport: "webserial",
      reason: "picker-dismissed",
      detail: "",
    });
    expect(html).toContain("Earbuds not in the list?");
    expect(html).toContain("Windows Settings → Bluetooth &amp; devices");
    // Which of two same-named entries to pick depends on the chipset (HR and Huilian
    // answer on the standard serial entry, not on the RACE one).
    expect(html).toContain("TigerBuilder earbuds use the one ending in 0099-aabbccddeeff");
    expect(html).toContain("Huilian and HR earbuds use the other one");
    expect(html).toContain("No compatible devices found");
    expect(html).toContain("Try again");
    expect(html).toContain("Try Connect via BLE (Beta)");
    expect(html).not.toMatch(/macOS|Terminal/);
  });

  it("explains the unnamed rows of the Bluetooth LE list on Windows", () => {
    const html = renderFailure(NAV.windows, {
      transport: "webbluetooth",
      reason: "picker-dismissed",
      detail: "",
    });
    expect(html).toContain("Unknown or unsupported device");
    expect(html).toContain("pairing mode");
    expect(html).toContain("Connect earbuds (serial)");
    expect(html).not.toMatch(/macOS|Terminal/);
  });

  it("names the Brave flag when Brave refuses Web Bluetooth", () => {
    const html = renderFailure(
      { ...NAV.windows, brave: { isBrave: async () => true } },
      {
        transport: "webbluetooth",
        reason: "ble-disabled",
        detail: "Web Bluetooth API globally disabled.",
      },
    );
    expect(html).toContain("Brave has Web Bluetooth switched off");
    expect(html).toContain("brave://flags/#brave-web-bluetooth-api");
    expect(html).toContain("Copy address");
    expect(html).toContain("Connect earbuds (serial) works in Brave as it is");
  });

  it("warns Brave on Android before the first click, where Bluetooth is the only way in", () => {
    const html = renderPanel(NAV.androidBrave);
    expect(html).toContain("Brave has Web Bluetooth switched off");
    expect(html).toContain("brave://flags/#brave-web-bluetooth-api");
    expect(html).toContain("open Studio in Chrome or Edge");

    // Desktop Brave connects over Web Serial as it is: no notice.
    expect(
      renderPanel({ ...NAV.windows, brave: { isBrave: async () => true } }),
    ).not.toContain("Brave has Web Bluetooth switched off");
    expect(renderPanel(NAV.windows)).not.toContain("brave://");
  });

  it("offers the report action once per failure, on every platform and in both languages", () => {
    const count = (html: string, text: string) => html.split(text).length - 1;
    const failed: ConnectFailure = {
      transport: "webserial",
      reason: "port-open",
      detail: "Failed to open serial port.",
    };
    for (const nav of [NAV.mac, NAV.windows, NAV.ipadDesktopMode]) {
      expect(count(renderFailure(nav, failed), "Report this problem")).toBe(1);
    }
    expect(count(renderFailure(NAV.windows, failed, "zh"), "反馈这个问题")).toBe(1);

    // A closed or empty picker is a hint, not an error, but "my earbuds are not in the
    // list" is still worth reporting: the action is there as a quiet link.
    const hint = renderFailure(NAV.windows, {
      transport: "webserial",
      reason: "picker-dismissed",
      detail: "",
    });
    expect(hint).toContain('role="status"');
    expect(count(hint, "Report this problem")).toBe(1);

    // The Connect panel itself no longer carries a second copy.
    expect(renderPanel(NAV.windows)).not.toContain("Report this problem");
  });

  it("keeps Mac instructions away from a desktop-mode iPad", () => {
    for (const reason of ["picker-dismissed", "ble-connect", "ble-unavailable"] as const) {
      const html = renderFailure(NAV.ipadDesktopMode, {
        transport: "webbluetooth",
        reason,
        detail: "",
      });
      expect(html, reason).not.toMatch(/macOS|Bridge|Terminal/);
      expect(html, reason).toContain("Try again");
    }
  });
});

describe("filtered Bluetooth list fallback", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("leads with Show all devices after a filtered list on iPhone", () => {
    for (const reason of ["picker-dismissed", "ble-nothing-found", "ble-no-service"] as const) {
      const html = renderFailure(NAV.iphoneBluefy, {
        transport: "webbluetooth",
        reason,
        detail: "",
        bleScan: "filtered",
      });
      expect(html, reason).toContain("Show all devices");
      expect(html.indexOf("Show all devices"), reason).toBeLessThan(html.indexOf("Try again"));
    }
  });

  it("does not offer the full list again after the full list", () => {
    const html = renderFailure(NAV.iphoneBluefy, {
      transport: "webbluetooth",
      reason: "picker-dismissed",
      detail: "",
      bleScan: "all",
    });
    expect(html).not.toContain("Show all devices");
    expect(html).toContain("Try again");
  });

  it("shows the iPhone checklist tiles instead of repeating them as text steps", () => {
    const html = renderFailure(NAV.iphoneBluefy, {
      transport: "webbluetooth",
      reason: "ble-nothing-found",
      detail: "",
      bleScan: "filtered",
    });
    expect(html).toContain("data-ios-connect-prep");
    expect(html).toContain("Disconnect in iOS");
    expect(html).not.toContain("disconnect them in iOS Settings");
  });
});
