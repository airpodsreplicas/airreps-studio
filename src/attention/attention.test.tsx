import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { describeSession } from "../deviceView";
import { I18nProvider, type Locale } from "../i18n";
import type { HrSession, Session, YfySession } from "../session";
import { controlItems } from "../controls/useControlItems";
import { lacksPopup, runInstalledCheck } from "../firmware/installedCheck";
import type { FirmwareVerificationResult } from "../lib/yfy";
import { loadHrOtaRecovery, notThisHrPair, saveHrOtaRecovery } from "../lib/hrRecovery";
import { fakeStudio, hrDemo, huilianDemo, tigerBuilderDemo } from "../testing/demo";
import { MESSAGES } from "../testing/messages";
import { fakeStorage } from "../testing/soundSessions";
import { hideNote, pairId, parseNotes, type HalfDone, type Unfinished } from "../firmware/secondEarbud";
import { COMMUNITY_FIRMWARES } from "../lib/models";
import { attentionFor, putAwayAs, type AttentionFacts } from "./attention";
import { AttentionSlot, shortBuildName } from "./AttentionSlot";

const studio = vi.hoisted(() => ({
  session: null as unknown,
  tab: "home",
  fotaLock: false,
  setTab: () => {},
  act: async () => undefined,
}));
vi.mock("../session", () => ({
  useSession: () => studio,
  asHl: (s: unknown) => s,
  asYfy: (s: unknown) => s,
}));

const S705 = "V310.1.705.59.ULTRA.v1.7.0";

const NOTHING: Unfinished = { note: null, waits: false, onlyAsked: false };
const NOTE: HalfDone = {
  done: null,
  cutOff: "left",
  sha256: "aa",
  entryId: null,
  name: "own.up",
  fileName: "own.up",
  pair: { key: null, product: "H2S Ultra" },
  at: Date.now(),
};
/** Left is done, right still needs it. */
const ONE_DONE: HalfDone = { ...NOTE, done: "left", cutOff: null };

const facts = (session: Session | null, more: Partial<AttentionFacts> = {}): AttentionFacts => ({
  session,
  view: session && describeSession(session),
  huilian: null,
  unfinished: NOTHING,
  s52: null,
  settingsReset: false,
  updateWaits: false,
  appleModeDismissed: false,
  lacksPopup: false,
  testerBuild: false,
  news: false,
  fotaLock: false,
  putAway: new Set(),
  ...more,
});
async function tigerBuilder(info: Partial<YfySession["info"]> = {}): Promise<YfySession> {
  const { session } = await tigerBuilderDemo();
  return { ...session, info: { ...session.info, ...info } };
}

