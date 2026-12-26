import fs from "node:fs";
import { describe, expect, it } from "vitest";
import type { BluetrumClient } from "../lib/bluetrum";
import { flashBluetrumFot } from "../lib/bluetrumFota";
import { officialUpdateWipesSounds } from "../lib/flashGates";
import { flashSingle1562Fota, flashSingleFota, flashTwsFota, type FlashOptions } from "../lib/fota";
import {
  flashHrTwsFota,
  flashYfy1562TwsFota,
  hrForeignImagesFromCatalog,
  hrKnownImagesFromCatalog,
  type HrFotaInput,
} from "../lib/hrFota";
import type { HuilianClient } from "../lib/huilian";
import { flashHuilianOta } from "../lib/huilianFota";
import { COMMUNITY_FIRMWARES, WITHHELD_FIRMWARES } from "../lib/models";
import { RaceClient } from "../lib/race";
import { textKey } from "../lib/say";
import { S52_SOUND_IMAGE } from "../lib/soundRestore";
import { S52Buds, S52Link } from "../lib/testing/soundSimulator";
import { TEST_FILES } from "./files";

/**
 * Every way there is to start an update in Studio, with exactly the two files of the guided page.
 * Without its pass they are refused before the earbuds are asked for anything that changes them.
 */

const bytes = (name: string) => new Uint8Array(fs.readFileSync(`public/firmware/${name}`));
const SOUNDS = bytes(S52_SOUND_IMAGE.file);
const [left, right] = [bytes(TEST_FILES.left.name), bytes(TEST_FILES.right.name)];
const PEER = { type: 5, id: 6 };
const BATTERIES = [
  { label: "Primary", value: 90 },
  { label: "Partner", value: 90 },
];

/** What Studio can know about the connected earbuds, and what an owner can type in. */
const KNOWN: Partial<FlashOptions> = { expectedDeviceVersion: "130.6.52.128", expectedDeviceCompany: "S52_cc pro" };
const EARBUDS: [string, Partial<FlashOptions>][] = [
  ["an S52 on .128", KNOWN],
  ["an S52 on .29", { ...KNOWN, expectedDeviceVersion: "130.6.52.29" }],
  ["an S52 whose owner typed the model in", { ...KNOWN, recoveryProjectConfirmation: "S52" }],
  ["unread earbuds whose owner typed S52 in", { recoveryProjectConfirmation: "S52" }],
  ["unread earbuds", {}],
  ["the other board of this model", { expectedDeviceVersion: "310.1.505.190", expectedDeviceCompany: "S505_cc pro" }],
  ["an S52 with a pass that somebody made up", { ...KNOWN, s52Pass: { issuedAt: Date.now() } }],
];

type Start = (race: RaceClient, file: Uint8Array, options: FlashOptions) => Promise<unknown>;
/** `allowNonAB1571`: without it some of them refuse the chip already. */
const ENGINES: [string, Start][] = [
  ["the one for left and right files", (race, _, o) => flashYfy1562TwsFota(race, left, right, PEER, BATTERIES, o)],
  ["the same with one file for both", (race, file, o) => flashYfy1562TwsFota(race, file, file, PEER, BATTERIES, o)],
  ["the one for a file that both earbuds share", (race, file, o) => flashTwsFota(race, file, 90, 90, { ...o, allowNonAB1571: true })],
  ["the same with a second file", (race, _, o) => flashTwsFota(race, left, 90, 90, { ...o, partnerFotaData: right, allowNonAB1571: true })],
  ["the one for a single unit", (race, file, o) => flashSingleFota(race, file, 90, { ...o, allowNonAB1571: true })],
  ["the one for a single AB1562 unit", (race, file, o) => flashSingle1562Fota(race, file, 90, o)],
];

/** Starts it, and looks at what is left of it on the earbuds. */
async function refusedBy(start: (link: S52Link) => Promise<unknown>): Promise<unknown> {
  const buds = new S52Buds(SOUNDS);
  const before = buds.flash.map((f) => f.slice());
  const link = new S52Link(buds);
  const error = await start(link).then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).not.toBeNull();
  expect(link.changes).toEqual([]);
  // No update was even announced to them.
  expect(link.log.filter((e) => e.cmd >> 8 === 0x1c)).toEqual([]);
  buds.flash.forEach((f, i) => expect(Buffer.from(f).equals(Buffer.from(before[i]))).toBe(true));
  return error;
}

