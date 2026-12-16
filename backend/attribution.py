"""Grouped validation scoring and permutation-importance pin attribution."""

from __future__ import annotations

import warnings
from collections import defaultdict
from typing import Any, Optional, Sequence

import numpy as np
from sklearn.ensemble import ExtraTreesClassifier
from sklearn.gaussian_process import GaussianProcessRegressor
from sklearn.gaussian_process.kernels import ConstantKernel, Matern, WhiteKernel
from sklearn.inspection import permutation_importance
from sklearn.metrics import average_precision_score, brier_score_loss


def _grouped_train_val_split(
    X: np.ndarray,
    y: np.ndarray,
    seed: int,
) -> Optional[tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]]:
    """Split rows into grouped train/val folds so identical vectors never straddle folds."""
    if len(X) == 0 or len(y) == 0 or len(X) != len(y):
        return None
    X_arr = np.asarray(X, dtype=np.float32)
    y_arr = np.asarray(y, dtype=np.int64)

    groups: dict[tuple[int, ...], list[int]] = defaultdict(list)
    ordered_keys: list[tuple[int, ...]] = []
    for row_idx, row in enumerate(X_arr):
        key = tuple(int(round(float(v))) for v in row)
        if key not in groups:
            ordered_keys.append(key)
        groups[key].append(row_idx)

    pos_groups: list[tuple[int, ...]] = []
    neg_groups: list[tuple[int, ...]] = []
    for key in ordered_keys:
        idxs = groups[key]
        if float(y_arr[idxs].mean()) >= 0.5:
            pos_groups.append(key)
        else:
            neg_groups.append(key)

    if len(pos_groups) < 4 or len(neg_groups) < 4:
        return None

    rng = np.random.default_rng(int(seed))

    def split_class(cls_groups: list[tuple[int, ...]]) -> tuple[list[tuple[int, ...]], list[tuple[int, ...]]]:
        perm = rng.permutation(len(cls_groups))
        shuffled = [cls_groups[int(i)] for i in perm]
        n_val = max(2, int(round(0.30 * len(shuffled))))
        n_val = min(n_val, len(shuffled) - 2)
        return shuffled[n_val:], shuffled[:n_val]

    pos_train, pos_val = split_class(pos_groups)
    neg_train, neg_val = split_class(neg_groups)

    train_idx = [i for k in (pos_train + neg_train) for i in groups[k]]
    val_idx = [i for k in (pos_val + neg_val) for i in groups[k]]
    X_train, y_train = X_arr[train_idx], y_arr[train_idx]
    X_val, y_val = X_arr[val_idx], y_arr[val_idx]

    if len(np.unique(y_train)) < 2 or len(np.unique(y_val)) < 2:
        return None
    return X_train, y_train, X_val, y_val


def compute_pin_ranking(
    X: np.ndarray,
    y: np.ndarray,
    pin_names: Sequence[str],
    seed: int = 42,
    n_estimators: int = 48,
    n_repeats: int = 10,
) -> tuple[Optional[list[dict[str, Any]]], dict[str, Any]]:
    """Compute grouped-validation metrics and permutation-importance ranking."""
    empty_metrics: dict[str, Any] = {
        "validation_n": 0,
        "average_precision": None,
        "brier": None,
        "calibrated": False,
    }
    if len(X) == 0 or len(y) == 0 or len(X) != len(y):
        return None, empty_metrics

    X_arr = np.asarray(X, dtype=np.float32)
    if X_arr.ndim != 2 or X_arr.shape[1] != len(pin_names):
        raise ValueError("X shape does not match pin_names")

    split = _grouped_train_val_split(X_arr, y, seed=seed)
    if split is None:
        return None, empty_metrics
    X_train, y_train, X_val, y_val = split

    model = ExtraTreesClassifier(
        n_estimators=max(8, int(n_estimators)),
        random_state=int(seed),
        n_jobs=1,
    )
    model.fit(X_train, y_train)
    probs = model.predict_proba(X_val)[:, 1]

    ap = float(average_precision_score(y_val, probs))
    brier = float(brier_score_loss(y_val, probs))
    train_prev = float(y_train.mean())
    brier_const = float(np.mean((y_val - train_prev) ** 2))
    calibrated = bool(brier < brier_const and len(y_val) >= 20)

    perm_res = permutation_importance(
        model,
        X_val,
        y_val,
        scoring="average_precision",
        n_repeats=max(1, int(n_repeats)),
        random_state=int(seed),
        n_jobs=1,
    )

    ranking: list[dict[str, Any]] = []
    for col_idx, name in enumerate(pin_names):
        ranking.append({
            "pin": str(name),
            "mean_ap_drop": round(float(perm_res.importances_mean[col_idx]), 6),
            "std_ap_drop": round(float(perm_res.importances_std[col_idx]), 6),
            "validation_n": int(len(y_val)),
        })
    ranking.sort(key=lambda r: (-r["mean_ap_drop"], r["pin"]))

    metrics = {
        "validation_n": int(len(y_val)),
        "average_precision": round(ap, 6),
        "brier": round(brier, 6),
        "calibrated": calibrated,
    }
    return ranking, metrics


def evaluate_subspace_gp_validation(
    X: np.ndarray,
    y: np.ndarray,
    subspace_indices: Sequence[int],
    pin_low: np.ndarray,
    pin_span: np.ndarray,
    seed: int = 42,
) -> Optional[dict[str, Any]]:
    """Score an ARD Matérn-5/2 subspace GP on the grouped validation fold."""
    split = _grouped_train_val_split(X, y, seed=seed)
    if split is None or not subspace_indices:
        return None
    X_train, y_train, X_val, y_val = split
    sub_list = list(subspace_indices)
    k = len(sub_list)

    X_tr_sub = (X_train[:, sub_list].astype(np.float64) - pin_low[sub_list]) / pin_span[sub_list]
    X_va_sub = (X_val[:, sub_list].astype(np.float64) - pin_low[sub_list]) / pin_span[sub_list]

    from backend.planners.subspace_gp import _bounded_lbfgs

    kernel = (
        ConstantKernel(1.0, (0.05, 10.0))
        * Matern(length_scale=np.full(k, 0.35), length_scale_bounds=(0.05, 10.0), nu=2.5)
        + WhiteKernel(noise_level=0.02, noise_level_bounds=(1e-4, 0.5))
    )
    gp = GaussianProcessRegressor(
        kernel=kernel,
        optimizer=_bounded_lbfgs,
        normalize_y=True,
        random_state=int(seed),
        n_restarts_optimizer=0,
    )
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        gp.fit(X_tr_sub, y_train.astype(np.float64))
    mu, _ = gp.predict(X_va_sub, return_std=True)
    probs = np.clip(mu, 0.0, 1.0)

    ap = float(average_precision_score(y_val, probs))
    brier = float(brier_score_loss(y_val, probs))
    train_prev = float(y_train.mean())
    brier_const = float(np.mean((y_val - train_prev) ** 2))
    calibrated = bool(brier < brier_const and len(y_val) >= 20)
    return {
        "validation_n": int(len(y_val)),
        "average_precision": round(ap, 6),
        "brier": round(brier, 6),
        "calibrated": calibrated,
    }
