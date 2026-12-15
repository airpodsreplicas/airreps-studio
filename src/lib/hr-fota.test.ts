import { describe, expect, it, vi } from "vitest";
import {
  DemoHrRaceTransport,
  HR_UNVERIFIED_BOARD_PHRASE,
  type HrBoardGate,
  assessHrBoard,
  buildDemoHrFotaPackage,
  checkHrFotaCompatibility,
  flashHrTwsFota,
  getBullSuperOtaLookup,
  hrConsentKey,
  hrForeignImagesFromCatalog,
  hrKnownImagesFromCatalog,
  hrProbeBatteryFor,
  isHrBoardCleared,
  probeHrRaceChannel,
  restoreHrOtaRecovery,
  selectHrFotaProtocol,
} from "./hrFota";
import {
  detectFotaSideHint,
  flashSingle1562Fota,
  flashSingleFota,
  isCatalogEntryCompatible,
  parseFotaPackage,
} from "./fota";
import fs from "node:fs";
import path from "node:path";
import { COMMUNITY_FIRMWARES, WITHHELD_FIRMWARES } from "./models";
import {
  type ByteTransport,
  RACE_CMD,
  RACE_TYPE_INDICATION,
  RACE_TYPE_RESPONSE,
  RaceClient,
  buildRaceFrame,
} from "./race";
import { HrClient } from "./hr";
import { WebSerialTransport } from "./transport";

// `flashHrTwsFota` refuses to run without a board check. The transfer tests below use
// synthetic packages on the simulated transport, which is exactly what the "demo" source is.
const DEMO_BOARD: HrBoardGate = {
  connectedDeviceType: null,
  knownImages: [],
  source: "demo",
};

