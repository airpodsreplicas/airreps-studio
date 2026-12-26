/**
 * The work behind the page: check, copy, install, put the chimes back. It lives outside of the
 * components, so it goes on while another page is open, and it survives the restart of the
 * earbuds in the middle.
 *
 * The update and the chimes are written by the engines every other model uses, unchanged. What
 * is added here only ever stops them: the check in front, the pass, and the fence.
 */
import { useSyncExternalStore } from "react";
import { forgetChimeCheck } from "../device/chimes/check";
import { installedOn, rememberFound, rememberInstall } from "../firmware/installs";
import type { MessageKey } from "../i18n/en";
import { english, type TextParams } from "../i18n/format";
import { identityCheckRunning } from "../identityCheckStore";
import { preloadViews } from "../lazyView";
import { installUpdate, nothingInstalled } from "../lib/afterUpdate";
import { stableDeviceKey } from "../lib/deviceKey";
import { assignLeftRightImages } from "../lib/flashGates";
import type { FotaProgress } from "../lib/fota";
import { flashYfy1562TwsFota } from "../lib/hrFota";
import { capturePreFlashSettings } from "../lib/postFlashSettings";
import { buildRaceFrame, RACE_CMD, RACE_TYPE_REQUEST, toHex } from "../lib/race";
import { DetailedError, say } from "../lib/say";
import {
  copySoundArea,
  loadSoundImage,
  requireSoundImage,
  restoreSounds,
  soundCheckLines,
  SoundRestoreError,
} from "../lib/soundRestore";
import { keepScreenAwake } from "../lib/wakeLock";
import { reportLog } from "../report/sessionLog";
import type { useSession, YfySession } from "../session";
import { fence } from "./fence";
import { BUILD_ID, fileAddress, PACKAGE_SPACE, SIDES, TEST_FILES, TEST_VERSION, type Pair, type Side, type TestFile } from "./files";
import { COPY_COMPLETE, decide, inspect, isComplete, passFor, UPDATE_BATTERY, type Inspection, type Way } from "./inspect";
import { installBegun, isUnderWay, note, openJournal, patchJournal, readJournal, waitsForEarbuds } from "./journal";
import { takeBack, type S52Pass } from "./pass";

/** What the guided page itself has to say. `detail` is for logs and reports, where there is more. */
export class TestError extends DetailedError {
  constructor(key: MessageKey, params?: TextParams, detail = english(key, params)) {
    super(detail, key, params);
  }
}

/** For logs and reports: with the step, address or status behind it. */
export function detailOf(error: unknown): string {
  if (error instanceof SoundRestoreError) return error.reason;
  return error instanceof Error ? error.message : String(error);
}

export type JobKind = "check" | "copy" | "install" | "sounds";

type Line = Pick<FotaProgress, "message" | "text">;

export interface Job {
  kind: JobKind;
  /** What is going on. */
  line: Line;
  percent: number;
  stopping: boolean;
  /** Too late to stop: the earbuds have been told to install. */
  final: boolean;
  /**
   * An earbud has a complete copy of the test version and has noted that. It can install it at
   * its next restart from then on, and until then its chimes can't be written.
   */
  holdsCopy: boolean;
}

interface TestData {
  packages: Pair<Uint8Array>;
  sounds: Uint8Array;
}

export interface Flow {
  /** The connection the last job was for. */
  sessionId: number | null;
  job: Job | null;
  failure: { kind: JobKind; error: unknown; stopped: boolean } | null;
  /** The last answer of the earbuds. Gone as soon as anything was written. */
  inspection: Inspection | null;
  /** The chimes as they were, for the owner to save. */
  copies: Pair<Uint8Array> | null;
  /** Which of the two the owner has saved. */
  saved: Side[];
  /** The owner took the other way of `Verdict.or`. */
  prefer: Way | null;
}

const EMPTY: Flow = { sessionId: null, job: null, failure: null, inspection: null, copies: null, saved: [], prefer: null };
let flow: Flow = EMPTY;
let abort: AbortController | null = null;
/** All files, in memory from the first check on: nothing is downloaded once something is erased. */
let data: TestData | null = null;
const listeners = new Set<() => void>();

function set(patch: Partial<Flow>): void {
  flow = { ...flow, ...patch };
  listeners.forEach((l) => l());
}

