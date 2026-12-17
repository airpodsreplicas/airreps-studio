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
 * CM4 image size and the version block differ.
 *
 * Flash 0 is NOT an Airoha partition table on this chip. A real AB1561M reads (checked on a
 * unit's boot dump, 0x000000-0x013000):
 *
 *   00                       format
 *   3D 00                    length of the list below (61), little endian
 *   01 08 <addr> <size>      bootloader        0x08001000, 0xC000
 *   02 08 <addr> <size>      firmware header   0x08012000, 0x3F  (= the header's own length)
 *   03 0C <12 bytes>         flags
 *   04 04 <addr>             FOTA area         0x082B2000
 *   05 04 .. 06 04 .. 07 04  small values
 *   <crc16 LE>               CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF) over everything above
 *   FF ...                   the rest of the 4 KB page is erased
 *
 * It is the same type/length/value list the image header at 0x12000 uses (there with format 01
 * and the same CRC). The 48-byte "id / address / length" entries the parser first assumed are
 * what the AB1571 family keeps at flash 0; they do not exist here, so the first version of
 * this check could never recognise a real unit. The bootloader and this list are never
 * written by a FOTA package.
 *
 * The check reads three things, all read-only:
 *   - flash 0x000000, 4 KB: the boot configuration (`RACE 0x0403`, the dumper's read)
 *   - flash 0x012000, 4 KB: the live image header
 *   - `RACE 0x1C00`: the FOTA staging partition, the same query the flasher starts with
 *
 * It keeps parsed numbers only. No serials, Bluetooth addresses or raw dumps are stored.
 * The one exception is a bounded, blank-checked head of flash 0 that goes into the report
 * only when the boot configuration is not recognised (see `bootHeadForReport`).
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
/** Flash offset of the boot configuration (written by the factory, never by FOTA). */
export const BOOT_CONFIG_ADDR = 0x000000;
export const BOOT_CONFIG_LEN = 0x1000;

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

/** Entry id bytes `DUMMYEND`: the terminator record of the AB1571-family table. */
const DUMMY_END_ID = 0x4d4d5544;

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
  /** Declared length of the record list (the header's own size, CRC excluded). */
  length: number;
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
 * length LE32 at +0x14), as found at image-header offset 0xC00 on the AB1561M and at flash 0
 * on the AB1571 family. It ends at blank flash or at a `DUMMYEND` record. It is NOT what an
 * AB1561M keeps at flash 0: see `parseMaxBootConfig`.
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
    // Blank flash, or the `DUMMYEND` record real AB1571-family tables end with.
    if (id === 0xffffffff || (id === DUMMY_END_ID && u32(bytes, o + 4) === 0x444e4559)) break;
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
  return { format, length, records, version, extTable };
}

/** CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF, no reflection), the check on both flash-0 and 0x12000 lists. */
export function crc16CcittFalse(bytes: Uint8Array): number {
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i] << 8;
    for (let k = 0; k < 8; k++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}

/** What flash 0 of an AB1561M points at. Offsets are flash offsets; the bus-address high byte is dropped. */
export interface MaxBootConfig {
  /** Declared length of the record list; the 2-byte CRC follows it. */
  length: number;
  bootloader: { offset: number; size: number };
  /** Where the firmware header lives (0x12000) and how long it says it is. */
  imageHeader: { offset: number; size: number };
  /** Start of the FOTA area. */
  fotaOffset: number;
  /** Record ids in the order stored, for the report. */
  recordIds: number[];
}

const BOOT_CONFIG_MAX_LIST = 0x100;

/**
 * Parse the boot configuration at flash 0 of an AB1561M (layout in the file header). Fail
 * closed: anything but a complete, CRC-correct list with the three records the check needs
 * is null. The format was read from one real unit; a different unit that does not match is
 * refused and reported, never guessed at.
 */
