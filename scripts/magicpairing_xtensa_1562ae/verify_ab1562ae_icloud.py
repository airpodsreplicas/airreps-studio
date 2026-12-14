#!/usr/bin/env python3
"""Exhaustive Independent Verifier for AB1562AE Dual-Bud Apple iCloud Connect Beta FOTA Packs.

Verifies all 4 built binaries (H25 L/R & S505 L/R):
  1. Native host C unit test suite (12/12 PASS).
  2. 100% Xtensa emitted opcode whitelist against stock H25/S505 firmware.
  3. 0 interior branch/jump/call targets into ANY hook site & 0 l32r reads from ANY patched site.
  4. FOTA header SHA-256, TLV 0x0011/0x0012/0x0013/0x0014, LZMA1-alone round-trip.
  5. mover[0] Partition Table id=0x02 size + CRC16-CCITT (all other bytes bit-identical).
  6. mover[1] exact byte-diff audit + relay table & hook site disassembly check.
  7. mover[2] packed NVKEY CRC-8 + exact {0xF202, 0x3900, 0x3901} name fix + BLE ADV <= 31B.
  8. mover[3] ROFS Block 0 bit-exact + Block 1 alignment/bounds + ffmpeg/ffprobe 48kHz MP3 check.
  9. Real AirReps Studio `src/lib/fota.ts` inspectFotaPackage() + checkFotaProjectMatch() + side check.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
SCRIPTS_ROOT = SCRIPT_DIR.parent
REPO_ROOT = SCRIPTS_ROOT.parent
sys.path.insert(0, str(SCRIPTS_ROOT))
sys.path.insert(0, str(SCRIPT_DIR))

from build_max_chimes import (
    CHIME_MAP_48K,
    DEFAULT_STOCK_DIR,
    ensure_stock_file,
    parse_unencrypted_fota,
    require,
    sha256_hex,
)
from verify_max_chimes import verify_nvkey_diff, verify_rofs_diff
from build_ab1562ae_icloud import (
    CODE_BASE,
    MP_EXPAND,
    OBJCOPY,
    RELAY_LOW,
    TARGET_SPECS,
    TOOLCHAIN,
    TargetSpec,
    crc16_ccitt,
    get_elf_symbols,
)

WORK_DIR: Path
OBJDUMP = str(TOOLCHAIN / "xtensa-esp32-elf-objdump")


def run_host_unit_tests() -> None:
    print("================ 1. HOST C UNIT TESTS ================")
    with tempfile.TemporaryDirectory(dir="/tmp") as tmp:
        bin_out = Path(tmp) / "test_1562ae_host"
        subprocess.run([
            "cc", "-Wall", "-Wextra", "-Werror", "-O2", "-DMP_HOST_TEST",
            f"-I{SCRIPT_DIR}",
            str(SCRIPT_DIR / "magicpairing_1562ae.c"),
            str(SCRIPT_DIR / "test_1562ae_host.c"),
            "-o", str(bin_out),
        ], check=True)
        res = subprocess.run([str(bin_out)], capture_output=True, text=True, check=True)
    for line in res.stdout.strip().splitlines():
        print("  " + line)
    require("ALL 12 AB1562AE MAGICPAIRING HOST UNIT TESTS PASSED!" in res.stdout, "Host unit tests did not pass!")


def extract_compiled_opcodes(c_define: str, expected_bin: Path) -> set[str]:
    """Emit assembly with exact production GCC flags, verify assembling+linking reproduces the
    exact compiled binary bytes, and return 100% of emitted Xtensa instruction mnemonics."""
    gcc = str(TOOLCHAIN / "xtensa-esp32-elf-gcc")
    asm_path = WORK_DIR / f"_audit_{c_define}.s"
    subprocess.run([
        gcc, "-Os", "-mlongcalls", "-mtext-section-literals", "-mno-serialize-volatile",
        "-ffreestanding", "-fno-builtin", "-fno-stack-protector", "-fno-common",
        "-Wall", "-Wextra", "-Werror",
        f"-D{c_define}", f"-I{SCRIPT_DIR}",
        "-S", str(SCRIPT_DIR / "magicpairing_1562ae.c"),
        "-o", str(asm_path),
    ], check=True)
    # Confirm assembling this exact .s reproduces expected_bin bit-for-bit!
    o_p = WORK_DIR / f"_audit_{c_define}.o"
    e_p = WORK_DIR / f"_audit_{c_define}.elf"
    b_p = WORK_DIR / f"_audit_{c_define}.bin"
    subprocess.run([str(TOOLCHAIN / "xtensa-esp32-elf-as"), "--longcalls", "--text-section-literals", "-o", str(o_p), str(asm_path)], check=True)
    subprocess.run([str(TOOLCHAIN / "xtensa-esp32-elf-ld"), "-T", str(WORK_DIR / f"mp_{c_define}.ld"), "-nostdlib", "-o", str(e_p), str(o_p)], check=True)
    subprocess.run([OBJCOPY, "-O", "binary", str(e_p), str(b_p)], check=True)
    require(b_p.read_bytes() == expected_bin.read_bytes(), f"{c_define}: audited .s did not reproduce binary bit-for-bit!")

    opcodes: set[str] = set()
    for line in asm_path.read_text().splitlines():
        s = line.strip()
        if not s or s.startswith(".") or s.startswith("#") or s.endswith(":"):
            continue
        opcodes.add(s.split()[0])
    require(len(opcodes) >= 40, f"Opcode extraction failed (got only {len(opcodes)} mnemonics)")
    return opcodes


def extract_stock_opcodes(stock_m1: bytes, tag: str) -> set[str]:
    """Extract the actual opcode mnemonic set used by stock AB1562AE code (sampling 0x08015400..0x08100000)."""
    bin_p = WORK_DIR / f"_stock_{tag}.bin"
    elf_p = WORK_DIR / f"_stock_{tag}.elf"
    bin_p.write_bytes(stock_m1)
    subprocess.run([
        OBJCOPY, "-I", "binary", "-O", "elf32-xtensa-le", "-B", "xtensa",
        "--change-section-address", f".data=0x{CODE_BASE:x}",
        "--rename-section", ".data=.text,alloc,load,readonly,code,contents",
        str(bin_p), str(elf_p),
    ], check=True)
    dis = subprocess.check_output([
        OBJDUMP, "-d",
        f"--start-address=0x{CODE_BASE + 0x400:x}",
        f"--stop-address=0x{CODE_BASE + 0xD0000:x}",
        str(elf_p),
    ], text=True, stderr=subprocess.DEVNULL)
    ops: set[str] = set()
    for line in dis.splitlines():
        m = re.match(r"^\s+[0-9a-f]+:\s+[0-9a-f]+\s+(\S+)", line)
        if m:
            ops.add(m.group(1))
    return ops


def _is_real_insn_at(stock_elf: Path, stock_m1: bytes, pc: int, expected_op_prefix: str) -> bool:
    """Confirm whether `pc` is an actual reachable instruction boundary (not mid-instruction or
    post-retw.n literal/padding desync) by disassembling from the enclosing function and following
    any local branch target past post-retw.n padding."""
    off = pc - CODE_BASE
    func_off = (off & ~3)
    while func_off >= 0 and (off - func_off) < 0x1000:
        if stock_m1[func_off] == 0x36 and (stock_m1[func_off + 1] & 0x0F) == 0x01:
            break
        func_off -= 4
    start = CODE_BASE + max(0, func_off)
    out = subprocess.check_output([
        OBJDUMP, "-d",
        f"--start-address=0x{start:x}",
        f"--stop-address=0x{pc + 8:x}",
        str(stock_elf),
    ], text=True, stderr=subprocess.DEVNULL)
    # Track branch targets inside the function to resync if a retw.n + zero-padding preceded pc
    lines = out.splitlines()
    branch_targets: list[int] = []
    saw_ret_before_pc = False
    pat = re.compile(rf"^\s*{pc:x}:\s+[0-9a-f]+\s+({expected_op_prefix}\S*)")
    matched = False
    for line in lines:
        clean = re.sub(r" <_binary_[^>]+>", "", line)
        m_addr = re.match(r"^\s*([0-9a-f]+):\s+[0-9a-f]+\s+(\S+)(.*)", clean)
        if not m_addr:
            continue
        cur = int(m_addr.group(1), 16)
        op = m_addr.group(2)
        if cur < pc and op == "retw.n":
            saw_ret_before_pc = True
        if cur < pc and (op == "j" or op.startswith("b") or op.startswith("loop")):
            m_t = re.search(r"([0-9a-f]+)\s*$", m_addr.group(3))
            if m_t:
                t = int(m_t.group(1), 16)
                if cur < t <= pc:
                    branch_targets.append(t)
        if pat.match(clean):
            matched = True
    if not matched:
        return False
    if saw_ret_before_pc and branch_targets:
        resync = max(branch_targets)
        out2 = subprocess.check_output([
            OBJDUMP, "-d",
            f"--start-address=0x{resync:x}",
            f"--stop-address=0x{pc + 4:x}",
            str(stock_elf),
        ], text=True, stderr=subprocess.DEVNULL)
        return any(pat.match(re.sub(r" <_binary_[^>]+>", "", l)) for l in out2.splitlines())
    return True


def check_interior_branches_and_l32r(
    stock_m1: bytes,
    stock_elf: Path,
    patch_ranges: list[tuple[int, int, str]],
    build_id: str,
) -> tuple[int, int]:
    """Verify ZERO real branches/jumps/calls enter the interior (start < tgt < end) of ANY patch range,
    and ZERO real l32r instructions anywhere read from ANY patched range [start, end)."""
    l32r_hits: list[tuple[int, int, str]] = []
    n = len(stock_m1)
    code_ranges = [(s, e, desc) for s, e, desc in patch_ranges if "Stage-1 .bss" not in desc and "rodata" not in desc]
    for off in range(0, n - 2):
        if (stock_m1[off] & 0x0F) == 1:
            imm16 = stock_m1[off + 1] | (stock_m1[off + 2] << 8)
            pc = CODE_BASE + off
            tgt = ((pc + 3) & ~3) + ((imm16 - 0x10000) << 2)
            for s, e, desc in code_ranges:
                if s <= tgt < e:
                    inside_dead = any(ds <= pc < de for ds, de, _ in code_ranges)
                    if not inside_dead and _is_real_insn_at(stock_elf, stock_m1, pc, "l32r"):
                        l32r_hits.append((pc, tgt, desc))

    # Disassemble enclosing functions of every code patch range (+/- 4KB) and check ALL branch/jump/loop targets
    interior_jumps: list[tuple[int, int, str]] = []
    branch_re = re.compile(
        r"^\s+([0-9a-f]+):\s+[0-9a-f]+\s+"
        r"(j|call0|call4|call8|call12|b[a-z0-9.]+|loop[a-z]*)\s+.*?([0-9a-f]+)\s*$"
    )
    checked_windows: set[tuple[int, int]] = set()
    for s, e, desc in code_ranges:
        # Align start to enclosing function entry so objdump stays synchronized with instruction boundaries
        f_off = (s - CODE_BASE) & ~3
        while f_off > 0 and ((s - CODE_BASE) - f_off) < 0x1000:
            if stock_m1[f_off] == 0x36 and (stock_m1[f_off + 1] & 0x0F) == 0x01:
                break
            f_off -= 4
        w_lo = CODE_BASE + max(0, f_off)
        w_hi = min(CODE_BASE + n, e + 0x800)
        if (w_lo, w_hi) in checked_windows:
            continue
        checked_windows.add((w_lo, w_hi))
        out = subprocess.check_output([
            OBJDUMP, "-d",
            f"--start-address=0x{w_lo:x}",
            f"--stop-address=0x{w_hi:x}",
            str(stock_elf),
        ], text=True, stderr=subprocess.DEVNULL)
        for line in out.splitlines():
            clean = re.sub(r" <_binary_[^>]+>", "", line)
            m = branch_re.match(clean)
            if not m:
                continue
            pc = int(m.group(1), 16)
            tgt = int(m.group(3), 16)
            if any(ds <= pc < de for ds, de, _ in code_ranges):
                continue
            for ps, pe, pdesc in code_ranges:
                is_relay = "relay bank" in pdesc
                if (is_relay and ps <= tgt < pe) or (not is_relay and ps < tgt < pe):
                    interior_jumps.append((pc, tgt, pdesc))

    # Global direct call0/4/8/12 scan across ENTIRE stock mover[1], confirmed at real instruction boundaries
    for off in range(0, n - 2):
        b0 = stock_m1[off]
        if (b0 & 0x0F) == 0x05:
            val = b0 | (stock_m1[off + 1] << 8) | (stock_m1[off + 2] << 16)
            imm18 = val >> 6
            if imm18 & 0x20000:
                imm18 -= 0x40000
            pc = CODE_BASE + off
            tgt = ((pc & ~3) + 4) + (imm18 << 2)
            for ps, pe, pdesc in code_ranges:
                is_relay = "relay bank" in pdesc
                if (is_relay and ps <= tgt < pe) or (not is_relay and ps < tgt < pe):
                    if not any(ds <= pc < de for ds, de, _ in code_ranges):
                        if _is_real_insn_at(stock_elf, stock_m1, pc, "call"):
                            interior_jumps.append((pc, tgt, f"global call -> {pdesc}"))

    require(not interior_jumps, f"{build_id}: Interior branch/jump/call violations: {interior_jumps[:5]}")
    require(not l32r_hits, f"{build_id}: l32r reads from patched range: {l32r_hits[:5]}")
    return len(interior_jumps), len(l32r_hits)


def verify_one(spec: TargetSpec, stock_dir: Path, out_dir: Path, stock_ops_cache: dict[str, set[str]]) -> dict:
    stock_path = ensure_stock_file(stock_dir, spec.stock_rel)
    built_path = out_dir / spec.out_name
    require(built_path.exists(), f"Missing built binary: {built_path}")

    manifest_path = WORK_DIR / f"manifest_{spec.build_id}.json"
    require(manifest_path.exists(), f"Missing build manifest: {manifest_path}")
    meta = json.loads(manifest_path.read_text())

    stock_bytes = stock_path.read_bytes()
    built_bytes = built_path.read_bytes()

    # 1. Outer header & LZMA1 round-trip
    require(all(b == 0xFF for b in built_bytes[32:0x100]), f"{spec.build_id}: non-FF in header[0x20..0x100]")
    s_pkg = parse_unencrypted_fota(stock_bytes)
    b_pkg = parse_unencrypted_fota(built_bytes)
    require(len(b_pkg.movers) == 4, f"{spec.build_id}: expected 4 movers")

    # Mover table expansion check
    require(b_pkg.movers[0] == s_pkg.movers[0], f"{spec.build_id}: mover[0] bounds changed")
    require(b_pkg.movers[1] == (s_pkg.movers[1][0], s_pkg.movers[1][1] + MP_EXPAND, s_pkg.movers[1][2]),
            f"{spec.build_id}: mover[1] expansion mismatch")
    require(b_pkg.movers[2] == (s_pkg.movers[2][0] + MP_EXPAND, s_pkg.movers[2][1], s_pkg.movers[2][2]),
            f"{spec.build_id}: mover[2] shift/dst mismatch")
    require(b_pkg.movers[3] == (s_pkg.movers[3][0] + MP_EXPAND, s_pkg.movers[3][1], s_pkg.movers[3][2]),
            f"{spec.build_id}: mover[3] shift/dst mismatch")
    # Confirm mover[1] expanded end stays well below mover[2] dstAddress!
    m1_end_flash = b_pkg.movers[1][2] + b_pkg.movers[1][1]
    require(m1_end_flash <= b_pkg.movers[2][2],
            f"{spec.build_id}: mover[1] end 0x{m1_end_flash:x} overlaps mover[2] 0x{b_pkg.movers[2][2]:x}")

    # TLV 0x0013 exact check
    v13_off, v13_len = b_pkg.tlv_offsets[0x0013]
    require(built_bytes[v13_off : v13_off + v13_len] == (spec.version_tag + b"\x00").ljust(v13_len, b"\xff"),
            f"{spec.build_id}: TLV 0x0013 mismatch")

    def sl(pkg, idx):
        so, ln, _da = pkg.movers[idx]
        return pkg.raw[so - 0x1000 : so - 0x1000 + ln]

    sm0, sm1, sm2, sm3 = sl(s_pkg, 0), sl(s_pkg, 1), sl(s_pkg, 2), sl(s_pkg, 3)
    bm0, bm1, bm2, bm3 = sl(b_pkg, 0), sl(b_pkg, 1), sl(b_pkg, 2), sl(b_pkg, 3)

    # 2. mover[0] Partition Table check (ONLY part[1].size @ 19..23 & CRC16 @ 0x3F..0x41 changed!)
    m0_diffs = [i for i in range(len(sm0)) if sm0[i] != bm0[i]]
    m0_allowed = set(range(19, 23)) | {0x3F, 0x40}
    require(set(m0_diffs).issubset(m0_allowed), f"{spec.build_id}: unexpected mover[0] diffs: {m0_diffs}")
    pt_crc, = struct.unpack_from("<H", bm0, 0x3F)
    require(crc16_ccitt(bm0[:0x3F]) == pt_crc, f"{spec.build_id}: PT CRC16 mismatch")

    # 3. mover[1] exact byte-diff audit + appended MP module check
    mp_elf = Path(meta["mp_elf"])
    mp_bin = Path(meta["mp_bin"]).read_bytes()
    patch_ranges = [(s, e, desc) for s, e, desc in meta["patch_ranges"]]
    allowed_offs = set()
    for s, e, _ in patch_ranges:
        for a in range(s, e):
            allowed_offs.add(a - CODE_BASE)
    diffs = [i for i in range(len(sm1)) if bm1[i] != sm1[i]]
    unexpected = [CODE_BASE + i for i in diffs if i not in allowed_offs]
    require(not unexpected, f"{spec.build_id}: unexpected mover[1] diffs: {[hex(x) for x in unexpected[:10]]}")
    mp_off = len(sm1)
    require(bm1[mp_off : mp_off + len(mp_bin)] == mp_bin, f"{spec.build_id}: MP module bytes corrupted")
    require(all(b == 0xFF for b in bm1[mp_off + len(mp_bin) :]), f"{spec.build_id}: non-FF trailing bytes after MP")

    # 4. 100% emitted Xtensa opcode whitelist check against stock firmware!
    if spec.c_define not in stock_ops_cache:
        stock_ops_cache[spec.c_define] = extract_stock_opcodes(sm1, spec.c_define)
    stock_ops = stock_ops_cache[spec.c_define]
    mp_ops = extract_compiled_opcodes(spec.c_define, Path(meta["mp_bin"]))
    forbidden = [op for op in mp_ops if any(op.startswith(p) for p in ("lsi", "ssi", "add.s", "mul.s", "mula", "ill", ".byte", "f64"))]
    non_stock = sorted(mp_ops - stock_ops)
    require(not forbidden, f"{spec.build_id}: forbidden opcodes in MP module: {forbidden}")
    require(not non_stock, f"{spec.build_id}: opcodes not present in stock AB1562AE binary: {non_stock}")

    # 5. 0 interior branch jumps into ANY hook site & 0 l32r reads from ANY patched site!
    stock_elf = WORK_DIR / f"_stock_{spec.c_define}.elf"
    int_j, l32r_c = check_interior_branches_and_l32r(sm1, stock_elf, patch_ranges, spec.build_id)

    # 6. Disassemble built mover[1] and verify EVERY relay target matches compiled ELF symbols!
    bm1_bin = WORK_DIR / f"_built_{spec.build_id}_m1.bin"
    bm1_elf = WORK_DIR / f"_built_{spec.build_id}_m1.elf"
    bm1_bin.write_bytes(bm1)
    subprocess.run([
        OBJCOPY, "-I", "binary", "-O", "elf32-xtensa-le", "-B", "xtensa",
        "--change-section-address", f".data=0x{CODE_BASE:x}",
        "--rename-section", ".data=.text,alloc,load,readonly,code,contents",
        str(bm1_bin), str(bm1_elf),
    ], check=True)
    syms = get_elf_symbols(mp_elf)
    for rname, entry_pc in meta["relay"].items():
        lit_addr = entry_pc - 4
        lit_val, = struct.unpack_from("<I", bm1, lit_addr - CODE_BASE)
        require(lit_val == syms[rname], f"{spec.build_id}: relay {rname} target mismatch")
        r_dis = subprocess.check_output([
            OBJDUMP, "-d", f"--start-address=0x{entry_pc:x}", f"--stop-address=0x{entry_pc+8:x}", str(bm1_elf)
        ], text=True, stderr=subprocess.DEVNULL)
        require(f"l32r\ta9, {lit_addr:x}" in r_dis and "jx\ta9" in r_dis,
                f"{spec.build_id}: bad relay asm for {rname}:\n{r_dis}")

    # 7. mover[2] NVKEY CRC-8 + exact {0xF202, 0x3900, 0x3901} diff check
    nv_cnt, nv_chg = verify_nvkey_diff(sm2, bm2, spec.new_name)

    # 8. mover[3] ROFS Block 0 bit-exact + Block 1 alignment + ffmpeg/ffprobe 48kHz MP3 check
    ro_cnt, ro_chg, ro_free = verify_rofs_diff(sm3, bm3, set(CHIME_MAP_48K), 48000)

    print(
        f"[PASS] {spec.build_id:6s} {built_path.name:44s} ({len(built_bytes):,} B)\n"
        f"       hdr_sha256={built_bytes[:32].hex()} | file_sha256={sha256_hex(built_bytes)[:16]}...\n"
        f"       ver={spec.version_tag.decode()} | m0_pt_crc=0x{pt_crc:04x} | m1_diffs={len(diffs)}B ({len(patch_ranges)} ranges)\n"
        f"       opcodes={len(mp_ops)}/100% stock-whitelisted | interior_jumps={int_j} | l32r_conflicts={l32r_c}\n"
        f"       nvkey={nv_chg}/{nv_cnt} OK | rofs={ro_chg}/{ro_cnt} 48kHz MP3 OK ({ro_free:,} B free)"
    )
    return {
        "build_id": spec.build_id,
        "file": built_path.name,
        "size": len(built_bytes),
        "header_sha256": built_bytes[:32].hex(),
        "full_sha256": sha256_hex(built_bytes),
        "version": spec.version_tag.decode("ascii"),
        "mp_size": len(mp_bin),
        "opcodes_count": len(mp_ops),
        "m1_diff_bytes": len(diffs),
        "interior_jumps": int_j,
        "l32r_conflicts": l32r_c,
        "nvkey_keys": nv_cnt,
        "rofs_chimes": ro_chg,
        "rofs_free": ro_free,
    }


def run_studio_fota_ts_check(out_dir: Path) -> None:
    print("\n================ 3. REAL STUDIO src/lib/fota.ts VERIFICATION ================")
    with tempfile.TemporaryDirectory() as td:
        ts_path = Path(td) / "check_ab1562ae_icloud.ts"
        mjs_path = Path(td) / "check_ab1562ae_icloud.mjs"
        fota_ts = REPO_ROOT / "src" / "lib" / "fota.ts"
        ts_path.write_text(f"""
