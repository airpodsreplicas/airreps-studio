import { ListChecks } from "lucide-react";
import { Button } from "../components/ui";
import { buildLabel } from "../firmware/builds";
import { longDate } from "../firmware/dates";
import type { Installed } from "../firmware/installs";
import { useI18n } from "../i18n";
import type { CommunityFirmwareEntry } from "../lib/models";

/**
 * The version for iOS 27 on the page of the connected earbuds. They have no recommended one, and
 * this one has a page of its own, so it is named here and not only in the list of versions.
 */
export function S52Offer({
  build,
  noted,
  locked,
  onChoose,
}: {
  build: CommunityFirmwareEntry;
  noted: Installed | null;
  locked: boolean;
  /** Leave out where no update can be sent from. */
  onChoose?: (build: CommunityFirmwareEntry) => void;
}) {
  const { t, locale } = useI18n();
  return (
    <div className="mt-4 border-t border-line pt-4" data-s52-offer>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <h3 className="text-[15px] leading-tight font-semibold">{t("s52.offer.title")}</h3>
        <span className="badge badge-warn">{t("firmware.testerBuilds")}</span>
      </div>
      <p className="mt-1.5 text-[14px] leading-relaxed text-ink-2">{t("s52.offer.body")}</p>
      {noted && (
        <p className="mt-2 text-[13px] leading-relaxed text-ink-3">
          {t(noted.found ? "fw.status.lastFound" : "fw.status.lastInstalled", {
            name: buildLabel(noted.build),
            date: longDate(noted.at, locale),
          })}
        </p>
      )}
      {onChoose ? (
        <Button
          variant={noted ? "secondary" : "primary"}
          icon={ListChecks}
          className="mt-3 max-sm:w-full"
          disabled={locked}
          onClick={() => onChoose(build)}
        >
          {t("s52.offer.open")}
        </Button>
      ) : (
        <p className="mt-2 text-[14px] leading-relaxed text-ink-2">{t("fw.status.notHere")}</p>
      )}
    </div>
  );
}
