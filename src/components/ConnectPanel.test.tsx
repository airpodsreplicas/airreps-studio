import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../i18n";
import { SessionProvider } from "../session";
import { ConnectPanel } from "./ConnectPanel";

describe("ConnectPanel on Apple devices", () => {
  afterEach(() => vi.unstubAllGlobals());

  function renderPanel(maxTouchPoints: number, ble = false) {
    vi.stubGlobal("window", { isSecureContext: true, location: { search: "" } });
    vi.stubGlobal("navigator", {
      platform: "MacIntel",
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
      maxTouchPoints,
      ...(ble ? { bluetooth: {} } : {}),
    });
    return renderToStaticMarkup(
      <I18nProvider initialLocale="en">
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
    expect(html).not.toContain("BLE tip (macOS)");
    expect(html).not.toContain("Connect via macOS Bridge");
  });

  it("keeps the Bridge available on macOS", () => {
    const html = renderPanel(0, true);
    expect(html).toContain("BLE tip (macOS)");
    expect(html).toContain("Connect via macOS Bridge");
    expect(html).not.toContain("Get Bluefy on the App Store");
  });
});
