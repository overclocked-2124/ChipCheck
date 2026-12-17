import matplotlib.pyplot as plt
from pathlib import Path
p=Path('figures')
fig,ax=plt.subplots(figsize=(3.45,2),layout='constrained');ax.axis('off')
for xy,t in [((.23,.78),'Browser dashboard'),((.77,.78),'Host planner'),((.77,.23),'Pi bridge'),((.23,.23),'Nano oracle')]:
 ax.text(*xy,t,ha='center',va='center',fontsize=8,bbox=dict(boxstyle='round,pad=.5',fc='white',ec='black'))
for a,b in [((.40,.78),(.62,.78)),((.77,.64),(.77,.37)),((.65,.23),(.38,.23))]:
 ax.annotate('',xy=b,xytext=a,arrowprops=dict(arrowstyle='<->'))
ax.text(.79,.5,'HTTP',fontsize=7);ax.text(.52,.29,'USB',fontsize=7,ha='center');fig.savefig(p/'system.pdf');plt.close(fig)
fig,ax=plt.subplots(figsize=(3.45,1.65),layout='constrained')
for y,l,h in [(1,20,70),(1,160,220),(0,160,220)]:ax.plot([l,h],[y,y],'ko-',lw=3)
ax.set(xlim=(0,255),ylim=(-.5,1.5),yticks=[0,1],yticklabels=['Reported','Planted'],xlabel='First input code');fig.savefig(p/'windows.pdf')
