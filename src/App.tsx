import { useEffect, useRef, type KeyboardEvent } from "react";
import {
  Boxes,
  CircleCheck,
  CircleX,
  FlaskConical,
  Fingerprint,
  HardDriveDownload,
  Info,
  SlidersHorizontal,
  SlidersVertical,
  TriangleAlert,
  X,
} from "lucide-react";
import {
  MAIN_TAB_IDS,
  SessionProvider,
  useSession,
  type TabId,
  type ToastTone,
} from "./session";
import { ConnectPanel } from "./components/ConnectPanel";
import { DeviceHero } from "./components/DeviceHero";
import { SetupGuide } from "./components/SetupGuide";
import { ModelsDrawer } from "./components/ModelsDrawer";
import { QcCardModal } from "./components/QcCard";
import { EmptyState, type IconType } from "./components/ui";
import { ControlsTab } from "./tabs/ControlsTab";
import { IdentityTab } from "./tabs/IdentityTab";
import { EqTab } from "./tabs/EqTab";
import { FirmwareTab } from "./tabs/FirmwareTab";
import { LabTab } from "./tabs/LabTab";
import { cx } from "./util";
import { BrandMark } from "./components/BrandMark";
import { LanguageToggle, useI18n, type MessageKey } from "./i18n";
import { registerWebMcpTools } from "./lib/webmcp";
import {
  ReportFooterLink,
  ReportHeaderButton,
  ReportHost,
  ReportThisButton,
} from "./report/ReportDialog";

const TABS: Record<
  TabId,
  { labelKey: MessageKey; icon: IconType; needsDevice: boolean }
> = {
  controls: { labelKey: "tabs.controls", icon: SlidersHorizontal, needsDevice: true },
  eq: { labelKey: "tabs.eq", icon: SlidersVertical, needsDevice: false },
  identity: { labelKey: "tabs.identity", icon: Fingerprint, needsDevice: true },
  firmware: { labelKey: "tabs.firmware", icon: HardDriveDownload, needsDevice: false },
  lab: { labelKey: "tabs.lab", icon: FlaskConical, needsDevice: false },
};

/** Shared page gutter — wide enough that cards feel substantial on desktop. */
const SHELL = "mx-auto w-full max-w-[1320px] px-4 sm:px-6 lg:px-10";

function OfflineTools() {
  const { setTab, tab } = useSession();
  const { t } = useI18n();
  return (
    <nav aria-label={t("header.studioTools")} className="flex items-center gap-6">
      {(["eq", "firmware"] as const).map((id) => (
        <button
          key={id}
          type="button"
          className="cursor-pointer py-2 text-[14px] text-[#c5c6ca] hover:text-white aria-pressed:text-white"
          aria-pressed={tab === id}
          onClick={() => {
            setTab(id);
            requestAnimationFrame(() =>
              document.getElementById("studio-tools")?.scrollIntoView(),
            );
          }}
        >
          {t(TABS[id].labelKey)}
        </button>
      ))}
    </nav>
  );
}

