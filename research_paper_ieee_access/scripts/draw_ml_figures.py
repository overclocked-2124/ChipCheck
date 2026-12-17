"""Draw the paper's flowcharts (Graphviz) and result charts (Matplotlib) as vector PDFs.

Needs the Graphviz `dot` binary (cairo PDF output), Matplotlib and NumPy, plus the
Nimbus Roman or Liberation Serif font (Times metrics). Writes figures/flow_method.pdf,
figures/flow_ml.pdf, figures/ml_ap.pdf and figures/ml_s1.pdf. The charts read
data/ml/planner_comparison_raw.csv. Run from the paper directory:
    python scripts/draw_ml_figures.py
"""
import csv
import math
import subprocess
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
FIG = ROOT / "figures"
GV_FONT = "Liberation Serif"

# ---------------------------------------------------------------------------
# Graphviz flowcharts
# ---------------------------------------------------------------------------
GV_HEAD = f"""
graph [fontname="{GV_FONT}", fontsize=10, pad=0.08, splines=ortho, newrank=true, {{extra}}];
node  [fontname="{GV_FONT}", fontsize=10, shape=box, style="rounded,filled", fillcolor="white",
       color="#222222", penwidth=0.9, margin="0.10,0.06", height=0.42];
edge  [fontname="{GV_FONT}", fontsize=9, color="#222222", penwidth=0.9, arrowsize=0.65];
"""

TERM = 'shape=box, style="rounded,filled", fillcolor="#e6e6e6", penwidth=1.1'
DEC = 'shape=diamond, style="filled", fillcolor="#fff4d6", margin="0.02,0.02", width=1.35, height=0.8'
PROC = 'style="rounded,filled", fillcolor="white"'


def render(dot_src, name, size):
    out = FIG / f"{name}.pdf"
    src = dot_src.replace("{SIZE}", size)
    subprocess.run(["dot", "-Tpdf:cairo", "-o", str(out)], input=src, text=True, check=True)


def flow_ml():
    """Campaign-runner flowchart drawn with Matplotlib (explicit orthogonal routing)."""
    from matplotlib.patches import FancyBboxPatch, Polygon, Rectangle
    plt.rcParams.update({"font.family": "serif", "font.serif": ["Liberation Serif", "Nimbus Roman", "DejaVu Serif"],
                         "pdf.fonttype": 42, "axes.linewidth": 0})
    W, H = 515.0, 304.0
    fig = plt.figure(figsize=(W / 72, H / 72))
    ax = fig.add_axes([0, 0, 1, 1]); ax.set_xlim(0, W); ax.set_ylim(H, 0); ax.axis("off")
    LW, FS = 0.8, 6.9
    ax.add_patch(Rectangle((3, 3), W - 6, 168, fc="#f3f6fb", ec="#9aa7bd", lw=0.7, zorder=0))
    ax.add_patch(Rectangle((3, 180), 411, 121, fc="#f6f3fb", ec="#a99abd", lw=0.7, zorder=0))
    ax.text(9, 11, "Phase 1: explore and map (every dispatch passes one guarded path)", fontsize=7, style="italic", va="center")
    ax.text(9, 188, "Phase 2: confirm and reduce", fontsize=7, style="italic", va="center")

    def box(cx, cy, w, h, text, kind="proc"):
        if kind == "dec":
            ax.add_patch(Polygon([(cx, cy - h / 2), (cx + w / 2, cy), (cx, cy + h / 2), (cx - w / 2, cy)], closed=True,
                                 fc="#fff4d6", ec="black", lw=LW, zorder=2))
        else:
            ax.add_patch(FancyBboxPatch((cx - w / 2, cy - h / 2), w, h, boxstyle="round,pad=0,rounding_size=4",
                                        fc="#e6e6e6" if kind == "term" else "white", ec="black", lw=LW, zorder=2))
        ax.text(cx, cy, text, ha="center", va="center", fontsize=FS, linespacing=1.15, zorder=3)
        return dict(n=(cx, cy - h / 2), s=(cx, cy + h / 2), e=(cx + w / 2, cy), w=(cx - w / 2, cy), cx=cx, cy=cy, W=w, H=h)

    def arrow(pts, label=None, at=None, ha="center"):
        xs, ys = zip(*pts)
        if len(pts) > 2:
            ax.plot(xs[:-1], ys[:-1], color="black", lw=LW, solid_capstyle="butt", zorder=1)
        ax.annotate("", xy=pts[-1], xytext=pts[-2], zorder=1,
                    arrowprops=dict(arrowstyle="-|>,head_length=0.35,head_width=0.16", color="black", lw=LW, shrinkA=0, shrinkB=0))
        if label:
            ax.text(at[0], at[1], label, fontsize=6.6, ha=ha, va="center", zorder=4,
                    bbox=dict(fc="white", ec="none", pad=0.6, alpha=0.9))

    c = [52, 150, 247, 344, 452]
    r = [56, 126, 222, 276]
    pw, ph, dw, dh = 82, 46, 96, 56
    n1 = box(c[0], r[0], pw, ph, "1  Split budget\n250 calls: 200 explore,\n5 confirm, 40 reduce,\n5 verify", "term")
    n2 = box(c[1], r[0], pw, ph, "2  Planner proposes\none candidate (32 Sobol\nstartup, then batches\nof 16)")
    n3 = box(c[2], r[0], pw, ph, "3  Safety check,\nthen atomic\nreservation of\none call")
    n4 = box(c[3], r[0], pw, ph, "4  Execute once,\npersist the record,\noracle verdict")
    n5 = box(c[4], r[0], dw, dh, "5  PASS or\nFAIL?", "dec")
    n6 = box(c[4], r[1], pw + 14, ph + 2, "6  Update planner,\nvalid labels only\n(SGP: early confirm and\nreduce at first failure)")
    n7 = box(c[3], r[1], dw + 14, dh + 6, "7  Anchor found and\nexplore budget used?", "dec")
    n8 = box(c[3], r[2], pw, ph, "8  Replay the anchor\nfrom a reset state,\n3 times")
    n9 = box(c[2], r[2], dw, dh, "9  All replays\nfail?", "dec")
    n10 = box(c[1], r[2], pw, ph, "10  Passing reference;\nrank pins by permu-\ntation importance")
    n11 = box(c[0], r[2], pw, ph, "11  Delta debugging:\nrestore pin groups,\nthen each single pin")
    ni = box(c[2], r[3], pw + 22, 36, "Intermittent: up to 10 replays;\nWilson interval; abstain")
    ne = box(c[0], r[3], pw + 8, 36, "Publish snapshot: 1-minimal\npins, ranking, model", "term")
    arrow([n1["e"], n2["w"]]); arrow([n2["e"], n3["w"]]); arrow([n3["e"], n4["w"]]); arrow([n4["e"], n5["w"]])
    arrow([n5["s"], n6["n"]], "valid", (c[4] + 15, (n5["s"][1] + n6["n"][1]) / 2), ha="left")
    ytop = 23
    arrow([n5["n"], (c[4], ytop), (c[1], ytop), n2["n"]], "invalid or inconclusive: excluded from training, still counted", ((c[4] + c[1]) / 2, ytop))
    arrow([n6["w"], n7["e"]])
    arrow([n7["w"], (c[1], r[1]), n2["s"]], "no", (c[3] - 70, r[1] - 7))
    arrow([n7["s"], n8["n"]], "yes", (c[3] + 12, (n7["s"][1] + n8["n"][1]) / 2), ha="left")
    arrow([n8["w"], n9["e"]])
    arrow([n9["w"], n10["e"]], "yes", (n9["w"][0] - 3, r[2] - 15))
    arrow([n9["s"], ni["n"]], "no", (c[2] + 10, (n9["s"][1] + ni["n"][1]) / 2), ha="left")
    arrow([n10["w"], n11["e"]]); arrow([n11["s"], ne["n"]]); arrow([ni["w"], ne["e"]])
    fig.savefig(FIG / "flow_ml.pdf"); plt.close(fig)


