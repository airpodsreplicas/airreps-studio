import { afterEach, describe, expect, it } from "vitest";
import { runIphoneIdentityCheck, type IphoneIdentityResult } from "../lib/iphoneIdentity";
import { RaceClient, toHex } from "../lib/race";
import { DemoTransport } from "../lib/transport";
import type { Session } from "../session";
import { collectDiagnostics, describeIdentityCheck, type DiagnosticsInput } from "./diagnostics";
import { Redactor } from "./redact";
import { validateReportPayload } from "./schema";
import { SessionLog } from "./sessionLog";
import { sampleConnectedReport } from "./testFixtures";

const NOW = 1_800_000_000_000;
const ascii = (s: string) => new TextEncoder().encode(s);
const hexOf = (s: string) => toHex(ascii(s));

// Obviously synthetic identity values, stored on both simulated buds.
const SECRETS: Record<number, string> = {
  0xfb01: "TESTSERIAL",
  0xfb17: "TESTLEFTSERIAL0001",
  0xfb18: "TESTRIGHTSERIAL002",
  0xfb19: "TESTBLD",
};

const clients: RaceClient[] = [];
afterEach(async () => {
  while (clients.length) await clients.pop()!.close();
});

/** A connected Pro 3 V7 TB whose session was never told any serial. */
function session(): Session {
  return {
    id: 7,
    kind: "demo",
    transportName: "Demo",
    demoProfile: "865.10-ultra",
    connectedAt: NOW - 60_000,
    chipset: "yfy",
    info: {
      compatible: true,
      firmwareVersion: "V310.1.865.10.ULTRA",
      sdkVersion: "IoT_SDK_for_BT_Audio_V3.10.0",
      buildInfo: ["AB1571AM"],
      modelNumber: "A3065",
      bluetoothName: "AirPods Pro",
      nameMismatch: false,
      serial: null,
      serialLeft: null,
      serialRight: null,
      peer: { type: 5, id: 6 },
      isUnpatched86510: false,
      batteryLeft: 80,
      batteryRight: 75,
      batteryCase: 60,
      batteryAgent: 80,
      batteryPartner: 75,
      batteryCharging: { left: false, right: false, case: false },
      batteryUpdatedAt: NOW,
      batterySource: "check",
    },
    settings: { raw: new Uint8Array([0x0a, 1, 0, 0]), popupEnabled: true, ancMode: "anc", eqPresetIndex: 2, isAirPodsMax: false },
  } as unknown as Session;
}

function input(overrides: Partial<DiagnosticsInput> = {}): DiagnosticsInput {
  return {
    app: { version: "1.10.4", commit: "abc1234", mode: "production", path: "/", tab: "identity" },
    env: {
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
      language: "en-US",
      viewport: { width: 1280, height: 800, dpr: 2 },
      touch: false,
      online: true,
      secureContext: true,
      webSerial: true,
      webBluetooth: true,
    },
    session: null,
    connecting: null,
    connectError: null,
    lastChipset: null,
    bridgeDetected: null,
    fotaLock: false,
    log: new SessionLog(),
    now: NOW,
    ...overrides,
  };
}

/** Runs the real check against the simulator, logging every frame the way the app does. */
async function runOnSimulator(prepare?: (t: DemoTransport) => void) {
  const transport = new DemoTransport("865.10-ultra");
  for (const [key, value] of Object.entries(SECRETS)) {
    const bytes = ascii(Number(key) === 0xfb19 ? `${value}\0` : value);
    transport.nvkeys.set(Number(key), bytes);
    transport.peerNvkeys.set(Number(key), bytes);
  }
  prepare?.(transport);
  const race = new RaceClient(transport);
  clients.push(race);
  const log = new SessionLog();
  // Exactly how the session feeds the report log.
  race.onLog((entry) => log.packet({ ...entry, proto: "race" }));
  const result = await runIphoneIdentityCheck(race, {
    timeoutMs: 40,
    partnerTimeoutMs: 60,
    peerRetryDelayMs: 1,
    now: () => NOW - 12_000,
  });
  return { result, log };
}

function expectNoIdentityValues(value: unknown): void {
  const text = JSON.stringify(value);
  for (const secret of Object.values(SECRETS)) {
    expect(text, `leaked ${secret}`).not.toContain(secret);
    expect(text.toLowerCase(), `leaked ${secret} as hex`).not.toContain(hexOf(secret));
  }
}

