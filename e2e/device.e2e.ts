import type { Locator, Page } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EN, type MessageKey } from "../src/i18n/en";
import { fill } from "../src/i18n/format";
import { connected, openStudio, startBrowser, stopBrowser, swipe, type Demo } from "./harness";

// The browser is slow on a busy machine; a condition that never comes still fails.
const until = { timeout: 15_000 };

beforeAll(startBrowser);
afterAll(stopBrowser);

const PAGES = ["name", "serial", "iphone", "check", "backup", "battery", "card", "supports", "details"] as const;
type DevicePage = (typeof PAGES)[number];
const COMMON: DevicePage[] = ["name", "serial", "check", "battery", "card", "supports", "details"];
const HAS: Record<"tb" | "huilian" | "hr" | "bluetrum", readonly DevicePage[]> = {
  tb: PAGES,
  huilian: COMMON,
  hr: COMMON,
  bluetrum: ["check", "card", "supports", "details"],
};
const titleOf = (page: DevicePage) => EN[`device.${page}.title` as MessageKey];

/** Setting numbers and protocol names belong behind "Show technical names". */
const TECHNICAL = /0x[0-9A-F]{2,}|NVKEY|AT\+|RACE|[Ss]ettings? \d/;

const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name, exact: true });
const row = (page: Page, title: string) => page.getByRole("navigation", { name: EN["device.listAria"] }).getByText(title, { exact: true });
const button = (page: Page, key: MessageKey, params?: Record<string, string | number>) =>
  page.getByRole("button", { name: fill(EN[key], params), exact: true });

describe.each([390, 1440])("every page of Device at %i px", (width) => {
  const phone = width < 700;

  it.each(Object.keys(HAS) as Array<keyof typeof HAS>)("%s", async (demo) => {
    const { page, errors, close } = await openStudio({
      demo, tab: "identity", width, height: phone ? 844 : 900, touch: phone,
    });
    await row(page, titleOf("details")).waitFor();
    for (const missing of PAGES.filter((p) => !HAS[demo].includes(p))) {
      expect(await row(page, titleOf(missing)).count(), missing).toBe(0);
    }
    for (const id of HAS[demo]) {
      await row(page, titleOf(id)).click();
      await heading(page, titleOf(id)).waitFor();
      expect(page.url()).toContain(`section=${id}`);
      const size = await page.evaluate(() => {
        const { scrollWidth, scrollHeight } = document.documentElement;
        return { scrollWidth, scrollHeight };
      });
      expect(size.scrollWidth, `${id} is wider than the screen`).toBeLessThanOrEqual(width);
      if (id !== "details") expect(await page.locator("main").innerText(), id).not.toMatch(TECHNICAL);
      if (phone) {
        expect(size.scrollHeight, `${id} is too long for a phone`).toBeLessThanOrEqual(1700);
        await button(page, "common.back").click();
      }
      // The list is back on a phone, and never went away on a computer.
      await row(page, titleOf(id)).waitFor();
    }
    expect(errors).toEqual([]);
    await close();
  }, 120_000);
});

