import { useEffect, useRef, useState } from "react";
import {
  Bluetooth,
  Check,
  CircleHelp,
  Copy,
  ListFilter,
  Terminal,
  TriangleAlert,
} from "lucide-react";
import { LOCAL_BRIDGE_INSTALL_CMD } from "../lib/bridge";
import type { BleScanMode } from "../lib/transport";
import {
  BRAVE_WEB_BLUETOOTH_FLAG,
  IOS_CONNECT_PREP,
  connectFailureReportText,
  connectGuidance,
  shouldShowBraveBluetoothNotice,
  type ConnectAction,
} from "../lib/connectGuidance";
import { useSession, type ConnectFailure } from "../session";
import { useI18n, type MessageKey } from "../i18n";
import { cx } from "../util";
import { Button } from "./ui";
import { ReportThisButton } from "../report/ReportDialog";
import { IosConnectChecklist } from "./IosConnectChecklist";

/** A selectable monospace value with a copy button (Bridge command, Brave flag address). */
export function CopyableValue({
  value,
  copyLabel,
  copiedLabel,
}: {
  value: string;
  copyLabel: string;
  copiedLabel: string;
}) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard blocked: the value is selectable, so it can still be copied by hand.
    }
  };
  return (
    <div className="mt-2 flex flex-wrap items-start gap-2">
      <code className="min-w-0 flex-1 basis-[240px] rounded-lg border border-white/10 bg-black/35 px-2.5 py-2 font-mono text-[11.5px] break-all text-ink select-all">
        {value}
      </code>
      <Button
        size="sm"
        variant="secondary"
        icon={copied ? Check : Copy}
        onClick={() => void copy()}
      >
        {copied ? copiedLabel : copyLabel}
      </Button>
    </div>
  );
}

/** The exact steps to start the macOS Bridge, including the Terminal command. */
export function BridgeSetupSteps() {
  const { t } = useI18n();
  return (
    <ol className="mt-2.5 list-decimal space-y-2 pl-5 text-[12.5px] leading-relaxed text-ink-2">
      <li>{t("guide.bridgeStep1")}</li>
      <li>
        {t("guide.bridgeStep2")}
        <CopyableValue
          value={LOCAL_BRIDGE_INSTALL_CMD}
          copyLabel={t("connect.copyCmd")}
          copiedLabel={t("connect.copiedCmd")}
        />
      </li>
      <li>{t("guide.bridgeStep3")}</li>
      <li>{t("guide.bridgeStep4")}</li>
    </ol>
  );
}

function GuidanceSteps({
  heading,
  steps,
  ordered,
}: {
  heading: MessageKey;
  steps: MessageKey[];
  ordered: boolean;
}) {
  const { t } = useI18n();
  if (steps.length === 0) return null;
  const List = ordered ? "ol" : "ul";
  return (
    <>
      <div className="eyebrow mt-3.5">{t(heading)}</div>
      <List
        className={cx(
          "mt-2 space-y-1.5 pl-5 text-[12.5px] leading-relaxed text-ink-2",
          ordered ? "list-decimal" : "list-disc",
        )}
      >
        {steps.map((key) => (
          <li key={key}>{t(key, { flag: BRAVE_WEB_BLUETOOTH_FLAG })}</li>
        ))}
      </List>
    </>
  );
}

