import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { ALL_PINS } from "../../lib/contract.ts";

const M = (color: string, roughness = 0.72, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
const mats = {
  blue: M("#1764dc"), white: M("#f0efe9"), board: M("#087c4a", .6), gold: M("#d8b04d", .34, .68), steel: M("#aeb8c0", .32, .65), black: M("#202328", .48), chip: M("#14171b", .3), cream: M("#e6e3d9"), red: M("#d83239"), silver: M("#c9d0d4", .28, .72), dark: M("#111418", .4), cableBlue: M("#2876d5", .42), cableBlack: M("#1b1d20", .5), silk: M("#dfe8dd", .7),
};
const boxGeo = new THREE.BoxGeometry(1, 1, 1);
function box(g: THREE.Group, mat: THREE.Material, x: number, y: number, z: number, sx: number, sy: number, sz: number, name?: string) {
  const mesh = new THREE.Mesh(boxGeo, mat); mesh.position.set(x, y, z); mesh.scale.set(sx, sy, sz); mesh.name = name ?? ""; mesh.castShadow = true; mesh.receiveShadow = true; g.add(mesh); return mesh;
}
function cylinder(g: THREE.Group, mat: THREE.Material, x: number, y: number, z: number, r: number, h: number, segments = 12) {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, segments), mat); mesh.position.set(x, y, z); mesh.castShadow = true; g.add(mesh); return mesh;
}
function line(g: THREE.Group, points: THREE.Vector3[], color: string, radius = .85) {
  const curve = new THREE.CatmullRomCurve3(points); const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, Math.max(24, points.length * 8), radius, 7, false), M(color, .48)); mesh.castShadow = true; g.add(mesh); return mesh;
}
function braidedShield() {
  // Crossed metallic strands underneath the translucent USB jacket.
  const w=64,h=32,data=new Uint8Array(w*h*4);
  for(let y=0;y<h;y++) for(let x=0;x<w;x++) {
    const a=Math.abs(Math.sin((x/w*4+y/h*4)*Math.PI));
    const b=Math.abs(Math.sin((x/w*4-y/h*4)*Math.PI));
    const v=Math.round(95+105*Math.max(a**8,b**8));const i=(y*w+x)*4;
    data[i]=v;data[i+1]=v+4;data[i+2]=v+9;data[i+3]=255;
  }
  const t=new THREE.DataTexture(data,w,h,THREE.RGBAFormat);t.colorSpace=THREE.SRGBColorSpace;
  t.wrapS=t.wrapT=THREE.RepeatWrapping;t.magFilter=THREE.LinearFilter;t.minFilter=THREE.LinearMipMapLinearFilter;t.generateMipmaps=true;t.needsUpdate=true;return t;
}
function coveredCable(g:THREE.Group, points:THREE.Vector3[], type:"shielded"|"ethernet"|"black", radius:number) {
  const curve=new THREE.CatmullRomCurve3(points), segments=Math.max(48,points.length*12);
  if(type==="shielded") {
    const weave=braidedShield();weave.repeat.set(curve.getLength()/5,1);
    const core=new THREE.Mesh(new THREE.TubeGeometry(curve,segments,radius*.71,10,false),new THREE.MeshStandardMaterial({map:weave,metalness:.52,roughness:.38}));g.add(core);
    const jacket=new THREE.Mesh(new THREE.TubeGeometry(curve,segments,radius,12,false),new THREE.MeshStandardMaterial({color:"#217bcf",roughness:.23,metalness:.04,transparent:true,opacity:.53,depthWrite:false}));
    jacket.renderOrder=2;jacket.castShadow=true;g.add(jacket);
  } else {
    const mat=type==="ethernet"?M("#1759bb",.43):M("#202226",.38);
    const tube=new THREE.Mesh(new THREE.TubeGeometry(curve,segments,radius,12,false),mat);tube.castShadow=true;g.add(tube);
  }
}
function moldedPlug(g:THREE.Group, start:THREE.Vector3, end:THREE.Vector3, type:"shielded"|"ethernet"|"black") {
  const plug=new THREE.Group();plug.position.copy(start);const direction=end.clone().sub(start), length=direction.length();
  plug.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1),direction.normalize());g.add(plug);
  const ethernet=type==="ethernet", black=type==="black";
  const width=ethernet?9:8, height=ethernet?5.8:4.8;
  const rounded=(mat:THREE.Material,z:number,w:number,h:number,d:number,r:number)=>{
    const m=new THREE.Mesh(new RoundedBoxGeometry(w,h,d,2,r),mat);m.position.z=z;m.castShadow=true;plug.add(m);return m;
  };
  rounded(mats.silver,1.4,width*.87,height*.76,3,.45);
  const shell=type==="shielded"?new THREE.MeshStandardMaterial({color:"#2787d7",roughness:.24,transparent:true,opacity:.58,depthWrite:false}):type==="ethernet"?M("#1c5bc0",.4):M("#25272b",.39);
  if(type==="shielded") rounded(mats.steel,length*.34,width*.65,height*.62,length*.30,.5);
  rounded(shell,length*.34,width,height,length*.42,.9);
  const boot=type==="shielded"?M("#286ab0",.42):type==="ethernet"?M("#174da5",.49):M("#26282c",.46);
  rounded(boot,length*.71,width*.68,height*.78,length*.40,.8);
  for(let i=0;i<4;i++) rounded(boot,length*(.57+i*.105),width*(.77-i*.045),height*(.88-i*.045),length*.045,.34);
  if(ethernet) {
    const latch=new THREE.Mesh(new RoundedBoxGeometry(2.5,.75,length*.30,2,.3),M("#6293dc",.4));latch.position.set(0,height*.52,length*.25);plug.add(latch);
  }
}
function ribbon(g: THREE.Group, points: THREE.Vector3[]) {
  const curve=new THREE.CatmullRomCurve3(points); const vertices:number[]=[]; const indices:number[]=[];
  const count=48;
  for(let i=0;i<=count;i++) {const p=curve.getPoint(i/count);vertices.push(p.x,p.y,p.z-3.6,p.x,p.y,p.z+3.6);if(i<count){const k=i*2;indices.push(k,k+1,k+2,k+1,k+3,k+2);}}
  const geometry=new THREE.BufferGeometry();geometry.setAttribute("position",new THREE.Float32BufferAttribute(vertices,3));geometry.setIndex(indices);geometry.computeVertexNormals();
  const strip=new THREE.Mesh(geometry,new THREE.MeshStandardMaterial({color:"#ece7d8",roughness:.77,side:THREE.DoubleSide}));strip.castShadow=true;g.add(strip);
  const ink=M("#aaa697",.8);
  for(let j=0;j<15;j++){const z=-3.2+j*.45;const pts=Array.from({length:25},(_,i)=>{const p=curve.getPoint(i/24);return new THREE.Vector3(p.x,p.y+.035,p.z+z);});const mesh=new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts),32,.035,4,false),ink);g.add(mesh);}
}
function label(g: THREE.Group, text: string, x: number, y: number, z: number, width: number, height: number, color = "#e7eee8", bg = "rgba(0,0,0,0)") {
  if (typeof document === "undefined") return;
  const canvas = document.createElement("canvas"); canvas.width = 256; canvas.height = 64;
  const c = canvas.getContext("2d"); if (!c) return; c.clearRect(0, 0, 256, 64); c.fillStyle = bg; c.fillRect(0, 0, 256, 64); c.fillStyle = color; c.font = "bold 30px Arial"; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText(text, 128, 32);
  const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace;
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide, depthWrite: false })); plane.rotation.x=-Math.PI/2; plane.position.set(x, y, z); g.add(plane);
}
function railwayScreenTexture() {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas"); c.width=512; c.height=320;
  const ctx=c.getContext("2d"); if(!ctx) return null;
  const sky=ctx.createLinearGradient(0,0,0,220); sky.addColorStop(0,"#75a6ca"); sky.addColorStop(1,"#d5d4b7"); ctx.fillStyle=sky; ctx.fillRect(0,0,512,320);
  ctx.fillStyle="#74916d"; ctx.beginPath(); ctx.moveTo(0,205); ctx.lineTo(95,150); ctx.lineTo(180,192); ctx.lineTo(278,138); ctx.lineTo(390,194); ctx.lineTo(512,144); ctx.lineTo(512,320); ctx.lineTo(0,320); ctx.fill();
  ctx.fillStyle="#a0a77b"; ctx.fillRect(0,214,512,106);
  // Parallel ballast and converging rails, like a railway cab-view wallpaper.
  ctx.strokeStyle="#6f6557"; ctx.lineWidth=28; ctx.beginPath(); ctx.moveTo(90,320); ctx.lineTo(220,213); ctx.lineTo(325,182); ctx.stroke();
  ctx.strokeStyle="#bec1b8"; ctx.lineWidth=8; ctx.beginPath(); ctx.moveTo(74,320); ctx.lineTo(222,212); ctx.lineTo(321,182); ctx.moveTo(147,320); ctx.lineTo(244,215); ctx.lineTo(339,182); ctx.stroke();
  ctx.strokeStyle="#514a43"; ctx.lineWidth=3; for(let i=0;i<13;i++){const y=224+i*8;ctx.beginPath();ctx.moveTo(207-i*9,y);ctx.lineTo(347+i*8,y);ctx.stroke();}
  // Small pale locomotive silhouette on the distant track.
  ctx.fillStyle="#d8ded9"; ctx.fillRect(304,193,65,15); ctx.fillRect(321,182,32,14); ctx.fillStyle="#293744"; ctx.fillRect(329,185,13,7); ctx.beginPath();ctx.arc(318,210,7,0,Math.PI*2);ctx.arc(357,210,7,0,Math.PI*2);ctx.fill();
  ctx.fillStyle="rgba(19,32,42,.5)";ctx.fillRect(0,0,512,26);ctx.fillStyle="#e8f0f4";ctx.font="16px Arial";ctx.fillText("●  ◉  ▮  15:25",12,18);
  const tex=new THREE.CanvasTexture(c);tex.colorSpace=THREE.SRGBColorSpace;return tex;
}

