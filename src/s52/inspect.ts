/**
 * What an S52 pair is like right now, and what may be done with it. Everything is read from the
 * earbuds each time. Nothing is remembered from an earlier try, so a page that was closed, a
 * lost link or an update that reached only one earbud all end up at the right step.
 *
 * It only reads.
 */
import { budsChargingInCase, type BatterySnapshot } from "../lib/battery";
import { detectHostOs } from "../lib/connectGuidance";
import { isBleFlashOnIos } from "../lib/flashGates";
import { waitForPeerDestination, type FotaProgress } from "../lib/fota";
import { stagedPageReader } from "../lib/fotaResume";
import {
  buildRaceFrame,
  RACE_CMD,
  RACE_TYPE_INDICATION,
  toHex,
  type PeerDestination,
  type RaceClient,
  type RaceFrame,
} from "../lib/race";
import { StudioError } from "../lib/say";
import {
  checkSounds,
  S52_SOUND_IMAGE,
  SOUND_END,
  SOUND_START,
  withOurDamage,
  type EarbudSounds,
  type SoundRestoreError,
} from "../lib/soundRestore";
import type { YfySession } from "../session";
import { proveOurDamage } from "./damage";
import { KNOWN_VERSIONS, PACKAGE_SPACE, SIDES, TEST_VERSION, type Pair, type Side } from "./files";
import { issuePass, type S52Pass } from "./pass";

/**
 * The instruction the fix changes. Both `.128` builds report the same version, so this is how to
 * tell them apart: `bne a13,a7` in the maker's, `bne a13,a13` in the test version.
 */
const PATCHED_PAGE = 0x040e00;
const PATCHED_AT = 0x47;
const MAKER_CODE = [0x77, 0x9d, 0x31];
const TEST_CODE = [0xd7, 0x9d, 0x31];

const PAGE = 0x100;
const SECTOR = 0x1000;
/** The start-up program keeps its notes behind this. */
const UPDATE_END = 0x1ff000;
/** Where an update may start on this board, for the size of our package. */
const UPDATE_START = { from: 0x138000, to: 0x13c000 };

/**
 * What an earbud has noted last about an update. Only the maker's app and Studio write such a
 * note, and the start-up program, which is in none of our files. The meaning is from Airoha's
 * own library for apps, and so is what may follow.
 */
const NO_UPDATE = 0xffff;
const INSTALLED = 0x0101;
/** The start-up program did not take the update. The library begins a new one from the start. */
const FAILED = 0x0102;
/** A complete copy of an update. The start-up program may install it when the earbud restarts. */
export const COPY_COMPLETE = 0x0311;
/** The very last note of the maker's app, once it has put the chimes back. */
const CHIMES_BACK = 0x0322;

/** `rest`: nothing is left to do. `chimesBack`: only when they are not there after all. */
export type Note = "rest" | "copied" | "failed" | "chimesBack" | "unknown";

export function noteOf({ updateState, found }: EarbudSounds): Note {
  switch (updateState) {
    case NO_UPDATE:
    case INSTALLED:
      return "rest";
    case CHIMES_BACK:
      return found === "present" ? "rest" : "chimesBack";
    case COPY_COMPLETE:
      return "copied";
    case FAILED:
      return "failed";
    default:
      return "unknown";
  }
}

/** For an update. The repair of the sounds has its own, lower limit. */
export const UPDATE_BATTERY = 50;
export const SOUNDS_BATTERY = 20;

export interface TestEarbud extends EarbudSounds {
  /** Which firmware it runs. `null` when that can't be told. */
  runs: "test" | "maker" | null;
  /** The start of its test package is in the space for updates: an attempt got that far. */
  holdsPackage: boolean;
  battery: number | null;
  /** SHA-256 of what is stored where the chimes belong. */
  chimes: string;
}

