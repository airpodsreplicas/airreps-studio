import { describe, expect, it } from "vitest";
import {
  LOCALE_STORAGE_KEY,
  MESSAGES,
  detectInitialLocale,
  translate,
  type Locale,
  type MessageKey,
} from "./i18n";

function extractPlaceholders(s: string): string[] {
  const matches = s.match(/\{[a-zA-Z0-9_]+\}/g) ?? [];
  return Array.from(new Set(matches)).sort();
}

describe("i18n dictionary & helpers", () => {
  const enKeys = Object.keys(MESSAGES.en) as MessageKey[];
  const zhKeys = Object.keys(MESSAGES.zh) as MessageKey[];

  it("has a non-empty zh translation for every en key (and matching key sets)", () => {
    expect(enKeys.length).toBeGreaterThan(200);
    expect(zhKeys.length).toBe(enKeys.length);

    for (const key of enKeys) {
      const enVal = MESSAGES.en[key];
      const zhVal = MESSAGES.zh[key];
      expect(typeof enVal, `en[${key}] should be a string`).toBe("string");
      expect(enVal.trim().length, `en[${key}] should be non-empty`).toBeGreaterThan(0);
      expect(typeof zhVal, `zh[${key}] should be a string`).toBe("string");
      expect(zhVal.trim().length, `zh[${key}] should be non-empty`).toBeGreaterThan(0);
    }
  });

  it("preserves interpolation placeholders identically between en and zh", () => {
    for (const key of enKeys) {
      const enParams = extractPlaceholders(MESSAGES.en[key]);
      const zhParams = extractPlaceholders(MESSAGES.zh[key]);
      expect(zhParams, `Placeholder mismatch for key "${key}"`).toEqual(enParams);
    }
  });

  it("interpolates parameters and falls back cleanly on unknown locale or key", () => {
    expect(translate("en", "eq.slot", { n: 2 })).toBe("Slot 2");
    expect(translate("zh", "eq.slot", { n: 2 })).toBe("槽位 2");

    // Unknown locale falls back to en
    expect(
      translate("fr" as Locale, "connect.connectEarbuds"),
    ).toBe(MESSAGES.en["connect.connectEarbuds"]);

    // Unknown key returns the key itself
    expect(
      translate("zh", "nonexistent.key" as MessageKey),
    ).toBe("nonexistent.key");
  });

  it("detects initial locale from storage first, then navigator language, defaulting to en", () => {
    const mkStorage = (val: string | null) => ({
      getItem: (k: string) => (k === LOCALE_STORAGE_KEY ? val : null),
    });

    expect(
      detectInitialLocale({
        storage: mkStorage("zh"),
        navigatorLanguage: "en-US",
      }),
    ).toBe("zh");

    expect(
      detectInitialLocale({
        storage: mkStorage("en"),
        navigatorLanguage: "zh-CN",
      }),
    ).toBe("en");

    expect(
      detectInitialLocale({
        storage: mkStorage(null),
        navigatorLanguage: "zh-CN",
      }),
    ).toBe("zh");

    expect(
      detectInitialLocale({
        storage: mkStorage(null),
        navigatorLanguage: "zh-Hans-SG",
      }),
    ).toBe("zh");

    expect(
      detectInitialLocale({
        storage: mkStorage(null),
        navigatorLanguage: "",
        navigatorLanguages: ["zh-TW", "en-US"],
      }),
    ).toBe("zh");

    expect(
      detectInitialLocale({
        storage: mkStorage(null),
        navigatorLanguage: "en-GB",
      }),
    ).toBe("en");

    // Gracefully handles storage throwing
    expect(
      detectInitialLocale({
        storage: {
          getItem: () => {
            throw new Error("SecurityError");
          },
        },
        navigatorLanguage: "zh-CN",
      }),
    ).toBe("zh");
  });

  it("describes press sensitivity as higher % = lighter press, default 75%", () => {
    // Verified on Pro 3 V7 TB: 1% = firmest press, 100% = lightest press.
    expect(MESSAGES.en["controls.firm"]).toBe("Firm");
    expect(MESSAGES.en["controls.light"]).toBe("Light");
    for (const locale of ["en", "zh"] as const) {
      expect(MESSAGES[locale]["controls.pressSensDesc"]).toContain("75%");
    }
    expect(MESSAGES.en["controls.pressSensDesc"]).toMatch(/Higher % = more sensitive/);
    expect(MESSAGES.zh["controls.pressSensDesc"]).toContain("数值越高越灵敏");
  });

  it("localizes the Controls tab extras (no English-only labels)", () => {
    const keys: MessageKey[] = [
      "extras.leftBud",
      "extras.rightBud",
      "extras.headDetection",
      "extras.inEarSensDesc",
      "extras.hrSensDesc",
      "extras.infoCharging",
      "extras.hearingVoiceBoost",
    ];
    for (const key of keys) {
      expect(MESSAGES.zh[key], key).not.toBe(MESSAGES.en[key]);
    }
    expect(translate("zh", "extras.infoCharging", { sides: "L / R" })).toBe("充电中 L / R");
  });

  it("uses idiomatic Simplified Chinese AirReps terminology", () => {
    expect(MESSAGES.zh["chipset.tigerbuilder"]).toBe("悦虎 (TigerBuilder)");
    expect(MESSAGES.zh["chipset.huilian"]).toBe("慧联 (Huilian)");
    expect(MESSAGES.zh["chipset.hr"]).toBe("洛达 HR (BullSuper)");
    expect(MESSAGES.zh["controls.ancFull"]).toBe("主动降噪 (ANC)");
    expect(MESSAGES.zh["controls.transparency"]).toBe("通透模式");
    expect(MESSAGES.zh["controls.adaptive"]).toBe("自适应音频");
    expect(MESSAGES.zh["controls.ancOff"]).toBe("关闭");
    expect(MESSAGES.zh["controls.popupTitle"]).toBe("iOS 弹窗");
    expect(MESSAGES.zh["controls.caseChime"]).toBe("充电仓提示音");
    expect(MESSAGES.zh["controls.inEarDetection"]).toBe("入耳检测");
    expect(MESSAGES.zh["controls.multipoint"]).toBe("一拖二 / 多设备连接");
    expect(MESSAGES.zh["controls.icloudConnect"]).toBe("iCloud 无缝切换");
    expect(MESSAGES.zh["firmware.flashFirmware"]).toBe("刷入固件");
    expect(MESSAGES.zh["firmware.checkOfficialUpdate"]).toBe("检查官方固件更新");
    expect(MESSAGES.zh["firmware.verifySha256"]).toBe("校验 SHA-256");
    expect(MESSAGES.zh["connect.connectEarbuds"]).toBe("连接耳机");
    expect(MESSAGES.zh["hrFota.macBridge"]).toBe("macOS 蓝牙桥接");
    expect(MESSAGES.zh["tabs.eq"]).toBe("均衡器 (EQ)");
    expect(MESSAGES.zh["extras.hearingTitle"]).toBe("听力辅助 (助听)");
    expect(MESSAGES.zh["controls.gameMode"]).toBe("低延迟 / 游戏模式");
  });
});
