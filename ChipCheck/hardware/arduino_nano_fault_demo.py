#!/usr/bin/env python3
"""TPE search for a fixed seeded fault across 4..20 Nano/PCA9685 inputs."""

from __future__ import annotations

import argparse
import time

import optuna
from optuna.samplers import TPESampler

MAX_PINS = 20
MIN_PINS = 4
VOLTAGE_MAX = 3.3
CODE_MAX = 255
FAULT_LOW_V = 0.3
FAULT_HIGH_V = 3.0


def volts_to_code(volts: float) -> int:
    return round(volts / VOLTAGE_MAX * CODE_MAX)


def make_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", default=None, help="Nano serial port, e.g. COM4 or /dev/ttyACM0")
    parser.add_argument("--simulate", action="store_true",
                        help="simulate Nano pass/fail responses without hardware")
    parser.add_argument("--pins", required=True, type=int, help="number of controlled PWM channels: 4..20")
    parser.add_argument("--trials", type=int, default=1000,
                        help="maximum TPE discovery tests before stopping")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--baud", type=int, default=115200)
    parser.add_argument("--no-localize", action="store_true",
                        help="stop after the first failing discovery test")
    return parser


class Nano:
    def __init__(self, port: str, baud: int):
        import serial

        self.serial = serial.Serial(port, baudrate=baud, timeout=1, write_timeout=2)
        time.sleep(2.0)  # USB serial open often resets the Nano.
        self.serial.reset_input_buffer()
        deadline = time.monotonic() + 8
        while time.monotonic() < deadline:
            self._send("H")
            if self._read_until("READY", deadline):
                return
        self.close()
        raise RuntimeError("Nano did not answer READY; check board, port, sketch, and baud rate")

    def _send(self, line: str) -> None:
        self.serial.write((line + "\n").encode("ascii"))
        self.serial.flush()

    def _read_until(self, wanted: str, deadline: float) -> bool:
        while time.monotonic() < deadline:
            line = self.serial.readline().decode("ascii", errors="replace").strip()
            if line == wanted:
                return True
            if line.startswith("ERR,"):
                raise RuntimeError(f"Nano rejected request: {line}")
        return False

    def configure(self, intervals: list[tuple[int, int]]) -> None:
        fields = ["C", str(len(intervals))]
        for low, high in intervals:
            fields.extend((str(low), str(high)))
        self._send(",".join(fields))
        if not self._read_until(f"CFG,{len(intervals)}", time.monotonic() + 5):
            raise TimeoutError("Nano did not confirm fault configuration")

    def execute(self, test_id: int, codes: list[int]) -> bool:
        self._send(",".join(["T", str(test_id), str(len(codes)), *map(str, codes)]))
        deadline = time.monotonic() + 5
        while time.monotonic() < deadline:
            line = self.serial.readline().decode("ascii", errors="replace").strip()
            if not line:
                continue
            fields = line.split(",")
            if len(fields) == 3 and fields[0] == "R":
                if fields[1] != str(test_id) or fields[2] not in ("P", "F"):
                    continue
                return fields[2] == "F"
            if line.startswith("ERR,"):
                raise RuntimeError(f"Nano rejected test {test_id}: {line}")
        raise TimeoutError(f"No valid result from Nano for test {test_id}")

    def close(self) -> None:
        if getattr(self, "serial", None) is not None and self.serial.is_open:
            self.serial.close()


class SimulatedNano:
    """Instant stand-in that applies the same inclusive box rule as the sketch."""

    def __init__(self, intervals: list[tuple[int, int]]):
        self.intervals = intervals

    def configure(self, intervals: list[tuple[int, int]]) -> None:
        if intervals != self.intervals:
            raise ValueError("simulator configuration differs from the requested intervals")

    def execute(self, test_id: int, codes: list[int]) -> bool:
        if len(codes) != len(self.intervals):
            raise ValueError(f"test {test_id}: expected {len(self.intervals)} codes, got {len(codes)}")
        return all(low <= code <= high
                   for code, (low, high) in zip(codes, self.intervals))

    def close(self) -> None:
        pass


def show_codes(codes: list[int]) -> str:
    return " ".join(f"pin{i + 1}={code * VOLTAGE_MAX / CODE_MAX:.4f}V" for i, code in enumerate(codes))


