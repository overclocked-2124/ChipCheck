"""Check published counts against the preserved campaign summaries."""
import csv
import itertools
import json
from pathlib import Path

root = Path(__file__).resolve().parents[1]
def rows(filename):
    with (root / "data" / filename).open(newline="") as source:
        return list(csv.DictReader(source))

for filename, field, levels, discoveries in (
    ("trials.csv", "d", (4, 10, 17, 20), 85),
    ("translation.csv", "low", (8, 80), 41),
):
    data = rows(filename)
    expected = set(itertools.product(levels, ("random", "tpe"), range(12)))
    keys = {(int(r[field]), r["planner"], int(r["seed"])) for r in data}
    assert keys == expected and len(keys) == len(data)
    assert sum(int(r["exact"]) for r in data) == discoveries
    for r in data:
        first = int(r["first"])
        assert 0 <= first <= 60 and int(r["exact"]) == int(first > 0)
        if field == "d":
            edges = int(r["edges"])
            assert edges <= 18 * int(r["d"])
            assert int(r["total"]) == (first + 3 + edges if first else 60)
        else:
            assert int(r["high"]) - int(r["low"]) + 1 == 96
    print(f"{filename}: {discoveries}/{len(keys)} exact discoveries")

controls = json.loads((root / "data/controls.json").read_text())
for dim in (4, 10, 17, 20):
    assert controls[f"center_{dim}"]["output_working"] == 0
no_replay, replay = (controls[f"replays_{n}"] for n in (0, 3))
assert all(no_replay[k] == replay[k] for k in ("region", "edges", "first"))
assert replay["total"] - no_replay["total"] == 3
assert controls["disjoint"][0]["pin1"] == [160, 220]
print("Midpoint, replay and disjoint-window checks passed.")

