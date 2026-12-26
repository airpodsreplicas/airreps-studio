import type { Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SUPPORTED_MODELS } from "../src/lib/models";
import { withBluetooth } from "./bluetooth";
import { openStudio, startBrowser, stopBrowser, type Demo } from "./harness";

beforeAll(startBrowser);
afterAll(stopBrowser);

const PHONE = { width: 390, height: 844, touch: true };

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1";

const query = (page: Page) => new URL(page.url()).searchParams;
const place = (page: Page) => [query(page).get("tab"), query(page).get("section")].filter(Boolean).join("/");
const hint = (page: Page) => page.getByTestId("goal-hint");
const answer = (page: Page) => page.locator("[data-verdict]");
const field = (page: Page) => page.getByLabel("Firmware number");
const startPage = (page: Page) => page.getByRole("heading", { name: "What do you want to do?" });

/** Reloads as an iPhone in Safari, which has no Web Bluetooth. */
async function asIphone(page: Page): Promise<(link: string) => Promise<unknown>> {
  await page.addInitScript((agent) => {
    Object.defineProperty(navigator, "userAgent", { get: () => agent });
    for (const api of ["bluetooth", "serial"]) Reflect.deleteProperty(Navigator.prototype, api);
  }, IPHONE);
  return (link) => page.goto(new URL(`?${link}`, page.url()).href, { waitUntil: "load" });
}

/** The verdict can be read without scrolling, and has the focus. */
const verdictInView = (page: Page) =>
  answer(page).evaluate((card) => {
    const verdict = card.querySelector("h2")!;
    const { top, bottom } = verdict.getBoundingClientRect();
    const header = document.querySelector("header")!.getBoundingClientRect().bottom;
    return card.getBoundingClientRect().top >= header && top >= header && bottom <= innerHeight && document.activeElement === verdict;
  });

/** Text that is wider than its box or runs out of the window. */
const cutOff = (page: Page) =>
  page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const found = document.documentElement.scrollWidth > width ? ["the page scrolls sideways"] : [];
    for (const el of document.querySelectorAll<HTMLElement>("main *")) {
      const text = [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());
      if (!text || !el.checkVisibility()) continue;
      const { left, right } = el.getBoundingClientRect();
      const clipped = el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== "visible";
      if (clipped || left < -1 || right > width + 1) found.push(el.textContent!.trim().slice(0, 60));
    }
    // An example in an empty field is no text node, but as its value it has a width.
    for (const field of document.querySelectorAll<HTMLInputElement>("main input[placeholder]")) {
      if (field.value) continue;
      field.value = field.placeholder;
      if (field.scrollWidth > field.clientWidth) found.push(field.placeholder);
      field.value = "";
    }
    return found;
  });

const GOALS: Array<{ goal: string; tile: RegExp; page?: string; landing: string; hint: RegExp | null }> = [
  { goal: "pair", tile: /won’t pair with my earbuds/, page: "help/iphone", landing: "help/iphone", hint: null },
  { goal: "popup", tile: /popup doesn’t appear/, landing: "controls/devices", hint: null },
  { goal: "sound", tile: /Better sound/, landing: "eq", hint: /ready-made sound/ },
  { goal: "taps", tile: /Change what taps do/, landing: "controls/touch", hint: /Choose a press/ },
  { goal: "update", tile: /Update my earbuds/, landing: "firmware", hint: /fits your earbuds/ },
  { goal: "broken", tile: /Something is wrong/, page: "help/problems", landing: "identity/check", hint: /Start with the check/ },
];