describe("what asks for attention", () => {
  it("is nothing when nothing is wrong", async () => {
    expect(attentionFor(facts(await tigerBuilder()))).toEqual([]);
    expect(attentionFor(facts((await huilianDemo()).session))).toEqual([]);
    expect(attentionFor(facts(null))).toEqual([]);
  });

  it("puts what can break the earbuds before what is only useful", async () => {
    const { session } = await huilianDemo();
    session.info = { ...session.info, rightConnected: false, batteryLeft: 9 };
    const huilian = { versionMismatch: true, singleBudOnly: true };
    const unfinished = { ...NOTHING, waits: true };
    const all = facts(session, { huilian, unfinished, settingsReset: true, testerBuild: true, news: true });
    expect(attentionFor(all)).toEqual([
      "unfinishedUpdate",
      "differentFirmware",
      "settingsReset",
      "earbudMissing",
      "lowBattery",
      "testerResult",
      "news",
    ]);
    expect(attentionFor({ ...all, putAway: new Set(["lowBattery"]) })).not.toContain("lowBattery");
    // Nothing gets in the way while firmware is written.
    expect(attentionFor({ ...all, fotaLock: true })).toEqual([]);
  });

  it("names an earbud that was cut off before the one that is missing, by the note alone", async () => {
    const { session } = await huilianDemo();
    // The whole one answers and says that nothing is wrong with it.
    const huilian = { versionMismatch: true, singleBudOnly: true };
    session.info = { ...session.info, leftConnected: false };
    const about = (unfinished: Partial<Unfinished>) =>
      attentionFor(facts(session, { huilian, unfinished: { ...NOTHING, ...unfinished } }));
    expect(about({ note: NOTE })).toEqual(["unfinishedUpdate", "differentFirmware", "earbudMissing"]);
    // That they differ is the very reason for the update of the second one.
    expect(about({ note: ONE_DONE })).toEqual(["secondWaits", "earbudMissing"]);
    expect(about({ onlyAsked: true })).toEqual(["onlyAsked", "differentFirmware", "earbudMissing"]);
    // It asks for the rest itself, whatever the note says.
    expect(about({ note: ONE_DONE, waits: true })[0]).toBe("unfinishedUpdate");
  });

  it("first names an update that was put aside, with or without earbuds", async () => {
    expect(attentionFor(facts(null, { updateWaits: true }))).toEqual(["updateWaits"]);
    const session = await tigerBuilder({ batteryLeft: null });
    expect(attentionFor(facts(session, { updateWaits: true, settingsReset: true }))).toEqual([
      "updateWaits",
      "settingsReset",
      "earbudMissing",
    ]);
  });

  it("names steps left for S52 earbuds before anything that can wait", async () => {
    const s52 = { state: "unfinished", title: "s52.wait.title", body: "s52.wait.body", action: "setups.goOn" } as const;
    const session = await tigerBuilder({ batteryLeft: 12 });
    const all = facts(session, { s52, updateWaits: true, settingsReset: true });
    expect(attentionFor(all)).toEqual(["updateWaits", "s52Waits", "settingsReset", "lowBattery"]);
    // They can be in the case, or restarting.
    expect(attentionFor(facts(null, { s52 }))).toEqual(["s52Waits"]);
    expect(attentionFor({ ...all, putAway: new Set([putAwayAs("s52Waits", all)]) })).not.toContain("s52Waits");
    // Put away while only the chimes were missing. Since then something was begun and cut off.
    const before = putAwayAs("s52Waits", { s52: { ...s52, state: "chimes" } });
    expect(attentionFor({ ...all, putAway: new Set([before]) })).toContain("s52Waits");
  });

  it("says that an earbud is missing only when the earbuds said so", async () => {
    const { session } = await huilianDemo();
    const single = { versionMismatch: false, singleBudOnly: true };
    session.info = { ...session.info, leftConnected: false, rightConnected: false };
    expect(attentionFor(facts(session))).toEqual([]);
    expect(attentionFor(facts(session, { huilian: single }))).toEqual(["earbudMissing"]);
    // They have both come back since Studio asked.
    session.info = { ...session.info, leftConnected: true, rightConnected: true };
    expect(attentionFor(facts(session, { huilian: single }))).toEqual([]);
  });

  it("says it of TigerBuilder earbuds as long as their battery report does, and can be told to stop", async () => {
    const one = await tigerBuilder({ batteryLeft: null });
    expect(attentionFor(facts(one))).toEqual(["earbudMissing"]);
    expect(attentionFor(facts(one, { putAway: new Set(["earbudMissing"]) }))).toEqual([]);
    // Not found while connecting, but reported since.
    expect(attentionFor(facts(await tigerBuilder({ peer: null })))).toEqual([]);
  });

  it("leaves a low battery alone while it charges", async () => {
    const low = await tigerBuilder({ batteryLeft: 12, batteryCharging: { left: false, right: false, case: null } });
    expect(attentionFor(facts(low))).toEqual(["lowBattery"]);
    const charging = await tigerBuilder({ batteryLeft: 12, batteryCharging: { left: true, right: false, case: null } });
    expect(attentionFor(facts(charging))).toEqual([]);
  });

  it("brings up Apple mode only where it is off and the identity check can switch it on", async () => {
    const asks = async (firmwareVersion: string, appleModeOff: boolean | undefined, more = {}) =>
      attentionFor(facts(await tigerBuilder({ firmwareVersion, appleModeOff }), more)).includes("appleMode");
    for (const v of [S705, "V310.1.865.10.ULTRA.v1.5.0", "V310.1.865.10.ULTRA.v1.7.0"]) {
      expect(await asks(v, true), v).toBe(true);
    }
    for (const [v, off] of [
      [S705, false],
      [S705, undefined],
      ["V310.1.705.59", true],
      ["V310.1.705.59.ULTRA.v1.5.0", true],
      ["V310.1.865.10", true],
      ["V310.1.605.27", true],
    ] as const) {
      expect(await asks(v, off), `${v} ${off}`).toBe(false);
    }
    expect(await asks(S705, true, { appleModeDismissed: true })).toBe(false);
  });
});

