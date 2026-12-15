/**
 * Flash-layout check for installing an official AirPods Max (AB1561M) build on a unit the
 * vendor's manifest does not list as an upgrade source.
 *
 * Why it exists: FlyCC's H23 manifest upgrades 152.6.23.45 / .47 / .49 to 152.6.23.50 but
 * leaves out 152.6.23.41, the build that cannot pair with iOS 26+. A Max has no recovery
 * path after a failed flash, so before Studio offers .50 to a .41 unit it reads the unit's
 * own layout and compares it with what the package will write.
 *
 * How an official Max package is laid out (all five Max projects H20 / H21 / H22 / H23 /
 * H230, checked on the vendor files from 2023 to 2026):
 *
 *   mover 0  0x001000 bytes -> flash 0x012000   image header (partition records, version block)
 *   mover 1  CM4 image      -> flash 0x013000   firmware (0x11E000 or 0x122000 bytes)
 *   mover 2  0x00A000 bytes -> flash 0x1E0000   NVDM defaults
 *
 * The image header at 0x12000 lists every partition the firmware uses (CM4, ROFS at
 * 0x1EA000, NVDM at 0x1E0000, ...) and carries the version block (`152.6.23.50`,
 * `H23_cc pro max`, `AB1561M`). Every official Max build shares the same records; only the
 * CM4 image size and the version block differ. The bootloader at flash 0 is never written
 * by a FOTA package, so the unit's partition table there must already hold every mover
 * destination.
 *
 * The check reads three things, all read-only:
 *   - flash 0x000000, 4 KB: the partition table (`RACE 0x0403`, the dumper's read)
 *   - flash 0x012000, 4 KB: the live image header
 *   - `RACE 0x1C00`: the FOTA staging partition, the same query the flasher starts with
 *
 * It keeps parsed numbers only. No serials, Bluetooth addresses or raw dumps are stored.
 */

import { dumpFlashRegion } from "./dumper";
import type { FotaMover, FotaPackageInfo } from "./fota";
import {
  RACE_CMD,
  RACE_TYPE_INDICATION,
  type RaceClient,
  buildRaceFrame,
} from "./race";

/** Flash offset of the image header an official Max package rewrites (mover 0). */
export const MAX_IMAGE_HEADER_ADDR = 0x012000;
export const MAX_IMAGE_HEADER_LEN = 0x1000;
/** Flash offset of the Airoha partition table (written by the factory, never by FOTA). */
export const PARTITION_TABLE_ADDR = 0x000000;
export const PARTITION_TABLE_LEN = 0x1000;

/** Partition addresses are stored as bus addresses (0x08…/0x28…); the flash offset is the low 24 bits. */
const FLASH_OFFSET_MASK = 0x00ffffff;
/** AB1561M carries 4 MB of SPI flash. */
const FLASH_SIZE_AB1561M = 0x400000;
const PARTITION_ENTRY_SIZE = 0x30;
const VERSION_BLOCK_OFFSET = 0x800;
const EXT_TABLE_OFFSET = 0xc00;

export function flashOffset(address: number): number {
  return (address & FLASH_OFFSET_MASK) >>> 0;
}

export function hex(n: number): string {
  return `0x${(n >>> 0).toString(16).toUpperCase().padStart(6, "0")}`;
}

export interface AirohaPartitionEntry {
  id: number;
  /** Flash offset (bus address with the high byte masked). */
  offset: number;
  length: number;
}

/** One record of the image header's partition list (`[id][8][address LE32][size LE32]`). */
export interface MaxImageRecord {
  id: number;
  /** Bus address as stored. */
  address: number;
  size: number;
}

export interface MaxVersionBlock {
  major: number;
  minor: number;
  project: number;
  build: number;
  /** Build date as stored (`YYYY-MM-DD`), or null when the bytes are not a date. */
  date: string | null;
  /** FlyCC company tag, e.g. `H23_cc pro max`. */
  company: string;
  /** FlyCC module tag, e.g. `AB1561M`. */
  module: string;
}

export interface MaxImageHeader {
  format: number;
  records: MaxImageRecord[];
  version: MaxVersionBlock | null;
  /** The partition entries kept at header offset 0xC00 (same format as the flash table). */
  extTable: AirohaPartitionEntry[];
}

function u16(b: Uint8Array, o: number): number {
  return b[o] | (b[o + 1] << 8);
}

function u32(b: Uint8Array, o: number): number {
  return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
}

