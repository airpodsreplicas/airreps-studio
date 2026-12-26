import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../i18n";
import type { YfySession } from "../session";
import type { ChimePlayer } from "../useChimePlayer";
import { OFFERED_FIRMWARES, SUPPORTED_MODELS } from "../lib/models";
import { tigerBuilderDemo } from "../testing/demo";
import { MESSAGES } from "../testing/messages";
import { buildsForPair, resetsText } from "./compatible";
import type { Flashers } from "./flashers";
import type { InstalledCheck } from "./installedCheck";
import { BuildList } from "./BuildList";
import { StatusPage } from "./StatusPage";
import { firmwareStatus, summaryOf } from "./summary";

vi.mock("../session", () => ({ useSession: () => ({ fotaLock: false, pending: {} }) }));
// They ask for things of their own, which this page does not depend on.
vi.mock("../components/PostFlashRestore", () => ({ PostFlashRestore: () => null }));
vi.mock("./HrRestoreNotice", () => ({ HrRestoreNotice: () => null }));

const en = MESSAGES.en;
const text = (html: string) => html.replaceAll("&#x27;", "'").replaceAll("&amp;", "&");

async function earbuds(info: Partial<YfySession["info"]> = {}, kind: YfySession["kind"] = "webserial") {
  const { session } = await tigerBuilderDemo();
  return { ...session, kind, info: { ...session.info, ...info } } as YfySession;
}
const found = (session: YfySession, matchedEntry: unknown) =>
  ({ sessionId: session.id, running: false, result: { matchedEntry }, error: null }) as InstalledCheck;

/** The official 865.10 and one of our own, from the list for these earbuds. */
const twoBuilds = (session: YfySession) => {
  const builds = buildsForPair(session);
  const official = builds.find((b) => b.channel === "official");
  const ours = builds.find((b) => b.channel === "community-mod");
  expect(official && ours).toBeTruthy();
  return [official, ours];
};

const page = (session: YfySession, check: InstalledCheck | null = null, canInstall = true) =>
  text(
    renderToStaticMarkup(
      <I18nProvider initialLocale="en">
        <StatusPage
          session={session}
          status={firmwareStatus(session, check, null)}
          flashers={{ current: null, tb: { maxOverride: null } } as unknown as Flashers}
          chimes={{} as ChimePlayer}
          onChoose={canInstall ? () => {} : undefined}
          onOpen={() => {}}
        />
      </I18nProvider>,
    ),
  );

describe("865.10, a number that official and early community builds share", () => {
  const info = { firmwareVersion: "V310.1.865.10", isUnpatched86510: true };

  it("is called neither official nor custom until it was compared", async () => {
    const session = await earbuds(info);
    const [official, ours] = twoBuilds(session);
    const channel = (entry: unknown) => firmwareStatus(session, entry ? found(session, entry) : null, null).channel;
    expect(channel(null)).toBeNull();
    expect(channel(official)).toBe("official");
    expect(channel(ours)).toBe("community-mod");
  });

  it("is not told to get the popup once the comparison found a build that has it", async () => {
    const session = await earbuds(info);
    const [official, ours] = twoBuilds(session);
    expect(page(session)).toContain(en["firmware.unpatchedTitle"]);
    expect(page(session, found(session, official))).toContain(en["firmware.unpatchedTitle"]);
    expect(page(session, found(session, ours))).not.toContain(en["firmware.unpatchedTitle"]);
  });
});

