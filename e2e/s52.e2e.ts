import { readFileSync } from "node:fs";
import type { Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EN, type MessageKey } from "../src/i18n/en";
import { fill } from "../src/i18n/format";
import { S52_SOUND_IMAGE } from "../src/lib/soundRestore";
import { S52Buds, S52Link } from "../src/lib/testing/soundSimulator";
import { TEST_FILES } from "../src/s52/files";
import { fake, withBluetooth } from "./bluetooth";
import { openStudio, startBrowser, stopBrowser, type OpenOptions } from "./harness";
import { atRest, problems } from "./layout";

/**
 * The guided page for S52 earbuds, all the way from the page that offers it: the app in the
 * browser, its connection, and the simulated earbuds of the unit tests, which run out here.
 */
beforeAll(startBrowser);
afterAll(stopBrowser);

const until = { timeout: 60_000 };
const WRITTEN = { timeout: 240_000 };
const TIMEOUT = 600_000;
const PHONE = { width: 390, height: 844, touch: true };
const SOUNDS = new Uint8Array(readFileSync(`public/firmware/${S52_SOUND_IMAGE.file}`));

/** Studio on `open`, with S52 earbuds next to it that are not connected yet. */
async function studioWith(buds: S52Buds, version: number, open: OpenOptions) {
  let page: Page;
  let link: S52Link;
  let replies: number[][] = [];
  const answer = async (command: number[]) => {
    replies = [];
    await link.write(Uint8Array.from(command));
    // The simulator answers right after the command, not during it.
    await new Promise(setImmediate);
    return replies;
  };
  // The side of the connected earbud: left.
  const bluetooth = withBluetooth({ device: "android", firmware: `130.6.52.${version}`, stored: { 0xf2b5: [0, 1] }, earbuds: "s52" });
  const studio = await openStudio({
    ...bluetooth,
    ...open,
    init: async (context) => {
      await context.exposeFunction("s52", answer);
      await bluetooth.init(context);
    },
  });
  page = studio.page;
  const packages: string[] = [];
  page.on("request", (request) => {
    if (/S52_.*_TEST\d/.test(request.url())) packages.push(request.url());
  });
  const button = (name: string | RegExp) => page.locator("main").getByRole("button", { name, exact: true });
  return {
    ...studio,
    /** What was downloaded of the two packages. */
    packages,
    button,
    changes: () => link.changes,
    step: (id: string) => page.locator(`[data-step=${id}][data-state=now]`),
    said: (key: MessageKey) => page.getByText(EN[key], { exact: true }),
    async press(name: string) {
      await button(name).waitFor(until);
      await atRest(page);
      // The page is as long as its steps. Nothing else may be wrong with it.
      expect((await problems(page, (page.viewportSize()?.width ?? 0) < 700)).filter((p) => !p.endsWith("px tall")), name).toEqual([]);
      await page.waitForTimeout(600); // A second tap on the same spot this soon is not taken.
      await button(name).click();
    },
    /** They are out of the case, and the owner connects them. */
    async connect(where = page.locator("main").getByRole("button", { name: /^Connect (earbuds|again)$/ })) {
      link = new S52Link(buds, { silentSide: true, nvkeySide: "own", fileLength: [TEST_FILES.left.size, TEST_FILES.right.size] });
      link.onData((reply) => replies.push([...reply]));
      link.onDisconnect(() => void fake.drop(page));
      await fake.set(page, { listMs: 0 });
      await where.first().click();
    },
  };
}

/** The report form, filled in by the page. */
const reportText = (page: Page) => page.getByRole("dialog").locator("textarea").inputValue();