export function parseMaxBootConfig(bytes: Uint8Array): MaxBootConfig | null {
  if (bytes.length < 0x40 || bytes[0] !== 0x00) return null;
  const length = u16(bytes, 1);
  if (length < 3 + 2 || length > BOOT_CONFIG_MAX_LIST || length + 2 > bytes.length) return null;
  if (crc16CcittFalse(bytes.subarray(0, length)) !== u16(bytes, length)) return null;

  const found = new Map<number, Uint8Array>();
  const recordIds: number[] = [];
  let p = 3;
  while (p < length) {
    if (p + 2 > length) return null;
    const id = bytes[p];
    const len = bytes[p + 1];
    if (p + 2 + len > length || found.has(id)) return null;
    found.set(id, bytes.subarray(p + 2, p + 2 + len));
    recordIds.push(id);
    p += 2 + len;
  }
  const region = (id: number): { offset: number; size: number } | null => {
    const v = found.get(id);
    if (!v || v.length !== 8) return null;
    const offset = flashOffset(u32(v, 0));
    const size = u32(v, 4);
    return offset + size <= FLASH_SIZE_AB1561M ? { offset, size } : null;
  };
  const bootloader = region(1);
  const imageHeader = region(2);
  const fota = found.get(4);
  if (!bootloader || !imageHeader || !fota || fota.length !== 4) return null;
  const fotaOffset = flashOffset(u32(fota, 0));
  if (fotaOffset >= FLASH_SIZE_AB1561M) return null;
  return { length, bootloader, imageHeader, fotaOffset, recordIds };
}

/**
 * The start of flash 0 as hex, for a report on a unit whose boot configuration was not
 * recognised, so the format can be fixed from the real bytes.
 *
 * What this may contain: on the two real units seen (an AB1561M and an AB1571AM) the first
 * 0x240 bytes of flash 0 hold only partition addresses, sizes and a CRC; the rest of the page
 * is erased, and keys, Bluetooth addresses and serials live in NVDM much further on. This
 * does not rely on that: bytes after the first 0x40 go out only when they are all 0xFF, so
 * an unexpected page that holds data sends at most the first 0x40 bytes. Never called for a
 * recognised unit. The caller still runs the text through the report redactor.
 */
export function bootHeadForReport(bytes: Uint8Array): { hex: string; bytes: number; truncated: boolean } | null {
  if (bytes.length < 0x10) return null;
  const KEEP = 0x100;
  const CORE = 0x40;
  const head = bytes.subarray(0, Math.min(KEEP, bytes.length));
  let blankTail = true;
  for (let i = CORE; i < head.length; i++) {
    if (head[i] !== 0xff) {
      blankTail = false;
      break;
    }
  }
  const out = blankTail ? head : head.subarray(0, CORE);
  return {
    hex: Array.from(out, (b) => b.toString(16).padStart(2, "0")).join(" "),
    bytes: out.length,
    truncated: !blankTail,
  };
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
  /**
   * `official`: the vendor's own file, fetched through the OTA proxy.
   * `ios27-byte`: the vendor's file with one code byte changed (see `H23_IOS27_CANDIDATE`),
   * served from Studio's own `public/firmware` folder.
   */
  variant: "official" | "ios27-byte";
  /** Value of `?tester=` that shows this target. */
  testerValue: string;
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
  upstreamPath?: string;
  /** Studio-hosted file (relative URL with a `?v=` cache key), for a target the vendor does not publish. */
  bundledUrl?: string;
  /** SHA-256 stored in the package header (bytes 0–31), pinned to the vendor's file. */
  headerSha256: string;
  fileSize: number;
  movers: readonly FotaMover[];
  /** Records the unit's image header must carry. `size: null` = the CM4 image, size varies per build. */
  headerRecords: ReadonlyArray<{ id: number; address: number; size: number | null }>;
  extTable: readonly AirohaPartitionEntry[];
}

/** A comparison can be read-only. Only OfficialMaxTarget carries installation metadata. */
type MaxLayoutProfile = Pick<OfficialMaxTarget,
  "id" | "project" | "chip" | "company" | "fromVersions" | "fileSize" |
  "movers" | "headerRecords" | "extTable"
>;

const H23_50_FOLDER = "H23_cc pro max_AB1561M_V152.6.23.50_fota";
const H23_50_FILE = "H23_cc pro max_AB1561M_V152.6.23.50_FotaPackage.bin";

