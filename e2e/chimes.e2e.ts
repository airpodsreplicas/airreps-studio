import { readFileSync } from "node:fs";
import type { Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EN, type MessageKey } from "../src/i18n/en";
import { fill } from "../src/i18n/format";
import { NVKEY_CHIME_VOLUME, STOCK_CHIME_VOLUME_RAW } from "../src/lib/dspControls";
import { RACE_CMD } from "../src/lib/race";
import { S52_SOUND_IMAGE } from "../src/lib/soundRestore";
import { S52Buds, S52Link } from "../src/lib/testing/soundSimulator";
import { fake, withBluetooth } from "./bluetooth";
import { openStudio, startBrowser, stopBrowser, type OpenOptions } from "./harness";
import { atRest, problems } from "./layout";

/**
 * "Chimes missing?" with the whole way behind it: the app in the browser, its serial connection,
 * and the simulated S52 earbuds of the unit tests, which run out here and keep their flash.
 */
beforeAll(startBrowser);
afterAll(stopBrowser);

const TIMEOUT = 180_000;
/** A whole check asks the simulated earbuds about 200 times, one after the other. */
const until = { timeout: 60_000 };
const PHONE = { width: 390, height: 844, touch: true };
const IMAGE = new Uint8Array(readFileSync(`public/firmware/${S52_SOUND_IMAGE.file}`));

const button = (page: Page, key: MessageKey) => page.getByRole("button", { name: EN[key], exact: true });
const said = (page: Page, key: MessageKey, params?: Record<string, string | number>) =>
  page.locator("main").getByText(fill(EN[key], params), { exact: true });
const heading = (page: Page, key: MessageKey) => page.getByRole("heading", { name: EN[key], exact: true });
const focused = (page: Page) => page.evaluate(() => document.activeElement?.textContent?.trim());

/** S52 earbuds as an update leaves them, connected to Studio. Or with all their sounds, and their volume. */
async function connectS52(open: OpenOptions, silent = true, change: (buds: S52Buds) => void = () => {}) {
  const buds = new S52Buds(IMAGE);
  if (silent) buds.update();
  change(buds);
  const stored: Record<number, number[]> = silent ? {} : { [NVKEY_CHIME_VOLUME]: [...STOCK_CHIME_VOLUME_RAW] };
  /** Whether the other earbud is out of reach. */
  const other = { away: false };
  const link = new S52Link(buds, { partnerAway: () => (other.away ? "gone" : undefined) });
  /** Holds back the checksums, so that a test can look at a check that is running. */
  const gate = { after: Infinity, open: () => {} };
  let sums = 0;
  const answer = async (bytes: number[]): Promise<number[][]> => {
    const command = Uint8Array.from(bytes);
    if ((command[4] | (command[5] << 8)) === RACE_CMD.STORAGE_PARTITION_SHA256 && ++sums > gate.after) {
      await new Promise<void>((go) => (gate.open = go));
    }
    const replies: number[][] = [];
    const quiet = link.onData((reply) => replies.push([...reply]));
    await link.write(command);
    // The simulator answers right after the command, not during it.
    await new Promise(setImmediate);
    quiet();
    return replies;
  };
  const bluetooth = withBluetooth({ device: "windows", firmware: "130.6.52.29", stored, earbuds: "s52" });
  const studio = await openStudio({
    ...open,
    ...bluetooth,
    init: async (context) => {
      await context.exposeFunction("s52", answer);
      await bluetooth.init(context);
    },
  });
  const { page } = studio;
  await fake.set(page, { listMs: 0 });
  await page.getByRole("button", { name: "Connect earbuds", exact: true }).first().click();
  // Reading a pair for the first time takes a while.
  await page.getByText(/^Connected to /).waitFor({ timeout: 40_000 });
  return { ...studio, link, gate, other };
}

/** The page, from an address: how it is reached has a test of its own. */
const ON_THE_PAGE = { tab: "identity/chimes" };

