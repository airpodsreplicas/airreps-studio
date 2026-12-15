import { describe, expect, it } from "vitest";
import type { HuilianClient } from "./huilian";
import {
  HUILIAN_FLASH_READ_CHUNK_SIZE,
  dumpHuilianFirmware,
  huilianDumpDeviceId,
  type HuilianDumpMode,
} from "./huilianFota";
import { PartialDumpStore } from "./partialDump";

/** A simulated unit: 2 MB of SPI flash with a partition table at 0x3000. */
function makeUnit(seed: number, opts: { otapLength?: number } = {}): Uint8Array {
  const flash = new Uint8Array(2 * 1024 * 1024);
  let x = seed >>> 0 || 1;
  for (let i = 0; i < flash.length; i++) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    flash[i] = x & 0xff;
  }
  writeTable(flash, [
    { tag: "FIRM", offset: 0x4000, length: 0x2000 },
    { tag: "TONE", offset: 0x6000, length: 0x200 },
    { tag: "EQ2P", offset: 0x7000, length: 0x400 },
    { tag: "OTAP", offset: 0x1d2000, length: opts.otapLength ?? 0x28d50 },
    { tag: "PSMP", offset: 0x1fc000, length: 0x4000 },
  ]);
  return flash;
}

function writeTable(
  flash: Uint8Array,
  parts: Array<{ tag: string; offset: number; length: number }>,
) {
  const buf = new Uint8Array(Math.max(200, (parts.length + 1) * 16));
  const dv = new DataView(buf.buffer);
  dv.setUint32(0, parts.length, true);
  dv.setUint32(4, 261118, true);
  parts.forEach((p, idx) => {
    const off = (idx + 1) * 16;
    buf.set(new TextEncoder().encode(p.tag), off);
    dv.setUint32(off + 4, p.offset, true);
    dv.setUint32(off + 8, p.length, true);
  });
  flash.set(buf, 0x3000);
}

/**
 * A `C0 83` client over a simulated unit. `dropAfterReads` disconnects after that many
 * successful reads; `failOnce` makes the given read number fail once while still connected.
 */
function connect(
  flash: Uint8Array,
  opts: { dropAfterReads?: number; failOnce?: number } = {},
) {
  let alive = true;
  let reads = 0;
  let attempts = 0;
  const client = {
    transport: {
      get connected() {
        return alive;
      },
    },
    async sendCommand(frame: Uint8Array): Promise<Uint8Array> {
      if (!alive) throw new Error("GATT server is disconnected.");
      attempts++;
      if (opts.failOnce !== undefined && attempts === opts.failOnce) {
        throw new Error("Timeout waiting for Huilian response 0x83");
      }
      if (opts.dropAfterReads !== undefined && reads >= opts.dropAfterReads) {
        alive = false;
        throw new Error("GATT server is disconnected.");
      }
      reads++;
      const dv = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
      const addr = dv.getUint32(2, true);
      const len = dv.getUint32(6, true);
      const out = new Uint8Array(10 + len);
      const odv = new DataView(out.buffer);
      out[0] = 0xc0;
      out[1] = 0x83;
      odv.setUint32(2, addr, true);
      odv.setUint32(6, len, true);
      out.set(flash.subarray(addr, addr + len), 10);
      return out;
    },
  };
  return client as unknown as HuilianClient;
}

const UNIT_A = {
  btAddress: "4C:77:37:AA:BB:CC",
  serial: "UNIT-A",
  chipModel: "377H3",
  productModel: "A12 Pro",
  firmwareVersion: "261118",
};
const UNIT_B = { ...UNIT_A, btAddress: "4C:77:37:11:22:33", serial: "UNIT-B" };

const dump = (
  client: HuilianClient,
  store: PartialDumpStore,
  mode: HuilianDumpMode,
  extra: { deviceId?: string | null; resume?: boolean } = {},
) =>
  dumpHuilianFirmware(client, {
    mode,
    chipModel: UNIT_A.chipModel,
    productModel: UNIT_A.productModel,
    firmwareVersion: UNIT_A.firmwareVersion,
    deviceId: huilianDumpDeviceId(UNIT_A),
    store,
    ...extra,
  });

