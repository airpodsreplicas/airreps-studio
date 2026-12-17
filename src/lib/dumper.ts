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
  type PeerDestination,
  type RaceFrame,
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

export type DumpSide = "left" | "right";

export interface DualCupDumpStep {
  side: DumpSide;
  isPartner: boolean;
  peer?: PeerDestination;
}

export type DualCupDumpPlan =
  | { ok: true; steps: DualCupDumpStep[] }
  | { ok: false; reason: "unknown-side" | "no-selection" }
  | { ok: false; reason: "missing-partner"; missingSide: DumpSide };

/**
 * Plan which cup(s) to dump on a dual-chip headset (e.g. H25).
 * Never guesses Left/Right when the live audio channel probe hasn't confirmed
 * the connected agent side, and only requires a linked partner when the
 * opposite cup is selected.
 */
export function planDualCupDump(input: {
  agentSide: DumpSide | null;
  partnerPeer: PeerDestination | null;
  dumpLeft: boolean;
  dumpRight: boolean;
}): DualCupDumpPlan {
  if (!input.agentSide) {
    return { ok: false, reason: "unknown-side" };
  }
  const sides: DumpSide[] = [
    ...(input.dumpLeft ? (["left"] as const) : []),
    ...(input.dumpRight ? (["right"] as const) : []),
  ];
  if (sides.length === 0) {
    return { ok: false, reason: "no-selection" };
  }
  const steps: DualCupDumpStep[] = [];
  for (const side of sides) {
    const isPartner = side !== input.agentSide;
    if (isPartner && !input.partnerPeer) {
      return { ok: false, reason: "missing-partner", missingSide: side };
    }
    steps.push(
      isPartner && input.partnerPeer
        ? { side, isPartner: true, peer: input.partnerPeer }
        : { side, isPartner: false },
    );
  }
  return { ok: true, steps };
}

/**
 * Build a side-aware filename for dual-chip H25 dumps using the same
 * project/chip/version/side tokens as official FOTA packages, while keeping
 * the `_dump` suffix so a raw flash dump is never mistaken for a FOTA package.
 */
export function buildDualCupDumpFilename(input: {
  fotaCompany?: string | null;
  fotaModule?: string | null;
  firmwareVersion?: string | null;
  side: DumpSide;
  presetId: string;
}): string {
  const company =
    (input.fotaCompany ?? "H25").replace(/[\\/:*?"<>|]+/g, "").trim() || "H25";
  const chip =
    /AB15\d{2}[A-Z0-9]*/i.exec(input.fotaModule ?? "")?.[0]?.toUpperCase() ??
    "AB1562AE";
  const version = (input.firmwareVersion ?? "unknown").replace(
    /[^A-Za-z0-9._-]+/g,
    "_",
  );
  return `${company}_${chip}_${version}_${input.side}_${input.presetId}_dump.bin`;
}

/**
 * Validate a `STORAGE_READ_PAGE` (0x0403) reply against the requested storage
 * type and flash address. Shared by direct and relayed reads so a late reply
 * for another address or storage type can never be copied into the output.
 */
export function matchesStorageReadPageReply(
  { cmd, type, payload }: Pick<RaceFrame, "cmd" | "type" | "payload">,
  storageType: number,
  addr: number,
): boolean {
  if (cmd !== RACE_STORAGE_READ_PAGE || type !== RACE_TYPE_RESPONSE) return false;
  // A previous page can arrive after its timeout, even across a diagnostic
  // and a later dump. Only copy a page that echoes this exact request.
  // Some errors return just a status byte. Surface those without copying data.
  if (payload.length < 8) return payload.length > 0 && payload[0] !== 0;
  // The request and response differ. Replies carry two metadata bytes after
  // storage (byte 2 can be zero), then the little-endian page address at offset 4.
  if (payload[1] !== (storageType & 0xff)) return false;
  if (payload[0] === 0 && payload.length !== 8 + 256) return false;
  return (
    new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getUint32(4, true) ===
    addr
  );
}

/**
 * Read a contiguous flash region using Airoha's read-only `STORAGE_READ_PAGE` (0x0403).
 * Pass `options.peer` to read the partner chip over the `0x0D01` relay.
 */
export async function dumpFlashRegion(
  race: RaceClient,
  startAddr: number,
  length: number,
  options: {
    storageType?: number;
    signal?: AbortSignal;
    /** When set, read the other cup's flash through the 0x0D01 relay. */
    peer?: PeerDestination;
    /** Optional side label for error messages (e.g. "left chip", "right chip"). */
    targetLabel?: string;
    onProgress: (p: DumpProgress) => void;
  },
): Promise<Uint8Array> {
  const storageType = options.storageType ?? 0;
  const pageTimeoutMs = options.peer ? 5000 : 3000;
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

    const frame = buildRaceFrame(RACE_STORAGE_READ_PAGE, reqPayload);
    const matchReply = (f: RaceFrame) =>
      matchesStorageReadPageReply(f, storageType, addr);
    const resp = options.peer
      ? await race.relayRaceFrame(
          frame,
          options.peer,
          RACE_STORAGE_READ_PAGE,
          RACE_TYPE_RESPONSE,
          pageTimeoutMs,
          matchReply,
        )
      : await race.request(frame, matchReply, pageTimeoutMs);

    if (resp.payload.length !== 8 + 256 || resp.payload[0] !== 0) {
      const status = resp.payload[0];
      const statusStr =
        status !== undefined ? `0x${status.toString(16).toUpperCase()}` : "?";
      const boundaryHint =
        status === 0xfd && addr === 0x00400000
          ? " — reached end of 4 MB flash"
          : "";
      const targetHint = options.targetLabel
        ? ` on ${options.targetLabel}`
        : options.peer
          ? " on other cup"
          : "";
      throw new Error(
        `Flash read failed${targetHint} at 0x${addr.toString(16)} (status ${statusStr}${boundaryHint})`,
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
