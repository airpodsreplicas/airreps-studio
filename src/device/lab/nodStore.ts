/**
 * The head gestures test: what the owner set, and what the earbuds said last. Only for the build in
 * `lib/nodCorrection.ts`. The earbuds forget their values in the case, so Studio keeps them in this
 * browser for each pair and sends them again after connecting.
 */
import { useSyncExternalStore } from "react";
import { oneAtATime } from "../../controls/deviceValue";
import { stableDeviceKey } from "../../lib/deviceKey";
import {
  NOD_ASK,
  NOD_MAX,
  NOD_OFF,
  NOD_STEP,
  isNodOff,
  nodCommands,
  nodDifference,
  type NodReport,
  type NodSetting,
} from "../../lib/nodCorrection";
import { reportLog } from "../../report/sessionLog";
import type { YfySession } from "../../session";
import { readStore, writeStore } from "../../util";

const KEY = "airreps.nodTest";
const KEEP = 12;

interface Note extends NodSetting {
  at: number;
}

export interface NodState {
  sessionId: number;
  wanted: NodSetting;
  /** Null until the earbuds have answered on this connection. */
  report: NodReport | null;
  /** The earbuds were asked, so `report.changed` counts since the values were set. */
  counted: boolean;
}

let state: NodState | null = null;
const listeners = new Set<() => void>();
const inTurn = oneAtATime();

const isAngle = (v: unknown): v is number =>
  typeof v === "number" && Math.abs(v) <= NOD_MAX && Number.isInteger(v / NOD_STEP);

function notes(): Record<string, Note> {
  try {
    const all = JSON.parse(readStore(KEY) || "{}") as Record<string, Partial<Note>>;
    return Object.fromEntries(
      Object.entries(all).filter(
        ([, n]) => typeof n?.upright === "boolean" && isAngle(n.left) && isAngle(n.right) && typeof n.at === "number",
      ),
    ) as Record<string, Note>;
  } catch {
    return {};
  }
}

/** Without a stable key the values last as long as the connection. */
export const isKept = (session: YfySession): boolean => stableDeviceKey(session) !== null;

function keep(session: YfySession, { upright, left, right }: NodSetting): void {
  const key = stableDeviceKey(session);
  if (!key) return;
  const { [key]: _old, ...others } = notes();
  const all = isNodOff({ upright, left, right }) ? others : { ...others, [key]: { upright, left, right, at: Date.now() } };
  const newest = Object.entries(all).sort((a, b) => b[1].at - a[1].at).slice(0, KEEP);
  writeStore(KEY, JSON.stringify(Object.fromEntries(newest)));
}

function stateOf(session: YfySession, now: NodState | null = state): NodState {
  if (now?.sessionId === session.id) return now;
  const { upright, left, right } = notes()[stableDeviceKey(session) ?? ""] ?? NOD_OFF;
  return { sessionId: session.id, wanted: { upright, left, right }, report: null, counted: false };
}

function update(session: YfySession, change: Partial<NodState>): void {
  // Session ids only grow: an answer for an earlier connection says nothing about this one.
  if (state && session.id < state.sessionId) return;
  state = { ...stateOf(session), ...change };
  // In words too: after a dozen quick commands the log folds their packets into one.
  if (change.report) reportLog.event("nod.report", inWords(change.report));
  listeners.forEach((l) => l());
}

const inWords = ({ side, upright, settled, right, left, changed }: NodReport): string =>
  `${side} earbud answers: upright ${upright ? (settled ? "on" : "on, not settled") : "off"}, right ${right}, left ${left}, ${changed} changed`;

/** Sends `change`, then whatever else the answer shows to be missing: a fresh earbud has nothing. */
async function bring(
  session: YfySession,
  wanted: NodSetting,
  change: Partial<NodSetting>,
  isLocked = () => false,
): Promise<void> {
  let report: NodReport | null = null;
  const send = async (part: Partial<NodSetting>) => {
    for (const code of nodCommands(part)) {
      if (isLocked()) throw new Error("An update is being installed.");
      report = await session.yfy.nodCommand(code);
    }
  };
  try {
    await send(change);
    await send(nodDifference(wanted, report ?? wanted));
    update(session, { wanted, report, counted: false });
  } catch (e) {
    // What they took before that is on them all the same.
    if (report) update(session, { report, counted: false });
    throw e;
  }
}

/** Changes a part and keeps it, once the earbuds have answered. */
export const setNod = (session: YfySession, change: Partial<NodSetting>): Promise<void> =>
  inTurn(async () => {
    const wanted = { ...stateOf(session).wanted, ...change };
    await bring(session, wanted, change);
    keep(session, wanted);
  });

/** Everything again, for an earbud that was in the case. */
export const sendNodAgain = (session: YfySession, isLocked?: () => boolean): Promise<void> =>
  inTurn(() => {
    const { wanted } = stateOf(session);
    return bring(session, wanted, wanted, isLocked);
  });

export const turnNodOff = (session: YfySession): Promise<void> => setNod(session, NOD_OFF);

export const askNod = (session: YfySession): Promise<void> =>
  inTurn(async () => update(session, { report: await session.yfy.nodCommand(NOD_ASK), counted: true }));

/** The first time the page is open: what the earbuds have. */
export const meetNod = (session: YfySession): Promise<void> =>
  inTurn(async () => {
    if (!stateOf(session).report) update(session, { report: await session.yfy.nodCommand(NOD_ASK) });
  });

/**
 * After connecting, where nobody has pressed anything: it stops when an update begins (`isLocked`).
 * Quiet: when it fails, the page says that the earbuds do not have the values.
 */
export async function restoreNod(session: YfySession, isLocked: () => boolean): Promise<void> {
  if (!isNodOff(stateOf(session).wanted)) await sendNodAgain(session, isLocked);
}

export type NodStatus = "none" | "others" | "allOff" | "wrongSide" | "now" | "works" | "nothing";

/** What the last answer means, in one word. */
export function nodStatus({ wanted, report, counted }: NodState): NodStatus {
  if (!report) return "none";
  if (Object.keys(nodDifference(wanted, report)).length) return "others";
  if (isNodOff(report)) return "allOff";
  if (!report.upright && report[report.side] === 0) return "wrongSide";
  if (!counted) return "now";
  return report.changed > 0 ? "works" : "nothing";
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useNod(session: YfySession): NodState {
  return stateOf(session, useSyncExternalStore(subscribe, () => state, () => state));
}
