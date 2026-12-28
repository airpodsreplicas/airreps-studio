import fs from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { HuilianClient } from "./huilian";
import { HuilianDemoTransport } from "./demo/huilian";
import {
  HUILIAN_OTA_CMD,
  HUILIAN_OTA_SIDE,
  HUILIAN_UP_HEADER_LENGTH,
  buildDemoHuilianUpPackage,
  checkHuilianSafetyGates,
  flashHuilianOta,
  huilianEqRefusal,
  huilianWaits,
  parseHuilianUpPackage,
  readHuilianLivePartitionTable,
  type HuilianBefore,
  type HuilianLivePartitionTable,
  type HuilianOtaOptions,
  type HuilianOtaProgress,
  type HuilianUpPackageInfo,
} from "./huilianFota";
import { lineOf, saying } from "./testing/flashLines";

/** A simulated earbud that does something of its own when an update command arrives. */
class Earbud extends HuilianDemoTransport {
  sent: number[] = [];
  /** `before`: the frame never arrives. `after`: it arrives, but there is no answer. */
  leaveOn: { cmd: number; when: "before" | "after" } | null = null;
  silentOn: number | null = null;

  override async write(data: Uint8Array): Promise<void> {
    const cmd = data[0] === 0x55 && data[1] === 0xaa ? data[2] : null;
    if (cmd !== null) this.sent.push(cmd);
    if (cmd !== null && cmd === this.leaveOn?.cmd) {
      await this.close();
      if (this.leaveOn.when === "before") throw new Error("GATT server is disconnected.");
      return;
    }
    if (cmd !== null && cmd === this.silentOn) return;
    await super.write(data);
  }

  count = (cmd: number) => this.sent.filter((sent) => sent === cmd).length;
}

async function setUp(options: HuilianOtaOptions = {}) {
  const earbud = new Earbud();
  const client = new HuilianClient(earbud);
  await client.handshakeAndRead();
  const file = await buildDemoHuilianUpPackage({ firmwareKb: 2 });
  const raw = new Uint8Array(await file.arrayBuffer());
  const progress: HuilianOtaProgress[] = [];
  return {
    earbud,
    client,
    progress,
    pkg: await parseHuilianUpPackage(raw),
    lines: () => progress.map(lineOf),
    flash: (more: HuilianOtaOptions = {}) =>
      flashHuilianOta(client, raw, {
        timeoutMs: 30,
        maxRetries: 2,
        onProgress: (p) => progress.push(p),
        ...options,
        ...more,
      }),
  };
}

// A whole update is over a hundred parts, and each simulated answer takes a timer tick.
vi.setConfig({ testTimeout: 20_000 });

/** As after an erase: what is where the tuning was no longer matches its checksum. */
const erase = (earbud: Earbud) => earbud.setDemoFlashBytes(0x7000, new Uint8Array(64).fill(0xff));

const LEFT_CUT_OFF: HuilianBefore = { halfWritten: "left", sure: true, onlyAsked: null };
const ONLY_ASKED: HuilianBefore = { halfWritten: null, sure: false, onlyAsked: "connected" };