const backPins: string[] = ["D12","D11","D10","D9","D8","D7","D6","D5","D4","D3","D2","GND","RST","RX0","TX1"];
const frontPins: string[] = ["D13","3V3","AREF","A0","A1","A2","A3","A4","A5","A6","A7","5V","RST","GND","VIN"];

function nanoSilkscreen(g:THREE.Group, rear:boolean, bx:number, bz:number) {
  if(typeof document === "undefined") return;
  const canvas=document.createElement("canvas");canvas.width=900;canvas.height=360;
  const c=canvas.getContext("2d");if(!c)return;
  const s=20;
  c.strokeStyle="rgba(116,181,184,.48)";c.lineWidth=2;
  for(let i=0;i<15;i++)for(const side of [0,1]){const u=(4.72+i*2.54)*s,v=(side?16.51:1.27)*s;const cu=25*s,cv=9*s;c.beginPath();c.moveTo(u,v);c.lineTo(u,(side?13.1:4.9)*s);c.lineTo(u+(cu-u)*.18,cv+(side?2.5:-2.5)*s);c.stroke();}
  c.fillStyle="#e4eee7";c.font="bold 20px Arial";c.textAlign="center";c.textBaseline="middle";
  for(let i=0;i<15;i++){c.fillText(backPins[i]!, (4.72+i*2.54)*s,3.6*s);c.fillText(frontPins[i]!, (4.72+i*2.54)*s,14.2*s);}
  c.font="bold 26px Arial";c.fillText("NANO",15*s,9*s);
  c.strokeStyle="#d9e6dc";c.lineWidth=2;c.strokeRect(20*s,4.1*s,10*s,9.8*s);
  c.font="16px Arial";c.fillText("PWR",10.6*s,11.8*s);c.fillText("ICSP",35*s,9*s);
  const texture=new THREE.CanvasTexture(canvas);texture.colorSpace=THREE.SRGBColorSpace;
  const holder=new THREE.Group();holder.position.set(bx+(rear?22.5:9),11.68,bz+(rear?9:22.5));if(!rear)holder.rotation.y=Math.PI/2;g.add(holder);
  const plane=new THREE.Mesh(new THREE.PlaneGeometry(45,18),new THREE.MeshBasicMaterial({map:texture,transparent:true,depthWrite:false,side:THREE.DoubleSide}));plane.rotation.x=-Math.PI/2;holder.add(plane);
}

