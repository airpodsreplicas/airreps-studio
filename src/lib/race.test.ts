import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dumpFlashRegion } from "./dumper";
import { inspectH22Layout, MAX_IMAGE_HEADER_ADDR } from "./maxLayout";
import {
  type ByteTransport,
  NVKEY_LATE_REPLY_MS,
  RACE_CMD,
  RACE_TYPE_INDICATION,
  RACE_TYPE_RESPONSE,
  RaceClient,
  type RaceFrame,
  RaceStreamParser,
  buildRaceFrame,
  buildRelayFrame,
} from "./race";

/** A transport that answers nothing by itself: the test decides what arrives and when. */
class ScriptedTransport implements ByteTransport {
  readonly kind = "demo" as const;
  readonly name = "scripted";
  connected = true;
  readonly sent: RaceFrame[] = [];
  private readonly parser = new RaceStreamParser();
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
  private held: Array<() => void> | null = null;
  async write(data: Uint8Array): Promise<void> {
    if (this.held) await new Promise<void>((go) => this.held!.push(go));
    this.sent.push(...this.parser.feed(data));
  }
  /** Make every write wait, as a congested serial or BLE link does, until `release()`. */
  stall(): void {
    this.held = [];
  }
  release(): void {
    const waiting = this.held ?? [];
    this.held = null;
    for (const go of waiting) go();
  }
  async close(): Promise<void> {
    this.connected = false;
    for (const cb of this.discCbs) cb();
  }
  deliver(raw: Uint8Array): void {
    for (const cb of this.dataCbs) cb(raw);
  }
  /** NVKEY ids of the read requests sent so far (direct and relayed), in order. */
  readKeys(): string[] {
    return this.sent.map((f) => {
      const relayed = f.cmd === RACE_CMD.RELAY_PASS_TO_DST;
      const p = relayed ? f.payload.slice(8) : f.payload;
      return `${relayed ? "peer:" : ""}0x${(p[0] | (p[1] << 8)).toString(16)}`;
    });
  }
}

it("keeps flash contents out of logs while preserving bytes for the layout reader", async () => {
  const transport = new ScriptedTransport();
  const client = new RaceClient(transport);
  const logs: string[] = [];
  client.onLog((entry) => logs.push(entry.hex));
  const delivered: Uint8Array[] = [];
  client.onFrame((frame) => delivered.push(frame.payload));
  const page = new Uint8Array(264).fill(0x55);
  transport.deliver(buildRaceFrame(RACE_CMD.STORAGE_PAGE_READ, page, RACE_TYPE_RESPONSE));
  expect(delivered).toEqual([page]);
  expect(logs[0].slice(12)).toBe("xx".repeat(page.length));
  await client.close();
});

const PEER = { type: 5, id: 6 };

it("masks page data on both links without changing transport bytes", async () => {
  const transport = new ScriptedTransport();
  const client = new RaceClient(transport);
  const logs: string[] = [];
  client.onLog((entry) => logs.push(entry.hex));
  const page = new Uint8Array(264).fill(0x55);
  const reply = buildRelayFrame(buildRaceFrame(RACE_CMD.STORAGE_PAGE_READ, page, RACE_TYPE_RESPONSE), PEER);
  reply[1] = RACE_TYPE_INDICATION;
  transport.deliver(reply);
  const write = buildRaceFrame(RACE_CMD.STORAGE_PAGE_PROGRAM, page);
  await client.sendRaw(write);
  await client.sendRaw(buildRelayFrame(write, PEER));
  expect(logs.map((s, i) => s.slice(i === 1 ? 12 : 28))).toEqual(Array(3).fill("xx".repeat(page.length)));
  expect(transport.sent[0].payload).toEqual(page);
  expect(transport.sent[1].payload.slice(8)).toEqual(page);
  await client.close();
});

/** Direct NVKEY read reply: `[len LE16][data]`, with no key in it. */
function nvReply(...data: number[]): Uint8Array {
  return buildRaceFrame(
    RACE_CMD.NVKEY_READ,
    new Uint8Array([data.length & 0xff, data.length >> 8, ...data]),
    RACE_TYPE_RESPONSE,
  );
}