function Header() {
  const { session, setModelsOpen, setTab, fotaLock } = useSession();
  const { t } = useI18n();
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-canvas/75 backdrop-blur-xl">
      <div className={cx(SHELL, "flex h-14 items-center gap-1.5 sm:h-16 sm:gap-3")}>
        <button
          type="button"
          className="brand-hover flex min-w-0 cursor-pointer items-center gap-2 sm:gap-2.5"
          disabled={fotaLock}
          onClick={() => {
            setTab("controls");
            window.scrollTo({ top: 0 });
          }}
          aria-label={t("header.homeAria")}
        >
          <BrandMark
            size={36}
            className="drop-shadow-[0_4px_12px_rgba(236,100,93,0.28)]"
          />
          <span className="text-[15.5px] font-semibold tracking-[-0.035em] whitespace-nowrap sm:text-[18px]">
            AirReps <span className="font-normal text-[#bababe]">Studio</span>
          </span>
        </button>
        <div className="flex-1" />
        {!session && (
          <div className="hidden items-center gap-6 sm:flex">
            <OfflineTools />
            <span className="h-4 w-px bg-line-strong" />
          </div>
        )}
        {session && (
          <span
            className={cx(
              "badge hidden sm:inline-flex",
              session.kind === "demo" ? "badge-warn" : "badge-ok",
            )}
            aria-live="polite"
          >
            {session.kind === "demo" ? (
              t("header.demoMode")
            ) : (
              <>
                <span className="dot dot-live" /> {t("header.connected")} ·{" "}
                {session.chipset === "huilian"
                  ? t("chipset.huilian")
                  : session.chipset === "hr"
                    ? t("chipset.hr")
                    : session.chipset === "bluetrum"
                      ? t("chipset.bluetrum")
                      : t("chipset.tigerbuilder")}
              </>
            )}
          </span>
        )}
        <button
          type="button"
          className="btn btn-ghost btn-sm max-[419px]:!px-2"
          aria-label={t("header.compatibleModels")}
          onClick={() => setModelsOpen(true)}
        >
          <Boxes size={15} />{" "}
          <span className="hidden sm:inline">{t("header.compatibleModels")}</span>
          <span className="hidden min-[420px]:inline sm:hidden">{t("header.modelsShort")}</span>
        </button>
        <ReportHeaderButton />
        <LanguageToggle />
      </div>
    </header>
  );
}

function TabBar() {
  const { tab, setTab, session, fotaLock } = useSession();
  const { t } = useI18n();
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const onKey = (e: KeyboardEvent) => {
    if (fotaLock) return;
    const i = MAIN_TAB_IDS.indexOf(tab);
    let next: number | null = null;
    if (e.key === "ArrowRight")
      next = (Math.max(i, 0) + 1) % MAIN_TAB_IDS.length;
    if (e.key === "ArrowLeft")
      next = (Math.max(i, 0) - 1 + MAIN_TAB_IDS.length) % MAIN_TAB_IDS.length;
    if (next !== null) {
      e.preventDefault();
      setTab(MAIN_TAB_IDS[next]);
      refs.current[MAIN_TAB_IDS[next]]?.focus();
    }
  };
  const inLab = tab === "lab";
  return (
    <div className="hidden items-center gap-3 sm:flex">
      <nav
        role="tablist"
        aria-label={t("tabs.sectionsAria")}
        onKeyDown={onKey}
        className="no-scrollbar flex min-w-0 flex-1 gap-1 overflow-x-auto rounded-[16px] border border-line bg-surface/70 p-1 sm:flex-none"
      >
        {MAIN_TAB_IDS.map((id) => {
          const item = TABS[id];
          const Icon = item.icon;
          const locked = item.needsDevice && !session;
          const selected = tab === id;
          const frozen = fotaLock && id !== "firmware";
          return (
            <button
              key={id}
              ref={(el) => {
                refs.current[id] = el;
              }}
              type="button"
              role="tab"
              id={`tab-${id}`}
              aria-selected={selected}
              aria-controls={`panel-${id}`}
              tabIndex={selected || (inLab && id === "controls") ? 0 : -1}
              className={cx(
                "tab flex-1 justify-center !px-2 !text-[13px] sm:flex-none sm:!px-3.5 sm:!text-[14px]",
                locked && !selected && "opacity-60",
                frozen && "cursor-not-allowed !opacity-40",
              )}
              disabled={frozen}
              title={frozen ? t("tabs.fotaLockHint") : undefined}
              onClick={() => setTab(id)}
            >
              <Icon size={16} className="hidden sm:block" />
              {t(item.labelKey)}
            </button>
          );
        })}
      </nav>
      <div className="hidden flex-1 sm:block" />
      <button
        type="button"
        disabled={fotaLock}
        aria-pressed={inLab}
        aria-label={t("tabs.lab")}
        title={t("tabs.labTitle")}
        onClick={() => setTab(inLab ? "controls" : "lab")}
        className={cx(
          "btn btn-sm flex-none",
          inLab
            ? "border border-teal/40 bg-teal/[0.12] text-[#9bd6e6]"
            : "btn-ghost text-ink-3 hover:text-ink-2",
        )}
      >
        <FlaskConical size={14} />
        <span className="hidden sm:inline">{t("tabs.labShort")}</span>
      </button>
    </div>
  );
}

