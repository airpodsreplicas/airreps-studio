/**
 * Terminal driver for the Studio TWS FOTA flasher (same code as the web app).
 *   npx vite-node scripts/flash-cli.ts -- probe <bt-addr>
 *   npx vite-node scripts/flash-cli.ts -- audit <bt-addr>
 *   npx vite-node scripts/flash-cli.ts -- rename <bt-addr> <name>
 *   npx vite-node scripts/flash-cli.ts -- flash <bt-addr> <file.bin> [--commit] [--log path] [--project code]
 * Talks to the earbuds through scripts/rfcomm_bridge.py (macOS IOBluetooth, RFCOMM 21).
 */
import { spawn } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  RACE_CMD,
  RaceClient,
  buildRaceFrame,
  toHex,
  type ByteTransport,
} from "../src/lib/race";
import { asFotaFrame, flashTwsFota, parseFotaPackage } from "../src/lib/fota";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2).filter((a) => a !== "--");
const [mode, addr, file] = args;
const commitAfter = args.includes("--commit");
const logPath =
  args[args.indexOf("--log") + 1] && args.includes("--log")
    ? args[args.indexOf("--log") + 1]
    : "/tmp/fota-cli.log";

function openBridge(address: string): Promise<ByteTransport> {
  const py = path.resolve(here, "../../.venv/bin/python");
  const child = spawn(py, [path.join(here, "rfcomm_bridge.py"), address], {
    stdio: ["pipe", "pipe", "pipe"],
  });
  const dataCbs = new Set<(c: Uint8Array) => void>();
  const discCbs = new Set<() => void>();
  let connected = false;
  return new Promise((resolve, reject) => {
    child.stderr.on("data", (d: Buffer) => {
      const s = d.toString();
      process.stderr.write(s);
      if (!connected && s.includes("open mtu=")) {
        connected = true;
        resolve(transport);
      }
    });
    child.stdout.on("data", (d: Buffer) => {
      for (const cb of dataCbs) cb(new Uint8Array(d));
    });
    child.on("exit", (code) => {
      connected = false;
      for (const cb of discCbs) cb();
      reject(new Error(`bridge exited (${code})`));
    });
    const transport: ByteTransport = {
      kind: "webserial",
      name: "rfcomm-bridge",
      get connected() {
        return connected;
      },
      onData(cb) {
        dataCbs.add(cb);
        return () => dataCbs.delete(cb);
      },
      onDisconnect(cb) {
        discCbs.add(cb);
        return () => discCbs.delete(cb);
      },
      async write(data) {
        child.stdin.write(Buffer.from(data));
      },
      async close() {
        child.stdin.end();
        await new Promise((r) => setTimeout(r, 300));
        child.kill();
      },
    };
  });
}

async function req(race: RaceClient, cmd: number, payload?: Uint8Array, ms = 2500) {
  try {
    const f = await race.request(
      buildRaceFrame(cmd, payload),
      (x) => x.cmd === cmd && x.type !== 0x5a,
      ms,
    );
    return f.payload;
  } catch (e) {
    return null;
  }
}

