import { describe, expect, it } from "vitest";
import { flashSingle1562Fota, flashSingleFota, parseFotaPackage } from "./fota";
import {
  H23_OFFICIAL_50,
  MAX_IMAGE_HEADER_ADDR,
  type MaxLayoutReading,
  type OfficialMaxTarget,
  evaluateMaxLayout,
  isOfficialMaxOverrideCandidate,
  isOfficialMaxTesterUrl,
  officialMaxProxyPath,
  parseAb1562FotaPartitionReply,
  parseAirohaPartitionTable,
  parseMaxImageHeader,
  requiresMaxLayoutGuard,
  summarizeMaxLayout,
  verifyPinnedOfficialMaxPackage,
} from "./maxLayout";
import {
  RACE_CMD,
  RACE_TYPE_INDICATION,
  RACE_TYPE_RESPONSE,
  type RaceClient,
  type RaceFrame,
} from "./race";
import { describeMaxLayout } from "../report/diagnostics";
import { Redactor } from "../report/redact";
import { validateReportPayload } from "../report/schema";
import { sampleConnectedReport } from "../report/testFixtures";

// Synthetic flash contents built from the layout every official Max build uses. No vendor
// binaries or device dumps are checked in.

interface HeaderSpec {
  records?: Array<{ id: number; address: number; size: number }>;
  version?: [number, number, number, number];
  company?: string;
  module?: string;
  ext?: Array<{ id: number; offset: number; length: number }>;
}

const DEFAULT_RECORDS = [
  { id: 1, address: 0x00000000, size: 0 },
  { id: 2, address: 0x08013000, size: 0x11d3c0 },
  { id: 4, address: 0x081ea000, size: 0xb9000 },
  { id: 5, address: 0x2800d000, size: 0x5000 },
  { id: 7, address: 0x281e0000, size: 0xa000 },
  { id: 8, address: 0x281e0000, size: 0xa000 },
];

function partitionEntries(
  entries: Array<{ id: number; offset: number; length: number }>,
  base = 0x08000000,
): Uint8Array {
  const out = new Uint8Array(0x1000).fill(0xff);
  const dv = new DataView(out.buffer);
  entries.forEach((e, i) => {
    const o = i * 0x30;
    out.fill(0, o, o + 0x30);
    dv.setUint32(o, e.id, true);
    dv.setUint32(o + 0x0c, (base | e.offset) >>> 0, true);
    dv.setUint32(o + 0x14, e.length, true);
  });
  return out;
}

function imageHeader(spec: HeaderSpec = {}): Uint8Array {
  const out = new Uint8Array(0x1000).fill(0xff);
  const dv = new DataView(out.buffer);
  const records = spec.records ?? DEFAULT_RECORDS;
  out[0] = 0x01;
  dv.setUint16(1, 3 + records.length * 10, true);
  records.forEach((r, i) => {
    const o = 3 + i * 10;
    out[o] = r.id;
    out[o + 1] = 8;
    dv.setUint32(o + 2, r.address, true);
    dv.setUint32(o + 6, r.size, true);
  });
  const [major, minor, project, build] = spec.version ?? [152, 6, 23, 41];
  out.fill(0, 0x800, 0x831);
  out[0x800] = major;
  out[0x801] = minor;
  dv.setUint16(0x802, project, true);
  dv.setUint16(0x804, build, true);
  out.set([24, 6, 21], 0x806);
  out.set(new TextEncoder().encode(spec.company ?? "H23_cc pro max"), 0x809);
  out.set(new TextEncoder().encode(spec.module ?? "AB1561M"), 0x81d);
  const ext = partitionEntries(spec.ext ?? H23_OFFICIAL_50.extTable.map((e) => ({ ...e })), 0x28000000);
  out.set(ext.subarray(0, 0x400), 0xc00);
  return out;
}

const DEVICE_TABLE = [
  { id: 0, offset: 0x001000, length: 0x1000 },
  { id: 1, offset: 0x002000, length: 0x10000 },
  { id: 9, offset: 0x012000, length: 0x1000 },
  { id: 4, offset: 0x013000, length: 0x1cd000 },
  { id: 7, offset: 0x1e0000, length: 0xa000 },
  { id: 5, offset: 0x1ea000, length: 0xb9000 },
  { id: 6, offset: 0x2a3000, length: 0x13000 },
  { id: 3, offset: 0x2b6000, length: 0x114000 },
];

