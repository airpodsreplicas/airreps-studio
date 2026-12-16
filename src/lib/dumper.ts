/**
 * Read-only Browser Firmware Dumper for Airoha AB157x/AB156x earbuds (`RACE 0x0403`).
 * Reads internal SPI flash pages (`256 bytes` each) without modifying a single byte,
 * letting the AirReps community back up or dump new firmware releases directly from Chrome.
 */

import {
  RACE_CMD,
  RACE_TYPE_RESPONSE,
  RaceClient,
  buildRaceFrame,
} from "./race";

export const RACE_STORAGE_READ_PAGE = RACE_CMD.STORAGE_PAGE_READ;

export interface DumpProgress {
  pagesRead: number;
  pagesTotal: number;
  bytesRead: number;
  bytesTotal: number;
  percent: number;
  etaSeconds: number | null;
}

export interface DumpPreset {
  id: string;
  label: string;
  description: string;
  startAddr: number;
  length: number;
}

export const DUMP_PRESETS: DumpPreset[] = [
  {
    id: "rofs-chimes",
    label: "Chimes & Voice Prompts (ROFS)",
    description: "0x46F000 · 192 KB (~5 sec) — all MP3 chimes & voice prompts",
    startAddr: 0x0046f000,
    length: 0x00030000,
  },
  {
    id: "nvdm-config",
    label: "NVDM / Settings & ANC Backup",
    description:
      "0x7E0000 · 128 KB (~4 sec) — backup serial, ANC, EQ & settings",
    startAddr: 0x007e0000,
    length: 0x00020000,
  },
  {
    id: "bootloader",
    label: "Bootloader & Partition Table",
    description:
      "0x000000 · 80 KB (~3 sec) — partition layout & FOTA bootloader",
    startAddr: 0x00000000,
    length: 0x00014000,
  },
  {
    id: "full-8mb",
    label: "Full 8 MB Flash Image",
    description:
      "0x000000 · 8 MB (~2–4 min) — complete firmware backup for modding",
    startAddr: 0x00000000,
    length: 0x00800000,
  },
];

export const DUMP_PRESETS_AB1561M: DumpPreset[] = [
  {
    id: "rofs-chimes",
    label: "Chimes & Voice Prompts (ROFS)",
    description: "0x1EA000 · 740 KB (~20 sec) — AB1561M AirPods Max chimes & prompts",
    startAddr: 0x001ea000,
    length: 0x000b9000,
  },
  {
    id: "nvdm-config",
    label: "NVKEY / Settings & ANC Backup",
    description: "0x1E0000 · 40 KB (~2 sec) — AB1561M NVKEY table & identity backup",
    startAddr: 0x001e0000,
    length: 0x0000a000,
  },
  {
    id: "bootloader",
    label: "Bootloader & Partition Table",
    description: "0x000000 · 76 KB (~3 sec) — partition layout & FOTA bootloader",
    startAddr: 0x00000000,
    length: 0x00013000,
  },
  {
    id: "full-4mb",
    label: "Full 4 MB Flash Image",
    description: "0x000000 · 4 MB (~1–2 min) — complete AB1561M flash backup for modding",
    startAddr: 0x00000000,
    length: 0x00400000,
  },
];

export const DUMP_PRESETS_AB1562: DumpPreset[] = [
  {
    id: "rofs-chimes",
    label: "Chimes & Voice Prompts (ROFS)",
    description: "0x1A6000 · 624 KB (~16 sec) — AB1562/1563 chimes & voice prompts",
    startAddr: 0x001a6000,
    length: 0x0009c000,
  },
  {
    id: "nvdm-config",
    label: "NVKEY / Settings & ANC Backup",
    description: "0x19B000 · 44 KB (~2 sec) — AB1562/1563 NVKEY table & identity backup",
    startAddr: 0x0019b000,
    length: 0x0000b000,
  },
  {
    id: "bootloader",
    label: "Bootloader & Partition Table",
    description: "0x000000 · 80 KB (~3 sec) — partition layout & FOTA bootloader",
    startAddr: 0x00000000,
    length: 0x00014000,
  },
  {
    id: "full-4mb",
    label: "Full 4 MB Flash Image",
    description: "0x000000 · 4 MB (~1–2 min) — complete AB1562/1563 flash backup for modding",
    startAddr: 0x00000000,
    length: 0x00400000,
  },
];

