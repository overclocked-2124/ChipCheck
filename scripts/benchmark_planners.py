"""Paired planner benchmark and hardware profiling script (ML-06)."""

from __future__ import annotations

import os

os.environ.setdefault("OMP_NUM_THREADS", "1")
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
os.environ.setdefault("MKL_NUM_THREADS", "1")
os.environ.setdefault("NUMEXPR_NUM_THREADS", "1")

import argparse
from concurrent.futures import ProcessPoolExecutor
import csv
import json
import platform
import resource
import sys
import time
from collections import defaultdict
from pathlib import Path
from typing import Any

import numpy as np
import scipy
import sklearn

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from backend.active_search import run_active_ml_search
from backend.algorithm import run_sutej2_search, volts_to_code
from backend.planners import ACTIVE_PLANNERS, predict_with_snapshot
from chipcheck.contract import load_contract
from chipcheck.evaluation.pin17_benchmarks import (
    BENCHMARK_FAMILIES,
    BenchmarkExecutor,
    exact_pin_recovery,
    generate_benchmark_profiles,
    s3_islands_discovered,
    score_surrogate_on_eval_set,
)

ALL_PLANNERS = ("random", "tpe", "sobol", "local", "extra_trees", "subspace_gp")

_WORKER_CONTRACT: Any = None
_WORKER_INPUT_PINS: list[str] = []


def _init_worker(contract_path: str) -> None:
    global _WORKER_CONTRACT, _WORKER_INPUT_PINS
    _WORKER_CONTRACT = load_contract(contract_path)
    _WORKER_INPUT_PINS = [p.name for p in _WORKER_CONTRACT.parameters]


def _run_worker_job(job: tuple[str, int, int, Any, str, int, int]) -> dict[str, Any]:
    family, instance_idx, variant_seed, profile, planner, budget, search_seed = job
    return run_single(
        contract=_WORKER_CONTRACT,
        input_pins=_WORKER_INPUT_PINS,
        family=family,
        instance_idx=instance_idx,
        variant_seed=variant_seed,
        profile=profile,
        planner=planner,
        budget=budget,
        search_seed=search_seed,
    )


def bootstrap_ci(values: np.ndarray, n_resamples: int = 10000, seed: int = 42) -> tuple[float, float, float]:
    arr = np.asarray(values, dtype=np.float64)
    if len(arr) == 0:
        return 0.0, 0.0, 0.0
    mean = float(arr.mean())
    if len(arr) == 1:
        return mean, mean, mean
    rng = np.random.default_rng(seed)
    means = rng.choice(arr, size=(n_resamples, len(arr)), replace=True).mean(axis=1)
    lo, hi = np.quantile(means, [0.025, 0.975])
    return mean, float(lo), float(hi)