describe("Check my earbuds", () => {
  const start = async (page: Page, problem: MessageKey) => {
    await page.getByText(EN[problem], { exact: true }).click();
    await page.getByRole("group", { name: EN["check.answers"] }).waitFor();
  };
  /** Taps like a person who reads first. Right after the screen changed it would be a double tap. */
  const press = async (target: Locator) => {
    await target.waitFor();
    await target.page().waitForTimeout(550);
    await target.click();
  };
  /** Does what the question asks for, then answers it. */
  const answer = async (page: Page, question: MessageKey, reply: MessageKey) => {
    await page.getByRole("heading", { name: EN[question], exact: true }).waitFor();
    const choice = page.getByRole("group", { name: EN["check.answers"] }).getByRole("button", { name: EN[reply], exact: true });
    if (await choice.isDisabled()) {
      const play = button(page, "check.playSound");
      if (await play.count()) await press(play);
      else for (const mode of ["check.noiseOff", "check.noiseOn"] as const) {
        const side = button(page, mode);
        await press(side);
        await expect.poll(() => side.getAttribute("aria-pressed"), until).toBe("true");
      }
    }
    await press(choice);
  };
  const verdict = (page: Page, key: MessageKey, params?: Record<string, string>) =>
    page.getByRole("heading", { name: fill(EN[key], params), exact: true }).waitFor();
  const phone = { tab: "identity/check", width: 390, height: 844, touch: true } as const;

  it("ends at a setting, changes it with one button and puts it back", async () => {
    const { page, errors, close } = await openStudio({ demo: "tb", ...phone });
    await start(page, "check.p.drops");
    await answer(page, "check.q.drops", "check.a.dropPauses");
    await verdict(page, "check.f.inEar");
    expect(await page.getByText(EN["check.kind.setting"], { exact: true }).count()).toBe(1);
    await press(button(page, "check.fix"));
    await verdict(page, "check.fixedTitle");
    // What was tested tells both values, not only the one from before.
    const wasNow = fill(EN["check.v.changed"], { was: EN["check.v.on"], now: EN["check.v.off"] });
    await page.getByText(wasNow, { exact: true }).waitFor();
    await press(button(page, "common.undo"));
    await verdict(page, "check.f.inEar");
    // A setting is nothing to bother a seller with.
    expect(await page.getByText(EN["check.card.title"], { exact: true }).count()).toBe(0);
    expect(errors).toEqual([]);
    await close();
  });

  it("ends at an update when nothing else explains it, and opens Firmware", async () => {
    const { page, close } = await openStudio({ ...phone, query: "demo=865.10-patched" });
    await connected(page).waitFor();
    await start(page, "check.p.noise");
    await answer(page, "check.q.noise", "check.a.none");
    await answer(page, "check.q.output", "check.a.outputYes");
    await answer(page, "check.q.seal", "check.a.sealSame");
    await verdict(page, "check.f.firmwareOld");
    await press(button(page, "common.openFirmware"));
    await expect.poll(() => page.url(), until).toContain("tab=firmware");
    // The verdict is still there after a look at Firmware.
    await page.goBack();
    await verdict(page, "check.f.firmwareOld");
    await close();
  });

  it("ends at a fault with a card for the seller that keeps the pair private", async () => {
    const { page, errors, close } = await openStudio({ demo: "hr", ...phone });
    const drawn = await recordDrawing(page);
    await start(page, "check.p.quiet");
    await answer(page, "check.q.output", "check.a.outputYes");
    await answer(page, "check.q.channels", "check.a.leftThenRight");
    await answer(page, "check.q.balance", "check.a.louderLeft");
    await answer(page, "check.q.swap", "check.a.louderRightEar");
    await answer(page, "check.q.phoneBalance", "check.a.sliderMiddle");
    await answer(page, "check.q.clean", "check.a.same");
    await verdict(page, "check.f.quiet", { earbud: EN["common.rightEarbud"] });
    const picture = page.locator("img[src^='blob:']");
    await picture.waitFor();
    const text = await drawn();
    expect(text).toContain(EN["check.card.heading"]);
    expect(text).not.toMatch(PRIVATE);
    // Adding the number is a choice, and it is a different picture.
    const before = await picture.getAttribute("src");
    await page.getByRole("switch", { name: EN["qc.serialTitle"] }).click();
    await expect.poll(() => picture.getAttribute("src"), until).not.toBe(before);
    expect(await drawn()).toContain("TH54W71MW1");
    expect(errors).toEqual([]);
    await close();
  });

  it("offers to put a change back that did not help", async () => {
    const { page, close } = await openStudio({ demo: "tb", ...phone });
    await start(page, "check.p.drops");
    await answer(page, "check.q.drops", "check.a.dropQuieter");
    await verdict(page, "check.f.talking");
    await press(button(page, "check.fix"));
    await press(button(page, "check.solvedNo"));
    await verdict(page, "check.f.dropsOther");
    const changed = page.locator("section").filter({ has: page.getByRole("heading", { name: EN["check.changedHere"] }) });
    await changed.getByText(EN["check.t.talking"], { exact: true }).waitFor();
    // A new check does not forget it.
    await press(button(page, "common.checkAgain"));
    await answer(page, "check.q.drops", "check.a.dropQuieter");
    await verdict(page, "check.f.dropsOther");
    await press(changed.getByRole("button", { name: EN["common.undo"] }));
    await expect.poll(() => changed.count(), until).toBe(0);
    // The setting itself is back, not only the list.
    await press(button(page, "common.checkAgain"));
    await answer(page, "check.q.drops", "check.a.dropQuieter");
    await verdict(page, "check.f.talking");
    await close();
  });

  it("starts each question and the verdict at the top, and lets the last answer be changed", async () => {
    const { page, close } = await openStudio({ demo: "tb", ...phone, height: 560 });
    await start(page, "check.p.drops");
    const inView = async (key: MessageKey) => {
      const title = page.getByRole("heading", { name: EN[key], exact: true });
      await expect.poll(() => title.evaluate((e) => e === document.activeElement), until).toBe(true);
      const { y } = (await title.boundingBox())!;
      expect(y, key).toBeGreaterThan(56);
      expect(y, key).toBeLessThan(400);
    };
    await answer(page, "check.q.drops", "check.a.dropBoth");
    await inView("check.q.otherPhone");
    await answer(page, "check.q.otherPhone", "check.a.otherPhoneNo");
    await inView("check.f.phone");
    await press(button(page, "check.previous"));
    await answer(page, "check.q.otherPhone", "check.a.otherPhoneUnknown");
    await inView("check.f.dropsUnknown");
    await close();
  });

  /** Two taps in the same place, the second one as soon as the first one changed the screen. */
  const doubleTap = async (page: Page, target: Locator, next: MessageKey) => {
    await target.waitFor();
    await page.waitForTimeout(550);
    const { x, y, width, height } = (await target.boundingBox())!;
    const at = [x + width / 2, y + height / 2] as const;
    await page.touchscreen.tap(...at);
    await verdict(page, next);
    await page.touchscreen.tap(...at);
  };

  it("takes a double tap on an answer for one answer", async () => {
    const { page, close } = await openStudio({ demo: "tb", ...phone });
    await start(page, "check.p.drops");
    const both = page.getByRole("button", { name: EN["check.a.dropBoth"], exact: true });
    await doubleTap(page, both, "check.q.otherPhone");
    await page.waitForTimeout(700);
    await verdict(page, "check.q.otherPhone");
    await page.getByText(fill(EN["check.question"], { n: 2 }), { exact: true }).waitFor();
    // Nothing is locked: the next answer counts.
    await answer(page, "check.q.otherPhone", "check.a.otherPhoneNo");
    await verdict(page, "check.f.phone");
    await close();
  });

  it("does not undo a fix with the second tap of a double tap", async () => {
    const { page, close } = await openStudio({ demo: "tb", ...phone });
    await start(page, "check.p.drops");
    await answer(page, "check.q.drops", "check.a.dropPauses");
    await verdict(page, "check.f.inEar");
    await doubleTap(page, button(page, "check.fix"), "check.fixedTitle");
    await page.waitForTimeout(700);
    await verdict(page, "check.fixedTitle");
    expect(await page.getByText(EN["check.solvedBody"], { exact: true }).count()).toBe(0);
    await button(page, "common.undo").waitFor();
    await close();
  });

  it("puts the owner's noise mode back when the question is left while it switches", async () => {
    const { page, close } = await openStudio({ demo: "huilian", ...phone });
    await start(page, "check.p.noise");
    await press(button(page, "check.noiseOff"));
    await button(page, "check.end").click();
    await page.waitForTimeout(1500);
    // Left off, the next check would say so before its first question.
    await start(page, "check.p.noise");
    await verdict(page, "check.q.noise");
    await close();
  });
});

