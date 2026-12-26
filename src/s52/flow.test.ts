import { createHash } from "node:crypto";
import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EN } from "../i18n/en";
import { PeqController } from "../lib/peq";
import { RACE_CMD, RaceClient } from "../lib/race";
import { S52_SOUND_IMAGE, SOUND_END, SOUND_START } from "../lib/soundRestore";
import type { SimEvent, SimFault, SimOptions } from "../lib/testing/budSimulator";
import { S52Buds, S52Link } from "../lib/testing/soundSimulator";
import { YFY_SETTING_ID, YfyDevice } from "../lib/yfy";
import { REPORT_LIMITS } from "../report/schema";
import type { YfySession } from "../session";
import { demoSession } from "../testing/demoSession";
import { BUILD_ID, PACKAGE_SPACE, TEST_FILES, type TestFile } from "./files";
import { JOURNAL_KEY } from "./place";

/** The whole page against simulated S52 earbuds that lose their sounds to an update, like real ones. */

vi.mock("../lib/wakeLock", () => ({ keepScreenAwake: () => () => {} }));

const SOUNDS = new Uint8Array(fs.readFileSync(`public/firmware/${S52_SOUND_IMAGE.file}`));
const packageOf = ({ name }: TestFile) => new Uint8Array(fs.readFileSync(`public/firmware/${name}`));
const PACKAGES = { left: packageOf(TEST_FILES.left), right: packageOf(TEST_FILES.right) };
const CONNECTED_CHIME = 0x2018;
const UPDATE_START = 0x13a000;
const BUDS = [0, 1] as const;
const SIDE = { L: 0, R: 1 };
const {
  STORAGE_PARTITION_ERASE: ERASE,
  STORAGE_PAGE_PROGRAM: WRITE,
  FOTA_INTEGRITY_CHECK: VERIFY,
  FOTA_WRITE_STATE: NOTE,
  FOTA_COMMIT: COMMIT,
  FOTA_START_TRANSACTION: BEGIN,
} = RACE_CMD;

/** With a serial number, so that the page can tell two pairs apart. */
class TestBuds extends S52Buds {
  serial: string | null = "H1TEST00Q1L2";
}

const same = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(Buffer.from(b));
/** All that belongs to neither the update nor the sounds, but the notes the earbuds write themselves. */
const everythingElse = (buds: S52Buds, start = UPDATE_START) =>
  buds.flash.map((f) => createHash("sha256").update(f.subarray(0, SOUND_START)).update(f.subarray(start + PACKAGE_SPACE, 0x1ff000)).digest("hex"));

/** What the server sends. A test can swap a file for another. */
let served: Record<string, Uint8Array>;
let stored: Map<string, string>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  served = {
    [TEST_FILES.left.name]: PACKAGES.left,
    [TEST_FILES.right.name]: PACKAGES.right,
    [S52_SOUND_IMAGE.file]: SOUNDS,
  };
  vi.stubGlobal("fetch", async (url: string) => {
    const file = Object.keys(served).find((name) => url.includes(name));
    return file ? new Response(served[file].slice()) : new Response(null, { status: 404 });
  });
  stored = new Map();
  const localStorage = {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key),
  };
  vi.stubGlobal("window", { localStorage });
  vi.stubGlobal("localStorage", localStorage);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Skips the waits: a simulated earbud answers at once or not at all. */
async function ended<T>(action: Promise<T>): Promise<T> {
  let done = false;
  const end = () => void (done = true);
  action.then(end, end);
  while (!done) await vi.advanceTimersToNextTimerAsync();
  return action;
}

const { session: base } = await demoSession("yfy");
let connections = 0;
/** Every range of flash that a command changed, by what was going on. */
type Change = { bud: 0 | 1; from: number; to: number };

/** Real S52 earbuds don't answer the first question for their side. The second one they do. */
const LIKE_REAL: Partial<SimOptions> = {
  silentSide: true,
  nvkeySide: "own",
  fileLength: [TEST_FILES.left.size, TEST_FILES.right.size],
};

/** The page in a browser. `reopen` is a closed tab: only what was stored is left. */
async function openPage(buds: TestBuds) {
  const load = async () => {
    vi.resetModules();
    return {
      ...(await import("./flow")),
      ...(await import("./journal")),
      ...(await import("./steps")),
      ...(await import("../i18n/format")),
      ...(await import("../lib/say")),
      ...(await import("./waiting")),
      ...(await import("../device/chimes/check")),
      ...(await import("../firmware/installs")),
    };
  };
  let page = await load();
  let session: YfySession | null = null;
  let link: S52Link | null = null;
  const changes: Record<"update" | "sounds", Change[]> = { update: [], sounds: [] };
  const locked: boolean[] = [];
  const host = { setFotaLock: (on: boolean) => void locked.push(on), expectRestart: vi.fn() };
  const verdict = () => page.verdictFor(session, page.readFlow());
  const during = async (what: keyof typeof changes, job: Promise<boolean>) => {
    const from = link!.changes.length;
    const ok = await ended(job);
    changes[what].push(...link!.changes.slice(from));
    return ok;
  };
  return {
    changes,
    locked,
    host,
    verdict,
    get page() {
      return page;
    },
    get link() {
      return link!;
    },
    get session() {
      return session!;
    },
    async reopen() {
      page = await load();
    },
    connect(fault?: (e: SimEvent) => SimFault, options: Partial<SimOptions> = {}, Link = S52Link) {
      link = new Link(buds, { ...LIKE_REAL, fault, ...options });
      const race = new RaceClient(link);
      const { version } = buds.firmware(buds.connected);
      session = {
        ...base,
        id: ++connections,
        kind: "webserial",
        race,
        yfy: new YfyDevice(race),
        peq: new PeqController(race, "ab1562"),
        info: { ...(base as YfySession).info, firmwareVersion: `130.6.52.${version}`, fotaCompany: "S52_cc pro", serial: buds.serial },
      } as YfySession;
    },
    /** "Save a copy" is done: what the button there notes. */
    keep: () => page.patchJournal({ kept: verdict()!.toSave }),
    step: () => page.currentStep(page.readFlow(), page.readJournal(), verdict()),
    steps: () => page.stepsFor(page.readFlow(), page.readJournal(), verdict()),
    problem: () => page.readFlow().failure && page.textOf(page.english, page.readFlow().failure!.error),
    check: () => during("sounds", page.check(session!)),
    copy: () => ended(page.copy(session!)),
    install: () => during("update", page.install(session!, host)),
    putBack: () => during("sounds", page.putChimesBack(session!, host)),
  };
}
type Page = Awaited<ReturnType<typeof openPage>>;

/** Nothing outside of the two places that the engines may write to, and each only by its own. */
function expectInside({ changes }: Page, start = UPDATE_START) {
  for (const { from, to } of changes.update) {
    expect(from).toBeGreaterThanOrEqual(start);
    expect(to).toBeLessThanOrEqual(start + PACKAGE_SPACE);
  }
  for (const { from, to } of changes.sounds) {
    expect(from).toBeGreaterThanOrEqual(SOUND_START);
    expect(to).toBeLessThanOrEqual(SOUND_END);
  }
}

function expectFinished(buds: S52Buds) {
  for (const bud of BUDS) {
    expect(buds.firmware(bud)).toEqual({ version: 128, test: true });
    expect(same(buds.flash[bud].subarray(SOUND_START, SOUND_END), SOUNDS)).toBe(true);
    expect(buds.findSound(bud, CONNECTED_CHIME)).not.toBeNull();
  }
  for (const { bud, packageFor } of buds.installs) expect(SIDE[packageFor]).toBe(bud);
}