describe("goals", () => {
  it.each(GOALS)("$goal: from the tile to the right section", async ({ goal, tile, page: ownPage, landing, hint: line }) => {
    const start = await openStudio(PHONE);
    await start.page.getByRole("button", { name: tile }).tap();
    await expect.poll(() => query(start.page).get("goal")).toBe(goal);
    if (ownPage) {
      await expect.poll(() => place(start.page)).toBe(ownPage);
    } else {
      // The Connect button is what they need now, so it has to be on the screen.
      await expect.poll(() => start.page.locator(".studio-actions .btn").first().evaluate((el) => {
        const { top, bottom } = el.getBoundingClientRect();
        return top >= 0 && bottom <= window.innerHeight;
      })).toBe(true);
    }
    expect(start.errors).toEqual([]);
    await start.close();

    // Earbuds connect while the goal waits, here through the link the address turned into.
    const { page, errors, close } = await openStudio({ ...PHONE, demo: "tb", query: `goal=${goal}` });
    await expect.poll(() => place(page)).toBe(landing);
    expect(query(page).has("goal")).toBe(false);
    if (line) expect(await hint(page).innerText()).toMatch(line);
    else expect(await hint(page).count()).toBe(0);
    expect(errors).toEqual([]);
    await close();
  });

  it("drops the hint with the section and doesn't bring it back", async () => {
    const { page, close } = await openStudio({ demo: "tb", query: "goal=sound" });
    await hint(page).waitFor();
    await page.getByRole("tab").filter({ hasText: "Firmware" }).first().click();
    await expect.poll(() => hint(page).count()).toBe(0);
    await page.goBack();
    await expect.poll(() => place(page)).toBe("eq");
    expect(await hint(page).count()).toBe(0);
    await close();
  });

  it.each<[Demo, string, string, RegExp]>([
    ["bluetrum", "goal=taps", "controls", /Studio can’t change/],
    ["bluetrum", "goal=popup", "controls", /no switch for the iPhone popup/],
    ["hr", "goal=sound", "eq", /built into your earbuds/],
    ["huilian-presets-only", "goal=sound", "eq", /shows if these earbuds take one of your own/],
  ])("%s with %s: says what isn't possible", async (demo, link, landing, line) => {
    const { page, close } = await openStudio({ demo, query: link });
    await expect.poll(() => place(page)).toBe(landing);
    expect(await hint(page).innerText()).toMatch(line);
    await close();
  });

  it("brings the keyboard along to the Connect button", async () => {
    const { page, close } = await openStudio();
    await page.getByRole("button", { name: /Change what taps do/ }).focus();
    await page.keyboard.press("Enter");
    const note = page.getByTestId("goal-note");
    await expect.poll(() => note.evaluate((el) => el === document.activeElement)).toBe(true);
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Hide");
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => document.activeElement?.textContent)).toBe("Connect earbuds");
    await close();
  });

  it("tells people on an iPhone what they need a computer for", async () => {
    const { page, close } = await openStudio(PHONE);
    const go = await asIphone(page);
    const send = page.getByRole("button", { name: "Send this page to my computer" });
    await go("goal=update");
    await page.getByTestId("goal-note").getByText(/can’t update earbuds/).waitFor();
    for (const link of ["goal=pair", "tab=help&section=iphone&for=152.6.23.41", "tab=help&section=iphone&for=max-v3-tb"]) {
      await go(link);
      await send.waitFor();
      expect(await page.getByRole("button", { name: /Connect/ }).count(), link).toBe(0);
    }
    await close();
  });

  it("doesn't tell people on an Android phone that they need none", async () => {
    for (const [device, count] of [["windows", 1], ["android", 0]] as const) {
      const { page, close } = await openStudio({ ...PHONE, ...withBluetooth({ device }) });
      await startPage(page).waitFor();
      expect(await page.getByText(/don’t need an Android phone/).count(), device).toBe(count);
      await close();
    }
  });

  it("answers for an iPhone on an iPhone", async () => {
    const { page, close } = await openStudio({ ...PHONE, tab: "help/app", ...withBluetooth({ device: "iphone" }) });
    await page.locator("#q-app").getByText(/^On an iPhone or iPad you need Bluefy/).waitFor();
    await page.goto(new URL("?tab=help&section=problems", page.url()).href, { waitUntil: "load" });
    await page.locator("#q-update summary").tap();
    await page.locator("#q-update").getByText(/^An iPhone or iPad can’t install updates/).waitFor();
    await close();
  });

  it("sends people in Safari to Bluefy, with what they came for", async () => {
    const { page, close } = await openStudio(PHONE);
    const go = await asIphone(page);
    await go("goal=sound");
    expect(await page.getByTestId("goal-note").innerText()).toMatch(/in the Bluefy app, then connect/);
    await page.getByText("https://studio.airpodsreplicas.com/?goal=sound").waitFor();
    const icon = page.locator("[data-ios-connect-prep] .ios-check-icon").first();
    expect(await icon.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe("rgba(0, 0, 0, 0)");
    // The same advice as on the start page, which wants them in the case.
    await go("tab=help&section=problems");
    await page.getByText("Studio can’t find my earbuds or connect to them").tap();
    await page.getByText(/Put both earbuds in the case, leave the lid open/).waitFor();
    await close();
  });

  it("answers about the missing popup in Safari, where nothing can be connected", async () => {
    const { page, close } = await openStudio(PHONE);
    const go = await asIphone(page);
    const popup = page.locator("#q-popup");
    await go("goal=popup");
    await page.getByTestId("goal-note").getByRole("button", { name: "Try this first" }).tap();
    await expect.poll(() => place(page)).toBe("help/popup");
    await popup.getByText(/^Choose “Forget This Device”/).waitFor();
    expect(query(page).get("goal")).toBe("popup");
    await go("tab=help&section=iphone&for=310.1.865.10");
    await page.getByRole("button", { name: /popup doesn’t show/ }).tap();
    await expect.poll(() => place(page)).toBe("help/popup");
    await expect.poll(() => popup.evaluate((el) => el.getBoundingClientRect().top < innerHeight)).toBe(true);
    await close();
  });

  it.each(["en-US", "zh-CN"])("asks for the goal on the first screen of a small phone (%s)", async (locale) => {
    const { page, close } = await openStudio({ width: 360, height: 740, touch: true, locale });
    const question = page.locator("#goals-heading");
    expect(await question.evaluate((el) => el.getBoundingClientRect().bottom)).toBeLessThanOrEqual(740);
    await close();
  });

  it.each([["pair", "help/iphone"], ["broken", "help/problems"]])(
    "a link with goal=%s has the start page behind it",
    async (goal, own) => {
      const { page, close } = await openStudio({ ...PHONE, query: `goal=${goal}` });
      await expect.poll(() => place(page)).toBe(own);
      await page.getByRole("main").getByRole("button", { name: "Back" }).tap();
      await startPage(page).waitFor();
      expect(place(page)).toBe("");
      expect(await page.evaluate(() => history.state.index)).toBe(0);
      await close();
    },
  );

  it("lets Back undo a picked goal, and Forward bring it back", async () => {
    const { page, close } = await openStudio({ width: 390, height: 600, touch: true });
    const tile = page.getByRole("button", { name: /Update my earbuds/ });
    await tile.scrollIntoViewIfNeeded();
    const before = await page.evaluate(() => scrollY);
    await tile.tap();
    await page.getByTestId("goal-note").waitFor();
    await page.goBack();
    await page.getByTestId("goal-note").waitFor({ state: "detached" });
    expect(query(page).has("goal")).toBe(false);
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(before);
    await page.goForward();
    await page.getByTestId("goal-note").waitFor();
    expect(query(page).get("goal")).toBe("update");
    await close();
  });

  it("ignores the second half of a double tap", async () => {
    const { page, close } = await openStudio(PHONE);
    const tile = page.getByRole("button", { name: /won’t pair with my earbuds/ });
    // Low on the screen, where the next page has its tab bar.
    await tile.evaluate((el) => el.scrollIntoView({ block: "end" }));
    const { x, y } = await tile.evaluate((el) => {
      const box = el.getBoundingClientRect();
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
    });
    await page.touchscreen.tap(x, y);
    await page.touchscreen.tap(x, y);
    await expect.poll(() => place(page)).toBe("help/iphone");
    // A tap somebody means still counts, also on the same spot: it just comes later than that.
    await page.waitForTimeout(450);
    await page.getByRole("navigation").getByRole("button", { name: "Sound" }).tap();
    await expect.poll(() => place(page)).toBe("eq");
    await close();
  });

  it("opens a goal's page from a link, and forgets the goal when somebody goes elsewhere", async () => {
    const { page, close } = await openStudio({ query: "goal=broken" });
    await expect.poll(() => place(page)).toBe("help/problems");
    await page.getByRole("tab").filter({ hasText: "Sound" }).first().click();
    await expect.poll(() => query(page).has("goal")).toBe(false);
    await close();
  });
});