describe("the end of a Huilian update", () => {
  it("is a success when the earbud leaves right after the restart command", async () => {
    const { earbud, flash, lines } = await setUp();
    earbud.leaveOn = { cmd: HUILIAN_OTA_CMD.REBOOT, when: "after" };
    const result = await flash();
    expect(result.restart).toBe("link-closed");
    expect(result.earbud).toBe("left");
    expect(result.needsSecondBudPass).toBe(true);
    expect(lines().at(-1)).toContain("flash.hl.doneUnconfirmed.left");
    expect(earbud.count(HUILIAN_OTA_CMD.REBOOT)).toBe(1);
  });

  it("is not a success when the link drops before the restart command is out", async () => {
    const { earbud, flash } = await setUp();
    earbud.leaveOn = { cmd: HUILIAN_OTA_CMD.REBOOT, when: "before" };
    await expect(flash()).rejects.toEqual(saying("flash.hl.notRestarted.left"));
  });

  it("says the update is written when the restart command gets no answer", async () => {
    const { earbud, flash } = await setUp();
    earbud.silentOn = HUILIAN_OTA_CMD.REBOOT;
    await expect(flash()).rejects.toEqual(
      saying("flash.hl.notRestarted.left", "55 AA 04: no reply"),
    );
    expect(earbud.count(HUILIAN_OTA_CMD.REBOOT)).toBe(3);
  });

  it("reports a confirmed restart as before", async () => {
    const { earbud, flash, lines } = await setUp();
    earbud.otaSide = HUILIAN_OTA_SIDE.BOTH;
    expect(await flash()).toMatchObject({
      restart: "acknowledged",
      earbud: "both",
      needsSecondBudPass: false,
    });
    expect(lines().at(-1)).toContain("flash.hl.done.both");
  });
});

describe("what a stopped Huilian update means for the earbud", () => {
  it("nothing was written before the prepare command", async () => {
    const cancelled = await setUp();
    const stop = new AbortController();
    stop.abort();
    await expect(cancelled.flash({ signal: stop.signal })).rejects.toEqual(
      saying("flash.cancelledEarly"),
    );
    expect(cancelled.earbud.sent).toEqual([]);

    const dropped = await setUp();
    dropped.earbud.leaveOn = { cmd: HUILIAN_OTA_CMD.ENTER, when: "after" };
    await expect(dropped.flash()).rejects.toEqual(saying("flash.linkDropped"));
  });

  it("blames the link, not the battery, when it drops while Studio checks the earbuds", async () => {
    const { client, earbud, flash } = await setUp();
    vi.spyOn(client, "sendHex").mockImplementation(async () => {
      await earbud.close();
      throw new Error("GATT server is disconnected.");
    });
    await expect(flash()).rejects.toEqual(saying("flash.linkDropped", "preflight"));
    expect(earbud.sent).toEqual([]);
  });

  it("nothing was written when the update is cancelled right before the prepare command", async () => {
    const { earbud, flash } = await setUp();
    const stop = new AbortController();
    const cancelled = flash({
      signal: stop.signal,
      onProgress: (p) => p.stage === "prepare" && stop.abort(),
    });
    await expect(cancelled).rejects.toEqual(saying("flash.cancelledEarly"));
    expect(earbud.sent).toContain(HUILIAN_OTA_CMD.ENTER);
    expect(earbud.sent).not.toContain(HUILIAN_OTA_CMD.PREPARE);
  });

  it("nothing was written, and no step said so, when it is cancelled during the prepare command", async () => {
    const { earbud, flash, progress } = await setUp();
    const stop = new AbortController();
    const write = earbud.write.bind(earbud);
    earbud.write = async (data) => {
      await write(data);
      if (data[2] === HUILIAN_OTA_CMD.PREPARE) {
        // The answer is there before the cancellation.
        await new Promise((done) => setTimeout(done, 5));
        stop.abort();
      }
    };
    await expect(flash({ signal: stop.signal })).rejects.toEqual(saying("flash.cancelledEarly"));
    expect(earbud.sent).toContain(HUILIAN_OTA_CMD.PREPARE);
    expect(earbud.sent).not.toContain(HUILIAN_OTA_CMD.METADATA);
    expect(progress.map((p) => p.stage)).not.toContain("metadata");
  });

  it.each([
    ["at the prepare command, which it does not receive", "before", HUILIAN_OTA_CMD.PREPARE],
    ["right after the prepare command", "after", HUILIAN_OTA_CMD.PREPARE],
  ] as const)("says that nothing was installed when the link drops %s", async (_, when, cmd) => {
    const { earbud, flash } = await setUp();
    earbud.leaveOn = { cmd, when };
    await expect(flash()).rejects.toEqual(saying("flash.linkDropped"));
    expect(earbud.sent).not.toContain(HUILIAN_OTA_CMD.METADATA);
  });

  it.each([
    ["the metadata command", HUILIAN_OTA_CMD.METADATA],
    ["the first part", HUILIAN_OTA_CMD.DATA],
    ["the check", HUILIAN_OTA_CMD.VERIFY],
  ])("never promises the old firmware still works after %s", async (_, cmd) => {
    const { earbud, flash } = await setUp();
    earbud.otaSide = HUILIAN_OTA_SIDE.RIGHT;
    earbud.leaveOn = { cmd, when: "after" };
    await expect(flash()).rejects.toEqual(saying("flash.hl.partway.right"));
  });

  it("does not promise it either on an earbud that was interrupted earlier", async () => {
    const { earbud, flash } = await setUp();
    earbud.setState(0x11, new Uint8Array([1]));
    earbud.leaveOn = { cmd: HUILIAN_OTA_CMD.ENTER, when: "after" };
    await expect(flash()).rejects.toEqual(saying("flash.hl.partway.connected"));
  });

  it("names no side when the earbud does not say which one it is", async () => {
    const { earbud, flash, progress } = await setUp();
    earbud.otaSide = 0;
    const result = await flash();
    expect(result.earbud).toBe("connected");
    const sides = progress.flatMap((p) => (p.earbud ? [p.earbud] : []));
    expect(new Set(sides)).toEqual(new Set(["connected"]));
  });
});