/** The error that a job of the page ended with. */
const detail = ({ page }: Page) => page.detailOf(page.readFlow().failure!.error);
const states = ({ page }: Page) => page.readFlow().inspection!.earbuds.map((e) => e.updateState);

/** Does what the page asks for until both earbuds are finished. */
async function goOn(owner: Page) {
  for (let i = 0; i < 6; i++) {
    owner.connect();
    expect(await owner.check(), owner.problem() ?? "").toBe(true);
    const { next } = owner.verdict()!;
    if (next === "done") return;
    if (next === "install") expect(await owner.install(), owner.problem() ?? "").toBe(true);
    else if (next === "sounds") expect(await owner.putBack(), owner.problem() ?? "").toBe(true);
    else throw new Error(`stuck: ${JSON.stringify(owner.verdict())}`);
  }
  throw new Error("still not finished");
}

/** Up to the moment before the install button. */
async function ready(buds: TestBuds, fault?: (e: SimEvent) => SimFault, options?: Partial<SimOptions>): Promise<Page> {
  const owner = await openPage(buds);
  owner.connect(fault, options);
  expect(await owner.check(), owner.problem() ?? "").toBe(true);
  expect(owner.verdict()).toMatchObject({ next: "install", or: null, installed: 0, begun: false, failed: [] });
  owner.keep();
  expect(owner.step()).toBe("agree");
  return owner;
}

/** An S52 whose sounds another update has erased. */
function silentPair(options?: ConstructorParameters<typeof S52Buds>[1]): TestBuds {
  const buds = new TestBuds(SOUNDS, options);
  buds.update();
  return buds;
}

/** The fault for one command, counted from 0. */
const nth = (cmd: number, role: 0 | 1, at: number, how: SimFault = "drop") => {
  let seen = 0;
  return (e: SimEvent) => (e.cmd === cmd && e.role === role && seen++ === at ? how : undefined);
};

describe("the whole way", () => {
  it.each([
    { version: 128, connected: 0 },
    { version: 29, connected: 1 },
  ] as const)("brings .$version to the test version and the chimes back, earbud $connected connected", async ({ version, connected }) => {
    const buds = new TestBuds(SOUNDS, { version });
    buds.connected = connected;
    const owner = await openPage(buds);
    const rest = everythingElse(buds);
    expect(owner.step()).toBe("check");
    owner.connect();
    expect(await owner.check(), owner.problem() ?? "").toBe(true);
    expect(owner.verdict()).toEqual({ next: "install", or: null, installed: 0, begun: false, failed: [], blocked: [], toSave: {} });

    expect(owner.step()).toBe("save");
    expect(await owner.copy()).toBe(true);
    const { copies } = owner.page.readFlow();
    expect(same(copies!.left, SOUNDS) && same(copies!.right, SOUNDS)).toBe(true);
    owner.keep();
    owner.page.patchJournal({ hasDump: true });
    expect(owner.step()).toBe("agree");
    // Up to here nothing was written.
    expect(owner.link.changes).toEqual([]);
    expect(everythingElse(buds)).toEqual(rest);

    expect(await owner.install(), owner.problem() ?? "").toBe(true);
    expect(owner.link.connected).toBe(false);
    expect(owner.host.expectRestart).toHaveBeenLastCalledWith({ build: expect.stringContaining("S52") });
    expect(owner.locked).toEqual([true, false]);
    expect(buds.installs).toHaveLength(2);
    expect(owner.step()).toBe("install");
    // The sounds are really gone now, as on the real board.
    for (const bud of BUDS) expect(buds.findSound(bud, CONNECTED_CHIME)).toBeNull();

    // The tab is closed. Everything the page needs to know is on the earbuds.
    await owner.reopen();
    expect(owner.step()).toBe("install");
    buds.connected = (1 - connected) as 0 | 1;
    owner.connect();
    expect(await owner.check()).toBe(true);
    expect(owner.verdict()).toMatchObject({ next: "sounds", or: null, installed: 2, begun: false });
    for (const e of owner.page.readFlow().inspection!.earbuds) {
      expect(e.header.version).toBe("130.6.52.128");
      expect(e.updateState).toBe(0x0101);
      expect(e.found).toBe("missing");
    }
    expect(owner.step()).toBe("chimes");
    expect(await owner.putBack(), owner.problem() ?? "").toBe(true);
    expect(owner.verdict()).toMatchObject({ next: "done", installed: 2 });
    expectFinished(buds);
    expectInside(owner);
    expect(owner.changes.update.length).toBeGreaterThan(2 * 191);
    expect(owner.changes.sounds.length).toBeGreaterThan(2 * 90);

    // The questions need no connection.
    owner.link.close();
    expect(owner.step()).toBe("listen");
    owner.page.patchJournal({ chime: "both" });
    expect(owner.step()).toBe("iphone");
    owner.page.patchJournal({ iphone: "yes" });
    expect(owner.step()).toBe("report");
    expect(owner.steps()).toContain("iphone");
    const text = owner.page.journalText(owner.page.readJournal());
    expect(text.length).toBeLessThan(REPORT_LIMITS.contextMessageMax);
    expect(text).toContain("chime: both; iPhone: yes; 2 MB copy: yes");
    expect(text).toContain(`130.6.52.${version}, update state 0xffff`);
    expect(text).toContain("130.6.52.128, update state 0x0101");
    for (const what of ["check", "copied", "install-start", "install-sent", "installed", "chimes-start", "chimes-done"]) {
      expect(text).toContain(` ${what}`);
    }
    expect(text).toContain("runs test");
  });

  it("does not touch the firmware, the settings or anything else on the way", async () => {
    const buds = new TestBuds(SOUNDS);
    const owner = await ready(buds);
    const rest = everythingElse(buds);
    // The last thing before the earbuds install it themselves.
    owner.connect((e) => (e.cmd === COMMIT ? "drop-before" : undefined));
    expect(await owner.check()).toBe(true);
    expect(await owner.install()).toBe(false);
    expect(buds.installs).toEqual([]);
    expect(everythingElse(buds)).toEqual(rest);
    expectInside(owner);
  });
});

