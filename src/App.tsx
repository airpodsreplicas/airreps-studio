import { Suspense, useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  AudioLines,
  Boxes,
  CircleCheck,
  CircleHelp,
  CircleX,
  Download,
  Ellipsis,
  FlaskConical,
  HardDriveDownload,
  Headphones,
  House,
  Info,
  Power,
  SlidersHorizontal,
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
import { ConnectBar } from "./components/ConnectBar";
import { NeedsEarbuds } from "./connect/NeedsEarbuds";
import { ReconnectPill } from "./connect/ReconnectPill";
import { GoalHint } from "./help/GoalHint";
import { useFlashRun } from "./firmware/run";
import { useLiveState } from "./controls/liveState";
import { AttentionSlot } from "./attention/AttentionSlot";
import { Button, Menu, type IconType } from "./components/ui";
import { preloadPair } from "./home/preloadPair";
import { productName } from "./productName";
import { describeSession } from "./deviceView";
import { lazyView, preloadViews, preloadViewsWhenIdle } from "./lazyView";
import { cx, withGap } from "./util";
import { BrandMark } from "./components/BrandMark";
import { LanguageMenu, useI18n, type MessageKey } from "./i18n";
import { useSoundLinks } from "./sound/link";
import { LazyDialog } from "./platform/LazyDialog";
import { PlatformNotices } from "./platform/Notices";
import { SafeArea } from "./platform/SafeArea";
import { followShortcuts, useInstallOffer } from "./platform/install";
import { APP_COMMIT, APP_VERSION } from "./platform/version";
import { ReportFooterLink, ReportHeaderButton, ReportThisButton } from "./report/ReportButtons";
import { ReportHost } from "./report/ReportHost";
import { isS52Page } from "./s52/place";
import { useSetupLinks } from "./setups/link";
import { closeSetup, sheet as setupSheet } from "./setups/state";

const HomeTab = lazyView(() => import("./tabs/HomeTab").then((m) => m.HomeTab));
const ControlsTab = lazyView(() => import("./tabs/ControlsTab").then((m) => m.ControlsTab));
const IdentityTab = lazyView(() => import("./tabs/IdentityTab").then((m) => m.IdentityTab));
const EqTab = lazyView(() => import("./tabs/EqTab").then((m) => m.EqTab));
const FirmwareTab = lazyView(() => import("./tabs/FirmwareTab").then((m) => m.FirmwareTab), { needsAll: true });
const S52Page = lazyView(() => import("./s52/S52Page").then((m) => m.S52Page));
const HelpPages = lazyView(() => import("./help/HelpPages").then((m) => m.HelpPages));
const LabTab = lazyView(() => import("./tabs/LabTab").then((m) => m.LabTab));
const ModelsDrawer = lazyView(() => import("./components/ModelsDrawer").then((m) => m.ModelsDrawer));
const BatteryRecorder = lazyView(() => import("./device/battery").then((m) => m.BatteryRecorder));
const SetupSheet = lazyView(() => import("./setups/SetupSheet").then((m) => m.SetupSheet));

const TABS: Record<TabId, { labelKey: MessageKey; icon: IconType; needsDevice: boolean }> = {
  home: { labelKey: "tabs.home", icon: House, needsDevice: false },
  controls: { labelKey: "tabs.controls", icon: SlidersHorizontal, needsDevice: true },
  eq: { labelKey: "tabs.sound", icon: AudioLines, needsDevice: false },
  firmware: { labelKey: "tabs.firmware", icon: HardDriveDownload, needsDevice: false },
  identity: { labelKey: "tabs.device", icon: Headphones, needsDevice: true },
  lab: { labelKey: "tabs.lab", icon: FlaskConical, needsDevice: false },
  help: { labelKey: "help.title", icon: CircleHelp, needsDevice: false },
};

/** Shared page gutter — wide enough that cards feel substantial on desktop. */
const SHELL = "mx-auto w-full max-w-[1320px] px-4 sm:px-6 lg:px-10";

/** The section the menus mark. The Lab has no place of its own there, it belongs to Device. */
const menuTab = (tab: TabId): TabId => (tab === "lab" ? "identity" : tab);

const percent = (v: number | null) => (v === null ? "–" : String(v));

/** Name and battery of the connected pair, in the header of every section. */
function useHeaderDevice() {
  const { session } = useSession();
  const { t } = useI18n();
  if (!session) return null;
  const view = describeSession(session);
  const { left, right, case: cup, primary } = view.battery;
  const known = left !== null || right !== null || cup !== null;
  const values = view.singleUnit ? [primary ?? left] : [left, right, cup];
  return {
    name: productName(view, t).title,
    demo: session.kind === "demo",
    values: known || primary !== null ? values.map(percent) : [],
    spoken: known
      ? t("header.battery", { left: percent(left), right: percent(right), case: percent(cup) })
      : "",
  };
}

function MoreMenu() {
  const { session, connecting, restarting, disconnect, fotaLock, setModelsOpen, setTab, toast } = useSession();
  const { t } = useI18n();
  const install = useInstallOffer();
  return (
    <Menu
      label={t("header.more")}
      trigger={<Ellipsis size={19} />}
      triggerClassName="icon-btn !size-10"
      items={[
        { icon: CircleHelp, label: t("help.title"), disabled: fotaLock, onSelect: () => setTab("help") },
        { icon: Boxes, label: t("header.compatibleModels"), onSelect: () => setModelsOpen(true) },
        { icon: FlaskConical, label: t("tabs.lab"), disabled: fotaLock, onSelect: () => setTab("lab") },
        ...(install && !session && !connecting && !restarting
          ? [{ icon: Download, label: t("offline.install"), onSelect: install }]
          : []),
        ...(session
          ? [
              {
                icon: Power,
                label: t(session.kind === "demo" ? "header.leaveDemo" : "header.disconnect"),
                disabled: fotaLock,
                onSelect: () => void disconnect(),
              },
            ]
          : []),
      ]}
    >
      <LanguageMenu
        onFailed={() => toast({ tone: "warning", title: t("header.languageFailed"), body: t("header.languageFailedBody") })}
      />
    </Menu>
  );
}

function Header() {
  const { setTab, tab, session, fotaLock, reconnecting } = useSession();
  const { t } = useI18n();
  const device = useHeaderDevice();
  /** Phones: inside a section the header says whose settings these are. */
  const named = device && tab !== "home";
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-canvas/80 backdrop-blur-xl">
      <div className={cx(SHELL, "flex h-14 items-center gap-2 !pe-2 sm:!pe-6 lg:h-16 lg:gap-3 lg:!pe-10")}>
        <button
          type="button"
          className="brand-hover relative flex flex-none cursor-pointer items-center gap-2.5 before:absolute before:-inset-[5px]"
          disabled={fotaLock}
          onClick={() => setTab("home")}
          aria-label={t("header.homeAria")}
        >
          <BrandMark size={30} className="flex-none drop-shadow-[0_4px_12px_rgba(236,100,93,0.28)] lg:!size-[34px]" />
          <span
            translate="no"
            className={cx(
              "text-[16px] font-semibold tracking-[-0.035em] whitespace-nowrap lg:text-[18px]",
              (named || reconnecting) && "max-lg:hidden",
              (session || reconnecting) && "lg:max-[1199px]:hidden",
            )}
          >
            AirReps <span className="font-normal text-[#bababe]">Studio</span>
          </span>
        </button>
        {named && (
          <div className="min-w-0 flex-1 lg:hidden">
            <div className="truncate text-[15px] leading-tight font-semibold">{device.name}</div>
            <div className="mt-0.5 flex items-center gap-2 text-[12px] leading-tight text-ink-3">
              {device.demo && (
                <span data-demo className="flex-none font-medium text-warn">
                  {t("header.demo")}
                </span>
              )}
              {device.values.length > 0 && (
                <span className="truncate tabular-nums" translate="no" aria-label={device.spoken}>
                  {device.values.length === 3
                    ? t("header.batteryShort", { left: device.values[0], right: device.values[1], case: device.values[2] })
                    : `${device.values[0]}%`}
                </span>
              )}
            </div>
          </div>
        )}
        <TabBar />
        <div className={cx("@container flex flex-1 justify-end", named && "max-lg:hidden")}>
          {device && <DevicePill device={device} />}
        </div>
        <ReconnectPill />
        <ReportHeaderButton />
        <MoreMenu />
      </div>
    </header>
  );
}

