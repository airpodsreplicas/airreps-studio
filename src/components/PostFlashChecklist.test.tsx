import fs from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider, MESSAGES, type MessageKey } from "../i18n";
import {
  PostFlashChecklist,
  postFlashSteps,
  type PostFlashContext,
} from "./PostFlashChecklist";

const render = (locale: "en" | "zh", ctx: PostFlashContext) =>
  renderToStaticMarkup(
    <I18nProvider initialLocale={locale}>
      <PostFlashChecklist {...ctx} />
    </I18nProvider>,
  )
    .replaceAll("&quot;", '"')
    .replaceAll("&#x27;", "'")
    .replaceAll("&amp;", "&");

describe("post-flash checklist", () => {
  it("tailors the steps to the vendor family and to what was flashed", () => {
    expect(postFlashSteps({ family: "yfy" })).toEqual([
      "postFlash.yfyReconnect",
      "postFlash.yfyCase",
      "postFlash.yfyIdentity",
      "postFlash.yfySettings",
      "postFlash.repair",
    ]);
    // A headset has no charging case, and a chime pack leaves the version number alone.
    expect(postFlashSteps({ family: "yfy", headset: true, chimePackOnly: true })).toEqual([
      "postFlash.yfyReconnectHeadset",
      "postFlash.yfyChimePack",
      "postFlash.yfyIdentity",
      "postFlash.yfySettings",
      "postFlash.repair",
    ]);
    expect(postFlashSteps({ family: "hr" })).toEqual([
      "postFlash.hrReconnect",
      "postFlash.hrRestore",
      "postFlash.repair",
    ]);
    // Nothing in the app restores a Huilian name, so that family gets no restore step.
    expect(postFlashSteps({ family: "huilian" })).toEqual([
      "postFlash.huilianCase",
      "postFlash.huilianReconnect",
      "postFlash.repair",
    ]);
  });

  it.each(["en", "zh"] as const)("renders every step in %s with the real labels filled in", (locale) => {
    const m = MESSAGES[locale];
    const cases: PostFlashContext[] = [
      { family: "yfy" },
      { family: "yfy", headset: true, chimePackOnly: true },
      { family: "hr" },
      { family: "huilian" },
    ];
    for (const ctx of cases) {
      const html = render(locale, ctx);
      expect(html).toContain(m["postFlash.title"]);
      expect(html).toContain(`data-post-flash="${ctx.family}"`);
      expect(html.split("<li").length - 1).toBe(postFlashSteps(ctx).length);
      // No placeholder is left unfilled.
      expect(html).not.toMatch(/\{[a-z]+\}/i);
      // Every family is told when to forget and re-pair.
      expect(html).toContain(m["postFlash.repair"]);
    }

    const yfy = render(locale, { family: "yfy" });
    // The name may reset, and the one-click restore is on the Identity tab.
    expect(yfy).toContain(m["tabs.identity"]);
    expect(yfy).toContain(m["common.restore"]);
    expect(yfy).toContain(m["backup.title"]);
    expect(yfy).toContain(m["tabs.controls"]);

    const hr = render(locale, { family: "hr" });
    expect(hr).toContain(m["hrFota.backupSavedTitle"]);
    expect(hr).toContain(m["common.restore"]);

    const huilian = render(locale, { family: "huilian" });
    expect(huilian).not.toContain(m["tabs.identity"]);
  });

  it("says what the brief asks for, in both languages", () => {
    const en = MESSAGES.en;
    expect(en["postFlash.yfyReconnect"]).toMatch(/restart on their own.*15 seconds.*connect to Studio again/);
    expect(en["postFlash.yfyIdentity"]).toMatch(/can reset the Bluetooth name and serial.*one-click/);
    expect(en["postFlash.repair"]).toMatch(/^When to forget and re-pair:/);
    const zh = MESSAGES.zh;
    expect(zh["postFlash.yfyIdentity"]).toMatch(/蓝牙名称和序列号.*一键/);
    expect(zh["postFlash.repair"]).toMatch(/忽略设备并重新配对/);
    // Chinese is a translation, never the English text copied over.
    const keys = (Object.keys(en) as MessageKey[]).filter((k) => k.startsWith("postFlash."));
    expect(keys.length).toBe(12);
    for (const key of keys) {
      expect(zh[key], key).not.toBe(en[key]);
      expect(zh[key], key).toMatch(/[一-鿿]/);
    }
  });

  it("is part of the success state of all three flash cards", () => {
    const wired: Array<[string, RegExp]> = [
      ["src/tabs/FirmwareTab.tsx", /<PostFlashChecklist\s+family="yfy"/],
      ["src/components/HrFotaCard.tsx", /<PostFlashChecklist family="hr" \/>/],
      ["src/components/HuilianFotaCard.tsx", /<PostFlashChecklist family="huilian" \/>/],
    ];
    for (const [file, tag] of wired) {
      const source = fs.readFileSync(file, "utf8");
      const done = source.indexOf('{flash.phase === "done" && (');
      const error = source.indexOf('{flash.phase === "error" && (', done);
      expect(done, file).toBeGreaterThan(0);
      expect(error, file).toBeGreaterThan(done);
      // The checklist sits inside the "done" block, before the error block starts.
      expect(source.slice(done, error), file).toMatch(tag);
    }
  });
});
