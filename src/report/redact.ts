/**
 * Identifier masking for problem reports. Everything here runs in the browser,
 * before a report is previewed or sent: Bluetooth addresses, serial numbers and
 * custom device names never leave the page in full.
 *
 * Three layers, applied together:
 *   1. values the app already knows (addresses, serials, names read from the earbuds),
 *      in every form they can take on the wire or in a log line;
 *   2. generic patterns (MAC notations, "serial: …", Apple-style serials, home paths);
 *   3. protocol rules for frames that carry identity data (see `sessionLog.ts`).
 *
 * Only a short tail survives, enough to tell left from right or two units apart.
 *
 * Pure TypeScript with no DOM or Worker APIs: the Worker and the CLI reuse it.
 */

export interface KnownIdentifiers {
  /** Bluetooth addresses in any notation (`AA:BB:CC:DD:EE:FF`, `aabbccddeeff`, …). */
  addresses: string[];
  serials: string[];
  /** Custom (non-factory) Bluetooth names. */
  names: string[];
}

export const REDACTION_VERSION = 1;

const HEX_PAIR = "[0-9A-Fa-f]{2}";
const NOT_ALNUM_BEFORE = "(?<![0-9A-Za-z])";
const NOT_ALNUM_AFTER = "(?![0-9A-Za-z])";

/** `AA:BB:CC:DD:EE:FF`, `AA-BB-…`, `AA_BB_…`, URL-encoded `AA%3ABB%3A…`. */
const MAC_SEPARATED = new RegExp(
  `${NOT_ALNUM_BEFORE}(?:${HEX_PAIR}(?::|-|_|%3[Aa])){5}${HEX_PAIR}${NOT_ALNUM_AFTER}`,
  "g",
);
/** Cisco style `aabb.ccdd.eeff`. */
const MAC_DOTTED = new RegExp(
  `(?<![0-9A-Za-z.])[0-9A-Fa-f]{4}\\.[0-9A-Fa-f]{4}\\.[0-9A-Fa-f]{4}(?![0-9A-Za-z.])`,
  "g",
);
/** Twelve bare hex digits standing alone. */
const MAC_BARE = new RegExp(`${NOT_ALNUM_BEFORE}[0-9A-Fa-f]{12}${NOT_ALNUM_AFTER}`, "g");
/** "address 11 22 33 44 55 66", "mac=112233445566", "BD_ADDR: 11,22,…". */
const MAC_AFTER_KEYWORD = new RegExp(
  `((?:bd[_ ]?addr(?:ess)?|bt[_ ]?addr(?:ess)?|mac(?:[_ ]?addr(?:ess)?)?|bluetooth address|address|addr)[\\s:=#"'(\\[-]{1,6})` +
    `(${HEX_PAIR}(?:[\\s,:._-]?${HEX_PAIR}){5})${NOT_ALNUM_AFTER}`,
  "gi",
);

