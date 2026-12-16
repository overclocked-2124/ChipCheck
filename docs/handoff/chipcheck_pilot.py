"""Exploratory simulation only. Run from the folder containing this file."""

import csv
from pathlib import Path

import numpy as np
from scipy.stats import qmc
from sklearn.ensemble import ExtraTreesClassifier
from sklearn.metrics import average_precision_score


def run(seed, family, method):
    rng = np.random.default_rng(seed)
    pins = rng.choice(17, 3, replace=False)
    low = rng.integers(0, 154, 3)

    def label(x):
        a = x[:, pins]
        if family == "box":
            return ((a >= low) & (a < low + 102)).all(axis=1)
        if family == "sum":
            return a.sum(axis=1) >= 560
        return ((x >= 23) & (x <= 232)).all(axis=1)

    test = rng.integers(256, size=(4096, 17))
    stream = (256 * qmc.Sobol(17, scramble=True, seed=seed).random_base2(7)).astype(int)
    x = stream[:32]
    for i in range(32, 128, 16):
        y = label(x)
        if method == "sobol" or not y.any() or y.all():
            batch = stream[i : i + 16]
        else:
            g = np.random.default_rng(seed * 1000 + i)
            anchors = x[y][g.integers(y.sum(), size=256)]
            local = np.where(
                g.random((256, 17)) < 0.25, g.integers(256, size=(256, 17)), anchors
            )
            local = np.unique(local, axis=0)
            seen = set(map(tuple, x))
            local = np.array([v for v in local if tuple(v) not in seen])
            g.shuffle(local)
            if method == "trees":
                m = ExtraTreesClassifier(n_estimators=48, random_state=seed).fit(x, y)
                score = m.predict_proba(local)[:, 1]
                local = local[np.argsort(abs(score - 0.5), kind="stable")]
            batch = np.vstack([stream[i : i + 4], local[:12]])
        x = np.vstack([x, batch])
    y = label(x)
    m = ExtraTreesClassifier(n_estimators=48, random_state=seed).fit(x, y)
    pred = (
        m.predict_proba(test)[:, 1]
        if y.any() and not y.all()
        else np.full(len(test), y.mean())
    )
    return [
        family,
        seed,
        method,
        int(y.any()),
        int(y.sum()),
        average_precision_score(label(test), pred),
    ]


if __name__ == "__main__":
    with Path(__file__).with_name("chipcheck_pilot.csv").open("w") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(
            ["family", "seed", "method", "found", "failures", "average_precision"]
        )
        for family in ["box", "sum", "default"]:
            for seed in range(20):
                for method in ["sobol", "local", "trees"]:
                    w.writerow(run(seed, family, method))
    with Path(__file__).with_name("chipcheck_pilot.csv").open() as f:
        rows = list(csv.DictReader(f))
    for family in ["box", "sum", "default"]:
        scores = {}
        for method in ["sobol", "local", "trees"]:
            subset = [
                r for r in rows if r["family"] == family and r["method"] == method
            ]
            scores[method] = np.array([float(r["average_precision"]) for r in subset])
            print(
                family,
                method,
                "mean AP",
                scores[method].mean(),
                "found",
                sum(int(r["found"]) for r in subset),
            )
        delta = scores["trees"] - scores["local"]
        means = (
            np.random.default_rng(42).choice(delta, (10000, len(delta))).mean(axis=1)
        )
        print(
            "paired AP gain",
            delta.mean(),
            "95% bootstrap interval",
            np.quantile(means, [0.025, 0.975]),
        )