export const readFlow = (): Flow => flow;

export function onFlow(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const useFlow = (): Flow => useSyncExternalStore(onFlow, readFlow, readFlow);

export const markSaved = (side: Side): void => set({ saved: [...flow.saved.filter((s) => s !== side), side] });

export const prefer = (way: Way | null): void => set({ prefer: way });

export function stopJob(): void {
  if (!flow.job || flow.job.final) return;
  abort?.abort();
  set({ job: { ...flow.job, stopping: true, line: say("s52.install.stopping") } });
}

const progress = (line: Line, percent = 0) => {
  if (flow.job && !flow.job.stopping) set({ job: { ...flow.job, line, percent } });
};
const engineProgress = ({ message, text, percent }: FotaProgress) => progress({ message, text }, percent);

const sha256 = async (bytes: Uint8Array) =>
  toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes.slice())));

async function requireTestFile(file: TestFile, bytes: Uint8Array): Promise<void> {
  if ((await sha256(bytes)) !== file.sha256) throw new TestError("s52.err.wrongFile", { name: file.name });
}

async function download(file: TestFile): Promise<Uint8Array> {
  let bytes: Uint8Array;
  try {
    const res = await fetch(fileAddress(file), { cache: "no-cache" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    bytes = new Uint8Array(await res.arrayBuffer());
  } catch (e) {
    reportLog.error("s52", `${file.name}: ${String(e)}`);
    throw new TestError("s52.err.offline");
  }
  await requireTestFile(file, bytes);
  return bytes;
}

/** The files, and the rest of Studio: after the restart any part of it can be needed. */
async function loadAll(): Promise<TestData> {
  if (data) return data;
  const [left, right, sounds] = await Promise.all([
    download(TEST_FILES.left),
    download(TEST_FILES.right),
    loadSoundImage(),
    preloadViews(),
  ]);
  data = { packages: { left, right }, sounds };
  return data;
}

/** The files go on loading when the owner stops, for the next try. The job does not wait for them. */
function unlessStopped<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason);
    if (signal.aborted) return stop();
    signal.addEventListener("abort", stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", stop));
  });
}

/** One job at a time. Resolves with whether it was finished. */
async function run(
  kind: JobKind,
  { id: sessionId }: YfySession,
  line: Line,
  work: (signal: AbortSignal) => Promise<void>,
): Promise<boolean> {
  if (flow.job) return false;
  const { signal } = (abort = new AbortController());
  const letSleep = keepScreenAwake();
  set({ sessionId, job: { kind, line, percent: 0, stopping: false, final: false, holdsCopy: false }, failure: null });
  try {
    await work(signal);
    set({ job: null });
    return true;
  } catch (error) {
    // The fence can stop it too, and says why.
    const stopped = signal.aborted && !(error instanceof TestError);
    if (!stopped) reportLog.error("s52", `${kind}: ${detailOf(error)}`);
    set({ job: null, failure: { kind, error: stopped ? new TestError("s52.err.stopped") : error, stopped } });
    return false;
  } finally {
    letSleep();
  }
}

/** Both earbuds in two lines, with what only this page asks about. */
export function linesOf(i: Inspection): string[] {
  const lines = soundCheckLines({ earbuds: [...i.earbuds], refusal: i.soundRefusal, complete: i.soundsComplete });
  return lines.map((line, n) => {
    const e = i.earbuds[n];
    return e ? `${line}, runs ${e.runs ?? "unknown"}${e.holdsPackage ? ", holds package" : ""}, battery ${e.battery}` : line;
  });
}

async function look(session: YfySession, signal?: AbortSignal, onProgress?: (p: FotaProgress) => void): Promise<Inspection> {
  const { sounds, packages } = await loadAll();
  const begunHere = installBegun(readJournal());
  const found = await inspect(session, sounds, packages, { signal, onProgress, begunHere });
  const lines = linesOf(found);
  reportLog.event("s52", lines.join("; "));
  patchJournal(readJournal().before ? { after: lines } : { before: lines });
  return found;
}

/** What an earbud has in place of its chimes, by the checksum it worked out itself. */
const chimesOf = (i: Inspection, side: Side) => i.earbuds.find((e) => e.side === side)?.chimes;

