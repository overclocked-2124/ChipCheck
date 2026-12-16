"""Sutej-2 variable-dimension TPE discovery + binary-search fault localization.

Implements the exact search algorithm from origin/Sutej-2
(hardware/arduino_nano_fault_demo.py):
  1. Direct Optuna TPE (or Random) integer grid sampling across 4..20 inputs
     with n_startup_trials=min(20, budget), minimizing objective -1.0 (fail)
     vs 0.0 (pass).
  2. Stop discovery immediately on the first failing anchor.
  3. Optional confirmation replays (0 by default to match Sutej-2).
  4. Axis-aligned binary-search box localization (`localize_box`) holding other
     inputs at the failing anchor to recover exact 8-bit boundary intervals.
"""

from __future__ import annotations

import logging
import threading
from typing import Any, Callable, Optional

import optuna
from optuna.samplers import RandomSampler, TPESampler

from chipcheck.campaign import CampaignResult
from chipcheck.contract.safety import validate_configuration
from chipcheck.executor import ExperimentExecutor
from chipcheck.models import (
    ExecutionResult,
    ExperimentConfig,
    ExperimentContract,
    OracleOutcome,
    OracleVerdict,
    ParamType,
    ParameterDef,
)
from chipcheck.oracle import evaluate

logger = logging.getLogger(__name__)

MIN_PINS = 4
MAX_PINS = 20
VOLTAGE_MAX = 3.3
CODE_MAX = 255


def volts_to_code(volts: float) -> int:
    """Convert a 0..3.3 V value to the nearest 8-bit PWM code (0..255)."""
    return round(volts / VOLTAGE_MAX * CODE_MAX)


def code_to_volts(
    code: int,
    low: float = 0.0,
    step: float = VOLTAGE_MAX / CODE_MAX,
) -> float:
    """Convert an integer grid code back to contract voltage units."""
    return low + code * step


def _extract_stepped_params(contract: ExperimentContract) -> list[tuple[ParameterDef, int]]:
    specs: list[tuple[ParameterDef, int]] = []
    for pdef in contract.parameters:
        if (
            pdef.param_type != ParamType.CONTINUOUS
            or pdef.low is None
            or pdef.high is None
            or pdef.step is None
            or pdef.step <= 0
        ):
            raise ValueError(
                f"Sutej-2 search requires stepped continuous parameters; invalid '{pdef.name}'"
            )
        code_max = int(round((pdef.high - pdef.low) / pdef.step))
        specs.append((pdef, code_max))
    if not specs:
        raise ValueError("Contract must define at least one parameter")
    return specs