const FOTA = { storage: 0, offset: 0x2b6000, length: 0x114000 };

function reading(over: Partial<MaxLayoutReading> = {}, header: HeaderSpec = {}): MaxLayoutReading {
  return {
    partitionTable: parseAirohaPartitionTable(partitionEntries(DEVICE_TABLE)),
    header: parseMaxImageHeader(imageHeader(header)),
    fotaPartition: FOTA,
    readErrors: [],
    ...over,
  };
}

function failed(r: MaxLayoutReading, version: string | null = "152.6.23.41"): string[] {
  return evaluateMaxLayout(r, version)
    .checks.filter((c) => !c.ok)
    .map((c) => c.id);
}

describe("Max image header and partition table parsing", () => {
  it("reads the records, version block and secondary table", () => {
    const h = parseMaxImageHeader(imageHeader());
    expect(h?.records.map((r) => r.id)).toEqual([1, 2, 4, 5, 7, 8]);
    expect(h?.version).toMatchObject({
      major: 152,
      minor: 6,
      project: 23,
      build: 41,
      date: "2024-06-21",
      company: "H23_cc pro max",
      module: "AB1561M",
    });
    expect(h?.extTable).toEqual(H23_OFFICIAL_50.extTable);
  });

  it("refuses bytes that are not a header or a table", () => {
    expect(parseMaxImageHeader(new Uint8Array(0x1000).fill(0xff))).toBeNull();
    expect(parseMaxImageHeader(new Uint8Array(0x200))).toBeNull();
    const badLen = imageHeader();
    badLen[4] = 7; // first record claims 7 bytes
    expect(parseMaxImageHeader(badLen)).toBeNull();
    expect(parseAirohaPartitionTable(new Uint8Array(0x1000).fill(0xff))).toBeNull();
    const junk = new Uint8Array(0x1000).fill(0x41);
    expect(parseAirohaPartitionTable(junk)).toBeNull();
  });

  it("masks bus addresses to flash offsets", () => {
    const t = parseAirohaPartitionTable(partitionEntries(DEVICE_TABLE));
    expect(t?.find((e) => e.id === 3)).toEqual({ id: 3, offset: 0x2b6000, length: 0x114000 });
  });

  it("parses the AB1562 partition query reply", () => {
    const p = new Uint8Array([0, 1, 0, 0, 0, 0x00, 0x60, 0x2b, 0x08, 0x00, 0x40, 0x11, 0x00]);
    expect(parseAb1562FotaPartitionReply(p)).toEqual({ recipient: 0, ...FOTA });
    expect(parseAb1562FotaPartitionReply(new Uint8Array([1, ...p.subarray(1)]))).toBeNull();
    expect(parseAb1562FotaPartitionReply(p.subarray(0, 12))).toBeNull();
  });
});

