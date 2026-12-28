import fs from "node:fs";
import { describe, expect, it } from "vitest";
import {
  assignLeftRightImages,
  deviceProjectForChipCheck,
  isBleFlashOnIos,
  isDualCupProject,
  isPackageChipAccepted,
  officialUpdateWipesSounds,
  planYfyFlash,
  type YfyFlashPlanInput,
} from "./flashGates";
import {
  checkFotaProjectMatch,
  classifyAirohaChipFamily,
  parseFotaPackage,
  requireProjectMatch,
  resolveDeviceChipFamily,
} from "./fota";
import { MESSAGES } from "../testing/messages";
import { resolveModel } from "../util";
import { borrowsVersion, getFlyccFotaUrls, knownChipForProject } from "./airohaProject";

const base: YfyFlashPlanInput = {
  deviceProject: "S865",
  packageProject: "S865",
  isMaxHeadset: false,
  isDeviceAb1562: false,
  partnerLinked: true,
  hasLeftRightPair: false,
  fileName: "V310.1.865.10_fota.bin",
  pkg: { version: "V310.1.865.10.ULTRA", targetBoard: null },
};

describe("TigerBuilder flash routing gates", () => {
  it("routes the normal cases to the flasher they always used", () => {
    // Unified AB157x image, mirrored by the agent.
    expect(planYfyFlash(base)).toEqual({
      ok: true,
      route: "tws",
      dualCup: false,
    });
    // Single-chip headset (H20): one image, single-unit path.
    expect(
      planYfyFlash({
        ...base,
        deviceProject: "H20",
        packageProject: "H20",
        isMaxHeadset: true,
        partnerLinked: false,
        fileName: "H20_cc_pro_max_AB1561M_V152.6.20.126_FotaPackage.bin",
        pkg: { version: "version_string", targetBoard: null },
      }),
    ).toEqual({ ok: true, route: "single-unit", dualCup: false });
    // Dual AB156x buds, one side-neutral image for both.
    expect(
      planYfyFlash({
        ...base,
        deviceProject: "S505",
        packageProject: "S505",
        isDeviceAb1562: true,
        fileName: "S505_V310.6.505.190_fota.bin",
        pkg: { version: "V310.6.505.190", targetBoard: null },
      }),
    ).toEqual({ ok: true, route: "same-image-both-buds", dualCup: false });
    // Dual AB156x buds with a verified left + right pair.
    expect(
      planYfyFlash({
        ...base,
        deviceProject: "S505",
        packageProject: "S505",
        isDeviceAb1562: true,
        hasLeftRightPair: true,
      }),
    ).toEqual({ ok: true, route: "left-right-pair", dualCup: false });
  });

  it("refuses a firmware write over Web Bluetooth from an iPhone or iPad", () => {
    const iphoneBle = {
      ...base,
      deviceProject: "S605",
      packageProject: "S605",
      pkg: { version: "V310.1.605.27.ULTRA.v1.5.0", targetBoard: null },
      transport: "webbluetooth" as const,
      hostOs: "ios" as const,
    };
    const plan = planYfyFlash(iphoneBle);
    expect(plan).toMatchObject({ ok: false, refusal: "ble-ios" });
    expect(isBleFlashOnIos(iphoneBle)).toBe(true);
    // The refusal comes first: a loaded official image over BLE on iOS is refused too, and so
    // is a left/right pair or a withheld build.
    expect(
      planYfyFlash({ ...iphoneBle, hasLeftRightPair: true }),
    ).toMatchObject({ refusal: "ble-ios" });
    expect(
      planYfyFlash({ ...iphoneBle, packageWithheld: true }),
    ).toMatchObject({ refusal: "ble-ios" });
    for (const locale of ["en", "zh"] as const) {
      expect(MESSAGES[locale]["firmware.gateBleIos"].length).toBeGreaterThan(20);
      expect(MESSAGES[locale]["firmware.checkTransport"]).toBeTruthy();
      expect(MESSAGES[locale]["firmware.transportBleIosDetail"]).toBeTruthy();
    }
    expect(MESSAGES.en["firmware.gateBleIos"]).toMatch(/computer/i);
  });

  it("feeds the firmware tab's plan from the live transport and host", () => {
    const tab = fs.readFileSync("src/firmware/useTbFlasher.ts", "utf8");
    expect(tab).toMatch(/transport: yfy\?\.kind \?\? null,\s+hostOs: detectHostOs\(\),/);
    // The refusal is part of `allOk`, so the Flash button cannot enable around it.
    expect(tab).toMatch(/flashPlan\.ok &&\s+layoutGuardOk/);
    expect(tab).toMatch(/refusal === "ble-ios"/);
  });

  it("does not refuse other transports and hosts for the same image", () => {
    const ok = { ok: true, route: "tws", dualCup: false };
    // Computer over Web Serial or the macOS Bridge.
    expect(planYfyFlash({ ...base, transport: "webserial", hostOs: "windows" })).toEqual(ok);
    expect(planYfyFlash({ ...base, transport: "bridge", hostOs: "macos" })).toEqual(ok);
    // BLE from a computer or an Android phone is still allowed (documented in the README).
    expect(planYfyFlash({ ...base, transport: "webbluetooth", hostOs: "windows" })).toEqual(ok);
    expect(planYfyFlash({ ...base, transport: "webbluetooth", hostOs: "android" })).toEqual(ok);
    // The demo session on an iPhone never reaches a device.
    expect(planYfyFlash({ ...base, transport: "demo", hostOs: "ios" })).toEqual(ok);
    // An iPhone with a transport that is not BLE, or an unknown transport, is not this refusal.
    expect(planYfyFlash({ ...base, transport: null, hostOs: "ios" })).toEqual(ok);
    expect(isBleFlashOnIos({ transport: "webbluetooth", hostOs: null })).toBe(false);
  });

  it("refuses a single side-specific file on dual AB156x buds", () => {
    const ab1562 = {
      ...base,
      deviceProject: "S505",
      packageProject: "S505",
      isDeviceAb1562: true,
    };
    const left = planYfyFlash({
      ...ab1562,
      fileName: "S505_V310.6.505.190_L_fota.bin",
      pkg: { version: "V310.6.505.190", targetBoard: null },
    });
    expect(left).toMatchObject({
      ok: false,
      refusal: "side-specific-file",
      side: "left",
    });
    const right = planYfyFlash({
      ...ab1562,
      fileName: "S505_V310.6.505.190_R_fota.bin",
      pkg: { version: "V310.6.505.190", targetBoard: null },
    });
    expect(right).toMatchObject({
      ok: false,
      refusal: "side-specific-file",
      side: "right",
    });
    // Not waved through by an unlinked partner either.
    expect(
      planYfyFlash({
        ...ab1562,
        partnerLinked: false,
        fileName: "S505_V310.6.505.190_R_fota.bin",
      }),
    ).toMatchObject({ ok: false, refusal: "side-specific-file" });
  });

  it("requires a left + right pair and a linked partner on the dual-cup H25", () => {
    expect(isDualCupProject("H25")).toBe(true);
    expect(isDualCupProject(" h25 ")).toBe(true);
    expect(isDualCupProject("H20")).toBe(false);
    expect(isDualCupProject(null)).toBe(false);

    const h25 = {
      ...base,
      deviceProject: "H25",
      packageProject: "H25",
      isMaxHeadset: true,
      isDeviceAb1562: true,
      fileName: "H25_V310.6.25.13_fota.bin",
      pkg: { version: "V310.6.25.13", targetBoard: null },
    };
    // A single manually loaded image used to take the single-unit path: one cup only.
    expect(planYfyFlash(h25)).toMatchObject({
      ok: false,
      refusal: "dual-cup-needs-pair",
      dualCup: true,
    });
    // A pair without the second cup linked would also leave one cup behind.
    expect(
      planYfyFlash({ ...h25, hasLeftRightPair: true, partnerLinked: false }),
    ).toMatchObject({ ok: false, refusal: "dual-cup-needs-partner" });
    // Pair + linked partner is the only way through.
    expect(planYfyFlash({ ...h25, hasLeftRightPair: true })).toEqual({
      ok: true,
      route: "left-right-pair",
      dualCup: true,
    });
    // Recovery: the device reports no project, the package alone says H25.
    expect(
      planYfyFlash({ ...h25, deviceProject: null }),
    ).toMatchObject({ ok: false, refusal: "dual-cup-needs-pair" });
    expect(
      planYfyFlash({ ...h25, deviceProject: null, hasLeftRightPair: true }),
    ).toMatchObject({ ok: true, route: "left-right-pair" });
  });

  it("refuses a left + right pair on earbuds whose partner is not linked", () => {
    expect(
      planYfyFlash({
        ...base,
        deviceProject: "S505",
        packageProject: "S505",
        isDeviceAb1562: true,
        hasLeftRightPair: true,
        partnerLinked: false,
      }),
    ).toMatchObject({ ok: false, refusal: "pair-needs-partner" });
  });

  it("never guesses which bud is left or right", () => {
    const pair = { left: "L-image", right: "R-image" };
    expect(() => assignLeftRightImages(null, pair)).toThrow(/which earbud is connected/i);
    expect(assignLeftRightImages("left", pair)).toEqual({
      agent: "L-image",
      partner: "R-image",
      agentSide: "left",
      partnerSide: "right",
    });
    expect(assignLeftRightImages("right", pair)).toEqual({
      agent: "R-image",
      partner: "L-image",
      agentSide: "right",
      partnerSide: "left",
    });
  });
});

