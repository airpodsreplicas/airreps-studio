import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider, MESSAGES, type Locale } from "../i18n";
import { IOS_CONNECT_PREP } from "../lib/connectGuidance";
import { SessionProvider } from "../session";
import { ConnectPanel } from "./ConnectPanel";

describe("ConnectPanel on Apple devices", () => {
  afterEach(() => vi.unstubAllGlobals());

  function renderPanel(maxTouchPoints: number, ble = false, locale: Locale = "en") {
    vi.stubGlobal("window", { isSecureContext: true, location: { search: "" } });
    vi.stubGlobal("navigator", {
      platform: "MacIntel",
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
      maxTouchPoints,
      ...(ble ? { bluetooth: {} } : {}),
    });
    return renderToStaticMarkup(
      <I18nProvider initialLocale={locale}>
        <SessionProvider>
          <ConnectPanel />
        </SessionProvider>
      </I18nProvider>,
    );
  }

  it("offers Bluefy without the macOS Bridge on iPadOS in desktop mode", () => {
    const html = renderPanel(5);
    expect(html).toContain("Get Bluefy on the App Store");
    expect(html).not.toContain("Connect via macOS Bridge");
  });

  it("offers BLE without Mac instructions in a Bluetooth-enabled iPad browser", () => {
    const html = renderPanel(5, true);
    expect(html).toContain("Connect via BLE (Beta)");
    expect(html).not.toContain("macOS");
  });

  it("limits Chinese macOS Bridge guidance to Macs", () => {
    expect(renderPanel(5, true, "zh")).not.toContain("macOS");
    expect(renderPanel(0, true, "zh")).toContain("macOS 上老款 AB1562AE");
  });

  it("keeps the Bridge available on macOS", () => {
    const html = renderPanel(0, true);
    expect(html).toContain("BLE tip (macOS)");
    expect(html).toContain("Connect via macOS Bridge");
    expect(html).not.toContain("Get Bluefy on the App Store");
  });

  it.each(["en", "zh"] as const)(
    "shows the iPhone prep points in Bluefy and in the no-Bluetooth card (%s)",
    (locale) => {
      const m = MESSAGES[locale];
      for (const ble of [true, false]) {
        const html = renderPanel(5, ble, locale);
        for (const key of IOS_CONNECT_PREP) expect(html, `${key} ble=${ble}`).toContain(m[key]);
        expect(html.includes("data-ios-connect-prep"), `ble=${ble}`).toBe(ble);
      }
      // Never on a Mac.
      expect(renderPanel(0, true, locale)).not.toContain(m["guide.iosPickName"]);
    },
  );
});