function asciiz(b: Uint8Array, start: number, end: number): string {
  let out = "";
  for (let i = start; i < end && i < b.length; i++) {
    const c = b[i];
    if (c === 0 || c === 0xff) break;
    if (c < 0x20 || c > 0x7e) return "";
    out += String.fromCharCode(c);
  }
  return out;
}

/**
 * Parse an Airoha partition table (48-byte entries: id LE32 at +0, address LE32 at +0x0C,
 * length LE32 at +0x14), as found at flash 0 and at image-header offset 0xC00.
 *
 * Returns null when the bytes do not look like a table, so a caller can refuse instead of
 * guessing: an empty table, an id that is not a small number, a zero length, or a
 * partition that runs past 16 MB.
 */
export function parseAirohaPartitionTable(
  bytes: Uint8Array,
  maxEntries = 32,
): AirohaPartitionEntry[] | null {
  const entries: AirohaPartitionEntry[] = [];
  for (
    let o = 0;
    o + PARTITION_ENTRY_SIZE <= bytes.length && entries.length < maxEntries;
    o += PARTITION_ENTRY_SIZE
  ) {
    const id = u32(bytes, o);
    if (id === 0xffffffff) break;
    if (id > 0xff) return null;
    const offset = flashOffset(u32(bytes, o + 0x0c));
    const length = u32(bytes, o + 0x14);
    if (length === 0 || length > 0x1000000 || offset + length > 0x1000000) return null;
    entries.push({ id, offset, length });
  }
  return entries.length > 0 ? entries : null;
}

/** Parse the 4 KB image header at flash 0x12000 (mover 0 of an official Max package). */
export function parseMaxImageHeader(bytes: Uint8Array): MaxImageHeader | null {
  if (bytes.length < MAX_IMAGE_HEADER_LEN) return null;
  const format = bytes[0];
  const length = u16(bytes, 1);
  if (format !== 0x01 || length < 3 || length > 0x400) return null;
  const records: MaxImageRecord[] = [];
  let p = 3;
  while (p < length) {
    if (p + 2 > length) return null;
    const id = bytes[p];
    const len = bytes[p + 1];
    if (len !== 8 || p + 2 + len > length) return null;
    records.push({ id, address: u32(bytes, p + 2), size: u32(bytes, p + 6) });
    p += 2 + len;
  }
  if (records.length === 0) return null;

  let version: MaxVersionBlock | null = null;
  const v = VERSION_BLOCK_OFFSET;
  if (bytes[v] !== 0xff) {
    const yy = bytes[v + 6];
    const mm = bytes[v + 7];
    const dd = bytes[v + 8];
    const date =
      mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31 && yy < 100
        ? `20${String(yy).padStart(2, "0")}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`
        : null;
    version = {
      major: bytes[v],
      minor: bytes[v + 1],
      project: u16(bytes, v + 2),
      build: u16(bytes, v + 4),
      date,
      company: asciiz(bytes, v + 9, v + 0x1d),
      module: asciiz(bytes, v + 0x1d, v + 0x31),
    };
  }

  const extTable =
    parseAirohaPartitionTable(bytes.subarray(EXT_TABLE_OFFSET, MAX_IMAGE_HEADER_LEN), 8) ?? [];
  return { format, records, version, extTable };
}

export interface FotaStagingPartition {
  storage: number;
  offset: number;
  length: number;
}

/**
 * Parse the AB1561M / AB1562 reply to `0x1C00 [0x01, 0xFF, 0x00]`:
 * `[status, count, recipient, partitionId, storage, address LE32, length LE32]`.
 */
export function parseAb1562FotaPartitionReply(
  payload: Uint8Array,
): (FotaStagingPartition & { recipient: number }) | null {
  if (payload.length < 13 || payload[0] !== 0 || payload[1] < 1) return null;
  return {
    recipient: payload[2],
    storage: payload[4],
    offset: flashOffset(u32(payload, 5)),
    length: u32(payload, 9),
  };
}

/** An official Max build Studio may install outside the vendor's manifest, behind this check. */
export interface OfficialMaxTarget {
  id: string;
  project: string;
  chip: string;
  company: string;
  /** Device versions this override is for. Everything else keeps the vendor's own answer. */
  fromVersions: readonly string[];
  /** Versions the vendor manifest already upgrades; they never see the override. */
  listedSources: readonly string[];
  toVersion: string;
  fileName: string;
  /** Upstream path on the FlyCC server, fetched through Studio's OTA proxy like any official file. */
  upstreamPath: string;
  /** SHA-256 stored in the package header (bytes 0–31), pinned to the vendor's file. */
  headerSha256: string;
  fileSize: number;
  movers: readonly FotaMover[];
  /** Records the unit's image header must carry. `size: null` = the CM4 image, size varies per build. */
  headerRecords: ReadonlyArray<{ id: number; address: number; size: number | null }>;
  extTable: readonly AirohaPartitionEntry[];
}

