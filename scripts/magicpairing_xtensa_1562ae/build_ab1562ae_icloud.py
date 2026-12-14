#!/usr/bin/env python3
"""Build AB1562AE Dual-Bud Apple iCloud Connect (MagicPairing CID 0x0030) Beta FOTA Packs.

Targets (4-mover AB1562AE LZMA1 + NVKEY name fix + 48 kHz Ultra chimes + MagicPairing):
  1. H25 (AirPods Max V3 TB Metal, V310.6.25.13):
       - H25_V310.6.25.13_icloud_beta_L_fota.bin (TLV 0x0013 = V310.6.25.13.ULTRA_ICLOUD_L)
       - H25_V310.6.25.13_icloud_beta_R_fota.bin (TLV 0x0013 = V310.6.25.13.ULTRA_ICLOUD_R)
  2. S505 (AirPods Pro 2 V5.2 TB, V310.6.505.190):
       - S505_V310.6.505.190_icloud_beta_L_fota.bin (TLV 0x0013 = V310.6.505.190.U_ICLOUD_L)
       - S505_V310.6.505.190_icloud_beta_R_fota.bin (TLV 0x0013 = V310.6.505.190.U_ICLOUD_R)
         (Note: AB1562AE FOTA TLV 0x0013 has a fixed 28-byte buffer; V310.6.505.190.U_ICLOUD_L/R
          is 25 chars + NUL = 26 bytes <= 28 bytes so zero header TLV resizing is required.)
"""
from __future__ import annotations

import argparse
import hashlib
import json
import lzma
import os
import struct
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
SCRIPTS_ROOT = SCRIPT_DIR.parent
REPO_ROOT = SCRIPTS_ROOT.parent
sys.path.insert(0, str(SCRIPTS_ROOT))

from build_max_chimes import (
    DEFAULT_CHIMES_DIR,
    DEFAULT_STOCK_DIR,
    ensure_stock_file,
    load_chimes_48k,
    parse_unencrypted_fota,
    patch_packed_nvkey_names,
    patch_rodata_name,
    patch_two_block_rofs,
    require,
    sha256_bytes,
    sha256_hex,
)

TOOLCHAIN = Path(os.path.expanduser("~/.platformio/packages/toolchain-xtensa-esp32/bin"))
GCC     = str(TOOLCHAIN / "xtensa-esp32-elf-gcc")
AS      = str(TOOLCHAIN / "xtensa-esp32-elf-as")
LD      = str(TOOLCHAIN / "xtensa-esp32-elf-ld")
OBJCOPY = str(TOOLCHAIN / "xtensa-esp32-elf-objcopy")
READELF = str(TOOLCHAIN / "xtensa-esp32-elf-readelf")

WORK_DIR: Path  # Private per-run artifacts, separate from the image volume.
CODE_BASE  = 0x08015000
RELAY_LOW  = 0x080151C0  # Inside 589-byte boot-stub zero padding (0x080151B4..0x08015401)
MP_EXPAND  = 0x2000      # +8 KB (2 flash pages) into 212-274 KB unused gap before 0x19B000


@dataclass(frozen=True)
class TargetSpec:
    build_id: str          # "H25_L", "H25_R", "S505_L", "S505_R"
    c_define: str          # "TARGET_H25_L", "TARGET_H25_R", "TARGET_S505"
    stock_rel: str
    out_name: str
    old_name: bytes
    new_name: bytes
    expected_rodata_hits: int
    version_tag: bytes
    stock_m1_len: int
    stock_pt_size: int
    bss_lit_addr: int
    bss_old_val: int
    bss_new_val: int
    # L2CAP 5 flash wrappers
    fn_get_src_hdlr: int
    fn_get_sink_hdlr: int
    fn_get_rem_cid: int
    fn_get_mtu: int
    fn_get_rx_lock: int
    # AACP 0x0031 TX (3B call8)
    aacp_tx_call_pc: int
    aacp_tx_orig_target: int
    # AACP RX (27B debug-log block replacement)
    aacp_rx_start: int
    aacp_rx_conn_reg: str
    aacp_rx_pkt_reg: str
    aacp_rx_len_reg: str
    aacp_rx_drop_lbl: int
    # BR/EDR Link Key lookup (3B call8)
    lk_call_pc: int
    lk_orig_target: int
    # AWS-MCE Partner Sync RX (38B debug-log block replacement)
    aws_rx_start: int
    aws_rx_drop_lbl: int
    # Optional BLE ADV encrypt hook (6B l32r+callx8 -> call8+nop)
    ble_enc_hook_pc: int | None
    ble_enc_lit_addr: int | None


