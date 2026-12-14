import { useState } from "react";
import {
  Bluetooth,
  Check,
  ChevronDown,
  CircleHelp,
  Copy,
  Cpu,
  Fingerprint,
  HardDriveDownload,
  Headphones,
  Laptop,
  SlidersVertical,
  Smartphone,
  Terminal,
  TriangleAlert,
} from "lucide-react";
import { LOCAL_BRIDGE_INSTALL_CMD } from "../lib/bridge";
import { isIosHost, useSession } from "../session";
import { useI18n, type MessageKey } from "../i18n";
import { Button } from "./ui";
import { ReportThisButton } from "../report/ReportDialog";
import "./ConnectPanel.css";

const PILLARS: ReadonlyArray<{
  icon: typeof HardDriveDownload;
  tone: string;
  titleKey: MessageKey;
  bodyKey: MessageKey;
}> = [
  {
    icon: HardDriveDownload,
    tone: "coral",
    titleKey: "connect.pillar1Title",
    bodyKey: "connect.pillar1Body",
  },
  {
    icon: SlidersVertical,
    tone: "teal",
    titleKey: "connect.pillar2Title",
    bodyKey: "connect.pillar2Body",
  },
  {
    icon: Headphones,
    tone: "hl",
    titleKey: "connect.pillar3Title",
    bodyKey: "connect.pillar3Body",
  },
  {
    icon: Fingerprint,
    tone: "tb",
    titleKey: "connect.pillar4Title",
    bodyKey: "connect.pillar4Body",
  },
];

// Subtle contour wave echoing the dual teal/coral rim lighting on the hardware.
function StudioBackdrop() {
  return (
    <svg
      aria-hidden="true"
      className="studio-wave"
      viewBox="0 0 920 560"
      fill="none"
    >
      <defs>
        <linearGradient id="studio-spectrum" x1="0" y1="0" x2="1" y2="0">
          <stop stopColor="#5ca9be" stopOpacity="0" />
          <stop offset=".24" stopColor="#5ca9be" stopOpacity=".85" />
          <stop offset=".52" stopColor="#9e92b8" stopOpacity=".65" />
          <stop offset=".76" stopColor="#ec645d" stopOpacity=".85" />
          <stop offset="1" stopColor="#ec645d" stopOpacity="0" />
        </linearGradient>
      </defs>
      <g stroke="url(#studio-spectrum)" strokeWidth="1">
        {Array.from({ length: 18 }, (_, i) => {
          const y = (i - 8.5) * 1.4;
          return (
            <path
              key={i}
              d={`M0 ${310 + y} C175 ${310 - 2.4 * y} 215 ${110 + 6.5 * y} 365 ${252 + 2.8 * y} S565 ${450 - 7.5 * y} 695 ${305 - 2 * y} S835 ${185 + 5.5 * y} 920 ${228 + y}`}
            />
          );
        })}
      </g>
    </svg>
  );
}