describe("evaluateMaxLayout", () => {
  it("passes a 152.6.23.41 unit with the shared Max layout", () => {
    const v = evaluateMaxLayout(reading(), "152.6.23.41");
    expect(v.checks.map((c) => [c.id, c.ok])).toEqual([
      ["header-identity", true],
      ["header-records", true],
      ["header-ext-table", true],
      ["partition-table", true],
      ["fota-partition", true],
    ]);
    expect(v.ok).toBe(true);
  });

  it("fails when the header is not the live H23 .41 image", () => {
    expect(failed(reading({}, { version: [152, 6, 23, 45] }))).toEqual(["header-identity"]);
    expect(failed(reading({}, { company: "H230_cc pro max", version: [152, 6, 230, 4] }))).toContain(
      "header-identity",
    );
    expect(failed(reading({}, { module: "AB1562AE" }))).toContain("header-identity");
    // The headset must report the same version the header carries.
    expect(failed(reading(), "152.6.23.47")).toContain("header-identity");
    expect(failed(reading(), null)).toContain("header-identity");
  });

  it("fails when any partition record moved, changed size or is extra", () => {
    const moved = DEFAULT_RECORDS.map((r) => (r.id === 2 ? { ...r, address: 0x08014000 } : r));
    expect(failed(reading({}, { records: moved }))).toEqual(["header-records"]);
    const rofs = DEFAULT_RECORDS.map((r) => (r.id === 4 ? { ...r, size: 0x9c000 } : r));
    expect(failed(reading({}, { records: rofs }))).toEqual(["header-records"]);
    const extra = [...DEFAULT_RECORDS, { id: 9, address: 0x08300000, size: 0x1000 }];
    expect(failed(reading({}, { records: extra }))).toEqual(["header-records"]);
    const missing = DEFAULT_RECORDS.filter((r) => r.id !== 7);
    expect(failed(reading({}, { records: missing }))).toEqual(["header-records"]);
  });

  it("fails when the secondary table differs", () => {
    const ext = [
      { id: 0, offset: 0x2b2000, length: 0x4000 },
      { id: 1, offset: 0x2b6000, length: 0x100000 },
      { id: 2, offset: 0x2a3000, length: 0x2000 },
    ];
    expect(failed(reading({}, { ext }))).toEqual(["header-ext-table"]);
  });

  it("fails when the partition table cannot hold a package destination", () => {
    const split = DEVICE_TABLE.flatMap((p) =>
      p.id === 4
        ? [
            { id: 4, offset: 0x013000, length: 0x100000 },
            { id: 10, offset: 0x113000, length: 0xcd000 },
          ]
        : [p],
    );
    expect(failed(reading({ partitionTable: parseAirohaPartitionTable(partitionEntries(split)) }))).toEqual([
      "partition-table",
    ]);
    // Unreadable or unrecognised is a failure, never a pass.
    expect(failed(reading({ partitionTable: null }))).toEqual(["partition-table"]);
  });

  it("fails when the staging partition is missing, small or overlaps an install target", () => {
    expect(failed(reading({ fotaPartition: null }))).toEqual(["fota-partition"]);
    expect(failed(reading({ fotaPartition: { ...FOTA, length: 0x80000 } }))).toEqual(["fota-partition"]);
    expect(
      failed(reading({ fotaPartition: { storage: 0, offset: 0x1d0000, length: 0x114000 } })),
    ).toContain("fota-partition");
  });

  it("fails everything that needs the header when it could not be read", () => {
    const r = reading({ header: null, readErrors: ["image header: Flash read failed at 0x12000"] });
    expect(failed(r)).toEqual(["header-identity", "header-records", "header-ext-table"]);
  });
});

describe("who sees the tester path", () => {
  const base = {
    testerEnabled: true,
    isMaxHeadset: true,
    project: "H23",
    module: "AB1561M",
    firmwareVersion: "152.6.23.41",
  };

  it("only a tester session on an H23 AB1561M Max at 152.6.23.41", () => {
    expect(isOfficialMaxOverrideCandidate(base)).toBe(true);
    expect(isOfficialMaxOverrideCandidate({ ...base, firmwareVersion: "V152.6.23.41" })).toBe(true);
    expect(isOfficialMaxOverrideCandidate({ ...base, testerEnabled: false })).toBe(false);
    expect(isOfficialMaxOverrideCandidate({ ...base, isMaxHeadset: false })).toBe(false);
    expect(isOfficialMaxOverrideCandidate({ ...base, project: "H230" })).toBe(false);
    expect(isOfficialMaxOverrideCandidate({ ...base, project: "H22" })).toBe(false);
    expect(isOfficialMaxOverrideCandidate({ ...base, module: "AB1562AE" })).toBe(false);
    expect(isOfficialMaxOverrideCandidate({ ...base, module: null })).toBe(false);
    for (const v of ["152.6.23.45", "152.6.23.49", "152.6.23.50", "152.6.23.4", null]) {
      expect(isOfficialMaxOverrideCandidate({ ...base, firmwareVersion: v })).toBe(false);
    }
  });

  it("is switched on by ?tester=h23-50 only", () => {
    expect(isOfficialMaxTesterUrl("?tester=h23-50")).toBe(true);
    expect(isOfficialMaxTesterUrl("?tab=firmware&tester=H23-50")).toBe(true);
    expect(isOfficialMaxTesterUrl("?tester=1")).toBe(false);
    expect(isOfficialMaxTesterUrl("")).toBe(false);
  });

  it("downloads through the OTA proxy like the official update", () => {
    const path = officialMaxProxyPath(H23_OFFICIAL_50);
    expect(path.startsWith("/download?vendor=flycc&path=")).toBe(true);
    const upstream = decodeURIComponent(path.slice(path.indexOf("path=") + 5));
    expect(upstream).toBe(
      "/headset_fota_bin/H23/AB1561M/H23_cc pro max_AB1561M_V152.6.23.50_fota/H23_cc pro max_AB1561M_V152.6.23.50_FotaPackage.bin",
    );
  });

  it("requires the guard for the pinned package on unlisted versions only", () => {
    const pinned = { headerSha256: H23_OFFICIAL_50.headerSha256, sha256Valid: true };
    expect(requiresMaxLayoutGuard(pinned, "152.6.23.41")).toBe(true);
    expect(requiresMaxLayoutGuard(pinned, null)).toBe(true);
    for (const listed of H23_OFFICIAL_50.listedSources) {
      expect(requiresMaxLayoutGuard(pinned, listed)).toBe(false);
    }
    expect(requiresMaxLayoutGuard({ headerSha256: "00".repeat(32), sha256Valid: true }, "152.6.23.41")).toBe(
      false,
    );
    expect(requiresMaxLayoutGuard({ ...pinned, sha256Valid: false }, "152.6.23.41")).toBe(false);
  });
});

