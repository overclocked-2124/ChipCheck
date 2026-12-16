"""Concrete active-learning planners: Sobol, Random Local, and ExtraTrees."""

from __future__ import annotations

from collections import deque
from typing import Optional, Sequence

import numpy as np

from backend.planners.base import ActivePlanner, ValidatorFn
from backend.planners.pool import SobolPool, generate_local_candidates


class SobolPlanner(ActivePlanner):
    """Deterministic scrambled Sobol space-filling baseline."""

    planner_name = "sobol"

    def __init__(
        self,
        pin_names: Sequence[str],
        allowed_levels: Sequence[Sequence[int]],
        seed: int = 42,
        n_startup_trials: int = 32,
        batch_size: int = 16,
        n_estimators: int = 48,
    ) -> None:
        super().__init__(
            pin_names=pin_names,
            allowed_levels=allowed_levels,
            seed=seed,
            n_startup_trials=n_startup_trials,
            batch_size=batch_size,
            n_estimators=n_estimators,
        )
        self._pool = SobolPool(self.allowed_levels, seed=self.seed)

    def _next_candidate(
        self,
        remaining: int,
        validator: Optional[ValidatorFn],
    ) -> Optional[tuple[int, ...]]:
        return self._pool.next_unique(self.seen, validator=validator)


class LocalSearchPlanner(ActivePlanner):
    """Matched control: Sobol startup + 4 global + 12 shuffled local perturbations."""

    planner_name = "local"

    def __init__(
        self,
        pin_names: Sequence[str],
        allowed_levels: Sequence[Sequence[int]],
        seed: int = 42,
        n_startup_trials: int = 32,
        batch_size: int = 16,
        n_estimators: int = 48,
        n_local_pool: int = 256,
        mutate_prob: float = 0.25,
        global_per_batch: int = 4,
    ) -> None:
        super().__init__(
            pin_names=pin_names,
            allowed_levels=allowed_levels,
            seed=seed,
            n_startup_trials=n_startup_trials,
            batch_size=batch_size,
            n_estimators=n_estimators,
        )
        self.n_local_pool = int(n_local_pool)
        self.mutate_prob = float(mutate_prob)
        self.global_per_batch = max(1, min(int(global_per_batch), self.batch_size))
        self._pool = SobolPool(self.allowed_levels, seed=self.seed)
        self._queue: deque[tuple[int, ...]] = deque()
        self._batch_counter: int = 0

    def _select_local_batch(
        self,
        local_candidates: list[tuple[int, ...]],
        n_pick: int,
    ) -> list[tuple[int, ...]]:
        return local_candidates[:n_pick]

    def _refill_queue(self, validator: Optional[ValidatorFn]) -> None:
        batch_idx = self._batch_counter
        self._batch_counter += 1
        rng = np.random.default_rng(self.seed * 10007 + batch_idx)

        failures = np.asarray(
            [o.codes for o in self.observations if o.failed],
            dtype=np.int64,
        )
        global_cands = self._pool.take_unique(self.global_per_batch, self.seen, validator=validator)
        batch_seen = set(self.seen) | set(global_cands)

        n_local_target = max(0, self.batch_size - len(global_cands))
        local_cands = self._generate_candidates(failures, rng, batch_seen, validator=validator)
        picked_local = self._select_local_batch(local_cands, n_local_target)

        chosen = list(global_cands) + list(picked_local)
        batch_seen |= set(chosen)

        # Top up with global Sobol if local pool was exhausted (e.g. small discrete domain)
        while len(chosen) < self.batch_size:
            extra = self._pool.next_unique(batch_seen, validator=validator)
            if extra is None:
                break
            batch_seen.add(extra)
            chosen.append(extra)

        self._queue.extend(chosen)

    def _generate_candidates(
        self,
        failures: np.ndarray,
        rng: np.random.Generator,
        batch_seen: set[tuple[int, ...]],
        validator: Optional[ValidatorFn],
    ) -> list[tuple[int, ...]]:
        return generate_local_candidates(
            failures=failures,
            allowed_levels=self.allowed_levels,
            rng=rng,
            seen=batch_seen,
            n_local=self.n_local_pool,
            mutate_prob=self.mutate_prob,
            validator=validator,
        )

    def _next_candidate(
        self,
        remaining: int,
        validator: Optional[ValidatorFn],
    ) -> Optional[tuple[int, ...]]:
        # During startup or while only one class has been observed, stick strictly to Sobol
        if len(self.observations) < self.n_startup_trials or not self.has_both_classes():
            self._queue.clear()
            return self._pool.next_unique(self.seen, validator=validator)

        while True:
            if not self._queue:
                self._refill_queue(validator)
                if not self._queue:
                    return None
            cand = self._queue.popleft()
            if cand in self.seen:
                continue
            if validator is not None and not validator(cand):
                continue
            return cand


