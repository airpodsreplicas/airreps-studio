/**
 * Bounded in-memory record of what the app just did, kept only so a problem
 * report can include the minutes before something went wrong. Nothing here is
 * persisted or sent anywhere until the user submits a report, and everything
 * is masked by `redact.ts` on the way out.
 *
 * Holds three things:
 *   - a ring of recent protocol frames and app events (connect attempts, toasts);
 *   - a short ring of recent errors;
 *   - every identifier the session has shown us, so an old serial that was
 *     since rewritten is still masked in earlier frames. That includes values
 *     seen inside identity frames (a serial being written, a name read back), so
 *     an error message that quotes one is masked as well.
 */

import { isGenericDeviceName, normalizeAddress, type KnownIdentifiers } from "./redact";

export const SESSION_LOG_CAPACITY = 300;
export const SESSION_ERROR_CAPACITY = 30;
/** Bytes of each frame kept in memory. Reports only ever include the first 64. */
const FRAME_KEEP_BYTES = 512;
const TEXT_KEEP_CHARS = 600;
/** How far back a new frame looks for a byte-identical one to fold into. */
const FOLD_LOOKBACK = 4;
/** A frame kind seen this often in the recent window is bulk traffic and folds too. */
const BURST_WINDOW = 24;
const BURST_THRESHOLD = 10;
/**
 * An NVKEY read reply carries no key id, so it is matched to the requests still
 * waiting. A request that never got its reply stops counting after this long:
 * far beyond any RACE timeout, short enough that one lost reply does not blank
 * the rest of the session.
 */
const NVKEY_PENDING_TTL_MS = 15_000;
const NVKEY_PENDING_MAX = 16;
/** Identifiers picked up from identity frames, per kind. Oldest are dropped first. */
const LEARNED_CAPACITY = 48;

export type PacketProto = "race" | "huilian" | "hr" | "bluetrum";

export interface RawLogEntry {
  ts: number;
  kind: "packet" | "event" | "error";
  proto?: PacketProto;
  dir?: "tx" | "rx";
  cmd?: number;
  /** Full frame length in bytes. */
  len?: number;
  /** Lower-case hex, at most {@link FRAME_KEEP_BYTES} bytes, NOT yet masked. */
  hex?: string;
  /** Byte offset from which the frame carries identity data and must be masked whole. */
  maskFrom?: number;
  /** Extra frames folded into this entry. */
  repeat?: number;
  tag?: string;
  text?: string;
}

export interface RawErrorEntry {
  ts: number;
  source: string;
  message: string;
}

export interface PacketInput {
  ts: number;
  dir: "tx" | "rx";
  cmd: number;
  hex: string;
  proto: PacketProto;
}

const RACE_NVKEY_READ = 0x0a00;
const RACE_NVKEY_WRITE = 0x0a01;
const RACE_RELAY = 0x0d01;
const RACE_PAGE_PROGRAM = 0x0402;
const RACE_PAGE_READ = 0x0403;
const RACE_TYPE_REQUEST = 0x5a;
/**
 * RACE 0x0Cxx is Airoha's Bluetooth module: besides battery and channel queries it
 * holds "get address", link-key and paired-device commands. Only the three
 * commands Studio itself uses are shown; any other reply or request body is masked.
 */
const RACE_BLUETOOTH_SAFE = new Set([0x0c02, 0x0cd4, 0x0cd6]);
/** Bluetooth name, LE name and the name shown to Apple devices. */
const RACE_NAME_NVKEYS = new Set([0xf203, 0xf202, 0x3901]);
/** Case, left and right serial. */
const RACE_SERIAL_NVKEYS = new Set([0xfb01, 0xfb17, 0xfb18]);

/** What an identity field holds, when the protocol tells us. */
type IdentityField = "serial" | "name" | "unknown";

function raceIdentityField(keys: number[]): IdentityField {
  if (keys.some((k) => RACE_SERIAL_NVKEYS.has(k))) return "serial";
  if (keys.some((k) => RACE_NAME_NVKEYS.has(k))) return "name";
  return "unknown";
}

/**
 * NVKEYs whose contents are settings or tuning data. Anything else (serials,
 * names, pairing records, keys the user poked at in the Advanced Lab) is masked.
 */
const SAFE_NVKEYS = new Set([
  0xfb02, // model number
  0xfc06, // firmware version
  0xf204, // AAC codec flag
  0xf233,
  0xf234,
  0xf260,
  0xf27c,
  0xf27d,
  0xf27e,
  0xf27f, // AB1562 PEQ slots
  0xf2b5,
]);

export function isSafeNvkey(key: number): boolean {
  // 0xE000–0xEFFF is the Airoha audio / DSP block (latency, ANC gain, PEQ, chimes).
  return (key & 0xf000) === 0xe000 || SAFE_NVKEYS.has(key);
}