const H23_50_FOLDER = "H23_cc pro max_AB1561M_V152.6.23.50_fota";
const H23_50_FILE = "H23_cc pro max_AB1561M_V152.6.23.50_FotaPackage.bin";

/**
 * Official H23 152.6.23.50 ("adapted to the new system"). Values read from the vendor's
 * own package on 2026-12-15; the header SHA pins that exact file.
 */
export const H23_OFFICIAL_50: OfficialMaxTarget = {
  id: "h23-152.6.23.50",
  project: "H23",
  chip: "AB1561M",
  company: "H23_cc pro max",
  fromVersions: ["152.6.23.41"],
  listedSources: ["152.6.23.45", "152.6.23.47", "152.6.23.49"],
  toVersion: "152.6.23.50",
  fileName: H23_50_FILE,
  upstreamPath: `/headset_fota_bin/H23/AB1561M/${H23_50_FOLDER}/${H23_50_FILE}`,
  headerSha256: "32fcf502c9d77edebb1bcd67055dfc866eba5988d08d69b20e8080d9eb4c7b75",
  fileSize: 810024,
  movers: [
    { srcOffset: 0x1000, length: 0x1000, dstAddress: 0x012000 },
    { srcOffset: 0x2000, length: 0x11e000, dstAddress: 0x013000 },
    { srcOffset: 0x120000, length: 0xa000, dstAddress: 0x1e0000 },
  ],
  headerRecords: [
    { id: 1, address: 0x00000000, size: 0 },
    { id: 2, address: 0x08013000, size: null },
    { id: 4, address: 0x081ea000, size: 0xb9000 },
    { id: 5, address: 0x2800d000, size: 0x5000 },
    { id: 7, address: 0x281e0000, size: 0xa000 },
    { id: 8, address: 0x281e0000, size: 0xa000 },
  ],
  extTable: [
    { id: 0, offset: 0x2b2000, length: 0x4000 },
    { id: 1, offset: 0x2b6000, length: 0x114000 },
    { id: 2, offset: 0x2a3000, length: 0x2000 },
  ],
};

/** The Studio OTA proxy path for a target, built the way the Worker builds official ones. */
export function officialMaxProxyPath(target: OfficialMaxTarget): string {
  return `/download?vendor=flycc&path=${encodeURIComponent(target.upstreamPath)}`;
}

/** Bare dotted version (`152.6.23.41`) from what the unit reports, or null. */
export function normalizeMaxVersion(version: string | null | undefined): string | null {
  const m = /^\s*V?(\d+\.\d+\.\d+\.\d+)(?:\.CC)?\s*$/i.exec(version ?? "");
  return m ? m[1] : null;
}

export interface OverrideEligibilityInput {
  testerEnabled: boolean;
  isMaxHeadset: boolean;
  /** Project the unit reported (company tag first, then version). */
  project: string | null | undefined;
  /** FlyCC module tag the unit reported, e.g. `AB1561M_…`. */
  module: string | null | undefined;
  firmwareVersion: string | null | undefined;
}

/** True only for a tester session on an H23 AB1561M Max that reports exactly a listed `fromVersion`. */
export function isOfficialMaxOverrideCandidate(
  input: OverrideEligibilityInput,
  target: OfficialMaxTarget = H23_OFFICIAL_50,
): boolean {
  if (!input.testerEnabled || !input.isMaxHeadset) return false;
  if ((input.project ?? "").trim().toUpperCase() !== target.project) return false;
  if (!(input.module ?? "").trim().toUpperCase().startsWith(target.chip)) return false;
  const v = normalizeMaxVersion(input.firmwareVersion);
  return v !== null && target.fromVersions.includes(v);
}

/** URL flag that shows the tester path: `?tester=h23-50`. */
export const OFFICIAL_MAX_TESTER_PARAM = "tester";
export const OFFICIAL_MAX_TESTER_VALUE = "h23-50";

export function isOfficialMaxTesterUrl(search: string): boolean {
  try {
    return (
      new URLSearchParams(search).get(OFFICIAL_MAX_TESTER_PARAM)?.trim().toLowerCase() ===
      OFFICIAL_MAX_TESTER_VALUE
    );
  } catch {
    return false;
  }
}