export interface Inspection {
  sessionId: number;
  at: number;
  /** The connected one first. */
  earbuds: readonly [TestEarbud, TestEarbud];
  /** Why the sounds of this pair can't be repaired, or `null`. */
  soundRefusal: SoundRestoreError | null;
  soundsComplete: boolean;
  battery: BatterySnapshot;
  /** What the connected earbud says when it is asked for its side. */
  saysSide: Side | null;
  /** An iPhone or iPad over Bluefy. Updates over that link have failed before. */
  bleOnIos: boolean;
  peer: PeerDestination;
  /** An install was begun on this pair in this browser, and the chimes were not back since. */
  begunHere: boolean;
}

const startsWith = (page: Uint8Array | null, at: number, bytes: readonly number[]) =>
  page !== null && bytes.every((b, i) => page[at + i] === b);

async function readBuild(
  version: string,
  readPage: (addr: number) => Promise<Uint8Array | null>,
): Promise<TestEarbud["runs"]> {
  if (version !== TEST_VERSION) return "maker";
  const page = await readPage(PATCHED_PAGE);
  if (startsWith(page, PATCHED_AT, TEST_CODE)) return "test";
  return startsWith(page, PATCHED_AT, MAKER_CODE) ? "maker" : null;
}

/** One page of a file, as it is in flash: erased where the file has ended. Empty outside of it. */
function pageOf(file: Uint8Array, at: number): Uint8Array {
  if (at < 0 || at >= file.length || at % PAGE !== 0) return new Uint8Array(0);
  const page = new Uint8Array(PAGE).fill(0xff);
  page.set(file.subarray(at, at + PAGE));
  return page;
}

const HASH_TRIES = 3;

/** The checksum the earbud works out over the space of the chimes, whatever is in there now. */
async function hashChimes(race: RaceClient, peer: () => PeerDestination | null): Promise<string> {
  const cmd = RACE_CMD.STORAGE_PARTITION_SHA256;
  const payload = new Uint8Array(11);
  payload.set([0x01, 0xff, 0x00]);
  const view = new DataView(payload.buffer);
  view.setUint32(3, SOUND_START, true);
  view.setUint32(7, SOUND_END - SOUND_START, true);
  const fits = (f: RaceFrame) =>
    f.cmd === cmd && f.type === RACE_TYPE_INDICATION && f.payload.length >= 44 && f.payload[0] === 0 &&
    payload.subarray(3).every((b, i) => f.payload[4 + i] === b);
  for (let attempt = 1; ; attempt++) {
    try {
      const to = peer();
      const frame = buildRaceFrame(cmd, payload);
      const { payload: answer } = to
        ? await race.relayRaceFrame(frame, to, cmd, RACE_TYPE_INDICATION, 10_000, fits)
        : await race.request(frame, fits, 8000);
      return toHex(answer.subarray(12, 44));
    } catch (e) {
      if (attempt >= HASH_TRIES || !race.transport.connected) throw e;
    }
  }
}

export interface InspectOptions {
  signal?: AbortSignal;
  onProgress?: (p: FotaProgress) => void;
  /** See `Inspection`. */
  begunHere?: boolean;
}

