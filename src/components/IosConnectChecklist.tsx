import {
  BluetoothOff,
  ChevronDown,
  Headphones,
  ListChecks,
  PackageCheck,
} from "lucide-react";
import { useI18n, type MessageKey } from "../i18n";
import { cx } from "../util";

/**
 * The four things to do on an iPhone or iPad before Bluefy's device list opens, as
 * glanceable tiles. The longer "why" lines live in a collapsed footnote.
 */
export const IOS_CHECKLIST: ReadonlyArray<{
  icon: typeof Headphones;
  tone: "coral" | "teal" | "hl" | "tb";
  titleKey: MessageKey;
  bodyKey: MessageKey;
}> = [
  {
    icon: Headphones,
    tone: "coral",
    titleKey: "connect.iosTileBudsTitle",
    bodyKey: "connect.iosTileBudsBody",
  },
  {
    icon: PackageCheck,
    tone: "teal",
    titleKey: "connect.iosTileGenuineTitle",
    bodyKey: "connect.iosTileGenuineBody",
  },
  {
    icon: BluetoothOff,
    tone: "hl",
    titleKey: "connect.iosTileDisconnectTitle",
    bodyKey: "connect.iosTileDisconnectBody",
  },
  {
    icon: ListChecks,
    tone: "tb",
    titleKey: "connect.iosTilePickTitle",
    bodyKey: "connect.iosTilePickBody",
  },
];

/** Background lines behind the checklist, revealed on demand. */
export const IOS_CHECKLIST_WHY: readonly MessageKey[] = [
  "guide.iosNoSystemLink",
  "guide.iosHrComputer",
  "guide.iosNoBtBrowsers",
];

export function IosConnectChecklist({
  title,
  className,
  showWhy = true,
}: {
  title?: string;
  className?: string;
  showWhy?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div className={cx("ios-check", className)} data-ios-connect-prep>
      {title && <div className="ios-check-title">{title}</div>}
      <ol className="ios-check-grid">
        {IOS_CHECKLIST.map(({ icon: Icon, tone, titleKey, bodyKey }, i) => (
          <li key={titleKey} className="ios-check-tile">
            <span className={`ios-check-icon studio-tone-${tone}`} aria-hidden="true">
              <Icon size={17} strokeWidth={1.8} />
              <span className="ios-check-num">{i + 1}</span>
            </span>
            <span className="min-w-0">
              <span className="ios-check-head">{t(titleKey)}</span>
              <span className="ios-check-body">{t(bodyKey)}</span>
            </span>
          </li>
        ))}
      </ol>
      {showWhy && (
        <details className="ios-check-why">
          <summary>
            {t("connect.iosWhy")} <ChevronDown size={13} aria-hidden="true" />
          </summary>
          <ul>
            {IOS_CHECKLIST_WHY.map((key) => (
              <li key={key}>{t(key)}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