TARGET_SPECS: list[TargetSpec] = [
    TargetSpec(
        build_id="H25_L",
        c_define="TARGET_H25_L",
        stock_rel="H25_cc_ultra_max_AB1562AE_V310.6.25.13_left_FotaPackage.bin",
        out_name="H25_V310.6.25.13_icloud_beta_L_fota.bin",
        old_name=b"cc ultra max",
        new_name=b"AirPods Max",
        expected_rodata_hits=1,
        version_tag=b"V310.6.25.13.ULTRA_ICLOUD_L",
        stock_m1_len=0x143000,
        stock_pt_size=0x142810,
        bss_lit_addr=0x08114520,
        bss_old_val=0x04506B40,
        bss_new_val=0x04506B3C,
        fn_get_src_hdlr=0x08099A6C,
        fn_get_sink_hdlr=0x08099AE0,
        fn_get_rem_cid=0x08099EF0,
        fn_get_mtu=0x08099A34,
        fn_get_rx_lock=0x08099DAC,
        aacp_tx_call_pc=0x0802DDEF,
        aacp_tx_orig_target=0x0802DB20,
        aacp_rx_start=0x0802E447,
        aacp_rx_conn_reg="a5",
        aacp_rx_pkt_reg="a2",
        aacp_rx_len_reg="a3",
        aacp_rx_drop_lbl=0x0802E7F3,
        lk_call_pc=0x08091A60,
        lk_orig_target=0x08093518,
        aws_rx_start=0x080D0A5F,
        aws_rx_drop_lbl=0x080D09CE,
        ble_enc_hook_pc=None,
        ble_enc_lit_addr=None,
    ),
    TargetSpec(
        build_id="H25_R",
        c_define="TARGET_H25_R",
        stock_rel="H25_cc_ultra_max_AB1562AE_V310.6.25.13_right_FotaPackage.bin",
        out_name="H25_V310.6.25.13_icloud_beta_R_fota.bin",
        old_name=b"cc ultra max",
        new_name=b"AirPods Max",
        expected_rodata_hits=1,
        version_tag=b"V310.6.25.13.ULTRA_ICLOUD_R",
        stock_m1_len=0x150000,
        stock_pt_size=0x14F3E8,
        bss_lit_addr=0x0811FFA8,
        bss_old_val=0x04507040,
        bss_new_val=0x0450703C,
        fn_get_src_hdlr=0x080A1B84,
        fn_get_sink_hdlr=0x080A1BF8,
        fn_get_rem_cid=0x080A2008,
        fn_get_mtu=0x080A1B4C,
        fn_get_rx_lock=0x080A1EC4,
        aacp_tx_call_pc=0x080312B2,
        aacp_tx_orig_target=0x08030EE4,
        aacp_rx_start=0x08031F86,
        aacp_rx_conn_reg="a3",
        aacp_rx_pkt_reg="a2",
        aacp_rx_len_reg="a6",
        aacp_rx_drop_lbl=0x0803243E,
        lk_call_pc=0x08099B80,
        lk_orig_target=0x0809B638,
        aws_rx_start=0x080D8C47,
        aws_rx_drop_lbl=0x080D8BB6,
        ble_enc_hook_pc=0x08032969,
        ble_enc_lit_addr=0x080328A4,
    ),
    TargetSpec(
        build_id="S505_L",
        c_define="TARGET_S505",
        stock_rel="audit/S505_AB1562AE_S505_cc ultra_AB1562AE_V310.6.505.190_left_FotaPackage.bin",
        out_name="S505_V310.6.505.190_icloud_beta_L_fota.bin",
        old_name=b"cc ultra",
        new_name=b"AirPods Pro",
        expected_rodata_hits=0,
        version_tag=b"V310.6.505.190.U_ICLOUD_L",
        stock_m1_len=0x152000,
        stock_pt_size=0x151F38,
        bss_lit_addr=0x08122490,
        bss_old_val=0x04507080,
        bss_new_val=0x0450707C,
        fn_get_src_hdlr=0x080A474C,
        fn_get_sink_hdlr=0x080A47C0,
        fn_get_rem_cid=0x080A4BD0,
        fn_get_mtu=0x080A4714,
        fn_get_rx_lock=0x080A4A8C,
        aacp_tx_call_pc=0x0803464E,
        aacp_tx_orig_target=0x0803433C,
        aacp_rx_start=0x08034CEE,
        aacp_rx_conn_reg="a2",
        aacp_rx_pkt_reg="a3",
        aacp_rx_len_reg="a5",
        aacp_rx_drop_lbl=0x080351CE,
        lk_call_pc=0x0809C748,
        lk_orig_target=0x0809E200,
        aws_rx_start=0x080DBA5F,
        aws_rx_drop_lbl=0x080DB9CE,
        ble_enc_hook_pc=0x080356EF,
        ble_enc_lit_addr=0x080355FC,
    ),
    TargetSpec(
        build_id="S505_R",
        c_define="TARGET_S505",
        stock_rel="audit/S505_AB1562AE_S505_cc ultra_AB1562AE_V310.6.505.190_right_FotaPackage.bin",
        out_name="S505_V310.6.505.190_icloud_beta_R_fota.bin",
        old_name=b"cc ultra",
        new_name=b"AirPods Pro",
        expected_rodata_hits=0,
        version_tag=b"V310.6.505.190.U_ICLOUD_R",
        stock_m1_len=0x152000,
        stock_pt_size=0x151F38,
        bss_lit_addr=0x08122490,
        bss_old_val=0x04507080,
        bss_new_val=0x0450707C,
        fn_get_src_hdlr=0x080A474C,
        fn_get_sink_hdlr=0x080A47C0,
        fn_get_rem_cid=0x080A4BD0,
        fn_get_mtu=0x080A4714,
        fn_get_rx_lock=0x080A4A8C,
        aacp_tx_call_pc=0x0803464E,
        aacp_tx_orig_target=0x0803433C,
        aacp_rx_start=0x08034CEE,
        aacp_rx_conn_reg="a2",
        aacp_rx_pkt_reg="a3",
        aacp_rx_len_reg="a5",
        aacp_rx_drop_lbl=0x080351CE,
        lk_call_pc=0x0809C748,
        lk_orig_target=0x0809E200,
        aws_rx_start=0x080DBA5F,
        aws_rx_drop_lbl=0x080DB9CE,
        ble_enc_hook_pc=0x080356EF,
        ble_enc_lit_addr=0x080355FC,
    ),
]


