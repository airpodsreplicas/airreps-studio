import { describe, expect, it } from "vitest";
import { buildRaceFrame, buildReadNvkeyFrame, buildWriteNvkeyFrame, RACE_CMD, RACE_TYPE_RESPONSE, toHex } from "../lib/race";
import { logRun } from "../firmware/runLog";
import type { FlashRun } from "../firmware/run";
import type { Session } from "../session";
import {
  collectDiagnostics,
  isGenericDeviceName,
  parseUserAgent,
  reportOsLabel,
  toJsonSnapshot,
  type DiagnosticsInput,
} from "./diagnostics";
import { sessionIdentifiers } from "./identifiers";
import { REPORT_LIMITS, REPORT_SCHEMA, validateReportPayload } from "./schema";
import { reportLog, SessionLog } from "./sessionLog";

const NOW = 1_800_000_000_000;
const ascii = (s: string) => new TextEncoder().encode(s);
const hexOf = (s: string) => toHex(ascii(s));

const SERIAL = "H3KJX2ABCDK7";
const SERIAL_L = "LEFTSERIAL01";
const SERIAL_R = "RIGHTSERIAL2";
const ADDRESS = "AA:BB:CC:DD:EE:4F";
const NAME = "Maria's AirPods";

function yfySession(overrides: Record<string, unknown> = {}): Session {
  return {
    id: 1,
    kind: "webserial",
    transportName: "Bluetooth RFCOMM · Airoha RACE",
    demoProfile: null,
    connectedAt: NOW - 90_000,
    chipset: "yfy",
    info: {
      compatible: true,
      firmwareVersion: "V310.1.865.8",
      sdkVersion: "IoT_SDK_for_BT_Audio_V3.10.0",
      buildInfo: ["AB1571AM", "2025/03/01 10:00:00"],
      modelNumber: "A3063",
      bluetoothName: NAME,
      nameMismatch: false,
      serial: SERIAL,
      serialLeft: SERIAL_L,
      serialRight: SERIAL_R,
      peer: { type: 5, id: 6 },
      isUnpatched86510: false,
      batteryLeft: 80,
      batteryRight: 75,
      batteryCase: 60,
      batteryAgent: 80,
      batteryPartner: 75,
      batteryCharging: { left: false, right: false, case: true },
      batteryUpdatedAt: NOW,
      batterySource: "check",
    },
    settings: {
      raw: new Uint8Array([0x0a, 1, 0, 0]),
      popupEnabled: true,
      ancMode: "anc",
      eqPresetIndex: 2,
      isAirPodsMax: false,
    },
    ...overrides,
  } as unknown as Session;
}

function huilianSession(): Session {
  return {
    id: 2,
    kind: "webbluetooth",
    transportName: "Bluetooth LE GATT · StarFun 0xC0 (Beta)",
    demoProfile: null,
    connectedAt: NOW - 5_000,
    chipset: "huilian",
    info: {
      chipset: "huilian",
      chipModel: "377H3",
      productModel: "AirPods Pro 3",
      firmwareVersion: "1.2.7",
      productType: "03",
      btAddress: ADDRESS,
      serial: SERIAL,
      bluetoothName: "AirPods Pro",
      batteryLeft: 55,
      batteryRight: null,
      batteryCase: 20,
      leftConnected: true,
      rightConnected: false,
      supportsAnc: true,
      supportsAdaptive: true,
      supportsSpatial: true,
      supportsEq: true,
      supportsHearing: true,
    },
    settings: { popupEnabled: true, noiseMode: "anc", audioPreset: 1 },
  } as unknown as Session;
}

function hrSession(): Session {
  return {
    id: 3,
    kind: "bridge",
    transportName: NAME,
    demoProfile: null,
    connectedAt: NOW - 1_000,
    chipset: "hr",
    info: {
      chipset: "hr",
      chipCode: "05",
      chipModel: "AB1565",
      firmwareVersion: "V5.3.0",
      otaVersion: "53",
      bluetoothName: NAME,
      serial: SERIAL,
      serialLeft: SERIAL_L,
      serialRight: SERIAL_R,
      batteryLeft: 90,
      batteryRight: 88,
      batteryCase: 40,
      batteryCharging: { left: null, right: null, case: null },
      leftConnected: true,
      rightConnected: true,
      productModel: "Pro 2",
      manufacturer: "HR",
      hardwareVersion: "1.0",
      caseHardwareVersion: "1.1",
      caseSoftwareVersion: "2.0",
      isTapLayout: false,
      supportsAnc: true,
      supportsHeadGestures: true,
      supportsConversationAwareness: true,
    },
    settings: { ancMode: "anc", eqPreset: 0, popupEnabled: true },
  } as unknown as Session;
}