function breadboard(g: THREE.Group, x0: number, z0: number, w: number, d: number, across=false) {
  // Molded white rail board with a shallow center trench and densely repeated terminal holes.
  box(g, M("#dedbd0"), x0 + w/2, 4.15, z0 + d/2, w-2, 7.8, d-2, "breadboard riser");
  box(g, mats.cream, x0 + w/2, 9.4, z0 + d/2, w, 1.8, d, "breadboard");
  const length=across?w:d, width=across?d:w, shift=(width-55)/2;
  const positions: [number,number][]=[];
  const hole=(u:number,v:number)=>positions.push(across?[x0+u,z0+v]:[x0+v,z0+u]);
  const rows=[12.7,15.24,17.78,20.32,22.86,30.48,33.02,35.56,38.1,40.64];
  const n=Math.floor((length-9.4)/2.54)+1;
  for(let i=0;i<n;i++) {const u=4.7+i*2.54;rows.forEach(v=>hole(u,shift+v));if(i%6!==5) [3,5.5,47.4,50].forEach(v=>hole(u,shift+v));for(let v=2.5;v<shift-1;v+=2.54)hole(u,v);for(let v=width-shift+2;v<width-1;v+=2.54)hole(u,v);}
  const inst = new THREE.InstancedMesh(new THREE.CylinderGeometry(.43, .43, .12, 8), M("#777970", .9), positions.length);
  const temp = new THREE.Object3D(); let k = 0;
  for(const [x,z] of positions){temp.position.set(x,10.3,z);temp.updateMatrix();inst.setMatrixAt(k++,temp.matrix);}
  inst.count = k; inst.instanceMatrix.needsUpdate = true; inst.receiveShadow = true; g.add(inst);
  if(across) box(g,M("#d0cec5",.84),x0+w/2,10.25,z0+d/2,w-5,.12,.75,"breadboard-trench");
  else box(g,M("#d0cec5",.84),x0+w/2,10.25,z0+d/2,.75,.12,d-5,"breadboard-trench");
  // Power rails and repeated polarity marks.
  for (const [dx,color] of [[3.2,"#d84b48"],[6.8,"#3c70bd"],[w-6.8,"#3c70bd"],[w-3.2,"#d84b48"]] as const) {
    if(across) box(g,M(color,.55),x0+w/2,10.29,z0+dx,w-7,.1,.34);
    else box(g,M(color,.55),x0+dx,10.29,z0+d/2,.34,.1,d-7);
  }
}