// --- flasher guard ------------------------------------------------------------------

async function syntheticPackage(): Promise<Uint8Array> {
  const pkg = new Uint8Array(0x1400).fill(0xff);
  const dv = new DataView(pkg.buffer);
  let off = 0x100;
  const ver = new TextEncoder().encode("version_string");
  dv.setUint16(off, 0x0013, true);
  dv.setUint16(off + 2, ver.length, true);
  pkg.set(ver, off + 4);
  off += 4 + ver.length;
  const movers = H23_OFFICIAL_50.movers;
  dv.setUint16(off, 0x0012, true);
  dv.setUint16(off + 2, 4 + movers.length * 12, true);
  dv.setUint32(off + 4, movers.length, true);
  movers.forEach((m, i) => {
    dv.setUint32(off + 8 + i * 12, m.srcOffset, true);
    dv.setUint32(off + 12 + i * 12, m.length, true);
    dv.setUint32(off + 16 + i * 12, m.dstAddress, true);
  });
  pkg[0x1000] = 0x5d;
  pkg.set(new Uint8Array(await crypto.subtle.digest("SHA-256", pkg.slice(0x100))), 0);
  return pkg;
}

/** A RACE client answering from synthetic flash. Records every command it was sent. */
function fakeRace(flash: Map<number, Uint8Array>) {
  const sent: number[] = [];
  const frame = (cmd: number, type: number, payload: number[] | Uint8Array): RaceFrame => ({
    cmd,
    type,
    payload: Uint8Array.from(payload),
    raw: new Uint8Array(0),
  });
  const race = {
    async request(raw: Uint8Array, match: (f: RaceFrame) => boolean) {
      const cmd = raw[4] | (raw[5] << 8);
      const payload = raw.subarray(6);
      sent.push(cmd);
      let reply: RaceFrame;
      if (cmd === RACE_CMD.FOTA_PARTITION_INFO) {
        reply = frame(cmd, RACE_TYPE_INDICATION, [0, 1, 0, 0, 0, 0x00, 0x60, 0x2b, 0x08, 0x00, 0x40, 0x11, 0x00]);
      } else if (cmd === 0x0403) {
        const addr = new DataView(payload.buffer, payload.byteOffset).getUint32(2, true);
        const region = [...flash.keys()].find((base) => addr >= base && addr < base + 0x1000);
        const page = new Uint8Array(256).fill(0xff);
        if (region !== undefined) page.set(flash.get(region)!.subarray(addr - region, addr - region + 256));
        const out = new Uint8Array(8 + 256);
        out.set([0, 0, 1], 0);
        new DataView(out.buffer).setUint32(3, addr, true);
        out.set(page, 8);
        reply = frame(cmd, RACE_TYPE_RESPONSE, out);
      } else if (cmd === RACE_CMD.FOTA_START) {
        // Stop the run here: getting this far means every pre-flash check passed.
        reply = frame(cmd, RACE_TYPE_INDICATION, [0x01]);
      } else {
        throw new Error(`unexpected command 0x${cmd.toString(16)}`);
      }
      if (!match(reply)) throw new Error(`reply for 0x${cmd.toString(16)} did not match`);
      return reply;
    },
  };
  return { race: race as unknown as RaceClient, sent };
}

