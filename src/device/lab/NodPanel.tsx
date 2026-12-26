import { CircleCheck, MessageCircleQuestion, PersonStanding, Power, RotateCw } from "lucide-react";
import { useEffect } from "react";
import { BudGlyph } from "../../components/Earbuds";
import { Button, Card, RangeSlider, SettingRow, Switch } from "../../components/ui";
import { useDeviceValue } from "../../controls/deviceValue";
import { useI18n } from "../../i18n";
import { NOD_MAX, NOD_STEP, isNodTestBuild } from "../../lib/nodCorrection";
import { asYfy, useSession, type YfySession } from "../../session";
import { askNod, isKept, meetNod, nodStatus, sendNodAgain, setNod, turnNodOff, useNod } from "./nodStore";

/** Only for earbuds with the one test build that can correct nods. Nobody else sees any of it. */
export function NodPanel() {
  const { session } = useSession();
  if (session?.chipset !== "yfy" || !isNodTestBuild(session.info.firmwareVersion)) return null;
  return <NodTest key={session.id} session={asYfy(session)} />;
}

const angle = (degrees: number) => `${degrees > 0 ? "+" : degrees < 0 ? "−" : ""}${Math.abs(degrees)}°`;

/** Where a line turned by so many degrees meets the clock: 15 is half an hour. */
function clockTime(degrees: number): string {
  const minutes = (degrees * 2 + 1440) % 720;
  return `${Math.floor(minutes / 60) || 12}:${String(minutes % 60).padStart(2, "0")}`;
}

function NodTest({ session }: { session: YfySession }) {
  const { act, pending } = useSession();
  const { t } = useI18n();
  const nod = useNod(session);
  const { wanted } = nod;

  // Without a toast when nothing comes back: nobody has asked for anything yet.
  useEffect(() => void meetNod(session).catch(() => {}), [session]);

  const again = t("sounds.check.sendAgain");
  return (
    <Card icon={PersonStanding} title={t("lab.nod.title")} tech="0x2100 · 0F 21 / 0D 43" bodyClassName="wrap-buttons">
      <p className="text-[13.5px] leading-relaxed text-ink-2">{t("lab.nod.intro")}</p>
      <div className="mt-2 grid grid-cols-1 gap-x-10 gap-y-3 lg:grid-cols-2">
        {/* The rows bring their own padding. */}
        <div className="-mx-4 min-w-0 sm:-mx-[22px]">
          <SettingRow title={t("lab.nod.upright")} help={t("lab.nod.uprightHelp")}>
            <Switch
              label={t("lab.nod.upright")}
              checked={wanted.upright}
              pending={pending.nodUpright}
              onChange={(upright) => void act("nodUpright", () => setNod(session, { upright }))}
            />
          </SettingRow>
          <SettingRow stack group title={t("lab.nod.angle")} help={t("lab.nod.angleHelp")}>
            {(["left", "right"] as const).map((side) => (
              <AngleRow
                key={side}
                side={side}
                stored={wanted[side]}
                write={(v) => act("nodAngle", () => setNod(session, { [side]: v }))}
              />
            ))}
          </SettingRow>
        </div>
        <div className="grid min-w-0 grid-cols-1 content-start gap-4 lg:pt-3">
          <Answer session={session} />
          <p className="text-[13px] leading-relaxed text-ink-3">
            {[t("lab.nod.forgets"), isKept(session) && t("lab.nod.kept"), t("lab.nod.swap", { button: again })]
              .filter(Boolean)
              .join(" ")}
          </p>
          <div className="flex flex-wrap gap-2.5">
            <Button
              icon={RotateCw}
              className="grow"
              loading={pending.nodAgain}
              onClick={() => void act("nodAgain", () => sendNodAgain(session))}
            >
              {again}
            </Button>
            <Button
              icon={Power}
              className="grow"
              loading={pending.nodOff}
              onClick={() => void act("nodOff", () => turnNodOff(session))}
            >
              {t("lab.nod.off")}
            </Button>
          </div>
        </div>
      </div>
    </Card>
  );
}

