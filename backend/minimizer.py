"""Anchor confirmation replay and delta-debugging pin reduction (ML-04)."""

from __future__ import annotations

import math
from typing import Any, Callable, Optional, Sequence

import numpy as np

from backend.planners.base import Observation
from chipcheck.models import OracleOutcome

DispatchFn = Callable[[str, tuple[int, ...], Optional[int]], Optional[dict[str, Any]]]


def wilson_interval(k: int, n: int, z: float = 1.96) -> tuple[float, float]:
    """Compute a Wilson score confidence interval for k successes out of n trials."""
    if n <= 0:
        return (0.0, 1.0)
    p = k / n
    z2 = z * z
    denom = 1.0 + z2 / n
    center = (p + z2 / (2.0 * n)) / denom
    half = (z / denom) * math.sqrt((p * (1.0 - p) + z2 / (4.0 * n)) / n)
    return (max(0.0, round(center - half, 6)), min(1.0, round(center + half, 6)))


def _order_changed_indices(
    changed: list[int],
    pin_names: Sequence[str],
    pin_ranking: Optional[list[dict[str, Any]]],
    reduction_order: str,
    seed: int,
) -> list[int]:
    if reduction_order == "ranked" and pin_ranking:
        score_by_pin = {entry["pin"]: float(entry["mean_ap_drop"]) for entry in pin_ranking}
        # Lowest-ranked (smallest AP drop) first so distractors are restored earliest.
        return sorted(changed, key=lambda idx: (score_by_pin.get(pin_names[idx], 0.0), idx))
    if reduction_order == "random":
        rng = np.random.default_rng(int(seed) + 991)
        perm = rng.permutation(len(changed))
        return [changed[int(k)] for k in perm]
    return list(changed)