function input(overrides: Partial<DiagnosticsInput> = {}): DiagnosticsInput {
  return {
    app: { version: "1.10.4", commit: "abc1234", mode: "production", path: "/", tab: "controls" },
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
    connectFailure: null,
    lastChipset: null,
    bridgeDetected: null,
    fotaLock: false,
    log: new SessionLog(),
    now: NOW,
    ...overrides,
  };
}

/** Everything that must never appear in an outgoing report. */
function expectNoIdentifiers(value: unknown): void {
  const text = JSON.stringify(value);
  for (const secret of [SERIAL, SERIAL_L, SERIAL_R, "AA:BB:CC:DD:EE", "AABBCCDDEE", "Maria", hexOf(SERIAL), hexOf("Maria"), "aabbccddee"]) {
    expect(text, `leaked ${secret}`).not.toContain(secret);
  }
}

describe("collectDiagnostics with zero device data", () => {
  it("produces a complete, valid report when nothing was ever connected", () => {
    const { diagnostics } = collectDiagnostics(input());
    expect(diagnostics.connection.state).toBe("disconnected");
    expect(diagnostics.connection.transport).toBeNull();
    expect(diagnostics.device).toBeNull();
    expect(diagnostics.settings).toBeNull();
    expect(diagnostics.log).toEqual([]);
    expect(diagnostics.errors).toEqual([]);
    expect(diagnostics.app).toEqual({ version: "1.10.4", commit: "abc1234", mode: "production", path: "/", tab: "controls" });
    expect(diagnostics.platform.browser).toBe("Chrome 143");
    expect(diagnostics.platform.os).toBe("macOS 10.15.7");
    expect(diagnostics.platform.viewport).toBe("1280x800@2");
    expect(diagnostics.redaction).toEqual({ version: 1, masked: 0 });

    const result = validateReportPayload({
      schema: REPORT_SCHEMA,
      createdAt: new Date(NOW).toISOString(),
      locale: "en",
      category: "connect",
      description: "It won't connect",
      diagnostics,
      attachments: [],
    });
    expect(result.ok).toBe(true);
  });

  it("carries the failed connect attempt: error text, picker cancel, last family, bridge", () => {
    const log = new SessionLog();
    log.event("connect.start", "webserial spp", NOW - 9000);
    log.event("connect.cancelled", "webserial: device picker closed without a choice", NOW - 8000);
    log.error("connect.webserial", `Failed to open ${ADDRESS}: NetworkError`, NOW - 2000);
    const { diagnostics } = collectDiagnostics(
      input({
        log,
        connecting: "spp",
        connectError: `These earbuds didn’t answer.\nHuilian (StarFun): timeout talking to ${ADDRESS}`,
        lastChipset: "huilian",
        bridgeDetected: { version: "1.2.0", deviceCount: 0 },
      }),
    );
    expect(diagnostics.connection.state).toBe("connecting");
    expect(diagnostics.connection.lastFamily).toBe("huilian");
    expect(diagnostics.connection.bridge).toEqual({ version: "1.2.0", deviceCount: 0 });
    expect(diagnostics.connection.lastError).toContain("xx:xx:xx:xx:xx:4F");
    expect(diagnostics.log.map((e) => e.tag)).toEqual(["connect.start", "connect.cancelled", "connect.webserial"]);
    expect(diagnostics.errors).toEqual([
      { ago: 2000, source: "connect.webserial", message: "Failed to open xx:xx:xx:xx:xx:4F: NetworkError" },
    ]);
    expect(diagnostics.redaction.masked).toBe(3);
    expectNoIdentifiers(diagnostics);
  });

  it("names how the last attempt ended, and nothing the device said", () => {
    const failure = (connectFailure: DiagnosticsInput["connectFailure"]) =>
      collectDiagnostics(input({ connectFailure })).diagnostics.connection.failure;
    expect(failure(null)).toBeNull();
    // A closed list leaves no error text, so this is the only trace of it.
    expect(failure({ transport: "webbluetooth", reason: "picker-dismissed", detail: "", bleScan: "filtered" })).toEqual({
      transport: "webbluetooth",
      reason: "picker-dismissed",
      list: "filtered",
    });
    expect(
      failure({ transport: "webserial", reason: "handshake", detail: `No answer from ${ADDRESS}`, serialEntry: "spp", serialTbOnly: true }),
    ).toEqual({ transport: "webserial", reason: "handshake", list: "tigerbuilder", entry: "spp" });
  });
});

