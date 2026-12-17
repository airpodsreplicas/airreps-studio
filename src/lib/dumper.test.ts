import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildDualCupDumpFilename,
  dumpFlashRegion,
  getDumpPresetsForDevice,
  planDualCupDump,
  RACE_STORAGE_READ_PAGE,
} from "./dumper";
import {
  buildRaceFrame,
  RACE_CMD,
  RACE_TYPE_INDICATION,
  RACE_TYPE_RESPONSE,
  RaceClient,
  type ByteTransport,
  type PeerDestination,
} from "./race";

/** Minimal in-memory transport for scripting wire-level RACE direct & relay replies. */
class ScriptedTransport implements ByteTransport {
  readonly kind = "demo" as const;
  readonly name = "scripted";
  readonly sent: Uint8Array[] = [];
  private dataCbs = new Set<(chunk: Uint8Array) => void>();
  private discCbs = new Set<() => void>();
  connected = true;

  onData(cb: (chunk: Uint8Array) => void) {
    this.dataCbs.add(cb);
    return () => this.dataCbs.delete(cb);
  }
  onDisconnect(cb: () => void) {
    this.discCbs.add(cb);
    return () => this.discCbs.delete(cb);
  }
  async write(data: Uint8Array) {
    this.sent.push(new Uint8Array(data));
  }
  async close() {
    this.connected = false;
    for (const cb of this.discCbs) cb();
  }
  deliver(frame: Uint8Array) {
    for (const cb of this.dataCbs) cb(frame);
  }
}

const flush = async () => {
  for (let i = 0; i < 6; i++) await Promise.resolve();
};

/** Build a hardware-true 0x0403 reply: [status, storage, meta0, meta1, addrLE(4), data(256*pages)]. */
function pageFrame(
  addr: number,
  fillByte: number,
  options: { storage?: number; pages?: number; status?: number; meta?: [number, number] } = {},
): Uint8Array {
  const storage = options.storage ?? 0;
  const pages = options.pages ?? 1;
  const status = options.status ?? 0;
  const [m0, m1] = options.meta ?? [0x00, 0xea];
  const payload = new Uint8Array(8 + 256 * pages);
  payload.set([status, storage, m0, m1]);
  new DataView(payload.buffer).setUint32(4, addr, true);
  payload.fill(fillByte, 8);
  return buildRaceFrame(RACE_STORAGE_READ_PAGE, payload, RACE_TYPE_RESPONSE);
}

/** Wrap an inner RACE frame as a relayed partner indication (`0x0D01`). */
function relayedFrame(peer: PeerDestination, innerFrame: Uint8Array): Uint8Array {
  const out = new Uint8Array(2 + innerFrame.length);
  out[0] = peer.type & 0xff;
  out[1] = peer.id & 0xff;
  out.set(innerFrame, 2);
  return buildRaceFrame(RACE_CMD.RELAY_PASS_TO_DST, out, RACE_TYPE_INDICATION);
}

describe("firmware dumper", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("selects the 4 MB preset for H25", () => {
    const presets = getDumpPresetsForDevice(
      "H25_cc ultra max AB1562AE",
      "V310.6.25.13",
    );
    expect(presets.find((p) => p.id === "full-4mb")?.length).toBe(0x400000);
  });

  it("reads the agent chip directly and ignores stale/wrong replies including relayed partner pages", async () => {
    const transport = new ScriptedTransport();
    const race = new RaceClient(transport);
    const partnerPeer: PeerDestination = { type: 5, id: 6 };
    const progress: number[] = [];

    const dump = dumpFlashRegion(race, 0x1000, 512, {
      onProgress: (p) => progress.push(p.percent),
    });

    await flush();
    // Stale page from partner cup over relay, wrong address, wrong storage, wrong length
    transport.deliver(relayedFrame(partnerPeer, pageFrame(0x1000, 0xaa)));
    transport.deliver(pageFrame(0x0f00, 0xbb));
    transport.deliver(pageFrame(0x1000, 0xcc, { storage: 1 }));
    transport.deliver(pageFrame(0x1000, 0xdd, { pages: 2 }));
    // Matching first page
    transport.deliver(pageFrame(0x1000, 0x11, { meta: [0x01, 0x00] }));

    await flush();
    // Duplicate of first page before second page arrives
    transport.deliver(pageFrame(0x1000, 0xee));
    transport.deliver(pageFrame(0x1100, 0x22, { meta: [0x00, 0xc7] }));

    const out = await dump;
    expect(out).toEqual(new Uint8Array(512).fill(0x11, 0, 256).fill(0x22, 256));
    expect(transport.sent).toHaveLength(2);
    expect(progress.at(-1)).toBe(100);
    await race.close();
  });

  it("reads the partner chip via 0x0D01 relay and rejects stale pages from the agent, another peer, or wrong address/storage/length", async () => {
    const transport = new ScriptedTransport();
    const race = new RaceClient(transport);
    const partnerPeer: PeerDestination = { type: 5, id: 6 };
    const otherPeer: PeerDestination = { type: 5, id: 9 };

    const dump = dumpFlashRegion(race, 0x2000, 512, {
      peer: partnerPeer,
      onProgress: () => {},
    });

    await flush();
    // Stale direct reply from the agent cup for the same address
    transport.deliver(pageFrame(0x2000, 0x99));
    // Stale relayed reply from a different peer destination
    transport.deliver(relayedFrame(otherPeer, pageFrame(0x2000, 0x88)));
    // Stale relayed replies from the right peer with wrong address, storage, or length
    transport.deliver(relayedFrame(partnerPeer, pageFrame(0x1f00, 0x77)));
    transport.deliver(relayedFrame(partnerPeer, pageFrame(0x2000, 0x66, { storage: 1 })));
    transport.deliver(relayedFrame(partnerPeer, pageFrame(0x2000, 0x55, { pages: 2 })));
    // Matching partner first page
    transport.deliver(relayedFrame(partnerPeer, pageFrame(0x2000, 0x33)));

    await flush();
    // Stale duplicate of 0x2000, stale direct reply for 0x2100, then matching partner second page
    transport.deliver(relayedFrame(partnerPeer, pageFrame(0x2000, 0xee)));
    transport.deliver(pageFrame(0x2100, 0xdd));
    transport.deliver(relayedFrame(partnerPeer, pageFrame(0x2100, 0x44)));

    const out = await dump;
    expect(out).toEqual(new Uint8Array(512).fill(0x33, 0, 256).fill(0x44, 256));
    expect(transport.sent).toHaveLength(2);
    await race.close();
  });

  it("reports a partner relay rejection without hanging", async () => {
    const transport = new ScriptedTransport();
    const race = new RaceClient(transport);
    const peer: PeerDestination = { type: 5, id: 6 };

    const dump = dumpFlashRegion(race, 0x2000, 256, {
      peer,
      onProgress: () => {},
    });
    await flush();
    transport.deliver(
      buildRaceFrame(RACE_CMD.RELAY_PASS_TO_DST, Uint8Array.of(0x01), RACE_TYPE_RESPONSE),
    );
    await expect(dump).rejects.toThrow(/Partner relay rejected/i);
    await race.close();
  });

  it("surfaces a short non-zero status on both direct and relayed reads without copying data", async () => {
    const transport = new ScriptedTransport();
    const race = new RaceClient(transport);
    const peer: PeerDestination = { type: 5, id: 6 };

    const directDump = dumpFlashRegion(race, 0x400000, 256, { onProgress: () => {} });
    await flush();
    transport.deliver(
      buildRaceFrame(RACE_STORAGE_READ_PAGE, Uint8Array.of(0xfd), RACE_TYPE_RESPONSE),
    );
    await expect(directDump).rejects.toThrow(/0x400000.*0xFD.*4 MB/i);

    const partnerDump = dumpFlashRegion(race, 0x400000, 256, {
      peer,
      targetLabel: "right chip",
      onProgress: () => {},
    });
    await flush();
    transport.deliver(
      relayedFrame(
        peer,
        buildRaceFrame(RACE_STORAGE_READ_PAGE, Uint8Array.of(0xfd), RACE_TYPE_RESPONSE),
      ),
    );
    await expect(partnerDump).rejects.toThrow(/right chip.*0x400000.*0xFD.*4 MB/i);
    await race.close();
  });
});