describe("device chip family for the \"Target chip matches\" check", () => {
  const bundled = async (name: string) =>
    parseFotaPackage(new Uint8Array(fs.readFileSync(`public/firmware/${name}`)));

  it("classifies S62 and S65 as AB156x even though their model card's label names AB1571AM", async () => {
    const cases = [
      { version: "V31.6.62.15", project: "S62", chip: "AB1563E", file: "S62_V31.6.62.15_ultra_chimes_L_fota.bin" },
      { version: "V31.6.65.6", project: "S65", chip: "AB1562E", file: "S65_V31.6.65.6_ultra_chimes_R_fota.bin" },
    ];
    const ab1571 = await bundled("V310.1.605.27_fota.bin");
    for (const c of cases) {
      const urls = getFlyccFotaUrls(c.version);
      expect(urls?.project, c.project).toBe(c.project);
      expect(knownChipForProject(c.project), c.project).toBe(c.chip);

      // The bug: both projects share a model card with S605, and its display label
      // leads with AB1571AM. Joined into one hint string, that label won.
      const label = resolveModel(c.version)?.chipLabel ?? "";
      expect(label, c.project).toMatch(/AB1571AM/);
      expect(classifyAirohaChipFamily(`${urls?.chip} ${label}`), c.project).toBe("AB157x");

      // Nothing reported by the device: the project decides.
      const fromProject = resolveDeviceChipFamily({ reported: [null, undefined, ""], project: c.project });
      expect(fromProject, c.project).toEqual({ family: "AB1562", source: "project" });
      // The device names its chip: that is used directly.
      expect(
        resolveDeviceChipFamily({
          reported: ["IoT_SDK_for_BT_Audio", `${c.chip}_ENC+_L`, "AB1562_SDK_V1.3.0"],
          project: c.project,
        }),
        c.project,
      ).toEqual({ family: "AB1562", source: "device" });

      // A real package for this project now passes the chip check, and an AB1571 one does not.
      const own = await bundled(c.file);
      expect(own.targetProject, c.project).toBe(c.project);
      expect(
        isPackageChipAccepted({ deviceFamily: fromProject.family, isMaxHeadset: false, pkg: own }),
        c.project,
      ).toBe(true);
      expect(
        isPackageChipAccepted({ deviceFamily: fromProject.family, isMaxHeadset: false, pkg: ab1571 }),
        c.project,
      ).toBe(false);
    }
  });

  it("keeps the three AB1571AM models on the AB1571 check", async () => {
    const cases = [
      { version: "V310.1.865.8", project: "S865", file: "V310.1.865.10_fota.bin" },
      { version: "V310.1.705.50", project: "S705", file: "V310.1.705.59_fota.bin" },
      { version: "V310.1.605.20", project: "S605", file: "V310.1.605.27_fota.bin" },
    ];
    const ab1563 = await bundled("S62_V31.6.62.15_ultra_chimes_L_fota.bin");
    for (const c of cases) {
      expect(getFlyccFotaUrls(c.version)?.project, c.project).toBe(c.project);
      expect(knownChipForProject(c.project), c.project).toBe("AB1571AM");
      const fromProject = resolveDeviceChipFamily({ reported: [], project: c.project });
      expect(fromProject, c.project).toEqual({ family: "AB157x", source: "project" });
      // What these earbuds report in build info.
      expect(
        resolveDeviceChipFamily({
          reported: ["IoT_SDK_for_BT_Audio_V3.10.0.c43sp_YFY_1", "ab157x_evk"],
          project: c.project,
        }),
        c.project,
      ).toEqual({ family: "AB157x", source: "device" });

      const own = await bundled(c.file);
      expect(own.targetProject, c.project).toBe(c.project);
      expect(
        isPackageChipAccepted({ deviceFamily: fromProject.family, isMaxHeadset: false, pkg: own }),
        c.project,
      ).toBe(true);
      // An AB156x package is still refused on an AB1571 device.
      expect(
        isPackageChipAccepted({ deviceFamily: fromProject.family, isMaxHeadset: false, pkg: ab1563 }),
        c.project,
      ).toBe(false);
    }
  });

  it("falls back safely when the chip cannot be identified", async () => {
    // Device strings that name two families cancel out; the project decides.
    expect(
      resolveDeviceChipFamily({ reported: ["AB1562_SDK_V1.3.0", "ab157x_evk"], project: "S505" }),
    ).toEqual({ family: "AB1562", source: "project" });
    // No chip named and a project this app has no record of: unknown, not a guess.
    expect(resolveDeviceChipFamily({ reported: ["2023/05/15 17:51:24"], project: "S999" })).toEqual({
      family: "unknown",
      source: "none",
    });
    expect(knownChipForProject(null)).toBeNull();
    // An unidentified two-bud device stays on the strict AB1571 check, as before.
    const ab1563 = await bundled("S62_V31.6.62.15_ultra_chimes_L_fota.bin");
    const ab1571 = await bundled("V310.1.865.10_fota.bin");
    expect(isPackageChipAccepted({ deviceFamily: "unknown", isMaxHeadset: false, pkg: ab1563 })).toBe(false);
    expect(isPackageChipAccepted({ deviceFamily: "unknown", isMaxHeadset: false, pkg: ab1571 })).toBe(true);
    expect(isPackageChipAccepted({ deviceFamily: "unknown", isMaxHeadset: false, pkg: null })).toBe(false);
  });

  it("takes the project from the company tag when the device reports no version", () => {
    // A headset that reports only its company tag: there is no version string to derive a
    // project from, but the model check resolves one, and the chip check must use it.
    const pkgName = "H20_cc_pro_max_AB1561M_V152.6.20.126_FotaPackage.bin";
    const companyOnly = checkFotaProjectMatch(null, "V152.6.20.126", pkgName, "H20_cc pro max");
    expect(companyOnly).toMatchObject({ ok: true, deviceProject: "H20" });
    const project = deviceProjectForChipCheck({ connectedProject: null, projectMatch: companyOnly });
    expect(project).toBe("H20");
    expect(resolveDeviceChipFamily({ reported: [null], project })).toEqual({
      family: "AB1562",
      source: "project",
    });
    // Without that project the family is unknown and the AB156x package would be refused.
    expect(resolveDeviceChipFamily({ reported: [null], project: null }).family).toBe("unknown");

    // The version string's project still wins when there is one.
    expect(
      deviceProjectForChipCheck({ connectedProject: "S865", projectMatch: companyOnly }),
    ).toBe("S865");
    // A device that reports nothing gets no project from the package it is offered...
    const silent = checkFotaProjectMatch(null, "V152.6.20.126", pkgName, null);
    expect(silent.ok).toBe(false);
    expect(deviceProjectForChipCheck({ connectedProject: null, projectMatch: silent })).toBeNull();
    // ...unless the owner typed the recovery confirmation for that project.
    const recovered = checkFotaProjectMatch(null, "V152.6.20.126", pkgName, null, "h20");
    expect(recovered).toMatchObject({ ok: true, viaRecoveryOverride: true });
    expect(deviceProjectForChipCheck({ connectedProject: null, projectMatch: recovered })).toBe("H20");
    expect(deviceProjectForChipCheck({ connectedProject: null, projectMatch: null })).toBeNull();
    // The firmware tab feeds the chip check from this rule.
    expect(fs.readFileSync("src/firmware/useTbFlasher.ts", "utf8")).toMatch(
      /project: deviceProjectForChipCheck\(\{ connectedProject, projectMatch \}\)/,
    );
  });

  it("refuses earbuds that borrowed the version number of another model", async () => {
    // As a real pair reported it: the number of an AirPods 3 V1E TB, another chip, no board.
    const reported = "31.3.45.121";
    const file = "S45_V31.6.45.153_ultra_chimes_L_fota.bin";
    const pkg = await bundled(file);
    const real = checkFotaProjectMatch(reported, pkg.version, file, "S45_cc ultra");
    expect(real).toEqual({ ok: true, deviceProject: "S45", pkgProject: "S45" });
    for (const confirmed of [null, "S45"]) {
      const copy = checkFotaProjectMatch(reported, pkg.version, file, "Airoha_L", confirmed);
      expect(copy).toMatchObject({ ok: false, deviceProject: "S45", text: { key: "flash.model.borrowed" } });
      expect(copy.recoveryToken).toBeUndefined();
      expect(checkFotaProjectMatch(null, pkg.version, file, "Airoha_L", confirmed).ok).toBe(false);
    }
    // Also before the refusal the guided page for the S52 can lift.
    const s52 = checkFotaProjectMatch("130.6.52.128", "V130.6.52.128", null, "Airoha_L");
    expect(s52).toMatchObject({ ok: false, text: { key: "flash.model.borrowed" } });
    // The engine asks the same question before it sends anything.
    expect(() => requireProjectMatch(pkg, { expectedDeviceVersion: reported, expectedDeviceCompany: "Airoha_L", onProgress: () => {} })).toThrow();
    // No company at all is how AB157x earbuds answer.
    for (const none of [null, "", " "]) expect(borrowsVersion(none)).toBe(false);
    for (const named of ["S45_cc ultra", "S45_ultra", "S235_Gbuds 2", "S52_GreenBuds", "H25_cc ultra max", "S505"]) {
      expect(borrowsVersion(named), named).toBe(false);
    }
  });

  it("refuses an update that erases sounds Studio cannot put back", () => {
    const S52 = ["130.6.52.29", "V130.6.52.128", "S52_cc pro_AB1562F_V130.6.52.128_left_FotaPackage.bin", "S52_cc pro"] as const;
    const s52 = checkFotaProjectMatch(...S52);
    expect(s52).toMatchObject({ ok: false, deviceProject: "S52", pkgProject: "S52" });
    expect(s52.text?.key).toBe("flash.model.wipesSounds");
    // Typing the model code for earbuds that report nothing does not get around it.
    expect(checkFotaProjectMatch(null, S52[1], S52[2], null, "S52").ok).toBe(false);
    // The other V5.2 TB keeps its sounds outside the area an update is parked in.
    expect(checkFotaProjectMatch("31.6.505.190", "V310.6.505.190").ok).toBe(true);

    const left = { role: "left", filename: "L.bin", proxyPath: "/l" } as const;
    const right = { role: "right", filename: "R.bin", proxyPath: "/r" } as const;
    const sounds = { role: "filesystem", filename: "FileSystemImage.bin", proxyPath: "/f" } as const;
    expect(officialUpdateWipesSounds({ project: "S52", mode: "dual-lr", files: [left, right] })).toBe(true);
    expect(officialUpdateWipesSounds({ project: "S999", mode: "dual-lr", files: [left, right, sounds] })).toBe(true);
    expect(officialUpdateWipesSounds({ project: "S505", mode: "dual-lr", files: [left, right] })).toBe(false);
    // Max headsets get their sounds from a package of their own that Studio can flash.
    expect(officialUpdateWipesSounds({ project: "H23", mode: "single-rofs", files: [sounds] })).toBe(false);
  });
});
