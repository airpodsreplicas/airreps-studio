import fs from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider, type MessageKey } from "../../i18n";
import { NVKEY_CHIME_VOLUME, STOCK_CHIME_VOLUME_RAW } from "../../lib/dspControls";
import { RACE_CMD, RaceClient } from "../../lib/race";
import { S52_SOUND_IMAGE, soundCheckLines } from "../../lib/soundRestore";
import type { SimOptions } from "../../lib/testing/budSimulator";
import { S52Buds, S52Link } from "../../lib/testing/soundSimulator";
import { Redactor } from "../../report/redact";
import { REPORT_LIMITS, validateReportPayload } from "../../report/schema";
import { buildReportPayload } from "../../report/submit";
import { sampleConnectedReport } from "../../report/testFixtures";
import type { YfySession } from "../../session";
import { demoSession } from "../../testing/demoSession";
import { MESSAGES } from "../../testing/messages";
import { errorNote, forgetChimeCheck, noteSent, startChimeCheck, stopChimeCheck, useChimeCheck, type ChimeCheck } from "./check";
import { ChimesOffer } from "./ChimesOffer";
import { ChimesPage } from "./ChimesPage";
import { rowStateOf } from "./verdict";

vi.mock("../../session", () => ({ useSession: () => ({ fotaLock: false, setTab: () => {} }) }));
/** Checks that keep the screen on right now. */
let awake = 0;
vi.mock("../../lib/wakeLock", () => ({
  keepScreenAwake: () => {
    awake++;
    return () => void awake--;
  },
}));

const IMAGE = new Uint8Array(fs.readFileSync(`public/firmware/${S52_SOUND_IMAGE.file}`));
const en = MESSAGES.en;

/** What the app reads from any pair of this maker when it connects. The check asks the rest. */
const { session: base } = await demoSession("yfy");
let connections = 0;

/** Earbuds that say how loud their chimes are. */
class WithVolume extends S52Link {
  protected override answer(...args: Parameters<S52Link["answer"]>) {
    const [, cmd, asked] = args;
    if (cmd !== RACE_CMD.NVKEY_READ || (asked[0] | (asked[1] << 8)) !== NVKEY_CHIME_VOLUME) return super.answer(...args);
    return { type: 0x5b, p: new Uint8Array([STOCK_CHIME_VOLUME_RAW.length, 0, ...STOCK_CHIME_VOLUME_RAW]) };
  }
}

function connect(buds: S52Buds, options: Partial<SimOptions> = {}, Link = S52Link) {
  const link = new Link(buds, options);
  const race = new RaceClient(link);
  return { link, session: { ...base, id: ++connections, kind: "webserial", race } as YfySession };
}

/** Skip the waits: a simulated earbud answers at once or not at all. */
async function ended<T>(action: Promise<T>): Promise<T> {
  let done = false;
  void action.finally(() => (done = true));
  while (!done) await vi.advanceTimersToNextTimerAsync();
  return action;
}

const words = (html: string) => html.replaceAll("&#x27;", "'").replace(/<[^>]+>/g, "\n").replace(/\n+/g, "\n");

function show(session: YfySession) {
  let seen: ChimeCheck | null = null;
  function Peek() {
    seen = useChimeCheck(session);
    return null;
  }
  const html = renderToStaticMarkup(
    <I18nProvider initialLocale="en">
      <ChimesPage session={session} />
      <Peek />
    </I18nProvider>,
  );
  return {
    /** The one thing to do now. */
    primary: [...html.matchAll(/btn-primary[^>]*>.*?<\/svg>([^<]+)</g)].map((m) => m[1]),
    text: words(html),
    check: seen as ChimeCheck | null,
  };
}

const silentPair = () => {
  const buds = new S52Buds(IMAGE);
  buds.update();
  return buds;
};

/** Run the real check and get the page it ends on. */
async function pageAfter(...pair: Parameters<typeof connect>) {
  const { link, session } = connect(...pair);
  await ended(startChimeCheck(session));
  return { link, session, ...show(session) };
}

