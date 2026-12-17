import { ArrowRight, Check, CircleHelp, Sparkles, X } from "lucide-react";
import { useSession, type Session } from "../session";
import { describeSession } from "../deviceView";
import { uiDeviceKey } from "../lib/deviceKey";
import { deriveCapabilities, type CapabilityId, type CapabilityItem } from "../lib/capabilities";
import { useSetupGuide } from "../setupGuideStore";
import { useI18n, type MessageKey } from "../i18n";
import { Button, Card } from "./ui";

const CAP_KEYS: Record<CapabilityId, { title: MessageKey; desc: MessageKey }> = {
  noise: { title: "setup.cap.noise", desc: "setup.cap.noiseDesc" },
  popup: { title: "setup.cap.popup", desc: "setup.cap.popupDesc" },
  gestures: { title: "setup.cap.gestures", desc: "setup.cap.gesturesDesc" },
  inEar: { title: "setup.cap.inEar", desc: "setup.cap.inEarDesc" },
  eq: { title: "setup.cap.eq", desc: "setup.cap.eqDesc" },
  findMe: { title: "setup.cap.findMe", desc: "setup.cap.findMeDesc" },
  battery: { title: "setup.cap.battery", desc: "setup.cap.batteryDesc" },
  identity: { title: "setup.cap.identity", desc: "setup.cap.identityDesc" },
  firmware: { title: "setup.cap.firmware", desc: "setup.cap.firmwareDesc" },
  personalSound: { title: "setup.cap.personalSound", desc: "setup.cap.personalSoundDesc" },
};

const TARGET_KEYS: Record<CapabilityItem["target"], MessageKey> = {
  controls: "tabs.controls",
  eq: "tabs.eq",
  identity: "tabs.identity",
  firmware: "tabs.firmware",
  hero: "setup.deviceCard",
};

export function capabilitiesForSession(session: Session): CapabilityItem[] {
  const view = describeSession(session);
  return deriveCapabilities({
    chipset: session.chipset,
    model: view.model,
    yfy:
      session.chipset === "yfy"
        ? { inEarDetectionSupported: session.settings.inEarDetectionSupported }
        : null,
  });
}

function useDeviceGuide() {
  const { session } = useSession();
  const key = session ? uiDeviceKey(session, describeSession(session)) : null;
  return { session, ...useSetupGuide(key) };
}

/** Small link that reopens the overview once it was dismissed. */
export function SetupGuideReopenLink() {
  const { session, open, reopen } = useDeviceGuide();
  const { t } = useI18n();
  if (!session || open) return null;
  return (
    <button
      type="button"
      onClick={() => {
        reopen();
        requestAnimationFrame(() =>
          document.getElementById("setup-guide")?.scrollIntoView({ block: "nearest" }),
        );
      }}
      className="ml-1 inline-flex flex-none items-center gap-1 text-ink-3 underline-offset-2 hover:text-ink-2 hover:underline"
    >
      <CircleHelp size={13} />
      <span className="hidden sm:inline">{t("setup.reopen")}</span>
      <span className="sr-only sm:hidden">{t("setup.reopen")}</span>
    </button>
  );
}

/** First-run overview of what the connected pair supports, with jump links. */
export function SetupGuide() {
  const { session, open, dismiss } = useDeviceGuide();
  const { setTab, fotaLock } = useSession();
  const { t } = useI18n();
  if (!session || !open || fotaLock) return null;

  const view = describeSession(session);
  const items = capabilitiesForSession(session);
  const available = items.filter((i) => i.available && !i.optional);
  const missing = items.filter((i) => !i.available);
  const optional = items.filter((i) => i.optional && i.available);

  const jump = (item: CapabilityItem) => {
    if (item.target === "hero") {
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    setTab(item.target);
    requestAnimationFrame(() =>
      document.getElementById("studio-tools")?.scrollIntoView({ behavior: "smooth" }),
    );
  };

  return (
    <div id="setup-guide" className="scroll-mt-20">
      <Card
        icon={Sparkles}
        eyebrow={t("setup.eyebrow")}
        title={t("setup.title", { model: view.modelName })}
        actions={
          <Button
            size="sm"
            variant="ghost"
            icon={X}
            onClick={dismiss}
            aria-label={t("setup.dismissAria")}
            title={t("setup.dismissAria")}
            className="!px-2"
          />
        }
      >
        <p className="mb-4 max-w-2xl text-[13px] leading-relaxed text-ink-3">{t("setup.intro")}</p>
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {available.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => jump(item)}
                className="group well flex h-full w-full items-start gap-3 px-3.5 py-3 text-left transition-colors hover:border-line-strong"
              >
                <span className="mt-px grid size-5 flex-none place-items-center rounded-full bg-ok/15 text-ok">
                  <Check size={12} strokeWidth={3} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13.5px] font-medium text-ink">
                    {t(CAP_KEYS[item.id].title)}
                  </span>
                  <span className="mt-0.5 block text-[12.5px] leading-snug text-ink-3">
                    {t(CAP_KEYS[item.id].desc)}
                  </span>
                </span>
                <span className="mt-0.5 inline-flex flex-none items-center gap-1 text-[11.5px] text-ink-3 group-hover:text-ink-2">
                  {t(TARGET_KEYS[item.target])}
                  <ArrowRight size={12} />
                </span>
              </button>
            </li>
          ))}
        </ul>

        {optional.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => jump(item)}
            className="group mt-3 flex w-full items-center gap-3 rounded-[14px] border border-coral/25 bg-coral/[0.06] px-3.5 py-3 text-left transition-colors hover:border-coral/45"
          >
            <span className="grid size-5 flex-none place-items-center rounded-full border border-coral/40 text-coral">
              <Sparkles size={11} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-2 text-[13.5px] font-medium text-ink">
                {t(CAP_KEYS[item.id].title)}
                <span className="badge badge-coral">{t("setup.optional")}</span>
              </span>
              <span className="mt-0.5 block text-[12.5px] leading-snug text-ink-3">
                {t(CAP_KEYS[item.id].desc)}
              </span>
            </span>
            <span className="inline-flex flex-none items-center gap-1 text-[11.5px] text-ink-2">
              {t(TARGET_KEYS[item.target])}
              <ArrowRight size={12} />
            </span>
          </button>
        ))}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[12px] text-ink-3">
            {missing.length > 0 &&
              t("setup.notOnThisPair", {
                items: missing.map((i) => t(CAP_KEYS[i.id].title)).join(", "),
              })}
          </p>
          <Button size="sm" variant="secondary" onClick={dismiss}>
            {t("setup.dismiss")}
          </Button>
        </div>
      </Card>
    </div>
  );
}