describe("an update that is cut off", () => {
  it.each([
    ["when it starts", nth(BEGIN, 0, 0)],
    ["at the first erase", nth(ERASE, 0, 0)],
    ["while the first earbud is erased", nth(ERASE, 0, 100)],
    ["at the first page", nth(WRITE, 0, 0, "drop-before")],
    ["while the first earbud is written", nth(WRITE, 0, 1500)],
    ["when the first earbud compares its copy", nth(VERIFY, 0, 0)],
    ["when the first earbud notes that its copy is complete", nth(NOTE, 0, 0)],
    ["when the second earbud starts", nth(BEGIN, 1, 0)],
    ["while the second earbud is erased", nth(ERASE, 1, 50)],
    ["while the second earbud is written", nth(WRITE, 1, 2500)],
    ["when the second earbud compares its copy", nth(VERIFY, 1, 0)],
    ["when the second earbud notes that its copy is complete", nth(NOTE, 1, 0)],
    ["before the first command to install", nth(COMMIT, 1, 0, "drop-before")],
    ["after the first command to install: one earbud has it", nth(COMMIT, 1, 0)],
    ["before the second command to install: one earbud has it", nth(COMMIT, 0, 0, "drop-before")],
    ["after the second command to install", nth(COMMIT, 0, 0)],
  ])("goes on in a new tab: %s", async (_, fault) => {
    const buds = new TestBuds(SOUNDS);
    const owner = await ready(buds);
    owner.connect(fault);
    expect(await owner.check()).toBe(true);
    await owner.install();
    expect(owner.link.connected).toBe(false);
    expect(owner.locked.at(-1)).toBe(false);
    await owner.reopen();
    await goOn(owner);
    expectFinished(buds);
    expectInside(owner);
  });

  it("says that only one earbud has it, and installs on both again", async () => {
    const buds = new TestBuds(SOUNDS);
    const owner = await ready(buds, nth(COMMIT, 1, 0));
    expect(await owner.install()).toBe(false);
    expect(buds.installs).toEqual([{ bud: 1, packageFor: "R" }]);
    // Whether it arrived is something only the earbuds know.
    expect(owner.step()).toBe("install");
    owner.connect();
    expect(await owner.check()).toBe(true);
    expect(owner.verdict()).toMatchObject({ next: "install", installed: 1, begun: true, failed: [] });
    expect(owner.page.didNotInstall(owner.page.readJournal())).toBe(true);
    expect(owner.step()).toBe("agree");
    expect(await owner.install(), owner.problem() ?? "").toBe(true);
    await goOn(owner);
    expectFinished(buds);
  });

  it("can be left alone: the chimes come back without the test version", async () => {
    const buds = new TestBuds(SOUNDS);
    const owner = await ready(buds, nth(WRITE, 0, 1500));
    expect(await owner.install()).toBe(false);
    owner.connect();
    expect(await owner.check()).toBe(true);
    expect(owner.verdict()).toMatchObject({ next: "install", or: "sounds", begun: true });
    owner.page.prefer("sounds");
    expect(owner.step()).toBe("chimes");
    expect(await owner.putBack(), owner.problem() ?? "").toBe(true);
    for (const bud of BUDS) {
      expect(buds.firmware(bud)).toEqual({ version: 128, test: false });
      expect(buds.findSound(bud, CONNECTED_CHIME)).not.toBeNull();
    }
    expect(owner.verdict()).toMatchObject({ next: "install", or: null, begun: false });
    expect(owner.step()).toBe("listen");
    expect(owner.steps()).not.toContain("iphone");
    expectInside(owner);
  });

  it("has nothing to save anymore once the first chimes are erased", async () => {
    const buds = new TestBuds(SOUNDS, { updateStart: [SOUND_START, SOUND_START] });
    const owner = await ready(buds, nth(ERASE, 0, 0));
    expect(await owner.install()).toBe(false);
    owner.connect();
    expect(await owner.check()).toBe(true);
    // No page of the test is there yet, so the earbuds alone don't show who has erased it.
    expect(owner.verdict()).toMatchObject({ next: "sounds", or: "install", begun: false });
    owner.page.prefer("install");
    expect(owner.step()).toBe("agree");
  });

  it("stops when the owner asks for it, and tells the earbuds", async () => {
    const buds = new TestBuds(SOUNDS);
    let writes = 0;
    const owner: Page = await ready(buds, (e) => {
      if (e.cmd === WRITE && ++writes === 700) owner.page.stopJob();
      return undefined;
    });
    expect(await owner.install()).toBe(false);
    expect(owner.problem()).toBe(EN["s52.err.stopped"]);
    expect(owner.page.readFlow().failure!.stopped).toBe(true);
    expect(owner.link.log.at(-1)).toMatchObject({ cmd: RACE_CMD.FOTA_STOP, payload: new Uint8Array([7, 1, 0xff, 0]) });
    expect(buds.installs).toEqual([]);
    expect(writes).toBeLessThan(710);
    expect(await owner.check()).toBe(true);
    expect(owner.verdict()).toMatchObject({ next: "install", or: "sounds", begun: true });
  });
});

/**
 * The earbuds of the first volunteer, exactly as they answer: `.128` from the maker's app, the
 * space for updates right on the first chime, and no note. Two questions of the connection get
 * an answer without a value, and the version is in a third one.
 */
class FirstPairLink extends S52Link {
  protected override answer(role: 0 | 1, cmd: number, p: Uint8Array, relayed: boolean, lost: boolean) {
    const [RESPONSE, INDICATION] = [0x5b, 0x5d];
    if (cmd === RACE_CMD.GET_SDK_VERSION) return { type: RESPONSE, p: new Uint8Array([3]) };
    if (cmd === RACE_CMD.NVKEY_READ && p[0] === 0x06 && p[1] === 0xfc) return { type: RESPONSE, p: new Uint8Array([0, 0]) };
    if (cmd === RACE_CMD.FOTA_GET_VERSION) {
      const text = new TextEncoder().encode("130.6.52.128");
      return { type: INDICATION, p: new Uint8Array([0, 1, 0xff, text.length, ...text]) };
    }
    if (cmd === RACE_CMD.YFY_VENDOR && p[0] === 0x0a) {
      const settings = new Uint8Array(40).fill(0xff);
      settings.set([0x0a, 0, 1]);
      settings[YFY_SETTING_ID.POPUP_OFF] = 0;
      return { type: RESPONSE, p: settings };
    }
    return super.answer(role, cmd, p, relayed, lost);
  }
}

describe("the pair of the first volunteer", () => {
  const START = 0x138000;
  const firstPair = () => {
    const buds = new TestBuds(SOUNDS, { version: 128, updateStart: [START, START] });
    buds.serial = null;
    return buds;
  };
  /** A connection with everything that Studio asks for when it is made. */
  async function connect(owner: Page, fault?: (e: SimEvent) => SimFault) {
    owner.connect(fault, {}, FirstPairLink);
    const { info } = await ended(owner.session.yfy.handshakeAndRead());
    Object.assign(owner.session, { info });
    return info;
  }

  it("is known by its other answers and may take part", async () => {
    const buds = firstPair();
    const owner = await openPage(buds);
    const rest = everythingElse(buds, START);
    expect(await connect(owner)).toMatchObject({ firmwareVersion: "130.6.52.128", fotaCompany: "S52_cc pro", serial: null });
    expect(await owner.check(), owner.problem() ?? "").toBe(true);
    const { inspection } = owner.page.readFlow();
    expect(owner.page.linesOf(inspection!)).toEqual([
      "left (connected): S52_cc pro AB1562F_L 130.6.52.128, update state 0xffff, update area 0x138000+0x0c7000 storage 0, sound area 0x138000+0x0b9000 storage 0, sounds present, 0 of 97 sectors differ, runs maker, battery 80",
      "right (other): S52_cc pro AB1562F_R 130.6.52.128, update state 0xffff, update area 0x138000+0x0c7000 storage 0, sound area 0x138000+0x0b9000 storage 0, sounds present, 0 of 97 sectors differ, runs maker, battery 80",
    ]);
    expect(owner.verdict()).toEqual({ next: "install", or: null, installed: 0, begun: false, failed: [], blocked: [], toSave: {} });

    // The long read that this link did not survive is not needed: the file is the same.
    expect(owner.step()).toBe("save");
    owner.keep();
    expect(owner.step()).toBe("agree");
    expect(owner.link.changes).toEqual([]);
    expect(await owner.install(), owner.problem() ?? "").toBe(true);
    await owner.reopen();
    await connect(owner);
    expect(await owner.check()).toBe(true);
    expect(owner.verdict()).toMatchObject({ next: "sounds", installed: 2 });
    expect(await owner.putBack(), owner.problem() ?? "").toBe(true);
    expect(owner.verdict()).toMatchObject({ next: "done" });
    expectFinished(buds);
    expectInside(owner, START);
    expect(everythingElse(buds, START)).not.toEqual(rest);
    expect(owner.changes.update[0]).toMatchObject({ from: START });
  });

  it.each([
    ["at the first erase", nth(ERASE, 0, 0)],
    ["while the first earbud is written", nth(WRITE, 0, 1500)],
    ["while the second earbud is written", nth(WRITE, 1, 2500)],
    ["between the two commands to install", nth(COMMIT, 1, 0)],
  ])("goes on after its link was lost %s", async (_, fault) => {
    const buds = firstPair();
    const owner = await openPage(buds);
    await connect(owner);
    expect(await owner.check()).toBe(true);
    owner.keep();
    await connect(owner, fault);
    expect(await owner.check()).toBe(true);
    expect(await owner.install()).toBe(false);
    await owner.reopen();
    for (let i = 0; i < 4 && owner.verdict()?.next !== "done"; i++) {
      await connect(owner, i === 1 ? nth(WRITE, 1, 700) : undefined);
      expect(await owner.check(), owner.problem() ?? "").toBe(true);
      await (owner.verdict()!.next === "install" ? owner.install() : owner.putBack());
    }
    expectFinished(buds);
    expectInside(owner, START);
  });

  it("gets its chimes back without the test version", async () => {
    const buds = firstPair();
    buds.update(START);
    const owner = await openPage(buds);
    await connect(owner);
    expect(await owner.check()).toBe(true);
    expect(owner.verdict()).toMatchObject({ next: "sounds", or: "install", blocked: [] });
    expect(await owner.putBack(), owner.problem() ?? "").toBe(true);
    for (const bud of BUDS) expect(same(buds.flash[bud].subarray(SOUND_START, SOUND_END), SOUNDS)).toBe(true);
    // Now they are the maker's, and there is nothing left to save.
    expect(owner.verdict()).toMatchObject({ next: "install", toSave: {} });
  });
});

