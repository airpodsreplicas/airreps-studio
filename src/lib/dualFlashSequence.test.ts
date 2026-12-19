import { describe, expect, it } from "vitest";
import { assignLeftRightImages, validateLeftRightPair } from "./flashGates";
import type { FotaPackageInfo } from "./fota";
import {
  DemoHrRaceTransport,
  flashHr1562TwsFota,
  flashYfy1562TwsFota,
} from "./hrFota";
import {
  RACE_CMD,
  RACE_TYPE_RESPONSE,
  RaceClient,
  buildRaceFrame,
  type ByteTransport,
  type PeerDestination,
} from "./race";

function makePkg(
  overrides: Partial<FotaPackageInfo> = {},
): Pick<
  FotaPackageInfo,
  | "sha256Valid"
  | "headerSha256"
  | "computedSha256"
  | "version"
  | "targetChip"
  | "chipFamily"
  | "isAirohaFotaCompatible"
  | "isAB1571Compatible"
> {
  return {
    sha256Valid: true,
    headerSha256: "a".repeat(64),
    computedSha256: "a".repeat(64),
    version: "V310.6.25.13",
    targetChip: "AB1562AE",
    chipFamily: "AB1562",
    isAirohaFotaCompatible: true,
    isAB1571Compatible: false,
    ...overrides,
  };
}

describe("validateLeftRightPair", () => {
  it("accepts a valid H25 pair offline and when connected to H25", () => {
    const leftPkg = makePkg({ computedSha256: "1".repeat(64), headerSha256: "1".repeat(64) });
    const rightPkg = makePkg({ computedSha256: "2".repeat(64), headerSha256: "2".repeat(64) });
    const baseInput = {
      leftPkg,
      rightPkg,
      leftName: "H25_cc ultra max_AB1562AE_V310.6.25.13_left_FotaPackage.bin",
      rightName: "H25_cc ultra max_AB1562AE_V310.6.25.13_right_FotaPackage.bin",
    };

    expect(validateLeftRightPair(baseInput)).toEqual({ ok: true });
    expect(
      validateLeftRightPair({
        ...baseInput,
        device: {
          deviceFamily: "AB1562",
          deviceChipIds: "AB1562AE",
          deviceVersion: "31.6.25.13",
          deviceCompany: "H25_cc ultra max",
          isMaxHeadset: true,
        },
      }),
    ).toEqual({ ok: true });
  });

  it("accepts side-suffixed builds and legacy images with missing chip tags", () => {
    const leftPkg = makePkg({
      version: "V310.6.25.13.ULTRA_L",
      targetChip: null,
      chipFamily: "unknown",
      computedSha256: "3".repeat(64),
      headerSha256: "3".repeat(64),
    });
    const rightPkg = makePkg({
      version: "V310.6.25.13.ULTRA_R",
      targetChip: null,
      chipFamily: "unknown",
      computedSha256: "4".repeat(64),
      headerSha256: "4".repeat(64),
    });
    expect(
      validateLeftRightPair({
        leftPkg,
        rightPkg,
        leftName: "H25_V310.6.25.13_ultra_L_fota.bin",
        rightName: "H25_V310.6.25.13_ultra_R_fota.bin",
        device: {
          deviceFamily: "unknown",
          deviceChipIds: "",
          deviceVersion: null,
          deviceCompany: null,
          isMaxHeadset: true,
          recoveryConfirmation: "H25",
        },
      }),
    ).toEqual({ ok: true });
  });

  it("rejects explicit AB1571 or AB1561M chip tags in an unidentified Max recovery pair", () => {
    const validLeft = makePkg({ computedSha256: "1".repeat(64), headerSha256: "1".repeat(64) });
    const ab1571Right = makePkg({
      targetChip: "AB1571AM",
      chipFamily: "AB157x",
      isAB1571Compatible: true,
      computedSha256: "2".repeat(64),
      headerSha256: "2".repeat(64),
    });
    const ab1561Right = makePkg({
      targetChip: "AB1561M",
      chipFamily: "AB1562",
      computedSha256: "3".repeat(64),
      headerSha256: "3".repeat(64),
    });
    const unidentifiedMax = {
      deviceFamily: "unknown" as const,
      deviceChipIds: "",
      deviceVersion: null,
      deviceCompany: null,
      isMaxHeadset: true,
      recoveryConfirmation: "H25",
    };

    expect(
      validateLeftRightPair({
        leftPkg: validLeft,
        rightPkg: ab1571Right,
        leftName: "H25_left.bin",
        rightName: "H25_right.bin",
        device: unidentifiedMax,
      }).ok,
    ).toBe(false);

    expect(
      validateLeftRightPair({
        leftPkg: validLeft,
        rightPkg: ab1561Right,
        leftName: "H25_left.bin",
        rightName: "H25_right.bin",
        device: unidentifiedMax,
      }).ok,
    ).toBe(false);
  });

  it("rejects duplicate files, mismatched projects, withheld builds, and AB1561M single-unit headsets", () => {
    const leftPkg = makePkg({ computedSha256: "1".repeat(64), headerSha256: "1".repeat(64) });
    const rightPkg = makePkg({ computedSha256: "2".repeat(64), headerSha256: "2".repeat(64) });

    expect(
      validateLeftRightPair({
        leftPkg,
        rightPkg: leftPkg,
        leftName: "H25_left.bin",
        rightName: "H25_right.bin",
      }).ok,
    ).toBe(false);

    expect(
      validateLeftRightPair({
        leftPkg: makePkg({
          version: "version_string",
          computedSha256: "1".repeat(64),
          headerSha256: "1".repeat(64),
        }),
        rightPkg: makePkg({
          version: "version_string",
          computedSha256: "2".repeat(64),
          headerSha256: "2".repeat(64),
        }),
        leftName: "H25_left.bin",
        rightName: "S505_right.bin",
      }).ok,
    ).toBe(false);

    expect(
      validateLeftRightPair({
        leftPkg,
        rightPkg,
        leftName: "H25_left.bin",
        rightName: "H25_right.bin",
        isWithheld: (sha) => sha === rightPkg.headerSha256,
      }).ok,
    ).toBe(false);

    expect(
      validateLeftRightPair({
        leftPkg,
        rightPkg,
        leftName: "H25_left.bin",
        rightName: "H25_right.bin",
        device: {
          deviceFamily: "AB1562",
          deviceChipIds: "AB1561M",
          deviceVersion: "152.6.20.126",
          deviceCompany: "H20",
          isMaxHeadset: true,
        },
      }).ok,
    ).toBe(false);
  });
});

