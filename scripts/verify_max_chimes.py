"""Exhaustive verifier for all 17 Airoha AB1561M / AB1562x / AB1563E Chime & Identity Packs.

Verifies every built binary against its official stock FlyCC baseline:
  1. Outer SHA-256, TLV 0x0011/0x0012/0x0013/0x0014, LZMA1-alone round-trip.
  2. mover[0] (SDK company/module metadata): 100% bit-identical to stock.
  3. mover[1] (Xtensa OS + rodata): 0 bytes changed (all 10 S505/S62/S65/S45/S235 + H20)
     OR strictly limited to the single NUL-padded default-name rodata slot (H25/H230).
  4. mover[2] (packed NVKEYs): 100% of sectors & records pass 4-byte alignment,
     trailing 0xFF sentinel (end <= 4095), and 1-byte checksum; exact key set
     preserved; ONLY {0xF202, 0x3900, 0x3901} changed; valid BLE ADV <= 31 B;
     every ANC/DSP/calibration NVKEY 100% bit-identical to stock.
  5. ROFS (mover[3] or standalone FileSystemPackage): exact partition size,
     Block 0 100% bit-identical, Block 1 header/alignment/bounds/0xFF tail valid,
     ui.nvr.lz4 4 KB aligned & bit-identical, ONLY the targeted CH_YFY_* IDs
     changed, every upgraded MP3 passes `ffmpeg -v error` + `ffprobe` format check.

Usage:
  python3 scripts/verify_max_chimes.py [--stock-dir /tmp/max-rd] [--out-dir public/firmware]
  python3 scripts/verify_max_chimes.py --max-only
  python3 scripts/verify_max_chimes.py --classic-only
"""
from __future__ import annotations

import argparse
import struct
import subprocess
import tempfile
from pathlib import Path

from build_max_chimes import (
    CHIME_MAP_16K,
    CHIME_MAP_48K,
    CLASSIC_LR_SPECS,
    DEFAULT_OUT_DIR,
    DEFAULT_STOCK_DIR,
    STOCK_SOURCES,
    parse_packed_nvkey_sectors,
    parse_unencrypted_fota,
    require,
    sha256_hex,
)


def parse_ble_adv_name(adv: bytes) -> str:
    """Parse Complete Local Name (AD type 0x09) from a BLE legacy ADV payload."""
    require(len(adv) <= 31, f"BLE ADV payload exceeds 31 bytes: {len(adv)}")
    pos = 0
    found = None
    while pos < len(adv):
        ad_len = adv[pos]
        require(ad_len > 0 and pos + 1 + ad_len <= len(adv), f"Malformed BLE AD structure at {pos}")
        ad_type = adv[pos + 1]
        ad_val = adv[pos + 2 : pos + 1 + ad_len]
        if ad_type == 0x09:
            found = ad_val.decode("ascii")
        pos += 1 + ad_len
    require(found is not None, "Missing AD type 0x09 Complete Local Name in 0x3900")
    return found


