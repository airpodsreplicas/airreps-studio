/**
 * Read-only "iPhone identity check" for AirPods Pro 3 V7 TB (project S865).
 *
 * At boot this firmware loads eight identity records as one set. If any one of them
 * is not stored, or the first one (the Apple mode switch) holds 0, the earbuds never
 * send their device-information message to the iPhone: iOS then shows the model and
 * serial number as unknown and may hide features.
 *
 * This module reads those eight records from the connected bud, and from its partner
 * through the relay, and classifies what it finds. It never writes.
 *
 * Privacy: serial numbers and the build number identify a unit. Their bytes are
 * dropped as soon as the length is known, so a result holds, per record, only whether
 * it is stored and how long it is, plus the mode byte and the model number. The reads
 * are also marked private, which keeps their replies out of the packet console. Nothing
 * else can reach the screen, a log or a problem report from here.
 */

import {
  PartnerRelayRejectedError,
  type NvkeyReadOptions,
  type PeerDestination,
} from "./race";

/** FlyCC project the finding is verified for. Other AB157x models are not offered the check. */
export const IPHONE_IDENTITY_PROJECT = "S865";

export type IdentityRecordId =
  | "mode"
  | "serial"
  | "serialLeft"
  | "serialRight"
  | "model"
  | "maker"
  | "build"
  | "extra";

/** The eight records, in the order the firmware loads them. */
export const IDENTITY_RECORDS = [
  { key: 0xfb00, id: "mode" },
  { key: 0xfb01, id: "serial" },
  { key: 0xfb17, id: "serialLeft" },
  { key: 0xfb18, id: "serialRight" },
  { key: 0xfb02, id: "model" },
  { key: 0xfb07, id: "maker" },
  { key: 0xfb19, id: "build" },
  { key: 0xfb24, id: "extra" },
] as const satisfies ReadonlyArray<{ key: number; id: IdentityRecordId }>;

const MODE_KEY = 0xfb00;
const MODEL_KEY = 0xfb02;
/**
 * What a model number looks like (`A3065`). The model record is the one value that is
 * shown and reported, so anything else stored there (a serial put in the wrong record,
 * say) is treated like the other records: present, with a length, and no value.
 */
const MODEL_NUMBER = /^A\d{4}$/;

/**
 * - `present`: the bud answered with stored bytes.
 * - `missing`: the bud answered, and the answer says nothing is stored. This is the finding.
 * - `unreadable`: no usable answer (timeout, dropped link, malformed reply). Not a finding.
 */
export type IdentityRecordState = "present" | "missing" | "unreadable";

export interface IdentityRecordResult {
  key: number;
  id: IdentityRecordId;
  state: IdentityRecordState;
  /** Stored length in bytes: 0 when missing, null when it could not be read. */
  length: number | null;
}

/**
 * - `ok`: all eight stored and the mode switch is on.
 * - `mode-off`: the mode switch is stored as 0, and no record is known to be missing.
 * - `missing`: at least one record is not stored.
 * - `inconclusive`: nothing wrong was found, but not every record could be read.
 */
export type IdentityVerdict = "ok" | "mode-off" | "missing" | "inconclusive";

export interface BudIdentity {
  records: IdentityRecordResult[];
  /** First byte of the mode switch when it is stored: 0 is off, anything else is on. */
  mode: number | null;
  /** Model number when it is stored and looks like one (`A3065`). */
  model: string | null;
  missing: number[];
  unreadable: number[];
  verdict: IdentityVerdict;
}

/**
 * - `checked`: the partner answered at least one read.
 * - `unreachable`: no partner link, the relay was refused, or the partner never answered.
 */
export type PartnerStatus = "checked" | "unreachable";

export interface IphoneIdentityResult {
  checkedAt: number;
  connected: BudIdentity;
  /** Null when the partner could not be reached: the two buds have separate storage. */
  partner: BudIdentity | null;
  partnerStatus: PartnerStatus;
  /** The most serious verdict among the buds that were checked. */
  verdict: IdentityVerdict;
}

