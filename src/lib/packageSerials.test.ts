import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { identityDrift, type IdentitySession, loadIdentity, rememberIdentity } from "./identityGuard";

/**
 * The settings template of a package can hold a serial number of its own (NVKEY 0xFB01). It
 * replaces the one of the pair, and looks just as real. This reads it out of the packages that
 * come with Studio. They are packed with LZMA, which Node can't open. Those for AB157x are
 * encrypted on top of that, so this says nothing about them.
 */
const DIR = new URL("../../public/firmware/", import.meta.url);
const RECORD = /\x0f(.)\x00\x01\xfb\xff+([0-9A-Za-z]+)/s;

/** Null when the package brings none, undefined when it can't be opened. */
function serialIn(file: string): string | null | undefined {
  const packed = readFileSync(new URL(file, DIR)).subarray(0x1000);
  const { stdout, status } = spawnSync("xz", ["--format=lzma", "-dc"], { input: packed, maxBuffer: 32 << 20 });
  if (status !== 0) return undefined;
  const [, length, serial] = RECORD.exec(stdout.toString("latin1")) ?? [];
  return serial?.slice(0, length.charCodeAt(0)) ?? null;
}

const canUnpack = spawnSync("xz", ["--version"]).status === 0;

describe.skipIf(!canUnpack)("a package that brings its own serial number", () => {
  const brought = new Map<string, string>();
  const closed: string[] = [];
  beforeAll(() => {
    for (const file of readdirSync(DIR).filter((f) => f.endsWith("_fota.bin"))) {
      const serial = serialIn(file);
      if (serial === undefined) closed.push(file);
      else if (serial) brought.set(file, serial);
    }
  }, 120_000);

  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  afterAll(() => vi.unstubAllGlobals());

  let id = 1;
  const headset = (bluetoothName: string, serial: string, firmwareVersion: string): IdentitySession => ({
    id: id++,
    kind: "webserial",
    info: { bluetoothName, serial, firmwareVersion, modelNumber: "A2096", fotaCompany: null },
  });

  it("is known, for every package in Studio that can be opened", () => {
    expect(closed.filter((f) => !f.startsWith("V310.1."))).toEqual([]);
    expect([...brought.keys()].filter((f) => /^(H2[02]|S52)_/.test(f))).toHaveLength(brought.size);
    expect(brought.size).toBeGreaterThan(0);
    for (const [file, serial] of brought) {
      const version = file.slice(file.indexOf("V"), file.indexOf("_", 5));
      store.clear();
      rememberIdentity(headset("My Max", "TESTSERIAL01", version));
      const after = headset("AirPods Max", serial, version);
      const offer = loadIdentity(after);
      // Whose headset it is, only the owner knows. Without the question both would be lost.
      expect(offer, file).toMatchObject({ samePair: false });
      expect(identityDrift(offer, "AirPods Max", serial), file).toEqual({ name: "My Max", serial: "TESTSERIAL01" });
    }
  });

  it("does not replace the owner's own in the copy, when the next update follows", () => {
    const serial = [...brought.values()][0];
    store.clear();
    rememberIdentity(headset("My Max", "TESTSERIAL01", "V152.6.20.125"));
    const after = headset("AirPods Max", serial, "V152.6.20.125");
    loadIdentity(after);
    rememberIdentity(after);
    const again = headset("AirPods Max", serial, "V152.6.20.126");
    expect(identityDrift(loadIdentity(again), "AirPods Max", serial)).toEqual({ name: "My Max", serial: "TESTSERIAL01" });
  });
});
