// Physical dimensions are in millimetres. Projection units are scaled by drawing.ts.
import { boxCorners, figureSvg, fitProjection, type Point3 } from "../iso/iso-kit.ts";
import { ALL_PINS, DEFAULT_OUTPUT_PIN, type NanoPin } from "../../lib/contract.ts";
import { createDrawing, S, type Drawing } from "./drawing.ts";
import { drawLedBoards, LED_TERMINALS } from "./led.ts";
import { drawPi, USB_PORT } from "./pi.ts";

const W = 930, H = 600;
export const NANO_BACK = ["D12", "D11", "D10", "D9", "D8", "D7", "D6", "D5", "D4", "D3", "D2", "GND", "RST", "RX0", "TX1"];
export const NANO_FRONT = ["D13", "3V3", "AREF", "A0", "A1", "A2", "A3", "A4", "A5", "A6", "A7", "5V", "RST", "GND", "VIN"];
const MAIN = { x: 153.59, y: 155.24 };
const REAR = { x: 137, y: 17 };
const BOARD_Z = 8.5, NANO_Z = 10.9, TOP = 12.5;

function breadboard(ctx: Drawing, x: number, y: number, w: number, d: number, across: boolean) {
  const { box, pt, line } = ctx;
  // The long axis of the hole grid follows the length of the board.
  const p = (u: number, v: number, z: number): Point3 => across ? [x + u, y + v, z] : [x + v, y + u, z];
  const paths: string[] = [];
  const hole = (u: number, v: number) => {
    const [a,b,z] = p(u,v,BOARD_Z + .025);
    const r = .48;
    paths.push(`M${pt(a-r,b-r,z)}L${pt(a+r,b-r,z)}L${pt(a+r,b+r,z)}L${pt(a-r,b+r,z)}Z`);
  };
  const length = across ? w : d;
  const width = across ? d : w;
  // The central 55 mm section follows the standard 2.54 mm pitch.
  const shift = (width - 55) / 2;
  const rows = [12.7,15.24,17.78,20.32,22.86,30.48,33.02,35.56,38.1,40.64];
  const count = Math.floor((length - 9.4) / 2.54) + 1;
  for (let i=0;i<count;i++) {
    const u=4.7+i*2.54;
    rows.forEach(v=>hole(u,shift+v));
    if (i%6 !== 5) [3,5.5,47.4,50].forEach(v=>hole(u,shift+v));
    for (let v=2.5;v<shift-1;v+=2.54) hole(u,v);
    for (let v=width-shift+2;v<width-1;v+=2.54) hole(u,v);
  }
  const channel = line([p(2,shift+26.6,BOARD_Z+.03),p(length-2,shift+26.6,BOARD_Z+.03)],"channel-line");
  let rails="";
  for (const [v,cls] of [[1.2,"rail-red"],[7.4,"rail-blue"],[45.4,"rail-blue"],[52.2,"rail-red"]] as const) {
    rails += line([p(3,shift+v,BOARD_Z+.04),p(length-3,shift+v,BOARD_Z+.04)],cls);
  }
  return box("bread",x,y,w,d,0,BOARD_Z,1.8).svg + `<path class="hole" d="${paths.join("")}"/>` + channel + rails;
}

