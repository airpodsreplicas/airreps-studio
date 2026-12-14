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
  entry = { sessionId, result };
  for (const cb of listeners) cb();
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
