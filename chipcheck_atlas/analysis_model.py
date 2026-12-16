"""Predictive analysis on recorded commands. Scores describe model behavior only."""
from collections import defaultdict
import numpy as np
from sklearn.ensemble import ExtraTreesClassifier
from sklearn.metrics import balanced_accuracy_score
from sklearn.model_selection import GroupShuffleSplit


def analyze(rows):
    usable = [r for r in rows if r["outcome"] in ("PASS","DUT_FAILURE")]
    if not usable:
        return {"status":"No valid verdicts."}
    pins = sorted(set.intersection(*(set(r["inputs"]) for r in usable)))
    x = np.array([[r["inputs"][p] for p in pins] for r in usable])
    y = np.array([r["outcome"] == "DUT_FAILURE" for r in usable])
    groups = defaultdict(set)
    for vector, failure in zip(x,y):
        groups[tuple(vector)].add(bool(failure))
    result = dict(total=len(y), failures=int(y.sum()), unique=len(groups),
                  inconsistent=sum(len(values)>1 for values in groups.values()),
                  mixed=bool(y.any() and not y.all()))
    if len(y)<16 or len(groups)<12 or not pins or not result["mixed"]:
        return dict(result,status="Insufficient distinct observations or only one verdict class.")
    ids = {key:index for index,key in enumerate(groups)}
    group_ids = [ids[tuple(row)] for row in x]
    train,test = next(GroupShuffleSplit(n_splits=1,test_size=.25,random_state=42).split(x,y,group_ids))
    model = ExtraTreesClassifier(n_estimators=48,min_samples_leaf=2,random_state=42,n_jobs=1)
    if len(np.unique(y[train]))==2 and len(np.unique(y[test]))==2:
        model.fit(x[train], y[train])
        result["heldout"] = float(balanced_accuracy_score(y[test],model.predict(x[test])))
    model.fit(x,y)
    from scipy.spatial import cKDTree
    span = np.ptp(x,axis=0)
    lo, hi = x.min(axis=0),x.max(axis=0)
    tree = cKDTree(x/np.where(span>0,span,1))
    dist = tree.query(x[-1]/np.where(span>0,span,1), k=min(len(x),2))[0][-1]
    latest = x[-1].copy()

    def prob(configs):
        return model.predict_proba(np.atleast_2d(configs))[:,1]

    importance, impacts, active = {}, {}, {}
    for i,p in enumerate(pins):
        if span[i] <= 0:
            continue
        grid = np.tile(latest,(17,1))
        grid[:,i] = np.linspace(lo[i],hi[i],17)
        signal = prob(grid)
        importance[p] = float(np.ptp(signal))
        impacts[p] = dict(low=float(lo[i]),high=float(hi[i]),delta=float(signal[-1]-signal[0]),
                          crossings=[float(v) for v in grid[1:,i][np.diff(signal>=.5)]],
                          distance=float(np.max(tree.query(grid/np.where(span>0,span,1))[0])))
        active[p]=i
    strongest=sorted(active,key=lambda p:-importance[p])[:8]
    pairs=[]
    for a,p in enumerate(strongest):
        for q in strongest[a+1:]:
            i,j=active[p],active[q]
            grid=np.tile(latest,(4,1))
            grid[:,i]=[lo[i],hi[i],lo[i],hi[i]]
            grid[:,j]=[lo[j],lo[j],hi[j],hi[j]]
            gain=prob(grid) @ [1,-1,-1,1]
            pairs.append(dict(pins=[p,q],interaction=float(gain)))
    votes = [t.predict_proba(latest[None,:])[0,1] for t in model.estimators_]
    result.update(status="Predictive model fitted", sensitivity=importance, impacts=impacts,
                  pairs=sorted(pairs,key=lambda row:-abs(row["interaction"]))[:6],
                  risk=float(np.mean(votes)), disagreement=float(np.std(votes)),
                  sparse_neighbor=bool(dist>.35), neighbor_distance=float(dist))
    return result