def crc16_ccitt(data: bytes) -> int:
    crc = 0xFFFF
    for b in data:
        crc ^= b << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021) & 0xFFFF if (crc & 0x8000) else (crc << 1) & 0xFFFF
    return crc


def get_elf_symbols(elf_path: Path) -> dict[str, int]:
    out = subprocess.check_output([READELF, "-Ws", str(elf_path)], text=True)
    syms: dict[str, int] = {}
    for line in out.splitlines():
        parts = line.split()
        if len(parts) >= 8 and parts[3] == "FUNC" and parts[4] == "GLOBAL":
            syms[parts[7]] = int(parts[1], 16)
    return syms


def assemble_at(asm_text: str, vma: int, label: str) -> bytes:
    WORK_DIR.mkdir(parents=True, exist_ok=True)
    s_path = WORK_DIR / f"_asm_{label}.S"
    o_path = WORK_DIR / f"_asm_{label}.o"
    e_path = WORK_DIR / f"_asm_{label}.elf"
    b_path = WORK_DIR / f"_asm_{label}.bin"
    base4 = vma & ~3
    pad = vma - base4
    s_path.write_text(
        ".text\n.begin no-transform\n"
        + (f".space {pad}, 0\n" if pad else "")
        + ".global _start_lbl\n_start_lbl:\n"
        + asm_text + "\n"
        + ".global _end_lbl\n_end_lbl:\n.end no-transform\n"
    )
    subprocess.run([AS, "--text-section-literals", "-o", str(o_path), str(s_path)], check=True)
    subprocess.run([LD, "-e", "0", "-Ttext", f"0x{base4:x}", "-nostdlib", "-o", str(e_path), str(o_path)], check=True)
    subprocess.run([OBJCOPY, "-O", "binary", str(e_path), str(b_path)], check=True)
    sym_out = subprocess.check_output([READELF, "-Ws", str(e_path)], text=True)
    s_vma = e_vma = None
    for line in sym_out.splitlines():
        p = line.split()
        if len(p) >= 8:
            if p[7] == "_start_lbl":
                s_vma = int(p[1], 16)
            elif p[7] == "_end_lbl":
                e_vma = int(p[1], 16)
    raw = b_path.read_bytes()
    require(s_vma == vma and e_vma is not None and e_vma >= s_vma, f"VMA mismatch for {label}")
    return raw[pad : pad + (e_vma - s_vma)]


def encode_call8(pc: int, target: int) -> bytes:
    require((target & 3) == 0, f"call8 target 0x{target:x} not 4B aligned")
    diff = target - ((pc & ~3) + 4)
    require((diff & 3) == 0, f"call8 diff 0x{diff:x} not 4B aligned")
    imm18 = diff >> 2
    require(-(1 << 17) <= imm18 < (1 << 17), f"call8 out of range: 0x{pc:x} -> 0x{target:x}")
    word = ((imm18 & 0x3FFFF) << 6) | 0x25
    return bytes([word & 0xFF, (word >> 8) & 0xFF, (word >> 16) & 0xFF])