/** Short labels for the phone tab bar, where five items share one row. */
const MOBILE_LABEL: Partial<Record<TabId, MessageKey>> = {
  eq: "tabs.eqShort",
  lab: "tabs.labShort",
};

/**
 * Phones: the sections live in a bottom tab bar within thumb reach, like a native iOS
 * app, instead of a scrolling strip under the device card. Hidden from 640 px up.
 */
function MobileTabBar() {
  const { tab, setTab, session, fotaLock } = useSession();
  const { t } = useI18n();
  const ids: TabId[] = [...MAIN_TAB_IDS, "lab"];
  return (
    <nav aria-label={t("tabs.mobileNavAria")} className="mobile-tabbar sm:hidden">
      {ids.map((id) => {
        const item = TABS[id];
        const Icon = item.icon;
        const selected = tab === id;
        const locked = item.needsDevice && !session;
        const frozen = fotaLock && id !== "firmware";
        return (
          <button
            key={id}
            type="button"
            aria-current={selected ? "page" : undefined}
            aria-label={t(item.labelKey)}
            disabled={frozen}
            title={frozen ? t("tabs.fotaLockHint") : undefined}
            className={cx("mobile-tab", locked && !selected && "mobile-tab-locked")}
            onClick={() => {
              setTab(id);
              const tools = document.getElementById("studio-tools");
              // Start the new section at its top when the old one was scrolled past.
              if (tools && tools.getBoundingClientRect().top < 0) {
                requestAnimationFrame(() => tools.scrollIntoView({ block: "start" }));
              }
            }}
          >
            <span className="mobile-tab-icon">
              <Icon size={20} strokeWidth={selected ? 2.1 : 1.8} />
            </span>
            <span className="mobile-tab-label" aria-hidden="true">
              {t(MOBILE_LABEL[id] ?? item.labelKey)}
            </span>
          </button>
        );
      })}
    </nav>
  );
}

function TabPanel() {
  const { tab, session } = useSession();
  const { t } = useI18n();
  const item = TABS[tab];
  const label = t(item.labelKey);
  let content;
  if (item.needsDevice && !session) {
    content = (
      <EmptyState
        icon={item.icon}
        title={t("tabs.needsDeviceTitle", { tab: label })}
        body={t("tabs.needsDeviceBody")}
      />
    );
  } else {
    content =
      tab === "controls" ? (
        <ControlsTab />
      ) : tab === "identity" ? (
        <IdentityTab />
      ) : tab === "eq" ? (
        <EqTab />
      ) : tab === "firmware" ? (
        <FirmwareTab />
      ) : (
        <LabTab />
      );
  }
  return (
    <div
      role="tabpanel"
      id={`panel-${tab}`}
      aria-labelledby={tab === "lab" ? undefined : `tab-${tab}`}
      aria-label={tab === "lab" ? t("tabs.lab") : undefined}
      key={tab}
    >
      {content}
    </div>
  );
}

const TOAST_ICON: Record<ToastTone, { icon: IconType; cls: string }> = {
  success: { icon: CircleCheck, cls: "text-ok" },
  error: { icon: CircleX, cls: "text-bad" },
  warning: { icon: TriangleAlert, cls: "text-warn" },
  info: { icon: Info, cls: "text-teal" },
};

