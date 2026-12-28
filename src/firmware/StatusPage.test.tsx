import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider } from "../i18n";
import type { Session, YfySession } from "../session";
import type { ChimePlayer } from "../useChimePlayer";
import { OFFERED_FIRMWARES, SUPPORTED_MODELS } from "../lib/models";
import { tigerBuilderDemo } from "../testing/demo";
import { MESSAGES } from "../testing/messages";
import { buildsForPair, fitsPair, resetsText } from "./compatible";
import type { Flashers } from "./flashers";
import type { InstalledCheck } from "./installedCheck";
import { BuildList } from "./BuildList";
import { StatusPage } from "./StatusPage";
import { firmwareStatus, summaryOf } from "./summary";
import { BUILD_ID } from "../s52/files";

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

const page = (session: Session, check: InstalledCheck | null = null, canInstall = true) =>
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

describe("earbuds that borrowed the version number of another model", () => {
  it("get no version for that model, and are told why", async () => {
    const real = await earbuds({ firmwareVersion: "31.3.45.121", fotaCompany: "S45_cc ultra" });
    expect(firmwareStatus(real, null, null).recommendation.build?.id).toBe("s45-45.153-ultra-chimes");

    const copy = await earbuds({ firmwareVersion: "31.3.45.121", fotaCompany: "Airoha_L" });
    const status = firmwareStatus(copy, null, null);
    expect(status).toMatchObject({ builds: [], recommendation: { state: "none", build: null } });
    expect(summaryOf(status)).toMatchObject({ installed: "45.121", recommended: null });
    expect(OFFERED_FIRMWARES.filter((b) => fitsPair(copy, b))).toEqual([]);
    const html = page(copy);
    expect(html).toContain(en["fw.status.boardUnknown"]);
    expect(html).not.toContain(en["fw.status.get"]);
  });

  it("are told that and nothing else, whichever number they borrowed", async () => {
    for (const firmwareVersion of ["130.6.52.29", "130.6.52.128", "130.6.400.10", "310.1.865.10", null]) {
      const copy = await earbuds({ firmwareVersion, fotaCompany: "Airoha_L" });
      const status = firmwareStatus(copy, null, null);
      expect(status, String(firmwareVersion)).toMatchObject({ builds: [], recommendation: { state: "none" } });
      const html = page(copy);
      expect(html).toContain(en["fw.status.boardUnknown"]);
      // Neither what is true for the model they name, nor the versions of every model.
      for (const other of [
        "s52.offer.why",
        "s52.offer.open",
        "sounds.check.open",
        "firmware.officialWipesSounds",
        "fw.row.anyModel",
      ] as const) {
        expect(html, `${firmwareVersion} ${other}`).not.toContain(en[other]);
      }
    }
  });
});

describe("earbuds that lose their sounds to an update", () => {
  const board = (firmwareVersion: string) => earbuds({ firmwareVersion, fotaCompany: null });

  it("are told why there is none", async () => {
    for (const n of [25, 30, 32, 230, 400, 410]) {
      const html = page(await board(`130.6.${n}.3`));
      expect(html, `S${n}`).toContain(en["firmware.officialWipesSounds"]);
      for (const only of ["s52.offer.why", "s52.offer.open", "s52.steps.chimes", "sounds.check.open"] as const) {
        expect(html, `S${n} ${only}`).not.toContain(en[only]);
      }
    }
  });

  it("are offered the build for iOS 27 and the check for their chimes when they are an S52 it was made for", async () => {
    for (const version of ["130.6.52.11", "130.6.52.29", "130.6.52.128"]) {
      const html = page(await board(version));
      expect(html).toContain(en["s52.offer.why"]);
      expect(html).toContain(en["s52.offer.body"]);
      expect(html).toContain(en["firmware.testerBuilds"]);
      expect(html).toContain(en["s52.offer.open"]);
      expect(html).toContain(en["sounds.check.open"]);
      expect(html).not.toContain(en["fw.status.get"]);
      // From an iPhone nothing can be sent.
      const phone = page(await board(version), null, false);
      expect(phone).toContain(en["s52.offer.title"]);
      expect(phone).toContain(en["fw.status.notHere"]);
      expect(phone).not.toContain(en["s52.offer.open"]);
    }
    for (const version of ["130.6.52.127", "130.6.52.130", "130.6.52.2"]) {
      const html = page(await board(version));
      expect(html, version).toContain(en["s52.offer.why"]);
      expect(html, version).toContain(en["sounds.check.open"]);
      expect(html, version).not.toContain(en["s52.offer.title"]);
      expect(html, version).not.toContain(en["s52.offer.open"]);
    }
  });

  it("see it as installed only where Studio has seen it, for the number says nothing", async () => {
    const session = await board("130.6.52.128");
    expect(firmwareStatus(session, null, null).channel).not.toBe("community-mod");
    const build = buildsForPair(session)[0];
    const html = text(
      renderToStaticMarkup(
        <I18nProvider initialLocale="en">
          <StatusPage
            session={session}
            status={firmwareStatus(session, null, { build, at: Date.parse("2026-12-26T10:00:00Z"), found: false })}
            flashers={{ current: null, tb: { maxOverride: null } } as unknown as Flashers}
            chimes={{} as ChimePlayer}
            onChoose={() => {}}
            onOpen={() => {}}
          />
        </I18nProvider>,
      ),
    );
    expect(html).toContain("52.128 Test 1");
  });
});