describe("iOS 26 and 27", () => {
  it("answers for every model in the catalog", async () => {
    const { page, errors, close } = await openStudio({ ...PHONE, tab: "help/iphone" });
    expect(await answer(page).count()).toBe(0);
    for (const model of SUPPORTED_MODELS) {
      await page.locator("main button").filter({ hasText: model.name }).tap();
      await expect.poll(() => answer(page).innerText(), { message: model.name }).toContain(model.name);
      const asks = model.category === "max" || model.chipset === "airoha-hr" || model.id === "pro2-v52-tb";
      expect(await answer(page).getAttribute("data-verdict"), model.name).toBe(asks ? "depends" : "fine");
      expect(await answer(page).innerText(), model.name).toMatch(/Last checked on \w+ \d+, 20\d\d/);
      await expect.poll(() => verdictInView(page), { message: model.name }).toBe(true);
    }
    expect(errors).toEqual([]);
    await close();
  });

  it("leads from a Max to its exact number, and the link shows somebody else the same answer", async () => {
    const { page, close } = await openStudio({ ...PHONE, tab: "help/iphone" });
    await page.locator("main button").filter({ hasText: "AirPods Max" }).tap();
    await page.getByRole("button", { name: "152.6.22.31", exact: true }).tap();
    await expect.poll(() => answer(page).getAttribute("data-verdict")).toBe("test");
    await expect.poll(() => verdictInView(page)).toBe(true);
    // A tester build never reads like a finished one.
    expect(await answer(page).innerText()).toMatch(/test build, not a finished fix[\s\S]*Experimental/i);
    const shared = page.url().split("?")[1];
    await close();

    const other = await openStudio({ query: shared });
    expect(await answer(other.page).getAttribute("data-verdict")).toBe("test");
    expect(await field(other.page).inputValue()).toBe("152.6.22.31");
    await other.close();
  });

  it.each([
    ["152.6.23.41", "fix"],
    ["152.6.23.45", "maker"],
    ["152.6.230.5", "included"],
    ["152.6.22.33", "none"],
    ["31.6.305.162", "none"],
    ["130.6.52.29", "test"],
    ["130.6.52.127", "none"],
    ["A5G_BY_G23_M05_ST_007_20260122_R", "fix"],
  ])("%s: %s", async (number, verdict) => {
    const { page, close } = await openStudio({ tab: "help/iphone" });
    await field(page).fill(number);
    await expect.poll(() => answer(page).getAttribute("data-verdict")).toBe(verdict);
    await close();
  });

  it("shows where a known problem is followed up, and asks for a report only where one helps", async () => {
    const { page, close } = await openStudio({ ...PHONE, tab: "help/iphone" });
    const report = answer(page).getByRole("button", { name: "Report a problem" });
    const more = answer(page).getByRole("link", { name: "Read more on GitHub" });
    await field(page).fill("130.6.52.127");
    expect(await more.getAttribute("href")).toMatch(/\/issues\/78$/);
    expect(await report.count()).toBe(0);
    await field(page).fill("152.6.22.33");
    await report.waitFor();
    expect(await more.count()).toBe(0);
    await close();
  });

  it("answers about the connected pair first, and leads back to it from another number", async () => {
    const { page, close } = await openStudio({ demo: "tb", query: "goal=pair" });
    await expect.poll(() => answer(page).innerText()).toMatch(/Connected now[\s\S]*310\.1\.865/);
    await field(page).fill("152.6.23.41");
    await expect.poll(() => answer(page).getAttribute("data-verdict")).toBe("fix");
    expect(await answer(page).getByRole("button", { name: "Open Firmware" }).count()).toBe(0);
    await answer(page).getByRole("button", { name: "Check the connected earbuds" }).click();
    await expect.poll(() => answer(page).innerText()).toMatch(/Connected now/);
    expect(await field(page).inputValue()).toBe("");
    await close();
  });

  it("stays quiet while somebody types, then answers about the whole number", async () => {
    const { page, close } = await openStudio({ width: 360, height: 740, touch: true, tab: "help/iphone" });
    await page.evaluate(() => {
      const seen: string[] = [];
      const look = () => {
        const text = document.querySelector("#help-number-note")?.textContent;
        const verdict = document.querySelector("[data-verdict]")?.getAttribute("data-verdict");
        for (const now of [text, verdict]) if (now && seen.at(-1) !== now) seen.push(now);
      };
      new MutationObserver(look).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
      Object.assign(window, { seen });
    });
    await field(page).pressSequentially("152.6.23.50", { delay: 40 });
    await answer(page).waitFor();
    expect(await page.evaluate(() => (window as unknown as { seen: string[] }).seen)).toEqual(["fix"]);
    // Enter answers at once, and puts the keyboard of the phone away.
    await field(page).fill("");
    await field(page).pressSequentially("152.6.23.45", { delay: 10 });
    await field(page).press("Enter");
    expect(await answer(page).getAttribute("data-verdict")).toBe("maker");
    expect(await field(page).evaluate((el) => el === document.activeElement)).toBe(false);
    await close();
  });

  it("tells HR owners that the number they see doesn't name the board, and keeps it", async () => {
    const shown = "03E_HR_V53_1_1_100503_20250901_L";
    const { page, close } = await openStudio({ tab: "help/iphone" });
    await field(page).fill(shown);
    await expect.poll(() => answer(page).innerText()).toMatch(/this number doesn’t say which one is in yours/);
    expect(await answer(page).innerText()).not.toMatch(/Type it in|A5G_BY/);
    await page.reload();
    await expect.poll(() => field(page).inputValue()).toBe(shown);
    expect(await answer(page).getByRole("button", { name: "Connect to check yours" }).count()).toBe(1);
    await close();
  });

  it.each<[Demo, RegExp]>([
    ["hr", /could not read which board[\s\S]*Report a problem/],
    ["bluetrum", /Connected now\s+AirPods Pro 3 \(Bluetrum\)\s+No confirmed pairing problem[\s\S]*earbuds from this maker/],
  ])("doesn't pretend to know a connected %s pair better than it does", async (demo, said) => {
    const { page, close } = await openStudio({ demo, query: "goal=pair" });
    await expect.poll(() => answer(page).innerText()).toMatch(said);
    await close();
  });
});