/** `packages` are only compared with, to recognise an attempt that was cut off. */
export async function inspect(
  session: YfySession,
  soundImage: Uint8Array,
  packages: Pair<Uint8Array>,
  { signal, onProgress, begunHere = false }: InspectOptions = {},
): Promise<Inspection> {
  const { race } = session;
  const battery = await session.yfy.readBatterySnapshot();
  let check = await checkSounds(race, soundImage, { signal, onProgress });
  let peer = await waitForPeerDestination(race, { signal });
  if (!peer) throw new StudioError("s52.err.noPeer");
  const refreshPeer = async () => {
    peer = (await waitForPeerDestination(race, { signal })) ?? peer;
  };
  const pageReader = ({ which }: EarbudSounds) =>
    stagedPageReader(race, {
      storageType: 0,
      signal,
      ...(which === "other" && { peer: () => peer!, refreshPeer }),
    });

  if (begunHere) {
    for (const e of check.earbuds) {
      const known = (addr: number) => {
        const chimes = pageOf(soundImage, addr - SOUND_START);
        const ours = SIDES.map((side) => pageOf(packages[side], addr - (e.updateArea?.start ?? 0)));
        // Written where nothing was erased before, a page is what both have in common.
        return [chimes, ...ours, ...ours.map((page) => page.map((b, i) => b & chimes[i]))];
      };
      await proveOurDamage(race, e, pageReader(e), known);
    }
    check = withOurDamage(race, check);
  }

  const look = async (sounds: EarbudSounds): Promise<TestEarbud> => {
    const other = sounds.which === "other";
    const readPage = pageReader(sounds);
    const { updateArea, header, side, found } = sounds;
    const staged = updateArea?.storage === 0 ? await readPage(updateArea.start) : null;
    return {
      ...sounds,
      runs: await readBuild(header.version, readPage),
      holdsPackage: startsWith(staged, 0, [...packages[side].subarray(0, PAGE)]),
      battery: other ? battery.batteryPartner : battery.batteryAgent,
      chimes: found === "present" ? S52_SOUND_IMAGE.sha256 : await hashChimes(race, () => (other ? peer : null)),
    };
  };
  const earbuds = [await look(check.earbuds[0]), await look(check.earbuds[1])] as const;
  return {
    sessionId: session.id,
    at: Date.now(),
    earbuds,
    soundRefusal: check.refusal,
    soundsComplete: check.complete,
    battery,
    saysSide: await race.getAudioChannel(1500),
    bleOnIos: isBleFlashOnIos({ transport: session.kind, hostOs: detectHostOs() }),
    peer,
    begunHere,
  };
}

export type CheckId = "model" | "sides" | "version" | "state" | "space" | "sounds" | "battery" | "case" | "link";

/**
 * Whether an install may begin with this note. It clears the note before it erases anything.
 * A complete copy of our own package is what a lost link leaves, and a failed install of it is
 * begun again by the library too. The same notes from another update are none of our business.
 */
function mayInstallAfter(e: TestEarbud, begunHere: boolean): boolean {
  const note = noteOf(e);
  if (note === "copied") return e.holdsPackage;
  if (note === "failed") return e.holdsPackage || begunHere;
  return note === "rest";
}

const CHECKS: Record<CheckId, (i: Inspection) => boolean> = {
  model: ({ earbuds, soundRefusal }) =>
    earbuds.every((e) => e.header.company === "S52_cc pro") &&
    soundRefusal?.text.key !== "sounds.refuse.model" &&
    soundRefusal?.text.key !== "sounds.refuse.layout" &&
    earbuds.every(sameNamesAndLayout),
  sides: ({ earbuds: [connected, other], saysSide }) =>
    connected.side !== other.side && connected.side === saysSide,
  version: ({ earbuds }) => earbuds.every((e) => KNOWN_VERSIONS.includes(e.header.version) && e.runs !== null),
  state: ({ earbuds, begunHere }) => earbuds.every((e) => mayInstallAfter(e, begunHere)),
  space: ({ earbuds }) => earbuds.every((e) => hasRoom(e.updateArea)),
  sounds: ({ earbuds }) => earbuds.every((e) => e.found !== "other"),
  battery: ({ earbuds }) => earbuds.every((e) => e.battery !== null && e.battery >= UPDATE_BATTERY),
  case: ({ battery }) => !budsChargingInCase(battery.batteryCharging),
  link: ({ bleOnIos }) => !bleOnIos,
};

/** The refusal of the sound engine names only the first reason, so each earbud is looked at here. */
const sameNamesAndLayout = ({ header, reported, soundPartition, hashFits }: EarbudSounds) =>
  header.company === reported.company &&
  header.module === reported.module &&
  header.mapFits &&
  hashFits &&
  soundPartition?.storage === 0 &&
  soundPartition.start === 0x138000 &&
  soundPartition.length === 0xb9000;

const hasRoom = (area: EarbudSounds["updateArea"]) =>
  area !== null &&
  area.storage === 0 &&
  area.start % SECTOR === 0 &&
  area.start >= UPDATE_START.from &&
  area.start <= UPDATE_START.to &&
  area.start + area.length === UPDATE_END &&
  area.start + PACKAGE_SPACE <= UPDATE_END;

