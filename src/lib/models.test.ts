import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../i18n";
import { MESSAGES } from "../testing/messages";
import fs from "node:fs";
import { confirmationKey, planYfyFlash } from "./flashGates";
import { checkFotaProjectMatch, parseFotaPackage } from "./fota";
import { notesOf } from "./buildNotes";
import {
  COMMUNITY_FIRMWARES,
  OFFERED_FIRMWARES,
  SUPPORTED_MODELS,
  S705_ULTRA_V170_BUILD,
  S705_ULTRA_V17T1_BUILD,
  S705_ULTRA_V180_TEST1_BUILD,
  S705_ULTRA_V180_TEST2_BUILD,
  S705_ULTRA_V180_TEST4_BUILD,
  S705_ULTRA_V180_TEST6_BUILD,
  S705_ULTRA_V180_TEST8_BUILD,
  S705_ULTRA_V180_TEST9_BUILD,
  S865_ULTRA_V180_TEST7_BUILD,
  S865_ULTRA_V180_TEST9_BUILD,
  S705_ULTRA_V180_TEST5_BUILD,
  S865_ULTRA_V170_BUILD,
  S865_ULTRA_V180_TEST1_BUILD,
  S865_ULTRA_V180_TEST6_BUILD,
  WITHHELD_FIRMWARES,
  type ChimeId,
  isWithheldFirmwareSha,
  readBaseVersion,
  replacementFor,
  runsTesterBase,
  shownVersionAfterUpdate,
  testerAckKeyFor,
  testerVersionChange,
  testerBuildForSha,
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
  const { notes, features, releaseNotes = [] } = notesOf({ id });
  return [entry(id).version, notes, ...features, ...releaseNotes.flatMap((s) => [s.title, ...s.items])].join("\n");
};