/** Whether these are copies of what is on the earbuds now. Those of another pair are not. */
async function areCopies(copies: Pair<Uint8Array>, i: Inspection): Promise<boolean> {
  for (const side of SIDES) if ((await sha256(copies[side])) !== chimesOf(i, side)) return false;
  return true;
}

/** For the list in Firmware: the earbuds report the same number with and without the fix. */
function noteBuild(session: YfySession, installed: boolean, justNow: boolean): void {
  const pair = stableDeviceKey(session);
  if (installed && justNow) rememberInstall(pair, { entryId: BUILD_ID, reported: TEST_VERSION, at: Date.now() });
  else if (installed) rememberFound(session, BUILD_ID);
  else if (installedOn(session)?.build.id === BUILD_ID) rememberInstall(pair, null);
}

/** Every pair has its own journal. Without a serial number this one goes on. */
export const recognise = (session: YfySession): void => openJournal(stableDeviceKey(session));

export const check = (session: YfySession): Promise<boolean> =>
  run("check", session, say("s52.check.files"), async (signal) => {
    recognise(session);
    set({ inspection: null, prefer: null });
    await unlessStopped(loadAll(), signal);
    progress(say("s52.check.running", { bud: 1 }), 2);
    const found = await look(session, signal, ({ bud = 1, percent }) => progress(say("s52.check.running", { bud }), percent));
    signal.throwIfAborted();
    note("check");
    const { installed } = decide(found);
    const justNow = waitsForEarbuds(readJournal());
    if (justNow) note(installed === 2 ? "installed" : "not-installed");
    if (isComplete(found) && isUnderWay(readJournal())) note("complete");
    noteBuild(session, installed === 2, justNow);
    const { copies } = flow;
    const useless = copies && !(await areCopies(copies, found));
    set({ inspection: found, ...(useless && { copies: null, saved: [] }) });
  });

export const copy = (session: YfySession): Promise<boolean> =>
  run("copy", session, say("s52.save.running"), async (signal) => {
    const copies = await copySoundArea(session.race, {
      signal,
      onProgress: ({ percent }) => progress(say("s52.save.running"), percent),
    });
    const of = (side: Side) => copies.find((c) => c.side === side)!.bytes;
    const both = { left: of("left"), right: of("right") };
    if (flow.inspection && !(await areCopies(both, flow.inspection))) throw new TestError("s52.err.copyDiffers");
    note("copied");
    set({ copies: both, saved: [] });
  });

/** Right before something is written. The page "Are the chimes missing?" has an answer too. */
function forgetAnswers(): void {
  set({ inspection: null });
  forgetChimeCheck();
}

/** What the page passes in from the session. */
export type Host = Pick<ReturnType<typeof useSession>, "setFotaLock" | "expectRestart">;

/** Same as after any other update that was stopped, so that the next one starts clean. */
async function cancelUpdate({ race }: YfySession, reason: 0 | 1): Promise<void> {
  if (!race.transport.connected) return;
  await race
    .request(
      buildRaceFrame(RACE_CMD.FOTA_STOP, new Uint8Array([0x07, 0x01, 0xff, reason])),
      (f) => f.cmd === RACE_CMD.FOTA_STOP && f.type !== RACE_TYPE_REQUEST,
      3000,
    )
    .catch(() => {});
}

/**
 * Installs the test version on both earbuds. The pair is looked at once more right before, and
 * only that answer counts: it is what the pass is issued for and what the fence is built from.
 */
