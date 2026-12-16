"""Candidate generation pools (scrambled Sobol and failure-local perturbations)."""

from __future__ import annotations

from collections import deque
from typing import Callable, Optional, Sequence

import numpy as np
from scipy.stats import qmc

ValidatorFn = Callable[[tuple[int, ...]], bool]


class SobolPool:
    """Seeded scrambled Sobol sequence mapped to discrete legal pin levels.

    Generates power-of-two blocks so Sobol balance is preserved across each
    generated block, and filters seen/invalid vectors deterministically.
    """

    def __init__(
        self,
        allowed_levels: Sequence[np.ndarray],
        seed: int = 42,
        block_pow2: int = 8,
    ) -> None:
        self.allowed_levels = tuple(np.asarray(lvls, dtype=np.int64) for lvls in allowed_levels)
        self.dim = len(self.allowed_levels)
        self.seed = int(seed)
        self.block_pow2 = max(4, int(block_pow2))
        self._sobol = qmc.Sobol(d=self.dim, scramble=True, seed=self.seed)
        self._buffer: deque[tuple[int, ...]] = deque()

        self.generated_count: int = 0
        self.yielded_count: int = 0
        self.rejected_count: int = 0

    def _refill_block(self) -> None:
        unit = self._sobol.random_base2(m=self.block_pow2)
        n = unit.shape[0]
        cols = []
        for d in range(self.dim):
            lvls = self.allowed_levels[d]
            idx = np.minimum((unit[:, d] * len(lvls)).astype(np.int64), len(lvls) - 1)
            cols.append(lvls[idx])
        mapped = np.column_stack(cols)
        for row in mapped:
            self._buffer.append(tuple(int(v) for v in row))
        self.generated_count += n

    def next_unique(
        self,
        seen: set[tuple[int, ...]],
        validator: Optional[ValidatorFn] = None,
        max_retries: int = 512,
    ) -> Optional[tuple[int, ...]]:
        """Return the next unseen, valid candidate from the Sobol stream."""
        attempts = 0
        empty_blocks = 0
        while attempts < max_retries:
            if not self._buffer:
                self._refill_block()
            accepted_in_pass = False
            while self._buffer and attempts < max_retries:
                cand = self._buffer.popleft()
                attempts += 1
                if cand in seen:
                    continue
                if validator is not None and not validator(cand):
                    self.rejected_count += 1
                    continue
                self.yielded_count += 1
                accepted_in_pass = True
                return cand
            if not accepted_in_pass:
                empty_blocks += 1
                if empty_blocks >= 2:
                    break
        return None

    def take_unique(
        self,
        count: int,
        seen: set[tuple[int, ...]],
        validator: Optional[ValidatorFn] = None,
    ) -> list[tuple[int, ...]]:
        """Take up to `count` mutually distinct unseen valid vectors."""
        local_seen = set(seen)
        out: list[tuple[int, ...]] = []
        for _ in range(count):
            cand = self.next_unique(local_seen, validator=validator)
            if cand is None:
                break
            local_seen.add(cand)
            out.append(cand)
        return out


def generate_local_candidates(
    failures: np.ndarray,
    allowed_levels: Sequence[np.ndarray],
    rng: np.random.Generator,
    seen: set[tuple[int, ...]],
    n_local: int = 256,
    mutate_prob: float = 0.25,
    validator: Optional[ValidatorFn] = None,
    top_pin_indices: Optional[Sequence[int]] = None,
    n_focused: int = 0,
) -> list[tuple[int, ...]]:
    """Generate unique, shuffled local perturbations around observed failures."""
    if len(failures) == 0:
        return []

    dim = len(allowed_levels)
    raw_rows: list[np.ndarray] = []

    if n_local > 0:
        anchor_idx = rng.integers(0, len(failures), size=n_local)
        base = failures[anchor_idx].copy()
        mask = rng.random((n_local, dim)) < mutate_prob
        for d in range(dim):
            lvls = allowed_levels[d]
            col_mask = mask[:, d]
            count = int(col_mask.sum())
            if count > 0:
                base[col_mask, d] = lvls[rng.integers(0, len(lvls), size=count)]
        raw_rows.append(base)

    if n_focused > 0 and top_pin_indices:
        focused_pins = list(top_pin_indices)[:4]
        anchor_idx = rng.integers(0, len(failures), size=n_focused)
        focused = failures[anchor_idx].copy()
        for d in focused_pins:
            lvls = allowed_levels[d]
            # Resample at least one top pin cleanly with prob 0.5
            col_mask = rng.random(n_focused) < 0.5
            count = int(col_mask.sum())
            if count > 0:
                focused[col_mask, d] = lvls[rng.integers(0, len(lvls), size=count)]
        raw_rows.append(focused)

    if not raw_rows:
        return []

    combined = np.vstack(raw_rows)
    local_seen = set(seen)
    unique_list: list[tuple[int, ...]] = []
    for row in combined:
        cand = tuple(int(v) for v in row)
        if cand in local_seen:
            continue
        if validator is not None and not validator(cand):
            continue
        local_seen.add(cand)
        unique_list.append(cand)

    if not unique_list:
        return []

    perm = rng.permutation(len(unique_list))
    return [unique_list[int(idx)] for idx in perm]
