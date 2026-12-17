import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider, MESSAGES } from "../i18n";
import {
  BluetrumClient,
  BluetrumDemoTransport,
  type BluetrumDeviceInfo,
  type BluetrumSettings,
} from "../lib/bluetrum";
import { parseBluetrumFotPackage } from "../lib/bluetrumFota";
import { BluetrumControls, BluetrumHeroStatus, formatTrimDb } from "./BluetrumExtras";
import { BluetrumFotaCard, buildDemoBluetrumFot } from "./BluetrumFotaCard";
import { CHIP_THEME, familyOf } from "./Chipset";
import type { BluetrumSession } from "../session";

const state = vi.hoisted(() => ({
  session: null as unknown,
  pending: {} as Record<string, boolean>,
  act: async () => undefined,
  toast: () => {},
  setFotaLock: () => {},
  patchBluetrumSettings: () => {},
  patchBluetrumInfo: () => {},
}));
vi.mock("../session", () => ({
  useSession: () => state,
  asBluetrum: (s: unknown) => s,
  errorMessage: (e: unknown) => String(e),
}));

const render = (locale: "en" | "zh", node: React.ReactNode) =>
  renderToStaticMarkup(<I18nProvider initialLocale={locale}>{node}</I18nProvider>);

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const buttonWith = (html: string, label: string) =>
  html.split("<button").find((b) => b.includes(escapeHtml(label))) ?? "";

async function demoSession(
  patch: { info?: Partial<BluetrumDeviceInfo>; settings?: Partial<BluetrumSettings> } = {},
): Promise<BluetrumSession> {
  const bt = new BluetrumClient(new BluetrumDemoTransport());
  const { info, settings } = await bt.handshakeAndRead();
  await bt.close();
  return {
    id: 1,
    kind: "demo",
    transportName: "demo",
    demoProfile: "bluetrum-pro3-se",
    connectedAt: 0,
    chipset: "bluetrum",
    bt,
    info: { ...info, ...patch.info },
    settings: { ...settings, ...patch.settings },
  };
}

describe("Bluetrum chipset theme", () => {
  it("has its own violet accent, distinct from TB, Huilian and HR", () => {
    const bt = CHIP_THEME.bluetrum;
    expect(bt.icon).toBe("./chips/bluetrum.svg");
    expect(bt.badge).toBe("badge-bt");
    for (const other of ["airoha-yfy", "huilian", "airoha-hr"] as const) {
      expect(CHIP_THEME[other].color).not.toBe(bt.color);
    }
    expect(familyOf("bluetrum")).toBe("bluetrum");
    expect(familyOf("hr")).toBe("airoha-hr");
  });

  it("formats ANC trims as signed 0.2 dB steps", () => {
    expect(formatTrimDb(0)).toBe("0.0 dB");
    expect(formatTrimDb(30)).toBe("+6.0 dB");
    expect(formatTrimDb(-30)).toBe("−6.0 dB");
    expect(formatTrimDb(3)).toBe("+0.6 dB");
  });
});

describe("Bluetrum hero status", () => {
  it("shows the TWS link and never a fake battery percentage", async () => {
    const s = await demoSession();
    for (const locale of ["en", "zh"] as const) {
      const html = render(locale, <BluetrumHeroStatus info={s.info} />);
      expect(html, locale).toContain(MESSAGES[locale]["bt.twsLinked"]);
      expect(html, locale).toContain(MESSAGES[locale]["bt.batteryNotOverSpp"]);
      expect(html, locale).not.toMatch(/\d+%/);
    }
    const unlinked = render("en", <BluetrumHeroStatus info={{ ...s.info, twsConnected: false }} />);
    expect(unlinked).toContain(MESSAGES.en["bt.twsNotLinked"]);
  });
});

