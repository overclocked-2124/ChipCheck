"""Base interface and shared surrogate prediction utilities for active planners."""

from __future__ import annotations

import abc
import time
from dataclasses import dataclass
from typing import Callable, Optional, Sequence

import numpy as np
from sklearn.ensemble import ExtraTreesClassifier

ACTIVE_PLANNERS: tuple[str, ...] = ("sobol", "local", "extra_trees", "subspace_gp")

ValidatorFn = Callable[[tuple[int, ...]], bool]


@dataclass(frozen=True)
class Observation:
    """One valid executed experiment observation passed to an active planner."""

    codes: tuple[int, ...]
    failed: bool
    trial_index: int
    experiment_id: int
    phase: str


@dataclass(frozen=True)
class SurrogateSnapshot:
    """Immutable reference to a fitted surrogate state for frozen predictions."""

    model: Optional[ExtraTreesClassifier]
    prevalence: float
    has_both_classes: bool
    model_revision: int
    gp_model: Optional[Any] = None
    subspace_indices: Optional[tuple[int, ...]] = None
    scale_low: Optional[np.ndarray] = None
    scale_span: Optional[np.ndarray] = None


def binary_entropy(probs: np.ndarray) -> np.ndarray:
    """Compute elementwise binary Shannon entropy H(p) in bits, with 0*log2(0) = 0."""
    p = np.asarray(probs, dtype=np.float64)
    out = np.zeros_like(p, dtype=np.float64)
    mask = (p > 0.0) & (p < 1.0)
    pm = p[mask]
    out[mask] = -(pm * np.log2(pm) + (1.0 - pm) * np.log2(1.0 - pm))
    return out


def predict_with_snapshot(
    snapshot: SurrogateSnapshot,
    matrix: np.ndarray,
) -> tuple[np.ndarray, np.ndarray]:
    """Predict failure score and BALD-style committee disagreement from a snapshot."""
    arr = np.asarray(matrix, dtype=np.float32)
    if arr.ndim == 1:
        arr = arr.reshape(1, -1)
    n_rows = int(arr.shape[0])
    if n_rows == 0:
        return np.empty(0, dtype=np.float64), np.empty(0, dtype=np.float64)

    if not snapshot.has_both_classes or (snapshot.model is None and snapshot.gp_model is None):
        scores = np.full(n_rows, float(snapshot.prevalence), dtype=np.float64)
        disagreements = np.zeros(n_rows, dtype=np.float64)
        return scores, disagreements

    if (
        snapshot.gp_model is not None
        and snapshot.subspace_indices is not None
        and snapshot.scale_low is not None
        and snapshot.scale_span is not None
    ):
        sub = arr[:, list(snapshot.subspace_indices)].astype(np.float64)
        sub_norm = (sub - snapshot.scale_low) / snapshot.scale_span
        mu, std = snapshot.gp_model.predict(sub_norm, return_std=True)
        scores = np.clip(mu, 0.0, 1.0).astype(np.float64)
        disagreements = np.clip(2.0 * std, 0.0, 1.0).astype(np.float64)
        return scores, disagreements

    assert snapshot.model is not None
    tree_probs = np.vstack([
        est.predict_proba(arr)[:, 1] for est in snapshot.model.estimators_
    ])
    scores = tree_probs.mean(axis=0)
    mean_tree_entropy = binary_entropy(tree_probs).mean(axis=0)
    disagreements = np.maximum(0.0, binary_entropy(scores) - mean_tree_entropy)
    return scores, disagreements


