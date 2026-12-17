"""Check every ML-benchmark statistic quoted in the paper against data/ml.

Run from the paper directory after scripts/ml_exhibits.py:
    python scripts/verify_ml_results.py
"""
import csv
import json
import re
from collections import Counter
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
rows = list(csv.DictReader((ROOT / "data/ml/planner_comparison_raw.csv").open()))
manifest = json.loads((ROOT / "data/ml/manifest.json").read_text())
summary = (ROOT / "data/ml/summary.md").read_text()
facts = json.loads((ROOT / "data/ml/derived_facts.json").read_text())
for r in rows:
    r["budget"] = int(r["budget"])
    r["instance_index"] = int(r["instance_index"])


def sel(f=None, b=None, p=None):
    return [r for r in rows if (f is None or r["family"] == f) and (b is None or r["budget"] == b) and (p is None or r["planner"] == p)]


def close(a, b, tol=0.0006):
    assert abs(a - b) <= tol, (a, b)


# design and environment
assert len(rows) == 1440 == manifest["total_runs"]
assert manifest["profiles_per_family"] == 20 and manifest["budgets"] == [100, 250]
assert (manifest["python"], manifest["numpy"], manifest["scipy"], manifest["scikit_learn"]) == ("3.12.13", "2.5.4", "1.18.1", "1.9.1")
assert manifest["peak_rss_mb"] == 375.04
assert Counter(r["planner"] for r in rows) == {p: 240 for p in ["random", "tpe", "sobol", "local", "extra_trees", "subspace_gp"]}

ACTIVE = ["sobol", "local", "extra_trees", "subspace_gp"]

# discovery: all planners 20/20 in S0, S2, S3, S4 at 250; S1 active 19/20; S5 none
for f in ["S0", "S2", "S3", "S4"]:
    for p in ["random", "tpe"] + ACTIVE:
        assert sum(int(r["discovered"]) for r in sel(f, 250, p)) == 20
for p in ACTIVE:
    assert sum(int(r["discovered"]) for r in sel("S1", 250, p)) == 19
    assert [r["instance_index"] for r in sel("S1", 250, p) if r["discovered"] == "0"] == [19]
    assert [r["instance_index"] for r in sel("S1", 100, p) if r["discovered"] == "0"] == [19]
for p in ["random", "tpe"]:
    assert sum(int(r["discovered"]) for r in sel("S1", 250, p)) == 20
# identical discovery statistics among active planners
for f in ["S0", "S1", "S2", "S3", "S4"]:
    for b in (100, 250):
        vals = {tuple(int(r["calls_to_first_hit_censored"]) for r in sel(f, b, p)) for p in ACTIVE}
        assert len(vals) == 1, (f, b)
# quoted means
close(np.mean([int(r["calls_to_first_hit_censored"]) for r in sel("S0", 250, "random")]), 24.1, 0.06)
close(np.mean([int(r["calls_to_first_hit_censored"]) for r in sel("S0", 250, "sobol")]), 28.2, 0.06)
close(np.mean([int(r["calls_to_first_hit_censored"]) for r in sel("S4", 250, "sobol")]), 24.0, 0.06)
close(np.mean([int(r["calls_to_first_hit_censored"]) for r in sel("S4", 250, "random")]), 50.4, 0.06)
close(np.mean([int(r["calls_to_first_hit_censored"]) for r in sel("S4", 250, "tpe")]), 48.4, 0.06)
assert sum(r["discovered"] == "0" for r in sel("S4", 100, "random")) == 2
assert sum(r["discovered"] == "0" for r in sel("S4", 100, "tpe")) == 4
assert all(r["discovered"] == "1" for p in ACTIVE for r in sel("S4", 100, p))
# S5: no false alarm, no reduction across 240 campaigns
s5 = sel("S5")
assert len(s5) == 240 and sum(int(r["false_alarm"]) for r in s5) == 0 and {r["reduction_status"] for r in s5} == {"none"}

# S1 exact recovery
exp = {100: dict(random=13, tpe=10, sobol=4, local=16, extra_trees=16, subspace_gp=15),
       250: dict(random=20, tpe=20, sobol=19, local=19, extra_trees=19, subspace_gp=19)}
for b in exp:
    for p, v in exp[b].items():
        assert sum(int(r["exact_pin_recovery"]) for r in sel("S1", b, p)) == v, (b, p)
# S1 reduction status
assert Counter(r["reduction_status"] for r in sel("S1", 100, "sobol"))["partial"] == 15
assert Counter(r["reduction_status"] for r in sel("S1", 100, "local"))["partial"] == 3
# S3 both regions
for b in (100, 250):
    for p in ACTIVE:
        assert sum(int(r["s3_both_islands"]) for r in sel("S3", b, p)) == 20
    for p in ["random", "tpe"]:
        assert sum(int(r["s3_both_islands"]) for r in sel("S3", b, p)) == 0
