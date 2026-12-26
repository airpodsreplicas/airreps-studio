import { Bluetooth, HardDriveDownload, Smartphone } from "lucide-react";
import { CHIP_THEME } from "../components/Chipset";
import { Button, Card, ListCard, ListRow, Subpage } from "../components/ui";
import { BENEFIT_TEXT } from "../firmware/benefits";
import { MODEL_PAGE, buildLabel, buildsForModel } from "../firmware/builds";
import { useI18n, type I18nContextValue, type MessageKey } from "../i18n";
import { deriveCapabilities, type CapabilityId } from "../lib/capabilities";
import { updateWipesSounds } from "../lib/fota";
import type { CommunityFirmwareEntry } from "../lib/models";
import { useSession } from "../session";
import { cx, withGap } from "../util";
import { SESSION_CHIPSET, buildsFor, dependsOnVersion, heldBackFor, isFallback } from "./builds";
import { iosVerdict } from "./iosPairing";
import { verdictTitle } from "./IosAnswer";
import { useLookup } from "./lookup";
import { NumberInput, OtherPair, SubjectHead, Ticks, makerName, useConnectFor } from "./parts";
import { numberOf, type Subject } from "./subject";
import { WhereToFind } from "./WhereToFind";

type T = I18nContextValue["t"];

const CAN: Partial<Record<CapabilityId, MessageKey>> = {
  noise: "help.can.noise",
  gestures: "help.can.gestures",
  eq: "help.can.eq",
  popup: "help.can.popup",
  findMe: "help.can.findMe",
  firmware: "help.can.firmware",
};

/**
 * What Studio can do with these earbuds. When the number fits two models: with either of them. A
 * connected pair works without a known model too.
 */
function abilities({ maker, models, board }: Subject, live: boolean): MessageKey[] {
  const chipset = SESSION_CHIPSET[maker];
  const candidates = models.length === 0 && live ? [null] : models;
  const perModel = candidates.map((model) =>
    deriveCapabilities({ chipset, model }).flatMap((c) => (c.available && CAN[c.id] ? [c.id] : [])),
  );
  const [first = [], ...rest] = perModel;
  const can = first
    .filter((id) => rest.every((ids) => ids.includes(id)))
    .filter((id) => id !== "firmware" || !updateWipesSounds(board))
    .map((id) => (id === "eq" && maker === "huilian" ? "help.can.eqSome" : CAN[id]!));
  // HR earbuds have no equalizer of their own to set, which is all the capability list knows.
  return maker === "airoha-hr" && candidates.length ? [...can, "help.can.builtInSounds"] : can;
}

type BuildState = "fix" | "maker" | "recommended" | "experimental" | "held";
const STATE: Record<BuildState, { cls: string; key: MessageKey }> = {
  fix: { cls: "badge-ok", key: "help.badge.fix" },
  maker: { cls: "badge-teal", key: "help.badge.maker" },
  recommended: { cls: "badge-ok", key: "help.badge.recommended" },
  experimental: { cls: "badge-warn", key: "firmware.badgeBeta" },
  held: { cls: "", key: "help.badge.held" },
};

function stateOf(f: CommunityFirmwareEntry): BuildState | null {
  if (f.experimental) return "experimental";
  return f.recommended ? "recommended" : null;
}

interface BuildLine {
  name: string;
  /** What it brings, in small below the name. */
  about?: MessageKey;
  state: BuildState | null;
}

/** What repairs pairing with newer iPhones and is no entry of the catalog. */
function pairingLines(t: T, s: Subject): BuildLine[] {
  const verdict = iosVerdict(s);
  if (verdict.kind === "fix" && !verdict.entry) return [{ name: t("help.which.pairingFix"), state: "fix" }];
  if (verdict.kind === "maker") return [{ name: t("help.which.makerBuild", { version: verdict.version }), state: "maker" }];
  return [];
}

/** Community builds, finished ones first. The same pack for two product codes counts once. */
function buildLines(s: Subject): BuildLine[] {
  const offered = buildsFor(s).filter((f) => !isFallback(f));
  const rank = (f: CommunityFirmwareEntry) => (f.tester ? 3 : f.experimental ? 2 : f.recommended ? 0 : 1);
  const line = (f: CommunityFirmwareEntry, state: BuildState | null): BuildLine => ({
    name: buildLabel(f),
    about: f.benefits?.[0] && BENEFIT_TEXT[f.benefits[0]],
    state,
  });
  const lines = [
    ...offered.sort((a, b) => rank(a) - rank(b)).map((f) => line(f, stateOf(f))),
    ...heldBackFor(s).map((f) => line(f, "held")),
  ];
  return lines.filter((l, i) => lines.findIndex((o) => o.name === l.name && o.state === l.state) === i);
}

