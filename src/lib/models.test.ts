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
  S705_ULTRA_V170_BUILD,
  S865_ULTRA_V170_BUILD,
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
    // The sibling build is pulled pending verification. The symptom seen after it was later
    // traced to the case-state reset after every Max flash, so the line neither calls it
    // damage nor promises the build back.
    const en = MESSAGES.en["firmware.advisoryIcloudBeta"];
    expect(en).toMatch(
      /^Not confirmed on real hardware\..*pulled pending verification\. One headset lost its button, ANC and head detection after that build\. A community report later traced that to the case-state reset that follows every Max flash, which the case step fixes\. That build stays unavailable until it has been re-tested on an H25 with the case step\.$/,
    );
    expect(en).not.toMatch(/lasting|damage|did not restore|will return|coming back/i);
    const zh = MESSAGES.zh["firmware.advisoryIcloudBeta"];
    expect(zh).toMatch(/暂停提供.*等待验证.*按键.*降噪.*佩戴检测.*社区报告.*入盒状态重置.*Smart Case.*仍不提供/);
    expect(zh).not.toMatch(/无法恢复|损坏|刷回原厂固件后也没有恢复/);
  });

  it("says plainly what the chime and name packs contain and that they have no iCloud Connect", () => {
    const expected: Record<string, string> = {
      "h25-25.13-ultra-chimes": "chimesAndNameOnly",
      "s505-505.190-ultra-chimes": "chimesAndNameOnly",
      "s62-62.15-ultra-chimes": "chimesAndNameOnly",
      "s65-65.6-ultra-chimes": "chimesAndNameOnly",
      "s45-45.153-ultra-chimes": "chimesAndNameOnly",
      "s235-235.138-ultra-chimes": "chimesAndNameOnly",
      "h230-230.5-ultra-chimes-fs": "chimesOnly",
      "h20-20.126-ultra-chimes-fs": "chimesOnly",
      "huilian-h2sultra-ultra-chimes": "chimesOnly",
      "huilian-h2spro-ultra-chimes": "chimesOnly",
      "huilian-a10-ultra-chimes": "chimesOnly",
      "huilian-a8-ultra-chimes": "chimesOnly",
      "huilian-a6pro-ultra-chimes": "chimesOnly",
      "h230-230.5-ultra-name": "nameFixOnly",
      "h20-20.126-ultra-name": "nameFixOnly",
      "h20-20.125-ultra-name": "nameFixOnly",
    };
    // Every pack that carries the ULTRA tag without the pairing module is covered:
    // nothing named "chimes" or "name" is left without the line.
    const packs = COMMUNITY_FIRMWARES.filter((f) =>
      /-ultra-(?:chimes|name)(?:-fs)?$/.test(f.id),
    );
    expect(packs.map((f) => f.id).sort()).toEqual(Object.keys(expected).sort());
    for (const pack of packs) {
      expect(pack.advisories, pack.id).toEqual([expected[pack.id]]);
      expect(pack.features, pack.id).toContain("Does not include iCloud Connect");
      expect(pack.version, pack.id).toMatch(/ULTRA/);
      // The pack's own text never claims the feature.
      expect(
        [pack.notes, ...pack.features.filter((f) => !/^Does not include/.test(f))].join("\n"),
        pack.id,
      ).not.toMatch(/iCloud Connect|MagicPairing/i);
    }
    // The builds that do include it are not labelled as lacking it.
    for (const id of [
      "s865-865.10-ultra",
      "s865-865.10-ultra-v150",
      "s705-705.59-ultra",
      "s705-705.59-ultra-v150",
      "s605-605.27-ultra",
    ]) {
      expect(entry(id).advisories ?? [], id).not.toEqual(
        expect.arrayContaining(["chimesAndNameOnly"]),
      );
      expect(entry(id).features, id).not.toContain("Does not include iCloud Connect");
    }
    const en = MESSAGES.en;
    expect(en["firmware.advisoryChimesAndNameOnly"]).toMatch(
      /^Contains new chimes and the default-name fix, nothing else\. It does not include iCloud Connect/,
    );
    expect(en["firmware.advisoryChimesOnly"]).toMatch(
      /^Contains new chimes, nothing else\. It does not include iCloud Connect/,
    );
    expect(en["firmware.advisoryNameFixOnly"]).toMatch(
      /^Contains the default-name fix, nothing else\. It does not include iCloud Connect or new chimes/,
    );
    for (const key of [
      "firmware.advisoryChimesAndNameOnly",
      "firmware.advisoryChimesOnly",
      "firmware.advisoryNameFixOnly",
    ] as const) {
      expect(MESSAGES.zh[key], key).toMatch(/不包含 iCloud Connect/);
      expect(MESSAGES.zh[key], key).toMatch(/ULTRA/);
    }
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

  it("never recommends a build whose own advisory says it is unconfirmed on hardware", () => {
    const unconfirmed = new Set(["emulationOnly", "icloudBetaUnconfirmed"]);
    for (const fw of COMMUNITY_FIRMWARES) {
      if (fw.advisories?.some((a) => unconfirmed.has(a))) {
        expect(fw.recommended, fw.id).toBeFalsy();
      }
    }
  });

  it("flags S605 ULTRA as emulation-only and lists its directional volume clicks", () => {
    const s605 = entry("s605-605.27-ultra");
    expect(s605.experimental).toBe(true);
    expect(s605.advisories).toContain("emulationOnly");
    // A build nobody has flashed on hardware must not carry the "Recommended" badge or sit
    // in the Recommended group above the official stock build.
    expect(s605.recommended).toBeFalsy();
    expect(s605.notes).toMatch(/directional up\/down volume clicks/i);
    expect(s605.features).toContain("Directional up/down volume clicks");
    expect(s605.chimePreviews?.map((c) => c.label)).toEqual(
      expect.arrayContaining(["Volume click", "Volume max", "Volume min"]),
    );
    // Same ROFS image as the S865 v1.5.0 and S705 v1.5.0 ULTRA builds, so the same previews apply.
    expect(s605.activePartitions?.rofs?.sha256).toBe(
      entry("s865-865.10-ultra-v150").activePartitions?.rofs?.sha256,
    );
    expect(s605.activePartitions?.rofs?.sha256).toBe(
      entry("s705-705.59-ultra-v150").activePartitions?.rofs?.sha256,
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
      "s865-865.10-ultra-v150",
      "s705-705.59-ultra",
      "s705-705.59-ultra-v150",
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
    expect(catalogText("s865-865.10-ultra-v150")).toMatch(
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
        html.split(MESSAGES[locale][key].slice(0, 20)).length - 1;
      expect(count("firmware.advisoryIcloudBeta"), locale).toBe(5);
      // The withheld S62 and S65 betas are not rendered anywhere.
      expect(html, locale).not.toMatch(/62\.15\.ULTRA_ICLOUD|65\.6\.ULTRA_ICLOUD/);
      // Their chime packs still are.
      expect(html, locale).toMatch(/V31\.6\.62\.15\.ULTRA(?!_ICLOUD)/);
      expect(html, locale).toMatch(/V31\.6\.65\.6\.ULTRA(?!_ICLOUD)/);
      expect(count("firmware.advisoryEmulationOnly"), locale).toBe(1);
      expect(count("firmware.advisoryArcadeChimes"), locale).toBe(1);
      expect(count("firmware.advisoryPatchedFallback"), locale).toBe(1);
      expect(count("firmware.advisoryChimesAndNameOnly"), locale).toBe(6);
      expect(count("firmware.advisoryChimesOnly"), locale).toBe(7);
      expect(count("firmware.advisoryNameFixOnly"), locale).toBe(3);
      expect(count("firmware.advisoryPreviousRelease"), locale).toBe(2);
    }
  });
});

describe("ULTRA v1.7.0 for Pro 3 V7 TB, with v1.5.0 kept as the rollback", () => {
  const fileSha256 = async (url: string) => {
    const { createHash } = await import("node:crypto");
    const rel = url.split("?")[0].replace(/^\.\//, "");
    return createHash("sha256").update(fs.readFileSync(`public/${rel}`)).digest("hex");
  };

  it("pins v1.7.0 by file, header, CM4 and ROFS hash, separate from the v1.5.0 file", async () => {
    const build = S865_ULTRA_V170_BUILD;
    const v170 = entry("s865-865.10-ultra");
    expect(v170.recommended).toBe(true);
    expect(build.file).toMatch(/^V310\.1\.865\.10_ultra_v1\.7\.0.*_fota\.bin$/);
    expect(build.file).not.toBe("V310.1.865.10_ultra_fota.bin");
    expect(v170.bundledUrl).toBe(
      `./firmware/${build.file}?v=${build.headerSha256.slice(0, 8)}`,
    );
    // The file on disk is the one the build record names, byte for byte.
    expect(await fileSha256(v170.bundledUrl!)).toBe(build.fileSha256);
    const pkg = await parseFotaPackage(
      new Uint8Array(fs.readFileSync(`public/firmware/${build.file}`)),
    );
    expect(pkg.sha256Valid).toBe(true);
    expect(pkg.version).toBe("V310.1.865.10.ULTRA.v1.7.0");
    expect(pkg.targetProject).toBe("S865");
    expect(pkg.headerSha256).toBe(build.headerSha256);
    expect(pkg.regionShas[1]).toBe(build.cm4Sha256);
    expect(pkg.regionShas[3]).toBe(build.rofsSha256);
    expect(v170.sha256).toBe(build.headerSha256);
    expect(v170.activePartitions?.cm4.sha256).toBe(build.cm4Sha256);
    expect(v170.activePartitions?.rofs.sha256).toBe(build.rofsSha256);
    // Internal test builds reported the same version string. None of them is listed.
    const earlierHeaders = [
      "079c1e440fc72eb5fbc4e264904b57e75c10059681daad6f994066317ec1a3b7", // revision 2
      "f5a56145f825ee1a6f2f0e0b798591687368ab7e099fa865fc8b5bf1374de504", // revision 3
      "efa958a8c6e921db7610f096f253b9e99be72894ba2e80b5c1e8d7b2845ab8e8", // revision 4
    ];
    const earlierCm4s = [
      "72baacffac630a26e1fcc2490df5cbd753e0d0da84487a0b2759b21f44af38d8", // revision 2
    ];
    for (const f of COMMUNITY_FIRMWARES) {
      expect(earlierHeaders, f.id).not.toContain(f.sha256);
      expect(earlierCm4s, f.id).not.toContain(f.activePartitions?.cm4.sha256);
    }
  });

  it("keeps the shipped v1.5.0 file unchanged and listed as the rollback", async () => {
    const v150 = entry("s865-865.10-ultra-v150");
    expect(v150.recommended).toBeFalsy();
    expect(v150.advisories).toEqual(["previousRelease"]);
    expect(v150.bundledUrl).toBe("./firmware/V310.1.865.10_ultra_fota.bin?v=b3338c11");
    expect(await fileSha256(v150.bundledUrl!)).toBe(
      "917cc5318fbcba5035d047442cd8dbb3afba0eb2db8b71e2433829f9124627e0",
    );
    expect(v150.sha256).toBe(
      "b3338c11501c75234e7951f665732349230c578405b9600715e8bd7d61bf7264",
    );
    expect(v150.version).toMatch(/^V310\.1\.865\.10\.ULTRA\.v1\.5\.0 /);
    // One recommended build per model, and it is v1.7.0.
    const pro3 = COMMUNITY_FIRMWARES.filter((f) => f.modelId === "pro3-v7-tb");
    expect(pro3.filter((f) => f.recommended).map((f) => f.id)).toEqual([
      "s865-865.10-ultra",
    ]);
    for (const locale of ["en", "zh"] as const) {
      expect(MESSAGES[locale]["firmware.advisoryPreviousRelease"].length).toBeGreaterThan(10);
    }
  });

  it("previews the chimes v1.7.0 actually plays", () => {
    const v170 = entry("s865-865.10-ultra");
    const v150 = entry("s865-865.10-ultra-v150");
    // The same set as v1.5.0, except that swipe up and swipe down each get a preview:
    // v1.7.0 plays the same tick for both, and v1.5.0's "Volume click" was the down tick only.
    expect(v170.chimePreviews?.map((c) => c.label)).toEqual(
      v150.chimePreviews?.flatMap((c) =>
        c.label === "Volume click" ? ["Volume up", "Volume down"] : [c.label],
      ),
    );
    const tick = (label: string) =>
      v170.chimePreviews?.find((c) => c.label === label)?.url.split("?")[0];
    expect(tick("Volume up")).toBe("./chimes/ultra-v170/YFY_NT_Slide_up.mp3");
    expect(tick("Volume down")).toBe("./chimes/ultra-v170/YFY_NT_Slide_normal.mp3");
    expect(tick("Volume max")).toBe("./chimes/ultra-v170/YFY_NT_Slide_max.mp3");
    expect(tick("Volume min")).toBe("./chimes/ultra-v170/YFY_NT_Slide_min.mp3");
    for (const c of v170.chimePreviews ?? []) {
      expect(c.url).toMatch(/^\.\/chimes\/ultra-v170\/.+\.mp3\?v=[0-9a-f]{8}$/);
      expect(c.url.endsWith(`?v=${S865_ULTRA_V170_BUILD.rofsSha256.slice(0, 8)}`)).toBe(true);
      const rel = c.url.split("?")[0].replace(/^\.\//, "");
      expect(fs.existsSync(`public/${rel}`), rel).toBe(true);
    }
  });

  it("states the limits of the new fixes and does not promise Case Sounds", () => {
    const text = catalogText("s865-865.10-ultra");
    expect(text).not.toMatch(/case sound/i);
    // Swipe fix: one iCloud-only Apple device at a time, first swipe after a restart.
    expect(text).toMatch(/remember one such Apple device at a time/);
    expect(text).toMatch(/first swipe right after the earbuds restart can still jump/);
    // Fixes nobody has confirmed on the affected hardware say so.
    expect(text).toMatch(/Intel Macs:[^\n]*Not confirmed: nobody has tested this on a real Intel Mac/);
    expect(text).toMatch(/showed "unknown"[^\n]*Not confirmed/);
    // Flashing resets name and settings, pairing stays, and the rollback is named.
    expect(text).toMatch(/resets the earbuds' name and settings to defaults\. Pairing and iCloud keys stay/);
    expect(text).toMatch(/go back to v1\.5\.0/);
  });
});

describe("ULTRA v1.7.0 for Pro 2 V5.3 TB (S705), with v1.5.0 kept as the rollback", () => {
  const fileSha256 = async (url: string) => {
    const { createHash } = await import("node:crypto");
    const rel = url.split("?")[0].replace(/^\.\//, "");
    return createHash("sha256").update(fs.readFileSync(`public/${rel}`)).digest("hex");
  };

  it("pins S705 v1.7.0 by file, header, CM4 and ROFS hash, sharing the verified v1.7.0 ROFS", async () => {
    const build = S705_ULTRA_V170_BUILD;
    const v170 = entry("s705-705.59-ultra");
    expect(v170.recommended).toBe(true);
    expect(build.file).toMatch(/^V310\.1\.705\.59_ultra_v1\.7\.0.*_fota\.bin$/);
    expect(build.file).not.toBe("V310.1.705.59_ultra_fota.bin");
    expect(v170.bundledUrl).toBe(
      `./firmware/${build.file}?v=${build.headerSha256.slice(0, 8)}`,
    );
    expect(await fileSha256(v170.bundledUrl!)).toBe(build.fileSha256);
    const pkg = await parseFotaPackage(
      new Uint8Array(fs.readFileSync(`public/firmware/${build.file}`)),
    );
    expect(pkg.sha256Valid).toBe(true);
    expect(pkg.version).toBe("V310.1.705.59.ULTRA.v1.7.0");
    expect(pkg.targetProject).toBe("S705");
    expect(pkg.headerSha256).toBe(build.headerSha256);
    expect(pkg.regionShas[1]).toBe(build.cm4Sha256);
    expect(pkg.regionShas[3]).toBe(build.rofsSha256);
    expect(build.rofsSha256).toBe(S865_ULTRA_V170_BUILD.rofsSha256);
    expect(v170.sha256).toBe(build.headerSha256);
    expect(v170.activePartitions?.cm4.sha256).toBe(build.cm4Sha256);
    expect(v170.activePartitions?.rofs.sha256).toBe(build.rofsSha256);
  });

  it("keeps shipped S705 v1.5.0 unchanged as rollback and uses v1.7.0 chime previews", async () => {
    const v150 = entry("s705-705.59-ultra-v150");
    expect(v150.recommended).toBeFalsy();
    expect(v150.advisories).toEqual(["previousRelease"]);
    expect(v150.bundledUrl).toBe("./firmware/V310.1.705.59_ultra_fota.bin?v=bfbd4a7e");
    expect(v150.sha256).toBe(
      "bfbd4a7ef6f36d8b154837185b111bd355b777373b8f8baeba1098e98ddf1c18",
    );
    const pro2 = COMMUNITY_FIRMWARES.filter((f) => f.modelId === "pro2-v53-tb");
    expect(pro2.filter((f) => f.recommended).map((f) => f.id)).toEqual([
      "s705-705.59-ultra",
    ]);
    const v170 = entry("s705-705.59-ultra");
    expect(v170.chimePreviews).toEqual(entry("s865-865.10-ultra").chimePreviews);
    const text = catalogText("s705-705.59-ultra");
    expect(text).not.toMatch(/case sound/i);
    expect(text).toMatch(/go back to v1\.5\.0/);
  });
});
