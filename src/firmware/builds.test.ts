import { describe, expect, it } from "vitest";
import { MESSAGES } from "../testing/messages";
import { notesOf } from "../lib/buildNotes";
import { COMMUNITY_FIRMWARES, OFFERED_FIRMWARES, runsTesterBase, shownVersionAfterUpdate, SUPPORTED_MODELS } from "../lib/models";
import { BENEFIT_TEXT, bringsNewSounds } from "./benefits";
import {
  buildLabel,
  buildsForModel,
  compareBaseVersion,
  groupBuilds,
  olderBase,
  recommendFor,
  sameVersion,
  shortVersion,
  testerBase,
} from "./builds";

const build = (id: string) => OFFERED_FIRMWARES.find((b) => b.id === id)!;

describe("short version names", () => {
  it.each([
    ["V310.1.865.8", "865.8"],
    ["V310.1.865.10.CC", "865.10"],
    ["V310.1.865.10.ULTRA.v1.7.0 (iCloud Connect + Popup)", "ULTRA 1.7.0"],
    ["V310.1.865.10.ULTRA.v1.8T2", "ULTRA 1.8 Test 2"],
    ["V152.6.22.131.TST1", "22.131 Test 1"],
    ["V31.6.62.15.ULTRA_L", "62.15 ULTRA"],
    ["V310.6.505.190.ULTRA_ICLOUD", "505.190 iCloud"],
    ["152.6.230.5", "230.5"],
    ["261118", "261118"],
    ["version_string", "version_string"],
  ])("%s becomes %s", (version, short) => expect(shortVersion(version)).toBe(short));

  it("never leaves two builds of one model looking the same in the list", () => {
    for (const { id } of SUPPORTED_MODELS) {
      const names = buildsForModel(id).map(buildLabel);
      expect(new Set(names).size, `${id}: ${names.join(", ")}`).toBe(names.length);
    }
  });
});

describe("a build made from older firmware than the earbuds run", () => {
  it.each([
    // Earbuds that came with 62.17, and the build made from 62.15.
    ["31.6.62.17", "V31.6.62.15.ULTRA_L", "older"],
    ["31.6.62.15", "V31.6.62.15.ULTRA_L", "same"],
    ["31.6.62.9", "V31.6.62.15.ULTRA_L", "newer"],
    // The file says 310.6, the earbuds 31.6. It is the same line.
    ["31.6.505.190", "V310.6.505.190.ULTRA", "same"],
    ["31.6.505.200", "V310.6.505.190.ULTRA", "older"],
    ["31.6.505.68", "V310.6.505.190.ULTRA", "newer"],
    // A headset, and its later build for another line.
    ["152.6.23.50", "V152.6.23.41", "older"],
    ["152.6.230.5", "V152.6.23.50", "unknown"],
    // 310.1 is another line than 31.6, even with the same number behind it.
    ["V310.1.62.17", "V31.6.62.15", "unknown"],
    ["261118", "261119", "unknown"],
    ["A5G_BY_G23_M03_EQ2", "V31.6.62.15", "unknown"],
    [null, "V31.6.62.15", "unknown"],
    ["31.6.62.17", undefined, "unknown"],
  ] as const)("%s and %s: %s", (device, file, answer) =>
    expect(compareBaseVersion(device, file)).toBe(answer),
  );

  it("names both numbers, and only when there is something to warn about", () => {
    expect(olderBase("31.6.62.17", "V31.6.62.15.ULTRA_L")).toEqual({ from: "62.17", to: "62.15" });
    for (const device of ["31.6.62.15", "31.6.62.9", "31.6.65.20", null]) {
      expect(olderBase(device, "V31.6.62.15.ULTRA_L"), String(device)).toBeNull();
    }
  });
});