def verify_nvkey_diff(stock_nv: bytes, built_nv: bytes, expected_new_name: bytes) -> tuple[int, int]:
    require(len(stock_nv) == len(built_nv), "NVKEY partition size mismatch")
    stock_sectors = parse_packed_nvkey_sectors(stock_nv)
    built_sectors = parse_packed_nvkey_sectors(built_nv)

    for sec_idx in range(len(built_nv) // 4096):
        sec = built_nv[sec_idx * 4096 : (sec_idx + 1) * 4096]
        if sec[0] == 0x3F:
            require(sec[4095] == 0xFF, f"NVKEY sector {sec_idx} missing trailing 0xFF sentinel")

    stock_map = {k: v for _t, rs in stock_sectors for k, v in rs}
    built_map = {k: v for _t, rs in built_sectors for k, v in rs}
    require(set(stock_map.keys()) == set(built_map.keys()), "NVKEY key set mismatch")

    diff_keys = {k for k in stock_map if stock_map[k] != built_map[k]}
    require(diff_keys == {0xF202, 0x3900, 0x3901}, f"Unexpected NVKEY diffs: {[hex(k) for k in diff_keys]}")
    require(built_map[0xF202] == expected_new_name, f"0xF202 mismatch: {built_map[0xF202]!r}")
    require(built_map[0x3901] == expected_new_name, f"0x3901 mismatch: {built_map[0x3901]!r}")
    adv_name = parse_ble_adv_name(built_map[0x3900])
    require(adv_name.encode("ascii") == expected_new_name, f"0x3900 BLE ADV name mismatch: {adv_name!r}")
    return len(built_map), len(diff_keys)


def prompt_ids(table: bytes) -> set[int]:
    """Decode counted (slot, count, little-endian IDs) records, including empty slots."""
    require(bool(table), "Missing prompt table")
    ids: set[int] = set()
    offset = 1
    for _ in range(table[0]):
        require(offset + 2 <= len(table), "Truncated prompt slot")
        count = table[offset + 1]
        offset += 2
        require(offset + 2 * count <= len(table), "Truncated prompt IDs")
        ids.update(struct.unpack_from(f"<{count}H", table, offset))
        offset += 2 * count
    require(offset == len(table), "Unexpected trailing prompt data")
    return ids


def verify_prompt_tables(nv: bytes, rofs: bytes) -> tuple[int, int, int]:
    """Check both language tables against Block 1 without modifying the package."""
    keys = {k: v for _, records in parse_packed_nvkey_sectors(nv) for k, v in records}
    block = rofs[0xA000:]
    require(len(block) >= 16, "Missing prompt block")
    magic, _, used, count = struct.unpack_from("<4sIII", block)
    require(magic == b"ROFS" and 16 + 72 * count <= used <= len(block), "Invalid prompt directory")
    entries: set[int] = set()
    for i in range(count):
        pos = 16 + 72 * i
        fid = struct.unpack_from("<H", block, pos)[0]
        off, size = struct.unpack_from("<II", block, pos + 40)
        require(fid not in entries, f"Duplicate prompt ID {fid:#06x}")
        require(off >= 16 + 72 * count and off + size <= used, f"Prompt {fid:#06x} outside declared block")
        require(size > 0, f"Empty prompt {fid:#06x}")
        entries.add(fid)
    chinese, english = (prompt_ids(keys.get(key, b"")) for key in (0xF292, 0xF293))
    missing = (chinese | english) - entries
    require(not missing, f"Missing or empty language prompts: {sorted(missing)}")
    return len(chinese), len(english), len(block) - used


def verify_rofs_diff(
    stock_rofs: bytes,
    built_rofs: bytes,
    expected_chime_ids: set[int],
    expected_sample_rate: int,
) -> tuple[int, int, int]:
    require(len(stock_rofs) == len(built_rofs), "ROFS partition size mismatch")
    require(stock_rofs[:0xA000] == built_rofs[:0xA000], "ROFS Block 0 modified!")

    s_blk = stock_rofs[0xA000:]
    b_blk = built_rofs[0xA000:]
    sm, sn, _ssz, scnt = struct.unpack_from("<4sIII", s_blk, 0)
    bm, bn, bsz, bcnt = struct.unpack_from("<4sIII", b_blk, 0)
    require(sm == bm == b"ROFS" and sn == bn == 0xFFFFFFFF and scnt == bcnt, "ROFS Block 1 header mismatch")
    require(bsz <= len(b_blk) and bsz % 4096 == 0, f"Invalid ROFS Block 1 used size {bsz:#x}")

    def extract_entries(blk: bytes, cnt: int) -> list[tuple[int, str, int, int, bytes]]:
        out = []
        max_end = 16 + 72 * cnt
        for i in range(cnt):
            e = blk[16 + 72 * i : 16 + 72 * (i + 1)]
            fid = struct.unpack_from("<H", e, 0)[0]
            name = e[4:36].split(b"\x00")[0].decode("latin1")
            off, size = struct.unpack_from("<II", e, 40)
            require(off >= 16 + 72 * cnt and off + size <= len(blk), f"ROFS entry {fid:#06x} out of bounds")
            if fid == 0xFFFF:
                require(off % 4096 == 0, f"ui.nvr.lz4 not 4 KB aligned: {off:#x}")
            else:
                require(off % 4 == 0, f"ROFS entry {fid:#06x} not 4-byte aligned: {off:#x}")
            max_end = max(max_end, off + size)
            out.append((fid, name, off, size, blk[off : off + size]))
        require(all(b == 0xFF for b in blk[max_end:]), "Non-FF trailing bytes in ROFS Block 1")
        return out

    s_items = extract_entries(s_blk, scnt)
    b_items = extract_entries(b_blk, bcnt)
    changed_ids: set[int] = set()
    max_end = 0

    with tempfile.TemporaryDirectory() as td:
        for (sfid, sname, _so, _ss, sdata), (bfid, bname, bo, bs, bdata) in zip(s_items, b_items):
            require(sfid == bfid and sname == bname, f"ROFS table order/name changed: {sfid:#x}/{sname} vs {bfid:#x}/{bname}")
            max_end = max(max_end, bo + bs)
            if sdata != bdata:
                changed_ids.add(bfid)
                require(bfid in expected_chime_ids, f"Unexpected ROFS file changed: {bfid:#06x} ({bname})")
                require(len(bdata) >= 4 and bdata[0] == 0xFF and (bdata[1] & 0xE0) == 0xE0, f"Bad MPEG sync in {bname}")
                p = Path(td) / bname
                p.write_bytes(bdata)
                subprocess.run(["ffmpeg", "-v", "error", "-i", str(p), "-f", "null", "-"], check=True)
                probe = subprocess.run(
                    [
                        "ffprobe", "-v", "error",
                        "-show_entries", "stream=codec_name,sample_rate,channels,bit_rate",
                        "-of", "compact=p=0:nk=1", str(p),
                    ],
                    capture_output=True,
                    text=True,
                    check=True,
                ).stdout.strip()
                parts = probe.split("|")
                require(
                    len(parts) >= 4 and parts[0] == "mp3" and int(parts[1]) == expected_sample_rate and int(parts[2]) == 1,
                    f"Unexpected audio format for {bname}: {probe}",
                )

    require(changed_ids == expected_chime_ids, f"Changed ROFS IDs mismatch: {changed_ids} != {expected_chime_ids}")
    free_bytes = len(b_blk) - max_end
    return bcnt, len(changed_ids), free_bytes


def verify_mover1_diff(
    stock_m1: bytes,
    built_m1: bytes,
    old_name: bytes | None,
    new_name: bytes | None,
    expected_rodata_hits: int,
) -> int:
    require(len(stock_m1) == len(built_m1), "mover[1] size mismatch")
    diffs = [i for i, (a, b) in enumerate(zip(stock_m1, built_m1)) if a != b]
    if expected_rodata_hits == 0:
        require(len(diffs) == 0, f"Expected 0 bytes changed in mover[1], got {len(diffs)}")
        return 0
    require(old_name is not None and new_name is not None, "Missing rodata names")
    lo, hi = min(diffs), max(diffs) + 1
    slot_len = max(len(old_name), len(new_name)) + 1
    require(hi - lo <= slot_len, f"mover[1] diffs span {hi - lo} B (> {slot_len} B slot): {lo:#x}..{hi:#x}")
    pos = stock_m1.find(old_name + b"\x00")
    require(pos != -1 and lo >= pos and hi <= pos + slot_len, f"mover[1] diff outside rodata slot {pos:#x}")
    require(built_m1[pos : pos + slot_len] == new_name.ljust(slot_len, b"\x00"), "Bad rodata string replacement")
    return len(diffs)


def verify_package(
    label: str,
    stock_path: Path,
    built_path: Path,
    expected_version: bytes,
    kind: str,
    old_name: bytes | None = None,
    new_name: bytes | None = None,
    expected_rodata_hits: int = 0,
) -> None:
    stock_bytes = stock_path.read_bytes()
    built_bytes = built_path.read_bytes()
    require(all(b == 0xFF for b in built_bytes[32:0x100]), f"{label}: non-FF in header[0x20..0x100]")

    s_pkg = parse_unencrypted_fota(stock_bytes)
    b_pkg = parse_unencrypted_fota(built_bytes)
    require(s_pkg.movers == b_pkg.movers, f"{label}: mover table changed!")

    v13_off, v13_len = b_pkg.tlv_offsets[0x0013]
    v13_raw = built_bytes[v13_off : v13_off + v13_len]
    require(v13_raw == (expected_version + b"\x00").ljust(v13_len, b"\xff"), f"{label}: TLV 0x0013 mismatch")

    def slice_mover(pkg, idx):
        so, ln, _da = pkg.movers[idx]
        return pkg.raw[so - 0x1000 : so - 0x1000 + ln]

    if kind == "4mover_ab1562":
        require(slice_mover(s_pkg, 0) == slice_mover(b_pkg, 0), f"{label}: mover[0] modified!")
        m1_diff = verify_mover1_diff(slice_mover(s_pkg, 1), slice_mover(b_pkg, 1), old_name, new_name, expected_rodata_hits)
        nv_cnt, nv_chg = verify_nvkey_diff(slice_mover(s_pkg, 2), slice_mover(b_pkg, 2), new_name)
        zh, en, spare = verify_prompt_tables(slice_mover(b_pkg, 2), slice_mover(b_pkg, 3))
        print(f"  {label}: {zh} Chinese and {en} English prompt IDs, {spare:,} B after declared block")
        ro_cnt, ro_chg, ro_free = verify_rofs_diff(slice_mover(s_pkg, 3), slice_mover(b_pkg, 3), set(CHIME_MAP_48K), 48000)
        print(
            f"PASS [{label:12s}] {built_path.name:46s} ({len(built_bytes):,} B, sha={sha256_hex(built_bytes)[:12]}): "
            f"m0=0B, m1={m1_diff}B, nv={nv_chg}/{nv_cnt} OK, rofs={ro_chg}/{ro_cnt} 48kHz OK ({ro_free:,} B free)"
        )
    elif kind == "ab1561_fs":
        ro_cnt, ro_chg, ro_free = verify_rofs_diff(slice_mover(s_pkg, 0), slice_mover(b_pkg, 0), set(CHIME_MAP_16K), 16000)
        print(
            f"PASS [{label:12s}] {built_path.name:46s} ({len(built_bytes):,} B, sha={sha256_hex(built_bytes)[:12]}): "
            f"rofs={ro_chg}/{ro_cnt} 16kHz/64kbps OK ({ro_free:,} B free)"
        )
    elif kind == "ab1561_fota":
        require(slice_mover(s_pkg, 0) == slice_mover(b_pkg, 0), f"{label}: mover[0] modified!")
        m1_diff = verify_mover1_diff(slice_mover(s_pkg, 1), slice_mover(b_pkg, 1), old_name, new_name, expected_rodata_hits)
        nv_cnt, nv_chg = verify_nvkey_diff(slice_mover(s_pkg, 2), slice_mover(b_pkg, 2), new_name)
        print(
            f"PASS [{label:12s}] {built_path.name:46s} ({len(built_bytes):,} B, sha={sha256_hex(built_bytes)[:12]}): "
            f"m0=0B, m1={m1_diff}B, nv={nv_chg}/{nv_cnt} OK"
        )
    else:
        raise ValueError(f"Unknown kind: {kind}")


def verify_stock_hash(stock_dir: Path, rel_path: str) -> Path:
    expected_sha, _url = STOCK_SOURCES[rel_path]
    p = stock_dir / rel_path
    require(p.exists(), f"Missing stock file {p}")
    require(sha256_hex(p.read_bytes()) == expected_sha, f"Stock SHA mismatch for {rel_path}")
    return p


def verify_all_max(stock_dir: Path, out_dir: Path) -> None:
    verify_package(
        "H25-L",
        verify_stock_hash(stock_dir, "H25_cc_ultra_max_AB1562AE_V310.6.25.13_left_FotaPackage.bin"),
        out_dir / "H25_V310.6.25.13_ultra_chimes_L_fota.bin",
        b"V310.6.25.13.ULTRA_L",
        "4mover_ab1562",
        b"cc ultra max",
        b"AirPods Max",
        expected_rodata_hits=1,
    )
    verify_package(
        "H25-R",
        verify_stock_hash(stock_dir, "H25_cc_ultra_max_AB1562AE_V310.6.25.13_right_FotaPackage.bin"),
        out_dir / "H25_V310.6.25.13_ultra_chimes_R_fota.bin",
        b"V310.6.25.13.ULTRA_R",
        "4mover_ab1562",
        b"cc ultra max",
        b"AirPods Max",
        expected_rodata_hits=1,
    )
    verify_package(
        "H230-FS",
        verify_stock_hash(stock_dir, "H230_cc_pro_max_AB1561M_V152.6.230.5_FileSystemPackage.bin"),
        out_dir / "H230_V152.6.230.5_ultra_chimes_fs.bin",
        b"V152.6.230.5.ULTRA_FS",
        "ab1561_fs",
    )
    verify_package(
        "H230-FOTA",
        verify_stock_hash(stock_dir, "H230_cc_pro_max_AB1561M_V152.6.230.5_FotaPackage.bin"),
        out_dir / "H230_V152.6.230.5_ultra_name_fota.bin",
        b"V152.6.230.5.ULTRA",
        "ab1561_fota",
        b"cc pro max",
        b"AirPods Max",
        expected_rodata_hits=1,
    )
    verify_package(
        "H20-FS",
        verify_stock_hash(stock_dir, "H20_cc_pro_max_AB1561M_V152.6.20.126_FileSystemPackage.bin"),
        out_dir / "H20_V152.6.20.126_ultra_chimes_fs.bin",
        b"V152.6.20.126.ULTRA_FS",
        "ab1561_fs",
    )
    verify_package(
        "H20.126-FOTA",
        verify_stock_hash(stock_dir, "H20_cc_pro_max_AB1561M_V152.6.20.126_FotaPackage.bin"),
        out_dir / "H20_V152.6.20.126_ultra_name_fota.bin",
        b"V152.6.20.126.ULTRA",
        "ab1561_fota",
        b"cc pro max",
        b"AirPods Max",
        expected_rodata_hits=0,
    )
    verify_package(
        "H20.125-FOTA",
        verify_stock_hash(stock_dir, "H20_cc_pro_max_AB1561M_V152.6.20.125_FotaPackage.bin"),
        out_dir / "H20_V152.6.20.125_ultra_name_fota.bin",
        b"V152.6.20.125.ULTRA",
        "ab1561_fota",
        b"cc pro max",
        b"AirPods Max",
        expected_rodata_hits=0,
    )


def verify_all_classic(stock_dir: Path, out_dir: Path) -> None:
    for label, rel_src, dst_name, old_n, new_n, vtag in CLASSIC_LR_SPECS:
        verify_package(
            label,
            verify_stock_hash(stock_dir, rel_src),
            out_dir / dst_name,
            vtag,
            "4mover_ab1562",
            old_n,
            new_n,
            expected_rodata_hits=0,
        )


def main() -> None:
    parser = argparse.ArgumentParser(description="Verify all 17 Airoha AB1561M/AB1562x/AB1563E Chime & Identity Pack firmwares")
    parser.add_argument("--stock-dir", type=Path, default=DEFAULT_STOCK_DIR)
    parser.add_argument("--out-dir", type=Path, default=DEFAULT_OUT_DIR)
    parser.add_argument("--max-only", action="store_true")
    parser.add_argument("--classic-only", action="store_true")
    args = parser.parse_args()

    if not args.classic_only:
        verify_all_max(args.stock_dir, args.out_dir)
    if not args.max_only:
        verify_all_classic(args.stock_dir, args.out_dir)
    print("\nALL VERIFICATION CHECKS PASSED (0 errors, 0 unintended diffs)!")


if __name__ == "__main__":
    main()
