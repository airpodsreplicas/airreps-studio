import { createHash } from "node:crypto";
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { COMMUNITY_FIRMWARES } from "./models";
import { flashSingle1562Fota, flashSingleFota, parseFotaPackage } from "./fota";
import {
  H22_LAYOUT_ONLY,
  inspectH22Layout,
  wantsH22Layout,
  H23_IOS27_CANDIDATE,
  H23_OFFICIAL_50,
  MAX_IMAGE_HEADER_ADDR,
  type MaxLayoutReading,
  type OfficialMaxTarget,
  bootHeadForReport,
  crc16CcittFalse,
  evaluateMaxLayout,
  isIos27MaxTesterUrl,
  isOfficialMaxOverrideCandidate,
  isOfficialMaxTesterUrl,
  maxTesterTargetFromUrl,
  officialMaxProxyPath,
  parseAb1562FotaPartitionReply,
  parseAirohaPartitionTable,
  parseMaxBootConfig,
  parseMaxImageHeader,
  pinnedMaxTargetFor,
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

/**
 * Flash 0 of a real AB1561M on 152.6.23.50 (first 0x3F bytes; the rest of the page is 0xFF).
 * A boot configuration: partition pointers and a CRC, nothing that belongs to one unit.
 */
const REAL_BOOT_CONFIG_HEX =
  "003d00" + // format 0, list length 61
  "0108" + "00100008" + "00c00000" + // bootloader 0x08001000, 0xC000
  "0208" + "00200108" + "3f000000" + // firmware header 0x08012000, 0x3F long
  "030c" + "0b0000000000000001000000" + // flags
  "0404" + "00202b08" + // FOTA area 0x082B2000
  "0504" + "32000000" +
  "0604" + "01000000" +
  "0704" + "00000000" +
  "bcf1"; // CRC-16/CCITT-FALSE, little endian

function hexBytes(h: string): Uint8Array {
  return Uint8Array.from(h.match(/../g) ?? [], (b) => parseInt(b, 16));
}

/** A 4 KB flash-0 page: the real configuration, or one rebuilt from records with a fresh CRC. */
function bootPage(records?: Array<[number, number[]]>): Uint8Array {
  const page = new Uint8Array(0x1000).fill(0xff);
  if (!records) {
    page.set(hexBytes(REAL_BOOT_CONFIG_HEX));
    return page;
  }
  const body: number[] = [];
  for (const [id, value] of records) body.push(id, value.length, ...value);
  const length = 3 + body.length;
  page[0] = 0;
  page[1] = length & 0xff;
  page[2] = length >> 8;
  page.set(body, 3);
  const crc = crc16CcittFalse(page.subarray(0, length));
  page[length] = crc & 0xff;
  page[length + 1] = crc >> 8;
  return page;
}

const le32 = (n: number) => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff, (n >>> 24) & 0xff];
const REAL_RECORDS: Array<[number, number[]]> = [
  [1, [...le32(0x08001000), ...le32(0xc000)]],
  [2, [...le32(0x08012000), ...le32(0x3f)]],
  [3, [0x0b, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0]],
  [4, le32(0x082b2000)],
  [5, le32(0x32)],
  [6, le32(1)],
  [7, le32(0)],
];

// A real .41 unit answers the staging query with this.
const FOTA = { storage: 0, offset: 0x2b2000, length: 0x14d000 };