/** True when a parsed package is exactly the pinned vendor file. */
export function isPinnedOfficialMaxPackage(
  pkg: Pick<FotaPackageInfo, "headerSha256" | "sha256Valid"> | null | undefined,
  target: OfficialMaxTarget = H23_OFFICIAL_50,
): boolean {
  return Boolean(
    pkg && pkg.sha256Valid && pkg.headerSha256.toLowerCase() === target.headerSha256,
  );
}

/**
 * Whether flashing this package onto this unit needs the layout guard: the pinned package
 * on a unit whose version the vendor manifest does not list as a source. Listed versions
 * (.45 / .47 / .49) take the vendor's normal path untouched.
 */
export function requiresMaxLayoutGuard(
  pkg: Pick<FotaPackageInfo, "headerSha256" | "sha256Valid"> | null | undefined,
  deviceVersion: string | null | undefined,
  target: OfficialMaxTarget = H23_OFFICIAL_50,
): boolean {
  if (!isPinnedOfficialMaxPackage(pkg, target)) return false;
  const v = normalizeMaxVersion(deviceVersion);
  return v === null || !target.listedSources.includes(v);
}

/** Check the downloaded bytes are the pinned vendor package before anything else uses them. */
export function verifyPinnedOfficialMaxPackage(
  pkg: FotaPackageInfo,
  target: OfficialMaxTarget = H23_OFFICIAL_50,
): string | null {
  if (!pkg.sha256Valid) return "The package failed its SHA-256 check.";
  if (pkg.headerSha256.toLowerCase() !== target.headerSha256) {
    return `This is not the official ${target.project} ${target.toVersion} package Studio expects.`;
  }
  if (pkg.fileSize !== target.fileSize) return "The package size does not match the official file.";
  const same =
    pkg.movers.length === target.movers.length &&
    pkg.movers.every(
      (m, i) =>
        m.srcOffset === target.movers[i].srcOffset &&
        m.length === target.movers[i].length &&
        flashOffset(m.dstAddress) === target.movers[i].dstAddress,
    );
  return same ? null : "The package's partition list does not match the official file.";
}

export interface MaxLayoutReading {
  partitionTable: AirohaPartitionEntry[] | null;
  header: MaxImageHeader | null;
  fotaPartition: FotaStagingPartition | null;
  /** Read failures, by which read failed. Never contains device identifiers. */
  readErrors: string[];
}

export type MaxLayoutCheckId =
  | "header-identity"
  | "header-records"
  | "header-ext-table"
  | "partition-table"
  | "fota-partition";

export interface MaxLayoutCheck {
  id: MaxLayoutCheckId;
  ok: boolean;
  detail: string;
}

export interface MaxLayoutVerdict {
  ok: boolean;
  checks: MaxLayoutCheck[];
}

function overlaps(a0: number, aLen: number, b0: number, bLen: number): boolean {
  return a0 < b0 + bLen && b0 < a0 + aLen;
}

/**
 * Compare what the unit reported with what the package will write. Every check must pass;
 * anything missing or unrecognised is a failure, never a pass.
 */