describe("what the earbuds have noted", () => {
  it("counts the last note of the maker's app as finished", async () => {
    const buds = new TestBuds(SOUNDS);
    for (const bud of BUDS) buds.note(bud, 0x0311, 0x0101, 0x0322);
    const owner = await ready(buds);
    expect(states(owner)).toEqual([0x0322, 0x0322]);
    expect(await owner.install(), owner.problem() ?? "").toBe(true);
    await goOn(owner);
    expectFinished(buds);
  });

  it.each([
    ["both", [0, 1]],
    ["the connected one", [0]],
    ["the other one", [1]],
  ] as const)("begins again when the start-up program did not take it on %s", async (_, refusing) => {
    const buds = new TestBuds(SOUNDS);
    const real = buds.install.bind(buds);
    buds.install = (bud, file) => ((refusing as readonly number[]).includes(bud) ? void buds.addNote(bud, 0x0102) : real(bud, file));
    const owner = await ready(buds);
    await owner.install();
    owner.connect();
    expect(await owner.check()).toBe(true);
    // The chimes can't be written with that note, so the one way on is the library's own.
    expect(owner.verdict()).toMatchObject({ next: "install", or: null, begun: true, installed: 2 - refusing.length, failed: [], blocked: ["failed"] });
    expect(owner.step()).toBe("agree");
    expect(await owner.putBack()).toBe(false);
    expect(owner.changes.sounds).toEqual([]);
    buds.install = real;
    owner.connect();
    await owner.check();
    expect(await owner.install(), owner.problem() ?? "").toBe(true);
    await goOn(owner);
    expectFinished(buds);
  });

  it.each([
    ["a complete copy", 0x0311, "copied"],
    ["a failure", 0x0102, "failed"],
    ["something nobody knows", 0x0201, "unknown"],
  ])("never installs again on two earbuds that have it, with a note of %s", async (_, state, block) => {
    for (const noted of [[0, 1], [0], [1]] as (0 | 1)[][]) {
      stored.clear();
      const buds = new TestBuds(SOUNDS);
      const owner = await ready(buds);
      expect(await owner.install()).toBe(true);
      for (const bud of noted) buds.addNote(bud, state);
      owner.connect();
      expect(await owner.check()).toBe(true);
      expect(owner.verdict()).toMatchObject({ next: null, or: null, installed: 2, begun: false, blocked: [block] });
      // The installation is done: what is in the way belongs to the next step.
      expect(owner.step()).toBe("chimes");
      expect(owner.page.readJournal().events.at(-1)!.what).toBe("installed");
      expect(await owner.install()).toBe(false);
      await owner.check();
      expect(await owner.putBack()).toBe(false);
      expect(owner.link.changes).toEqual([]);
      // The note can be gone after the next restart. Then it goes on.
      for (const bud of noted) buds.addNote(bud, 0x0101);
      await goOn(owner);
      expectFinished(buds);
      // Later, with all chimes there, a note does not change that it is finished.
      for (const bud of noted) buds.addNote(bud, state);
      owner.connect();
      await owner.check();
      expect(owner.verdict()).toMatchObject({ next: "done" });
    }
  });

  it.each([
    ["is in the case", (b: TestBuds) => void (b.charging = true), ["case"]],
    ["has little power left", (b: TestBuds) => void (b.battery = [60, 18]), ["battery"]],
    ["is empty and in the case", (b: TestBuds) => void ((b.charging = true), (b.battery = [18, 60])), ["case", "battery"]],
  ])("says what the chimes need when an earbud %s after the installation", async (_, change, blocked) => {
    const buds = new TestBuds(SOUNDS);
    const owner = await ready(buds);
    expect(await owner.install()).toBe(true);
    change(buds);
    owner.connect();
    expect(await owner.check()).toBe(true);
    expect(owner.verdict()).toMatchObject({ next: null, installed: 2, blocked });
    expect(owner.step()).toBe("chimes");
    buds.charging = false;
    // Enough for the chimes, not for another installation.
    buds.battery = [30, 30];
    await goOn(owner);
    expectFinished(buds);
  });
});

describe("a stop in the middle", () => {
  it.each([
    ["the first earbud is written", 0, false, [0xffff, 0xffff]],
    ["the second earbud is written", 1, true, [0x0311, 0xffff]],
  ] as const)("says what is still possible while %s", async (_, role, holdsCopy, notes) => {
    const buds = new TestBuds(SOUNDS);
    let n = 0;
    let said: boolean | undefined;
    const owner: Page = await ready(buds, (e) => {
      if (e.cmd === WRITE && e.role === role && ++n === 700) {
        said = owner.page.readFlow().job!.holdsCopy;
        owner.page.stopJob();
      }
      return undefined;
    });
    expect(await owner.install()).toBe(false);
    expect(said).toBe(holdsCopy);
    expect(await owner.check()).toBe(true);
    expect(states(owner)).toEqual(notes);
    expect(owner.verdict()).toMatchObject({ next: "install", or: holdsCopy ? null : "sounds", begun: true });
    expect(await owner.putBack()).toBe(!holdsCopy);
  });

  it("goes on when an earbud installs its copy by itself after that", async () => {
    const buds = new TestBuds(SOUNDS);
    let n = 0;
    const owner: Page = await ready(buds, (e) => {
      if (e.cmd === WRITE && e.role === 1 && ++n === 700) owner.page.stopJob();
      return undefined;
    });
    await owner.install();
    buds.install(0, "L");
    owner.connect();
    expect(await owner.check()).toBe(true);
    // Now it holds back nothing, and the chimes can come first too.
    expect(owner.verdict()).toMatchObject({ next: "install", or: "sounds", installed: 1 });
    await goOn(owner);
    expectFinished(buds);
  });
});

