/**
 * Will these earbuds pair with iOS 26 and 27? Answered only from what Studio offers: the catalog,
 * the H23 fix and the maker's H230 update, through the same checks the Firmware section uses. A
 * new pairing build in the catalog changes the answer here without an edit.
 */
import { notesOf } from "../lib/buildNotes";
import { OFFERED_FIRMWARES, type CommunityFirmwareEntry } from "../lib/models";
import {
  H23_IOS27_CANDIDATE,
  H23_OFFICIAL_50,
  hasNewerIosUpdate,
  isOfficialMaxOverrideCandidate,
} from "../lib/maxLayout";
import { buildsFor } from "./builds";
import { boardsOf, type Subject } from "./subject";

/** When the statements about iOS versions were last compared with the catalog and the reports. */
export const IOS_FACTS_CHECKED = "2026-12-26";

/** The maker's version for H230 that "adapts the headset to the new system". */
export const H230_IOS_VERSION = "152.6.230.5";

/**
 * Earbuds that turn newer iPhones away and that Studio has no build for. An owner's S52 stopped
 * pairing on iOS 27, and there is a test build for two of its versions only. The maker's newest
 * firmware for the others has the same check.
 */
const UNFIXED_BOARDS = ["S52", "S230", "S400", "S410"];
const UNFIXED_ISSUE = 78;

export type IosVerdict =
  /** Studio has a build that repairs pairing. `entry` is null for the H23 fix, which is no catalog entry. */
  | { kind: "fix"; entry: CommunityFirmwareEntry | null }
  | { kind: "test"; entry: CommunityFirmwareEntry }
  /** The maker's own update helps. `thenFix`: Studio's fix goes on top of it. */
  | { kind: "maker"; version: string; thenFix: boolean }
  /** Already on the maker's version for newer iPhones. */
  | { kind: "included" }
  /**
   * The fault is known on these boards or on ones like them, and there is nothing for this one.
   * `issue`: where exactly this board is followed up, so another report adds nothing.
   */
  | { kind: "none"; issue?: number }
  /** No confirmed pairing fault for this kind of earbuds, which is less than a promise. */
  | { kind: "fine" }
  /** It depends on the board or version, which this subject does not name. No `boards`: none has a fix. */
  | { kind: "depends"; boards: BoardOption[] };

export interface BoardOption {
  /** `H23`, or an HR update profile. */
  board: string;
  kind: "fix" | "test" | "maker";
  /** Numbers that lead to this answer. Empty for HR, where the profile itself is the number. */
  versions: string[];
}

/** Catalog builds made to repair pairing say so in their name. */
const PAIRING_BUILDS = OFFERED_FIRMWARES.filter((f) => /iOS ?2\d/.test(f.version));

const kindOf = (f: CommunityFirmwareEntry) => (f.tester ? ("test" as const) : ("fix" as const));

const byNumber = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

/** Which Max numbers have an answer other than "nothing yet". */
function maxBoards(): BoardOption[] {
  const tests = new Map<string, string[]>();
  for (const f of PAIRING_BUILDS) {
    if (f.targetProject?.startsWith("H")) tests.set(f.targetProject, [...(tests.get(f.targetProject) ?? []), ...(f.tester?.fromVersions ?? [])]);
  }
  const h23 = { board: H23_IOS27_CANDIDATE.project, kind: "fix" as const };
  return [
    { ...h23, versions: [...new Set([...H23_IOS27_CANDIDATE.fromVersions, ...H23_OFFICIAL_50.listedSources])].sort(byNumber) },
    { board: "H230", kind: "maker", versions: ["1", "2", "3", "4"].map((n) => `152.6.230.${n}`) },
    ...[...tests].map(([board, versions]) => ({ board, kind: "test" as const, versions: versions.sort(byNumber) })),
  ];
}

const hrBoards = (): BoardOption[] =>
  PAIRING_BUILDS.filter((f) => f.hrDeviceType).map((f) => ({ board: f.hrDeviceType!, kind: kindOf(f), versions: [] }));

function maxVerdict(s: Subject): IosVerdict {
  if (!s.version) {
    const boards = maxBoards().filter((b) => !s.board || b.board === s.board);
    return boards.length ? { kind: "depends", boards } : { kind: "none" };
  }
  const h23Fix = isOfficialMaxOverrideCandidate(
    {
      testerEnabled: true,
      isMaxHeadset: true,
      project: s.board,
      // Only connected earbuds name their chip module. A typed number stands for the usual one.
      module: s.module ?? H23_IOS27_CANDIDATE.chip,
      firmwareVersion: s.version,
    },
    H23_IOS27_CANDIDATE,
  );
  if (h23Fix) return { kind: "fix", entry: null };
  if (s.board === H23_OFFICIAL_50.project && H23_OFFICIAL_50.listedSources.includes(s.version)) {
    return { kind: "maker", version: H23_OFFICIAL_50.toVersion, thenFix: true };
  }
  if (hasNewerIosUpdate(s.board, s.version)) return { kind: "maker", version: H230_IOS_VERSION, thenFix: false };
  if (s.version === H230_IOS_VERSION) return { kind: "included" };
  return { kind: "none" };
}

export function isMax(s: Subject): boolean {
  return Boolean(s.board?.startsWith("H")) || s.models.some((m) => m.category === "max");
}

/** Without the exact version or HR board a build can't be promised, so it isn't. */
function catalogVerdict(s: Subject): IosVerdict | null {
  if (!s.version && !s.hrProfile) return null;
  const entry = buildsFor(s).find((f) => PAIRING_BUILDS.includes(f));
  return entry ? { kind: kindOf(entry), entry } : null;
}

export function iosVerdict(s: Subject): IosVerdict {
  const listed = catalogVerdict(s);
  if (listed) return listed;
  if (isMax(s)) return maxVerdict(s);
  if (s.board && UNFIXED_BOARDS.includes(s.board)) return { kind: "none", issue: UNFIXED_ISSUE };
  // "No confirmed fault" needs a kind Studio knows. Some older boards without a model do have the fault.
  if (s.maker === "airoha-yfy" && !s.models.length) return { kind: "none" };
  if (!s.board && s.models.some((m) => boardsOf(m).some((b) => UNFIXED_BOARDS.includes(b)))) {
    return { kind: "depends", boards: [] };
  }
  if (s.maker !== "airoha-hr") return { kind: "fine" };
  return s.hrProfile ? { kind: "none" } : { kind: "depends", boards: hrBoards() };
}

/**
 * The iOS version a build was confirmed on, from its release notes ("iPhone 17 / iOS 27.1"), or
 * null when they name none. Then the page simply doesn't claim one.
 */
export function confirmedOnIos(f: CommunityFirmwareEntry): string | null {
  const items = notesOf(f).releaseNotes?.flatMap((n) => n.items) ?? [];
  return /iPhone \d+ \/ iOS (\d+(?:\.\d+)*)/.exec(items.join("\n"))?.[1] ?? null;
}