async function main() {
  if (!addr || !["cancel", "hash", "rename", "audit", "nvdump", "settings", "probe", "flash"].includes(mode)) {
    throw new Error("Provide a valid command and Bluetooth address.");
  }
  if (mode === "rename" && (!file || file.startsWith("--"))) throw new Error("Missing name.");
  const logFrames = mode !== "audit" && mode !== "rename";
  if (logFrames) writeFileSync(logPath, "");
  const t = await openBridge(addr);
  const race = new RaceClient(t);
  const t0 = Date.now();
  if (logFrames) race.onLog((e) =>
    appendFileSync(
      logPath,
      `${((e.ts ?? Date.now()) - t0).toString().padStart(8)} ${e.dir} ${e.hex}\n`,
    ),
  );
  const shutdown = async () => {
    await race.close().catch(() => {});
    await t.close().catch(() => {});
  };
  process.on("SIGINT", () => void shutdown().then(() => process.exit(130)));

  const peer = await race.getPeerDestination();
  console.log("peer:", peer);
  const bat = await req(race, RACE_CMD.TWS_GET_BATTERY);
  console.log("battery raw:", bat && toHex(bat));
  console.log("build:", await race.getBuildInfo().catch(() => null));

  if (mode === "cancel") {
    const f = asFotaFrame(buildRaceFrame(RACE_CMD.FOTA_STOP, new Uint8Array([7, 3, 0])));
    const r = await race
      .request(f, (x) => x.cmd === RACE_CMD.FOTA_STOP && x.type !== 0x5a, 4000)
      .catch(() => null);
    console.log("cancel reply:", r && toHex(r.payload));
    await shutdown();
    return;
  }
  if (mode === "hash") {
    // npx vite-node scripts/flash-cli.ts -- hash <addr> <file.bin>
    const data = new Uint8Array(readFileSync(file));
    const want = toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", data)));
    for (const role of [0, 1]) {
      const q = new Uint8Array(10);
      const dv = new DataView(q.buffer);
      q[1] = role;
      dv.setUint32(2, 0x4b1000, true);
      dv.setUint32(6, data.length, true);
      const r = await race
        .request(
          buildRaceFrame(RACE_CMD.STORAGE_PARTITION_SHA256, q),
          (x) => x.cmd === RACE_CMD.STORAGE_PARTITION_SHA256 && x.type === 0x5d && x.payload[2] === role,
          30000,
        )
        .catch(() => null);
      const got = r ? toHex(r.payload.subarray(11, 43)) : null;
      console.log(`flash ${role ? "partner" : "agent"}:`, got === want ? "MATCHES file" : `differs (${got?.slice(0, 16)})`);
    }
    const st = await race
      .request(buildRaceFrame(RACE_CMD.FOTA_TWS_QUERY_STATE), (x) => x.cmd === RACE_CMD.FOTA_TWS_QUERY_STATE && x.type === 0x5d, 4000)
      .catch(() => null);
    console.log("tws state:", st && toHex(st.payload));
    await shutdown();
    return;
  }
  if (mode === "rename" || mode === "audit") {
    const { YfyDevice } = await import("../src/lib/yfy");
    const dev = new YfyDevice(race);
    try {
      const { settings } = await dev.handshakeAndRead();
      if (mode === "rename") {
        await dev.setBluetoothName(file);
        console.log("Name verified on both earbuds.");
      } else {
        console.log("Multipoint:", settings.empEnabled ?? "not reported");
        console.log("Switching mode:", settings.empModeSupported ? settings.empMode : "not reported");
        const { records } = await dev.readNameRecords();
        const primary = records[0].agent;
        const label = (name: string | null) =>
          !name ? "empty" : name === "cc ultimate" ? "factory" : name === primary ? "matches primary" : "different";
        for (const { key, agent, partner } of records) {
          console.log(`0x${key.toString(16)}: primary ${label(agent)}, partner ${label(partner)}`);
        }
      }
    } finally {
      await shutdown();
    }
    return;
  }
  if (mode === "nvdump") {
    // Read-only sweep of NVKEY ids (default E000-FFFF) → JSON {id: hex}. For diffing pairs.
    const [lo, hi] = (file ?? "e000-ffff").split("-").map((h) => parseInt(h, 16));
    const outPath = args[args.indexOf("--out") + 1] ?? "/tmp/nvdump.json";
    const found: Record<string, string> = {};
    const t1 = Date.now();
    for (let k = lo; k <= hi; k++) {
      const v = await race.readNvkey(k, 600).catch(() => null);
      if (v && v.length) found[k.toString(16).padStart(4, "0")] = toHex(v).replace(/\s/g, "");
      if ((k & 0xff) === 0xff)
        console.log(`0x${k.toString(16)} · ${Object.keys(found).length} keys · ${((Date.now() - t1) / 1000).toFixed(0)} s`);
    }
    writeFileSync(outPath, JSON.stringify(found, null, 1));
    console.log("NVDUMP DONE", Object.keys(found).length, "keys →", outPath);
    await shutdown();
    return;
  }
  if (mode === "settings") {
    // Read-only: YFY settings block + the listed NVKEYs. The default, 0xF204, is the AAC
    // codec switch (it was once taken for the multipoint flag).
    const { YfyDevice } = await import("../src/lib/yfy");
    const dev = new YfyDevice(race);
    const s = await dev.readSettings().catch((e) => String(e));
    console.log("settings:", JSON.stringify(s));
    const keys = (file ?? "f204").split(",").map((k) => parseInt(k, 16));
    for (const k of keys) {
      const v = await race.readNvkey(k, 1500).catch(() => null);
      console.log(`nvkey 0x${k.toString(16).padStart(4, "0")}:`, v ? toHex(v) : "—");
    }
    await shutdown();
    return;
  }
  if (mode === "probe") {
    const part = await req(race, RACE_CMD.FOTA_TWS_QUERY_PARTITION, new Uint8Array([0]), 5000);
    console.log("partition raw:", part && toHex(part));
    for (const role of [0, 1]) {
      const v = await race
        .request(
          buildRaceFrame(RACE_CMD.FOTA_GET_VERSION, new Uint8Array([role])),
          (x) => x.cmd === RACE_CMD.FOTA_GET_VERSION && x.type === 0x5d,
          4000,
        )
        .catch(() => null);
      const txt = v ? new TextDecoder().decode(v.payload).replace(/[^\x20-\x7e]+/g, " ").trim() : null;
      console.log(`version ${role ? "partner" : "agent"}:`, v && toHex(v.payload), "|", txt);
    }
    const st = await req(race, RACE_CMD.FOTA_TWS_QUERY_STATE, undefined, 3000);
    console.log("fota state raw:", st && toHex(st));
    await shutdown();
    return;
  }

  const data = new Uint8Array(readFileSync(file));
  const pkg = await parseFotaPackage(data);
  console.log("package:", pkg.version, "sha ok:", pkg.sha256Valid);
  // The flasher refuses a device whose model or battery level is unknown, so read both the
  // way the app does. `--project <code>` is the typed recovery confirmation for earbuds
  // that cannot report their version; it has to equal the package's project.
  const { YfyDevice } = await import("../src/lib/yfy");
  const { info } = await new YfyDevice(race).handshakeAndRead();
  // The flasher wants the connected bud and its partner, as the firmware tab passes them.
  console.log("device:", info.firmwareVersion, "battery:", info.batteryAgent, info.batteryPartner);
  const projectArg = args.includes("--project") ? args[args.indexOf("--project") + 1] : null;
  let lastMsg = "";
  const { commit } = await flashTwsFota(race, data, info.batteryAgent, info.batteryPartner, {
    expectedDeviceVersion: info.firmwareVersion,
    fallbackPkgHint: path.basename(file),
    recoveryProjectConfirmation: projectArg,
    onProgress: (p) => {
      if (p.message !== lastMsg) {
        lastMsg = p.message;
        console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${p.percent}% ${p.stage}: ${p.message}`);
      }
    },
  });
  console.log("STAGED OK");
  if (commitAfter) {
    await commit();
    console.log("COMMITTED — buds rebooting");
  }
  await shutdown();
}

main().catch(async (e) => {
  console.error("FAILED:", e instanceof Error ? e.message : e);
  process.exit(1);
});