describe("chimes that look like a set nobody knows", () => {
  /** The earbuds trade places while the first one is written, and a page of the other file ends up in the wrong one. */
  async function mixedUp() {
    const buds = new TestBuds(SOUNDS);
    let n = 0;
    const owner = await ready(buds, (e) => {
      if (e.cmd === WRITE && e.role === 0 && n++ === 128) buds.connected = 1;
      return undefined;
    });
    expect(await owner.install()).toBe(false);
    owner.link.close();
    owner.connect();
    return { buds, owner };
  }

  it("are damaged ones when all that is wrong is from this test", async () => {
    for (const way of ["install", "sounds"] as const) {
      stored.clear();
      const { buds, owner } = await mixedUp();
      expect(await owner.check()).toBe(true);
      expect(owner.page.readFlow().inspection!.earbuds.map((e) => e.found)).toContain("damaged");
      expect(owner.verdict()).toMatchObject({ failed: [], blocked: [] });
      expect(await (way === "install" ? owner.install() : owner.putBack()), owner.problem() ?? "").toBe(true);
      await goOn(owner);
      expectFinished(buds);
      expectInside(owner);
    }
  });

  it("stay untouched without an installation that was begun here", async () => {
    const { owner } = await mixedUp();
    owner.page.startOver();
    expect(await owner.check()).toBe(true);
    expect(owner.verdict()).toMatchObject({ next: null, failed: ["sounds"], blocked: ["chimes"] });
    expect(await owner.putBack()).toBe(false);
    expect(owner.changes.sounds).toEqual([]);
  });

  it("stay untouched when one page is from somewhere else", async () => {
    for (const found of BUDS) {
      stored.clear();
      const { buds, owner } = await mixedUp();
      // Another number in the list of chimes: a set of somebody else.
      buds.flash[found].set(SOUNDS, SOUND_START);
      buds.flash[found][SOUND_START + 0x10] ^= 1;
      expect(await owner.check()).toBe(true);
      expect(owner.page.readFlow().inspection!.begunHere).toBe(true);
      expect(owner.verdict()).toMatchObject({ next: null, blocked: ["chimes"] });
      expect(owner.verdict()!.failed).toContain("sounds");
      expect(await owner.install()).toBe(false);
      await owner.check();
      expect(await owner.putBack()).toBe(false);
      expect(owner.link.changes).toEqual([]);
    }
  });
});

describe("a second pair in the same browser", () => {
  const second = () => {
    const buds = silentPair();
    buds.serial = "H1TEST00Q1L3";
    return buds;
  };
  async function saved(buds: TestBuds) {
    const owner = await openPage(buds);
    owner.connect();
    expect(await owner.check()).toBe(true);
    owner.page.prefer("install");
    expect(owner.step()).toBe("save");
    expect(await owner.copy()).toBe(true);
    owner.keep();
    expect(owner.step()).toBe("agree");
    owner.page.answer({ chime: "none" });
    return owner;
  }

  it("has its own journal and its own copy to save", async () => {
    const first = silentPair();
    const owner = await saved(first);
    const other = await openPage(second());
    other.connect();
    expect(await other.check()).toBe(true);
    other.page.prefer("install");
    expect(other.step()).toBe("save");
    expect(other.page.readJournal()).toMatchObject({ kept: null, chime: null });
    expect(other.page.readJournal().events.map((e) => e.what)).toEqual(["check"]);

    // Back to the first one, which goes on where it was.
    await owner.reopen();
    owner.connect();
    expect(await owner.check()).toBe(true);
    owner.page.prefer("install");
    expect(owner.step()).toBe("agree");
    expect(owner.page.readJournal().chime).toBe("none");
  });

  it("does not pass for the first one when it has no serial number", async () => {
    const owner = await saved(silentPair());
    const buds = silentPair();
    buds.serial = null;
    buds.flash[1][0x150000] ^= 1;
    const other = await openPage(buds);
    other.connect();
    expect(await other.check()).toBe(true);
    other.page.prefer("install");
    expect(other.step()).toBe("save");
    expect(owner.page.readFlow().copies).not.toBeNull();
  });

  it("does not get the copies that were read from the first one", async () => {
    const buds = silentPair();
    const owner = await saved(buds);
    owner.connect();
    expect(await owner.check()).toBe(true);
    expect(owner.page.readFlow().copies).not.toBeNull();
    buds.flash[1][0x150000] ^= 1;
    owner.connect();
    expect(await owner.check()).toBe(true);
    expect(owner.page.readFlow().copies).toBeNull();
    owner.page.prefer("install");
    expect(owner.step()).toBe("save");
  });

  it("is not what comes back from the installation with another serial number", async () => {
    const buds = new TestBuds(SOUNDS);
    const owner = await ready(buds);
    expect(await owner.install()).toBe(true);
    const story = owner.page.readJournal().events.length;
    buds.serial = "RESET0000001";
    owner.connect();
    expect(await owner.check()).toBe(true);
    expect(owner.page.readJournal().events.length).toBe(story + 2);
    // And the old one again, once the owner has put it back.
    buds.serial = "H1TEST00Q1L2";
    owner.connect();
    expect(await owner.check()).toBe(true);
    expect(owner.page.readJournal().events.length).toBe(story + 3);
  });

  it("keeps no serial number in the browser", async () => {
    await saved(silentPair());
    const other = await openPage(second());
    other.connect();
    await other.check();
    const text = [...stored.values()].join();
    expect(text).toContain('"pair":["');
    expect(text).not.toContain("H1TEST");
    expect(other.page.journalText(other.page.readJournal())).not.toContain(other.page.readJournal().pair[0]);
  });
});

describe("the text of the report", () => {
  it("keeps both earbuds and what happened last when it is cut", async () => {
    const buds = new TestBuds(SOUNDS, { version: 29 });
    const owner = await ready(buds);
    const { journalText, readJournal, note } = owner.page;
    for (let i = 0; i < 70; i++) note(i % 2 ? "install-stopped" : "install-start", 1e12 + i * 6e4);
    note("installed", 1.1e12);
    for (const error of ["", `install: ${"x".repeat(2000)}`]) {
      await owner.check();
      const text = journalText(readJournal(), error);
      const { before, after, events } = readJournal();
      expect(text.length).toBeLessThanOrEqual(REPORT_LIMITS.contextMessageMax);
      for (const line of [...after!, ...(error ? [] : before!)]) expect(text).toContain(line);
      expect(text).toContain("chime: not answered");
      expect(text.endsWith(` ${events.at(-1)!.what}`)).toBe(true);
      expect(text).toContain("… ");
      expect(text).toContain("installed, ");
    }
  });
});

describe("chimes that are written halfway", () => {
  it.each([0, 1, 40, 700, 1503, 1600, 2900])("goes on in a new tab after page %i", async (at) => {
    const buds = silentPair();
    const owner = await openPage(buds);
    let n = 0;
    owner.connect((e) => (e.cmd === WRITE && n++ === at ? "drop" : undefined));
    expect(await owner.check()).toBe(true);
    expect(await owner.putBack()).toBe(false);
    expect(owner.page.isUnderWay(owner.page.readJournal())).toBe(true);
    await owner.reopen();
    owner.connect();
    expect(await owner.check()).toBe(true);
    expect(owner.verdict()).toMatchObject({ next: "sounds", installed: 0 });
    expect(await owner.putBack(), owner.problem() ?? "").toBe(true);
    for (const bud of BUDS) expect(same(buds.flash[bud].subarray(SOUND_START, SOUND_END), SOUNDS)).toBe(true);
    expectInside(owner);
  });
});