describe("sameVersion", () => {
  it("ignores spelling, not substance", () => {
    expect(sameVersion("31.6.505.190", "V310.6.505.190")).toBe(true);
    expect(sameVersion("V310.1.865.10", "V310.1.865.10.CC (Official Stock)")).toBe(true);
    expect(sameVersion("V310.1.865.10", "V310.1.865.10.ULTRA")).toBe(false);
    expect(sameVersion(null, null)).toBe(false);
  });
});

describe("recommendation", () => {
  const s865 = buildsForModel("pro3-v7-tb");
  const ultra = build("s865-865.10-ultra");

  it("offers the marked build, and calls it installed only when the earbuds say so", () => {
    expect(recommendFor(s865, "V310.1.865.8")).toEqual({ state: "update", build: ultra });
    // An older ULTRA reports no release number, so it is not taken for this one.
    expect(recommendFor(s865, "V310.1.865.10.ULTRA").state).toBe("update");
    expect(recommendFor(s865, "V310.1.865.10.ULTRA.v1.7.0").state).toBe("installed");
    expect(recommendFor(s865, null).state).toBe("update");
  });

  it("believes the memory of the earbuds more than their number", () => {
    expect(recommendFor(s865, "V310.1.865.10", ultra.id).state).toBe("installed");
    expect(recommendFor(s865, "V310.1.865.10.ULTRA.v1.7.0", "s865-865.10-official").state).toBe("update");
  });

  it("does not push a build that goes back to older firmware", () => {
    const pick = build("s505-505.190-ultra-chimes");
    expect(recommendFor([pick], "31.6.505.200")).toEqual({ state: "newer-base", build: pick });
    // The number is the same with and without these sounds, so nothing is claimed about them.
    expect(recommendFor([pick], "31.6.505.190").state).toBe("update");
    expect(recommendFor([pick], "31.6.505.68").state).toBe("update");
  });

  it("offers no way back to an older release as an update for a test build", () => {
    const s705 = buildsForModel("pro2-v53-tb");
    const pick = s705.find((b) => b.recommended)!;
    const state = (builds: typeof s705, version: string) => recommendFor(builds, version).state;
    for (const test of ["1.8T4", "1.8T2", "1.8T1"]) {
      expect(recommendFor(s705, `V310.1.705.59.ULTRA.v${test}`), test).toMatchObject({ state: "testing", build: pick });
    }
    expect(recommendFor(s865, "V310.1.865.10.ULTRA.v1.8T5")).toEqual({
      state: "testing",
      build: ultra,
      // Still known, although another one has taken its place in the list.
      test: COMMUNITY_FIRMWARES.find((b) => b.id === "s865-865.10-ultra-v180t5-tester")!,
    });
    // A test build this Studio has never heard of.
    expect(recommendFor(s865, "V310.1.865.10.ULTRA.v1.8.0T9")).toEqual({ state: "testing", build: ultra, test: null });
    // The release it was a test of is out.
    expect(state(s705, "V310.1.705.59.ULTRA.v1.7T1")).toBe("update");
    const done = s705.map((b) => (b === pick ? { ...b, version: "V310.1.705.59.ULTRA.v1.8.0" } : b));
    expect(state(done, "V310.1.705.59.ULTRA.v1.8T4")).toBe("update");
  });

  it("knows a test build with the maker's number only from a comparison or a note", () => {
    const s505 = buildsForModel("pro2-v52-tb");
    const test = build("s505-505.190-chimes-tester");
    const state = (verified: string | null, noted: typeof test | null) => recommendFor(s505, "31.6.505.190", verified, noted).state;
    expect(state(null, null)).toBe("update");
    expect(state(test.id, null)).toBe("testing");
    expect(state(null, test)).toBe("testing");
    // The memory of the earbuds says something else than the note.
    expect(state("s505-505.190-ultra-chimes", test)).toBe("installed");
    // Another build has taken its place.
    expect(recommendFor(s505.filter((b) => b !== test), "31.6.505.190", test.id).state).toBe("update");
  });

  it("never recommends a build for testers", () => {
    const testers = OFFERED_FIRMWARES.filter((b) => b.tester);
    expect(recommendFor(testers, "31.6.62.15")).toEqual({ state: "choose", build: null });
    expect(recommendFor([], "31.6.62.15")).toEqual({ state: "none", build: null });
  });
});

