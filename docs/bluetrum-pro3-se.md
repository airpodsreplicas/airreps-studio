# AirPods Pro 3 SE ("XiaoBai" / 八代小柏) — Bluetrum Reverse-Engineering Notes

*Hardware-verified by Towy on a real AirPods Pro 3 SE unit (December 2026) and implemented in AirReps Studio `v1.12.0`.*

---

## 1. Silicon Identification

The **AirPods Pro 3 SE ("XiaoBai" / 八代小柏)** uses **Bluetrum (中科蓝讯)** silicon (`BT892x`/`BT893x` class), **not** Airoha, Huilian, or Jieli.

### Bluetooth Fingerprint
- **Classic SDP:**
  - `SPP (0x1101)` on **RFCOMM channel 1** (`MTU = 256`) — this is the open Bluetrum debug & OTA endpoint.
  - `Handsfree (0x111E / 0x1203)` on **RFCOMM channel 8** (custom SDP table; stock Bluetrum `libbtstack.a` defaults to ch 2).
  - Spoofed Apple `PnP (0x004C / 0x2027 / 0x041E)` and `AAP Server` (`L2CAP PSM 0x1001`).
- **BLE GATT (while connected):** Only spoofed Apple `180A` (`A3065`) and `4715650B-5E9D-4AC2-B898-A4FC0AA5DF78` (Find My). Consumer `AB-Mate` (`0xFDB3`) and legacy `ab_link` (`0xFF12`) are **not** enabled on this firmware — which is why no companion app exists yet.

---

## 2. Live Protocols Verified on RFCOMM Channel 1 (`SPP 0x1101`)

All CRC-16 fields use **CRC-16/CCITT-FALSE** (`poly = 0x1021`, `init = 0xFFFF`, non-reflected, `xorout = 0x0000`), serialized **little-endian** (`[lo, hi]`).

| Subsystem | Probe (TX) | Hardware Reply (RX) | Notes |
|---|---|---|---|
| **12-Band Parametric EQ** | `EQ?#` (`45 51 3f 23`) | `45 51 31 2a 06 00 0c 04 05 01 27 db` | `EQ1*` = Q27 biquads, 12 bands max, `flags = 0x01` (ANC EQ enabled), TWS-synced |
| **4-Band DRC** | `DR?#` (`44 52 3f 23`) | `44 52 30 2a 06 00 04 00 00 01 03 78` | `DR0*`, 4-band Dynamic Range Compressor |
| **ANC / Transparency** | `ANC?` (`41 4e 43 3f`) | `41 4e 43 2a` (`ANC*`) | Live RAM-only mode switch + FF/FB 0.2 dB gain trims (`save_flag = 0`) |
| **SCO Call Mic / AEC** | `aec?` (`61 65 63 3f`) | `61 65 63 08 14 08 00 00 00 00 00` | Analog gain=8, digital=20, post=8, noise=0, echo=0, offset=0; writes reply `"aec ok"` |
| **Dual-Bud TWS OTA (`FOT`)** | `CC AA 55 EE 12 19 E4` then `92 00 01 00 03 00 04 00` | `92 00 01 02 10 00 03 02 01 00 04 02 01 00` | `dev_ver = 0x0010` (`v0.16`), `FOT_SUPER_TWS` (`0x0001`), TWS linked (`0x0001`), `block = 512`, `pkt = 256` |

### Key Wire Details (Verified Against `libplatform.a` + Real Hardware)
0. **CRITICAL SPP Dispatch Order (`app_interface.c`):** `fot_app_connect_auth()` runs *before* `app_test_cmd_process()`. Once the 7-byte FOT auth magic (`CC AA 55 EE 12 19 E4`) is sent on an SPP connection, `fot_sta` latches to `1` and **every** subsequent SPP packet (including `EQ0#`, `ANC`, and `aec`) is swallowed by `fot_recv_proc()` (replying `90 <seq> 40` `FOT_ERR_SEQ`) until the Bluetooth SPP link disconnects. Do **not** send FOT auth during normal connect — only unlock FOT on demand when checking or flashing `.fot` updates.
1. **Online Parametric EQ (`EQ0#`, RAM-only, TWS-synced):**
   - Header: `"EQ0#"` + `u16_LE size (14 + N*20)` + `u8 band_num` + `u8 band_cnt (1..12)` + 6 reserved bytes + `u32_LE total_gain (Q23, 0x00800000 = 0 dB)` + `N × 5` signed `int32_LE` Q27 biquad words + `u16_LE CRC-16`.
   - **Biquad word order (`audio_eq.o`):** `[+b0, +b2, -a1, +b1, -a2]` (scaled by `2^27` at 44.1 kHz).
   - ACK: `['A', band_num, err (0=OK, 1=CRC), (-sum) & 0xFF]`. Frames >256 B (e.g. 12-band = 260 B) chunk cleanly across `MTU = 256`.
   - Music EQ applied over `EQ0#` lives in RAM and resets on reboot.
2. **Online ANC / Transparency Control (`ANC`, 16 bytes, RAM-only):**
   - `"ANC"` + `0x00` + `len = 11` + `ch (1=L, 2=R, 3=L+R)` + `bit_ctl` + `0x00` + `s8 adjust0` + `s8 adjust1` + 4 zero bytes + `u16_LE CRC-16`.
   - `bit_ctl`: `0x00` = Off, `0x01` = ANC On, `0x21` = Transparency On.
   - **Keep `BIT(1)` (`save_flag`) = `0`** so factory-calibrated ANC mic trims in flash are never overwritten.
   - ACK: `['Y', 0x00, err (0=OK), (-('Y' + err)) & 0xFF]`.
3. **SCO Call Mic / AEC (`aec`, 10 bytes, RAM-only):**
   - `"aec"` + `[anlGain, digGain, postGain & 0x0F, noiseLo, noiseHi, echoLevel, farOffset]` → replies `"aec ok"`.

---

## 3. Dumping & Building Custom Firmware (Community Roadmap)

### Why Wireless Flash Dumping Is Not Possible
Bluetrum's Bluetooth OTA stack (`fot_write` / `ota_pack_write` in `libplatform.a(fot_update.o)`) is **strictly write-only** — there is no flash-read or memory-dump opcode over Bluetooth Classic SPP or BLE.

### How to Dump Flash Wired (1-Wire UART Bootloader)
Anyone willing to open a spare Pro 3 SE bud can dump its full internal SPI NOR flash using the open-source [`kagaimiq/bluetrum-tools`](https://github.com/kagaimiq/bluetrum-tools) mask-ROM bootloader protocol:
1. **Physical hookup:** 3.3 V USB-UART adapter configured as **1-wire half-duplex** (TX and RX tied together through a ~200 Ω resistor) connected to the chip's boot-UART pin (`PB3`, `PA7`, or `VUSB` depending on exact package/board).
2. **Sync & RAM dumper stub:** 115200 8N1 sync sequence `A5 96 87 5A` → `5A 69 78 A5`, `GET_INFO` (reveals exact chip codename e.g. `ZOOM`/`SMAT`/`QUEN`), `AUTHORIZE`, upload RAM read stub via `MEM_WRITE` + `SET_CMD_HANDLER`, and read out SPI flash + code key in 512-byte chunks.
3. **Flashing custom `.fot` builds wirelessly:** Once a stock dump & key are extracted, **AirReps Studio `v1.12.0` already includes a full `.fot` container validator and dual-bud `FOT_SUPER_TWS` flasher** (`src/lib/bluetrumFota.ts`) ready to flash verified `.fot` packages over standard Bluetooth SPP!
