"""Checks on the fault-profile reference module and its golden file."""

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from raspberry_code.fault_profile import (  # noqa: E402
    PRESETS,
    FaultProfile,
    FaultProfileError,
    fnv1a32,
    xorshift32,
)

GOLDEN = ROOT / "tests" / "fixtures" / "fault_golden.json"
INPUTS = ["D2", "D3", "D4", "D5", "D6", "D7", "D8", "D9", "D11", "D12", "D13", "A2", "A3", "A4", "A5", "A6", "A7"]


class ReferenceTests(unittest.TestCase):
    def test_golden_file_is_current(self):
        with tempfile.TemporaryDirectory() as tmp:
            fresh = Path(tmp) / "fault_golden.json"
            subprocess.run([sys.executable, str(GOLDEN.with_name("make_fault_golden.py")), str(fresh)], check=True, capture_output=True)
            self.assertEqual(
                GOLDEN.read_text(), fresh.read_text(),
                "fault_golden.json drifted from fault_profile.py; run tests/fixtures/make_fault_golden.py and commit it",
            )

    def test_known_hash_and_prng_values(self):
        self.assertEqual(fnv1a32(b""), 0x811C9DC5)
        self.assertEqual(fnv1a32(b"a"), 0xE40C292C)  # published FNV-1a 32 test vector
        self.assertEqual(xorshift32(1), 270369)  # Marsaglia xorshift32 (13, 17, 5) first step from 1

    def test_presets_round_trip_and_validate(self):
        for name, p in PRESETS.items():
            with self.subTest(name):
                again = FaultProfile.from_dict(json.loads(json.dumps(p.to_dict())))
                self.assertEqual(again, p)
                again.validate(INPUTS)

    def test_validation_rejects(self):
        bad = [
            ({"mode": "sparse_box", "boxes": [[{"pin": "D10", "lo": 0, "hi": 9}]]}, "BAD_FLT_PIN"),
            ({"mode": "sparse_box", "boxes": [[{"pin": "D3", "lo": 9, "hi": 0}]]}, "BAD_FLT_RANGE"),
            ({"mode": "sparse_box", "boxes": []}, "BAD_FLT"),
            ({"mode": "sparse_box", "boxes": [[{"pin": "D3", "lo": 0, "hi": 9}, {"pin": "D3", "lo": 0, "hi": 9}]]}, "BAD_FLT_PIN"),
            ({"mode": "linear_droop", "linear": {"threshold": 1, "terms": [{"pin": "D3", "weight": 0}]}}, "BAD_FLT_RANGE"),
            ({"mode": "intermittent", "boxes": [[{"pin": "D3", "lo": 0, "hi": 9}]], "noise": {"edge_band": 1, "flip_pct": 5, "seed": 0}}, "BAD_FLT_RANGE"),
            ({"mode": "default", "noise": {"edge_band": 1, "flip_pct": 5, "seed": 1}}, "BAD_FLT"),
            ({"mode": "sparse_box", "boxes": [[{"pin": "D3", "lo": "0", "hi": 9}]]}, "BAD_FLT"),
            ({"mode": "chaos"}, "BAD_FLT"),
        ]
        for data, code in bad:
            with self.subTest(data=data):
                with self.assertRaises(FaultProfileError) as ctx:
                    FaultProfile.from_dict(data).validate(INPUTS)
                self.assertEqual(ctx.exception.code, code)


if __name__ == "__main__":
    unittest.main()