const openTab = (page: Page, tab: string) =>
  page.locator(".mobile-tabbar button").filter({ hasText: tab, visible: true }).click();

/** A report server that takes one report. */
async function takeReports(page: Page, id: string) {
  await page.route("https://reports.airpodsreplicas.com/**", (route) => {
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (route.request().url().endsWith("/status")) return route.fulfill({ headers, json: { ok: true, reports: [] } });
    const json = { ok: true, id, statusKey: "a".repeat(32), dropped: [], retentionDays: 90 };
    return route.fulfill({ status: 201, headers, json });
  });
}

describe("the way to the check for chimes", () => {
  it("leads there from Device, from Firmware and from Help", async () => {
    const { page, errors, close } = await connectS52({ ...PHONE, tab: "identity" });
    await page.getByRole("navigation", { name: EN["device.listAria"] }).getByText(EN["sounds.check.title"]).click();
    await heading(page, "sounds.check.title").waitFor(until);

    await openTab(page, "Firmware");
    await said(page, "sounds.check.offer").waitFor(until);
    await atRest(page);
    expect(await problems(page, true)).toEqual([]);
    await button(page, "sounds.check.open").click();
    await heading(page, "sounds.check.title").waitFor(until);
    expect(page.url()).toContain("section=chimes");

    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: EN["help.title"] }).click();
    await page.getByRole("button", { name: EN["help.problems.title"] }).click();
    await page.getByText(EN["sounds.check.help"], { exact: true }).click();
    await button(page, "sounds.check.open").click();
    await heading(page, "sounds.check.title").waitFor(until);
    expect(errors).toEqual([]);
    await close();
  }, TIMEOUT);

  it("leads back to Device when the page was opened from a link", async () => {
    const { page, close } = await connectS52({ ...PHONE, ...ON_THE_PAGE });
    await said(page, "sounds.check.readsOnly").waitFor(until);
    // Connecting has put a step on top of the first one, so that Back can't end the connection.
    await page.locator("main").getByRole("button", { name: EN["common.back"], exact: true }).click();
    await page.getByRole("navigation", { name: EN["device.listAria"] }).waitFor(until);
    expect(await page.getByText(EN["nav.leaveTitle"], { exact: true }).count()).toBe(0);
    await close();
  }, TIMEOUT);

  it("is not there for other earbuds", async () => {
    for (const demo of ["tb", "huilian"] as const) {
      const { page, close } = await openStudio({ demo, ...ON_THE_PAGE });
      const list = page.getByRole("navigation", { name: EN["device.listAria"] });
      await list.getByText(EN["device.check.title"], { exact: true }).waitFor(until);
      expect(await page.getByText(EN["sounds.check.title"], { exact: true }).count(), demo).toBe(0);
      await close();
    }
    for (const demo of ["tb", undefined] as const) {
      const { page, close } = await openStudio({ demo, tab: "help/problems" });
      await page.getByText(EN["help.p.side"], { exact: true }).waitFor(until);
      expect(await page.getByText(EN["sounds.check.help"], { exact: true }).count(), demo).toBe(0);
      await close();
    }
  }, TIMEOUT);
});

