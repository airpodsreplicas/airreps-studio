/** Which step the page shows, from what the earbuds answered and what happened before. */
import { SIDES } from "./files";
import type { Flow } from "./flow";
import type { Verdict } from "./inspect";
import { chimesWritten, installBegun, onlyChimes, waitsForEarbuds, wasInstalled, type Journal } from "./journal";

export type StepId = "check" | "save" | "agree" | "install" | "chimes" | "listen" | "iphone" | "report";

const WHOLE_TEST: StepId[] = ["check", "save", "agree", "install", "chimes", "listen", "iphone", "report"];
/** For earbuds that lost their chimes to another update, and run no test version. */
const ONLY_CHIMES: StepId[] = ["check", "chimes", "listen", "report"];

const JOB_STEP = { check: "check", copy: "save", install: "install", sounds: "chimes" } as const;

/** What to do next, and the way that is not taken. */
export function waysOf(verdict: Verdict, prefer: Flow["prefer"]): Pick<Verdict, "next" | "or"> {
  const { next, or } = verdict;
  if (prefer === null || prefer !== or || next === "done") return { next, or };
  return { next: or, or: next };
}

/**
 * The owner has been at "Save a copy" and has a copy of all that is on the earbuds only. Or an
 * installation has begun to erase it: then there is nothing left to save.
 */
const isSaved = (j: Journal, { begun, toSave }: Verdict): boolean =>
  begun || installBegun(j) ||
  (j.kept !== null && SIDES.every((side) => toSave[side] === undefined || toSave[side] === j.kept?.[side]));

/** The questions at the end. They need no connection: the earbuds are in the case, or with the iPhone. */
function question(j: Journal, installed: boolean): StepId {
  if (j.chime === null) return "listen";
  return installed && j.iphone === null ? "iphone" : "report";
}

export function currentStep({ job, prefer }: Pick<Flow, "job" | "prefer">, j: Journal, verdict: Verdict | null): StepId {
  // Also while the earbuds are asked what they run after the restart.
  if (waitsForEarbuds(j)) return "install";
  if (job) return JOB_STEP[job.kind];
  if (!verdict) return chimesWritten(j) ? question(j, wasInstalled(j)) : "check";
  const { next } = waysOf(verdict, prefer);
  if (next === "done") return question(j, true);
  // Also when they can't be put back yet: the installation is done, and the step says what to do.
  if (next === "sounds" || (next === null && verdict.installed === 2)) return "chimes";
  if (chimesWritten(j) && !verdict.begun) return question(j, false);
  if (next === null) return "check";
  return isSaved(j, verdict) ? "agree" : "save";
}

/** The steps to list. The current one is always among them. */
export function stepsFor(flow: Pick<Flow, "job" | "prefer">, j: Journal, verdict: Verdict | null): StepId[] {
  const chimesOnly = verdict
    ? verdict.installed < 2 && (waysOf(verdict, flow.prefer).next === "sounds" || (chimesWritten(j) && !verdict.begun))
    : onlyChimes(j);
  if (chimesOnly && !waitsForEarbuds(j)) return ONLY_CHIMES;
  return j.kept !== null || !verdict?.begun ? WHOLE_TEST : WHOLE_TEST.filter((id) => id !== "save");
}
