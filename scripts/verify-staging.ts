/** Offline full-image rehearsal. No Bluetooth transport, no hardware writes.
 * Run from web with vite-node scripts/verify-staging.ts -- path/to/package.bin [demo profile]
 */
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { flashTwsFota } from "../src/lib/fota";
import { RaceClient } from "../src/lib/race";
import { DemoTransport } from "../src/lib/transport";
import { YfyDevice } from "../src/lib/yfy";

const [path, profile = "865.10"] = process.argv.slice(2).filter((arg) => arg !== "--");
if (!path) throw new Error("Provide a firmware package path.");
const image = readFileSync(path);
// The simulated earbuds must be the model the package is for (e.g. 705.59 for an S705 file).
const device = new DemoTransport(profile as ConstructorParameters<typeof DemoTransport>[0]);
const race = new RaceClient(device);

try {
  // Read the simulated earbuds the way the app does: the flasher refuses a device whose
  // model or battery level is unknown, so the rehearsal has to pass the same gates.
  const { info } = await new YfyDevice(race).handshakeAndRead();
  const { pkg, commit } = await flashTwsFota(
    race,
    new Uint8Array(image),
    info.batteryAgent,
    info.batteryPartner,
    { expectedDeviceVersion: info.firmwareVersion, onProgress: () => {} },
  );
  // Reconstruct from the simulator's independent sector maps, including blank pages.
  for (const [index, sectors] of device.flash.entries()) {
    const chunks: Uint8Array[] = [];
    for (let offset = 0; offset < image.length; offset += 4096) {
      const sector = sectors.get(0x4a0000 + offset);
      if (!sector) throw new Error(`Missing sector at offset ${offset} on bud ${index}`);
      chunks.push(sector);
    }
    const staged = Buffer.concat(chunks).subarray(0, image.length);
    if (!staged.equals(image)) throw new Error(`Image mismatch on bud ${index}`);
    console.log("Simulated bud", index, pkg.version, createHash("sha256").update(staged).digest("hex"));
  }
  await commit();
  console.log("Simulated reboot OK. Relayed pages", device.relayedWrites);
} finally {
  await race.close();
}