function nano(g: THREE.Group, rear: boolean) {
  // Same footprint/orientation as scene.ts; the controller board stands vertically in plan.
    const bx = rear ? 137 : 153.59, bz = rear ? 17 : 110.24;
  const sx = rear ? 45 : 18, sz = rear ? 18 : 45;
  box(g,M("#176aab",.55),bx+sx/2,10.9,bz+sz/2,sx,1.5,sz,"Arduino Nano PCB");
  nanoSilkscreen(g,rear,bx,bz);
  // USB socket, crystal, regulator, capacitor, IC and recognizable silkscreen.
  if(rear) box(g,mats.silver,bx+2.5,12.8,bz+9,5,3.8,8.8,"mini USB socket");
  else box(g,mats.silver,bx+sx/2,12.8,bz+sz-2.5,8.8,3.8,5,"mini USB socket");
  const chip=new THREE.Group();chip.position.set(bx+(rear?25:9),11.8,bz+(rear?9:20));chip.rotation.y=Math.PI/4;g.add(chip);
  box(chip,mats.chip,0,1,0,7,2,7,"ATmega328P");
  label(chip,"328P",0,2.03,0,5,1.1,"#aeb8c0");
  for(let i=0;i<8;i++){const t=-2.8+i*.8;box(chip,mats.silver,t,.38,3.85,.42,.35,1.1);box(chip,mats.silver,t,.38,-3.85,.42,.35,1.1);box(chip,mats.silver,3.85,.38,t,1.1,.35,.42);box(chip,mats.silver,-3.85,.38,t,1.1,.35,.42);}
  box(g,mats.steel,bx+(rear?31.5:8),11.9,bz+(rear?9:sz/2-8),4.2,1.8,3.4);
  box(g,mats.black,bx+(rear?10:8),12,bz+(rear?9:sz/2+8),4,1.4,3);
  // Power indicator and surface mounted passives.
  const lx=bx+(rear?10.6:9.9),lz=bz+(rear?9.9:45-10.6);
  const led=M("#ff302a",.28);led.emissive.set("#ff160d");led.emissiveIntensity=1.8;
  box(g,mats.dark,lx,12,lz,1.5,.65,1.2);box(g,led,lx,12.42,lz,1,.32,.85,"red power LED");
  for(let i=0;i<5;i++) {const x=rear?bx+32+i*.9:bx+4.5,z=rear?bz+8:bz+8+i*.9;box(g,mats.silver,x,11.95,z,.55,.5,1.25);}
  // Header bodies, gold sockets and individually addressable long pin contacts.
  const rows = rear ? [{names:backPins,x:bx+4.72,z:bz+1.27,along:"x" as const},{names:frontPins,x:bx+4.72,z:bz+16.51,along:"x" as const}] : [{names:backPins,x:bx+1.27,z:bz+40.52,along:"-z" as const},{names:frontPins,x:bx+16.51,z:bz+40.52,along:"-z" as const}];
  const headerMat = M("#25272a",.58);
  for (const row of rows) {
    if (rear) box(g,headerMat,row.x+((row.names.length-1)*2.54)/2,12.1,row.z,38.4,1.6,2.2,"female header");
    else box(g,headerMat,row.x,12.1,row.z-((row.names.length-1)*2.54)/2,2.2,1.6,38.4,"female header");
    row.names.forEach((pin,i)=>{
      const px=rear?row.x+i*2.54:row.x, pz=rear?row.z:row.z-i*2.54;
      cylinder(g,mats.gold,px,11.92,pz,.86,.32,12);
      const active=!rear && (ALL_PINS as readonly string[]).includes(pin);
      const stem=box(g,active?M("#d5b45f",.28,.72):mats.gold,px,14.8,pz,.58,5.2,.58,`pin ${pin}`);
      if(active){stem.userData.pin=pin;stem.userData.kind="pin";}
      // Small socket collar on top for a crisp, visible pin anchor.
      cylinder(g,mats.gold,px,17.45,pz,.48,.22,10);
    });
  }
  // Micro USB shell front face and retaining tabs.
  if(rear) { box(g,mats.dark,bx+.8,12.8,bz+9,1.5,3.1,7.4); }
  return { bx,bz,sx,sz };
}

