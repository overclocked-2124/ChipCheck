#!/usr/bin/env python3
"""Benchmark the Nano TPE simulator at 4..20 dimensions over repeatable seeds."""

from __future__ import annotations

import argparse
import contextlib
import csv
import io
import statistics
import sys
from pathlib import Path

import optuna
from optuna.samplers import TPESampler

PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from hardware.arduino_nano_fault_demo import (  # noqa: E402
    CODE_MAX,
    FAULT_HIGH_V,
    FAULT_LOW_V,
    MAX_PINS,
    MIN_PINS,
    SimulatedNano,
    localize_box,
    run_probe,
    volts_to_code,
)


def run_case(pin_count: int, seed: int, budget: int) -> dict[str, int | bool]:
    low, high = volts_to_code(FAULT_LOW_V), volts_to_code(FAULT_HIGH_V)
    intervals = [(low, high)] * pin_count
    simulator = SimulatedNano(intervals)
    simulator.configure(intervals)
    study = optuna.create_study(
        direction="minimize",
        sampler=TPESampler(seed=seed, n_startup_trials=min(20, budget)),
    )
    anchor: list[int] | None = None
    next_id = 1
    with contextlib.redirect_stdout(io.StringIO()):
        for _ in range(budget):
            trial = study.ask()
            codes = [trial.suggest_int(f"pin{i + 1}", 0, CODE_MAX)
                     for i in range(pin_count)]
            failed = run_probe(simulator, codes, "TEST", next_id)
            study.tell(trial, -1.0 if failed else 0.0)
            next_id += 1
            if failed:
                anchor = codes
                break

        if anchor is None:
            return {
                "pin_count": pin_count,
                "seed": seed,
                "discovery_tests": budget,
                "localization_tests": 0,
                "total_tests": budget,
                "found": False,
            }

        discovery_tests = next_id - 1
        _, next_id = localize_box(simulator, anchor, next_id)
    total_tests = next_id - 1
    return {
        "pin_count": pin_count,
        "seed": seed,
        "discovery_tests": discovery_tests,
        "localization_tests": total_tests - discovery_tests,
        "total_tests": total_tests,
        "found": True,
    }


def mean(values: list[int]) -> float:
    return statistics.mean(values) if values else float("nan")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repeats", type=int, default=5)
    parser.add_argument("--first-seed", type=int, default=42)
    parser.add_argument("--budget", type=int, default=1000,
                        help="maximum TPE discovery tests per campaign")
    args = parser.parse_args()
    if args.repeats < 1 or args.budget < 1:
        parser.error("--repeats and --budget must be positive")

    optuna.logging.set_verbosity(optuna.logging.WARNING)
    rows = [run_case(n, seed, args.budget)
            for n in range(MIN_PINS, MAX_PINS + 1)
            for seed in range(args.first_seed, args.first_seed + args.repeats)]

    hardware_dir = Path(__file__).resolve().parent
    csv_path = hardware_dir / "nano_simulation_benchmark.csv"
    report_path = hardware_dir / "nano_simulation_benchmark_report.md"
    fields = ["pin_count", "seed", "discovery_tests", "localization_tests", "total_tests", "found"]
    with csv_path.open("w", newline="", encoding="utf-8") as stream:
        writer = csv.DictWriter(stream, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)

    summary_lines = [
        "# Nano Algorithm Simulation Benchmark",
        "",
        f"- Campaigns: {len(rows)} ({args.repeats} per pin count, {MIN_PINS}–{MAX_PINS} inputs)",
        f"- TPE discovery budget per campaign: {args.budget}",
        f"- Seeds: {args.first_seed}–{args.first_seed + args.repeats - 1}",
        f"- Fixed injected interval: {FAULT_LOW_V:.1f}–{FAULT_HIGH_V:.1f} V-equivalent on every input",
        "- A failure occurs only if every input is within its interval simultaneously.",
        "- Simulator returns the firmware's seeded rule immediately; counts exclude physical delays and USB overhead.",
        "",
        "## Aggregate by input count",
        "",
        "| Inputs | Found | Discovery tests among found campaigns (mean, min–max) | Boundary probes among found campaigns (mean) | Total tests across all campaigns (mean, min–max) |",
        "|---:|---:|---:|---:|---:|",
    ]
    for pin_count in range(MIN_PINS, MAX_PINS + 1):
        group = [row for row in rows if row["pin_count"] == pin_count]
        discovery = [int(row["discovery_tests"]) for row in group if row["found"]]
        localization = [int(row["localization_tests"]) for row in group if row["found"]]
        total = [int(row["total_tests"]) for row in group]
        found_count = sum(bool(row["found"]) for row in group)
        discovery_range = f"{mean(discovery):.1f}, {min(discovery)}–{max(discovery)}" if discovery else "not found"
        total_range = f"{mean(total):.1f}, {min(total)}–{max(total)}"
        summary_lines.append(
            f"| {pin_count} | {found_count}/{args.repeats} | {discovery_range} | "
            f"{mean(localization):.1f} | {total_range} |"
        )
    summary_lines.extend([
        "",
        "## Individual campaigns",
        "",
        "| Inputs | Seed | Discovery tests | Boundary tests | Total tests | Found? |",
        "|---:|---:|---:|---:|---:|:---:|",
    ])
    for row in rows:
        summary_lines.append(
            f"| {row['pin_count']} | {row['seed']} | {row['discovery_tests']} | "
            f"{row['localization_tests']} | {row['total_tests']} | "
            f"{'yes' if row['found'] else 'no'} |"
        )
    summary_lines.extend([
        "",
        "The reported ranges are exactly recoverable here because this software fixture is deterministic and the localizer assumes one axis-aligned contiguous box. This is an algorithm simulation, not measured Nano hardware behavior.",
        "For campaigns that did not find a failure, discovery count equals the 1000-test budget, with zero boundary probes. Discovery and boundary means in the aggregate table are calculated over campaigns that found a failure; total tests include every campaign.",
        "",
    ])
    report_path.write_text("\n".join(summary_lines), encoding="utf-8")
    print(f"Completed {len(rows)} simulated campaigns.")
    print(f"Markdown report: {report_path}")
    print(f"CSV data: {csv_path}")
    print("\nInputs | Found | Mean discovery tests | Mean total tests")
    for pin_count in range(MIN_PINS, MAX_PINS + 1):
        group = [row for row in rows if row["pin_count"] == pin_count]
        found = [int(row["discovery_tests"]) for row in group if row["found"]]
        totals = [int(row["total_tests"]) for row in group]
        print(f"{pin_count:>6} | {sum(bool(r['found']) for r in group):>2}/{args.repeats} | "
              f"{mean(found):>20.1f} | {mean(totals):>16.1f}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