def run_probe(nano: Nano, codes: list[int], phase: str, test_id: int) -> bool:
    failed = nano.execute(test_id, codes)
    result = "FAIL (buzzer silent; status LED on)" if failed else "PASS (double beep)"
    print(f"[{phase} {test_id:04d}] {show_codes(codes)} -> {result}", flush=True)
    return failed


def localize_box(nano: Nano, anchor: list[int], next_id: int) -> tuple[list[tuple[int, int]], int]:
    """Binary-search each interval edge while holding other inputs at a failing anchor."""
    localized: list[tuple[int, int]] = []
    for index, anchor_code in enumerate(anchor):
        edge_codes: list[int] = []
        for endpoint in (0, CODE_MAX):
            fail_code, pass_code = anchor_code, endpoint
            probe = anchor.copy()
            probe[index] = endpoint
            if run_probe(nano, probe, "BOUNDARY", next_id):
                edge_codes.append(endpoint)
            else:
                while abs(fail_code - pass_code) > 1:
                    mid = (fail_code + pass_code) // 2
                    probe = anchor.copy()
                    probe[index] = mid
                    if run_probe(nano, probe, "BOUNDARY", next_id):
                        fail_code = mid
                    else:
                        pass_code = mid
                    next_id += 1
                edge_codes.append(fail_code)
            next_id += 1
        localized.append((min(edge_codes), max(edge_codes)))
    return localized, next_id


def main() -> int:
    parser = make_parser()
    args = parser.parse_args()
    if not MIN_PINS <= args.pins <= MAX_PINS:
        parser.error("--pins must be between 4 and 20")
    if args.trials < 1:
        parser.error("--trials must be at least 1")
    if not args.simulate and not args.port:
        parser.error("--port is required unless --simulate is selected")
    low_code = volts_to_code(FAULT_LOW_V)
    high_code = volts_to_code(FAULT_HIGH_V)
    fault_intervals = [(low_code, high_code)] * args.pins

    print(f"Configured {args.pins} inputs; each pin uses 0..3.3 V at 8-bit PWM resolution.")
    print(f"Built-in fault interval for every pin: {FAULT_LOW_V:.1f}..{FAULT_HIGH_V:.1f} V-equivalent.")
    print("FAIL occurs only when every pin is inside its interval at the same time.")
    print("This is a seeded software fault; PWM levels are not measured analog voltages.")
    if args.simulate:
        print("SIMULATION MODE: no Arduino or serial port is used.")
    optuna.logging.set_verbosity(optuna.logging.WARNING)

    nano = SimulatedNano(fault_intervals) if args.simulate else Nano(args.port, args.baud)
    try:
        nano.configure(fault_intervals)
        study = optuna.create_study(
            direction="minimize",
            sampler=TPESampler(seed=args.seed, n_startup_trials=min(20, args.trials)),
        )
        anchor: list[int] | None = None
        next_id = 1
        for _ in range(args.trials):
            trial = study.ask()
            codes = [trial.suggest_int(f"pin{i + 1}", 0, CODE_MAX) for i in range(args.pins)]
            failed = run_probe(nano, codes, "TEST", next_id)
            study.tell(trial, -1.0 if failed else 0.0)
            next_id += 1
            if failed:
                anchor = codes
                break

        if anchor is None:
            print(f"No configured fault found in {args.trials} discovery tests.")
            return 1
        discovery_tests = next_id - 1
        print(f"First failure found after {discovery_tests} discovery tests.")
        if args.no_localize:
            print(f"Total tests: {discovery_tests} (localization skipped).")
            return 0

        localized, next_id = localize_box(nano, anchor, next_id)
        print("\nLocalized configured fault box (3.3 V-equivalent, all ranges apply simultaneously):")
        for i, (low, high) in enumerate(localized, 1):
            low_v, high_v = low * VOLTAGE_MAX / CODE_MAX, high * VOLTAGE_MAX / CODE_MAX
            print(f"  pin{i}: {low_v:.4f}..{high_v:.4f} V (codes {low}..{high})")
        print(f"Total tests including boundary probes: {next_id - 1}")
        return 0
    finally:
        nano.close()


if __name__ == "__main__":
    raise SystemExit(main())