describe("Which AirReps do I have?", () => {
  it("names model and maker for the numbers owners paste", async () => {
    const { page, errors, close } = await openStudio({ ...PHONE, tab: "help/which" });
    const main = page.locator("main");
    const numbers: Array<[string, string, string]> = [
      ["V310.1.865.10", "AirPods Pro 3 V7 TB", "TigerBuilder"],
      ["310.1.865.10.ULTRA.v1.7.0", "AirPods Pro 3 V7 TB", "TigerBuilder"],
      ["310.1.705.59", "AirPods Pro 2 V5.3 TB", "TigerBuilder"],
      ["31.6.505.190", "AirPods Pro 2 V5.2 TB", "TigerBuilder"],
      ["31.6.62.17", "AirPods 4 V3 / V2 TB", "TigerBuilder"],
      ["31.6.82.8", "AirPods Pro 3 V6 TB", "TigerBuilder"],
      ["152.6.23.50", "AirPods Max V3 / V2 TB", "TigerBuilder"],
      ["45.153", "AirPods 3 V1E TB", "TigerBuilder"],
      ["A5G_BY_G23_M05_ST_007_20260122_L", "AirPods Pro 2 V5.3 / V5.2 HR", "HR"],
      ["2312191611", "AirPods Pro 2 V5.4 / V5.3 Huilian", "Huilian"],
    ];
    for (const [number, model, maker] of numbers) {
      await field(page).fill("");
      await field(page).fill(number);
      await expect.poll(() => main.innerText(), { message: number }).toContain(model);
      expect(await main.innerText(), number).toContain(`Made by ${maker}`);
    }
    expect(errors).toEqual([]);
    await close();
  });

  it("says so when it is the number of the imitated AirPods, or none at all", async () => {
    const { page, close } = await openStudio({ tab: "help/which" });
    await field(page).fill("8B40");
    await expect.poll(() => page.getByRole("status").allInnerTexts()).toContainEqual(expect.stringMatching(/your earbuds imitate/));
    await field(page).fill("31.6.505");
    await expect.poll(() => page.getByRole("status").allInnerTexts()).toContainEqual(expect.stringMatching(/end of this number/));
    await field(page).fill("hello there");
    // This page has no list of models to pick from.
    await expect.poll(() => page.getByRole("status").allInnerTexts()).toContainEqual(expect.stringMatching(/doesn’t know[\s\S]*or connect/));
    await close();
  });

  it.each([
    ["152.6.23.41", /There is a fix[\s\S]*Pairing fix for iOS 27/],
    ["152.6.23.50", /There is a fix[\s\S]*Pairing fix for iOS 27/],
    ["152.6.23.45", /First the maker’s update[\s\S]*Version 152\.6\.23\.50/],
    ["152.6.230.2", /The maker has an update[\s\S]*Version 152\.6\.230\.5/],
    ["03E_HR_V53_1_1_100503_20250901_L", /It depends on the board[\s\S]*each fits only one version/],
  ])("lists updates for %s that agree with the iPhone answer", async (number, said) => {
    const { page, close } = await openStudio({ tab: "help/which", query: `for=${number}` });
    await expect.poll(() => page.locator("main").innerText()).toMatch(said);
    expect(await page.locator("main").innerText()).not.toMatch(/None from the community/);
    await close();
  });

  it("names the updates like Firmware does, and opens the list for that model", async () => {
    const { page, close } = await openStudio({ ...PHONE, tab: "help/which" });
    await field(page).fill("31.6.505.190");
    const updates = page.getByRole("button", { name: /^Updates for them/ });
    await updates.waitFor();
    const names = await page
      .locator("main li > span:first-child")
      .filter({ hasText: /505/ })
      .evaluateAll((all) => all.map((el) => el.firstChild!.textContent!));
    expect(names.length).toBeGreaterThan(1);
    await updates.tap();
    await expect.poll(() => place(page)).toBe("firmware/m-pro2-v52-tb");
    for (const name of names) await page.locator("main").getByText(name, { exact: true }).first().waitFor();
    await close();
  });

  it("offers to connect, with and without a number, and comes back here", async () => {
    const { page, close } = await openStudio({ ...PHONE, tab: "help/which" });
    await page.getByRole("button", { name: "Connect and find out" }).waitFor();
    await field(page).fill("152.6.23.41");
    await page.getByRole("button", { name: "Connect to check yours" }).tap();
    await startPage(page).waitFor();
    expect(await page.getByTestId("goal-note").innerText()).toMatch(/takes you to the right place/);
    await close();
  });

  it("says what works with a connected pair, also when it doesn't know the model", async () => {
    const { page, close } = await openStudio({ demo: "bluetrum", tab: "help/which" });
    await expect.poll(() => page.locator("main").innerText()).toMatch(/AirPods Pro 3 \(Bluetrum\)[\s\S]*With Studio you can/);
    expect(await page.locator("main").innerText()).not.toMatch(/doesn’t know yet|EQv1/);
    await close();
  });

  it("takes the number along to the iPhone answer and back", async () => {
    const { page, close } = await openStudio({ tab: "help/which" });
    await field(page).fill("152.6.23.41");
    await page.getByRole("button", { name: /Pairing with iOS/ }).click();
    await expect.poll(() => answer(page).getAttribute("data-verdict")).toBe("fix");
    await page.goBack();
    await expect.poll(() => place(page)).toBe("help/which");
    expect(await field(page).inputValue()).toBe("152.6.23.41");
    await page.getByRole("tab").filter({ hasText: "Home" }).first().click();
    await expect.poll(() => page.url()).not.toContain("for=");
    await close();
  });
});