describe("firmware catalog honesty", () => {
  it("says of every build what it changes", () => {
    for (const f of [...COMMUNITY_FIRMWARES, ...WITHHELD_FIRMWARES]) {
      expect(notesOf(f)?.notes.length, f.id).toBeGreaterThan(20);
    }
  });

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
      expect(notesOf(beta).notes, beta.id).toMatch(/^Experimental Beta/);
    }
    for (const locale of ["en", "zh"] as const) {
      const text = MESSAGES[locale]["firmware.advisoryIcloudBeta"];
      expect(text).toMatch(/H25/);
    }
    // The build for H25 is withdrawn until it is verified. The symptom seen after it was later
    // traced to the case-state reset after every Max flash, so the line neither calls it
    // damage nor promises the build back.
    const en = MESSAGES.en["firmware.advisoryIcloudBeta"];
    expect(en).toMatch(
      /^Not confirmed on real hardware\..*withdrawn until it has been checked\. After installing it, the button, ANC and wearing detection stopped working on one headset\. A community report later found the cause: every Max update resets what the headset knows about its Smart Case\. Putting it in the Smart Case fixes that\. The H25 version stays unavailable until it has been tested again on an H25 with this step\.$/,
    );
    expect(en).not.toMatch(/lasting|damage|did not restore|will return|coming back/i);
    const zh = MESSAGES.zh["firmware.advisoryIcloudBeta"];
    expect(zh).toMatch(/暂停提供.*等待验证.*按钮.*降噪.*佩戴检测.*社区报告.*重置入盒状态.*智能耳机套.*仍不提供/);
    expect(zh).not.toMatch(/无法恢复|损坏|刷回原厂固件后也没有恢复/);
  });

  it("says plainly what the chime and name packs contain and that they have no iCloud Connect", () => {
    const expected: Record<string, string> = {
      "h25-25.13-ultra-chimes": "chimesAndNameOnly",
      "s505-505.190-ultra-chimes": "chimesAndNameOnly",
      "s62-62.15-ultra-chimes": "chimesAndNameOnly",
      "s62-62.15-ultra-chimes-long": "chimesAndNameOnly",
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
      /-ultra-(?:chimes|name)(?:-fs|-long)?$/.test(f.id),
    );
    expect(packs.map((f) => f.id).sort()).toEqual(Object.keys(expected).sort());
    for (const pack of packs) {
      expect(pack.advisories, pack.id).toEqual([expected[pack.id]]);
      expect(notesOf(pack).features, pack.id).toContain("Does not include iCloud Connect");
      expect(pack.version, pack.id).toMatch(/ULTRA/);
      // The pack's own text never claims the feature.
      expect(
        [notesOf(pack).notes, ...notesOf(pack).features.filter((f) => !/^Does not include/.test(f))].join("\n"),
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
      expect(notesOf(entry(id)).features, id).not.toContain("Does not include iCloud Connect");
    }
    const en = MESSAGES.en;
    expect(en["firmware.advisoryChimesAndNameOnly"]).toMatch(
      /^Contains new chimes and the fix for the default name, nothing else\. It does not include iCloud Connect/,
    );
    expect(en["firmware.advisoryChimesOnly"]).toMatch(
      /^Contains new chimes, nothing else\. It does not include iCloud Connect/,
    );
    expect(en["firmware.advisoryNameFixOnly"]).toMatch(
      /^Contains the fix for the default name, nothing else\. It does not include iCloud Connect or new chimes/,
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
    expect(notesOf(s605).notes).toMatch(/directional up\/down volume clicks/i);
    expect(notesOf(s605).features).toContain("Directional up/down volume clicks");
    expect(s605.chimePreviews?.map((c) => c.chime)).toEqual(
      expect.arrayContaining(["volumeClick", "volumeMax", "volumeMin"]),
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
      /older than the fixes for the chimes.*without a short silence.*7 dB louder/,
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
    expect(notesOf(patched).notes).toMatch(/without the iCloud Connect pairing module/);
    expect(MESSAGES.en["firmware.advisoryPatchedFallback"]).toMatch(
      /if ULTRA causes problems.*does not include iCloud Connect/,
    );
  });

  it("shows the advisories on the catalog rows in both languages", async () => {
    const { BuildList } = await import("../firmware/BuildList");
    const chimes = { playing: null, toggle: () => {}, stop: () => {} };
    for (const locale of ["en", "zh"] as const) {
      const html = renderToStaticMarkup(
        createElement(I18nProvider, {
          initialLocale: locale,
          children: createElement(BuildList, { builds: [...OFFERED_FIRMWARES], chimes }),
        }),
      );
      const count = (key: keyof typeof MESSAGES.en) =>
        html.split(MESSAGES[locale][key].slice(0, 20)).length - 1;
      // The story behind it is folded away after the first sentence, but it is there.
      const [, story] = /^.+?[.。]\s*(.+)$/s.exec(MESSAGES[locale]["firmware.advisoryIcloudBeta"])!;
      expect(html.split(`<p class="mt-1">${story}</p>`).length - 1, locale).toBe(5);
      // The withheld S62 and S65 betas are not rendered anywhere.
      expect(html, locale).not.toMatch(/62\.15\.ULTRA_ICLOUD|65\.6\.ULTRA_ICLOUD/);
      // Their chime packs still are.
      expect(html, locale).toMatch(/V31\.6\.62\.15\.ULTRA(?!_ICLOUD)/);
      expect(html, locale).toMatch(/V31\.6\.65\.6\.ULTRA(?!_ICLOUD)/);
      expect(count("firmware.advisoryEmulationOnly"), locale).toBe(1);
      expect(count("firmware.advisoryArcadeChimes"), locale).toBe(1);
      expect(count("firmware.advisoryPatchedFallback"), locale).toBe(1);
      expect(count("firmware.advisoryChimesAndNameOnly"), locale).toBe(11);
      expect(count("firmware.advisoryChimesOnly"), locale).toBe(7);
      expect(count("firmware.advisoryNameFixOnly"), locale).toBe(3);
      const lines = (key: keyof typeof MESSAGES.en) => html.split(MESSAGES[locale][key].slice(0, 50)).length - 1;
      // ULTRA v1.8.0 on S865 (two) and S705 (two), five sound packs, two H20 builds, the H22 build and the 5.2 TB iCloud build.
      expect(lines("firmware.advisoryTester"), locale).toBe(9);
      // ULTRA v1.8.0 on S705 (Test 6), and the S52 build for iOS 27.
      expect(lines("firmware.advisoryTesterOne"), locale).toBe(2);
      expect(lines("firmware.advisoryErasesChimes"), locale).toBe(1);
      expect(lines("firmware.advisoryTesterMax"), locale).toBe(2);
      expect(lines("firmware.advisoryTesterMaxFew"), locale).toBe(1);
      expect(lines("firmware.advisoryTesterRough"), locale).toBe(1);
      expect(html, locale).toContain(MESSAGES[locale]["firmware.testerBuilds"]);
      expect(count("firmware.advisoryPreviousRelease"), locale).toBe(2);
    }
    // Renders every build twice, which is slow on a busy machine.
  }, 20_000);
});

describe("tester builds", () => {
  // The 5.2 TB iCloud build runs on four real pairs, so it carries its own text. See below.
  const ROUGH = "s505-505.190-icloud-tester";
  // Two owners run this one and confirmed what it is for (#36), so its text says that.
  const FEW_REAL = "h22-22.131-ios27-tester";
  // Test 6: two owners run it, its change needs two devices (#80, #84).
  // S52: one owner went all the way with it, from .128 (#78).
  const S52 = "s52-52.128-ios27-tester";
  const ONE_REAL = ["s705-705.59-ultra-v180t6-tester", S52];
  const testers = OFFERED_FIRMWARES.filter((f) => f.tester && f.id !== ROUGH);

  it("lists exactly the fourteen builds for testers, each marked with what is known", () => {
    expect(testers.map((f) => f.id).sort()).toEqual([
      "h20-20.125-ios27-tester",
      "h20-20.126-ios27-tester",
      "h22-22.131-ios27-tester",
      "s235-235.138-chimes-tester",
      "s45-45.153-chimes-tester",
      "s505-505.190-chimes-tester",
      "s52-52.128-ios27-tester",
      "s605-605.27-chimes-tester",
      "s65-65.6-chimes-tester",
      "s705-705.59-ultra-v180t6-tester",
      "s705-705.59-ultra-v180t8-tester",
      "s705-705.59-ultra-v180t9-tester",
      "s865-865.10-ultra-v180t7-tester",
      "s865-865.10-ultra-v180t9-tester",
    ]);
    for (const f of testers) {
      const max = f.modelId === "max-v3-tb";
      expect(f.experimental, f.id).toBe(true);
      expect(f.recommended, f.id).toBeFalsy();
      expect(f.advisories?.[0], f.id).toBe(
        f.id === FEW_REAL
          ? "testerBuildMaxFew"
          : ONE_REAL.includes(f.id)
            ? "testerBuildOne"
            : max
              ? "testerBuildMax"
              : "testerBuild",
      );
      // The S865 and S705 builds report a short tag; the field holds no more than v1.7.0's did.
      expect(f.version, f.id).toContain(
        /^s(705|865)-/.test(f.id) ? `.v1.8T${/-v180t(\d)-/.exec(f.id)![1]}` : ".TST1",
      );
      expect(notesOf(f).notes, f.id).toMatch(/^Test build/);
      // Only for a device on the very version the file was made from.
      const url = (f.bundledUrl ?? f.bundledLeftUrl)!;
      expect(f.tester!.fromVersions, f.id).toEqual([
        // The vendor writes 310.6 in some file names where the earbuds report 31.6.
        /V(\d+\.\d+\.\d+\.\d+)/.exec(url)![1].replace(/^310\.6\./, "31.6."),
        // The same code under another number, read back from a real headset (#36).
        ...(f.id === FEW_REAL ? ["152.6.22.31"] : []),
        // The step that the maker offers these earbuds too. The guided page checks both of them first.
        ...(f.id === S52 ? ["130.6.52.29"] : []),
      ]);
      for (const sha of [f.sha256, f.rightSha256]) {
        if (sha) expect(testerBuildForSha(sha.toUpperCase()), f.id).toBe(f);
      }
    }
    expect(testerBuildForSha(entry("h20-20.126-ultra-name").sha256)).toBeNull();
    expect(testerBuildForSha(null)).toBeNull();
    for (const locale of ["en", "zh"] as const) {
      expect(MESSAGES[locale]["firmware.advisoryTesterMax"]).toMatch(/can’t be recovered|无法恢复/);
      expect(MESSAGES[locale]["firmware.testerAckMax"]).toMatch(/can’t be recovered|无法恢复/);
      expect(MESSAGES[locale]["firmware.advisoryTesterMaxFew"]).toMatch(/only two real headsets.*can’t be recovered|只有两副.*无法恢复/);
      // Neither owner got automatic switching with a Mac (#36, comments 7968554308 and 7969651348).
      expect(MESSAGES[locale]["firmware.advisoryTesterMaxFew"]).toMatch(/iPhone.*Mac/);
      expect(MESSAGES[locale]["firmware.testerAckMaxFew"]).toMatch(/only two real headsets.*can’t be recovered|只有两副.*无法恢复/);
    }
  });

  it("brings the 5.2 TB iCloud build back only for testers, with its history in plain sight", async () => {
    const build = entry(ROUGH);
    expect(OFFERED_FIRMWARES.filter((f) => f.tester)).toHaveLength(testers.length + 1);
    expect(build.advisories).toEqual(["testerRoughStart"]);
    expect(build.recommended).toBeFalsy();
    expect(build.tester!.fromVersions).toEqual(["31.6.505.190"]);
    for (const [url, sha, side] of [
      [build.bundledLeftUrl, build.sha256, "_L"],
      [build.bundledRightUrl, build.rightSha256, "_R"],
    ]) {
      const file = `public/${url!.split("?")[0].replace("./", "")}`;
      const pkg = await parseFotaPackage(new Uint8Array(fs.readFileSync(file)));
      expect(pkg.sha256Valid).toBe(true);
      expect(pkg.targetProject).toBe("S505");
      expect(pkg.headerSha256).toBe(sha);
      expect(pkg.version).toContain(side!);
      // Loaded from disk it is still a tester build, with the same limits.
      expect(testerBuildForSha(pkg.headerSha256)).toBe(build);
    }
    for (const locale of ["en", "zh"] as const) {
      expect(MESSAGES[locale]["firmware.advisoryTesterRough"]).toMatch(/four real pairs|四副真实耳机/);
      expect(MESSAGES[locale]["firmware.testerAckRough"]).toMatch(/four real pairs|四副真实耳机/);
    }
    // The headset build with the same module stays blocked.
    expect(COMMUNITY_FIRMWARES.some((f) => f.targetProject === "H25" && /icloud/i.test(f.id))).toBe(false);
  });

  it("offers the S62 longer chimes as a normal pack, with the very files two owners flashed", async () => {
    // AR-HX7R5K and AR-JJ9MR4: two real pairs, both buds committed and back linked.
    const long = entry("s62-62.15-ultra-chimes-long");
    const pack = entry("s62-62.15-ultra-chimes");
    expect(long.tester).toBeUndefined();
    expect(long.experimental).toBeFalsy();
    expect(long.recommended).toBeFalsy();
    expect(testerBuildForSha(long.sha256)).toBeNull();
    expect(testerBuildForSha(long.rightSha256)).toBeNull();
    // It goes on the same earbuds as the pack it was made from, nothing else.
    for (const key of ["modelId", "targetProject", "chip", "advisories"] as const) {
      expect(long[key], key).toEqual(pack[key]);
    }
    expect(COMMUNITY_FIRMWARES.indexOf(long)).toBe(COMMUNITY_FIRMWARES.indexOf(pack) - 1);
    for (const [url, sha, tag] of [
      [long.bundledLeftUrl, long.sha256, "V31.6.62.15.ULTRA_L.TST1"],
      [long.bundledRightUrl, long.rightSha256, "V31.6.62.15.ULTRA_R.TST1"],
    ]) {
      const pkg = await parseFotaPackage(new Uint8Array(fs.readFileSync(`public/${url!.split("?")[0].replace("./", "")}`)));
      expect(pkg.sha256Valid).toBe(true);
      expect(pkg.targetProject).toBe("S62");
      expect(pkg.headerSha256).toBe(sha);
      expect(pkg.version).toBe(tag);
    }
  });

  it("only goes on the version it was made from, and never on an unread one", () => {
    const h20 = entry("h20-20.126-ios27-tester");
    for (const v of ["V152.6.20.126", "152.6.20.126", "V152.6.20.126.CC", "V152.6.20.126.ULTRA"]) {
      expect(runsTesterBase(h20, v), v).toBe(true);
    }
    for (const v of ["V152.6.20.125", "V152.6.20.12", "V152.6.20.1260", "V152.6.22.126", "", null, undefined]) {
      expect(runsTesterBase(h20, v), String(v)).toBe(false);
    }
    const input = {
      deviceProject: "H20",
      packageProject: "H20",
      isMaxHeadset: true,
      isDeviceAb1562: true,
      partnerLinked: false,
      hasLeftRightPair: false,
      fileName: "x.bin",
      pkg: null,
    };
    expect(planYfyFlash({ ...input, testerBaseOk: false })).toMatchObject({
      ok: false,
      refusal: "tester-other-version",
    });
    expect(planYfyFlash({ ...input, testerBaseOk: true })).toMatchObject({ ok: true });
  });

  it("accepts the version number real 5.2 TB earbuds report, not the one in the file name", () => {
    // As read from a real pair on 505.190 (AR-JJ4H9T). Until v1.16.8 both builds refused it.
    const reported = "31.6.505.190";
    for (const id of ["s505-505.190-chimes-tester", ROUGH]) {
      const build = entry(id);
      expect(runsTesterBase(build, reported), id).toBe(true);
      expect(testerVersionChange(build, reported), id).toBeNull();
      for (const v of ["31.6.505.185", "31.6.505.19", "31.6.62.190"]) expect(runsTesterBase(build, v), v).toBe(false);
      expect(checkFotaProjectMatch(reported, build.version, null, "S505_cc ultra").ok, id).toBe(true);
    }
    // No device reports 310.6.x, so a build limited to that could never be installed.
    for (const f of COMMUNITY_FIRMWARES) {
      for (const v of f.tester?.fromVersions ?? []) expect(v, f.id).not.toMatch(/^310\.6\./);
    }
  });

  it("knows which number shows up after an update", () => {
    // Older chips report a bare number, whatever the package is called (AR-JJ4H9T, AR-HX7R5K).
    expect(shownVersionAfterUpdate("V310.6.505.190")).toBe("31.6.505.190");
    expect(shownVersionAfterUpdate("V310.6.505.190.ULTRA_L")).toBe("31.6.505.190");
    expect(shownVersionAfterUpdate("V310.6.25.13.ULTRA_R")).toBe("31.6.25.13");
    expect(shownVersionAfterUpdate("V31.6.62.15.ULTRA_L.TST1")).toBe("31.6.62.15");
    expect(shownVersionAfterUpdate("V152.6.22.131.TST1")).toBe("152.6.22.131");
    // The package's own version is what appears: official builds and the AB1571AM models.
    for (const v of ["V31.6.62.15", "152.6.230.5", "V310.1.865.10.ULTRA.v1.7.0", "V310.1.705.59", "version_string", "", null]) {
      expect(shownVersionAfterUpdate(v), String(v)).toBeNull();
    }
    const source = fs.readFileSync("src/firmware/useTbFlasher.ts", "utf8");
    // The receipt compares the earbuds with this number, not with the name of the package.
    expect(source).toContain("const expected = expectedVersion(pkg?.version, soundsOnly, reportedVersion(yfy));");
    expect(fs.readFileSync("src/firmware/receipt.ts", "utf8")).toContain("shownVersionAfterUpdate(");
  });

  it("offers the H22 build to .131 and its twin .31 only", () => {
    const h22 = entry("h22-22.131-ios27-tester");
    expect(runsTesterBase(h22, "152.6.22.131")).toBe(true);
    expect(runsTesterBase(h22, "152.6.22.31")).toBe(true);
    // Never .33, which is a later build of its own. Never another board.
    for (const v of ["152.6.22.33", "152.6.22.3", "152.6.22.311", "152.6.20.31", "152.6.22.13", "152.6.20.131", "152.6.20.22", "152.6.23.50", null]) {
      expect(runsTesterBase(h22, v), String(v)).toBe(false);
    }
    // A .31 owner is told what else changes and that there is no way back to .31.
    expect(testerVersionChange(h22, "152.6.22.31")).toEqual({ from: "152.6.22.31", to: "152.6.22.131" });
    for (const v of ["152.6.22.131", "152.6.22.33", null]) expect(testerVersionChange(h22, v), String(v)).toBeNull();
    expect(testerVersionChange(undefined, "152.6.22.31")).toBeNull();
    const card = fs.readFileSync("src/firmware/useTbFlasher.ts", "utf8");
    expect(card).toContain("const testerChange = testerVersionChange(testerBuild, info?.firmwareVersion);");
    expect(fs.readFileSync("src/firmware/ReadyExtras.tsx", "utf8")).toContain('t("firmware.testerVersionChange", tb.testerChange)');
    // One of a kind: no other catalog entry offers anything for H22.
    expect(COMMUNITY_FIRMWARES.filter((f) => f.targetProject === "H22")).toEqual([h22]);
    expect(notesOf(h22).notes).toMatch(/Two code bytes differ from the official 152\.6\.22\.131 and nothing else/);
    // The flasher gets the layout guard for exactly this file, whatever way it was loaded.
    const source = fs.readFileSync("src/firmware/useTbFlasher.ts", "utf8");
    expect(source).toContain(
      "const flashGuard = (layoutGuardRequired ? guardTarget : null) ?? testerFlashGuardFor(pkg?.headerSha256);",
    );
    // A Max is never sent to another version, whichever of the two Max texts its build has.
    expect(source).toContain('a === "testerBuildMax" || a === "testerBuildMaxFew"');
    expect(source).toContain("...(flashGuard ? { maxLayoutGuard: flashGuard } : {}),");
  });

  it("needs its own confirmation in the flash card, however the file was loaded", () => {
    const source = fs.readFileSync("src/firmware/useTbFlasher.ts", "utf8");
    expect(source).toContain("const testerBuild = testerBuildForSha(pkg?.headerSha256);");
    expect(source).toContain("if (!yfy || !data || !allOk || !ack || (testerBuild && !testerAck)) return;");
    expect(source).toContain("canInstall: allOk && ack && !(testerBuild && !testerAck) && olderAck,");
    const page = fs.readFileSync("src/firmware/GetReadyPage.tsx", "utf8");
    expect(page).toContain("disabled={!flasher.canInstall}");
    // Which text to confirm depends on the build. Without a device nothing else is known.
    expect(source).toContain("const testerAckKey = testerAckKeyFor(testerBuild);");
    expect(source).toContain("text: t(testerAckKey),");
  });

  it("asks to confirm what is really known about each build", () => {
    const keys = Object.fromEntries(
      OFFERED_FIRMWARES.filter((f) => f.tester).map((f) => [f.id, testerAckKeyFor(f)]),
    );
    expect(keys[ROUGH]).toBe("firmware.testerAckRough");
    for (const f of testers) {
      expect(keys[f.id], f.id).toBe(
        f.id === FEW_REAL
          ? "firmware.testerAckMaxFew"
          : f.targetProject === "H20"
            ? "firmware.testerAckMax"
            : ONE_REAL.includes(f.id)
              ? "firmware.testerAckOne"
              : "firmware.testerAck",
      );
    }
    // The first label decides, whatever else a build carries.
    expect(testerAckKeyFor({ advisories: ["testerBuildOne", "chimesAndNameOnly"] })).toBe("firmware.testerAckOne");
    // Without a tester build the box is not shown, so the plain text is enough.
    expect(testerAckKeyFor(undefined)).toBe("firmware.testerAck");
  });

  it("forgets every confirmation when the connection or a file changes", () => {
    const left = new Uint8Array(64).fill(1);
    const right = new Uint8Array(64).fill(2);
    const key = confirmationKey(1, "aa", { left, right });
    expect(confirmationKey(1, "aa", { left: left.slice(), right: right.slice() })).toBe(key);
    for (const other of [
      confirmationKey(null, "aa", { left, right }),
      confirmationKey(2, "aa", { left, right }),
      confirmationKey(1, "bb", { left, right }),
      confirmationKey(1, "aa", { left, right: left }),
      confirmationKey(1, "aa", null),
    ]) {
      expect(other).not.toBe(key);
    }
    const source = fs.readFileSync("src/firmware/useTbFlasher.ts", "utf8");
    expect(source).toContain("const ack = ackFor === confirming;");
    expect(source).toContain("const testerAck = testerAckFor === confirming;");
  });

  it("never sends a Max owner to another version, and says when the version is unread", () => {
    for (const locale of ["en", "zh"] as const) {
      const max = MESSAGES[locale]["firmware.gateTesterVersionMax"];
      expect(max).toContain("{version}");
      expect(max).toContain("{current}");
      expect(max).toMatch(/Don’t install another version|不要只为了这次测试而安装其他版本/);
      expect(MESSAGES[locale]["firmware.gateTesterUnread"]).not.toMatch(/nstall|安装/);
    }
    expect(readBaseVersion("V310.6.505.190.ULTRA")).toBe("310.6.505.190");
    expect(readBaseVersion("V310.6.505")).toBeNull();
    expect(readBaseVersion(null)).toBeNull();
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

  it("knows v1.8.0 Test 6, pinned by its hashes and only for testers", async () => {
    const build = S865_ULTRA_V180_TEST6_BUILD;
    const test6 = entry("s865-865.10-ultra-v180t6-tester");
    const v170 = entry("s865-865.10-ultra");
    expect(test6.bundledUrl).toBe(`./firmware/${build.file}?v=${build.headerSha256.slice(0, 8)}`);
    expect(await fileSha256(test6.bundledUrl!)).toBe(build.fileSha256);
    const pkg = await parseFotaPackage(new Uint8Array(fs.readFileSync(`public/firmware/${build.file}`)));
    expect(pkg.sha256Valid).toBe(true);
    expect(pkg.version).toBe("V310.1.865.10.ULTRA.v1.8T6");
    expect(test6.version.startsWith(`${pkg.version} `)).toBe(true);
    expect(pkg.targetProject).toBe("S865");
    expect(pkg.headerSha256).toBe(build.headerSha256);
    expect(pkg.regionShas[1]).toBe(build.cm4Sha256);
    expect(pkg.regionShas[3]).toBe(build.rofsSha256);
    // Same DSP and sounds as v1.7.0, so the same previews; other code.
    const old = await parseFotaPackage(
      new Uint8Array(fs.readFileSync(`public/firmware/${S865_ULTRA_V170_BUILD.file}`)),
    );
    expect(pkg.regionShas[0]).toBe(old.regionShas[0]);
    expect(pkg.regionShas[3]).toBe(old.regionShas[3]);
    expect(pkg.regionShas[1]).not.toBe(old.regionShas[1]);
    expect(test6.chimePreviews).toEqual(v170.chimePreviews);
    expect(testerBuildForSha(pkg.headerSha256)).toBe(test6);
    // It goes on any S865 at 865.10, whatever ULTRA is on it, and the way back stays open.
    for (const v of ["V310.1.865.10", "V310.1.865.10.ULTRA.v1.5.0", "V310.1.865.10.ULTRA.v1.7.0", "V310.1.865.10.ULTRA.v1.8T1", "V310.1.865.10.ULTRA.v1.8T2", "V310.1.865.10.ULTRA.v1.8T3", "V310.1.865.10.ULTRA.v1.8T5", pkg.version]) {
      expect(runsTesterBase(test6, v), v!).toBe(true);
      expect(checkFotaProjectMatch(v!, pkg.version, null, null).ok, v!).toBe(true);
    }
    expect(checkFotaProjectMatch(pkg.version!, old.version, null, null).ok).toBe(true);
    for (const v of ["V310.1.865.8", "V310.1.705.59.ULTRA.v1.7.0", "V310.1.605.27"]) {
      expect(runsTesterBase(test6, v), v).toBe(false);
    }
    expect(catalogText("s865-865.10-ultra-v180t6-tester")).toMatch(/Stop and go back to v1\.7\.0 if/);
    // Never on real earbuds, so the two new parts are not promised.
    expect(notesOf(test6).features).toContain("Follows and keeps the volume of an Apple TV (untested)");
    expect(notesOf(test6).features).toContain("Recording in Voice Memos and Messages on the iPhone (untested)");
    // The reset most people know, holding the case button, does not clear the iCloud pairing.
    expect(catalogText("s865-865.10-ultra-v180t6-tester")).toMatch(
      /Holding the button on the case does not start that reset, so it leaves the iCloud pairing alone/,
    );
  });

  it("no longer lists test builds that a newer one replaced, but still knows them", async () => {
    const test1 = entry("s865-865.10-ultra-v180-tester");
    const test2 = entry("s865-865.10-ultra-v180t2-tester");
    const test3 = entry("s865-865.10-ultra-v180t3-tester");
    const test5 = entry("s865-865.10-ultra-v180t5-tester");
    const test6 = entry("s865-865.10-ultra-v180t6-tester");
    const test9 = entry("s865-865.10-ultra-v180t9-tester");
    expect(OFFERED_FIRMWARES).toContain(test9);
    expect(replacementFor(test9)).toBeNull();
    for (const old of [test1, test2, test3, test5, test6]) {
      expect(OFFERED_FIRMWARES).not.toContain(old);
      expect(replacementFor(old)).toBe(test9);
    }
    for (const id of ["s705-705.59-ultra-v17t1-tester", "s705-705.59-ultra-v180t1-tester", "s705-705.59-ultra-v180t2-tester", "s705-705.59-ultra-v180t4-tester", "s705-705.59-ultra-v180t5-tester"]) {
      expect(OFFERED_FIRMWARES, id).not.toContain(entry(id));
      expect(replacementFor(entry(id)), id).toBe(entry("s705-705.59-ultra-v180t9-tester"));
    }
    // A saved copy is the same tester build as before, with the same limits.
    expect(testerBuildForSha(S865_ULTRA_V180_TEST1_BUILD.headerSha256)).toBe(test1);
    expect(await fileSha256(test1.bundledUrl!)).toBe(S865_ULTRA_V180_TEST1_BUILD.fileSha256);
    // Only a listed test build for the same model may replace one.
    for (const f of COMMUNITY_FIRMWARES.filter((e) => e.supersededBy)) {
      const next = replacementFor(f)!;
      expect(f.tester && next.tester, f.id).toBeTruthy();
      expect(next.modelId, f.id).toBe(f.modelId);
      expect(next.supersededBy, f.id).toBeUndefined();
    }
  });

  it("previews the chimes v1.7.0 actually plays", () => {
    const v170 = entry("s865-865.10-ultra");
    const v150 = entry("s865-865.10-ultra-v150");
    // The same set as v1.5.0, except that swipe up and swipe down each get a preview:
    // v1.7.0 plays the same tick for both, and v1.5.0's click was the down tick only.
    expect(v170.chimePreviews?.map((c) => c.chime)).toEqual(
      v150.chimePreviews?.flatMap((c) =>
        c.chime === "volumeClick" ? ["volumeUp", "volumeDown"] : [c.chime],
      ),
    );
    const tick = (chime: ChimeId) =>
      v170.chimePreviews?.find((c) => c.chime === chime)?.url.split("?")[0];
    expect(tick("volumeUp")).toBe("./chimes/ultra-v170/YFY_NT_Slide_up.mp3");
    expect(tick("volumeDown")).toBe("./chimes/ultra-v170/YFY_NT_Slide_normal.mp3");
    expect(tick("volumeMax")).toBe("./chimes/ultra-v170/YFY_NT_Slide_max.mp3");
    expect(tick("volumeMin")).toBe("./chimes/ultra-v170/YFY_NT_Slide_min.mp3");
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

  it("offers v1.7 Test 1 next to it, pinned by its hashes and only to testers", async () => {
    const build = S705_ULTRA_V17T1_BUILD;
    const test1 = entry("s705-705.59-ultra-v17t1-tester");
    const v170 = entry("s705-705.59-ultra");
    expect(test1.bundledUrl).toBe(`./firmware/${build.file}?v=${build.headerSha256.slice(0, 8)}`);
    expect(await fileSha256(test1.bundledUrl!)).toBe(build.fileSha256);
    const pkg = await parseFotaPackage(new Uint8Array(fs.readFileSync(`public/firmware/${build.file}`)));
    expect(pkg.sha256Valid).toBe(true);
    expect(pkg.version).toBe("V310.1.705.59.ULTRA.v1.7T1");
    expect(test1.version.startsWith(`${pkg.version} `)).toBe(true);
    expect(pkg.targetProject).toBe("S705");
    expect(pkg.headerSha256).toBe(build.headerSha256);
    expect(pkg.regionShas[1]).toBe(build.cm4Sha256);
    expect(pkg.regionShas[3]).toBe(build.rofsSha256);
    // Same DSP, sounds and partition layout as v1.7.0; other code.
    const old = await parseFotaPackage(
      new Uint8Array(fs.readFileSync(`public/firmware/${S705_ULTRA_V170_BUILD.file}`)),
    );
    expect(pkg.movers).toEqual(old.movers);
    expect(pkg.regionShas[0]).toBe(old.regionShas[0]);
    expect(pkg.regionShas[3]).toBe(old.regionShas[3]);
    expect(pkg.regionShas[1]).not.toBe(old.regionShas[1]);
    expect(test1.chimePreviews).toEqual(v170.chimePreviews);
    expect(testerBuildForSha(pkg.headerSha256)).toBe(test1);
    // It goes on any S705 at 705.59, whatever ULTRA is on it, and the way back stays open.
    for (const v of ["V310.1.705.59", "V310.1.705.59.CC", "V310.1.705.59.ULTRA.v1.5.0", "V310.1.705.59.ULTRA.v1.7.0", pkg.version]) {
      expect(runsTesterBase(test1, v), v!).toBe(true);
      expect(checkFotaProjectMatch(v!, pkg.version, null, null).ok, v!).toBe(true);
    }
    expect(checkFotaProjectMatch(pkg.version!, old.version, null, null).ok).toBe(true);
    for (const v of ["V310.1.865.10.ULTRA.v1.7.0", "V310.1.605.27", "V31.6.505.190"]) {
      expect(runsTesterBase(test1, v), v).toBe(false);
      expect(checkFotaProjectMatch(v, pkg.version, null, null).ok, v).toBe(false);
    }
    // Says what one owner found on a real pair, the iPhone's limit included, and when to stop.
    const text = catalogText("s705-705.59-ultra-v17t1-tester");
    expect(test1.advisories).toEqual(["testerBuildOne"]);
    expect(text).toMatch(/Works on one real pair:.*the button only shows them after you close and reopen them/);
    expect(text).toMatch(/Stop and go back to v1\.7\.0 if/);
  });

  it("still knows v1.8.0 Test 1 for the same earbuds, with everything v1.7 Test 1 has", async () => {
    const build = S705_ULTRA_V180_TEST1_BUILD;
    const test1 = entry("s705-705.59-ultra-v180t1-tester");
    const v170 = entry("s705-705.59-ultra");
    expect(test1.bundledUrl).toBe(`./firmware/${build.file}?v=${build.headerSha256.slice(0, 8)}`);
    expect(await fileSha256(test1.bundledUrl!)).toBe(build.fileSha256);
    const pkg = await parseFotaPackage(new Uint8Array(fs.readFileSync(`public/firmware/${build.file}`)));
    expect(pkg.sha256Valid).toBe(true);
    expect(pkg.version).toBe("V310.1.705.59.ULTRA.v1.8T1");
    expect(test1.version.startsWith(`${pkg.version} `)).toBe(true);
    expect(pkg.targetProject).toBe("S705");
    expect(pkg.headerSha256).toBe(build.headerSha256);
    expect(pkg.regionShas[1]).toBe(build.cm4Sha256);
    expect(pkg.regionShas[3]).toBe(build.rofsSha256);
    // Same DSP, sounds and partition layout as v1.7.0; other code.
    const old = await parseFotaPackage(
      new Uint8Array(fs.readFileSync(`public/firmware/${S705_ULTRA_V170_BUILD.file}`)),
    );
    expect(pkg.movers).toEqual(old.movers);
    expect(pkg.regionShas[0]).toBe(old.regionShas[0]);
    expect(pkg.regionShas[3]).toBe(old.regionShas[3]);
    expect(pkg.regionShas[1]).not.toBe(old.regionShas[1]);
    expect(test1.chimePreviews).toEqual(v170.chimePreviews);
    expect(testerBuildForSha(pkg.headerSha256)).toBe(test1);
    // It goes on any S705 at 705.59, whatever ULTRA is on it, and the way back stays open.
    for (const v of ["V310.1.705.59", "V310.1.705.59.CC", "V310.1.705.59.ULTRA.v1.5.0", "V310.1.705.59.ULTRA.v1.7.0", "V310.1.705.59.ULTRA.v1.7T1", pkg.version]) {
      expect(runsTesterBase(test1, v), v!).toBe(true);
      expect(checkFotaProjectMatch(v!, pkg.version, null, null).ok, v!).toBe(true);
    }
    expect(checkFotaProjectMatch(pkg.version!, old.version, null, null).ok).toBe(true);
    for (const v of ["V310.1.865.10.ULTRA.v1.7.0", "V310.1.605.27", "V31.6.505.190"]) {
      expect(runsTesterBase(test1, v), v).toBe(false);
      expect(checkFotaProjectMatch(v, pkg.version, null, null).ok, v).toBe(false);
    }
    const text = catalogText("s705-705.59-ultra-v180t1-tester");
    expect(text).toMatch(/They now switch it on once, by themselves/);
    expect(text).toMatch(/Stop and go back if/);
    // That part of the S865 build is not in this one.
    expect(text).not.toMatch(/full reset/);
  });

  it("still knows v1.8.0 Test 2 and says what it doesn't do", async () => {
    const build = S705_ULTRA_V180_TEST2_BUILD;
    const test2 = entry("s705-705.59-ultra-v180t2-tester");
    expect(test2.bundledUrl).toBe(`./firmware/${build.file}?v=${build.headerSha256.slice(0, 8)}`);
    expect(await fileSha256(test2.bundledUrl!)).toBe(build.fileSha256);
    const pkg = await parseFotaPackage(new Uint8Array(fs.readFileSync(`public/firmware/${build.file}`)));
    const test1 = await parseFotaPackage(
      new Uint8Array(fs.readFileSync(`public/firmware/${S705_ULTRA_V180_TEST1_BUILD.file}`)),
    );
    expect(pkg.sha256Valid).toBe(true);
    expect(pkg.version).toBe("V310.1.705.59.ULTRA.v1.8T2");
    expect(test2.version.startsWith(`${pkg.version} `)).toBe(true);
    expect(pkg.targetProject).toBe("S705");
    expect(pkg.headerSha256).toBe(build.headerSha256);
    expect(pkg.regionShas[1]).toBe(build.cm4Sha256);
    expect(pkg.regionShas[3]).toBe(build.rofsSha256);
    // Same DSP, sounds and partition layout as Test 1; other code.
    expect(pkg.movers).toEqual(test1.movers);
    expect(pkg.regionShas[0]).toBe(test1.regionShas[0]);
    expect(pkg.regionShas[3]).toBe(test1.regionShas[3]);
    expect(pkg.regionShas[1]).not.toBe(test1.regionShas[1]);
    expect(testerBuildForSha(pkg.headerSha256)).toBe(test2);
    for (const v of ["V310.1.705.59", "V310.1.705.59.ULTRA.v1.7.0", "V310.1.705.59.ULTRA.v1.7T1", test1.version!, pkg.version!]) {
      expect(runsTesterBase(test2, v), v).toBe(true);
      expect(checkFotaProjectMatch(v, pkg.version, null, null).ok, v).toBe(true);
    }
    expect(checkFotaProjectMatch(pkg.version!, test1.version, null, null).ok).toBe(true);
    for (const v of ["V310.1.865.10.ULTRA.v1.8T3", "V310.1.605.27", "V31.6.505.190"]) {
      expect(runsTesterBase(test2, v), v).toBe(false);
      expect(checkFotaProjectMatch(v, pkg.version, null, null).ok, v).toBe(false);
    }
    const text = catalogText("s705-705.59-ultra-v180t2-tester");
    // Tried on a real Apple TV 4K (3rd generation), 2026-12-25: still at full volume.
    expect(text).toMatch(/Apple TV does not work in this one/);
    expect(text).toMatch(/Stop and go back if/);
  });

  it("knows v1.8.0 Test 4 for Apple TV volume and recording, and the way back to Test 2", async () => {
    const build = S705_ULTRA_V180_TEST4_BUILD;
    const test4 = entry("s705-705.59-ultra-v180t4-tester");
    expect(test4.bundledUrl).toBe(`./firmware/${build.file}?v=${build.headerSha256.slice(0, 8)}`);
    expect(await fileSha256(test4.bundledUrl!)).toBe(build.fileSha256);
    const read = async (file: string) =>
      parseFotaPackage(new Uint8Array(fs.readFileSync(`public/firmware/${file}`)));
    const pkg = await read(build.file);
    const test2 = await read(S705_ULTRA_V180_TEST2_BUILD.file);
    const v170 = await read(S705_ULTRA_V170_BUILD.file);
    expect(pkg.sha256Valid).toBe(true);
    expect(pkg.version).toBe("V310.1.705.59.ULTRA.v1.8T4");
    expect(test4.version.startsWith(`${pkg.version} `)).toBe(true);
    expect(pkg.targetProject).toBe("S705");
    expect(pkg.headerSha256).toBe(build.headerSha256);
    expect(pkg.regionShas[1]).toBe(build.cm4Sha256);
    expect(pkg.regionShas[3]).toBe(build.rofsSha256);
    // Same DSP, sounds and partition layout as Test 2; other code.
    expect(pkg.movers).toEqual(test2.movers);
    expect(pkg.regionShas[0]).toBe(test2.regionShas[0]);
    expect(pkg.regionShas[3]).toBe(test2.regionShas[3]);
    expect(pkg.regionShas[1]).not.toBe(test2.regionShas[1]);
    expect(testerBuildForSha(pkg.headerSha256)).toBe(test4);
    for (const v of ["V310.1.705.59", "V310.1.705.59.ULTRA.v1.7.0", "V310.1.705.59.ULTRA.v1.8T1", test2.version!, pkg.version!]) {
      expect(runsTesterBase(test4, v), v).toBe(true);
      expect(checkFotaProjectMatch(v, pkg.version, null, null).ok, v).toBe(true);
    }
    for (const back of [test2, v170]) {
      expect(checkFotaProjectMatch(pkg.version!, back.version, null, null).ok, back.version!).toBe(true);
    }
    for (const v of ["V310.1.865.10.ULTRA.v1.8T5", "V310.1.605.27", "V31.6.505.190"]) {
      expect(runsTesterBase(test4, v), v).toBe(false);
      expect(checkFotaProjectMatch(v, pkg.version, null, null).ok, v).toBe(false);
    }
    // Two owners run it, 2026-12-25: the notes say what works and what doesn't.
    expect(test4.advisories).toEqual(["testerBuildOne", "appleTvFullVolume"]);
    const text = catalogText("s705-705.59-ultra-v180t4-tester");
    expect(text).toMatch(/It runs on the earbuds of two owners/);
    expect(text).toMatch(/goes back to about 85 % by itself/);
    expect(text).toMatch(/Messages on a Mac still doesn.t\. The same on the iPhone if dictation/);
    expect(text).toMatch(/Stop and go back if/);
  });

  it("knows v1.8.0 Test 5, which keeps the volume of an Apple TV, and the way back to Test 4", async () => {
    const build = S705_ULTRA_V180_TEST5_BUILD;
    const test5 = entry("s705-705.59-ultra-v180t5-tester");
    expect(test5.bundledUrl).toBe(`./firmware/${build.file}?v=${build.headerSha256.slice(0, 8)}`);
    expect(await fileSha256(test5.bundledUrl!)).toBe(build.fileSha256);
    const read = async (file: string) =>
      parseFotaPackage(new Uint8Array(fs.readFileSync(`public/firmware/${file}`)));
    const pkg = await read(build.file);
    const test4 = await read(S705_ULTRA_V180_TEST4_BUILD.file);
    const v170 = await read(S705_ULTRA_V170_BUILD.file);
    expect(pkg.sha256Valid).toBe(true);
    expect(pkg.version).toBe("V310.1.705.59.ULTRA.v1.8T5");
    expect(test5.version.startsWith(`${pkg.version} `)).toBe(true);
    expect(pkg.targetProject).toBe("S705");
    expect(pkg.headerSha256).toBe(build.headerSha256);
    expect(pkg.regionShas[1]).toBe(build.cm4Sha256);
    expect(pkg.regionShas[3]).toBe(build.rofsSha256);
    // Same DSP, sounds and partition layout as Test 4; other code.
    expect(pkg.movers).toEqual(test4.movers);
    expect(pkg.regionShas[0]).toBe(test4.regionShas[0]);
    expect(pkg.regionShas[3]).toBe(test4.regionShas[3]);
    expect(pkg.regionShas[1]).not.toBe(test4.regionShas[1]);
    expect(testerBuildForSha(pkg.headerSha256)).toBe(test5);
    for (const v of ["V310.1.705.59", "V310.1.705.59.ULTRA.v1.7.0", "V310.1.705.59.ULTRA.v1.8T2", test4.version!, pkg.version!]) {
      expect(runsTesterBase(test5, v), v).toBe(true);
      expect(checkFotaProjectMatch(v, pkg.version, null, null).ok, v).toBe(true);
    }
    for (const back of [test4, v170]) {
      expect(checkFotaProjectMatch(pkg.version!, back.version, null, null).ok, back.version!).toBe(true);
    }
    for (const v of ["V310.1.865.10.ULTRA.v1.8T6", "V310.1.605.27", "V31.6.505.190"]) {
      expect(runsTesterBase(test5, v), v).toBe(false);
      expect(checkFotaProjectMatch(v, pkg.version, null, null).ok, v).toBe(false);
    }
    // One owner ran it, 2026-12-25, and confirmed the Apple TV part.
    expect(test5.advisories).toEqual(["testerBuildOne"]);
    expect(notesOf(test5).features).toContain("Keeps the volume of an Apple TV");
    const text = catalogText("s705-705.59-ultra-v180t5-tester");
    expect(text).toMatch(/One owner tried it/);
    expect(text).toMatch(/The earbuds hold three devices at the same time/);
    expect(text).toMatch(/Stop and go back if[^]*the Apple TV goes silent/);
  });

  it("offers the builds that let a short sound pass (#84) next to the ones without it", async () => {
    const read = async (file: string) =>
      parseFotaPackage(new Uint8Array(fs.readFileSync(`public/firmware/${file}`)));
    for (const [id, build, beforeId, before, project] of [
      ["s705-705.59-ultra-v180t6-tester", S705_ULTRA_V180_TEST6_BUILD, "s705-705.59-ultra-v180t5-tester", S705_ULTRA_V180_TEST5_BUILD, "S705"],
      ["s865-865.10-ultra-v180t7-tester", S865_ULTRA_V180_TEST7_BUILD, "s865-865.10-ultra-v180t6-tester", S865_ULTRA_V180_TEST6_BUILD, "S865"],
    ] as const) {
      const item = entry(id);
      expect(item.bundledUrl, id).toBe(`./firmware/${build.file}?v=${build.headerSha256.slice(0, 8)}`);
      expect(await fileSha256(item.bundledUrl!), id).toBe(build.fileSha256);
      const pkg = await read(build.file);
      const old = await read(before.file);
      expect(pkg.sha256Valid, id).toBe(true);
      expect(item.version.startsWith(`${pkg.version} `), id).toBe(true);
      expect(pkg.targetProject, id).toBe(project);
      expect(pkg.headerSha256, id).toBe(build.headerSha256);
      expect(pkg.regionShas[1], id).toBe(build.cm4Sha256);
      expect(pkg.regionShas[3], id).toBe(build.rofsSha256);
      // Same DSP, sounds and partition layout as the build before; other code.
      expect(pkg.movers, id).toEqual(old.movers);
      expect(pkg.regionShas[0], id).toBe(old.regionShas[0]);
      expect(pkg.regionShas[3], id).toBe(old.regionShas[3]);
      expect(pkg.regionShas[1], id).not.toBe(old.regionShas[1]);
      expect(testerBuildForSha(pkg.headerSha256), id).toBe(item);
      // Forward from the build before, and back again.
      expect(runsTesterBase(item, old.version!), id).toBe(true);
      expect(checkFotaProjectMatch(old.version!, pkg.version, null, null).ok, id).toBe(true);
      expect(checkFotaProjectMatch(pkg.version!, old.version, null, null).ok, id).toBe(true);
      const other = project === "S705" ? "V310.1.865.10.ULTRA.v1.8T7" : "V310.1.705.59.ULTRA.v1.8T6";
      for (const v of [other, "V310.1.605.27", "V31.6.505.190"]) {
        expect(runsTesterBase(item, v), `${id} ${v}`).toBe(false);
        expect(checkFotaProjectMatch(v, pkg.version, null, null).ok, `${id} ${v}`).toBe(false);
      }
      // It has a price that not everybody wants to pay, so it replaces nothing, and the candidate
      // for the final version, which does without it, does not replace this one.
      expect(OFFERED_FIRMWARES, id).toContain(item);
      const candidate = replacementFor(entry(beforeId))!;
      expect(candidate.id, id).toMatch(/v180t9-tester$/);
      expect(OFFERED_FIRMWARES, id).toContain(candidate);
      expect(catalogText(id), id).toMatch(/won't|will not be part of the final v1\.8\.0/);
      expect(catalogText(id), id).toMatch(/take Test 9 instead/);
      // The S705 one runs on one real pair. The notes say what it costs and what is uncertain.
      expect(item.advisories, id).toEqual([project === "S705" ? "testerBuildOne" : "testerBuild"]);
      const text = catalogText(id);
      expect(text, id).toMatch(/A short notification on the other device is not heard/);
      expect(text, id).toMatch(/It will most likely not help with Telegram/);
      expect(text, id).toMatch(/Calls and Siri don't wait/);
      expect(text, id).toMatch(/Stop and go back if/);
    }
  });

  it("offers the candidates for the final v1.8.0, untested and with what they cost", async () => {
    const read = async (file: string) =>
      parseFotaPackage(new Uint8Array(fs.readFileSync(`public/firmware/${file}`)));
    for (const [id, build, before, v170, project] of [
      ["s705-705.59-ultra-v180t9-tester", S705_ULTRA_V180_TEST9_BUILD, S705_ULTRA_V180_TEST5_BUILD, S705_ULTRA_V170_BUILD, "S705"],
      ["s865-865.10-ultra-v180t9-tester", S865_ULTRA_V180_TEST9_BUILD, S865_ULTRA_V180_TEST6_BUILD, S865_ULTRA_V170_BUILD, "S865"],
    ] as const) {
      const item = entry(id);
      expect(item.bundledUrl, id).toBe(`./firmware/${build.file}?v=${build.headerSha256.slice(0, 8)}`);
      expect(await fileSha256(item.bundledUrl!), id).toBe(build.fileSha256);
      const pkg = await read(build.file);
      expect(pkg.sha256Valid, id).toBe(true);
      expect(pkg.version, id).toMatch(/\.ULTRA\.v1\.8T9$/);
      expect(item.version.startsWith(`${pkg.version} `), id).toBe(true);
      expect(pkg.targetProject, id).toBe(project);
      expect(pkg.headerSha256, id).toBe(build.headerSha256);
      expect(pkg.regionShas[1], id).toBe(build.cm4Sha256);
      expect(pkg.regionShas[3], id).toBe(build.rofsSha256);
      expect(testerBuildForSha(pkg.headerSha256), id).toBe(item);
      // Same DSP, sounds and partition layout as the build it comes from; other code.
      const old = await read(before.file);
      expect(pkg.movers, id).toEqual(old.movers);
      expect(pkg.regionShas[0], id).toBe(old.regionShas[0]);
      expect(pkg.regionShas[3], id).toBe(old.regionShas[3]);
      expect(pkg.regionShas[1], id).not.toBe(old.regionShas[1]);
      // From every version of this board, and back again.
      const release = await read(v170.file);
      const maker = project === "S705" ? "V310.1.705.59" : "V310.1.865.10";
      for (const v of [maker, release.version!, old.version!, `${maker}.ULTRA.v1.8T7`, pkg.version!]) {
        expect(runsTesterBase(item, v), `${id} ${v}`).toBe(true);
        expect(checkFotaProjectMatch(v, pkg.version, null, null).ok, `${id} ${v}`).toBe(true);
      }
      for (const back of [old, release]) {
        expect(checkFotaProjectMatch(pkg.version!, back.version, null, null).ok, `${id} ${back.version}`).toBe(true);
      }
      const other = project === "S705" ? "V310.1.865.10.ULTRA.v1.8T9" : "V310.1.705.59.ULTRA.v1.8T9";
      for (const v of [other, "V310.1.605.27", "V31.6.505.190"]) {
        expect(runsTesterBase(item, v), `${id} ${v}`).toBe(false);
        expect(checkFotaProjectMatch(v, pkg.version, null, null).ok, `${id} ${v}`).toBe(false);
      }
      // Nobody has run it when it was added, so nothing new is promised.
      expect(item.advisories, id).toEqual(["testerBuild"]);
      expect(item.recommended, id).toBeFalsy();
      const text = catalogText(id);
      expect(text, id).toMatch(/Nobody has run it on/);
      expect(notesOf(item).features!.filter((f) => /untested/.test(f)).length, id).toBeGreaterThanOrEqual(2);
      expect(text, id).toMatch(/the Mac's old music doesn't start again by itself later either/);
      expect(text, id).toMatch(/Holding the button on the case does not start that reset/);
      expect(text, id).toMatch(/Stop and go back (to v1\.7\.0 )?if/);
    }
  });

  it("offers Test 8 for nods that are not recognised, beside the candidate and untested", async () => {
    const id = "s705-705.59-ultra-v180t8-tester";
    const build = S705_ULTRA_V180_TEST8_BUILD;
    const item = entry(id);
    const read = async (file: string) =>
      parseFotaPackage(new Uint8Array(fs.readFileSync(`public/firmware/${file}`)));
    expect(item.bundledUrl).toBe(`./firmware/${build.file}?v=${build.headerSha256.slice(0, 8)}`);
    expect(await fileSha256(item.bundledUrl!)).toBe(build.fileSha256);
    const pkg = await read(build.file);
    expect(pkg.sha256Valid).toBe(true);
    expect(pkg.version).toBe("V310.1.705.59.ULTRA.v1.8T8");
    expect(item.version.startsWith(`${pkg.version} `)).toBe(true);
    expect(pkg.targetProject).toBe("S705");
    expect(pkg.headerSha256).toBe(build.headerSha256);
    expect(pkg.regionShas[1]).toBe(build.cm4Sha256);
    expect(pkg.regionShas[3]).toBe(build.rofsSha256);
    expect(item.activePartitions).toEqual({
      cm4: { addr: 0x001ca000, length: 0x00195000, sha256: build.cm4Sha256 },
      rofs: { addr: 0x0046f000, length: 0x00032000, sha256: build.rofsSha256 },
    });
    expect(testerBuildForSha(pkg.headerSha256)).toBe(item);
    // Same DSP, sounds and partition layout as Test 5; other code.
    const test5 = await read(S705_ULTRA_V180_TEST5_BUILD.file);
    expect(pkg.movers).toEqual(test5.movers);
    expect(pkg.regionShas[0]).toBe(test5.regionShas[0]);
    expect(pkg.regionShas[3]).toBe(test5.regionShas[3]);
    expect(pkg.regionShas[1]).not.toBe(test5.regionShas[1]);
    // From every version of this board, and back again. No other board.
    const release = await read(S705_ULTRA_V170_BUILD.file);
    const test9 = await read(S705_ULTRA_V180_TEST9_BUILD.file);
    for (const v of ["V310.1.705.59", release.version!, test5.version!, test9.version!, pkg.version!]) {
      expect(runsTesterBase(item, v), v).toBe(true);
      expect(checkFotaProjectMatch(v, pkg.version, null, null).ok, v).toBe(true);
    }
    for (const back of [test5, test9, release]) {
      expect(checkFotaProjectMatch(pkg.version!, back.version, null, null).ok, back.version!).toBe(true);
    }
    for (const v of ["V310.1.865.10.ULTRA.v1.8T9", "V310.1.605.27", "V31.6.505.190"]) {
      expect(runsTesterBase(item, v), v).toBe(false);
      expect(checkFotaProjectMatch(v, pkg.version, null, null).ok, v).toBe(false);
    }
    // For a few people only: it takes nobody's place, and nothing takes its place.
    expect(replacementFor(item)).toBeNull();
    expect(COMMUNITY_FIRMWARES.filter((f) => f.supersededBy === id)).toEqual([]);
    const listed = OFFERED_FIRMWARES.filter((f) => f.modelId === item.modelId && f.tester).map((f) => f.id);
    expect(listed).toEqual([
      "s705-705.59-ultra-v180t9-tester",
      id,
      "s705-705.59-ultra-v180t6-tester",
    ]);
    // Nobody has run it when it was added, and the notes say what it lacks and how to test it.
    expect(item.advisories).toEqual(["testerBuild"]);
    expect(item.recommended).toBeFalsy();
    const text = catalogText(id);
    expect(text).toMatch(/only for people whose iPhone doesn't recognise their nods/);
    expect(text).toMatch(/does not have the two fixes of Test 9/);
    expect(text).toMatch(/Nobody has run it on real earbuds yet/);
    expect(text).toMatch(/Everything is off until you switch it on in Studio/);
    expect(text).toMatch(/12:30 to 6:30 is \+15/);
    expect(text).toMatch(/one earbud at a time/);
    expect(text).toMatch(/To go back, flash v1\.8\.0 Test 9, ULTRA v1\.7\.0 or the official firmware/);
    expect(text).toMatch(/Stop and go back if/);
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