/** The buttons a piece of guidance offers; the first one is the recommended next move. */
function GuidanceActions({
  actions,
  attempted,
  offerShowAll = false,
  bleScan,
}: {
  actions: ConnectAction[];
  attempted: string | null;
  /** The last Bluetooth list was filtered: lead with the full list. */
  offerShowAll?: boolean;
  /** "Try again" over Bluetooth reopens the same kind of list. */
  bleScan?: BleScanMode;
}) {
  const { support, bleSupport, connect, connecting } = useSession();
  const { t } = useI18n();
  const busy = connecting !== null;
  if (actions.length === 0 && !offerShowAll) return null;
  return (
    <div className="mt-3.5 flex flex-wrap items-center gap-2">
      {offerShowAll && (
        <Button
          size="sm"
          variant="primary"
          icon={ListFilter}
          loading={connecting === "ble"}
          disabled={busy || !bleSupport.supported}
          onClick={() => void connect("webbluetooth", { bleScan: "all" })}
        >
          {t("connect.showAllDevices")}
        </Button>
      )}
      {actions.map((action, i) => {
        const variant = i === 0 && !offerShowAll ? "primary" : "secondary";
        if (action === "bridge") {
          return (
            <Button
              key={action}
              size="sm"
              variant={variant}
              icon={Terminal}
              loading={connecting === "bridge"}
              disabled={busy}
              onClick={() => void connect("bridge")}
            >
              {connecting === "bridge"
                ? t("connect.connectingBridge")
                : attempted === "bridge"
                  ? t("connect.retryBridge")
                  : t("connect.connectBridge")}
            </Button>
          );
        }
        if (action === "ble") {
          return (
            <Button
              key={action}
              size="sm"
              variant={variant}
              icon={Bluetooth}
              loading={connecting === "ble"}
              disabled={busy || !bleSupport.supported}
              onClick={() =>
                void connect("webbluetooth", bleScan ? { bleScan } : {})
              }
            >
              {connecting === "ble"
                ? t("connect.connectingBle")
                : attempted === "webbluetooth"
                  ? t("guide.tryAgain")
                  : t("connect.tryBle")}
            </Button>
          );
        }
        return (
          <Button
            key={action}
            size="sm"
            variant={variant}
            icon={Bluetooth}
            loading={connecting === "airoha" || connecting === "spp"}
            disabled={busy || !support.supported}
            onClick={() => void connect("webserial")}
          >
            {attempted === "webserial"
              ? t("guide.tryAgain")
              : t("guide.connectSerial")}
          </Button>
        );
      })}
    </div>
  );
}

/**
 * The one place a failed or abandoned connect attempt is explained: what happened, what
 * to try next on this platform and transport, and the buttons to do it. A dismissed
 * device picker renders here too, as a neutral hint.
 */
