import { describe, expect, it } from "vitest";
import {
  assignLeftRightImages,
  isDualCupProject,
  planYfyFlash,
  type YfyFlashPlanInput,
} from "./flashGates";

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
