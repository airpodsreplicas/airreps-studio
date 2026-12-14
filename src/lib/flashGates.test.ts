import fs from "node:fs";
import { describe, expect, it } from "vitest";
import {
  assignLeftRightImages,
  deviceProjectForChipCheck,
  isDualCupProject,
  isPackageChipAccepted,
  planYfyFlash,
  type YfyFlashPlanInput,
} from "./flashGates";
import {
  checkFotaProjectMatch,
  classifyAirohaChipFamily,
  getFlyccFotaUrls,
  knownChipForProject,
  parseFotaPackage,
  resolveDeviceChipFamily,
} from "./fota";
import { resolveModel } from "../util";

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
    expect(() => assignLeftRightImages(null, pair)).toThrow(
      /Could not tell whether the connected earbud is left or right/i,
    );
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
    expect(fs.readFileSync("src/tabs/FirmwareTab.tsx", "utf8")).toMatch(
      /project: deviceProjectForChipCheck\(\{ connectedProject, projectMatch \}\)/,
    );
  });
});
