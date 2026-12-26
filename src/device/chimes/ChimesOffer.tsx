import { AudioLines, ScanSearch } from "lucide-react";
import { Button } from "../../components/ui";
import { useI18n, type MessageKey } from "../../i18n";
import { S52_PLACE } from "../../s52/place";
import { useSession, type YfySession } from "../../session";
import { cx } from "../../util";
import { isRunning, useChimeCheck, type ChimeCheck } from "./check";
import { canComeBack, titleOf } from "./verdict";

/** How the check stands, or the question that leads to it as long as nobody ran one. */
function stateOf(check: ChimeCheck | null): { text: MessageKey; button: MessageKey } {
  if (isRunning(check)) return { text: "sounds.checking", button: "sounds.check.open" };
  if (check?.state === "done") return { text: titleOf(check.result), button: "sounds.check.see" };
  if (check?.state === "failed") return { text: "sounds.check.failed", button: "sounds.check.see" };
  return { text: "sounds.check.offer", button: "sounds.check.open" };
}

/**
 * The way from Firmware to "Are the chimes missing?", next to the reason why these earbuds get
 * no normal update. Once they are known to be gone, it leads to putting them back.
 */
export function ChimesOffer({ session, locked }: { session: YfySession; locked: boolean }) {
  const { setTab } = useSession();
  const { t } = useI18n();
  const check = useChimeCheck(session);
  const { text, button } = stateOf(check);
  const gone = check?.state === "done" && canComeBack(check.result);
  return (
    <div className="mt-4 border-t border-line pt-4">
      <div className="text-[14px] leading-relaxed text-ink-2">
        <p className={cx(gone && "font-medium text-ink")}>{t(text)}</p>
        {gone && <p>{t("s52.wait.chimesBody")}</p>}
      </div>
      <Button
        icon={gone ? AudioLines : ScanSearch}
        className="mt-3 max-sm:w-full"
        disabled={locked}
        onClick={() => (gone ? setTab(S52_PLACE.tab, S52_PLACE.section) : setTab("identity", "chimes"))}
      >
        {t(gone ? "s52.steps.chimes" : button)}
      </Button>
    </div>
  );
}