class ActivePlanner(abc.ABC):
    """Abstract blind active-learning planner over integer hardware level vectors.

    Planners receive ONLY pin names, ordered legal integer levels per pin, seed,
    and valid PASS/DUT_FAILURE observations. Hidden fault profiles, benchmark
    identifiers, and expected pin sets are never passed into a planner.
    """

    planner_name: str = "active"

    def __init__(
        self,
        pin_names: Sequence[str],
        allowed_levels: Sequence[Sequence[int]],
        seed: int = 42,
        n_startup_trials: int = 32,
        batch_size: int = 16,
        n_estimators: int = 48,
    ) -> None:
        if not pin_names:
            raise ValueError("pin_names must be non-empty")
        if len(pin_names) != len(allowed_levels):
            raise ValueError("pin_names and allowed_levels length mismatch")
        self.pin_names: tuple[str, ...] = tuple(pin_names)
        self.allowed_levels: tuple[np.ndarray, ...] = tuple(
            np.asarray(sorted({int(v) for v in lvls}), dtype=np.int64)
            for lvls in allowed_levels
        )
        for name, lvls in zip(self.pin_names, self.allowed_levels):
            if len(lvls) == 0:
                raise ValueError(f"Pin {name!r} has no allowed levels")

        self.dim = len(self.pin_names)
        self.seed = int(seed)
        self.n_startup_trials = max(1, int(n_startup_trials))
        self.batch_size = max(1, int(batch_size))
        self.n_estimators = max(8, int(n_estimators))

        self.observations: list[Observation] = []
        self.seen: set[tuple[int, ...]] = set()
        self.fit_ms_samples: list[float] = []
        self.ask_ms_samples: list[float] = []
        self.model_revision: int = 0
        self._model: Optional[ExtraTreesClassifier] = None
        self._fitted_obs_count: int = -1

    @abc.abstractmethod
    def _next_candidate(
        self,
        remaining: int,
        validator: Optional[ValidatorFn],
    ) -> Optional[tuple[int, ...]]:
        """Generate the next unique valid code tuple."""

    def ask(
        self,
        remaining: int,
        validator: Optional[ValidatorFn] = None,
    ) -> Optional[tuple[int, ...]]:
        """Propose the next candidate vector within remaining budget."""
        if remaining <= 0:
            return None
        t0 = time.perf_counter()
        candidate = self._next_candidate(remaining, validator)
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        self.ask_ms_samples.append(elapsed_ms)
        return candidate

    def tell(self, obs: Observation) -> None:
        """Record a valid PASS/DUT_FAILURE observation."""
        if len(obs.codes) != self.dim:
            raise ValueError(f"Expected {self.dim} codes, got {len(obs.codes)}")
        codes = tuple(int(c) for c in obs.codes)
        self.observations.append(
            Observation(
                codes=codes,
                failed=bool(obs.failed),
                trial_index=int(obs.trial_index),
                experiment_id=int(obs.experiment_id),
                phase=str(obs.phase),
            )
        )
        self.seen.add(codes)

    def class_counts(self) -> tuple[int, int]:
        """Return (pass_count, fail_count) over valid observations."""
        fail_count = sum(1 for o in self.observations if o.failed)
        pass_count = len(self.observations) - fail_count
        return pass_count, fail_count

    def has_both_classes(self) -> bool:
        pass_count, fail_count = self.class_counts()
        return pass_count > 0 and fail_count > 0

    def prevalence(self) -> float:
        if not self.observations:
            return 0.0
        return sum(1 for o in self.observations if o.failed) / len(self.observations)

    def fit_surrogate(self, force: bool = False) -> Optional[ExtraTreesClassifier]:
        """Fit an ExtraTreesClassifier on current observations when both classes exist."""
        if not self.has_both_classes():
            return None
        if not force and self._model is not None and self._fitted_obs_count == len(self.observations):
            return self._model

        t0 = time.perf_counter()
        X = np.asarray([o.codes for o in self.observations], dtype=np.float32)
        y = np.asarray([1 if o.failed else 0 for o in self.observations], dtype=np.int64)
        model = ExtraTreesClassifier(
            n_estimators=self.n_estimators,
            random_state=self.seed,
            n_jobs=1,
        )
        model.fit(X, y)
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        self.fit_ms_samples.append(elapsed_ms)
        self._model = model
        self._fitted_obs_count = len(self.observations)
        self.model_revision += 1
        return self._model

    def predict(self, matrix: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        """Predict (scores, disagreements) using the current surrogate or prevalence."""
        return predict_with_snapshot(self.snapshot_model(), matrix)

    def snapshot_model(self) -> SurrogateSnapshot:
        """Return an immutable snapshot reference of the current model state."""
        return SurrogateSnapshot(
            model=self._model,
            prevalence=self.prevalence(),
            has_both_classes=self.has_both_classes() and self._model is not None,
            model_revision=self.model_revision,
        )