describe("Backup", () => {
  it("shows the result above the tab bar, and Name knows the name that came back", async () => {
    const { page, errors, close } = await openStudio({
      demo: "tb", tab: "identity/backup", width: 390, height: 844, touch: true,
    });
    const [download] = await Promise.all([page.waitForEvent("download"), button(page, "backup.exportBtn").click()]);
    const chunks: Buffer[] = [];
    for await (const chunk of await download.createReadStream()) chunks.push(chunk as Buffer);
    const saved = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { device: { bluetoothName: string } };
    const load = async (name: string) => {
      const file = { ...saved, device: { ...saved.device, bluetoothName: name } };
      await page.locator("input[type=file]").setInputFiles({
        name: "backup.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(file)),
      });
      await button(page, "backup.restoreBtn").click();
    };
    const shown = async (key: MessageKey) => {
      const note = page.getByText(EN[key], { exact: true });
      await note.waitFor({ timeout: 60_000 });
      const bar = (await page.getByRole("navigation", { name: EN["tabs.mobileNavAria"] }).boundingBox())!;
      await expect.poll(async () => {
        const { y, height } = (await note.boundingBox())!;
        return y > 56 && y + height <= bar.y;
      }, until).toBe(true);
    };
    await load(saved.device.bluetoothName);
    // Which firmware they had is asked for when something went wrong, by its short name.
    const firmware = page.getByText(new RegExp(`^${fill(EN["backup.loadedFirmware"], { version: "" })}`));
    expect(await firmware.innerText()).not.toMatch(/V310|_/);
    await shown("backup.nothingToDo");
    await load("Kitchen");
    await shown("backup.done");
    await button(page, "common.back").click();
    await row(page, titleOf("name")).click();
    const field = page.getByRole("textbox", { name: EN["identity.newName"], exact: true });
    await expect.poll(() => field.inputValue(), until).toBe("Kitchen");
    // The name from before is another one again, so it can be saved.
    await field.fill(saved.device.bluetoothName);
    expect(await button(page, "identity.rename").isEnabled()).toBe(true);
    expect(errors).toEqual([]);
    await close();
  }, 120_000);
});

