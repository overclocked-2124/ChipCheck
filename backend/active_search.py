"""Active-learning campaign runner with guarded dispatch, minimization, and snapshots."""

from __future__ import annotations

import json
import logging
import threading
import time
from pathlib import Path
from typing import Any, Callable, Optional

import numpy as np

from backend.algorithm import _extract_stepped_params, code_to_volts
from backend.attribution import compute_pin_ranking, evaluate_subspace_gp_validation
from backend.minimizer import run_confirmation_and_reduction
from backend.planners import Observation, SurrogateSnapshot, build_active_planner, predict_with_snapshot
from chipcheck.campaign import CampaignResult
from chipcheck.contract.safety import validate_configuration
from chipcheck.executor import ExperimentExecutor
from chipcheck.models import (
    ExecutionResult,
    ExperimentConfig,
    ExperimentContract,
    OracleOutcome,
    OracleVerdict,
)
from chipcheck.oracle import evaluate

logger = logging.getLogger(__name__)


def _compute_budget_split(
    budget: int,
    run_minimization: bool,
    confirmation_replays: int,
) -> tuple[int, int, int, int]:
    """Return (explore_budget, confirm_budget, reduce_budget, verify_budget)."""
    if budget <= 0:
        return 0, 0, 0, 0
    if run_minimization:
        if budget < 10:
            return budget, 0, 0, 0
        if budget >= 250:
            confirm_b, reduce_b, verify_b = 5, 40, 5
            reserve = confirm_b + reduce_b + verify_b
            return max(1, budget - reserve), confirm_b, reduce_b, verify_b
        reserve = min(50, max(4, int(round(budget * 0.20))))
        confirm_b = min(3, max(1, reserve // 4))
        verify_b = 1 if reserve >= 4 else 0
        reduce_b = max(0, reserve - confirm_b - verify_b)
        return max(1, budget - reserve), confirm_b, reduce_b, verify_b

    if confirmation_replays > 0 and budget > 1:
        confirm_b = min(int(confirmation_replays), budget - 1)
        return budget - confirm_b, confirm_b, 0, 0
    return budget, 0, 0, 0


def run_active_ml_search(
    contract: ExperimentContract,
    executor: ExperimentExecutor,
    campaign_id: str,
    planner_type: str = "extra_trees",
    budget: int = 250,
    seed: int = 42,
    n_startup_trials: int = 32,
    n_estimators: int = 48,
    confirmation_replays: int = 0,
    run_minimization: bool = False,
    reduction_order: str = "ranked",
    source: str = "simulator",
    on_experiment: Optional[Callable[[dict[str, Any]], None]] = None,
    on_analysis_snapshot: Optional[Callable[[dict[str, Any], dict[str, Any]], None]] = None,
    stop_event: Optional[threading.Event] = None,
    persist_dir: Optional[Path] = None,
    pool_mode: str = "pilot",
) -> CampaignResult:
    """Run active Sobol/Local/ExtraTrees exploration, reduction, and snapshot publication."""
    param_specs = _extract_stepped_params(contract)
    pin_names = [pdef.name for pdef, _ in param_specs]
    allowed_levels = [list(range(code_max + 1)) for _, code_max in param_specs]

    effective_startup = min(max(1, int(n_startup_trials)), max(1, int(budget)))
    planner = build_active_planner(
        planner_type=planner_type,
        pin_names=pin_names,
        allowed_levels=allowed_levels,
        seed=seed,
        n_startup_trials=effective_startup,
        batch_size=16,
        n_estimators=n_estimators,
        pool_mode=pool_mode,
    )

    result = CampaignResult()
    result.campaign_id = campaign_id
    result.planner_type = planner_type
    result.benchmark = contract.contract_id
    result.seed = seed
    result.budget = budget
    result.status = "completed"

    early_reduction_eligible = planner_type == "subspace_gp" and run_minimization and budget >= 16
    early_reduction_done = False

    if early_reduction_eligible:
        explore_budget, confirm_budget, reduce_budget, verify_budget = budget, 0, 0, 0
    else:
        explore_budget, confirm_budget, reduce_budget, verify_budget = _compute_budget_split(
            budget=budget,
            run_minimization=run_minimization,
            confirmation_replays=confirmation_replays,
        )

    records_file = None
    if persist_dir is not None:
        persist_dir.mkdir(parents=True, exist_ok=True)
        manifest = {
            "campaign_id": campaign_id,
            "contract_id": contract.contract_id,
            "planner": planner_type,
            "source": source,
            "budget": budget,
            "seed": seed,
            "n_startup_trials": effective_startup,
            "n_estimators": n_estimators,
            "run_minimization": bool(run_minimization),
            "ordered_pins": pin_names,
            "effective_levels": [len(lvls) for lvls in allowed_levels],
        }
        (persist_dir / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
        records_file = (persist_dir / "records.jsonl").open("a", encoding="utf-8")

    next_id = 1
    trial_counter = 0
    anchor_codes: Optional[tuple[int, ...]] = None
    anchor_id: Optional[int] = None
    snapshot_revision = 0
    latest_ranking: Optional[list[dict[str, Any]]] = None
    latest_metrics: dict[str, Any] = {
        "validation_n": 0,
        "average_precision": None,
        "brier": None,
        "calibrated": False,
        "fit_ms": None,
        "ask_ms": None,
    }
    latest_reduction: Optional[dict[str, Any]] = None
    last_processed_exp_id = 0
    valid_records_by_id: dict[int, tuple[tuple[int, ...], bool]] = {}

    def is_stopped() -> bool:
        return stop_event is not None and stop_event.is_set()

    def codes_to_params(codes: tuple[int, ...] | list[int]) -> dict[str, float]:
        return {
            pdef.name: code_to_volts(int(code), float(pdef.low), float(pdef.step))
            for (pdef, _), code in zip(param_specs, codes)
        }

    def safety_ok(codes: tuple[int, ...]) -> bool:
        cfg = ExperimentConfig(
            experiment_id=0,
            command="RUN_PIN_TEST",
            parameters=codes_to_params(codes),
        )
        return len(validate_configuration(cfg, contract)) == 0

    def dispatch(
        phase: str,
        codes: tuple[int, ...],
        repeat_of: Optional[int] = None,
    ) -> Optional[dict[str, Any]]:
        nonlocal next_id, trial_counter, anchor_codes, anchor_id, last_processed_exp_id
        if is_stopped():
            result.status = "stopped"
            return None
        if result.experiments_executed >= budget:
            return None

        codes_tuple = tuple(int(c) for c in codes)
        config = ExperimentConfig(
            experiment_id=next_id,
            command="RUN_PIN_TEST",
            parameters=codes_to_params(codes_tuple),
        )
        reasons = validate_configuration(config, contract)
        if reasons:
            result.rejected_proposals += 1
            next_id += 1
            return None

        snap = planner.snapshot_model()
        predicted_before: Optional[float] = None
        if snap.has_both_classes:
            pred_scores, _ = predict_with_snapshot(
                snap,
                np.asarray([codes_tuple], dtype=np.float32),
            )
            predicted_before = round(float(pred_scores[0]), 6)

        if hasattr(executor, "set_phase"):
            executor.set_phase(phase)
        t0 = time.perf_counter()
        exec_result: ExecutionResult = executor.execute(config)
        elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 3)
        verdict: OracleVerdict = evaluate(exec_result, contract, config=config)

        result.experiments_executed += 1
        current_trial = trial_counter
        exp_id = config.experiment_id
        trial_counter += 1
        next_id += 1
        last_processed_exp_id = exp_id

        observed_output: Optional[int] = None
        raw_out = exec_result.results.get("output_working")
        if isinstance(raw_out, (int, float)):
            observed_output = int(raw_out)

        if verdict.outcome == OracleOutcome.DUT_FAILURE:
            result.valid_observations += 1
            if result.first_failure_trial is None:
                result.first_failure_trial = current_trial
                result.experiments_to_first_failure = result.experiments_executed
            if anchor_codes is None:
                anchor_codes = codes_tuple
                anchor_id = exp_id
            if phase == "explore":
                result.discovery_failures.append({
                    "trial_index": current_trial,
                    "experiment_id": exp_id,
                    "robustness": verdict.robustness,
                    "params": config.parameters,
                })
            obs = Observation(
                codes=codes_tuple,
                failed=True,
                trial_index=current_trial,
                experiment_id=exp_id,
                phase=phase,
            )
            planner.tell(obs)
            valid_records_by_id[exp_id] = (codes_tuple, True)
        elif verdict.outcome == OracleOutcome.PASS:
            result.valid_observations += 1
            obs = Observation(
                codes=codes_tuple,
                failed=False,
                trial_index=current_trial,
                experiment_id=exp_id,
                phase=phase,
            )
            planner.tell(obs)
            valid_records_by_id[exp_id] = (codes_tuple, False)
        elif verdict.outcome == OracleOutcome.INVALID_EXPERIMENT:
            result.invalid_attempts += 1
        elif verdict.outcome == OracleOutcome.INCONCLUSIVE:
            result.inconclusive_attempts += 1

        if verdict.robustness is not None:
            if result.best_robustness is None or verdict.robustness < result.best_robustness:
                result.best_robustness = verdict.robustness

        normalized_record = {
            "experiment_id": exp_id,
            "trial_index": current_trial,
            "phase": phase,
            "source": source,
            "codes": list(codes_tuple),
            "outcome": verdict.outcome.value,
            "observed_output": observed_output,
            "predicted_before": predicted_before,
            "model_revision": snap.model_revision,
            "elapsed_ms": elapsed_ms,
            "repeat_of": repeat_of,
        }
        if records_file is not None:
            records_file.write(json.dumps(normalized_record) + "\n")
            records_file.flush()

        if on_experiment is not None:
            on_experiment({
                "campaign_id": campaign_id,
                "experiment_id": exp_id,
                "phase": phase,
                "trial_index": current_trial,
                "config": config,
                "exec_result": exec_result,
                "verdict": verdict,
                "localized_regions": list(result.localized_regions),
                "codes": list(codes_tuple),
                "predicted_before": predicted_before,
                "model_revision": snap.model_revision,
                "elapsed_ms": elapsed_ms,
                "repeat_of": repeat_of,
            })

        return {
            "experiment_id": exp_id,
            "trial_index": current_trial,
            "outcome": verdict.outcome,
            "codes": codes_tuple,
        }

    def publish_snapshot(final: bool = False) -> None:
        nonlocal snapshot_revision, latest_ranking, latest_metrics
        if on_analysis_snapshot is None:
            return

        if planner.has_both_classes():
            planner.fit_surrogate(force=final)
            X_all = np.asarray([o.codes for o in planner.observations], dtype=np.float32)
            y_all = np.asarray([1 if o.failed else 0 for o in planner.observations], dtype=np.int64)
            ranking, val_metrics = compute_pin_ranking(
                X_all,
                y_all,
                pin_names=pin_names,
                seed=seed,
                n_estimators=n_estimators,
            )
            latest_ranking = ranking
            gp_model = getattr(planner, "_gp_model", None)
            active_sub = getattr(planner, "_active_subspace", ())
            if gp_model is not None and active_sub:
                gp_val = evaluate_subspace_gp_validation(
                    X_all,
                    y_all,
                    subspace_indices=active_sub,
                    pin_low=planner._pin_low,  # type: ignore[attr-defined]
                    pin_span=planner._pin_span,  # type: ignore[attr-defined]
                    seed=seed,
                )
                if gp_val is not None:
                    val_metrics = gp_val
        else:
            val_metrics = {
                "validation_n": 0,
                "average_precision": None,
                "brier": None,
                "calibrated": False,
            }
            latest_ranking = None

        fit_ms = round(float(np.mean(planner.fit_ms_samples)), 3) if planner.fit_ms_samples else None
        ask_ms = round(float(np.mean(planner.ask_ms_samples)), 3) if planner.ask_ms_samples else None
        latest_metrics = {
            **val_metrics,
            "fit_ms": fit_ms,
            "ask_ms": ask_ms,
        }

        if is_stopped():
            state = "stopped"
        elif not final:
            state = "ready" if planner.has_both_classes() else "collecting"
        else:
            if not planner.has_both_classes():
                state = "one_class"
            elif run_minimization and (
                latest_reduction is None or latest_reduction.get("status") in ("partial", "unavailable")
            ):
                state = "partial"
            else:
                state = "ready"

        snapshot_revision += 1
        snap = planner.snapshot_model()
        public_snapshot = {
            "campaign_id": campaign_id,
            "revision": snapshot_revision,
            "through_experiment_id": last_processed_exp_id,
            "source": source,
            "state": state,
            "calls_used": result.experiments_executed,
            "budget": budget,
            "ordered_pins": list(pin_names),
            "effective_levels": [len(lvls) for lvls in allowed_levels],
            "ranking": latest_ranking,
            "reduction": latest_reduction,
            "metrics": latest_metrics,
        }
        model_bundle = {
            "revision": snapshot_revision,
            "surrogate": snap,
            "pin_names": list(pin_names),
            "allowed_levels": [lvls.tolist() for lvls in planner.allowed_levels],
            "valid_records_by_id": dict(valid_records_by_id),
        }
        on_analysis_snapshot(public_snapshot, model_bundle)

    def _run_minimization_pass(max_red_calls: Optional[int], eff_confirm_cap: int) -> None:
        nonlocal latest_reduction
        if anchor_codes is None or anchor_id is None or is_stopped() or result.experiments_executed >= budget:
            return
        remaining_for_checks = budget - result.experiments_executed
        eff_confirm = max(1, confirmation_replays if confirmation_replays > 0 else 3)
        eff_confirm = min(eff_confirm, eff_confirm_cap, remaining_for_checks)
        latest_reduction = run_confirmation_and_reduction(
            anchor_codes=anchor_codes,
            anchor_id=anchor_id,
            pin_names=pin_names,
            observations=planner.observations,
            dispatch=dispatch,
            confirmation_replays=eff_confirm,
            pin_ranking=latest_ranking,
            reduction_order=reduction_order,
            seed=seed,
            max_reduction_calls=max_red_calls,
        )
        result.confirmed_failures = int(latest_reduction.get("failures", 0))
        valid_replays = int(latest_reduction.get("valid_replays", 0))
        if valid_replays > 0:
            result.reproduction_rate = result.confirmed_failures / valid_replays
        for idx, rid in enumerate(latest_reduction.get("replay_ids", [])):
            result.confirmation_results.append({
                "replay_index": idx,
                "experiment_id": rid,
                "outcome": "DUT_FAILURE" if idx < result.confirmed_failures else "PASS",
            })
        result.boundary_experiments = len(latest_reduction.get("removals", []))

    try:
        # ------------------------------------------------------------------
        # Phase 1: Exploration & Active Mapping
        # ------------------------------------------------------------------
        batch_counter = 0
        retry_rejections = 0
        max_rejection_retries = max(64, budget * 4)

        while result.experiments_executed < budget and not is_stopped():
            # Stop exploration once explore_budget is reached IF we already have a failure anchor
            if result.experiments_executed >= explore_budget and anchor_codes is not None:
                break

            remaining = budget - result.experiments_executed
            cand = planner.ask(remaining=remaining, validator=safety_ok)
            if cand is None:
                break

            rec = dispatch("explore", cand, repeat_of=None)
            if rec is None:
                if is_stopped() or result.experiments_executed >= budget:
                    break
                retry_rejections += 1
                if retry_rejections >= max_rejection_retries:
                    break
                continue

            batch_counter += 1

            # Mid-run Delta Debugging for subspace_gp right after the first failure anchor
            if early_reduction_eligible and not early_reduction_done and anchor_codes is not None:
                early_reduction_done = True
                if planner.has_both_classes():
                    X_all = np.asarray([o.codes for o in planner.observations], dtype=np.float32)
                    y_all = np.asarray([1 if o.failed else 0 for o in planner.observations], dtype=np.int64)
                    latest_ranking, _ = compute_pin_ranking(
                        X_all,
                        y_all,
                        pin_names=pin_names,
                        seed=seed,
                        n_estimators=n_estimators,
                    )
                max_early_red = min(40, max(6, int(round(budget * 0.25))))
                _run_minimization_pass(max_red_calls=max_early_red, eff_confirm_cap=5)
                if (
                    latest_reduction is not None
                    and latest_reduction.get("retained_pins")
                    and hasattr(planner, "set_confirmed_subspace")
                ):
                    retained_pins_list = latest_reduction["retained_pins"]
                    if latest_reduction.get("status") == "one_minimal" or len(retained_pins_list) > getattr(planner, "max_subspace_dim", 6):
                        retained_idx = [pin_names.index(p) for p in retained_pins_list]
                        planner.set_confirmed_subspace(retained_idx)  # type: ignore[attr-defined]
                publish_snapshot(final=False)
                continue

            if batch_counter % 16 == 0:
                publish_snapshot(final=False)

            # If we crossed into the released reserve and just found a late failure, move to checks.
            if result.experiments_executed >= explore_budget and anchor_codes is not None:
                break

        # Fit surrogate & compute pin ranking prior to minimization when both classes exist
        if planner.has_both_classes():
            planner.fit_surrogate(force=True)
            X_all = np.asarray([o.codes for o in planner.observations], dtype=np.float32)
            y_all = np.asarray([1 if o.failed else 0 for o in planner.observations], dtype=np.int64)
            latest_ranking, _ = compute_pin_ranking(
                X_all,
                y_all,
                pin_names=pin_names,
                seed=seed,
                n_estimators=n_estimators,
            )

        # ------------------------------------------------------------------
        # Phase 2: Confirmation and/or Delta-Debugging Pin Reduction
        # ------------------------------------------------------------------
        if anchor_codes is not None and anchor_id is not None and not is_stopped() and not early_reduction_done:
            if run_minimization and result.experiments_executed < budget:
                _run_minimization_pass(
                    max_red_calls=max(0, reduce_budget) if reduce_budget > 0 else None,
                    eff_confirm_cap=confirm_budget if confirm_budget > 0 else 3,
                )
            elif confirmation_replays > 0 and result.experiments_executed < budget:
                reproduced = 0
                completed_replays = 0
                for replay_idx in range(confirmation_replays):
                    if is_stopped() or result.experiments_executed >= budget:
                        break
                    rec = dispatch("confirm", anchor_codes, repeat_of=anchor_id)
                    if rec is None:
                        break
                    completed_replays += 1
                    if rec["outcome"] == OracleOutcome.DUT_FAILURE:
                        reproduced += 1
                    result.confirmation_results.append({
                        "replay_index": replay_idx,
                        "experiment_id": rec["experiment_id"],
                        "outcome": rec["outcome"].value,
                    })
                if completed_replays > 0:
                    result.confirmed_failures = reproduced
                    result.reproduction_rate = reproduced / completed_replays

        if is_stopped():
            result.status = "stopped"

        publish_snapshot(final=True)
    finally:
        if records_file is not None:
            records_file.close()

    # Attach extra active-ML summary fields onto CampaignResult dynamically
    result.analysis_snapshot = {  # type: ignore[attr-defined]
        "revision": snapshot_revision,
        "ranking": latest_ranking,
        "reduction": latest_reduction,
        "metrics": latest_metrics,
    }
    result.planner_stats = {  # type: ignore[attr-defined]
        "fit_ms_samples": list(planner.fit_ms_samples),
        "ask_ms_samples": list(planner.ask_ms_samples),
        "observations": list(planner.observations),
        "snapshot": planner.snapshot_model(),
    }
    return result
