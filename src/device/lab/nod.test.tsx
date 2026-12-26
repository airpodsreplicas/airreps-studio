import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider, type Locale } from "../../i18n";
import { NOD_OFF, type NodReport, type NodSetting } from "../../lib/nodCorrection";
import { reportLog } from "../../report/sessionLog";
import type { YfySession } from "../../session";
import { LabTab } from "../../tabs/LabTab";
import { tigerBuilderDemo } from "../../testing/demo";
import { MESSAGES } from "../../testing/messages";
import { askNod, meetNod, nodStatus, restoreNod, sendNodAgain, setNod, turnNodOff } from "./nodStore";

const state = vi.hoisted(() => ({
  session: null as unknown,
  pending: {},
  logs: [],
  act: async () => undefined,
  toast: () => {},
  clearLogs: () => {},
  setTab: () => {},
}));
vi.mock("../../session", () => ({ useSession: () => state, asYfy: (s: unknown) => s }));

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal("window", {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
    },
  });
});
afterEach(() => {
  state.session = null;
  vi.unstubAllGlobals();
});

let nextId = 1;
/** A new connection: the earbuds come out of the case and have forgotten everything. */
async function connect(profile: Parameters<typeof tigerBuilderDemo>[0] = "705.59-t8", info: object = {}) {
  const { session, transport } = await tigerBuilderDemo(profile);
  const pair = { ...session, kind: "webserial", id: nextId++, info: { ...session.info, ...info } } as YfySession;
  const sent: number[] = [];
  const send = pair.yfy.nodCommand.bind(pair.yfy);
  vi.spyOn(pair.yfy, "nodCommand").mockImplementation((code) => (sent.push(code), send(code)));
  return { session: pair, transport, sent };
}

function lab(session: YfySession, locale: Locale = "en"): string {
  state.session = session;
  return renderToStaticMarkup(
    <I18nProvider initialLocale={locale}>
      <LabTab />
    </I18nProvider>,
  );
}

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const kept = () => Object.values(JSON.parse(store.get("airreps.nodTest") ?? "{}") as Record<string, NodSetting>);

describe("the values for nods", () => {
  it("are kept for this pair and come back after connecting again", async () => {
    const first = await connect();
    await setNod(first.session, { right: 15 });
    await setNod(first.session, { left: -35 });
    await setNod(first.session, { upright: true });
    expect(first.sent).toEqual([0x4f, 0x65, 0x81]);
    expect(kept()).toMatchObject([{ upright: true, left: -35, right: 15 }]);

    const again = await connect();
    await restoreNod(again.session, () => false);
    expect(again.sent).toEqual([0x81, 0x4f, 0x65]);
    expect(again.transport.nod).toMatchObject({ upright: 1, left: -35, right: 15 });

    // Another pair with the same build has values of its own.
    const other = await connect("705.59-t8", { serial: "TESTSERIAL02" });
    await restoreNod(other.session, () => false);
    expect(other.sent).toEqual([]);
    // The serial number itself is not stored.
    expect(store.get("airreps.nodTest")).not.toContain(first.session.info.serial);
  });

  it("stop being sent by themselves as soon as an update begins", async () => {
    const first = await connect();
    await setNod(first.session, { upright: true, right: 15, left: -35 });
    const again = await connect();
    await expect(restoreNod(again.session, () => again.sent.length > 0)).rejects.toThrow("An update is being installed.");
    expect(again.sent).toEqual([0x81]);
    const locked = await connect();
    await expect(restoreNod(locked.session, () => true)).rejects.toThrow();
    expect(locked.sent).toEqual([]);
  });

  it("all reach an earbud that comes fresh from the case, also when only one is changed", async () => {
    const { session, transport, sent } = await connect();
    await setNod(session, { upright: true });
    await setNod(session, { left: -35 });
    Object.assign(transport.nod, { upright: 0, left: 0, right: 0, side: 0 });
    sent.length = 0;
    await setNod(session, { left: -45 });
    expect(sent).toEqual([0x63, 0x81]);
    expect(transport.nod).toMatchObject({ upright: 1, left: -45 });

    Object.assign(transport.nod, { upright: 0, left: 0, right: 0, side: 1 });
    await sendNodAgain(session);
    expect(transport.nod).toMatchObject({ upright: 1, left: -45, right: 0 });
  });

  it("are gone after Everything off, here and on the earbuds", async () => {
    const { session, transport, sent } = await connect();
    await setNod(session, { right: 15 });
    sent.length = 0;
    await turnNodOff(session);
    expect(sent).toEqual([0x80, 0x4c, 0x6c]);
    expect(transport.nod).toMatchObject({ upright: 0, left: 0, right: 0 });
    expect(kept()).toEqual([]);
    const again = await connect();
    await restoreNod(again.session, () => false);
    expect(again.sent).toEqual([]);
  });

  it("are not kept when the earbuds do not answer, or have nothing to be told apart by", async () => {
    const { session } = await connect();
    await setNod(session, { right: 15 });
    vi.spyOn(session.yfy, "nodCommand").mockRejectedValue(new Error("no answer"));
    await expect(setNod(session, { right: 30 })).rejects.toThrow("no answer");
    expect(kept()).toMatchObject([{ right: 15 }]);
    expect(lab(session)).toContain('aria-valuetext="+15°, 12:30 to 6:30"');

    store.clear();
    const nameless = await connect("705.59-t8", { serial: null });
    await setNod(nameless.session, { right: 20 });
    expect(store.size).toBe(0);
    const html = text(lab(nameless.session));
    expect(html).toContain("+20°");
    expect(html).toContain(MESSAGES.en["lab.nod.forgets"]);
    expect(html).not.toContain(MESSAGES.en["lab.nod.kept"]);
  });

  it("are left alone when the note in the browser is damaged", async () => {
    for (const raw of ["{", "[]", '{"x":{"upright":true,"left":7,"right":0,"at":1}}', "null"]) {
      store.set("airreps.nodTest", raw);
      const { session, sent } = await connect();
      await restoreNod(session, () => false);
      expect(sent, raw).toEqual([]);
    }
  });
});

