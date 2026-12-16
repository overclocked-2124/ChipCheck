"""Host-side replay of the Nano sketch against the golden fault-profile fixture.

Compiles the real Nano18PinFaultController.ino (through an Arduino shim) with
g++, feeds it every golden session line by line, and requires each reply to
match byte for byte. No board needed.
"""

from __future__ import annotations

import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SKETCH_DIR = ROOT / "nano_code" / "Nano18PinFaultController"
HOST_DIR = ROOT / "tests" / "firmware_host"
GOLDEN = ROOT / "tests" / "fixtures" / "fault_golden.json"
CXX = shutil.which("g++")
FLAGS = ["-std=c++11", "-Wall", "-Wextra", "-Werror"]
END = "<<END>>\n"


@unittest.skipUnless(CXX, "g++ not installed")
class FirmwareHostTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls._tmp = tempfile.TemporaryDirectory()
        cls.exe = Path(cls._tmp.name) / "nano_host"
        cmd = [CXX, *FLAGS, "-O1", "-I", str(HOST_DIR), "-I", str(SKETCH_DIR),
               str(HOST_DIR / "host_main.cpp"), "-o", str(cls.exe)]
        res = subprocess.run(cmd, capture_output=True, text=True)
        if res.returncode != 0:
            raise AssertionError("sketch failed to compile on host:\n" + res.stderr)

    @classmethod
    def tearDownClass(cls) -> None:
        cls._tmp.cleanup()

    def run_lines(self, lines: list[str], *extra: str) -> list[str]:
        """Replies (one string per input line, newline stripped) from a fresh boot."""
        res = subprocess.run([str(self.exe), *extra], input="\n".join(lines) + "\n",
                             capture_output=True, text=True, timeout=60)
        self.assertEqual(res.returncode, 0, res.stderr)
        chunks = res.stdout.split(END)
        self.assertEqual(chunks.pop(), "")
        self.assertEqual(len(chunks), len(lines))
        return chunks

    def test_golden_sessions(self) -> None:
        sessions = json.loads(GOLDEN.read_text())["sessions"]
        checked = 0
        for name, steps in sessions.items():
            with self.subTest(session=name):
                replies = self.run_lines([s["send"] for s in steps])
                for step, got in zip(steps, replies):
                    self.assertEqual(got, step["expect"] + "\n", f"{name}: {step['send'][:80]}")
                    checked += 1
        self.assertGreater(checked, 500)
        print(f"\nfirmware host replay: {checked} lines in {len(sessions)} sessions")

    def test_header_compiles_strict(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            src = Path(tmp) / "only_header.cpp"
            src.write_text('#include "fault_rules.h"\nint main() { cc::Engine e; cc::engineInit(e, "MOCK", 0); return 0; }\n')
            res = subprocess.run([CXX, *FLAGS, "-I", str(SKETCH_DIR), str(src), "-o", str(Path(tmp) / "h")],
                                 capture_output=True, text=True)
            self.assertEqual(res.returncode, 0, res.stderr)
            # AVR code path (PROGMEM literals) must at least parse.
            res = subprocess.run([CXX, *FLAGS, "-fsyntax-only", "-D__AVR__", "-I", str(HOST_DIR / "avr_stub"),
                                  "-I", str(SKETCH_DIR), str(src)], capture_output=True, text=True)
            self.assertEqual(res.returncode, 0, res.stderr)

    def test_legacy_and_edge_lines(self) -> None:
        lines = ["H", "", "CFG,3,2,3,4,5", "T,1,17", "BOGUS", "T,1,16,0", "FLT,", "H,1", "T,,17"]
        got = self.run_lines([l for l in lines if l])  # sketch ignores empty lines entirely
        self.assertEqual(got, ["READY,NANO_18PIN_V2\n", "ERR,BAD_PIN\n", "ERR,FORMAT\n", "ERR,FORMAT\n",
                               "ERR,FORMAT\n", "ERR,BAD_FLT\n", "ERR,FORMAT\n", "ERR,FORMAT\n"])

    def test_too_long_applies_nothing(self) -> None:
        got = self.run_lines(["FLT,NONE", "X" * 300 + ",FLT,DEFAULT", "FLT,GET"])
        self.assertEqual(got[0], "FLT_OK,NONE\n")
        self.assertEqual(got[1], "ERR,TOO_LONG\n")
        self.assertTrue(got[2].startswith("FLT_STATE,NONE,"), got[2])

    def test_led_follows_verdict_and_crlf(self) -> None:
        codes = ",".join(["0"] * 17)
        got = self.run_lines([f"T,1,17,{codes},0\r", f"T,2,17,{','.join(['100'] * 17)},0"], "--led")
        self.assertIn("#LED,1\n", got[0])  # all outside 23..232 -> pass -> LED on
        self.assertIn("R,1,P,", got[0])
        self.assertIn("#LED,0\n", got[1])  # all inside -> fail -> LED off


if __name__ == "__main__":
    unittest.main()