describe("questions", () => {
  it("has twelve, and a link opens one of them", async () => {
    const { page, close } = await openStudio({ ...PHONE, tab: "help/app" });
    const entries = page.locator("main details");
    await expect.poll(() => entries.count()).toBe(12);
    const linked = page.locator("#q-app");
    expect(await linked.evaluate((el) => (el as HTMLDetailsElement).open)).toBe(true);
    expect(await entries.evaluateAll((all) => all.filter((el) => (el as HTMLDetailsElement).open).length)).toBe(1);
    await expect.poll(() => linked.evaluate((el) => el.getBoundingClientRect().top < window.innerHeight)).toBe(true);
    await close();
  });

  it("shows the whole answer to the lowest question on the screen", async () => {
    const { page, close } = await openStudio({ ...PHONE, tab: "help/problems" });
    await page.locator("main details").first().waitFor();
    const bar = (await page.locator(".mobile-tabbar").boundingBox())!.y;
    const lowest = page.locator(
      `#${await page.locator("main details").evaluateAll(
        (all, y) => all.filter((el) => el.getBoundingClientRect().top < y - 20).at(-1)!.id,
        bar,
      )}`,
    );
    await lowest.locator("summary").tap();
    await expect.poll(async () => {
      const { y, height } = (await lowest.boundingBox())!;
      return height > 100 && y + height <= bar;
    }).toBe(true);
    await close();
  });

  it("works with the keyboard alone", async () => {
    const { page, close } = await openStudio({ tab: "help" });
    await page.locator("#q-app summary").focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await expect.poll(() => place(page)).toBe("help/which");
    await close();
  });
});