export function ConnectFailureNotice() {
  const { connectFailure } = useSession();
  const anchor = useRef<HTMLDivElement>(null);
  // The attempt may have been started from the help section further down the page:
  // bring the explanation into view instead of leaving it above the fold.
  useEffect(() => {
    if (connectFailure) {
      anchor.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [connectFailure]);
  return connectFailure ? (
    <div ref={anchor} className="scroll-mt-24 scroll-mb-6">
      <ConnectFailureView connectFailure={connectFailure} />
    </div>
  ) : null;
}

/** Renders one failure for the current host (split out so tests can render any failure). */
export function ConnectFailureView({
  connectFailure,
}: {
  connectFailure: ConnectFailure;
}) {
  const { host, support, bleSupport, bridgeDetected } = useSession();
  const { t } = useI18n();
  const guidance = connectGuidance({
    os: host.os,
    brave: host.brave,
    transport: connectFailure.transport,
    reason: connectFailure.reason,
    serialSupported: support.supported,
    bleSupported: bleSupport.supported,
    bridgeRunning: bridgeDetected !== null,
  });
  const isError = guidance.tone === "error";
  const Icon = isError ? TriangleAlert : CircleHelp;
  // After a filtered list that didn't lead to earbuds, the full list is the next move.
  const offerShowAll =
    connectFailure.transport === "webbluetooth" &&
    connectFailure.bleScan === "filtered" &&
    (connectFailure.reason === "picker-dismissed" ||
      connectFailure.reason === "ble-nothing-found" ||
      connectFailure.reason === "ble-no-service");
  // iPhone and iPad: the prep points render as the visual checklist, not as text steps.
  const iosChecklist = host.os === "ios" && guidance.steps.some((k) => IOS_CONNECT_PREP.includes(k));
  const steps = iosChecklist
    ? guidance.steps.filter((k) => !IOS_CONNECT_PREP.includes(k))
    : guidance.steps;
  return (
    <div
      className={cx("notice mt-4 text-left", isError ? "notice-bad" : "notice-info")}
      role={isError ? "alert" : "status"}
    >
      <Icon size={17} className="mt-0.5 flex-none" />
      <div className="min-w-0 flex-1">
        <div className="font-medium">{t(guidance.title)}</div>
        <p className="mt-0.5 text-[13px]">{t(guidance.summary)}</p>
        {offerShowAll && (
          <>
            <p className="mt-1.5 text-[12.5px] text-ink-2">{t("connect.filteredMissed")}</p>
            {/* The likeliest fix comes first, before the checklist and the longer steps. */}
            <GuidanceActions
              actions={guidance.actions}
              attempted={connectFailure.transport}
              offerShowAll
              bleScan={connectFailure.bleScan}
            />
          </>
        )}
        {iosChecklist && <IosConnectChecklist className="mt-3" showWhy={false} />}

        {guidance.bridge === "ready" && bridgeDetected && (
          <p className="mt-2 text-[12.5px] text-ink-2">
            {t("guide.bridgeReady", { version: bridgeDetected.version })}
          </p>
        )}
        {guidance.bridge === "setup" && <BridgeSetupSteps />}

        <GuidanceSteps
          heading={
            guidance.bridge === "hidden"
              ? "guide.whatToTry"
              : "guide.otherOptions"
          }
          steps={steps}
          ordered={guidance.bridge === "hidden"}
        />
        {guidance.braveFlag && (
          <CopyableValue
            value={BRAVE_WEB_BLUETOOTH_FLAG}
            copyLabel={t("guide.braveCopy")}
            copiedLabel={t("guide.braveCopied")}
          />
        )}

        {!offerShowAll && (
          <GuidanceActions
            actions={guidance.actions}
            attempted={connectFailure.transport}
            bleScan={connectFailure.bleScan}
          />
        )}

        {connectFailure.detail && (
          <div className="mt-3.5 border-t border-white/10 pt-2.5">
            <div className="eyebrow">{t("guide.details")}</div>
            <div className="mt-1.5 font-mono text-[11.5px] leading-relaxed break-words whitespace-pre-line text-ink-3">
              {connectFailure.detail}
            </div>
          </div>
        )}

        {/*
          The single place a connect failure offers "Report a problem": every failed
          connect, on every platform and transport, renders through this component. The
          report carries what was attempted and how Studio classified it, so the
          maintainers can see which guidance the user was shown.
        */}
        <ReportThisButton
          className="mt-3"
          variant={isError ? "button" : "link"}
          source={isError ? "connect-error" : "connect-hint"}
          category="connect"
          message={connectFailureReportText(connectFailure)}
        />
      </div>
    </div>
  );
}

/**
 * Brave ships with Web Bluetooth disabled. When Bluetooth is the only way this browser
 * could connect, say so (with the exact flag) before the first click.
 */
export function BraveBluetoothNotice() {
  const { host, support, bleSupport, bleAvailability, connectFailure } =
    useSession();
  const { t } = useI18n();
  const show =
    !connectFailure &&
    shouldShowBraveBluetoothNotice({
      brave: host.brave,
      serialSupported: support.supported,
      bleSupported: bleSupport.supported,
      bleAvailability,
    });
  if (!show) return null;
  return (
    <div className="notice notice-warn mt-4 text-left" role="status">
      <TriangleAlert size={17} className="mt-0.5 flex-none" />
      <div className="min-w-0 flex-1">
        <div className="font-medium">{t("guide.braveTitle")}</div>
        <p className="mt-0.5 text-[13px]">
          {t("guide.braveProactiveSummary")}
        </p>
        <GuidanceSteps
          heading="guide.whatToTry"
          steps={[
            "guide.braveStep1",
            "guide.braveStep2",
            "guide.braveStep3",
            "guide.braveAltOther",
          ]}
          ordered
        />
        <CopyableValue
          value={BRAVE_WEB_BLUETOOTH_FLAG}
          copyLabel={t("guide.braveCopy")}
          copiedLabel={t("guide.braveCopied")}
        />
      </div>
    </div>
  );
}

/** Shown when the user asked for the Bridge and it is not running yet. */
export function BridgeSetupNotice() {
  const { bridgeNeedsSetup, connect, connecting } = useSession();
  const { t } = useI18n();
  if (!bridgeNeedsSetup) return null;
  return (
    <div className="notice mt-4 text-left" role="status">
      <Terminal size={17} className="mt-0.5 flex-none" />
      <div className="min-w-0 flex-1">
        <div className="font-medium">{t("connect.bridgeTitle")}</div>
        <p className="mt-0.5 text-[12.5px] text-ink-2">{t("guide.bridgeWhy")}</p>
        <BridgeSetupSteps />
        <div className="mt-3.5 flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="primary"
            icon={Terminal}
            loading={connecting === "bridge"}
            disabled={connecting !== null}
            onClick={() => void connect("bridge")}
          >
            {connecting === "bridge"
              ? t("common.connecting")
              : t("connect.retryBridge")}
          </Button>
        </div>
      </div>
    </div>
  );
}
