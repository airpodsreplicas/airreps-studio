import { Check, Minus } from "lucide-react";
import { useSession } from "../session";
import { SUPPORTED_MODELS, type AirRepsModelSpec, type ChipsetFamily } from "../lib/models";
import { Drawer } from "./ui";
import { CHIP_THEME, ChipBadge, ChipLogo, ModelIcon } from "./Chipset";
import { describeSession } from "../deviceView";
import { cx } from "../util";
import { useI18n, type MessageKey } from "../i18n";

const CAPS: Array<{ key: keyof Omit<AirRepsModelSpec["capabilities"], "liveTranslationNote">; labelKey: MessageKey }> = [
  { key: "popup", labelKey: "models.capPopup" },
  { key: "serial", labelKey: "models.capSerial" },
  { key: "eq10Band", labelKey: "models.capEq" },
  { key: "empMultipoint", labelKey: "models.capMultipoint" },
  { key: "ancControls", labelKey: "models.capAnc" },
  { key: "stemRemap", labelKey: "models.capStem" },
  { key: "fota", labelKey: "models.capFota" },
  { key: "findMe", labelKey: "models.capFindMe" },
];

const STATUS: Record<AirRepsModelSpec["status"], { labelKey: MessageKey; cls: string }> = {
  supported: { labelKey: "models.statusSupported", cls: "badge-ok" },
  beta: { labelKey: "models.statusBeta", cls: "" },
  planned: { labelKey: "models.statusPlanned", cls: "" },
};

const GROUPS: Array<{ family: ChipsetFamily; blurbKey: MessageKey; nameKey: MessageKey }> = [
  { family: "airoha-yfy", blurbKey: "models.groupTbBlurb", nameKey: "chipset.tigerbuilder" },
  { family: "huilian", blurbKey: "models.groupHlBlurb", nameKey: "chipset.huilian" },
  { family: "airoha-hr", blurbKey: "models.groupHrBlurb", nameKey: "chipset.hr" },
  { family: "bluetrum", blurbKey: "models.groupBtBlurb", nameKey: "chipset.bluetrum" },
];

export function ModelsDrawer() {
  const { modelsOpen, setModelsOpen, session } = useSession();
  const { t } = useI18n();
  const current = session ? describeSession(session).model : null;

  return (
    <Drawer open={modelsOpen} onClose={() => setModelsOpen(false)} title={t("models.title")}>
      <p className="mb-5 text-[13.5px] leading-relaxed text-ink-2">
        {t("models.intro")}
      </p>
      <div className="mb-6 flex flex-wrap gap-2">
        {GROUPS.map((g) => (
          <ChipBadge key={g.family} family={g.family} label={t(g.nameKey)} />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-7">
        {GROUPS.map((g) => {
          const theme = CHIP_THEME[g.family];
          const models = SUPPORTED_MODELS.filter((m) => m.chipset === g.family);
          if (models.length === 0) return null;
          return (
            <section key={g.family}>
              <header className="mb-3 flex items-center gap-2.5">
                <ChipLogo family={g.family} size={26} />
                <div className="min-w-0">
                  <h3 className="text-[14px] font-semibold" style={{ color: theme.text }}>
                    {t(g.nameKey)}
                  </h3>
                  <p className="text-[11.5px] leading-snug text-ink-3">{t(g.blurbKey)}</p>
                </div>
              </header>
              <div className="grid grid-cols-1 gap-2.5">
                {models.map((m) => {
                  const st = STATUS[m.status];
                  const isCurrent = current?.id === m.id;
                  return (
                    <article
                      key={m.id}
                      className={cx("well p-4", m.status === "planned" && "opacity-75")}
                      style={isCurrent ? { borderColor: `rgb(${theme.rgb} / 0.55)`, boxShadow: `0 0 0 3px rgb(${theme.rgb} / 0.08)` } : undefined}
                    >
                      <div className="flex items-start gap-3.5">
                        <ModelIcon glyph={m.iconSvg} family={m.chipset} size={48} logo dim={m.status === "planned"} />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h4 className="text-[14.5px] font-semibold">{m.name}</h4>
                            <span className={cx("badge", st.cls)}>{t(st.labelKey)}</span>
                            {isCurrent && <span className={cx("badge", theme.badge)}>{t("header.connected")}</span>}
                          </div>
                          <div className="mt-1 font-mono text-[12px] text-ink-3">
                            {m.chipLabel}
                            {m.yfyProject && ` · ${m.yfyProject}`}
                          </div>
                        </div>
                      </div>
                      <ul className="mt-3.5 grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-3">
                        {CAPS.map((c) => {
                          const on = m.capabilities[c.key];
                          return (
                            <li
                              key={c.key}
                              className={cx(
                                "flex items-center gap-1.5 text-[12.5px]",
                                on ? "text-ink-2" : "text-ink-3/70"
                              )}
                            >
                              {on ? (
                                <Check size={13} className="text-ok" strokeWidth={2.5} />
                              ) : (
                                <Minus size={13} />
                              )}
                              {t(c.labelKey)}
                            </li>
                          );
                        })}
                      </ul>
                      <p className="mt-3 text-[12.5px] leading-relaxed text-ink-3">
                        {m.capabilities.liveTranslationNote}
                      </p>
                    </article>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
      <p className="mt-5 text-[12.5px] leading-relaxed text-ink-3">
        {t("models.footerNote")}
      </p>
    </Drawer>
  );
}
