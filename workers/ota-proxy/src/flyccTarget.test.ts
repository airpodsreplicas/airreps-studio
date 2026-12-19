import { describe, expect, it } from "vitest";
import {
  flyccKeyModule,
  pickLatestFlyccTarget,
  sameFlyccRelease,
} from "./flyccTarget";

describe("FlyCC forced reinstall target selection", () => {
  it("extracts exact module segments without confusing prefix-sharing branches", () => {
    expect(
      flyccKeyModule("S505_cc ultra_AB1562AE_ENC+_V310.6.505.153", "S505_cc ultra"),
    ).toBe("AB1562AE_ENC+");
    expect(
      flyccKeyModule("S505_cc ultra_AB1562AE_ENC+_L2_V310.6.505.200", "S505_cc ultra"),
    ).toBe("AB1562AE_ENC+_L2");
    expect(
      flyccKeyModule("S505_other_AB1562AE_ENC+_V310.6.505.153", "S505_cc ultra"),
    ).toBeNull();
  });

  it("matches exact modules and strips only real side suffixes (_L, _R, _L2)", () => {
    const entries = [
      {
        key: "S505_cc ultra_AB1562AE_ENC+_V310.6.505.150",
        value: "S505_cc ultra_AB1562AE_ENC+_V310.6.505.153_fota",
      },
      {
        key: "S505_cc ultra_AB1562AE_ENC+_L2_V310.6.505.190",
        value: "S505_cc ultra_AB1562AE_ENC+_L2_V310.6.505.200_fota",
      },
    ];
    expect(
      pickLatestFlyccTarget(entries, "S505_cc ultra", "AB1562AE_ENC+")?.value,
    ).toBe("S505_cc ultra_AB1562AE_ENC+_V310.6.505.153_fota");
    expect(
      pickLatestFlyccTarget(entries, "S505_cc ultra", "AB1562AE_ENC+_L")?.value,
    ).toBe("S505_cc ultra_AB1562AE_ENC+_V310.6.505.153_fota");
    expect(
      pickLatestFlyccTarget(entries, "S505_cc ultra", "AB1562AE_ENC+_L2")?.value,
    ).toBe("S505_cc ultra_AB1562AE_ENC+_L2_V310.6.505.200_fota");
  });

  it("clears an older tie when a strictly newer build exists, and rejects ties on the max version", () => {
    const withNewer = [
      { key: "H25_cc_AB1562AE_V31.6.25.10", value: "H25_branchA_V310.6.25.11_fota" },
      { key: "H25_cc_AB1562AE_V31.6.25.11", value: "H25_branchB_V310.6.25.11_fota" },
      { key: "H25_cc_AB1562AE_V31.6.25.12", value: "H25_cc_AB1562AE_V310.6.25.13_fota" },
    ];
    expect(pickLatestFlyccTarget(withNewer, "H25_cc", "AB1562AE")?.value).toBe(
      "H25_cc_AB1562AE_V310.6.25.13_fota",
    );

    const tiedMax = [
      { key: "H25_cc_AB1562AE_V31.6.25.11", value: "H25_branchA_V310.6.25.13_fota" },
      { key: "H25_cc_AB1562AE_V31.6.25.12", value: "H25_branchB_V310.6.25.13_fota" },
    ];
    expect(pickLatestFlyccTarget(tiedMax, "H25_cc", "AB1562AE")).toBeNull();
  });

  it("refuses forced lookup without company or when company has multiple targets and no module", () => {
    const entries = [
      { key: "H25_cc_AB1562AE_V31.6.25.12", value: "H25_cc_A_V310.6.25.13_fota" },
      { key: "H25_cc_AB1562AE_V2_V31.6.25.12", value: "H25_cc_B_V310.6.25.13_fota" },
    ];
    expect(pickLatestFlyccTarget(entries, "", "AB1562AE")).toBeNull();
    expect(pickLatestFlyccTarget(entries, "H25_cc", "")).toBeNull();
  });

  it("normalizes H25 31.x and 310.x versions for same-version equality", () => {
    expect(sameFlyccRelease("V310.6.25.13", "31.6.25.13")).toBe(true);
    expect(sameFlyccRelease("V310.6.25.13", "V310.6.25.13")).toBe(true);
    expect(sameFlyccRelease("V310.6.25.13", "31.6.25.12")).toBe(false);
  });
});