def run_single(
    contract: Any,
    input_pins: list[str],
    family: str,
    instance_idx: int,
    variant_seed: int,
    profile: Any,
    planner: str,
    budget: int,
    search_seed: int,
) -> dict[str, Any]:
    executor = BenchmarkExecutor(contract, profile)
    observed_codes: list[list[int]] = []
    observed_outcomes: list[str] = []

    def on_exp(ev: dict[str, Any]) -> None:
        if "codes" in ev:
            observed_codes.append(list(ev["codes"]))
        else:
            params = ev["config"].parameters
            observed_codes.append([volts_to_code(float(params[p])) for p in input_pins])
        observed_outcomes.append(ev["verdict"].outcome.value)

    t0 = time.perf_counter()
    if planner in ACTIVE_PLANNERS:
        res = run_active_ml_search(
            contract=contract,
            executor=executor,
            campaign_id=f"bench_{family}_{planner}_i{instance_idx}_b{budget}",
            planner_type=planner,
            budget=budget,
            seed=search_seed,
            n_startup_trials=min(32, budget),
            n_estimators=48,
            confirmation_replays=3,
            run_minimization=True,
            reduction_order="ranked",
            source="simulator",
            on_experiment=on_exp,
        )
        wall_ms = (time.perf_counter() - t0) * 1000.0
        snap_info = getattr(res, "analysis_snapshot", {}) or {}
        p_stats = getattr(res, "planner_stats", {}) or {}
        reduction = snap_info.get("reduction")
        surrogate = p_stats.get("snapshot")
        fit_samples = p_stats.get("fit_ms_samples") or []
        ask_samples = p_stats.get("ask_ms_samples") or []

        if surrogate is not None:
            eval_scores = score_surrogate_on_eval_set(
                lambda mat: predict_with_snapshot(surrogate, mat)[0],
                profile=profile,
                input_pins=input_pins,
                eval_seed=variant_seed + 55555,
                n_eval=4096,
            )
        else:
            eval_scores = {"average_precision": None, "brier": None}

        exact_rec = exact_pin_recovery(reduction, profile) if family == "S1" else False
        red_status = reduction.get("status") if reduction else None
        retained_cnt = len(reduction.get("retained_pins") or []) if reduction and reduction.get("retained_pins") else None
    else:
        res = run_sutej2_search(
            contract=contract,
            executor=executor,
            campaign_id=f"bench_{family}_{planner}_i{instance_idx}_b{budget}",
            planner_type=planner,
            budget=budget,
            seed=search_seed,
            localize_pin_ranges=True,
            confirmation_replays=0,
            on_experiment=on_exp,
            max_total_calls=budget,
        )
        wall_ms = (time.perf_counter() - t0) * 1000.0
        fit_samples = []
        ask_samples = []
        eval_scores = {"average_precision": None, "brier": None}
        exact_rec = False
        if family == "S1" and res.localized_regions:
            reg = res.localized_regions[0]
            # Legacy box localization narrows pins whose [low, high] is strictly inside [0, 3.3]
            narrowed = {
                pin
                for pin, (lo_v, hi_v) in reg.items()
                if volts_to_code(lo_v) > 0 or volts_to_code(hi_v) < 255
            }
            exact_rec = narrowed == profile.referenced_pins()
        red_status = "localized_box" if res.localized_regions else None
        retained_cnt = len(profile.referenced_pins()) if exact_rec else None

    discovered = res.first_failure_trial is not None
    calls_to_hit = int(res.experiments_to_first_failure) if res.experiments_to_first_failure is not None else int(budget)
    s3_islands = s3_islands_discovered(observed_codes, input_pins, profile) if family == "S3" else 0
    false_alarm = bool(family == "S5" and discovered)

    return {
        "family": family,
        "instance_index": instance_idx,
        "variant_seed": variant_seed,
        "search_seed": search_seed,
        "planner": planner,
        "budget": budget,
        "calls_used": res.experiments_executed,
        "discovered": int(discovered),
        "calls_to_first_hit_censored": calls_to_hit,
        "exact_pin_recovery": int(exact_rec),
        "reduction_status": red_status or "none",
        "retained_pin_count": retained_cnt if retained_cnt is not None else "",
        "s3_islands": s3_islands,
        "s3_both_islands": int(s3_islands == 2) if family == "S3" else 0,
        "false_alarm": int(false_alarm),
        "eval_ap": eval_scores["average_precision"] if eval_scores["average_precision"] is not None else "",
        "eval_brier": eval_scores["brier"] if eval_scores["brier"] is not None else "",
        "wall_ms": round(wall_ms, 3),
        "fit_ms_p50": round(float(np.percentile(fit_samples, 50)), 3) if fit_samples else "",
        "fit_ms_p95": round(float(np.percentile(fit_samples, 95)), 3) if fit_samples else "",
        "ask_ms_p50": round(float(np.percentile(ask_samples, 50)), 3) if ask_samples else "",
        "ask_ms_p95": round(float(np.percentile(ask_samples, 95)), 3) if ask_samples else "",
    }