export const CHECK_IDS = Object.keys(CHECKS) as CheckId[];

/** What stands in the way of an update. */
export const failedChecks = (i: Inspection): CheckId[] => CHECK_IDS.filter((id) => !CHECKS[id](i));

/** What stands in the way of the chimes. A note is one too, and named as it is. */
export type ChimesBlock = "case" | "battery" | "chimes" | "board" | Exclude<Note, "rest">;

/** The limits of the repair itself, which looks at all of this again before it writes. */
function chimesBlocks({ earbuds, soundRefusal, battery }: Inspection): ChimesBlock[] {
  const blocks = new Set<ChimesBlock>();
  if (budsChargingInCase(battery.batteryCharging)) blocks.add("case");
  if (!earbuds.every((e) => e.battery !== null && e.battery >= SOUNDS_BATTERY)) blocks.add("battery");
  for (const e of earbuds) {
    const note = noteOf(e);
    if (note !== "rest") blocks.add(note);
    if (e.found === "other") blocks.add("chimes");
  }
  const named = [...blocks].some((b) => b !== "case" && b !== "battery");
  if (soundRefusal && !named) blocks.add("board");
  return [...blocks];
}

export type Way = "install" | "sounds";

export interface Verdict {
  /** What to do now. `done`: the test version with all its sounds. `null`: nothing can be done. */
  next: Way | "done" | null;
  /** The other thing that would be possible. */
  or: Way | null;
  /** How many of the two run the test version. */
  installed: 0 | 1 | 2;
  /** An attempt to install was cut off: what it needed erased is gone, so it goes on. */
  begun: boolean;
  /** What stands in the way of an install, and of putting the chimes back. */
  failed: CheckId[];
  blocked: ChimesBlock[];
  /** Earbuds with something else than the maker's chimes, and its checksum: it is nowhere else. */
  toSave: Partial<Pair<string>>;
}

export function decide(i: Inspection): Verdict {
  const failed = failedChecks(i);
  const blocked = chimesBlocks(i);
  const installed = i.earbuds.filter((e) => e.runs === "test").length as 0 | 1 | 2;
  const begun = installed === 1 || i.earbuds.some((e) => e.holdsPackage && e.runs !== "test");
  const toSave = Object.fromEntries(i.earbuds.filter((e) => e.found !== "present").map((e) => [e.side, e.chimes]));
  const verdict = { installed, begun, failed, blocked, toSave };
  const install = failed.length === 0 ? "install" : null;
  const sounds = !i.soundsComplete && blocked.length === 0 ? "sounds" : null;
  // Whatever their notes say, installing the same once more would only cost them their chimes.
  if (installed === 2) {
    return { ...verdict, begun: false, next: i.soundsComplete ? "done" : sounds, or: null };
  }
  // Half an update comes before everything else: two earbuds need the same version. One with a
  // complete copy can still install it, whatever it runs now.
  if (begun || i.earbuds.some((e) => noteOf(e) !== "rest")) {
    return { ...verdict, next: install ?? sounds, or: install && sounds };
  }
  if (i.soundsComplete) return { ...verdict, next: install, or: null };
  return { ...verdict, next: sounds ?? install, or: sounds && install };
}

/** Nothing is missing on them, and no earbud has an update that it could still install. */
export function isComplete(i: Inspection): boolean {
  const { next, begun } = decide(i);
  return next === "done" || (i.soundsComplete && !begun && i.earbuds.every((e) => noteOf(e) === "rest"));
}

/** How long an answer of the earbuds counts. An install looks right before it starts. */
const FRESH_MS = 60_000;

/** The pass for this pair, or `null` when anything speaks against it. */
export function passFor(i: Inspection, race: RaceClient, session: YfySession): S52Pass | null {
  const { next, or } = decide(i);
  const mayInstall = next === "install" || or === "install";
  const same = i.sessionId === session.id && session.race === race && race.transport.connected;
  return mayInstall && same && Date.now() - i.at < FRESH_MS ? issuePass() : null;
}