describe("collectDiagnostics with a connected device", () => {
  it("says whether Apple mode is off only when that was read", () => {
    const flags = (appleModeOff?: boolean) => {
      const session = yfySession();
      Object.assign(session.info, { appleModeOff });
      return collectDiagnostics(input({ session })).diagnostics.device?.flags;
    };
    expect(flags(true)).toMatchObject({ appleModeOff: true });
    expect(flags(false)).toMatchObject({ appleModeOff: false });
    expect(flags()).not.toHaveProperty("appleModeOff");
  });

  it.each([false, true])("reports Smart only when the device reports its mode (%s)", (supported) => {
    const session = yfySession();
    Object.assign(session.settings, {
      empModeSupported: supported, empMode: "smart", empSwitchSupported: false, empEnabled: null,
    });
    const { diagnostics } = collectDiagnostics(input({ session }));
    expect(diagnostics.settings).toMatchObject({
      empMode: supported ? "smart" : null, empEnabled: null, popupEnabled: true,
    });
    expect(session.settings).toMatchObject({ empMode: "smart" });
  });

  it("describes TigerBuilder earbuds: model, chip, firmware per bud, battery, settings", () => {
    const { diagnostics } = collectDiagnostics(
      input({ session: yfySession(), partnerFirmware: "V310.1.865.7" }),
    );
    const device = diagnostics.device!;
    expect(diagnostics.connection).toMatchObject({
      state: "connected",
      transport: "webserial",
      transportName: "Bluetooth RFCOMM · Airoha RACE",
      demo: false,
      connectedForSec: 90,
    });
    expect(device.family).toBe("yfy");
    expect(device.model).toBeTruthy();
    expect(device.chip).toBeTruthy();
    expect(device.modelNumber).toBe("A3063");
    expect(device.firmware).toMatchObject({
      primary: "V310.1.865.8",
      partner: "V310.1.865.7",
      sdk: "IoT_SDK_for_BT_Audio_V3.10.0",
      build: "AB1571AM | 2025/03/01 10:00:00",
    });
    expect(device.battery).toMatchObject({ left: 80, right: 75, case: 60, primary: 80, partner: 75, chargingCase: true });
    expect(device.linked).toBe(true);
    expect(device.identifiers).toEqual({
      serial: "[serial ..K7]",
      serialLeft: "[serial ..01]",
      serialRight: "[serial ..L2]",
    });
    expect(device.bluetoothName).toBe("[custom name, 15 chars]");
    expect(diagnostics.settings).toEqual({
      raw: "0a010000",
      popupEnabled: true,
      ancMode: "anc",
      eqPresetIndex: 2,
      isAirPodsMax: false,
    });
    expectNoIdentifiers(diagnostics);
  });

  it("distinguishes 'partner never asked' from 'partner did not answer'", () => {
    const never = collectDiagnostics(input({ session: yfySession() })).diagnostics.device!;
    expect("partner" in never.firmware).toBe(false);
    const silent = collectDiagnostics(input({ session: yfySession(), partnerFirmware: null })).diagnostics.device!;
    expect(silent.firmware.partner).toBeNull();
  });

  it("describes Huilian earbuds and masks the Bluetooth address", () => {
    const { diagnostics } = collectDiagnostics(input({ session: huilianSession() }));
    const device = diagnostics.device!;
    expect(device.family).toBe("huilian");
    expect(device.firmware.reported).toBe("1.2.7");
    expect(device.identifiers).toEqual({ serial: "[serial ..K7]", address: "xx:xx:xx:xx:xx:4F" });
    // A stock name says nothing about the owner and helps triage: kept.
    expect(device.bluetoothName).toBe("AirPods Pro");
    expect(device.battery).toMatchObject({ left: 55, right: null, case: 20 });
    expect(device.linked).toBe(false);
    expect(diagnostics.connection.transport).toBe("webbluetooth");
    expectNoIdentifiers(diagnostics);
  });

  it("describes HR earbuds and never forwards the bridge device name", () => {
    const { diagnostics } = collectDiagnostics(input({ session: hrSession() }));
    const device = diagnostics.device!;
    expect(device.family).toBe("hr");
    expect(device.firmware).toMatchObject({ reported: "V5.3.0", ota: "53", caseSoftware: "2.0" });
    expect(diagnostics.connection.transportName).toBe("macOS Bridge");
    expect(Object.keys(device.identifiers).sort()).toEqual(["serial", "serialLeft", "serialRight"]);
    expectNoIdentifiers(diagnostics);
  });

  it("attaches the HR chip name from the read-only RACE probe, only once it ran", () => {
    const before = collectDiagnostics(input({ session: hrSession() })).diagnostics.device!;
    expect(before.flags).not.toHaveProperty("raceChipName");
    const after = collectDiagnostics(
      input({
        session: hrSession(),
        hrRace: { chipName: "AB1563E", chipNameSource: "nvkey-0x1002", protocol: null },
      }),
    ).diagnostics.device!;
    expect(after.flags).toMatchObject({
      raceChipName: "AB1563E",
      raceChipNameSource: "nvkey-0x1002",
      fotaProtocol: "unconfirmed",
    });
    const ab1562 = collectDiagnostics(
      input({
        session: hrSession(),
        hrRace: { chipName: "AB1562AE", chipNameSource: "nvkey-0x1002", protocol: "ab1562" },
      }),
    ).diagnostics.device!;
    expect(ab1562.flags.fotaProtocol).toBe("ab1562");
  });

  it.each([
    ["130.6.52.128", "A2698", "AB1562F_R", "AB1562F"],
    ["130.6.52.128", "A2698", "AB1562F_L", "AB1562F"],
    ["152.6.22.131", "A2096", "AB1561M", "AB1561M"],
    ["31.6.505.109", "A2698", "AB1562AE_ENC+_L", "AB1562AE"],
    ["31.6.505.109", "A2698", "not-a-chip", "AB1562AE"],
    ["31.6.505.109", "A2698", null, "AB1562AE"],
  ])("reports the device chip for %s on %s with module %s", (firmwareVersion, modelNumber, fotaModule, chip) => {
    const session = yfySession();
    if (session.chipset !== "yfy") throw new Error("expected YFY fixture");
    Object.assign(session.info, { firmwareVersion, modelNumber, fotaModule, buildInfo: ["AB1562_SDK_V1.3.0"] });
    const { diagnostics } = collectDiagnostics(input({ session }));
    expect(diagnostics.device?.chip).toBe(`Airoha ${chip} · YFY`);
    expect(diagnostics.device?.model).toMatch(/AirPods/);
  });

  it("keeps the raw Bluefy code of an iOS connect failure", () => {
    const { diagnostics } = collectDiagnostics(
      input({
        session: null,
        connectError:
          "The Bluetooth device list closed without a usable device (Bluefy code 2).",
      }),
    );
    expect(diagnostics.connection.lastError).toContain("Bluefy code 2");
  });

  it("flags demo sessions", () => {
    const { diagnostics } = collectDiagnostics(
      input({ session: yfySession({ kind: "demo", demoProfile: "865.8" }) }),
    );
    expect(diagnostics.connection.demo).toBe(true);
    expect(diagnostics.connection.transport).toBe("demo");
  });

  it("survives a half-read device instead of throwing", () => {
    const broken = yfySession({ info: { firmwareVersion: null } });
    const { diagnostics } = collectDiagnostics(input({ session: broken }));
    expect(diagnostics.connection.state).toBe("connected");
    expect(diagnostics.device).toBeNull();
  });
});