describe("iPhone identity check in a problem report", () => {
  it("is left out when the check was not run, or nothing is connected", async () => {
    const { result } = await runOnSimulator();
    expect("identityCheck" in collectDiagnostics(input({ session: session() })).diagnostics).toBe(false);
    expect("identityCheck" in collectDiagnostics(input({ session: session(), identityCheck: null })).diagnostics).toBe(false);
    // A result without a connection has nothing to describe.
    expect("identityCheck" in collectDiagnostics(input({ identityCheck: result })).diagnostics).toBe(false);
  });

  it("carries flags, lengths, the mode value and the model number, and nothing else", async () => {
    const { result, log } = await runOnSimulator((t) => t.peerNvkeys.delete(0xfb19));
    const { diagnostics } = collectDiagnostics(input({ session: session(), log, identityCheck: result }));
    const good = {
      FB00: { state: "present", length: 1 },
      FB01: { state: "present", length: 10 },
      FB17: { state: "present", length: 18 },
      FB18: { state: "present", length: 18 },
      FB02: { state: "present", length: 5 },
      FB07: { state: "present", length: 10 },
      FB19: { state: "present", length: 8 },
      FB24: { state: "present", length: 2 },
    };
    expect(diagnostics.identityCheck).toEqual({
      ranSecAgo: 12,
      verdict: "missing",
      partnerStatus: "checked",
      connected: { verdict: "ok", mode: 1, modelNumber: "A3065", records: good },
      partner: {
        verdict: "missing",
        mode: 1,
        modelNumber: "A3065",
        records: { ...good, FB19: { state: "missing", length: 0 } },
      },
    });
  });

  it("tells a read that failed from a record that is missing", async () => {
    const { result } = await runOnSimulator((t) => {
      t.nvkeys.delete(0xfb07);
      t.silentNvkeyReads.add(0xfb24);
    });
    const check = describeIdentityCheck(result, NOW, new Redactor());
    expect(check.connected.records.FB07).toEqual({ state: "missing", length: 0 });
    expect(check.connected.records.FB24).toEqual({ state: "unreadable", length: null });
    expect(check.connected.verdict).toBe("missing");
    expect(check.partner!.records.FB24).toEqual({ state: "unreadable", length: null });
    expect(check.partner!.verdict).toBe("inconclusive");
  });

  it("says when the partner bud could not be reached", async () => {
    const { result } = await runOnSimulator((t) => {
      t.peerConnected = false;
      t.nvkeys.set(0xfb00, new Uint8Array([0]));
    });
    const check = describeIdentityCheck(result, NOW, new Redactor());
    expect(check.partnerStatus).toBe("unreachable");
    expect(check.partner).toBeNull();
    expect(check.verdict).toBe("mode-off");
    expect(check.connected.mode).toBe(0);
  });

  it("puts no serial or build number in the report: not in the result, not in the frame log", async () => {
    const { result, log } = await runOnSimulator();
    const { diagnostics } = collectDiagnostics(input({ session: session(), log, identityCheck: result }));
    // The frame log does show that the reads happened…
    const reads = diagnostics.log.filter((e) => JSON.stringify(e).toLowerCase().includes("0a00"));
    expect(reads.length).toBeGreaterThanOrEqual(16);
    // …but none of the identity values, in text or as bytes. The session was never told a
    // serial, so this holds by rule (the reply of every identity record is masked), not by lookup.
    expectNoIdentityValues(diagnostics);
    expectNoIdentityValues(result);
    // The model number is the one identity value a report keeps.
    expect(diagnostics.identityCheck!.connected.modelNumber).toBe("A3065");
  });

  it("reports a model record that holds something else by presence and length only", async () => {
    const { result, log } = await runOnSimulator((t) => t.nvkeys.set(0xfb02, ascii("TESTMODELX")));
    const { diagnostics } = collectDiagnostics(input({ session: session(), log, identityCheck: result }));
    expect(diagnostics.identityCheck!.connected.modelNumber).toBeNull();
    expect(diagnostics.identityCheck!.connected.records.FB02).toEqual({ state: "present", length: 10 });
    expect(diagnostics.identityCheck!.partner!.modelNumber).toBe("A3065");
    const text = JSON.stringify(diagnostics);
    expect(text).not.toContain("TESTMODELX");
    expect(text.toLowerCase()).not.toContain(hexOf("TESTMODELX"));
  });

  it("masks a model record that holds something identifying instead of forwarding it", async () => {
    const { result } = await runOnSimulator();
    const tampered: IphoneIdentityResult = {
      ...result,
      connected: { ...result.connected, model: "TESTSERIAL" },
    };
    const redactor = new Redactor({ serials: ["TESTSERIAL"] });
    expect(describeIdentityCheck(tampered, NOW, redactor).connected.modelNumber).not.toContain("TESTSERIAL");
  });

  it("is accepted by the report schema", async () => {
    const { result, log } = await runOnSimulator((t) => t.nvkeys.delete(0xfb01));
    const { diagnostics } = collectDiagnostics(input({ session: session(), log, identityCheck: result }));
    const payload = sampleConnectedReport({ diagnostics });
    expect(validateReportPayload(JSON.parse(JSON.stringify(payload))).ok).toBe(true);
  });
});