# S4 statuses at 250
s4 = {p: Counter(r["reduction_status"] for r in sel("S4", 250, p)) for p in ACTIVE}
assert s4["subspace_gp"]["one_minimal"] == 12 and s4["extra_trees"]["one_minimal"] == 6
assert s4["local"]["one_minimal"] == 10 and s4["sobol"]["one_minimal"] == 11
assert (s4["subspace_gp"]["intermittent"], s4["extra_trees"]["intermittent"], s4["local"]["intermittent"], s4["sobol"]["intermittent"]) == (7, 13, 10, 8)

# held-out AP means quoted in the text
ap = lambda f, b, p: np.mean([float(r["eval_ap"]) for r in sel(f, b, p) if r["eval_ap"] != ""])
for (f, p, v) in [("S1", "subspace_gp", .874), ("S1", "local", .325), ("S1", "extra_trees", .464), ("S3", "subspace_gp", .983),
                  ("S3", "local", .356), ("S3", "extra_trees", .426), ("S4", "subspace_gp", .847), ("S4", "local", .293),
                  ("S4", "extra_trees", .386), ("S0", "subspace_gp", .082)]:
    close(ap(f, 250, p), v)

# paired differences quoted in the text
quoted = {
    ("S1", "exact_pin_recovery", "local", "sobol", 100): (0.600, 0.400, 0.800),
    ("S1", "exact_pin_recovery", "subspace_gp", "local", 100): (-0.050, -0.200, 0.100),
    ("S1", "exact_pin_recovery", "extra_trees", "local", 100): (0.0, -0.200, 0.200),
    ("S1", "exact_pin_recovery", "subspace_gp", "tpe", 100): (0.250, 0.0, 0.500),
    ("S1", "exact_pin_recovery", "subspace_gp", "tpe", 250): (-0.050, -0.150, 0.0),
    ("S1", "exact_pin_recovery", "subspace_gp", "local", 250): (0.0, 0.0, 0.0),
    ("S1", "eval_ap", "subspace_gp", "local", 250): (0.549, 0.468, 0.618),
    ("S1", "eval_ap", "subspace_gp", "extra_trees", 250): (0.410, 0.341, 0.471),
    ("S2", "eval_ap", "subspace_gp", "extra_trees", 250): (0.072, -0.012, 0.140),
    ("S2", "eval_ap", "subspace_gp", "extra_trees", 100): (0.074, -0.020, 0.165),
    ("S3", "eval_ap", "subspace_gp", "local", 250): (0.627, 0.604, 0.648),
    ("S3", "eval_ap", "subspace_gp", "extra_trees", 250): (0.557, 0.527, 0.585),
    ("S4", "eval_ap", "subspace_gp", "local", 250): (0.554, 0.489, 0.611),
    ("S4", "eval_ap", "subspace_gp", "extra_trees", 250): (0.461, 0.390, 0.526),
}
for (f, key, a, c, b), (m, lo, hi) in quoted.items():
    got = facts[f"pair_{f}_{key}_{a}_{c}_{b}"]
    if isinstance(got, str):
        got = [float(x) for x in re.findall(r"-?\d+\.?\d*(?:e-?\d+)?", got)]
    for x, y in zip(got, (m, lo, hi)):
        close(float(x), y, 0.0015)
# every AP interval claimed to exclude zero
for f in ("S1", "S3", "S4"):
    for b in (100, 250):
        for c in ("local", "extra_trees"):
            got = facts[f"pair_{f}_eval_ap_subspace_gp_{c}_{b}"]
            got = [float(x) for x in re.findall(r"-?\d+\.?\d*", got)] if isinstance(got, str) else got
            assert got[1] > 0, (f, b, c)
# summary.md agrees with the recomputed intervals (spot check)
assert "S1 Eval AP (subspace_gp - local):** +0.549 [+0.468, +0.618]" in summary
assert "ranked=19/20 (mean calls=216.6), random=19/20 (mean calls=226.9)" in summary

# cost
wall = lambda p: np.mean([float(r["wall_ms"]) for r in rows if r["planner"] == p and r["budget"] == 250 and r["family"] != "S5"]) / 1000
for p, v in [("random", .03), ("tpe", .42), ("sobol", .62), ("local", .69), ("extra_trees", 1.57), ("subspace_gp", 1.49)]:
    close(wall(p), v, 0.006)
fit50 = {p: np.mean([float(r["fit_ms_p50"]) for r in rows if r["planner"] == p and r["fit_ms_p50"] != ""]) for p in ACTIVE}
close(min(fit50.values()), 26.7, 0.06); close(max(fit50.values()), 35.4, 0.06)
close(max(float(r["fit_ms_p95"]) for r in rows if r["fit_ms_p95"] != ""), 136.8, 0.06)
close(max(float(r["ask_ms_p95"]) for r in rows if r["ask_ms_p95"] != ""), 61.8, 0.06)
print("All ML-benchmark statistics match data/ml.")