export function evaluateMaxLayout(
  reading: MaxLayoutReading,
  deviceVersion: string | null | undefined,
  target: OfficialMaxTarget = H23_OFFICIAL_50,
): MaxLayoutVerdict {
  const checks: MaxLayoutCheck[] = [];
  const header = reading.header;
  const device = normalizeMaxVersion(deviceVersion);

  // 1. The header at 0x12000 is the live image of the expected project, chip and version.
  {
    const v = header?.version ?? null;
    let detail: string;
    let ok = false;
    if (!header) detail = "The image header at 0x012000 could not be read or was not recognised.";
    else if (!v) detail = "The image header has no version block.";
    else {
      const shown = `${v.major}.${v.minor}.${v.project}.${v.build}`;
      const expectedProject = Number(target.project.replace(/^H/i, ""));
      if (v.company !== target.company || !v.module.toUpperCase().startsWith(target.chip)) {
        detail = `Header names ${v.company || "?"} / ${v.module || "?"}, expected ${target.company} / ${target.chip}.`;
      } else if (v.major !== 152 || v.project !== expectedProject) {
        detail = `Header version ${shown} is not an ${target.project} build.`;
      } else if (device === null || shown !== device) {
        detail = `Header version ${shown} does not match the version the headset reports (${device ?? "none"}).`;
      } else if (!target.fromVersions.includes(shown)) {
        detail = `Header version ${shown} is not a version this tester build is for.`;
      } else {
        ok = true;
        detail = `${v.company} · ${v.module} · ${shown}${v.date ? ` (built ${v.date})` : ""}.`;
      }
    }
    checks.push({ id: "header-identity", ok, detail });
  }

  // 2. Every partition record matches: same ids, same addresses, same fixed sizes.
  {
    let ok = false;
    let detail: string;
    if (!header) detail = "No image header to compare.";
    else {
      const problems: string[] = [];
      const seen = new Set(header.records.map((r) => r.id));
      for (const want of target.headerRecords) {
        const got = header.records.find((r) => r.id === want.id);
        if (!got) {
          problems.push(`record ${want.id} missing`);
          continue;
        }
        if (got.address !== want.address) {
          problems.push(`record ${want.id} at ${hex(got.address)}, package uses ${hex(want.address)}`);
        }
        if (want.size !== null && got.size !== want.size) {
          problems.push(`record ${want.id} is ${hex(got.size)} long, package uses ${hex(want.size)}`);
        }
      }
      for (const id of seen) {
        if (!target.headerRecords.some((r) => r.id === id)) problems.push(`extra record ${id}`);
      }
      // The CM4 image this unit runs must fit where the package's CM4 mover writes.
      const cm4 = header.records.find((r) => r.id === 2);
      const cm4Mover = target.movers.find((m) => m.dstAddress === flashOffset(cm4?.address ?? -1));
      if (cm4 && !cm4Mover) problems.push("no package mover writes the CM4 address");
      ok = problems.length === 0;
      detail = ok
        ? `${header.records.length} partition records match (CM4 ${hex(flashOffset(cm4?.address ?? 0))}, ROFS 0x1EA000, NVDM 0x1E0000).`
        : problems.join("; ");
    }
    checks.push({ id: "header-records", ok, detail });
  }

  // 3. The secondary table at header offset 0xC00 matches.
  {
    const got = header?.extTable ?? [];
    const ok =
      Boolean(header) &&
      got.length === target.extTable.length &&
      got.every(
        (e, i) =>
          e.id === target.extTable[i].id &&
          e.offset === target.extTable[i].offset &&
          e.length === target.extTable[i].length,
      );
    checks.push({
      id: "header-ext-table",
      ok,
      detail: ok
        ? `${got.length} entries match.`
        : `Entries differ: ${got.map((e) => `${e.id}@${hex(e.offset)}+${hex(e.length)}`).join(", ") || "none read"}.`,
    });
  }

  // 4. The unit's own partition table (flash 0, never rewritten by FOTA) holds every mover.
  {
    const table = reading.partitionTable;
    let ok = false;
    let detail: string;
    if (!table) detail = "The partition table at 0x000000 could not be read or was not recognised.";
    else {
      const problems: string[] = [];
      for (const m of target.movers) {
        const dst = flashOffset(m.dstAddress);
        const home = table.find((p) => dst >= p.offset && dst + m.length <= p.offset + p.length);
        if (!home) problems.push(`${hex(dst)}+${hex(m.length)} is not inside one partition`);
      }
      if (table.some((p) => p.offset + p.length > FLASH_SIZE_AB1561M)) {
        problems.push("a partition runs past 4 MB");
      }
      ok = problems.length === 0;
      detail = ok
        ? `${table.length} partitions; every package destination fits inside one.`
        : problems.join("; ");
    }
    checks.push({ id: "partition-table", ok, detail });
  }

  // 5. The staging partition holds the package and does not overlap anything it installs.
  {
    const fota = reading.fotaPartition;
    let ok = false;
    let detail: string;
    if (!fota) detail = "The FOTA partition query (0x1C00) did not answer.";
    else {
      const needed = Math.ceil(target.fileSize / 4096) * 4096;
      const clash = target.movers.find((m) =>
        overlaps(fota.offset, fota.length, flashOffset(m.dstAddress), m.length),
      );
      const inTable =
        !reading.partitionTable ||
        reading.partitionTable.some(
          (p) => fota.offset >= p.offset && fota.offset + fota.length <= p.offset + p.length,
        );
      if (fota.length < needed) detail = `Staging area ${hex(fota.length)} is smaller than the package (${hex(needed)}).`;
      else if (clash) detail = `Staging area ${hex(fota.offset)} overlaps the destination ${hex(clash.dstAddress)}.`;
      else if (!inTable) detail = `Staging area ${hex(fota.offset)} is not inside a partition of the table.`;
      else {
        ok = true;
        detail = `Staging ${hex(fota.offset)}+${hex(fota.length)} on storage ${fota.storage}.`;
      }
    }
    checks.push({ id: "fota-partition", ok, detail });
  }

  return { ok: checks.every((c) => c.ok), checks };
}