class ExtraTreesPlanner(LocalSearchPlanner):
    """Tree-guided active learning planner using ExtraTrees committee disagreement."""

    planner_name = "extra_trees"

    def __init__(
        self,
        pin_names: Sequence[str],
        allowed_levels: Sequence[Sequence[int]],
        seed: int = 42,
        n_startup_trials: int = 32,
        batch_size: int = 16,
        n_estimators: int = 48,
        n_local_pool: int = 256,
        mutate_prob: float = 0.25,
        global_per_batch: int = 4,
        pool_mode: str = "pilot",
    ) -> None:
        super().__init__(
            pin_names=pin_names,
            allowed_levels=allowed_levels,
            seed=seed,
            n_startup_trials=n_startup_trials,
            batch_size=batch_size,
            n_estimators=n_estimators,
            n_local_pool=n_local_pool,
            mutate_prob=mutate_prob,
            global_per_batch=global_per_batch,
        )
        self.pool_mode = pool_mode

    def _generate_candidates(
        self,
        failures: np.ndarray,
        rng: np.random.Generator,
        batch_seen: set[tuple[int, ...]],
        validator: Optional[ValidatorFn],
    ) -> list[tuple[int, ...]]:
        model = self.fit_surrogate(force=True)
        if self.pool_mode == "extended" and model is not None:
            top_indices = list(np.argsort(model.feature_importances_)[::-1][:4].astype(int))
            return generate_local_candidates(
                failures=failures,
                allowed_levels=self.allowed_levels,
                rng=rng,
                seen=batch_seen,
                n_local=max(self.n_local_pool, 716),
                mutate_prob=self.mutate_prob,
                validator=validator,
                top_pin_indices=top_indices,
                n_focused=308,
            )
        return super()._generate_candidates(failures, rng, batch_seen, validator=validator)

    def _select_local_batch(
        self,
        local_candidates: list[tuple[int, ...]],
        n_pick: int,
    ) -> list[tuple[int, ...]]:
        if not local_candidates or n_pick <= 0:
            return []
        self.fit_surrogate()
        mat = np.asarray(local_candidates, dtype=np.float32)
        scores, disagreements = self.predict(mat)
        # Primary: highest committee disagreement (BALD-style); tie-break: closest to 0.5
        closeness = np.abs(scores - 0.5)
        order = np.lexsort((closeness, -disagreements))
        return [local_candidates[int(idx)] for idx in order[:n_pick]]


def build_active_planner(
    planner_type: str,
    pin_names: Sequence[str],
    allowed_levels: Sequence[Sequence[int]],
    seed: int = 42,
    n_startup_trials: int = 32,
    batch_size: int = 16,
    n_estimators: int = 48,
    pool_mode: str = "pilot",
) -> ActivePlanner:
    """Instantiate an active planner by name."""
    if planner_type == "sobol":
        return SobolPlanner(
            pin_names=pin_names,
            allowed_levels=allowed_levels,
            seed=seed,
            n_startup_trials=n_startup_trials,
            batch_size=batch_size,
            n_estimators=n_estimators,
        )
    if planner_type == "local":
        return LocalSearchPlanner(
            pin_names=pin_names,
            allowed_levels=allowed_levels,
            seed=seed,
            n_startup_trials=n_startup_trials,
            batch_size=batch_size,
            n_estimators=n_estimators,
        )
    if planner_type == "extra_trees":
        return ExtraTreesPlanner(
            pin_names=pin_names,
            allowed_levels=allowed_levels,
            seed=seed,
            n_startup_trials=n_startup_trials,
            batch_size=batch_size,
            n_estimators=n_estimators,
            pool_mode=pool_mode,
        )
    if planner_type == "subspace_gp":
        from backend.planners.subspace_gp import SubspaceGPPlanner

        return SubspaceGPPlanner(
            pin_names=pin_names,
            allowed_levels=allowed_levels,
            seed=seed,
            n_startup_trials=n_startup_trials,
            batch_size=batch_size,
            n_estimators=n_estimators,
        )
    raise ValueError(f"Unknown active planner: {planner_type!r}")