describe("single-unit flasher with the layout guard", () => {
  const options = (target: OfficialMaxTarget) => ({
    onProgress: () => {},
    expectedDeviceVersion: "152.6.23.41",
    expectedDeviceCompany: "H23_cc pro max",
    fallbackPkgHint: H23_OFFICIAL_50.fileName,
    maxLayoutGuard: target,
    allowNonAB1571: true,
  });

  async function setup(header: HeaderSpec = {}) {
    const bytes = await syntheticPackage();
    const pkg = await parseFotaPackage(bytes);
    // The synthetic package stands in for the pinned file: same movers, its own hash.
    const target: OfficialMaxTarget = {
      ...H23_OFFICIAL_50,
      headerSha256: pkg.headerSha256,
      fileSize: bytes.length,
    };
    const flash = new Map<number, Uint8Array>([
      [0x000000, partitionEntries(DEVICE_TABLE)],
      [MAX_IMAGE_HEADER_ADDR, imageHeader(header)],
    ]);
    return { bytes, target, ...fakeRace(flash) };
  }

  it("refuses before FOTA start when the layout does not match", async () => {
    const { bytes, target, race, sent } = await setup({ version: [152, 6, 23, 45] });
    await expect(flashSingle1562Fota(race, bytes, 90, options(target))).rejects.toThrow(
      /layout check failed.*Nothing was written/i,
    );
    expect(sent).not.toContain(RACE_CMD.FOTA_START);
    expect(sent.filter((c) => c !== RACE_CMD.FOTA_PARTITION_INFO && c !== 0x0403)).toEqual([]);
  });

  it("refuses a package that is not the pinned file, before any read", async () => {
    const { bytes, race, sent } = await setup();
    await expect(flashSingle1562Fota(race, bytes, 90, options(H23_OFFICIAL_50))).rejects.toThrow(
      /not the official H23 152\.6\.23\.50 package/i,
    );
    expect(sent).toEqual([RACE_CMD.FOTA_PARTITION_INFO]);
  });

  it("goes on to FOTA start when the layout matches", async () => {
    const { bytes, target, race, sent } = await setup();
    await expect(
      flashSingleFota(race, bytes, 90, { ...options(target), singleProtocol: "ab1562" }),
    ).rejects.toThrow(/FOTA start rejected/i);
    expect(sent).toContain(0x0403);
    expect(sent[sent.length - 1]).toBe(RACE_CMD.FOTA_START);
  });

  it("refuses the guard on the AB1568 single-unit route", async () => {
    const { bytes, target, race } = await setup();
    await expect(
      flashSingleFota(race, bytes, 90, {
        ...options(target),
        expectedDeviceVersion: "V310.1.865.8",
        expectedDeviceCompany: null,
        fallbackPkgHint: "S865_x.bin",
        singleProtocol: "ab1568",
      }),
    ).rejects.toThrow(/only runs on the AB1561M single-unit route/i);
  });

  it("checks the pinned package itself", async () => {
    const bytes = await syntheticPackage();
    const pkg = await parseFotaPackage(bytes);
    expect(verifyPinnedOfficialMaxPackage(pkg)).toMatch(/not the official/i);
    expect(
      verifyPinnedOfficialMaxPackage(pkg, {
        ...H23_OFFICIAL_50,
        headerSha256: pkg.headerSha256,
        fileSize: bytes.length,
      }),
    ).toBeNull();
    expect(
      verifyPinnedOfficialMaxPackage(pkg, {
        ...H23_OFFICIAL_50,
        headerSha256: pkg.headerSha256,
        fileSize: bytes.length,
        movers: [{ srcOffset: 0x1000, length: 0x1000, dstAddress: 0x012000 }],
      }),
    ).toMatch(/partition list/i);
  });
});

describe("layout check in a problem report", () => {
  it("carries offsets, sizes and versions only, and validates", () => {
    const r = reading();
    const summary = summarizeMaxLayout(r, evaluateMaxLayout(r, "152.6.23.41"));
    const described = describeMaxLayout({ checkedAt: 1_000, summary }, 31_000, new Redactor({}));
    expect(described.ranSecAgo).toBe(30);
    expect(described.ok).toBe(true);
    expect(described.headerVersion).toMatchObject({ project: 23, build: 41, company: "H23_cc pro max" });
    expect(described.fotaPartition).toEqual({ storage: 0, offset: "0x2B6000", length: "0x114000" });
    expect(described.partitionTable).toHaveLength(DEVICE_TABLE.length);

    const base = sampleConnectedReport();
    const payload = { ...base, diagnostics: { ...base.diagnostics, maxLayout: described } };
    expect(validateReportPayload(JSON.parse(JSON.stringify(payload))).ok).toBe(true);
  });
});