describe("collectDiagnostics log and redaction", () => {
  function busyLog(): SessionLog {
    const log = new SessionLog();
    const nvReply = (data: Uint8Array) => {
      const p = new Uint8Array(2 + data.length);
      p[0] = data.length;
      p.set(data, 2);
      return buildRaceFrame(RACE_CMD.NVKEY_READ, p, RACE_TYPE_RESPONSE);
    };
    const race = (dir: "tx" | "rx", frame: Uint8Array, ts: number) =>
      log.packet({ ts, dir, cmd: frame[4] | (frame[5] << 8), hex: toHex(frame), proto: "race" });
    race("tx", buildReadNvkeyFrame(0xfc06), NOW - 5000);
    race("rx", nvReply(ascii("V310.1.865.8")), NOW - 4990);
    race("tx", buildReadNvkeyFrame(0xfb01), NOW - 4000);
    race("rx", nvReply(ascii(SERIAL)), NOW - 3990);
    // A vendor frame that happens to echo a serial in the clear.
    race("rx", buildRaceFrame(RACE_CMD.YFY_VENDOR, new Uint8Array([0x01, ...ascii(SERIAL_L), 0x07]), RACE_TYPE_RESPONSE), NOW - 3000);
    // "Get Bluetooth address" typed into the Advanced Lab console: the whole reply is masked.
    race("rx", buildRaceFrame(0x0cd5, new Uint8Array([0x00, 0x4f, 0xee, 0xdd, 0xcc, 0xbb, 0xaa]), RACE_TYPE_RESPONSE), NOW - 2500);
    log.packet({ ts: NOW - 2000, dir: "rx", cmd: 0x4154, hex: hexOf(`SN=${SERIAL_R}`), proto: "hr" });
    log.packet({ ts: NOW - 1900, dir: "rx", cmd: 0x4154, hex: hexOf("CC=80,75,60"), proto: "hr" });
    log.packet({ ts: NOW - 1800, dir: "rx", cmd: 0xc006, hex: "c00606aabbccddee4f", proto: "huilian" });
    log.error("toast", `Write failed: serial ${SERIAL} rejected by ${ADDRESS} (${NAME})`, NOW - 1000);
    log.event("toast.warning", "Earbuds disconnected", NOW - 500);
    return log;
  }

  it("never lets a serial, address or custom name through, in any representation", () => {
    const { diagnostics, redactor } = collectDiagnostics(input({ session: yfySession(), log: busyLog() }));
    expectNoIdentifiers(diagnostics);
    expect(redactor.masked).toBeGreaterThanOrEqual(8);
    expect(diagnostics.redaction.masked).toBe(redactor.masked);
  });

  it("masks identifiers the session no longer holds (a serial that was since rewritten)", () => {
    const log = busyLog();
    // First the old identity was seen…
    collectDiagnostics(input({ session: yfySession(), log }));
    // …then the user wrote a new serial and name, and reports afterwards.
    const renamed = yfySession();
    Object.assign(renamed.info, { serial: "NEWSERIAL99", serialLeft: null, serialRight: null, bluetoothName: "AirPods Pro" });
    const { diagnostics } = collectDiagnostics(input({ session: renamed, log }));
    expectNoIdentifiers(diagnostics);
    expect(JSON.stringify(diagnostics)).not.toContain("NEWSERIAL99");
  });

  it("masks a serial that was only ever proposed: the failed write and the toast that quotes it", () => {
    const log = new SessionLog();
    const proposed = "GQ7XNEWSERIAL00042Z";
    const frame = buildWriteNvkeyFrame(0xfb01, ascii(proposed));
    log.packet({ ts: NOW - 900, dir: "tx", cmd: frame[4] | (frame[5] << 8), hex: toHex(frame), proto: "race" });
    // What session.tsx records for the error toast of that write.
    log.error("toast", `Could not write the serial: Read-back mismatch: expected "${proposed}", got "empty".`, NOW - 800);
    log.error("toast", `Write failed: ${proposed} was not accepted`, NOW - 700);
    // The session still reports the old serial: the proposed one is known from the frame alone.
    const { diagnostics } = collectDiagnostics(input({ session: yfySession(), log }));
    const out = JSON.stringify(diagnostics);
    expect(out).not.toContain(proposed);
    expect(out).not.toContain(hexOf(proposed));
    expect(diagnostics.errors.map((e) => e.message)).toEqual([
      'Could not write the serial: Read-back mismatch: expected "[serial ..]", got "empty".',
      "Write failed: [serial ..2Z] was not accepted",
    ]);
  });

  it("masks a proposed serial made of letters only, which no pattern could recognise", () => {
    const log = new SessionLog();
    const proposed = "CUSTOMSERIAL";
    const frame = buildWriteNvkeyFrame(0xfb01, ascii(proposed));
    log.packet({ ts: NOW - 900, dir: "tx", cmd: frame[4] | (frame[5] << 8), hex: toHex(frame), proto: "race" });
    log.error("toast", `The earbuds would not take ${proposed} as a serial`, NOW - 800);
    const { diagnostics } = collectDiagnostics(input({ session: yfySession(), log }));
    const out = JSON.stringify(diagnostics);
    expect(out.toUpperCase()).not.toContain(proposed);
    expect(out).not.toContain(hexOf(proposed));
    expect(diagnostics.errors[0].message).toBe("The earbuds would not take [serial ..AL] as a serial");
  });

  it("masks a read-back value it could not learn because NVKEY reads overlapped", () => {
    const log = new SessionLog();
    const race = (dir: "tx" | "rx", frame: Uint8Array, ts: number) =>
      log.packet({ ts, dir, cmd: frame[4] | (frame[5] << 8), hex: toHex(frame), proto: "race" });
    const reply = (data: Uint8Array) => {
      const p = new Uint8Array(2 + data.length);
      p[0] = data.length;
      p.set(data, 2);
      return buildRaceFrame(RACE_CMD.NVKEY_READ, p, RACE_TYPE_RESPONSE);
    };
    // A firmware-version read never gets its reply, then the serial is written and read back.
    race("tx", buildReadNvkeyFrame(0xfc06), NOW - 3000);
    race("tx", buildWriteNvkeyFrame(0xfb01, ascii("LONGNEWSERIAL")), NOW - 1000);
    race("tx", buildReadNvkeyFrame(0xfb01), NOW - 900);
    race("rx", reply(ascii("Abc12")), NOW - 890);
    log.error("toast", 'Could not write the serial: Read-back mismatch: expected "LONGNEWSERIAL", got "Abc12".', NOW - 800);
    // The overlap means the read-back was not learned from its frame…
    expect(log.knownIdentifiers().serials).toEqual(["LONGNEWSERIAL"]);
    const { diagnostics } = collectDiagnostics(input({ session: yfySession(), log }));
    const out = JSON.stringify(diagnostics);
    // …and it is still masked: in the frame, and in the error that quotes it.
    expect(out).not.toContain("Abc12");
    expect(out).not.toContain(hexOf("Abc12"));
    expect(out).not.toContain("LONGNEWSERIAL");
    expect(diagnostics.errors[0].message).toBe(
      'Could not write the serial: Read-back mismatch: expected "[serial ..]", got "[serial ..]".',
    );
  });

  it("keeps what maintainers need: order, direction, command, length, safe payloads", () => {
    const { diagnostics } = collectDiagnostics(input({ session: yfySession(), log: busyLog() }));
    const [fwReq, fwRep, , serialRep, vendor, btAddr, hrSerial, hrBattery, hlMac, error, warning] = diagnostics.log;
    expect(fwReq).toMatchObject({ kind: "packet", proto: "race", dir: "tx", cmd: "0x0A00", ago: 5000 });
    expect(fwRep.hex).toContain(hexOf("V310.1.865.8"));
    expect(serialRep.hex).toBe(`055b1000000a0c00${"xx".repeat(12)}`);
    expect(serialRep.len).toBe(20);
    expect(vendor.hex?.startsWith("055b")).toBe(true);
    expect(vendor.hex).toBe(`055b1000002101${"xx".repeat(10)}${hexOf("01")}07`);
    expect(btAddr).toMatchObject({ cmd: "0x0CD5", len: 13, hex: `055b0900d50c${"xx".repeat(7)}` });
    expect(hrSerial.text).toBe("SN=[masked]");
    expect(hrSerial.hex).toBeUndefined();
    expect(hrBattery.text).toBe("CC=80,75,60");
    expect(hlMac.hex).toBe("c00606xxxxxxxxxxxx");
    expect(error).toMatchObject({ kind: "error", tag: "toast", ago: 1000 });
    expect(error.text).toContain("[serial ..K7]");
    expect(warning).toMatchObject({ kind: "event", tag: "toast.warning", text: "Earbuds disconnected" });
    expect(diagnostics.errors).toHaveLength(1);
  });

  it("truncates long frames to 64 bytes and reports the real length", () => {
    const log = new SessionLog();
    const frame = buildRaceFrame(RACE_CMD.STORAGE_PAGE_PROGRAM, new Uint8Array(300).fill(0x11));
    log.packet({ ts: NOW, dir: "tx", cmd: RACE_CMD.STORAGE_PAGE_PROGRAM, hex: toHex(frame), proto: "race" });
    const [entry] = collectDiagnostics(input({ log })).diagnostics.log;
    expect(entry.len).toBe(306);
    expect(entry.hex).toHaveLength(129);
    expect(entry.hex?.endsWith("…")).toBe(true);
  });

  it("reports folded frames as a repeat count", () => {
    const log = new SessionLog();
    const frame = buildRaceFrame(RACE_CMD.GET_BATTERY);
    for (let i = 0; i < 5; i++) log.packet({ ts: NOW - 100 + i, dir: "tx", cmd: RACE_CMD.GET_BATTERY, hex: toHex(frame), proto: "race" });
    const [entry] = collectDiagnostics(input({ log })).diagnostics.log;
    expect(entry.repeat).toBe(5);
  });

  it("stays inside the schema limits even with a full ring", () => {
    const log = new SessionLog();
    for (let i = 0; i < 2000; i++) {
      log.packet({ ts: NOW - i, dir: i % 2 ? "rx" : "tx", cmd: 0x2100 + (i % 97), hex: "055a".padEnd(1024, String(i % 10)), proto: "race" });
      if (i % 9 === 0) log.error("toast", `Write failed ${i}`);
    }
    const { diagnostics } = collectDiagnostics(input({ session: yfySession(), log }));
    expect(diagnostics.log.length).toBeLessThanOrEqual(REPORT_LIMITS.logMaxEntries);
    expect(diagnostics.errors.length).toBeLessThanOrEqual(REPORT_LIMITS.errorsMaxEntries);
    const payload = {
      schema: REPORT_SCHEMA,
      createdAt: new Date(NOW).toISOString(),
      locale: "en",
      category: "firmware",
      description: "Flash failed",
      diagnostics,
      attachments: [],
    };
    expect(validateReportPayload(payload).ok).toBe(true);
    expect(new TextEncoder().encode(JSON.stringify(payload)).length).toBeLessThan(REPORT_LIMITS.jsonMaxBytes);
  });
});

