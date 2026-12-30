/**
 * What each firmware engine sends, byte for byte, and when.
 *
 * The steps that erase, write, compare and commit are frozen: a wrong or missing command can
 * leave earbuds that no longer start, and no test on real earbuds runs before a release. This
 * file records every frame of a complete run on the simulated transports, with the time it
 * was sent, for a clean run, a run with lost answers and a run that continues after a drop.
 *
 * A failure here means a change reaches the earbuds. Only accept a new recording when exactly
 * that was the plan, and say so in the commit.
 */
import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BluetrumClient, bluetrumCrc16 } from "./bluetrum";
import { BluetrumDemoTransport } from "./demo/bluetrum";
import { flashBluetrumFot } from "./bluetrumFota";
import { flashSingleFota, flashTwsFota } from "./fota";
import {
  DemoHrRaceTransport,
  type HrBoardGate,
  buildDemoHrFotaPackage,
  flashHr1562TwsFota,
  flashHrTwsFota,
} from "./hrFota";
import { HuilianClient } from "./huilian";
import { HuilianDemoTransport } from "./demo/huilian";
import { buildDemoHuilianUpPackage, flashHuilianOta } from "./huilianFota";
import { type ByteTransport, RACE_CMD, RaceClient } from "./race";
import {
  SECTOR,
  SimBuds,
  type SimEvent,
  type SimFault,
  SimLink,
  type SimOptions,
  simPackage,
} from "./testing/budSimulator";

interface Recording {
  frames: number;
  /** Simulated milliseconds between the first and the last frame. */
  ms: number;
  /** SHA-256 over the time, length and bytes of every frame, in order. */
  sha256: string;
}

/** Listens to everything one or more links send. */
class Recorder {
  private readonly hash = createHash("sha256");
  private frames = 0;
  private first: number | null = null;
  private last = 0;

  watch<T extends ByteTransport>(link: T): T {
    const write = link.write.bind(link);
    link.write = async (frame: Uint8Array) => {
      this.first ??= Date.now();
      this.last = Date.now();
      this.frames++;
      this.hash.update(`${this.last - this.first}:${frame.length}:`).update(frame);
      return write(frame);
    };
    return link;
  }

  result(): Recording {
    return {
      frames: this.frames,
      ms: this.last - (this.first ?? this.last),
      sha256: this.hash.digest("hex"),
    };
  }
}

/** Runs on simulated time, so waits cost nothing and every frame has an exact moment. */
async function virtually<T>(work: () => Promise<T>): Promise<T> {
  let settled = false;
  const result = work().finally(() => {
    settled = true;
  });
  result.catch(() => {});
  while (!settled) await vi.advanceTimersToNextTimerAsync();
  return result;
}