def flow_method():
    dot = "digraph G {\n" + GV_HEAD.replace("{extra}", 'rankdir=TB, nodesep=0.18, ranksep=0.28, size="{SIZE}"') + f"""
node [width=2.55, fontsize=9];
g0 [label="1  Hidden profile generator\\nfamilies S0 to S5; 20 seeded variants each", {PROC}];
g1 [label="2  Blind executor\\nplanner sees only valid pass or fail labels;\\nplanted rule and pin set stay hidden", {PROC}];
g2 [label="3  Planner  ×  budget\\nrandom, TPE (legacy); Sobol, local,\\nExtra Trees, subspace GP; 100 or 250 calls", {PROC}];
g3 [label="4  Campaign\\nexplore and map  →  confirm  →  reduce\\nto a 1-minimal pattern  →  snapshot", {PROC}];
node [width=0.8, margin="0.03,0.03", fontsize=8];
m0 [label="Search\\ndiscovery rate,\\ncalls to first\\nfailure", style="rounded,filled", fillcolor="#eef5ee"];
m1 [label="Pattern\\nexact pins (S1),\\nboth regions (S3),\\nfalse alarm (S5)", style="rounded,filled", fillcolor="#eef5ee"];
m2 [label="Model\\nheld-out AP on\\n4,096 fresh\\nvectors", style="rounded,filled", fillcolor="#eef5ee"];
node [width=2.55, fontsize=9, margin="0.10,0.06"];
g4 [label="5  Paired analysis\\nbootstrap intervals over profiles\\n(10,000 resamples, seed 42, unadjusted)", {TERM}];
g0 -> g1 -> g2 -> g3;
g3 -> m0; g3 -> m1; g3 -> m2;
m0 -> g4; m1 -> g4; m2 -> g4;
{{rank=same; m0; m1; m2;}}
}}
"""
    render(dot, "flow_method", "3.45,5.2")


# ---------------------------------------------------------------------------
# Matplotlib charts
# ---------------------------------------------------------------------------
def load_rows():
    rows = list(csv.DictReader((ROOT / "data/ml/planner_comparison_raw.csv").open()))
    for r in rows:
        r["budget"] = int(r["budget"])
    return rows