describe("collectDiagnostics: a name of one or two characters", () => {
  // Learned from the frame that writes it, and from what the earbuds report.
  it.each(["李娜", "Bo", "娜"])("%s is masked in the warning that quotes it", (name) => {
    for (const session of [null, yfySession({ info: { ...yfySession().info, bluetoothName: name } })]) {
      const log = new SessionLog();
      if (!session) log.packet({ ts: NOW, dir: "tx", cmd: 0, hex: hexOf(`AT+CA=${name}\r\n`), proto: "hr" });
      log.event("toast.warning", `No answer yet: Connect again to see if “${name}” was saved.`, NOW);
      const { diagnostics } = collectDiagnostics(input({ log, session }));
      expect(diagnostics.log.at(-1)?.text).toBe(
        `No answer yet: Connect again to see if “[custom name, ${name.length} chars]” was saved.`,
      );
      expect(JSON.stringify(diagnostics)).not.toContain(name);
    }
  });
});

describe("collectDiagnostics: which file an update wrote", () => {
  it("tells by its fingerprint, which is no identifier", () => {
    const run = (id: number, entryId: string | null, sha256: string) =>
      ({
        id,
        family: "yfy",
        phase: "writing",
        build: { entryId, sha256, name: "Maria's build.bin" },
        device: { versionBefore: "1.8" },
        link: { kind: "webserial" },
      }) as unknown as FlashRun;
    reportLog.clear();
    logRun(null, run(1, null, `dbd16c03db6e4a71${"5".repeat(48)}`));
    logRun(null, run(2, "s865-ultra", `9aabbccddee4f012${"5".repeat(48)}`));
    const { diagnostics } = collectDiagnostics(input({ log: reportLog, now: Date.now() }));
    reportLog.clear();
    expect(diagnostics.log.map((e) => e.text)).toEqual([
      "yfy via webserial, a file of one's own (dbd16c03db6e4a71), from 1.8",
      "yfy via webserial, s865-ultra (9aabbccddee4f012), from 1.8",
    ]);
    expect(diagnostics.redaction.masked).toBe(0);
  });
});