const download = vi.fn(async () => new Response(IMAGE));
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("fetch", download);
});
afterEach(() => {
  expect(awake).toBe(0);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the check for missing chimes", () => {
  it("does nothing until the button is pressed, and says that it only reads", async () => {
    const { link, session } = connect(silentPair());
    const { text, check, primary } = show(session);
    expect(check).toBeNull();
    expect(primary).toEqual([en["sounds.check.start"]]);
    expect(text).toContain(en["sounds.check.readsOnly"]);
    expect(text).not.toContain(en["sounds.check.send"]);
    expect(link.log).toEqual([]);
  });

  const damaged = () => {
    const buds = new S52Buds(IMAGE);
    buds.flash[1].fill(0xff, 0x150000, 0x151000);
    return buds;
  };
  const ownSet = () => {
    const buds = damaged();
    buds.flash[1][0x142000 + 16] ^= 0x40;
    return buds;
  };
  const ownSetOnBoth = () => {
    const buds = ownSet();
    buds.flash[0].set(buds.flash[1].subarray(0x138000, 0x199000), 0x138000);
    return buds;
  };
  const oneSilent = () => {
    const buds = silentPair();
    buds.flash[0].set(IMAGE, 0x138000);
    return buds;
  };
  const cases: [string, () => S52Buds, MessageKey, MessageKey, MessageKey][] = [
    ["sounds that are all there", () => new S52Buds(IMAGE), "sounds.check.present", "sounds.check.has.present", "sounds.check.has.present"],
    ["sounds an update erased", silentPair, "sounds.check.missing", "sounds.check.has.missing", "sounds.check.has.missing"],
    ["one earbud without sounds", oneSilent, "sounds.check.missingOne", "sounds.check.has.present", "sounds.check.has.missing"],
    ["damaged sounds", damaged, "sounds.check.damaged", "sounds.check.has.present", "sounds.check.has.damaged"],
    ["a set of somebody else", ownSetOnBoth, "sounds.check.other", "sounds.check.has.other", "sounds.check.has.other"],
    ["one earbud with a set of somebody else", ownSet, "sounds.check.otherOne", "sounds.check.has.present", "sounds.check.has.other"],
  ];
  it.each(cases)("shows %s for each earbud, and writes nothing", async (_name, buds, title, left, right) => {
    const { link, text, primary } = await pageAfter(buds());
    expect(text).toContain(en[title]);
    // What is known can be put back on the guided page, which has a report of its own.
    const other = title === "sounds.check.other" || title === "sounds.check.otherOne";
    const fine = title === "sounds.check.present";
    expect(primary).toEqual(fine ? [] : [en[other ? "sounds.check.send" : "s52.steps.chimes"]]);
    expect(text.includes(en["s52.steps.chimes"])).toBe(!other && !fine);
    expect(text.includes(en["sounds.check.send"])).toBe(other || fine);
    expect(text).toContain(`${en["common.leftEarbud"]}\n${en[left]}`);
    expect(text).toContain(`${en["common.rightEarbud"]}\n${en[right]}`);
    expect(link.changes).toEqual([]);
    expect(link.count(RACE_CMD.FOTA_START)).toBe(0);
  });

  it("names left and right by what the earbuds say, not by which one is connected", async () => {
    const buds = oneSilent();
    buds.connected = 1;
    const { text } = await pageAfter(buds);
    expect(text).toContain(`${en["common.leftEarbud"]}\n${en["sounds.check.has.present"]}`);
    expect(text).toContain(`${en["common.rightEarbud"]}\n${en["sounds.check.has.missing"]}`);
  });

  it("says how well the repair is known, and leads to it", async () => {
    const { text, primary } = await pageAfter(silentPair());
    expect(text).toContain("So far one owner has done this on a real pair, right after an update. It is still experimental.");
    expect(primary).toEqual([en["s52.steps.chimes"]]);
    expect(text).toContain(en["common.checkAgain"]);
  });

  it("knows nothing anymore once something was written to the earbuds", async () => {
    const { session } = await pageAfter(silentPair());
    forgetChimeCheck();
    expect(show(session).check).toBeNull();
    // Nor from a check that was still going on.
    const running = startChimeCheck(session);
    forgetChimeCheck();
    expect(await ended(running)).toBeNull();
    expect(show(session).check).toBeNull();
  });

  it("sends owners of complete sounds to the volume of the chimes, where there is one", async () => {
    const { text, primary } = await pageAfter(new S52Buds(IMAGE), {}, WithVolume);
    expect(text).toContain(en["dsp.chimeTitle"]);
    expect(text).toContain(en["common.openControls"]);
    expect(text).not.toContain(en["sounds.check.send"]);
    expect(primary).toEqual([]);
  });

  it("asks for the result where complete sounds have no volume that could be turned down", async () => {
    const { text, primary } = await pageAfter(new S52Buds(IMAGE));
    expect(text).toContain(en["sounds.check.stillQuietSend"]);
    expect(text).not.toContain(en["dsp.chimeTitle"]);
    expect(text).not.toContain(en["common.openControls"]);
    expect(primary).toEqual([]);
  });

  const withOwnSet = (buds: S52Buds) => {
    buds.flash[1].set(ownSet().flash[1].subarray(0x138000, 0x199000), 0x138000);
  };
  /** One earbud answers for both. */
  const sameSide = (buds: S52Buds) => buds.flash[1].set([0x4c], 0xe825);
  const refusals: [string, (b: S52Buds) => void, MessageKey, MessageKey][] = [
    ["an update that waits", (b) => b.note(1, 0x0311, 0x0101, 0x0311), "sounds.check.missing", "sounds.check.why.update"],
    ["sounds that were put back and are gone all the same", (b) => b.note(0, 0x0311, 0x0101, 0x0322), "sounds.check.missing", "sounds.check.why.update"],
    ["the same side twice", sameSide, "sounds.check.unsure", "sounds.check.why.sides"],
    ["the same side twice with an update that waits", (b) => {
      sameSide(b);
      b.note(1, 0x0311, 0x0101, 0x0311);
    }, "sounds.check.unsure", "sounds.check.why.sides"],
    ["the same side twice with a set of somebody else", (b) => {
      sameSide(b);
      withOwnSet(b);
    }, "sounds.check.unsure", "sounds.check.why.sides"],
    ["sounds in another place", (b) => b.flash[1].set([0x14], 0xe01b), "sounds.check.unsure", "sounds.check.why.layout"],
    ["sounds of somebody else on the other earbud", withOwnSet, "sounds.check.missingOne", "sounds.check.why.other"],
    ["another board", (b) => b.flash[1].set([0x20], 0xe802), "sounds.check.unsure", "sounds.check.why.model"],
  ];
  it.each(refusals)("explains %s, holds out no repair and asks for the result", async (_name, change, title, why) => {
    const buds = silentPair();
    change(buds);
    const { link, text, primary } = await pageAfter(buds);
    expect(text).toContain(en[title]);
    expect(text).toContain(en[why]);
    const [first, second] = [en["sounds.check.send"], en["common.checkAgain"]];
    const buttons = why === "sounds.check.why.sides" ? [second, first] : [first, second];
    expect(primary).toEqual([buttons[0]]);
    // What to do now comes first.
    expect(text).toMatch(new RegExp(`\\n${buttons.join("\\n+")}\\n`));
    expect(text).not.toContain(en["sounds.check.outlook"]);
    expect(text).not.toContain(en["s52.steps.chimes"]);
    // No list of what each earbud has when that can't be relied on.
    expect(text.includes(en["common.leftEarbud"])).toBe(title !== "sounds.check.unsure");
    // Nobody asked to write anything, so no text says that nothing was written.
    expect(text).not.toContain("Nothing was written");
    expect(link.changes).toEqual([]);
  });

  it("has nothing to add when the maker's app has put the sounds back", async () => {
    const buds = new S52Buds(IMAGE);
    buds.flash.forEach((_, i) => buds.note(i as 0 | 1, 0x0311, 0x0101, 0x0322));
    const { check, text } = await pageAfter(buds);
    expect(text).toContain(en["sounds.check.present"]);
    expect(text).not.toContain(en["sounds.check.why.updateOnly"]);
    expect(rowStateOf(check)).toBe("identity.check.rowOk");
  });

  it("asks for the result when the sounds are fine but an update was left open", async () => {
    const buds = new S52Buds(IMAGE);
    buds.note(1, 0x0311);
    const { check, text, primary } = await pageAfter(buds);
    expect(text).toContain(en["sounds.check.present"]);
    expect(text).toContain(en["sounds.check.why.updateOnly"]);
    // One thing to do, and nothing about a repair that nobody waits for.
    expect(primary).toEqual([en["sounds.check.send"]]);
    expect(text).not.toContain(en["sounds.check.why.update"]);
    expect(text).not.toContain(en["sounds.check.stillQuietSend"]);
    // The row must not call that "All fine": nobody would open the page then.
    expect(rowStateOf(check)).toBeNull();
  });

  const away: ["gone" | "refused", MessageKey][] = [
    ["gone", "sounds.err.needBoth"],
    // The connected earbud still lists the other one, but passes nothing on.
    ["refused", "sounds.check.err.otherSilent"],
  ];
  it.each(away)("needs both earbuds, and says so when one is %s", async (how, says) => {
    const { text, primary } = await pageAfter(silentPair(), { partnerAway: () => how });
    expect(text).toContain(en[says]);
    expect(primary).toEqual([en["common.checkAgain"]]);
    expect(text).not.toContain(en["common.leftEarbud"]);
  });

  const sending: [string, (b: S52Buds) => void, MessageKey[]][] = [
    ["an update that waits", (b) => b.note(1, 0x0311, 0x0101, 0x0311), ["sounds.check.sendWhy", "sounds.check.send"]],
    ["another board", (b) => b.flash[1].set([0x20], 0xe802), ["sounds.check.sendWhy", "sounds.check.send"]],
  ];
  it.each(sending)("asks for the result only until it was sent: %s", async (_name, change, asks) => {
    const buds = silentPair();
    change(buds);
    const { session, check, text } = await pageAfter(buds);
    for (const key of asks) expect(text).toContain(en[key]);
    if (check?.state !== "done" && check?.state !== "failed") throw new Error("no answer");
    noteSent(check, "AR-7F3K2Q");
    const after = show(session);
    for (const key of asks) expect(after.text).not.toContain(en[key]);
    expect(after.text).toContain(en["sounds.check.sent"]);
    expect(after.text).toContain("AR-7F3K2Q");
    // It can be sent once more, but nothing on the page leads there first.
    expect(after.primary).toEqual([]);
    expect(after.text).toMatch(new RegExp(`${en["common.checkAgain"]}\\n+${en["sounds.check.sendAgain"]}`));
    // A new check has a result of its own.
    await ended(startChimeCheck(session));
    expect(show(session).text).toContain(en["sounds.check.send"]);
  });

  it("puts the reason for a failed check into a report without a word about a repair", async () => {
    const { check } = await pageAfter(silentPair(), { partnerAway: () => "refused" });
    if (check?.state !== "failed") throw new Error("it did not fail");
    expect(errorNote(check.error)).toMatch(/^sounds\.err\.otherSilent \(0x0403: .+\)$/);
  });

  it("asks the earbuds nothing when the sound file does not arrive", async () => {
    download.mockResolvedValueOnce(new Response(null, { status: 503 }));
    const { link, session, text } = await pageAfter(silentPair());
    expect(text).toContain(en["sounds.err.download"]);
    expect(link.log).toEqual([]);
    await ended(startChimeCheck(session));
    expect(show(session).text).toContain(en["sounds.check.missing"]);
  });

  it("explains a lost connection on the next one, where the owner looks", async () => {
    const { text } = await pageAfter(silentPair(), {
      fault: ({ cmd, n }) => (cmd === RACE_CMD.STORAGE_PARTITION_SHA256 && n === 20 ? "drop" : undefined),
    });
    expect(text).toContain(en["sounds.check.err.linkDropped"]);
    const next = connect(silentPair());
    expect(show(next.session).text).toContain(en["sounds.check.err.linkDropped"]);
    await ended(startChimeCheck(next.session));
    expect(show(next.session).text).toContain(en["sounds.check.missing"]);
  });

  it("keeps an answer for its own connection", async () => {
    await pageAfter(silentPair());
    const next = connect(new S52Buds(IMAGE));
    expect(show(next.session).check).toBeNull();
  });

  it("stops at once, and a late answer changes nothing", async () => {
    const { link, session } = connect(silentPair());
    const running = startChimeCheck(session);
    expect(show(session).text).toContain(en["common.stop"]);
    while (show(session).check?.state !== "reading") await vi.advanceTimersToNextTimerAsync();
    expect(show(session).text).toContain("Reading earbud 1 of 2");
    // A phone that locks its screen would lose the connection.
    expect(awake).toBe(1);
    stopChimeCheck();
    expect(show(session).text).toContain(en["sounds.check.stopped"]);
    expect(await ended(running)).toBeNull();
    expect(show(session).check).toEqual({ state: "stopped" });
    expect(link.count(RACE_CMD.STORAGE_PARTITION_SHA256, 1)).toBe(0);
    await ended(startChimeCheck(session));
    expect(show(session).text).toContain(en["sounds.check.missing"]);
  });
});

