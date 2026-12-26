import fs from "node:fs";
import { describe, expect, it } from "vitest";
import {
  deviceProjectForChipCheck,
  isPackageChipAccepted,
  planYfyFlash,
} from "./flashGates";
import {
  checkFotaProjectMatch,
  isCatalogEntryCompatible,
  parseFotaPackage,
  requireProjectMatch,
  resolveDeviceChipFamily,
} from "./fota";
import {
  assessHrBoard,
  checkHrFotaCompatibility,
  hrForeignImagesFromCatalog,
  hrKnownImagesFromCatalog,
} from "./hrFota";
import {
  COMMUNITY_FIRMWARES,
  SUPPORTED_MODELS,
  WITHHELD_FIRMWARES,
  isWithheldFirmwareSha,
  type CommunityFirmwareEntry,
} from "./models";
import { getFlyccFotaUrls } from "./airohaProject";
import { BUILD_ID, KNOWN_VERSIONS, TEST_FILES } from "../s52/files";
import { MESSAGES } from "../testing/messages";

/**
 * Every TigerBuilder (FlyCC) package the catalog offers must pass the flash gates on the
 * model it is listed for. The gates are assembled here the same way `FirmwareTab` assembles
 * them, from a device that reports the stock version of the same project, so a gate that
 * starts refusing a listed package fails this test instead of reaching a user.
 */

const fileNameOf = (url: string) => url.split("?")[0].split("/").pop() as string;
const bundled = (url: string) =>
  new Uint8Array(fs.readFileSync(`public/firmware/${fileNameOf(url)}`));

const yfyEntries = COMMUNITY_FIRMWARES.filter((entry) => {
  const model = SUPPORTED_MODELS.find((m) => m.id === entry.modelId);
  return (
    model?.chipset === "airoha-yfy" &&
    Boolean(entry.bundledUrl || (entry.bundledLeftUrl && entry.bundledRightUrl))
  );
});

async function assessOnOwnModel(
  entry: CommunityFirmwareEntry,
  device: { reported: string[]; partnerLinked: boolean },
) {
  const model = SUPPORTED_MODELS.find((m) => m.id === entry.modelId)!;
  const pair = Boolean(entry.bundledLeftUrl && entry.bundledRightUrl);
  const leftUrl = (pair ? entry.bundledLeftUrl : entry.bundledUrl) as string;
  const fileName = fileNameOf(leftUrl);
  const leftBytes = bundled(leftUrl);
  const pkg = await parseFotaPackage(leftBytes);
  const rightPkg = pair
    ? await parseFotaPackage(bundled(entry.bundledRightUrl as string))
    : null;

  // A device of the same project on its stock version: the version number in the file name.
  const deviceVersion = /V\d+\.\d+\.\d+\.\d+/.exec(fileName)?.[0] ?? null;
  const urls = deviceVersion ? getFlyccFotaUrls(deviceVersion) : null;
  const connectedProject = urls?.project ?? null;
  const isMaxHeadset = model.category === "max";

  const listed = isCatalogEntryCompatible({
    sessionChipset: "yfy",
    connectedProject,
    connectedHrDeviceType: null,
    connectedHuilianProductMode: null,
    entryChipset: model.chipset,
    entryProject: entry.targetProject ?? model.yfyProject,
    entryHrDeviceType: entry.hrDeviceType,
    entryHuilianProductMode: entry.huilianProductMode,
  });
  const projectMatch = checkFotaProjectMatch(
    deviceVersion,
    pkg.version,
    fileName,
    null,
    "",
  );
  const deviceFamily = resolveDeviceChipFamily({
    reported: device.reported,
    project: deviceProjectForChipCheck({ connectedProject, projectMatch }),
  }).family;
  const chipOk = isPackageChipAccepted({ deviceFamily, isMaxHeadset, pkg });
  const plan = planYfyFlash({
    deviceProject: projectMatch.deviceProject ?? connectedProject,
    packageProject: projectMatch.pkgProject ?? null,
    isMaxHeadset,
    isDeviceAb1562: deviceFamily === "AB1562",
    partnerLinked: device.partnerLinked,
    hasLeftRightPair: pair,
    fileName,
    pkg,
    packageWithheld: isWithheldFirmwareSha(pkg.headerSha256),
  });
  const shaOk =
    pkg.sha256Valid &&
    (!entry.sha256 || pkg.headerSha256 === entry.sha256.toLowerCase()) &&
    (!rightPkg ||
      (rightPkg.sha256Valid &&
        (!entry.rightSha256 ||
          rightPkg.headerSha256 === entry.rightSha256.toLowerCase())));

  // The flasher repeats the project check on every image it is handed.
  const flasherOptions = {
    expectedDeviceVersion: deviceVersion,
    expectedDeviceCompany: null,
    fallbackPkgHint: fileName,
    recoveryProjectConfirmation: "",
    onProgress: () => {},
  };
  let flasherRefusal: string | null = null;
  try {
    requireProjectMatch(pkg, flasherOptions);
    if (rightPkg) requireProjectMatch(rightPkg, flasherOptions);
  } catch (e) {
    flasherRefusal = (e as Error).message;
  }

  return {
    deviceVersion,
    connectedProject,
    isMaxHeadset,
    pair,
    listed,
    projectMatch,
    deviceFamily,
    chipOk,
    plan,
    shaOk,
    flasherRefusal,
  };
}

