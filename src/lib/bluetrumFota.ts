/**
 * Bluetrum `.fot` firmware container parser, cryptographic/CRC validator, and
 * dual-bud `FOT_SUPER_TWS` OTA flasher over Classic SPP (`0x1101`).
 *
 * Container & state machine verified directly against `libplatform.a(fot_update.o)`
 * (`fot_analize`, `mac_init`, `fot_pkt_process_do`, `fot_down_first4k`, `fot_tws_done`),
 * `bsp_fot.c` (BT8922B), and `app_fota.c` (BT893x).
 */

import {
  BLUETRUM_FOT_CMD,
  BluetrumClient,
  bluetrumCrc16,
} from "./bluetrum";

export const BLUETRUM_FOT_HEADER_BYTES = 512;
export const BLUETRUM_FOT_MAX_FILE_BYTES = 8 * 1024 * 1024;
export const BLUETRUM_FOT_BLOCK_LEN = 512;

export const BLUETRUM_FOT_ERRORS: Record<number, string> = {
  0x00: "OK",
  0x01: "Same firmware already installed (no update needed)",
  0x02: "Firmware key mismatch (wrong board / user key)",
  0x03: "Invalid .fot file format or header CRC mismatch",
  0x04: "Chip / tag mismatch (wrong Bluetrum silicon family)",
  0x05: "Corrupt DATA header in .fot package",
  0x06: "Invalid MAC preserve table size",
  0x07: "Invalid payload start offset",
  0x08: "Firmware area size mismatch",
  0x09: "Invalid head2 offset",
  0x0a: "Invalid final 4 KB boot block offset",
  0x0b: "On-chip CRC verification failed",
  0x0c: "Flash partition size exceeded",
  0x40: "FOT packet sequence mismatch",
  0x41: "FOT block data length mismatch",
  0x80: "TWS partner bud disconnected during update",
  0xfd: "Update paused by earbuds",
  0xfe: "Update resumed by earbuds",
  0xff: "Update verified and committed — earbuds rebooting",
};

export interface BluetrumFotTlv {
  rawTag: number;
  name: string;
  length: number;
  offset: number;
}

export interface BluetrumFotPackage {
  fileSize: number;
  sha256: string;
  /** 4-byte ASCII chip magic from `INFO` TLV (e.g. `"ZOOM"` BT893x, `"SMAT"` BT8922B, `"QUEN"`). */
  chipMagic: string | null;
  /** User key from `INFO[16..19]` (0 means SDK default `0x09D4C0CC`). */
  userKey: number | null;
  /** Payload offset from `DATA[0..3]` (must be 512). */
  dataOffset: number | null;
  /** Main firmware payload length from `DATA[4..7]`. */
  dataLength: number | null;
  /** Final 4 KB boot-block offset from `DATA[12..15]`. */
  first4kOffset: number | null;
  /** Whether the 256-byte MAC preserve table at `[256..511]` is enabled. */
  macTableEnabled: boolean;
  /** Number of MAC preserve entries when enabled (`<= 2`). */
  macCount: number;
  /** True when bytes `[0..253]` match `CRC-16/CCITT-FALSE` at `[254..255]`. */
  headerCrcValid: boolean;
  /** True when MAC preserve checksum passes (or `macTableEnabled` is false). */
  macChecksumValid: boolean;
  /** Parsed TLV entries from header `[8..253]`. */
  tlvs: BluetrumFotTlv[];
  /** True when all structural and CRC checks pass. */
  valid: boolean;
  /** Human-readable validation errors, empty when `valid === true`. */
  errors: string[];
}

export interface BluetrumFotProgress {
  phase: "auth" | "preflight" | "writing" | "done";
  bytesSent: number;
  totalBytes: number;
  percent: number;
  message: string;
}

function decodeXor80Tag(rawTag: number): string {
  const chars: string[] = [];
  for (let shift = 0; shift < 32; shift += 8) {
    const b = (rawTag >>> shift) & 0xff;
    if (b === 0) continue;
    const dec = b ^ 0x80;
    chars.push(dec >= 0x20 && dec <= 0x7e ? String.fromCharCode(dec) : "?");
  }
  return chars.join("");
}