/**
 * Official H23 152.6.23.50 ("adapted to the new system"). Values read from the vendor's
 * own package on 2026-12-15; the header SHA pins that exact file.
 */
export const H23_OFFICIAL_50: OfficialMaxTarget = {
  id: "h23-152.6.23.50",
  variant: "official",
  testerValue: "h23-50",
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

/**
 * H22 .131 has the same three destinations and secondary table as H23 .50.
 * Pin its exact CM4 size and require room for the original vendor package.
 * No URL, package hash or install target. This never goes in MAX_GUARD_TARGETS.
 */
export const H22_LAYOUT_ONLY: MaxLayoutProfile = {
  id: "h22-152.6.22.131-layout",
  project: "H22",
  chip: "AB1561M",
  company: "H22_cc pro max",
  fromVersions: ["152.6.22.131"],
  fileSize: 809761,
  movers: H23_OFFICIAL_50.movers,
  headerRecords: H23_OFFICIAL_50.headerRecords.map((record) =>
    record.id === 2 ? { ...record, size: 0x11d608 } : record,
  ),
  extTable: H23_OFFICIAL_50.extTable,
};

// Older H22 builds were reported with the same project and chip but are not
// .131 upgrade sources in the vendor manifest. Compare the partition boundaries
// only. A matching layout is never permission to install another build.
function h22LayoutProfile(version: string | null): MaxLayoutProfile | null {
  const v = normalizeMaxVersion(version);
  if (v === H22_LAYOUT_ONLY.fromVersions[0]) return H22_LAYOUT_ONLY;
  if (v !== "152.6.22.31" && v !== "152.6.22.33") return null;
  return {
    ...H22_LAYOUT_ONLY,
    id: `h22-${v}-layout`,
    fromVersions: [v],
    headerRecords: H23_OFFICIAL_50.headerRecords, // variable CM4 size
  };
}

export function wantsH22Layout(
  search: string,
  info: { firmwareVersion: string | null; fotaCompany?: string | null; fotaModule?: string | null },
): boolean {
  const values = new URLSearchParams(search).getAll("tester");
  return values.length === 1 && values[0] === "h22-layout" &&
    info.fotaCompany === H22_LAYOUT_ONLY.company && info.fotaModule === H22_LAYOUT_ONLY.chip &&
    h22LayoutProfile(info.firmwareVersion) !== null;
}

/** Bound the entire pre-session check, including writes that never settle.
 * A failed handoff retires the client without waiting for browser I/O to close.
 * Ordinary read failures still produce a report with the failed checks.
 */
export async function inspectH22Layout(race: RaceClient, version: string | null) {
  const controller = new AbortController();
  const { signal } = controller;
  let timer: ReturnType<typeof setTimeout>;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("H22 layout check timed out. Please reconnect.")), 30_000);
  });
  try {
    const profile = h22LayoutProfile(version);
    if (!profile) throw new Error("Unsupported H22 diagnostic version.");
    const reading = await Promise.race([readMaxLayout(race, { signal }), deadline]);
    reading.bootHead = null;
    const verdict = evaluateMaxLayout(reading, version, profile);
    return summarizeMaxLayout(reading, verdict, profile);
  } catch (error) {
    controller.abort();
    void race.close().catch(() => {});
    throw error;
  } finally {
    clearTimeout(timer!);
  }
}

/**
 * H23 152.6.23.50 with one code byte changed, for iOS 27. Not published by the vendor.
 *
 * The vendor's link-negotiation check (RACE opcode 0x7B) compares PDU byte 5 strictly in
 * H23 .50, which is the build that fixed iOS 26 pairing (#36). The vendor's newer H230 .5
 * build differs from H23 .50 in exactly one code byte of that check, `77 9d 31` ->
 * `d7 9d 31` (a compare against itself, which never rejects), and iOS 27 sets a bit there.
 * This file is H23 .50 with that same byte, at payload offset 0x30A63, and nothing else:
 * built by `port_h23.py` in the fwlab, re-packed the way the AB1561M builds in this repo are.
 * The version string stays 152.6.23.50. Untested on hardware.
 */