def compile_mp_module(c_define: str, mp_flash_addr: int) -> tuple[Path, Path, dict[str, int]]:
    WORK_DIR.mkdir(parents=True, exist_ok=True)
    vma = mp_flash_addr + 0x20000000
    ld_path  = WORK_DIR / f"mp_{c_define}.ld"
    o_path   = WORK_DIR / f"mp_{c_define}.o"
    elf_path = WORK_DIR / f"mp_{c_define}.elf"
    bin_path = WORK_DIR / f"mp_{c_define}.bin"

    ld_path.write_text(
        f"ENTRY(mp_init_hook)\n"
        f"SECTIONS {{\n"
        f"  . = 0x{vma:08x};\n"
        f"  .text : {{\n"
        f"    *(.literal .literal.*)\n"
        f"    *(.text .text.*)\n"
        f"    . = ALIGN(4);\n"
        f"    *(.rodata .rodata.*)\n"
        f"  }}\n"
        f"  /DISCARD/ : {{ *(.comment) *(.xtensa.info) *(.xt.prop*) *(.xt.lit*) }}\n"
        f"}}\n"
    )
    subprocess.run([
        GCC, "-Os", "-mlongcalls", "-mtext-section-literals", "-mno-serialize-volatile",
        "-ffreestanding", "-fno-builtin", "-fno-stack-protector", "-fno-common",
        "-Wall", "-Wextra", "-Werror",
        f"-D{c_define}", f"-I{SCRIPT_DIR}",
        "-c", str(SCRIPT_DIR / "magicpairing_1562ae.c"),
        "-o", str(o_path),
    ], check=True)
    subprocess.run([LD, "-T", str(ld_path), "-nostdlib", "-o", str(elf_path), str(o_path)], check=True)
    subprocess.run([OBJCOPY, "-O", "binary", str(elf_path), str(bin_path)], check=True)

    mp_bytes = bin_path.read_bytes()
    require(0 < len(mp_bytes) <= MP_EXPAND, f"Compiled {c_define} module {len(mp_bytes)}B > {MP_EXPAND}B")
    return elf_path, bin_path, get_elf_symbols(elf_path)


def build_relay_bank(base_addr: int, names: list[str], syms: dict[str, int], tag: str) -> tuple[bytes, dict[str, int]]:
    blob = bytearray()
    entries: dict[str, int] = {}
    for idx, name in enumerate(names):
        slot = base_addr + idx * 12
        tgt = syms[name]
        entry_pc = slot + 4  # 4-byte aligned for call8
        asm = f".word 0x{tgt:08x}\n.L_ent:\nl32r a9, 0x{slot:08x}\njx a9\nnop.n\n"
        chunk = assemble_at(asm, slot, f"{tag}_r{idx}")
        require(len(chunk) == 12, f"Bad relay size {len(chunk)} for {name}")
        blob.extend(chunk)
        entries[name] = entry_pc
    return bytes(blob), entries


