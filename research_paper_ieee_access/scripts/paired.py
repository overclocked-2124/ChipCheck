"""Verify paired accounting and generate the placement-control table."""
import csv,statistics as st,math,json
from pathlib import Path
P=Path(__file__).resolve().parents[1]
def load(name):
    with (P/'data'/name).open() as f:return list(csv.DictReader(f))
a=load('trials.csv'); shift=load('translation.csv')
assert len(shift)==48
def cap(r): return int(r['first']) or 60
lines=[]
for lo in (8,80):
 for method in ('random','tpe'):
    g=[r for r in shift if int(r['low'])==lo and r['planner']==method]
    assert {int(r['seed']) for r in g}==set(range(12))
    lines.append(f'{lo}--{lo+95} & {method.upper()} & {sum(int(r["exact"]) for r in g)}/12 & {st.mean(map(cap,g)):.2f}'+r'\\')
(P/'sections/tab_shift.tex').write_text(r'\begin{table}[tb]\caption{Four-dimensional placement control at equal width}\label{tab:shift}\centering\small\begin{tabular}{cccc}\hline Codes & Planner & Exact / 12 & Capped calls\\\hline'+'\n'+'\n'.join(lines)+r'\hline\end{tabular}\end{table}')
pairs={}
for d in (4,10,17,20):
    g={ (r['seed'],r['planner']):r for r in a if int(r['d'])==d}
    delta=[cap(g[str(i),'tpe'])-cap(g[str(i),'random']) for i in range(12)]
    pairs[d]={'lower':sum(x<0 for x in delta),'equal':delta.count(0),'higher':sum(x>0 for x in delta),'difference':delta}
(P/'data/paired.json').write_text(json.dumps(pairs,indent=2))
print(pairs)

