"""Build the ML-benchmark LaTeX tables from data/ml/planner_comparison_raw.csv.

Reads the raw per-run CSV written by scripts/benchmark_planners.py on branch
sumukha-vf-ml (commit c6cd0ba) and writes LaTeX fragments into sections/.
Standard library plus NumPy only. Run from the paper directory:
    python scripts/ml_exhibits.py
"""
import csv
import json
from collections import defaultdict
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
RAW = ROOT / "data/ml/planner_comparison_raw.csv"
OUT = ROOT / "sections"
PLANNERS = ["random", "tpe", "sobol", "local", "extra_trees", "subspace_gp"]
ACTIVE = PLANNERS[2:]
LABEL = {"random": "Random", "tpe": "TPE", "sobol": "Sobol", "local": "Local",
         "extra_trees": "ET", "subspace_gp": "SGP"}
FAMILIES = ["S0", "S1", "S2", "S3", "S4", "S5"]
BUDGETS = [100, 250]

rows = list(csv.DictReader(RAW.open()))
for r in rows:
    r["budget"] = int(r["budget"])
    r["instance_index"] = int(r["instance_index"])
by = defaultdict(list)
for r in rows:
    by[(r["family"], r["budget"], r["planner"])].append(r)
for k in by:
    by[k].sort(key=lambda r: r["instance_index"])


def col(f, b, p, key, cast=float):
    return np.array([cast(r[key]) for r in by[(f, b, p)] if r[key] != ""])


def paired_boot(f, b, a, c, key, n=10000, seed=42):
    """Mean paired difference a - c with a percentile bootstrap interval over instances."""
    xa = np.array([float(r[key]) for r in by[(f, b, a)]])
    xc = np.array([float(r[key]) for r in by[(f, b, c)]])
    d = xa - xc
    rng = np.random.default_rng(seed)
    means = rng.choice(d, size=(n, len(d)), replace=True).mean(axis=1)
    lo, hi = np.quantile(means, [0.025, 0.975])
    return float(d.mean()), float(lo), float(hi)


def pct(x):
    return f"{100 * x:.0f}"


facts = {}

# ---- Table: discovery rate and mean calls to first hit (budget 250) -------------
def tab_discovery():
    lines = [r"\begin{table*}[tb]\caption{Discovery under a 250-call budget: percentage of 20 profiles with a failure found, and mean calls to the first failure with misses counted at the budget}\label{tab:mldisc}\centering\small\setlength{\tabcolsep}{3pt}",
             r"\begin{tabular}{l" + "c" * len(PLANNERS) + r"}\hline Family & " + " & ".join(LABEL[p] for p in PLANNERS) + r"\\\hline"]
    for f in FAMILIES:
        cells = []
        for p in PLANNERS:
            d = col(f, 250, p, "discovered")
            c = col(f, 250, p, "calls_to_first_hit_censored")
            cells.append(f"{pct(d.mean())}\\% / {c.mean():.1f}")
            facts[f"disc_{f}_{p}"] = (float(d.mean()), float(c.mean()))
        lines.append(f"{f} & " + " & ".join(cells) + r"\\")
    lines.append(r"\hline\end{tabular}\end{table*}")
    (OUT / "tab_ml_discovery.tex").write_text("\n".join(lines) + "\n")


# ---- Table: S1 exact recovery and S3 both islands -------------------------------
def tab_recovery():
    lines = [r"\begin{table}[tb]\caption{Pattern recovery out of 20 profiles. S1: the reported pins equal the three planted pins. S3: both disjoint regions were observed failing. Random and TPE use the legacy box-localization path}\label{tab:mlrec}\centering\small\setlength{\tabcolsep}{3pt}",
             r"\begin{tabular}{llcccccc}\hline Metric & Budget & " + " & ".join(LABEL[p] for p in PLANNERS) + r"\\\hline"]
    for name, f, key in [("S1 exact", "S1", "exact_pin_recovery"), ("S3 both", "S3", "s3_both_islands")]:
        for b in BUDGETS:
            vals = [int(col(f, b, p, key, int).sum()) for p in PLANNERS]
            for p, v in zip(PLANNERS, vals):
                facts[f"{key}_{b}_{p}"] = v
            lines.append(f"{name} & {b} & " + " & ".join(str(v) for v in vals) + r"\\")
    lines.append(r"\hline\end{tabular}\end{table}")
    (OUT / "tab_ml_recovery.tex").write_text("\n".join(lines) + "\n")