/** Serial numbers, address and name of the demo pairs. */
const PRIVATE = /D499MQFGQ1|TH54W71MW1|H6NDJ2HGJQH|H2S377V7HL|([0-9A-F]{2}[:-]){5}[0-9A-F]{2}/i;

/** Every text put on a canvas from now on. Pixels would not tell. */
async function recordDrawing(page: Page): Promise<() => Promise<string>> {
  await page.evaluate(() => {
    const w = window as unknown as { drawn: string[] };
    w.drawn = [];
    const { fillText } = CanvasRenderingContext2D.prototype;
    CanvasRenderingContext2D.prototype.fillText = function (text, ...rest) {
      w.drawn.push(text);
      return fillText.call(this, text, ...rest);
    };
  });
  return () => page.evaluate(() => (window as unknown as { drawn: string[] }).drawn.join("\n"));
}

describe("Quality card", () => {
  it.each(["tb", "huilian", "hr", "bluetrum"] as Demo[])("draws no serial number or address (%s)", async (demo) => {
    const { page, close } = await openStudio({ demo, tab: "identity" });
    const drawn = await recordDrawing(page);
    await row(page, titleOf("card")).click();
    const picture = page.locator("img[src^='blob:']");
    await picture.waitFor();
    const text = await drawn();
    expect(text).toContain(EN["qc.badgeDemo"]);
    expect(text).not.toMatch(PRIVATE);
    expect(await picture.getAttribute("alt")).not.toMatch(PRIVATE);
    await close();
  });
});

