import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type ByteTransport,
  NVKEY_LATE_REPLY_MS,
  RACE_CMD,
  RACE_TYPE_RESPONSE,
  RaceClient,
  buildRaceFrame,
  toHex,
} from "../lib/race";
import { SessionLog, type RawLogEntry } from "./sessionLog";

/**
 * The RACE client and the report log each handle an NVKEY reply that arrives after its
 * read gave up. The client drops it and asks the next read again; the log masks every
 * reply it cannot tie to a safe key. These tests run the two together, wired the way
 * `session.tsx` wires them, so a change to one cannot quietly undo the other.
 */

/** A transport that answers nothing by itself: the test decides what arrives and when. */
class ScriptedTransport implements ByteTransport {
  readonly kind = "demo" as const;
  readonly name = "scripted";
  connected = true;
  writes = 0;
  private readonly dataCbs = new Set<(c: Uint8Array) => void>();
  private readonly discCbs = new Set<() => void>();

  onData(cb: (c: Uint8Array) => void): () => void {
    this.dataCbs.add(cb);
    return () => this.dataCbs.delete(cb);
  }
  onDisconnect(cb: () => void): () => void {
    this.discCbs.add(cb);
    return () => this.discCbs.delete(cb);
  }
  async write(): Promise<void> {
    this.writes += 1;
  }
  async close(): Promise<void> {
    this.connected = false;
    for (const cb of this.discCbs) cb();
  }
  deliver(raw: Uint8Array): void {
    for (const cb of this.dataCbs) cb(raw);
  }
}

const SERIAL = "H3KJX2ABCDK7";
const FIRMWARE = "V310.1.865.8";
const SERIAL_KEY = 0xfb01;
const FIRMWARE_KEY = 0xfc06;

const ascii = (s: string) => new TextEncoder().encode(s);
const text = (b: Uint8Array | null) => new TextDecoder().decode(b ?? new Uint8Array());

/** Direct NVKEY read reply: `[len LE16][data]`, with no key in it. */
function nvReply(value: string): Uint8Array {
  const data = ascii(value);
  return buildRaceFrame(
    RACE_CMD.NVKEY_READ,
    new Uint8Array([data.length & 0xff, data.length >> 8, ...data]),
    RACE_TYPE_RESPONSE,
  );
}

/** The part of a logged frame that a report would show. */
function visibleHex(e: RawLogEntry): string {
  const hex = e.hex ?? "";
  return e.maskFrom === undefined ? hex : hex.slice(0, e.maskFrom * 2);
}

const flush = () => vi.advanceTimersByTimeAsync(0);

describe("late NVKEY replies: the RACE client and the report log together", () => {
  let transport: ScriptedTransport;
  let race: RaceClient;
  let log: SessionLog;

  beforeEach(() => {
    vi.useFakeTimers();
    transport = new ScriptedTransport();
    race = new RaceClient(transport);
    log = new SessionLog();
    race.onLog((e) => log.packet({ ...e, proto: "race" }));
  });
  afterEach(async () => {
    await race.close();
    vi.useRealTimers();
  });

  async function serialReadTimesOut(): Promise<void> {
    const failed = expect(race.readNvkey(SERIAL_KEY)).rejects.toThrow(/timed out/i);
    await vi.advanceTimersByTimeAsync(1500);
    await failed;
  }

  function expectNoSerialInReport(): void {
    const serialHex = toHex(ascii(SERIAL)).toLowerCase();
    for (const e of log.snapshot()) {
      expect(visibleHex(e)).not.toContain(serialHex);
      if (e.dir === "rx") expect(e.maskFrom).toBe(8);
    }
  }

  it("keeps a late serial reply out of the next read and out of the report", async () => {
    await serialReadTimesOut();

    // Studio moves on to the firmware version, and only then the serial turns up.
    const firmware = race.readNvkey(FIRMWARE_KEY);
    await flush();
    transport.deliver(nvReply(SERIAL));
    await flush();
    // The client does not take it as the firmware version: it asks again.
    expect(transport.writes).toBe(3);
    transport.deliver(nvReply(FIRMWARE));
    expect(text(await firmware)).toBe(FIRMWARE);
    // The reply to the repeated request arrives last.
    transport.deliver(nvReply(FIRMWARE));
    await flush();

    // The repeated request is logged like any other, so the log's own count of
    // requests and replies still lines up and the serial stays masked.
    expectNoSerialInReport();
    // Nothing is remembered as an identifier: one of the masked replies was the
    // firmware version, and blanking that everywhere would cost the report a key field.
    expect(log.knownIdentifiers().serials).toEqual([]);

    // Once every reply is accounted for, a read is one request again and its reply
    // is shown in the report.
    const before = transport.writes;
    const again = race.readNvkey(FIRMWARE_KEY);
    await flush();
    transport.deliver(nvReply(FIRMWARE));
    expect(text(await again)).toBe(FIRMWARE);
    expect(transport.writes).toBe(before + 1);
    const last = log.snapshot().at(-1)!;
    expect(last.dir).toBe("rx");
    expect(last.maskFrom).toBeUndefined();
    expect(visibleHex(last)).toContain(toHex(ascii(FIRMWARE)).toLowerCase());
  });

  it("stays masked while a lost serial reply could still arrive, then recovers", async () => {
    await serialReadTimesOut();

    // The serial reply never comes. The client confirms the next read with a second
    // request; the log cannot tell whose replies these are, so it shows neither.
    const firmware = race.readNvkey(FIRMWARE_KEY);
    await flush();
    transport.deliver(nvReply(FIRMWARE));
    await flush();
    transport.deliver(nvReply(FIRMWARE));
    expect(text(await firmware)).toBe(FIRMWARE);
    expectNoSerialInReport();
    expect(log.knownIdentifiers().serials).toEqual([]);

    // The serial arrives at last, while the client still has the read on its books:
    // it is dropped there and masked here.
    const later = race.readNvkey(FIRMWARE_KEY);
    await flush();
    transport.deliver(nvReply(SERIAL));
    await flush();
    transport.deliver(nvReply(FIRMWARE));
    expect(text(await later)).toBe(FIRMWARE);
    transport.deliver(nvReply(FIRMWARE));
    await flush();
    expectNoSerialInReport();

    // After both windows have passed, reads are visible again.
    await vi.advanceTimersByTimeAsync(1500 + NVKEY_LATE_REPLY_MS + 15_000);
    const fresh = race.readNvkey(FIRMWARE_KEY);
    await flush();
    transport.deliver(nvReply(FIRMWARE));
    expect(text(await fresh)).toBe(FIRMWARE);
    expect(log.snapshot().at(-1)?.maskFrom).toBeUndefined();
  });
});
