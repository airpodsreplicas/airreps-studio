import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  DemoHrRaceTransport,
  HR_UNVERIFIED_BOARD_PHRASE,
  assessHrBoard,
  flashHrTwsFota,
  getBullSuperOtaLookup,
  hrForeignImagesFromCatalog,
  hrKnownImagesFromCatalog,
  hrProfileFamily,
  isHrBoardCleared,
  probeHrRaceChannel,
  type HrBoardGate,
} from "./hrFota";
import { hrIcForChipCode } from "./hr";
import { isCatalogEntryCompatible, parseFotaPackage } from "./fota";
import { COMMUNITY_FIRMWARES, SUPPORTED_MODELS } from "./models";
import { RaceClient } from "./race";
import { HR_PROFILE_FAMILY_MODELS, resolveHrModel } from "../deviceView";

// A community report: HiCity "Gen 4 V2 HR", AT+CB chip code 15E, this OTA profile.
const A6E_VER = "A6E_BY_G02_A6F_ST_009_20250705_L";
const A6E = "A6E_BY_G02_A6F_ST";
const M03_VER = "A5G_BY_G23_M03_EQ2_012_20250715_L";
const M05_VER = "A5G_BY_G23_M05_ST_007_20260122_R";

const hrCatalog = COMMUNITY_FIRMWARES.filter(
  (f) => SUPPORTED_MODELS.find((m) => m.id === f.modelId)?.chipset === "airoha-hr",
);
const a5gPatches = hrCatalog.filter((f) => hrProfileFamily(f.hrDeviceType) === "A5G_BY_G23");

