import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider, MESSAGES } from "../i18n";
import fs from "node:fs";
import { planYfyFlash } from "./flashGates";
import { parseFotaPackage } from "./fota";
import {
  COMMUNITY_FIRMWARES,
  SUPPORTED_MODELS,
  WITHHELD_FIRMWARES,
  isWithheldFirmwareSha,
} from "./models";

const state = vi.hoisted(() => ({ session: null, pending: {}, fotaLock: false }));
vi.mock("../session", () => ({
  useSession: () => state,
  errorMessage: (e: unknown) => String(e),
}));

const entry = (id: string) => {
  const found = COMMUNITY_FIRMWARES.find((f) => f.id === id);
  if (!found) throw new Error(`catalog entry ${id} is missing`);
  return found;
};

const catalogText = (id: string) => {
  const e = entry(id);
  return [
    e.version,
    e.notes,
    ...e.features,
    ...(e.releaseNotes ?? []).flatMap((s) => [s.title, ...s.items]),
  ].join("\n");
};

describe("firmware catalog honesty", () => {
  it("marks every remaining AB156x-family iCloud Connect beta as unconfirmed on hardware", () => {
    const betas = COMMUNITY_FIRMWARES.filter((f) => /-icloud-beta$/.test(f.id));
    expect(betas.map((f) => f.id).sort()).toEqual([
      "h20-20.125-icloud-beta",
      "h20-20.126-icloud-beta",
      "h230-230.5-icloud-beta",
      "s235-235.138-icloud-beta",
      "s45-45.153-icloud-beta",
    ]);
    for (const beta of betas) {
      expect(beta.experimental, beta.id).toBe(true);
      expect(beta.recommended, beta.id).toBeFalsy();
      expect(beta.advisories, beta.id).toContain("icloudBetaUnconfirmed");
      // The stronger wording that was already there stays.
      expect(beta.notes, beta.id).toMatch(/^Experimental Beta/);
    }
    for (const locale of ["en", "zh"] as const) {
      const text = MESSAGES[locale]["firmware.advisoryIcloudBeta"];
      expect(text).toMatch(/H25/);
      expect(text).toMatch(/S505/);
    }
    expect(MESSAGES.en["firmware.advisoryIcloudBeta"]).toMatch(
      /Not confirmed on real hardware.*withdrawn after a user reported problems/,
    );
  });

  it("keeps the S62 and S65 iCloud Connect betas out of the catalog and unflashable", async () => {
    expect(WITHHELD_FIRMWARES.map((f) => f.id).sort()).toEqual([
      "s62-62.15-icloud-beta",
      "s65-65.6-icloud-beta",
    ]);
    const listed = new Set(COMMUNITY_FIRMWARES.map((f) => f.id));
    const plan = (headerSha256: string, hasLeftRightPair: boolean) =>
      planYfyFlash({
        deviceProject: "S62",
        packageProject: "S62",
        isMaxHeadset: false,
        isDeviceAb1562: true,
        partnerLinked: true,
        hasLeftRightPair,
        fileName: "local_fota.bin",
        pkg: { version: "V31.6.62.15", targetBoard: null },
        packageWithheld: isWithheldFirmwareSha(headerSha256),
      });
    for (const held of WITHHELD_FIRMWARES) {
      expect(listed.has(held.id), held.id).toBe(false);
      // The official and chime packages for the same project stay listed.
      expect(
        COMMUNITY_FIRMWARES.some(
          (f) => f.targetProject === held.targetProject && /-ultra-chimes$/.test(f.id),
        ),
        held.id,
      ).toBe(true);
      // The files stay on disk and still match the recorded hashes.
      for (const [url, sha] of [
        [held.bundledLeftUrl, held.sha256],
        [held.bundledRightUrl, held.rightSha256],
      ] as const) {
        const rel = url!.split("?")[0].replace(/^\.\//, "");
        const parsed = await parseFotaPackage(
          new Uint8Array(fs.readFileSync(`public/${rel}`)),
        );
        expect(parsed.headerSha256, rel).toBe(sha);
        expect(parsed.targetProject, rel).toBe(held.targetProject);
        // A saved copy loaded as a local file, alone or as half of a pair, is refused.
        expect(isWithheldFirmwareSha(parsed.headerSha256.toUpperCase()), rel).toBe(true);
        expect(plan(parsed.headerSha256, false), rel).toMatchObject({
          ok: false,
          refusal: "withheld-build",
        });
        expect(plan(parsed.headerSha256, true), rel).toMatchObject({
          ok: false,
          refusal: "withheld-build",
        });
      }
    }
    // A listed pair for the same earbuds is not caught by the withheld check.
    const chimes = entry("s62-62.15-ultra-chimes");
    expect(isWithheldFirmwareSha(chimes.sha256)).toBe(false);
    expect(isWithheldFirmwareSha(chimes.rightSha256)).toBe(false);
    expect(isWithheldFirmwareSha(null)).toBe(false);
    expect(plan(chimes.sha256!, true)).toEqual({
      ok: true,
      route: "left-right-pair",
      dualCup: false,
    });
    for (const locale of ["en", "zh"] as const) {
      expect(MESSAGES[locale]["firmware.gateWithheldBuild"].length).toBeGreaterThan(10);
    }
  });

  it("flags S605 ULTRA as emulation-only and lists its directional volume clicks", () => {
    const s605 = entry("s605-605.27-ultra");
    expect(s605.experimental).toBe(true);
    expect(s605.advisories).toContain("emulationOnly");
    expect(s605.notes).toMatch(/directional up\/down volume clicks/i);
    expect(s605.features).toContain("Directional up/down volume clicks");
    expect(s605.chimePreviews?.map((c) => c.label)).toEqual(
      expect.arrayContaining(["Volume click", "Volume max", "Volume min"]),
    );
    // Same ROFS image as the S865 and S705 ULTRA builds, so the same previews apply.
    expect(s605.activePartitions?.rofs?.sha256).toBe(
      entry("s865-865.10-ultra").activePartitions?.rofs?.sha256,
    );
  });

  it("keeps the arcade build listed but says its chimes predate the fixes and play louder", () => {
    const arcade = entry("s865-865.10-arcade");
    expect(arcade.bundledUrl).toBeTruthy();
    expect(arcade.advisories).toContain("arcadeLoudChimes");
    expect(MESSAGES.en["firmware.advisoryArcadeChimes"]).toMatch(
      /before the chime fixes.*without a lead-in.*7 dB louder/,
    );
  });

  it("no longer credits ULTRA with stock properties or unmeasured figures", () => {
    for (const id of [
      "s865-865.10-ultra",
      "s705-705.59-ultra",
      "s605-605.27-ultra",
    ]) {
      const text = catalogText(id);
      expect(text, id).not.toMatch(/no idle hiss/i);
      expect(text, id).not.toMatch(/no more digital buzz/i);
      expect(text, id).not.toMatch(/gentler/i);
      expect(text, id).not.toMatch(/-1\.5 dB/);
      expect(text, id).not.toMatch(/16 chimes/);
    }
    // Where the 1.5 dB figure is still mentioned it is described as a build step.
    expect(catalogText("s865-865.10-ultra")).toMatch(
      /lowers the non-slider chimes by 1\.5 dB as one of its steps; that is not a measured difference/,
    );
    for (const model of SUPPORTED_MODELS) {
      expect(
        model.capabilities.liveTranslationNote ?? "",
        model.id,
      ).not.toMatch(/16 chimes/);
    }
    expect(
      SUPPORTED_MODELS.find((m) => m.id === "pro3-v7-tb")?.capabilities
        .liveTranslationNote,
    ).toMatch(/upgrades 14 chimes/);
  });

  it("describes the popup-only build as the fallback without the pairing module", () => {
    const patched = entry("s865-865.10-patched");
    expect(patched.advisories).toContain("patchedFallback");
    expect(patched.notes).toMatch(/without the iCloud Connect pairing module/);
    expect(MESSAGES.en["firmware.advisoryPatchedFallback"]).toMatch(
      /fallback if ULTRA misbehaves.*without the iCloud Connect pairing module/,
    );
  });

  it("shows the advisories on the catalog rows in both languages", async () => {
    const { FirmwareTab } = await import("../tabs/FirmwareTab");
    for (const locale of ["en", "zh"] as const) {
      const html = renderToStaticMarkup(
        createElement(I18nProvider, {
          initialLocale: locale,
          children: createElement(FirmwareTab),
        }),
      );
      const count = (key: keyof typeof MESSAGES.en) =>
        html.split(MESSAGES[locale][key].slice(0, 12)).length - 1;
      expect(count("firmware.advisoryIcloudBeta"), locale).toBe(5);
      // The withheld S62 and S65 betas are not rendered anywhere.
      expect(html, locale).not.toMatch(/62\.15\.ULTRA_ICLOUD|65\.6\.ULTRA_ICLOUD/);
      // Their chime packs still are.
      expect(html, locale).toMatch(/V31\.6\.62\.15\.ULTRA(?!_ICLOUD)/);
      expect(html, locale).toMatch(/V31\.6\.65\.6\.ULTRA(?!_ICLOUD)/);
      expect(count("firmware.advisoryEmulationOnly"), locale).toBe(1);
      expect(count("firmware.advisoryArcadeChimes"), locale).toBe(1);
      expect(count("firmware.advisoryPatchedFallback"), locale).toBe(1);
    }
  });
});