export function ConnectPanel() {
  const {
    support,
    bleSupport,
    isMacOs,
    macPickerHint,
    bridgeDetected,
    bridgeNeedsSetup,
    bridgeDevices,
    connect,
    connecting,
    connectError,
    setTab,
  } = useSession();
  const { t } = useI18n();
  const [copiedBridge, setCopiedBridge] = useState(false);
  const isIos = isIosHost();
  const busy = connecting !== null;
  const preferBridge = isMacOs && bridgeDetected !== null;
  const preferBle = !preferBridge && !support.supported && bleSupport.supported;
  const serialDisabled = !support.supported || busy;
  const bleDisabled = !bleSupport.supported || busy;

  const copyBridgeCmd = async () => {
    try {
      await navigator.clipboard.writeText(LOCAL_BRIDGE_INSTALL_CMD);
      setCopiedBridge(true);
      window.setTimeout(() => setCopiedBridge(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const openFirmware = () => {
    setTab("firmware");
    requestAnimationFrame(() =>
      document.getElementById("studio-tools")?.scrollIntoView({
        behavior: "smooth",
      }),
    );
  };

  return (
    <section className="studio-start" aria-labelledby="studio-headline">
      <div className="studio-stage">
        <div className="studio-copy">
          <div
            className="studio-chip-pill"
            aria-label={t("connect.supportedChipsetsAria")}
          >
            <Cpu size={13} strokeWidth={1.8} className="studio-chip-icon" aria-hidden="true" />
            <span className="studio-chip-label">{t("connect.supports")}</span>
            <span className="studio-chip-sep" aria-hidden="true" />
            <span className="studio-chip-names">
              <span>{t("chipset.tigerbuilder")}</span>
              <span className="studio-chip-mid" aria-hidden="true">/</span>
              <span>{t("chipset.huilian")}</span>
              <span className="studio-chip-mid" aria-hidden="true">/</span>
              <span>{t("chipset.hr")}</span>
            </span>
          </div>

          <h1 id="studio-headline">
            {t("connect.headlineTop")}
            <br />
            <span className="studio-headline-accent">
              {t("connect.headlineAccent")}
            </span>
          </h1>

          <p>{t("connect.subtitle")}</p>

          <div className="studio-actions">
            <Button
              icon={preferBridge ? Terminal : Bluetooth}
              size="lg"
              className="studio-connect"
              loading={busy}
              disabled={
                preferBridge ? busy : preferBle ? bleDisabled : serialDisabled
              }
              onClick={() =>
                void connect(
                  preferBridge
                    ? "bridge"
                    : preferBle
                      ? "webbluetooth"
                      : "webserial",
                )
              }
            >
              {busy
                ? connecting === "bridge"
                  ? t("connect.connectingBridge")
                  : connecting === "ble"
                    ? t("connect.connectingBle")
                    : t("common.connecting")
                : preferBridge
                  ? t("connect.connectBridge")
                  : preferBle
                    ? t("connect.connectBle")
                    : t("connect.connectEarbuds")}
            </Button>
            <Button
              icon={HardDriveDownload}
              size="lg"
              className="studio-secondary"
              disabled={busy}
              onClick={openFirmware}
            >
              {t("connect.browseFirmware")}
            </Button>
          </div>

          <div className="studio-support">
            {preferBridge ? (
              <span>
                <span className="studio-ready" />
                {t("connect.bridgeDetectedReady", {
                  version: bridgeDetected.version,
                })}
              </span>
            ) : support.supported ? (
              <span>
                <span className="studio-ready" />
                {t("connect.readyInBrowser")}
              </span>
            ) : preferBle ? (
              <span>
                <span className="studio-ready" />
                {t("connect.readyInBleBrowser")}
              </span>
            ) : (
              <span role="status">
                {window.isSecureContext
                  ? t("connect.unsupportedBrowser")
                  : support.reason}
              </span>
            )}
          </div>

          {isIos && !support.supported && !bleSupport.supported && !connectError && (
            <div className="notice mt-4" role="status">
              <Smartphone size={17} className="mt-0.5 flex-none" />
              <div className="min-w-0 flex-1">
                <div className="font-medium">{t("connect.iosBluefyTitle")}</div>
                <p className="mt-0.5 text-[12.5px] text-ink-2">
                  {t("connect.iosBluefyBody")}
                </p>
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <a
                    href="https://apps.apple.com/app/bluefy-web-ble-browser/id1492822055"
                    target="_blank"
                    rel="noreferrer"
                    className="btn btn-secondary btn-sm inline-flex items-center gap-1.5"
                  >
                    <Bluetooth size={13} />
                    {t("connect.iosBluefyCta")}
                  </a>
                </div>
              </div>
            </div>
          )}

          {connectError && (
            <div className="notice notice-bad mt-4" role="alert">
              <TriangleAlert size={17} className="mt-0.5 flex-none" />
              <div className="min-w-0 flex-1">
                <div className="font-medium">{t("connect.couldntConnect")}</div>
                <div className="mt-0.5 text-[13px] break-words whitespace-pre-line">
                  {connectError}
                </div>
                <ReportThisButton
                  className="mt-2.5"
                  source="connect-error"
                  category="connect"
                  message={connectError}
                />
                {(bleSupport.supported || isMacOs) && (
                  <div className="mt-3 border-t border-white/10 pt-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      {bleSupport.supported && (
                        <Button
                          size="sm"
                          variant="secondary"
                          icon={Bluetooth}
                          loading={connecting === "ble"}
                          disabled={bleDisabled}
                          onClick={() => void connect("webbluetooth")}
                        >
                          {connecting === "ble"
                            ? t("connect.connectingBle")
                            : t("connect.tryBle")}
                        </Button>
                      )}
                      {isMacOs && (
                        <Button
                          size="sm"
                          variant="secondary"
                          icon={Terminal}
                          loading={connecting === "bridge"}
                          disabled={busy}
                          onClick={() => void connect("bridge")}
                        >
                          {connecting === "bridge"
                            ? t("connect.connectingBridge")
                            : t("connect.connectBridge")}
                        </Button>
                      )}
                    </div>
                    <p className="mt-1.5 text-[12px] text-ink-3">
                      {isMacOs ? t("connect.macHint") : t("connect.bleHint")}
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}

          {macPickerHint && isMacOs && !connectError && !bridgeNeedsSetup && (
            <div className="notice mt-4" role="status">
              <CircleHelp size={17} className="mt-0.5 flex-none" />
              <div className="min-w-0 flex-1">
                <div className="font-medium">
                  {t("connect.macPickerHintTitle")}
                </div>
                <p className="mt-0.5 text-[12.5px] text-ink-2">
                  {t("connect.macPickerHintBody")}
                </p>
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={Terminal}
                    loading={connecting === "bridge"}
                    disabled={busy}
                    onClick={() => void connect("bridge")}
                  >
                    {connecting === "bridge"
                      ? t("connect.connectingBridge")
                      : t("connect.connectBridge")}
                  </Button>
                  {bleSupport.supported && (
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={Bluetooth}
                      loading={connecting === "ble"}
                      disabled={bleDisabled}
                      onClick={() => void connect("webbluetooth")}
                    >
                      {connecting === "ble"
                        ? t("connect.connectingBle")
                        : t("connect.tryBle")}
                    </Button>
                  )}
                </div>
              </div>
            </div>
          )}

          {bridgeNeedsSetup && (
            <div className="notice mt-4" role="status">
              <Terminal size={17} className="mt-0.5 flex-none" />
              <div className="min-w-0 flex-1">
                <div className="font-medium">{t("connect.bridgeTitle")}</div>
                <p className="mt-0.5 text-[12.5px] text-ink-2">
                  {t("connect.bridgeDesc")}
                </p>
                <div className="mt-2 rounded-lg border border-white/10 bg-black/35 px-2.5 py-2 font-mono text-[11.5px] break-all text-ink-1 select-all">
                  {LOCAL_BRIDGE_INSTALL_CMD}
                </div>
                <div className="mt-2.5 flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={copiedBridge ? Check : Copy}
                    onClick={() => void copyBridgeCmd()}
                  >
                    {copiedBridge
                      ? t("connect.copiedCmd")
                      : t("connect.copyCmd")}
                  </Button>
                  <Button
                    size="sm"
                    icon={Bluetooth}
                    loading={connecting === "bridge"}
                    disabled={busy}
                    onClick={() => void connect("bridge")}
                  >
                    {connecting === "bridge"
                      ? t("common.connecting")
                      : t("connect.retryBridge")}
                  </Button>
                </div>
              </div>
            </div>
          )}

          {bridgeDevices.length > 1 && (
            <div
              className="notice mt-4"
              role="region"
              aria-label={t("connect.chooseBridgeAria")}
            >
              <Bluetooth size={17} className="mt-0.5 flex-none" />
              <div className="min-w-0 flex-1">
                <div className="font-medium">
                  {t("connect.chooseBridgeTitle")}
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {bridgeDevices.map((dev) => (
                    <Button
                      key={dev.id}
                      size="sm"
                      variant="secondary"
                      disabled={busy}
                      onClick={() =>
                        void connect("bridge", { bridgeDeviceId: dev.id })
                      }
                    >
                      {dev.name} · {dev.detail}
                    </Button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="studio-product">
          <div className="studio-art" aria-hidden="true">
            <StudioBackdrop />
            <div className="studio-halo" />
            <img
              src="./buds/studio-pair.webp"
              width={569}
              height={910}
              fetchPriority="high"
              draggable={false}
              alt=""
            />
          </div>
        </div>
      </div>

      <section
        className="studio-pillars"
        aria-label={t("connect.pillarsAria")}
      >
        {PILLARS.map(({ icon: Icon, tone, titleKey, bodyKey }) => (
          <article key={titleKey} className="studio-pillar">
            <span className={`studio-pillar-icon studio-tone-${tone}`}>
              <Icon size={18} strokeWidth={1.75} />
            </span>
            <h2>{t(titleKey)}</h2>
            <p>{t(bodyKey)}</p>
          </article>
        ))}
      </section>

      <section className="studio-setup" aria-labelledby="setup-heading">
        <div className="studio-setup-head">
          <h2 id="setup-heading">{t("connect.beforeYouConnect")}</h2>
          <details>
            <summary>
              <CircleHelp size={15} /> {t("connect.cantFindBuds")}{" "}
              <ChevronDown size={14} />
            </summary>
            <div className="studio-help-body">
              <p>
                {t("connect.helpBody")}
                {isMacOs && ` ${t("connect.helpMac")}`}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={serialDisabled}
                  onClick={() => void connect("webserial", { target: "airoha" })}
                >
                  {t("connect.filterTbOnly")}
                </button>
                {bleSupport.supported && (
                  <button
                    type="button"
                    disabled={bleDisabled}
                    onClick={() => void connect("webbluetooth")}
                  >
                    {connecting === "ble"
                      ? t("connect.connectingBle")
                      : t("connect.connectBle")}
                  </button>
                )}
                {isMacOs && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void connect("bridge")}
                  >
                    {connecting === "bridge"
                      ? t("connect.connectingBridge")
                      : t("connect.connectBridge")}
                  </button>
                )}
              </div>
              {isMacOs && bleSupport.supported && (
                <p className="mt-2 text-[12px] text-ink-3">
                  {t("connect.bleTipMac")}
                </p>
              )}
            </div>
          </details>
        </div>
        <ol>
          <li>
            <Laptop />
            <div>
              <h3>{t("connect.step1Title")}</h3>
              <p>{t("connect.step1Body")}</p>
            </div>
          </li>
          <li>
            <Headphones />
            <div>
              <h3>{t("connect.step2Title")}</h3>
              <p>{t("connect.step2Body")}</p>
            </div>
          </li>
          <li>
            <Smartphone />
            <div>
              <h3>{t("connect.step3Title")}</h3>
              <p>{t("connect.step3Body")}</p>
            </div>
          </li>
        </ol>
      </section>
    </section>
  );
}