function AngleRow({ side, stored, write }: { side: "left" | "right"; stored: number; write: (v: number) => Promise<unknown> }) {
  const { t } = useI18n();
  const { value, onChange, onCommit } = useDeviceValue(stored, write);
  const name = t(side === "left" ? "common.leftEarbud" : "common.rightEarbud");
  const line = t("lab.nod.line", { from: clockTime(value), to: clockTime(value + 180) });
  return (
    <div data-nod={side} className="grid gap-1.5 py-1">
      <div className="flex items-center gap-3">
        <ClockLine degrees={value} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-[14px] font-medium text-ink">
            <BudGlyph side={side === "left" ? "L" : "R"} size={16} className="text-ink-3" />
            {name}
          </div>
          <div className="text-[13px] tabular text-ink-3">{line}</div>
        </div>
        <output className="flex-none font-mono text-[15px] tabular text-ink">{angle(value)}</output>
      </div>
      <RangeSlider
        label={t(side === "left" ? "controls2.pair.leftAria" : "controls2.pair.rightAria", { setting: t("lab.nod.angle") })}
        min={-NOD_MAX}
        max={NOD_MAX}
        step={NOD_STEP}
        value={value}
        valueText={`${angle(value)}, ${line}`}
        onChange={onChange}
        onCommit={onCommit}
      />
      <div className="flex items-center justify-between font-mono text-[12px] tabular text-ink-3">
        <span>{angle(-NOD_MAX)}</span>
        <button
          type="button"
          aria-label={`${name}: ${t("lab.nod.toZero")}`}
          className="min-h-10 cursor-pointer px-3 font-sans text-[13px] text-ink-2 underline decoration-ink-3/60 underline-offset-4 hover:text-ink"
          onClick={() => value !== 0 && onCommit(0)}
        >
          {t("lab.nod.toZero")}
        </button>
        <span>{angle(NOD_MAX)}</span>
      </div>
    </div>
  );
}

/** The clock from the explanation, with the line that this angle stands for. */
function ClockLine({ degrees }: { degrees: number }) {
  return (
    <svg viewBox="0 0 40 40" className="size-10 flex-none" aria-hidden>
      <circle cx="20" cy="20" r="18.5" fill="none" className="stroke-line-strong" />
      {Array.from({ length: 12 }, (_, hour) => (
        <line key={hour} x1="20" y1="3.5" x2="20" y2="6" className="stroke-ink-3" transform={`rotate(${hour * 30} 20 20)`} />
      ))}
      <line
        x1="20"
        y1="8.5"
        x2="20"
        y2="31.5"
        strokeWidth="2.5"
        strokeLinecap="round"
        className="stroke-coral"
        transform={`rotate(${degrees} 20 20)`}
      />
    </svg>
  );
}

function Answer({ session }: { session: YfySession }) {
  const { act, pending } = useSession();
  const { t } = useI18n();
  const nod = useNod(session);
  const { report } = nod;
  const status = nodStatus(nod);
  const ask = t("lab.nod.ask");
  const words = {
    none: () => t("lab.nod.none"),
    others: () => t("lab.nod.others", { button: t("sounds.check.sendAgain") }),
    allOff: () => t("lab.nod.allOff"),
    wrongSide: () => t("lab.nod.wrongSide"),
    now: () => t("lab.nod.now", { button: ask }),
    works: () => t("lab.nod.works", { n: report!.changed }),
    nothing: () => t("lab.nod.nothing"),
  }[status]();
  const uprightText = () =>
    t(!report!.upright ? "common.off" : report!.settled ? "lab.nod.uprightWorks" : "lab.nod.uprightWaits");
  return (
    <div className="well grid grid-cols-1 gap-3 p-4">
      <h3 className="text-[14px] font-medium text-ink">{t("lab.nod.says")}</h3>
      {report && (
        <dl className="grid gap-1.5 text-[13.5px] leading-snug">
          {[
            [t("lab.nod.upright"), uprightText()],
            [t("common.leftEarbud"), angle(report.left)],
            [t("common.rightEarbud"), angle(report.right)],
            [t("lab.nod.answers"), t(report.side === "left" ? "common.leftEarbud" : "common.rightEarbud")],
          ].map(([name, value]) => (
            <div key={name} className="flex flex-wrap justify-between gap-x-4">
              <dt className="text-ink-3">{name}</dt>
              <dd className="tabular text-ink">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      <p role="status" data-nod-status={status} className="flex gap-2 text-[13.5px] leading-relaxed text-ink-2">
        {status === "works" && <CircleCheck size={16} aria-hidden className="mt-[3px] flex-none text-ok" />}
        <span className="min-w-0">{words}</span>
      </p>
      <Button
        variant="primary"
        icon={MessageCircleQuestion}
        loading={pending.nodAsk}
        onClick={() => void act("nodAsk", () => askNod(session))}
      >
        {ask}
      </Button>
    </div>
  );
}