describe("a Huilian update while one earbud is half-written from before", () => {
  const RIGHT_ANSWERS = { otaSide: HUILIAN_OTA_SIDE.RIGHT };

  it.each([
    ["gives no answer to the start command", (e: Earbud) => (e.silentOn = HUILIAN_OTA_CMD.ENTER)],
    ["refuses the start command", (e: Earbud) => (e.otaStatusOverride[HUILIAN_OTA_CMD.ENTER] = 5)],
    ["leaves at the start command", (e: Earbud) => (e.leaveOn = { cmd: HUILIAN_OTA_CMD.ENTER, when: "after" })],
  ])("never sends both into the case when the other one %s", async (_, misbehave) => {
    const { earbud, flash } = await setUp({ before: LEFT_CUT_OFF });
    Object.assign(earbud, RIGHT_ANSWERS);
    misbehave(earbud);
    await expect(flash()).rejects.toEqual(saying("flash.hl.partway.left"));
    expect(earbud.sent).not.toContain(HUILIAN_OTA_CMD.PREPARE);
  });

  it("names both once the other one is half-written as well", async () => {
    const { earbud, flash } = await setUp({ before: LEFT_CUT_OFF });
    Object.assign(earbud, RIGHT_ANSWERS);
    earbud.leaveOn = { cmd: HUILIAN_OTA_CMD.DATA, when: "after" };
    await expect(flash()).rejects.toEqual(saying("flash.hl.partway.both"));
  });

  it("takes the caller's word that an earbud in update mode is whole", async () => {
    const { earbud, flash } = await setUp({ before: ONLY_ASKED, preserveLiveEq2p: true });
    earbud.setState(0x11, new Uint8Array([1]));
    earbud.silentOn = HUILIAN_OTA_CMD.ENTER;
    await expect(flash()).rejects.toEqual(saying("flash.noAnswer.both"));
    earbud.silentOn = null;
    expect(await flash()).toMatchObject({ eq2pPreserved: true, eqNotKept: null });
  });

  const levels = (right: number, left: number) => new Uint8Array([right, left, 78]);

  it("finishes it from 20 % on, and starts nothing new below 50 %", async () => {
    const own = await setUp();
    own.earbud.setState(0x11, new Uint8Array([1]));
    own.earbud.setState(0x09, levels(51, 20));
    expect((await own.flash()).earbud).toBe("left");

    const noted = await setUp({ before: LEFT_CUT_OFF });
    noted.earbud.setState(0x09, levels(20, 48));
    expect((await noted.flash()).earbud).toBe("left");

    // The whole one answers: it can wait, and takes no risk that it did not take before.
    const other = await setUp({ before: LEFT_CUT_OFF });
    Object.assign(other.earbud, RIGHT_ANSWERS);
    other.earbud.setState(0x09, levels(80, 30));
    await expect(other.flash()).rejects.toEqual(saying("flash.hl.otherLow.right"));
    expect(other.earbud.sent).toEqual([HUILIAN_OTA_CMD.ENTER]);

    const whole = await setUp({ before: ONLY_ASKED });
    whole.earbud.setState(0x11, new Uint8Array([1]));
    whole.earbud.setState(0x09, levels(51, 48));
    await expect(whole.flash()).rejects.toEqual(saying("flash.batteryLow.both"));
    expect(whole.earbud.sent).toEqual([]);
  });

  it.each([
    ["a note that may be about another pair", { ...LEFT_CUT_OFF, sure: false }, HUILIAN_OTA_SIDE.LEFT],
    ["earbuds that do not name themselves", { ...LEFT_CUT_OFF, halfWritten: "connected" }, 0],
  ] as const)("keeps to 50 %% with %s, when the earbud says that it does not wait", async (_, before, side) => {
    const { earbud, flash } = await setUp({ before });
    earbud.otaSide = side;
    earbud.setState(0x09, levels(51, 48));
    await expect(flash()).rejects.toEqual(saying("flash.hl.otherLow.connected", "L: 48%, R: 51%"));
    expect(earbud.sent).toEqual([]);
    // It waits, so it is the one.
    earbud.setState(0x11, new Uint8Array([1]));
    expect((await flash()).version).toBeTruthy();
  });

  it("finishes one that names no side and does not say whether it waits", async () => {
    const { earbud, flash } = await setUp({ before: { ...LEFT_CUT_OFF, halfWritten: "connected" } });
    earbud.otaSide = 0;
    earbud.silentCommands.add(0x11);
    earbud.setState(0x09, levels(51, 20));
    expect((await flash()).earbud).toBe("connected");
  }, 15_000);

  it("knows the one that was only told to wait from the one that was cut off", async () => {
    const asked = { ...ONLY_ASKED, onlyAsked: "left" } as const;
    const heard: Array<[string, boolean | null]> = [];
    const right = await setUp({ before: asked, onAnswer: (...answer) => heard.push(answer) });
    Object.assign(right.earbud, RIGHT_ANSWERS);
    right.earbud.setState(0x11, new Uint8Array([1]));
    right.earbud.leaveOn = { cmd: HUILIAN_OTA_CMD.PREPARE, when: "before" };
    await expect(right.flash()).rejects.toEqual(saying("flash.hl.partway.right"));
    expect(heard).toEqual([["right", true]]);
    expect(huilianWaits(asked, true, "right")).toBe(true);
    expect(huilianWaits(asked, true, "left")).toBe(false);
    expect(huilianWaits(asked, true)).toBe(false);
    expect(huilianWaits(LEFT_CUT_OFF, true)).toBe(true);
    expect(huilianWaits(LEFT_CUT_OFF, null)).toBe(false);
  });

  it("says what charging can do when even that is not there", async () => {
    const { earbud, flash } = await setUp({ before: LEFT_CUT_OFF });
    earbud.setState(0x09, levels(51, 19));
    await expect(flash()).rejects.toEqual(saying("flash.hl.finishLow", "L: 19%, R: 51%"));
    expect(earbud.sent).toEqual([]);
  });
});