describe.each(ENGINES)("the update engine: %s", (_, start) => {
  it.each(EARBUDS)("refuses both files for %s", async (_, identity) => {
    for (const file of [left, right]) {
      const error = await refusedBy((link) => start(new RaceClient(link), file, { onProgress: () => {}, ...identity }));
      expect(textKey(error)).toBe("flash.model.wipesSounds");
    }
  });
});

describe("the engines of other makers", () => {
  const boardGate = {
    knownImages: hrKnownImagesFromCatalog(COMMUNITY_FIRMWARES),
    foreignImages: hrForeignImagesFromCatalog([...COMMUNITY_FIRMWARES, ...WITHHELD_FIRMWARES]),
    source: "file" as const,
  };
  const probe = (agentSide: "left" | "right") => ({
    chipName: "AB1562F",
    chipFamily: "AB1562" as const,
    protocol: "ab1562" as const,
    agentSide,
    peer: PEER,
    batteryAgent: 90,
    batteryPartner: 90,
  });
  const inputs: HrFotaInput[] = [
    { mode: "dual", leftData: left, rightData: right },
    { mode: "unified", data: left },
    { mode: "unified", data: right },
  ];

  it("HR does not take them, whatever is typed in", async () => {
    for (const input of inputs) {
      for (const connectedDeviceType of ["HR_A5G", null]) {
        for (const confirmation of [null, "S52", "HR_A5G", "UNVERIFIED BOARD"]) {
          const error = await refusedBy((link) =>
            flashHrTwsFota(new RaceClient(link), input, 90, 90, {
              onProgress: () => {},
              hrChipModel: "AB1562F",
              probe: probe("left"),
              boardGate: { ...boardGate, connectedDeviceType, confirmation },
            }),
          );
          expect(textKey(error)).toBe("flash.hr.notHr");
        }
      }
    }
  });

  it("Huilian and Bluetrum do not know what they are", async () => {
    /** Nothing may be asked of the earbuds at all. */
    const untouched = new Proxy({}, { get: (_, name) => expect.unreachable(`asked for ${String(name)}`) });
    for (const file of [left, right]) {
      await expect(flashHuilianOta(untouched as HuilianClient, file)).rejects.toThrow();
      await expect(flashBluetrumFot(untouched as BluetrumClient, file)).rejects.toThrow();
    }
  });
});

it("the maker's own updates for these earbuds stay blocked too", () => {
  for (const files of [[{ role: "left" }, { role: "right" }], [{ role: "unified" }]]) {
    const update = { project: "S52", mode: "dual-lr", files } as Parameters<typeof officialUpdateWipesSounds>[0];
    expect(officialUpdateWipesSounds(update)).toBe(true);
  }
});

/** A new way to start an update has to be added above first. */
describe("the code", () => {
  const code = [...fs.readdirSync("src", { recursive: true, encoding: "utf8" }).map((f) => `src/${f}`), ...fs.readdirSync("scripts").map((f) => `scripts/${f}`)]
    .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$|\/testing\//.test(f))
    .map((file) => ({ file, text: fs.readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, "") }));
  const using = (pattern: RegExp) => code.filter(({ text }) => pattern.test(text)).map(({ file }) => file).sort();

  it("starts updates in the places this test knows", () => {
    expect(using(/\bflash(?:Tws|Single|Single1562|Yfy1562Tws|Hr1562Tws|HrTws)Fota\b|\bflashHuilianOta\b|\bflashBluetrumFot\b/)).toEqual([
      "scripts/flash-cli.ts",
      "scripts/verify-staging.ts",
      "src/firmware/useBluetrumFlasher.ts",
      "src/firmware/useHrFlasher.ts",
      "src/firmware/useHuilianFlasher.ts",
      "src/firmware/useTbFlasher.ts",
      "src/lib/bluetrumFota.ts",
      "src/lib/fota.ts",
      "src/lib/hrFota.ts",
      "src/lib/huilianFota.ts",
      "src/s52/flow.ts",
    ]);
  });

  it("issues a pass after the check of the guided page only, and hands it to no other engine", () => {
    expect(using(/\bissuePass\b/)).toEqual(["src/s52/inspect.ts", "src/s52/pass.ts"]);
    expect(using(/\bpassFor\b/)).toEqual(["src/s52/flow.ts", "src/s52/inspect.ts"]);
    expect(using(/\bs52Pass\b/)).toEqual(["src/lib/fota.ts", "src/s52/flow.ts"]);
  });
});