/** Huilian 0xC0 commands that read or write the address, device id, serial or name. */
const HUILIAN_IDENTITY_CMDS = new Set([0xc006, 0xc007, 0xc051, 0xc054, 0xc061, 0xc064]);
const HUILIAN_NAME_CMDS = new Set([0xc054, 0xc064]);
/** Device id and serial, read and write. */
const HUILIAN_SERIAL_CMDS = new Set([0xc007, 0xc051, 0xc061]);

/** HR `KEY=VALUE` lines whose value is a serial, the Bluetooth name or the address tag. */
const HR_IDENTITY_LINE = /^(?:AT\+)?(SN[LR]?|CA|CB)=/i;

function byteAt(hex: string, index: number): number {
  return parseInt(hex.slice(index * 2, index * 2 + 2), 16);
}

function u16le(hex: string, index: number): number {
  return byteAt(hex, index) | (byteAt(hex, index + 1) << 8);
}

function hexToAscii(hex: string): string {
  let out = "";
  for (let i = 0; i + 1 < hex.length; i += 2) {
    const b = parseInt(hex.slice(i, i + 2), 16);
    out += b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : b === 0x0d || b === 0x0a ? "" : ".";
  }
  return out;
}

/** Text carried by an identity field, or null when the bytes are not readable text. */
function identityText(valueHex: string): string | null {
  const pairs = valueHex.match(/[0-9a-f]{2}/g);
  if (!pairs) return null;
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(
      Uint8Array.from(pairs, (p) => parseInt(p, 16)),
    );
  } catch {
    return null;
  }
  // Fixed-size fields are padded with NULs; AT lines end in CR LF.
  while (text.endsWith(String.fromCharCode(0))) text = text.slice(0, -1);
  text = text.trim();
  if (text.length < 3 || text.length > 40) return null;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return null;
  }
  return text;
}

interface PendingNvkeyRead {
  key: number;
  ts: number;
}

export class SessionLog {
  private entries: RawLogEntry[] = [];
  private errorEntries: RawErrorEntry[] = [];
  private addresses = new Set<string>();
  private serials = new Set<string>();
  private names = new Set<string>();
  /** Serials and names seen inside identity frames. Kept apart so they cannot crowd out the above. */
  private learnedSerials = new Set<string>();
  private learnedNames = new Set<string>();
  /** NVKEY read requests still waiting for a reply, oldest first, per RACE channel. */
  private pendingNvkey: Record<"direct" | "relay", PendingNvkeyRead[]> = {
    direct: [],
    relay: [],
  };
  /** Set once replies and requests stopped lining up one to one; cleared when nothing is waiting. */
  private nvkeyOutOfStep: Record<"direct" | "relay", boolean> = { direct: false, relay: false };

  constructor(
    private readonly capacity = SESSION_LOG_CAPACITY,
    private readonly errorCapacity = SESSION_ERROR_CAPACITY,
  ) {}

  private push(entry: RawLogEntry): void {
    this.entries.push(entry);
    if (this.entries.length > this.capacity) {
      this.entries.splice(0, this.entries.length - this.capacity);
    }
  }

  /**
   * Remember the value of an identity field (a serial being written, a name read
   * back) so it is masked wherever else it turns up, such as in the error message
   * of a write that failed. Only readable text is kept. A serial field is taken at
   * its word, whatever it contains (`CUSTOMSERIAL` is a valid serial); in a field
   * of unknown meaning only something with a digit and no spaces counts.
   */
  private learnIdentity(valueHex: string, field: IdentityField): void {
    const text = identityText(valueHex);
    if (!text) return;
    const remember = (set: Set<string>) => {
      set.delete(text);
      set.add(text);
      if (set.size > LEARNED_CAPACITY) set.delete(set.values().next().value as string);
    };
    const serialLike = text.length >= 4 && /^[!-~]+$/.test(text) && /[0-9]/.test(text);
    if (field === "serial" ? text.length >= 4 : serialLike) {
      remember(this.learnedSerials);
    } else if (field === "name" && !isGenericDeviceName(text)) {
      remember(this.learnedNames);
    }
  }

