import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveModel } from "../util";
import { canRepairAppleModeOn, iphoneIdentityCheckApplies, isS705RepairableUltra, isS865UltraFirmware } from "./appleModeBuilds";
import {
  IDENTITY_RECORDS,
  IdentityCheckStoppedError,
  canEnableAppleMode,
  classifyBud,
  appleModeSpread,
  enableAppleMode,
  identityRules,
  runIphoneIdentityCheck,
  summarizeIdentityResult,
  undoAppleMode,
  type IdentityReader,
  type IdentityRecordResult,
  type IdentityWriter,
} from "./iphoneIdentity";
import {
  NVKEY_LATE_REPLY_MS,
  PartnerRelayRejectedError,
  RACE_CMD,
  RACE_TYPE_RESPONSE,
  RaceClient,
  buildRaceFrame,
  type ByteTransport,
  type PacketLogEntry,
  type PeerDestination,
} from "./race";
import { DemoTransport } from "./demo/airoha";

const KEYS = IDENTITY_RECORDS.map((r) => r.key);
/** Stored sizes of a fully provisioned unit, in load order. */
const GOOD_LENGTHS = [1, 10, 18, 18, 5, 10, 8, 2];
const ascii = (s: string) => new TextEncoder().encode(s);
const hexOf = (s: string) => Buffer.from(s).toString("hex");
/** A 16-bit length as it appears in a frame: low byte first. */
const le16 = (n: number) => Buffer.from([n & 0xff, n >> 8]).toString("hex");

// Obviously synthetic identity values: none of them may ever leave the check.
const SECRETS = {
  0xfb01: "TESTSERIAL",
  0xfb17: "TESTLEFTSERIAL0001",
  0xfb18: "TESTRIGHTSERIAL002",
  0xfb19: "TESTBLD\0",
} as const;

const clients: RaceClient[] = [];
afterEach(async () => {
  vi.useRealTimers();
  while (clients.length) await clients.pop()!.close();
});

