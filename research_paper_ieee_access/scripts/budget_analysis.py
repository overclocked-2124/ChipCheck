"""Derive prefix discovery curves and paired differences from the saved campaigns."""
import csv
from pathlib import Path
from statistics import mean

import matplotlib.pyplot as plt

root = Path(__file__).resolve().parents[1]
with (root / "data/trials.csv").open() as stream:
    trials = list(csv.DictReader(stream))
budgets = [5, 10, 20, 40, 60]
table = []
fig, axes = plt.subplots(2, 1, figsize=(3.45, 3.3), sharex=True, layout="constrained")
for d in [4, 10, 17, 20]:
    times = {}
    for planner in ["random", "tpe"]:
        rows = sorted((r for r in trials if int(r["d"]) == d and r["planner"] == planner),
                      key=lambda r: int(r["seed"]))
        times[planner] = [int(r["first"]) for r in rows]
        hits = [sum(0 < t <= budget for t in times[planner]) for budget in budgets]
        table.append(" & ".join(map(str, [d, planner.upper(), *hits])) + r"\\")
    if d in [17, 20]:
        ax = axes[int(d == 20)]
        delta = [(t or 60) - (r or 60) for t, r in zip(times["tpe"], times["random"])]
        ax.axhline(0, color="gray", lw=.8)
        ax.vlines(range(12), 0, delta, color="black")
        ax.scatter(range(12), delta, c="black", s=13)
        ax.set(title=f"{d} inputs", ylabel="Call difference", ylim=(-42, 34))
        print(d, "mean paired difference", mean(delta))
axes[-1].set(xlabel="Paired seed", xticks=range(12))
fig.savefig(root / "figures/paired_cost.pdf")
plt.close(fig)
(root / "sections/tab_prefix.tex").write_text(
    r"\begin{table}[tb]\caption{Cumulative discoveries among twelve seeds at selected prefixes of the sixty-proposal runs}\label{tab:prefix}\centering\small\begin{tabular}{llrrrrr}\hline Inputs & Planner & 5 & 10 & 20 & 40 & 60\\\hline" + "\n" +
    "\n".join(table) + "\n" + r"\hline\end{tabular}\end{table}")
print("\n".join(table))