export const H23_IOS27_CANDIDATE: OfficialMaxTarget = {
  ...H23_OFFICIAL_50,
  id: "h23-152.6.23.50-ios27",
  variant: "ios27-byte",
  testerValue: "h23-50-ios27",
  // A unit already on .50 is the lowest-risk first test: the layout is by definition the one .50 installs.
  fromVersions: ["152.6.23.41", "152.6.23.50"],
  // The vendor does not publish this file, so no version is "listed": the guard always applies.
  listedSources: [],
  fileName: "H23_V152.6.23.50_ios27_tester_fota.bin",
  upstreamPath: undefined,
  bundledUrl: "./firmware/H23_V152.6.23.50_ios27_tester_fota.bin?v=52235baa",
  headerSha256: "52235baa816f14d0df83137d6d2266169d079c6c71d1712eb0d70b99eeb005cd",
  fileSize: 794160,
};

/** Every package the layout guard knows. A package whose header SHA-256 is not here never gets the guard's go-ahead. */
export const MAX_GUARD_TARGETS: readonly OfficialMaxTarget[] = [H23_OFFICIAL_50, H23_IOS27_CANDIDATE];

/** The pinned target a parsed package is, or null. */
export function pinnedMaxTargetFor(
  pkg: Pick<FotaPackageInfo, "headerSha256" | "sha256Valid"> | null | undefined,
): OfficialMaxTarget | null {
  if (!pkg || !pkg.sha256Valid) return null;
  const sha = pkg.headerSha256.toLowerCase();
  return MAX_GUARD_TARGETS.find((t) => t.headerSha256 === sha) ?? null;
}

