import { describe, expect, it } from "vitest";
import { buildRaceFrame, buildReadNvkeyFrame, buildRelayFrame, buildWriteNvkeyFrame, RACE_CMD, RACE_TYPE_RESPONSE, toHex } from "../lib/race";
import { SESSION_ERROR_CAPACITY, SESSION_LOG_CAPACITY, SessionLog, isSafeNvkey, type PacketInput } from "./sessionLog";

const ascii = (s: string) => new TextEncoder().encode(s);

function race(dir: "tx" | "rx", frame: Uint8Array, ts = 1000): PacketInput {
  return { ts, dir, cmd: frame[4] | (frame[5] << 8), hex: toHex(frame), proto: "race" };
}

function nvkeyReply(data: Uint8Array): Uint8Array {
  const payload = new Uint8Array(2 + data.length);
  payload[0] = data.length & 0xff;
  payload[1] = data.length >> 8;
  payload.set(data, 2);
  return buildRaceFrame(RACE_CMD.NVKEY_READ, payload, RACE_TYPE_RESPONSE);
}

describe("SessionLog ring buffer", () => {
  it("is bounded and drops the oldest entries first", () => {
    const log = new SessionLog();
    for (let i = 0; i < SESSION_LOG_CAPACITY + 50; i++) log.event("tick", String(i));
    const entries = log.snapshot();
    expect(entries).toHaveLength(SESSION_LOG_CAPACITY);
    expect(entries[0].text).toBe("50");
    expect(entries.at(-1)?.text).toBe(String(SESSION_LOG_CAPACITY + 49));
  });

  it("keeps a separate short list of errors and clips long messages", () => {
    const log = new SessionLog();
    for (let i = 0; i < SESSION_ERROR_CAPACITY + 5; i++) log.error("toast", `boom ${i}`);
    log.error("window.error", "x".repeat(5000));
    const errors = log.errorsSnapshot();
    expect(errors).toHaveLength(SESSION_ERROR_CAPACITY);
    expect(errors.at(-1)?.message.length).toBe(600);
    expect(log.snapshot().at(-1)?.kind).toBe("error");
  });

  it("snapshots are copies", () => {
    const log = new SessionLog();
    log.event("a");
    log.snapshot()[0].tag = "mutated";
    expect(log.snapshot()[0].tag).toBe("a");
  });

  it("folds byte-identical polling frames into one line with a count", () => {
    const log = new SessionLog();
    const tx = buildRaceFrame(RACE_CMD.GET_BATTERY);
    const rx = buildRaceFrame(RACE_CMD.GET_BATTERY, new Uint8Array([0, 80]), RACE_TYPE_RESPONSE);
    for (let i = 0; i < 20; i++) {
      log.packet(race("tx", tx, i));
      log.packet(race("rx", rx, i));
    }
    const entries = log.snapshot();
    expect(entries).toHaveLength(2);
    expect(entries[0].repeat).toBe(19);
    expect(entries[0].ts).toBe(19);
  });

  it("folds bulk firmware traffic so it cannot evict the handshake", () => {
    const log = new SessionLog();
    log.event("connect.start", "webserial airoha");
    for (const key of [0xfc06, 0xfb02, 0xe440]) {
      log.packet(race("tx", buildReadNvkeyFrame(key)));
      log.packet(race("rx", nvkeyReply(ascii("V310.1.865.8"))));
    }
    for (let page = 0; page < 3000; page++) {
      const body = new Uint8Array(262).fill(page & 0xff);
      new DataView(body.buffer).setUint32(2, page * 256, true);
      log.packet(race("tx", buildRaceFrame(RACE_CMD.STORAGE_PAGE_PROGRAM, body)));
      const ack = new Uint8Array(6);
      new DataView(ack.buffer).setUint32(2, page * 256, true);
      log.packet(race("rx", buildRaceFrame(RACE_CMD.STORAGE_PAGE_PROGRAM, ack, RACE_TYPE_RESPONSE)));
    }
    const entries = log.snapshot();
    expect(entries.length).toBeLessThan(40);
    expect(entries[0].tag).toBe("connect.start");
    const pages = entries.filter((e) => e.cmd === RACE_CMD.STORAGE_PAGE_PROGRAM);
    expect(pages.reduce((n, e) => n + 1 + (e.repeat ?? 0), 0)).toBe(6000);
    // Distinct handshake reads are all still there.
    expect(entries.filter((e) => e.cmd === RACE_CMD.NVKEY_READ && e.dir === "tx")).toHaveLength(3);
  });

  it("does not fold across an event, so the order of what happened is kept", () => {
    const log = new SessionLog();
    const tx = buildRaceFrame(RACE_CMD.GET_BATTERY);
    log.packet(race("tx", tx));
    log.error("toast", "Write failed");
    log.packet(race("tx", tx));
    expect(log.snapshot().map((e) => e.kind)).toEqual(["packet", "error", "packet"]);
  });

  it("stores at most 512 bytes of a frame but remembers its real length", () => {
    const log = new SessionLog();
    log.packet(race("tx", buildRaceFrame(RACE_CMD.STORAGE_PAGE_PROGRAM, new Uint8Array(2000))));
    const [entry] = log.snapshot();
    expect(entry.len).toBe(2006);
    expect(entry.hex).toHaveLength(1024);
  });
});