describe("the result in a report", () => {
  it("arrives as the check wrote it, without a serial number, name or address", async () => {
    const buds = silentPair();
    buds.note(1, 0x0311, 0x0101, 0x0311);
    const { check } = await pageAfter(buds);
    if (check?.state !== "done") throw new Error("no result");
    const lines = soundCheckLines(check.result);
    const message = lines.join("\n");
    const payload = buildReportPayload({
      category: "sound",
      description: "Result of the sound check: The sounds are gone.",
      contact: "",
      locale: "en",
      diagnostics: sampleConnectedReport().diagnostics,
      redactor: new Redactor(),
      now: Date.parse("2026-12-14T10:00:00.000Z"),
      context: { source: "sound-check", message },
    });
    expect(validateReportPayload(payload).ok).toBe(true);
    expect(payload.context).toEqual({ source: "sound-check", message });
    expect(message.length).toBeLessThan(REPORT_LIMITS.contextMessageMax);
    // Nobody asked to write anything.
    expect(message).not.toMatch(/repair|written/);
    // The redactor marks what it takes out. Here there was nothing to take out.
    expect(message).not.toMatch(/([0-9a-f]{2}:){5}|serial|name/i);
  });
});

describe("the way there from Firmware", () => {
  it("asks whether the chimes are gone until the check says so", async () => {
    const { session } = connect(silentPair());
    const offer = () =>
      words(
        renderToStaticMarkup(
          <I18nProvider initialLocale="en">
            <ChimesOffer session={session} locked={false} />
          </I18nProvider>,
        ),
      );
    expect(offer()).toContain(en["sounds.check.offer"]);
    const running = startChimeCheck(session);
    expect(offer()).toContain(en["sounds.checking"]);
    expect(await ended(running)).toMatchObject({ state: "done", hasVolume: false });
    // It has said all there is to see, so the way on is the repair.
    expect(offer()).toContain(en["sounds.check.missing"]);
    expect(offer()).toContain(en["s52.wait.chimesBody"]);
    expect(offer()).toContain(en["s52.steps.chimes"]);
    expect(offer()).not.toContain(en["sounds.check.offer"]);
  });

  it("shows the answer where nothing can be put back", async () => {
    const buds = silentPair();
    buds.note(1, 0x0311, 0x0101, 0x0311);
    const { session } = await pageAfter(buds);
    const html = renderToStaticMarkup(
      <I18nProvider initialLocale="en">
        <ChimesOffer session={session} locked={false} />
      </I18nProvider>,
    );
    expect(words(html)).toContain(en["sounds.check.see"]);
    expect(words(html)).not.toContain(en["s52.steps.chimes"]);
  });
});

describe("the row that opens the page", () => {
  it("says how the check went, and nothing before it was run", async () => {
    const { check: fine } = await pageAfter(new S52Buds(IMAGE));
    const { check: gone } = await pageAfter(silentPair());
    expect(rowStateOf(fine)).toBe("identity.check.rowOk");
    expect(rowStateOf(gone)).toBe("identity.check.rowProblem");
    expect(rowStateOf({ state: "download" })).toBe("common.checking");
    expect(rowStateOf({ state: "stopped" })).toBeNull();
    expect(rowStateOf(null)).toBeNull();
  });
});

describe("putting the sounds back", () => {
  it("is the work of the guided page for S52 earbuds and of nothing else", () => {
    const files = fs
      .readdirSync("src", { recursive: true, encoding: "utf8" })
      .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && !/lib.(soundRestore\.ts|testing)/.test(f));
    expect(files.length).toBeGreaterThan(100);
    const users = files.filter((f) =>
      /\b(restoreSounds|copySoundArea|buildSoundAreaFrame)\b/.test(
        fs.readFileSync(`src/${f}`, "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*/g, ""),
      ),
    );
    expect(users).toEqual(["s52/flow.ts"]);
  });
});