/** Counting wrapper around a ByteTransport so tests can assert exact wire writes. */
class CountingTransport implements ByteTransport {
  readonly kind = "demo" as const;
  readonly name = "counting-demo";
  writes = 0;
  private onWriteHook?: (data: Uint8Array) => void;
  constructor(
    private inner: ByteTransport,
    onWrite?: (data: Uint8Array) => void,
  ) {
    this.onWriteHook = onWrite;
  }
  get connected() {
    return this.inner.connected;
  }
  onData(cb: (chunk: Uint8Array) => void) {
    return this.inner.onData(cb);
  }
  onDisconnect(cb: () => void) {
    return this.inner.onDisconnect(cb);
  }
  async write(data: Uint8Array) {
    this.writes++;
    this.onWriteHook?.(data);
    return this.inner.write(data);
  }
  async close() {
    return this.inner.close();
  }
}

async function buildTestAb1562Fota(
  version: string,
  fillByte: number,
): Promise<Uint8Array> {
  const pkg = new Uint8Array(0x1000 + 512).fill(0xff);
  const dv = new DataView(pkg.buffer);
  const enc = new TextEncoder();
  let off = 0x100;
  const tlv = (type: number, value: Uint8Array) => {
    dv.setUint16(off, type, true);
    dv.setUint16(off + 2, value.length, true);
    pkg.set(value, off + 4);
    off += 4 + value.length;
  };
  const basic = new Uint8Array(10);
  basic[0] = 2;
  tlv(0x0011, basic);
  tlv(0x0013, enc.encode(version));
  tlv(0x0020, enc.encode("AB1562AE_H25"));
  tlv(0x0021, enc.encode("ab1562_evk"));
  pkg.fill(fillByte, 0x1000);
  const hash = new Uint8Array(
    await crypto.subtle.digest("SHA-256", pkg.slice(0x100)),
  );
  pkg.set(hash, 0);
  return pkg;
}

