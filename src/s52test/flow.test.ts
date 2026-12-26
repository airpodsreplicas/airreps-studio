import { createHash } from "node:crypto";
import fs from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PeqController } from "../lib/peq";
import { RACE_CMD, RaceClient } from "../lib/race";
import { S52_SOUND_IMAGE, SOUND_END, SOUND_START } from "../lib/soundRestore";
import type { SimEvent, SimFault, SimOptions } from "../lib/testing/budSimulator";
import { S52Buds, S52Link } from "../lib/testing/soundSimulator";
import { YfyDevice } from "../lib/yfy";
import { REPORT_LIMITS } from "../report/schema";
import type { YfySession } from "../session";
import { demoSession } from "../testing/demoSession";
import { PACKAGE_SPACE, TEST_FILES } from "./files";
import { readTestFile } from "./plugin";
import { TEXT } from "./texts";

/** The whole test against simulated S52 earbuds that lose their sounds to an update, like real ones. */

vi.mock("./enabled", () => ({ S52_TEST: true }));
vi.mock("../lib/wakeLock", () => ({ keepScreenAwake: () => () => {} }));

const SOUNDS = new Uint8Array(fs.readFileSync(`public/firmware/${S52_SOUND_IMAGE.file}`));
const PACKAGES = { left: readTestFile(TEST_FILES.left), right: readTestFile(TEST_FILES.right) };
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

