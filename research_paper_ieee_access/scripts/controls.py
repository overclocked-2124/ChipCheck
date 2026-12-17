"""Structural controls using the same discrete search and oracle."""
import sys,json
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
sys.path[:0]=[str(ROOT.parent),str(ROOT.parent/'tests')]
from test_pi_and_backend import _make_n_pin_contract,_NDimBoxExecutor
from backend.algorithm import run_sutej2_search
from chipcheck.models import ExperimentConfig,ExecutionStatus,ExecutionResult
class TwoWindows(_NDimBoxExecutor):
    def execute(self,c):
        x=[round(c.parameters[f'pin{i+1}']/self.step) for i in range(4)]
        fail=(20<=x[0]<=70 or 160<=x[0]<=220) and all(23<=k<=232 for k in x[1:])
        return ExecutionResult(c.experiment_id,ExecutionStatus.COMPLETED,results={'output_working':int(not fail)})
out={}
for d in (4,10,17,20):
    c=_make_n_pin_contract(d)
    ex=_NDimBoxExecutor(d,23,232)
    nominal=ExperimentConfig(1,parameters={p.name:128*3.3/255 for p in c.parameters})
    out[f'center_{d}']=ex.execute(nominal).results
for replays in (0,3):
    r=run_sutej2_search(_make_n_pin_contract(17),_NDimBoxExecutor(17,23,232),'replay','tpe',60,0,confirmation_replays=replays)
    out[f'replays_{replays}']={'total':r.experiments_executed,'edges':r.boundary_experiments,'first':r.experiments_to_first_failure,'region':r.localized_regions}
r=run_sutej2_search(_make_n_pin_contract(4),TwoWindows(4,23,232),'disjoint','random',60,0)
out['disjoint']=[{k:[round(v*255/3.3) for v in b] for k,b in region.items()} for region in r.localized_regions]
(ROOT/'data/controls.json').write_text(json.dumps(out,indent=2))
print(out['disjoint'],[(k,v['total']) for k,v in out.items() if k.startswith('replays')])