def build_one(
    spec: TargetSpec,
    stock_dir: Path,
    chimes_48k: dict[int, tuple[str, bytes]],
    out_dir: Path,
    compiled_cache: dict[str, tuple[Path, Path, dict[str, int]]],
) -> dict:
    stock_path = ensure_stock_file(stock_dir, spec.stock_rel)
    parsed = parse_unencrypted_fota(stock_path.read_bytes())
    require(len(parsed.movers) == 4, f"{spec.build_id}: expected 4 movers, got {len(parsed.movers)}")

    def slice_mover(idx: int) -> bytes:
        so, ln, _da = parsed.movers[idx]
        return parsed.raw[so - 0x1000 : so - 0x1000 + ln]

    m0 = bytearray(slice_mover(0))
    m1_stock = slice_mover(1)
    m2_stock = slice_mover(2)
    m3_stock = slice_mover(3)

    require(len(m1_stock) == spec.stock_m1_len, f"{spec.build_id}: mover[1] len mismatch")
    mp_flash = CODE_BASE + len(m1_stock)

    # Compile MagicPairing module (cached per unique C target: H25_L, H25_R, S505)
    if spec.c_define not in compiled_cache:
        compiled_cache[spec.c_define] = compile_mp_module(spec.c_define, mp_flash)
    elf_path, bin_path, syms = compiled_cache[spec.c_define]
    mp_bin = bin_path.read_bytes()

    # 1. Expand mover[1] by +8 KB and place compiled module at end of mover[1]
    m1 = bytearray(m1_stock) + bytearray([0xFF] * MP_EXPAND)
    mp_off = len(m1_stock)
    m1[mp_off : mp_off + len(mp_bin)] = mp_bin

    # 2. Update mover[0] Partition Table id=0x02 length & CRC16-CCITT
    pid, ptype, paddr, psize = struct.unpack_from("<BBII", m0, 3 + 10)
    require(pid == 0x02 and paddr == CODE_BASE and psize == spec.stock_pt_size,
            f"{spec.build_id}: unexpected PT[1] ({pid:#x}, {paddr:#x}, {psize:#x})")
    new_psize = (mp_off + len(mp_bin) + 3) & ~3
    struct.pack_into("<I", m0, 3 + 10 + 6, new_psize)
    new_crc = crc16_ccitt(bytes(m0[:0x3F]))
    struct.pack_into("<H", m0, 0x3F, new_crc)

    patch_ranges: list[tuple[int, int, str]] = []

    def apply_patch(addr: int, new_bytes: bytes, expected_old: bytes, desc: str) -> None:
        off = addr - CODE_BASE
        actual = bytes(m1[off : off + len(new_bytes)])
        require(actual == expected_old,
                f"{spec.build_id} mismatch @ 0x{addr:08x} ({desc}): want {expected_old.hex()}, got {actual.hex()}")
        m1[off : off + len(new_bytes)] = new_bytes
        patch_ranges.append((addr, addr + len(new_bytes), desc))

    # 3. Default name fix in mover[1] rodata (H25 has 1 hit; S505 has 0)
    if spec.expected_rodata_hits > 0:
        rodata_hits = patch_rodata_name(m1, spec.old_name, spec.new_name, expected_hits=spec.expected_rodata_hits)
        slot_len = max(len(spec.old_name), len(spec.new_name)) + 1
        for pos in rodata_hits:
            patch_ranges.append((CODE_BASE + pos, CODE_BASE + pos + slot_len, "Default BT name rodata fix"))

    # 4. Stage-1 loader .bss start literal (auto-zeros our 4B mp_state_t* slot on every boot)
    apply_patch(
        spec.bss_lit_addr,
        struct.pack("<I", spec.bss_new_val),
        struct.pack("<I", spec.bss_old_val),
        f"Stage-1 .bss start 0x{spec.bss_old_val:08x} -> 0x{spec.bss_new_val:08x}",
    )

    # 5. Build 3 windowed-ABI relay banks (every call8 well within +/-512 KB range!)
    low_names = ["mp_aacp_send_0031_hook", "mp_aacp_rx_hook"]
    if spec.ble_enc_hook_pc is not None:
        low_names.append("mp_ble_adv_encrypt_hook")
    low_blob, relay = build_relay_bank(RELAY_LOW, low_names, syms, f"{spec.build_id}_low")
    apply_patch(RELAY_LOW, low_blob, bytes(len(low_blob)), f"Low-flash relay bank ({len(low_names)} entries)")

    mid_a_base = spec.fn_get_src_hdlr + 0x10  # 4B aligned dead body of L2cap_GetSourceHandler (78B avail)
    mid_a_names = [
        "mp_l2cap_get_src_handler",
        "mp_l2cap_get_sink_handler",
        "mp_l2cap_get_remote_cid",
        "mp_l2cap_get_channel_mtu",
        "mp_l2cap_get_rx_lock",
    ]
    mid_a_blob, r_mid_a = build_relay_bank(mid_a_base, mid_a_names, syms, f"{spec.build_id}_mida")
    relay.update(r_mid_a)
    apply_patch(
        mid_a_base, mid_a_blob,
        m1_stock[mid_a_base - CODE_BASE : mid_a_base - CODE_BASE + len(mid_a_blob)],
        f"Mid-flash relay bank A ({len(mid_a_names)} L2CAP entries in dead GetSourceHandler body)",
    )

    mid_b_base = spec.fn_get_sink_hdlr + 0x10  # 4B aligned dead body of L2cap_GetSinkHandler (66B avail)
    mid_b_names = ["mp_link_key_lookup_hook", "mp_aws_rx_hook"]
    mid_b_blob, r_mid_b = build_relay_bank(mid_b_base, mid_b_names, syms, f"{spec.build_id}_midb")
    relay.update(r_mid_b)
    apply_patch(
        mid_b_base, mid_b_blob,
        m1_stock[mid_b_base - CODE_BASE : mid_b_base - CODE_BASE + len(mid_b_blob)],
        f"Mid-flash relay bank B ({len(mid_b_names)} LinkKey/AWS entries in dead GetSinkHandler body)",
    )

    # 6. Apply all Xtensa hooks!
    # Hook 1: L2cap_GetSourceHandler (+3 after entry a1, 32, 11B)
    h_src = assemble_at(
        f"mov.n a10, a2\nmov.n a11, a3\ncall8 0x{relay['mp_l2cap_get_src_handler']:08x}\nmov.n a2, a10\nretw.n\n",
        spec.fn_get_src_hdlr + 3, f"{spec.build_id}_h1_src",
    )
    require(len(h_src) == 11, f"h_src len={len(h_src)}")
    apply_patch(
        spec.fn_get_src_hdlr + 3, h_src,
        m1_stock[spec.fn_get_src_hdlr + 3 - CODE_BASE : spec.fn_get_src_hdlr + 14 - CODE_BASE],
        "L2cap_GetSourceHandler -> CID 0x0001 InfoReq + CID 0x0030",
    )

    # Hook 2: L2cap_GetSinkHandler (+3 after entry a1, 32, 11B)
    h_snk = assemble_at(
        f"mov.n a10, a2\nmov.n a11, a3\ncall8 0x{relay['mp_l2cap_get_sink_handler']:08x}\nmov.n a2, a10\nretw.n\n",
        spec.fn_get_sink_hdlr + 3, f"{spec.build_id}_h2_snk",
    )
    require(len(h_snk) == 11, f"h_snk len={len(h_snk)}")
    apply_patch(
        spec.fn_get_sink_hdlr + 3, h_snk,
        m1_stock[spec.fn_get_sink_hdlr + 3 - CODE_BASE : spec.fn_get_sink_hdlr + 14 - CODE_BASE],
        "L2cap_GetSinkHandler -> CID 0x0030",
    )

    # Hook 3: L2cap_GetRemoteCid (+3 after entry a1, 32, 9B)
    h_rem = assemble_at(
        f"mov.n a10, a2\ncall8 0x{relay['mp_l2cap_get_remote_cid']:08x}\nmov.n a2, a10\nretw.n\n",
        spec.fn_get_rem_cid + 3, f"{spec.build_id}_h3_rem",
    )
    require(len(h_rem) == 9, f"h_rem len={len(h_rem)}")
    apply_patch(
        spec.fn_get_rem_cid + 3, h_rem,
        m1_stock[spec.fn_get_rem_cid + 3 - CODE_BASE : spec.fn_get_rem_cid + 12 - CODE_BASE],
        "L2cap_GetRemoteCid -> CID 0x0030",
    )

    # Hook 4: L2cap_GetChannelMtu (+3 after entry a1, 32, 9B)
    h_mtu = assemble_at(
        f"mov.n a10, a2\ncall8 0x{relay['mp_l2cap_get_channel_mtu']:08x}\nmov.n a2, a10\nretw.n\n",
        spec.fn_get_mtu + 3, f"{spec.build_id}_h4_mtu",
    )
    require(len(h_mtu) == 9, f"h_mtu len={len(h_mtu)}")
    apply_patch(
        spec.fn_get_mtu + 3, h_mtu,
        m1_stock[spec.fn_get_mtu + 3 - CODE_BASE : spec.fn_get_mtu + 12 - CODE_BASE],
        "L2cap_GetChannelMtu -> CID 0x0030 MTU=672",
    )

    # Hook 5: L2cap_GetRxLock (+3 after entry a1, 32, 9B)
    h_lck = assemble_at(
        f"mov.n a10, a2\ncall8 0x{relay['mp_l2cap_get_rx_lock']:08x}\nmov.n a2, a10\nretw.n\n",
        spec.fn_get_rx_lock + 3, f"{spec.build_id}_h5_lck",
    )
    require(len(h_lck) == 9, f"h_lck len={len(h_lck)}")
    apply_patch(
        spec.fn_get_rx_lock + 3, h_lck,
        m1_stock[spec.fn_get_rx_lock + 3 - CODE_BASE : spec.fn_get_rx_lock + 12 - CODE_BASE],
        "L2cap_GetRxLock -> CID 0x0030 zero-lock ptr",
    )

    # Hook 6: AACP 0x0031 SendKeys TX (3B call8)
    apply_patch(
        spec.aacp_tx_call_pc,
        encode_call8(spec.aacp_tx_call_pc, relay["mp_aacp_send_0031_hook"]),
        encode_call8(spec.aacp_tx_call_pc, spec.aacp_tx_orig_target),
        "AACP 0x0031 SendKeys TX -> dynamic IRK/EncKey + AWS sync",
    )

    # Hook 7: AACP RX 0x0030/0x0031/0x0032 (27B debug-log block replacement)
    h_aacp_rx = assemble_at(
        f"l8ui   a15, {spec.aacp_rx_conn_reg}, 26\n"
        f"addi.n a15, a15, 1\n"
        f"s8i    a15, {spec.aacp_rx_conn_reg}, 26\n"
        f"mov.n  a10, {spec.aacp_rx_conn_reg}\n"
        f"mov.n  a11, {spec.aacp_rx_pkt_reg}\n"
        f"mov.n  a12, {spec.aacp_rx_len_reg}\n"
        f"call8  0x{relay['mp_aacp_rx_hook']:08x}\n"
        f"bnez   a10, 0x{spec.aacp_rx_drop_lbl:08x}\n"
        f"nop\nnop.n\nnop.n\n",
        spec.aacp_rx_start, f"{spec.build_id}_h7_aacp_rx",
    )
    require(len(h_aacp_rx) == 27, f"h_aacp_rx len={len(h_aacp_rx)}")
    apply_patch(
        spec.aacp_rx_start, h_aacp_rx,
        m1_stock[spec.aacp_rx_start - CODE_BASE : spec.aacp_rx_start + 27 - CODE_BASE],
        "AACP RX 0x0030/0x0031/0x0032 hook",
    )

    # Hook 8: BR/EDR Link Key Lookup (3B call8)
    apply_patch(
        spec.lk_call_pc,
        encode_call8(spec.lk_call_pc, relay["mp_link_key_lookup_hook"]),
        encode_call8(spec.lk_call_pc, spec.lk_orig_target),
        "BtSm_HandleLinkKeyReq -> MagicPairing lk_cache injection",
    )

    # Hook 9: AWS-MCE Partner Sync RX (38B debug-log block replacement)
    # 10B core + 28B padding (8*3B nop + 2*2B nop.n = 28B -> total 38B)
    h_aws_rx = assemble_at(
        f"mov.n  a10, a4\n"
        f"mov.n  a11, a5\n"
        f"call8  0x{relay['mp_aws_rx_hook']:08x}\n"
        f"bnez   a10, 0x{spec.aws_rx_drop_lbl:08x}\n"
        + "nop\n" * 8 + "nop.n\n" * 2,
        spec.aws_rx_start, f"{spec.build_id}_h9_aws_rx",
    )
    require(len(h_aws_rx) == 38, f"h_aws_rx len={len(h_aws_rx)}")
    apply_patch(
        spec.aws_rx_start, h_aws_rx,
        m1_stock[spec.aws_rx_start - CODE_BASE : spec.aws_rx_start + 38 - CODE_BASE],
        "AWS-MCE Partner RX sync (opcode 0x85, sub-opcode 0x5A)",
    )

    # Hook 10: Apple BLE ADV Encrypt + Boot Lazy-Init + RPA Rotation (H25_R & S505 only; 6B l32r+callx8 -> call8+nop)
    if spec.ble_enc_hook_pc is not None and spec.ble_enc_lit_addr is not None:
        exp_ble = assemble_at(
            f"l32r a8, 0x{spec.ble_enc_lit_addr:08x}\ncallx8 a8\n",
            spec.ble_enc_hook_pc, f"{spec.build_id}_h10_ble_exp",
        )
        new_ble = assemble_at(
            f"call8 0x{relay['mp_ble_adv_encrypt_hook']:08x}\nnop\n",
            spec.ble_enc_hook_pc, f"{spec.build_id}_h10_ble_new",
        )
        require(len(exp_ble) == 6 and len(new_ble) == 6, "BLE ADV hook len != 6")
        apply_patch(
            spec.ble_enc_hook_pc, new_ble, exp_ble,
            "Apple BLE ADV encrypt -> dynamic acc_enc_key + ADV-off RPA rotation",
        )

    # 7. Merge NVKEY default name fix (mover[2]) & 48 kHz Ultra chimes (mover[3])
    m2_patched, _ = patch_packed_nvkey_names(m2_stock, spec.old_name, spec.new_name)
    m3_patched = patch_two_block_rofs(m3_stock, chimes_48k)

    # 8. Compress 4-mover payload with exact stock LZMA1 params (lc=3, lp=0, pb=2, dict=16KB)
    new_raw = bytes(m0) + bytes(m1) + m2_patched + m3_patched
    compressed = lzma.compress(
        new_raw,
        format=lzma.FORMAT_RAW,
        filters=[{"id": lzma.FILTER_LZMA1, "lc": 3, "lp": 0, "pb": 2, "dict_size": 0x4000}],
    )
    lzma_stream = struct.pack("<BIQ", 0x5D, 0x4000, len(new_raw)) + compressed

    # 9. Rebuild FOTA 4KB header page (TLVs 0x0011, 0x0012, 0x0013, 0x0014 + outer SHA-256)
    hdr = bytearray(parsed.header)
    v11_off, v11_len = parsed.tlv_offsets[0x0011]
    require(v11_len >= 10, "Short TLV 0x0011")
    struct.pack_into("<BBII", hdr, v11_off, 1, 1, 0x1000, len(lzma_stream))

    v13_off, v13_len = parsed.tlv_offsets[0x0013]
    require(len(spec.version_tag) + 1 <= v13_len,
            f"{spec.build_id}: TLV 0x0013 overflow ({len(spec.version_tag)+1} > {v13_len})")
    hdr[v13_off : v13_off + v13_len] = (spec.version_tag + b"\x00").ljust(v13_len, b"\xff")

    v12_off, v12_len = parsed.tlv_offsets[0x0012]
    require(v12_len == 4 + 12 * 4, "Unexpected TLV 0x0012 length")
    new_movers = [
        (parsed.movers[0][0], len(m0), parsed.movers[0][2]),
        (parsed.movers[1][0], len(m1), parsed.movers[1][2]),
        (parsed.movers[2][0] + MP_EXPAND, len(m2_patched), parsed.movers[2][2]),
        (parsed.movers[3][0] + MP_EXPAND, len(m3_patched), parsed.movers[3][2]),
    ]
    for i, (so, ln, da) in enumerate(new_movers):
        struct.pack_into("<III", hdr, v12_off + 4 + i * 12, so, ln, da)

    v14_off, v14_len = parsed.tlv_offsets[0x0014]
    require(v14_len == 4 + 32 * 4, "Unexpected TLV 0x0014 length")
    for i, chunk in enumerate((m0, m1, m2_patched, m3_patched)):
        hdr[v14_off + 4 + i * 32 : v14_off + 4 + (i + 1) * 32] = sha256_bytes(chunk)

    outer_sha = sha256_bytes(bytes(hdr[0x100:]) + lzma_stream)
    hdr[0:32] = outer_sha
    out_pkg = bytes(hdr) + lzma_stream

    out_dir.mkdir(parents=True, exist_ok=True)
    out_path = out_dir / spec.out_name
    out_path.write_bytes(out_pkg)

    # Save build manifest for independent verifier
    meta = {
        "build_id": spec.build_id,
        "c_define": spec.c_define,
        "file": spec.out_name,
        "size": len(out_pkg),
        "full_sha256": sha256_hex(out_pkg),
        "header_sha256": outer_sha.hex(),
        "version_tag": spec.version_tag.decode("ascii"),
        "mp_elf": str(elf_path),
        "mp_bin": str(bin_path),
        "mp_size": len(mp_bin),
        "mp_flash": mp_flash,
        "mp_vma": mp_flash + 0x20000000,
        "pt_new_size": new_psize,
        "pt_new_crc16": new_crc,
        "relay": relay,
        "patch_ranges": [[s, e, desc] for s, e, desc in patch_ranges],
    }
    (WORK_DIR / f"manifest_{spec.build_id}.json").write_text(json.dumps(meta, indent=2))
    print(
        f"[BUILT] {spec.build_id:6s} -> {out_path.name:44s} "
        f"({len(out_pkg):,} B, hdr_sha={outer_sha.hex()[:16]}..., "
        f"mp={len(mp_bin):,} B @ 0x{mp_flash:08x}, pt_crc=0x{new_crc:04x}, ver={meta['version_tag']})"
    )
    return meta