describe("SessionLog identity-frame classification", () => {
  it("knows which NVKEYs are safe to show", () => {
    expect(isSafeNvkey(0xfc06)).toBe(true); // firmware version
    expect(isSafeNvkey(0xe440)).toBe(true); // audio block
    expect(isSafeNvkey(0xfb01)).toBe(false); // serial
    expect(isSafeNvkey(0xfb17)).toBe(false);
    expect(isSafeNvkey(0xf203)).toBe(false); // Bluetooth name
    expect(isSafeNvkey(0x3901)).toBe(false);
    expect(isSafeNvkey(0x1234)).toBe(false); // unknown: masked by default
  });

  it("masks the reply to a serial NVKEY read but not to a firmware-version read", () => {
    const log = new SessionLog();
    log.packet(race("tx", buildReadNvkeyFrame(0xfc06)));
    log.packet(race("rx", nvkeyReply(ascii("V310.1.865.8"))));
    log.packet(race("tx", buildReadNvkeyFrame(0xfb01)));
    log.packet(race("rx", nvkeyReply(ascii("H3KJX2ABCDK7"))));
    const [, fwReply, serialRequest, serialReply] = log.snapshot();
    expect(fwReply.maskFrom).toBeUndefined();
    expect(serialRequest.maskFrom).toBeUndefined();
    // Header (6) + length field (2) stay visible, the value does not.
    expect(serialReply.maskFrom).toBe(8);
  });

  it("masks an NVKEY reply it cannot match to a request", () => {
    const log = new SessionLog();
    log.packet(race("rx", nvkeyReply(ascii("H3KJX2ABCDK7"))));
    expect(log.snapshot()[0].maskFrom).toBe(8);
  });

  it("masks serial and name writes after the key id", () => {
    const log = new SessionLog();
    log.packet(race("tx", buildWriteNvkeyFrame(0xfb01, ascii("NEWSERIAL01"))));
    log.packet(race("tx", buildWriteNvkeyFrame(0xf203, ascii("Maria's AirPods"))));
    log.packet(race("tx", buildWriteNvkeyFrame(0xe440, new Uint8Array([1, 2, 3, 4]))));
    const [serial, name, latency] = log.snapshot();
    expect(serial.maskFrom).toBe(8);
    expect(name.maskFrom).toBe(8);
    expect(latency.maskFrom).toBeUndefined();
  });

  it("follows frames relayed to the partner bud", () => {
    const log = new SessionLog();
    const peer = { type: 5, id: 6 };
    log.packet(race("tx", buildRelayFrame(buildReadNvkeyFrame(0xfb18), peer)));
    const inner = nvkeyReply(ascii("RIGHTSERIAL9"));
    const relayed = new Uint8Array(2 + inner.length);
    relayed.set([5, 6]);
    relayed.set(inner, 2);
    log.packet(race("rx", buildRaceFrame(RACE_CMD.RELAY_PASS_TO_DST, relayed, 0x5d)));
    log.packet(race("tx", buildRelayFrame(buildWriteNvkeyFrame(0xfb01, ascii("NEWSERIAL01")), peer)));
    const [request, reply, write] = log.snapshot();
    expect(request.maskFrom).toBeUndefined();
    // outer header 6 + destination 2 + inner header 6 + length 2
    expect(reply.maskFrom).toBe(16);
    expect(write.maskFrom).toBe(16);
  });

  it("masks Huilian address, device-id, serial and name frames", () => {
    const log = new SessionLog();
    const frame = (cmd: number, data: number[]) => ({
      ts: 1,
      dir: "rx" as const,
      cmd,
      hex: toHex(new Uint8Array([cmd >> 8, cmd & 0xff, data.length, ...data])),
      proto: "huilian" as const,
    });
    log.packet(frame(0xc006, [0xaa, 0xbb, 0xcc, 0xdd, 0xee, 0x4f]));
    log.packet(frame(0xc051, Array.from(ascii("HLSERIAL001"))));
    log.packet(frame(0xc054, Array.from(ascii("Maria's AirPods"))));
    log.packet(frame(0xc064, Array.from(ascii("New Name"))));
    log.packet(frame(0xc009, [100, 90, 50]));
    const entries = log.snapshot();
    expect(entries.slice(0, 4).map((e) => e.maskFrom)).toEqual([3, 3, 3, 3]);
    expect(entries[4].maskFrom).toBeUndefined();
  });

  it("masks HR serial, name and address-tag lines", () => {
    const log = new SessionLog();
    const line = (text: string, dir: "tx" | "rx" = "rx") => ({
      ts: 1,
      dir,
      cmd: 0x4154,
      hex: toHex(ascii(text)),
      proto: "hr" as const,
    });
    log.packet(line("SN=CASE0001"));
    log.packet(line("AT+SNL=LEFT0001\r\n", "tx"));
    log.packet(line("CA=Maria's AirPods"));
    log.packet(line("CB=05,A1B2C3"));
    log.packet(line("CC=80,75,60"));
    log.packet(line("AT+SN\r\n", "tx"));
    const [sn, snl, name, cb, battery, query] = log.snapshot();
    expect(sn.maskFrom).toBe(3);
    expect(snl.maskFrom).toBe("AT+SNL=".length);
    expect(name.maskFrom).toBe(3);
    expect(cb.maskFrom).toBe("CB=05,".length);
    expect(battery.maskFrom).toBeUndefined();
    expect(query.maskFrom).toBeUndefined();
  });

  it("remembers every identifier it was told about, including replaced ones", () => {
    const log = new SessionLog();
    log.noteIdentifiers({ serials: ["OLDSERIAL01", null, ""], addresses: ["AA:BB:CC:DD:EE:4F"] });
    log.noteIdentifiers({ serials: ["NEWSERIAL02"], names: ["Maria's AirPods"] });
    expect(log.knownIdentifiers()).toEqual({
      addresses: ["AA:BB:CC:DD:EE:4F"],
      serials: ["OLDSERIAL01", "NEWSERIAL02"],
      names: ["Maria's AirPods"],
    });
    log.clear();
    // Clearing the timeline must not forget what has to stay masked.
    expect(log.knownIdentifiers().serials).toHaveLength(2);
  });
});