function reading(over: Partial<MaxLayoutReading> = {}, header: HeaderSpec = {}): MaxLayoutReading {
  return {
    bootConfig: parseMaxBootConfig(bootPage()),
    bootHead: null,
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

  it("masks bus addresses to flash offsets and stops at DUMMYEND", () => {
    const entries = [
      { id: 0, offset: 0x001000, length: 0x1000 },
      { id: 3, offset: 0x2b6000, length: 0x114000 },
    ];
    const page = partitionEntries(entries);
    expect(parseAirohaPartitionTable(page)?.find((e) => e.id === 3)).toEqual(entries[1]);
    // The AB1571 family ends its table with a record whose first bytes spell DUMMYEND.
    const withEnd = partitionEntries(entries);
    withEnd.set(new TextEncoder().encode("DUMMYEND"), entries.length * 0x30);
    withEnd.fill(0, entries.length * 0x30 + 8, (entries.length + 1) * 0x30);
    expect(parseAirohaPartitionTable(withEnd)).toEqual(entries);
  });

  it("parses the AB1562 partition query reply", () => {
    const p = new Uint8Array([0, 1, 0, 0, 0, 0x00, 0x20, 0x2b, 0x08, 0x00, 0xd0, 0x14, 0x00]);
    expect(parseAb1562FotaPartitionReply(p)).toEqual({ recipient: 0, ...FOTA });
    expect(parseAb1562FotaPartitionReply(new Uint8Array([1, ...p.subarray(1)]))).toBeNull();
    expect(parseAb1562FotaPartitionReply(p.subarray(0, 12))).toBeNull();
  });
});

describe("AB1561M boot configuration at flash 0", () => {
  it("reads the page a real unit returns", () => {
    const bc = parseMaxBootConfig(bootPage());
    expect(bc).toEqual({
      length: 61,
      bootloader: { offset: 0x001000, size: 0xc000 },
      imageHeader: { offset: 0x012000, size: 0x3f },
      fotaOffset: 0x2b2000,
      recordIds: [1, 2, 3, 4, 5, 6, 7],
    });
  });

  it("uses the same CRC as the vendor's image header", () => {
    // The 63-byte record list of the official .50 package's header, and the CRC the vendor stored.
    const officialHeader = hexBytes(
      "013f00" +
        "0108" + "0000000000000000" +
        "0208" + "00300108" + "e8d41100" +
        "0408" + "00a01e08" + "00900b00" +
        "0508" + "00d00028" + "00500000" +
        "0708" + "00001e28" + "00a00000" +
        "0808" + "00001e28" + "00a00000",
    );
    expect(officialHeader).toHaveLength(0x3f);
    expect(crc16CcittFalse(officialHeader)).toBe(0x7137);
    expect(crc16CcittFalse(hexBytes(REAL_BOOT_CONFIG_HEX).subarray(0, 61))).toBe(0xf1bc);
    expect(crc16CcittFalse(new Uint8Array(0))).toBe(0xffff);
  });

  it("matches a rebuilt page record for record", () => {
    expect(parseMaxBootConfig(bootPage(REAL_RECORDS))).toEqual(parseMaxBootConfig(bootPage()));
  });

  it("refuses anything that is not exactly this format", () => {
    const flip = (i: number) => {
      const p = bootPage();
      p[i] ^= 0x01;
      return p;
    };
    expect(parseMaxBootConfig(new Uint8Array(0x1000).fill(0xff))).toBeNull();
    expect(parseMaxBootConfig(new Uint8Array(0x1000))).toBeNull();
    expect(parseMaxBootConfig(bootPage().subarray(0, 0x20))).toBeNull();
    // a changed address, a wrong format byte and a wrong CRC all fail the check sum
    expect(parseMaxBootConfig(flip(5))).toBeNull();
    expect(parseMaxBootConfig(flip(0))).toBeNull();
    expect(parseMaxBootConfig(flip(61))).toBeNull();
    // missing bootloader / header / FOTA records, or one stored twice
    for (const id of [1, 2, 4]) {
      expect(parseMaxBootConfig(bootPage(REAL_RECORDS.filter(([i]) => i !== id)))).toBeNull();
    }
    expect(parseMaxBootConfig(bootPage([...REAL_RECORDS, REAL_RECORDS[3]]))).toBeNull();
    // a record that claims more bytes than the list has
    const long = bootPage(REAL_RECORDS);
    long[4] = 0x40;
    expect(parseMaxBootConfig(long)).toBeNull();
    // addresses past the 4 MB flash
    const far = REAL_RECORDS.map(([id, v]): [number, number[]] => (id === 4 ? [4, le32(0x08500000)] : [id, v]));
    expect(parseMaxBootConfig(bootPage(far))).toBeNull();
    // the 48-byte table the first version of this check expected is not this chip's flash 0
    expect(parseMaxBootConfig(partitionEntries([{ id: 0, offset: 0x1000, length: 0x1000 }]))).toBeNull();
  });
});