describe("the notice on Home", () => {
  const render = (locale: Locale = "en") =>
    renderToStaticMarkup(
      <I18nProvider initialLocale={locale}>
        <AttentionSlot />
      </I18nProvider>,
    );
  beforeEach(() => void (studio.tab = "home"));

  it("shows the most important one, and that there are more", async () => {
    studio.session = await tigerBuilder({
      firmwareVersion: S705,
      appleModeOff: true,
      batteryLeft: 12,
      batteryCharging: { left: false, right: false, case: null },
    });
    for (const locale of ["en", "zh"] as const) {
      const html = render(locale);
      expect(html.match(/data-attention="\w+"/g)).toEqual(['data-attention="lowBattery"']);
      expect(html).toContain(MESSAGES[locale]["home.attention.more"].replace("{count}", "1"));
    }
  });

  it("keeps the two sides apart in every language when both are low", async () => {
    studio.session = await tigerBuilder({
      batteryLeft: 12,
      batteryRight: 9,
      batteryCharging: { left: false, right: false, case: null },
    });
    for (const [locale, text] of [
      ["en", "Left 12%, Right 9%"],
      ["zh", "左耳 12%、右耳 9%"],
      ["es", "Izquierdo 12% y Derecho 9%"],
      ["ru", "Левый: 12%, Правый: 9%"],
    ] as const) {
      expect(render(locale), locale).toContain(text);
    }
  });

  describe("about an update of Huilian earbuds that is not finished", () => {
    const START = "airreps.huilianUpdate";
    const withNotes = (...notes: HalfDone[]) =>
      fakeStorage(vi.stubGlobal).set(START, JSON.stringify(notes));
    afterEach(() => vi.unstubAllGlobals());

    it("is there without earbuds, says what not to do, and has no way on that leads nowhere", () => {
      studio.session = null;
      withNotes(NOTE);
      for (const locale of ["en", "zh"] as const) {
        const html = render(locale);
        expect(html).toContain(MESSAGES[locale]["fw.second.cutOffLeft"]);
        expect(html).toContain(MESSAGES[locale]["fw.fail.halfLeft"]);
        expect(html).not.toContain(MESSAGES[locale]["common.openFirmware"]);
      }
      withNotes(ONE_DONE);
      expect(render()).toContain(MESSAGES.en["fw.second.rightWaits"]);
    });

    it("says nothing about demo earbuds once they are gone", async () => {
      studio.session = null;
      withNotes({ ...NOTE, pair: { ...NOTE.pair, key: "demo-huilian-default" } });
      expect(render()).toBe("");
    });

    it("is there for the connected pair until it was put away in Firmware", async () => {
      const { session } = await huilianDemo();
      studio.session = session;
      const note = { ...NOTE, pair: pairId(session) };
      withNotes(note);
      expect(render()).toContain(MESSAGES.en["fw.second.cutOffLeft"]);
      hideNote(note);
      expect(render()).toBe("");
      // Studio still knows it: such an earbud must not be sent into the case.
      expect(parseNotes(window.localStorage.getItem(START))).toEqual([note]);
    });
  });

  describe("about what an update reset on HR earbuds", () => {
    let lastId = 7000;
    /** The same pair on a new connection, with what it reports by then. */
    const connect = async (info: Partial<HrSession["info"]> = {}) => {
      const { session } = await hrDemo();
      const pair = { bluetoothName: "Night pods", serial: "TESTCASE000A", serialLeft: "TESTLEFT000A", serialRight: "TESTRGHT000A" };
      const next: HrSession = { ...session, id: ++lastId, kind: "webserial", info: { ...session.info, ...pair, ...info } };
      studio.session = next;
      return next;
    };
    beforeEach(() => {
      const kept = fakeStorage(vi.stubGlobal);
      vi.stubGlobal("localStorage", { ...window.localStorage, removeItem: (key: string) => void kept.delete(key) });
    });
    afterEach(() => vi.unstubAllGlobals());

    it("offers to put it back", async () => {
      saveHrOtaRecovery(await connect());
      expect(render(), "still the connection of the update").toBe("");
      await connect({ bluetoothName: "AirPods Pro" });
      const html = render();
      expect(html).toContain(MESSAGES.en["postFlashRestore.title"]);
      expect(html).toContain("Night pods");
      expect(html).toContain(MESSAGES.en["postFlashRestore.restoreBtn"]);
    });

    it("asks first when it may be another pair, and not again after a no", async () => {
      saveHrOtaRecovery(await connect());
      const other = await connect({ bluetoothName: "AirPods Pro", serial: "FACTORY00001", serialLeft: "", serialRight: "" });
      expect(render()).toContain(MESSAGES.en["flash.whose.name"].replace("{name}", "Night pods"));
      expect(render()).not.toContain(MESSAGES.en["postFlashRestore.restoreBtn"]);
      notThisHrPair(other, loadHrOtaRecovery(other)!.snapshot);
      expect(render()).toBe("");
    });

    it("says nothing without an update before", async () => {
      await connect();
      expect(render()).toBe("");
    });
  });

  it("names a test build by the words people know", () => {
    expect(shortBuildName("V1.2.3 (ULTRA v1.8.0 · Test 1)")).toBe("ULTRA v1.8.0 · Test 1");
    expect(shortBuildName("V1.2.3")).toBe("V1.2.3");
    for (const { version } of COMMUNITY_FIRMWARES.filter((f) => f.tester)) {
      expect(shortBuildName(version).length, version).toBeLessThan(50);
    }
  });

  it("asks for an update for the popup until the comparison finds a build that has it", async () => {
    const session = await tigerBuilder({ firmwareVersion: "V310.1.865.10", isUnpatched86510: true });
    studio.session = session;
    const popupSwitch = () => controlItems(fakeStudio(session).api, session).find((item) => item.id === "popup")!;
    const compare = async (channel: string) => {
      const matchedEntry = COMMUNITY_FIRMWARES.find((f) => f.modelId === describeSession(session).model?.id && f.channel === channel);
      expect(matchedEntry, channel).toBeTruthy();
      session.yfy.verifyInstalledFirmware = async () => ({ matchedEntry }) as FirmwareVerificationResult;
      await runInstalledCheck(session);
    };
    expect(render()).toContain(MESSAGES.en["home.attention.popup"]);
    await compare("official");
    expect(render()).toContain(MESSAGES.en["home.attention.popup"]);
    expect(popupSwitch().blocked).toBeTruthy();
    await compare("community-mod");
    expect(render()).toBe("");
    expect(popupSwitch().blocked).toBeUndefined();
  });

  it("knows on the next visit what the comparison found on this pair", async () => {
    fakeStorage(vi.stubGlobal);
    const old = { firmwareVersion: "V310.1.865.10", isUnpatched86510: true };
    const visit = async (id: number, info = old) => ({ ...(await tigerBuilder(info)), kind: "webserial" as const, id });
    const patched = COMMUNITY_FIRMWARES.find((f) => f.id === "s865-865.10-patched")!;
    const found = async (session: YfySession, partnerMatchesAgent: boolean) => {
      session.yfy.verifyInstalledFirmware = async () =>
        ({ matchedEntry: patched, partnerMatchesAgent }) as FirmwareVerificationResult;
      await runInstalledCheck(session);
    };
    await found(await visit(901), false);
    expect(lacksPopup(await visit(902)), "one earbud only").toBe(true);
    await found(await visit(903), true);
    expect(lacksPopup(await visit(904))).toBe(false);
    // Another pair may still run the official one.
    expect(lacksPopup({ ...(await visit(905)), info: { ...(await visit(905)).info, serial: "TESTSERIAL9" } })).toBe(true);
    vi.unstubAllGlobals();
  });

  it("stays on Home", async () => {
    studio.session = await tigerBuilder({ firmwareVersion: S705, appleModeOff: true });
    expect(render()).toContain(MESSAGES.en["appleModeHint.title"]);
    studio.tab = "controls";
    expect(render()).toBe("");
  });
});

describe("Apple mode on the connected earbud", () => {
  it("is off without the stored key, and not known when nobody answered", async () => {
    const read = async (stored: number | null, silent = false) => {
      const { session, transport } = await tigerBuilderDemo("705.59-ultra");
      if (stored === null) transport.nvkeys.delete(0xfb00);
      else transport.nvkeys.set(0xfb00, new Uint8Array([stored]));
      if (silent) transport.silentNvkeyReads.add(0xfb00);
      return (await session.yfy.handshakeAndRead()).info.appleModeOff;
    };
    expect(await read(1)).toBe(false);
    expect(await read(0)).toBe(true);
    expect(await read(null)).toBe(true);
    expect(await read(0, true)).toBeUndefined();
  });
});