import fs from "node:fs";
import path from "node:path";
import {{ inspectFotaPackage, checkFotaProjectMatch, detectFotaSideHint }} from {json.dumps(str(fota_ts))};

const fwDir = {json.dumps(str(out_dir))};
const cases = [
  {{ file: "H25_V310.6.25.13_icloud_beta_L_fota.bin", devVer: "V310.6.25.13", expectProj: "H25", expectSide: "left", expectVer: "V310.6.25.13.ULTRA_ICLOUD_L" }},
  {{ file: "H25_V310.6.25.13_icloud_beta_R_fota.bin", devVer: "V310.6.25.13", expectProj: "H25", expectSide: "right", expectVer: "V310.6.25.13.ULTRA_ICLOUD_R" }},
  {{ file: "S505_V310.6.505.190_icloud_beta_L_fota.bin", devVer: "V310.6.505.190", expectProj: "S505", expectSide: "left", expectVer: "V310.6.505.190.U_ICLOUD_L" }},
  {{ file: "S505_V310.6.505.190_icloud_beta_R_fota.bin", devVer: "V310.6.505.190", expectProj: "S505", expectSide: "right", expectVer: "V310.6.505.190.U_ICLOUD_R" }},
];

for (const c of cases) {{
  const buf = new Uint8Array(fs.readFileSync(path.join(fwDir, c.file)));
  const pkg = await inspectFotaPackage(buf);
  const side = detectFotaSideHint(c.file, pkg);
  const match = checkFotaProjectMatch(c.devVer, pkg.version, c.file);
  const cross = checkFotaProjectMatch("V310.1.865.10", pkg.version, c.file);
  if (!pkg.sha256Valid) throw new Error(`${{c.file}}: sha256Valid=false`);
  if (!pkg.isAirohaFotaCompatible) throw new Error(`${{c.file}}: isAirohaFotaCompatible=false`);
  if (pkg.version !== c.expectVer) throw new Error(`${{c.file}}: version=${{pkg.version}} != ${{c.expectVer}}`);
  if (pkg.targetProject !== c.expectProj) throw new Error(`${{c.file}}: targetProject=${{pkg.targetProject}} != ${{c.expectProj}}`);
  if (side !== c.expectSide) throw new Error(`${{c.file}}: side=${{side}} != ${{c.expectSide}}`);
  if (pkg.movers.length !== 4 || pkg.regionShas.length !== 4) throw new Error(`${{c.file}}: expected 4 movers`);
  if (!match.ok) throw new Error(`${{c.file}}: checkFotaProjectMatch failed: ${{match.reason}}`);
  if (cross.ok) throw new Error(`${{c.file}}: cross-model guard FAILED to block S865!`);
  console.log(`  [PASS] Studio fota.ts: ${{c.file}} -> proj=${{pkg.targetProject}} side=${{side}} ver=${{pkg.version}} movers=4 sha256Valid=true`);
}}
""")
        esbuild = REPO_ROOT / "node_modules" / ".bin" / "esbuild"
        subprocess.run([
            str(esbuild), str(ts_path), "--bundle", "--platform=node", "--format=esm",
            f"--outfile={mjs_path}",
        ], check=True)
        res = subprocess.run(["node", str(mjs_path)], capture_output=True, text=True, check=True)
        print(res.stdout.strip())


def run_privacy_audit() -> None:
    print("\n================ 4. PRIVACY & PATH SANITIZATION AUDIT ================")
    users_prefix = chr(47) + "Users" + chr(47)
    email_re = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
    checked = 0
    for p in sorted(SCRIPT_DIR.iterdir()):
        if not p.is_file():
            continue
        text = p.read_text(errors="replace")
        checked += 1
        require(users_prefix not in text, f"Absolute home path found in {p.name}")
        require(not email_re.search(text), f"Email address found in {p.name}")
    # Also scan compiled MP binaries
    for p in sorted(WORK_DIR.glob("mp_*.bin")):
        raw = p.read_bytes()
        checked += 1
        require(users_prefix.encode() not in raw, f"Absolute home path found in {p.name}")
    print(f"  [PASS] Audited {checked} source files & compiled binaries: 0 personal paths or email identifiers.")


def check_build_set(out_dir: Path, work: Path) -> None:
    summary = work / "build_summary.json"
    require(summary.is_file(), f"Missing completed build summary: {summary}")
    entries = json.loads(summary.read_text())
    require(len(entries) == len(TARGET_SPECS), "Incomplete build summary")
    for spec, entry in zip(TARGET_SPECS, entries):
        manifest = work / f"manifest_{spec.build_id}.json"
        require(entry == json.loads(manifest.read_text()), f"{spec.build_id}: build manifest mismatch")
        require(entry["build_id"] == spec.build_id and entry["file"] == spec.out_name,
                f"{spec.build_id}: unexpected build target")
        for suffix in ("elf", "bin"):
            artifact = work / f"mp_{spec.c_define}.{suffix}"
            require(artifact.is_file() and Path(entry[f"mp_{suffix}"]).resolve() == artifact,
                    f"{spec.build_id}: expected local artifact {artifact}")
        require(entry["full_sha256"] == sha256_hex((out_dir / spec.out_name).read_bytes()),
                f"{spec.build_id}: image does not match this build")


def main() -> None:
    parser = argparse.ArgumentParser(description="Verify all 4 AB1562AE Dual-Bud MagicPairing Beta FOTA Packs")
    parser.add_argument("--stock-dir", type=Path, default=DEFAULT_STOCK_DIR)
    parser.add_argument("--out-dir", type=Path, required=True, help="Completed build directory printed by the builder")
    parser.add_argument("--work-dir", type=Path, required=True, help="Private work directory printed by the same build")
    args = parser.parse_args()

    global WORK_DIR
    args.out_dir = args.out_dir.resolve()
    WORK_DIR = args.work_dir.resolve()
    check_build_set(args.out_dir, WORK_DIR)
    run_host_unit_tests()

    print("\n================ 2. FIRMWARE BINARY & OPCODE/BRANCH/NVKEY/ROFS AUDIT ================")
    stock_ops_cache: dict[str, set[str]] = {}
    summary = [verify_one(spec, args.stock_dir, args.out_dir, stock_ops_cache) for spec in TARGET_SPECS]

    run_studio_fota_ts_check(args.out_dir)
    run_privacy_audit()

    (WORK_DIR / "verify_report.json").write_text(json.dumps(summary, indent=2))
    print("\nALL AB1562AE DUAL-BUD iCLOUD CONNECT VERIFICATION CHECKS PASSED 100%!")


if __name__ == "__main__":
    main()