describe("S52 earbuds and an iPhone with iOS 27", () => {
  it("get the test version and their chimes back, from Firmware to the report", async () => {
    // An update goes right on the first chime, as on the pair of the first owner who did it.
    const buds = new S52Buds(SOUNDS, { updateStart: [0x138000, 0x138000] });
    const s = await studioWith(buds, 128, { ...PHONE, tab: "firmware" });
    const { page } = s;
    await s.connect(page.getByRole("button", { name: "Connect earbuds", exact: true }));
    await page.locator("[data-s52-offer]").waitFor(until);
    expect(await s.button(EN["fw.status.get"]).count()).toBe(0);
    await s.press(EN["s52.offer.open"]);
    expect(page.url()).toContain("tab=firmware&section=s52");
    await s.said("s52.check.before").waitFor(until);
    // They are only fetched once somebody wants them.
    expect(s.packages).toEqual([]);

    await s.press(EN["s52.steps.check"]);
    await s.said("s52.save.notNeeded").waitFor(until);
    expect(s.packages).toHaveLength(2);
    await s.press(EN["s52.save.dumpYes"]);
    await s.press(EN["s52.save.next"]);
    await s.step("agree").waitFor(until);
    await s.said("s52.agree.tried").waitFor(until);
    const install = s.button(EN["s52.steps.install"]);
    await page.waitForTimeout(600);
    for (const tick of ["s52.agree.tick.tried", "s52.agree.tick.chimes", "s52.agree.tick.ready"] as const) {
      expect(await install.isDisabled()).toBe(true);
      await s.said(tick).click();
    }
    expect(s.changes()).toEqual([]);
    await s.press(EN["s52.steps.install"]);

    // Everything else waits while it writes, and says so.
    await s.step("install").waitFor(until);
    await s.button(/^Connect (earbuds|again)$/).waitFor(WRITTEN);
    expect(buds.installs).toEqual([{ bud: 1, packageFor: "R" }, { bud: 0, packageFor: "L" }]);

    // The tab is closed while the earbuds restart. Studio still knows that there are steps left.
    await page.goto(new URL("/", page.url()).href);
    await page.locator("[data-attention=s52Waits]").waitFor(until);
    await page.locator("[data-attention=s52Waits]").getByRole("button", { name: EN["setups.goOn"], exact: true }).click();
    await s.step("install").waitFor(until);
    // It goes on by itself once they are back.
    await s.connect();
    await s.press(EN["s52.steps.chimes"]);
    await s.step("listen").waitFor(WRITTEN);
    await s.press(EN["s52.listen.both"]);
    await s.press(EN["s52.iphone.yes"]);
    await s.press(EN["sounds.check.send"]);
    const said = fill(EN["s52.report.description"], { chime: EN["s52.listen.both"], iphone: EN["s52.iphone.yes"] });
    await expect.poll(() => reportText(page), until).toBe(said);
    for (const bud of [0, 1] as const) {
      expect(buds.firmware(bud)).toEqual({ version: 128, test: true });
      expect(buds.findSound(bud, 0x2018)).not.toBeNull();
    }
    expect(s.errors).toEqual([]);
    await s.close();
  }, TIMEOUT);

  it("are told that nobody has started from .29 yet", async () => {
    const buds = new S52Buds(SOUNDS, { version: 29 });
    const s = await studioWith(buds, 29, { ...PHONE, tab: "firmware/s52" });
    await s.connect();
    await s.press(EN["s52.steps.check"]);
    await s.press(EN["s52.save.dumpYes"]);
    await s.press(EN["s52.save.next"]);
    await s.said("s52.agree.first").waitFor(until);
    await s.said("s52.agree.noWayBack29").waitFor(until);
    await s.said("s52.agree.tick.first").waitFor(until);
    expect(await s.said("s52.agree.tried").count()).toBe(0);
    expect(await s.said("s52.agree.tick.tried").count()).toBe(0);
    expect(await s.button(EN["s52.steps.install"]).isDisabled()).toBe(true);
    expect(s.changes()).toEqual([]);
    expect(s.errors).toEqual([]);
    await s.close();
  }, TIMEOUT);
});

describe("S52 earbuds without their chimes", () => {
  it("get them back without the test version, from the check that found them missing", async () => {
    const buds = new S52Buds(SOUNDS);
    buds.update();
    const s = await studioWith(buds, 128, { width: 1440, height: 900, tab: "identity/chimes" });
    const { page } = s;
    await s.connect(page.getByRole("button", { name: "Connect earbuds", exact: true }));
    await s.press(EN["sounds.check.start"]);
    await page.getByRole("heading", { name: EN["sounds.check.missing"], exact: true }).waitFor(until);
    await s.press(EN["s52.steps.chimes"]);
    expect(page.url()).toContain("tab=firmware&section=s52");
    await s.press(EN["s52.steps.check"]);
    await s.said("s52.found.missing").waitFor(until);
    await s.said("s52.chimes.warnLost").waitFor(until);
    expect(await page.locator("[data-step]").count()).toBe(4);
    await s.press(EN["s52.steps.chimes"]);
    await s.step("listen").waitFor(WRITTEN);
    await s.press(EN["s52.listen.both"]);
    await s.press(EN["sounds.check.send"]);
    const said = fill(EN["s52.report.description"], { chime: EN["s52.listen.both"], iphone: EN["s52.report.notInstalled"] });
    await expect.poll(() => reportText(page), until).toBe(said);
    expect(buds.installs).toEqual([]);
    for (const bud of [0, 1] as const) {
      expect(buds.firmware(bud).test).toBe(false);
      expect(buds.findSound(bud, 0x2018)).not.toBeNull();
    }
    expect(s.changes().every(({ from, to }) => from >= 0x138000 && to <= 0x199000)).toBe(true);
    expect(s.errors).toEqual([]);
    await s.close();
  }, TIMEOUT);
});

it("has nothing to do for other earbuds, and leads there from none of them", async () => {
  const { page, close } = await openStudio({ demo: "tb", tab: "firmware/s52" });
  await page.getByText(EN["s52.connect.wrongModel"], { exact: true }).waitFor(until);
  expect(await page.getByRole("button", { name: EN["s52.steps.check"], exact: true }).count()).toBe(0);
  await page.locator("main").getByRole("button", { name: EN["common.back"], exact: true }).click();
  await page.getByText(EN["fw.row.all"], { exact: true }).waitFor(until);
  expect(await page.locator("[data-s52-offer], [data-s52-pointer]").count()).toBe(0);
  await close();
}, 120_000);
