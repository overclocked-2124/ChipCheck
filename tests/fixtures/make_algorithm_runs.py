"""Record real Sutej-2 runs for the website's algorithm view.

Runs `backend.algorithm.run_sutej2_search` (the exact backend search: Optuna TPE or Random discovery, then
binary-search box localization) against the in-process Nano mock with a fault profile, and writes every trial
plus the localized region as 8-bit codes. The web trace model is tested against these files, so the view
replays what the algorithm really did, not an imitation.

    .venv/bin/python tests/fixtures/make_algorithm_runs.py [out.json]
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from backend.algorithm import run_sutej2_search  # noqa: E402
from backend.campaign_manager import _LocalMockNanoExecutor, build_18pin_contract  # noqa: E402
from chipcheck.contract import load_contract  # noqa: E402
from raspberry_code.fault_profile import PRESETS  # noqa: E402

OUTPUT_PIN = "D10"
DEFAULT_OUT = ROOT / "web" / "lib" / "algorithm-runs.json"

# (id, title, preset, planner, seed)
RUNS = [
    ("s1-tpe", "Sparse 3-pin fault, TPE", "S1", "tpe", 42),
    ("s1-random", "Sparse 3-pin fault, random search", "S1", "random", 42),
    ("s0-tpe", "General default window, TPE", "S0", "tpe", 42),
    ("s3-tpe", "Two separate fault boxes, TPE", "S3", "tpe", 7),
    ("s4-tpe", "Intermittent edge, TPE", "S4", "tpe", 42),
]


def record(run_id: str, title: str, preset: str, planner: str, seed: int) -> dict:
    contract = build_18pin_contract(load_contract(ROOT / "contracts" / "nano_18pin.yaml"), OUTPUT_PIN)
    profile = PRESETS[preset]
    executor = _LocalMockNanoExecutor(
        contract, output_pin=OUTPUT_PIN, fault_profile=None if profile.mode == "default" else profile
    )
    pins = [p.name for p in contract.parameters]
    steps = {p.name: (float(p.low), float(p.step)) for p in contract.parameters}
    trials: list[dict] = []

    def on_experiment(item: dict) -> None:
        params = item["config"].parameters
        codes = [int(round((params[n] - steps[n][0]) / steps[n][1])) for n in pins]
        trials.append({
            "phase": item["phase"],
            "codes": codes,
            "fail": item["verdict"].outcome.value == "DUT_FAILURE",
        })

    result = run_sutej2_search(
        contract, executor, campaign_id=run_id, planner_type=planner, budget=1000, seed=seed,
        on_experiment=on_experiment,
    )
    regions = [
        {name: [int(round((lo - steps[name][0]) / steps[name][1])), int(round((hi - steps[name][0]) / steps[name][1]))]
         for name, (lo, hi) in region.items()}
        for region in result.localized_regions
    ]
    return {
        "id": run_id,
        "title": title,
        "planner": planner,
        "seed": seed,
        "output_pin": OUTPUT_PIN,
        "pins": pins,
        "profile": profile.to_dict(),
        "first_failure_trial": result.first_failure_trial,
        "trials": trials,
        "regions": regions,
    }


def main() -> None:
    out = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_OUT
    runs = [record(*spec) for spec in RUNS]
    out.write_text(json.dumps({"version": 1, "runs": runs}, separators=(",", ":")) + "\n")
    for r in runs:
        print(f"{r['id']}: {len(r['trials'])} trials, first failure at {r['first_failure_trial']}, regions {len(r['regions'])}")


if __name__ == "__main__":
    main()
