"""Blind 17-pin hardware fault benchmarks and offline evaluation scorers (ML-02/ML-06)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Callable, Optional, Sequence

import numpy as np
from sklearn.metrics import average_precision_score, brier_score_loss

from chipcheck.executor import ExperimentExecutor
from chipcheck.models import ExecutionResult, ExecutionStatus, ExperimentConfig, ExperimentContract
from raspberry_code.fault_profile import (
    PRESETS,
    BoxTerm,
    FaultEvaluator,
    FaultProfile,
    Linear,
    LinearTerm,
    Noise,
    box_margin,
)
from raspberry_code.nano_driver import ALL_NANO_PINS

BENCHMARK_FAMILIES: tuple[str, ...] = ("S0", "S1", "S2", "S3", "S4", "S5")
DEFAULT_17_INPUT_PINS: tuple[str, ...] = tuple(p for p in ALL_NANO_PINS if p != "D10")


@dataclass(frozen=True)
class BenchmarkInstance:
    """One paired hidden fault-profile instance."""

    family: str
    instance_index: int
    variant_seed: int
    profile: FaultProfile


def generate_benchmark_profiles(
    family: str,
    count: int = 20,
    seed: int = 1000,
    input_pins: Sequence[str] = DEFAULT_17_INPUT_PINS,
) -> list[BenchmarkInstance]:
    """Generate deterministic hidden variants for benchmark family S0..S5."""
    fam = family.upper()
    if fam not in BENCHMARK_FAMILIES:
        raise ValueError(f"Unknown benchmark family {family!r}; expected one of {BENCHMARK_FAMILIES}")

    pins = list(input_pins)
    instances: list[BenchmarkInstance] = []
    for idx in range(count):
        v_seed = int(seed) + idx * 97 + BENCHMARK_FAMILIES.index(fam) * 100003
        rng = np.random.default_rng(v_seed)

        if fam == "S0":
            profile = PRESETS["S0"]
        elif fam == "S5":
            profile = PRESETS["S5"]
        elif fam == "S1":
            chosen = [pins[int(i)] for i in rng.choice(len(pins), size=3, replace=False)]
            # Keep lo >= 20 so the all-zero passing reference stays strictly outside every box.
            lows = [int(v) for v in rng.integers(20, 175, size=3)]
            box = tuple(BoxTerm(p, lo, lo + 80) for p, lo in zip(chosen, lows))
            profile = FaultProfile("sparse_box", f"S1_v{idx}", boxes=(box,))
        elif fam == "S2":
            chosen = [pins[int(i)] for i in rng.choice(len(pins), size=4, replace=False)]
            weights = [35, 30, 25, 25]
            rng.shuffle(weights)
            terms = tuple(LinearTerm(p, int(w)) for p, w in zip(chosen, weights))
            profile = FaultProfile(
                "linear_droop",
                f"S2_v{idx}",
                linear=Linear(threshold=19705, terms=terms),
            )
        elif fam == "S3":
            chosen = [pins[int(i)] for i in rng.choice(len(pins), size=2, replace=False)]
            p1, p2 = chosen[0], chosen[1]
            lo_a1 = int(rng.integers(20, 45))
            hi_a2 = int(rng.integers(165, 185))
            hi_b1 = int(rng.integers(165, 185))
            lo_b2 = int(rng.integers(20, 45))
            box1 = (BoxTerm(p1, lo_a1, lo_a1 + 65), BoxTerm(p2, hi_a2, hi_a2 + 70))
            box2 = (BoxTerm(p1, hi_b1, hi_b1 + 65), BoxTerm(p2, lo_b2, lo_b2 + 70))
            profile = FaultProfile("disjoint_dual", f"S3_v{idx}", boxes=(box1, box2))
        else:  # S4
            chosen = [pins[int(i)] for i in rng.choice(len(pins), size=3, replace=False)]
            lows = [int(v) for v in rng.integers(20, 175, size=3)]
            box = tuple(BoxTerm(p, lo, lo + 80) for p, lo in zip(chosen, lows))
            profile = FaultProfile(
                "intermittent",
                f"S4_v{idx}",
                boxes=(box,),
                noise=Noise(edge_band=12, flip_pct=20, seed=v_seed + 7),
            )

        instances.append(
            BenchmarkInstance(
                family=fam,
                instance_index=idx,
                variant_seed=v_seed,
                profile=profile,
            )
        )
    return instances


class BenchmarkExecutor(ExperimentExecutor):
    """In-memory blind executor wrapping FaultEvaluator for 17-pin contracts."""

    def __init__(self, contract: ExperimentContract, profile: FaultProfile) -> None:
        self._contract = contract
        self._pin_names = [p.name for p in contract.parameters]
        self._evaluator = FaultEvaluator(profile=profile)

    def get_name(self) -> str:
        return f"BenchmarkExecutor({self._contract.contract_id})"

    def execute(self, config: ExperimentConfig) -> ExecutionResult:
        codes = []
        for pdef in self._contract.parameters:
            val = float(config.parameters[pdef.name])
            step = pdef.step or (3.3 / 255)
            low = pdef.low if pdef.low is not None else 0.0
            codes.append(int(round((val - low) / step)))
        failed = self._evaluator.fails(self._pin_names, codes)
        return ExecutionResult(
            experiment_id=config.experiment_id,
            status=ExecutionStatus.COMPLETED,
            results={
                "output_working": 0 if failed else 1,
                **{k: float(v) for k, v in config.parameters.items()},
            },
        )


def exact_pin_recovery(reduction: Optional[dict], profile: FaultProfile) -> bool:
    """True only when reduction reached 1-minimal and matches the exact active pins."""
    if not reduction or reduction.get("status") != "one_minimal":
        return False
    retained = set(reduction.get("retained_pins") or [])
    expected = profile.referenced_pins()
    if not expected or retained != expected:
        return False
    if reduction.get("reduced_id") is None:
        return False
    removals = reduction.get("removals") or []
    return len(removals) == len(expected) and all(r.get("outcome") == "PASS" for r in removals)


def s3_islands_discovered(
    observed_codes: Sequence[Sequence[int]],
    input_pins: Sequence[str],
    profile: FaultProfile,
) -> int:
    """Count how many distinct boxes in an S3 dual-mode profile were hit."""
    if not profile.boxes:
        return 0
    hits = [False] * len(profile.boxes)
    for row in observed_codes:
        by_pin = {pin.upper(): int(code) for pin, code in zip(input_pins, row)}
        for idx, box in enumerate(profile.boxes):
            if not hits[idx] and box_margin(box, by_pin) >= 0:
                hits[idx] = True
    return sum(1 for h in hits if h)


def true_failure_probabilities(
    matrix: np.ndarray,
    input_pins: Sequence[str],
    profile: FaultProfile,
) -> np.ndarray:
    """Compute true deterministic label or analytical flip probability per row."""
    pin_index = {p.upper(): i for i, p in enumerate(input_pins)}
    n = int(matrix.shape[0])
    if profile.mode == "default":
        return ((matrix >= 23) & (matrix <= 232)).all(axis=1).astype(np.float64)
    if profile.mode == "no_fault":
        return np.zeros(n, dtype=np.float64)
    if profile.mode == "linear_droop" and profile.linear is not None:
        acc = np.zeros(n, dtype=np.int64)
        for t in profile.linear.terms:
            acc += int(t.weight) * matrix[:, pin_index[t.pin.upper()]].astype(np.int64)
        return (acc >= profile.linear.threshold).astype(np.float64)
    if profile.mode == "disjoint_dual":
        any_hit = np.zeros(n, dtype=bool)
        for box in profile.boxes:
            hit = np.ones(n, dtype=bool)
            for t in box:
                col = matrix[:, pin_index[t.pin.upper()]]
                hit &= (col >= t.lo) & (col <= t.hi)
            any_hit |= hit
        return any_hit.astype(np.float64)

    box = profile.boxes[0]
    margins = np.full(n, 10_000, dtype=np.int64)
    for t in box:
        col = matrix[:, pin_index[t.pin.upper()]].astype(np.int64)
        term_m = np.minimum(col - t.lo, t.hi - col)
        margins = np.minimum(margins, term_m)

    probs = (margins >= 0).astype(np.float64)
    if profile.mode == "intermittent" and profile.noise is not None:
        flip = float(profile.noise.flip_pct) / 100.0
        band = np.abs(margins) <= profile.noise.edge_band
        inside_band = band & (margins >= 0)
        outside_band = band & (margins < 0)
        probs[inside_band] = 1.0 - flip
        probs[outside_band] = flip
    return probs


def score_surrogate_on_eval_set(
    predict_fn: Callable[[np.ndarray], np.ndarray],
    profile: FaultProfile,
    input_pins: Sequence[str],
    eval_seed: int,
    n_eval: int = 8192,
) -> dict[str, Optional[float]]:
    """Score a surrogate probability predictor on a fresh uniform evaluation grid."""
    rng = np.random.default_rng(int(eval_seed))
    eval_X = rng.integers(0, 256, size=(n_eval, len(input_pins)), dtype=np.int64)
    probs_true = true_failure_probabilities(eval_X, input_pins, profile)
    preds = np.clip(np.asarray(predict_fn(eval_X.astype(np.float32)), dtype=np.float64), 0.0, 1.0)

    if profile.mode == "no_fault":
        return {"average_precision": None, "brier": round(float(np.mean(preds**2)), 6)}

    y_bin = (probs_true >= 0.5).astype(np.int64)
    brier = float(np.mean((preds - probs_true) ** 2))
    if y_bin.any() and not y_bin.all():
        ap = float(average_precision_score(y_bin, preds))
    else:
        ap = None
    return {
        "average_precision": round(ap, 6) if ap is not None else None,
        "brier": round(brier, 6),
    }
