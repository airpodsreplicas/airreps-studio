import { readdirSync, readFileSync } from "node:fs";
import type { Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { S52_SOUND_IMAGE } from "../src/lib/soundRestore";
import { S52Buds, S52Link } from "../src/lib/testing/soundSimulator";
import { SIDES, TEST_FILES } from "../src/s52test/files";
import { TEXT } from "../src/s52test/texts";
import { fake, withBluetooth } from "./bluetooth";
import { openStudio, startBrowser, stopBrowser } from "./harness";
import { atRest, problems } from "./layout";

/**
 * The test for S52 volunteers. It is only in a build of its own:
 * `VITE_S52_TEST=1 npm run build && VITE_S52_TEST=1 npm run test:e2e s52test`
 */
const TEST_BUILD = process.env.VITE_S52_TEST === "1";

beforeAll(startBrowser);
afterAll(stopBrowser);

const until = { timeout: 60_000 };
const PAGE = { tab: "identity/s52test" };
const banner = (page: Page) => page.locator("[data-s52-test]");

describe.runIf(!TEST_BUILD)("a normal build", () => {
  it("has nothing of the S52 test in it", async () => {
    const names = SIDES.map((side) => TEST_FILES[side].name);
    const files = readdirSync("dist", { recursive: true, encoding: "utf8" });
    expect(files.length).toBeGreaterThan(50);
    expect(files.filter((file) => names.some((name) => file.endsWith(name)))).toEqual([]);
    const code = files.filter((file) => /\.(js|css|html)$/.test(file)).map((file) => readFileSync(`dist/${file}`, "utf8"));
    for (const trace of ["s52test", TEXT.banner.title, TEXT.title, ...names, ...SIDES.map((side) => TEST_FILES[side].sha256)]) {
      expect(code.some((text) => text.includes(trace)), trace).toBe(false);
    }

    const { page, close } = await openStudio(PAGE);
    await page.getByRole("button", { name: "Connect earbuds", exact: true }).first().waitFor(until);
    expect(await banner(page).count()).toBe(0);
    await close();
  });
});

describe.runIf(TEST_BUILD)("the build for S52 volunteers", () => {
  it("says on every page what it is", async () => {
    for (const tab of ["home", "controls", "eq", "firmware", "identity", "lab", "help"]) {
      const { page, close } = await openStudio({ demo: "tb", tab, width: 390, height: 844, touch: true });
      await banner(page).getByText(TEXT.banner.title, { exact: true }).waitFor(until);
      await banner(page).getByRole("button", { name: TEXT.banner.open }).waitFor(until);
      await close();
    }
    const { page, close } = await openStudio({ ...PAGE, demo: "tb" });
    await page.getByText(TEXT.connect.wrongModel, { exact: true }).waitFor(until);
    await close();
  }, 120_000);

  it("leads through the whole test, on a phone", async () => {
    // An update goes right on the first chime, as on the pair of the first volunteer.
    const sounds = new Uint8Array(readFileSync(`public/firmware/${S52_SOUND_IMAGE.file}`));
    const buds = new S52Buds(sounds, { updateStart: [0x138000, 0x138000] });
    let page: Page;
    let link: S52Link;
    let replies: number[][] = [];
    const wakeUp = () => {
      link = new S52Link(buds, { silentSide: true, nvkeySide: "own", fileLength: [TEST_FILES.left.size, TEST_FILES.right.size] });
      link.onData((reply) => replies.push([...reply]));
      link.onDisconnect(() => void fake.drop(page));
    };
    const answer = async (command: number[]) => {
      replies = [];
      await link.write(Uint8Array.from(command));
      // The simulator answers right after the command, not during it.
      await new Promise(setImmediate);
      return replies;
    };
    // The side of the connected earbud: left.
    const bluetooth = withBluetooth({ device: "android", firmware: "130.6.52.128", stored: { 0xf2b5: [0, 1] }, earbuds: "s52" });
    const studio = await openStudio({
      ...bluetooth,
      ...PAGE,
      width: 390,
      height: 844,
      touch: true,
      init: async (context) => {
        await context.exposeFunction("s52", answer);
        await bluetooth.init(context);
      },
    });
    page = studio.page;
    const step = (id: string) => page.locator(`[data-step=${id}][data-state=now]`);
    const press = async (name: string) => {
      const button = page.getByRole("button", { name, exact: true });
      await button.waitFor(until);
      await atRest(page);
      // The page is as long as its steps. Nothing else may be wrong with it.
      expect((await problems(page, true)).filter((p) => !p.endsWith("px tall")), name).toEqual([]);
      await page.waitForTimeout(600); // A second tap on the same spot this soon is not taken.
      await button.click();
    };
    // "Connect again" after the restart.
    const toConnect = page.locator("main").getByRole("button", { name: /^Connect (earbuds|again)$/ });
    const connect = async () => {
      wakeUp();
      await fake.set(page, { listMs: 0 });
      await toConnect.click();
    };

    await connect();
    await press(TEXT.check.start);
    await page.getByText(TEXT.save.notNeeded, { exact: true }).waitFor(until);
    await press(TEXT.save.dumpYes);
    await press(TEXT.save.next);
    await step("agree").waitFor(until);
    const install = page.getByRole("button", { name: TEXT.agree.install, exact: true });
    await page.waitForTimeout(600);
    for (const { text } of TEXT.agree.ticks) {
      expect(await install.isDisabled()).toBe(true);
      await page.getByText(text, { exact: true }).click();
    }
    expect(link!.changes).toEqual([]);
    await press(TEXT.agree.install);
    await toConnect.waitFor({ timeout: 200_000 });
    await step("install").waitFor(until);
    expect(buds.installs).toEqual([{ bud: 1, packageFor: "R" }, { bud: 0, packageFor: "L" }]);

    // The page is closed while the earbuds restart. It goes on by itself once they are back.
    await page.reload();
    await step("install").waitFor(until);
    await connect();
    await press(TEXT.chimes.start);
    await step("listen").waitFor({ timeout: 200_000 });
    await press(TEXT.listen.both);
    await press(TEXT.iphone.yes);
    await press(TEXT.report.send);
    const said = page.getByRole("dialog").locator("textarea");
    await expect.poll(() => said.inputValue(), until).toBe(TEXT.report.description(TEXT.listen.both, TEXT.iphone.yes));
    for (const bud of [0, 1] as const) {
      expect(buds.firmware(bud)).toEqual({ version: 128, test: true });
      expect(buds.findSound(bud, 0x2018)).not.toBeNull();
    }
    expect(studio.errors).toEqual([]);
    await studio.close();
  }, 600_000);
});