PLANNERS = ["random", "tpe", "sobol", "local", "extra_trees", "subspace_gp"]
LABEL = {"random": "Random", "tpe": "TPE", "sobol": "Sobol", "local": "Local", "extra_trees": "ET", "subspace_gp": "SGP"}
# Okabe-Ito colour-blind-safe palette plus hatches for grayscale print
COLOR = {"random": "#bdbdbd", "tpe": "#8c8c8c", "sobol": "#56B4E9", "local": "#E69F00", "extra_trees": "#CC79A7", "subspace_gp": "#009E73"}
HATCH = {"random": "", "tpe": "///", "sobol": "", "local": "\\\\\\", "extra_trees": "xxx", "subspace_gp": "..."}


def style():
    plt.rcParams.update({
        "font.family": "serif", "font.serif": ["Liberation Serif", "Nimbus Roman", "DejaVu Serif"],
        "font.size": 8, "axes.labelsize": 8, "axes.titlesize": 8, "xtick.labelsize": 8, "ytick.labelsize": 7.5,
        "legend.fontsize": 7.2, "axes.linewidth": 0.7, "pdf.fonttype": 42, "ps.fonttype": 42,
        "axes.spines.top": False, "axes.spines.right": False, "hatch.linewidth": 0.5,
    })


def boot_ci(vals, n=10000, seed=42):
    arr = np.asarray(vals, dtype=float)
    rng = np.random.default_rng(seed)
    means = rng.choice(arr, size=(n, len(arr)), replace=True).mean(axis=1)
    lo, hi = np.quantile(means, [0.025, 0.975])
    return arr.mean(), float(lo), float(hi)


def wilson(k, n, z=1.96):
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z / d * math.sqrt((p * (1 - p) + z * z / (4 * n)) / n)
    return max(0.0, c - h), min(1.0, c + h)


def chart_ap(rows):
    style()
    active = ["sobol", "local", "extra_trees", "subspace_gp"]
    fams = ["S1", "S2", "S3", "S4"]
    fig, ax = plt.subplots(figsize=(3.45, 2.35), layout="constrained")
    w = 0.19
    for pi, p in enumerate(active):
        means, errs = [], [[], []]
        for f in fams:
            vals = [float(r["eval_ap"]) for r in rows if r["family"] == f and r["budget"] == 250 and r["planner"] == p and r["eval_ap"] != ""]
            m, lo, hi = boot_ci(vals)
            means.append(m); errs[0].append(m - lo); errs[1].append(hi - m)
        x = np.arange(len(fams)) + (pi - 1.5) * w
        ax.bar(x, means, w * 0.92, yerr=errs, color=COLOR[p], edgecolor="black", linewidth=0.4, hatch=HATCH[p],
               error_kw=dict(elinewidth=0.6, capsize=1.4, capthick=0.6), label=LABEL[p])
    ax.set_xticks(range(len(fams)), fams)
    ax.set_ylim(0, 1.05)
    ax.set_ylabel("Held-out average precision")
    ax.set_xlabel("Hidden fault family")
    ax.yaxis.grid(True, linewidth=0.3, color="#cccccc"); ax.set_axisbelow(True)
    ax.legend(ncol=4, loc="upper center", bbox_to_anchor=(0.5, 1.2), frameon=False, handlelength=1.2, columnspacing=1.0)
    fig.savefig(FIG / "ml_ap.pdf"); plt.close(fig)


def chart_s1(rows):
    style()
    fig, ax = plt.subplots(figsize=(3.45, 2.35), layout="constrained")
    w = 0.13
    for pi, p in enumerate(PLANNERS):
        ks = [sum(int(r["exact_pin_recovery"]) for r in rows if r["family"] == "S1" and r["budget"] == b and r["planner"] == p) for b in (100, 250)]
        lo = [max(0.0, k - 20 * wilson(k, 20)[0]) for k in ks]
        hi = [max(0.0, 20 * wilson(k, 20)[1] - k) for k in ks]
        x = np.arange(2) + (pi - 2.5) * w
        ax.bar(x, ks, w * 0.92, yerr=[lo, hi], color=COLOR[p], edgecolor="black", linewidth=0.4, hatch=HATCH[p],
               error_kw=dict(elinewidth=0.6, capsize=1.2, capthick=0.6), label=LABEL[p])
    ax.set_xticks(range(2), ["Budget 100", "Budget 250"])
    ax.set_ylim(0, 22)
    ax.set_ylabel("Profiles with exact pins (of 20)")
    ax.yaxis.grid(True, linewidth=0.3, color="#cccccc"); ax.set_axisbelow(True)
    ax.legend(ncol=6, loc="upper center", bbox_to_anchor=(0.5, 1.17), frameon=False, handlelength=1.0, columnspacing=0.7, fontsize=6.6)
    fig.savefig(FIG / "ml_s1.pdf"); plt.close(fig)


if __name__ == "__main__":
    FIG.mkdir(exist_ok=True)
    rows = load_rows()
    flow_method(); flow_ml(); chart_ap(rows); chart_s1(rows)
    print("wrote flow_method.pdf flow_ml.pdf ml_ap.pdf ml_s1.pdf")