describe("Technical details", () => {
  it("shows names and numbers of the firmware only with the switch on", async () => {
    const { page, close } = await openStudio({ demo: "tb", tab: "identity/details" });
    const main = page.locator("main");
    await heading(page, titleOf("details")).waitFor();
    expect(await main.innerText()).not.toMatch(TECHNICAL);
    await page.getByRole("switch", { name: EN["device.details.techTitle"] }).click();
    await expect.poll(() => main.innerText(), until).toMatch(TECHNICAL);
    await close();
  });

  it("cuts off no long version name on the smallest phone", async () => {
    // The card hides what sticks out, so the page itself never gets wider.
    const { page, close } = await openStudio({ demo: "hr", tab: "identity/details", width: 320, height: 700, touch: true });
    await page.getByRole("switch", { name: EN["device.details.techTitle"] }).click();
    await page.getByText(EN["device.details.handshake"], { exact: true }).waitFor();
    const widest = await page.locator("main dl *").evaluateAll((all) => Math.max(...all.map((e) => e.getBoundingClientRect().right)));
    expect(widest).toBeLessThanOrEqual(320);
    await close();
  });
});

describe("Serial numbers of HR earbuds", () => {
  it("keeps what was typed into the other fields when one is saved with Enter", async () => {
    const { page, close } = await openStudio({ demo: "hr", tab: "identity/serial" });
    const field = (key: MessageKey) => page.getByRole("textbox", { name: EN[key], exact: true });
    await field("common.case").fill("CASE000001");
    await field("common.leftEarbud").fill("LEFT000001");
    await field("common.rightEarbud").fill("RIGHT00001");
    await field("common.leftEarbud").press("Enter");
    // Case and right are not written yet, and not lost either.
    await expect.poll(async () => [
      await field("common.case").inputValue(),
      await field("common.leftEarbud").inputValue(),
      await field("common.rightEarbud").inputValue(),
    ], until).toEqual(["CASE000001", "LEFT000001", "RIGHT00001"]);
    await close();
  });
});

describe("A tablet that is turned", () => {
  it("keeps what was typed on the page", async () => {
    const { page, close } = await openStudio({ demo: "tb", tab: "identity/name", width: 1180, height: 820, touch: true });
    const field = page.getByRole("textbox", { name: EN["identity.newName"], exact: true });
    await field.fill("Kitchen");
    await page.setViewportSize({ width: 820, height: 1180 });
    await button(page, "common.back").waitFor();
    expect(await field.inputValue()).toBe("Kitchen");
    await page.setViewportSize({ width: 1180, height: 820 });
    await row(page, titleOf("name")).waitFor();
    expect(await field.inputValue()).toBe("Kitchen");
    await close();
  });
});

describe("Serial number of TigerBuilder earbuds", () => {
  it("still shows the old number after a new one was saved", async () => {
    const { page, close } = await openStudio({ demo: "tb", tab: "identity/serial" });
    const field = page.getByRole("textbox", { name: EN["identity.newSerial"], exact: true });
    const old = await field.inputValue();
    await field.fill("TEST 000001");
    await page.getByText(EN["identity.serialSpace"], { exact: true }).waitFor();
    for (const next of ["TEST000001", "TEST000002"]) {
      await field.fill(next);
      await button(page, "device.serial.save").click();
      await page.getByText(fill(EN["identity.serialSynced"], { serial: next }), { exact: true }).waitFor();
      await page.getByText(fill(EN["identity.oldSerial"], { serial: old }), { exact: true }).waitFor();
    }
    await close();
  });
});