def run_benchmark(
    profiles_per_family: int = 20,
    budgets: Sequence[int] = (100, 250),
    out_dir: Path = REPO_ROOT / "output" / "benchmarks",
    workers: int = 8,
) -> dict[str, Any]:
    out_dir.mkdir(parents=True, exist_ok=True)
    contract_path = REPO_ROOT / "contracts" / "nano_18pin.yaml"
    contract = load_contract(contract_path)
    input_pins = [p.name for p in contract.parameters]

    jobs: list[tuple[str, int, int, Any, str, int, int]] = []
    for family in BENCHMARK_FAMILIES:
        instances = generate_benchmark_profiles(
            family=family,
            count=profiles_per_family,
            seed=2026,
            input_pins=input_pins,
        )
        for budget in budgets:
            for inst in instances:
                search_seed = 42 + inst.instance_index
                for planner in ALL_PLANNERS:
                    jobs.append((
                        family,
                        inst.instance_index,
                        inst.variant_seed,
                        inst.profile,
                        planner,
                        int(budget),
                        search_seed,
                    ))

    # Submit slow TPE jobs first with chunksize=1 so all 8 workers finish evenly.
    jobs.sort(key=lambda j: (0 if j[4] == "tpe" else 1, -j[5], j[0], j[1]))

    if workers > 1:
        with ProcessPoolExecutor(
            max_workers=workers,
            initializer=_init_worker,
            initargs=(str(contract_path),),
        ) as pool:
            rows = list(pool.map(_run_worker_job, jobs, chunksize=1))
    else:
        rows = [
            run_single(
                contract=contract,
                input_pins=input_pins,
                family=f,
                instance_idx=i,
                variant_seed=vs,
                profile=prof,
                planner=pl,
                budget=b,
                search_seed=ss,
            )
            for (f, i, vs, prof, pl, b, ss) in jobs
        ]

    # Paired ranked vs random removal-order check on S1 at budget=250
    ranked_calls: list[int] = []
    random_calls: list[int] = []
    ranked_ok = 0
    random_ok = 0
    s1_instances = generate_benchmark_profiles("S1", count=profiles_per_family, seed=2026, input_pins=input_pins)
    for inst in s1_instances:
        for order_mode in ("ranked", "random"):
            ex = BenchmarkExecutor(contract, inst.profile)
            res = run_active_ml_search(
                contract=contract,
                executor=ex,
                campaign_id=f"order_{order_mode}_{inst.instance_index}",
                planner_type="extra_trees",
                budget=250,
                seed=42 + inst.instance_index,
                n_startup_trials=32,
                confirmation_replays=3,
                run_minimization=True,
                reduction_order=order_mode,
            )
            red = (getattr(res, "analysis_snapshot", {}) or {}).get("reduction")
            ok = exact_pin_recovery(red, inst.profile)
            n_rem = len(red.get("removals") or []) if red else 0
            if order_mode == "ranked":
                ranked_ok += int(ok)
                ranked_calls.append(res.experiments_executed)
            else:
                random_ok += int(ok)
                random_calls.append(res.experiments_executed)

    peak_rss_mb = round(
        max(
            resource.getrusage(resource.RUSAGE_SELF).ru_maxrss,
            resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss,
        )
        / 1024.0,
        2,
    )

    raw_csv_path = out_dir / "planner_comparison_raw.csv"
    fieldnames = list(rows[0].keys())
    with raw_csv_path.open("w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(rows)

    # Aggregate summaries & curves
    curves: list[dict[str, Any]] = []
    grouped: dict[tuple[str, int, str], list[dict[str, Any]]] = defaultdict(list)
    for r in rows:
        grouped[(r["family"], int(r["budget"]), r["planner"])].append(r)

    summary_lines = [
        "# ChipCheck Planner Benchmark Summary",
        "",
        f"- Profiles per family: {profiles_per_family}",
        f"- Budgets: {list(budgets)}",
        f"- Peak process RSS: {peak_rss_mb} MB",
        f"- Ranked vs random S1 exact recovery (budget=250): ranked={ranked_ok}/{profiles_per_family} (mean calls={np.mean(ranked_calls):.1f}), random={random_ok}/{profiles_per_family} (mean calls={np.mean(random_calls):.1f})",
        "",
        "| Family | Budget | Planner | Discovery % | Mean Calls to Hit | S1 Exact % | S3 Both % | Mean Eval AP | Mean Wall ms |",
        "|---|---:|---|---:|---:|---:|---:|---:|---:|",
    ]

    for family in BENCHMARK_FAMILIES:
        for budget in budgets:
            for planner in ALL_PLANNERS:
                sub = grouped[(family, int(budget), planner)]
                disc = np.array([r["discovered"] for r in sub], dtype=float)
                calls_hit = np.array([r["calls_to_first_hit_censored"] for r in sub], dtype=float)
                s1_rec = np.array([r["exact_pin_recovery"] for r in sub], dtype=float)
                s3_both = np.array([r["s3_both_islands"] for r in sub], dtype=float)
                aps = [float(r["eval_ap"]) for r in sub if r["eval_ap"] != ""]
                walls = [float(r["wall_ms"]) for r in sub]

                d_est, d_lo, d_hi = bootstrap_ci(disc)
                curves.append({
                    "source": "simulator",
                    "family": family,
                    "planner": planner,
                    "budget": int(budget),
                    "metric": "discovery_rate",
                    "n": len(sub),
                    "estimate": round(d_est, 4),
                    "lo": round(d_lo, 4),
                    "hi": round(d_hi, 4),
                })

                ap_str = f"{np.mean(aps):.3f}" if aps else "—"
                summary_lines.append(
                    f"| {family} | {budget} | {planner} | {100*d_est:.1f}% | {calls_hit.mean():.1f} | "
                    f"{100*s1_rec.mean():.1f}% | {100*s3_both.mean():.1f}% | {ap_str} | {np.mean(walls):.1f} |"
                )

    # Paired comparisons at budgets 100 & 250 (95% bootstrap CI)
    for b_cmp in [b for b in budgets if b in (100, 250)]:
        summary_lines.extend(["", f"## Paired Differences at Budget {b_cmp} (95% bootstrap CI)", ""])
        for family in ("S1", "S2", "S3", "S4"):
            et_by_i = {r["instance_index"]: r for r in grouped[(family, b_cmp, "extra_trees")]}
            sg_by_i = {r["instance_index"]: r for r in grouped[(family, b_cmp, "subspace_gp")]}
            loc_by_i = {r["instance_index"]: r for r in grouped[(family, b_cmp, "local")]}
            tpe_by_i = {r["instance_index"]: r for r in grouped[(family, b_cmp, "tpe")]}
            idxs = sorted(sg_by_i.keys())

            if family == "S1":
                sg_s1 = np.array([sg_by_i[i]["exact_pin_recovery"] for i in idxs], dtype=float)
                et_s1 = np.array([et_by_i[i]["exact_pin_recovery"] for i in idxs], dtype=float)
                loc_s1 = np.array([loc_by_i[i]["exact_pin_recovery"] for i in idxs], dtype=float)
                tpe_s1 = np.array([tpe_by_i[i]["exact_pin_recovery"] for i in idxs], dtype=float)
                ms1, ls1, hs1 = bootstrap_ci(sg_s1 - loc_s1)
                ms2, ls2, hs2 = bootstrap_ci(sg_s1 - tpe_s1)
                ms3, ls3, hs3 = bootstrap_ci(et_s1 - loc_s1)
                summary_lines.append(f"- **S1 Exact Pin Recovery (subspace_gp - local):** {ms1:+.3f} [{ls1:+.3f}, {hs1:+.3f}]")
                summary_lines.append(f"- **S1 Exact Pin Recovery (subspace_gp - legacy TPE):** {ms2:+.3f} [{ls2:+.3f}, {hs2:+.3f}]")
                summary_lines.append(f"- **S1 Exact Pin Recovery (extra_trees - local):** {ms3:+.3f} [{ls3:+.3f}, {hs3:+.3f}]")

            for label, a_map, b_map in (
                ("subspace_gp - extra_trees", sg_by_i, et_by_i),
                ("subspace_gp - local", sg_by_i, loc_by_i),
                ("extra_trees - local", et_by_i, loc_by_i),
            ):
                pairs = [
                    (float(a_map[i]["eval_ap"]), float(b_map[i]["eval_ap"]))
                    for i in idxs
                    if a_map[i]["eval_ap"] != "" and b_map[i]["eval_ap"] != ""
                ]
                if pairs:
                    diffs = np.array([a - b for a, b in pairs], dtype=float)
                    ma, la, ha = bootstrap_ci(diffs)
                    summary_lines.append(f"- **{family} Eval AP ({label}):** {ma:+.3f} [{la:+.3f}, {ha:+.3f}]")

    summary_md = "\n".join(summary_lines) + "\n"
    (out_dir / "summary.md").write_text(summary_md, encoding="utf-8")
    (out_dir / "convergence_curves.json").write_text(json.dumps(curves, indent=2), encoding="utf-8")

    manifest = {
        "python": platform.python_version(),
        "machine": platform.machine(),
        "numpy": np.__version__,
        "scipy": scipy.__version__,
        "scikit_learn": sklearn.__version__,
        "profiles_per_family": profiles_per_family,
        "budgets": [int(b) for b in budgets],
        "planners": list(ALL_PLANNERS),
        "peak_rss_mb": peak_rss_mb,
        "total_runs": len(rows),
    }
    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return {"manifest": manifest, "summary": summary_md}


def main() -> int:
    parser = argparse.ArgumentParser(description="Benchmark ChipCheck planners across S0..S5.")
    parser.add_argument("--profiles-per-family", type=int, default=20)
    parser.add_argument("--budgets", default="100,250")
    parser.add_argument("--out-dir", default=str(REPO_ROOT / "output" / "benchmarks"))
    args = parser.parse_args()
    budgets = [int(x.strip()) for x in args.budgets.split(",") if x.strip()]
    res = run_benchmark(
        profiles_per_family=args.profiles_per_family,
        budgets=budgets,
        out_dir=Path(args.out_dir),
    )
    print(res["summary"])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
