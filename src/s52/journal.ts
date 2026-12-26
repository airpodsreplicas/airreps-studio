/**
 * What was done in this browser and what the owner answered, for the report at the end and for
 * the steps without earbuds: they are in the case then, or restarting. It says nothing about the
 * earbuds that they don't say themselves, so losing it costs only the answers. No serial number,
 * name or address goes in here, only the short fingerprint by which Studio knows a pair again.
 *
 * Every pair has a journal of its own: the answers for one say nothing about the next.
 */
import { useSyncExternalStore } from "react";
import { reportLog } from "../report/sessionLog";
import { REPORT_LIMITS } from "../report/schema";
import { readStore, writeStore } from "../util";
import type { Pair } from "./files";
import { JOURNAL_KEY } from "./place";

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
  /** Something was still open here, and a check found nothing missing: another browser has finished it, or nothing was erased. */
  | "complete"
  /** Only the chimes were put back, and now the owner wants the test version too. */
  | "more";

export interface Journal {
  /** The fingerprints this pair had. An update can reset the serial number they are made from. */
  pair: string[];
  events: { at: number; what: Happened }[];
  /** Facts of both earbuds, from the first check and from the last one. */
  before: string[] | null;
  after: string[] | null;
  /** The owner has copies of these: checksums of what is in place of the maker's chimes. */
  kept: Partial<Pair<string>> | null;
  /** The owner has a copy of the whole memory of both earbuds. */
  hasDump: boolean | null;
  chime: "both" | "one" | "none" | null;
  iphone: "yes" | "no" | "skipped" | null;
  sentAs: string | null;
}

/** The journals of other pairs, the newest first. */
const OTHERS_KEY = `${JOURNAL_KEY}.others`;
const MAX_OTHERS = 5;
const EMPTY: Journal = {
  pair: [],
  events: [],
  before: null,
  after: null,
  kept: null,
  hasDump: null,
  chime: null,
  iphone: null,
  sentAs: null,
};
/** More than the whole page with several tries. */
const MAX_EVENTS = 60;

function load(key: string): Journal[] {
  try {
    const stored = [JSON.parse(readStore(key) ?? "[]")].flat() as (Partial<Journal> | null)[];
    return stored
      .filter((j) => j && Array.isArray(j.events) && Array.isArray(j.pair))
      .map((j) => ({ ...EMPTY, ...j, events: j!.events!.filter((e) => typeof e?.what === "string" && Number.isFinite(e.at)) }));
  } catch {
    return [];
  }
}

let journal: Journal | null = null;
const listeners = new Set<() => void>();

export const readJournal = (): Journal => (journal ??= load(JOURNAL_KEY)[0] ?? EMPTY);

// Another tab has written to it. Without this the older of the two would overwrite the newer one.
globalThis.addEventListener?.("storage", ({ key }) => {
  if (key !== JOURNAL_KEY) return;
  journal = null;
  listeners.forEach((l) => l());
});

/** Whether the browser has kept it. */
export function patchJournal(patch: Partial<Journal>): boolean {
  journal = { ...readJournal(), ...patch };
  const kept = writeStore(JOURNAL_KEY, JSON.stringify(journal));
  listeners.forEach((l) => l());
  return kept;
}

export function note(what: Happened, now = Date.now()): void {
  reportLog.event("s52", what);
  patchJournal({ events: [...readJournal().events, { at: now, what }].slice(-MAX_EVENTS) });
}

/** What the owner says about the earbuds. What was sent before doesn't have it. */
export const answer = (said: Partial<Pick<Journal, "chime" | "iphone">>): void =>
  void patchJournal({ ...said, sentAs: null });

export const startOver = (): void => void patchJournal({ ...EMPTY, pair: readJournal().pair });

/**
 * Goes on with the journal of this pair, by its fingerprint. `null` when it has none: then
 * nothing says that it is another one. What must not depend on that is asked from the earbuds.
 */
export function openJournal(pair: string | null): void {
  const now = readJournal();
  if (pair === null || now.pair.includes(pair)) return;
  // Earbuds that come back from the installation are the same ones, whatever they are called now.
  if (now.pair.length === 0 || waitsForEarbuds(now)) return void patchJournal({ pair: [...now.pair, pair] });
  const others = load(OTHERS_KEY);
  const known = others.find((j) => j.pair.includes(pair));
  writeStore(OTHERS_KEY, JSON.stringify([now, ...others.filter((j) => j !== known)].slice(0, MAX_OTHERS)));
  patchJournal(known ?? { ...EMPTY, pair: [pair] });
}

/** The journal `openJournal` would go on with, for places that only want to know how far a pair is. */
export function journalOf(pair: string | null): Journal {
  const now = readJournal();
  if (pair === null || now.pair.includes(pair) || now.pair.length === 0 || waitsForEarbuds(now)) return now;
  return load(OTHERS_KEY).find((j) => j.pair.includes(pair)) ?? EMPTY;
}

export function onJournal(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const useJournal = (): Journal => useSyncExternalStore(onJournal, readJournal, readJournal);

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

/** An install has begun, and the chimes were not complete again since. */
export const installBegun = (j: Journal): boolean => lastOf(j, "install-start", "chimes-done", "complete") === "install-start";

/** Only the chimes are being put back. No test version was involved. */
export const onlyChimes = (j: Journal): boolean =>
  !wasInstalled(j) && ["chimes-start", "chimes-done"].includes(lastOf(j, "install-start", "chimes-start", "chimes-done", "more") ?? "");

/** Something was begun that the earbuds have to be asked about. */
export const isUnderWay = (j: Journal): boolean =>
  ["install-start", "chimes-start"].includes(lastOf(j, "install-start", "chimes-start", "chimes-done", "more", "complete") ?? "");

const clock = (at: number) => new Date(at).toISOString().slice(5, 19).replace("T", " ");

/** Room for the first look at the earbuds is only made when this much is left for the times. */
const TIMES_MIN = 300;
const ERROR_MAX = 300;

/**
 * For the report, which has only so much room. In this order: what went wrong, the answers and
 * the newest facts of both earbuds always, then their first ones, and of the times the last.
 */
export function journalText(j: Journal, error = ""): string {
  const none = "not answered";
  const newest = j.after ? ["after:", ...j.after] : j.before ? ["before:", ...j.before] : [];
  const lines = [
    ...(error ? [error.slice(0, ERROR_MAX)] : []),
    `chime: ${j.chime ?? none}; iPhone: ${j.iphone ?? none}; 2 MB copy: ${j.hasDump === null ? none : j.hasDump ? "yes" : "no"}`,
    ...newest,
  ];
  const left = () => REPORT_LIMITS.contextMessageMax - lines.join("\n").length - 1;
  const before = j.after && j.before ? ["before:", ...j.before] : [];
  if (before.join("\n").length + 1 + TIMES_MIN <= left()) lines.push(...before);

  const title = "times (UTC): ";
  const times: string[] = [];
  let room = left() - title.length - 2;
  for (const e of [...j.events].reverse()) {
    const text = `${clock(e.at)} ${e.what}`;
    room -= text.length + 2;
    if (room < 0) break;
    times.unshift(text);
  }
  const cut = times.length < j.events.length ? "… " : "";
  lines.push(`${title}${cut}${times.join(", ")}`);
  return lines.join("\n").slice(0, REPORT_LIMITS.contextMessageMax);
}