describe("collectDiagnostics: addresses the app was told about", () => {
  it("masks a known address wherever it appears as raw bytes", () => {
    const log = new SessionLog();
    // Huilian reports its own address, so it is known for the rest of the session.
    log.packet({ ts: NOW - 10, dir: "rx", cmd: 0xc070, hex: "c07008014feeddccbbaa00", proto: "huilian" });
    log.packet({ ts: NOW - 5, dir: "rx", cmd: 0xc071, hex: "c07107aabbccddee4f01", proto: "huilian" });
    const { diagnostics } = collectDiagnostics(input({ session: huilianSession(), log }));
    expect(diagnostics.log.map((e) => e.hex)).toEqual(["c07008014fxxxxxxxxxx00", "c07107xxxxxxxxxx4f01"]);
    expectNoIdentifiers(diagnostics);
  });

  it("masks addresses and custom names learned from the macOS Bridge device list", () => {
    const log = new SessionLog();
    log.noteBridgeDevices([
      { id: "aa-bb-cc-dd-ee-4f", name: NAME, address: null },
      { id: "dev-2", name: "AirPods Pro", address: "11:22:33:44:55:66" },
    ]);
    log.error("connect.bridge", `Bridge could not open "${NAME}" (aabbccddee4f)`, NOW);
    log.packet({ ts: NOW, dir: "rx", cmd: 0x2100, hex: "055b0900002101112233445566", proto: "race" });
    const { diagnostics } = collectDiagnostics(input({ log }));
    expect(diagnostics.errors[0].message).toBe('Bridge could not open "[custom name, 15 chars]" (xx:xx:xx:xx:xx:4F)');
    expect(diagnostics.log.at(-1)?.hex).toBe("055b0900002101xxxxxxxxxx66");
  });

  it("leaves the lines that test firmware writes for the log as they are", () => {
    const log = new SessionLog();
    const lines = [
      "055b0e0000210d40014c0010700c027a0101",
      "055b100000210d4201021a045d012b0100013c02",
      // How nods are corrected (v1.8T8 for S705): side, formula, right, left, calm, movements.
      "055b0c0000210d430101010fdd08d600",
    ];
    lines.forEach((hex, i) => log.packet({ ts: NOW + i, dir: "rx", cmd: 0x2100, hex, proto: "race" }));
    const { diagnostics } = collectDiagnostics(input({ log }));
    expect(diagnostics.log.map((e) => e.hex)).toEqual(lines);
    expect(diagnostics.redaction.masked).toBe(0);
  });

  it("cannot recognise raw address bytes it was never told about (documented limit)", () => {
    // Six arbitrary bytes are indistinguishable from payload. The protocol rules
    // (identity NVKEYs, the 0x0Cxx Bluetooth block, Huilian/HR identity commands)
    // cover the frames known to carry them; the preview shows the rest verbatim.
    const log = new SessionLog();
    log.packet({ ts: NOW, dir: "rx", cmd: 0x2100, hex: "055b0900002101aabbccddee4f", proto: "race" });
    const { diagnostics } = collectDiagnostics(input({ log }));
    expect(diagnostics.log[0].hex).toBe("055b0900002101aabbccddee4f");
  });
});