describe("HR (BullSuper) FOTA & AirPods Max Single-Unit FOTA", () => {
  it("extracts BullSuper OTA deviceType and lookup URL from VER=", () => {
    const res = getBullSuperOtaLookup("G3P_A17_1562AE_ANC_H1_204_20240501");
    expect(res).toEqual({
      deviceType: "G3P_A17_1562AE_ANC_H1",
      url: "http://43.138.251.38/upgrade?deviceType=G3P_A17_1562AE_ANC_H1&gray=",
    });
    expect(getBullSuperOtaLookup("short_ver")).toBeNull();
  });

  it("detects Left vs Right side hints from BullSuper filenames", () => {
    expect(
      detectFotaSideHint("G3P_A17_V204_20220322_L_FotaPackage.bin"),
    ).toBe("left");
    expect(
      detectFotaSideHint("G3P_A17_V204_20220322_R_FotaPackage.bin"),
    ).toBe("right");
    expect(detectFotaSideHint("unified_fota.bin")).toBeNull();
  });

  it("selects ab1562 vs ab1568 protocol cleanly from silicon name", () => {
    expect(selectHrFotaProtocol("AB1562AE")).toBe("ab1562");
    expect(selectHrFotaProtocol("AB1562E")).toBe("ab1562");
    expect(selectHrFotaProtocol("AB1568")).toBe("ab1568");
    expect(selectHrFotaProtocol("AB1565")).toBe("ab1568");
    expect(selectHrFotaProtocol("MT2822")).toBe("ab1568");
    // No RACE chip name: the AT+CB chip decides, as before for AB1562 boards.
    expect(selectHrFotaProtocol(null, "Airoha AB1562AE · BullSuper")).toBe("ab1562");
    expect(selectHrFotaProtocol("", "Airoha AB1562 · BullSuper")).toBe("ab1562");
  });

  it("refuses AB1563 and chips it cannot map, as BullSuper would not use libfota1562 there", () => {
    // BullSuper's AirohaConnector sends these to libfota155x, which Studio does not implement.
    expect(selectHrFotaProtocol("AB1563E")).toBeNull();
    expect(selectHrFotaProtocol("AB1563")).toBeNull();
    expect(selectHrFotaProtocol("AB1571AM")).toBeNull();
    expect(selectHrFotaProtocol("AB1558")).toBeNull();
    // An AT+CB chip code of 15E (AB1563E) wins even when RACE names AB1562.
    expect(selectHrFotaProtocol("AB1562AE", "Airoha AB1563E · BullSuper")).toBeNull();
    expect(selectHrFotaProtocol(null, "Airoha AB1563E · BullSuper")).toBeNull();
    // Nothing known at all.
    expect(selectHrFotaProtocol(null, "Airoha · BullSuper (HR)")).toBeNull();
    expect(selectHrFotaProtocol(null, null)).toBeNull();
  });

  it("refuses to flash an AB1563 HR unit before writing anything, official firmware included", async () => {
    const transport = new DemoHrRaceTransport({ chipName: "AB1563E", agentSide: "right" });
    const race = new RaceClient(transport);
    const probe = await probeHrRaceChannel(race, "Airoha AB1563E · BullSuper");
    expect(probe.protocol).toBeNull();
    expect(probe.chipName).toBe("AB1563E");
    const data = await buildDemoHrFotaPackage({ chip: "AB1563E", version: "HR_1563E_V009" });
    const write = vi.spyOn(transport, "write");
    for (const source of ["vendor-lookup", "file"] as const) {
      await expect(
        flashHrTwsFota(race, { mode: "dual", leftData: data, rightData: data }, 90, 90, {
          hrChipModel: "Airoha AB1563E · BullSuper",
          probe,
          boardGate: {
            connectedDeviceType: "A6E_BY_G02_A6F_ST",
            knownImages: [],
            source,
          },
          onProgress: () => {},
        }),
      ).rejects.toThrow(/not supported yet.*AB1563E.*Nothing was written/i);
    }
    expect(write).not.toHaveBeenCalled();
    await race.close();
  });

  it("enforces strict HR compatibility and blocks TigerBuilder cross-flashes", async () => {
    const hr1562 = await parseFotaPackage(
      await buildDemoHrFotaPackage({
        chip: "AB1562AE",
        version: "HR_1562AE_V208",
      }),
    );
    expect(checkHrFotaCompatibility(hr1562, "AB1562AE", "AB1562AE").ok).toBe(
      true,
    );

    // Block TigerBuilder / FlyCC V310.* build on HR
    const tbBuild = await parseFotaPackage(
      await buildDemoHrFotaPackage({
        chip: "AB1571AM",
        version: "V310.1.865.10.ULTRA",
        board: "YFY_S865",
      }),
    );
    const tbCheck = checkHrFotaCompatibility(tbBuild, "AB1571AM", "AB1571AM");
    expect(tbCheck.ok).toBe(false);
    expect(tbCheck.reason).toMatch(/TigerBuilder/i);

    // Block silicon family mismatch (AB1571 package on AB1562AE HR buds)
    const hr1571 = await parseFotaPackage(
      await buildDemoHrFotaPackage({
        chip: "AB1571AM",
        version: "HR_1571_V102",
      }),
    );
    const mismatch = checkHrFotaCompatibility(hr1571, "AB1562AE", "AB1562AE");
    expect(mismatch.ok).toBe(false);
    expect(mismatch.reason).toMatch(/mismatch/i);

    // Block corrupt SHA-256
    const corruptBytes = await buildDemoHrFotaPackage({
      chip: "AB1562AE",
      version: "HR_1562AE_V208",
    });
    corruptBytes[0x1050] ^= 0xff;
    const corruptPkg = await parseFotaPackage(corruptBytes);
    expect(checkHrFotaCompatibility(corruptPkg, "AB1562AE", "AB1562AE").ok).toBe(
      false,
    );
  });

  it("probes AB1562AE RACE channel (NVKEY 0x1002 + NVKEY 0xF2B5 + peer + battery)", async () => {
    const transport = new DemoHrRaceTransport({
      chipName: "AB1562AE",
      agentSide: "right",
    });
    const race = new RaceClient(transport);
    const probe = await probeHrRaceChannel(race, "AB1562AE");
    expect(probe.chipName).toBe("AB1562AE");
    expect(probe.protocol).toBe("ab1562");
    expect(probe.agentSide).toBe("right");
    expect(probe.peer).toEqual({ type: 5, id: 6 });
    expect(probe.batteryAgent).toBe(95);
    expect(probe.batteryPartner).toBe(92);
    await race.close();
  });

  it("flashes AB1562AE dual L+R packages and routes Left/Right correctly when Agent is Right", async () => {
    const leftData = await buildDemoHrFotaPackage({
      chip: "AB1562AE",
      version: "HR_1562AE_V208_L",
      fillByte: 0x4c,
    });
    const rightData = await buildDemoHrFotaPackage({
      chip: "AB1562AE",
      version: "HR_1562AE_V208_R",
      fillByte: 0x52,
    });
    const transport = new DemoHrRaceTransport({
      chipName: "AB1562AE",
      agentSide: "right",
    });
    const race = new RaceClient(transport);
    const stages: string[] = [];

    const { protocol, agentSide, commit } = await flashHrTwsFota(
      race,
      { mode: "dual", leftData, rightData },
      90,
      90,
      {
        hrChipModel: "AB1562AE",
        boardGate: DEMO_BOARD,
        onProgress: (p) => stages.push(p.stage),
      },
    );

    expect(protocol).toBe("ab1562");
    expect(agentSide).toBe("right");
    expect(transport.agentErased.length).toBe(2);
    expect(transport.partnerErased.length).toBe(2);

    // Agent is Right -> received rightData (0x52) at offset 0x1000
    const agentPayloadPage = transport.agentFlash.get(0x08301000);
    const partnerPayloadPage = transport.partnerFlash.get(0x08301000);
    expect(agentPayloadPage?.[0]).toBe(0x52);
    expect(partnerPayloadPage?.[0]).toBe(0x4c);

    await commit();
    expect(transport.committedPartner).toBe(true);
    expect(transport.committedAgent).toBe(true);
    expect(stages).toContain("complete");
    await race.close();
  });

  it("routes Left/Right correctly on AB1562AE when Agent is Left", async () => {
    const leftData = await buildDemoHrFotaPackage({
      chip: "AB1562AE",
      version: "HR_1562AE_V208_L",
      fillByte: 0x4c,
    });
    const rightData = await buildDemoHrFotaPackage({
      chip: "AB1562AE",
      version: "HR_1562AE_V208_R",
      fillByte: 0x52,
    });
    const transport = new DemoHrRaceTransport({
      chipName: "AB1562AE",
      agentSide: "left",
    });
    const race = new RaceClient(transport);

    const { agentSide, commit } = await flashHrTwsFota(
      race,
      { mode: "dual", leftData, rightData },
      88,
      85,
      { hrChipModel: "AB1562AE", boardGate: DEMO_BOARD, onProgress: () => {} },
    );

    expect(agentSide).toBe("left");
    expect(transport.agentFlash.get(0x08301000)?.[0]).toBe(0x4c);
    expect(transport.partnerFlash.get(0x08301000)?.[0]).toBe(0x52);

    await commit();
    expect(transport.committedAgent).toBe(true);
    expect(transport.committedPartner).toBe(true);
    await race.close();
  });

  it("aborts AB1562AE FOTA before commit if Partner fails integrity check", async () => {
    const data = await buildDemoHrFotaPackage({
      chip: "AB1562AE",
      version: "HR_1562AE_V208",
    });
    const transport = new DemoHrRaceTransport({
      chipName: "AB1562AE",
      agentSide: "right",
      failPartnerIntegrity: true,
    });
    const race = new RaceClient(transport);

    await expect(
      flashHrTwsFota(race, { mode: "unified", data }, 90, 90, {
        hrChipModel: "AB1562AE",
        boardGate: DEMO_BOARD,
        onProgress: () => {},
      }),
    ).rejects.toThrow(/integrity check/i);
    expect(transport.committedAgent).toBe(false);
    expect(transport.committedPartner).toBe(false);
    await race.close();
  });

  it("flashes AB1568 HR dual-file L+R packages via libfota1568 relay path", async () => {
    const leftData = await buildDemoHrFotaPackage({
      chip: "AB1568",
      version: "HR_1568_V310_L",
      fillByte: 0x31,
    });
    const rightData = await buildDemoHrFotaPackage({
      chip: "AB1568",
      version: "HR_1568_V310_R",
      fillByte: 0x32,
    });
    const transport = new DemoHrRaceTransport({
      chipName: "AB1568",
      agentSide: "right",
    });
    const race = new RaceClient(transport);

    const { protocol, agentSide, commit } = await flashHrTwsFota(
      race,
      { mode: "dual", leftData, rightData },
      95,
      90,
      { hrChipModel: "AB1568", boardGate: DEMO_BOARD, onProgress: () => {} },
    );

    expect(protocol).toBe("ab1568");
    expect(agentSide).toBe("right");
    expect(transport.agentFlash.get(0x08301000)?.[0]).toBe(0x32);
    expect(transport.partnerFlash.get(0x08301000)?.[0]).toBe(0x31);
    await commit();
    expect(transport.committedAgent).toBe(true);
    expect(transport.committedPartner).toBe(true);
    await race.close();
  });

  it("refuses an HR flash unless the package is known to be for the connected board", async () => {
    const M03 = "A5G_BY_G23_M03_EQ2";
    const M05 = "A5G_BY_G23_M05_ST";
    const build = (version: string, fillByte: number) =>
      buildDemoHrFotaPackage({ chip: "AB1562AE", version, fillByte });
    const leftData = await build("HR_1562AE_V208_L", 0x4c);
    const rightData = await build("HR_1562AE_V208_R", 0x52);
    const m05Data = await build("HR_1562AE_V300", 0x11);
    const strayData = await build("HR_1562AE_V999", 0x22);
    const [leftPkg, rightPkg, m05Pkg, strayPkg] = await Promise.all(
      [leftData, rightData, m05Data, strayData].map((d) => parseFotaPackage(d)),
    );
    const knownImages = [
      { sha256: leftPkg.computedSha256, deviceType: M03, label: "M03 left" },
      { sha256: rightPkg.computedSha256.toUpperCase(), deviceType: M03, label: "M03 right" },
      { sha256: m05Pkg.computedSha256, deviceType: M05, label: "M05" },
    ];
    const gate = (
      connectedDeviceType: string | null,
      extra: Partial<HrBoardGate> = {},
    ): HrBoardGate => ({
      connectedDeviceType,
      knownImages,
      source: "file",
      ...extra,
    });

    // Normal case: both files are catalog images for the board the earbuds report.
    expect(assessHrBoard([leftPkg, rightPkg], gate(M03))).toEqual({
      status: "verified",
      via: "catalog",
    });
    // A catalog image for another board: only the typed name of that board clears it.
    const otherBoard = assessHrBoard([leftPkg, rightPkg], gate(M05));
    expect(otherBoard).toMatchObject({
      status: "needs-confirmation",
      kind: "other-board",
      token: M03,
    });
    expect(isHrBoardCleared(otherBoard, "")).toBe(false);
    expect(isHrBoardCleared(otherBoard, M05)).toBe(false);
    expect(isHrBoardCleared(otherBoard, ` ${M03.toLowerCase()} `)).toBe(true);
    // A file the catalog does not know: needs the connected board typed out.
    expect(assessHrBoard([strayPkg], gate(M03))).toMatchObject({
      status: "needs-confirmation",
      kind: "unlisted",
      token: M03,
    });
    // One known and one unknown file is still not a verified pair.
    expect(assessHrBoard([leftPkg, strayPkg], gate(M03)).status).toBe(
      "needs-confirmation",
    );
    // Nothing to tie file and earbuds together: a fixed phrase, never a single click.
    const blind = assessHrBoard([strayPkg], gate(null));
    expect(blind).toMatchObject({
      status: "needs-confirmation",
      kind: "nothing-known",
      token: HR_UNVERIFIED_BOARD_PHRASE,
    });
    expect(isHrBoardCleared(blind, "yes")).toBe(false);
    // A pair built for two different boards can never be flashed.
    const mixed = assessHrBoard([leftPkg, m05Pkg], gate(M03));
    expect(mixed.status).toBe("blocked");
    expect(isHrBoardCleared(mixed, M03)).toBe(false);
    expect(isHrBoardCleared(mixed, HR_UNVERIFIED_BOARD_PHRASE)).toBe(false);
    // A file whose own SHA-256 does not hold is never matched to a catalog entry.
    expect(
      assessHrBoard([{ ...leftPkg, sha256Valid: false }], gate(M03)).status,
    ).toBe("needs-confirmation");
    // The vendor server chose the file for the reported board; without a reported
    // board there was nothing for it to choose by.
    expect(
      assessHrBoard([strayPkg], gate(M03, { source: "vendor-lookup" })),
    ).toEqual({ status: "verified", via: "vendor-lookup" });
    expect(
      assessHrBoard([strayPkg], gate(null, { source: "vendor-lookup" })).status,
    ).toBe("needs-confirmation");

    // The real catalog pins exactly the two bundled HR images, one per board.
    const catalog = hrKnownImagesFromCatalog(COMMUNITY_FIRMWARES);
    expect(catalog.map((k) => k.deviceType).sort()).toEqual([M03, M05]);
    const m03Entry = COMMUNITY_FIRMWARES.find(
      (f) => f.id === "hr-m03-eq2-v012-ios27",
    )!;
    const m03Bundled = await parseFotaPackage(
      new Uint8Array(
        fs.readFileSync(
          path.resolve(
            process.cwd(),
            "public",
            m03Entry.bundledUrl!.split("?")[0].replace(/^\.\//, ""),
          ),
        ),
      ),
    );
    const realGate = (connectedDeviceType: string | null) => ({
      connectedDeviceType,
      knownImages: catalog,
      source: "file" as const,
    });
    expect(assessHrBoard([m03Bundled], realGate(M03)).status).toBe("verified");
    expect(assessHrBoard([m03Bundled], realGate(M05))).toMatchObject({
      status: "needs-confirmation",
      kind: "other-board",
      token: M03,
    });

    // The flasher enforces the same verdicts and sends nothing when it refuses.
    const transport = new DemoHrRaceTransport({
      chipName: "AB1562AE",
      agentSide: "right",
    });
    const race = new RaceClient(transport);
    const probe = await probeHrRaceChannel(race, "AB1562AE");
    const write = vi.spyOn(transport, "write");
    const flashPair = (boardGate?: HrBoardGate, left = leftData) =>
      flashHrTwsFota(
        race,
        { mode: "dual", leftData: left, rightData },
        90,
        90,
        { hrChipModel: "AB1562AE", probe, boardGate, onProgress: () => {} },
      );
    await expect(flashPair(undefined)).rejects.toThrow(
      /no board check was supplied/i,
    );
    await expect(flashPair(gate(M05))).rejects.toThrow(
      /catalog build for A5G_BY_G23_M03_EQ2, but the earbuds report A5G_BY_G23_M05_ST.*typed board confirmation/i,
    );
    await expect(flashPair(gate(M05, { confirmation: M05 }))).rejects.toThrow(
      /typed board confirmation/i,
    );
    await expect(flashPair(gate(M03), strayData)).rejects.toThrow(
      /not a catalog build for A5G_BY_G23_M03_EQ2/i,
    );
    await expect(flashPair(gate(M03), m05Data)).rejects.toThrow(
      /two different boards/i,
    );
    await expect(
      flashHrTwsFota(race, { mode: "unified", data: strayData }, 90, 90, {
        hrChipModel: "AB1562AE",
        probe,
        boardGate: gate(null),
        onProgress: () => {},
      }),
    ).rejects.toThrow(/did not report a board/i);
    expect(write).not.toHaveBeenCalled();
    expect(transport.agentErased.length).toBe(0);
    expect(transport.partnerErased.length).toBe(0);

    // Recovery: the same refused pair goes through once the board is typed out.
    const { commit } = await flashPair(gate(M05, { confirmation: M03 }));
    expect(transport.agentFlash.get(0x08301000)?.[0]).toBe(0x52);
    await commit();
    await race.close();

    // Normal case end to end: catalog pair on the matching board, no confirmation.
    const transport2 = new DemoHrRaceTransport({
      chipName: "AB1562AE",
      agentSide: "left",
    });
    const race2 = new RaceClient(transport2);
    const { commit: commit2 } = await flashHrTwsFota(
      race2,
      { mode: "dual", leftData, rightData },
      90,
      90,
      { hrChipModel: "AB1562AE", boardGate: gate(M03), onProgress: () => {} },
    );
    expect(transport2.agentFlash.get(0x08301000)?.[0]).toBe(0x4c);
    expect(transport2.partnerFlash.get(0x08301000)?.[0]).toBe(0x52);
    await commit2();
    expect(transport2.committedAgent).toBe(true);
    await race2.close();
  });

  it("refuses an HR flash when a battery level could not be read", async () => {
    const data = await buildDemoHrFotaPackage({
      chip: "AB1562AE",
      version: "HR_1562AE_V208",
    });
    const transport = new DemoHrRaceTransport({
      chipName: "AB1562AE",
      agentSide: "right",
    });
    const race = new RaceClient(transport);
    const probe = {
      ...(await probeHrRaceChannel(race, "AB1562AE")),
      batteryAgent: null,
      batteryPartner: null,
    };
    const write = vi.spyOn(transport, "write");
    const run = (left: number | null, right: number | null) =>
      flashHrTwsFota(race, { mode: "unified", data }, left, right, {
        hrChipModel: "AB1562AE",
        probe,
        boardGate: DEMO_BOARD,
        onProgress: () => {},
      });
    await expect(run(null, null)).rejects.toThrow(
      /Battery level could not be read \(L: unknown, R: unknown\)/i,
    );
    await expect(run(90, null)).rejects.toThrow(
      /Battery level could not be read \(L: 90%, R: unknown\)/i,
    );
    await expect(run(90, 12)).rejects.toThrow(/Battery too low/i);
    expect(write).not.toHaveBeenCalled();
    // Both levels known and high enough: the same call goes through.
    const { commit } = await run(90, 85);
    await commit();
    expect(transport.committedAgent).toBe(true);
    await race.close();
  });

  it("never lets one probe reading stand in for a bud it was not read from", async () => {
    // Side known: each reading belongs to its bud.
    const sided = { agentSide: "right" as const, batteryAgent: 10, batteryPartner: 80 };
    expect(hrProbeBatteryFor("right", sided)).toBe(10);
    expect(hrProbeBatteryFor("left", sided)).toBe(80);
    // Side unknown: the lower reading counts for both, so a nearly empty connected bud
    // cannot hide behind its partner.
    const unsided = { agentSide: null, batteryAgent: 10, batteryPartner: 80 };
    expect(hrProbeBatteryFor("left", unsided)).toBe(10);
    expect(hrProbeBatteryFor("right", unsided)).toBe(10);
    // One unread level leaves both unknown; no probe at all is unknown too.
    expect(hrProbeBatteryFor("left", { ...unsided, batteryAgent: null })).toBeNull();
    expect(hrProbeBatteryFor("right", { ...unsided, batteryPartner: null })).toBeNull();
    expect(hrProbeBatteryFor("left", null)).toBeNull();

    const data = await buildDemoHrFotaPackage({
      chip: "AB1562AE",
      version: "HR_1562AE_V208",
    });
    const transport = new DemoHrRaceTransport({ chipName: "AB1562AE" });
    const race = new RaceClient(transport);
    const base = await probeHrRaceChannel(race, "AB1562AE");
    const write = vi.spyOn(transport, "write");
    const run = (batteryAgent: number | null, batteryPartner: number | null) =>
      flashHrTwsFota(race, { mode: "unified", data }, null, null, {
        hrChipModel: "AB1562AE",
        probe: { ...base, agentSide: null, batteryAgent, batteryPartner },
        boardGate: DEMO_BOARD,
        onProgress: () => {},
      });
    // The session reported no level and the probe cannot say which bud is which.
    await expect(run(10, 80)).rejects.toThrow(/Battery too low \(L: 10%, R: 10%\)/);
    await expect(run(80, 10)).rejects.toThrow(/Battery too low \(L: 10%, R: 10%\)/);
    await expect(run(null, 80)).rejects.toThrow(
      /Battery level could not be read \(L: unknown, R: unknown\)/,
    );
    expect(write).not.toHaveBeenCalled();
    // Both readings high enough: the same call goes through.
    const { commit } = await run(80, 85);
    await commit();
    expect(transport.committedAgent).toBe(true);
    await race.close();
  });

  it("ties the typed confirmation and the acknowledgement to one exact selection", () => {
    const a = "AA".repeat(32);
    const b = "bb".repeat(32);
    const key = hrConsentKey("dual", [a, b]);
    // Case of the hash does not matter; everything else about the selection does.
    expect(hrConsentKey("dual", [a.toLowerCase(), b.toUpperCase()])).toBe(key);
    expect(hrConsentKey("dual", [b, a])).not.toBe(key);
    expect(hrConsentKey("unified", [a])).not.toBe(key);
    expect(hrConsentKey("unified", [a])).not.toBe(hrConsentKey("dual", [a]));
    expect(hrConsentKey("unified", [a])).not.toBe(hrConsentKey("unified", [b]));
    expect(hrConsentKey("dual", [a, b])).not.toBe(hrConsentKey("dual", [a, a]));
    expect(hrConsentKey("dual", [])).not.toBe(hrConsentKey("unified", []));

    // The card stores what was typed against that key and reads it back only for the
    // selection it was typed for.
    const card = fs.readFileSync("src/components/HrFotaCard.tsx", "utf8");
    expect(card).toMatch(/const selectionKey = hrConsentKey\(/);
    expect(card).toMatch(/const consentCurrent = consentFor === selectionKey;/);
    expect(card).toMatch(/const boardConfirm = consentCurrent \? boardConfirmRaw : "";/);
    expect(card).toMatch(/const ack = consentCurrent && ackRaw;/);
  });

  it("refuses a catalog build for another product, or a withheld one, on the HR card", async () => {
    const M03 = "A5G_BY_G23_M03_EQ2";
    const known = hrKnownImagesFromCatalog(COMMUNITY_FIRMWARES);
    const foreign = hrForeignImagesFromCatalog([
      ...COMMUNITY_FIRMWARES,
      ...WITHHELD_FIRMWARES,
    ]);
    // The two lists never overlap, and every withheld image is on the foreign one.
    for (const k of known) {
      expect(foreign.some((f) => f.sha256 === k.sha256), k.label).toBe(false);
    }
    expect(WITHHELD_FIRMWARES.length).toBeGreaterThan(0);
    for (const w of WITHHELD_FIRMWARES) {
      for (const sha of [w.sha256, w.rightSha256]) {
        expect(foreign.some((f) => f.sha256 === sha), w.id).toBe(true);
      }
    }

    const bytesOf = (name: string) =>
      new Uint8Array(
        fs.readFileSync(path.resolve(process.cwd(), "public/firmware", name)),
      );
    const withheldBytes = bytesOf("S62_V31.6.62.15_icloud_beta_L_fota.bin");
    const withheld = await parseFotaPackage(withheldBytes);
    const tigerBuilder = await parseFotaPackage(bytesOf("V310.1.865.10_ultra_fota.bin"));
    const hrImage = await parseFotaPackage(bytesOf("HR_M03_EQ2_V012_iOS27_fota.bin"));
    const stray = await parseFotaPackage(
      await buildDemoHrFotaPackage({ chip: "AB1562AE", version: "HR_1562AE_V999", fillByte: 0x22 }),
    );
    const gate = (extra: Partial<HrBoardGate> = {}): HrBoardGate => ({
      connectedDeviceType: M03,
      knownImages: known,
      foreignImages: foreign,
      source: "file",
      ...extra,
    });

    // No source and nothing typed clears such a file: it is a hard block.
    for (const pkg of [withheld, tigerBuilder]) {
      for (const source of ["file", "vendor-lookup", "demo"] as const) {
        for (const confirmation of [undefined, M03, HR_UNVERIFIED_BOARD_PHRASE]) {
          const verdict = assessHrBoard([pkg], gate({ source, confirmation }));
          expect(verdict).toMatchObject({ status: "blocked", kind: "not-hr" });
          expect(isHrBoardCleared(verdict, confirmation)).toBe(false);
        }
      }
      // Also as one half of a pair with a real HR image.
      expect(assessHrBoard([hrImage, pkg], gate())).toMatchObject({
        status: "blocked",
        kind: "not-hr",
      });
    }

    // The normal cases are untouched: an HR catalog image for the connected board is
    // verified, and a file the catalog does not know still only needs the typed board.
    expect(assessHrBoard([hrImage], gate())).toEqual({ status: "verified", via: "catalog" });
    const unlisted = assessHrBoard([stray], gate());
    expect(unlisted).toMatchObject({ status: "needs-confirmation", kind: "unlisted" });
    expect(isHrBoardCleared(unlisted, M03)).toBe(true);

    // And the flasher itself refuses it, typed confirmation or not, before any write.
    const transport = new DemoHrRaceTransport({ chipName: "AB1562AE" });
    const race = new RaceClient(transport);
    const probe = await probeHrRaceChannel(race, "AB1562AE");
    const write = vi.spyOn(transport, "write");
    await expect(
      flashHrTwsFota(race, { mode: "unified", data: withheldBytes }, 90, 90, {
        hrChipModel: "AB1562AE",
        probe,
        boardGate: gate({ confirmation: M03 }),
        onProgress: () => {},
      }),
    ).rejects.toThrow(/not firmware for HR earbuds.*Nothing was written/i);
    expect(write).not.toHaveBeenCalled();
    await race.close();

    // The card passes the list, built from the visible catalog and the withheld builds.
    const card = fs.readFileSync("src/components/HrFotaCard.tsx", "utf8");
    expect(card).toMatch(
      /hrForeignImagesFromCatalog\(\[\s*\.\.\.COMMUNITY_FIRMWARES,\s*\.\.\.WITHHELD_FIRMWARES,\s*\]\)/,
    );
    expect(card).toMatch(/foreignImages: HR_FOREIGN_IMAGES/);
  });

  it("reports a disconnect during commit as a failure unless both commit commands were sent", async () => {
    const data = await buildDemoHrFotaPackage({
      chip: "AB1562AE",
      version: "HR_1562AE_V208",
    });
    const stage = async (transport: DemoHrRaceTransport) => {
      const race = new RaceClient(transport);
      const stages: string[] = [];
      const { commit } = await flashHrTwsFota(
        race,
        { mode: "unified", data },
        90,
        90,
        {
          hrChipModel: "AB1562AE",
          boardGate: DEMO_BOARD,
          onProgress: (p) => stages.push(p.stage),
        },
      );
      return { race, commit, stages };
    };
    const isCommit = (frame: Uint8Array, relayed: boolean) => {
      const cmd = frame[4] | (frame[5] << 8);
      if (!relayed) return cmd === RACE_CMD.FOTA_COMMIT;
      // 0x0D01 relay: [peerType, peerId, inner frame…]
      return (
        cmd === RACE_CMD.RELAY_PASS_TO_DST &&
        (frame[12] | (frame[13] << 8)) === RACE_CMD.FOTA_COMMIT
      );
    };

    // 1. Link is gone before any commit command leaves: nothing was activated.
    const early = new DemoHrRaceTransport({ chipName: "AB1562AE" });
    const a = await stage(early);
    await early.close();
    await expect(a.commit()).rejects.toThrow(
      /dropped before the commit was sent.*not activated/i,
    );
    expect(early.committedPartner).toBe(false);
    expect(early.committedAgent).toBe(false);
    expect(a.stages).not.toContain("complete");

    // 2. Link drops right after the partner's commit: the connected bud must not be
    //    reported (or committed) as done.
    class DropAfterPartnerCommit extends DemoHrRaceTransport {
      agentCommitSeen = false;
      override async write(frame: Uint8Array): Promise<void> {
        if (isCommit(frame, false)) this.agentCommitSeen = true;
        await super.write(frame);
        if (isCommit(frame, true)) setTimeout(() => void this.close(), 20);
      }
    }
    const mid = new DropAfterPartnerCommit({ chipName: "AB1562AE" });
    const b = await stage(mid);
    await expect(b.commit()).rejects.toThrow(
      /after the commit was sent to the partner bud but before it was sent to the connected bud/i,
    );
    expect(mid.committedPartner).toBe(true);
    await new Promise((r) => setTimeout(r, 250));
    expect(mid.agentCommitSeen).toBe(false);
    expect(mid.committedAgent).toBe(false);
    expect(b.stages).not.toContain("complete");

    // 2b. Link drops while the partner's commit is still being written.
    class DropDuringPartnerCommit extends DemoHrRaceTransport {
      override async write(frame: Uint8Array): Promise<void> {
        if (isCommit(frame, true)) {
          await this.close();
          throw new Error("write failed");
        }
        await super.write(frame);
      }
    }
    const midWrite = new DropDuringPartnerCommit({ chipName: "AB1562AE" });
    const b2 = await stage(midWrite);
    await expect(b2.commit()).rejects.toThrow(
      /while the commit was being sent to the partner bud.*cannot tell whether it arrived/i,
    );
    expect(midWrite.committedAgent).toBe(false);

    // 3. Link drops while the connected bud's commit is being written: unknown outcome,
    //    reported as such rather than as success.
    class DropDuringAgentCommit extends DemoHrRaceTransport {
      override async write(frame: Uint8Array): Promise<void> {
        if (isCommit(frame, false)) {
          await this.close();
          throw new Error("write failed");
        }
        await super.write(frame);
      }
    }
    const late = new DropDuringAgentCommit({ chipName: "AB1562AE" });
    const c = await stage(late);
    await expect(c.commit()).rejects.toThrow(/cannot tell whether it arrived/i);
    expect(c.stages).not.toContain("complete");

    // 4. The partner's commit is refused: the connected bud is not committed on its own.
    //    The refusal can arrive as a bare commit reply, wrapped in the relay indication
    //    the partner's answers really use, or as the connected bud refusing to relay.
    class PartnerRejectsCommit extends DemoHrRaceTransport {
      agentCommitSeen = false;
      reply: Uint8Array = new Uint8Array();
      private cbs = new Set<(c: Uint8Array) => void>();
      override onData(cb: (chunk: Uint8Array) => void): () => void {
        this.cbs.add(cb);
        const unsub = super.onData(cb);
        return () => {
          this.cbs.delete(cb);
          unsub();
        };
      }
      override async write(frame: Uint8Array): Promise<void> {
        if (isCommit(frame, false)) this.agentCommitSeen = true;
        if (isCommit(frame, true)) {
          queueMicrotask(() => {
            for (const cb of this.cbs) cb(this.reply);
          });
          return;
        }
        await super.write(frame);
      }
    }
    const bareReject = buildRaceFrame(
      RACE_CMD.FOTA_COMMIT,
      new Uint8Array([21]),
      RACE_TYPE_RESPONSE,
    );
    const wrapped = (status: number) =>
      buildRaceFrame(
        RACE_CMD.RELAY_PASS_TO_DST,
        new Uint8Array([
          0x05,
          0x06,
          ...buildRaceFrame(RACE_CMD.FOTA_COMMIT, new Uint8Array([status]), RACE_TYPE_RESPONSE),
        ]),
        RACE_TYPE_INDICATION,
      );
    const relayRefused = buildRaceFrame(
      RACE_CMD.RELAY_PASS_TO_DST,
      new Uint8Array([0x01]),
      RACE_TYPE_RESPONSE,
    );
    const refusals: Array<[string, Uint8Array, RegExp]> = [
      ["bare reply", bareReject, /battery is too low/i],
      ["wrapped partner reply", wrapped(21), /battery is too low/i],
      ["wrapped partner reply, other status", wrapped(0x07), /Commit rejected by the earbuds \(status 0x7\)/],
      ["relay refusal", relayRefused, /could not pass the commit on to the partner bud \(relay status 0x1\).*Neither bud was committed/i],
    ];
    for (const [label, reply, message] of refusals) {
      const rejecting = new PartnerRejectsCommit({ chipName: "AB1562AE" });
      rejecting.reply = reply;
      const d = await stage(rejecting);
      await expect(d.commit(), label).rejects.toThrow(message);
      await new Promise((r) => setTimeout(r, 250));
      expect(rejecting.agentCommitSeen, label).toBe(false);
      expect(rejecting.committedAgent, label).toBe(false);
      expect(d.stages, label).not.toContain("complete");
    }

    // 4b. The partner accepting its commit through the relay (status 0, wrapped) and the
    //     connected bud accepting the relay (status 0) are not refusals.
    class PartnerAcceptsCommit extends PartnerRejectsCommit {
      override async write(frame: Uint8Array): Promise<void> {
        if (isCommit(frame, true)) {
          const cbs = (this as unknown as { cbs: Set<(c: Uint8Array) => void> }).cbs;
          const ok = [
            buildRaceFrame(RACE_CMD.RELAY_PASS_TO_DST, new Uint8Array([0x00]), RACE_TYPE_RESPONSE),
            wrapped(0x00),
          ];
          queueMicrotask(() => {
            for (const f of ok) for (const cb of cbs) cb(f);
          });
          return DemoHrRaceTransport.prototype.write.call(this, frame);
        }
        await super.write(frame);
      }
    }
    const accepting = new PartnerAcceptsCommit({ chipName: "AB1562AE" });
    const acc = await stage(accepting);
    await acc.commit();
    expect(accepting.committedPartner).toBe(true);
    expect(accepting.committedAgent).toBe(true);
    expect(acc.stages).toContain("complete");

    // 4c. Both commits leave but the earbuds never reboot: at the deadline the message
    //     says what was sent, and does not claim the earbuds accepted anything.
    class SwallowsCommits extends DemoHrRaceTransport {
      override async write(frame: Uint8Array): Promise<void> {
        if (isCommit(frame, true) || isCommit(frame, false)) return;
        await super.write(frame);
      }
    }
    const silent = new SwallowsCommits({ chipName: "AB1562AE" });
    const s4 = await stage(silent);
    vi.useFakeTimers();
    try {
      const pending = s4.commit();
      const settled = expect(pending).rejects.toThrow(
        /Both commit commands were sent, but the earbuds did not reboot within 10 minutes and nothing confirmed the commit/,
      );
      await vi.advanceTimersByTimeAsync(10 * 60_000 + 1_000);
      await settled;
      await expect(pending).rejects.not.toThrow(/accepted/i);
    } finally {
      vi.useRealTimers();
    }
    expect(s4.stages).not.toContain("complete");

    // 5. Normal case: both commits sent, then the reboot drops the link.
    const ok = new DemoHrRaceTransport({ chipName: "AB1562AE" });
    const e = await stage(ok);
    await e.commit();
    expect(ok.committedPartner).toBe(true);
    expect(ok.committedAgent).toBe(true);
    expect(e.stages).toContain("complete");
  });

  it("flashes AirPods Max single-unit FOTA cleanly via flashSingleFota", async () => {
    const fotaData = await buildDemoHrFotaPackage({
      chip: "AB1571AM",
      version: "V310.1.901.10",
      fillByte: 0x77,
    });
    const written = new Map<number, Uint8Array>();
    const erased: number[] = [];
    let committed = false;

    const dataCbs = new Set<(c: Uint8Array) => void>();
    const discCbs = new Set<() => void>();
    const transport: ByteTransport = {
      kind: "demo",
      name: "Mock AirPods Max",
      connected: true,
      onData: (cb) => {
        dataCbs.add(cb);
        return () => dataCbs.delete(cb);
      },
      onDisconnect: (cb) => {
        discCbs.add(cb);
        return () => discCbs.delete(cb);
      },
      async write(frame) {
        const cmd = frame[4] | (frame[5] << 8);
        const payload = frame.slice(6);
        const reply = (out: Uint8Array) =>
          queueMicrotask(() => {
            for (const cb of dataCbs) cb(out);
          });
        if (cmd === RACE_CMD.FOTA_PARTITION_INFO) {
          const p = new Uint8Array(11);
          const dv = new DataView(p.buffer);
          p[0] = 0;
          p[1] = 0;
          p[2] = 0;
          dv.setUint32(3, 0x08300000, true);
          dv.setUint32(7, 0x100000, true);
          reply(buildRaceFrame(cmd, p, RACE_TYPE_INDICATION));
        } else if (cmd === RACE_CMD.STORAGE_PARTITION_ERASE) {
          const dv = new DataView(
            payload.buffer,
            payload.byteOffset,
            payload.byteLength,
          );
          const addr = dv.getUint32(5, true);
          erased.push(addr);
          const p = new Uint8Array(10);
          const rdv = new DataView(p.buffer);
          p[0] = 0;
          p[1] = payload[0];
          rdv.setUint32(2, 4096, true);
          rdv.setUint32(6, addr, true);
          reply(buildRaceFrame(cmd, p, RACE_TYPE_INDICATION));
        } else if (cmd === RACE_CMD.STORAGE_PAGE_PROGRAM) {
          const count = payload[1];
          const dv = new DataView(
            payload.buffer,
            payload.byteOffset,
            payload.byteLength,
          );
          const resp = new Uint8Array(3 + count * 4);
          const rdv = new DataView(resp.buffer);
          resp[0] = 0;
          resp[1] = payload[0];
          resp[2] = count;
          for (let i = 0; i < count; i++) {
            const o = 2 + i * 261;
            const addr = dv.getUint32(o + 1, true);
            written.set(addr, payload.slice(o + 5, o + 261));
            rdv.setUint32(3 + i * 4, addr, true);
          }
          reply(buildRaceFrame(cmd, resp, RACE_TYPE_RESPONSE));
        } else if (cmd === RACE_CMD.FOTA_INTEGRITY_CHECK) {
          reply(
            buildRaceFrame(
              cmd,
              new Uint8Array([0, 1, 0, 0]),
              RACE_TYPE_INDICATION,
            ),
          );
        } else if (cmd === RACE_CMD.FOTA_COMMIT) {
          committed = true;
          setTimeout(() => {
            for (const cb of discCbs) cb();
          }, 15);
        } else {
          const respType =
            cmd === RACE_CMD.FOTA_START
              ? RACE_TYPE_INDICATION
              : RACE_TYPE_RESPONSE;
          reply(buildRaceFrame(cmd, new Uint8Array([0]), respType));
        }
      },
      async close() {},
    };

    const race = new RaceClient(transport);
    // An unknown headset model or an unread battery level stops before anything is sent.
    const writeSpy = vi.spyOn(transport, "write");
    await expect(
      flashSingleFota(race, fotaData, 85, { onProgress: () => {} }),
    ).rejects.toThrow(/did not report their model/i);
    await expect(
      flashSingleFota(race, fotaData, null, {
        expectedDeviceVersion: "V310.1.901.8",
        onProgress: () => {},
      }),
    ).rejects.toThrow(/Battery level could not be read/i);
    expect(writeSpy).not.toHaveBeenCalled();
    writeSpy.mockRestore();

    const { commit } = await flashSingleFota(race, fotaData, 85, {
      expectedDeviceVersion: "V310.1.901.8",
      onProgress: () => {},
    });
    expect(erased.length).toBe(2);
    expect(written.get(0x08301000)?.[0]).toBe(0x77);
    await commit();
    expect(committed).toBe(true);
    await race.close();
  });

  it("flashes AirPods Max AB1561M (H20) single-unit FOTA via libfota1562 wire protocol and handles auto fallback from 2-byte 0x1C00 reply", async () => {
    // Official FlyCC H20 FotaPackage has no targetChip TLV and `"version_string"` in TLV 0x0013
    const fotaData = await buildDemoHrFotaPackage({
      version: "version_string",
      fillByte: 0x5a,
    });
    const written = new Map<number, Uint8Array>();
    const erased: Array<{ rcpt: number; storage: number; addr: number; len: number }> = [];
    const seenHeads: number[] = [];
    const statesWritten: number[] = [];
    let partQueryPayloads: number[][] = [];
    let committedPayload: number[] | null = null;

    const dataCbs = new Set<(c: Uint8Array) => void>();
    const discCbs = new Set<() => void>();
    const transport: ByteTransport = {
      kind: "demo",
      name: "Mock AirPods Max V2 H20 (AB1561M)",
      connected: true,
      onData: (cb) => {
        dataCbs.add(cb);
        return () => dataCbs.delete(cb);
      },
      onDisconnect: (cb) => {
        discCbs.add(cb);
        return () => discCbs.delete(cb);
      },
      async write(frame) {
        seenHeads.push(frame[0]);
        const cmd = frame[4] | (frame[5] << 8);
        const payload = frame.slice(6);
        const reply = (out: Uint8Array) =>
          queueMicrotask(() => {
            for (const cb of dataCbs) cb(out);
          });

        if (cmd === RACE_CMD.FOTA_PARTITION_INFO) {
          partQueryPayloads.push(Array.from(payload));
          if (payload.length === 1 && payload[0] === 0) {
            // Exact real H20 AB1561M reply to AB1571-format `0x1C00 [0x00]`: `[status=0, count=0]`
            reply(buildRaceFrame(cmd, new Uint8Array([0x00, 0x00]), RACE_TYPE_INDICATION));
          } else {
            // AB1562/AB1561M format `0x1C00 [0x01, 0xFF, 0x00]` -> 13-byte partition reply
            expect(Array.from(payload)).toEqual([0x01, 0xff, 0x00]);
            const p = new Uint8Array(13);
            const dv = new DataView(p.buffer);
            p[0] = 0x00; // status OK
            p[1] = 0x01; // count = 1
            p[2] = 0xff; // recipient = 0xFF
            p[3] = 0x00; // partitionId = 0
            p[4] = 0x00; // internal flash
            dv.setUint32(5, 0x082a4000, true);
            dv.setUint32(9, 0x00140000, true);
            reply(buildRaceFrame(cmd, p, RACE_TYPE_INDICATION));
          }
        } else if (cmd === RACE_CMD.FOTA_START) {
          expect(Array.from(payload)).toEqual([0x01, 0xff]);
          reply(buildRaceFrame(cmd, new Uint8Array([0x00, 0x01, 0xff]), RACE_TYPE_INDICATION));
        } else if (cmd === RACE_CMD.FOTA_START_TRANSACTION) {
          expect(Array.from(payload)).toEqual([0x01, 0xff]);
          reply(buildRaceFrame(cmd, new Uint8Array([0x00, 0x01, 0xff]), RACE_TYPE_INDICATION));
        } else if (cmd === RACE_CMD.STORAGE_LOCK_UNLOCK) {
          expect(Array.from(payload)).toEqual([0x01, 0xff, 0x00, 0x00]);
          reply(buildRaceFrame(cmd, new Uint8Array([0x00, 0x01, 0xff, 0x00]), RACE_TYPE_INDICATION));
        } else if (cmd === RACE_CMD.STORAGE_PARTITION_ERASE) {
          const dv = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
          const addr = dv.getUint32(3, true);
          const len = dv.getUint32(7, true);
          erased.push({ rcpt: payload[1], storage: payload[2], addr, len });
          const p = new Uint8Array(12);
          const rdv = new DataView(p.buffer);
          p[0] = 0x00;
          p[1] = 0x01;
          p[2] = payload[1];
          p[3] = payload[2];
          rdv.setUint32(4, addr, true);
          rdv.setUint32(8, len, true);
          reply(buildRaceFrame(cmd, p, RACE_TYPE_INDICATION));
        } else if (cmd === RACE_CMD.STORAGE_PAGE_PROGRAM) {
          expect(payload[1]).toBe(1); // libfota1562 writes 1 page per packet
          const dv = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
          const addr = dv.getUint32(3, true);
          written.set(addr, payload.slice(7, 7 + 256));
          const resp = new Uint8Array(7);
          const rdv = new DataView(resp.buffer);
          resp[0] = 0x00;
          resp[1] = payload[0];
          resp[2] = 0x01;
          rdv.setUint32(3, addr, true);
          reply(buildRaceFrame(cmd, resp, RACE_TYPE_RESPONSE));
        } else if (cmd === RACE_CMD.FOTA_INTEGRITY_CHECK) {
          expect(Array.from(payload)).toEqual([0x01, 0xff, 0x00]);
          reply(buildRaceFrame(cmd, new Uint8Array([0x00, 0x01, 0xff, 0x00]), RACE_TYPE_INDICATION));
        } else if (cmd === RACE_CMD.FOTA_WRITE_STATE) {
          expect(payload[0]).toBe(0x01);
          expect(payload[1]).toBe(0xff);
          statesWritten.push(payload[2] | (payload[3] << 8));
          reply(buildRaceFrame(cmd, new Uint8Array([0x00, 0x01, 0xff]), RACE_TYPE_INDICATION));
        } else if (cmd === RACE_CMD.FOTA_COMMIT) {
          committedPayload = Array.from(payload);
          reply(buildRaceFrame(cmd, new Uint8Array([0x00]), RACE_TYPE_RESPONSE));
          setTimeout(() => {
            for (const cb of discCbs) cb();
          }, 15);
        }
      },
      async close() {},
    };

    const race = new RaceClient(transport);
    // Test 1: direct `singleProtocol: "ab1562"` with official FlyCC `"version_string"` fallback hint
    const { commit } = await flashSingleFota(race, fotaData, 90, {
      allowNonAB1571: true,
      singleProtocol: "ab1562",
      expectedDeviceVersion: "V152.6.20.125",
      expectedDeviceCompany: "H20_cc pro max",
      fallbackPkgHint: "H20_cc_pro_max_AB1561M_V152.6.20.126_FotaPackage.bin",
      onProgress: () => {},
    });
    expect(seenHeads.every((h) => h === 0x05)).toBe(true);
    expect(partQueryPayloads).toEqual([[0x01, 0xff, 0x00]]);
    expect(erased.length).toBe(2);
    expect(erased[0]).toEqual({ rcpt: 0xff, storage: 0, addr: 0x082a4000, len: 4096 });
    expect(written.get(0x082a5000)?.[0]).toBe(0x5a);
    expect(statesWritten).toEqual([0x0211]);
    await commit();
    expect(committedPayload).toEqual([0x01, 0xff]);

    // Test 2: `singleProtocol: "auto"` when chip/version don't advertise AB1562 -> falls back after 2-byte `[0, 0]`
    const unknownChipData = await buildDemoHrFotaPackage({
      chip: "UNKNOWN_CHIP",
      version: "V1.0.0.1",
      fillByte: 0x5a,
    });
    partQueryPayloads = [];
    const { commit: commit2 } = await flashSingleFota(race, unknownChipData, 90, {
      allowNonAB1571: true,
      singleProtocol: "auto",
      // Same model as the package: the flasher refuses when the device model is unknown.
      expectedDeviceVersion: "V1.0.0.1",
      onProgress: () => {},
    });
    expect(partQueryPayloads).toEqual([
      [0x00],
      [0x01, 0xff, 0x00],
    ]);
    await commit2();
    void flashSingle1562Fota;
    await race.close();
  });

  it("restores saved BullSuper RecoverBean name, serials, icon, and EQ flag", async () => {
    const sent: string[] = [];
    const dataCbs = new Set<(c: Uint8Array) => void>();
    const transport: ByteTransport = {
      kind: "demo",
      name: "Mock HR AT",
      connected: true,
      onData: (cb) => {
        dataCbs.add(cb);
        return () => dataCbs.delete(cb);
      },
      onDisconnect: () => () => {},
      async write(data) {
        const line = new TextDecoder().decode(data).trim();
        sent.push(line);
        const reply = (s: string) =>
          queueMicrotask(() => {
            const bytes = new TextEncoder().encode(s + "\r\n");
            for (const cb of dataCbs) cb(bytes);
          });
        if (line.startsWith("AT+CA=")) reply(`CA=${line.slice(6)}`);
        else if (line.startsWith("AT+SN=")) reply(`SN=${line.slice(6)}`);
        else if (line.startsWith("AT+SNL=")) reply(`SNL=${line.slice(7)}`);
        else if (line.startsWith("AT+SNR=")) reply(`SNR=${line.slice(7)}`);
        else if (line.startsWith("AT+ICON=")) reply(`CM=${line.slice(8)}`);
        else if (line.startsWith("AT+EQE=")) reply(`CN=${line.slice(7)}`);
      },
      async close() {},
    };
    const hr = new HrClient(transport);
    const { restored } = await restoreHrOtaRecovery(hr, {
      btName: "AirPods Pro",
      serial: "GX9CASE12345",
      serialLeft: "GX9LEFT12345",
      serialRight: "GX9RGHT12345",
      iconId: 2,
      eqEnable: 1,
      savedAt: Date.now(),
    });
    expect(restored).toEqual([
      "Bluetooth name",
      "serial numbers",
      "case icon",
      "EQ enable",
    ]);
    expect(sent).toContain("AT+CA=AirPods Pro");
    expect(sent).toContain("AT+SN=GX9CASE12345");
    expect(sent).toContain("AT+SNL=GX9LEFT12345");
    expect(sent).toContain("AT+SNR=GX9RGHT12345");
    expect(sent).toContain("AT+ICON=2");
    expect(sent).toContain("AT+EQE=1");
    await hr.close();
  });

  it("strictly profile-locks HR iOS 27 community patches by BullSuper deviceType and verifies bundled binaries", async () => {
    const m03 = COMMUNITY_FIRMWARES.find((f) => f.id === "hr-m03-eq2-v012-ios27");
    const m05 = COMMUNITY_FIRMWARES.find((f) => f.id === "hrplus-v007-ios27");
    expect(m03?.hrDeviceType).toBe("A5G_BY_G23_M03_EQ2");
    expect(m05?.hrDeviceType).toBe("A5G_BY_G23_M05_ST");

    // Exact match passes; cross-board HR (M05, M03_ST, unknown) and TigerBuilder are strictly blocked
    expect(
      isCatalogEntryCompatible({
        sessionChipset: "hr",
        connectedProject: null,
        connectedHrDeviceType: "A5G_BY_G23_M03_EQ2",
        entryChipset: "airoha-hr",
        entryProject: undefined,
        entryHrDeviceType: m03?.hrDeviceType,
      }),
    ).toBe(true);
    for (const wrongBoard of ["A5G_BY_G23_M05_ST", "A5G_BY_G23_M03_ST", null]) {
      expect(
        isCatalogEntryCompatible({
          sessionChipset: "hr",
          connectedProject: null,
          connectedHrDeviceType: wrongBoard,
          entryChipset: "airoha-hr",
          entryProject: undefined,
          entryHrDeviceType: m03?.hrDeviceType,
        }),
      ).toBe(false);
    }
    expect(
      isCatalogEntryCompatible({
        sessionChipset: "hr",
        connectedProject: null,
        connectedHrDeviceType: "A5G_BY_G23_M05_ST",
        entryChipset: "airoha-hr",
        entryProject: undefined,
        entryHrDeviceType: m05?.hrDeviceType,
      }),
    ).toBe(true);
    expect(
      isCatalogEntryCompatible({
        sessionChipset: "yfy",
        connectedProject: "S865",
        entryChipset: "airoha-hr",
        entryProject: undefined,
        entryHrDeviceType: m03?.hrDeviceType,
      }),
    ).toBe(false);

    // Both bundled HR iOS 27 binaries pass FOTA SHA-256 parsing and HR compatibility checks
    for (const entry of [m03!, m05!]) {
      const rel = entry.bundledUrl!.split("?")[0].replace(/^\.\//, "");
      const bytes = new Uint8Array(
        fs.readFileSync(path.resolve(process.cwd(), "public", rel)),
      );
      const pkg = await parseFotaPackage(bytes);
      expect(pkg.sha256Valid).toBe(true);
      expect(pkg.headerSha256).toBe(entry.sha256);
      expect(checkHrFotaCompatibility(pkg, "AB1562AE", "AB1562AE").ok).toBe(true);
    }
  });

  it("keeps the primary HR AT SPP transport open when opening a secondary RACE OTA channel", async () => {
    const makeMockPort = () => {
      let open = false;
      return {
        closedCount: 0,
        get readable() {
          if (!open) return null;
          return new ReadableStream<Uint8Array>({
            start() {},
            cancel() {},
          });
        },
        get writable() {
          return open ? new WritableStream<Uint8Array>() : null;
        },
        async open() {
          open = true;
        },
        async close() {
          this.closedCount++;
          open = false;
        },
      };
    };

    const primaryPort = makeMockPort();
    const racePort = makeMockPort();
    let reqIdx = 0;
    const origNav = globalThis.navigator;
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: {
        serial: {
          async requestPort() {
            return reqIdx++ === 0 ? primaryPort : racePort;
          },
        },
      },
    });
    const origWin = globalThis.window;
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: { isSecureContext: true },
    });

    try {
      const primary = await WebSerialTransport.connectSpp(
        "00001101-0000-1000-8000-00805f9b34fb",
      );
      let primaryDisconnected = false;
      primary.onDisconnect(() => {
        primaryDisconnected = true;
      });

      const secondary = await WebSerialTransport.connect({ secondary: true });
      expect(primary.connected).toBe(true);
      expect(primaryDisconnected).toBe(false);
      expect(primaryPort.closedCount).toBe(0);
      expect(secondary.connected).toBe(true);

      await secondary.close();
      expect(primary.connected).toBe(true);
      expect(primaryDisconnected).toBe(false);

      await primary.close();
    } finally {
      Object.defineProperty(globalThis, "navigator", {
        configurable: true,
        value: origNav,
      });
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: origWin,
      });
    }
  });
});
