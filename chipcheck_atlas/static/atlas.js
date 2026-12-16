"use strict";
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
const pct = v => v == null ? "—" : (100*v).toFixed(1)+"%";
const state = {graph:null, rows:[], index:0, cursor:-1, selected:"t1", data:null, timer:null,
  history:new Map(), generation:0, query:0, pan:[0,0], zoom:1, rot:[-.85,.45], loading:false, exploded:false};
async function api(path,args={},body) {
  const res=await fetch("/atlas/"+path+"?"+new URLSearchParams(args),body===undefined ? {} :
    {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const data=await res.json();
  if(!res.ok) throw Error(typeof data.detail==="string"?data.detail:JSON.stringify(data.detail));
  return data;
}
function message(line,error=false){$("status").textContent=line;$("status").classList.toggle("error",error)}
const mode=()=>$("mode").value;
function stop(){clearTimeout(state.timer);state.timer=null;$("play").textContent="Play";}
function sourceChanged(){
  stop(); state.generation++; state.data=null; state.rows=[]; state.index=0; state.cursor=-1; state.history.clear();
  const lab=mode()==="lab";
  for(const id of ["labset","seedset","reveal"]) $(id).hidden=!lab;
  for(const id of ["backendset","campaignset","connect"]) $(id).hidden=lab;
  $("campaign").replaceChildren();
  $("load").textContent=lab?"Load scenario":mode()==="live"?"Watch campaign":"Load replay";
  message(lab?"Synthetic instrumentation · Classic Nano reference":"Read-only ChipCheck connection · board variant unverified");
  render();
}
async function connect(){
  const generation=state.generation, url=$("backend").value.trim();
  const {health,campaigns}=await api("status",{url});
  if(generation!==state.generation)return;
  const previous=$("campaign").value;
  const choices=campaigns.filter(c=>mode()!=="replay" || ["completed","stopped","failed"].includes(c.status));
  $("campaign").replaceChildren(...choices.map(c=>new Option(c.campaign_id+" · "+c.status+" · "+c.mode,c.campaign_id)));
  if(choices.some(c=>c.campaign_id===previous))$("campaign").value=previous;
  message("Backend reachable / Pi bridge "+(health.pi_reachable?"reachable":"unavailable")+
    " / Arduino link "+(health.device_connected?"reported connected (may be mock)":"unavailable")+
    " / connected MCU unverified"+(choices.length?"":" / no compatible campaign selected"));
}
async function poll(){
  if(state.source!=="live" || mode()!=="live" || state.loading || state.generation!==state.owner) return;
  const owner=state.owner, cursor=state.cursor;
  state.loading=true;
  try {
    const {rows,summary,cursor:next}=await api("results",{url:state.url,cid:state.cid,since:cursor});
    if(state.generation!==owner)return;
    const atEnd=state.index===state.rows.length;
    state.cursor=next;
    state.rows.push(...rows);
    state.summary=summary;
    message((summary.mode==="pi"?"Seeded Nano demo records (Pi path may be mock)":"Original ChipCheck simulator records")+
      " / "+summary.status+" / read only / "+state.rows.length+" valid verdicts / command levels only");
    if(atEnd && rows.length)await show(state.rows.length);
    else render();
  } catch(err){ if(state.generation===owner)message(err.message,true); }
  finally{if(state.generation===owner)state.loading=false;}
}
async function load(){
  stop();
  const generation=++state.generation;
  state.rows=[];state.data=null;state.history.clear();state.index=0;state.cursor=-1;state.loading=false;
  state.source=mode();state.owner=generation;render();
  if(mode()==="lab"){
    const scenario=$("scenario").value, seed=Number($("seed").value);
    const {rows}=await api("demo",{scenario,seed});
    if(state.generation!==generation)return;
    state.scenario=scenario;state.seed=seed;state.rows=rows;
    message("SYNTHETIC LAB  /  FIXED SEED "+seed+"  /  96 TESTS  /  INSTRUMENT OBSERVATIONS");
    await show(0);play();
  } else {
    if(!$("campaign").value)await connect();
    if(state.generation!==generation)return;
    state.url=$("backend").value.trim();state.cid=$("campaign").value;
    if(!state.cid)throw Error("Choose an available campaign.");
    if(mode()==="live"){await poll();return;}
    const {summary,rows}=await api("results",{url:state.url,cid:state.cid,since:-1});
    if(state.generation!==generation)return;
    if(!["completed","stopped","failed"].includes(summary.status))throw Error("Replay requires a finished campaign.");
    state.rows=rows;state.summary=summary;
    message((summary.mode==="pi"?"Seeded Nano demonstration (Pi path may be mock)":"Original ChipCheck simulator")+
      " / archived verdicts / read only / physical cause unresolved");
    await show(0);
  }
}
async function show(index){
  state.index=Math.min(state.rows.length,Math.max(0,index));
  const count=state.index, query=++state.query, owner=state.generation, prior=Number($("prior").value);
  const key=count+":"+prior;
  if(!state.rows.length){render();return;}
  let data=state.history.get(key);
  if(!data){
    data=state.source==="lab"?await api("demo-analysis",{scenario:state.scenario,seed:state.seed,count,prior}):
      await api("analyze",{prior},state.rows.slice(Math.max(0,count-6000),count));
    if(owner!==state.generation)return;
    state.history.set(key,data);
  }
  if(query===state.query && owner===state.generation){state.data=data;render();}
}
function play(){
  if(state.timer){stop();return;}
  if(state.index>=state.rows.length || !state.rows.length)return;
  const owner=state.generation;
  $("play").textContent="Pause";
  const tick=async()=>{
    try{
      await show(state.index+1);
      if(state.timer && owner===state.generation && state.index<state.rows.length)
        state.timer=setTimeout(tick,Number($("speed").value));
      else if(owner===state.generation)stop();
    }catch(err){stop();message(err.message,true);}
  };
  state.timer=setTimeout(tick,Number($("speed").value));
}
function select(id){state.selected=id;render();}
function pinPosition(n) {
  if(n<=8)return [86,100+(n-1)*51,-1,0];
  if(n<=16)return [218+(n-9)*70,526,0,1];
  if(n<=24)return [854,457-(n-17)*51,1,0];
  return [708-(n-25)*70,52,0,-1];
}
function paintBlock(id){
  const {bayes,ml}=state.data||{};
  const node=state.graph.blocks[id], layer=$("layer").value;
  const aliases=state.graph.pins.filter(p=>id in p.functions).map(p=>p.alias);
  const score=bayes?.ranking.filter(h=>h.blocks.includes(id)&&h.probability!=null)
      .reduce((sum,h)=>sum+h.probability,0)||0;
  if(layer==="probability" && score)return 'rgba(242,75,104,'+(.13+.8*score)+')';
  if(layer==="ml" && ml?.sensitivity){
    const m=Math.max(0,...aliases.map(pin=>ml.sensitivity[pin]||0));
    if(m)return 'rgba(47,193,221,'+(.15+.65*m)+')';
  }
  const probes=new Set(bayes?.ranking.filter(h=>h.blocks.includes(id)).flatMap(h=>[...h.supporting,...h.contradicting,...h.missing])||[]);
  const observed=[...probes].filter(p=>Object.hasOwn(bayes.evidence,p));
  if(layer==="coverage" && observed.length)return 'rgba(43,191,143,'+(.22+.7*observed.length/probes.size)+')';
  if(layer==="uncertainty" && score && bayes.entropy!=null)
    return 'rgba(244,174,74,'+(.12+.7*Math.min(1,score*bayes.entropy))+')';
  if(layer==="accumulation" && observed.length)return 'rgba(91,159,233,'+(.2+.65*observed.length/probes.size)+')';
  return node ? "#1b303d":"#263d4a";
}
function bindElements(){
  for(const el of $("map").querySelectorAll("[data-select]")){
    el.onclick=()=>select(el.dataset.select);
    el.onkeydown=e=>{if(e.key==="Enter" || e.key===" "){e.preventDefault();select(el.dataset.select)}};
  }
}
function drawMap(){
  if(!state.graph)return;
  const graph=state.graph, view=$("view").value, trace=$("layer").value==="trace";
  $("map").hidden=view==="3d";$("model").hidden=view!=="3d";
  if(view==="3d"){draw3d();return;}
  let out='<defs><pattern id="grid" width="18" height="18" patternUnits="userSpaceOnUse"><path d="M0 18V0H18" fill="none" stroke="#243849" stroke-width=".6"/></pattern><pattern id="cells" width="9" height="9" patternUnits="userSpaceOnUse"><path d="M1 2h5v4H1z" fill="none" stroke="#7192a5" stroke-opacity=".28" stroke-width=".65"/></pattern><linearGradient id="metal"><stop stop-color="#526878"/><stop offset=".5" stop-color="#b0c4ce"/><stop offset="1" stop-color="#526878"/></linearGradient></defs><path fill="url(#grid)" d="M0 0H940V600H0z"/>';
  out+='<g transform="translate('+state.pan.join(" ")+') scale('+state.zoom+')">';
  if(view==="board"){
    out+='<rect x="214" y="60" width="512" height="470" rx="16" fill="#13413b" stroke="#60a992"/><rect x="414" y="45" width="100" height="80" fill="url(#metal)"/><rect x="367" y="195" width="200" height="205" fill="#121d25" stroke="#9cb2bc"/><text x="405" y="290">ATmega328P</text><text x="390" y="314">Classic Nano reference</text>';
    const aliases=graph.pins.filter(p=>p.alias);
    aliases.forEach((p,i)=>{
      const side=i<12, x=side?250:692, y=92+(side?i:i-12)*36;
      out+='<path d="M'+x+' '+y+' H'+(side?350:588)+'" stroke="#569b7d"/><g class="lead" data-select="pin'+p.package+'" tabindex="0" role="button"><circle cx="'+x+'" cy="'+y+'" r="7" fill="#102028" stroke="#d3b679" stroke-width="3"/><text x="'+(side?x+14:x-48)+'" y="'+(y+4)+'">'+p.alias+'</text></g>';
    });
  }else{
    out+='<rect x="91" y="56" width="758" height="463" rx="13" fill="#12212c" stroke="#577481" stroke-width="2"/><rect x="103" y="63" width="734" height="436" rx="4" fill="#172b37" stroke="#355563"/><circle cx="111" cy="68" r="5" fill="#83d6dc"/>';
    const centers=Object.fromEntries(Object.entries(graph.blocks).map(([k,n])=>[k,[n.xywh[0]+n.xywh[2]/2,n.xywh[1]+n.xywh[3]/2]]));
    if(view==="die"){
      for(const [a,b] of graph.links){
        const [x,y]=centers[a],[u,v]=centers[b], active=trace&&(a===state.selected||b===state.selected);
        out+='<path d="M'+x+' '+y+' H'+u+' V'+v+'" fill="none" stroke="'+(active?"#6ef6ee":"#436678")+'" stroke-width="'+(active?2.3:1.1)+'" class="'+(active?"signal":"")+'"/>';
      }
    }
    graph.pins.forEach(p=>{
      const [x,y,dx,dy]=pinPosition(p.package);
      const id="pin"+p.package, active=state.selected===id || (trace&&Object.hasOwn(p.functions,state.selected));
      for(const [i,key] of Object.keys(p.functions).entries()){
        if(view!=="die")continue;
        const [u,v]=centers[key], a=trace&&(active||state.selected===key);
        const d=dx?'H'+(x-dx*(24+i*5))+' V'+v+' H'+u:'V'+(y-dy*(23+i*5))+' H'+u+' V'+v;
        out+='<path d="M'+x+' '+y+d+'" fill="none" stroke="'+(a?"#6ef6ee":"#385767")+'" opacity="'+(a?1:.64)+'" class="'+(a?"signal":"")+'"/>';
      }
      const w=dx?34:12,h=dx?12:30, color=active?"#7de5e9":"url(#metal)";
      out+='<g class="lead" data-select="'+id+'" tabindex="0" role="button" aria-label="TQFP '+p.package+' '+(p.alias||p.signal)+'"><rect x="'+(x-w/2)+'" y="'+(y-h/2)+'" width="'+w+'" height="'+h+'" fill="'+color+'" stroke="#829fad"/><text x="'+(x+dx*22)+'" y="'+(y+(dy===0?4:dy*24))+'" text-anchor="'+(dx===-1?"end":dx===1?"start":"middle")+'">'+p.package+' '+(p.alias||p.signal)+'</text></g>';
    });
    if(view==="die"){
      for(const [id,node] of Object.entries(graph.blocks)){
        const [x,y,w,h]=node.xywh, active=id===state.selected;
        out+='<g class="subsystem" data-select="'+id+'" tabindex="0" role="button" aria-label="'+esc(node.label)+'"><rect class="face" x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="2" fill="'+paintBlock(id)+'" stroke="'+(active?"#7cf2f1":"#5a7788")+'"/><rect x="'+(x+4)+'" y="'+(y+3)+'" width="'+(w-8)+'" height="'+(h-6)+'" fill="url(#cells)" pointer-events="none"/><text x="'+(x+8)+'" y="'+(y+18)+'">'+esc(node.label)+'</text></g>';
      }
    }else{
      out+='<text x="348" y="283" style="font-size:22px">ATmega328P · TQFP-32</text><text x="389" y="314">Top view / package numbers</text>';
    }
  }
  $("map").innerHTML=out+"</g>";bindElements();
}
function draw3d(){
  const canvas=$("model"), ctx=canvas.getContext("2d");
  const width=canvas.clientWidth,height=canvas.clientHeight;
  if(!width||!height)return;
  canvas.width=width;canvas.height=height;
  const [rx,rz]=state.rot, scale=width/1080*state.zoom;
  const transform=([x,y,z])=>{
    const a=x*Math.cos(rz)-y*Math.sin(rz), b=x*Math.sin(rz)+y*Math.cos(rz);
    return [width/2+a*scale+state.pan[0],height/2+(b*Math.cos(rx)-z*Math.sin(rx))*scale+state.pan[1],
      b*Math.sin(rx)+z*Math.cos(rx)];
  };
  let faces=[];
  function mesh(vertices, fill, id=null, line="#63808e"){
    const xy=vertices.map(transform);
    faces.push({xy,fill,id,line,depth:xy.reduce((a,b)=>a+b[2],0)/xy.length});
  }
  function box(x,y,z,w,h,d,fill,id=null){
    const a=[x,y,z],b=[x+w,y,z],c=[x+w,y+h,z],e=[x,y+h,z];
    const t=a=>[a[0],a[1],a[2]+d];
    mesh([a,b,t(b),t(a)],"#2f4858",id);mesh([b,c,t(c),t(b)],"#263a49",id);
    mesh([c,e,t(e),t(c)],"#263a49",id);mesh([e,a,t(a),t(e)],"#2f4858",id);
    mesh([t(a),t(b),t(c),t(e)],fill,id,id&&id===state.selected?"#7cf2f1":"#63808e");
  }
  box(-370,-222,0,740,444,29,"#203b4a");
  const rise=state.exploded?105:34;
  box(-354,-205,rise,708,410,7,"#132b37");
  for(const p of state.graph.pins){
    const [x,y,dx,dy]=pinPosition(p.package);
    box(x-470-(dx?17:6),y-284-(dx?6:15),9,dx?34:12,dx?12:30,5,"#a1bac3","pin"+p.package);
    const first=Object.keys(p.functions)[0];
    if(first){
      const [u,v,w,h]=state.graph.blocks[first].xywh;
      mesh([[x-470,y-284,14],[x-470-dx*43,y-284-dy*43,65],
        [u+w/2-470,v+h/2-284,rise+11]],null,null,"#bfa877");
    }
  }
  for(const [id,n] of Object.entries(state.graph.blocks)){
    const [x,y,w,h]=n.xywh;
    box(x-470,y-284,rise+8,w,h,9,paintBlock(id),id);
  }
  faces.sort((a,b)=>a.depth-b.depth);
  const hits=[];
  for(const {xy,fill,id,line} of faces){
    const path=new Path2D();
    xy.forEach(([x,y],i)=>i?path.lineTo(x,y):path.moveTo(x,y));
    if(fill){path.closePath();ctx.fillStyle=fill;ctx.fill(path);}
    ctx.strokeStyle=line;ctx.lineWidth=1;ctx.stroke(path);
    if(id)hits.push([path,id]);
  }
  ctx.fillStyle="#a5bfca";ctx.font="11px monospace";
  ctx.fillText("CONCEPTUAL PACKAGE  /  DRAG TO ROTATE  /  SCROLL TO ZOOM",15,22);
  ctx.fillText(state.exploded?"EXPLODED LAYERS":"DOUBLE-CLICK TO EXPLODE",15,40);
  state.hits=hits;
}
function render(){
  const {bayes,ml,observation}=state.data||{};
  const row=observation||state.rows[state.index-1];
  $("cursor").max=state.rows.length;$("cursor").value=state.index;
  $("counter").textContent=state.index+" / "+state.rows.length;
  $("step").disabled=state.index>=state.rows.length;$("play").disabled=!state.rows.length;
  $("reveal").disabled=state.index===0;
  $("resolution").textContent=!bayes?"Awaiting observations":bayes.unresolved?"Physical cause unresolved":
    "Synthetic signature · "+bayes.ranking[0].name;
  $("ranking").innerHTML=bayes?.entropy!=null?bayes.ranking.map(h=>'<div class="hypothesis"><button data-block="'+
    esc(h.blocks[0]||"")+'">'+esc(h.name)+'</button><span>'+pct(h.probability)+'</span><div class="meter"><i style="width:'+
    (h.probability*100)+'%"></i></div><p>Supports '+esc(h.supporting.join(", ")||"—")+' · Contradicts '+
    esc(h.contradicting.join(", ")||"—")+' · Missing '+esc(h.missing.join(", ")||"—")+'</p></div>').join(""):
    '<p>Physical probabilities require independent instrument observations. '+(ml?.mixed?
      'Mixed verdicts permit a model of input dependence; firmware logic is a candidate explanation.':'')+'</p>';
  for(const b of $("ranking").querySelectorAll("button[data-block]"))b.onclick=()=>{if(b.dataset.block)select(b.dataset.block)};
  $("recommend").innerHTML=(bayes?.recommendations||[]).slice(0,4).map(r=>'<p>'+esc(r.title)+
    (bayes.entropy==null?' <span class="mono">· unobserved</span>':
      ' <span class="mono">· '+r.bits.toFixed(3)+' bits</span>')+'</p>').join("");
  const graph=state.graph, id=state.selected;
  if(graph){
    const block=graph.blocks[id], pin=graph.pins.find(p=>"pin"+p.package===id);
    let content="";
    if(block){
      const pins=graph.pins.filter(p=>Object.hasOwn(p.functions,id));
      content='<h2>'+esc(block.label)+'</h2><p>'+esc(block.description)+'</p><p>Registers '+esc(block.registers.join(" · ")||"—")+
        '</p><p>Pins '+esc(pins.map(p=>(p.alias||p.signal)+" [TQFP "+p.package+"]").join(" · ")||"—")+'</p>';
      const firmware={uart:"Serial transport on the classic reference.",adc:"No ADC samples collected by the bench firmware.",
        mux:"No analog input conversion collected by the bench firmware.",t0:"Classic core timebase and eligible PWM stimulus; no duty observation.",
        t1:"Eligible PWM stimulus on classic reference; selected result pin uses digital output.",
        t2:"Eligible PWM stimulus on classic reference; no duty observation.",spi:"Alternate function only; no SPI operations in the sketch.",
        twi:"Alternate function only; no TWI operations in the sketch.",logic:"Firmware computes the seeded verdict from commanded codes."};
      content+='<p>'+esc(firmware[id]||"Architectural dependency; no independent measurement.")+'</p>';
      const hypotheses=bayes?.ranking.filter(h=>h.blocks.includes(id))||[];
      if(hypotheses.length)content+='<p>'+hypotheses.map(h=>esc(h.name)+" "+pct(h.probability)).join(" · ")+'</p>';
    }else if(pin){
      content='<h2>'+esc(pin.alias||pin.signal)+' · TQFP '+pin.package+'</h2><p>'+esc(pin.signal)+
        (pin.analog_only?" · analog input only":"")+'</p><p>'+Object.entries(pin.functions).map(([k,v])=>
        esc(graph.blocks[k].label+" / "+v)).join(" · ")+'</p>';
    }
    $("selection").innerHTML=content+'<p>Instrument coverage '+pct(bayes?.coverage)+' · entropy '+
      (bayes?.entropy==null?"unavailable":bayes.entropy.toFixed(2)+" bits")+'</p>';
  }
  $("legend").textContent={
    architecture:"Reference topology · screened grid indicates conceptual layout",
    probability:"Red brightness · modeled synthetic hypothesis mass assigned to each block",
    ml:"Cyan brightness · largest local prediction swing among associated command pins",
    trace:"Cyan routes · documented connectivity around selection; trace animation is illustrative",
    uncertainty:"Amber brightness · posterior mass weighted by global diagnostic entropy",
    coverage:"Green · acquired independent probe families associated with the block",
    accumulation:"Blue · acquired probe channels through the current evidence cursor"
  }[$("layer").value]+"  /  Neutral regions have no applicable score";
  $("trial").textContent=row?JSON.stringify(row,null,2):"No trial selected.";
  $("ml").innerHTML=ml?'<p>'+esc(ml.status)+'</p><p>Held-out balanced accuracy '+pct(ml.heldout)+
    ' · Repeat groups with mixed outcomes '+(ml.inconsistent??"—")+' · Latest predicted failure '+pct(ml.risk)+
    ' · Tree disagreement '+pct(ml.disagreement)+'</p>'+
    (ml.sparse_neighbor?'<p>Nearest observed neighbor is far in the observed command ranges.</p>':'')+
    (ml.impacts?'<p>Local counterfactuals keep other commands fixed. Distance is normalized nearest-observation distance; large values flag extrapolation.</p>'+
      Object.entries(ml.impacts).sort((a,b)=>ml.sensitivity[b[0]]-ml.sensitivity[a[0]]).slice(0,8).map(([p,v])=>
      '<p class="mono">'+esc(p)+' Δ '+v.delta.toFixed(2)+' · crossing '+esc(v.crossings.map(x=>x.toFixed(2)).join(", ")||"—")+
      ' V eq. · distance '+v.distance.toFixed(2)+'</p>').join("")+
      '<p>Pair interactions '+ml.pairs.map(p=>esc(p.pins.join(" × "))+" "+p.interaction.toFixed(2)).join(" · ")+'</p>':""):"";
  drawMap();drawTimeline();
}
function drawTimeline(){
  const canvas=$("timeline"), w=canvas.clientWidth,h=116;
  if(!w)return;
  canvas.width=w;
  const ctx=canvas.getContext("2d");
  ctx.fillStyle="#0a141d";ctx.fillRect(0,0,w,h);
  ctx.font="11px monospace";ctx.fillStyle="#a6c0ce";
  ctx.fillText("TRIAL VERDICTS  /  ENTROPY (CYAN)  /  TOP POSTERIOR (AMBER)",13,16);
  const count=state.rows.length;
  if(!count)return;
  const dx=(w-26)/count, prior=Number($("prior").value);
  state.rows.forEach((r,i)=>{
    const x=13+i*dx;
    ctx.fillStyle=i>=state.index?"#3a4b56":r.outcome==="PASS"?"#61d8ac":"#ff6377";
    ctx.fillRect(x,30,Math.max(1,dx-1),16);
  });
  for(const [color, metric] of [["#64dcea",b=>b.entropy/Math.log2(9)],["#f9b960",b=>b.ranking[0].probability]]){
    ctx.beginPath();ctx.strokeStyle=color;
    let start=true;
    for(let i=1;i<=state.index;i++){
      const bayes=state.history.get(i+":"+prior)?.bayes;
      if(bayes?.entropy==null)continue;
      const x=13+(i-.5)*dx,y=105-50*metric(bayes);
      start?ctx.moveTo(x,y):ctx.lineTo(x,y);start=false;
    }
    ctx.stroke();
  }
  ctx.fillStyle="#ffffff";ctx.fillRect(13+state.index*dx,28,1,80);
}
function bind(){
  const action=f=>async event=>{try{await f(event)}catch(err){message(err.message,true)}};
  $("mode").onchange=action(async()=>{sourceChanged();if(mode()!=="lab")await connect();});
  $("connect").onclick=action(connect);$("load").onclick=action(load);$("play").onclick=play;
  $("backend").onchange=action(async()=>{if(mode()!=="lab"){sourceChanged();await connect();}});
  $("step").onclick=action(()=>{stop();return show(state.index+1)});
  $("end").onclick=action(()=>{stop();return show(state.rows.length)});
  $("cursor").oninput=action(()=>{stop();return show(Number($("cursor").value))});
  $("timeline").onclick=action(e=>{stop();return show(Math.ceil((e.offsetX-13)/(e.target.clientWidth-26)*state.rows.length))});
  $("prior").onchange=action(()=>show(state.index));
  $("layer").onchange=render;$("view").onchange=render;
  $("reset").onclick=()=>{state.pan=[0,0];state.zoom=1;state.rot=[-.85,.45];drawMap()};
  $("presentation").onclick=action(()=>document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen());
  $("reveal").onclick=()=>message("SYNTHETIC GROUND TRUTH  /  "+state.scenarios[state.scenario]);
  window.addEventListener("resize",()=>{drawMap();drawTimeline()});
  for(const el of [$("map"),$("model")]){
    let drag=null;
    el.onpointerdown=e=>{drag={x:e.clientX,y:e.clientY,moved:false}};
    el.onpointermove=e=>{
      if(!drag||!e.buttons)return;
      const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
      if(!drag.moved&&Math.abs(dx)+Math.abs(dy)<4)return;
      drag={x:e.clientX,y:e.clientY,moved:true};
      if(el.id==="model"){state.rot[0]+=dy*.009;state.rot[1]+=dx*.009;}
      else{const factor=940/el.clientWidth;state.pan[0]+=dx*factor;state.pan[1]+=dy*factor;}
      drawMap();
    };
    el.onpointerup=e=>{
      if(el.id==="model"&&!drag?.moved){
        const ctx=el.getContext("2d"), hit=[...(state.hits||[])].reverse().find(([path])=>ctx.isPointInPath(path,e.offsetX,e.offsetY));
        if(hit)select(hit[1]);
      }
      drag=null;
    };
    el.addEventListener("wheel",e=>{e.preventDefault();state.zoom=Math.max(.6,Math.min(3,state.zoom*Math.exp(-e.deltaY*.001)));drawMap()},{passive:false});
  }
  $("model").ondblclick=()=>{state.exploded=!state.exploded;drawMap()};
  setInterval(poll,2500);
}
(async()=>{
  try {
    const [graph,scenarios]=await Promise.all([api("architecture"),api("scenarios")]);
    state.graph=graph;state.scenarios=scenarios;
    $("scenario").replaceChildren(...Object.entries(scenarios).map(([id,label])=>new Option(label,id)));
    bind();render();
  }catch(err){message(err.message,true)}
})();