describe("an answer that leads to a setting", () => {
  const CASE = { summary: "#q-case-sounds summary", button: "Open Controls", place: "controls/wear" };

  it("waits on the start page until earbuds are connected", async () => {
    const { page, errors, close } = await openStudio({ ...PHONE, tab: "help" });
    await page.locator(CASE.summary).tap();
    await page.getByRole("button", { name: CASE.button }).tap();
    await expect.poll(() => place(page)).toBe("");
    expect(await page.getByTestId("goal-note").innerText()).toMatch(/takes you to the right place/);
    // Going elsewhere means the owner changed their mind.
    await page.getByRole("button", { name: "Browse firmware" }).tap();
    await page.getByRole("navigation").getByRole("button", { name: "Home" }).tap();
    await expect.poll(() => page.getByTestId("goal-note").count()).toBe(0);
    expect(errors).toEqual([]);
    await close();
  });

  it("opens it right away with earbuds connected", async () => {
    const { page, close } = await openStudio({ demo: "tb", tab: "help" });
    await page.locator(CASE.summary).click();
    await page.getByRole("button", { name: CASE.button }).click();
    await expect.poll(() => place(page)).toBe(CASE.place);
    await close();
  });

  it("opens the help for finding earbuds, without a goal left over", async () => {
    const { page, close } = await openStudio({ ...PHONE, query: "goal=broken" });
    await page.getByText("Studio can’t find my earbuds or connect to them").tap();
    await page.getByRole("button", { name: "Show the next steps" }).tap();
    const help = page.locator("#connect-help");
    await expect.poll(() => help.evaluate((el) => (el as HTMLDetailsElement).open)).toBe(true);
    await expect.poll(() => help.evaluate((el) => {
      const { top } = el.getBoundingClientRect();
      return top > 0 && top < innerHeight / 2;
    })).toBe(true);
    expect(await page.getByTestId("goal-note").count()).toBe(0);
    // The address is a link to it.
    const link = page.url();
    await page.goto("about:blank");
    await page.goto(link);
    await expect.poll(() => help.evaluate((el) => (el as HTMLDetailsElement).open)).toBe(true);
    await close();
  });

  it("brings people in Safari to the way in that they have", async () => {
    const { page, close } = await openStudio({ ...PHONE, query: "section=connect", ...withBluetooth({ device: "iphoneSafari" }) });
    await expect.poll(() => page.evaluate(() => document.activeElement !== document.body)).toBe(true);
    await close();
  });

  it("plays the test sounds without earbuds, in any browser", async () => {
    const { page, errors, close } = await openStudio({ ...PHONE, tab: "eq", ...withBluetooth({ device: "firefox" }) });
    await page.getByRole("button", { name: /^Test sounds/ }).tap();
    await expect.poll(() => place(page)).toBe("help/sounds");
    const left = page.getByRole("button", { name: "Left", exact: true });
    await expect.poll(() => left.evaluate((el) => {
      const { top, bottom } = el.getBoundingClientRect();
      return top > 0 && bottom < innerHeight;
    })).toBe(true);
    await left.tap();
    await expect.poll(() => left.getAttribute("aria-pressed")).toBe("true");
    expect(errors).toEqual([]);
    await close();
  });

  it("starts the guided check from Something is wrong", async () => {
    const { page, close } = await openStudio({ demo: "tb", tab: "help/problems" });
    await page.getByRole("button", { name: "Start the check" }).first().click();
    await expect.poll(() => place(page)).toBe("identity/check");
    await close();
  });
});