describe("Huilian dump resume after a disconnect", () => {
  it("resumes a full-flash dump and matches an uninterrupted dump byte for byte", async () => {
    const flash = makeUnit(7);
    const reference = await dump(connect(flash), new PartialDumpStore(), "full-flash");
    expect(reference.resumedAtPercent).toBeNull();

    const store = new PartialDumpStore();
    // 1 partition-table read + 3000 flash chunks, then the earbuds switch off.
    await expect(
      dump(connect(flash, { dropAfterReads: 3001 }), store, "full-flash"),
    ).rejects.toThrow(/disconnected/);
    const partial = store.forDevice("huilian", huilianDumpDeviceId(UNIT_A));
    expect(partial?.done).toBe(3000 * HUILIAN_FLASH_READ_CHUNK_SIZE);

    // A second break, later in the dump, keeps what the first resume added.
    await expect(
      dump(connect(flash, { dropAfterReads: 4000 }), store, "full-flash"),
    ).rejects.toThrow(/disconnected/);
    expect(store.get("huilian")!.done).toBeGreaterThan(3000 * HUILIAN_FLASH_READ_CHUNK_SIZE);

    const resumed = await dump(connect(flash), store, "full-flash");
    expect(resumed.resumedAtPercent).toBeGreaterThan(15);
    expect(resumed.discardedPartial).toBeNull();
    expect(resumed.bytes.length).toBe(reference.bytes.length);
    expect(resumed.sha256).toBe(reference.sha256);
    expect(Buffer.from(resumed.bytes).equals(Buffer.from(reference.bytes))).toBe(true);
    expect(store.get("huilian")).toBeNull();
  });

  it("resumes a TONE + EQ2P dump and reports where it continued", async () => {
    const flash = makeUnit(11);
    const reference = await dump(connect(flash), new PartialDumpStore(), "tone-eq");
    const store = new PartialDumpStore();
    await expect(
      dump(connect(flash, { dropAfterReads: 11 }), store, "tone-eq"),
    ).rejects.toThrow();
    const resumed = await dump(connect(flash), store, "tone-eq");
    // 10 chunks of 100 bytes: 1000 of 5120 bytes.
    expect(resumed.resumedAtPercent).toBe(19);
    expect(resumed.sha256).toBe(reference.sha256);
  });

  it("never stitches two units: another unit's partial dump is discarded", async () => {
    const flashA = makeUnit(1);
    const flashB = makeUnit(2);
    const store = new PartialDumpStore();
    await expect(
      dump(connect(flashA, { dropAfterReads: 12 }), store, "tone-eq"),
    ).rejects.toThrow();

    const fromB = await dump(connect(flashB), store, "tone-eq", {
      deviceId: huilianDumpDeviceId(UNIT_B),
    });
    expect(fromB.resumedAtPercent).toBeNull();
    expect(fromB.discardedPartial).toBe("identity");
    const referenceB = await dump(connect(flashB), new PartialDumpStore(), "tone-eq");
    expect(fromB.sha256).toBe(referenceB.sha256);
  });

  it("starts over when the partition table or flash layout changed", async () => {
    const flash = makeUnit(3);
    const store = new PartialDumpStore();
    await expect(
      dump(connect(flash, { dropAfterReads: 2000 }), store, "full-flash"),
    ).rejects.toThrow();

    // Same unit id, but the OTAP partition (and so the dump length) is different now.
    const changed = makeUnit(3, { otapLength: 0x20000 });
    const result = await dump(connect(changed), store, "full-flash");
    expect(result.resumedAtPercent).toBeNull();
    expect(result.discardedPartial).toBe("layout");
    const reference = await dump(connect(changed), new PartialDumpStore(), "full-flash");
    expect(result.sha256).toBe(reference.sha256);
  });

  it("re-reads the last chunk before the break and starts over if it differs", async () => {
    const flash = makeUnit(5);
    const store = new PartialDumpStore();
    await expect(
      dump(connect(flash, { dropAfterReads: 11 }), store, "tone-eq"),
    ).rejects.toThrow();
    const done = store.get("huilian")!.done;

    // Flip one byte inside the last chunk read before the break.
    const torn = flash.slice();
    torn[0x6000 + done - 1] ^= 0xff;
    const result = await dump(connect(torn), store, "tone-eq");
    expect(result.resumedAtPercent).toBeNull();
    expect(result.discardedPartial).toBe("verify");
    const reference = await dump(connect(torn), new PartialDumpStore(), "tone-eq");
    expect(result.sha256).toBe(reference.sha256);
  });

  it("keeps nothing when the unit has no usable Bluetooth address or serial", async () => {
    expect(
      huilianDumpDeviceId({ ...UNIT_A, btAddress: "00:00:00:00:00:00", serial: "" }),
    ).toBeNull();
    const flash = makeUnit(9);
    const store = new PartialDumpStore();
    await expect(
      dump(connect(flash, { dropAfterReads: 11 }), store, "tone-eq", { deviceId: null }),
    ).rejects.toThrow();
    expect(store.get("huilian")).toBeNull();
  });

  it("Start over ignores a kept partial dump", async () => {
    const flash = makeUnit(13);
    const store = new PartialDumpStore();
    await expect(
      dump(connect(flash, { dropAfterReads: 11 }), store, "tone-eq"),
    ).rejects.toThrow();
    const fresh = await dump(connect(flash), store, "tone-eq", { resume: false });
    expect(fresh.resumedAtPercent).toBeNull();
    expect(fresh.discardedPartial).toBeNull();
    expect(store.get("huilian")).toBeNull();
  });

  it("retries a chunk that fails once while still connected", async () => {
    const flash = makeUnit(17);
    const reference = await dump(connect(flash), new PartialDumpStore(), "tone-eq");
    const retried = await dump(connect(flash, { failOnce: 5 }), new PartialDumpStore(), "tone-eq");
    expect(retried.sha256).toBe(reference.sha256);
  });
});