/** From 1024 px. It gets the room the menu leaves: a long name is cut short, and the battery only shows where it fits. */
function DevicePill({ device }: { device: NonNullable<ReturnType<typeof useHeaderDevice>> }) {
  const { setTab, fotaLock } = useSession();
  const { t } = useI18n();
  return (
    <button
      type="button"
      className="device-pill max-lg:hidden"
      disabled={fotaLock}
      aria-label={[t("header.openHome", { device: device.name }), device.spoken].filter(Boolean).join(". ")}
      onClick={() => setTab("home")}
    >
      {device.demo ? (
        <span data-demo className="flex-none font-medium text-warn">
          {t("header.demo")}
        </span>
      ) : (
        <span className="dot dot-live" />
      )}
      <span className="truncate font-medium">{device.name}</span>
      {device.values.length > 0 && (
        <span translate="no" className="flex-none font-mono text-[12.5px] text-ink-2 @max-[255px]:hidden">
          {device.values.join(" · ")}
        </span>
      )}
    </button>
  );
}

/** From 1024 px the five sections live in the header. */
function TabBar() {
  const { tab, setTab, session, fotaLock } = useSession();
  const { t } = useI18n();
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const onKey = (e: KeyboardEvent) => {
    if (fotaLock || (e.key !== "ArrowRight" && e.key !== "ArrowLeft")) return;
    const at = Math.max(MAIN_TAB_IDS.indexOf(menuTab(tab)), 0);
    const next = MAIN_TAB_IDS[(at + (e.key === "ArrowRight" ? 1 : -1) + MAIN_TAB_IDS.length) % MAIN_TAB_IDS.length];
    e.preventDefault();
    setTab(next);
    refs.current[next]?.focus();
  };
  return (
    <nav
      role="tablist"
      aria-label={t("tabs.sectionsAria")}
      onKeyDown={onKey}
      className="ms-3 flex gap-0.5 max-lg:hidden"
    >
      {MAIN_TAB_IDS.map((id) => {
        const item = TABS[id];
        const Icon = item.icon;
        const selected = menuTab(tab) === id;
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
            aria-controls={selected ? `panel-${tab}` : undefined}
            tabIndex={selected || (!MAIN_TAB_IDS.includes(menuTab(tab)) && id === "home") ? 0 : -1}
            className={cx("tab cursor-pointer", item.needsDevice && !session && !selected && "opacity-60", frozen && "cursor-not-allowed !opacity-40")}
            disabled={frozen}
            title={frozen ? t("tabs.fotaLockHint") : undefined}
            onClick={() => setTab(id)}
          >
            <Icon size={16} />
            {t(item.labelKey)}
          </button>
        );
      })}
    </nav>
  );
}