describe("layout", () => {
  it("keeps every card on the smallest iPhone, with the button to send the page on", async () => {
    const { page, close } = await openStudio({ width: 320, height: 568, touch: true, ...withBluetooth({ device: "iphoneSafari" }) });
    for (const link of ["tab=help&section=iphone", "tab=help&section=iphone&for=max-v3-tb", "goal=update"]) {
      await page.goto(new URL(`?${link}`, page.url()).href, { waitUntil: "load" });
      await page.getByRole("button", { name: "Send this page to my computer" }).waitFor();
      const over = () => page.evaluate(() =>
        [...document.querySelectorAll("main .card, main .btn")]
          .filter((el) => el.checkVisibility() && el.getBoundingClientRect().right > innerWidth - 12)
          .map((el) => el.textContent!.slice(0, 40)));
      await expect.poll(over, { message: link }).toEqual([]);
    }
    await close();
  });

  const PAGES = [
    "",
    "goal=sound",
    "section=connect",
    "tab=help",
    "tab=help&section=problems",
    "tab=help&section=which",
    "tab=help&section=which&for=A5G_BY_G23_M05_ST_007",
    "tab=help&section=iphone&for=152.6.23.41",
    "tab=help&section=iphone&for=max-v3-tb",
    "tab=help&section=iphone&for=pro2-v53-hr",
  ];
  it.each([
    [320, "en-US", "ltr"],
    [390, "en-US", "ltr"],
    [1440, "en-US", "ltr"],
    [320, "zh-CN", "ltr"],
    [390, "en-US", "rtl"],
  ])("cuts off nothing at %i (%s, %s)", async (width, locale, dir) => {
    const { page, errors, close } = await openStudio({ width, height: 844, touch: width < 700, locale });
    for (const link of PAGES) {
      await page.goto(new URL(`?${link}`, page.url()).href, { waitUntil: "load" });
      await page.evaluate((d) => void (document.documentElement.dir = d), dir);
      await page.locator("main h1, main h2").first().waitFor();
      await page.evaluate(() => document.querySelectorAll("main details").forEach((d) => d.setAttribute("open", "")));
      // Pages slide in, so the first look can be too early.
      await expect.poll(() => cutOff(page), { message: `${link} at ${width}` }).toEqual([]);
    }
    expect(errors).toEqual([]);
    await close();
  }, 120_000);
});
