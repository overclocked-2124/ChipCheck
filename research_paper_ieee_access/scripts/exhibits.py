"""Rebuild all numeric figures and tables from the preserved campaign summaries."""
from pathlib import Path
import csv,json,statistics as st
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
from matplotlib.ticker import MaxNLocator
P=Path(__file__).resolve().parents[1]
a=list(csv.DictReader((P/'data/trials.csv').open()))
case=json.loads((P/'data/bridge_case.json').read_text())
controls=json.loads((P/'data/controls.json').read_text())
dims=[4,10,17,20]
def group(d,p):return [r for r in a if int(r['d'])==d and r['planner']==p]
def values(g,k):return [int(x[k]) for x in g]
def draw(name,ylabel,lines):
    fig,ax=plt.subplots(figsize=(3.45,2.05),layout='constrained')
    for x,y,lab,style in lines:ax.plot(x,y,style,label=lab,linewidth=1.4,markersize=4)
    ax.set(xlabel='Active dimensions',ylabel=ylabel,xticks=dims);ax.grid(axis='y',alpha=.23)
    if len(lines)>1:ax.legend(frameon=False,fontsize=7)
    fig.savefig(P/'figures'/f'{name}.pdf');plt.close(fig)
plt.rcParams.update({'font.size':8,'pdf.fonttype':42})
draw('volume','Failure probability',[(dims,[(210/256)**d for d in dims],'Uniform draw','ko-')])
for name,yl,fn in [('hits','Successful runs / 12',lambda g:sum(values(g,'exact'))),('cost','Capped discovery calls',lambda g:st.mean(v or 60 for v in values(g,'first'))),('edges','Median boundary calls',lambda g:st.median(int(x['edges']) for x in g if int(x['exact'])))]:
    draw(name,yl,[(dims,[fn(group(d,p)) for d in dims],p.upper(),fmt) for p,fmt in [('random','ko-'),('tpe','bs--')]])
fig,ax=plt.subplots(figsize=(3.45,2.2),layout='constrained')
for d,fmt in zip(dims,['k-','b--','g-.','r:']):
    first=values(group(d,'random'),'first')
    ax.step(range(61),[sum(0<v<=t for v in first)/12 for t in range(61)],where='post',label=f'd={d}',linestyle=fmt[1:],color=fmt[0])
ax.set(xlabel='Discovery calls',ylabel='Fraction with an anchor');ax.legend(fontsize=7);fig.savefig(P/'figures/discovery.pdf');plt.close(fig)
fig,ax=plt.subplots(figsize=(3.45,1.95),layout='constrained')
for i,(l,h) in enumerate(case['code_ranges'].values()):
    ax.plot([l,h],[i,i],'ko-',lw=2);ax.text((l+h)/2,i+.12,f'{l} to {h}',ha='center',fontsize=7)
ax.set(xlim=(0,255),ylim=(-.3,3.65),yticks=range(4),yticklabels=list(case['code_ranges']),xlabel='Inclusive PWM code');fig.savefig(P/'figures/legacy.pdf');plt.close(fig)
def table(file,caption,header,rows):
    lab=file
    tex=r'\begin{table}[tb]\caption{'+caption+r'}\label{tab:'+lab+r'}\centering\small\begin{tabular}{'+'c'*len(header)+r'}\hline'+'\n'+' & '.join(header)+r'\\\hline'+'\n'
    for row in rows:tex+=' & '.join(map(str,row))+r'\\'+'\n'
    (P/'sections'/f'tab_{file}.tex').write_text(tex+r'\hline\end{tabular}\end{table}')
table('design','Geometry of the integer test space',['Inputs','Single-draw hit','Expected draws','Hit by 60'],[(d,f'{(p:=(210/256)**d):.3f}',f'{1/p:.1f}',f'{1-(1-p)**60:.3f}') for d in dims])
table('outcomes','Discovery outcomes with a 60-call limit',['Inputs','Planner','Hits / 12','Mean capped calls'],[(d,p.upper(),sum(values(g,'exact')),f'{st.mean(v or 60 for v in values(g,"first")):.2f}') for d in dims for p in ['random','tpe'] if (g:=group(d,p))])
table('local','Boundary cost conditional on discovery',['Inputs','Planner','Min','Median','Max'],[(d,p.upper(),min(e),st.median(e),max(e)) for d in dims for p in ['random','tpe'] if (e:=[int(r['edges']) for r in group(d,p) if int(r['exact'])])])
table('warm','Paired seeds reaching a failure during initialization',['Inputs','Hit by 20','Still searching at 20'],[(d,(h:=sum(0<x<=20 for x in values(group(d,'random'),'first'))),12-h) for d in dims])
table('case','Recorded four-input bridge campaign',['Phase','Calls','Purpose'],[('Discovery',case['discovery'],'First failing vector'),('Confirmation',case['confirmation'],'Repeat the vector'),('Localization',case['boundary'],'Bracket eight edges'),('Total',sum(case[k] for k in ('discovery','confirmation','boundary')),'All phases')])
table('control','Replay sensitivity at 17 dimensions and seed zero',['Replays','Calls','Additional calls'],[(n,controls[f'replays_{n}']['total'],controls[f'replays_{n}']['total']-controls['replays_0']['total']) for n in (0,3)])
assert len(a)==96 and sum(values(a,'exact'))==85
for r in a:
    first,edges,total,exact=(int(r[k]) for k in ('first','edges','total','exact'))
    assert total==(first+3+edges if first else 60) and bool(first)==bool(exact)