/** Below 1024 px: the sections within thumb reach, like a native app. */
function MobileTabBar() {
  const { tab, setTab, session, fotaLock } = useSession();
  const { t } = useI18n();
  return (
    <nav aria-label={t("tabs.mobileNavAria")} className="mobile-tabbar lg:hidden">
      {MAIN_TAB_IDS.map((id) => {
        const item = TABS[id];
        const Icon = item.icon;
        const selected = menuTab(tab) === id;
        const frozen = fotaLock && id !== "firmware";
        return (
          <button
            key={id}
            type="button"
            aria-current={selected ? "page" : undefined}
            disabled={frozen}
            title={frozen ? t("tabs.fotaLockHint") : undefined}
            className={cx("mobile-tab", item.needsDevice && !session && !selected && "mobile-tab-locked")}
            onClick={() => setTab(id)}
          >
            <span className="mobile-tab-icon">
              <Icon size={20} strokeWidth={selected ? 2.1 : 1.8} />
            </span>
            <span className="mobile-tab-label">{t(item.labelKey)}</span>
          </button>
        );
      })}
    </nav>
  );
}

/** Holds the space of a section while its code arrives, and says so when that takes a while. */
function TabSkeleton() {
  const { t } = useI18n();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), 2000);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <div className="relative grid gap-6">
      <div aria-hidden="true" className="card skeleton h-56" />
      <div aria-hidden="true" className="card skeleton h-72" />
      <p role="status" className="absolute inset-x-0 top-0 grid h-56 place-items-center">
        {slow && <span className="boot-line">{t("offline.sectionLoading")}</span>}
      </p>
    </div>
  );
}