const readBundled = (url: string) =>
  new Uint8Array(
    fs.readFileSync(
      path.resolve(process.cwd(), "public", url.split("?")[0].replace(/^\.\//, "")),
    ),
  );

describe("HR model from the OTA profile and chip code", () => {
  it("decodes the reported chip code as BullSuper does", () => {
    expect(hrIcForChipCode("15E")).toBe("AB1563E");
    expect(hrIcForChipCode("05e")).toBe("AB1562AE");
    expect(hrIcForChipCode("ZZ")).toBeNull();
  });

  it("takes the profile families from the catalog locks: A5G_BY_G23 is Pro 2 V5.3 on AB1562", () => {
    expect(HR_PROFILE_FAMILY_MODELS.get("A5G_BY_G23")).toEqual({
      modelId: "pro2-v53-hr",
      icLine: "AB1562",
    });
    expect(hrProfileFamily(A6E_VER)).toBe("A6E_BY_G02");
    // A chip code in front is not an OTA profile.
    expect(hrProfileFamily("03E_HR_V53_1_1_100503_20250901_L")).toBeNull();
  });

  it("no longer labels the A6E / AB1563E unit as AirPods Pro 2", () => {
    const { model, code } = resolveHrModel({ otaVersion: A6E_VER, chipCode: "15E" });
    expect(model?.id).not.toBe("pro2-v53-hr");
    expect(code).toBe(A6E);
  });

  it("keeps Pro 2 V5.3 for A5G boards, unless the chip code names other silicon", () => {
    for (const [ver, chip] of [
      [M03_VER, "05E"],
      [M05_VER, "03M"],
      [M03_VER, ""],
    ]) {
      expect(resolveHrModel({ otaVersion: ver, chipCode: chip }).model?.id, `${ver} ${chip}`).toBe(
        "pro2-v53-hr",
      );
    }
    expect(resolveHrModel({ otaVersion: M03_VER, chipCode: "15E" }).model).toBeNull();
  });

  it("without a profile, only an ANC-class AB1562A chip code keeps the old Pro 2 label", () => {
    for (const chip of ["03", "03E", "03M", "05E", "06E"]) {
      expect(resolveHrModel({ otaVersion: null, chipCode: chip }).model?.id, chip).toBe(
        "pro2-v53-hr",
      );
    }
    // The demo unit reports a chip-code-first VER.
    expect(
      resolveHrModel({ otaVersion: "03E_HR_V53_1_1_100503_20250901_L", chipCode: "03E" }).model
        ?.id,
    ).toBe("pro2-v53-hr");
    for (const chip of ["02", "04", "04E", "14E", "15E", ""]) {
      const r = resolveHrModel({ otaVersion: null, chipCode: chip });
      expect(r.model, chip).toBeNull();
      expect(r.code).toBe(chip);
    }
  });
});

describe("HR board-line lock: A6E never gets an A5G iOS 27 patch", () => {
  const connected = getBullSuperOtaLookup(A6E_VER)!.deviceType;

  it("the official BullSuper lookup asks for the A6E profile only", () => {
    const lookup = getBullSuperOtaLookup(A6E_VER)!;
    expect(lookup.deviceType).toBe(A6E);
    expect(lookup.url).toContain(`deviceType=${A6E}&`);
    expect(lookup.url).not.toContain("A5G");
  });

  it("the catalog offers none of the A5G patches to an A6E unit", () => {
    expect(a5gPatches.length).toBeGreaterThanOrEqual(2);
    for (const f of a5gPatches) {
      expect(
        isCatalogEntryCompatible({
          sessionChipset: "hr",
          connectedProject: null,
          connectedHrDeviceType: connected,
          entryChipset: "airoha-hr",
          entryProject: null,
          entryHrDeviceType: f.hrDeviceType,
        }),
        f.id,
      ).toBe(false);
    }
  });

  it("refuses a bundled A5G patch loaded by hand, from any source, whatever is typed", async () => {
    const knownImages = hrKnownImagesFromCatalog(COMMUNITY_FIRMWARES);
    const foreignImages = hrForeignImagesFromCatalog(COMMUNITY_FIRMWARES);
    for (const f of a5gPatches) {
      const pkg = await parseFotaPackage(readBundled(f.bundledUrl!));
      expect(pkg.sha256Valid).toBe(true);
      for (const source of ["file", "vendor-lookup"] as const) {
        const verdict = assessHrBoard([pkg], {
          connectedDeviceType: connected,
          knownImages,
          foreignImages,
          source,
        });
        expect(verdict, `${f.id} ${source}`).toMatchObject({
          status: "blocked",
          kind: "other-family",
        });
        for (const typed of [A6E, f.hrDeviceType!, HR_UNVERIFIED_BOARD_PHRASE]) {
          expect(isHrBoardCleared(verdict, typed)).toBe(false);
        }
      }
      // Same board line, other board: still the existing typed confirmation.
      const sibling = a5gPatches.find((o) => o.hrDeviceType !== f.hrDeviceType)!;
      expect(
        assessHrBoard([pkg], {
          connectedDeviceType: sibling.hrDeviceType!,
          knownImages,
          source: "file",
        }).status,
      ).toBe("needs-confirmation");
    }
  });

  it("the flasher sends nothing when an A5G patch meets an A6E board", async () => {
    const patch = a5gPatches[0];
    const data = readBundled(patch.bundledUrl!);
    // An AB1563E unit is refused earlier, by the update-method check. Here the RACE chip
    // name is an AB1562 one, so the board-line check is what stops it.
    const transport = new DemoHrRaceTransport({ chipName: "AB1562AE", agentSide: "right" });
    const race = new RaceClient(transport);
    const probe = await probeHrRaceChannel(race, "AB1562AE");
    const write = vi.spyOn(transport, "write");
    const gate: HrBoardGate = {
      connectedDeviceType: connected,
      knownImages: hrKnownImagesFromCatalog(COMMUNITY_FIRMWARES),
      source: "file",
      confirmation: patch.hrDeviceType!,
    };
    await expect(
      flashHrTwsFota(race, { mode: "dual", leftData: data, rightData: data }, 90, 90, {
        hrChipModel: "AB1562AE",
        probe,
        boardGate: gate,
        onProgress: () => {},
      }),
    ).rejects.toThrow(/different board line.*Nothing was written/i);
    expect(write).not.toHaveBeenCalled();
    await race.close();
  });
});
