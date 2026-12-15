/**
 * Resumable flash dumps.
 *
 * Some earbuds switch themselves off about a minute after leaving the case, so a long
 * read-only dump can be cut off by a disconnect. The bytes read so far are kept in memory
 * (for this page session only, never stored) and a later dump of the same region on the
 * same unit continues from the last completed chunk.
 *
 * A partial dump is only continued when everything matches:
 *   - the device identity (a per-unit id, so two units are never stitched together);
 *   - the dump mode, start address and total length;
 *   - the layout fingerprint (for example a hash of the live partition table);
 *   - the last completed chunk, which is read again and compared byte for byte.
 * Otherwise the partial data is discarded and the dump starts over.
 */

export type PartialDumpDiscardReason = "identity" | "layout" | "verify" | "no-identity";

export interface PartialDump {
  deviceId: string;
  mode: string;
  startAddr: number;
  total: number;
  fingerprint: string;
  bytes: Uint8Array;
  /** Bytes completed from the start of the region. */
  done: number;
}

/** One slot per dump family: a newer dump (or another unit) replaces the old partial. */
export class PartialDumpStore {
  private slots = new Map<string, PartialDump>();

  get(family: string): PartialDump | null {
    return this.slots.get(family) ?? null;
  }

  set(family: string, dump: PartialDump): void {
    this.slots.set(family, dump);
  }

  clear(family: string): void {
    this.slots.delete(family);
  }

  /** The partial dump for this unit, if any, for showing "Resume". */
  forDevice(family: string, deviceId: string | null): PartialDump | null {
    const dump = this.get(family);
    return dump && deviceId && dump.deviceId === deviceId && dump.done > 0 ? dump : null;
  }
}

/** Partial dumps kept for the current page session. */
export const partialDumps = new PartialDumpStore();

export interface ResumableReadParams {
  store: PartialDumpStore;
  family: string;
  /** A per-unit id. `null` means the unit cannot be told apart, so nothing is resumed. */
  deviceId: string | null;
  mode: string;
  startAddr: number;
  total: number;
  fingerprint: string;
  /** `false` discards any partial dump and starts over. */
  resume: boolean;
  /** Length of the chunk read again to check the join. */
  verifyLength: number;
  /**
   * Read `length` bytes at `addr` into `into` starting at `offset`. Call `advanced(n)` after
   * each completed chunk with the number of bytes completed so far in this call. Throw on
   * failure; bytes reported through `advanced` are kept.
   */
  readInto: (
    addr: number,
    length: number,
    into: Uint8Array,
    offset: number,
    advanced: (bytesDone: number) => void,
  ) => Promise<void>;
  onResume?: (event: ResumeEvent) => void;
}

export type ResumeEvent =
  | { kind: "resumed"; atBytes: number; total: number; percent: number }
  | { kind: "discarded"; reason: PartialDumpDiscardReason; atBytes: number; total: number };

export interface ResumableReadResult {
  bytes: Uint8Array;
  /** Where this read continued from, or `null` when it read everything itself. */
  resumedAtBytes: number | null;
  discarded: PartialDumpDiscardReason | null;
}

export async function resumableRead(p: ResumableReadParams): Promise<ResumableReadResult> {
  const { store, family } = p;
  let discarded: PartialDumpDiscardReason | null = null;
  const discard = (reason: PartialDumpDiscardReason, existing: PartialDump) => {
    store.clear(family);
    discarded = reason;
    p.onResume?.({ kind: "discarded", reason, atBytes: existing.done, total: existing.total });
  };

  let existing = store.get(family);
  if (existing && existing.mode !== p.mode) existing = null; // another mode: leave it alone
  if (existing && !p.resume) {
    store.clear(family);
    existing = null;
  }
  if (existing && p.deviceId === null) {
    discard("no-identity", existing);
    existing = null;
  } else if (existing && existing.deviceId !== p.deviceId) {
    discard("identity", existing);
    existing = null;
  } else if (
    existing &&
    (existing.startAddr !== p.startAddr ||
      existing.total !== p.total ||
      existing.fingerprint !== p.fingerprint ||
      existing.bytes.length !== p.total)
  ) {
    discard("layout", existing);
    existing = null;
  }

  if (existing && existing.done > 0) {
    // Read the last completed chunk again: a unit whose flash changed, or a chunk that was
    // stored wrongly before the break, must not be continued.
    const len = Math.min(p.verifyLength, existing.done);
    const from = existing.done - len;
    const again = new Uint8Array(len);
    await p.readInto(p.startAddr + from, len, again, 0, () => {});
    const before = existing.bytes.subarray(from, existing.done);
    let same = again.length === before.length;
    for (let i = 0; same && i < again.length; i++) same = again[i] === before[i];
    if (!same) {
      discard("verify", existing);
      existing = null;
    }
  }

  const state: PartialDump = existing ?? {
    deviceId: p.deviceId ?? "",
    mode: p.mode,
    startAddr: p.startAddr,
    total: p.total,
    fingerprint: p.fingerprint,
    bytes: new Uint8Array(p.total),
    done: 0,
  };
  const resumedAtBytes = existing && existing.done > 0 ? existing.done : null;
  if (resumedAtBytes !== null) {
    p.onResume?.({
      kind: "resumed",
      atBytes: resumedAtBytes,
      total: p.total,
      percent: Math.floor((resumedAtBytes / p.total) * 100),
    });
  }
  if (p.deviceId !== null) store.set(family, state);
  else store.clear(family);

  const from = state.done;
  if (from < p.total) {
    await p.readInto(p.startAddr + from, p.total - from, state.bytes, from, (n) => {
      state.done = from + n;
    });
  }
  state.done = p.total;
  store.clear(family);
  return { bytes: state.bytes, resumedAtBytes, discarded };
}
