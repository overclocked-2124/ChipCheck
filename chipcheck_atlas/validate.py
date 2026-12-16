"""Evaluate the fixed diagnostic rule on separately seeded synthetic campaigns."""
from collections import Counter
import json
from pathlib import Path
import numpy as np

from diagnosis import diagnose
from simulator import generate, SCENARIOS


def validate():
    counts=Counter()
    top1=top3=unresolved=0
    calibrated=[]
    for truth in SCENARIOS:
        for seed in range(1001,1021):
            diagnostic=diagnose(generate(truth,seed),True)
            ranking=diagnostic["ranking"]
            predicted=ranking[0]["id"] if not diagnostic["unresolved"] else "unresolved"
            counts[truth,predicted]+=1
            unresolved+=diagnostic["unresolved"]
            target=truth if truth not in ("unknown","logic") else "unresolved"
            top1+=predicted==target
            if diagnostic["entropy"] is not None:
                top3+=truth in [h["id"] for h in ranking[:3]] if target!="unresolved" else diagnostic["unresolved"]
                calibrated.append((ranking[0]["probability"],ranking[0]["id"]==truth))
            else:
                top3+=target=="unresolved"
    total=sum(counts.values())
    result={
        "scope":"Synthetic signatures and seeds 1001–1020 only. Logic and unknown are expected to remain unresolved.",
        "campaigns":total,"top1_with_abstention":top1/total,"top3_with_abstention":top3/total,
        "unresolved_rate":unresolved/total, "calibration_n":len(calibrated),
        "confusion":{truth:{p:n for (t,p),n in counts.items() if t==truth} for truth in SCENARIOS},
    }
    c,a=np.asarray(calibrated).T
    ece=0.
    for j in range(10):
        mask=np.minimum((c*10).astype(int),9)==j
        if mask.any():ece+=mask.mean()*abs(c[mask].mean()-a[mask].mean())
    result["top_label_ece_10_bins_instrumented_only"]=ece
    return result


if __name__=="__main__":
    output=json.dumps(validate(),indent=2)
    Path(__file__).with_name("validation.json").write_text(output+"\n",encoding="utf-8")
    print(output)
