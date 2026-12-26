/**
 * What was done in this browser and what the owner answered, for the report at the end and for
 * the steps without earbuds: they are in the case then, or restarting. It says nothing about the
 * earbuds that they don't say themselves, so losing it costs only the answers. No serial number,
 * name or address goes in here.
 */
import { useSyncExternalStore } from "react";
import { reportLog } from "../report/sessionLog";
import { REPORT_LIMITS } from "../report/schema";
import { readStore, writeStore } from "../util";
import { TEXT } from "./texts";

export type Happened =
  | "check"
  | "copied"
  | "install-start"
  /** The command to install is on its way: from here on the earbuds may run the test version. */
  | "install-sent"
  | "install-stopped"
  /** They are back, and both run it. Or not both. */
  | "installed"
  | "not-installed"
  | "chimes-start"
  | "chimes-stopped"
  | "chimes-done"
  /** Only the chimes were put back, and now the owner wants the test version too. */
  | "more";

export interface Journal {
  events: { at: number; what: Happened }[];
  /** Facts of both earbuds, from the first check and from the last one. */
  before: string[] | null;
  after: string[] | null;
  /** The owner has the files with the chimes as they were. */
  kept: boolean;
  /** The owner has a copy of the whole memory of both earbuds. */
  hasDump: boolean | null;
  chime: "both" | "one" | "none" | null;
  iphone: "yes" | "no" | "skipped" | null;
  sentAs: string | null;
}

const KEY = "studio.s52test";
const EMPTY: Journal = {
  events: [],
  before: null,
  after: null,
  kept: false,
  hasDump: null,
  chime: null,
  iphone: null,
  sentAs: null,
};
/** More than one whole test with several tries. */
const MAX_EVENTS = 60;

function load(): Journal {
  try {
    const stored = JSON.parse(readStore(KEY) ?? "null") as Partial<Journal> | null;
    return stored && Array.isArray(stored.events) ? { ...EMPTY, ...stored } : EMPTY;
  } catch {
    return EMPTY;
  }
}

let journal: Journal | null = null;
const listeners = new Set<() => void>();

export const readJournal = (): Journal => (journal ??= load());

export function patchJournal(patch: Partial<Journal>): void {
  journal = { ...readJournal(), ...patch };
  writeStore(KEY, JSON.stringify(journal));
  listeners.forEach((l) => l());
}

export function note(what: Happened, now = Date.now()): void {
  reportLog.event("s52-test", what);
  patchJournal({ events: [...readJournal().events, { at: now, what }].slice(-MAX_EVENTS) });
}

export const startOver = (): void => patchJournal(EMPTY);

export function useJournal(): Journal {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    readJournal,
    readJournal,
  );
}

/** Which of these happened last. */
const lastOf = (j: Journal, ...what: Happened[]): Happened | null =>
  [...j.events].reverse().find((e) => what.includes(e.what))?.what ?? null;

const lastInstall = (j: Journal) =>
  lastOf(j, "install-start", "install-sent", "install-stopped", "installed", "not-installed");

/** The earbuds were told to install, and nobody has seen them since. */
export const waitsForEarbuds = (j: Journal): boolean => lastInstall(j) === "install-sent";

export const wasInstalled = (j: Journal): boolean => lastInstall(j) === "installed";

export const didNotInstall = (j: Journal): boolean => lastInstall(j) === "not-installed";

/** The chimes were written, and nothing has erased them since. */
export const chimesWritten = (j: Journal): boolean =>
  lastOf(j, "install-start", "chimes-start", "chimes-done", "more") === "chimes-done";

/** Only the chimes are being put back. No test version was involved. */
export const onlyChimes = (j: Journal): boolean =>
  !wasInstalled(j) && ["chimes-start", "chimes-done"].includes(lastOf(j, "install-start", "chimes-start", "chimes-done", "more") ?? "");

/** Something was begun that the earbuds have to be asked about. */
export const isUnderWay = (j: Journal): boolean =>
  !chimesWritten(j) && lastOf(j, "install-start", "chimes-start") !== null;

const clock = (at: number) => new Date(at).toISOString().slice(5, 19).replace("T", " ");

/** For the report. The answers come first: a long story is cut off at the end. */
export function journalText(j: Journal, error = ""): string {
  const none = TEXT.report.unanswered;
  return [
    ...(error ? [error] : []),
    `chime: ${j.chime ?? none}; iPhone: ${j.iphone ?? none}; 2 MB copy: ${j.hasDump === null ? none : j.hasDump ? "yes" : "no"}`,
    ...(j.before ? ["before:", ...j.before] : []),
    ...(j.after ? ["after:", ...j.after] : []),
    `times (UTC): ${j.events.map((e) => `${clock(e.at)} ${e.what}`).join(", ")}`,
  ]
    .join("\n")
    .slice(0, REPORT_LIMITS.contextMessageMax);
}