beforeEach(() => {
  vi.useFakeTimers({ now: 0 });
  // The real one finishes on another thread, at a moment simulated time knows nothing about.
  vi.spyOn(crypto.subtle, "digest").mockImplementation(async (_algorithm, data) => {
    const bytes = ArrayBuffer.isView(data)
      ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
      : new Uint8Array(data);
    return new Uint8Array(createHash("sha256").update(bytes).digest()).buffer;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const quiet = { onProgress: () => {} };
type Run = { commit: () => Promise<unknown> };

/** Lost answers at fixed places, to run the retries. */
const unanswered = (e: SimEvent): SimFault => {
  if (e.cmd === RACE_CMD.STORAGE_PAGE_PROGRAM && e.n % 37 === 20) return "no-reply";
  if (e.cmd === RACE_CMD.STORAGE_PARTITION_ERASE && e.n === 2) return "no-reply";
  if (e.cmd === RACE_CMD.STORAGE_DUAL_ERASE && e.n === 2) return "no-reply";
  return undefined;
};
/** Also writes that never arrive. Only the pair engine compares and repairs. */
const unansweredAndLost = (e: SimEvent): SimFault =>
  e.cmd === RACE_CMD.STORAGE_PAGE_PROGRAM && e.n % 53 === 30 ? "lost" : unanswered(e);
const dropAt = (write: number) => (e: SimEvent): SimFault =>
  e.cmd === RACE_CMD.STORAGE_PAGE_PROGRAM && e.n === write ? "drop" : undefined;

/** One run per fault pattern on the same simulated earbuds, all in one recording. */
async function recordAiroha(
  options: Omit<SimOptions, "fileLength" | "fault">,
  files: [Uint8Array, Uint8Array],
  flash: (race: RaceClient) => Promise<Run>,
  faults: Array<SimOptions["fault"]>,
): Promise<Recording> {
  const recorder = new Recorder();
  const base = options.family === "ab1562" ? 0x08300000 : 0x4a0000;
  const buds = new SimBuds(base, Math.ceil(files[0].length / SECTOR) * SECTOR);
  let finished = false;
  for (const fault of faults) {
    const link = recorder.watch(
      new SimLink(buds, { ...options, fileLength: [files[0].length, files[1].length], fault }),
    );
    const race = new RaceClient(link);
    finished = await virtually(async () => {
      try {
        await (await flash(race)).commit();
        return true;
      } catch {
        return false;
      }
    });
    await race.close();
  }
  expect(finished).toBe(true);
  return recorder.result();
}

describe("frames sent by the Airoha engines", () => {
  const version = { expectedDeviceVersion: "V310.1.865.8", allowNonAB1571: true };

  it.each([
    { name: "clean", faults: [undefined], golden: { frames: 155, ms: 12_360, sha256: "949700a3c68fe5006d1f852385e35d5ef6a85723d4e3793a0d3f90b7c23cb8bb" } },
    { name: "with lost answers and writes", faults: [unansweredAndLost], golden: { frames: 228, ms: 52_950, sha256: "e29f9d98762d8cdfccac74bb537dacdf38f2266e5d6123d66efa9955b9497115" } },
    { name: "continued after a drop", faults: [dropAt(60), undefined], golden: { frames: 185, ms: 24_720, sha256: "19da283e6f13716847a4484a358c8b5cf25076ad7249cf66d3ceb27cba9387fd" } },
  ])("pair written together, AB157x ($name)", async ({ faults, golden }) => {
    const file = simPackage(0x9000, 1);
    const got = await recordAiroha(
      { family: "ab157x" },
      [file, file],
      (race) => flashTwsFota(race, file, 90, 90, { ...quiet, ...version }),
      faults,
    );
    expect(got).toEqual(golden);
  });

  it.each([
    { name: "clean", faults: [undefined], golden: { frames: 80, ms: 0, sha256: "f25fd5449323fe3bb021e8f1202f36fcfc1e9adf2cebb33b5032b7fbda48f8d8" } },
    { name: "with lost answers", faults: [unanswered], golden: { frames: 83, ms: 19_800, sha256: "4705b6bec61fa432cc2dfb77afa90943d932eab192da23a479fc21ba29e1241b" } },
    { name: "continued after a drop", faults: [dropAt(60), undefined], golden: { frames: 123, ms: 300, sha256: "d9bb364b66b38033ffb6476e3b93f8a8c99d4cd1bc76af32a0e4181bb5697a83" } },
  ])("one headset, AB1568 ($name)", async ({ faults, golden }) => {
    const file = simPackage(0x9000, 2);
    const got = await recordAiroha(
      { family: "ab1568-headset" },
      [file, file],
      (race) => flashSingleFota(race, file, 90, { ...quiet, ...version, singleProtocol: "ab1568" }),
      faults,
    );
    expect(got).toEqual(golden);
  });

  it.each([
    { name: "clean", faults: [undefined], golden: { frames: 137, ms: 0, sha256: "ca7dc8425b5ae9e53b46626e5dc638484cff0bac16e5b107c93e1ba037fc0441" } },
    { name: "with lost answers", faults: [unanswered], golden: { frames: 141, ms: 25_000, sha256: "212156e59f52979fda415b6f5609fb6dc12957a5c5cfdc7add3aa006a9007999" } },
    { name: "continued after a drop", faults: [dropAt(100), undefined], golden: { frames: 183, ms: 0, sha256: "b4c15e7e772ac204913e0c21804562a053b4f9e1c339e7620fefba5e095b0987" } },
  ])("one headset, AB1562 ($name)", async ({ faults, golden }) => {
    const file = simPackage(0x9000, 3, "AB1562AE");
    const got = await recordAiroha(
      { family: "ab1562" },
      [file, file],
      (race) => flashSingleFota(race, file, 90, { ...quiet, ...version, singleProtocol: "ab1562" }),
      faults,
    );
    expect(got).toEqual(golden);
  });

  it.each([
    { name: "clean", faults: [undefined], golden: { frames: 291, ms: 150, sha256: "dc36b866289d715bbdb0adbf7fcac8412f5f54316fda087b0f49cb84ae6a4e91" } },
    { name: "with lost answers", faults: [unanswered], golden: { frames: 299, ms: 69_950, sha256: "f966fd532d04a79e7dcff865d00e6b2f5ff93588b9f8482d0778ff8133d99e75" } },
    { name: "continued after a drop", faults: [dropAt(200), undefined], golden: { frames: 423, ms: 150, sha256: "bbe6aad5334c02c366a934e5ca50a4000b13d6c3159623fb7790f4c0bf4ea16d" } },
  ])("left and right one after the other, AB1562 ($name)", async ({ faults, golden }) => {
    const left = simPackage(0x9000, 4, "AB1562AE");
    const right = simPackage(0x9000, 5, "AB1562AE");
    const got = await recordAiroha(
      { family: "ab1562", perBudCommit: true },
      [left, right],
      (race) =>
        flashHr1562TwsFota(race, left, right, { type: 5, id: 6 }, { ...quiet, agentSide: "left" }),
      faults,
    );
    expect(got).toEqual(golden);
  });

  it("left and right, AB1562, while the second one is away for a while", async () => {
    const file = simPackage(0x9000, 6, "AB1562AE");
    let relayed = 0;
    let refusals = 0;
    const got = await recordAiroha(
      {
        family: "ab1562",
        perBudCommit: true,
        // Longer than every retry the engine makes on its own.
        partnerAway: (cmd) =>
          cmd === RACE_CMD.RELAY_PASS_TO_DST && ++relayed > 60 && refusals < 20
            ? (refusals++, "refused")
            : undefined,
      },
      [file, file],
      (race) => flashHr1562TwsFota(race, file, file, { type: 5, id: 6 }, quiet),
      [undefined],
    );
    expect(refusals).toBe(20);
    expect(got).toEqual({ frames: 387, ms: 78_250, sha256: "a3db48fefde699c63ff8c37cdbf9302327b85de2cf4b1b4dce66009c8bacd5c3" });
  });
});

describe("frames sent by the HR engine", () => {
  const boardGate: HrBoardGate = { connectedDeviceType: null, knownImages: [], source: "demo" };

  it.each([
    { chip: "AB1562AE", mode: "dual", golden: { frames: 105, ms: 150, sha256: "963bdc7f90e04074b33422f8095a559b3c3740a42483ac90df971da8c5743eea" } },
    { chip: "AB1562AE", mode: "unified", golden: { frames: 91, ms: 150, sha256: "9edb89bd6013593516d5f060bfe6a40b4720804d87472c979fb79038bb0d9f60" } },
    { chip: "AB1568", mode: "dual", golden: { frames: 49, ms: 80, sha256: "71388b5d90081acf3946db980c8c5894c19b7db7fe3788035301e1ce10db99dc" } },
    { chip: "AB1568", mode: "unified", golden: { frames: 49, ms: 80, sha256: "c952ae9fc760a96d422e5b1fbdeb799384565c9dcbdefdd3f8406418f804b319" } },
  ])("$chip, $mode package", async ({ chip, mode, golden }) => {
    const recorder = new Recorder();
    const file = (side: "L" | "R") =>
      buildDemoHrFotaPackage({ chip, version: `HR_V208_${side}`, fillByte: side.charCodeAt(0) });
    const leftData = await file("L");
    const rightData = await file("R");
    const race = new RaceClient(
      recorder.watch(new DemoHrRaceTransport({ chipName: chip, agentSide: "right" })),
    );
    await virtually(async () => {
      const { commit } = await flashHrTwsFota(
        race,
        mode === "dual" ? { mode, leftData, rightData } : { mode: "unified", data: leftData },
        90,
        85,
        { ...quiet, hrChipModel: chip, boardGate },
      );
      await commit();
    });
    await race.close();
    expect(recorder.result()).toEqual(golden);
  });
});

describe("frames sent by the Huilian engine", () => {
  const prepare: Record<string, (t: HuilianDemoTransport) => void> = {
    clean: () => {},
    "with lost answers": (t) => {
      t.corruptNextChunkEchoCount = 2;
      t.dropNextOtaReplies = 1;
    },
    "earbud already in update mode": (t) => t.setState(0x11, new Uint8Array([1])),
    "earbud restarts at once": (t) => {
      t.rebootDisconnects = true;
    },
  };

  it.each([
    { name: "clean", preserveLiveEq2p: false, golden: { frames: 114, ms: 585, sha256: "631e470cdcb9ea083a4241eb60ca5bcf865009973a569f75ecf36b50d79550ee" } },
    { name: "clean", preserveLiveEq2p: true, golden: { frames: 120, ms: 609, sha256: "56695206f4e55a6188ac6b5e3ddb1cb91454a19ea2eb78986395c961dc8b5186" } },
    { name: "with lost answers", preserveLiveEq2p: false, golden: { frames: 117, ms: 675, sha256: "8ac5191e93fb818247790f5665b2ae889a6f1e117cf3a94e29321707f4346ca9" } },
    { name: "earbud already in update mode", preserveLiveEq2p: true, golden: { frames: 120, ms: 609, sha256: "56695206f4e55a6188ac6b5e3ddb1cb91454a19ea2eb78986395c961dc8b5186" } },
    { name: "earbud restarts at once", preserveLiveEq2p: false, golden: { frames: 114, ms: 585, sha256: "631e470cdcb9ea083a4241eb60ca5bcf865009973a569f75ecf36b50d79550ee" } },
  ])("$name, keep the EQ calibration: $preserveLiveEq2p", async ({ name, preserveLiveEq2p, golden }) => {
    const recorder = new Recorder();
    const raw = new Uint8Array(
      await (await buildDemoHuilianUpPackage({ version: 261212, firmwareKb: 3 })).arrayBuffer(),
    );
    // The short file the simulated earbuds had when these frames were written down.
    const t = new HuilianDemoTransport({ maker: new HuilianDemoTransport().customEqFlash });
    const client = new HuilianClient(t);
    await virtually(async () => {
      // The handshake has a random part.
      await client.handshakeAndRead();
      recorder.watch(t);
      prepare[name](t);
      await flashHuilianOta(client, raw, { preserveLiveEq2p, timeoutMs: 80 });
    });
    await client.close();
    expect(recorder.result()).toEqual(golden);
  });
});

describe("frames sent by the Bluetrum engine", () => {
  /** The smallest container the parser accepts. */
  function fot(payload: number): Uint8Array {
    const bytes = new Uint8Array(512 + payload);
    const dv = new DataView(bytes.buffer);
    bytes.set([0x46, 0x4f, 0x54, 0]);
    dv.setUint32(8, 0xcfc6cec9, true);
    dv.setUint32(12, 48, true);
    bytes.set(new TextEncoder().encode("ZOOM"), 16);
    dv.setUint32(64, 0xc1d4c1c4, true);
    dv.setUint32(68, 24, true);
    dv.setUint32(72, 512, true);
    dv.setUint32(76, payload, true);
    dv.setUint32(84, 512 + payload, true);
    dv.setUint16(254, bluetrumCrc16(bytes.subarray(0, 254), 0xffff), true);
    for (let i = 0; i < payload; i++) bytes[512 + i] = (i * 31 + 7) & 0xff;
    return bytes;
  }

  it("complete update", async () => {
    const recorder = new Recorder();
    const file = fot(1300);
    const t = new BluetrumDemoTransport();
    t.fotSimulatedFileSize = file.length;
    const client = new BluetrumClient(t);
    await virtually(async () => {
      await client.handshakeAndRead();
      recorder.watch(t);
      await flashBluetrumFot(client, file);
    });
    await client.close();
    expect(recorder.result()).toEqual({ frames: 14, ms: 105, sha256: "f01ee5b1cf673caea83cb40dd542234b001f32ad0ad9f0bdb507bd85bc688000" });
  });
});