describe("an owner who lost the chimes before", () => {
  it("gets them back without the test version, and can go on to it afterwards", async () => {
    const buds = silentPair();
    // Less than an update needs is enough for the chimes.
    buds.battery = [30, 25];
    const owner = await openPage(buds);
    owner.connect();
    expect(await owner.check()).toBe(true);
    expect(owner.verdict()).toMatchObject({ next: "sounds", or: null, installed: 0, begun: false, failed: ["battery"] });
    expect(owner.steps()).toEqual(["check", "chimes", "listen", "report"]);
    expect(await owner.putBack(), owner.problem() ?? "").toBe(true);
    for (const bud of BUDS) {
      expect(buds.firmware(bud).test).toBe(false);
      expect(buds.findSound(bud, CONNECTED_CHIME)).not.toBeNull();
    }
    expect(owner.changes.update).toEqual([]);
    expect(owner.step()).toBe("listen");
    owner.page.patchJournal({ chime: "both" });
    expect(owner.step()).toBe("report");

    buds.battery = [90, 90];
    owner.page.note("more");
    expect(owner.step()).toBe("check");
    expect(await owner.check()).toBe(true);
    expect(owner.step()).toBe("save");
    expect(owner.steps()).toHaveLength(8);
  });

  it("can install the test version first", async () => {
    const buds = silentPair();
    const owner = await openPage(buds);
    owner.connect();
    expect(await owner.check()).toBe(true);
    expect(owner.verdict()).toMatchObject({ next: "sounds", or: "install", failed: [] });
    owner.page.prefer("install");
    expect(owner.step()).toBe("save");
    // What is there now is on the earbuds only.
    expect(await owner.copy()).toBe(true);
    owner.keep();
    expect(owner.step()).toBe("agree");
    expect(await owner.install(), owner.problem() ?? "").toBe(true);
    await goOn(owner);
    expectFinished(buds);
  });
});

describe("earbuds the test version must not go on", () => {
  /** Checks, tries to install all the same, and looks whether anything was changed. */
  async function refused(buds: TestBuds, options: Partial<SimOptions> = {}) {
    const owner = await openPage(buds);
    const before = buds.flash.map((f) => f.slice());
    owner.connect(undefined, options);
    await owner.check();
    const verdict = owner.verdict();
    const step = owner.step();
    expect(verdict?.next ?? null).toBeNull();
    expect(await owner.install()).toBe(false);
    expect(owner.link.changes).toEqual([]);
    expect(buds.installs).toEqual([]);
    for (const bud of BUDS) expect(same(buds.flash[bud], before[bud])).toBe(true);
    expect(owner.link.count(COMMIT)).toBe(0);
    return { failed: verdict?.failed ?? null, step };
  }

  it.each([
    ["a complete copy of another update", 0x0311, "copied"],
    ["a failure of another update", 0x0102, "failed"],
    ["another update that was cut off", 0x0201, "unknown"],
    ["something nobody knows", 0x0000, "unknown"],
  ])("with a note of %s", async (_, state, note) => {
    for (const bud of BUDS) {
      const buds = new TestBuds(SOUNDS);
      buds.addNote(bud, state);
      expect(await refused(buds)).toEqual({ failed: ["state"], step: "check" });
      const owner = await openPage(buds);
      owner.connect();
      await owner.check();
      expect(owner.verdict()!.blocked).toEqual([note]);
    }
  });

  it("with a note that the chimes were put back, but without the chimes", async () => {
    const buds = silentPair();
    buds.note(1, 0x0311, 0x0101, 0x0322);
    expect(await refused(buds)).toEqual({ failed: ["state"], step: "check" });
  });

  it.each([
    ["on the settings", 0x12e000],
    ["one sector in front of the sounds", 0x137000],
    ["too late for the size", 0x141000],
    ["behind where updates were seen", 0x13d000],
    ["not at the start of a sector", 0x13a100],
  ])("with the space for the update %s, also on one earbud only", async (_, start) => {
    for (const updateStart of [[start, start], [UPDATE_START, start], [start, UPDATE_START]] as [number, number][]) {
      expect(await refused(new TestBuds(SOUNDS, { updateStart }))).toEqual({ failed: ["space"], step: "check" });
    }
  });

  it("with another version", async () => {
    expect((await refused(new TestBuds(SOUNDS, { version: 127 }))).failed).toEqual(["version"]);
    // Says .128, but the code is neither the maker's nor ours.
    const buds = new TestBuds(SOUNDS);
    buds.flash[1][0x040e47] = 0x12;
    expect((await refused(buds)).failed).toEqual(["version"]);
  });

  it("with another model", async () => {
    const buds = new TestBuds(SOUNDS);
    for (const flash of buds.flash) flash.set(new TextEncoder().encode("S25_cc pro"), 0xe809);
    expect((await refused(buds)).failed).toBeNull();
    const like = new TestBuds(SOUNDS);
    for (const flash of like.flash) flash.set(new TextEncoder().encode("S52_cc max"), 0xe809);
    expect((await refused(like)).failed).toEqual(["model"]);
  });

  it("with chimes that nobody could bring back", async () => {
    const buds = new TestBuds(SOUNDS);
    // Another set: the list has a sound with another number.
    buds.flash[1][SOUND_START + 0x10] ^= 1;
    expect(await refused(buds)).toEqual({ failed: ["sounds"], step: "check" });
  });

  it("with too little battery, or with an earbud in the case", async () => {
    for (const battery of [[49, 90], [90, 49]] as [number, number][]) {
      const buds = new TestBuds(SOUNDS);
      buds.battery = battery;
      expect((await refused(buds)).failed).toEqual(["battery"]);
    }
    const unknown = new TestBuds(SOUNDS);
    unknown.battery = [127, 90];
    expect((await refused(unknown)).failed).toEqual(["battery"]);
    const inCase = new TestBuds(SOUNDS);
    inCase.charging = true;
    expect((await refused(inCase)).failed).toEqual(["case"]);
  });

  it("when left and right are not clear", async () => {
    // Both say left, but the firmware of the connected one is the right one.
    const buds = new TestBuds(SOUNDS);
    buds.connected = 1;
    expect((await refused(buds, { nvkeySide: "left" })).failed).toEqual(["sides"]);
    expect((await refused(new TestBuds(SOUNDS), { nvkeySide: undefined })).failed).toEqual(["sides"]);
    const twice = new TestBuds(SOUNDS);
    twice.flash[1].set(twice.flash[0].subarray(0xe000, 0xf000), 0xe000);
    expect((await refused(twice)).failed).toEqual(["sides"]);
  });

  it("when only one earbud answers", async () => {
    expect((await refused(new TestBuds(SOUNDS), { partnerAway: () => "gone" })).failed).toBeNull();
  });
});

