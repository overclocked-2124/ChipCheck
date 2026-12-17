"""Translation control: identical widths, budgets and seed blocks."""
import csv,sys
from pathlib import Path
P=Path(__file__).resolve().parents[1]
sys.path[:0]=[str(P.parent),str(P.parent/'tests')]
from test_pi_and_backend import _make_n_pin_contract,_NDimBoxExecutor
from backend.algorithm import run_sutej2_search
with (P/'data/translation.csv').open('w',newline='') as f:
    w=csv.writer(f); w.writerow(['low','high','planner','seed','first','exact'])
    for lo in [8,80]:
        for planner in ['random','tpe']:
            for seed in range(12):
                hi=lo+95
                r=run_sutej2_search(_make_n_pin_contract(4),_NDimBoxExecutor(4,lo,hi),
                    'translation',planner,60,seed,confirmation_replays=0)
                exact=bool(r.localized_regions and len(r.localized_regions[0]) == 4 and all(tuple(round(v*255/3.3) for v in b)==(lo,hi) for b in r.localized_regions[0].values()))
                w.writerow([lo,hi,planner,seed,r.experiments_to_first_failure or 0,int(exact)]);f.flush()