describe("the EQ calibration on Huilian earbuds", () => {
  /** What the update put on the earbud in place of its calibration. */
  const written = (earbud: Earbud, pkg: { partitions: Array<{ tag: string; offset: number }> }) => {
    const { offset } = pkg.partitions.find((p) => p.tag === "EQ2P")!;
    return Uint8Array.from({ length: COPY.length }, (_, i) => {
      const chunk = earbud.otaWrittenChunks.find((c) => c.offset <= offset + i && offset + i < c.offset + c.data.length)!;
      return chunk.data[offset + i - chunk.offset];
    });
  };
  const COPY = new HuilianDemoTransport().customEqFlash.map((b, i) => (i % 7 === 3 ? b ^ 0x15 : b));

  it("of a half-written earbud is the one that was read before", async () => {
    const asked: string[] = [];
    const given: Array<string | null> = [];
    const { earbud, flash, pkg, lines } = await setUp({
      preserveLiveEq2p: true,
      savedEq2p: (which) => (asked.push(which), COPY),
      onEq2p: (_, which) => given.push(which),
    });
    earbud.setState(0x11, new Uint8Array([1]));
    expect(await flash()).toMatchObject({ eq2pPreserved: true, eqNotKept: null });
    expect(written(earbud, pkg)).toEqual(COPY);
    expect(asked).toEqual(["left"]);
    expect(given).toEqual(["left"]);
    expect(lines().join("\n")).not.toContain("flash.hl.eq.interrupted");
  });

  it("of a whole earbud is the one it holds now, whatever was read before", async () => {
    const { earbud, flash, pkg } = await setUp({ preserveLiveEq2p: true, before: { ...LEFT_CUT_OFF, halfWritten: "right" }, savedEq2p: () => COPY });
    await flash();
    expect(written(earbud, pkg)).toEqual(earbud.customEqFlash);
  });

  it("falls back on what was read before when it reads back damaged", async () => {
    const { earbud, flash, pkg } = await setUp({ preserveLiveEq2p: true, before: LEFT_CUT_OFF, savedEq2p: () => COPY });
    earbud.setDemoFlashBytes(0x7000, new Uint8Array([0xde, 0xad]));
    await flash();
    expect(written(earbud, pkg)).toEqual(COPY);

    const none = await setUp({ preserveLiveEq2p: true, before: LEFT_CUT_OFF, savedEq2p: () => null });
    none.earbud.setDemoFlashBytes(0x7000, new Uint8Array([0xde, 0xad]));
    await expect(none.flash()).rejects.toEqual(saying("flash.hl.eq.unreadable"));
    expect(none.earbud.sent).toEqual([HUILIAN_OTA_CMD.ENTER]);
  });

  it("is not taken from a half-written earbud when nothing shows that it is still whole", async () => {
    const given: Uint8Array[] = [];
    const { earbud, flash, pkg } = await setUp({
      preserveLiveEq2p: true,
      before: LEFT_CUT_OFF,
      savedEq2p: () => null,
      onEq2p: (bytes) => given.push(bytes),
    });
    const { partitions } = await readHuilianLivePartitionTable(new HuilianClient(earbud));
    earbud.setDemoPartitionTable({
      version: 261118,
      partitions: partitions.map((p) => ({ ...p, crc: p.tag === "EQ2P" ? 0 : p.crc })),
    });
    const result = await flash();
    expect(result).toMatchObject({ eq2pPreserved: false, eqNotKept: { text: { key: "flash.hl.eq.interrupted" } } });
    const { offset } = pkg.partitions.find((p) => p.tag === "EQ2P")!;
    expect(written(earbud, pkg)).toEqual(pkg.rawBytes.slice(HUILIAN_UP_HEADER_LENGTH + offset, HUILIAN_UP_HEADER_LENGTH + offset + COPY.length));
    expect(given).toEqual([]);
  });

  it("is read from an earbud that waits for an update, while nothing was erased there", async () => {
    const given: Uint8Array[] = [];
    const { earbud, flash, pkg, lines } = await setUp({
      preserveLiveEq2p: true,
      savedEq2p: () => null,
      onEq2p: (bytes) => given.push(bytes),
    });
    earbud.setState(0x11, new Uint8Array([1]));
    expect(await flash()).toMatchObject({ eq2pPreserved: true, eqNotKept: null });
    expect(written(earbud, pkg)).toEqual(earbud.customEqFlash);
    expect(given).toEqual([earbud.customEqFlash]);
    expect(lines().join("\n")).not.toContain("flash.hl.eq.interrupted");
  });

  it("is only handed out when the one on the earbud is about to be erased", async () => {
    const given: string[] = [];
    const { earbud, flash } = await setUp({ preserveLiveEq2p: true, onEq2p: (_, which) => given.push(which) });
    const stop = new AbortController();
    const early = flash({ signal: stop.signal, onProgress: (p) => p.stage === "prepare" && stop.abort() });
    await expect(early).rejects.toEqual(saying("flash.cancelledEarly"));
    expect(given).toEqual([]);
    earbud.setState(0x11, new Uint8Array([0]));
    earbud.leaveOn = { cmd: HUILIAN_OTA_CMD.METADATA, when: "before" };
    await expect(flash()).rejects.toEqual(saying("flash.hl.partway.left"));
    expect(given).toEqual(["left"]);
  });

  it("is only called lost once the earbud has said which one it is, and before anything is written", async () => {
    const stop = new AbortController();
    const { earbud, flash } = await setUp({ preserveLiveEq2p: true, savedEq2p: () => null, signal: stop.signal });
    earbud.setState(0x11, new Uint8Array([1]));
    erase(earbud);
    const seen: string[] = [];
    const stopped = flash({
      onProgress: (p) => {
        seen.push(p.text?.key ?? "");
        if (p.text?.key === "flash.hl.eq.interrupted") stop.abort();
      },
    });
    await expect(stopped).rejects.toEqual(saying("flash.hl.partway.left"));
    expect(earbud.sent).toEqual([HUILIAN_OTA_CMD.ENTER]);
    expect(seen.at(-1)).toBe("flash.hl.eq.interrupted");
  });

  it("is kept without a warning in the normal case", async () => {
    const { flash, lines } = await setUp({ preserveLiveEq2p: true });
    expect(await flash()).toMatchObject({ eq2pPreserved: true, eqNotKept: null });
    expect(lines().join("\n")).toContain("flash.hl.eq.saving");
  });

  it("says so before writing when it cannot be kept", async () => {
    const { earbud, flash, lines } = await setUp({ preserveLiveEq2p: true });
    earbud.setState(0x11, new Uint8Array([1]));
    erase(earbud);
    const result = await flash();
    expect(result.eq2pPreserved).toBe(false);
    expect(result.eqNotKept?.text.key).toBe("flash.hl.eq.interrupted");
    const said = lines();
    const warned = said.findIndex((line) => line.startsWith("flash.hl.eq.interrupted"));
    expect(warned).toBeGreaterThan(-1);
    expect(warned).toBeLessThan(said.findIndex((line) => line.startsWith("flash.prepare")));
  });

  it("is not mentioned when the owner did not ask to keep it", async () => {
    const { earbud, flash, lines } = await setUp({ preserveLiveEq2p: false });
    earbud.setState(0x11, new Uint8Array([1]));
    expect(await flash()).toMatchObject({ eq2pPreserved: false, eqNotKept: null });
    expect(lines().join("\n")).not.toContain("flash.hl.eq.");
  });

  it("can be asked about before the update starts", async () => {
    const { client, pkg } = await setUp();
    const livePartitionTable = await readHuilianLivePartitionTable(client);
    const ask = (change: Partial<Parameters<typeof huilianEqRefusal>[0]>) =>
      huilianEqRefusal({ pkg, livePartitionTable, inOtaMode: false, ...change })?.text.key ?? null;
    expect(ask({})).toBeNull();
    expect(ask({ inOtaMode: true })).toBe("flash.hl.eq.interrupted");
    expect(ask({ livePartitionTable: { ...livePartitionTable, eq2p: null } })).toBe(
      "flash.hl.eq.notOnEarbuds",
    );
    const partitions = pkg.partitions.filter((p) => p.tag !== "EQ2P");
    expect(ask({ pkg: { ...pkg, partitions } })).toBe("flash.hl.eq.notInFile");
  });

  it("stops before writing when the calibration reads back damaged", async () => {
    const { earbud, flash } = await setUp({ preserveLiveEq2p: true });
    earbud.setDemoFlashBytes(0x7000, new Uint8Array([0xde, 0xad]));
    await expect(flash()).rejects.toEqual(saying("flash.hl.eq.unreadable"));
    expect(earbud.sent).toEqual([]);
  });
});