describe("a build with a page of its own", () => {
  it("is refused by the gates of the normal installer, on the very earbuds it is for", async () => {
    const guided = COMMUNITY_FIRMWARES.filter((e) => e.guide);
    expect(guided.map((e) => e.id)).toEqual([BUILD_ID]);
    const [entry] = guided;
    expect([entry.sha256, entry.rightSha256]).toEqual([TEST_FILES.left.payloadSha256, TEST_FILES.right.payloadSha256]);
    expect([entry.bundledLeftUrl, entry.bundledRightUrl].map((url) => fileNameOf(url!))).toEqual([
      TEST_FILES.left.name,
      TEST_FILES.right.name,
    ]);
    expect([...entry.tester!.fromVersions].sort()).toEqual([...KNOWN_VERSIONS].sort());
    const r = await assessOnOwnModel(entry, { reported: ["AB1562F"], partnerLinked: true });
    // It is theirs in every other way.
    expect(r).toMatchObject({ connectedProject: "S52", listed: true, chipOk: true, shaOk: true });
    expect(r.projectMatch).toMatchObject({ ok: false, text: { key: "flash.model.wipesSounds" } });
    expect(r.projectMatch.recoveryToken).toBeUndefined();
    expect(r.flasherRefusal).toContain(MESSAGES.en["flash.model.wipesSounds"]);
  });
});

describe("every listed TigerBuilder package is flashable on its own model", () => {
  it("covers the whole TigerBuilder catalog", () => {
    expect(yfyEntries.length).toBeGreaterThanOrEqual(20);
  });

  for (const entry of yfyEntries.filter((e) => !e.guide)) {
    it(`${entry.id}`, async () => {
      // Earbuds that name no chip themselves, and a single-chip headset has no partner.
      const model = SUPPORTED_MODELS.find((m) => m.id === entry.modelId)!;
      const pair = Boolean(entry.bundledLeftUrl && entry.bundledRightUrl);
      const partnerLinked = model.category !== "max" || pair;
      const r = await assessOnOwnModel(entry, { reported: [], partnerLinked });

      expect(r.deviceVersion, "device version").not.toBeNull();
      expect(r.connectedProject, "connected project").toBe(
        entry.targetProject ?? model.yfyProject,
      );
      expect(r.listed, "shown for this model").toBe(true);
      expect(r.projectMatch, "project check").toMatchObject({ ok: true });
      expect(r.projectMatch.viaRecoveryOverride, "no override needed").toBeFalsy();
      expect(r.chipOk, `chip check (${r.deviceFamily})`).toBe(true);
      expect(r.plan, "flash plan").toMatchObject({ ok: true });
      expect(r.shaOk, "catalog hashes").toBe(true);
      expect(r.flasherRefusal, "flasher project check").toBeNull();

      // The route is the one the hardware needs.
      const route = r.plan.ok ? r.plan.route : null;
      if (pair) expect(route).toBe("left-right-pair");
      else if (r.isMaxHeadset) expect(route).toBe("single-unit");
      else expect(route).toBe("tws");

      // The same package on a different model stays refused, with no override offered.
      const project = entry.targetProject ?? model.yfyProject;
      const otherVersion = project === "S705" ? "V310.1.865.8" : "V310.1.705.59";
      const url = (pair ? entry.bundledLeftUrl : entry.bundledUrl) as string;
      const pkg = await parseFotaPackage(bundled(url));
      const crossModel = checkFotaProjectMatch(
        otherVersion,
        pkg.version,
        fileNameOf(url),
        null,
        project,
      );
      expect(crossModel.ok, "cross-model").toBe(false);
      expect(crossModel.recoveryToken, "cross-model override").toBeUndefined();
    });
  }
});

describe("every listed HR package clears the board check on its own board", () => {
  const hrEntries = COMMUNITY_FIRMWARES.filter((e) => e.hrDeviceType && e.bundledUrl);
  const knownImages = hrKnownImagesFromCatalog(COMMUNITY_FIRMWARES);
  const foreignImages = hrForeignImagesFromCatalog([
    ...COMMUNITY_FIRMWARES,
    ...WITHHELD_FIRMWARES,
  ]);

  it("covers the HR catalog", () => {
    expect(hrEntries.length).toBeGreaterThanOrEqual(2);
  });

  for (const entry of hrEntries) {
    it(`${entry.id}`, async () => {
      const pkg = await parseFotaPackage(bundled(entry.bundledUrl as string));
      expect(pkg.sha256Valid).toBe(true);
      expect(pkg.headerSha256).toBe(entry.sha256?.toLowerCase());
      expect(checkHrFotaCompatibility(pkg, null, null)).toMatchObject({ ok: true });
      // Loaded from the catalog or picked from disk: either way it is a plain file.
      expect(
        assessHrBoard([pkg], {
          connectedDeviceType: entry.hrDeviceType as string,
          knownImages,
          foreignImages,
          source: "file",
        }),
      ).toEqual({ status: "verified", via: "catalog" });
      // The other HR board needs the typed confirmation, never a silent pass.
      const otherBoard = hrEntries.find((e) => e.hrDeviceType !== entry.hrDeviceType);
      expect(
        assessHrBoard([pkg], {
          connectedDeviceType: otherBoard?.hrDeviceType ?? "SOME_OTHER_BOARD",
          knownImages,
          foreignImages,
          source: "file",
        }),
      ).toMatchObject({ status: "needs-confirmation", kind: "other-board" });
    });
  }

  it("never lets a TigerBuilder catalog image through the HR card", async () => {
    for (const entry of yfyEntries) {
      const url = (entry.bundledUrl ?? entry.bundledLeftUrl) as string;
      const pkg = await parseFotaPackage(bundled(url));
      expect(
        assessHrBoard([pkg], {
          connectedDeviceType: "A5G_BY_G23_M03_EQ2",
          knownImages,
          foreignImages,
          source: "file",
        }),
        entry.id,
      ).toMatchObject({ status: "blocked", kind: "not-hr" });
    }
  });
});