describe("the list of versions", () => {
  it("shows every build once", () => {
    const listed = groupBuilds([...OFFERED_FIRMWARES]).flatMap((g) => g.items.map((b) => b.id));
    expect(listed.sort()).toEqual(OFFERED_FIRMWARES.map((b) => b.id).sort());
  });
});

describe("what a build brings", () => {
  it("is said in at most four lines, each with its own words", () => {
    for (const b of OFFERED_FIRMWARES) {
      expect(b.benefits?.length ?? 0, b.id).toBeLessThanOrEqual(4);
      for (const benefit of b.benefits ?? []) {
        for (const locale of ["en", "zh"] as const) {
          expect(MESSAGES[locale][BENEFIT_TEXT[benefit]], `${b.id} ${benefit}`).toBeTruthy();
        }
      }
    }
  });

  it("promises only what the notes of the build say", () => {
    // The words a build's own notes must contain before Studio may make the promise.
    const backing = {
      icloud: /icloud|pairing module/i,
      popup: /popup/i,
      appleModeRepair: /apple mode/i,
      volumeTicks: /volume|tick/i,
      iosPairing: /ios/i,
      newerIphonesTest: /ios (26\/)?27/i,
      appleTvVolume: /apple tv/i,
      musicPlaysOn: /music (mostly )?plays on when another device makes a short sound/i,
      playTakesOver: /pressing play brings the sound at once, also while another device plays/i,
      nodCorrection: /lets you correct nods that your iphone doesn't recognise/i,
      recordsAtOnce: /(voice memos and messages should|messages, voice memos and notes) record from the first second/i,
    } as const;
    for (const b of OFFERED_FIRMWARES) {
      const { notes: text, features, releaseNotes = [] } = notesOf(b);
      const notes = [b.version, text, ...features, ...releaseNotes.flatMap((r) => [r.title, ...r.items])].join(" ");
      for (const benefit of b.benefits ?? []) {
        const words = backing[benefit as keyof typeof backing];
        if (words) expect(notes, `${b.id} ${benefit}`).toMatch(words);
      }
      // The limits of these builds are stated elsewhere; here they must not be contradicted.
      if (b.advisories?.some((a) => a === "patchedFallback" || a === "chimesOnly" || a === "chimesAndNameOnly")) {
        expect(b.benefits ?? [], b.id).not.toContain("icloud");
      }
    }
  });

  it("sends owners who want a test build to the version it goes on top of", () => {
    const testers = OFFERED_FIRMWARES.filter((b) => b.tester);
    expect(testers.length).toBeGreaterThan(10);
    let found = 0;
    for (const tester of testers) {
      const base = testerBase(tester, buildsForModel(tester.modelId));
      // Nothing to install first when Studio has no such version. The check says which one it is.
      if (!base) continue;
      found++;
      expect(base.tester, tester.id).toBeUndefined();
      expect(runsTesterBase(tester, shownVersionAfterUpdate(base.version) ?? base.version), tester.id).toBe(true);
      expect(testerBase(tester, [tester])).toBeUndefined();
    }
    expect(found).toBeGreaterThan(4);
    const v865 = testers.find((b) => b.tester!.fromVersions.includes("310.1.865.10"))!;
    expect(testerBase(v865, buildsForModel(v865.modelId))?.recommended).toBe(true);
  });

  it("knows which builds can be heard", () => {
    expect(bringsNewSounds(["icloud", "chimesRingOut"])).toBe(true);
    expect(bringsNewSounds(["chimesUnchanged", "namePro"])).toBe(false);
    expect(bringsNewSounds(undefined)).toBe(false);
  });
});