describe("files that are not the right ones", () => {
  it.each([
    ["a damaged package", () => (served[TEST_FILES.left.name] = PACKAGES.left.map((b, i) => (i === 5000 ? b ^ 1 : b)))],
    ["the package for the other earbud", () => (served[TEST_FILES.left.name] = PACKAGES.right)],
    ["a damaged sound file", () => (served[S52_SOUND_IMAGE.file] = SOUNDS.map((b, i) => (i === 5000 ? b ^ 1 : b)))],
    ["no sound file", () => void delete served[S52_SOUND_IMAGE.file]],
  ])("stops at %s before the earbuds are asked anything", async (_, swap) => {
    swap();
    const buds = new TestBuds(SOUNDS);
    const owner = await openPage(buds);
    owner.connect();
    expect(await owner.check()).toBe(false);
    expect(await owner.install()).toBe(false);
    expect(owner.link.changes).toEqual([]);
    expect(owner.problem()).toBeTruthy();
  });
});

describe("earbuds that change after the check", () => {
  it("are looked at again before anything is written", async () => {
    const buds = new TestBuds(SOUNDS);
    const owner = await ready(buds);
    buds.battery = [80, 40];
    expect(await owner.install()).toBe(false);
    expect(owner.problem()).toBe(EN["s52.err.changed"]);
    expect(owner.link.changes).toEqual([]);
    expect(owner.verdict()).toMatchObject({ next: null, failed: ["battery"] });
    expect(owner.step()).toBe("check");
  });

  it("get the file for their side when they have traded places", async () => {
    const buds = new TestBuds(SOUNDS);
    const owner = await ready(buds);
    buds.connected = 1;
    expect(await owner.install(), owner.problem() ?? "").toBe(true);
    await goOn(owner);
    expectFinished(buds);
  });

  it.each([
    ["when the update starts", BEGIN, 0],
    ["while the first earbud is written", WRITE, 900],
    ["when the second one starts", BEGIN, 1],
  ])("never install the file of the other side when they trade places %s", async (_, cmd, at) => {
    const buds = new TestBuds(SOUNDS);
    let n = 0;
    const owner = await ready(buds, (e) => {
      if (e.cmd === cmd && n++ === at) buds.connected = 1;
      return undefined;
    });
    await owner.install();
    for (const { bud, packageFor } of buds.installs) expect(SIDE[packageFor]).toBe(bud);
    expectInside(owner);
    owner.link.close();
    await goOn(owner);
    expectFinished(buds);
    expectInside(owner);
  });

  it("can't move the update to another place", async () => {
    // The engine asks again where the update goes. A wrong answer then would end on the settings.
    for (const role of BUDS) {
      stored.clear();
      const buds = new TestBuds(SOUNDS);
      const owner = await ready(buds, (e) => {
        // Right after the last look, which has read the same.
        const begun = stored.get(JOURNAL_KEY)?.includes("install-start");
        if (begun && e.cmd === RACE_CMD.FOTA_PARTITION_INFO && e.role === role) buds.updateStart[role] = 0x12e000;
        return undefined;
      });
      const rest = everythingElse(buds);
      expect(await owner.install()).toBe(false);
      expect(buds.updateStart[role]).toBe(0x12e000);
      // Not an earbud that does not answer, and nobody has stopped it either.
      expect(owner.problem()).toBe(EN["s52.err.outside"]);
      expect(detail(owner)).toContain("Refused to change flash outside");
      expect(owner.page.readFlow().failure!.stopped).toBe(false);
      expect(buds.installs).toEqual([]);
      expect(everythingElse(buds)).toEqual(rest);
      expectInside(owner);
    }
  });
});

describe("what the rest of Studio says about these earbuds", () => {
  const says = ({ page, session }: Page, connected = true) => page.waitingFor(connected ? session : null)?.state ?? null;
  const other = (info: Partial<YfySession["info"]>) => ({ ...base, id: 9999, info: { ...base.info, ...info } }) as YfySession;

  it("is nothing before, and then that there are steps left until the chimes are back", async () => {
    const buds = new TestBuds(SOUNDS);
    const owner = await openPage(buds);
    expect(says(owner, false)).toBeNull();
    owner.connect();
    expect(says(owner)).toBeNull();
    expect(await owner.check()).toBe(true);
    owner.keep();
    expect(says(owner)).toBeNull();

    const during = new Set<string | null>();
    owner.page.onWaiting(() => void during.add(says(owner)));
    expect(await owner.install(), owner.problem() ?? "").toBe(true);
    expect([...during].filter(Boolean)).toContain("writing");
    // They restart, and then they are back. In a new tab as well, without a question to them.
    for (let i = 0; i < 2; i++) {
      expect(says(owner, false)).toBe("unfinished");
      owner.connect();
      expect(says(owner)).toBe("unfinished");
      expect(owner.link.log).toEqual([]);
      // Nothing of it is about a pair of another kind.
      expect(owner.page.waitingFor(other({ firmwareVersion: "31.6.505.190", fotaCompany: "S505_cc pro" }))).toBeNull();
      expect(owner.page.waitingFor(other({ firmwareVersion: "V310.1.865.10", fotaCompany: null }))).toBeNull();
      await owner.reopen();
    }
    owner.connect();
    expect(await owner.check()).toBe(true);
    expect(says(owner)).toBe("unfinished");
    expect(await owner.putBack(), owner.problem() ?? "").toBe(true);
    expect(says(owner)).toBeNull();
    expect(says(owner, false)).toBeNull();
    // Nor about another S52 that is here now.
    buds.serial = "H1TEST00Q1L9";
    owner.connect();
    expect(says(owner)).toBeNull();
  });

  it("is that the chimes are gone, by whichever check has found it", async () => {
    const owner = await openPage(silentPair());
    owner.connect();
    expect(says(owner)).toBeNull();
    await ended(owner.page.startChimeCheck(owner.session));
    expect(says(owner)).toBe("chimes");
    // It was for this connection.
    expect(says(owner, false)).toBeNull();
    owner.connect();
    expect(says(owner)).toBeNull();
    expect(await owner.check()).toBe(true);
    expect(says(owner)).toBe("chimes");
    expect(await owner.putBack(), owner.problem() ?? "").toBe(true);
    expect(says(owner)).toBeNull();
  });

  it("is nothing anymore for an owner who has looked at the other way and left it", async () => {
    const owner = await openPage(silentPair());
    owner.connect();
    expect(await owner.check()).toBe(true);
    expect(await owner.putBack(), owner.problem() ?? "").toBe(true);
    owner.page.answer({ chime: "both" });
    owner.page.note("more");
    expect(says(owner)).toBeNull();
    await owner.reopen();
    expect(says(owner, false)).toBeNull();
    owner.connect();
    expect(says(owner)).toBeNull();
    expect(owner.page.asksAtOnce(owner.session)).toBe(false);
  });

  it("is nothing anymore after a check that finds an install refused before it erased anything", async () => {
    const buds = new TestBuds(SOUNDS);
    const owner = await ready(buds, nth(BEGIN, 0, 0));
    expect(await owner.install()).toBe(false);
    await owner.reopen();
    owner.connect();
    expect(says(owner)).toBe("unfinished");
    expect(owner.page.asksAtOnce(owner.session)).toBe(true);
    expect(await owner.check()).toBe(true);
    expect(owner.page.readJournal().events.at(-1)!.what).toBe("complete");
    expect(says(owner)).toBeNull();
    // They can still take the test version, and what was saved is still saved.
    expect(owner.step()).toBe("agree");
    expect(await owner.install(), owner.problem() ?? "").toBe(true);
    expect(says(owner)).toBe("unfinished");
    await goOn(owner);
    expectFinished(buds);
    expect(says(owner)).toBeNull();
  });

  it("is nothing anymore when another browser has finished it", async () => {
    const buds = new TestBuds(SOUNDS);
    const phone = await ready(buds, nth(WRITE, 0, 1500));
    expect(await phone.install()).toBe(false);
    const onPhone = new Map(stored);
    stored.clear();
    await goOn(await openPage(buds));
    expectFinished(buds);
    stored.clear();
    onPhone.forEach((value, key) => stored.set(key, value));
    await phone.reopen();
    phone.connect();
    expect(says(phone)).toBe("unfinished");
    expect(await phone.check()).toBe(true);
    expect(says(phone)).toBeNull();
    expect(phone.step()).toBe("listen");
  });

  it("stays while one of the two could still install its copy", async () => {
    const owner = await ready(new TestBuds(SOUNDS), nth(COMMIT, 1, 0, "drop-before"));
    expect(await owner.install()).toBe(false);
    owner.connect();
    expect(await owner.check()).toBe(true);
    expect(says(owner)).toBe("unfinished");
  });

  it("asks earbuds at once that have lost their chimes again since they were put back", async () => {
    for (const heard of ["both", null] as const) {
      stored.clear();
      const buds = silentPair();
      const owner = await openPage(buds);
      owner.connect();
      expect(await owner.check()).toBe(true);
      expect(await owner.putBack(), owner.problem() ?? "").toBe(true);
      owner.page.answer({ chime: heard });
      // Another app has installed something.
      buds.update();
      await owner.reopen();
      owner.connect();
      // Until a check has found that, the notes are all there is.
      expect(owner.page.asksAtOnce(owner.session)).toBe(false);
      await ended(owner.page.startChimeCheck(owner.session));
      expect(owner.page.asksAtOnce(owner.session)).toBe(true);
      expect(await owner.check()).toBe(true);
      expect(owner.step()).toBe("chimes");
      expect(await owner.putBack(), owner.problem() ?? "").toBe(true);
      expect(owner.step()).toBe("listen");
    }
  });

  it("does not keep an old answer about the chimes while something is written", async () => {
    const answers: unknown[] = [];
    for (const way of ["install", "putBack"] as const) {
      stored.clear();
      const buds = way === "install" ? new TestBuds(SOUNDS) : silentPair();
      const owner = await openPage(buds);
      owner.connect((e) => {
        if (e.cmd === ERASE) answers.push(owner.page.chimeCheckOf(owner.session));
        return undefined;
      });
      await ended(owner.page.startChimeCheck(owner.session));
      expect(owner.page.chimeCheckOf(owner.session)).toMatchObject({ state: "done" });
      expect(await owner.check()).toBe(true);
      owner.keep();
      expect(await owner[way](), owner.problem() ?? "").toBe(true);
    }
    expect(answers.length).toBeGreaterThan(200);
    expect(answers.filter(Boolean)).toEqual([]);
  });

  it("is that they run the test version only after both were seen with it", async () => {
    const buds = new TestBuds(SOUNDS);
    const owner = await ready(buds, nth(COMMIT, 1, 0));
    const noted = () => owner.page.installedOn(owner.session)?.build.id ?? null;
    expect(noted()).toBeNull();
    // One earbud has it, and the other one does not.
    expect(await owner.install()).toBe(false);
    owner.connect();
    expect(await owner.check()).toBe(true);
    expect(noted()).toBeNull();
    expect(await owner.install(), owner.problem() ?? "").toBe(true);
    expect(noted()).toBeNull();
    owner.connect();
    expect(await owner.check()).toBe(true);
    expect(noted()).toBe(BUILD_ID);
    // Another app has put the maker's version on them. It shows the same number.
    buds.flash.forEach((f) => f.set([0x77, 0x9d, 0x31], 0x040e47));
    owner.connect();
    expect(await owner.check()).toBe(true);
    expect(noted()).toBeNull();
  });
});