const same = (a: Uint8Array, b: Uint8Array) => Buffer.from(a).equals(Buffer.from(b));
/** All that belongs to neither the update nor the sounds, but the notes the earbuds write themselves. */
const everythingElse = (buds: S52Buds) =>
  buds.flash.map((f) => createHash("sha256").update(f.subarray(0, SOUND_START)).update(f.subarray(UPDATE_START + PACKAGE_SPACE, 0x1ff000)).digest("hex"));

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
async function openPage(buds: S52Buds) {
  const load = async () => {
    vi.resetModules();
    return {
      ...(await import("./flow")),
      ...(await import("./journal")),
      ...(await import("./steps")),
      ...(await import("../i18n/format")),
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
    connect(fault?: (e: SimEvent) => SimFault, options: Partial<SimOptions> = {}) {
      link = new S52Link(buds, { ...LIKE_REAL, fault, ...options });
      const race = new RaceClient(link);
      const { version } = buds.firmware(buds.connected);
      session = {
        ...base,
        id: ++connections,
        kind: "webserial",
        race,
        yfy: new YfyDevice(race),
        peq: new PeqController(race, "ab1562"),
        info: { ...(base as YfySession).info, firmwareVersion: `130.6.52.${version}`, fotaCompany: "S52_cc pro" },
      } as YfySession;
    },
    step: () => page.currentStep(page.readFlow(), page.readJournal(), verdict()),
    steps: () => page.stepsFor(page.readFlow(), page.readJournal(), verdict()),
    problem: () => page.readFlow().failure && page.wordsOf(page.readFlow().failure!.error),
    check: () => during("sounds", page.check(session!)),
    copy: () => ended(page.copy(session!)),
    install: () => during("update", page.install(session!, host)),
    putBack: () => during("sounds", page.putChimesBack(session!, host)),
  };
}
type Page = Awaited<ReturnType<typeof openPage>>;

/** Nothing outside of the two places that the engines may write to, and each only by its own. */
function expectInside({ changes }: Page) {
  for (const { from, to } of changes.update) {
    expect(from).toBeGreaterThanOrEqual(UPDATE_START);
    expect(to).toBeLessThanOrEqual(UPDATE_START + PACKAGE_SPACE);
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
async function ready(buds: S52Buds, fault?: (e: SimEvent) => SimFault, options?: Partial<SimOptions>): Promise<Page> {
  const owner = await openPage(buds);
  owner.connect(fault, options);
  expect(await owner.check(), owner.problem() ?? "").toBe(true);
  expect(owner.verdict()).toMatchObject({ next: "install", or: null, installed: 0, begun: false, failed: [] });
  owner.page.patchJournal({ kept: true });
  expect(owner.step()).toBe("agree");
  return owner;
}

/** An S52 whose sounds another update has erased. */
function silentPair(options?: ConstructorParameters<typeof S52Buds>[1]) {
  const buds = new S52Buds(SOUNDS, options);
  buds.update();
  return buds;
}

describe("the whole test", () => {
  it.each([
    { version: 128, connected: 0 },
    { version: 29, connected: 1 },
  ] as const)("brings .$version to the test version and the chimes back, earbud $connected connected", async ({ version, connected }) => {
    const buds = new S52Buds(SOUNDS, { version });
    buds.connected = connected;
    const owner = await openPage(buds);
    const rest = everythingElse(buds);
    expect(owner.step()).toBe("check");
    owner.connect();
    expect(await owner.check(), owner.problem() ?? "").toBe(true);
    expect(owner.verdict()).toEqual({ next: "install", or: null, installed: 0, begun: false, failed: [] });

    expect(owner.step()).toBe("save");
    expect(await owner.copy()).toBe(true);
    const { copies } = owner.page.readFlow();
    expect(same(copies!.left, SOUNDS) && same(copies!.right, SOUNDS)).toBe(true);
    owner.page.patchJournal({ kept: true, hasDump: true });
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
    const buds = new S52Buds(SOUNDS);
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
  const nth = (cmd: number, role: 0 | 1, at: number, how: SimFault = "drop") => {
    let seen = 0;
    return (e: SimEvent) => (e.cmd === cmd && e.role === role && seen++ === at ? how : undefined);
  };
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
    const buds = new S52Buds(SOUNDS);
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
    const buds = new S52Buds(SOUNDS);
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
    const buds = new S52Buds(SOUNDS);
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

  it("stops when the owner asks for it, and tells the earbuds", async () => {
    const buds = new S52Buds(SOUNDS);
    let writes = 0;
    const owner: Page = await ready(buds, (e) => {
      if (e.cmd === WRITE && ++writes === 700) owner.page.stopJob();
      return undefined;
    });
    expect(await owner.install()).toBe(false);
    expect(owner.problem()).toBe(TEXT.error.stopped);
    expect(owner.page.readFlow().failure!.stopped).toBe(true);
    expect(owner.link.log.at(-1)).toMatchObject({ cmd: RACE_CMD.FOTA_STOP, payload: new Uint8Array([7, 1, 0xff, 0]) });
    expect(buds.installs).toEqual([]);
    expect(writes).toBeLessThan(710);
    expect(await owner.check()).toBe(true);
    expect(owner.verdict()).toMatchObject({ next: "install", or: "sounds", begun: true });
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
    owner.page.patchJournal({ kept: true });
    expect(await owner.install(), owner.problem() ?? "").toBe(true);
    await goOn(owner);
    expectFinished(buds);
  });
});

describe("earbuds the test version must not go on", () => {
  /** Checks, tries to install all the same, and looks whether anything was changed. */
  async function refused(buds: S52Buds, options: Partial<SimOptions> = {}) {
    const owner = await openPage(buds);
    const before = buds.flash.map((f) => f.slice());
    owner.connect(undefined, options);
    await owner.check();
    const verdict = owner.verdict();
    const step = owner.step();
    expect(await owner.install()).toBe(false);
    expect(owner.link.changes).toEqual([]);
    expect(buds.installs).toEqual([]);
    for (const bud of BUDS) expect(same(buds.flash[bud], before[bud])).toBe(true);
    expect(owner.link.count(COMMIT)).toBe(0);
    return { verdict, step };
  }
  const blocked = (...failed: string[]) => ({ next: null, or: null, installed: 0, begun: false, failed });

  it.each([0x0311, 0x0201, 0x0322, 0x0000])("with the note 0x%s from another update", async (state) => {
    for (const bud of BUDS) {
      const buds = new S52Buds(SOUNDS);
      buds.addNote(bud, state);
      expect(await refused(buds)).toEqual({ verdict: blocked("state"), step: "check" });
    }
  });

  it.each([
    ["on the settings", 0x12e000],
    ["one sector in front of the sounds", 0x137000],
    ["too late for the size", 0x141000],
    ["behind where updates were seen", 0x13d000],
    ["not at the start of a sector", 0x13a100],
  ])("with the space for the update %s, also on one earbud only", async (_, start) => {
    for (const updateStart of [[start, start], [UPDATE_START, start], [start, UPDATE_START]] as [number, number][]) {
      expect(await refused(new S52Buds(SOUNDS, { updateStart }))).toEqual({ verdict: blocked("space"), step: "check" });
    }
  });

  it("with another version", async () => {
    expect((await refused(new S52Buds(SOUNDS, { version: 127 }))).verdict).toEqual(blocked("version"));
    // Says .128, but the code is neither the maker's nor ours.
    const buds = new S52Buds(SOUNDS);
    buds.flash[1][0x040e47] = 0x12;
    expect((await refused(buds)).verdict).toEqual(blocked("version"));
  });

  it("with another model", async () => {
    const buds = new S52Buds(SOUNDS);
    for (const flash of buds.flash) flash.set(new TextEncoder().encode("S25_cc pro"), 0xe809);
    expect((await refused(buds)).verdict).toBeNull();
    const like = new S52Buds(SOUNDS);
    for (const flash of like.flash) flash.set(new TextEncoder().encode("S52_cc max"), 0xe809);
    expect((await refused(like)).verdict).toEqual(blocked("model"));
  });

  it("with chimes that nobody could bring back", async () => {
    const buds = new S52Buds(SOUNDS);
    // Another set: the list has a sound with another number.
    buds.flash[1][SOUND_START + 0x10] ^= 1;
    expect(await refused(buds)).toEqual({ verdict: blocked("sounds"), step: "check" });
  });

  it("with too little battery, or with an earbud in the case", async () => {
    for (const battery of [[49, 90], [90, 49]] as [number, number][]) {
      const buds = new S52Buds(SOUNDS);
      buds.battery = battery;
      expect((await refused(buds)).verdict).toEqual(blocked("battery"));
    }
    const unknown = new S52Buds(SOUNDS);
    unknown.battery = [127, 90];
    expect((await refused(unknown)).verdict).toEqual(blocked("battery"));
    const inCase = new S52Buds(SOUNDS);
    inCase.charging = true;
    expect((await refused(inCase)).verdict).toEqual(blocked("case"));
  });

  it("when left and right are not clear", async () => {
    // Both say left, but the firmware of the connected one is the right one.
    const buds = new S52Buds(SOUNDS);
    buds.connected = 1;
    expect((await refused(buds, { nvkeySide: "left" })).verdict).toEqual(blocked("sides"));
    expect((await refused(new S52Buds(SOUNDS), { nvkeySide: undefined })).verdict).toEqual(blocked("sides"));
    const twice = new S52Buds(SOUNDS);
    twice.flash[1].set(twice.flash[0].subarray(0xe000, 0xf000), 0xe000);
    expect((await refused(twice)).verdict).toEqual(blocked("sides"));
  });

  it("when only one earbud answers", async () => {
    expect((await refused(new S52Buds(SOUNDS), { partnerAway: () => "gone" })).verdict).toBeNull();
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
    const buds = new S52Buds(SOUNDS);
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
    const buds = new S52Buds(SOUNDS);
    const owner = await ready(buds);
    buds.battery = [80, 40];
    expect(await owner.install()).toBe(false);
    expect(owner.problem()).toBe(TEXT.error.changed);
    expect(owner.link.changes).toEqual([]);
    expect(owner.verdict()).toMatchObject({ next: null, failed: ["battery"] });
    expect(owner.step()).toBe("check");
  });

  it("get the file for their side when they have traded places", async () => {
    const buds = new S52Buds(SOUNDS);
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
    const buds = new S52Buds(SOUNDS);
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
      const buds = new S52Buds(SOUNDS);
      const owner = await ready(buds, (e) => {
        // Right after the last look, which has read the same.
        const begun = stored.get("studio.s52test")?.includes("install-start");
        if (begun && e.cmd === RACE_CMD.FOTA_PARTITION_INFO && e.role === role) buds.updateStart[role] = 0x12e000;
        return undefined;
      });
      const rest = everythingElse(buds);
      expect(await owner.install()).toBe(false);
      expect(buds.updateStart[role]).toBe(0x12e000);
      expect(owner.page.detailOf(owner.page.readFlow().failure!.error)).toContain("Refused to change flash outside");
      expect(buds.installs).toEqual([]);
      expect(everythingElse(buds)).toEqual(rest);
      expectInside(owner);
    }
  });
});

it("does one thing at a time", async () => {
  const owner = await openPage(new S52Buds(SOUNDS));
  owner.connect();
  const [first, second] = await ended(Promise.all([owner.page.check(owner.session), owner.page.copy(owner.session)]));
  expect([first, second]).toEqual([true, false]);
});