def run_confirmation_and_reduction(
    anchor_codes: tuple[int, ...],
    anchor_id: int,
    pin_names: Sequence[str],
    observations: Sequence[Observation],
    dispatch: DispatchFn,
    confirmation_replays: int = 3,
    pin_ranking: Optional[list[dict[str, Any]]] = None,
    reduction_order: str = "ranked",
    seed: int = 42,
    max_reduction_calls: Optional[int] = None,
    intermittent_replays: int = 10,
) -> dict[str, Any]:
    """Confirm a failing anchor and minimize it to a 1-minimal failing pattern."""
    dim = len(pin_names)
    anchor_tuple = tuple(int(c) for c in anchor_codes)

    def unavailable(status: str = "unavailable", **extra: Any) -> dict[str, Any]:
        base = {
            "status": status,
            "anchor_id": anchor_id,
            "reference_id": None,
            "reduced_id": None,
            "retained_pins": None,
            "replay_ids": [],
            "removals": [],
            "failures": 0,
            "valid_replays": 0,
            "wilson_interval": None,
            "reduced_codes": None,
            "reference_codes": None,
        }
        base.update(extra)
        return base

    # ------------------------------------------------------------------
    # Step A: Replay anchor from reset state to check determinism
    # ------------------------------------------------------------------
    n_confirm = max(1, int(confirmation_replays))
    replay_ids: list[int] = []
    failures = 0
    valid_replays = 0
    truncated = False

    for _ in range(n_confirm):
        rec = dispatch("confirm", anchor_tuple, anchor_id)
        if rec is None:
            truncated = True
            break
        outcome = rec["outcome"]
        if outcome == OracleOutcome.DUT_FAILURE:
            valid_replays += 1
            failures += 1
            replay_ids.append(int(rec["experiment_id"]))
        elif outcome == OracleOutcome.PASS:
            valid_replays += 1
            replay_ids.append(int(rec["experiment_id"]))

    if valid_replays == 0:
        return unavailable("unavailable")

    if failures < valid_replays:
        # Intermittent or unconfirmed failure: expand replay count up to intermittent_replays
        target_intermittent = max(valid_replays, int(intermittent_replays))
        while valid_replays < target_intermittent:
            rec = dispatch("confirm", anchor_tuple, anchor_id)
            if rec is None:
                break
            outcome = rec["outcome"]
            if outcome in (OracleOutcome.DUT_FAILURE, OracleOutcome.PASS):
                valid_replays += 1
                replay_ids.append(int(rec["experiment_id"]))
                if outcome == OracleOutcome.DUT_FAILURE:
                    failures += 1
        lo, hi = wilson_interval(failures, valid_replays)
        return unavailable(
            "intermittent",
            replay_ids=replay_ids,
            failures=failures,
            valid_replays=valid_replays,
            wilson_interval=[lo, hi],
        )

    if truncated:
        return unavailable(
            "partial",
            replay_ids=replay_ids,
            failures=failures,
            valid_replays=valid_replays,
        )

    # ------------------------------------------------------------------
    # Step B: Establish a verified passing reference vector
    # ------------------------------------------------------------------
    reduction_calls_used = 0

    def dispatch_reduce(codes: tuple[int, ...]) -> Optional[dict[str, Any]]:
        nonlocal reduction_calls_used
        if max_reduction_calls is not None and reduction_calls_used >= max_reduction_calls:
            return None
        rec = dispatch("reduce", codes, None)
        if rec is not None:
            reduction_calls_used += 1
        return rec

    zero_ref = tuple([0] * dim)
    ref_codes: Optional[tuple[int, ...]] = None
    reference_id: Optional[int] = None

    zero_seen_outcome: Optional[bool] = None
    for obs in observations:
        if obs.codes == zero_ref:
            zero_seen_outcome = obs.failed
            if not obs.failed:
                ref_codes = zero_ref
                reference_id = obs.experiment_id
            break

    if ref_codes is None and zero_seen_outcome is None:
        rec = dispatch_reduce(zero_ref)
        if rec is not None and rec["outcome"] == OracleOutcome.PASS:
            ref_codes = zero_ref
            reference_id = int(rec["experiment_id"])

    if ref_codes is None:
        for obs in observations:
            if not obs.failed:
                ref_codes = obs.codes
                reference_id = obs.experiment_id
                break

    if ref_codes is None:
        return unavailable(
            "partial",
            replay_ids=replay_ids,
            failures=failures,
            valid_replays=valid_replays,
        )

    # ------------------------------------------------------------------
    # Step C: Delta-debugging group restoration
    # ------------------------------------------------------------------
    current = list(anchor_tuple)
    changed = [i for i in range(dim) if current[i] != ref_codes[i]]
    changed = _order_changed_indices(changed, pin_names, pin_ranking, reduction_order, seed)

    probe_cache: dict[tuple[int, ...], OracleOutcome] = {}

    def probe_vector(codes_tuple: tuple[int, ...]) -> Optional[OracleOutcome]:
        if codes_tuple in probe_cache:
            return probe_cache[codes_tuple]
        rec = dispatch_reduce(codes_tuple)
        if rec is None:
            return None
        outcome = rec["outcome"]
        if outcome in (OracleOutcome.PASS, OracleOutcome.DUT_FAILURE):
            probe_cache[codes_tuple] = outcome
        return outcome

    chunk_size = max(1, len(changed) // 2)
    while len(changed) > 1 and chunk_size >= 2 and not truncated:
        pos = 0
        while pos < len(changed):
            chunk = changed[pos : pos + chunk_size]
            if not chunk:
                break
            candidate = list(current)
            for idx in chunk:
                candidate[idx] = ref_codes[idx]
            outcome = probe_vector(tuple(candidate))
            if outcome is None:
                truncated = True
                break
            if outcome == OracleOutcome.DUT_FAILURE:
                current = candidate
                chunk_set = set(chunk)
                changed = [idx for idx in changed if idx not in chunk_set]
                # Do not advance `pos` because `changed` shrank at `pos`.
            else:
                pos += chunk_size
        chunk_size //= 2

    # ------------------------------------------------------------------
    # Step D: 1-minimal individual pass (restart after each successful removal)
    # ------------------------------------------------------------------
    final_removals: list[dict[str, Any]] = []
    inconclusive_in_pass = False

    while changed and not truncated:
        pass_removals: list[dict[str, Any]] = []
        removed_any = False
        inconclusive_in_pass = False

        for idx in list(changed):
            probe = list(current)
            probe[idx] = ref_codes[idx]
            rec = dispatch_reduce(tuple(probe))
            if rec is None:
                truncated = True
                break
            outcome = rec["outcome"]
            pass_removals.append({
                "pin": str(pin_names[idx]),
                "experiment_id": int(rec["experiment_id"]),
                "outcome": outcome.value,
            })
            if outcome == OracleOutcome.DUT_FAILURE:
                current[idx] = ref_codes[idx]
                changed.remove(idx)
                removed_any = True
                break
            if outcome != OracleOutcome.PASS:
                inconclusive_in_pass = True

        if truncated:
            final_removals = pass_removals
            break
        if not removed_any:
            final_removals = pass_removals
            break

    # ------------------------------------------------------------------
    # Step E: Final confirmation replay of the reduced vector
    # ------------------------------------------------------------------
    reduced_tuple = tuple(current)
    retained_pins = [str(pin_names[i]) for i in range(dim) if reduced_tuple[i] != ref_codes[i]]
    reduced_id: Optional[int] = None
    verified_reduced = False

    if not truncated:
        verify_rec = dispatch("verify", reduced_tuple, anchor_id)
        if verify_rec is not None:
            reduced_id = int(verify_rec["experiment_id"])
            verified_reduced = verify_rec["outcome"] == OracleOutcome.DUT_FAILURE

    all_removals_passed = (
        len(final_removals) == len(changed)
        and all(item["outcome"] == OracleOutcome.PASS.value for item in final_removals)
    )
    is_one_minimal = (
        not truncated
        and not inconclusive_in_pass
        and verified_reduced
        and len(retained_pins) > 0
        and all_removals_passed
    )

    return {
        "status": "one_minimal" if is_one_minimal else "partial",
        "anchor_id": anchor_id,
        "reference_id": reference_id,
        "reduced_id": reduced_id,
        "retained_pins": retained_pins,
        "replay_ids": replay_ids,
        "removals": final_removals,
        "failures": failures,
        "valid_replays": valid_replays,
        "wilson_interval": None,
        "reduced_codes": list(reduced_tuple),
        "reference_codes": list(ref_codes),
    }