describe("the check for chimes", () => {
  it("finds the sounds gone and an update in the way, and puts the result into a report", async () => {
    const waits = (buds: S52Buds) => buds.note(1, 0x0311, 0x0101, 0x0311);
    const { page, link, errors, close } = await connectS52({ ...PHONE, ...ON_THE_PAGE }, true, waits);
    await said(page, "sounds.check.readsOnly").waitFor(until);
    await button(page, "sounds.check.start").click();
    await heading(page, "sounds.check.missing").waitFor(until);
    for (const side of ["common.leftEarbud", "common.rightEarbud"] as const) {
      const row = page.locator("main dl > div").filter({ hasText: EN[side] });
      expect(await row.innerText()).toContain(EN["sounds.check.has.missing"]);
    }
    await said(page, "sounds.check.why.update").waitFor(until);
    expect(await button(page, "s52.steps.chimes").count()).toBe(0);
    await atRest(page);
    expect(await problems(page, true)).toEqual([]);

    await button(page, "sounds.check.send").click();
    const form = page.getByRole("dialog");
    await expect
      .poll(() => form.locator("textarea").inputValue(), until)
      .toBe(fill(EN["sounds.check.report"], { result: EN["sounds.check.missing"] }));
    // It says what goes along before anything is sent.
    await form.getByText(EN["sounds.check.reportValue"], { exact: true }).waitFor(until);

    // Nothing was written on the way here, and no update was started.
    expect(link.changes).toEqual([]);
    expect(link.count(RACE_CMD.FOTA_START)).toBe(0);
    // Once it has arrived, the page asks for it no more and leads to the answer.
    const id = "AR-7F3K2Q";
    await takeReports(page, id);
    await form.getByRole("button", { name: EN["report.send"], exact: true }).click();
    await form.getByText(id, { exact: true }).waitFor(until);
    await form.getByRole("button", { name: EN["common.done"], exact: true }).click();
    await heading(page, "sounds.check.sent").waitFor(until);
    expect(await button(page, "sounds.check.send").count()).toBe(0);
    await expect.poll(() => focused(page), until).toBe(EN["sounds.check.sendAgain"]);
    await atRest(page);
    expect(await problems(page, true)).toEqual([]);
    await button(page, "reports2.mine.title").click();
    await form.getByText(id, { exact: true }).waitFor(until);
    // Back leads to the page and not to an empty form.
    await page.goBack();
    await expect.poll(() => form.count(), until).toBe(0);
    await expect.poll(() => focused(page), until).toBe(EN["reports2.mine.title"]);
    expect(errors).toEqual([]);
    await close();
  }, TIMEOUT);

  it("sends owners whose sounds are all there to the volume of the chimes", async () => {
    const { page, close } = await connectS52({ ...PHONE, ...ON_THE_PAGE }, false);
    await button(page, "sounds.check.start").click();
    await heading(page, "sounds.check.present").waitFor(until);
    expect(await button(page, "sounds.check.send").count()).toBe(0);
    await button(page, "common.openControls").click();
    const slider = page.locator("main").getByRole("slider", { name: EN["dsp.chimeTitle"], exact: true });
    await slider.waitFor(until);
    expect(page.url()).toContain("tab=controls&section=wear");
    // Not somewhere further down the page.
    const height = PHONE.height - 80;
    await expect.poll(async () => (await slider.boundingBox())!.y, until).toBeLessThan(height * 0.75);
    expect((await slider.boundingBox())!.y).toBeGreaterThan(height * 0.25);
    await close();
  }, TIMEOUT);

  it("can be stopped and started again with the keyboard alone", async () => {
    const { page, gate, close } = await connectS52(ON_THE_PAGE);
    gate.after = 40;
    await button(page, "sounds.check.start").focus();
    await page.keyboard.press("Enter");
    await said(page, "sounds.check.reading", { bud: 1 }).waitFor(until);
    // Where it stands still: two checksums before the pieces, then 38 of the 97 on this earbud.
    await expect.poll(() => page.locator("main [role=progressbar]").getAttribute("aria-valuenow"), until).toBe("27");
    expect(await focused(page)).toBe(EN["common.stop"]);
    await page.keyboard.press("Enter");
    await said(page, "sounds.check.stopped").waitFor(until);
    expect(await focused(page)).toBe(EN["sounds.check.start"]);

    gate.after = Infinity;
    gate.open();
    await page.keyboard.press("Enter");
    await heading(page, "sounds.check.missing").waitFor(until);
    expect(await focused(page)).toBe(EN["common.checkAgain"]);
    await close();
  }, TIMEOUT);

  it("goes on while the owner looks at another page", async () => {
    const { page, gate, close } = await connectS52(ON_THE_PAGE);
    gate.after = 40;
    await button(page, "sounds.check.start").click();
    await said(page, "sounds.check.reading", { bud: 1 }).waitFor(until);
    const list = page.getByRole("navigation", { name: EN["device.listAria"] });
    await list.getByText(EN["device.name.title"], { exact: true }).click();
    const row = list.getByRole("button", { name: EN["sounds.check.title"] });
    await expect.poll(() => row.innerText(), until).toContain(EN["common.checking"]);
    gate.after = Infinity;
    gate.open();
    await expect.poll(() => row.innerText(), until).toContain(EN["identity.check.rowProblem"]);
    await close();
  }, TIMEOUT);

  it("tells an owner who waits on Firmware what it found", async () => {
    const { page, gate, close } = await connectS52({ ...PHONE, tab: "firmware" });
    await button(page, "sounds.check.open").click();
    gate.after = 40;
    await button(page, "sounds.check.start").click();
    await said(page, "sounds.check.reading", { bud: 1 }).waitFor(until);
    await page.locator("main").getByRole("button", { name: EN["common.back"], exact: true }).click();
    await said(page, "sounds.checking").waitFor(until);
    gate.after = Infinity;
    gate.open();
    const toast = page.locator(".toasts [data-tone]").filter({ hasText: EN["sounds.check.reportRow"] });
    await toast.getByText(EN["sounds.check.missing"], { exact: true }).waitFor(until);
    await said(page, "sounds.check.missing").waitFor(until);
    expect(await said(page, "sounds.check.offer").count()).toBe(0);
    await toast.getByRole("button", { name: EN["sounds.check.see"], exact: true }).click();
    await heading(page, "sounds.check.missing").waitFor(until);
    await close();
  }, TIMEOUT);

  it("says after a lost connection that there is no result, once the earbuds are back", async () => {
    const { page, gate, errors, close } = await connectS52(ON_THE_PAGE);
    gate.after = 40;
    await button(page, "sounds.check.start").click();
    await said(page, "sounds.check.reading", { bud: 1 }).waitFor(until);
    await fake.drop(page);
    gate.after = Infinity;
    gate.open();
    await said(page, "sounds.check.err.linkDropped").waitFor({ timeout: 40_000 });
    await button(page, "common.checkAgain").click();
    await heading(page, "sounds.check.missing").waitFor(until);
    expect(errors).toEqual([]);
    await close();
  }, TIMEOUT);

  it("says what is in the way, and finishes once that is gone", async () => {
    const { page, other, close } = await connectS52({ ...PHONE, ...ON_THE_PAGE });
    const soundFile = `**/${S52_SOUND_IMAGE.file}*`;
    await page.route(soundFile, (route) => route.abort());
    await button(page, "sounds.check.start").click();
    await said(page, "sounds.err.download").waitFor(until);
    await atRest(page);
    expect(await problems(page, true)).toEqual([]);

    await page.unroute(soundFile);
    other.away = true;
    await button(page, "common.checkAgain").click();
    await said(page, "sounds.err.needBoth").waitFor(until);

    other.away = false;
    await page.waitForTimeout(600); // A second tap on the same spot this soon is not taken.
    await button(page, "common.checkAgain").click();
    await heading(page, "sounds.check.missing").waitFor(until);
    await close();
  }, TIMEOUT);

  it("fits every width, also with technical names on", async () => {
    const { page, close } = await connectS52({ ...PHONE, ...ON_THE_PAGE, storage: { "airreps.tech": "1" } });
    await button(page, "sounds.check.start").click();
    // The lines that go into a report are the longest there is here.
    await page.getByText(/^left \(connected\): S52_cc pro/).waitFor(until);
    for (const width of [320, 360, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 850 });
      await atRest(page);
      const found = await problems(page, width < 700);
      // Protocol text is what technical names are for, and it makes the page longer.
      expect(found.filter((p) => !/^protocol text|px tall$/.test(p)), `${width} px`).toEqual([]);
    }
    await close();
  }, TIMEOUT);
});