/** The three read-only calls the check needs. `RaceClient` satisfies it as is. */
export interface IdentityReader {
  readNvkey(
    key: number,
    timeoutMs?: number,
    opts?: NvkeyReadOptions,
  ): Promise<Uint8Array | null>;
  getPeerDestination(timeoutMs?: number): Promise<PeerDestination | null>;
  readPeerNvkey(
    key: number,
    peer: PeerDestination,
    timeoutMs?: number,
    opts?: NvkeyReadOptions,
  ): Promise<Uint8Array | null>;
}

export interface IdentityCheckOptions {
  /** Per-read timeout for the connected bud. */
  timeoutMs?: number;
  /** Per-read timeout for the partner bud (the relay adds a hop). */
  partnerTimeoutMs?: number;
  /** Pause before asking again for the partner link when the first lookup finds none. */
  peerRetryDelayMs?: number;
  /**
   * Asked before every read. Once it returns true the check sends nothing more and
   * rejects with `IdentityCheckStoppedError`: a firmware update that starts while the
   * check is running must have the link to itself.
   */
  shouldStop?: () => boolean;
  now?: () => number;
}

/** The check was stopped before it finished (see `IdentityCheckOptions.shouldStop`). */
export class IdentityCheckStoppedError extends Error {
  constructor() {
    super("The identity check was stopped before it finished.");
    this.name = "IdentityCheckStoppedError";
  }
}

/** A read that got no usable answer is asked once more before it counts as unreadable. */
const READ_ATTEMPTS = 2;
/** After this many unreadable records in a row the bud is taken to have stopped answering. */
const GIVE_UP_AFTER = 2;

const SEVERITY: Record<IdentityVerdict, number> = {
  ok: 0,
  inconclusive: 1,
  "mode-off": 2,
  missing: 3,
};

function modelText(bytes: Uint8Array): string | null {
  let out = "";
  for (const b of bytes) {
    if (b === 0) break;
    if (b < 0x20 || b > 0x7e) return null;
    out += String.fromCharCode(b);
  }
  out = out.trim();
  return MODEL_NUMBER.test(out) ? out : null;
}

/**
 * All eight are read privately, so the check adds no record contents to the packet
 * console. The two values it does keep (mode and model number) are in its result.
 */
const PRIVATE_READ: NvkeyReadOptions = { privateReply: true };

/** Verdict for one bud from its eight record results and mode byte. */
export function classifyBud(
  records: IdentityRecordResult[],
  mode: number | null,
): IdentityVerdict {
  // One missing record is enough for the firmware to drop the whole set, so this
  // holds even when other records could not be read.
  if (records.some((r) => r.state === "missing")) return "missing";
  // Likewise a mode switch stored as 0 keeps the message from being sent regardless.
  if (mode === 0) return "mode-off";
  if (records.some((r) => r.state === "unreadable")) return "inconclusive";
  return "ok";
}

class RelayRefused extends Error {}

async function readBud(
  read: (key: number) => Promise<Uint8Array | null>,
  shouldStop: () => boolean,
): Promise<{ bud: BudIdentity; answered: boolean; relayRefused: boolean }> {
  const records: IdentityRecordResult[] = [];
  let mode: number | null = null;
  let model: string | null = null;
  let answered = false;
  let relayRefused = false;
  let failedInARow = 0;

  for (const { key, id } of IDENTITY_RECORDS) {
    let state: IdentityRecordState = "unreadable";
    let length: number | null = null;
    if (!relayRefused && failedInARow < GIVE_UP_AFTER) {
      for (let attempt = 0; attempt < READ_ATTEMPTS; attempt++) {
        if (shouldStop()) throw new IdentityCheckStoppedError();
        let bytes: Uint8Array | null;
        try {
          bytes = await read(key);
        } catch (e) {
          if (e instanceof RelayRefused) {
            relayRefused = true;
            break;
          }
          continue; // timed out or the link hiccuped: ask once more
        }
        // A reply that does not parse says nothing about the record either way.
        if (bytes === null) continue;
        answered = true;
        length = bytes.length;
        state = length > 0 ? "present" : "missing";
        if (state === "present" && key === MODE_KEY) mode = bytes[0];
        if (state === "present" && key === MODEL_KEY) model = modelText(bytes);
        // `bytes` goes out of scope here: serials and the build number are not kept.
        break;
      }
    }
    failedInARow = state === "unreadable" ? failedInARow + 1 : 0;
    records.push({ key, id, state, length });
  }

  return {
    bud: {
      records,
      mode,
      model,
      missing: records.filter((r) => r.state === "missing").map((r) => r.key),
      unreadable: records.filter((r) => r.state === "unreadable").map((r) => r.key),
      verdict: classifyBud(records, mode),
    },
    answered,
    relayRefused,
  };
}