describe("diagnostics helpers", () => {
  it("recognises stock device names", () => {
    for (const name of ["AirPods Pro", "airpods pro 3", "AirPods Max", "AirPods 4", "CC Ultimate", "", null]) {
      expect(isGenericDeviceName(name), String(name)).toBe(true);
    }
    for (const name of ["Maria's AirPods", "AirPods Pro de Juan", "办公室耳机"]) {
      expect(isGenericDeviceName(name), name).toBe(false);
    }
  });

  it("collects the identifiers a session exposes", () => {
    expect(sessionIdentifiers(null)).toEqual({ addresses: [], serials: [], names: [] });
    expect(sessionIdentifiers(yfySession())).toEqual({
      addresses: [],
      serials: [SERIAL, SERIAL_L, SERIAL_R],
      names: [NAME],
    });
    expect(sessionIdentifiers(huilianSession())).toEqual({ addresses: [ADDRESS], serials: [SERIAL], names: [] });
  });

  it("parses the browsers people actually use", () => {
    const ua = (s: string) => parseUserAgent(s);
    expect(ua("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36")).toEqual({ browser: "Chrome 143", os: "Android 14" });
    expect(ua("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0")).toEqual({ browser: "Edge 143", os: "Windows 10/11" });
    expect(ua("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1 Bluefy/3.3.4")).toEqual({ browser: "Bluefy 3.3.4", os: "iOS 18.1" });
    expect(ua("Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0")).toEqual({ browser: "Firefox 140", os: "Linux" });
    expect(ua("")).toEqual({ browser: "Unknown browser", os: "Unknown OS" });
  });

  it("names the phone behind a desktop-site user agent", () => {
    const env = {
      ...input().env,
      userAgent:
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36",
      touch: true,
    };
    const osOf = (hostOs: "android" | "linux") =>
      collectDiagnostics(input({ env: { ...env, hostOs } })).diagnostics.platform.os;
    expect(osOf("android")).toBe("Android (desktop site)");
    expect(osOf("linux")).toBe("Linux");
    expect(reportOsLabel("macOS 10.15.7", "ios")).toBe("iPadOS (desktop site)");
    expect(reportOsLabel("macOS 10.15.7", "macos")).toBe("macOS 10.15.7");
    expect(reportOsLabel("iOS 18.1", "ios")).toBe("iOS 18.1");
  });

  it("turns a settings object into plain JSON", () => {
    expect(
      toJsonSnapshot({ raw: new Uint8Array([1, 255]), on: true, n: 3, bad: NaN, fn: () => 1, nested: { list: [1, "a", undefined] } }),
    ).toEqual({ raw: "01ff", on: true, n: 3, bad: null, nested: { list: [1, "a"] } });
  });
});
