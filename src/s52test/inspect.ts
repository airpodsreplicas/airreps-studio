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
import type { PeerDestination, RaceClient } from "../lib/race";
import { checkSounds, type EarbudSounds, type SoundRestoreError } from "../lib/soundRestore";
import type { YfySession } from "../session";
import { KNOWN_VERSIONS, PACKAGE_SPACE, TEST_VERSION, type Pair, type Side } from "./files";
import { issuePass, type TestPass } from "./pass";
import { TEXT } from "./texts";

/**
 * The instruction the fix changes. Both `.128` builds report the same version, so this is how to
 * tell them apart: `bne a13,a7` in the maker's, `bne a13,a13` in the test version.
 */
const PATCHED_PAGE = 0x040e00;
const PATCHED_AT = 0x47;
const MAKER_CODE = [0x77, 0x9d, 0x31];
const TEST_CODE = [0xd7, 0x9d, 0x31];

const SECTOR = 0x1000;
/** The start-up program keeps its notes behind this. */
const UPDATE_END = 0x1ff000;
/** Where an update may start on this board, for the size of our package. */
const UPDATE_START = { from: 0x138000, to: 0x13c000 };

const NO_UPDATE = 0xffff;
const INSTALLED = 0x0101;
/** The earbud has a complete copy of an update and waits for the command to install it. */
const COPY_COMPLETE = 0x0311;

/** For an update. The repair of the sounds has its own, lower limit. */
export const UPDATE_BATTERY = 50;
export const SOUNDS_BATTERY = 20;

export interface TestEarbud extends EarbudSounds {
  /** Which firmware it runs. `null` when that can't be told. */
  runs: "test" | "maker" | null;
  /** The start of its test package is in the space for updates: an attempt got that far. */
  holdsPackage: boolean;
  battery: number | null;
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

export interface InspectOptions {
  signal?: AbortSignal;
  onProgress?: (p: FotaProgress) => void;
}

/** `packages` are only compared with, to recognise an attempt that was cut off. */
export async function inspect(
  session: YfySession,
  soundImage: Uint8Array,
  packages: Pair<Uint8Array>,
  { signal, onProgress }: InspectOptions = {},
): Promise<Inspection> {
  const { race } = session;
  const battery = await session.yfy.readBatterySnapshot();
  const check = await checkSounds(race, soundImage, { signal, onProgress });
  let peer = await waitForPeerDestination(race, { signal });
  if (!peer) throw new Error(TEXT.error.noPeer);

  const look = async (sounds: EarbudSounds): Promise<TestEarbud> => {
    const other = sounds.which === "other";
    const readPage = stagedPageReader(race, {
      storageType: 0,
      signal,
      ...(other && {
        peer: () => peer!,
        refreshPeer: async () => {
          peer = (await waitForPeerDestination(race, { signal })) ?? peer;
        },
      }),
    });
    const { updateArea, header, side } = sounds;
    const staged = updateArea?.storage === 0 ? await readPage(updateArea.start) : null;
    return {
      ...sounds,
      runs: await readBuild(header.version, readPage),
      holdsPackage: startsWith(staged, 0, [...packages[side].subarray(0, 0x100)]),
      battery: other ? battery.batteryPartner : battery.batteryAgent,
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
  };
}

export type CheckId = "model" | "sides" | "version" | "state" | "space" | "sounds" | "battery" | "case" | "link";

const isIdle = ({ updateState }: EarbudSounds) => updateState === NO_UPDATE || updateState === INSTALLED;

const CHECKS: Record<CheckId, (i: Inspection) => boolean> = {
  model: ({ earbuds, soundRefusal }) =>
    earbuds.every((e) => e.header.company === "S52_cc pro") &&
    soundRefusal?.text.key !== "sounds.refuse.model" &&
    soundRefusal?.text.key !== "sounds.refuse.layout" &&
    earbuds.every(sameNamesAndLayout),
  sides: ({ earbuds: [connected, other], saysSide }) =>
    connected.side !== other.side && connected.side === saysSide,
  version: ({ earbuds }) => earbuds.every((e) => KNOWN_VERSIONS.includes(e.header.version) && e.runs !== null),
  // A complete copy of our own package is what a lost link leaves. Any other note is a stranger's.
  state: ({ earbuds }) => earbuds.every((e) => isIdle(e) || (e.updateState === COPY_COMPLETE && e.holdsPackage)),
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
  failed: CheckId[];
}

/** The same limits as the repair itself. */
const canRepair = ({ earbuds, soundRefusal, battery }: Inspection) =>
  soundRefusal === null &&
  !budsChargingInCase(battery.batteryCharging) &&
  earbuds.every((e) => e.battery !== null && e.battery >= SOUNDS_BATTERY);

export function decide(i: Inspection): Verdict {
  const failed = failedChecks(i);
  const installed = i.earbuds.filter((e) => e.runs === "test").length as 0 | 1 | 2;
  const begun = installed === 1 || i.earbuds.some((e) => e.holdsPackage && e.runs !== "test");
  const install = failed.length === 0 ? "install" : null;
  const sounds = !i.soundsComplete && canRepair(i) ? "sounds" : null;
  const verdict = { installed, begun, failed };
  // An earbud that has a complete copy can still install it, whatever it runs now.
  const waiting = i.earbuds.some((e) => !isIdle(e));
  if (installed === 2 && !waiting) {
    return { ...verdict, begun: false, next: i.soundsComplete ? "done" : sounds, or: null };
  }
  // Half an update comes before everything else: two earbuds need the same version.
  if (begun || waiting) return { ...verdict, next: install ?? sounds, or: install && sounds };
  if (i.soundsComplete) return { ...verdict, next: install, or: null };
  return { ...verdict, next: sounds ?? install, or: sounds && install };
}

/** How long an answer of the earbuds counts. An install looks right before it starts. */
const FRESH_MS = 60_000;

/** The pass for this pair, or `null` when anything speaks against it. */
export function passFor(i: Inspection, race: RaceClient, session: YfySession): TestPass | null {
  const { next, or } = decide(i);
  const mayInstall = next === "install" || or === "install";
  const same = i.sessionId === session.id && session.race === race && race.transport.connected;
  return mayInstall && same && Date.now() - i.at < FRESH_MS ? issuePass() : null;
}