/**
 * Read the eight identity records from the connected bud and, when it can be
 * reached, from the partner bud. Read-only. Does not throw for a record or a
 * partner that fails to answer: that is part of the result. Rejects only when
 * `shouldStop` asks it to stop.
 */
export async function runIphoneIdentityCheck(
  reader: IdentityReader,
  options: IdentityCheckOptions = {},
): Promise<IphoneIdentityResult> {
  const timeoutMs = options.timeoutMs ?? 1500;
  const partnerTimeoutMs = options.partnerTimeoutMs ?? 2500;
  const now = options.now ?? Date.now;
  const shouldStop = options.shouldStop ?? (() => false);
  const stopIfAsked = () => {
    if (shouldStop()) throw new IdentityCheckStoppedError();
  };

  const connected = (
    await readBud((key) => reader.readNvkey(key, timeoutMs, PRIVATE_READ), shouldStop)
  ).bud;

  stopIfAsked();
  let peer = await reader.getPeerDestination();
  if (!peer) {
    // The partner link can take a moment to come back after a role swap.
    await new Promise((resolve) => setTimeout(resolve, options.peerRetryDelayMs ?? 250));
    stopIfAsked();
    peer = await reader.getPeerDestination();
  }

  let partner: BudIdentity | null = null;
  if (peer) {
    const dst = peer;
    const read = await readBud(async (key) => {
      try {
        return await reader.readPeerNvkey(key, dst, partnerTimeoutMs, PRIVATE_READ);
      } catch (e) {
        if (e instanceof PartnerRelayRejectedError) throw new RelayRefused();
        throw e;
      }
    }, shouldStop);
    // A partner that never answered was not checked: its records are not "unreadable
    // findings", they are simply unknown.
    if (read.answered) partner = read.bud;
  }

  const verdict =
    partner && SEVERITY[partner.verdict] > SEVERITY[connected.verdict]
      ? partner.verdict
      : connected.verdict;

  return {
    checkedAt: now(),
    connected,
    partner,
    partnerStatus: partner ? "checked" : "unreachable",
    verdict,
  };
}

/** Whether the check applies to a device, by its resolved FlyCC project. */
export function iphoneIdentityCheckApplies(project: string | null | undefined): boolean {
  return project === IPHONE_IDENTITY_PROJECT;
}

/**
 * One line for a problem report's context: verdicts and record ids only, never values.
 * Example: `iPhone identity check: connected missing 0xFB19; partner ok`.
 */
export function summarizeIdentityResult(result: IphoneIdentityResult): string {
  const hex = (keys: number[]) =>
    keys.map((k) => `0x${k.toString(16).toUpperCase().padStart(4, "0")}`).join(", ");
  const bud = (b: BudIdentity) => {
    const parts: string[] = [];
    if (b.missing.length) parts.push(`missing ${hex(b.missing)}`);
    if (b.mode === 0) parts.push("mode off");
    if (b.unreadable.length) parts.push(`could not read ${hex(b.unreadable)}`);
    return parts.length ? parts.join(", ") : "ok";
  };
  return `iPhone identity check: connected ${bud(result.connected)}; partner ${
    result.partner ? bud(result.partner) : "not reached"
  }`;
}