def run_sutej2_search(
    contract: ExperimentContract,
    executor: ExperimentExecutor,
    campaign_id: str,
    planner_type: str = "tpe",
    budget: int = 1000,
    seed: int = 42,
    localize_pin_ranges: bool = True,
    confirmation_replays: int = 0,
    on_experiment: Optional[Callable[[dict[str, Any]], None]] = None,
    stop_event: Optional[threading.Event] = None,
    max_total_calls: Optional[int] = None,
) -> CampaignResult:
    """Run Sutej-2 TPE/Random discovery and binary-search box localization."""
    param_specs = _extract_stepped_params(contract)
    optuna.logging.set_verbosity(optuna.logging.WARNING)

    if planner_type == "tpe":
        sampler: optuna.samplers.BaseSampler = TPESampler(
            seed=seed,
            n_startup_trials=min(20, budget),
        )
    elif planner_type == "random":
        sampler = RandomSampler(seed=seed)
    else:
        raise ValueError(f"Unsupported planner_type: {planner_type!r}")

    study = optuna.create_study(direction="minimize", sampler=sampler)

    result = CampaignResult()
    result.campaign_id = campaign_id
    result.planner_type = planner_type
    result.benchmark = contract.contract_id
    result.seed = seed
    result.budget = budget
    result.status = "completed"

    next_id = 1
    trial_counter = 0
    anchor: Optional[list[int]] = None
    anchor_config: Optional[ExperimentConfig] = None

    def is_stopped() -> bool:
        return stop_event is not None and stop_event.is_set()

    def total_cap_reached() -> bool:
        return max_total_calls is not None and result.experiments_executed >= max_total_calls

    def codes_to_params(codes: list[int]) -> dict[str, float]:
        return {
            pdef.name: code_to_volts(code, float(pdef.low), float(pdef.step))
            for (pdef, _), code in zip(param_specs, codes)
        }

    def execute_and_record(phase: str, config: ExperimentConfig) -> tuple[ExecutionResult, OracleVerdict]:
        nonlocal next_id, trial_counter
        if hasattr(executor, "set_phase"):
            executor.set_phase(phase)
        exec_result = executor.execute(config)
        verdict = evaluate(exec_result, contract, config=config)
        result.experiments_executed += 1
        current_trial = trial_counter
        trial_counter += 1
        next_id += 1
        if on_experiment is not None:
            on_experiment({
                "campaign_id": campaign_id,
                "experiment_id": config.experiment_id,
                "phase": phase,
                "trial_index": current_trial,
                "config": config,
                "exec_result": exec_result,
                "verdict": verdict,
                "localized_regions": list(result.localized_regions),
            })
        return exec_result, verdict

    # ------------------------------------------------------------------
    # Phase 1: Direct TPE / Random discovery until first failure anchor
    # ------------------------------------------------------------------
    for _ in range(budget):
        if is_stopped():
            result.status = "stopped"
            break
        if total_cap_reached():
            break

        trial = study.ask()
        codes = [trial.suggest_int(pdef.name, 0, code_max) for pdef, code_max in param_specs]
        config = ExperimentConfig(
            experiment_id=next_id,
            command="RUN_PIN_TEST",
            parameters=codes_to_params(codes),
        )

        reasons = validate_configuration(config, contract)
        if reasons:
            study.tell(trial, state=optuna.trial.TrialState.PRUNED)
            result.rejected_proposals += 1
            next_id += 1
            continue

        current_trial = trial_counter
        _, verdict = execute_and_record("discovery", config)

        if verdict.outcome == OracleOutcome.DUT_FAILURE:
            study.tell(trial, -1.0)
            result.valid_observations += 1
            if result.first_failure_trial is None:
                result.first_failure_trial = current_trial
                result.experiments_to_first_failure = result.experiments_executed
            result.discovery_failures.append({
                "trial_index": current_trial,
                "experiment_id": config.experiment_id,
                "robustness": verdict.robustness,
                "params": config.parameters,
            })
            anchor = list(codes)
            anchor_config = config
            break
        elif verdict.outcome == OracleOutcome.PASS:
            study.tell(trial, 0.0)
            result.valid_observations += 1
        else:
            study.tell(trial, state=optuna.trial.TrialState.PRUNED)
            if verdict.outcome == OracleOutcome.INVALID_EXPERIMENT:
                result.invalid_attempts += 1
            elif verdict.outcome == OracleOutcome.INCONCLUSIVE:
                result.inconclusive_attempts += 1

        if verdict.robustness is not None:
            if result.best_robustness is None or verdict.robustness < result.best_robustness:
                result.best_robustness = verdict.robustness

    # ------------------------------------------------------------------
    # Phase 2 (optional): Confirmation replays of the failing anchor
    # ------------------------------------------------------------------
    if anchor is not None and anchor_config is not None and confirmation_replays > 0 and not is_stopped():
        reproduced = 0
        completed_replays = 0
        for replay_idx in range(confirmation_replays):
            if is_stopped():
                result.status = "stopped"
                break
            if total_cap_reached():
                break
            replay_config = ExperimentConfig(
                experiment_id=next_id,
                command="RUN_PIN_TEST",
                parameters=dict(anchor_config.parameters),
            )
            _, verdict = execute_and_record("confirmation", replay_config)
            completed_replays += 1
            if verdict.outcome == OracleOutcome.DUT_FAILURE:
                reproduced += 1
            result.confirmation_results.append({
                "replay_index": replay_idx,
                "outcome": verdict.outcome.value,
                "robustness": verdict.robustness,
            })
        if completed_replays > 0:
            result.confirmed_failures = reproduced
            result.reproduction_rate = reproduced / completed_replays

    # ------------------------------------------------------------------
    # Phase 3: Binary-search box localization (`localize_box`)
    # ------------------------------------------------------------------
    if anchor is not None and localize_pin_ranges and not is_stopped():
        boundary_count = 0

        def run_boundary_probe(probe_codes: list[int]) -> Optional[OracleOutcome]:
            nonlocal boundary_count
            if is_stopped():
                result.status = "stopped"
                return OracleOutcome.SAFETY_ABORT
            if total_cap_reached():
                return None
            cfg = ExperimentConfig(
                experiment_id=next_id,
                command="RUN_PIN_TEST",
                parameters=codes_to_params(probe_codes),
            )
            if validate_configuration(cfg, contract):
                return OracleOutcome.INVALID_EXPERIMENT
            _, verdict = execute_and_record("boundary", cfg)
            boundary_count += 1
            return verdict.outcome

        region: dict[str, tuple[float, float]] = {}
        complete = True
        for index, (pdef, code_max) in enumerate(param_specs):
            if is_stopped():
                result.status = "stopped"
                complete = False
                break

            anchor_code = anchor[index]
            edge_codes: list[int] = []
            for endpoint in (0, code_max):
                if is_stopped():
                    result.status = "stopped"
                    complete = False
                    break

                fail_code, pass_code = anchor_code, endpoint
                probe = anchor.copy()
                probe[index] = endpoint
                outcome = run_boundary_probe(probe)

                if outcome is None:
                    complete = False
                    break
                if outcome == OracleOutcome.DUT_FAILURE:
                    edge_codes.append(endpoint)
                elif outcome == OracleOutcome.PASS:
                    while abs(fail_code - pass_code) > 1:
                        if is_stopped():
                            result.status = "stopped"
                            complete = False
                            break
                        mid = (fail_code + pass_code) // 2
                        probe = anchor.copy()
                        probe[index] = mid
                        mid_outcome = run_boundary_probe(probe)
                        if mid_outcome is None:
                            complete = False
                            break
                        if mid_outcome == OracleOutcome.DUT_FAILURE:
                            fail_code = mid
                        elif mid_outcome == OracleOutcome.PASS:
                            pass_code = mid
                        else:
                            complete = False
                            break
                    if not complete:
                        break
                    edge_codes.append(fail_code)
                else:
                    complete = False
                    break

            if not complete or len(edge_codes) != 2:
                complete = False
                break

            low_code, high_code = min(edge_codes), max(edge_codes)
            region[pdef.name] = (
                code_to_volts(low_code, float(pdef.low), float(pdef.step)),
                code_to_volts(high_code, float(pdef.low), float(pdef.step)),
            )

        result.boundary_experiments = boundary_count
        if complete and len(region) == len(param_specs):
            result.localized_regions.append(region)

    if is_stopped():
        result.status = "stopped"

    return result