describe("the build with a page of its own", () => {
  const offers = async (info: Partial<YfySession["info"]>) => buildsForPair(await earbuds(info)).filter((b) => b.guide).map((b) => b.id);

  it("is in the list of these versions and of no others", async () => {
    for (const firmwareVersion of ["130.6.52.11", "130.6.52.29", "130.6.52.128", "V130.6.52.128"]) {
      const all = buildsForPair(await earbuds({ firmwareVersion, fotaCompany: "S52_cc pro" }));
      expect(all.map((b) => b.id), firmwareVersion).toEqual([BUILD_ID]);
    }
    const others: Partial<YfySession["info"]>[] = [
      ...[25, 30, 32, 230, 400, 410].flatMap((n) => [29, 128].map((v) => ({ firmwareVersion: `130.6.${n}.${v}`, fotaCompany: `S${n}_cc pro` }))),
      ...["130.6.52.127", "130.6.52.2", "130.6.52.1", "130.6.52.110", "130.6.52.280"].map((firmwareVersion) => ({ firmwareVersion, fotaCompany: "S52_cc pro" })),
      // The other board of this model, and what happens when the number is not read.
      { firmwareVersion: "31.6.505.190", fotaCompany: "S505_cc pro" },
      { firmwareVersion: "31.6.505.128", fotaCompany: null },
      { firmwareVersion: null, fotaCompany: "S52_cc pro" },
      { firmwareVersion: null, fotaCompany: null },
      { firmwareVersion: "V310.1.865.10" },
      { firmwareVersion: "V310.1.705.59" },
    ];
    for (const info of others) expect(await offers(info), JSON.stringify(info)).toEqual([]);
  });

  it("has a button of its own only in the list for the earbuds it is for", async () => {
    const list = (session: YfySession) =>
      text(
        renderToStaticMarkup(
          <I18nProvider initialLocale="en">
            <BuildList builds={buildsForPair(session)} reported={session.info.firmwareVersion} chimes={{} as ChimePlayer} onChoose={() => {}} />
          </I18nProvider>,
        ),
      );
    expect(list(await earbuds({ firmwareVersion: "130.6.52.29", fotaCompany: "S52_cc pro" }))).toContain("52.128 Test 1");
    expect(list(await earbuds({ firmwareVersion: "31.6.505.190", fotaCompany: "S505_cc pro" }))).not.toContain("52.128");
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
    for (const old of ["T5", "T9"]) {
      expect(page(await earbuds({ firmwareVersion: `V310.1.865.10.ULTRA.v1.8${old}` })), old).toContain("Get ULTRA 1.8 Test 6");
    }
    // Test 7 has something the others don't, so it stays as it is.
    for (const current of ["T6", "T7"]) {
      expect(page(await earbuds({ firmwareVersion: `V310.1.865.10.ULTRA.v1.8${current}` })), current).not.toMatch(/Get ULTRA/);
    }
    // On this board v1.8.0 is out: an update for the test builds before it, and for v1.7.0.
    for (const old of [".7.0", ".8T5", ".8T9"]) {
      const html = page(await earbuds({ firmwareVersion: `V310.1.705.59.ULTRA.v1${old}` }));
      expect(html, old).toContain(`>${en["fw.status.get"]}<`);
      expect(html, old).toContain("ULTRA 1.8.0");
      expect(html, old).not.toContain("You are testing");
    }
    // The two tests for nods lead on to v1.9.0.
    for (const old of [".8T8", ".9T1"]) {
      expect(page(await earbuds({ firmwareVersion: `V310.1.705.59.ULTRA.v1${old}` })), old).toContain("Get ULTRA 1.9.0");
    }
    // Studio's page for two devices works with Test 12 only.
    for (const old of [".8T10", ".8T11"]) {
      expect(page(await earbuds({ firmwareVersion: `V310.1.705.59.ULTRA.v1${old}` })), old).toContain("Get ULTRA 1.8 Test 12");
    }
    // Two are only for nods and the other for two devices, so they stay as they are.
    for (const current of [".9.0", ".9T2", ".8T12"]) {
      const html = page(await earbuds({ firmwareVersion: `V310.1.705.59.ULTRA.v1${current}` }));
      expect(html, current).toContain("Go back to ULTRA 1.8.0");
      expect(html, current).not.toContain(`>${en["fw.status.get"]}<`);
    }
    expect(page(await earbuds({ firmwareVersion: "V310.1.705.59.ULTRA.v1.8.0" }))).toContain(en["fw.status.latest"]);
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

describe("earbuds nobody has an update for", () => {
  const huilian = (productModel: string) =>
    ({ id: 1, kind: "webserial", chipset: "huilian", info: { productModel, firmwareVersion: "2407161631" } }) as unknown as Session;
  const hr = (otaVersion: string) =>
    ({ id: 1, kind: "webserial", chipset: "hr", info: { otaVersion, firmwareVersion: null } }) as unknown as Session;
  const body = (session: Session) =>
    (["fw.status.noneAnywhere", "fw.status.noneBody", "fw.status.noneBodyMaker"] as const).filter((key) =>
      page(session).includes(en[key]),
    );

  it("says so instead of sending them to the maker's server", () => {
    expect(body(huilian("H2S Ultra."))).toEqual(["fw.status.noneAnywhere"]);
    expect(body(huilian("H3slimC"))).toEqual(["fw.status.noneAnywhere"]);
    expect(body(hr("A5G_HZ_G23_M05_ST_001_20250912"))).toEqual(["fw.status.noneAnywhere"]);
  });

  it("claims nothing about other boards", () => {
    expect(body(huilian("H2S Turbo"))).not.toContain("fw.status.noneAnywhere");
    expect(body(hr("A5G_HZ_G23_M06_ST_001_20250912"))).not.toContain("fw.status.noneAnywhere");
    // The same name without the dot has files.
    expect(body(huilian("H2S Ultra"))).toEqual([]);
  });
});
