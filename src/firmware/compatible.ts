import { reportedVersion } from "../deviceView";
import type { MessageKey } from "../i18n";
import { borrowsVersion, extractProjectCode } from "../lib/airohaProject";
import { isCatalogEntryCompatible, updateWipesSounds } from "../lib/fota";
import { getBullSuperOtaLookup } from "../lib/bullSuper";
import { projectOf, usableSerial } from "../lib/identityGuard";
import { OFFERED_FIRMWARES, runsTesterBase, type CommunityFirmwareEntry } from "../lib/models";
import type { Session } from "../session";
import { modelOf } from "./builds";

/** What the connected earbuds say they are, in the terms the catalog is locked to. */
export interface PairFacts {
  /** TigerBuilder: project code, such as S865. */
  project: string | null;
  /** HR: board profile. */
  hrDeviceType: string | null;
  /** Huilian: product mode. */
  huilianProductMode: string | null;
}

export function pairFacts(session: Session | null): PairFacts {
  const facts: PairFacts = { project: null, hrDeviceType: null, huilianProductMode: null };
  if (session?.chipset === "yfy") {
    const { firmwareVersion, fotaCompany } = session.info;
    facts.project = extractProjectCode(fotaCompany) ?? extractProjectCode(firmwareVersion);
  } else if (session?.chipset === "hr") {
    facts.hrDeviceType = getBullSuperOtaLookup(session.info.otaVersion)?.deviceType ?? null;
  } else if (session?.chipset === "huilian") {
    facts.huilianProductMode = session.info.productModel?.trim() || null;
  }
  return facts;
}

/** The version number belongs to another model, so no build for that model may go on these earbuds. */
export const boardUnknown = (session: Session | null): boolean =>
  session?.chipset === "yfy" && borrowsVersion(session.info.fotaCompany);

/**
 * TigerBuilder earbuds whose version was not read, or says no model. The catalog can't be
 * narrowed down for them, so builds for every model count as fitting.
 */
export const modelUnread = (session: Session): boolean =>
  session.chipset === "yfy" && pairFacts(session).project === null && !boardUnknown(session);

/**
 * Boards the maker's own server has no file for, whatever version it is asked about (checked
 * 2026-12-28). Their owners are told so instead of being sent there. Exactly as the earbuds say it.
 */
const NOTHING_FROM_THE_MAKER: Partial<PairFacts>[] = [
  { huilianProductMode: "H2S Ultra." },
  { huilianProductMode: "H3slimC" },
  { hrDeviceType: "A5G_HZ_G23_M05_ST" },
];

export function makerHasNothing(session: Session | null): boolean {
  const { hrDeviceType, huilianProductMode } = pairFacts(session);
  return NOTHING_FROM_THE_MAKER.some((board) =>
    board.hrDeviceType ? board.hrDeviceType === hrDeviceType : board.huilianProductMode === huilianProductMode,
  );
}

/** Whether a catalog build is made for the connected earbuds. The rule itself is in `lib/fota`. */
export function fitsPair(session: Session | null, entry: CommunityFirmwareEntry): boolean {
  if (boardUnknown(session)) return false;
  const facts = pairFacts(session);
  const model = modelOf(entry.modelId);
  return isCatalogEntryCompatible({
    sessionChipset: session?.chipset ?? null,
    connectedProject: facts.project,
    connectedHrDeviceType: facts.hrDeviceType,
    connectedHuilianProductMode: facts.huilianProductMode,
    entryChipset: model?.chipset,
    entryProject: entry.targetProject ?? model?.yfyProject,
    entryHrDeviceType: entry.hrDeviceType,
    entryHuilianProductMode: entry.huilianProductMode,
  });
}

/** An update erases the sounds of these earbuds, so the normal installer has none for them. */
export const updatesEraseSounds = (session: Session | null): boolean => updateWipesSounds(pairFacts(session).project);

/**
 * What an update does with name and settings. The copy Studio keeps of them belongs to a serial
 * number: without one nothing tells this pair from another.
 */
export function resetsText(session: Session): MessageKey | null {
  if (session.chipset !== "yfy") return null;
  const keepsCopy = session.kind === "demo" || (projectOf(session.info) !== null && usableSerial(session.info.serial));
  return keepsCopy ? "fw.status.resets" : "fw.status.resetsNoCopy";
}

export function buildsForPair(session: Session | null): CommunityFirmwareEntry[] {
  if (!session) return [];
  const erases = updatesEraseSounds(session);
  return OFFERED_FIRMWARES.filter((b) => {
    if (!fitsPair(session, b)) return false;
    // A build with a page of its own is for these very versions, and nothing leads there from others.
    return b.guide ? runsTesterBase(b, reportedVersion(session)) : !erases;
  });
}