function nano(ctx: Drawing, origin: {x:number;y:number}, vertical: boolean, outputPin: NanoPin, live: boolean) {
  const { box, disc, flat, pt, text, line, at } = ctx;
  const p = (x:number,y:number,z:number): Point3 => vertical ? [origin.x+y,origin.y-x,z] : [origin.x+x,origin.y+y,z];
  const rect = (m:string,x:number,y:number,w:number,d:number,z:number,h:number,r=.3,extra="") =>
    vertical ? box(m,origin.x+y,origin.y-x-w,d,w,z,h,r,extra).svg : box(m,origin.x+x,origin.y+y,w,d,z,h,r,extra).svg;
  const dot = (x:number,y:number,z:number,r:number,cls:string) => disc(...p(x,y,z),r,cls);
  const label = (x:number,y:number,z:number,s:string,size:number,cls:string) =>
    text(...p(x,y,z),s,size,cls,"middle",vertical?"y":"x");
  const trace = (coords: Point3[], cls:string) => line(coords.map(([x,y,z])=>p(x,y,z)),cls);
  let out=rect("plastic",3.45,0,38.1,2.54,BOARD_Z,2.4)+rect("plastic",3.45,15.24,38.1,2.54,BOARD_Z,2.4);
  out+=rect("pcb-nano",0,0,45,18,NANO_Z,1.6,1);
  for (const [row,names] of [[1.27,NANO_BACK],[16.51,NANO_FRONT]] as const) {
    names.forEach((name,i)=>{
      const x=4.72+i*2.54;
      out+=dot(x,row,TOP+.04,.95,"gold-pad");
      out+=label(x,row<5?3.35:14.3,TOP+.05,name,.95,"silk-pin");
      if (live && (ALL_PINS as readonly string[]).includes(name)) {
        const [sx,sy]=at(...p(x,row,TOP+.15));
        out+=`<circle data-pin-glow="${name}" data-role="${name===outputPin?"output":"input"}" class="pin-led" cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="2.6" style="opacity:0"/>`;
        if(name===outputPin) out+=`<circle class="pin-led-ring" cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="4.1"/>`;
      }
    });
  }
  out+=rect("steel",-1.5,5.4,9.4,7.7,TOP,3.9,.9);
  const st=p(.5,6.8,TOP+3.9);
  out+=vertical ? flat(origin.x+7.1,origin.y-6.5,4.5,5.8,st[2],"stamp") : flat(st[0],st[1],5.5,4.9,st[2],"stamp");
  out+=rect("steel",31.5,7.3,4,3.4,TOP,1.6)+dot(33.5,9,TOP+1.7,1,"gold-pad");
  out+=rect("plastic",38,5.2,4.8,7.6,TOP,2.4);
  for(let i=0;i<4;i++) out+=rect("ivory",9.8,6.2+i*1.65,1.6,.9,TOP,.7);
  out+=dot(10.6,9.9,TOP+.8,.45,"led-pwr");
  const diamond=(r:number,z:number)=>[[25-r,9,z],[25,9-r,z],[25+r,9,z],[25,9+r,z]].map(([x,y,h])=>pt(...p(x!,y!,h!))).join("L");
  for(let e=0;e<4;e++) for(let i=1;i<=7;i++) {
    const corners=[[19.6,9],[25,3.6],[30.4,9],[25,14.4]];
    const a=corners[e]!, b=corners[(e+1)%4]!, t=i/8;
    const x=a[0]!+(b[0]!-a[0]!)*t, y=a[1]!+(b[1]!-a[1]!)*t;
    out+=trace([[x,y,TOP+.1],[x+(25-x)*.22,y+(9-y)*.22,TOP+.5]],"leg");
  }
  out+=`<path class="chip-side" d="M${diamond(4.4,TOP)}Z"/><path class="chip-top" d="M${diamond(4.4,TOP+1.2)}Z"/>`;
  out+=label(25,9,TOP+1.2,"328P",1.05,"chip-text")+label(14.3,9,TOP,"NANO",1.05,"silk");
  return out;
}

// A routed cubic with independently chosen control points.
function route(ctx: Drawing, a: Point3, c: Point3, d: Point3, b: Point3, cls: string, attrs="") {
  const {pt}=ctx;
  return `<path class="${cls}" ${attrs} d="M${pt(...a)}C${pt(...c)} ${pt(...d)} ${pt(...b)}"/>`;
}

function remapLedHooks(svg: string, outputPin: NanoPin) {
  const defaultInputs=ALL_PINS.filter(pin=>pin!==DEFAULT_OUTPUT_PIN);
  return svg.replace(/data-(glow|core)="(out|\d+)"/g, (_all, attr:string, key:string) => {
    const pin=key==="out" ? DEFAULT_OUTPUT_PIN : defaultInputs[Number(key)]!;
    const visual=pin===outputPin ? "out" : String(ALL_PINS.filter(p=>p!==outputPin).indexOf(pin));
    return `data-${attr}="${visual}"`;
  });
}