/** The same reply relayed from the partner bud inside a `0x0D01` indication. */
function peerReply(...data: number[]): Uint8Array {
  const inner = nvReply(...data);
  return buildRaceFrame(
    RACE_CMD.RELAY_PASS_TO_DST,
    new Uint8Array([PEER.type, PEER.id, ...inner]),
    RACE_TYPE_INDICATION,
  );
}

const flush = () => vi.advanceTimersByTimeAsync(0);

/** Start a read, then let it give up without ever being answered. */
async function timeOut(read: Promise<unknown>, ms = 1500): Promise<void> {
  const failed = expect(read).rejects.toThrow(/timed out/i);
  await vi.advanceTimersByTimeAsync(ms);
  await failed;
}

describe("H22 diagnostic handoff", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  function page(addr: number, value: number, storage = 0, pages = 1) {
    const payload = new Uint8Array(8 + 256 * pages);
    payload.set([0, storage, 0, 0xea]);
    new DataView(payload.buffer).setUint32(4, addr, true);
    payload.fill(value, 8);
    return buildRaceFrame(RACE_CMD.STORAGE_PAGE_READ, payload, RACE_TYPE_RESPONSE);
  }

  it("reads consecutive pages with the wire headers observed on AB1561M", async () => {
    const transport = new ScriptedTransport();
    const race = new RaceClient(transport);
    const dump = dumpFlashRegion(race, 0, 512, { onProgress: () => {} });
    // Literal headers, synthetic contents. Byte 3 changes independently of the address.
    const first = Uint8Array.of(0, 0, 0, 0xc7, 0, 0, 0, 0);
    const second = Uint8Array.of(0, 0, 0, 0xea, 0, 1, 0, 0);
    const reply = (header: Uint8Array, value: number) => {
      const payload = new Uint8Array(264).fill(value);
      payload.set(header);
      transport.deliver(buildRaceFrame(RACE_CMD.STORAGE_PAGE_READ, payload, RACE_TYPE_RESPONSE));
    };
    await flush();
    reply(first, 0x11);
    await flush();
    expect(transport.sent).toHaveLength(2);
    reply(first, 0x33); // stale duplicate
    reply(second, 0x22);
    expect(await dump).toEqual(new Uint8Array(512).fill(0x11, 0, 256).fill(0x22, 256));
    await race.close();
  });

  it("ignores late diagnostic replies during a subsequent user dump", async () => {
    const transport = new ScriptedTransport();
    const race = new RaceClient(transport);
    const check = inspectH22Layout(race, "152.6.22.131");
    await vi.advanceTimersByTimeAsync(3000);
    transport.deliver(page(0, 0xab)); // late boot reply during the header read
    await flush();
    expect(transport.sent).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(3000 + 5000);
    expect((await check).ok).toBe(false);
    expect(transport.connected).toBe(true);
    const dump = dumpFlashRegion(race, 0x2000, 256, { onProgress: () => {} });
    await flush();
    transport.deliver(page(MAX_IMAGE_HEADER_ADDR, 0xaa));
    transport.deliver(page(0x2000, 0xbb, 1));
    transport.deliver(page(0x2000, 0xcc, 0, 2));
    transport.deliver(page(0x2000, 0xdd));
    expect(await dump).toEqual(new Uint8Array(256).fill(0xdd));
    await race.close();
  });

  it("still reports a short device error at the flash boundary", async () => {
    const transport = new ScriptedTransport();
    const race = new RaceClient(transport);
    const dump = dumpFlashRegion(race, 0x400000, 256, { onProgress: () => {} });
    await flush();
    transport.deliver(buildRaceFrame(RACE_CMD.STORAGE_PAGE_READ, Uint8Array.of(0xfd), RACE_TYPE_RESPONSE));
    await expect(dump).rejects.toThrow(/end of 4 MB flash/);
    await race.close();
  });

  it("retires the client even if both the browser write and close stall", async () => {
    const transport = new ScriptedTransport();
    transport.stall();
    const close = vi.spyOn(transport, "close").mockImplementation(() => new Promise<void>(() => {}));
    const race = new RaceClient(transport);
    const frames = vi.fn();
    race.onFrame(frames);
    await timeOut(inspectH22Layout(race, "152.6.22.131"), 30_000);
    expect(close).toHaveBeenCalledOnce();
    transport.release();
    await flush();
    transport.deliver(page(0, 0xff));
    expect(frames).not.toHaveBeenCalled();
    expect(transport.sent).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("NVKEY read replies are never handed to the wrong read", () => {
  let transport: ScriptedTransport;
  let race: RaceClient;

  beforeEach(() => {
    vi.useFakeTimers();
    transport = new ScriptedTransport();
    race = new RaceClient(transport);
  });
  afterEach(async () => {
    await race.close();
    vi.useRealTimers();
  });

  it("answers each read with its own reply when nothing goes wrong", async () => {
    const a = race.readNvkey(0xf204);
    const b = race.readNvkey(0xe401);
    await flush();
    // Reads are serialised: the second is not sent until the first is answered.
    expect(transport.readKeys()).toEqual(["0xf204"]);
    transport.deliver(nvReply(0x01));
    await flush();
    expect(Array.from((await a)!)).toEqual([0x01]);
    expect(transport.readKeys()).toEqual(["0xf204", "0xe401"]);
    transport.deliver(nvReply(0xaa, 0xbb));
    expect(Array.from((await b)!)).toEqual([0xaa, 0xbb]);
    // One request per read: no extra traffic on a healthy link.
    expect(transport.sent).toHaveLength(2);
  });

  it("drops a late reply that arrives before the next read is sent", async () => {
    await timeOut(race.readNvkey(0xf204));
    transport.deliver(nvReply(0x11)); // the answer to 0xF204, too late
    const b = race.readNvkey(0xe401);
    await flush();
    transport.deliver(nvReply(0x22));
    expect(Array.from((await b)!)).toEqual([0x22]);
    expect(transport.readKeys()).toEqual(["0xf204", "0xe401"]);
  });

  it("does not give a late reply to the read that follows it (out-of-order replay)", async () => {
    await timeOut(race.readNvkey(0xf204));

    const b = race.readNvkey(0xe401);
    let settled = false;
    void b.then(
      () => (settled = true),
      () => (settled = true),
    );
    await flush();
    // The reply to the earlier 0xF204 read turns up now. The old matcher took any
    // NVKEY reply, so 0xE401 would have been reported as 0x11.
    transport.deliver(nvReply(0x11));
    await flush();
    expect(settled).toBe(false);
    // The read is asked again instead, and only then answered.
    expect(transport.readKeys()).toEqual(["0xf204", "0xe401", "0xe401"]);
    transport.deliver(nvReply(0x22));
    expect(Array.from((await b)!)).toEqual([0x22]);

    // The reply to the repeated request is still on its way: it must not leak into
    // the next read either, whether it lands before or after that read is sent.
    const c = race.readNvkey(0xf305);
    await flush();
    transport.deliver(nvReply(0x22));
    await flush();
    transport.deliver(nvReply(0x33));
    expect(Array.from((await c)!)).toEqual([0x33]);
  });

  it("keeps working when the reply to a timed-out read never arrives", async () => {
    await timeOut(race.readNvkey(0xf204));

    // One timeout does not make later reads fail: the read is confirmed with a
    // second request and returns its own value.
    const b = race.readNvkey(0xe401);
    await flush();
    transport.deliver(nvReply(0x22));
    await flush();
    transport.deliver(nvReply(0x22));
    expect(Array.from((await b)!)).toEqual([0x22]);

    // Once the lost reply can no longer arrive, reads are back to one request each.
    await vi.advanceTimersByTimeAsync(1500 + NVKEY_LATE_REPLY_MS + 1);
    const before = transport.sent.length;
    const c = race.readNvkey(0xf305);
    await flush();
    transport.deliver(nvReply(0x33));
    expect(Array.from((await c)!)).toEqual([0x33]);
    expect(transport.sent.length).toBe(before + 1);
  });

  it("keeps the partner relay path separate and equally safe", async () => {
    await timeOut(race.readPeerNvkey(0xf204, PEER), 2500);

    // A read of the connected bud is not held up by the partner's missing reply…
    const direct = race.readNvkey(0xe401);
    await flush();
    transport.deliver(nvReply(0x44));
    expect(Array.from((await direct)!)).toEqual([0x44]);
    expect(transport.readKeys()).toEqual(["peer:0xf204", "0xe401"]);

    // …and a late partner reply is not mistaken for the connected bud's answer, nor
    // for the next partner read.
    const peerRead = race.readPeerNvkey(0xe401, PEER);
    let settled = false;
    void peerRead.then(
      () => (settled = true),
      () => (settled = true),
    );
    await flush();
    transport.deliver(peerReply(0x11)); // late answer to the partner's 0xF204
    await flush();
    expect(settled).toBe(false);
    transport.deliver(peerReply(0x55));
    expect(Array.from((await peerRead)!)).toEqual([0x55]);
    expect(transport.readKeys()).toEqual([
      "peer:0xf204",
      "0xe401",
      "peer:0xe401",
      "peer:0xe401",
    ]);
  });

  it("still relays partner reads and reports a relay rejection", async () => {
    const ok = race.readPeerNvkey(0xf204, PEER);
    await flush();
    transport.deliver(peerReply(0x01, 0x02));
    expect(Array.from((await ok)!)).toEqual([0x01, 0x02]);

    const rejected = race.readPeerNvkey(0xf204, PEER);
    const failed = expect(rejected).rejects.toThrow(/Partner relay rejected/);
    await flush();
    transport.deliver(
      buildRaceFrame(
        RACE_CMD.RELAY_PASS_TO_DST,
        new Uint8Array([0x03]),
        RACE_TYPE_RESPONSE,
      ),
    );
    await failed;

    // A rejected request was never forwarded, so nothing is owed for it.
    const again = race.readPeerNvkey(0xe401, PEER);
    await flush();
    transport.deliver(peerReply(0x09));
    expect(Array.from((await again)!)).toEqual([0x09]);
    expect(transport.sent).toHaveLength(3);
  });

  it("keeps its own reply when a late one arrives in the same chunk", async () => {
    const joined = (...frames: Uint8Array[]) =>
      new Uint8Array(frames.flatMap((f) => Array.from(f)));

    await timeOut(race.readNvkey(0xf204));
    const b = race.readNvkey(0xe401);
    await flush();
    // The late answer to 0xF204 and the answer to 0xE401, delivered as one chunk.
    transport.deliver(joined(nvReply(0x11), nvReply(0x22)));
    expect(Array.from((await b)!)).toEqual([0x22]);
    // The read already has its answer, so it is not sent a second time.
    expect(transport.readKeys()).toEqual(["0xf204", "0xe401"]);

    await timeOut(race.readPeerNvkey(0xf204, PEER), 2500);
    const peer = race.readPeerNvkey(0xe401, PEER);
    await flush();
    transport.deliver(joined(peerReply(0x33), peerReply(0x44)));
    expect(Array.from((await peer)!)).toEqual([0x44]);
    expect(transport.readKeys().slice(2)).toEqual(["peer:0xf204", "peer:0xe401"]);
  });

  it("does not let a stalled write hand its reply to a later read", async () => {
    // The request for 0xF204 is stuck in the transport and the read gives up on it.
    transport.stall();
    await timeOut(race.readNvkey(0xf204));
    expect(transport.sent).toHaveLength(0);
    // Long after the read gave up, the write finally goes out.
    await vi.advanceTimersByTimeAsync(NVKEY_LATE_REPLY_MS + 2000);
    transport.release();
    await flush();
    expect(transport.readKeys()).toEqual(["0xf204"]);

    const next = race.readNvkey(0xe401);
    let settled = false;
    void next.then(
      () => (settled = true),
      () => (settled = true),
    );
    await flush();
    // The earbuds answer the stuck request first. That answer is not for 0xE401.
    transport.deliver(nvReply(0x11));
    await flush();
    expect(settled).toBe(false);
    transport.deliver(nvReply(0x22));
    expect(Array.from((await next)!)).toEqual([0x22]);
  });

  it("fails the waiting read when the link drops", async () => {
    const read = race.readNvkey(0xf204);
    const failed = expect(read).rejects.toThrow(/disconnected|closed/i);
    await flush();
    await transport.close();
    await failed;
  });
});