describe("Battery history", () => {
  /** What is stored for the pair, as `[time, left, …]` rows. */
  const stored = (page: Page) =>
    page.evaluate(() => {
      const key = Object.keys(localStorage).find((k) => k.startsWith("airreps.batteryHistory.v1:"));
      return key ? (JSON.parse(localStorage.getItem(key)!) as number[][]) : [];
    });

  it.each(["huilian", "hr"] as const)("counts no page that is opened as a reading (%s)", async (demo) => {
    const { page, close } = await openStudio({ demo, tab: "identity/battery" });
    await expect.poll(() => stored(page).then((all) => all.length), until).toBe(1);
    const before = await stored(page);
    // Long ago enough that the same level would be stored once more.
    await page.clock.install({ time: Date.now() + 20 * 60_000 });
    for (const id of ["card", "battery"] as const) {
      await row(page, titleOf(id)).click();
      await heading(page, titleOf(id)).waitFor();
    }
    expect(await stored(page)).toEqual(before);
    await close();
  });

  it("shows the levels and a sentence until there is enough to draw, and then a chart that is filled", async () => {
    const { page, close } = await openStudio({ demo: "tb", tab: "identity/battery" });
    const chart = page.getByRole("img", { name: EN["battHist.chartAria"] });
    const few = page.getByText(EN["battHist.few"], { exact: true });
    const range = (key: "battHist.range24h" | "battHist.range7d") => page.getByRole("radio", { name: EN[key] });
    const comeBackWith = async (...hoursAgo: number[]) => {
      await page.evaluate((all) => {
        const key = Object.keys(localStorage).find((k) => k.startsWith("airreps.batteryHistory.v1:"))!;
        localStorage.setItem(key, JSON.stringify(all.map((h) => [Date.now() - h * 3_600_000, 60 + h, 60 + h, 80, 0])));
      }, hoursAgo);
      await page.reload();
    };
    await few.waitFor();
    await expect.poll(() => page.locator("main").innerText()).toMatch(/Left\s*88%/);
    // The levels are the same as before, so only the time says that the button did something.
    await button(page, "device.battery.refresh").click();
    await page.getByText(new RegExp(EN["battHist.readAt"].replace("{time}", "\\d"))).waitFor();

    // Two stretches far apart are dots in an empty frame.
    await comeBackWith(50, 49);
    await few.waitFor();
    expect(await chart.count()).toBe(0);

    await comeBackWith(30, 29, 28, 27);
    await chart.waitFor();
    expect(await few.count()).toBe(0);
    // They are all from yesterday.
    expect(await range("battHist.range7d").getAttribute("aria-checked")).toBe("true");
    await range("battHist.range24h").click();
    await page.getByText(EN["battHist.fewHere"], { exact: true }).waitFor();
    expect(await chart.count()).toBe(0);

    await comeBackWith(3, 2, 1);
    await chart.waitFor();
    // A week would show the same.
    expect(await range("battHist.range7d").count()).toBe(0);
    const line = (await chart.locator("path").first().boundingBox())!;
    const frame = (await chart.boundingBox())!;
    expect(line.width).toBeGreaterThan(0.95 * frame.width);
    await close();
  });

  it("asks before it deletes the readings", async () => {
    const { page, close } = await openStudio({ demo: "tb", tab: "identity/battery" });
    await button(page, "battHist.clear").click();
    await button(page, "battHist.clearNo").click();
    expect((await stored(page)).length).toBe(1);
    await button(page, "battHist.clear").click();
    await page.waitForTimeout(550);
    await button(page, "battHist.clear").click();
    await expect.poll(() => stored(page), until).toEqual([]);
    await close();
  });

  it("starts the battery check with one tap", async () => {
    const { page, close } = await openStudio({ demo: "tb", tab: "identity/battery" });
    await page.getByText(EN["device.battery.checkTitle"], { exact: true }).click();
    await page.getByRole("heading", { name: EN["check.q.charge"], exact: true }).waitFor();
    await close();
  });

  it("lets a phone scroll across the chart", async () => {
    const { page, close } = await openStudio({ demo: "tb", tab: "identity/battery", width: 390, height: 600, touch: true });
    const chart = page.locator("svg[role=img]").first();
    // Two hours of readings under the key this pair already uses.
    await page.waitForFunction(() => Object.keys(localStorage).some((k) => k.startsWith("airreps.batteryHistory.v1:")));
    await page.evaluate(() => {
      const key = Object.keys(localStorage).find((k) => k.startsWith("airreps.batteryHistory.v1:"))!;
      const now = Date.now();
      const points = Array.from({ length: 13 }, (_, i) => [now - (12 - i) * 600_000, 95 - i, 95 - 2 * i, 90, 0]);
      localStorage.setItem(key, JSON.stringify(points));
    });
    await page.reload();
    await connected(page).waitFor();
    await chart.waitFor();
    const box = (await chart.boundingBox())!;
    await swipe(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 }, 0, -160);
    await expect.poll(() => page.evaluate(() => window.scrollY), until).toBeGreaterThan(60);
    await close();
  });
});