describe("what a report may say about an unrecognised flash 0", () => {
  it("sends up to 256 bytes when the rest of the page is blank", () => {
    const page = new Uint8Array(0x1000).fill(0xff);
    page.set(hexBytes(REAL_BOOT_CONFIG_HEX));
    const head = bootHeadForReport(page);
    expect(head).toMatchObject({ bytes: 256, truncated: false });
    expect(head?.hex.split(" ")).toHaveLength(256);
    expect(head?.hex.startsWith("00 3d 00 01 08 00 10 00 08")).toBe(true);
  });

  it("holds back everything past the first 0x40 bytes when anything there is not blank", () => {
    const page = new Uint8Array(0x1000).fill(0xff);
    page.set(hexBytes(REAL_BOOT_CONFIG_HEX));
    page[0x80] = 0x12; // e.g. a stored address or key
    page.set([0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0xf0], 0xa0);
    const head = bootHeadForReport(page);
    expect(head).toMatchObject({ bytes: 0x40, truncated: true });
    expect(head?.hex.split(" ")).toHaveLength(0x40);
    expect(head?.hex).not.toMatch(/aa bb cc dd ee f0/);
    expect(bootHeadForReport(new Uint8Array(4))).toBeNull();
  });
});

describe("evaluateMaxLayout", () => {
  it("passes a 152.6.23.41 unit with the shared Max layout", () => {
    const v = evaluateMaxLayout(reading(), "152.6.23.41");
    expect(v.checks.map((c) => [c.id, c.ok])).toEqual([
      ["header-identity", true],
      ["header-records", true],
      ["header-ext-table", true],
      ["boot-config", true],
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
    expect(failed(reading({}, { module: "AB1561MX" }))).toContain("header-identity");
    // The headset must report the same version the header carries.
    expect(failed(reading(), "152.6.23.47")).toContain("header-identity");
    expect(failed(reading(), null)).toContain("header-identity");
  });

  it("fails when any partition record moved, changed size or is extra", () => {
    const moved = DEFAULT_RECORDS.map((r) => (r.id === 2 ? { ...r, address: 0x08014000 } : r));
    // (a moved CM4 image no longer fits where the package writes it, so flash 0's check says so too)
    expect(failed(reading({}, { records: moved }))).toEqual(["header-records", "boot-config"]);
    const rofs = DEFAULT_RECORDS.map((r) => (r.id === 4 ? { ...r, size: 0x9c000 } : r));
    expect(failed(reading({}, { records: rofs }))).toEqual(["header-records"]);
    const extra = [...DEFAULT_RECORDS, { id: 9, address: 0x08300000, size: 0x1000 }];
    // (a longer header also disagrees with the length flash 0 records for it)
    expect(failed(reading({}, { records: extra }))).toEqual(["header-records", "boot-config"]);
    const missing = DEFAULT_RECORDS.filter((r) => r.id !== 7);
    expect(failed(reading({}, { records: missing }))).toEqual(["header-records", "boot-config"]);
  });

  it("fails when the secondary table differs", () => {
    const ext = [
      { id: 0, offset: 0x2b2000, length: 0x4000 },
      { id: 1, offset: 0x2b6000, length: 0x100000 },
      { id: 2, offset: 0x2a3000, length: 0x2000 },
    ];
    expect(failed(reading({}, { ext }))).toEqual(["header-ext-table"]);
  });

  it("passes the real .50 unit's layout for the .50 candidate and for a .41 unit alike", () => {
    expect(failed(reading({}, { version: [152, 6, 23, 50] }), "152.6.23.50")).toEqual(["header-identity"]);
    const v = evaluateMaxLayout(reading({}, { version: [152, 6, 23, 50] }), "152.6.23.50", H23_IOS27_CANDIDATE);
    expect(v.ok).toBe(true);
    expect(evaluateMaxLayout(reading(), "152.6.23.41", H23_IOS27_CANDIDATE).ok).toBe(true);
    // The candidate is only for these two versions.
    expect(failed(reading({}, { version: [152, 6, 23, 49] }), "152.6.23.49")).toContain("header-identity");
    expect(
      evaluateMaxLayout(reading({}, { version: [152, 6, 23, 49] }), "152.6.23.49", H23_IOS27_CANDIDATE).ok,
    ).toBe(false);
  });

  it("fails when flash 0 is unreadable or unrecognised, never passes", () => {
    expect(failed(reading({ bootConfig: null }))).toEqual(["boot-config"]);
    const r = evaluateMaxLayout(reading({ bootConfig: null }), "152.6.23.41");
    expect(r.ok).toBe(false);
  });

  it("fails when the boot configuration does not fit the header or the package", () => {
    const records = (over: Record<number, number[]>) =>
      REAL_RECORDS.map(([id, v]): [number, number[]] => [id, over[id] ?? v]);
    const bc = (r: Array<[number, number[]]>) => parseMaxBootConfig(bootPage(r));
    // header pointer elsewhere, or a different length than the header declares
    expect(failed(reading({ bootConfig: bc(records({ 2: [...le32(0x08013000), ...le32(0x3f)] })) }))).toEqual([
      "boot-config",
    ]);
    expect(failed(reading({ bootConfig: bc(records({ 2: [...le32(0x08012000), ...le32(0x40)] })) }))).toEqual([
      "boot-config",
    ]);
    // FOTA area that is not one the package's table knows
    expect(failed(reading({ bootConfig: bc(records({ 4: le32(0x082a0000) })) }))).toEqual([
      "boot-config",
    ]);
    // bootloader that reaches into the firmware header
    expect(
      failed(reading({ bootConfig: bc(records({ 1: [...le32(0x08001000), ...le32(0x12000)] })) })),
    ).toEqual(["boot-config"]);
    // FOTA area that starts before an install target ends
    expect(failed(reading({ bootConfig: bc(records({ 4: le32(0x082b2000 - 0x100000) })) }))).toContain(
      "boot-config",
    );
  });

  it("fails when the staging partition is missing, small or overlaps an install target", () => {
    expect(failed(reading({ fotaPartition: null }))).toEqual(["fota-partition"]);
    expect(failed(reading({ fotaPartition: { ...FOTA, length: 0x80000 } }))).toEqual(["fota-partition"]);
    expect(
      failed(reading({ fotaPartition: { storage: 0, offset: 0x1d0000, length: 0x114000 } })),
    ).toContain("fota-partition");
    // starts before the FOTA area, or runs past the 4 MB flash
    expect(failed(reading({ fotaPartition: { storage: 0, offset: 0x2a3000, length: 0xc6000 } }))).toEqual([
      "fota-partition",
    ]);
    expect(failed(reading({ fotaPartition: { storage: 0, offset: 0x2b2000, length: 0x150000 } }))).toEqual([
      "fota-partition",
    ]);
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
    for (const target of [H23_OFFICIAL_50, H23_IOS27_CANDIDATE]) {
      expect(isOfficialMaxOverrideCandidate({ ...base, module: "AB1561MX" }, target)).toBe(false);
      expect(isOfficialMaxOverrideCandidate({ ...base, module: "AB1561M_board" }, target)).toBe(true);
    }
    for (const v of ["152.6.23.45", "152.6.23.49", "152.6.23.50", "152.6.23.4", null]) {
      expect(isOfficialMaxOverrideCandidate({ ...base, firmwareVersion: v })).toBe(false);
    }
  });

  it("is switched on by ?tester=h23-50 only", () => {
    expect(isOfficialMaxTesterUrl("?tester=h23-50")).toBe(true);
    expect(isOfficialMaxTesterUrl("?tab=firmware&tester=H23-50")).toBe(true);
    expect(isOfficialMaxTesterUrl("?tester=1")).toBe(false);
    expect(isOfficialMaxTesterUrl("")).toBe(false);
    // the second flag is a different path, not a prefix match
    expect(isOfficialMaxTesterUrl("?tester=h23-50-ios27")).toBe(false);
    expect(maxTesterTargetFromUrl("?tester=h23-50")?.id).toBe(H23_OFFICIAL_50.id);
  });

  it("is switched on by ?tester=h23-50-ios27 only", () => {
    expect(isIos27MaxTesterUrl("?tester=h23-50-ios27")).toBe(true);
    expect(isIos27MaxTesterUrl("?x=1&tester=H23-50-iOS27")).toBe(true);
    expect(isIos27MaxTesterUrl("?tester=h23-50")).toBe(false);
    expect(isIos27MaxTesterUrl("?tester=h23-50-ios27x")).toBe(false);
    expect(isIos27MaxTesterUrl("")).toBe(false);
    expect(maxTesterTargetFromUrl("?tester=h23-50-ios27")?.id).toBe(H23_IOS27_CANDIDATE.id);
  });

  it("offers the candidate on .41 and .50 units, and the official file on .41 only", () => {
    for (const v of ["152.6.23.41", "152.6.23.50", "V152.6.23.50"]) {
      expect(isOfficialMaxOverrideCandidate({ ...base, firmwareVersion: v }, H23_IOS27_CANDIDATE)).toBe(true);
    }
    for (const v of ["152.6.23.45", "152.6.23.47", "152.6.23.49", "152.6.23.5", null]) {
      expect(isOfficialMaxOverrideCandidate({ ...base, firmwareVersion: v }, H23_IOS27_CANDIDATE)).toBe(false);
    }
    expect(isOfficialMaxOverrideCandidate({ ...base, firmwareVersion: "152.6.23.50" })).toBe(false);
    expect(isOfficialMaxOverrideCandidate({ ...base, testerEnabled: false }, H23_IOS27_CANDIDATE)).toBe(false);
    expect(isOfficialMaxOverrideCandidate({ ...base, project: "H230" }, H23_IOS27_CANDIDATE)).toBe(false);
    expect(isOfficialMaxOverrideCandidate({ ...base, module: "AB1562AE" }, H23_IOS27_CANDIDATE)).toBe(false);
  });

  it("downloads through the OTA proxy like the official update", () => {
    const path = officialMaxProxyPath(H23_OFFICIAL_50);
    expect(path.startsWith("/download?vendor=flycc&path=")).toBe(true);
    const upstream = decodeURIComponent(path.slice(path.indexOf("path=") + 5));
    expect(upstream).toBe(
      "/headset_fota_bin/H23/AB1561M/H23_cc pro max_AB1561M_V152.6.23.50_fota/H23_cc pro max_AB1561M_V152.6.23.50_FotaPackage.bin",
    );
  });

  it("tells the two pinned packages apart, and requires the guard on every version for the candidate", () => {
    const official = { headerSha256: H23_OFFICIAL_50.headerSha256.toUpperCase(), sha256Valid: true };
    const candidate = { headerSha256: H23_IOS27_CANDIDATE.headerSha256, sha256Valid: true };
    expect(pinnedMaxTargetFor(official)?.id).toBe(H23_OFFICIAL_50.id);
    expect(pinnedMaxTargetFor(candidate)?.id).toBe(H23_IOS27_CANDIDATE.id);
    expect(pinnedMaxTargetFor({ ...candidate, sha256Valid: false })).toBeNull();
    expect(pinnedMaxTargetFor({ headerSha256: "00".repeat(32), sha256Valid: true })).toBeNull();
    expect(pinnedMaxTargetFor(null)).toBeNull();
    for (const v of ["152.6.23.41", "152.6.23.45", "152.6.23.49", "152.6.23.50", null]) {
      expect(requiresMaxLayoutGuard(candidate, v)).toBe(true);
    }
    // the official file on a .50 unit has no vendor path either
    expect(requiresMaxLayoutGuard(official, "152.6.23.50")).toBe(true);
    expect(requiresMaxLayoutGuard(official, "152.6.23.49")).toBe(false);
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
        reply = frame(cmd, RACE_TYPE_INDICATION, [0, 1, 0, 0, 0, 0x00, 0x20, 0x2b, 0x08, 0x00, 0xd0, 0x14, 0x00]);
      } else if (cmd === 0x0403) {
        const addr = new DataView(payload.buffer, payload.byteOffset).getUint32(2, true);
        const region = [...flash.keys()].find((base) => addr >= base && addr < base + 0x1000);
        const page = new Uint8Array(256).fill(0xff);
        if (region !== undefined) page.set(flash.get(region)!.subarray(addr - region, addr - region + 256));
        const out = new Uint8Array(8 + 256);
        out.set([0, 0, 0, addr === 0 ? 0xc7 : 0xea]);
        new DataView(out.buffer).setUint32(4, addr, true);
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

describe("H22 read-only diagnostic", () => {
  const search = "?tester=h22-layout";
  const info = {
    firmwareVersion: "152.6.22.131",
    fotaCompany: "H22_cc pro max",
    fotaModule: "AB1561M",
  };
  const header = {
    company: info.fotaCompany,
    version: [152, 6, 22, 131] as [number, number, number, number],
    records: DEFAULT_RECORDS.map((r) => r.id === 2 ? { ...r, size: 0x11d608 } : r),
  };

  it("only runs for the exact board and firmware, with no install target", () => {
    expect(wantsH22Layout(search, info)).toBe(true);
    expect(maxTesterTargetFromUrl(search)).toBeNull();
    for (const url of ["", "?tester=h23-50", "?tester=h22-layoutx"]) {
      expect(wantsH22Layout(url, info)).toBe(false);
    }
    for (const mixed of [search + "&tester=h23-50", "?tester=h23-50&tester=h22-layout"]) {
      expect(wantsH22Layout(mixed, info)).toBe(false);
      expect(maxTesterTargetFromUrl(mixed)).toBeNull();
    }
    for (const delta of [
      { firmwareVersion: "152.6.22.130" }, { firmwareVersion: null },
      { fotaCompany: "H23_cc pro max" }, { fotaModule: "AB1562AE" }, { fotaModule: null },
    ]) expect(wantsH22Layout(search, { ...info, ...delta })).toBe(false);
  });

  it.each([31, 33])("checks H22 build %i without adding an install target", async (build) => {
    const version = `152.6.22.${build}`;
    expect(wantsH22Layout(search, { ...info, firmwareVersion: version })).toBe(true);
    expect(maxTesterTargetFromUrl(search)).toBeNull();
    const check = async (size: number, headerBuild = build) => {
      const { race, sent } = fakeRace(new Map([
        [0, bootPage()], [MAX_IMAGE_HEADER_ADDR, imageHeader({
          company: info.fotaCompany, version: [152, 6, 22, headerBuild],
          records: DEFAULT_RECORDS.map((r) => r.id === 2 ? { ...r, size } : r),
        })],
      ]));
      const summary = await inspectH22Layout(race, version);
      expect(sent).toEqual([...Array(32).fill(RACE_CMD.STORAGE_PAGE_READ), RACE_CMD.FOTA_PARTITION_INFO]);
      return summary;
    };
    expect(await check(0x11d300)).toMatchObject({ ok: true, target: `h22-${version}-layout` });
    expect((await check(0)).ok).toBe(false);
    expect((await check(0x11e001)).ok).toBe(false);
    expect((await check(0x11d608, 131)).ok).toBe(false);
  });

  it("only reads two pages of metadata and the live staging partition, then validates the report", async () => {
    const { race, sent } = fakeRace(new Map([
      [0, bootPage()], [MAX_IMAGE_HEADER_ADDR, imageHeader(header)],
    ]));
    const result = await inspectH22Layout(race, info.firmwareVersion);
    expect(sent).toEqual([...Array(32).fill(RACE_CMD.STORAGE_PAGE_READ), RACE_CMD.FOTA_PARTITION_INFO]);
    expect(result).toMatchObject({ ok: true, bootHead: null, target: H22_LAYOUT_ONLY.id });
    const base = sampleConnectedReport();
    const maxLayout = describeMaxLayout({ checkedAt: 0, summary: result }, 1, new Redactor({}));
    expect(validateReportPayload({ ...base, diagnostics: { ...base.diagnostics, maxLayout } }).ok).toBe(true);
  });

  it("never substitutes a boot dump for the live response or accepts another image size", () => {
    const missing = evaluateMaxLayout(reading({ fotaPartition: null }, header), info.firmwareVersion, H22_LAYOUT_ONLY);
    expect(missing.checks.filter((c) => !c.ok).map((c) => c.id)).toEqual(["fota-partition"]);
    expect(missing.ok).toBe(false);
    const wrong = reading({}, { ...header, records: DEFAULT_RECORDS });
    expect(evaluateMaxLayout(wrong, info.firmwareVersion, H22_LAYOUT_ONLY).ok).toBe(false);
  });

  it("keeps raw bytes out of reports even on an unrecognised boot page", async () => {
    const page = bootPage();
    page[6] ^= 1;
    const { race } = fakeRace(new Map([[0, page], [MAX_IMAGE_HEADER_ADDR, imageHeader(header)]]));
    const result = await inspectH22Layout(race, info.firmwareVersion);
    expect(result).toMatchObject({ ok: false, bootHead: null, bootConfig: null });
  });
});

describe("single-unit flasher with the layout guard", () => {
  const options = (target: OfficialMaxTarget) => ({
    onProgress: () => {},
    expectedDeviceVersion: "152.6.23.41",
    expectedDeviceCompany: "H23_cc pro max",
    fallbackPkgHint: H23_OFFICIAL_50.fileName,
    maxLayoutGuard: target,
    allowNonAB1571: true,
  });

  async function setup(header: HeaderSpec = {}, base: OfficialMaxTarget = H23_OFFICIAL_50) {
    const bytes = await syntheticPackage();
    const pkg = await parseFotaPackage(bytes);
    // The synthetic package stands in for the pinned file: same movers, its own hash.
    const target: OfficialMaxTarget = {
      ...base,
      headerSha256: pkg.headerSha256,
      fileSize: bytes.length,
    };
    const flash = new Map<number, Uint8Array>([
      [0x000000, bootPage()],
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

  it("lets the iOS 27 candidate through on a unit already on .50, and refuses a .49 one", async () => {
    const onFifty = await setup({ version: [152, 6, 23, 50] }, H23_IOS27_CANDIDATE);
    await expect(
      flashSingleFota(onFifty.race, onFifty.bytes, 90, {
        ...options(onFifty.target),
        expectedDeviceVersion: "152.6.23.50",
        singleProtocol: "ab1562",
      }),
    ).rejects.toThrow(/FOTA start rejected/i);
    expect(onFifty.sent[onFifty.sent.length - 1]).toBe(RACE_CMD.FOTA_START);

    const onFortyNine = await setup({ version: [152, 6, 23, 49] }, H23_IOS27_CANDIDATE);
    await expect(
      flashSingle1562Fota(onFortyNine.race, onFortyNine.bytes, 90, {
        ...options(onFortyNine.target),
        expectedDeviceVersion: "152.6.23.49",
      }),
    ).rejects.toThrow(/layout check failed.*Nothing was written/i);
    expect(onFortyNine.sent).not.toContain(RACE_CMD.FOTA_START);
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
    expect(described.fotaPartition).toEqual({ storage: 0, offset: "0x2B2000", length: "0x14D000" });
    expect(described.bootConfig).toEqual({
      bootloader: { offset: "0x001000", size: "0x00C000" },
      imageHeader: { offset: "0x012000", size: "0x00003F" },
      fotaOffset: "0x2B2000",
      recordIds: [1, 2, 3, 4, 5, 6, 7],
    });
    // A recognised unit never sends raw bytes.
    expect(described.bootHead).toBeNull();

    const base = sampleConnectedReport();
    const payload = { ...base, diagnostics: { ...base.diagnostics, maxLayout: described } };
    expect(validateReportPayload(JSON.parse(JSON.stringify(payload))).ok).toBe(true);
  });

  it("adds the first bytes of flash 0 only when the boot configuration was not recognised", () => {
    const page = new Uint8Array(0x1000).fill(0xff);
    page.set([0x00, 0x2a, 0x00, 0x09, 0x04, 0x00, 0x10, 0x00, 0x08]);
    const r = reading({ bootConfig: parseMaxBootConfig(page), bootHead: bootHeadForReport(page) });
    expect(r.bootConfig).toBeNull();
    const summary = summarizeMaxLayout(r, evaluateMaxLayout(r, "152.6.23.41"));
    const described = describeMaxLayout({ checkedAt: 1_000, summary }, 2_000, new Redactor({}));
    expect(described.ok).toBe(false);
    expect(described.checks.find((c) => c.id === "boot-config")?.ok).toBe(false);
    expect(described.bootConfig).toBeNull();
    expect(described.bootHead).toMatchObject({ bytes: 256, truncated: false });
    expect(described.bootHead?.hex.startsWith("00 2a 00 09 04 00 10 00 08 ff")).toBe(true);

    const base = sampleConnectedReport();
    const payload = { ...base, diagnostics: { ...base.diagnostics, maxLayout: described } };
    expect(validateReportPayload(JSON.parse(JSON.stringify(payload))).ok).toBe(true);
  });

  it("a known address in the bytes is masked like everywhere else in a report", () => {
    const page = new Uint8Array(0x1000).fill(0xff);
    page.set([0x00, 0x2a, 0x00, 0x11, 0x22, 0x33, 0x44, 0x55, 0x66]);
    const r = reading({ bootConfig: null, bootHead: bootHeadForReport(page) });
    const summary = summarizeMaxLayout(r, evaluateMaxLayout(r, "152.6.23.41"));
    const redactor = new Redactor({ addresses: ["11:22:33:44:55:66"], serials: [], names: [] });
    const described = describeMaxLayout({ checkedAt: 0, summary }, 0, redactor);
    expect(described.bootHead?.hex).not.toMatch(/11 22 33 44 55 66/);
  });
});

describe("the bundled iOS 27 candidate file", () => {
  const rel = H23_IOS27_CANDIDATE.bundledUrl!.split("?")[0].replace(/^\.\//, "");
  const bytes = () => new Uint8Array(fs.readFileSync(`public/${rel}`));

  it("is the pinned file: size, header SHA-256, regions and movers", async () => {
    const data = bytes();
    expect(data.length).toBe(H23_IOS27_CANDIDATE.fileSize);
    const pkg = await parseFotaPackage(data);
    expect(pkg.sha256Valid).toBe(true);
    expect(pkg.headerSha256).toBe(H23_IOS27_CANDIDATE.headerSha256);
    expect(verifyPinnedOfficialMaxPackage(pkg, H23_IOS27_CANDIDATE)).toBeNull();
    expect(pinnedMaxTargetFor(pkg)?.id).toBe(H23_IOS27_CANDIDATE.id);
    // It is not the vendor's .50, and Studio's other pin refuses it.
    expect(verifyPinnedOfficialMaxPackage(pkg, H23_OFFICIAL_50)).toMatch(/not the official/i);
    expect(H23_IOS27_CANDIDATE.bundledUrl).toBe(`./firmware/${H23_IOS27_CANDIDATE.fileName}?v=${pkg.headerSha256.slice(0, 8)}`);
    // Same layout as the vendor's .50: the movers the layout check compares against.
    expect(H23_IOS27_CANDIDATE.movers).toEqual(H23_OFFICIAL_50.movers);
    // Whole-file hash, for the fwlab record.
    expect(createHash("sha256").update(data).digest("hex")).toBe(
      "77e1fe5aeb55e06a8add947a1b626c4ec0676205caec747ab7421cda422507b8",
    );
  });

  it("is served as a hidden tester file: no catalog entry offers it", () => {
    const hay = JSON.stringify(COMMUNITY_FIRMWARES);
    expect(hay).not.toContain(H23_IOS27_CANDIDATE.fileName);
    expect(hay).not.toContain(H23_IOS27_CANDIDATE.headerSha256);
    expect(hay).not.toContain("ios27_tester");
  });

  it("the guard refuses it on any unit unless the layout check is passed", () => {
    for (const v of ["152.6.23.41", "152.6.23.50", "152.6.23.45"]) {
      expect(
        requiresMaxLayoutGuard({ headerSha256: H23_IOS27_CANDIDATE.headerSha256, sha256Valid: true }, v),
      ).toBe(true);
    }
  });
});
