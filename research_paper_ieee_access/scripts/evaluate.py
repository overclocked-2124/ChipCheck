"""Paired-seed replay using the unmodified repository search and test fixture."""
import csv
import sys
from pathlib import Path
ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT.parent), str(ROOT.parent / 'tests')]
from test_pi_and_backend import _NDimBoxExecutor, _make_n_pin_contract
from backend.algorithm import run_sutej2_search
with (ROOT / 'data/trials.csv').open('w', newline='') as f:
    out = csv.writer(f)
    out.writerow(['d','seed','planner','first','edges','total','exact'])
    for d in [4,10,17,20]:
        contract = _make_n_pin_contract(d)
        for seed in range(12):
            for planner in ['random','tpe']:
                r = run_sutej2_search(contract, _NDimBoxExecutor(d,23,232),
                    'audit',planner,60,seed,confirmation_replays=3)
                regions = r.localized_regions
                exact = bool(regions and len(regions[0]) == d and all(
                    tuple(round(v*255/3.3) for v in edge)==(23,232)
                    for edge in regions[0].values()))
                out.writerow([d,seed,planner,r.experiments_to_first_failure or 0,
                    r.boundary_experiments,r.experiments_executed,int(exact)])
                f.flush()