describe("Lab", () => {
  it("belongs to Device in the menu", async () => {
    const { page, close } = await openStudio({ demo: "tb", tab: "lab" });
    const tab = page.getByRole("tab", { selected: true });
    await expect.poll(() => tab.allInnerTexts(), until).toEqual([EN["tabs.device"]]);
    await close();
  });

  it("writes only after a second look, and never a value that was read from another key", async () => {
    const { page, close } = await openStudio({ demo: "tb", tab: "lab" });
    const value = page.getByRole("textbox", { name: EN["lab.writeValue"], exact: true });
    const wrote = page.getByText(fill(EN["lab.wroteBytes"], { n: 1, key: "0xF204" }), { exact: true });
    const again = button(page, "lab.clickAgainWrite", { key: "0xF204" });
    await page.getByRole("button", { name: /0xF204/ }).click();
    await expect.poll(() => value.inputValue(), until).not.toBe("");
    await value.fill("01");
    await button(page, "common.write").dblclick();
    await again.waitFor();
    await page.waitForTimeout(800);
    expect(await wrote.count()).toBe(0);
    await again.click();
    await wrote.waitFor();
    await expect.poll(() => value.inputValue(), until).not.toBe("");
    await page.getByRole("textbox", { name: EN["lab.keyLabel"], exact: true }).fill("0xF203");
    expect(await value.inputValue()).toBe("");
    expect(await button(page, "common.write").isDisabled()).toBe(true);
    await close();
  });

  it("asks before it stops a running read, and keeps what was read", async () => {
    const { page, errors, close } = await openStudio({ demo: "tb", tab: "lab" });
    const running = page.locator("[data-dump-running]");
    const dialog = page.getByRole("dialog", { name: EN["lab.leave.title"] });
    await page.getByRole("radio", { name: /8 MB/ }).click();
    await button(page, "lab.dumpBtn", { size: "8 MB" }).click();
    await running.waitFor();

    const controls = page.getByRole("tab").filter({ hasText: EN["tabs.controls"] }).first();
    await controls.click();
    await dialog.waitFor();
    // Over the whole page, not caught inside the card that opened it.
    const backdrop = await dialog.locator("..").boundingBox();
    expect(backdrop).toMatchObject({ x: 0, y: 0, height: page.viewportSize()!.height });
    await button(page, "lab.leave.stay").click();
    await expect.poll(() => dialog.count(), until).toBe(0);
    expect(page.url()).toContain("tab=lab");
    expect(await running.count()).toBe(1);

    await controls.click();
    await button(page, "lab.leave.stop").click();
    await expect.poll(() => page.url(), until).toContain("tab=controls");
    await page.goBack();
    await page.locator("[data-dump-outcome=cancelled] [data-dump-partial]").waitFor();
    expect(errors).toEqual([]);
    await close();
  });

  it("shows one tool at a time on a phone, and a read goes on meanwhile", async () => {
    const { page, errors, close } = await openStudio({ demo: "tb", tab: "lab", width: 360, height: 780, touch: true });
    const tool = (key: MessageKey) => page.getByRole("radio", { name: EN[key], exact: true });
    const running = page.locator("[data-dump-running]");
    await page.getByRole("radio", { name: /8 MB/ }).click();
    await button(page, "lab.dumpBtn", { size: "8 MB" }).click();
    await running.waitFor();
    for (const [key, title] of [
      ["lab.tool.values", "lab.nvkeyTitle"],
      ["lab.tool.packets", "lab.consoleTitle"],
    ] as const) {
      await tool(key).click();
      await page.getByText(EN[title], { exact: true }).waitFor();
      expect(await running.isVisible()).toBe(false);
      expect(await page.evaluate(() => document.documentElement.scrollHeight), title).toBeLessThanOrEqual(1700);
    }
    // Still reading, and still guarded.
    await page.getByRole("navigation", { name: EN["tabs.mobileNavAria"] }).getByText(EN["tabs.controls"], { exact: true }).click();
    await page.getByRole("dialog", { name: EN["lab.leave.title"] }).waitFor();
    await button(page, "lab.leave.stay").click();
    await tool("lab.tool.firmware").click();
    await running.waitFor();
    expect(errors).toEqual([]);
    await close();
  });

  it("keeps the packets on a phone paused while another tool is open", async () => {
    const { page, close } = await openStudio({ demo: "tb", tab: "lab", width: 390, height: 844, touch: true });
    const tool = (key: MessageKey) => page.getByRole("radio", { name: EN[key], exact: true });
    const list = () => page.getByRole("log").innerText();
    await tool("lab.tool.packets").click();
    await page.getByRole("radio", { name: "TX", exact: true }).click();
    await button(page, "lab.pause").click();
    const before = await list();
    await tool("lab.tool.values").click();
    await page.getByRole("button", { name: /0xF204/ }).click();
    await expect.poll(() => page.getByRole("textbox", { name: EN["lab.writeValue"], exact: true }).inputValue(), until).not.toBe("");
    await tool("lab.tool.packets").click();
    await page.getByText(EN["lab.consolePaused"], { exact: true }).waitFor();
    expect(await page.getByRole("radio", { name: "TX", exact: true }).getAttribute("aria-checked")).toBe("true");
    expect(await list()).toBe(before);
    await close();
  });

  it("corrects nods on the one test build that can, and nowhere else", async () => {
    for (const width of [320, 1280]) {
      const phone = width < 700;
      const { page, errors, close } = await openStudio({ demo: "705.59-t8", tab: "lab", width, height: 800, touch: phone, locale: "ru-RU" });
      const status = page.locator("[data-nod-status]");
      const says = (what: string) => expect.poll(() => status.getAttribute("data-nod-status"), until).toBe(what);
      const angle = (side: "left" | "right") => page.locator(`[data-nod=${side}]`);
      await says("allOff");
      await page.locator("[data-nod=right]").getByRole("slider").focus();
      for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
      await says("now");
      expect(await angle("right").locator("output").innerText()).toBe("+15°");
      expect(await angle("right").innerText()).toMatch(/12:30.+6:30/);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

      // Demo earbuds come out of the case with nothing. Studio sends the angle again by itself.
      await page.reload();
      await says("now");
      expect(await angle("right").locator("output").innerText()).toBe("+15°");
      await page.getByRole("button", { name: "Спросить наушники", exact: true }).click();
      await says("works");
      await page.getByRole("button", { name: "Выключить всё", exact: true }).click();
      await says("allOff");
      expect(errors).toEqual([]);
      await close();
    }
    const { page, close } = await openStudio({ demo: "705.59-ultra", tab: "lab" });
    await page.getByText(EN["lab.nvkeyTitle"], { exact: true }).waitFor();
    expect(await page.locator("[data-nod-status]").count()).toBe(0);
    await close();
  });

  it("asks on the Back button of the browser too", async () => {
    const { page, close } = await openStudio({ demo: "tb", tab: "identity" });
    await page.getByRole("navigation", { name: EN["device.listAria"] }).getByText(EN["tabs.lab"], { exact: true }).click();
    await page.getByRole("radio", { name: /8 MB/ }).click();
    await button(page, "lab.dumpBtn", { size: "8 MB" }).click();
    await page.locator("[data-dump-running]").waitFor();
    await page.goBack().catch(() => {});
    await page.getByRole("dialog", { name: EN["lab.leave.title"] }).waitFor();
    expect(page.url()).toContain("tab=lab");
    await button(page, "lab.leave.stop").click();
    await expect.poll(() => page.url(), until).toContain("tab=identity");
    await row(page, titleOf("details")).waitFor();
    await close();
  });
});
