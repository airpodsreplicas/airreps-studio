import { afterEach, describe, expect, it } from "vitest";
import { resolveModel } from "../util";
import {
  IDENTITY_RECORDS,
  classifyBud,
  iphoneIdentityCheckApplies,
  runIphoneIdentityCheck,
  summarizeIdentityResult,
  type IdentityReader,
  type IdentityRecordResult,
} from "./iphoneIdentity";
import {
  PartnerRelayRejectedError,
  RACE_CMD,
  RaceClient,
  type PacketLogEntry,
  type PeerDestination,
} from "./race";
import { DemoTransport } from "./transport";

const KEYS = IDENTITY_RECORDS.map((r) => r.key);
/** Stored sizes of a fully provisioned unit, in load order. */
const GOOD_LENGTHS = [1, 10, 18, 18, 5, 10, 8, 2];
const ascii = (s: string) => new TextEncoder().encode(s);

// Obviously synthetic identity values: none of them may ever leave the check.
const SECRETS = {
  0xfb01: "TESTSERIAL",
  0xfb17: "TESTLEFTSERIAL0001",
  0xfb18: "TESTRIGHTSERIAL002",
  0xfb19: "TESTBLD\0",
} as const;

const clients: RaceClient[] = [];
afterEach(async () => {
  while (clients.length) await clients.pop()!.close();
});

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
      ["missing", "mode", "model", "records", "unreadable", "verdict"],
    );
    expect(Object.keys(result.connected.records[1]).sort()).toEqual(["id", "key", "length", "state"]);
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
  const calls = { direct: [] as number[], partner: [] as number[] };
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
    readNvkey: async (key) => {
      calls.direct.push(key);
      return give(answer(opts.direct, key));
    },
    getPeerDestination: async () => (opts.peer === undefined ? { type: 5, id: 6 } : opts.peer),
    readPeerNvkey: async (key) => {
      calls.partner.push(key);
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
  it("is offered for Pro 3 V7 TB (S865) and for nothing else", () => {
    expect(iphoneIdentityCheckApplies("S865")).toBe(true);
    for (const other of ["S705", "S605", "S505", "H25", "", null, undefined]) {
      expect(iphoneIdentityCheckApplies(other), String(other)).toBe(false);
    }
    // Through the app's own model detection.
    expect(iphoneIdentityCheckApplies(resolveModel("V310.1.865.10.ULTRA")?.yfyProject)).toBe(true);
    expect(iphoneIdentityCheckApplies(resolveModel("V310.1.865.8")?.yfyProject)).toBe(true);
    expect(iphoneIdentityCheckApplies(resolveModel("V310.1.705.59")?.yfyProject)).toBe(false);
    expect(iphoneIdentityCheckApplies(resolveModel(null)?.yfyProject)).toBe(false);
  });
});
