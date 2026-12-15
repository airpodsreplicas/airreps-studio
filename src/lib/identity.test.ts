import { describe, expect, it, vi } from "vitest";
import { RaceClient, RACE_CMD, buildRaceFrame, fromHex, parseNvkeyPayload } from "./race";
import { DemoTransport } from "./transport";
import { parseYfySettings, YfyDevice, YFY_NVKEY } from "./yfy";

function setup() {
  const transport = new DemoTransport("865.10");
  const race = new RaceClient(transport);
  return { transport, race, dev: new YfyDevice(race) };
}

describe("TB identity read-back", () => {
  it("finds a stale partner name, repairs only that copy and verifies all six", async () => {
    const { transport, dev, race } = setup();
    transport.peerNvkeys.set(YFY_NVKEY.APPLE_NAME, new TextEncoder().encode("cc ultimate"));
    expect((await dev.handshakeAndRead()).info.nameMismatch).toBe(true);
    const local = vi.spyOn(race, "writeNvkey");
    const relay = vi.spyOn(race, "relayFrame");
    expect(await dev.setBluetoothName("AirPods Pro 3")).toBe(true);
    expect(local).not.toHaveBeenCalled();
    expect(relay.mock.calls.filter((args) => args[2] === RACE_CMD.NVKEY_WRITE)).toHaveLength(1);
    expect((await dev.handshakeAndRead()).info.nameMismatch).toBe(false);
    await race.close();
  });

  it("counts UTF-8 bytes and round trips a non-ASCII name", async () => {
    const { dev, race } = setup();
    await dev.handshakeAndRead();
    await expect(dev.setBluetoothName("ø".repeat(17))).rejects.toThrow("UTF-8");
    await expect(dev.setBluetoothName("a\0b")).rejects.toThrow("null");
    const name = "ø".repeat(16);
    await dev.setBluetoothName(name);
    const { records } = await dev.readNameRecords();
    expect(records).toHaveLength(3);
    for (const r of records) expect([r.agent, r.partner]).toEqual([name, name]);
    await race.close();
  });

  it("fails when a relayed write gets an ACK but the partner retains the old value", async () => {
    const { dev, race } = setup();
    await dev.handshakeAndRead();
    const relay = race.relayFrame.bind(race);
    vi.spyOn(race, "relayFrame").mockImplementation(async (...args) =>
      args[2] === RACE_CMD.NVKEY_WRITE ? null : relay(...args));
    await expect(dev.setBluetoothName("New name")).rejects.toThrow("partner");
    await race.close();
  });

  it("refuses a rename before handshake or without a partner", async () => {
    const { dev, race } = setup();
    await expect(dev.setBluetoothName("Pods")).rejects.toThrow("compatibility");
    await dev.handshakeAndRead();
    vi.spyOn(race, "getPeerDestination").mockResolvedValue(null);
    const write = vi.spyOn(race, "writeNvkey");
    await expect(dev.setBluetoothName("Pods")).rejects.toThrow("Both earbuds");
    expect(write).not.toHaveBeenCalled();
    await race.close();
  });

  it("rejects a truncated read or a failed nested write response", async () => {
    expect(parseNvkeyPayload(fromHex("04006162"))).toBeNull();
    const { race } = setup();
    const payload = fromHex("0506055b0300010a01");
    vi.spyOn(race, "request").mockResolvedValueOnce({
      cmd: RACE_CMD.RELAY_PASS_TO_DST, type: 0x5d, payload,
      raw: buildRaceFrame(RACE_CMD.RELAY_PASS_TO_DST, payload, 0x5d),
    });
    await expect(race.relayFrame(fromHex("055a0500010a013961"), { type: 5, id: 6 },
      RACE_CMD.NVKEY_WRITE)).rejects.toThrow("Partner rejected");
    await race.close();
  });
});

describe("TB switching", () => {
  it("reports actual 865.10 settings as unknown multipoint and smart mode", () => {
    const settings = parseYfySettings(fromHex(
      "0a010000020102020102500001010101014b4b2001000101000000ffffff01ffff0200ffff0000"));
    expect(settings).toMatchObject({ empEnabled: null, empSwitchSupported: false,
      empModeSupported: true, empMode: "smart" });
  });

  it("blocks an unavailable switch but verifies mode changes independently", async () => {
    const { dev, race } = setup();
    await dev.handshakeAndRead();
    await expect(dev.setEmpMultipoint(true)).rejects.toThrow("does not expose");
    expect((await dev.setEmpMode("normal")).empMode).toBe("normal");
    await race.close();
  });
});

describe("Lab NVKEY write relay", () => {
  it("reads the partner back after a relayed write and reports what it holds", async () => {
    const { transport, dev, race } = setup();
    await dev.handshakeAndRead();
    const serial = new TextEncoder().encode("D499MQFGQ1");
    expect(await dev.writeCustomNvkey(YFY_NVKEY.SERIAL_MAIN, serial, true)).toEqual({
      ok: true,
      partner: "verified",
    });
    expect(transport.peerNvkeys.get(YFY_NVKEY.SERIAL_MAIN)).toEqual(serial);

    // The relay is ACKed but the partner keeps its old value.
    const relay = race.relayFrame.bind(race);
    const spy = vi.spyOn(race, "relayFrame").mockImplementation(async (...args) =>
      args[2] === RACE_CMD.NVKEY_WRITE ? null : relay(...args));
    expect(await dev.writeCustomNvkey(YFY_NVKEY.SERIAL_MAIN, new Uint8Array([1]), true)).toEqual({
      ok: true,
      partner: "mismatch",
    });
    spy.mockRestore();

    // Relay off: the partner is not touched.
    const before = transport.peerNvkeys.get(YFY_NVKEY.SERIAL_MAIN);
    expect(await dev.writeCustomNvkey(YFY_NVKEY.SERIAL_MAIN, serial, false)).toEqual({
      ok: true,
      partner: "not-relayed",
    });
    expect(transport.peerNvkeys.get(YFY_NVKEY.SERIAL_MAIN)).toEqual(before);

    vi.spyOn(race, "getPeerDestination").mockResolvedValue(null);
    expect((await dev.writeCustomNvkey(YFY_NVKEY.SERIAL_MAIN, serial, true)).partner).toBe("no-partner");
    await race.close();
  });
});