/**
 * Return flash dump presets matching the connected Airoha chip's actual SPI flash size
 * and partition layout (4 MB on AB1561M / AB1562 / AB1563 vs 8 MB on AB1571AM).
 */
export function getDumpPresetsForDevice(
  chipHint?: string | null,
  versionHint?: string | null,
): DumpPreset[] {
  const hint = `${chipHint ?? ""} ${versionHint ?? ""}`.toUpperCase();
  if (/AB1561|\bV?152\.|\bH20\b|\bH21\b|\bH22\b|\bH23\b|\bH230\b/.test(hint)) {
    return DUMP_PRESETS_AB1561M;
  }
  if (
    /AB156[23]|\bS505\b|\bH25\b|\bS62\b|\bS65\b|\bS45\b|\bS235\b|\bS305\b|\bV?310\.6\.|\bV?31\.6\./.test(
      hint,
    )
  ) {
    return DUMP_PRESETS_AB1562;
  }
  return DUMP_PRESETS;
}

/**
 * Read a contiguous flash region using Airoha's read-only `STORAGE_READ_PAGE` (0x0403).
 */
export async function dumpFlashRegion(
  race: RaceClient,
  startAddr: number,
  length: number,
  options: {
    storageType?: number;
    signal?: AbortSignal;
    onProgress: (p: DumpProgress) => void;
  },
): Promise<Uint8Array> {
  const storageType = options.storageType ?? 0;
  const pageCount = Math.ceil(length / 256);
  const out = new Uint8Array(pageCount * 256).fill(0xff);
  const startedAt = Date.now();

  for (let i = 0; i < pageCount; i++) {
    if (options.signal?.aborted) {
      throw new Error("Firmware dump cancelled.");
    }
    const addr = startAddr + i * 256;
    const reqPayload = new Uint8Array(6);
    const dv = new DataView(reqPayload.buffer);
    reqPayload[0] = storageType & 0xff;
    reqPayload[1] = 1; // 1 page
    dv.setUint32(2, addr, true);

    const resp = await race.request(
      buildRaceFrame(RACE_STORAGE_READ_PAGE, reqPayload),
      ({ cmd, type, payload }) => {
        if (cmd !== RACE_STORAGE_READ_PAGE || type !== RACE_TYPE_RESPONSE) return false;
        // A previous page can arrive after its timeout, even across a diagnostic
        // and a later dump. Only copy a page that echoes this exact request.
        // Some errors return just a status byte. Surface those without copying data.
        if (payload.length < 7) return payload.length > 0 && payload[0] !== 0;
        return payload[1] === reqPayload[0] &&
          (payload[0] !== 0 || payload[2] === 1) &&
          new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getUint32(3, true) === addr;
      },
      3000,
    );

    // Response payload: [status(1), storageType(1), pageCount(1), addr(4), reserved(1), data(256)]
    // Real Airoha hardware sends an 8-byte header (reserved byte 0x00 at offset 7 before the 256-byte page).
    if (resp.payload.length < 8 + 256 || resp.payload[0] !== 0) {
      const status = resp.payload[0];
      const statusStr =
        status !== undefined ? `0x${status.toString(16).toUpperCase()}` : "?";
      const boundaryHint =
        status === 0xfd && addr === 0x00400000
          ? " — reached end of 4 MB flash"
          : "";
      throw new Error(
        `Flash read failed at 0x${addr.toString(16)} (status ${statusStr}${boundaryHint})`,
      );
    }
    out.set(resp.payload.subarray(8, 8 + 256), i * 256);

    if (i % 8 === 0 || i + 1 === pageCount) {
      const done = i + 1;
      const elapsedSec = Math.max(0.05, (Date.now() - startedAt) / 1000);
      const rate = done / elapsedSec;
      const eta = rate > 0 ? Math.ceil((pageCount - done) / rate) : null;
      options.onProgress({
        pagesRead: done,
        pagesTotal: pageCount,
        bytesRead: done * 256,
        bytesTotal: pageCount * 256,
        percent: Math.round((done / pageCount) * 100),
        etaSeconds: eta,
      });
    }
  }

  return out.subarray(0, length);
}