  /**
   * Where identity data starts inside a RACE frame, or undefined when the frame
   * is safe to show. `base` is the offset of the 0x05 head byte.
   */
  private classifyRace(
    hex: string,
    base: number,
    ts: number,
    channel: "direct" | "relay",
  ): number | undefined {
    const total = hex.length / 2;
    if (total < base + 6) return undefined;
    const type = byteAt(hex, base + 1);
    const cmd = u16le(hex, base + 4);
    const payload = base + 6;
    if (cmd === RACE_RELAY && channel === "direct") {
      const innerHead = byteAt(hex, payload + 2);
      if (total >= payload + 8 && (innerHead === 0x05 || innerHead === 0x15)) {
        return this.classifyRace(hex, payload + 2, ts, "relay");
      }
      return undefined;
    }
    // Cover packet sources outside RaceClient as well as relayed frames.
    if ((cmd === RACE_PAGE_READ && type !== RACE_TYPE_REQUEST) ||
        (cmd === RACE_PAGE_PROGRAM && type === RACE_TYPE_REQUEST)) return payload;
    if ((cmd & 0xff00) === 0x0c00 && !RACE_BLUETOOTH_SAFE.has(cmd)) {
      return total > payload ? payload : undefined;
    }
    if (cmd === RACE_NVKEY_WRITE) {
      if (type !== RACE_TYPE_REQUEST || total < payload + 2) return undefined;
      const key = u16le(hex, payload);
      if (isSafeNvkey(key)) return undefined;
      this.learnIdentity(hex.slice((payload + 2) * 2), raceIdentityField([key]));
      return payload + 2;
    }
    if (cmd === RACE_NVKEY_READ) {
      const pending = this.pendingNvkey[channel].filter((p) => ts - p.ts <= NVKEY_PENDING_TTL_MS);
      this.pendingNvkey[channel] = pending;
      if (pending.length === 0) this.nvkeyOutOfStep[channel] = false;
      if (type === RACE_TYPE_REQUEST) {
        if (total >= payload + 2) {
          pending.push({ key: u16le(hex, payload), ts });
          if (pending.length > NVKEY_PENDING_MAX) this.settleNvkeyRead(pending);
        }
        return undefined;
      }
      // The reply does not say which key it answers. It is shown only when every
      // request still waiting is for a safe key: after a timeout, a late reply to a
      // serial read must not pass as the answer to the firmware-version read that
      // followed it. A reply with no request waiting is masked too.
      const waiting = pending.map((p) => p.key);
      const safe = waiting.length > 0 && waiting.every(isSafeNvkey);
      this.settleNvkeyRead(pending);
      if (safe) return undefined;
      if (total <= payload + 2) return undefined;
      // Learn the value only when it certainly belongs to one identity key. While
      // several reads overlap, this may be the reply to a safe one (a firmware
      // version, say), and remembering that as an identifier would blank it
      // everywhere in the report. The frame itself is masked either way.
      if (waiting.length > 1) this.nvkeyOutOfStep[channel] = true;
      if (waiting.length === 1 && !this.nvkeyOutOfStep[channel]) {
        this.learnIdentity(hex.slice((payload + 2) * 2), raceIdentityField(waiting));
      }
      return payload + 2;
    }
    return undefined;
  }

  /**
   * One reply arrived: stop waiting for one request. A safe one goes first, so an
   * identity read that was never answered keeps later replies masked until it expires.
   */
  private settleNvkeyRead(pending: PendingNvkeyRead[]): void {
    const safe = pending.findIndex((p) => isSafeNvkey(p.key));
    pending.splice(safe >= 0 ? safe : 0, 1);
  }

  private classify(input: PacketInput): number | undefined {
    const { hex, proto } = input;
    if (proto === "race") return this.classifyRace(hex, 0, input.ts, "direct");
    if (proto === "huilian") {
      if (!HUILIAN_IDENTITY_CMDS.has(input.cmd) || hex.length / 2 <= 3) return undefined;
      this.learnIdentity(
        hex.slice(6),
        HUILIAN_SERIAL_CMDS.has(input.cmd) ? "serial" : HUILIAN_NAME_CMDS.has(input.cmd) ? "name" : "unknown",
      );
      return 3;
    }
    const line = hexToAscii(hex);
    const m = HR_IDENTITY_LINE.exec(line);
    if (!m) return undefined;
    const field = m[1].toUpperCase();
    if (field === "CB") {
      // `CB=<ic>,<address tag>`: the chip code is useful, the tag is not ours to keep.
      const comma = line.indexOf(",", m[0].length);
      return comma >= 0 ? comma + 1 : undefined;
    }
    this.learnIdentity(hex.slice(m[0].length * 2), field === "CA" ? "name" : "serial");
    return m[0].length;
  }