describe("dual-cup H25 dump planning and filenames", () => {
  const peer: PeerDestination = { type: 5, id: 6 };

  it("refuses to dump when the connected cup side is unknown", () => {
    expect(
      planDualCupDump({
        agentSide: null,
        partnerPeer: peer,
        dumpLeft: true,
        dumpRight: true,
      }),
    ).toEqual({ ok: false, reason: "unknown-side" });
  });

  it("refuses when no side is selected", () => {
    expect(
      planDualCupDump({
        agentSide: "left",
        partnerPeer: peer,
        dumpLeft: false,
        dumpRight: false,
      }),
    ).toEqual({ ok: false, reason: "no-selection" });
  });

  it("refuses when the partner side is selected without a linked partner, but allows dumping the connected cup alone", () => {
    expect(
      planDualCupDump({
        agentSide: "left",
        partnerPeer: null,
        dumpLeft: true,
        dumpRight: true,
      }),
    ).toEqual({ ok: false, reason: "missing-partner", missingSide: "right" });

    expect(
      planDualCupDump({
        agentSide: "left",
        partnerPeer: null,
        dumpLeft: false,
        dumpRight: true,
      }),
    ).toEqual({ ok: false, reason: "missing-partner", missingSide: "right" });

    expect(
      planDualCupDump({
        agentSide: "left",
        partnerPeer: null,
        dumpLeft: true,
        dumpRight: false,
      }),
    ).toEqual({
      ok: true,
      steps: [{ side: "left", isPartner: false }],
    });
  });

  it("maps agent directly and opposite side over relay for both left and right agents", () => {
    expect(
      planDualCupDump({
        agentSide: "left",
        partnerPeer: peer,
        dumpLeft: true,
        dumpRight: true,
      }),
    ).toEqual({
      ok: true,
      steps: [
        { side: "left", isPartner: false },
        { side: "right", isPartner: true, peer },
      ],
    });

    expect(
      planDualCupDump({
        agentSide: "right",
        partnerPeer: peer,
        dumpLeft: true,
        dumpRight: true,
      }),
    ).toEqual({
      ok: true,
      steps: [
        { side: "left", isPartner: true, peer },
        { side: "right", isPartner: false },
      ],
    });
  });

  it("formats FOTA-style side-aware dump filenames with a _dump marker", () => {
    expect(
      buildDualCupDumpFilename({
        fotaCompany: "H25_cc ultra max",
        fotaModule: "AB1562AE_H25",
        firmwareVersion: "V310.6.25.13",
        side: "left",
        presetId: "full-4mb",
      }),
    ).toBe("H25_cc ultra max_AB1562AE_V310.6.25.13_left_full-4mb_dump.bin");

    expect(
      buildDualCupDumpFilename({
        fotaCompany: null,
        fotaModule: null,
        firmwareVersion: null,
        side: "right",
        presetId: "nvdm-config",
      }),
    ).toBe("H25_AB1562AE_unknown_right_nvdm-config_dump.bin");
  });
});