export function buildScene(outputPin: NanoPin = DEFAULT_OUTPUT_PIN) {
  const projection=fitProjection([...boxCorners({x:-18*S,y:0,w:318*S,d:242*S,r:4*S},-3*S,42*S), ...boxCorners({x:0,y:0,w:300*S,d:230*S,r:4*S},-3*S,42*S)],W,H,{pad:20,azimuth:80,elevation:58});
  const ctx=createDrawing(projection);
  const {box,flat,at,pt}=ctx;
  const base=box("mat",0,0,300,230,-3,3,4).svg.replace('class="m-mat"','class="m-mat" style="--anatomy-paper:#175cce;--anatomy-top:#236ee6;--anatomy-shade-0:#103b87;--anatomy-shade-1:#1749a2;--anatomy-shade-2:#1856b5;--anatomy-shade-3:#2163c8;--anatomy-mid:#103b87;--anatomy-faint:#4283ea"');
  const paper=box("bread",8,8,284,214,.03,.35,1).svg;
  const central=breadboard(ctx,112,62,95,165,false);
  const rear=breadboard(ctx,132,1,55,55,true);
  // Rear breadboard runs along x, so centre its Nano over the trench.
  const rearNano=nano(ctx,REAR,false,outputPin,false);
  const mainNano=nano(ctx,MAIN,true,outputPin,true);
  const pinPoint=(name:string): Point3 => {
    const back=NANO_BACK.indexOf(name), front=NANO_FRONT.indexOf(name);
    if(back>=0) return [MAIN.x+1.27,MAIN.y-4.72-back*2.54,BOARD_Z+4];
    return [MAIN.x+16.51,MAIN.y-4.72-front*2.54,BOARD_Z+4];
  };
  const colours=["w-blue","w-green","w-yellow","w-orange","w-purple","w-red","w-white","w-black"];
  const defaultInputs=ALL_PINS.filter(p=>p!==DEFAULT_OUTPUT_PIN);
  const inputs=ALL_PINS.filter(p=>p!==outputPin);
  const physicalPin=(key:string):NanoPin => key==="out" ? DEFAULT_OUTPUT_PIN : defaultInputs[Number(key.slice(3))]!;
  const visualKey=(pin:NanoPin):string => pin===outputPin ? "out" : `led${inputs.indexOf(pin)}`;
  const jackets = [
    ["white","yellow","orange","blue","green","yellow"],
    ["orange","red","brown","black","white"],
    ["white","white","black"],
    ["black","brown","red","yellow"],
  ];
  let wires="", labels="";
  LED_TERMINALS.forEach(({key,point,bank,index})=>{
    const pin=physicalPin(key);
    const mappedKey=visualKey(pin);
    const a=pinPoint(pin), b=point as Point3;
    const left=bank<2;
    const side=left?103:213;
    const height=20+(index%5)*3.7+bank*1.7;
    const c:Point3=[side,a[1]+(left?-12:12),height];
    const d:Point3=[b[0]+(left?16:-16),b[1]+(bank%2?12:-12),height];
    const path=(cls:string,attrs="")=>route(ctx,a,c,d,b,cls,attrs);
    const colour = "w-" + jackets[bank][index];
    const direction = left ? -1 : 1;
    const [lx, ly] = at(b[0] + direction * 22.45, b[1], 17.1);
    const labelX = lx + direction * 43;
    const labelY = ly + (index - 2) * 3;
    labels += `<g data-led-label="${pin}" pointer-events="none">
      <path d="M${lx + direction * 7} ${ly}L${labelX - direction * 13} ${labelY}" stroke="#85919f" fill="none"/>
      <rect x="${labelX - 13}" y="${labelY - 7}" width="26" height="14" rx="4" fill="${pin === outputPin ? "#096853" : "#192330"}"/>
      <text x="${labelX}" y="${labelY}" text-anchor="middle" dominant-baseline="central" style="font:600 10px monospace;fill:white">${pin}</text></g>`;
    wires+=box("plastic",a[0]-.9,a[1]-.9,1.8,1.8,TOP-.4,2.8,.35).svg;
    wires+=path("jumper-case")+path(`jumper ${colour}`,`data-wire="${mappedKey}"`)+path("jumper-flow",`data-flow="${mappedKey}"`);
  });
  // A compact rainbow ribbon connects corresponding controller and test headers.
  let links="";
  const rearPin=(name:string):Point3=>{
    const i=NANO_BACK.indexOf(name), j=NANO_FRONT.indexOf(name);
    return i>=0?[REAR.x+4.72+i*2.54,REAR.y+1.27,TOP]:[REAR.x+4.72+j*2.54,REAR.y+16.51,TOP];
  };
  const bundleNames=["TX1","RX0","GND","D2","D3","D4","D5","5V","3V3"];
  bundleNames.forEach((name,i)=>{
    const a=rearPin(name), b=pinPoint(name);
    const mainSide=b[0]<162?149.8:175.4;
    const c:Point3=[a[0]+(i-4)*.8,59,27+i*.45];
    const d:Point3=[mainSide,87+(i%3)*1.1,27+i*.45];
    links+=box("plastic",a[0]-.9,a[1]-.9,1.8,1.8,TOP-.4,2.8,.35).svg;
    links+=box("plastic",b[0]-.9,b[1]-.9,1.8,1.8,TOP-.4,2.8,.35).svg;
    links+=route(ctx,a,c,d,b,"jumper-case")+route(ctx,a,c,d,b,`jumper ${colours[i%colours.length]}`);
  });
  // USB from the Pi to the rear Nano curves around the left of the central board.
  const end:Point3=[126,26,TOP+2];
  const usbA=USB_PORT as Point3;
  const c:Point3=[106,146,18], d:Point3=[106,36,18];
  const usb=route(ctx,usbA,c,d,end,"cable-eth-case")+route(ctx,usbA,c,d,end,"cable-eth")+route(ctx,usbA,c,d,end,"usb-flow",'data-flow="usb"');
  const rearPlug=box("plastic",126,22,9,8,TOP-.4,5,1.4).svg;
  const plugWidth=5.5;
  const plugX=MAIN.x+9.25-plugWidth/2;
  const mainPlug=box("plastic",plugX,MAIN.y+1,plugWidth,9,TOP-.4,5,1.2).svg;
  const usbMain=route(ctx,[plugX+plugWidth/2,MAIN.y+10,TOP+2],[MAIN.x+11,MAIN.y+24,13],[164,221,4],[164,239,0],"cable");
  // A compact cylindrical buzzer on the front of the central board.
  const buzzer=ctx.round("chip",175,195,4.4,BOARD_Z,7).svg+ctx.disc(175,195,BOARD_Z+7.02,1.1,"drill");
  const buzzerLeads=ctx.line([[173,195,BOARD_Z],[173,195,BOARD_Z+4],[164,190,TOP+4],[158,196,TOP+4],[158,202,TOP]],"buzzer-wire")+ctx.line([[177,195,BOARD_Z],[177,195,BOARD_Z+4],[181,190,TOP+4],[181,202,TOP]],"lead");
  const body=`<style>.buzzer-wire{fill:none;stroke:#f8f8f5;stroke-width:1.7px;stroke-linecap:round;stroke-linejoin:round}</style>${base}${paper}${central}${rear}${drawPi(ctx)}${remapLedHooks(drawLedBoards(ctx), outputPin)}${rearNano}${mainNano}${buzzerLeads}${buzzer}${usb}${rearPlug}${usbMain}${mainPlug}${links}${wires}${labels}`;
  const svg=figureSvg({width:W,height:H,label:`Physical bench with Raspberry Pi and camera, two Arduino Nanos, four LED banks and a buzzer. ${outputPin} is the testing output.`,body});
  const frame=(points:Point3[],pad=.08)=>{
    const q=points.map(p=>at(...p)), xs=q.map(p=>p[0]), ys=q.map(p=>p[1]);
    let w=Math.max(...xs)-Math.min(...xs), h=Math.max(...ys)-Math.min(...ys);
    const cx=Math.min(...xs)+w/2, cy=Math.min(...ys)+h/2;
    w*=1+2*pad; h*=1+2*pad;
    if(w/h>W/H) h=w*H/W; else w=h*W/H;
    return `${(cx-w/2).toFixed(0)} ${(cy-h/2).toFixed(0)} ${w.toFixed(0)} ${h.toFixed(0)}`;
  };
  const bounds=(x:number,y:number,w:number,d:number,z:number):Point3[]=>[[x,y,0],[x+w,y,0],[x,y+d,0],[x+w,y+d,0],[x,y,z],[x+w,y,z],[x,y+d,z],[x+w,y+d,z]];
  return {svg,views:{
    bench:frame(bounds(-18,0,318,242,42),.015),
    nano:frame(bounds(145,101,36,59,23)),
    controller:frame(bounds(124,3,66,47,24)),
    pi:frame(bounds(-18,153,131,67,24)),
    left:frame(bounds(4,8,43,127,26)),
    right:frame(bounds(240,44,46,132,26)),
  }};
}
