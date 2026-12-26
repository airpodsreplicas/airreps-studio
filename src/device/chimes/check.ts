/**
 * Asks the earbuds whether they still have the sounds they play themselves. It only reads:
 * putting them back is the work of the guided page for these earbuds, in `src/s52`.
 *
 * It takes a while, so it goes on when the owner looks at another page, and its answer is kept
 * for the connection.
 */
import { useSyncExternalStore } from "react";
import { readChimeVolume } from "../../lib/dspControls";
import { StudioError } from "../../lib/say";
import {
  checkSounds,
  loadSoundImage,
  soundCheckLines,
  SoundRestoreError,
  type SoundCheck,
} from "../../lib/soundRestore";
import { keepScreenAwake } from "../../lib/wakeLock";
import { reportLog } from "../../report/sessionLog";
import type { Session, YfySession } from "../../session";

type Running =
  | { state: "download" }
  | { state: "reading"; bud: 1 | 2; percent: number };

/** The ID of the report the owner has sent about it. */
interface Sent {
  sentAs?: string;
}

export interface Done extends Sent {
  state: "done";
  result: SoundCheck;
  /** The earbuds say how loud their chimes are. Only asked when both have all of them. */
  hasVolume: boolean;
}

/** It ended by itself. */
export type Ended = Done | ({ state: "failed"; error: unknown } & Sent);

export type ChimeCheck = Running | { state: "stopped" } | Ended;

let current: { sessionId: number; stop: AbortController; check: ChimeCheck } | null = null;
const listeners = new Set<() => void>();

function set(next: typeof current) {
  current = next;
  listeners.forEach((l) => l());
}

export const isRunning = (check: ChimeCheck | null): check is Running =>
  check?.state === "download" || check?.state === "reading";

export const errorKey = (error: unknown) => (error instanceof StudioError ? error.text.key : null);

/** For logs and reports. What the engine says to the owner is about a repair, and this is a check. */
export const errorNote = (error: unknown) =>
  error instanceof SoundRestoreError ? error.reason : String(error);

/** The connection it belonged to is gone. The next one is where the owner looks for the reason. */
export const lostItsLink = (check: ChimeCheck) =>
  check.state === "failed" && errorKey(check.error) === "sounds.err.linkDropped";

/** The check of this connection, or null when nobody asked for one yet. */
export const chimeCheckOf = (session: Session): ChimeCheck | null =>
  current && (current.sessionId === session.id || lostItsLink(current.check)) ? current.check : null;

export function onChimeCheck(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useChimeCheck(session: Session): ChimeCheck | null {
  const get = () => chimeCheckOf(session);
  return useSyncExternalStore(onChimeCheck, get, get);
}

/** Resolves with the answer, or with null when it was stopped or another check took over. */
export async function startChimeCheck(session: YfySession): Promise<Ended | null> {
  if (current?.sessionId === session.id && isRunning(current.check)) return null;
  const stop = new AbortController();
  const { signal } = stop;
  const show = <T extends ChimeCheck>(check: T): T | null => {
    // The earbuds may still answer a last question of a check that is over.
    if (current?.stop !== stop || signal.aborted) return null;
    set({ sessionId: session.id, stop, check });
    return check;
  };
  set({ sessionId: session.id, stop, check: { state: "download" } });
  // A phone that locks its screen meanwhile takes the connection with it.
  const letSleep = keepScreenAwake();
  try {
    const original = await loadSoundImage();
    if (signal.aborted) return null;
    const result = await checkSounds(session.race, original, {
      signal,
      onProgress: ({ bud = 1, percent }) => show({ state: "reading", bud, percent }),
    });
    reportLog.event("sound-check", soundCheckLines(result).join("; "));
    const hasVolume = result.complete && (await readChimeVolume(session.race).then(() => true, () => false));
    return show({ state: "done", result, hasVolume });
  } catch (error) {
    if (!signal.aborted) reportLog.error("sound-check", errorNote(error));
    return show({ state: "failed", error });
  } finally {
    letSleep();
  }
}

/** Keeps the ID of the report about this answer, so that the page does not ask for it again. */
export function noteSent(check: Ended, id: string): void {
  if (current?.check === check) set({ ...current, check: { ...check, sentAs: id } });
}

/** Ends at once for the owner. A question that is on its way to the earbuds is still answered. */
export function stopChimeCheck(): void {
  if (!current || !isRunning(current.check)) return;
  current.stop.abort();
  set({ ...current, check: { state: "stopped" } });
}

/** Before something is written to the earbuds: what was read until then no longer holds. */
export function forgetChimeCheck(): void {
  current?.stop.abort();
  set(null);
}