async function sha256Hex(data: Uint8Array): Promise<string> {
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Parse and strictly validate a Bluetrum `.fot` OTA package against `fot_analize()`
 * and `mac_init()` invariants.
 */
export async function parseBluetrumFotPackage(
  bytes: Uint8Array,
): Promise<BluetrumFotPackage> {
  const errors: string[] = [];
  const tlvs: BluetrumFotTlv[] = [];
  const sha256 = await sha256Hex(bytes);

  if (bytes.length < BLUETRUM_FOT_HEADER_BYTES) {
    return {
      fileSize: bytes.length,
      sha256,
      chipMagic: null,
      userKey: null,
      dataOffset: null,
      dataLength: null,
      first4kOffset: null,
      macTableEnabled: false,
      macCount: 0,
      headerCrcValid: false,
      macChecksumValid: false,
      tlvs,
      valid: false,
      errors: ["File is too small to be a Bluetrum .fot package (< 512 bytes)."],
    };
  }
  if (bytes.length > BLUETRUM_FOT_MAX_FILE_BYTES) {
    errors.push(`File exceeds 8 MB Bluetrum .fot limit (${bytes.length} bytes).`);
  }

  // Magic "FOT\0"
  if (
    bytes[0] !== 0x46 ||
    bytes[1] !== 0x4f ||
    bytes[2] !== 0x54 ||
    bytes[3] !== 0x00
  ) {
    errors.push('Missing "FOT\\0" magic header.');
  }

  // Header CRC-16 over bytes 0..253 stored LE at 254..255
  const calcHdrCrc = bluetrumCrc16(bytes.subarray(0, 254), 0xffff);
  const storedHdrCrc = bytes[254] | (bytes[255] << 8);
  const headerCrcValid = calcHdrCrc === storedHdrCrc;
  if (!headerCrcValid) {
    errors.push(
      `Header CRC-16 mismatch (expected 0x${calcHdrCrc.toString(16).padStart(4, "0")}, got 0x${storedHdrCrc.toString(16).padStart(4, "0")}).`,
    );
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let chipMagic: string | null = null;
  let userKey: number | null = null;
  let dataOffset: number | null = null;
  let dataLength: number | null = null;
  let first4kOffset: number | null = null;
  let macTableEnabled = false;

  let off = 8;
  while (off + 8 <= 254) {
    const rawTag = view.getUint32(off, true);
    const valLen = view.getUint32(off + 4, true);
    if (rawTag === 0 || rawTag === 0xffffffff) break;
    if (off + 8 + valLen > 254) {
      errors.push(`TLV at 0x${off.toString(16)} overflows 254-byte header.`);
      break;
    }
    const name = decodeXor80Tag(rawTag);
    const valOff = off + 8;
    tlvs.push({ rawTag, name, length: valLen, offset: valOff });

    if (rawTag === 0xcfc6cec9) {
      // "INFO"
      if (valLen < 48) {
        errors.push(`INFO TLV too short (${valLen} < 48 bytes).`);
      } else {
        chipMagic = String.fromCharCode(
          bytes[valOff],
          bytes[valOff + 1],
          bytes[valOff + 2],
          bytes[valOff + 3],
        );
        userKey = view.getUint32(valOff + 16, true);
      }
    } else if (rawTag === 0xc1d4c1c4) {
      // "DATA"
      if (valLen < 24) {
        errors.push(`DATA TLV too short (${valLen} < 24 bytes).`);
      } else {
        dataOffset = view.getUint32(valOff, true);
        dataLength = view.getUint32(valOff + 4, true);
        first4kOffset = view.getUint32(valOff + 12, true);
        macTableEnabled = view.getUint32(valOff + 20, true) !== 0;
        if (dataOffset !== BLUETRUM_FOT_HEADER_BYTES) {
          errors.push(`Unexpected DATA start offset ${dataOffset} (expected 512).`);
        }
        if (dataLength === 0 || dataOffset + dataLength > bytes.length) {
          errors.push(
            `Declared DATA payload (${dataOffset} + ${dataLength} B) exceeds file size (${bytes.length} B).`,
          );
        }
        if (first4kOffset !== null && first4kOffset > bytes.length) {
          errors.push(
            `Declared first4k offset (${first4kOffset} B) exceeds file size (${bytes.length} B).`,
          );
        }
      }
    }
    off += 8 + valLen;
  }

  if (chipMagic === null) errors.push("Missing INFO TLV in .fot header.");
  if (dataOffset === null) errors.push("Missing DATA TLV in .fot header.");

  let macCount = 0;
  let macChecksumValid = true;
  if (macTableEnabled) {
    const macBuf = bytes.subarray(256, 512);
    macCount = macBuf[0];
    if (macCount > 2) {
      macChecksumValid = false;
      errors.push(`MAC preserve table count ${macCount} exceeds maximum (2).`);
    } else {
      const end = 2 + macCount * 80;
      let sum = 0;
      for (let i = 0; i < end; i++) sum = (sum + macBuf[i]) & 0xff;
      macChecksumValid = sum === 0;
      if (!macChecksumValid) {
        errors.push("MAC preserve table checksum failed.");
      }
    }
  }

  return {
    fileSize: bytes.length,
    sha256,
    chipMagic,
    userKey,
    dataOffset,
    dataLength,
    first4kOffset,
    macTableEnabled,
    macCount,
    headerCrcValid,
    macChecksumValid,
    tlvs,
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Flash a validated Bluetrum `.fot` package over Classic SPP (`FOT_SUPER_TWS`).
 *
 * Strictly enforces:
 *   1. Valid `.fot` package (`parseBluetrumFotPackage().valid === true`).
 *   2. Fresh FOT auth (`CC AA 55 EE 12 19 E4`) + both earbuds TWS-linked (`connectState & 1`).
 *   3. `FOT_GET_INFO (0x91, 0x02)` update request handshake confirming `need_update === 1`.
 *   4. Sequential 512-byte blocks (`0xA0` + `0x20` continuations within `packetLen`),
 *      waiting for `[0x90, seq, status]` commit confirmation on every block.
 */
export async function flashBluetrumFot(
  client: BluetrumClient,
  fotBytes: Uint8Array,
  opts: {
    remoteVersion?: number;
    onProgress?: (p: BluetrumFotProgress) => void;
    signal?: AbortSignal;
  } = {},
): Promise<{ rebooting: boolean; bytesWritten: number }> {
  const pkg = await parseBluetrumFotPackage(fotBytes);
  if (!pkg.valid) {
    throw new Error(`Refusing invalid .fot package: ${pkg.errors.join(" ")}`);
  }

  const report = (
    phase: BluetrumFotProgress["phase"],
    bytesSent: number,
    message: string,
  ) => {
    opts.onProgress?.({
      phase,
      bytesSent,
      totalBytes: fotBytes.length,
      percent: Math.min(100, Math.round((bytesSent / fotBytes.length) * 100)),
      message,
    });
  };

  report("auth", 0, "Unlocking Bluetrum FOT mode…");
  await client.unlockFot();

  // Check TWS connection state before starting dual-bud transfer
  report("preflight", 0, "Checking dual-bud TWS link & OTA parameters…");
  const tlvSeq = client.nextFotSeq();
  const tlvRsp = await client.request(
    new Uint8Array([BLUETRUM_FOT_CMD.GET_INFO_TLV, tlvSeq, 0x03, 0x00, 0x04, 0x00]),
    "FOT preflight TLV",
    (b) => {
      if (b.length < 6 || b[0] !== 0x92 || b[1] !== tlvSeq) return null;
      let off = 2;
      let hasConn = false;
      while (off + 2 <= b.length) {
        const tag = b[off];
        const len = b[off + 1];
        if (off + 2 + len > b.length) return null;
        if (tag === 0x04 && len >= 2) hasConn = true;
        off += 2 + len;
      }
      if (off !== b.length) return null;
      return hasConn ? off : null;
    },
    2000,
  );
  // Require explicit TWS connect flag (TLV 0x04, bit 0 == 1)
  let twsLinked = false;
  for (let i = 2; i + 2 <= tlvRsp.length; ) {
    const tag = tlvRsp[i];
    const len = tlvRsp[i + 1];
    if (tag === 0x04 && len >= 2) {
      twsLinked = (tlvRsp[i + 2] & 0x01) !== 0;
    }
    i += 2 + len;
  }
  if (!twsLinked) {
    throw new Error(
      "Both earbuds must be connected together (TWS linked) before starting a Bluetrum OTA update.",
    );
  }

  // Send 0x91 type 0x02 update request
  const reqSeq = client.nextFotSeq();
  const req = new Uint8Array(9);
  const reqView = new DataView(req.buffer);
  req[0] = BLUETRUM_FOT_CMD.GET_INFO;
  req[1] = reqSeq;
  req[2] = 0x02;
  reqView.setUint16(3, opts.remoteVersion ?? 0xffff, true);
  // 32-bit hash from first 4 bytes of package SHA-256
  reqView.setUint32(5, parseInt(pkg.sha256.slice(0, 8), 16) >>> 0, true);

  const reqRsp = await client.request(
    req,
    "FOT 0x91 update req",
    (b) => (b.length >= 14 && b[0] === 0x91 && b[1] === reqSeq && b[2] === 0x02 ? 14 : null),
    3000,
  );
  const rspView = new DataView(reqRsp.buffer, reqRsp.byteOffset, reqRsp.byteLength);
  const startAddr = rspView.getUint32(3, true);
  const blockLen = rspView.getUint32(7, true) || BLUETRUM_FOT_BLOCK_LEN;
  const packetLen = Math.max(32, Math.min(522, rspView.getUint16(11, true) || 256));
  const needUpdate = reqRsp[13];

  if (needUpdate === 0) {
    throw new Error("Earbuds reported this firmware version is already up to date (need_update = 0).");
  }
  if (startAddr >= fotBytes.length) {
    throw new Error(`Invalid resume offset 0x${startAddr.toString(16)} >= file length.`);
  }

  let offset = startAddr;
  let rebooting = false;

  while (offset < fotBytes.length) {
    if (opts.signal?.aborted) {
      throw new Error("Bluetrum OTA update cancelled.");
    }
    const thisBlockLen = Math.min(blockLen, fotBytes.length - offset);
    const blockEnd = offset + thisBlockLen;
    let pos = offset;

    // First packet: 0xA0 [seq] [addr u32 LE] [block_len u32 LE] [chunk0...]
    const chunk0Len = Math.min(packetLen - 10, blockEnd - pos);
    const pkt0 = new Uint8Array(10 + chunk0Len);
    const p0v = new DataView(pkt0.buffer);
    pkt0[0] = BLUETRUM_FOT_CMD.OUT_DATA_START;
    pkt0[1] = client.nextFotSeq();
    p0v.setUint32(2, offset, true);
    p0v.setUint32(6, thisBlockLen, true);
    pkt0.set(fotBytes.subarray(pos, pos + chunk0Len), 10);
    pos += chunk0Len;

    // Prepare to listen for the 3-byte 0x90 commit status before sending the final packet of the block
    let statusPromise: Promise<Uint8Array> | null = null;
    if (pos >= blockEnd) {
      statusPromise = client.waitFor(
        `FOT block @0x${offset.toString(16)}`,
        (b) => (b.length >= 3 && b[0] === BLUETRUM_FOT_CMD.NOTIFY_STA ? 3 : null),
        8000,
      );
    }
    await client.sendRaw(pkt0, `FOT 0xA0 @0x${offset.toString(16)}`);

    // Continuation packets: 0x20 [seq] [chunk...]
    while (pos < blockEnd) {
      const cLen = Math.min(packetLen - 2, blockEnd - pos);
      const cont = new Uint8Array(2 + cLen);
      cont[0] = BLUETRUM_FOT_CMD.OUT_DATA_CONTINUE;
      cont[1] = client.nextFotSeq();
      cont.set(fotBytes.subarray(pos, pos + cLen), 2);
      pos += cLen;
      if (pos >= blockEnd) {
        statusPromise = client.waitFor(
          `FOT block @0x${offset.toString(16)}`,
          (b) => (b.length >= 3 && b[0] === BLUETRUM_FOT_CMD.NOTIFY_STA ? 3 : null),
          8000,
        );
      }
      await client.sendRaw(cont, `FOT 0x20 @0x${pos.toString(16)}`);
    }

    const statusFrame = await statusPromise!;
    const status = statusFrame[2];
    offset = blockEnd;

    if (status === 0xff) {
      rebooting = true;
      report("done", fotBytes.length, "Verified on both earbuds — rebooting…");
      break;
    }
    if (status !== 0x00) {
      const desc = BLUETRUM_FOT_ERRORS[status] ?? `FOT error 0x${status.toString(16)}`;
      throw new Error(`Bluetrum OTA failed at 0x${offset.toString(16)}: ${desc}`);
    }

    report(
      "writing",
      offset,
      `Flashing both buds (${Math.round((offset / fotBytes.length) * 100)}%)…`,
    );
  }

  return { rebooting, bytesWritten: offset };
}
