import { createHash } from "node:crypto";
import type { Locator, Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildDemoBluetrumFot, buildDemoFotaPackage } from "../src/demoFota";
import { buildDemoHrFotaPackage } from "../src/lib/hrFota";
import { SIDES, TEST_FILES } from "../src/s52/files";
import { MESSAGES } from "../src/testing/messages";
import "../src/testing/setup";
import { openStudio, startBrowser, stopBrowser, type Demo, type OpenOptions } from "./harness";

beforeAll(startBrowser);
afterAll(stopBrowser);

/** Demo earbuds take their time, and a busy computer takes more. */
const TIMEOUT = 120_000;

const PHONE = { width: 390, height: 844, touch: true };
const COMPUTER = { width: 1440, height: 900 };
/** Words of the protocols, which only show with "technical names" on. */
const PROTOCOL = /0x[0-9A-F]{2,}|NVKEY|AT\+|RACE|[Ss]ettings? \d/;

/** Without motion, so that a page is not measured while it slides in. */
async function open(options: OpenOptions) {
  const studio = await openStudio({ ...options, tab: "firmware" });
  await studio.page.emulateMedia({ reducedMotion: "reduce" });
  return studio;
}

const layer = (page: Page, phase?: string) => page.locator(phase ? `[data-update="${phase}"]` : "[data-update]");
const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });

async function expectPlainScreen(page: Page) {
  const seen = await page.evaluate(() => {
    const root = document.querySelector("[data-update]") ?? document.querySelector("main")!;
    const wide = [...root.querySelectorAll("*")].filter((e) => {
      const box = e.getBoundingClientRect();
      return box.width > 1 && box.right > innerWidth + 1;
    });
    return { text: (root as HTMLElement).innerText, height: root.scrollHeight, wide: wide.map((e) => e.outerHTML.slice(0, 120)) };
  });
  expect(seen.text).not.toMatch(PROTOCOL);
  expect(seen.wide).toEqual([]);
  expect(seen.height).toBeLessThanOrEqual(1700);
}

/** Notes warnings, and any moment without the update on screen, until the receipt is closed. */
async function watchUpdate(page: Page) {
  await page.evaluate(() => {
    const seen: string[] = [];
    Object.assign(window, { seen });
    const look = () => {
      const toast = document.querySelector(".fixed[aria-live] .text-warn, .fixed[aria-live] .text-bad");
      if (toast) seen.push(`toast: ${toast.parentElement?.textContent}`);
      if (!document.querySelector("[data-update]")) seen.push("the update left the screen");
    };
    new MutationObserver(look).observe(document.body, { childList: true, subtree: true });
  });
}
const noticed = (page: Page) => page.evaluate(() => (window as unknown as { seen: string[] }).seen);

/** The next button is where the last one was, and Studio ignores the second tap of a double tap. */
const nextTap = (page: Page) => page.waitForTimeout(500);

/** From the page of a section to the checks, with the small file made for the demo. */
async function openDemoFile(page: Page) {
  await button(page, /Use my own file/).click();
  await nextTap(page);
  await button(page, "Use a demo file").click();
  await page.getByRole("heading", { level: 1, name: /^Install / }).waitFor();
}

/** The demo file with another version in it, of the same length, and a checksum that fits. */
async function fileFor(version: string) {
  const demo = await buildDemoFotaPackage();
  const bytes = Buffer.from(await demo.arrayBuffer());
  const at = bytes.indexOf("V310.1.865.10.PATCH-DEMO");
  bytes.write(version, at);
  createHash("sha256").update(bytes.subarray(0x100)).digest().copy(bytes);
  return { name: `${version}.bin`, mimeType: "application/octet-stream", buffer: bytes };
}

/** Ticks what is left to tick, and starts. */
async function install(page: Page) {
  await nextTap(page);
  for (const box of await page.locator("main input[type=checkbox]").all()) await box.check();
  await button(page, "Install now").click();
  await layer(page).waitFor();
}