export function addHardware(group: THREE.Group) {
  // Blue edged white bench plate and subtle dappled desktop mat.
  box(group,mats.blue,150,-1.65,115,300,2.7,230,"blue edged base");
  box(group,mats.white,150,-.12,115,284,.34,214,"white work surface");
  // Main and rear test breadboards.
  breadboard(group,123,62,73,165); breadboard(group,132,1,55,55,true);
  // Nano assemblies and their pin positions.
  nano(group,true); nano(group,false);
  // Raspberry Pi red protective case with inset screen and front connector openings.
  box(group,mats.red,61,3.9,188,92,8,66,"red Raspberry Pi case");
  box(group,M("#8d2027"),61,8,188,90,1.2,64,"case seam");
  box(group,M("#14181c"),61,8.8,185,76,1.1,51,"LCD bezel");
  box(group,M("#0b1117",.32),61,9.5,185,69,.55,44,"LCD glass");
  const displayTexture=railwayScreenTexture();
  if(displayTexture){const display=new THREE.Mesh(new THREE.PlaneGeometry(68,43),new THREE.MeshBasicMaterial({map:displayTexture,side:THREE.DoubleSide,polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2}));display.rotation.x=-Math.PI/2;display.position.set(61,10.1,185);display.renderOrder=2;group.add(display);}
  // USB and HDMI sockets along the right case edge.
  for(const z of [180.3,194.4]) { box(group,mats.silver,108,4.4,z,13,5,8,"USB port"); box(group,mats.dark,114,4.5,z,2,3.5,6); }
  box(group,mats.silver,108,4.4,165.5,13,6.5,11.2,"Ethernet port");
  moldedPlug(group,new THREE.Vector3(114,5,165.5),new THREE.Vector3(125,15,169),"ethernet");
  coveredCable(group,[new THREE.Vector3(125,15,169),new THREE.Vector3(135,17,183),new THREE.Vector3(141,17,202),new THREE.Vector3(147,16,228),new THREE.Vector3(150,1,239)],"ethernet",2.1);
  moldedPlug(group,new THREE.Vector3(114,5,180.3),new THREE.Vector3(124,15,176),"shielded");
  moldedPlug(group,new THREE.Vector3(114,5,194.4),new THREE.Vector3(124,15,198),"black");
  coveredCable(group,[new THREE.Vector3(124,15,198),new THREE.Vector3(130,17,205),new THREE.Vector3(132,17,223),new THREE.Vector3(139,1,239)],"black",2.2);
  // CSI camera module on foam stand, with lens and flat ribbon to Pi.
  box(group,mats.cream,-4,2.3,179,22,2.5,22,"camera riser");
  box(group,mats.board,-4,4.2,179,22,1.4,22,"CSI camera PCB");
  box(group,mats.black,-4,6.2,179,9.8,1.8,9.8,"lens housing");
  cylinder(group,mats.silver,-4,7.5,179,4.05,1.2,32);
  cylinder(group,M("#29485d",.22),-4,8.18,179,2.8,.2,32);
  // Ribbon is a flat, broad curved strip following the source layout.
  const ribbonPts=[[7,5.4,180],[8.3,9,179.6],[9.3,15,178.7],[10.1,20,177.9],[11.8,22,177.7],[13.6,21,178.2],[14.6,17.2,179.4],[15.2,13.2,180.8],[16.5,11,181.7]].map(p=>new THREE.Vector3(p[0]!,p[1]!,p[2]!));
  ribbon(group,ribbonPts);
  // Buzzer at board foreground.
  cylinder(group,mats.black,175,13.8,195,4.4,7,28); cylinder(group,M("#3b4044"),175,17.4,195,3.8,.18,28);
  box(group,mats.dark,175,17.52,195,.8,.12,.8);
  line(group,[new THREE.Vector3(173,11,195),new THREE.Vector3(173,16,195),new THREE.Vector3(180,19,184),new THREE.Vector3(179,20,165),new THREE.Vector3(170.1,17.7,150.52)],"#f0eee6",.65);
  // Shielded USB cable runs from the Pi to the left-facing rear Nano socket.
  moldedPlug(group,new THREE.Vector3(137,12.8,26),new THREE.Vector3(124,13,29),"shielded");
  coveredCable(group,[new THREE.Vector3(124,15,176),new THREE.Vector3(134,19,168),new THREE.Vector3(112,20,163),new THREE.Vector3(102,19,146),new THREE.Vector3(106,18,105),new THREE.Vector3(119,16,63),new THREE.Vector3(126,14,39),new THREE.Vector3(124,13,29)],"shielded",1.8);
  // The main Nano has a molded black USB plug facing the front of the bench.
  moldedPlug(group,new THREE.Vector3(162.6,12.8,155.24),new THREE.Vector3(162.6,15,168),"black");
  coveredCable(group,[new THREE.Vector3(162.6,15,168),new THREE.Vector3(162.8,17,179),new THREE.Vector3(164,17,198),new THREE.Vector3(164,16,228),new THREE.Vector3(164,1,239)],"black",2.2);
  // A desktop-like fine grain hint in the board-free areas, via a few restrained streaks.
  const grain=M("#ffffff",.9); grain.transparent=true; grain.opacity=.055;
  for(let i=0;i<16;i++) box(group,grain,25+i*16,.08,224-(i%4)*13,11,.015,.14);
  return group;
}
