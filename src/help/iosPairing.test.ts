import { describe, expect, it } from "vitest";
import { H23_IOS27_CANDIDATE, hasNewerIosUpdate, resolveActiveMaxTarget } from "../lib/maxLayout";
import { notesOf } from "../lib/buildNotes";
import { OFFERED_FIRMWARES, SUPPORTED_MODELS } from "../lib/models";
import { H230_IOS_VERSION, confirmedOnIos, iosVerdict, type IosVerdict } from "./iosPairing";
import { decodeFirmwareText, subjectOfModel } from "./subject";

const verdict = (text: string): IosVerdict => {
  const d = decodeFirmwareText(text);
  if (d.kind !== "pair") throw new Error(text);
  return iosVerdict(d.subject);
};
const short = (v: IosVerdict) => (("entry" in v && v.entry ? `${v.kind} ${v.entry.id}` : v.kind) as string);

describe("iosVerdict", () => {
  it.each([
    ["152.6.23.41", "fix"],
    ["152.6.23.50", "fix"],
    ["152.6.23.45", "maker"],
    ["152.6.23.30", "none"],
    ["152.6.230.3", "maker"],
    ["152.6.230.5", "included"],
    ["152.6.20.126", "test h20-20.126-ios27-tester"],
    ["152.6.20.125", "test h20-20.125-ios27-tester"],
    ["152.6.20.99", "none"],
    ["152.6.22.31", "test h22-22.131-ios27-tester"],
    ["152.6.22.33", "none"],
    ["152.6.21.8", "none"],
    ["31.6.25.13", "none"],
    ["A5G_BY_G23_M03_EQ2_012_20250715_L", "fix hr-m03-eq2-v012-ios27"],
    ["A5G_BY_G23_M05_ST_007_20260122_R", "fix hrplus-v007-ios27"],
    ["A5G_BY_G23_M03_ST_012_20250715_L", "none"],
    ["A6E_BY_G02_A6F_ST", "none"],
    ["03E_HR_V53_20250901", "depends"],
    ["03E_HR_V53_1_1_100503_20250901_L", "depends"],
    ["V310.1.865.10", "fine"],
    ["31.6.82.8", "fine"],
    ["31.6.305.162", "none"],
    // The V5.2 TB on the other board: iOS 27 refuses it, and two of its versions have a test build (#78).
    ["130.6.52.29", "test s52-52.128-ios27-tester"],
    ["130.6.52.128", "test s52-52.128-ios27-tester"],
    ["130.6.52.127", "none"],
    ["31.6.505.190", "fine"],
    ["S505", "fine"],
    ["31.6.999.1", "none"],
    ["2307011406", "fine"],
  ])("%s: %s", (text, expected) => expect(short(verdict(text))).toBe(expected));

  it("names the issue of the boards where the problem is known, and of no other", () => {
    for (const number of ["130.6.52.127", "S52", "31.6.230.4", "31.6.400.5", "31.6.410.5"]) {
      expect(verdict(number), number).toEqual({ kind: "none", issue: 78 });
    }
    // A connected pair whose model Studio doesn't know.
    const d = decodeFirmwareText("130.6.52.127");
    if (d.kind !== "pair") throw new Error("no pair");
    expect(iosVerdict({ ...d.subject, models: [] })).toEqual({ kind: "none", issue: 78 });
    for (const number of ["152.6.22.33", "31.6.305.162", "31.6.999.1"]) expect(verdict(number), number).toEqual({ kind: "none" });
  });

  it("asks for the number of a Max or HR pair picked by model, and offers only numbers that have an answer", () => {
    for (const id of ["max-v3-tb", "pro2-v53-hr"]) {
      const v = iosVerdict(subjectOfModel(SUPPORTED_MODELS.find((m) => m.id === id)!));
      if (v.kind !== "depends") throw new Error(id);
      expect(v.boards.length).toBeGreaterThan(0);
      for (const b of v.boards) {
        for (const n of b.versions.length ? b.versions : [b.board]) {
          const answer = verdict(n).kind;
          expect(["fix", "test", "maker"], n).toContain(answer);
        }
      }
    }
  });

  it("answers for every other model without asking", () => {
    for (const m of SUPPORTED_MODELS) {
      if (m.category === "max" || m.chipset === "airoha-hr" || m.id === "pro2-v52-tb") continue;
      expect(iosVerdict(subjectOfModel(m)).kind, m.id).toBe("fine");
    }
    // Two boards, one of them refused by iOS 27. Its number is typed in, not picked from a list.
    const v52 = SUPPORTED_MODELS.find((m) => m.id === "pro2-v52-tb")!;
    expect(iosVerdict(subjectOfModel(v52))).toEqual({ kind: "depends", boards: [] });
  });

  it("covers every pairing build in the catalog, and says test exactly when the catalog does", () => {
    const builds = OFFERED_FIRMWARES.filter((f) => /iOS ?2\d/.test(`${f.version} ${notesOf(f).features.join(" ")}`));
    expect(builds.length).toBeGreaterThanOrEqual(5);
    for (const f of builds) {
      const asked = f.tester?.fromVersions ?? [f.hrDeviceType!];
      for (const number of asked) expect(short(verdict(number)), number).toBe(`${f.tester ? "test" : "fix"} ${f.id}`);
    }
  });

  it("offers the H23 fix to the same headsets as the Firmware section", () => {
    const { chip, project } = H23_IOS27_CANDIDATE;
    for (let n = 1; n <= 60; n++) {
      const version = `152.6.23.${n}`;
      const d = decodeFirmwareText(version);
      if (d.kind !== "pair") throw new Error(version);
      for (const module of [`${chip}_X`, "AB1563E", ""]) {
        const offered = resolveActiveMaxTarget("", { isMaxHeadset: true, project, module, firmwareVersion: version });
        const v = iosVerdict({ ...d.subject, module });
        expect(v.kind === "fix", `${version} ${module}`).toBe(offered !== null);
      }
    }
  });

  it("points at the maker's H230 version that the maker's own check offers", () => {
    expect(hasNewerIosUpdate("H230", "152.6.230.4")).toBe(true);
    expect(hasNewerIosUpdate("H230", H230_IOS_VERSION)).toBe(false);
  });

  it("names an iOS version only where the release notes confirm one", () => {
    const by = (id: string) => confirmedOnIos(OFFERED_FIRMWARES.find((f) => f.id === id)!);
    expect(by("hr-m03-eq2-v012-ios27")).toBe("27.1");
    expect(by("hrplus-v007-ios27")).toBe("27.0");
    expect(by("h20-20.126-ios27-tester")).toBeNull();
    expect(by("h22-22.131-ios27-tester")).toBeNull();
  });
});
