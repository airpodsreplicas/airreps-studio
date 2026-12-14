import fs from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider, MESSAGES, type MessageKey } from "../i18n";
import { FirmwareTab } from "./FirmwareTab";

const state = vi.hoisted(() => ({ session: null, pending: {}, fotaLock: false }));
vi.mock("../session", () => ({
  useSession: () => state,
  errorMessage: (e: unknown) => String(e),
}));

const SOURCES = ["src/tabs/FirmwareTab.tsx", "src/components/HuilianExtras.tsx"];

describe("firmware tab and Huilian EQ panel messages are translated", () => {
  it("has no English-only toast, status or error literal left in the two files", () => {
    for (const file of SOURCES) {
      const lines = fs.readFileSync(file, "utf8").split("\n");
      const offenders = lines
        .map((line, i) => ({ line, n: i + 1 }))
        .filter(
          ({ line }) =>
            // A toast or status field, or a thrown error, given as a string or template literal.
            /\b(?:title|body|errorTitle|message|success):\s*["`]/.test(line) ||
            /new Error\(\s*["`]/.test(line),
        )
        .map(({ line, n }) => `${file}:${n} ${line.trim()}`);
      expect(offenders, file).toEqual([]);
    }
  });

  it("gives every new message a real Chinese translation", () => {
    const en = MESSAGES.en;
    const zh = MESSAGES.zh;
    const added = (Object.keys(en) as MessageKey[]).filter((key) =>
      /^(?:firmware\.(?:toast|status(?:Starting|Disconnected|Committ|Done|RofsNote|Cancelled)|err|dl|battery(?:Level|ReadAt|MissingDetail|LowDetail|NeedVerified)|yourEarbuds|listAnd)|hlEq\.)/.test(
        key,
      ),
    );
    // 60 on the firmware tab and 22 on the Huilian EQ panel.
    expect(added.filter((k) => k.startsWith("firmware.")).length).toBe(60);
    expect(added.filter((k) => k.startsWith("hlEq.")).length).toBe(22);
    for (const key of added) {
      // A pure "{label} {value}" pattern is the same in both languages.
      if (key === "firmware.batteryLevel") continue;
      expect(zh[key], key).not.toBe(en[key]);
      expect(zh[key], key).toMatch(/[一-鿿]/);
    }
  });

  it("renders the pre-flight checklist in Chinese with no English check text", () => {
    const render = (locale: "en" | "zh") =>
      renderToStaticMarkup(
        <I18nProvider initialLocale={locale}>
          <FirmwareTab />
        </I18nProvider>,
      ).replaceAll("&amp;", "&");
    const keys: MessageKey[] = [
      "firmware.checkBothBudsLinked",
      "firmware.connectFirst",
      "firmware.checkChipAb1571",
      "firmware.choosePackage",
      "firmware.checkSha",
    ];
    const en = render("en");
    const zh = render("zh");
    for (const key of keys) {
      expect(en, key).toContain(MESSAGES.en[key]);
      expect(zh, key).toContain(MESSAGES.zh[key]);
      expect(zh, key).not.toContain(MESSAGES.en[key]);
    }
    expect(en).toMatch(/Battery ≥ \d+% on both buds/);
    expect(zh).toMatch(/双耳电量均 ≥ \d+%/);
    expect(zh).not.toMatch(/Battery ≥/);
  });
});