/** What a screen reader calls the update: the heading that is on screen. */
async function expectNamedByHeading(page: Page) {
  const heading = await layer(page).getByRole("heading", { level: 1 }).innerText();
  await page.getByRole("dialog", { name: heading, exact: true }).waitFor();
}

/** Every picture on the update screen really is one. */
const pictures = (page: Page) =>
  layer(page).evaluate((el) => [...el.querySelectorAll("img")].map((img) => img.complete && img.naturalWidth > 0));

const focusIsLost = (page: Page) => page.evaluate(() => document.activeElement === document.body);

const written = (page: Page, percent: number) =>
  expect
    .poll(async () => Number(await page.getByRole("progressbar").getAttribute("aria-valuenow")), { timeout: 30_000 })
    .toBeGreaterThan(percent);

async function reconnect(page: Page, timeout = 40_000) {
  await layer(page, "restarting").waitFor({ timeout });
  await expectPlainScreen(page);
  await button(page, "Connect again").click();
  await layer(page, "back").waitFor();
}

describe("firmware update", () => {
  it.each([
    ["a phone", PHONE],
    ["a computer", COMPUTER],
  ])("goes from the status page to the receipt on %s", async (_, view) => {
    const { page, errors, close } = await open({ demo: "tb", ...view });
    await button(page, "Get this update").waitFor();
    await expectPlainScreen(page);
    await openDemoFile(page);
    await page.getByText("Checks passed: 4").waitFor();
    await expectPlainScreen(page);

    expect(await button(page, "Install now").isDisabled()).toBe(true);
    await install(page);
    await watchUpdate(page);
    await written(page, 20);
    await expect.poll(() => pictures(page)).toEqual([true, true, true]);
    expect(await page.title()).toMatch(/^\d+% · Installing 865\.10/);
    expect(await layer(page).evaluate((el) => el.contains(document.activeElement))).toBe(true);
    await expectPlainScreen(page);
    // Neither Back nor Escape gets out of it while firmware is written.
    await page.goBack().catch(() => {});
    await page.keyboard.press("Escape");
    expect(await layer(page, "writing").isVisible()).toBe(true);

    await reconnect(page);
    expect(await page.title()).not.toMatch(/%/);
    await page.getByRole("heading", { name: "Update finished" }).waitFor();
    await expectNamedByHeading(page);
    await expectPlainScreen(page);
    expect(await noticed(page)).toEqual([]);
    await button(page, "Done").click();
    await button(page, "Get this update").waitFor();
    expect(await layer(page).count()).toBe(0);
    expect(await focusIsLost(page)).toBe(false);
    expect(errors).toEqual([]);
    await close();
  }, TIMEOUT);

  it.each([320, 390])("keeps its bar and its buttons in one place at %i px", async (width) => {
    const { page, close } = await open({ demo: "tb", width, height: 844, touch: true });
    await openDemoFile(page);
    await install(page);
    const top = async (el: Locator) => Math.round((await el.boundingBox())!.y);
    const bar = page.getByRole("progressbar");
    await bar.waitFor();
    const start = await top(bar);
    await layer(page).getByText("First earbud", { exact: true }).waitFor({ timeout: 40_000 });
    expect(await top(bar)).toBe(start);
    await layer(page, "restarting").waitFor({ timeout: 60_000 });
    const again = button(page, "Connect again");
    expect(await again.isDisabled()).toBe(true);
    const waiting = await top(again);
    await expect.poll(() => again.isEnabled(), { timeout: 30_000 }).toBe(true);
    expect(await top(again)).toBe(waiting);
    await close();
  }, TIMEOUT);

  it("can be put aside while the earbuds restart, and picked up from Home", async () => {
    const { page, errors, close } = await open({ demo: "tb", ...PHONE });
    await openDemoFile(page);
    await install(page);
    await layer(page, "restarting").waitFor({ timeout: 40_000 });
    await button(page, "Get help with connecting").click();
    await button(page, "I will do this later").click();
    expect(await layer(page).count()).toBe(0);
    await page.locator("[data-paused-update=restarting]").waitFor();
    // One way on, and the keyboard starts there.
    expect(await page.locator("main").getByRole("button", { name: /connect/i }).allInnerTexts()).toEqual(["Connect again"]);
    expect(await focusIsLost(page)).toBe(false);

    await page.locator("nav").getByRole("button", { name: "Home" }).last().click();
    await page.locator("[data-attention=updateWaits]").getByRole("button").first().click();
    await nextTap(page);
    await button(page, "Connect again").click();
    await layer(page, "back").waitFor();
    await page.getByRole("heading", { name: "Update finished" }).waitFor();
    expect(errors).toEqual([]);
    await close();
  }, TIMEOUT);

  it("stops the recommended update on request and goes on from there", async () => {
    const { page, errors, close } = await open({ demo: "tb", ...PHONE });
    await button(page, "Get this update").click();
    await page.getByRole("heading", { name: "Install ULTRA 1.7.0" }).waitFor();
    await install(page);
    await page.getByRole("heading", { name: "Installing ULTRA 1.7.0" }).waitFor();
    await written(page, 8);
    await button(page, "Stop the update").click();
    await layer(page, "failed").waitFor();
    await page.getByRole("heading", { name: "You stopped the update" }).waitFor();
    await expectNamedByHeading(page);
    expect(await page.locator("[data-aftermath=old-version-runs]").isVisible()).toBe(true);
    await expectPlainScreen(page);
    // Put aside, the checks with their own button are there. The status page leads back as well.
    await button(page, "Close").click();
    await button(page, "Install now").waitFor();
    expect(await page.locator("[data-paused-update]").count()).toBe(0);
    await page.goBack();
    await page.locator("[data-paused-update=failed]").getByRole("button", { name: "Continue" }).click();
    await nextTap(page);
    await layer(page, "failed").getByRole("button", { name: /^(Continue|Try again)$/ }).click();
    await page.getByRole("heading", { name: "Install ULTRA 1.7.0" }).waitFor();
    expect(await layer(page).count()).toBe(0);
    await install(page);
    await layer(page, "writing").waitFor();
    // Which earbud, and how long, once enough was measured.
    await layer(page).getByText("First earbud", { exact: true }).waitFor({ timeout: 90_000 });
    await layer(page).getByText(/^(About|Less than) .* left$/).waitFor({ timeout: 90_000 });
    expect(errors).toEqual([]);
    await close();
  }, 2 * TIMEOUT);

  it.each([
    ["a build from the list", "tb"],
    ["a file of one's own", "huilian"],
  ] as const)("goes on with %s after a look at Home", async (_, demo) => {
    const { page, errors, close } = await open({ demo, ...PHONE });
    if (demo === "tb") await button(page, "Get this update").click();
    else await openDemoFile(page);
    const install1 = page.getByRole("heading", { level: 1, name: /^Install / });
    await install1.waitFor();
    const name = await install1.innerText();
    await install(page);
    await written(page, 8);
    await button(page, "Stop the update").click();
    if (demo === "huilian") await button(page, "Stop anyway").click();
    await layer(page, "failed").waitFor();
    await button(page, "Close").click();
    await page.locator("nav").getByRole("button", { name: "Home" }).last().click();
    await page.locator("[data-attention=updateWaits]").getByRole("button", { name: "Open Firmware" }).click();
    await nextTap(page);
    await page.locator("[data-paused-update=failed]").getByRole("button", { name: "Continue" }).click();
    await nextTap(page);
    await layer(page, "failed").getByRole("button", { name: /^(Continue|Try again)$/ }).click();
    // The same file, and not the page that this started from.
    await install1.waitFor();
    expect(await install1.innerText()).toBe(name);
    await button(page, "Install now").waitFor();
    expect(errors).toEqual([]);
    await close();
  }, TIMEOUT);

  it.each([
    [320, "en-US"],
    [360, "zh-CN"],
  ] as const)("fits the receipt on %i px, also with a long file name, in %s", async (width, locale) => {
    const text = MESSAGES[locale === "zh-CN" ? "zh" : "en"];
    const { page, close } = await open({ demo: "bluetrum", width, height: 740, touch: true, locale });
    await button(page, new RegExp(text["fw.row.file"])).click();
    await page.locator("main input[type=file]").setInputFiles({
      name: "AirPods_Pro_3_SE_community_firmware_with_new_sounds_and_a_long_name.fot",
      mimeType: "application/octet-stream",
      buffer: Buffer.from(buildDemoBluetrumFot()),
    });
    await nextTap(page);
    await button(page, text["fw.ready.checkNow"]).click();
    for (const box of await page.locator("main input[type=checkbox]").all()) await box.check();
    await expect.poll(() => button(page, text["fw.ready.install"]).isEnabled()).toBe(true);
    await button(page, text["fw.ready.install"]).click();
    await layer(page, "restarting").waitFor({ timeout: 60_000 });
    await expectPlainScreen(page);
    await button(page, text["common.connectAgain"]).click();
    await layer(page, "back").waitFor({ timeout: 40_000 });
    await expectPlainScreen(page);
    // Every label stands on its own, in one piece, and ends before its value starts.
    const rows = await layer(page).evaluate((el) =>
      [...el.querySelectorAll("dt")].map((dt) => {
        const range = document.createRange();
        range.selectNodeContents(dt);
        const value = dt.nextElementSibling!.getBoundingClientRect();
        return { label: dt.textContent, room: value.left - range.getBoundingClientRect().right };
      }),
    );
    expect(rows.length).toBeGreaterThan(0);
    for (const { label, room } of rows) expect(room, String(label)).toBeGreaterThanOrEqual(0);
    await close();
  }, TIMEOUT);

  it.each<[Demo, OpenOptions]>([
    ["hr", PHONE],
    ["bluetrum", COMPUTER],
  ])("does the same on %s earbuds", async (demo, view) => {
    const { page, errors, close } = await open({ demo, ...view });
    await openDemoFile(page);
    if (demo === "hr") await button(page, "Open the connection").click();
    else await button(page, "Run the checks").click();
    await page.getByText(/^Checks passed: \d$/).waitFor();
    await expectPlainScreen(page);
    await install(page);
    await watchUpdate(page);
    await expectPlainScreen(page);
    await reconnect(page);
    // The demo earbuds report the same version as before, so nothing more is claimed.
    await page.getByRole("heading", { name: "Your earbuds are back" }).waitFor();
    // Bluetrum earbuds only say it when asked, and the screen before this promised it.
    await layer(page).getByText(/show the same version number before and after it/).waitFor();
    expect(await noticed(page)).toEqual([]);
    expect(errors).toEqual([]);
    await close();
  }, TIMEOUT);

  it("asks before it stops a Huilian update, which has no second copy", async () => {
    const { page, errors, close } = await open({ demo: "huilian", ...PHONE });
    await openDemoFile(page);
    await install(page);
    await written(page, 6);
    await button(page, "Stop the update").click();
    await button(page, "Keep going").click();
    expect(await layer(page, "writing").isVisible()).toBe(true);
    await button(page, "Stop the update").click();
    await button(page, "Stop anyway").click();
    await layer(page, "failed").waitFor();
    expect(await page.locator("[data-aftermath=partly-written]").isVisible()).toBe(true);
    await button(page, "Close").click();
    // Remembered beyond the page: this earbud has to be finished.
    await page.reload();
    const note = page.locator("[data-half-done=cut-off]");
    await note.waitFor({ timeout: 20_000 });
    // Put away for this visit. That this earbud must not go into the case is still known.
    await note.getByRole("button", { name: MESSAGES.en["common.dismiss"] }).click();
    expect(await note.count()).toBe(0);
    await page.locator("nav").getByRole("button", { name: "Home" }).last().click();
    await expect.poll(() => new URL(page.url()).searchParams.get("tab") ?? "home").toBe("home");
    expect(await page.locator("[data-attention=unfinishedUpdate]").count()).toBe(0);
    const kept = await page.evaluate(() => JSON.parse(localStorage.getItem("airreps.huilianUpdate")!));
    expect(kept).toMatchObject([{ cutOff: "left" }]);
    await page.reload();
    await page.locator("[data-attention=unfinishedUpdate]").getByRole("button", { name: "Open Firmware" }).click();
    await note.waitFor();
    expect(errors).toEqual([]);
    await close();
  }, TIMEOUT);

  it("keeps track of both Huilian earbuds when the second one is cut off", async () => {
    const { page, errors, close } = await open({ demo: "huilian", ...PHONE });
    const note = () => page.evaluate(() => JSON.parse(localStorage.getItem("airreps.huilianUpdate") || "[]")[0] ?? null);
    const stop = async () => {
      await written(page, 6);
      await button(page, "Stop the update").click();
      await button(page, "Stop anyway").click();
      await layer(page, "failed").waitFor();
    };
    await openDemoFile(page);
    await install(page);
    await layer(page).getByText("Earbud 1 of 2").waitFor();
    await stop();
    expect(await note()).toMatchObject({ done: null, cutOff: "left" });

    // As if the left one had been finished. Writing it takes the demo a while.
    await page.evaluate((left) => localStorage.setItem("airreps.huilianUpdate", JSON.stringify([left])), {
      ...(await note()),
      done: "left",
      cutOff: null,
    });
    // A file of one's own is not kept, so it has to be chosen again.
    await page.reload();
    await page.locator("[data-half-done=other-left]").waitFor({ timeout: 20_000 });
    await nextTap(page);
    await button(page, "Use a demo file").click();
    await page.getByRole("heading", { level: 1, name: /^Install / }).waitFor();
    await install(page);
    await layer(page).getByText("Earbud 2 of 2").waitFor();
    await stop();
    expect(await note()).toMatchObject({ done: "left", cutOff: "right" });

    // This earbud cannot give its factory tuning away any more. The browser kept a copy of it.
    await nextTap(page);
    await button(page, "Try again").click();
    await page.getByRole("heading", { level: 1, name: /^Install / }).waitFor();
    await expectPlainScreen(page);
    expect(await page.getByText("The factory tuning of this earbud cannot be read").count()).toBe(0);
    await install(page);
    await reconnect(page, 240_000);
    await page.getByRole("heading", { name: "Update finished" }).waitFor();
    expect(await layer(page).getByText(/^The earbud now uses the tuning in the file/).count()).toBe(0);
    expect(await note()).toBeNull();
    expect(errors).toEqual([]);
    await close();
  }, 3 * TIMEOUT);

  it.each([
    ["en", "en-US"],
    ["zh", "zh-CN"],
  ] as const)("says why the maker's file did not come, in %s", async (lang, locale) => {
    const text = MESSAGES[lang];
    const { page, errors, close } = await open({ demo: "tb", ...PHONE, locale });
    await page.route("**/flycc/check?*", (route) =>
      route.fulfill({
        headers: { "access-control-allow-origin": "*" },
        json: {
          ok: true,
          project: "S865",
          latestVersion: "310.1.865.99",
          isUpdateAvailable: true,
          mode: "unified",
          files: [{ role: "unified", filename: "both.bin", proxyPath: "/both.bin" }],
        },
      }),
    );
    await button(page, new RegExp(text["fw.row.maker"])).click();
    await button(page, text["fw.server.ask"]).click();
    await button(page, text["fw.server.get"]).click();
    await page.getByText(text["flash.online.unreachable"]).waitFor();
    await button(page, text["common.tryAgain"]).waitFor();
    expect(await page.locator("main").innerText()).not.toMatch(/Failed to fetch|HTTP|Error/);
    // It is about that file only.
    await page.goBack();
    await button(page, new RegExp(text["fw.row.file"])).click();
    expect(await page.getByText(text["flash.online.unreachable"]).count()).toBe(0);
    expect(errors).toEqual([]);
    await close();
  }, TIMEOUT);

  it("does not guess which of two HR files is for which earbud", async () => {
    const { page, errors, close } = await open({ demo: "hr", ...PHONE });
    const hrFile = async (name: string, fillByte: number) => ({
      name,
      mimeType: "application/octet-stream",
      buffer: Buffer.from(await buildDemoHrFotaPackage({ fillByte })),
    });
    await button(page, /Use my own file/).click();
    await page
      .locator("main input[type=file]")
      .setInputFiles([await hrFile("fw_right.bin", 0x52), await hrFile("fw_other.bin", 0x4c)]);
    // Only one says its side. Both are put where they seem to belong, and the owner looks first.
    await page.getByText(MESSAGES.en["fw.sides.unclear"]).waitFor();
    await expectPlainScreen(page);
    await button(page, "Continue").click();
    await page.getByRole("heading", { level: 1, name: /^Install / }).waitFor();
    await button(page, "Open the connection").click();
    await page.getByRole("textbox").waitFor();
    const typed = async () => {
      const token = /type (\S+)/i.exec(await page.locator("label", { has: page.getByRole("textbox") }).innerText())![1];
      await page.getByRole("textbox").fill(token.replace(/[^\w-]+$/, ""));
    };
    await typed();
    const box = (words: RegExp) => page.locator("main label", { hasText: words }).getByRole("checkbox");
    const boxes = page.locator("main input[type=checkbox]");
    await boxes.last().check();
    expect(await button(page, "Install now").isDisabled()).toBe(true);
    await box(/fw_other\.bin is for the left earbud and fw_right\.bin is for the right/).check();
    await expect.poll(() => button(page, "Install now").isDisabled()).toBe(false);
    await expectPlainScreen(page);

    // The other way round is another choice: it looks wrong, and nothing agreed to still counts.
    await button(page, MESSAGES.en["hrFota.swapLr"]).click();
    await page.getByText(MESSAGES.en["hrFota.swappedWarn"]).waitFor();
    expect(await page.getByRole("button", { name: "Install now", disabled: false }).count()).toBe(0);
    expect(await page.getByRole("textbox").inputValue()).toBe("");
    expect(await boxes.evaluateAll((all) => all.some((b) => (b as HTMLInputElement).checked))).toBe(false);
    expect(errors).toEqual([]);
    await close();
  }, TIMEOUT);

  it.each<Demo>(["tb", "hr", "huilian", "bluetrum"])("explains a file that is no firmware on %s earbuds", async (demo) => {
    const { page, errors, close } = await open({ demo, ...PHONE });
    await button(page, /Use my own file/).click();
    await page.locator("main input[type=file]").first().setInputFiles({
      name: "holiday.bin",
      mimeType: "application/octet-stream",
      buffer: Buffer.from("no firmware at all, just words ".repeat(400)),
    });
    await page.getByText(/not a firmware file|damaged/).first().waitFor();
    // That is the one thing wrong. Nothing else is judged by such a file, or asked about it.
    expect(await page.getByText("Not passed", { exact: true }).count()).toBe(demo === "huilian" ? 0 : 1);
    expect(await page.locator("main").getByRole("textbox").count()).toBe(0);
    expect(await page.getByRole("button", { name: "Install now", disabled: false }).count()).toBe(0);
    await expectPlainScreen(page);
    expect(errors).toEqual([]);
    await close();
  }, TIMEOUT);

  it("opens a file without earbuds, shows what is in it and installs nothing", async () => {
    const { page, errors, close } = await open(PHONE);
    await button(page, MESSAGES.en["fw.look.title"]).click();
    await page.getByRole("heading", { level: 1, name: MESSAGES.en["fw.look.title"] }).waitFor();
    const input = page.locator("main input[type=file]");
    await input.setInputFiles(await fileFor("V310.1.865.10.PATCH-DEMO"));
    await page.getByText("V310.1.865.10.PATCH-DEMO", { exact: true }).waitFor();
    await page.getByText(MESSAGES.en["fw.look.connect"]).waitFor();
    expect(await button(page, "Install now").isDisabled()).toBe(true);
    // Another file takes its place, and what was read before is gone.
    await input.setInputFiles({ name: "holiday.bin", mimeType: "", buffer: Buffer.from("just words ".repeat(2000)) });
    await page.getByText(MESSAGES.en["fw.look.notFirmware"]).waitFor();
    expect(await page.getByText("V310.1.865.10.PATCH-DEMO", { exact: true }).count()).toBe(0);
    await page.goBack();
    await page.getByRole("heading", { level: 1, name: MESSAGES.en["fw.models.title"] }).waitFor();
    expect(errors).toEqual([]);
    await close();
  }, TIMEOUT);

  it("installs nothing on earbuds that would lose their sounds, and says why and what they can have", async () => {
    // Demo earbuds that report an S52, the maker's server, and a file made for them.
    const { page, errors, close } = await open({ ...PHONE });
    await page.route("**/assets/*.js", async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replaceAll('"V310.1.865.8"', '"130.6.52.29"');
      await route.fulfill({ response, body });
    });
    const side = (role: string) => ({ role, filename: `${role}.bin`, proxyPath: `/${role}.bin` });
    await page.route("**/flycc/check?*", (route) =>
      route.fulfill({
        headers: { "access-control-allow-origin": "*" },
        json: {
          ok: true,
          project: "S52",
          latestVersion: "130.6.52.128",
          isUpdateAvailable: true,
          mode: "dual-lr",
          files: [side("left"), side("right"), side("filesystem")],
        },
      }),
    );
    const reason = page.getByText(MESSAGES.en["s52.offer.why"]);
    await page.goto(page.url().replace("?", "?demo=tb&"), { waitUntil: "load" });
    await page.getByText("52.29", { exact: true }).waitFor({ timeout: 20_000 });
    await reason.waitFor();
    expect(await button(page, "Get this update").count()).toBe(0);

    await button(page, /Check the maker’s server/).click();
    await button(page, "Check for updates").click();
    await page.getByText("52.128", { exact: true }).waitFor();
    await reason.waitFor();
    await page.getByText(/there is a test version under “All versions for your earbuds”/).waitFor();
    expect(await button(page, "Get this version").count()).toBe(0);
    await expectPlainScreen(page);
    await page.goBack();

    // The one build in the list has a page of its own, which is the only way to install it.
    await button(page, /All versions for your earbuds/).click();
    await page.locator("main li").getByText("52.128 Test 1").first().waitFor();
    await button(page, /^Choose 52\.128 Test 1/).click();
    await page.getByRole("heading", { level: 1, name: MESSAGES.en["s52.title"] }).waitFor();
    await page.goBack();
    await page.goBack();

    // Nor do its files get in any other way, or another one for these earbuds.
    const guided = SIDES.map((side) => `public/firmware/${TEST_FILES[side].name}`);
    for (const file of [...guided, await fileFor("V130.6.52.128.PATCH-DEMO")]) {
      await button(page, /Use my own file/).click();
      await page.locator("main input[type=file]").setInputFiles(file);
      await page.getByRole("heading", { level: 1, name: /^Install / }).waitFor();
      await reason.waitFor();
      expect(await button(page, "Install now").count()).toBe(0);
      await button(page, "Choose another version").waitFor();
      await expectPlainScreen(page);
      await page.goBack();
      await page.goBack();
    }
    expect(errors).toEqual([]);
    await close();
  }, TIMEOUT);

  it("asks for the model before it shows versions, without earbuds", async () => {
    const { page, close } = await open(PHONE);
    await page.getByRole("heading", { name: "Which earbuds do you have?" }).waitFor();
    await expectPlainScreen(page);
    await button(page, "AirPods Pro 3 V7 TB").click();
    await page.getByRole("heading", { name: "AirPods Pro 3 V7 TB" }).waitFor();
    expect(await button(page, "Choose").count()).toBe(0);
    await page.goBack();
    await page.getByRole("heading", { name: "Which earbuds do you have?" }).waitFor();
    await close();
  }, TIMEOUT);
});
