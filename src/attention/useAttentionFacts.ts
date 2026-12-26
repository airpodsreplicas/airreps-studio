import { useEffect, useState } from "react";
import { useAppleModeHintDismissed } from "../appleModeHintStore";
import { describeSession } from "../deviceView";
import { lacksPopup, useInstalledCheck } from "../firmware/installedCheck";
import { useFlashRun } from "../firmware/run";
import { useUnfinished } from "../firmware/secondEarbud";
import { useHrRestore } from "../firmware/useHrRestore";
import { useSettingsOffer } from "../firmware/useSettingsOffer";
import { useNewsForPair } from "../help/useNewsForPair";
import type { HuilianExtraInfo } from "../lib/huilian";
import { useWaiting } from "../s52/useWaiting";
import { asHl, useSession } from "../session";
import { usePendingTesterResult } from "../testerResultStore";
import type { AttentionFacts } from "./attention";

/** Asked once per connection: whether an update is unfinished and whether both sides match. */
function useHuilianStatus(): HuilianExtraInfo | null {
  const { session, act } = useSession();
  const hl = session?.chipset === "huilian" ? session.hl : null;
  const [status, setStatus] = useState<HuilianExtraInfo | null>(null);
  useEffect(() => {
    setStatus(null);
    if (!hl) return;
    let live = true;
    void act("hlExtraInfo", (s) => asHl(s).hl.readExtraInfo(), { quiet: true }).then(
      (next) => live && setStatus(next ?? null),
    );
    return () => {
      live = false;
    };
  }, [hl, act]);
  return status;
}

const NOTHING_UNFINISHED: AttentionFacts["unfinished"] = { note: null, waits: false, onlyAsked: false };

export function useAttentionFacts(): Omit<AttentionFacts, "putAway"> {
  const { session, fotaLock } = useSession();
  const huilian = useHuilianStatus();
  const unfinished = useUnfinished(session, huilian?.inOtaMode ?? null);
  const run = useFlashRun();
  const settingsOffer = useSettingsOffer();
  const hrOffer = useHrRestore();
  return {
    session,
    view: session && describeSession(session),
    huilian,
    // An update that was put aside says all of it itself.
    unfinished: run ? NOTHING_UNFINISHED : unfinished,
    s52: useWaiting(),
    // The same questions the two notices ask, so this place is never taken by an empty one.
    settingsReset: settingsOffer !== null || hrOffer !== null,
    updateWaits: run?.open === false,
    appleModeDismissed: useAppleModeHintDismissed(),
    lacksPopup: lacksPopup(session, useInstalledCheck(session)),
    testerBuild: usePendingTesterResult() !== null,
    news: useNewsForPair() !== null,
    fotaLock,
  };
}