describe("Bluetrum controls", () => {
  it("offers Off / ANC / Transparency, RAM-only notes and the call mic card", async () => {
    const s = await demoSession();
    state.session = s;
    const html = render("en", <BluetrumControls session={s} />);
    expect(html).toContain(MESSAGES.en["controls.ancOff"]);
    expect(html).toContain(MESSAGES.en["controls.ancOn"]);
    expect(html).toContain(MESSAGES.en["controls.transparency"]);
    expect(html).toContain(MESSAGES.en["bt.ancRamNote"]);
    expect(html).toContain(MESSAGES.en["bt.aecTitle"]);
    expect(html).toContain(MESSAGES.en["bt.aecRamNote"]);
    // Trims only make sense while ANC or Transparency is on.
    expect(html).toContain(MESSAGES.en["bt.trimNeedsMode"]);
    const sliders = html.match(/<input type="range"[^>]*>/g) ?? [];
    const trimSliders = sliders.filter((x) => x.includes('min="-30"'));
    expect(trimSliders).toHaveLength(2);
    for (const sl of trimSliders) expect(sl).toMatch(/disabled/);
    // Nothing changed yet, so Apply stays off.
    expect(buttonWith(html, MESSAGES.en["bt.aecApply"])).toMatch(/disabled/);
  });

  it("enables trims in ANC mode and hides unsupported sections honestly", async () => {
    const s = await demoSession({ settings: { ancMode: "anc" } });
    const html = render("en", <BluetrumControls session={s} />);
    const trimSliders = (html.match(/<input type="range"[^>]*>/g) ?? []).filter((x) =>
      x.includes('min="-30"'),
    );
    expect(trimSliders).toHaveLength(2);
    for (const sl of trimSliders) expect(sl).not.toMatch(/disabled/);

    const bare = await demoSession({
      info: { ancSupported: false, aecSupported: false },
      settings: { aec: null },
    });
    const bareHtml = render("zh", <BluetrumControls session={bare} />);
    expect(bareHtml).toContain(MESSAGES.zh["bt.ancUnsupported"]);
    expect(bareHtml).toContain(MESSAGES.zh["bt.aecUnsupported"]);
  });
});

describe("Bluetrum FOT card", () => {
  it("builds a demo package that passes the real validator", async () => {
    const pkg = await parseBluetrumFotPackage(buildDemoBluetrumFot(4096));
    expect(pkg.valid).toBe(true);
    expect(pkg.chipMagic).toBe("ZOOM");
    expect(pkg.headerCrcValid).toBe(true);
  });

  it("shows risks and keeps Flash blocked until a package is loaded", async () => {
    const s = await demoSession({
      info: {
        fot: {
          versionCode: 0x0010,
          versionLabel: "v0.16 (0x0010)",
          features: 0x0001,
          superTws: true,
          connectState: 0x0001,
          twsConnected: true,
          edrAddress: null,
        },
      },
    });
    state.session = s;
    for (const locale of ["en", "zh"] as const) {
      const html = render(locale, <BluetrumFotaCard />);
      expect(html, locale).toContain(MESSAGES[locale]["btFota.riskNoRollback"]);
      expect(html, locale).toContain(MESSAGES[locale]["btFota.riskWriteOnly"]);
      expect(html, locale).toContain("FOT_SUPER_TWS");
      expect(buttonWith(html, MESSAGES[locale]["btFota.flashBtn"]), locale).toMatch(/disabled/);
      // The confirmation can't be ticked before a valid package exists.
      expect(html).toMatch(/<input type="checkbox"[^>]*disabled/);
      // Demo sessions get a synthetic package for QA.
      expect(html, locale).toContain(MESSAGES[locale]["btFota.loadDemo"]);
    }
  });

  it("renders nothing for other chipsets", () => {
    state.session = { chipset: "hr" };
    expect(render("en", <BluetrumFotaCard />)).toBe("");
  });

  it("resolves AirPods generation automatically from Apple PnP/BLE metadata and stays neutral without it", async () => {
    const { describeSession } = await import("../deviceView");
    const neutral = describeSession(await demoSession());
    expect(neutral.model).toBeNull();
    expect(neutral.modelName).toBe("Bluetrum earbuds");
    expect(neutral.image).toBe("./buds/airpods.svg");

    const pro3 = describeSession(
      await demoSession({ info: { appleProductId: 0x2027, modelNumber: "A3065" } }),
    );
    expect(pro3.modelName).toBe("AirPods Pro 3 (Bluetrum)");
    expect(pro3.image).toBe("./buds/airpods-pro-3.png");
    expect(pro3.modelNumber).toBe("A3065");

    const pro2Usbc = describeSession(
      await demoSession({ info: { appleProductId: 0x2024 } }),
    );
    expect(pro2Usbc.modelName).toBe("AirPods Pro 2 USB-C (Bluetrum)");
    expect(pro2Usbc.image).toBe("./buds/airpods-pro-2.png");
    expect(pro2Usbc.modelNumber).toBe("A3048");

    const pro2Lightning = describeSession(
      await demoSession({ info: { appleProductId: 0x2014 } }),
    );
    expect(pro2Lightning.modelName).toBe("AirPods Pro 2 (Bluetrum)");
    expect(pro2Lightning.image).toBe("./buds/airpods-pro-2.png");

    const ap4 = describeSession(
      await demoSession({ info: { appleProductId: 0x201b } }),
    );
    expect(ap4.modelName).toBe("AirPods 4 (Bluetrum)");
    expect(ap4.image).toBe("./buds/airpods-4.png");
  });
});
