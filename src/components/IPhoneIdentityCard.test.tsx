import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { I18nProvider, MESSAGES, type MessageKey } from "../i18n";
import {
  identityCheckFor,
  identityCheckRunning,
  identityCheckStarted,
  rememberIdentityCheck,
} from "../identityCheckStore";
import {
  IDENTITY_RECORDS,
  runIphoneIdentityCheck,
  type IdentityReader,
  type IphoneIdentityResult,
} from "../lib/iphoneIdentity";
import { IdentityTab } from "../tabs/IdentityTab";
import { IPhoneIdentityCard } from "./IPhoneIdentityCard";

const state = vi.hoisted(() => ({
  session: null as unknown,
  pending: {} as Record<string, boolean>,
  fotaLock: false,
  act: async () => undefined,
  isFotaLocked: () => false,
  toast: () => {},
  patchInfo: () => {},
  setQcOpen: () => {},
  setTab: () => {},
}));
vi.mock("../session", () => ({
  useSession: () => state,
  asYfy: (s: unknown) => s,
  asHl: (s: unknown) => s,
  asHr: (s: unknown) => s,
  errorMessage: (e: unknown) => String(e),
}));

// Obviously synthetic values: the card must never print them.
const SERIAL_TEXT = "TESTSERIAL";
const BUILD_TEXT = "TESTBLD";
const ascii = (s: string) => new TextEncoder().encode(s);

/** What each bud has stored; `undefined` means "the read got no answer". */
type Stored = Partial<Record<number, Uint8Array | undefined>>;
const GOOD: Record<number, Uint8Array> = {
  0xfb00: new Uint8Array([1]),
  0xfb01: ascii(SERIAL_TEXT),
  0xfb17: ascii("TESTLEFTSERIAL0001"),
  0xfb18: ascii("TESTRIGHTSERIAL002"),
  0xfb02: ascii("A3065"),
  0xfb07: ascii("DEMO BUDS "),
  0xfb19: ascii(`${BUILD_TEXT}\0`),
  0xfb24: new Uint8Array([0, 0]),
};

async function check(connected: Stored = {}, partner: Stored | null = {}): Promise<IphoneIdentityResult> {
  const read = (overrides: Stored, key: number) => {
    if (!(key in overrides)) return GOOD[key];
    const value = overrides[key];
    if (value === undefined) throw new Error("RACE response timed out");
    return value;
  };
  const reader: IdentityReader = {
    readNvkey: async (key) => read(connected, key),
    getPeerDestination: async () => (partner ? { type: 5, id: 6 } : null),
    readPeerNvkey: async (key) => read(partner ?? {}, key),
  };
  return runIphoneIdentityCheck(reader, { timeoutMs: 10, partnerTimeoutMs: 10, peerRetryDelayMs: 1 });
}

const session = (id: number, firmwareVersion = "V310.1.865.10.ULTRA") =>
  ({
    id,
    kind: "demo",
    transportName: "Demo",
    demoProfile: "865.10-ultra",
    connectedAt: 0,
    chipset: "yfy",
    info: {
      compatible: true,
      firmwareVersion,
      sdkVersion: "IoT_SDK_for_BT_Audio_V3.10.0",
      buildInfo: ["AB1571AM"],
      modelNumber: "A3065",
      bluetoothName: "AirPods Pro",
      nameMismatch: false,
      serial: SERIAL_TEXT,
      serialLeft: null,
      serialRight: null,
      peer: { type: 5, id: 6 },
      batteryCharging: { left: false, right: false, case: false },
    },
    settings: { raw: new Uint8Array(4), popupEnabled: true, ancMode: "anc", eqPresetIndex: 0, isAirPodsMax: false },
  }) as never;

let nextId = 100;
function render(locale: "en" | "zh", result: IphoneIdentityResult | null) {
  const id = nextId++;
  if (result) rememberIdentityCheck(id, result);
  return renderToStaticMarkup(
    <I18nProvider initialLocale={locale}>
      <IPhoneIdentityCard session={session(id)} />
    </I18nProvider>,
  )
    .replaceAll("&quot;", '"')
    .replaceAll("&#x27;", "'")
    .replaceAll("&amp;", "&");
}

const fill = (text: string, vars: Record<string, string | number>) =>
  Object.entries(vars).reduce((out, [k, v]) => out.replaceAll(`{${k}}`, String(v)), text);

