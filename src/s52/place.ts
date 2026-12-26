/** What the start page needs to know about the guided page. The rest loads with it. */
import { projectOf } from "../lib/identityGuard";
import type { TabId } from "../navigation";
import type { Session, YfySession } from "../session";

/**
 * `?tab=firmware&section=s52`: the guided page. It is in Firmware because that section stays
 * open while something is written to the earbuds.
 */
export const S52_PLACE = { tab: "firmware", section: "s52" } as const;

export const isS52Page = (tab: TabId, section: string | null): boolean =>
  tab === S52_PLACE.tab && section === S52_PLACE.section;

/** What was done on the guided page, in this browser: see `journal.ts`. */
export const JOURNAL_KEY = "airreps.s52";

export const isS52 = (session: Session | null): session is YfySession =>
  session?.chipset === "yfy" && projectOf(session.info) === "S52";
