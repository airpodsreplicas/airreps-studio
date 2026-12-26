import { existsSync } from "node:fs";
import { preview, type PreviewServer } from "vite";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";

/**
 * Browser tests for what unit tests can't see: touch, focus, layout, the Back button.
 * They run against the built app (`npm run build` first) and its demo earbuds, with every
 * request to another host blocked. `CHROMIUM_PATH` picks a browser; `E2E_BASE` an app that
 * is already being served.
 */
export type Demo = "tb" | "505" | "huilian" | "hr" | "bluetrum" | "huilian-presets-only" | "705.59-ultra" | "705.59-t8";

export interface OpenOptions {
  demo?: Demo;
  /** `controls`, or `controls/touch` for a page inside a section. */
  tab?: string;
  width?: number;
  height?: number;
  /** A phone: touch events instead of a mouse. */
  touch?: boolean;
  /** Browser language. */
  locale?: string;
  /** Extra query, e.g. `goal=popup`. */
  query?: string;
  /** Saved settings before the app starts. */
  storage?: Record<string, string>;
  /** Another browser or device, by its user agent. */
  userAgent?: string;
  /** Runs in the page before the app starts, e.g. to stand in for Bluetooth. */
  init?: (context: BrowserContext) => Promise<unknown>;
}

export interface Studio {
  page: Page;
  /** Console errors and uncaught exceptions so far. */
  errors: string[];
  close(): Promise<void>;
}

let browser: Browser | null = null;
let server: PreviewServer | null = null;
let base = process.env.E2E_BASE ?? "";

export async function startBrowser(): Promise<void> {
  if (!base) {
    server = await preview({ preview: { port: 0, host: "127.0.0.1" }, logLevel: "error" });
    base = server.resolvedUrls!.local[0].replace(/\/$/, "");
  }
  browser = await launchBrowser();
}

export function launchBrowser(args: string[] = []): Promise<Browser> {
  const path = process.env.CHROMIUM_PATH ?? ["/usr/bin/chromium", "/usr/bin/google-chrome"].find(existsSync);
  return chromium.launch({ executablePath: path, args: ["--no-sandbox", ...args] });
}

export async function stopBrowser(): Promise<void> {
  await browser?.close();
  browser = null;
  await new Promise<void>((done) => (server ? server.httpServer.close(() => done()) : done()));
  server = null;
}

export async function openStudio(opts: OpenOptions = {}): Promise<Studio> {
  const { width = 1280, height = 850, touch = false, locale = "en-US" } = opts;
  const context: BrowserContext = await browser!.newContext({
    viewport: { width, height },
    hasTouch: touch,
    isMobile: touch,
    locale,
    userAgent: opts.userAgent,
    // The offline copy has its own tests (platform.e2e.ts). Here its worker would hide requests
    // from the routes below as soon as a page is loaded again.
    serviceWorkers: "block",
  });
  await context.route(
    (url) => !url.href.startsWith(base) && !url.protocol.startsWith("blob") && !url.protocol.startsWith("data"),
    (route) => route.abort(),
  );
  if (opts.storage) {
    await context.addInitScript((entries) => {
      for (const [k, v] of entries) if (localStorage.getItem(k) === null) localStorage.setItem(k, v);
    }, Object.entries(opts.storage));
  }
  await opts.init?.(context);
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => {
    // Blocked requests to other hosts are ours, not the app's.
    if (m.type() === "error" && !/net::ERR_FAILED|Failed to load resource/.test(m.text())) errors.push(m.text());
  });
  const [tab, section] = (opts.tab ?? "").split("/");
  const query = [
    opts.demo && `demo=${opts.demo}`,
    tab && `tab=${tab}`,
    section && `section=${section}`,
    opts.query,
  ].filter(Boolean);
  await page.goto(`${base}/${query.length ? `?${query.join("&")}` : ""}`, { waitUntil: "load" });
  if (opts.demo) await connected(page).waitFor({ timeout: 20_000 });
  return { page, errors, close: () => context.close() };
}

/** The "Demo" mark, there in every language as long as the demo earbuds are connected. */
export const connected = (page: Page) => page.locator("[data-demo]").filter({ visible: true }).first();

/** A one-finger swipe with real touch events, from a point in page coordinates. */
export async function swipe(page: Page, from: { x: number; y: number }, dx: number, dy: number, steps = 12): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", x: number, y: number) =>
    cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
  await send("touchStart", from.x, from.y);
  for (let i = 1; i <= steps; i++) {
    await send("touchMove", from.x + (dx * i) / steps, from.y + (dy * i) / steps);
    await page.waitForTimeout(12);
  }
  await send("touchEnd", from.x + dx, from.y + dy);
  await cdp.detach();
}