function Toasts({ aboveTabBar }: { aboveTabBar: boolean }) {
  const { toasts, dismissToast } = useSession();
  const { t } = useI18n();
  return (
    <div
      className={cx(
        "pointer-events-none fixed inset-x-0 bottom-0 z-[60] flex flex-col items-center gap-2 p-4 sm:items-end sm:p-6",
        aboveTabBar && "max-sm:bottom-[calc(64px+env(safe-area-inset-bottom))] max-sm:pb-3",
      )}
      aria-live="polite"
    >
      {toasts.map((item) => {
        const { icon: Icon, cls } = TOAST_ICON[item.tone];
        return (
          <div
            key={item.id}
            role={item.tone === "error" ? "alert" : "status"}
            className="card rise pointer-events-auto flex w-full max-w-[380px] items-start gap-3 !rounded-2xl px-4 py-3 !shadow-[0_18px_40px_-12px_rgba(0,0,0,0.8)]"
          >
            <Icon size={18} className={cx("mt-px flex-none", cls)} />
            <div className="min-w-0 flex-1">
              <div className="text-[13.5px] font-medium">{item.title}</div>
              {item.body && (
                <div className="mt-0.5 text-[12.5px] leading-snug text-ink-3">
                  {item.body}
                </div>
              )}
              {item.tone === "error" && (
                <ReportThisButton
                  variant="link"
                  className="mt-1.5"
                  source="toast"
                  message={[item.title, item.body].filter(Boolean).join(": ")}
                  onOpen={() => dismissToast(item.id)}
                />
              )}
            </div>
            <button
              type="button"
              className="icon-btn !size-6"
              aria-label={t("common.dismiss")}
              onClick={() => dismissToast(item.id)}
            >
              <X size={13} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

function Shell() {
  const {
    session,
    setTab,
    tab,
    fotaLock,
    setSettings,
    patchHlSettings,
    patchHrSettings,
    patchBluetrumSettings,
    patchInfo,
  } = useSession();
  const { t } = useI18n();
  const mcpStateRef = useRef({
    session,
    fotaLock,
    setSettings,
    patchHlSettings,
    patchHrSettings,
    patchBluetrumSettings,
    patchInfo,
  });
  mcpStateRef.current = {
    session,
    fotaLock,
    setSettings,
    patchHlSettings,
    patchHrSettings,
    patchBluetrumSettings,
    patchInfo,
  };
  useEffect(() => {
    const reg = registerWebMcpTools({
      getSession: () => mcpStateRef.current.session,
      isFotaLocked: () => mcpStateRef.current.fotaLock,
      setYfySettings: (s) => mcpStateRef.current.setSettings(s),
      patchHlSettings: (p) => mcpStateRef.current.patchHlSettings(p),
      patchHrSettings: (p) => mcpStateRef.current.patchHrSettings(p),
      patchBluetrumSettings: (p) => mcpStateRef.current.patchBluetrumSettings(p),
      patchYfyInfo: (p) => mcpStateRef.current.patchInfo(p),
    });
    return () => reg.cleanup();
  }, []);
  const home = !session && tab === "controls";
  return (
    <>
      <Header />
      <div className="overflow-x-clip">
        <main
          className={cx(
            SHELL,
            "grid grid-cols-1 gap-6 pb-12",
            session && "pt-6 sm:pt-8",
          )}
        >
          {session ? <DeviceHero /> : <ConnectPanel />}
          {session && <SetupGuide />}
          {home ? (
            <div className="sm:hidden">
              <OfflineTools />
            </div>
          ) : (
            <div
              id="studio-tools"
              className="grid min-w-0 scroll-mt-20 grid-cols-1 gap-6"
            >
              <TabBar />
              <TabPanel />
            </div>
          )}
        </main>
      </div>
      <footer
        className={cx(SHELL, "pb-10 text-[12px] leading-relaxed text-ink-3")}
      >
        <div className="divider mb-5" />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span>{t("footer.disclaimer")}</span>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <ReportFooterLink />
            <button
              type="button"
              disabled={fotaLock}
              onClick={() => {
                setTab("lab");
                requestAnimationFrame(() =>
                  document.getElementById("studio-tools")?.scrollIntoView(),
                );
              }}
              className="inline-flex items-center gap-1.5 text-ink-2 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
            >
              <FlaskConical size={12} /> {t("tabs.lab")}
            </button>
            <a
              href="https://github.com/airpodsreplicas/airreps-studio"
              target="_blank"
              rel="noreferrer"
              className="text-ink-2 hover:text-ink"
            >
              {t("footer.sourceOnGithub")}
            </a>
          </div>
        </div>
      </footer>
      {!home && (
        <>
          {/* Room for the phone tab bar under the footer. */}
          <div aria-hidden="true" className="h-[calc(64px+env(safe-area-inset-bottom))] sm:hidden" />
          <MobileTabBar />
        </>
      )}
      <ModelsDrawer />
      <QcCardModal />
      <ReportHost />
      <Toasts aboveTabBar={!home} />
    </>
  );
}

export default function App() {
  return (
    <SessionProvider>
      <Shell />
    </SessionProvider>
  );
}