  /** Record one protocol frame. Called for every TX/RX frame of every chipset. */
  packet(input: PacketInput): void {
    const hexFull = input.hex.toLowerCase();
    const len = Math.floor(hexFull.length / 2);
    const maskFrom = this.classify({ ...input, hex: hexFull });
    const hex = hexFull.slice(0, FRAME_KEEP_BYTES * 2);

    // Fold repeats so bulk traffic (firmware pages, battery polling) cannot push
    // the interesting part of the session out of the ring. A frame folds into an
    // earlier one when it is byte-identical to a very recent frame, or when the
    // same kind of frame already dominates the recent window.
    let sameKind = 0;
    let latestSameKind: RawLogEntry | null = null;
    for (
      let i = this.entries.length - 1, seen = 0;
      i >= 0 && seen < BURST_WINDOW;
      i--, seen++
    ) {
      const prev = this.entries[i];
      if (prev.kind !== "packet") break;
      if (
        prev.proto !== input.proto ||
        prev.dir !== input.dir ||
        prev.cmd !== input.cmd ||
        prev.len !== len ||
        (prev.maskFrom === undefined) !== (maskFrom === undefined)
      ) {
        continue;
      }
      if (seen < FOLD_LOOKBACK && prev.hex === hex) {
        prev.repeat = (prev.repeat ?? 0) + 1;
        prev.ts = input.ts;
        return;
      }
      sameKind += 1 + (prev.repeat ?? 0);
      latestSameKind ??= prev;
    }
    if (latestSameKind && sameKind >= BURST_THRESHOLD) {
      latestSameKind.repeat = (latestSameKind.repeat ?? 0) + 1;
      latestSameKind.ts = input.ts;
      latestSameKind.hex = hex;
      latestSameKind.maskFrom = maskFrom;
      return;
    }
    this.push({
      ts: input.ts,
      kind: "packet",
      proto: input.proto,
      dir: input.dir,
      cmd: input.cmd,
      len,
      hex,
      ...(maskFrom !== undefined ? { maskFrom } : {}),
    });
  }

  /** Record something the app did: a connect attempt, a disconnect, a toast. */
  event(tag: string, text?: string, ts = Date.now()): void {
    this.push({
      ts,
      kind: "event",
      tag,
      ...(text ? { text: text.slice(0, TEXT_KEEP_CHARS) } : {}),
    });
  }

  /** Record a failure. It lands in the timeline and in the short error list. */
  error(source: string, message: string, ts = Date.now()): void {
    const clipped = (message || "Unknown error").slice(0, TEXT_KEEP_CHARS);
    this.push({ ts, kind: "error", tag: source, text: clipped });
    this.errorEntries.push({ ts, source, message: clipped });
    if (this.errorEntries.length > this.errorCapacity) {
      this.errorEntries.splice(0, this.errorEntries.length - this.errorCapacity);
    }
  }

  /** Remember identifiers the session has shown, so they are masked wherever they appear. */
  noteIdentifiers(known: Partial<Record<keyof KnownIdentifiers, Array<string | null | undefined>>>): void {
    const add = (set: Set<string>, values?: Array<string | null | undefined>) => {
      for (const v of values ?? []) {
        const clean = (v ?? "").trim();
        if (clean && set.size < 64) set.add(clean);
      }
    };
    add(this.addresses, known.addresses);
    add(this.serials, known.serials);
    add(this.names, known.names);
  }

  /**
   * The macOS Bridge lists devices with their real address and name. Remember
   * both, so they are masked if a later frame or error message repeats them.
   */
  noteBridgeDevices(
    devices: Array<{ id?: string | null; name?: string | null; address?: string | null }>,
  ): void {
    this.noteIdentifiers({
      addresses: devices.flatMap((d) =>
        [d.address, d.id].filter((v) => v && normalizeAddress(v) !== null),
      ),
      names: devices.map((d) => d.name).filter((n) => !isGenericDeviceName(n)),
    });
  }

  knownIdentifiers(): KnownIdentifiers {
    return {
      addresses: [...this.addresses],
      serials: [...new Set([...this.serials, ...this.learnedSerials])],
      names: [...new Set([...this.names, ...this.learnedNames])],
    };
  }

  snapshot(): RawLogEntry[] {
    return this.entries.map((e) => ({ ...e }));
  }

  errorsSnapshot(): RawErrorEntry[] {
    return this.errorEntries.map((e) => ({ ...e }));
  }

  get size(): number {
    return this.entries.length;
  }

  clear(): void {
    this.entries = [];
    this.errorEntries = [];
    this.pendingNvkey = { direct: [], relay: [] };
    this.nvkeyOutOfStep = { direct: false, relay: false };
  }
}

/** The one log the running app writes to. */
export const reportLog = new SessionLog();

function describeUnknown(value: unknown): string {
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

let globalCaptureInstalled = false;

/** Catch crashes the UI never surfaced (uncaught errors, unhandled rejections). */
export function installGlobalErrorCapture(log: SessionLog = reportLog): void {
  if (globalCaptureInstalled || typeof window === "undefined") return;
  globalCaptureInstalled = true;
  window.addEventListener("error", (e) => {
    const where = e.filename ? ` (${e.filename.split("/").pop()}:${e.lineno})` : "";
    log.error("window.error", `${e.message || describeUnknown(e.error)}${where}`);
  });
  window.addEventListener("unhandledrejection", (e) => {
    log.error("unhandledrejection", describeUnknown(e.reason));
  });
}
