import { TriangleAlert } from "lucide-react";
import { Button } from "../components/ui";
import { useI18n } from "../i18n";
import { useSession } from "../session";
import { S52_PLACE } from "./place";
import { useWaiting } from "./useWaiting";

/** The way back to the guided page for a pair that is not finished there, or is being written to. */
export function S52Pointer() {
  const { setTab } = useSession();
  const { t } = useI18n();
  const waiting = useWaiting();
  // That chimes are gone is said by the check for them, with the same way on.
  if (!waiting || waiting.state === "chimes") return null;
  return (
    <div className="notice notice-warn" role="status" data-s52-pointer>
      <TriangleAlert size={17} aria-hidden className="mt-0.5 flex-none" />
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2.5">
        <div className="min-w-0 flex-1 basis-52">
          <div className="text-[14px] leading-snug font-medium">{t(waiting.title)}</div>
          <p className="mt-0.5 text-[13px] leading-snug">{t(waiting.body)}</p>
        </div>
        <Button className="flex-none" onClick={() => setTab(S52_PLACE.tab, S52_PLACE.section)}>
          {t(waiting.action)}
        </Button>
      </div>
    </div>
  );
}