# ---- Table: held-out AP -----------------------------------------------------------
def tab_ap():
    lines = [r"\begin{table}[tb]\caption{Mean held-out average precision on 4,096 fresh uniform vectors per profile. Random and TPE do not return a model and are omitted. Base rates are in the text}\label{tab:mlap}\centering\small\setlength{\tabcolsep}{4pt}",
             r"\begin{tabular}{llcccc}\hline Family & Budget & " + " & ".join(LABEL[p] for p in ACTIVE) + r"\\\hline"]
    for f in ["S0", "S1", "S2", "S3", "S4"]:
        for b in BUDGETS:
            vals = []
            for p in ACTIVE:
                a = col(f, b, p, "eval_ap")
                vals.append(float(a.mean()))
                facts[f"ap_{f}_{b}_{p}"] = float(a.mean()) if len(a) else None
            best = max(vals)
            cells = [(r"\textbf{%.3f}" % v if abs(v - best) < 1e-12 else "%.3f" % v) for v in vals]
            lines.append(f"{f} & {b} & " + " & ".join(cells) + r"\\")
    lines.append(r"\hline\end{tabular}\end{table}")
    (OUT / "tab_ml_ap.tex").write_text("\n".join(lines) + "\n")


# ---- Table: paired differences -----------------------------------------------------
PAIRS = [
    ("S1 exact pins", "S1", "exact_pin_recovery", "local", "sobol"),
    ("S1 exact pins", "S1", "exact_pin_recovery", "subspace_gp", "local"),
    ("S1 exact pins", "S1", "exact_pin_recovery", "extra_trees", "local"),
    ("S1 exact pins", "S1", "exact_pin_recovery", "subspace_gp", "tpe"),
    ("S1 AP", "S1", "eval_ap", "subspace_gp", "local"),
    ("S1 AP", "S1", "eval_ap", "subspace_gp", "extra_trees"),
    ("S2 AP", "S2", "eval_ap", "subspace_gp", "extra_trees"),
    ("S3 AP", "S3", "eval_ap", "subspace_gp", "local"),
    ("S3 AP", "S3", "eval_ap", "subspace_gp", "extra_trees"),
    ("S4 AP", "S4", "eval_ap", "subspace_gp", "local"),
    ("S4 AP", "S4", "eval_ap", "subspace_gp", "extra_trees"),
]


def tab_pairs():
    lines = [r"\begin{table*}[tb]\caption{Paired differences between planners with unadjusted 95\% bootstrap intervals (10,000 resamples over 20 profiles). Positive values favor the first planner}\label{tab:mlpair}\centering\small\setlength{\tabcolsep}{3pt}",
             r"\begin{tabular}{llrr}\hline Measure & Comparison & Budget 100 & Budget 250\\\hline"]
    for name, f, key, a, c in PAIRS:
        cells = []
        for b in BUDGETS:
            m, lo, hi = paired_boot(f, b, a, c, key)
            facts[f"pair_{f}_{key}_{a}_{c}_{b}"] = (m, lo, hi)
            cells.append(f"${m:+.3f}$ [{lo:+.3f}, {hi:+.3f}]")
        lines.append(f"{name} & {LABEL[a]} $-$ {LABEL[c]} & " + " & ".join(cells) + r"\\")
    lines.append(r"\hline\end{tabular}\end{table*}")
    (OUT / "tab_ml_pairs.tex").write_text("\n".join(lines) + "\n")


# ---- Table: wall time ----------------------------------------------------------------
def tab_cost():
    lines = [r"\begin{table}[tb]\caption{Mean wall time per campaign in seconds at a 250-call budget, over S0--S4 (100 campaigns per planner)}\label{tab:mlcost}\centering\small",
             r"\begin{tabular}{lc}\hline Planner & Wall time (s)\\\hline"]
    for p in PLANNERS:
        w = np.concatenate([col(f, 250, p, "wall_ms") for f in FAMILIES[:5]]) / 1000.0
        facts[f"wall_{p}"] = float(w.mean())
        lines.append(f"{LABEL[p]} & {w.mean():.2f}\\\\")
    lines.append(r"\hline\end{tabular}\end{table}")
    (OUT / "tab_ml_cost.tex").write_text("\n".join(lines) + "\n")


if __name__ == "__main__":
    tab_discovery(); tab_recovery(); tab_ap(); tab_pairs(); tab_cost()
    (ROOT / "data/ml/derived_facts.json").write_text(json.dumps(facts, indent=1, default=str))
    print("wrote", len(facts), "facts")
    for k in sorted(facts):
        if k.startswith("pair_"):
            print(k, tuple(round(x, 3) for x in facts[k]))