/** "serial number: X", "S/N X", "SN=X", "SNL=X" … the value needs a digit or to be all caps. */
const SERIAL_AFTER_KEYWORD =
  /((?<![A-Za-z0-9])(?:serial(?:[ _-]?(?:number|no\.?|num))?|s\/n|sn[lr]?)(?![A-Za-z0-9])\s*(?:is|was|to|=|:|#)?\s*["'“‘]?)([A-Za-z0-9][A-Za-z0-9-]{3,29})/gi;
/**
 * `expected "X", got "Y"`: a write that failed its read-back quotes the value it
 * tried to store. Only values with a digit count, so `expected "CONFIG"` stays.
 */
const QUOTED_AFTER_COMPARISON =
  /((?<![A-Za-z])(?:expected|got|wrote|sent|received|read[ -]?back)\s*:?\s*["'“‘])([^"'“”‘’\s]{6,40})(?=["'”’])/gi;
/**
 * `Read-back mismatch: expected "X", got "Y".` is what a failed serial write says.
 * Both values are identity data whatever they contain: five characters, letters
 * only, quotes or brackets of their own. So the detail is not parsed. Everything
 * from `expected` to the end of the line is replaced, before any other rule runs.
 */
const READBACK_MISMATCH = /(read[ -]?back mismatch)\s*:\s*expected\b([^\n]*)/gi;
/** The app's own wording when the earbuds returned nothing: worth keeping. */
const READBACK_GOT_NOTHING = /,\s*got\s+"empty"\.?\s*$/;
/** Stand-alone Apple-style serial: 10–12 upper-case letters and digits, both present. */
const SERIAL_APPLE_STYLE =
  /(?<![A-Za-z0-9_.-])(?=[A-Z0-9]*[0-9])(?=[A-Z0-9]*[A-Z])[A-Z0-9]{10,12}(?![A-Za-z0-9_-])/g;

const HOME_PATH_POSIX = /(\/(?:Users|home)\/)[^/\s"'<>:]+/g;
const HOME_PATH_WINDOWS = /([A-Za-z]:\\(?:Users|Documents and Settings)\\)[^\\\s"'<>:]+/g;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Normalize any MAC notation to twelve upper-case hex digits, or null. */
export function normalizeAddress(input: string): string | null {
  const hex = input.replace(/%3[Aa]/g, "").replace(/[^0-9A-Fa-f]/g, "");
  return hex.length === 12 ? hex.toUpperCase() : null;
}

/** `xx:xx:xx:xx:xx:4F` — only the last octet survives. */
export function maskAddress(input: string): string {
  const hex = normalizeAddress(input);
  if (!hex) return "xx:xx:xx:xx:xx:xx";
  return `xx:xx:xx:xx:xx:${hex.slice(10)}`;
}

/** `[serial ..K7]` — only the last two characters survive. */
export function maskSerial(input: string): string {
  const clean = input.trim();
  if (clean.length <= 4) return "[serial ..]";
  return `[serial ..${clean.slice(-2)}]`;
}

/** A custom Bluetooth name can be someone's real name: keep only its length. */
export function maskName(input: string): string {
  return `[custom name, ${[...input.trim()].length} chars]`;
}

/** Names that say nothing about the owner. Anything else is treated as personal. */
const GENERIC_NAME =
  /^(?:airpods(?: (?:pro|max))?(?: ?(?:[2-4]|\(?(?:2nd|3rd|4th) gen(?:eration)?\)?))?|cc ultimate|airpods replica)$/i;

export function isGenericDeviceName(name: string | null | undefined): boolean {
  if (!name || !name.trim()) return true;
  return GENERIC_NAME.test(name.trim());
}

function looksLikeSerialValue(value: string): boolean {
  return /[0-9]/.test(value) || (value.length >= 6 && value === value.toUpperCase());
}

function hexToBytes(hex: string): number[] {
  const out: number[] = [];
  for (let i = 0; i + 1 < hex.length; i += 2) out.push(parseInt(hex.slice(i, i + 2), 16));
  return out;
}

function findSequence(haystack: number[], needle: number[], from: number): number {
  outer: for (let i = from; i + needle.length <= haystack.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

export class Redactor {
  /** Number of identifiers masked so far (shown to the user and stored with the report). */
  masked = 0;

  private readonly addresses: string[];
  private readonly serials: string[];
  private readonly names: string[];
  private readonly knownText: Array<{ re: RegExp; replace: (match: string) => string }> = [];

  constructor(known: Partial<KnownIdentifiers> = {}) {
    const uniq = (values: Array<string | null | undefined>) =>
      Array.from(
        new Set(values.map((v) => (v ?? "").trim()).filter((v) => v.length > 0)),
      ).sort((a, b) => b.length - a.length);
    this.addresses = uniq((known.addresses ?? []).map((a) => normalizeAddress(a ?? "")));
    // Very short values would shred ordinary words; the keyword rules still cover them.
    this.serials = uniq(known.serials ?? []).filter((s) => s.length >= 4);
    this.names = uniq(known.names ?? []).filter((s) => s.length >= 3);

    for (const hex of this.addresses) {
      const pairs = hex.match(/../g)!;
      for (const order of [pairs, [...pairs].reverse()]) {
        this.knownText.push({
          re: new RegExp(
            `${NOT_ALNUM_BEFORE}${order.join("(?:[\\s,:._-]|%3[Aa])?")}${NOT_ALNUM_AFTER}`,
            "gi",
          ),
          replace: () => maskAddress(hex),
        });
      }
    }
    for (const serial of this.serials) {
      this.knownText.push({
        re: new RegExp(escapeRegExp(serial), "gi"),
        replace: () => maskSerial(serial),
      });
    }
    for (const name of this.names) {
      this.knownText.push({
        re: new RegExp(escapeRegExp(name), "gi"),
        replace: () => maskName(name),
      });
    }
  }

  address(value: string | null | undefined): string | null {
    if (!value || !value.trim()) return null;
    this.masked++;
    return maskAddress(value);
  }

  serial(value: string | null | undefined): string | null {
    if (!value || !value.trim()) return null;
    this.masked++;
    return maskSerial(value);
  }

  name(value: string | null | undefined): string | null {
    if (!value || !value.trim()) return null;
    this.masked++;
    return maskName(value);
  }

  /** Mask identifiers inside free-form text: log lines, error messages, what the user typed. */
  text(input: string): string {
    if (!input) return input;
    const count = () => {
      this.masked++;
    };
    let out = input.replace(READBACK_MISMATCH, (_m, lead: string, detail: string) => {
      const nothing = READBACK_GOT_NOTHING.test(detail);
      count();
      if (!nothing) count();
      return `${lead}: expected "[serial ..]", got ${nothing ? '"empty"' : '"[serial ..]"'}.`;
    });
    for (const { re, replace } of this.knownText) {
      out = out.replace(re, (m) => {
        count();
        return replace(m);
      });
    }
    out = out.replace(MAC_AFTER_KEYWORD, (_m, lead: string, value: string) => {
      count();
      return `${lead}${maskAddress(value)}`;
    });
    out = out.replace(MAC_SEPARATED, (m) => {
      count();
      return maskAddress(m);
    });
    out = out.replace(MAC_DOTTED, (m) => {
      count();
      return maskAddress(m);
    });
    out = out.replace(MAC_BARE, (m) => {
      // Twelve plain digits are far more often a number than an address.
      if (!/[A-Fa-f]/.test(m)) return m;
      count();
      return maskAddress(m);
    });
    out = out.replace(SERIAL_AFTER_KEYWORD, (m, lead: string, value: string) => {
      if (!looksLikeSerialValue(value)) return m;
      count();
      return `${lead}${maskSerial(value)}`;
    });
    out = out.replace(QUOTED_AFTER_COMPARISON, (m, lead: string, value: string) => {
      if (!/[0-9]/.test(value)) return m;
      count();
      return `${lead}${maskSerial(value)}`;
    });
    out = out.replace(SERIAL_APPLE_STYLE, (m) => {
      count();
      return maskSerial(m);
    });
    out = out.replace(HOME_PATH_POSIX, (_m, lead: string) => {
      count();
      return `${lead}[user]`;
    });
    out = out.replace(HOME_PATH_WINDOWS, (_m, lead: string) => {
      count();
      return `${lead}[user]`;
    });
    return out;
  }

  /**
   * Mask identifiers inside a frame given as lower-case hex. Masked bytes become
   * `xx`, so the string keeps its length and maintainers still see the framing.
   */
  hex(input: string): string {
    if (!input || input.length < 2 || /[^0-9a-fA-F]/.test(input)) return input;
    const bytes = hexToBytes(input);
    const mask = new Array<boolean>(bytes.length).fill(false);
    const markRun = (start: number, length: number, keepTail: number) => {
      let touched = false;
      for (let i = start; i < start + length - keepTail && i < mask.length; i++) {
        if (!mask[i]) touched = true;
        mask[i] = true;
      }
      if (touched) this.masked++;
    };

    // Known addresses as raw bytes, both byte orders.
    for (const hex of this.addresses) {
      const forward = hexToBytes(hex);
      const reversed = [...forward].reverse();
      for (let at = findSequence(bytes, forward, 0); at >= 0; at = findSequence(bytes, forward, at + 1)) {
        markRun(at, 5, 0);
      }
      for (let at = findSequence(bytes, reversed, 0); at >= 0; at = findSequence(bytes, reversed, at + 1)) {
        markRun(at + 1, 5, 0);
      }
    }

    // Known serials and names as ASCII / UTF-8 bytes.
    const encoder = new TextEncoder();
    for (const value of this.serials) {
      const needle = Array.from(encoder.encode(value));
      for (let at = findSequence(bytes, needle, 0); at >= 0; at = findSequence(bytes, needle, at + 1)) {
        markRun(at, needle.length, 2);
      }
    }
    for (const value of this.names) {
      const needle = Array.from(encoder.encode(value));
      for (let at = findSequence(bytes, needle, 0); at >= 0; at = findSequence(bytes, needle, at + 1)) {
        markRun(at, needle.length, 0);
      }
    }

    // Identifiers spelled out as text inside the frame (AT replies, name strings, …).
    const ascii = bytes
      .map((b) => (b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : "\u0000"))
      .join("");
    if (/[\x20-\x7e]{6}/.test(ascii)) {
      const scan = (re: RegExp, group: number, keepTail: number, accept?: (v: string) => boolean) => {
        re.lastIndex = 0;
        for (let m = re.exec(ascii); m; m = re.exec(ascii)) {
          const value = m[group];
          if (!value) continue;
          if (accept && !accept(value)) continue;
          const start = m.index + m[0].length - value.length;
          markRun(start, value.length, keepTail);
        }
      };
      scan(MAC_AFTER_KEYWORD, 2, 2);
      scan(MAC_SEPARATED, 0, 2);
      scan(MAC_DOTTED, 0, 2);
      scan(MAC_BARE, 0, 2, (v) => /[A-Fa-f]/.test(v));
      scan(SERIAL_AFTER_KEYWORD, 2, 2, looksLikeSerialValue);
      scan(SERIAL_APPLE_STYLE, 0, 2);
    }

    if (!mask.includes(true)) return input;
    let out = "";
    for (let i = 0; i < bytes.length; i++) {
      out += mask[i] ? "xx" : input.slice(i * 2, i * 2 + 2);
    }
    return out + input.slice(bytes.length * 2);
  }
}