describe("what a Huilian update may erase", () => {
  const gate = (pkg: HuilianUpPackageInfo, livePartitionTable: HuilianLivePartitionTable) =>
    checkHuilianSafetyGates({
      pkg,
      livePartitionTable,
      deviceProductModel: pkg.productMode,
      deviceChipModel: "SL6801",
      deviceFirmwareVersion: "2312191611",
    }).gates.partitionLock;

  it.each([
    ["has its index below 0x3000", { indexPosition: 0x2000 }],
    ["has its index above 0x3000", { indexPosition: 0x4000 }],
    ["announces less than 0xD000 bytes, which erases the whole chip", { transferRegionLength: 0xcfff }],
    ["announces more than there is below the updater", { transferRegionLength: 0x1d2000 }],
  ])("sends nothing for a file that %s", async (_, change) => {
    const { client, earbud, pkg } = await setUp();
    const changed = { ...pkg, ...change };
    // Only the updater of this earbud starts where the demo file has its own.
    earbud.setDemoPartitionTable({
      version: 261118,
      partitions: ["FIRM", "OTAP"].map((tag) => ({ tag, offset: tag === "OTAP" ? pkg.otaPosition : 0x4000, length: 0x100, crc: 0 })),
    });
    const table = await readHuilianLivePartitionTable(client);
    expect(gate(pkg, table)).toMatchObject({ ok: true });
    expect(gate(changed, table)).toMatchObject({ ok: false, text: { key: "flash.hl.layout.other" } });
    for (const enforceLivePartitionLock of [true, false]) {
      await expect(flashHuilianOta(client, changed, { enforceLivePartitionLock })).rejects.toEqual(
        saying("flash.hl.layout.other"),
      );
    }
    expect(earbud.sent).toEqual([]);
  });

  const bundled = fs.readdirSync("public/firmware").filter((name) => name.endsWith(".up"));

  it.each(bundled)("lets the bundled %s through", async (name) => {
    const pkg = await parseHuilianUpPackage(new Uint8Array(fs.readFileSync(`public/firmware/${name}`)));
    const part = (tag: string) => pkg.partitions.find((p) => p.tag === tag) ?? null;
    const table = { otap: part("OTAP"), psmp: part("PSMP") } as HuilianLivePartitionTable;
    expect(gate(pkg, table)).toMatchObject({ ok: true });
  });
});

describe("what the checks say about the chip", () => {
  it("never claims a match the earbuds did not report", async () => {
    const { pkg } = await setUp();
    const chip = (deviceChipModel: string) =>
      checkHuilianSafetyGates({
        pkg,
        livePartitionTable: null,
        deviceProductModel: "H2S Ultra",
        deviceChipModel,
        deviceFirmwareVersion: "2312191611",
      }).gates.chipLock;
    expect(chip("SL6801")).toMatchObject({ ok: true, text: { key: "flash.hl.chip.ok" } });
    expect(chip("")).toMatchObject({ ok: true, text: { key: "flash.hl.chip.notReported" } });
    expect(chip("247B")).toMatchObject({ ok: true, text: { key: "flash.hl.chip.other" } });
    expect(chip("SL6806")).toMatchObject({ ok: false, text: { key: "flash.file.wrongChip" } });
  });
});