/** The Studio OTA proxy path for an official target, built the way the Worker builds official ones. */
export function officialMaxProxyPath(target: OfficialMaxTarget): string {
  if (!target.upstreamPath) throw new Error(`${target.id} is not fetched from the vendor.`);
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

// The vendor may append an underscore and a board identifier. A different
// chip with a shared prefix must never qualify for the same layout.
function matchesModule(module: string | null | undefined, chip: string): boolean {
  const name = (module ?? "").trim().toUpperCase();
  return name === chip || (name.startsWith(chip + "_") && name.length > chip.length + 1);
}

/** True only for a tester session on an H23 AB1561M Max that reports exactly a listed `fromVersion`. */
export function isOfficialMaxOverrideCandidate(
  input: OverrideEligibilityInput,
  target: OfficialMaxTarget = H23_OFFICIAL_50,
): boolean {
  if (!input.testerEnabled || !input.isMaxHeadset) return false;
  if ((input.project ?? "").trim().toUpperCase() !== target.project) return false;
  if (!matchesModule(input.module, target.chip)) return false;
  const v = normalizeMaxVersion(input.firmwareVersion);
  return v !== null && target.fromVersions.includes(v);
}

/** URL flags that show a tester path: `?tester=h23-50` and `?tester=h23-50-ios27`. */
export const OFFICIAL_MAX_TESTER_PARAM = "tester";
export const OFFICIAL_MAX_TESTER_VALUE = H23_OFFICIAL_50.testerValue;
export const IOS27_MAX_TESTER_VALUE = H23_IOS27_CANDIDATE.testerValue;

/** The target a `?tester=` flag asks for, or null. Exactly one flag value is read. */
export function maxTesterTargetFromUrl(search: string): OfficialMaxTarget | null {
  try {
    const values = new URLSearchParams(search).getAll(OFFICIAL_MAX_TESTER_PARAM);
    if (values.length !== 1) return null;
    const v = values[0].trim().toLowerCase();
    return MAX_GUARD_TARGETS.find((t) => t.testerValue === v) ?? null;
  } catch {
    return null;
  }
}

/** `?tester=h23-50`: the vendor's official .50 for a .41 unit. */
export function isOfficialMaxTesterUrl(search: string): boolean {
  return maxTesterTargetFromUrl(search)?.id === H23_OFFICIAL_50.id;
}

/** `?tester=h23-50-ios27`: the one-byte iOS 27 candidate. */
export function isIos27MaxTesterUrl(search: string): boolean {
  return maxTesterTargetFromUrl(search)?.id === H23_IOS27_CANDIDATE.id;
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
  target: OfficialMaxTarget | null = pinnedMaxTargetFor(pkg),
): boolean {
  if (!target || !isPinnedOfficialMaxPackage(pkg, target)) return false;
  const v = normalizeMaxVersion(deviceVersion);
  return v === null || !target.listedSources.includes(v);
}

/** Check the downloaded bytes are the pinned package (the vendor's file, or the tester build) before anything else uses them. */
export function verifyPinnedOfficialMaxPackage(
  pkg: FotaPackageInfo,
  target: OfficialMaxTarget = H23_OFFICIAL_50,
): string | null {
  if (!pkg.sha256Valid) return "The package failed its SHA-256 check.";
  if (pkg.headerSha256.toLowerCase() !== target.headerSha256) {
    return target.variant === "official"
      ? `This is not the official ${target.project} ${target.toVersion} package Studio expects.`
      : `This is not the ${target.project} ${target.toVersion} tester build Studio expects.`;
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
  /** Flash 0, parsed. Null when it was unreadable or is not a boot configuration this check knows. */
  bootConfig: MaxBootConfig | null;
  /** Bounded head of flash 0 for the report; set only when `bootConfig` is null and flash 0 was read. */
  bootHead: { hex: string; bytes: number; truncated: boolean } | null;
  header: MaxImageHeader | null;
  fotaPartition: FotaStagingPartition | null;
  /** Read failures, by which read failed. Never contains device identifiers. */
  readErrors: string[];
}

export type MaxLayoutCheckId =
  | "header-identity"
  | "header-records"
  | "header-ext-table"
  | "boot-config"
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
  target: MaxLayoutProfile = H23_OFFICIAL_50,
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
      if (v.company !== target.company || !matchesModule(v.module, target.chip)) {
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
      if (cm4 && cm4Mover && target.project === "H22" && (cm4.size === 0 || cm4.size > cm4Mover.length)) {
        problems.push("CM4 size is outside the H22 image area");
      }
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

  // 4. The unit's own boot configuration (flash 0, never rewritten by FOTA) agrees with the
  //    header, and every package destination sits between the bootloader and the FOTA area,
  //    inside the partition that starts there.
  {
    const bc = reading.bootConfig;
    let ok = false;
    let detail: string;
    if (!bc) detail = "The boot configuration at 0x000000 could not be read or was not recognised.";
    else {
      const problems: string[] = [];
      const bootEnd = bc.bootloader.offset + bc.bootloader.size;
      if (bc.imageHeader.offset !== MAX_IMAGE_HEADER_ADDR) {
        problems.push(`firmware header at ${hex(bc.imageHeader.offset)}, expected ${hex(MAX_IMAGE_HEADER_ADDR)}`);
      }
      if (header && bc.imageHeader.size !== header.length) {
        problems.push(
          `firmware header is ${hex(bc.imageHeader.size)} long in the boot configuration but ${hex(header.length)} in the header`,
        );
      }
      if (!target.extTable.some((e) => e.offset === bc.fotaOffset)) {
        problems.push(`FOTA area at ${hex(bc.fotaOffset)} is not a partition of the package's table`);
      }
      // Start of the next partition above an address, from the live header's records.
      const starts = (header?.records ?? [])
        .map((r) => flashOffset(r.address))
        .filter((a) => a > 0)
        .concat(bc.fotaOffset);
      for (const m of target.movers) {
        const dst = flashOffset(m.dstAddress);
        const end = dst + m.length;
        if (dst < bc.imageHeader.offset || overlaps(dst, m.length, bc.bootloader.offset, bc.bootloader.size)) {
          problems.push(`${hex(dst)} is inside or before the bootloader (${hex(bc.bootloader.offset)}-${hex(bootEnd)})`);
          continue;
        }
        if (end > bc.fotaOffset) problems.push(`${hex(dst)}+${hex(m.length)} runs into the FOTA area`);
        const next = starts.filter((a) => a > dst).sort((a, b) => a - b)[0];
        if (next !== undefined && end > next) {
          problems.push(`${hex(dst)}+${hex(m.length)} runs into the partition at ${hex(next)}`);
        }
      }
      ok = problems.length === 0;
      detail = ok
        ? `Bootloader ${hex(bc.bootloader.offset)}+${hex(bc.bootloader.size)}, firmware header ${hex(bc.imageHeader.offset)}, FOTA area ${hex(bc.fotaOffset)}; every package destination fits in between.`
        : problems.join("; ");
    }
    checks.push({ id: "boot-config", ok, detail });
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
      // The staging area starts at or after the FOTA area the boot configuration names and
      // ends inside the 4 MB flash. (A real .41 unit reports 0x2B2000+0x14D000; the two small
      // partitions of the header's secondary table sit inside that area.)
      const inFotaArea =
        !reading.bootConfig ||
        (fota.offset >= reading.bootConfig.fotaOffset &&
          fota.offset + fota.length <= FLASH_SIZE_AB1561M);
      if (fota.length < needed) detail = `Staging area ${hex(fota.length)} is smaller than the package (${hex(needed)}).`;
      else if (clash) detail = `Staging area ${hex(fota.offset)} overlaps the destination ${hex(clash.dstAddress)}.`;
      else if (!inFotaArea) detail = `Staging area ${hex(fota.offset)} is not inside the FOTA area.`;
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
  const bootBytes = await read(BOOT_CONFIG_ADDR, BOOT_CONFIG_LEN, "boot configuration");
  const headerBytes = await read(MAX_IMAGE_HEADER_ADDR, MAX_IMAGE_HEADER_LEN, "image header");
  options.signal?.throwIfAborted();
  let fotaPartition = options.fotaPartition ?? null;
  if (options.fotaPartition === undefined) {
    try {
      fotaPartition = await queryAb1562FotaPartition(race);
    } catch (e) {
      if (options.signal?.aborted) throw e;
      readErrors.push(`partition query: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200));
    }
  }
  const bootConfig = bootBytes ? parseMaxBootConfig(bootBytes) : null;
  return {
    bootConfig,
    // Only when flash 0 came back but was not recognised: that is the case a report has to explain.
    bootHead: bootBytes && !bootConfig ? bootHeadForReport(bootBytes) : null,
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
  /** Flash 0 as parsed: where the bootloader, the firmware header and the FOTA area are. */
  bootConfig: {
    bootloader: { offset: string; size: string };
    imageHeader: { offset: string; size: string };
    fotaOffset: string;
    recordIds: number[];
  } | null;
  /**
   * First bytes of flash 0 as hex, only when the boot configuration was not recognised
   * (see `bootHeadForReport` for what it may hold). Null for a recognised unit.
   */
  bootHead: { hex: string; bytes: number; truncated: boolean } | null;
  headerRecords: Array<{ id: number; address: string; size: string }> | null;
  headerVersion: MaxVersionBlock | null;
  headerExtTable: Array<{ id: number; offset: string; length: string }> | null;
  fotaPartition: { storage: number; offset: string; length: string } | null;
  readErrors: string[];
}

export function summarizeMaxLayout(
  reading: MaxLayoutReading,
  verdict: MaxLayoutVerdict,
  target: MaxLayoutProfile = H23_OFFICIAL_50,
): MaxLayoutReportSummary {
  const entries = (list: AirohaPartitionEntry[] | null | undefined) =>
    list ? list.map((e) => ({ id: e.id, offset: hex(e.offset), length: hex(e.length) })) : null;
  return {
    target: target.id,
    ok: verdict.ok,
    checks: verdict.checks.map((c) => ({ id: c.id, ok: c.ok, detail: c.detail.slice(0, 300) })),
    bootConfig: reading.bootConfig
      ? {
          bootloader: {
            offset: hex(reading.bootConfig.bootloader.offset),
            size: hex(reading.bootConfig.bootloader.size),
          },
          imageHeader: {
            offset: hex(reading.bootConfig.imageHeader.offset),
            size: hex(reading.bootConfig.imageHeader.size),
          },
          fotaOffset: hex(reading.bootConfig.fotaOffset),
          recordIds: reading.bootConfig.recordIds.slice(0, 16),
        }
      : null,
    bootHead: reading.bootConfig ? null : reading.bootHead,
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