it("installs nothing when the browser keeps no note of it", async () => {
  const buds = new TestBuds(SOUNDS);
  const owner = await ready(buds);
  window.localStorage.setItem = () => {
    throw new Error("QuotaExceededError");
  };
  expect(await owner.install()).toBe(false);
  expect(owner.problem()).toBe(EN["sound.refusedBody"]);
  expect(owner.changes.update).toEqual([]);
  expect(owner.link.log.some((c) => c.cmd === BEGIN || c.cmd === ERASE)).toBe(false);
  expect(owner.page.isUnderWay(owner.page.readJournal())).toBe(false);
  expect(owner.locked.at(-1)).toBe(false);
});

it("does not wait for a download that hangs when the owner stops", async () => {
  const owner = await openPage(new TestBuds(SOUNDS));
  vi.stubGlobal("fetch", () => new Promise(() => {}));
  owner.connect();
  const checked = owner.check();
  await vi.advanceTimersByTimeAsync(1000);
  expect(owner.page.readFlow().job).toMatchObject({ kind: "check" });
  owner.page.stopJob();
  await vi.advanceTimersByTimeAsync(10);
  expect(owner.page.readFlow()).toMatchObject({ job: null, failure: { kind: "check", stopped: true } });
  expect(await checked).toBe(false);
});

it("reads a journal with a broken entry", async () => {
  stored.set(JOURNAL_KEY, JSON.stringify({ pair: [], events: [null, { at: 1, what: "check" }] }));
  const owner = await openPage(new TestBuds(SOUNDS));
  expect(owner.page.readJournal().events).toEqual([{ at: 1, what: "check" }]);
  expect(owner.page.waitsForEarbuds(owner.page.readJournal())).toBe(false);
});

it("warns of a complete copy until the earbud has answered that it is gone", async () => {
  const buds = new TestBuds(SOUNDS);
  const owner = await ready(buds, nth(COMMIT, 1, 0, "drop-before"));
  expect(await owner.install()).toBe(false);
  // The next try: the first command clears the note, and gets no answer.
  owner.connect(nth(BEGIN, 0, 0, "drop-before"));
  expect(await owner.check()).toBe(true);
  const seen: boolean[] = [];
  owner.page.onFlow(() => void (owner.page.readFlow().job && seen.push(owner.page.readFlow().job!.holdsCopy)));
  expect(await owner.install()).toBe(false);
  expect(seen.at(-1)).toBe(true);
  expect(seen.slice(seen.indexOf(true))).not.toContain(false);
});

it("goes on with what another tab has written down", async () => {
  const heard: ((e: { key: string }) => void)[] = [];
  vi.stubGlobal("addEventListener", (type: string, listener: (e: { key: string }) => void) => type === "storage" && heard.push(listener));
  const buds = new TestBuds(SOUNDS);
  const one = await ready(buds);
  const [tellOne] = heard.slice(-1);
  const two = await openPage(buds);
  const [tellTwo] = heard.slice(-1);
  expect(two.page.readJournal().events).toHaveLength(1);
  expect(await one.install(), one.problem() ?? "").toBe(true);
  tellTwo({ key: JOURNAL_KEY });
  two.connect();
  expect(await two.check()).toBe(true);
  expect(two.page.readJournal().events.map((e) => e.what)).toEqual(["check", "install-start", "install-sent", "check", "installed"]);
  tellOne({ key: "something else" });
  expect(one.step()).toBe("install");
  tellOne({ key: JOURNAL_KEY });
  expect(one.page.waitsForEarbuds(one.page.readJournal())).toBe(false);
});

it("does one thing at a time", async () => {
  const owner = await openPage(new TestBuds(SOUNDS));
  owner.connect();
  const [first, second] = await ended(Promise.all([owner.page.check(owner.session), owner.page.copy(owner.session)]));
  expect([first, second]).toEqual([true, false]);
});
