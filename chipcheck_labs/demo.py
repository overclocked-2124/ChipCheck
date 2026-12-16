from time import perf_counter

import numpy as np

from reconstruction import Campaign, evaluate
from simulator import PINS, SyntheticChip

DEMO_SEED = 42
DEMO_PROFILE = "Disconnected"
DEMO_BUDGET = 200


def benchmark(profile, axes, anchors, seed, budget):
    observe = SyntheticChip(profile, axes, seed).slice_oracle(anchors)
    rows = []
    for strategy in ("Adaptive", "Uniform random"):
        start = perf_counter()
        campaign = Campaign(seed, strategy)
        while len(campaign.x) < budget:
            campaign.advance(observe, min(8, budget-len(campaign.x)))
        failures = np.flatnonzero(campaign.y)
        rows.append({
            "Strategy": strategy, "Tests": len(campaign.x), "Failures": len(failures),
            "First failure": int(failures[0])+1 if len(failures) else None,
            "Search time (s)": perf_counter()-start,
            **evaluate(campaign.model, observe, 2**32-1-seed),
        })
    return rows


if __name__ == "__main__":
    from pathlib import Path

    axes = PINS[:3]
    anchors = dict.fromkeys(PINS, 1.65)
    oracle = SyntheticChip(DEMO_PROFILE, axes, DEMO_SEED).slice_oracle(anchors)
    campaign = Campaign(DEMO_SEED, "Adaptive")
    while len(campaign.x) < DEMO_BUDGET:
        campaign.advance(oracle, min(8, DEMO_BUDGET-len(campaign.x)))
    np.savez_compressed(Path(__file__).with_name("demo.npz"), x=campaign.x, y=campaign.y)
