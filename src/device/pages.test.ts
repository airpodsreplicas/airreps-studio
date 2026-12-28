import { describe, expect, it, vi } from "vitest";
import { demoSession } from "../testing/demoSession";
import { tigerBuilderDemo } from "../testing/demo";
import { capabilitiesForSession, iphoneGaps, withSound } from "./capabilities";
import { canCheckSounds, devicePageGroups, readDevicePage } from "./pages";

vi.mock("../session", () => ({}));

describe("the pages in Device", () => {
  it("lists only what the pair can do", async () => {
    const pages = async (chipset: Parameters<typeof demoSession>[0]) =>
      devicePageGroups((await demoSession(chipset)).session).flat();
    expect(await pages("yfy")).toEqual([
      "name", "serial", "iphone", "check", "backup", "battery", "card", "supports", "details",
    ]);
    const others = ["name", "serial", "check", "battery", "card", "supports", "details"];
    expect(await pages("huilian")).toEqual(others);
    expect(await pages("hr")).toEqual(others);
    // Bluetrum earbuds tell no name, serial number or battery level.
    expect(await pages("bluetrum")).toEqual(["check", "card", "supports", "details"]);
  });

  it("has the check for chimes on the one board that Studio has the sounds of", async () => {
    const { session } = await demoSession("yfy");
    const withFirmware = (firmwareVersion: string) =>
      ({ ...session, info: { ...session.info, firmwareVersion, fotaCompany: null } }) as typeof session;
    const s52 = withFirmware("130.6.52.29");
    expect(readDevicePage(s52, "chimes")).toBe("chimes");
    // The other boards that lose their sounds have others, and a pair that says nothing is no S52.
    for (const version of [25, 30, 32, 400, 410].map((board) => `130.6.${board}.3`).concat("")) {
      expect(readDevicePage(withFirmware(version), "chimes"), version).toBeNull();
    }
    expect(canCheckSounds(null)).toBe(false);
    // The number of an S52 on earbuds of another maker.
    expect(canCheckSounds({ ...s52, info: { ...s52.info, fotaCompany: "Airoha_L" } } as typeof session)).toBe(false);
  });

  it("opens the list for an address this pair has no page for", async () => {
    const { session } = await demoSession("huilian");
    expect(readDevicePage(session, "serial")).toBe("serial");
    for (const section of ["iphone", "backup", "nope", null]) expect(readDevicePage(session, section)).toBeNull();
  });
});

describe("the sound among what the pair can do", () => {
  it("is what the earbuds answered, not what their maker's app offers", async () => {
    const listed = async (chipset: Parameters<typeof demoSession>[0], reach: Parameters<typeof withSound>[1]) => {
      const items = withSound(capabilitiesForSession((await demoSession(chipset)).session), reach);
      const sound = items.filter((i) => ["eq", "styles", "soundChecking", "personalSound"].includes(i.id));
      return sound.map((i) => (i.available ? i.id : `no ${i.id}`));
    };
    expect(await listed("huilian", "one")).toEqual(["eq", "personalSound"]);
    expect(await listed("huilian", "styles")).toEqual(["styles", "no eq"]);
    expect(await listed("hr", "styles")).toEqual(["styles", "no eq"]);
    // Nothing is promised before the earbuds have answered.
    expect(await listed("huilian", "checking")).toEqual(["soundChecking"]);
  });
});

describe("iPhone features the earbuds don't have", () => {
  it("are named only for the boards they were looked for on, and as sure as that is", async () => {
    const tigerBuilder = async (profile: Parameters<typeof tigerBuilderDemo>[0]) => iphoneGaps((await tigerBuilderDemo(profile)).session);
    for (const v of ["705.59", "705.59-ultra"] as const) {
      const known = (await tigerBuilder(v))!;
      expect(known.about).toBe("device.supports.iphoneNone");
      expect(known.gaps.every((gap) => gap.why)).toBe(true);
    }
    // Only looks the same: no reason was read there. Studio's own fit test is there either way.
    for (const v of ["865.8", "865.10-ultra"] as const) {
      const likely = (await tigerBuilder(v))!;
      expect(likely.about).toBe("device.supports.iphoneLikelyNone");
      expect(likely.gaps).toHaveLength(4);
      expect(likely.gaps.flatMap((gap) => gap.why ?? [])).toEqual(["device.supports.tipsOther"]);
    }
    expect(await tigerBuilder("505.190")).toBeNull();
    for (const chipset of ["huilian", "hr", "bluetrum"] as const) expect(iphoneGaps((await demoSession(chipset)).session)).toBeNull();
  });
});