export const install = (session: YfySession, { setFotaLock, expectRestart }: Host): Promise<boolean> =>
  run("install", session, say("s52.install.settings"), async (signal) => {
    if (identityCheckRunning()) throw new TestError("s52.err.busy");
    const { race } = session;
    let pass: S52Pass | null = null;
    let openFence = () => {};
    let refused: Error | null = null;
    let started = false;
    let sent = false;
    setFotaLock(true);
    try {
      const { packages, sounds } = await unlessStopped(loadAll(), signal);
      for (const side of SIDES) await requireTestFile(TEST_FILES[side], packages[side]);
      // Without these the chimes could not come back afterwards.
      await requireSoundImage(sounds);
      const snapshot = await capturePreFlashSettings(session, signal);

      progress(say("s52.install.checking"), 1);
      const found = await look(session, signal);
      const [connected, other] = found.earbuds;
      pass = passFor(found, race, session);
      const start = connected.updateArea?.start;
      if (!pass || start === undefined || other.updateArea?.start !== start) {
        // The page shows what is in the way now.
        set({ inspection: found });
        throw new TestError("s52.err.changed");
      }
      const holdsCopy = { connected: connected.updateState === COPY_COMPLETE, other: other.updateState === COPY_COMPLETE };
      const show = () => set({ job: flow.job && { ...flow.job, holdsCopy: holdsCopy.connected || holdsCopy.other } });
      show();
      const clears = { connected: false, other: false };
      openFence = fence(race, start, start + PACKAGE_SPACE, {
        onCommand: (cmd, passedOn) => {
          const bud = passedOn ? "other" : "connected";
          const cleared = clears[bud] && cmd !== RACE_CMD.FOTA_START_TRANSACTION;
          // One command clears the note. Only the one after it says that the earbud has done that.
          clears[bud] = cmd === RACE_CMD.FOTA_START_TRANSACTION;
          if (!cleared && cmd !== RACE_CMD.FOTA_WRITE_STATE) return;
          holdsCopy[bud] = cmd === RACE_CMD.FOTA_WRITE_STATE;
          show();
        },
        onRefused: (why) => {
          refused = why;
          abort?.abort();
        },
      });

      // If it is cut off and this page is closed, only the journal says that a piece of the test
      // version in the middle of the chimes is ours. Without it neither would come back.
      if (!patchJournal({})) throw new TestError("sound.refusedBody");

      // From here on the earbuds change, and nothing read before counts anymore.
      forgetAnswers();
      note("install-start");
      started = true;
      const sides = assignLeftRightImages(connected.side, packages);
      const { commit } = await flashYfy1562TwsFota(
        race,
        sides.agent,
        sides.partner,
        found.peer,
        [
          { label: "Primary", value: connected.battery },
          { label: "Partner", value: other.battery },
        ],
        {
          signal,
          onProgress: engineProgress,
          minBatteryPercent: UPDATE_BATTERY,
          expectedDeviceVersion: session.info.firmwareVersion,
          expectedDeviceCompany: session.info.fotaCompany,
          agentLabel: `${sides.agentSide} bud`,
          partnerLabel: `${sides.partnerSide} bud`,
          agentSide: sides.agentSide,
          s52Pass: pass,
        },
      );
      takeBack(pass);
      signal.throwIfAborted();

      set({ job: flow.job && { ...flow.job, line: say("s52.install.sending"), percent: 99, final: true } });
      expectRestart({ build: `S52 ${TEST_VERSION} iOS 27 test` });
      note("install-sent");
      sent = true;
      await installUpdate(session, commit, snapshot);
    } catch (error) {
      expectRestart(null);
      if (started) {
        await cancelUpdate(session, signal.aborted && !refused ? 0 : 1);
        // One of the two can have it all the same. Then only the earbuds can tell.
        if (!sent || nothingInstalled(error)) note("install-stopped");
      }
      throw refused ? new TestError("s52.err.outside", undefined, (refused as Error).message) : error;
    } finally {
      takeBack(pass);
      openFence();
      setFotaLock(false);
    }
  });

/** Writes the maker's chimes to both earbuds, with the engine and all limits it has of its own. */
export async function putChimesBack(session: YfySession, { setFotaLock }: Host): Promise<boolean> {
  const done = await run("sounds", session, say("s52.check.files"), async (signal) => {
    setFotaLock(true);
    let started = false;
    try {
      const { sounds } = await unlessStopped(loadAll(), signal);
      const battery = await session.yfy.readBatterySnapshot();
      forgetAnswers();
      note("chimes-start");
      started = true;
      await restoreSounds(session.race, sounds, battery, { signal, onProgress: engineProgress });
      note("chimes-done");
      patchJournal({ chime: null });
    } catch (error) {
      if (started) note("chimes-stopped");
      throw error;
    } finally {
      setFotaLock(false);
    }
  });
  // The last look is for the report. Without it the chimes are there all the same.
  if (done) await check(session);
  return done;
}

/** What to do next on this connection, or `null` while nobody has asked its earbuds. */
export function verdictFor(session: YfySession | null, { inspection }: Flow) {
  return session && inspection?.sessionId === session.id ? decide(inspection) : null;
}
