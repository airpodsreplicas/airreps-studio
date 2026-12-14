import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider, MESSAGES } from "../i18n";
import { HuilianCustomEqFlashPanel, HuilianEqCapsRetry } from "./HuilianExtras";

const state = vi.hoisted(() => ({
  session: null,
  pending: {} as Record<string, boolean>,
  act: async () => undefined,
  toast: () => {},
}));
vi.mock("../session", () => ({
  useSession: () => state,
  errorMessage: (e: unknown) => String(e),
}));

const render = (locale: "en" | "zh", node: React.ReactNode) =>
  renderToStaticMarkup(<I18nProvider initialLocale={locale}>{node}</I18nProvider>);

const saveButton = (html: string, label: string) =>
  html.split("<button").find((b) => b.includes(label)) ?? "";

describe("Huilian Save to Flash capability read", () => {
  it("offers the read again, in both languages, when it got no answer", () => {
    for (const locale of ["en", "zh"] as const) {
      const html = render(locale, <HuilianEqCapsRetry onRetry={() => {}} />);
      expect(html, locale).toContain(MESSAGES[locale]["eq.hlCustomCapsLost"]);
      expect(html, locale).toContain(MESSAGES[locale]["eq.hlCustomRecheck"]);
      expect(html, locale).toMatch(/<button[^>]*type="button"/);
    }
    expect(MESSAGES.zh["eq.hlCustomCapsLost"]).not.toBe(MESSAGES.en["eq.hlCustomCapsLost"]);
    // The retry button shows that the read is running and cannot be pressed twice.
    const busy = render("en", <HuilianEqCapsRetry loading onRetry={() => {}} />);
    expect(saveButton(busy, MESSAGES.en["eq.hlCustomRecheck"])).toMatch(/disabled/);
  });

  it("keeps the panel up with Save off while the capability list is not there yet", () => {
    // Before the read returns the panel is shown with Save disabled and no retry notice:
    // the notice is for a read that failed, not for one still running.
    const html = render("en", <HuilianCustomEqFlashPanel />);
    expect(html).toContain(MESSAGES.en["hlEq.flashEyebrow"]);
    expect(saveButton(html, MESSAGES.en["hlEq.saveToFlash"])).toMatch(/disabled/);
    expect(html).not.toContain(MESSAGES.en["eq.hlCustomCapsLost"]);
  });
});