/** A transport that answers nothing by itself: the test decides what arrives and when. */
function scriptedTransport() {
  const listeners = new Set<(chunk: Uint8Array) => void>();
  const transport: ByteTransport = {
    kind: "demo",
    name: "scripted",
    connected: true,
    onData: (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    onDisconnect: () => () => {},
    write: async () => {},
    close: async () => {},
  };
  const race = new RaceClient(transport);
  clients.push(race);
  const log: PacketLogEntry[] = [];
  race.onLog((e) => log.push(e));
  /** A direct NVKEY read reply carrying `text`. */
  const deliver = (text: string) => {
    const value = ascii(text);
    const frame = buildRaceFrame(
      RACE_CMD.NVKEY_READ,
      new Uint8Array([value.length, 0, ...value]),
      RACE_TYPE_RESPONSE,
    );
    for (const cb of listeners) cb(frame);
  };
  return { race, log, deliver };
}

/** Simulated Pro 3 V7 TB with synthetic identity values on both buds. */
function simulator() {
  const transport = new DemoTransport("865.10-ultra");
  for (const [key, value] of Object.entries(SECRETS)) {
    transport.nvkeys.set(Number(key), ascii(value));
    transport.peerNvkeys.set(Number(key), ascii(value));
  }
  const race = new RaceClient(transport);
  clients.push(race);
  const log: PacketLogEntry[] = [];
  race.onLog((e) => log.push(e));
  return { transport, race, log };
}

/** Short timeouts so a simulated lost reply does not slow the suite down. */
const FAST = { timeoutMs: 40, partnerTimeoutMs: 60, peerRetryDelayMs: 1 };

const states = (records: IdentityRecordResult[]) => records.map((r) => r.state);
const lengths = (records: IdentityRecordResult[]) => records.map((r) => r.length);

describe("iPhone identity check on the simulator", () => {
  it("reports a provisioned pair as ok on both buds, with lengths, mode and model", async () => {
    const { race } = simulator();
    const result = await runIphoneIdentityCheck(race, { ...FAST, now: () => 1234 });
    expect(result.verdict).toBe("ok");
    expect(result.checkedAt).toBe(1234);
    expect(result.partnerStatus).toBe("checked");
    for (const bud of [result.connected, result.partner!]) {
      expect(bud.verdict).toBe("ok");
      expect(bud.records.map((r) => r.key)).toEqual(KEYS);
      expect(states(bud.records)).toEqual(Array(8).fill("present"));
      expect(lengths(bud.records)).toEqual(GOOD_LENGTHS);
      expect(bud.mode).toBe(1);
      expect(bud.model).toBe("A3065");
      expect(bud.missing).toEqual([]);
      expect(bud.unreadable).toEqual([]);
    }
  });

  it("reports mode off when the switch is stored as 0", async () => {
    const { race, transport } = simulator();
    transport.nvkeys.set(0xfb00, new Uint8Array([0x00]));
    const result = await runIphoneIdentityCheck(race, FAST);
    expect(result.verdict).toBe("mode-off");
    expect(result.connected.verdict).toBe("mode-off");
    expect(result.connected.mode).toBe(0);
    // Stored, just off: this is not a missing record.
    expect(result.connected.records[0]).toMatchObject({ state: "present", length: 1 });
    expect(result.connected.missing).toEqual([]);
    expect(result.partner!.verdict).toBe("ok");
  });

  it("reports a serial that is longer than the firmware takes, and never as fine", async () => {
    for (const [key, max] of [[0xfb01, 12], [0xfb17, 18], [0xfb18, 18]] as const) {
      const { race, transport } = simulator();
      transport.peerNvkeys.set(key, ascii("S".repeat(max)));
      expect((await runIphoneIdentityCheck(race, FAST)).verdict, String(key)).toBe("ok");
      transport.peerNvkeys.set(key, ascii("S".repeat(max + 1)));
      // Turning Apple mode on would not help here, so that is not what is reported or offered.
      transport.peerNvkeys.set(0xfb00, new Uint8Array([0]));
      const result = await runIphoneIdentityCheck(race, FAST);
      expect(result.verdict).toBe("too-long");
      expect(result.partner!.tooLong).toEqual([key]);
      expect(result.connected.tooLong).toEqual([]);
      expect(summarizeIdentityResult(result)).toContain(`partner too long 0x${key.toString(16).toUpperCase()}, mode off`);
      expect(
        canEnableAppleMode({ project: "S865", firmwareVersion: "V310.1.865.10.ULTRA.v1.5.0", result }),
      ).toEqual({ ok: false, reason: "not-mode-off" });
      // v1.7.0 replaces a side serial that does not fit, so there the switch is the only fault.
      expect(
        canEnableAppleMode({ project: "S865", firmwareVersion: "V310.1.865.10.ULTRA.v1.7.0", result }).ok,
      ).toBe(key !== 0xfb01);
    }
  });

  it.each(KEYS)("reports 0x%s missing on the connected bud, and only that record", async (key) => {
    const { race, transport } = simulator();
    transport.nvkeys.delete(key);
    const result = await runIphoneIdentityCheck(race, FAST);
    expect(result.verdict).toBe("missing");
    expect(result.connected.verdict).toBe("missing");
    expect(result.connected.missing).toEqual([key]);
    expect(result.connected.unreadable).toEqual([]);
    for (const r of result.connected.records) {
      expect(r.state).toBe(r.key === key ? "missing" : "present");
      if (r.key === key) expect(r.length).toBe(0);
    }
    expect(result.partner!.verdict).toBe("ok");
  });

  it.each(KEYS)("reports 0x%s missing on the partner bud: storage is per bud", async (key) => {
    const { race, transport } = simulator();
    transport.peerNvkeys.delete(key);
    const result = await runIphoneIdentityCheck(race, FAST);
    expect(result.connected.verdict).toBe("ok");
    expect(result.partner!.verdict).toBe("missing");
    expect(result.partner!.missing).toEqual([key]);
    // The pair as a whole takes the more serious verdict.
    expect(result.verdict).toBe("missing");
  });

  it("keeps a read that got no reply apart from a missing record", async () => {
    const { race, transport } = simulator();
    transport.silentNvkeyReads.add(0xfb19);
    const result = await runIphoneIdentityCheck(race, FAST);
    for (const bud of [result.connected, result.partner!]) {
      const build = bud.records.find((r) => r.key === 0xfb19)!;
      expect(build).toMatchObject({ state: "unreadable", length: null });
      expect(bud.unreadable).toEqual([0xfb19]);
      expect(bud.missing).toEqual([]);
      expect(bud.verdict).toBe("inconclusive");
      // A lost reply does not spoil the reads that follow it.
      expect(bud.records.find((r) => r.key === 0xfb24)).toMatchObject({ state: "present", length: 2 });
    }
    expect(result.verdict).toBe("inconclusive");
    expect(result.partnerStatus).toBe("checked");
  });

  it("still reports a missing record when another one could not be read", async () => {
    const { race, transport } = simulator();
    transport.nvkeys.delete(0xfb07);
    transport.silentNvkeyReads.add(0xfb24);
    const result = await runIphoneIdentityCheck(race, FAST);
    expect(result.connected.verdict).toBe("missing");
    expect(result.connected.missing).toEqual([0xfb07]);
    expect(result.connected.unreadable).toEqual([0xfb24]);
    expect(result.verdict).toBe("missing");
  });

  it("checks only the connected bud when there is no partner link", async () => {
    const { race, transport, log } = simulator();
    transport.peerConnected = false;
    const result = await runIphoneIdentityCheck(race, FAST);
    expect(result.connected.verdict).toBe("ok");
    expect(result.partner).toBeNull();
    expect(result.partnerStatus).toBe("unreachable");
    expect(result.verdict).toBe("ok");
    expect(log.some((e) => e.dir === "tx" && e.cmd === RACE_CMD.RELAY_PASS_TO_DST)).toBe(false);
  });

  it("never writes: every frame it sends is an NVKEY read or the partner lookup", async () => {
    const { race, transport, log } = simulator();
    transport.nvkeys.delete(0xfb19);
    const before = new Map([...transport.nvkeys].map(([k, v]) => [k, v.slice()]));
    const peerBefore = new Map([...transport.peerNvkeys].map(([k, v]) => [k, v.slice()]));
    await runIphoneIdentityCheck(race, FAST);

    const sent = log.filter((e) => e.dir === "tx");
    expect(sent.length).toBeGreaterThanOrEqual(17);
    for (const e of sent) {
      if (e.cmd === RACE_CMD.RELAY_PASS_TO_DST) {
        // 05 5a len len 01 0d | dst dst | 05 5a len len <inner cmd LE16>
        expect(e.hex.slice(24, 28)).toBe("000a");
      } else {
        expect([RACE_CMD.NVKEY_READ, RACE_CMD.RELAY_GET_AVA_DST]).toContain(e.cmd);
      }
    }
    expect(transport.nvkeys).toEqual(before);
    expect(transport.peerNvkeys).toEqual(peerBefore);
  });

  it("keeps no serial or build-number bytes in the result or its summary", async () => {
    const { race } = simulator();
    const result = await runIphoneIdentityCheck(race, FAST);
    const out = JSON.stringify(result) + summarizeIdentityResult(result);
    for (const value of Object.values(SECRETS)) {
      const text = value.replace(/\0/g, "");
      expect(out).not.toContain(text);
      expect(out).not.toContain(Buffer.from(text).toString("hex"));
    }
    // What a result does hold, in full.
    expect(Object.keys(result.connected).sort()).toEqual(
      // `tooLong` holds record numbers, like `missing`.
      ["missing", "mode", "model", "records", "tooLong", "unreadable", "verdict"],
    );
    expect(Object.keys(result.connected.records[1]).sort()).toEqual(["id", "key", "length", "state"]);
  });

  it("keeps what it reads out of the packet console: replies are logged without their value", async () => {
    const { race, log } = simulator();
    await runIphoneIdentityCheck(race, FAST);
    // `log` is what the Advanced Lab console shows and copies.
    const shown = log.map((e) => e.hex).join(" ");
    for (const value of [...Object.values(SECRETS), "A3065", "DEMO BUDS"]) {
      expect(shown, value).not.toContain(hexOf(value.replace(/\0/g, "")));
    }
    // Header and length stay: the console still shows that a record is there and how long it is.
    const direct = log.filter((e) => e.dir === "rx" && e.cmd === RACE_CMD.NVKEY_READ);
    expect(direct.map((e) => e.hex)).toEqual(
      GOOD_LENGTHS.map((n) => `055b${le16(n + 4)}000a${le16(n)}${"xx".repeat(n)}`),
    );
    const relayed = log.filter((e) => e.dir === "rx" && e.cmd === RACE_CMD.RELAY_PASS_TO_DST);
    expect(relayed.map((e) => e.hex.slice(28))).toEqual(
      GOOD_LENGTHS.map((n) => `${le16(n)}${"xx".repeat(n)}`),
    );
  });

  it("leaves every other read in the packet console as it was", async () => {
    const { race, transport, log } = simulator();
    expect(new TextDecoder().decode((await race.readNvkey(0xfb01))!)).toBe("TESTSERIAL");
    expect(log.at(-1)!.hex).toBe(`055b0e00000a0a00${hexOf("TESTSERIAL")}`);
    const peer = (await race.getPeerDestination())!;
    await race.readPeerNvkey(0xfb01, peer);
    expect(log.at(-1)!.hex.slice(32)).toBe(hexOf("TESTSERIAL"));
    // And a private read still hands its caller the bytes.
    const bytes = await race.readNvkey(0xfb01, 1500, { privateReply: true });
    expect(new TextDecoder().decode(bytes!)).toBe("TESTSERIAL");
    expect(log.at(-1)!.hex).toBe(`055b0e00000a0a00${"xx".repeat(10)}`);
    expect(transport.nvkeys.get(0xfb01)).toEqual(ascii("TESTSERIAL"));
  });

  it("masks a private reply that arrives after its read gave up", async () => {
    const { race, log, deliver } = scriptedTransport();
    await expect(race.readNvkey(0xfb01, 20, { privateReply: true })).rejects.toThrow(/timed out/);
    deliver("TESTSERIAL");
    expect(log.at(-1)).toMatchObject({ dir: "rx", hex: `055b0e00000a0a00${"xx".repeat(10)}` });
  });

  it("still masks it when it arrives after the read is no longer waited for at all", async () => {
    vi.useFakeTimers();
    const { race, log, deliver } = scriptedTransport();
    const gaveUp = expect(race.readNvkey(0xfb01, 20, { privateReply: true })).rejects.toThrow(/timed out/);
    await vi.advanceTimersByTimeAsync(25);
    await gaveUp;
    // Long past the window in which a late reply is still tied to its read.
    await vi.advanceTimersByTimeAsync(20 + NVKEY_LATE_REPLY_MS + 60_000);
    deliver("TESTSERIAL");
    expect(log.at(-1)!.hex).toBe(`055b0e00000a0a00${"xx".repeat(10)}`);
    // Nothing says which read a reply answers, so the bud stays masked for this connection.
    deliver("TESTSERIAL");
    expect(log.at(-1)!.hex).toBe(`055b0e00000a0a00${"xx".repeat(10)}`);
    expect(log.map((e) => e.hex).join(" ")).not.toContain(hexOf("TESTSERIAL"));
  });

  it("does not mask a bud whose ordinary read went unanswered", async () => {
    vi.useFakeTimers();
    const { race, log, deliver } = scriptedTransport();
    const gaveUp = expect(race.readNvkey(0xfc06, 20)).rejects.toThrow(/timed out/);
    await vi.advanceTimersByTimeAsync(25);
    await gaveUp;
    await vi.advanceTimersByTimeAsync(20 + NVKEY_LATE_REPLY_MS + 1000);
    deliver("V310.1.865.10");
    expect(log.at(-1)!.hex).toBe(`055b1100000a0d00${hexOf("V310.1.865.10")}`);
  });
});

/** A reader whose answers are scripted per record: bytes, null (malformed) or a thrown error. */
type Answer = Uint8Array | null | Error;
function scripted(opts: {
  direct?: Partial<Record<number, Answer | Answer[]>>;
  peer?: PeerDestination | null;
  partner?: Partial<Record<number, Answer | Answer[]>> | ((key: number) => Answer);
}) {
  const good = new Map<number, Uint8Array>(
    KEYS.map((k, i) => [k, new Uint8Array(GOOD_LENGTHS[i]).fill(0x41)]),
  );
  good.set(0xfb00, new Uint8Array([1]));
  const calls = { direct: [] as number[], partner: [] as number[], lookups: 0, public: 0 };
  const answer = (table: Partial<Record<number, Answer | Answer[]>> | undefined, key: number): Answer => {
    const entry = table?.[key];
    if (entry === undefined) return good.get(key)!;
    if (Array.isArray(entry)) return entry.length > 1 ? entry.shift()! : entry[0];
    return entry;
  };
  const give = (a: Answer) => {
    if (a instanceof Error) throw a;
    return a;
  };
  const reader: IdentityReader = {
    readNvkey: async (key, _timeoutMs, read) => {
      calls.direct.push(key);
      if (read?.privateReply !== true) calls.public += 1;
      return give(answer(opts.direct, key));
    },
    getPeerDestination: async () => {
      calls.lookups += 1;
      return opts.peer === undefined ? { type: 5, id: 6 } : opts.peer;
    },
    readPeerNvkey: async (key, _peer, _timeoutMs, read) => {
      calls.partner.push(key);
      if (read?.privateReply !== true) calls.public += 1;
      return give(typeof opts.partner === "function" ? opts.partner(key) : answer(opts.partner, key));
    },
  };
  return { reader, calls };
}

const TIMEOUT = () => new Error("RACE response timed out after 40ms");

describe("iPhone identity check classification", () => {
  it("treats a reply that does not parse as unreadable, not as missing", async () => {
    const { reader } = scripted({ direct: { 0xfb02: null } });
    const result = await runIphoneIdentityCheck(reader, FAST);
    expect(result.connected.records.find((r) => r.key === 0xfb02)).toMatchObject({
      state: "unreadable",
      length: null,
    });
    expect(result.connected.verdict).toBe("inconclusive");
    expect(result.connected.missing).toEqual([]);
  });

  it("asks once more after a failed read before calling a record unreadable", async () => {
    const { reader, calls } = scripted({
      direct: { 0xfb17: [TIMEOUT(), new Uint8Array(18).fill(0x42)], 0xfb07: TIMEOUT() },
    });
    const result = await runIphoneIdentityCheck(reader, FAST);
    expect(result.connected.records.find((r) => r.key === 0xfb17)).toMatchObject({ state: "present", length: 18 });
    expect(result.connected.records.find((r) => r.key === 0xfb07)).toMatchObject({ state: "unreadable" });
    expect(calls.direct.filter((k) => k === 0xfb17)).toHaveLength(2);
    expect(calls.direct.filter((k) => k === 0xfb07)).toHaveLength(2);
    expect(result.connected.verdict).toBe("inconclusive");
  });

  it("stops asking a bud that has gone quiet and reports no finding for it", async () => {
    const { reader, calls } = scripted({
      direct: Object.fromEntries(KEYS.map((k) => [k, TIMEOUT()])),
      peer: null,
    });
    const result = await runIphoneIdentityCheck(reader, FAST);
    // Two records, two attempts each, then it gives up instead of timing out sixteen times.
    expect(calls.direct).toEqual([0xfb00, 0xfb00, 0xfb01, 0xfb01]);
    expect(states(result.connected.records)).toEqual(Array(8).fill("unreadable"));
    expect(result.connected.missing).toEqual([]);
    expect(result.connected.verdict).toBe("inconclusive");
    expect(result.verdict).toBe("inconclusive");
  });

  it("reports the partner as unreachable when the relay refuses it", async () => {
    const { reader, calls } = scripted({ partner: () => new PartnerRelayRejectedError() });
    const result = await runIphoneIdentityCheck(reader, FAST);
    expect(calls.partner).toEqual([0xfb00]);
    expect(result.partner).toBeNull();
    expect(result.partnerStatus).toBe("unreachable");
    expect(result.connected.verdict).toBe("ok");
    expect(result.verdict).toBe("ok");
  });

  it("reports the partner as unreachable when it never answers, not as missing records", async () => {
    const { reader, calls } = scripted({ partner: () => TIMEOUT() });
    const result = await runIphoneIdentityCheck(reader, FAST);
    expect(calls.partner).toEqual([0xfb00, 0xfb00, 0xfb01, 0xfb01]);
    expect(result.partner).toBeNull();
    expect(result.partnerStatus).toBe("unreachable");
    expect(result.verdict).toBe("ok");
  });

  it("keeps what the partner did answer when the relay is refused part-way", async () => {
    const { reader } = scripted({
      partner: (key) =>
        key === 0xfb00 ? new Uint8Array([1]) : key === 0xfb01 ? new Uint8Array(0) : new PartnerRelayRejectedError(),
    });
    const result = await runIphoneIdentityCheck(reader, FAST);
    expect(result.partnerStatus).toBe("checked");
    expect(result.partner!.missing).toEqual([0xfb01]);
    expect(result.partner!.unreadable).toEqual([0xfb17, 0xfb18, 0xfb02, 0xfb07, 0xfb19, 0xfb24]);
    expect(result.partner!.verdict).toBe("missing");
    expect(result.verdict).toBe("missing");
  });

  it("ranks the verdicts: missing, then mode off, then inconclusive, then ok", () => {
    const rec = (state: IdentityRecordResult["state"]): IdentityRecordResult => ({
      key: 0xfb01,
      id: "serial",
      state,
      length: state === "present" ? 10 : state === "missing" ? 0 : null,
    });
    expect(classifyBud([rec("present")], 1)).toBe("ok");
    expect(classifyBud([rec("present"), rec("unreadable")], 1)).toBe("inconclusive");
    expect(classifyBud([rec("present"), rec("unreadable")], 0)).toBe("mode-off");
    expect(classifyBud([rec("missing"), rec("unreadable")], 0)).toBe("missing");
    // The switch itself could not be read: nothing is claimed about it.
    expect(classifyBud([rec("unreadable"), rec("present")], null)).toBe("inconclusive");
    // Any non-zero value counts as on.
    expect(classifyBud([rec("present")], 2)).toBe("ok");
  });

  it("drops a model record that is not printable text instead of showing bytes", async () => {
    const { reader } = scripted({ direct: { 0xfb02: new Uint8Array([0x01, 0x02, 0x03, 0x04, 0x05]) } });
    const result = await runIphoneIdentityCheck(reader, FAST);
    expect(result.connected.model).toBeNull();
    expect(result.connected.records.find((r) => r.key === 0xfb02)).toMatchObject({ state: "present", length: 5 });
  });

  it("keeps a model number only when the record holds one", async () => {
    for (const stored of ["TESTSERIAL", "SN123", "A30655", "a3065", "A306 "]) {
      const { reader } = scripted({ direct: { 0xfb02: ascii(stored) } });
      const result = await runIphoneIdentityCheck(reader, FAST);
      expect(result.connected.model, stored).toBeNull();
      // Still a stored record: it is only its value that is not kept.
      expect(result.connected.records.find((r) => r.key === 0xfb02)).toMatchObject({
        state: "present",
        length: stored.length,
      });
      // The firmware has room for five characters and sends nothing when there are more.
      expect(result.connected.verdict, stored).toBe(stored.length > 5 ? "too-long" : "ok");
      expect(JSON.stringify(result)).not.toContain(stored.trim());
    }
    const padded = scripted({ direct: { 0xfb02: ascii("A3065\0\0") } }).reader;
    expect((await runIphoneIdentityCheck(padded, FAST)).connected.model).toBe("A3065");
  });

  it("asks for every one of its reads to be kept out of the packet log", async () => {
    const { reader, calls } = scripted({});
    await runIphoneIdentityCheck(reader, FAST);
    expect(calls.direct).toHaveLength(8);
    expect(calls.partner).toHaveLength(8);
    expect(calls.public).toBe(0);
  });

  it("stops between reads when a firmware update takes the link, and sends nothing more", async () => {
    const { reader, calls } = scripted({});
    const stopped = runIphoneIdentityCheck(reader, {
      ...FAST,
      shouldStop: () => calls.direct.length >= 3,
    });
    await expect(stopped).rejects.toBeInstanceOf(IdentityCheckStoppedError);
    expect(calls.direct).toEqual([0xfb00, 0xfb01, 0xfb17]);
    expect(calls.lookups).toBe(0);
    expect(calls.partner).toEqual([]);
  });

  it("stops before the partner lookup, and part-way through the partner", async () => {
    const first = scripted({});
    await expect(
      runIphoneIdentityCheck(first.reader, { ...FAST, shouldStop: () => first.calls.direct.length >= 8 }),
    ).rejects.toBeInstanceOf(IdentityCheckStoppedError);
    expect(first.calls.lookups).toBe(0);

    const second = scripted({});
    await expect(
      runIphoneIdentityCheck(second.reader, { ...FAST, shouldStop: () => second.calls.partner.length >= 2 }),
    ).rejects.toBeInstanceOf(IdentityCheckStoppedError);
    expect(second.calls.partner).toEqual([0xfb00, 0xfb01]);
  });

  it("sends nothing at all when it must not start", async () => {
    const { reader, calls } = scripted({});
    await expect(
      runIphoneIdentityCheck(reader, { ...FAST, shouldStop: () => true }),
    ).rejects.toBeInstanceOf(IdentityCheckStoppedError);
    expect(calls).toEqual({ direct: [], partner: [], lookups: 0, public: 0 });
  });

  it("summarises a result with record ids only", async () => {
    const { reader } = scripted({
      direct: { 0xfb19: new Uint8Array(0), 0xfb00: new Uint8Array([0]) },
      partner: { 0xfb24: null },
    });
    const result = await runIphoneIdentityCheck(reader, FAST);
    expect(summarizeIdentityResult(result)).toBe(
      "iPhone identity check: connected missing 0xFB19, mode off; partner could not read 0xFB24",
    );
    const alone = await runIphoneIdentityCheck(scripted({ peer: null }).reader, FAST);
    expect(summarizeIdentityResult(alone)).toBe("iPhone identity check: connected ok; partner not reached");
  });
});

describe("iPhone identity check availability", () => {
  it("is offered for Pro 3 V7 TB (S865) and Pro 2 V5.3 TB (S705), and for nothing else", () => {
    expect(iphoneIdentityCheckApplies("S865")).toBe(true);
    expect(iphoneIdentityCheckApplies("S705")).toBe(true);
    for (const other of ["S605", "S505", "H25", "", null, undefined]) {
      expect(iphoneIdentityCheckApplies(other), String(other)).toBe(false);
    }
    // Through the app's own model detection.
    expect(iphoneIdentityCheckApplies(resolveModel("V310.1.865.10.ULTRA")?.yfyProject)).toBe(true);
    expect(iphoneIdentityCheckApplies(resolveModel("V310.1.865.8")?.yfyProject)).toBe(true);
    expect(iphoneIdentityCheckApplies(resolveModel("V310.1.705.59")?.yfyProject)).toBe(true);
    expect(iphoneIdentityCheckApplies(resolveModel("V310.1.605.27")?.yfyProject)).toBe(false);
    expect(iphoneIdentityCheckApplies(resolveModel(null)?.yfyProject)).toBe(false);
  });
});

describe("S865 ULTRA guarded Apple Mode (0xFB00) repair", () => {
  it("only allows S865 ULTRA builds and rejects unpatched stock 865.10 or other models", () => {
    expect(isS865UltraFirmware("V310.1.865.10.ULTRA.v1.7.0", "V310.1.865.10.ULTRA.v1.7.0")).toBe(true);
    expect(isS865UltraFirmware("V310.1.865.10.ULTRA.v1.5.0")).toBe(true);
    expect(isS865UltraFirmware("V310.1.865.10")).toBe(false);
    expect(isS865UltraFirmware("V310.1.865.10.ULTRA.v1.7.0", "V310.1.865.10")).toBe(false);
    expect(isS865UltraFirmware("V310.1.705.59.ULTRA.v1.7.0")).toBe(false);
  });

  it("writes ONLY 1-byte [0x01] to 0xFB00 on both buds and verifies via read-back", async () => {
    const directStore = new Map<number, Uint8Array>([
      [0xfb00, new Uint8Array([0])],
      [0xfb01, ascii("SYN1234567")],
      [0xfb17, ascii("SYNLEFT00000000001")],
      [0xfb18, ascii("SYNRIGHT0000000002")],
      [0xfb02, ascii("A3065")],
      [0xfb07, ascii("Apple Inc.")],
      [0xfb19, ascii("7B210000")],
      [0xfb24, new Uint8Array([1, 2])],
    ]);
    const partnerStore = new Map<number, Uint8Array>(
      [...directStore.entries()].map(([k, v]) => [k, v.slice()]),
    );
    const directWrites: Array<{ key: number; bytes: number[] }> = [];
    const partnerWrites: Array<{ key: number; bytes: number[] }> = [];

    const io: IdentityWriter = {
      async readNvkey(key) {
        return directStore.get(key)?.slice() ?? new Uint8Array(0);
      },
      async getPeerDestination() {
        return { type: 5, id: 6 };
      },
      async readPeerNvkey(key) {
        return partnerStore.get(key)?.slice() ?? new Uint8Array(0);
      },
      async writeNvkey(key, value) {
        directWrites.push({ key, bytes: [...value] });
        directStore.set(key, value.slice());
        return true;
      },
      async relayFrame(inner) {
        // Parse inner RACE 0x0A01 write frame: [05 5A lenLo lenHi 01 0A keyLo keyHi ...val]
        const key = inner[6] | (inner[7] << 8);
        const val = inner.slice(8);
        partnerWrites.push({ key, bytes: [...val] });
        partnerStore.set(key, val.slice());
        return null;
      },
    };

    const pre = await runIphoneIdentityCheck(io, FAST);
    expect(
      canEnableAppleMode({
        project: "S865",
        firmwareVersion: "V310.1.865.10.ULTRA.v1.7.0",
        partnerFirmwareVersion: "V310.1.865.10.ULTRA.v1.7.0",
        result: pre,
      }),
    ).toEqual({ ok: true });
    expect(
      canEnableAppleMode({
        project: "S865",
        firmwareVersion: "V310.1.865.10",
        result: pre,
      }),
    ).toEqual({ ok: false, reason: "not-ultra" });

    const res = await enableAppleMode(
      io,
      {
        project: "S865",
        firmwareVersion: "V310.1.865.10.ULTRA.v1.7.0",
        partnerFirmwareVersion: "V310.1.865.10.ULTRA.v1.7.0",
      },
      FAST,
    );
    expect([res.sentConnected, res.sentPartner]).toEqual([true, true]);
    expect(res.verified).toBe(true);
    expect(res.after.verdict).toBe("ok");
    expect(directWrites).toEqual([{ key: 0xfb00, bytes: [1] }]);
    expect(partnerWrites).toEqual([{ key: 0xfb00, bytes: [1] }]);
  });

  it("refuses to write when partner is unreachable or any identity record is missing", async () => {
    const writes: number[] = [];
    const baseIo = (opts: { peer: PeerDestination | null; missingKey?: number }): IdentityWriter => {
      const store = new Map<number, Uint8Array>([
        [0xfb00, new Uint8Array([0])],
        [0xfb01, ascii("SYN1234567")],
        [0xfb17, ascii("SYNLEFT00000000001")],
        [0xfb18, ascii("SYNRIGHT0000000002")],
        [0xfb02, ascii("A3065")],
        [0xfb07, ascii("Apple Inc.")],
        [0xfb19, ascii("7B210000")],
        [0xfb24, new Uint8Array([1, 2])],
      ]);
      if (opts.missingKey) store.set(opts.missingKey, new Uint8Array(0));
      return {
        async readNvkey(k) {
          return store.get(k)?.slice() ?? new Uint8Array(0);
        },
        async getPeerDestination() {
          return opts.peer;
        },
        async readPeerNvkey(k) {
          return store.get(k)?.slice() ?? new Uint8Array(0);
        },
        async writeNvkey(k) {
          writes.push(k);
          return true;
        },
        async relayFrame() {
          writes.push(-1);
          return null;
        },
      };
    };

    await expect(
      enableAppleMode(
        baseIo({ peer: null }),
        { project: "S865", firmwareVersion: "V310.1.865.10.ULTRA.v1.7.0" },
        FAST,
      ),
    ).rejects.toThrow(/Both earbuds have to be connected/i);

    for (const [missingKey, version] of [
      [0xfb19, "v1.5.0"],
      [0xfb01, "v1.7.0"],
      [0xfb02, "v1.7.0"],
    ] as const) {
      await expect(
        enableAppleMode(
          baseIo({ peer: { type: 5, id: 6 }, missingKey }),
          { project: "S865", firmwareVersion: `V310.1.865.10.ULTRA.${version}` },
          FAST,
        ),
      ).rejects.toThrow(/missing, too long or unreadable/i);
    }

    await expect(
      enableAppleMode(
        baseIo({ peer: { type: 5, id: 6 } }),
        { project: "S865", firmwareVersion: "V310.1.865.10" },
        FAST,
      ),
    ).rejects.toThrow(/ULTRA/i);

    expect(writes).toEqual([]);
  });
});

describe("Pro 2 V5.3 TB (S705)", () => {
  const V170 = "V310.1.705.59.ULTRA.v1.7.0";
  /** Eight records as an S705 stores them, changed per bud, plus the bud's own firmware version. */
  const bud = (changes: Record<number, Uint8Array> = {}, version = V170) =>
    new Map<number, Uint8Array>([
      [0xfb00, new Uint8Array([1])],
      [0xfb01, ascii("SYN1234567")],
      [0xfb17, ascii("SYNLEFT00001")],
      [0xfb18, ascii("SYNRIGHT0002")],
      [0xfb02, ascii("A3047")],
      [0xfb07, ascii("SYN MAKER ")],
      [0xfb19, ascii("SYNBUILD")],
      [0xfb24, new Uint8Array([1, 2])],
      [0xfc06, ascii(version)],
      ...Object.entries(changes).map(([k, v]) => [Number(k), v] as const),
    ]);
  const pair = (connected = bud(), partner = bud()) => {
    const writes: string[] = [];
    const read = (store: Map<number, Uint8Array>, key: number) =>
      store.get(key)?.slice() ?? new Uint8Array(0);
    const io: IdentityWriter = {
      readNvkey: async (key) => read(connected, key),
      getPeerDestination: async () => ({ type: 5, id: 6 }),
      readPeerNvkey: async (key) => read(partner, key),
      async writeNvkey(key, value) {
        writes.push(`connected ${key.toString(16)}=${[...value]}`);
        connected.set(key, value.slice());
        return true;
      },
      async relayFrame(inner) {
        const key = inner[6] | (inner[7] << 8);
        writes.push(`partner ${key.toString(16)}=${[...inner.slice(8)]}`);
        partner.set(key, inner.slice(8));
        return null;
      },
    };
    return { io, writes };
  };
  const run = (version: string, connected = bud(), partner = bud()) =>
    runIphoneIdentityCheck(pair(connected, partner).io, { ...FAST, rules: identityRules("S705", version) });
  const OFF = { 0xfb00: new Uint8Array([0]) };

  it("passes the demo pair, and allows 12 characters in the side serials where the S865 has 18", async () => {
    const race = new RaceClient(new DemoTransport("705.59"));
    clients.push(race);
    const demo = await runIphoneIdentityCheck(race, { ...FAST, rules: identityRules("S705", "V310.1.705.59") });
    expect(demo.verdict).toBe("ok");
    expect(demo.connected.model).toBe("A3047");

    const long = bud({ 0xfb17: ascii("SYNLEFT000013") });
    const stock = await run("V310.1.705.59", long);
    expect(stock.verdict).toBe("too-long");
    expect(stock.connected.tooLong).toEqual([0xfb17]);
    expect((await runIphoneIdentityCheck(pair(long).io, FAST)).verdict).toBe("ok");
  });

  it("knows which records ULTRA v1.7.0 can do without", async () => {
    for (const key of [0xfb17, 0xfb18, 0xfb07, 0xfb19, 0xfb24]) {
      for (const value of [new Uint8Array(0), new Uint8Array(19)]) {
        const changed = bud({ [key]: value });
        const what = value.length ? "too-long" : "missing";
        expect((await run("V310.1.705.59", changed)).verdict, `${key} stock`).toBe(what);
        expect((await run("V310.1.705.59.ULTRA.v1.5.0", changed)).verdict, `${key} v1.5.0`).toBe(what);
        const ultra = await run(V170, changed);
        expect(ultra.verdict, `${key} v1.7.0`).toBe("ok");
        // Still listed, so the card can say what is replaced.
        expect(value.length ? ultra.connected.tooLong : ultra.connected.missing).toEqual([key]);
      }
    }
    for (const key of [0xfb00, 0xfb01, 0xfb02]) {
      expect((await run(V170, bud({ [key]: new Uint8Array(0) }))).verdict, String(key)).toBe("missing");
      expect((await run(V170, bud({ [key]: new Uint8Array(13).fill(1) }))).verdict, String(key)).toBe("too-long");
    }
    expect((await run(V170, bud(OFF))).verdict).toBe("mode-off");
  });

  it("switches Apple mode on with one byte, only on the bud where it is off", async () => {
    const { io, writes } = pair(bud(), bud(OFF));
    const res = await enableAppleMode(io, { project: "S705", firmwareVersion: V170 }, FAST);
    expect(res.verified).toBe(true);
    expect(writes).toEqual(["partner fb00=1"]);
  });

  it("also switches it on where the switch was never stored, and nothing else is wrong", async () => {
    const none = { 0xfb00: new Uint8Array(0) };
    const { io, writes } = pair(bud(none), bud({ ...none, 0xfb17: ascii("SYNLEFT000013") }));
    const res = await enableAppleMode(io, { project: "S705", firmwareVersion: V170 }, FAST);
    expect(res.before.verdict).toBe("missing");
    expect(res.verified).toBe(true);
    expect(writes).toEqual(["connected fb00=1", "partner fb00=1"]);

    // With another needed record missing or not read, switching it on would not help.
    for (const [key, value] of [[0xfb02, new Uint8Array(0)], [0xfb01, new Uint8Array(13).fill(1)]] as const) {
      const broken = pair(bud({ ...none, [key]: value }), bud());
      await expect(enableAppleMode(broken.io, { project: "S705", firmwareVersion: V170 }, FAST)).rejects.toThrow(
        /missing, too long or unreadable/,
      );
      expect(broken.writes).toEqual([]);
    }
    const silent = pair(bud(OFF), bud());
    const read = silent.io.readNvkey;
    silent.io.readNvkey = async (key) => (key === 0xfb01 ? null : read(key));
    const result = await runIphoneIdentityCheck(silent.io, { ...FAST, rules: identityRules("S705", V170) });
    expect(result.verdict).toBe("mode-off");
    expect(canEnableAppleMode({ project: "S705", firmwareVersion: V170, result })).toEqual({
      ok: false,
      reason: "not-mode-off",
    });
  });

  it("keeps the way back when the other earbud goes away between the two writes", async () => {
    const input = { project: "S705", firmwareVersion: V170 };
    const never = { 0xfb00: new Uint8Array(0) };
    for (const [connected, partnerBack] of [[bud(OFF), false], [bud(never), true]] as const) {
      const { io, writes } = pair(connected, bud(OFF));
      const { writeNvkey, getPeerDestination } = io;
      io.writeNvkey = async (...args) => {
        io.getPeerDestination = async () => null;
        return writeNvkey(...args);
      };
      const half = await enableAppleMode(io, input, FAST);
      expect(half.verified).toBe(false);
      expect(half.failure).toMatchObject({ text: { key: "identity.repair.partnerGone" } });
      expect([half.sentConnected, half.sentPartner]).toEqual([true, false]);
      expect(half.after.connected.mode).toBe(1);

      // It works without the other earbud, and just as well when it has come back.
      if (partnerBack) io.getPeerDestination = getPeerDestination;
      const back = await undoAppleMode(io, input, { ...FAST, sentBoth: false });
      expect(back.undone).toBe(true);
      expect(back.after.connected.mode).toBe(0);
      expect(writes).toEqual(["connected fb00=1", "connected fb00=0"]);
    }
  });

  it("takes it back from the earbud that has it, also after they swapped roles", async () => {
    const input = { project: "S705", firmwareVersion: V170 };
    const ONE = { ...FAST, sentBoth: false };
    const swapped = pair(bud(OFF), bud());
    expect((await undoAppleMode(swapped.io, input, ONE)).undone).toBe(true);
    expect(swapped.writes).toEqual(["partner fb00=0"]);

    // The changed earbud is the one that does not answer: nothing says that it is off again.
    const silent = pair(bud(OFF), bud());
    silent.io.getPeerDestination = async () => null;
    expect((await undoAppleMode(silent.io, input, ONE)).undone).toBe(false);
    // The same when a write is confirmed but the switch still reads 1.
    const deaf = pair(bud(), bud(OFF));
    deaf.io.writeNvkey = async () => true;
    expect((await undoAppleMode(deaf.io, input, ONE)).undone).toBe(false);
  });

  it("does not take an earbud for off that got the change and then went silent", async () => {
    const input = { project: "S705", firmwareVersion: V170 };
    for (const replyLost of [false, true]) {
      const connected = bud(OFF);
      const partner = bud(OFF);
      const { io } = pair(connected, partner);
      const { relayFrame, getPeerDestination } = io;
      io.relayFrame = async (...args) => {
        const reply = await relayFrame(...args);
        io.getPeerDestination = async () => null;
        if (replyLost) throw TIMEOUT();
        return reply;
      };
      const res = await enableAppleMode(io, input, FAST);
      expect(res.verified).toBe(false);
      expect(res.sentPartner).toBe(true);
      expect(res.failure).toBeNull();
      expect(appleModeSpread(res.after)).toBe("unknown");

      const both = { ...FAST, sentBoth: true };
      expect((await undoAppleMode(io, input, both)).undone).toBe(false);
      expect([connected, partner].map((b) => b.get(0xfb00)![0])).toEqual([0, 1]);
      Object.assign(io, { getPeerDestination, relayFrame });
      expect((await undoAppleMode(io, input, both)).undone).toBe(true);
      expect(partner.get(0xfb00)![0]).toBe(0);
    }
  });

  it("reads both again when the first earbud does not confirm the change, and leaves the other alone", async () => {
    const input = { project: "S705", firmwareVersion: V170 };
    for (const [landed, spread] of [[true, "one"], [false, "none"]] as const) {
      const { io, writes } = pair(bud(OFF), bud(OFF));
      const { writeNvkey } = io;
      io.writeNvkey = async (...args) => {
        if (landed) await writeNvkey(...args);
        throw TIMEOUT();
      };
      const res = await enableAppleMode(io, input, FAST);
      expect([res.sentConnected, res.sentPartner]).toEqual([true, false]);
      expect(appleModeSpread(res.after)).toBe(spread);
      expect(writes).toEqual(landed ? ["connected fb00=1"] : []);
    }
    // A clear no is not a lost reply: nothing was changed, and the owner gets to read why.
    const { io, writes } = pair(bud(OFF), bud(OFF));
    io.writeNvkey = async () => false;
    await expect(enableAppleMode(io, input, FAST)).rejects.toMatchObject({ text: { key: "identity.repair.refused" } });
    expect(writes).toEqual([]);
  });

  it("says nothing was sent to the other earbud when the relay refused it", async () => {
    const { io } = pair(bud(OFF), bud(OFF));
    io.relayFrame = async () => {
      throw new PartnerRelayRejectedError();
    };
    const res = await enableAppleMode(io, { project: "S705", firmwareVersion: V170 }, FAST);
    expect(res.sentPartner).toBe(false);
    expect(res.failure).toMatchObject({ text: { key: "identity.repair.partnerGone" } });
  });

  it("writes nothing unless both buds say that they run ULTRA v1.7.0", async () => {
    expect(isS705RepairableUltra(V170, V170)).toBe(true);
    // Test builds made from it load the records with the same code.
    for (const t of ["V310.1.705.59.ULTRA.v1.7T1", "V310.1.705.59.ULTRA.v1.8T1", "V310.1.705.59.ULTRA.v1.8T2", "V310.1.705.59.ULTRA.v1.8T4", "V310.1.705.59.ULTRA.v1.8T5", "V310.1.705.59.ULTRA.v1.8T6", "V310.1.705.59.ULTRA.v1.8T8", "V310.1.705.59.ULTRA.v1.8T9"]) {
      expect(isS705RepairableUltra(t, t), t).toBe(true);
      expect(canRepairAppleModeOn("S705", t), t).toBe(true);
      expect(identityRules("S705", t).fillsGaps, t).toBe(true);
    }
    for (const v of ["V310.1.705.59", "V310.1.705.59.CC", "V310.1.705.59.ULTRA.v1.5.0", "V310.1.865.10.ULTRA.v1.7.0", ""]) {
      expect(isS705RepairableUltra(v), v).toBe(false);
      const { io, writes } = pair(bud(OFF, v), bud(OFF));
      await expect(enableAppleMode(io, { project: "S705", firmwareVersion: v }, FAST), v).rejects.toThrow(/ULTRA/);
      expect(writes).toEqual([]);
    }
    // Reasons an owner reads in their own language, not only in English.
    for (const [partnerVersion, key] of [
      ["V310.1.705.59", "identity.repair.otherFirmware"],
      ["", "identity.repair.noVersion"],
    ] as const) {
      const { io, writes } = pair(bud(OFF), bud(OFF, partnerVersion));
      await expect(enableAppleMode(io, { project: "S705", firmwareVersion: V170 }, FAST)).rejects.toMatchObject({
        text: { key },
      });
      expect(writes).toEqual([]);
    }
  });
});
