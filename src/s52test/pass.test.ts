import { afterEach, describe, expect, it, vi } from "vitest";
import { parseFotaPackage, requireProjectMatch, updateWipesSounds, type FlashOptions, type FotaPackageInfo } from "../lib/fota";
import { buildRaceFrame, buildRelayFrame, RACE_CMD } from "../lib/race";
import { requireInside } from "./fence";
import { SIDES, TEST_FILES } from "./files";
import { issuePass, takeBack } from "./pass";
import { readTestFile } from "./plugin";

/** Off as in every normal build, unless a test turns it on. */
const build = vi.hoisted(() => ({ S52_TEST: false }));
vi.mock("./enabled", () => build);
afterEach(() => void (build.S52_TEST = false));

const FILES = { left: readTestFile(TEST_FILES.left), right: readTestFile(TEST_FILES.right) };
const left = await parseFotaPackage(FILES.left);
const right = await parseFotaPackage(FILES.right);

const allowed = (pkg: FotaPackageInfo, options: Partial<FlashOptions>) => {
  try {
    const match = requireProjectMatch(pkg, {
      onProgress: () => {},
      expectedDeviceVersion: "130.6.52.128",
      expectedDeviceCompany: "S52_cc pro",
      ...options,
    });
    return match.ok;
  } catch {
    return false;
  }
};

describe("the pass for the two packages of the S52 test", () => {
  it("names the files that are here", () => {
    for (const side of SIDES) {
      const { size, payloadSha256, version } = TEST_FILES[side];
      const pkg = side === "left" ? left : right;
      expect(FILES[side]).toHaveLength(size);
      expect(pkg).toMatchObject({ sha256Valid: true, computedSha256: payloadSha256, fileSize: size, version });
    }
  });

  it("is worth nothing in a normal build", () => {
    const s52TestPass = issuePass();
    expect(allowed(left, { s52TestPass })).toBe(false);
    expect(allowed(right, { s52TestPass })).toBe(false);
  });

  it("opens these two packages for an S52, and nothing without it", () => {
    build.S52_TEST = true;
    const s52TestPass = issuePass();
    expect(allowed(left, { s52TestPass })).toBe(true);
    expect(allowed(right, { s52TestPass })).toBe(true);
    expect(allowed(left, {})).toBe(false);
    expect(updateWipesSounds("S52")).toBe(true);
  });

  it("ends when it is taken back, and can't be made up", () => {
    build.S52_TEST = true;
    const s52TestPass = issuePass();
    takeBack(s52TestPass);
    expect(allowed(left, { s52TestPass })).toBe(false);
    expect(allowed(left, { s52TestPass: { ...issuePass() } })).toBe(false);
    expect(allowed(left, { s52TestPass: { issuedAt: Date.now() } })).toBe(false);
  });

  it("opens no other package and no other earbuds", () => {
    build.S52_TEST = true;
    const s52TestPass = issuePass();
    const others: Partial<FotaPackageInfo>[] = [
      { computedSha256: "0".repeat(64) },
      { computedSha256: TEST_FILES.right.payloadSha256 },
      { sha256Valid: false },
      { version: "V130.6.52.128" },
      { version: "V130.6.25.128_L.TST1" },
      { fileSize: left.fileSize + 1 },
    ];
    for (const other of others) expect(allowed({ ...left, ...other }, { s52TestPass }), JSON.stringify(other)).toBe(false);
    for (const [expectedDeviceVersion, expectedDeviceCompany] of [
      ["130.6.25.1", "S25_cc pro"],
      ["130.6.230.1", "S230_cc pro"],
      ["310.1.865.10", "S865_cc ultra"],
      [null, null],
    ]) {
      expect(allowed(left, { s52TestPass, expectedDeviceVersion, expectedDeviceCompany })).toBe(false);
    }
    // Typing the model in is no way around it either.
    const unknown = { expectedDeviceVersion: null, expectedDeviceCompany: null, recoveryProjectConfirmation: "S52" };
    expect(allowed(left, { s52TestPass, ...unknown })).toBe(false);
  });
});

describe("the fence around the space for the update", () => {
  const [FROM, TO] = [0x13a000, 0x1f9000];
  const u32 = (v: number) => [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, v >>> 24];
  const erase = (at: number, { length = 0x1000, count = 1, storage = 0 } = {}) =>
    buildRaceFrame(RACE_CMD.STORAGE_PARTITION_ERASE, new Uint8Array([count, 0xff, storage, ...u32(at), ...u32(length)]));
  const write = (at: number, { size = 256, count = 1, storage = 0 } = {}) =>
    buildRaceFrame(RACE_CMD.STORAGE_PAGE_PROGRAM, new Uint8Array([storage, count, 0, ...u32(at), ...new Array(size).fill(0)]));
  const passes = (frame: Uint8Array) => {
    const relayed = buildRelayFrame(frame, { type: 5, id: 6 });
    const [direct, other] = [frame, relayed].map((f) => {
      try {
        requireInside(f, FROM, TO);
        return true;
      } catch {
        return false;
      }
    });
    // The same for the earbud behind the connected one.
    expect(other).toBe(direct);
    return direct;
  };

  it("lets every sector and page of the space through", () => {
    for (let at = FROM; at < TO; at += 0x1000) expect(passes(erase(at))).toBe(true);
    for (const at of [FROM, FROM + 0x100, TO - 0x100]) expect(passes(write(at))).toBe(true);
  });

  it("lets nothing else change flash", () => {
    for (const at of [0, 0xe000, 0x12e000, 0x138000, FROM - 0x1000, TO, 0x1ff000, FROM + 0x100, FROM + 0x08000000]) {
      expect(passes(erase(at)), at.toString(16)).toBe(false);
    }
    for (const at of [0, 0x12e000, FROM - 0x100, TO, FROM + 1, FROM + 0x08000000]) {
      expect(passes(write(at)), at.toString(16)).toBe(false);
    }
    for (const odd of [{ length: 0x2000 }, { length: 0 }, { count: 2 }, { storage: 1 }]) {
      expect(passes(erase(FROM, odd)), JSON.stringify(odd)).toBe(false);
    }
    for (const odd of [{ size: 512 }, { size: 0 }, { count: 2 }, { storage: 1 }]) {
      expect(passes(write(FROM, odd)), JSON.stringify(odd)).toBe(false);
    }
    expect(passes(buildRaceFrame(RACE_CMD.STORAGE_DUAL_ERASE, new Uint8Array(19)))).toBe(false);
    expect(passes(buildRaceFrame(0x0405, new Uint8Array(4)))).toBe(false);
  });

  it("does not stand in the way of anything else", () => {
    const harmless = [
      RACE_CMD.STORAGE_PAGE_READ,
      RACE_CMD.STORAGE_PARTITION_SHA256,
      RACE_CMD.STORAGE_LOCK_UNLOCK,
      RACE_CMD.FOTA_INTEGRITY_CHECK,
      RACE_CMD.FOTA_COMMIT,
      RACE_CMD.NVKEY_READ,
    ];
    for (const cmd of harmless) expect(passes(buildRaceFrame(cmd, new Uint8Array(7)))).toBe(true);
  });
});