describe.each(["en", "zh"] as const)("iPhone identity card in %s", (locale) => {
  const m = MESSAGES[locale];
  const has = (html: string, key: MessageKey) => html.includes(m[key]);
  /** A table cell showing exactly this text (the verdict may use the same word in a sentence). */
  const hasCell = (html: string, key: MessageKey) => html.includes(`>${m[key]}</span>`);

  it("offers the check before it was run, with every record listed and no verdict", () => {
    const html = render(locale, null);
    expect(has(html, "identity.check.title")).toBe(true);
    expect(has(html, "identity.check.run")).toBe(true);
    expect(has(html, "identity.check.rerun")).toBe(false);
    expect(has(html, "lab.readOnly")).toBe(true);
    for (const { key } of IDENTITY_RECORDS) {
      expect(html).toContain(`0x${key.toString(16).toUpperCase()}`);
    }
    expect(html).not.toContain('role="status"');
    expect(has(html, "identity.check.cellNotChecked")).toBe(true);
  });

  it("says so plainly when both buds have all eight records and the mode is on", async () => {
    const html = render(locale, await check());
    expect(has(html, "identity.check.okTitle")).toBe(true);
    expect(has(html, "identity.check.rerun")).toBe(true);
    expect(html).toContain(fill(m["identity.check.cellModeOn"], { hex: "01" }));
    expect(html).toContain("A3065");
    expect(html).toContain(fill(m["identity.check.cellBytes"], { n: 18 }));
    expect(hasCell(html, "identity.check.cellMissing")).toBe(false);
    expect(has(html, "identity.check.noRepair")).toBe(false);
  });

  it("names the missing record and the bud, the consequence, and promises no fix", async () => {
    const html = render(locale, await check({}, { 0xfb19: new Uint8Array(0) }));
    expect(has(html, "identity.check.missingTitle")).toBe(true);
    expect(html).toContain(m["identity.check.colPartner"]);
    expect(html).toContain(`${m["identity.check.rec.build"]} (0xFB19)`);
    expect(has(html, "identity.check.missingBody")).toBe(true);
    expect(has(html, "identity.check.noRepair")).toBe(true);
    expect(has(html, "report.reportThis")).toBe(true);
    expect(hasCell(html, "identity.check.cellMissing")).toBe(true);
    expect(has(html, "identity.check.okTitle")).toBe(false);
  });

  it("reports the mode switch being off as its own outcome", async () => {
    const html = render(locale, await check({ 0xfb00: new Uint8Array([0]) }));
    expect(has(html, "identity.check.modeOffTitle")).toBe(true);
    expect(html).toContain(fill(m["identity.check.budModeOff"], { bud: m["identity.check.colConnected"] }));
    expect(html).toContain(fill(m["identity.check.cellModeOff"], { hex: "00" }));
    expect(has(html, "identity.check.modeOffBody")).toBe(true);
    expect(has(html, "identity.check.noRepair")).toBe(true);
    expect(has(html, "identity.check.missingTitle")).toBe(false);
  });

  it("does not call a record missing when its read got no answer", async () => {
    const html = render(locale, await check({ 0xfb07: undefined }));
    expect(has(html, "identity.check.inconclusiveTitle")).toBe(true);
    expect(html).toContain(fill(m["identity.check.inconclusiveBody"], { count: 1 }));
    expect(hasCell(html, "identity.check.cellUnread")).toBe(true);
    expect(hasCell(html, "identity.check.cellMissing")).toBe(false);
    expect(has(html, "identity.check.missingTitle")).toBe(false);
    expect(has(html, "identity.check.noRepair")).toBe(false);
  });

  it("says only one bud was checked when the partner cannot be reached", async () => {
    const html = render(locale, await check({}, null));
    expect(has(html, "identity.check.okOneTitle")).toBe(true);
    expect(has(html, "identity.check.okOneBody")).toBe(true);
    expect(has(html, "identity.check.okTitle")).toBe(false);
    expect(has(html, "identity.check.cellNotReached")).toBe(true);

    const withFinding = render(locale, await check({ 0xfb24: new Uint8Array(0) }, null));
    expect(has(withFinding, "identity.check.missingTitle")).toBe(true);
    expect(has(withFinding, "identity.check.partnerNotChecked")).toBe(true);
  });

  it("never prints a serial or build number, whatever the outcome", async () => {
    const outcomes = [
      await check(),
      await check({ 0xfb19: new Uint8Array(0) }),
      await check({ 0xfb00: new Uint8Array([0]) }),
      await check({ 0xfb01: undefined }, null),
    ];
    for (const result of outcomes) {
      const html = render(locale, result);
      expect(html).not.toContain(SERIAL_TEXT);
      expect(html).not.toContain(BUILD_TEXT);
      expect(html).not.toContain("TESTLEFT");
      expect(html).not.toContain("TESTRIGHT");
      expect(has(html, "identity.check.valuesHidden")).toBe(true);
    }
  });

  it("shows a result only for the connection it was read from", async () => {
    const id = nextId++;
    rememberIdentityCheck(id, await check({ 0xfb19: new Uint8Array(0) }));
    const other = renderToStaticMarkup(
      <I18nProvider initialLocale={locale}>
        <IPhoneIdentityCard session={session(id + 1000)} />
      </I18nProvider>,
    );
    expect(other).not.toContain(m["identity.check.missingTitle"]);
    expect(other).toContain(m["identity.check.run"]);
  });
});

describe("identity check store", () => {
  it("does not let a check that outlived its connection replace the newer connection's result", async () => {
    const older = nextId++;
    const newer = nextId++;
    const fine = await check();
    const finding = await check({ 0xfb19: new Uint8Array(0) });
    rememberIdentityCheck(newer, fine);
    rememberIdentityCheck(older, finding);
    expect(identityCheckFor(newer)).toBe(fine);
    expect(identityCheckFor(older)).toBeNull();
    // A new run on the same connection does replace it.
    rememberIdentityCheck(newer, finding);
    expect(identityCheckFor(newer)).toBe(finding);
  });

  it("counts running checks, so one finishing cannot hide another that is still reading", () => {
    expect(identityCheckRunning()).toBe(false);
    const first = identityCheckStarted();
    const second = identityCheckStarted();
    expect(identityCheckRunning()).toBe(true);
    first();
    first(); // finishing twice counts once
    expect(identityCheckRunning()).toBe(true);
    second();
    expect(identityCheckRunning()).toBe(false);
  });
});

describe("Identity tab", () => {
  const tab = (firmwareVersion: string) => {
    state.session = session(nextId++, firmwareVersion);
    return renderToStaticMarkup(
      <I18nProvider initialLocale="en">
        <IdentityTab />
      </I18nProvider>,
    );
  };

  it("offers the check on Pro 3 V7 TB (S865) and on no other model", () => {
    const title = MESSAGES.en["identity.check.title"];
    expect(tab("V310.1.865.10.ULTRA")).toContain(title);
    expect(tab("V310.1.865.8")).toContain(title);
    const other = tab("V310.1.705.59");
    expect(other).toContain(MESSAGES.en["identity.serialNumber"]);
    expect(other).not.toContain(title);
  });
});
