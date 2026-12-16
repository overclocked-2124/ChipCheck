"""Subspace-interleaved ARD Matérn-5/2 Gaussian Process active planner (v2)."""

from __future__ import annotations

import time
import warnings
from typing import Any, Optional, Sequence

import numpy as np
from scipy.optimize import minimize
from scipy.stats import qmc
from sklearn.ensemble import ExtraTreesClassifier
from sklearn.gaussian_process import GaussianProcessRegressor
from sklearn.gaussian_process.kernels import ConstantKernel, Matern, WhiteKernel

from backend.planners.active import ExtraTreesPlanner
from backend.planners.base import SurrogateSnapshot, ValidatorFn


def _bounded_lbfgs(obj_func: Any, initial_theta: np.ndarray, bounds: np.ndarray) -> tuple[np.ndarray, float]:
    """Bounded L-BFGS-B kernel hyperparameter optimizer (maxiter=20)."""
    res = minimize(
        obj_func,
        initial_theta,
        method="L-BFGS-B",
        jac=True,
        bounds=bounds,
        options={"maxiter": 20, "ftol": 1e-4},
    )
    return res.x, float(res.fun)


class SubspaceGPPlanner(ExtraTreesPlanner):
    """Active planner combining mid-run subspace discovery with ARD Matérn-5/2 GP straddle.

    Stays strictly blind to hidden fault profiles: the active subspace is learned
    solely from observed 1-minimal Delta-Debugging pins (when available) and
    17D ExtraTrees feature importances over valid executed outcomes.
    """

    planner_name = "subspace_gp"

    def __init__(
        self,
        pin_names: Sequence[str],
        allowed_levels: Sequence[Sequence[int]],
        seed: int = 42,
        n_startup_trials: int = 32,
        batch_size: int = 16,
        n_estimators: int = 48,
        max_subspace_dim: int = 6,
        global_per_batch: int = 4,
    ) -> None:
        super().__init__(
            pin_names=pin_names,
            allowed_levels=allowed_levels,
            seed=seed,
            n_startup_trials=n_startup_trials,
            batch_size=batch_size,
            n_estimators=n_estimators,
            global_per_batch=global_per_batch,
        )
        self.max_subspace_dim = max(2, int(max_subspace_dim))
        self._pin_low = np.asarray([float(lvls[0]) for lvls in self.allowed_levels], dtype=np.float64)
        self._pin_span = np.asarray(
            [max(1.0, float(lvls[-1] - lvls[0])) for lvls in self.allowed_levels],
            dtype=np.float64,
        )

        self._confirmed_indices: list[int] = []
        self._dense_fallback: bool = False
        self._confirmed_version: int = 0

        self._active_subspace: tuple[int, ...] = ()
        self._gp_model: Optional[GaussianProcessRegressor] = None
        self._gp_fitted_obs_count: int = -1
        self._gp_confirmed_version: int = -1
        self._gp_opt_counter: int = 0
        self._last_gp_kernel: Optional[Any] = None
        self._last_gp_subspace: tuple[int, ...] = ()
        self._subspace_sobol_cache: dict[tuple[int, ...], np.ndarray] = {}

    def set_confirmed_subspace(self, indices: Sequence[int]) -> None:
        """Record active pin indices discovered blindly via Delta Debugging."""
        cleaned = sorted({int(i) for i in indices if 0 <= int(i) < self.dim})
        self._confirmed_indices = cleaned
        self._confirmed_version += 1
        if len(cleaned) > self.max_subspace_dim:
            self._dense_fallback = True
            self._gp_model = None
            self._active_subspace = ()
        else:
            self._dense_fallback = False

    def _resolve_subspace(self, y: np.ndarray) -> tuple[int, ...]:
        """Select active subspace indices from confirmed DD pins + 17D ET importances."""
        if self._dense_fallback or self._model is None:
            return ()

        imps = np.asarray(self._model.feature_importances_, dtype=np.float64)
        med_imp = float(np.median(imps))
        sparse_thresh = max(0.085, 1.45 / self.dim)
        if self._confirmed_indices:
            selected = list(self._confirmed_indices)
            selected_set = set(selected)
            expand_thresh = max(sparse_thresh, 1.5 * med_imp)
            extra = [
                int(i)
                for i in np.argsort(-imps)
                if int(i) not in selected_set and imps[int(i)] >= expand_thresh
            ]
            for i in extra:
                if len(selected) >= self.max_subspace_dim:
                    break
                selected.append(i)
            return tuple(sorted(selected))

        # No confirmed DD subspace (e.g. S4 intermittent anchor or run_minimization=False)
        if int(y.sum()) < 4:
            return ()
        detect_thresh = max(sparse_thresh, 1.5 * med_imp)
        picked = [int(i) for i in np.argsort(-imps) if imps[int(i)] >= detect_thresh][: self.max_subspace_dim]
        if len(picked) < 2:
            # Flat importances across many pins (e.g. S0 dense rule): keep 17D ExtraTrees fallback
            return ()
        return tuple(sorted(picked))

    def fit_surrogate(self, force: bool = False) -> Optional[ExtraTreesClassifier]:
        """Fit 17D ExtraTrees watcher and (for sparse faults) subspace ARD Matérn-5/2 GP."""
        if not self.has_both_classes():
            return None

        prev_len = len(self.fit_ms_samples)
        et_model = super().fit_surrogate(force=force)
        if et_model is None:
            return None

        need_gp = (
            force
            or self._gp_fitted_obs_count != len(self.observations)
            or self._gp_confirmed_version != self._confirmed_version
        )
        if not need_gp and (self._gp_model is not None or self._dense_fallback):
            return et_model

        X = np.asarray([o.codes for o in self.observations], dtype=np.float64)
        y = np.asarray([1 if o.failed else 0 for o in self.observations], dtype=np.float64)
        subspace = self._resolve_subspace(y)

        if not (1 <= len(subspace) <= self.max_subspace_dim):
            self._gp_model = None
            self._active_subspace = ()
            self._gp_fitted_obs_count = len(self.observations)
            self._gp_confirmed_version = self._confirmed_version
            return et_model

        t0 = time.perf_counter()
        sub_list = list(subspace)
        k = len(sub_list)
        X_sub = (X[:, sub_list] - self._pin_low[sub_list]) / self._pin_span[sub_list]

        should_optimize = (
            force
            or self._last_gp_kernel is None
            or subspace != self._last_gp_subspace
            or (self._gp_opt_counter % 2 == 0)
        )
        if should_optimize:
            if self._last_gp_kernel is not None and subspace == self._last_gp_subspace:
                init_kernel = self._last_gp_kernel
            else:
                init_kernel = (
                    ConstantKernel(1.0, (0.05, 10.0))
                    * Matern(
                        length_scale=np.full(k, 0.35),
                        length_scale_bounds=(0.05, 10.0),
                        nu=2.5,
                    )
                    + WhiteKernel(noise_level=0.02, noise_level_bounds=(1e-4, 0.5))
                )
            optimizer: Any = _bounded_lbfgs
        else:
            init_kernel = self._last_gp_kernel
            optimizer = None

        gp = GaussianProcessRegressor(
            kernel=init_kernel,
            optimizer=optimizer,
            normalize_y=True,
            random_state=self.seed,
            n_restarts_optimizer=0,
        )
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            gp.fit(X_sub, y)
        self._gp_opt_counter += 1
        self._last_gp_kernel = gp.kernel_
        self._last_gp_subspace = subspace
        gp_ms = (time.perf_counter() - t0) * 1000.0

        if len(self.fit_ms_samples) > prev_len:
            self.fit_ms_samples[-1] = self.fit_ms_samples[-1] + gp_ms
        else:
            self.fit_ms_samples.append(gp_ms)

        self._gp_model = gp
        self._active_subspace = subspace
        self._gp_fitted_obs_count = len(self.observations)
        self._gp_confirmed_version = self._confirmed_version
        if len(self.fit_ms_samples) == prev_len:
            self.model_revision += 1
        return et_model

    def _get_subspace_sobol_points(self, subspace: tuple[int, ...], rng: np.random.Generator) -> np.ndarray:
        """Return 768 subspace-mapped Sobol candidates."""
        if subspace not in self._subspace_sobol_cache:
            k = len(subspace)
            sob = qmc.Sobol(d=k, scramble=True, seed=self.seed + 313 + sum((idx + 1) * 17 for idx in subspace))
            unit = sob.random_base2(10)  # 1024 points in [0, 1]^k
            cols = []
            for j, pin_idx in enumerate(subspace):
                lvls = self.allowed_levels[pin_idx]
                idx = np.minimum((unit[:, j] * len(lvls)).astype(np.int64), len(lvls) - 1)
                cols.append(lvls[idx])
            self._subspace_sobol_cache[subspace] = np.column_stack(cols)
        pool = self._subspace_sobol_cache[subspace]
        pick = rng.choice(len(pool), size=768, replace=False)
        return pool[pick]

    def _generate_subspace_candidates(
        self,
        subspace: tuple[int, ...],
        rng: np.random.Generator,
    ) -> np.ndarray:
        """Generate 1024 subspace candidates: 768 Sobol + 256 local/bisection probes."""
        sob_cands = self._get_subspace_sobol_points(subspace, rng)
        sub_list = list(subspace)
        k = len(sub_list)

        X_all = np.asarray([o.codes for o in self.observations], dtype=np.int64)
        y_all = np.asarray([1 if o.failed else 0 for o in self.observations], dtype=bool)
        fail_sub = X_all[y_all][:, sub_list]
        pass_sub = X_all[~y_all][:, sub_list]

        local_parts: list[np.ndarray] = []
        if len(fail_sub) > 0:
            # 128 Gaussian-like integer perturbations around observed failures in the subspace
            n_pert = 128
            anchors = fail_sub[rng.integers(0, len(fail_sub), size=n_pert)].astype(np.float64)
            scales = np.where(rng.random((n_pert, 1)) < 0.5, 0.08, 0.22)
            jitter = rng.normal(0.0, 1.0, size=(n_pert, k)) * scales * self._pin_span[sub_list]
            pert = np.rint(anchors + jitter).astype(np.int64)
            for j, pin_idx in enumerate(sub_list):
                lvls = self.allowed_levels[pin_idx]
                pert[:, j] = np.clip(pert[:, j], int(lvls[0]), int(lvls[-1]))
            local_parts.append(pert)

            # 128 boundary bisection midpoints between random failures and near passes
            if len(pass_sub) > 0:
                n_bis = 128
                f_idx = rng.integers(0, len(fail_sub), size=n_bis)
                f_pts = fail_sub[f_idx].astype(np.float64)
                p_sample = pass_sub[rng.integers(0, len(pass_sub), size=min(len(pass_sub), 64))].astype(np.float64)
                # Pair each failure with its closest sampled passing point in normalized subspace
                f_norm = (f_pts - self._pin_low[sub_list]) / self._pin_span[sub_list]
                p_norm = (p_sample - self._pin_low[sub_list]) / self._pin_span[sub_list]
                dists = np.linalg.norm(f_norm[:, None, :] - p_norm[None, :, :], axis=2)
                nearest_p = p_sample[np.argmin(dists, axis=1)]
                alpha = rng.uniform(0.25, 0.75, size=(n_bis, 1))
                mid = np.rint(alpha * f_pts + (1.0 - alpha) * nearest_p).astype(np.int64)
                for j, pin_idx in enumerate(sub_list):
                    lvls = self.allowed_levels[pin_idx]
                    mid[:, j] = np.clip(mid[:, j], int(lvls[0]), int(lvls[-1]))
                local_parts.append(mid)

        combined = np.vstack([sob_cands, *local_parts]) if local_parts else sob_cands

        # Deduplicate subspace vectors and prefer unseen subspace points
        seen_sub = {tuple(int(v) for v in row) for row in X_all[:, sub_list]}
        unseen_rows: list[np.ndarray] = []
        seen_fallback: list[np.ndarray] = []
        batch_uniq: set[tuple[int, ...]] = set()
        for row in combined:
            key = tuple(int(v) for v in row)
            if key in batch_uniq:
                continue
            batch_uniq.add(key)
            if key not in seen_sub:
                unseen_rows.append(row)
            else:
                seen_fallback.append(row)

        if len(unseen_rows) >= 64:
            return np.asarray(unseen_rows, dtype=np.int64)
        merged = unseen_rows + seen_fallback
        return np.asarray(merged, dtype=np.int64) if merged else sob_cands

    def _refill_queue(self, validator: Optional[ValidatorFn]) -> None:
        self.fit_surrogate(force=False)
        if self._gp_model is None or not self._active_subspace:
            super()._refill_queue(validator)
            return

        batch_idx = self._batch_counter
        self._batch_counter += 1
        rng = np.random.default_rng(self.seed * 10007 + batch_idx)

        global_cands = self._pool.take_unique(self.global_per_batch, self.seen, validator=validator)
        batch_seen = set(self.seen) | set(global_cands)

        n_local_target = max(0, self.batch_size - len(global_cands))
        subspace = self._active_subspace
        sub_list = list(subspace)
        k = len(sub_list)

        cands_sub = self._generate_subspace_candidates(subspace, rng)
        cands_norm = (cands_sub.astype(np.float64) - self._pin_low[sub_list]) / self._pin_span[sub_list]
        mu, std = self._gp_model.predict(cands_norm, return_std=True)
        acq = 1.96 * std - np.abs(mu - 0.5)
        order = np.argsort(-acq, kind="stable")

        min_dist = 0.05 * np.sqrt(k)
        picked_norm: list[np.ndarray] = []
        picked_sub: list[np.ndarray] = []
        picked_indices: set[int] = set()

        for idx in order:
            idx_i = int(idx)
            pt_n = cands_norm[idx_i]
            if all(float(np.linalg.norm(pt_n - prev)) >= min_dist for prev in picked_norm):
                picked_norm.append(pt_n)
                picked_sub.append(cands_sub[idx_i])
                picked_indices.add(idx_i)
                if len(picked_sub) >= n_local_target:
                    break

        if len(picked_sub) < n_local_target:
            for idx in order:
                idx_i = int(idx)
                if idx_i in picked_indices:
                    continue
                picked_sub.append(cands_sub[idx_i])
                picked_indices.add(idx_i)
                if len(picked_sub) >= n_local_target:
                    break

        chosen: list[tuple[int, ...]] = list(global_cands)
        non_sub = [d for d in range(self.dim) if d not in set(sub_list)]

        for sub_vec in picked_sub:
            for _ in range(8):
                full = [0] * self.dim
                for j, pin_idx in enumerate(sub_list):
                    full[pin_idx] = int(sub_vec[j])
                for d in non_sub:
                    lvls = self.allowed_levels[d]
                    full[d] = int(lvls[int(rng.integers(0, len(lvls)))])
                cand = tuple(full)
                if cand in batch_seen:
                    continue
                if validator is not None and not validator(cand):
                    continue
                batch_seen.add(cand)
                chosen.append(cand)
                break

        while len(chosen) < self.batch_size:
            extra = self._pool.next_unique(batch_seen, validator=validator)
            if extra is None:
                break
            batch_seen.add(extra)
            chosen.append(extra)

        self._queue.extend(chosen)

    def snapshot_model(self) -> SurrogateSnapshot:
        """Return frozen snapshot carrying the active subspace ARD GP when fitted."""
        if self._gp_model is not None and self._active_subspace and self.has_both_classes():
            sub_list = list(self._active_subspace)
            return SurrogateSnapshot(
                model=self._model,
                prevalence=self.prevalence(),
                has_both_classes=True,
                model_revision=self.model_revision,
                gp_model=self._gp_model,
                subspace_indices=self._active_subspace,
                scale_low=self._pin_low[sub_list].copy(),
                scale_span=self._pin_span[sub_list].copy(),
            )
        return super().snapshot_model()