describe("Dual L+R flash sequence safety with DemoTransport", () => {
  const peer: PeerDestination = { type: 5, id: 6 };

  it("sends zero flash writes when the connected agent side cannot be determined", async () => {
    const demo = new DemoHrRaceTransport({ chipName: "AB1562AE" });
    const counting = new CountingTransport(demo);
    const left = await buildTestAb1562Fota("V310.6.25.13.L", 0x11);
    const right = await buildTestAb1562Fota("V310.6.25.13.R", 0x22);

    expect(() => assignLeftRightImages(null, { left, right })).toThrow(
      /left or right/i,
    );
    expect(counting.writes).toBe(0);
    await counting.close();
  });

  it("refuses a single/duplicate H25 image before sending any RACE frame", async () => {
    const demo = new DemoHrRaceTransport({ chipName: "AB1562AE" });
    const counting = new CountingTransport(demo);
    const race = new RaceClient(counting);
    const single = await buildTestAb1562Fota("V310.6.25.13", 0xaa);

    await expect(
      flashYfy1562TwsFota(
        race,
        single,
        single,
        peer,
        [{ label: "Headset", value: 85 }],
        {
          expectedDeviceVersion: "31.6.25.13",
          expectedDeviceCompany: "H25_cc ultra max",
          onProgress: () => {},
        },
      ),
    ).rejects.toThrow(/H25 requires distinct left and right images/i);

    expect(counting.writes).toBe(0);
    await race.close();
  });

  it("fails the commit when the link drops between the partner commit and agent commit", async () => {
    const demo = new DemoHrRaceTransport({ chipName: "AB1562AE" });
    let sawPartnerCommit = false;
    const counting = new CountingTransport(demo, (frame) => {
      if (frame.length >= 14) {
        const outerCmd = frame[4] | (frame[5] << 8);
        const innerCmd = frame[12] | (frame[13] << 8);
        if (
          outerCmd === RACE_CMD.RELAY_PASS_TO_DST &&
          innerCmd === RACE_CMD.FOTA_COMMIT &&
          !sawPartnerCommit
        ) {
          sawPartnerCommit = true;
          // Drop the link during the 150 ms gap before the agent commit leaves.
          setTimeout(() => {
            void demo.close();
          }, 10);
        }
      }
    });
    const race = new RaceClient(counting);
    const left = await buildTestAb1562Fota("V310.6.25.13.L", 0x11);
    const right = await buildTestAb1562Fota("V310.6.25.13.R", 0x22);

    const { commit } = await flashHr1562TwsFota(race, left, right, peer, {
      onProgress: () => {},
      agentLabel: "left cup",
      partnerLabel: "right cup",
    });

    await expect(commit()).rejects.toThrow(
      /before it was sent to the connected bud|link already closed/i,
    );
    expect(sawPartnerCommit).toBe(true);
    expect(demo.committedPartner).toBe(true);
    expect(demo.committedAgent).toBe(false);
    await race.close();
  });

  it("stops before committing the agent when the relay rejects the partner commit", async () => {
    const demo = new DemoHrRaceTransport({ chipName: "AB1562AE" });
    const origWrite = demo.write.bind(demo);
    demo.write = async (data: Uint8Array) => {
      if (data.length >= 14) {
        const outerCmd = data[4] | (data[5] << 8);
        const innerCmd = data[12] | (data[13] << 8);
        if (
          outerCmd === RACE_CMD.RELAY_PASS_TO_DST &&
          innerCmd === RACE_CMD.FOTA_COMMIT
        ) {
          // Emit a relay-rejected response [status = 0x01] without forwarding to partner.
          const reject = buildRaceFrame(
            RACE_CMD.RELAY_PASS_TO_DST,
            Uint8Array.of(0x01),
            RACE_TYPE_RESPONSE,
          );
          (demo as unknown as { emit: (f: Uint8Array) => void }).emit(reject);
          return;
        }
      }
      return origWrite(data);
    };
    const race = new RaceClient(demo);
    const left = await buildTestAb1562Fota("V310.6.25.13.L", 0x11);
    const right = await buildTestAb1562Fota("V310.6.25.13.R", 0x22);

    const { commit } = await flashHr1562TwsFota(race, left, right, peer, {
      onProgress: () => {},
    });

    await expect(commit()).rejects.toThrow(/relay status 0x1/i);
    expect(demo.committedPartner).toBe(false);
    expect(demo.committedAgent).toBe(false);
    await race.close();
  });
});