function TabPanel() {
  const { tab, section, session } = useSession();
  const { t } = useI18n();
  const panel = useRef<HTMLDivElement>(null);
  // The button that connected them is gone. Go on here instead of from the top of the page.
  const connection = session && session.kind !== "demo" ? session.id : null;
  useEffect(() => {
    if (connection !== null && document.activeElement === document.body) {
      panel.current?.focus({ preventScroll: true });
    }
  }, [connection]);
  // So is what was pressed to open another page, where that page does not take the focus itself.
  const place = `${tab} ${section ?? ""}`;
  const shown = useRef(place);
  useEffect(() => {
    if (shown.current === place) return;
    shown.current = place;
    if (document.activeElement === document.body) panel.current?.focus({ preventScroll: true });
  }, [place]);
  const run = useFlashRun();
  // An update that waits for the earbuds has its own button to connect them again.
  const updateWaits = tab === "firmware" && run !== null;
  const item = TABS[tab];
  const label = t(item.labelKey);
  let content;
  if (isS52Page(tab, section)) {
    // It has a way to connect of its own, at the step that needs it.
    content = <S52Page />;
  } else if (tab === "home") {
    content = session ? <HomeTab /> : <ConnectPanel />;
  } else if (item.needsDevice && !session) {
    content = <NeedsEarbuds icon={item.icon} section={label} />;
  } else {
    content = (
      <>
        {!session && (tab === "eq" || tab === "firmware" || tab === "lab") && !updateWaits && <ConnectBar hint={t(`bar.${tab}`)} />}
        {tab === "controls" ? (
          <ControlsTab />
        ) : tab === "identity" ? (
          <IdentityTab />
        ) : tab === "eq" ? (
          <EqTab />
        ) : tab === "firmware" ? (
          <FirmwareTab />
        ) : tab === "help" ? (
          <HelpPages />
        ) : (
          <LabTab />
        )}
      </>
    );
  }
  const inTabs = MAIN_TAB_IDS.includes(tab);
  return (
    <div
      ref={panel}
      tabIndex={-1}
      data-section
      role={inTabs ? "tabpanel" : undefined}
      id={`panel-${tab}`}
      aria-label={label}
      key={tab}
      className="grid min-w-0 grid-cols-1 gap-3 outline-none sm:gap-5"
    >
      <SafeArea resetKey={`${tab} ${session?.id ?? 0}`}>
        <Suspense fallback={<TabSkeleton />}>{content}</Suspense>
      </SafeArea>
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
        "toasts pointer-events-none fixed inset-x-0 bottom-0 z-[60] flex flex-col items-center gap-2 p-4 sm:items-end sm:p-6",
        aboveTabBar && "max-lg:bottom-[calc(64px+var(--action-bar,0px)+env(safe-area-inset-bottom))] max-lg:pb-3",
      )}
      aria-live="polite"
    >
      {toasts.map((item) => {
        const { icon: Icon, cls } = TOAST_ICON[item.tone];
        return (
          <div
            key={item.id}
            // The list around it is read out already. Said twice, a screen reader reads it twice.
            role={item.tone === "error" ? "alert" : undefined}
            data-tone={item.tone}
            className="card rise pointer-events-auto flex w-full max-w-[380px] items-start gap-3 !rounded-2xl px-4 py-3 !shadow-[0_18px_40px_-12px_rgba(0,0,0,0.8)]"
          >
            <Icon size={18} className={cx("mt-px flex-none", cls)} />
            <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              <div className="text-[13.5px] font-medium">{item.title}</div>
              {item.body && (
                <div className="mt-0.5 text-[12.5px] leading-snug text-ink-3">
                  {item.body}
                </div>
              )}
              {item.action && (
                <Button
                  size="sm"
                  className="mt-2"
                  onClick={() => {
                    dismissToast(item.id);
                    item.action!.run();
                  }}
                >
                  {item.action.label}
                </Button>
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
              className="icon-btn relative !size-6 before:absolute before:-inset-2"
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
    connecting,
    modelsOpen,
    setModelsOpen,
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
  useLiveState();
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
    // Only browsers with an AI agent of their own have this; nobody else fetches the tools.
    if (!("modelContext" in document) && !("modelContext" in navigator)) return;
    let cleanup: (() => void) | null = null;
    let gone = false;
    void import("./lib/webmcp")
      .then(({ registerWebMcpTools }) => {
        if (gone) return;
        cleanup = registerWebMcpTools({
          getSession: () => mcpStateRef.current.session,
          isFotaLocked: () => mcpStateRef.current.fotaLock,
          setYfySettings: (s) => mcpStateRef.current.setSettings(s),
          patchHlSettings: (p) => mcpStateRef.current.patchHlSettings(p),
          patchHrSettings: (p) => mcpStateRef.current.patchHrSettings(p),
          patchBluetrumSettings: (p) => mcpStateRef.current.patchBluetrumSettings(p),
          patchYfyInfo: (p) => mcpStateRef.current.patchInfo(p),
        }).cleanup;
      })
      .catch(() => {});
    return () => {
      gone = true;
      cleanup?.();
    };
  }, []);
  useEffect(preloadViewsWhenIdle, []);
  useSoundLinks(() => setTab("eq"));
  useEffect(() => followShortcuts(({ tab, section }) => setTab(tab, section)), [setTab]);
  // Connecting takes a few seconds anyway, and what comes next needs every section.
  useEffect(() => {
    if (!connecting) return;
    void preloadViews();
    preloadPair();
  }, [connecting]);
  useSetupLinks();
  const setupOpen = setupSheet.use().open;
  const start = !session && tab === "home";
  return (
    <>
      <Header />
      <div className="overflow-x-clip">
        <main className={cx(SHELL, "grid grid-cols-1 gap-3 pb-12 sm:gap-5", !start && "pt-3 sm:pt-6")}>
          <PlatformNotices />
          <GoalHint />
          <AttentionSlot />
          <TabPanel />
        </main>
      </div>
      <footer
        className={cx(SHELL, "pb-10 text-[12px] leading-relaxed text-ink-3")}
      >
        <div className="divider mb-5" />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span>
            {withGap(t("footer.disclaimer"))}
            {/* Lets people see whether they already have a fix, without asking. */}
            <span className="whitespace-nowrap" translate="no">
              {t("footer.version", {
                version: APP_COMMIT ? `${APP_VERSION} (${APP_COMMIT})` : APP_VERSION,
              })}
            </span>
          </span>
          <div className="flex flex-wrap items-center gap-x-4">
            <ReportFooterLink />
            <button
              type="button"
              disabled={fotaLock}
              onClick={() => setTab("lab")}
              className="inline-flex min-h-10 items-center gap-1.5 text-ink-2 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
            >
              <FlaskConical size={12} /> {t("tabs.lab")}
            </button>
            <a
              href="https://github.com/airpodsreplicas/airreps-studio"
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-10 items-center text-ink-2 hover:text-ink"
            >
              {t("footer.sourceOnGithub")}
            </a>
          </div>
        </div>
      </footer>
      {!start && (
        <>
          {/* Room for the phone tab bar under the footer. */}
          <div aria-hidden="true" className="h-[calc(64px+env(safe-area-inset-bottom))] lg:hidden" />
          <MobileTabBar />
        </>
      )}
      <LazyDialog open={modelsOpen} onClose={() => setModelsOpen(false)}>
        <ModelsDrawer />
      </LazyDialog>
      <LazyDialog open={setupOpen} onClose={closeSetup}>
        <SetupSheet />
      </LazyDialog>
      {session && (
        <Suspense fallback={null}>
          <BatteryRecorder />
        </Suspense>
      )}
      <Toasts aboveTabBar={!start} />
    </>
  );
}

export default function App() {
  return (
    <SessionProvider>
      <SafeArea wholePage>
        <Shell />
      </SafeArea>
      {/* Outside, so that a crash of the page can still be reported. */}
      <ReportHost />
    </SessionProvider>
  );
}