describe("a problem report", () => {
  it("has every answer in words, also when the packets are folded", async () => {
    const { session } = await connect();
    reportLog.clear();
    await setNod(session, { right: 15, left: -35 });
    await askNod(session);
    await setNod(session, { upright: true });
    const log = reportLog.snapshot();
    reportLog.clear();
    expect(log.filter((e) => e.tag === "nod.report").map((e) => e.text)).toEqual([
      "right earbud answers: upright off, right 15, left -35, 214 changed",
      "right earbud answers: upright off, right 15, left -35, 214 changed",
      "right earbud answers: upright on, not settled, right 15, left -35, 214 changed",
    ]);
  });
});

describe("what the answer means", () => {
  const report: NodReport = { ...NOD_OFF, side: "right", settled: false, changed: 0 };
  const status = (held: Partial<NodReport>, counted: boolean, wanted: Partial<NodSetting> = held) =>
    nodStatus({ sessionId: 1, wanted: { ...NOD_OFF, ...pick(wanted) }, report: { ...report, ...held }, counted });
  const pick = ({ upright = false, left = 0, right = 0 }: Partial<NodSetting>) => ({ upright, left, right });

  it("is said in words", () => {
    expect(nodStatus({ sessionId: 1, wanted: NOD_OFF, report: null, counted: false })).toBe("none");
    expect(status({}, true)).toBe("allOff");
    expect(status({ right: 15 }, false)).toBe("now");
    expect(status({ right: 15 }, true)).toBe("nothing");
    expect(status({ right: 15, changed: 214 }, true)).toBe("works");
    expect(status({ upright: true, settled: true, changed: 3 }, true)).toBe("works");
    // The left angle changes nothing while the right earbud sends the movement.
    expect(status({ left: -35 }, true)).toBe("wrongSide");
    expect(status({ left: -35, upright: true }, true)).toBe("nothing");
    expect(status({}, true, { right: 15 })).toBe("others");
  });
});

describe("the page for it in the Lab", () => {
  it("is there for this one build and for nobody else", async () => {
    for (const locale of ["en", "zh", "es", "it", "ru", "vi"] as const) {
      const { session } = await connect();
      expect(lab(session, locale), locale).toContain(MESSAGES[locale]["lab.nod.title"]);
    }
    for (const profile of ["705.59", "705.59-ultra", "865.10-ultra", "865.8", "505.190"] as const) {
      const { session } = await connect(profile);
      const html = lab(session);
      expect(html, profile).toContain(MESSAGES.en["lab.dumperTitle"]);
      expect(html, profile).not.toContain(MESSAGES.en["lab.nod.title"]);
      expect(html, profile).not.toContain("data-nod");
    }
  });

  it("tells step by step what the earbuds answer", async () => {
    const { session, transport } = await connect();
    expect(text(lab(session))).toContain(MESSAGES.en["lab.nod.none"]);
    await meetNod(session);
    expect(text(lab(session))).toContain(MESSAGES.en["lab.nod.allOff"]);
    await setNod(session, { upright: true });
    expect(text(lab(session))).toContain("Nod a few times, then press “Ask the earbuds”.");
    expect(text(lab(session))).toContain(MESSAGES.en["lab.nod.uprightWaits"]);
    await askNod(session);
    expect(text(lab(session))).toContain("It is working. Movements corrected: 214.");
    expect(text(lab(session))).toContain(MESSAGES.en["lab.nod.uprightWorks"]);
    transport.headMovements = 0;
    await askNod(session);
    expect(text(lab(session))).toContain("Nothing corrected yet. The earbuds only send head movement while the iPhone asks for it");
    Object.assign(transport.nod, { upright: 0 });
    await askNod(session);
    expect(text(lab(session))).toContain("The earbuds have other values than you set here. Press “Send again”.");
  });

  it("shows each angle as the line on the clock", async () => {
    const { session } = await connect();
    for (const [degrees, line] of [
      [0, "0°, 12:00 to 6:00"],
      [15, "+15°, 12:30 to 6:30"],
      [-45, "−45°, 10:30 to 4:30"],
      [60, "+60°, 2:00 to 8:00"],
      [-60, "−60°, 10:00 to 4:00"],
      [-5, "−5°, 11:50 to 5:50"],
    ] as const) {
      await setNod(session, { left: degrees });
      expect(lab(session), line).toContain(`aria-valuetext="${line}"`);
    }
  });
});