describe("earbuds whose model could not be read", () => {
  const LOST = [{ firmwareVersion: null }, { firmwareVersion: "", fotaCompany: null }, { firmwareVersion: "DEMO" }];

  it("get no recommendation, here or on Home, but a way to read it again", async () => {
    for (const info of LOST) {
      const session = await earbuds(info);
      const status = firmwareStatus(session, null, null);
      expect(status.recommendation).toEqual({ state: "unread", build: null });
      expect(summaryOf(status)).toMatchObject({ recommended: null, state: "none" });
      const html = page(session);
      expect(html).toContain(en["fw.unread.title"]);
      expect(html).toContain(en["controls2.readAgain"]);
      expect(html).toContain(en["fw.row.anyModel"]);
      for (const wrong of ["fw.status.get", "fw.status.recommended", "fw.status.none", "fw.row.all"] as const) {
        expect(html, wrong).not.toContain(en[wrong]);
      }
    }
  });

  it("are known all the same when only the maker's code was read", async () => {
    const session = await earbuds({ firmwareVersion: null, fotaCompany: "S505" });
    const { builds, recommendation } = firmwareStatus(session, null, null);
    expect(new Set(builds.map((b) => b.modelId))).toEqual(new Set(["pro2-v52-tb"]));
    expect(recommendation.state).toBe("update");
  });

  it("see the model on every version, and none of them on top", () => {
    const list = (anyModel: boolean) =>
      text(
        renderToStaticMarkup(
          <I18nProvider initialLocale="en">
            <BuildList builds={[...OFFERED_FIRMWARES]} chimes={{} as ChimePlayer} anyModel={anyModel} onChoose={() => {}} />
          </I18nProvider>,
        ),
      );
    const html = list(true);
    expect(html).not.toContain(`>${en["firmware.recommended"]}<`);
    expect(list(false)).toContain(`>${en["firmware.recommended"]}<`);
    const rows = html.split(/<li class="px-4 /).slice(1);
    expect(rows).toHaveLength(OFFERED_FIRMWARES.length);
    for (const row of rows) {
      const names = SUPPORTED_MODELS.filter((m) => row.includes(`>${m.name}</span>`) && row.includes(` for ${m.name}"`));
      expect(names, row.slice(0, 400)).toHaveLength(1);
    }
  });
});

describe("earbuds that lose their sounds to an update", () => {
  it("are told why there is none, and only an S52 is offered the check for its chimes", async () => {
    for (const board of [52, 25, 30, 32, 400, 410]) {
      const html = page(await earbuds({ firmwareVersion: `130.6.${board}.3`, fotaCompany: null }));
      expect(html, `S${board}`).toContain(en["firmware.officialWipesSounds"]);
      expect(html.includes(en["sounds.check.open"]), `S${board}`).toBe(board === 52);
    }
  });
});

describe("a test build", () => {
  it("is described itself, with our pick as the way back and not as an update", async () => {
    const session = await earbuds({ firmwareVersion: "V310.1.865.10.ULTRA.v1.8T5" });
    const status = firmwareStatus(session, null, null);
    expect(summaryOf(status)).toMatchObject({ recommended: null, state: "unknown" });
    const html = page(session);
    expect(html).toContain("You are testing ULTRA 1.8 Test 5");
    expect(html).toContain("Go back to ULTRA 1.7.0");
    expect(html).toContain(en["fw.status.have"]);
    expect(html).toContain(en["firmware.advisoryAppleTv"]);
    for (const wrong of ["fw.status.get", "fw.status.recommended", "fw.status.gets"] as const) {
      expect(html, wrong).not.toContain(`>${en[wrong]}<`);
    }
  });

  it("leads to the one that took its place, if there is one", async () => {
    for (const old of ["T5", "T6"]) {
      expect(page(await earbuds({ firmwareVersion: `V310.1.865.10.ULTRA.v1.8${old}` })), old).toContain("Get ULTRA 1.8 Test 9");
    }
    // Test 7 has something the others don't, so it stays as it is.
    for (const current of ["T7", "T9"]) {
      expect(page(await earbuds({ firmwareVersion: `V310.1.865.10.ULTRA.v1.8${current}` })), current).not.toMatch(/Get ULTRA/);
    }
    // So does Test 8, which is only for nods.
    expect(page(await earbuds({ firmwareVersion: "V310.1.705.59.ULTRA.v1.8T5" }))).toContain("Get ULTRA 1.8 Test 9");
    expect(page(await earbuds({ firmwareVersion: "V310.1.705.59.ULTRA.v1.8T8" }))).not.toMatch(/Get ULTRA/);
  });
});

describe("the way to an update", () => {
  it("promises a copy of the settings only when Studio can keep one", async () => {
    const withSerial = await earbuds({ serial: "TESTSERIAL01" });
    expect(resetsText(withSerial)).toBe("fw.status.resets");
    expect(page(withSerial)).toContain(en["fw.status.resets"]);
    for (const serial of [null, "", "0000000000"]) {
      const session = await earbuds({ serial } as Partial<YfySession["info"]>);
      expect(resetsText(session), String(serial)).toBe("fw.status.resetsNoCopy");
      expect(page(session)).toContain(en["fw.status.resetsNoCopy"]);
    }
  });

  it("offers no update where none can be sent, and says where to go", async () => {
    const session = await earbuds();
    expect(page(session)).toContain(en["fw.status.get"]);
    const html = page(session, null, false);
    expect(html).not.toContain(en["fw.status.get"]);
    expect(html).toContain(en["fw.status.notHere"]);
  });
});
