import fs from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { I18nProvider, MESSAGES, type MessageKey } from "../i18n";
import { COMMUNITY_FIRMWARES, SUPPORTED_MODELS } from "../lib/models";
import {
  PostFlashChecklist,
  postFlashRequiredStep,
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
      "postFlash.yfyCheckVersion",
      "postFlash.yfyCase",
      "postFlash.yfyIdentity",
      "postFlash.yfySettings",
      "postFlash.repair",
    ]);
    // A headset has no charging case, and a chime pack leaves the version number and the
    // settings alone (it writes only the sound partition).
    expect(postFlashSteps({ family: "yfy", headset: true, chimePackOnly: true })).toEqual([
      "postFlash.yfyReconnectHeadset",
      "postFlash.yfyChimePack",
      "postFlash.yfyIdentity",
      "postFlash.repair",
    ]);
    // Settings saved right before the update: the line points at the restore offer.
    expect(postFlashSteps({ family: "yfy", settingsSaved: true })).toEqual([
      "postFlash.yfyReconnect",
      "postFlash.yfyCheckVersion",
      "postFlash.yfyCase",
      "postFlash.yfyIdentity",
      "postFlash.yfySettingsSaved",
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
      { family: "yfy", settingsSaved: true },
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

    // Both settings lines name Hey Siri, which FlyCC calls Voice Control.
    expect(yfy).toContain(m["postFlash.yfySettings"].slice(0, 20));
    const saved = render(locale, { family: "yfy", settingsSaved: true });
    expect(saved).toContain(m["postFlashRestore.restoreBtn"]);
    expect(saved).toContain(m["tabs.firmware"]);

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
    // The restore offer exists only when the identity could be saved (storage may refuse),
    // so the line must not promise it.
    expect(en["postFlash.yfyIdentity"]).toMatch(/if Studio could save yours.*If no offer appears/);
    expect(en["postFlash.yfyIdentity"]).not.toMatch(/Studio saved yours/);
    // A chime pack is never asked to show a new version: that step is replaced, and the
    // reconnect line itself no longer mentions the version.
    for (const headset of [false, true]) {
      const full = postFlashSteps({ family: "yfy", headset });
      const chime = postFlashSteps({ family: "yfy", headset, chimePackOnly: true });
      expect(full).toContain("postFlash.yfyCheckVersion");
      expect(chime).not.toContain("postFlash.yfyCheckVersion");
      expect(chime).toContain("postFlash.yfyChimePack");
    }
    for (const key of ["postFlash.yfyReconnect", "postFlash.yfyReconnectHeadset"] as const) {
      expect(en[key]).not.toMatch(/build|version/i);
      expect(MESSAGES.zh[key]).not.toMatch(/版本/);
    }
    expect(en["postFlash.repair"]).toMatch(/^When to forget and re-pair:/);
    for (const key of ["postFlash.yfySettings", "postFlash.yfySettingsSaved"] as const) {
      expect(en[key]).toMatch(/Hey Siri \(Voice Control in FlyCC\)/);
      expect(MESSAGES.zh[key]).toMatch(/嘿 Siri（FlyCC 中的「语音唤醒」）/);
    }
    const zh = MESSAGES.zh;
    expect(zh["postFlash.yfyIdentity"]).toMatch(/蓝牙名称和序列号.*一键/);
    expect(zh["postFlash.repair"]).toMatch(/忽略设备并重新配对/);
    // Chinese is a translation, never the English text copied over.
    const keys = (Object.keys(en) as MessageKey[]).filter((k) => k.startsWith("postFlash."));
    expect(keys.length).toBe(16);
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

  describe("AirPods Max: Smart Case step after a flash", () => {
    it.each(["en", "zh"] as const)("shows the step on a Max success in %s, above the checklist", (locale) => {
      const m = MESSAGES[locale];
      for (const chimePackOnly of [false, true]) {
        const ctx: PostFlashContext = { family: "yfy", headset: true, chimePackOnly };
        expect(postFlashRequiredStep(ctx)).toBe("postFlash.maxSmartCase");
        const html = render(locale, ctx);
        expect(html).toContain('data-post-flash-required="postFlash.maxSmartCase"');
        expect(html).toContain("notice notice-warn");
        expect(html).toContain(m["postFlash.maxSmartCaseTitle"]);
        expect(html).toContain(m["postFlash.maxSmartCase"]);
        // It comes before the checklist, and the checklist is still there.
        expect(html.indexOf(m["postFlash.maxSmartCase"])).toBeLessThan(
          html.indexOf(m["postFlash.title"]),
        );
        expect(html.split("<li").length - 1).toBe(postFlashSteps(ctx).length);
      }
    });

    it.each(["en", "zh"] as const)("does not show it for earbuds in %s", (locale) => {
      const m = MESSAGES[locale];
      for (const ctx of [
        { family: "yfy" },
        { family: "yfy", chimePackOnly: true },
        { family: "hr" },
        { family: "huilian" },
      ] as PostFlashContext[]) {
        expect(postFlashRequiredStep(ctx), JSON.stringify(ctx)).toBeNull();
        const html = render(locale, ctx);
        expect(html).not.toContain("data-post-flash-required");
        expect(html).not.toContain(m["postFlash.maxSmartCase"]);
        expect(html).not.toContain(m["postFlash.maxSmartCaseTitle"]);
      }
    });

    it("says what to do and why, in both languages", () => {
      expect(MESSAGES.en["postFlash.maxSmartCase"]).toBe(
        "Put the AirPods Max in its Smart Case for a few seconds, then take it out. Until you do, the button, ANC and head detection may not respond.",
      );
      expect(MESSAGES.zh["postFlash.maxSmartCase"]).toMatch(/AirPods Max.*Smart Case.*按键.*降噪.*佩戴检测/);
      expect(MESSAGES.zh["postFlash.maxSmartCaseTitle"]).toMatch(/AirPods Max/);
    });

    it("covers every Max target Studio can flash, official and custom, single and L+R", () => {
      // Every catalog build for a Max model goes through the TigerBuilder (YFY) flash card,
      // whose success state passes headset = isMaxHeadset, and isMaxHeadset includes the
      // explicit model category.
      const maxModels = SUPPORTED_MODELS.filter((m) => m.category === "max");
      expect(maxModels.map((m) => m.id)).toEqual(["max-v3-tb"]);
      for (const model of maxModels) expect(model.chipset, model.id).toBe("airoha-yfy");
      const maxBuilds = COMMUNITY_FIRMWARES.filter((f) =>
        maxModels.some((m) => m.id === f.modelId),
      );
      expect(maxBuilds.length).toBeGreaterThan(0);
      // Official Max firmware comes from the FlyCC download or a local file; both are flashed
      // by the same card and end in the same two success states checked below.
      expect(maxBuilds.some((f) => f.bundledLeftUrl && f.bundledRightUrl)).toBe(true);
      expect(maxBuilds.some((f) => f.bundledUrl)).toBe(true);
      // No Max model is served by the HR or Huilian flash cards.
      for (const model of SUPPORTED_MODELS.filter((m) => m.chipset !== "airoha-yfy")) {
        expect(model.category, model.id).not.toBe("max");
      }

      const source = fs.readFileSync("src/tabs/FirmwareTab.tsx", "utf8");
      expect(source).toMatch(
        /const isMaxHeadset = Boolean\(\s*yfy\?\.settings\.isAirPodsMax \|\| view\?\.model\?\.category === "max",?\s*\)/,
      );
      // Both ways a flash finishes (commit straight away, or a staged commit) record it.
      const finishes =
        source.match(
          /phase: "done",\s*after: \{\s*headset: isMaxHeadset,\s*chimePackOnly: rofsOnly,\s*settingsSaved: settingsSavedRef\.current,/g,
        ) ?? [];
      expect(finishes.length).toBe(2);
      expect(source).toMatch(/<PostFlashChecklist\s+family="yfy"\s+headset=\{flash\.after\.headset\}/);
    });
  });
});