/** The `0x1C00` query exactly as the single-unit flasher sends it. */
export async function queryAb1562FotaPartition(
  race: RaceClient,
): Promise<FotaStagingPartition | null> {
  const resp = await race.request(
    buildRaceFrame(RACE_CMD.FOTA_PARTITION_INFO, new Uint8Array([0x01, 0xff, 0x00])),
    (f) => f.cmd === RACE_CMD.FOTA_PARTITION_INFO && f.type === RACE_TYPE_INDICATION,
    5000,
  );
  const parsed = parseAb1562FotaPartitionReply(resp.payload);
  return parsed ? { storage: parsed.storage, offset: parsed.offset, length: parsed.length } : null;
}

/**
 * Read the unit's layout. Read-only: flash page reads (`0x0403`) and the partition query
 * (`0x1C00`). Pass `fotaPartition` when the caller has already queried it.
 */
export async function readMaxLayout(
  race: RaceClient,
  options: { signal?: AbortSignal; fotaPartition?: FotaStagingPartition | null } = {},
): Promise<MaxLayoutReading> {
  const readErrors: string[] = [];
  const read = async (addr: number, len: number, label: string) => {
    try {
      return await dumpFlashRegion(race, addr, len, {
        signal: options.signal,
        onProgress: () => {},
      });
    } catch (e) {
      if (options.signal?.aborted) throw e;
      readErrors.push(`${label}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200));
      return null;
    }
  };
  const tableBytes = await read(PARTITION_TABLE_ADDR, PARTITION_TABLE_LEN, "partition table");
  const headerBytes = await read(MAX_IMAGE_HEADER_ADDR, MAX_IMAGE_HEADER_LEN, "image header");
  let fotaPartition = options.fotaPartition ?? null;
  if (options.fotaPartition === undefined) {
    try {
      fotaPartition = await queryAb1562FotaPartition(race);
    } catch (e) {
      if (options.signal?.aborted) throw e;
      readErrors.push(`partition query: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200));
    }
  }
  return {
    partitionTable: tableBytes ? parseAirohaPartitionTable(tableBytes) : null,
    header: headerBytes ? parseMaxImageHeader(headerBytes) : null,
    fotaPartition,
    readErrors,
  };
}

/** What goes into a problem report: parsed layout numbers and check results, nothing else. */
export interface MaxLayoutReportSummary {
  target: string;
  ok: boolean;
  checks: Array<{ id: MaxLayoutCheckId; ok: boolean; detail: string }>;
  partitionTable: Array<{ id: number; offset: string; length: string }> | null;
  headerRecords: Array<{ id: number; address: string; size: string }> | null;
  headerVersion: MaxVersionBlock | null;
  headerExtTable: Array<{ id: number; offset: string; length: string }> | null;
  fotaPartition: { storage: number; offset: string; length: string } | null;
  readErrors: string[];
}

export function summarizeMaxLayout(
  reading: MaxLayoutReading,
  verdict: MaxLayoutVerdict,
  target: OfficialMaxTarget = H23_OFFICIAL_50,
): MaxLayoutReportSummary {
  const entries = (list: AirohaPartitionEntry[] | null | undefined) =>
    list ? list.map((e) => ({ id: e.id, offset: hex(e.offset), length: hex(e.length) })) : null;
  return {
    target: target.id,
    ok: verdict.ok,
    checks: verdict.checks.map((c) => ({ id: c.id, ok: c.ok, detail: c.detail.slice(0, 300) })),
    partitionTable: entries(reading.partitionTable),
    headerRecords: reading.header
      ? reading.header.records.map((r) => ({ id: r.id, address: hex(r.address), size: hex(r.size) }))
      : null,
    headerVersion: reading.header?.version ?? null,
    headerExtTable: reading.header ? entries(reading.header.extTable) : null,
    fotaPartition: reading.fotaPartition
      ? {
          storage: reading.fotaPartition.storage,
          offset: hex(reading.fotaPartition.offset),
          length: hex(reading.fotaPartition.length),
        }
      : null,
    readErrors: reading.readErrors.slice(0, 6),
  };
}