def main() -> None:
    parser = argparse.ArgumentParser(description="Build AB1562AE Dual-Bud MagicPairing Beta FOTA Packs")
    parser.add_argument("--stock-dir", type=Path, default=DEFAULT_STOCK_DIR)
    parser.add_argument("--chimes-dir", type=Path, default=DEFAULT_CHIMES_DIR)
    parser.add_argument("--out-dir", type=Path, help="New build directory (default: unique temporary directory)")
    args = parser.parse_args()

    global WORK_DIR
    requested = args.out_dir or Path(tempfile.gettempdir())
    destination = requested.resolve()
    for site_dir in (REPO_ROOT / "public", REPO_ROOT / "dist"):
        # Compare case-insensitively even before the site directories exist.
        root = str(site_dir.resolve()).casefold()
        if any(Path(str(path.resolve()).casefold()).is_relative_to(root)
               for path in (requested.absolute(), *requested.absolute().parents)):
            parser.error(f"Keep experimental builds outside {site_dir}")
    if args.out_dir is None:
        args.out_dir = Path(tempfile.mkdtemp(prefix="xtensa-1562ae-", dir=destination))
    else:
        args.out_dir = destination
        args.out_dir.mkdir(mode=0o700, parents=True, exist_ok=False)
    WORK_DIR = Path(tempfile.mkdtemp(prefix="xtensa-1562ae-work-", dir="/tmp")).resolve()
    chimes_48k = load_chimes_48k(args.chimes_dir)
    compiled_cache: dict[str, tuple[Path, Path, dict[str, int]]] = {}
    results = [build_one(spec, args.stock_dir, chimes_48k, args.out_dir, compiled_cache) for spec in TARGET_SPECS]
    (WORK_DIR / "build_summary.json").write_text(json.dumps(results, indent=2))
    print(f"Verifier --out-dir: {args.out_dir}")
    print(f"Verifier --work-dir: {WORK_DIR}")
    print(f"\nBuilt all {len(results)} AB1562AE iCloud Connect beta FOTA binaries cleanly!")


if __name__ == "__main__":
    main()
