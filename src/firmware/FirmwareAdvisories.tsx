import { TriangleAlert } from "lucide-react";
import { useI18n, type MessageKey } from "../i18n";
import { INFO_FIRMWARE_ADVISORIES, type FirmwareAdvisory } from "../lib/models";
import { cx } from "../util";

const ADVISORY_KEYS: Record<FirmwareAdvisory, MessageKey> = {
  icloudBetaUnconfirmed: "firmware.advisoryIcloudBeta",
  emulationOnly: "firmware.advisoryEmulationOnly",
  arcadeLoudChimes: "firmware.advisoryArcadeChimes",
  patchedFallback: "firmware.advisoryPatchedFallback",
  chimesAndNameOnly: "firmware.advisoryChimesAndNameOnly",
  chimesOnly: "firmware.advisoryChimesOnly",
  nameFixOnly: "firmware.advisoryNameFixOnly",
  previousRelease: "firmware.advisoryPreviousRelease",
  testerBuild: "firmware.advisoryTester",
  testerBuildOne: "firmware.advisoryTesterOne",
  testerBuildMax: "firmware.advisoryTesterMax",
  testerBuildMaxFew: "firmware.advisoryTesterMaxFew",
  testerRoughStart: "firmware.advisoryTesterRough",
  appleTvFullVolume: "firmware.advisoryAppleTv",
  erasesChimes: "firmware.advisoryErasesChimes",
};

/** The first sentence says it all, and the story behind it is long. */
const WITH_STORY: ReadonlySet<FirmwareAdvisory> = new Set<FirmwareAdvisory>(["icloudBetaUnconfirmed"]);

function Advisory({ text, fold }: { text: string; fold: boolean }) {
  const { t } = useI18n();
  const parts = fold ? /^(.+?[.。])\s*(.+)$/s.exec(text) : null;
  if (!parts) return <span>{text}</span>;
  const [, first, rest] = parts;
  return (
    <details className="group min-w-0">
      <summary className="cursor-pointer list-none [&::-webkit-details-marker]:hidden">
        {first} <span className="font-medium whitespace-nowrap underline underline-offset-2 group-open:hidden">{t("fw.build.more")}</span>
      </summary>
      <p className="mt-1">{rest}</p>
    </details>
  );
}

/** Known limits of a catalog build. All of them are named before anyone installs it. */
export function FirmwareAdvisories({
  advisories,
  inNotice = false,
  className,
}: {
  advisories: FirmwareAdvisory[] | undefined;
  /** The notice around it has the warning sign already. */
  inNotice?: boolean;
  className?: string;
}) {
  const { t } = useI18n();
  if (!advisories?.length) return null;
  return (
    <ul className={cx("space-y-1", inNotice ? "leading-relaxed" : "text-[12px] leading-snug", className)}>
      {advisories.map((a) => (
        <li
          key={a}
          className={cx(
            "flex items-start gap-1.5",
            INFO_FIRMWARE_ADVISORIES.has(a) ? "text-ink-2" : "text-warn",
          )}
        >
          {!inNotice && !INFO_FIRMWARE_ADVISORIES.has(a) && (
            <TriangleAlert size={12} className="mt-[2px] flex-none" />
          )}
          <Advisory text={t(ADVISORY_KEYS[a])} fold={!inNotice && WITH_STORY.has(a)} />
        </li>
      ))}
    </ul>
  );
}