function Builds({ subject, live }: { subject: Subject; live: boolean }) {
  const { t } = useI18n();
  const lines = [...pairingLines(t, subject), ...buildLines(subject)];
  if (lines.length === 0) {
    let why: MessageKey = "help.which.noBuilds";
    if (subject.board === "S52") why = "s52.offer.why";
    else if (updateWipesSounds(subject.board)) why = "firmware.officialWipesSounds";
    else if (dependsOnVersion(subject)) why = live ? "help.which.buildsUnread" : "help.which.buildsDepend";
    return <p className="text-[13.5px] leading-snug text-ink-3">{t(why)}</p>;
  }
  return (
    <>
      <ul className="grid gap-2.5">
        {lines.map(({ name, about, state }) => (
          <li key={name + state} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 text-[14px]">
            <span className="min-w-0">
              {name}
              {about && <span className="mt-0.5 block text-[13px] leading-snug text-ink-3">{t(about)}</span>}
            </span>
            {state && <span className={cx("badge", STATE[state].cls)}>{t(STATE[state].key)}</span>}
          </li>
        ))}
      </ul>
      {lines.some((l) => l.state === "held") && (
        <p className="mt-3 text-[13px] leading-snug text-ink-3">{t("help.which.heldBody")}</p>
      )}
    </>
  );
}

/** Comes back to this page with the earbuds connected. */
function ConnectButton({ label }: { label: MessageKey }) {
  const { t } = useI18n();
  const connectFor = useConnectFor();
  return (
    <Button variant="primary" icon={Bluetooth} onClick={() => connectFor({ tab: "help", section: "which" })}>
      {t(label)}
    </Button>
  );
}

function Result({ subject, live, onBack }: { subject: Subject; live: boolean; onBack: () => void }) {
  const { session, setTab } = useSession();
  const { t } = useI18n();
  const can = abilities(subject, live);
  const maker = makerName(t, subject.maker);
  // Bluetrum has no phone app of its own.
  const app = subject.maker === "bluetrum" ? null : CHIP_THEME[subject.maker].app;
  // Firmware has a list for each model. Connected earbuds have their own page there.
  const [model] = subject.models;
  const list = !session && subject.models.length === 1 && buildsForModel(model.id).length > 0 ? MODEL_PAGE + model.id : null;
  return (
    <div className="grid gap-3 sm:gap-4" aria-live="polite">
      <Card>
        <SubjectHead subject={subject} over={t(live ? "help.which.connected" : "help.which.you")} />
        <p className="mt-4 text-[14px] leading-relaxed text-ink-2">
          {withGap(app ? t("help.which.madeByApp", { maker, app }) : t("help.which.madeBy", { maker }))}
          {!live && numberOf(subject) && t("help.which.sure")}
        </p>
        <div className="divider my-5" />
        {can.length > 0 ? (
          <>
            <h2 className="mb-3 text-[14px] font-medium">{t("help.which.can")}</h2>
            <Ticks items={can.map((key) => t(key))} />
          </>
        ) : (
          <p className="text-[14px] leading-relaxed text-ink-2">{t("help.which.cantSay")}</p>
        )}
        {!live && <div className="mt-5">{session ? <OtherPair onBack={onBack} /> : <ConnectButton label="help.next.connect" />}</div>}
      </Card>
      <ListCard>
        <ListRow
          icon={Smartphone}
          title={t("help.which.ios")}
          sub={t(verdictTitle(iosVerdict(subject), subject))}
          onClick={() => setTab("help", "iphone")}
        />
        <ListRow
          icon={HardDriveDownload}
          title={t("help.which.builds")}
          sub={t("help.which.buildsSub")}
          onClick={() => setTab("firmware", list)}
        />
        <div className="pt-1 pe-4 pb-4 ps-[63px]">
          <Builds subject={subject} live={live} />
        </div>
      </ListCard>
    </div>
  );
}

/** "Which AirReps do I have?": a firmware number in, model, maker and what is possible out. */
export function WhichPage() {
  const { goUp } = useSession();
  const { t } = useI18n();
  const lookup = useLookup();
  const { subject, live, clear } = lookup;
  return (
    <Subpage title={t("help.which.title")} intro={t("help.which.intro")} onBack={goUp}>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:grid-rows-[auto_1fr] lg:gap-6">
        <Card>
          <NumberInput lookup={lookup} example="310.1.865.10" unknown="help.field.unknownConnect" />
        </Card>
        <div className="lg:col-start-2 lg:row-span-2 lg:row-start-1">
          {subject ? (
            <Result subject={subject} live={live} onBack={clear} />
          ) : (
            <Card>
              <p className="mb-3.5 text-[14px] leading-relaxed text-ink-2">{t("help.which.connectBody")}</p>
              <ConnectButton label="help.which.connect" />
            </Card>
          )}
        </div>
        <WhereToFind />
      </div>
    </Subpage>
  );
}
