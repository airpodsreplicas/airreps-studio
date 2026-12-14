/**
 * The last iPhone identity check of the current connection, kept outside React
 * state so it survives a tab switch and so "Report a problem" can attach it.
 *
 * It holds flags and lengths only (see `lib/iphoneIdentity.ts`), lives in memory,
 * and belongs to one session: a result is never shown for, or reported with, a
 * different connection.
 */

import { useSyncExternalStore } from "react";
import type { IphoneIdentityResult } from "./lib/iphoneIdentity";

let entry: { sessionId: number; result: IphoneIdentityResult } | null = null;
const listeners = new Set<() => void>();

export function rememberIdentityCheck(sessionId: number, result: IphoneIdentityResult): void {
  // Session ids only grow. A check that outlived its connection must not replace the
  // result of the connection that came after it.
  if (entry !== null && sessionId < entry.sessionId) return;
  entry = { sessionId, result };
  for (const cb of listeners) cb();
}

let running = 0;

/**
 * Mark a check as reading from the earbuds. Returns the function that marks it finished
 * (safe to call more than once). Counted, not flagged, so one check finishing cannot
 * hide another that is still running on a newer connection.
 */
export function identityCheckStarted(): () => void {
  running += 1;
  let done = false;
  return () => {
    if (done) return;
    done = true;
    running -= 1;
  };
}

/** True while any identity check is still sending reads. Read at call time, not per render. */
export function identityCheckRunning(): boolean {
  return running > 0;
}

/** The result of a check run in this session, or null when none was. */
export function identityCheckFor(
  sessionId: number | null | undefined,
): IphoneIdentityResult | null {
  return entry !== null && entry.sessionId === sessionId ? entry.result : null;
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useIdentityCheck(sessionId: number): IphoneIdentityResult | null {
  const get = () => identityCheckFor(sessionId);
  // The app is client-only: the same snapshot serves a static render (as in tests).
  return useSyncExternalStore(subscribe, get, get);
}
