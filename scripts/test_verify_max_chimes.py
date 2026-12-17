"""Read-only checks for the S505 audio directory. Run with unittest discover -s scripts."""
import struct
import unittest

from build_max_chimes import DEFAULT_OUT_DIR, parse_unencrypted_fota
from verify_max_chimes import prompt_ids, verify_prompt_tables


class PromptTests(unittest.TestCase):
    def test_counted_slots(self):
        # The second English prompt (0x2001) is referenced even with empty slots.
        self.assertEqual(prompt_ids(bytes.fromhex("02 00 00 01 02 0020 0120")), {0x2000, 0x2001})
        for malformed in ("", "01", "01 00 01 00", "00 01"):
            with self.assertRaises(ValueError):
                prompt_ids(bytes.fromhex(malformed))

    def test_both_published_s505_images(self):
        for side in ("L", "R"):
            path = DEFAULT_OUT_DIR / f"S505_V310.6.505.190_ultra_chimes_{side}_fota.bin"
            pkg = parse_unencrypted_fota(path.read_bytes())

            def region(index):
                src, length, _ = pkg.movers[index]
                return pkg.raw[src - 0x1000:src - 0x1000 + length]

            nv, rofs = region(2), region(3)
            self.assertEqual(verify_prompt_tables(nv, rofs), (31, 40, 81920))
            broken = bytearray(rofs)
            count = struct.unpack_from("<I", broken, 0xA00C)[0]
            for i in range(count):
                pos = 0xA010 + i * 72
                if struct.unpack_from("<H", broken, pos)[0] == 0x2001:
                    struct.pack_into("<H", broken, pos, 0x7FFE)
                    break
            with self.assertRaisesRegex(ValueError, "Missing or empty language prompts"):
                verify_prompt_tables(nv, broken)
