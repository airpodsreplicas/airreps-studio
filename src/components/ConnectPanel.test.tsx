import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider, MESSAGES, type Locale } from "../i18n";
import { IOS_CHECKLIST, IOS_CHECKLIST_WHY } from "./IosConnectChecklist";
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
    // Without Bluetooth the main action is Bluefy itself, plus the link to open in it.
    expect(html).toContain("Get Bluefy (free)");
    expect(html).toContain("https://studio.airpodsreplicas.com");
    expect(html).not.toContain("Connect via macOS Bridge");
  });

  it("offers BLE without Mac instructions in a Bluetooth-enabled iPad browser", () => {
    const html = renderPanel(5, true);
    expect(html).toContain("Connect via BLE (Beta)");
    expect(html).not.toContain("macOS");
    // The main action opens the full list: in Bluefy the filtered one never found earbuds.
    expect(html).toContain("Find my earbuds");
    expect(html).toContain("pick the row with the earbuds’ name");
    expect(html).not.toContain("Show all devices");
    expect(html).not.toContain("Lists only devices that look like earbuds.");
  });

  it("limits Chinese macOS Bridge guidance to Macs", () => {
    expect(renderPanel(5, true, "zh")).not.toContain("macOS");
    expect(renderPanel(0, true, "zh")).toContain("macOS 上老款 AB1562AE");
  });

  it("keeps the Bridge available on macOS", () => {
    const html = renderPanel(0, true);
    expect(html).toContain("BLE tip (macOS)");
    expect(html).toContain("Connect via macOS Bridge");
    expect(html).not.toContain("Get Bluefy (free)");
    // Computers keep the full device list and no filtered-list hint.
    expect(html).not.toContain("Show all devices");
  });

  it.each(["en", "zh"] as const)(
    "shows the iPhone checklist in Bluefy and in the no-Bluetooth card (%s)",
    (locale) => {
      const m = MESSAGES[locale];
      for (const ble of [true, false]) {
        const html = renderPanel(5, ble, locale);
        for (const { titleKey, bodyKey } of IOS_CHECKLIST) {
          expect(html, `${titleKey} ble=${ble}`).toContain(m[titleKey]);
          expect(html, `${bodyKey} ble=${ble}`).toContain(m[bodyKey]);
        }
        for (const key of IOS_CHECKLIST_WHY) expect(html, `${key} ble=${ble}`).toContain(m[key]);
        expect(html).toContain("data-ios-connect-prep");
      }
      // Never on a Mac.
      const mac = renderPanel(0, true, locale);
      expect(mac).not.toContain("data-ios-connect-prep");
      expect(mac).not.toContain(m["connect.iosTilePickBody"]);
    },
  );
});
