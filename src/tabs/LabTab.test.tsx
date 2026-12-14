import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider, MESSAGES } from "../i18n";
import { YFY_NVKEY } from "../lib/yfy";
import { LabTab, nvkeyCautionKey } from "./LabTab";

const state = vi.hoisted(() => ({
  session: null,
  pending: {},
  fotaLock: false,
  logs: [],
  act: async () => undefined,
  toast: () => {},
  clearLogs: () => {},
  setTab: () => {},
}));
vi.mock("../session", () => ({
  useSession: () => state,
  asYfy: (s: unknown) => s,
  errorMessage: (e: unknown) => String(e),
}));

describe("Lab tab NVKEY 0xF204", () => {
  it.each(["en", "zh"] as const)(
    "labels the quick key as the AAC codec switch in %s",
    (locale) => {
      const html = renderToStaticMarkup(
        <I18nProvider initialLocale={locale}>
          <LabTab />
        </I18nProvider>,
      );
      const chip = html
        .split("<button")
        .find((part) => part.includes("0xF204"));
      expect(chip).toBeDefined();
      expect(chip).toContain(MESSAGES[locale]["lab.qkAacCodec"]);
      // The old label called this key the multipoint ("EMP") switch.
      expect(html).not.toMatch(/EMP enable|一拖二开关/);
    },
  );

  it("warns about the SBC fallback while the key is selected, and only then", () => {
    expect(nvkeyCautionKey(YFY_NVKEY.AAC_ENABLE)).toBe("lab.f204Notice");
    expect(nvkeyCautionKey(0xf203)).toBeNull();
    expect(nvkeyCautionKey(null)).toBeNull();
    expect(MESSAGES.en["lab.qkAacCodec"]).toBe("AAC codec");
    expect(MESSAGES.en["lab.f204Notice"]).toMatch(
      /AAC codec switch.*not the multipoint.*drops the earbuds to the SBC codec.*two-step confirmation/,
    );
    expect(MESSAGES.zh["lab.f204Notice"]).toMatch(/AAC.*SBC/);
  });
});
