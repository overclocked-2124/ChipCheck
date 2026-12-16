import type { Point3 } from "../iso/iso-kit.ts";
import { paint, type Drawing, type Item } from "./drawing.ts";

// The plug terminates here so the external USB lead can be drawn with the other cables.
export const USB_PORT: Point3 = [112.6, 180.3, 13.6];

export function drawPi(ctx: Drawing): string {
  const { box, round, disc, flat, text, pt, line } = ctx;
  const x = 15, y = 155;
  const b = (m: string, dx: number, dy: number, w: number, d: number, z: number, h: number, r = .5, extra = "") =>
    box(m, x + dx, y + dy, w, d, z, h, r, extra);
  const polygon = (points: Point3[], fill: string, extra = "") =>
    `<path d="M${points.map(p => pt(...p)).join("L")}Z" fill="${fill}" ${extra}/>`;
  let out = "";
  // Injection-moulded red enclosure, with a raised lip and visible seam.
  out += b("pi-red", 0, 0, 85, 56, 1.4, 3.2, 3.5).svg;
  out += b("pi-seam", .3, .3, 84.4, 55.4, 4.6, .6, 3.1).svg;
  out += b("pi-red", .4, .4, 84.2, 55.2, 5.2, 3.1, 3).svg;
  out += b("pi-dark", 2.4, 2.4, 80.2, 51.2, 8.3, .55, 2.2).svg;
  // PCB can be seen through the openings around the display.
  let print = "";
  for (let i = 0; i < 28; i++) {
    const px = x + 3.5 + i * 2.75;
    print += flat(px, y + 51.5, 1.35, .65, 10.25, i % 3 ? "smd" : "gold-pad");
    if (i % 2 === 0) print += line([[px, y + 51.5, 10.25], [px + .5, y + 53, 10.25]], "trace");
  }
  for (const [dx, dy] of [[3.5,3.5],[81.5,3.5],[3.5,52.5],[81.5,52.5]]) {
    print += disc(x + dx, y + dy, 10.25, 1.35, "gold-pad") + disc(x + dx, y + dy, 10.25, .65, "drill");
  }
  out += b("pcb-pi", 1.5, 1.5, 82, 53, 8.85, 1.4, 1.6, print).svg;
  // Small red case catches along the front edge.
  for (const dx of [7, 31, 55, 73]) {
    out += b("pi-red", dx, 54.5, 5.5, 1.7, 5.5, 3.1, .65).svg;
    out += polygon([[x+dx+1,y+56.25,6.1],[x+dx+4.5,y+56.25,6.1],[x+dx+4.5,y+56.25,7],[x+dx+1,y+56.25,7]], "#6c171d");
  }
  // USB/Ethernet metal shells and moulded plugs are visible to the right of the screen.
  const ports: Item[] = [];
  for (const dy of [3, 18, 33]) {
    ports.push(b("steel", 80.5, dy, 5.2, 12.6, 9.8, 10, .45));
    ports.push(b("pi-dark", 85.65, dy + .8, .22, 11, 11, 7.4, .1));
    ports.push(b(dy === 18 ? "usb3" : "pi-dark", 85.8, dy + 1.6, .35, 9.4, 13.4, 2.2, .1));
  }
  // The blue USB lead connects to the centre port.
  ports.push(b("boot", 86.2, 18.9, 8.8, 10.8, 10.4, 6.5, 1.2));
  ports.push(b("boot", 94.5, 20.7, 3.1, 7.2, 11.1, 5, .8));
  // HDMI plug below the USB lead.
  ports.push(b("pi-dark", 86.2, 34.3, 8.8, 10.1, 10.4, 6, 1.1));
  for (let i = 0; i < 4; i++) {
    ports.push(b("pi-dark", 94.4 + i * .8, 35.8, .55, 7.2, 11.1, 4.6, .2));
  }
  out += paint(ports, ctx.P);
  // A small power connector on the front edge.
  out += b("steel", 12, 53, 8.5, 4.5, 9.8, 3.5, .5).svg;
  out += b("pi-dark", 12.5, 56.8, 7.5, 6.5, 9.7, 4.5, .9).svg;
  out += b("pi-dark", 14, 62.7, 4.5, 3.5, 10, 3.5, .6).svg;

  // Touchscreen HAT on spacers, with a metallic rim and a recessed black bezel.
  for (const [dx, dy] of [[5,5],[79,5],[5,49],[79,49]]) {
    out += round("brass", x+dx, y+dy, 1.2, 10.25, 4.2).svg;
  }
  out += b("pcb-pi", 3, 2.4, 77, 49, 13.7, 1.25, .8).svg;
  out += b("steel", 3.3, 2.7, 76.4, 48.4, 14.95, 1.5, .7).svg;
  out += b("pi-dark", 4.1, 3.5, 74.8, 46.8, 16.45, .8, .45).svg;
  const z = 17.28;
  const sx = x + 5.5, sy = y + 4.8, sw = 72, sh = 44.1;
  const screenPoly = (points: [number, number][], color: string, extra = "") =>
    polygon(points.map(([u,v]) => [sx + sw*u, sy + sh*v, z]), color, extra);
  const rect = (a:number, c:number, w:number, h:number, fill:string) =>
    screenPoly([[a,c],[a+w,c],[a+w,c+h],[a,c+h]], fill);
  // Desktop wallpaper: a railway landscape with a vanishing point, parallel
  // rails, sleepers, fields and a blue-and-white passenger train.
  out += rect(0,0,1,1,"#86a9c5");
  out += rect(0,.12,1,.24,"#83a5bf");
  out += screenPoly([[0,.35],[.13,.30],[.22,.34],[.35,.29],[.48,.33],[.59,.26],[.72,.31],[.86,.26],[1,.31],[1,.50],[0,.50]], "#617f8c");
  out += screenPoly([[0,.39],[.15,.36],[.33,.41],[.45,.37],[.58,.40],[.74,.34],[.92,.38],[1,.34],[1,1],[0,1]], "#66866a");
  out += screenPoly([[.4,.41],[.66,.41],[1,.53],[1,.72],[.68,.58]], "#759371");
  out += screenPoly([[0,.44],[.24,.42],[.4,.45],[.18,.68],[0,.74]], "#809471");
  out += screenPoly([[.31,.39],[.38,.39],[.97,1],[.02,1]], "#6b6865");
  out += screenPoly([[.32,.4],[.34,.4],[.35,1],[.13,1]], "#86817b");
  out += screenPoly([[.36,.4],[.38,.4],[.88,1],[.61,1]], "#817b75");
  for (let i = 0; i < 19; i++) {
    const t = (i+1)/19, v = .40 + .60*t*t;
    const k = (v-.4)/.6;
    out += screenPoly([[.32-.30*k,v],[.38+.59*k,v],[.38+.59*k,v+.005+.008*k],[.32-.30*k,v+.005+.008*k]], "#514b46");
  }
  for (const [a, end] of [[.322,.16],[.335,.35],[.36,.62],[.378,.89]]) {
    out += screenPoly([[a,.4],[a+.003,.4],[end+.013,1],[end,1]], "#b1b3af");
  }
  // Train follows the right-hand track toward the horizon.
  out += screenPoly([[.38,.405],[.405,.405],[.765,.765],[.765,.88],[.64,.84],[.38,.43]], "#a8b5bd");
  out += screenPoly([[.38,.405],[.398,.397],[.77,.74],[.765,.765]], "#d3dbe0");
  out += screenPoly([[.765,.765],[.77,.74],[.84,.77],[.85,.865],[.765,.88]], "#c3ccd1");
  out += screenPoly([[.39,.423],[.755,.79],[.755,.824],[.39,.435]], "#355477");
  for (let i=0;i<13;i++) {
    const t=(i+1)/14, u=.395+.354*t, v=.43+.37*t, s=.003+.009*t;
    out += screenPoly([[u,v],[u+s,v+s],[u+s,v+s+.012+.022*t],[u,v+.012+.022*t]], "#344d63");
  }
  out += screenPoly([[.777,.773],[.829,.793],[.832,.824],[.778,.813]], "#354b5d");
  out += screenPoly([[.77,.846],[.843,.846],[.846,.858],[.77,.861]], "#375c83");
  // Desktop panel and tiny application icons.
  out += rect(0,0,1,.105,"#b7c7d3");
  out += rect(0,.099,1,.006,"#708a9e");
  out += rect(.018,.023,.032,.061,"#80485d");
  out += rect(.07,.028,.036,.052,"#71869d");
  out += rect(.124,.032,.037,.045,"#d2ad55");
  out += rect(.187,.028,.039,.054,"#5c6f84");
  out += rect(.075,.33,.043,.065,"#d7b35a");
  out += rect(.08,.335,.021,.011,"#e5ca76");
  out += rect(.16,.46,.044,.062,"#d0b565");
  out += rect(.75,.034,.022,.037,"#69839a");
  out += rect(.8,.04,.024,.025,"#69839a");
  out += text(sx+sw*.87,sy+sh*.077,z,"15:25",.85,"screen-clock");
  out += disc(x+41,y+50.6,17.3,.34,"led-link");

  // Camera rests just beyond the case edge on a 22 mm foam riser.
  const cameraX = -15, cameraY = 168;
  out += box("ivory", cameraX, cameraY, 22, 22, .2, 2.5, .7).svg;
  let cameraPrint = "";
  for (const [cx,cy] of [[1.4,1.4],[20.6,1.4],[1.4,20.6],[20.6,20.6]]) {
    cameraPrint += disc(cameraX+cx,cameraY+cy,4.1,.75,"gold-pad") + disc(cameraX+cx,cameraY+cy,4.1,.34,"drill");
  }
  for (let i=0;i<10;i++) cameraPrint += flat(cameraX+2+i*1.8,cameraY+18.9,.9,.7,4.1,"gold-pad");
  cameraPrint += text(cameraX+4,cameraY+3.4,4.1,"CAMERA",1,"silk");
  out += box("pcb-pi",cameraX,cameraY,22,22,2.7,1.4,.7,cameraPrint).svg;
  // Shield and lens barrel give the small camera module a raised, readable profile.
  out += box("pi-dark",cameraX+6.1,cameraY+5.8,9.8,9.8,4.1,1.8,.8).svg;
  out += round("pi-dark",cameraX+11,cameraY+10.7,4.3,5.8,2.5).svg;
  out += round("steel",cameraX+11,cameraY+10.7,3.5,8.1,1).svg;
  out += disc(cameraX+11,cameraY+10.7,9.14,2.8,"pi-lens");
  out += disc(cameraX+10.1,cameraY+9.8,9.16,.72,"pi-glint");

  // Broad, arched CSI ribbon leaves the camera on its right side and meets
  // the Pi's camera connector along the left edge of the red shell.
  const ribbon: Point3[] = [
    [7,180,5.4],[8.3,179.6,9],[9.3,178.7,15],[10.1,177.9,20],
    [11.8,177.7,22],[13.6,178.2,21],[14.6,179.4,17.2],
    [15.2,180.8,13.2],[16.5,181.7,11]
  ];
  const ribbonEdge = (p: Point3, v: number): Point3 => [p[0], p[1]+v, p[2]];
  const ribbonFace = [...ribbon.map(p=>ribbonEdge(p,-3.6)), ...[...ribbon].reverse().map(p=>ribbonEdge(p,3.6))];
  out += polygon(ribbonFace,"#eee9d9", 'stroke="#aaa99d" stroke-width=".8"');
  for (let i=0;i<17;i++) {
    const offset = -3.25 + i*.4;
    out += line(ribbon.map(p=>ribbonEdge(p,offset)), "pi-ribbon-line");
  }
  out += line([[16.5,178.3,11],[16.5,185.1,11]],"pi-ribbon-end");

  // Ethernet plug at the upper USB/Ethernet stack, with its blue lead running
  // around the outer edge and off the front of the blue mat.
  const ethernetPort: Point3 = [112.6,165.5,14.8];
  out += box("clear",x+80.1,y+3.4,9.1,11.2,10.8,7.5,.7).svg;
  out += box("boot",x+88.9,y+4.5,4.7,9.2,11.4,6.2,1.1).svg;
  out += box("boot",x+93.4,y+5.5,4.1,7.2,11.8,5.5,.8).svg;
  const ethRoute = `M${pt(...ethernetPort)}C${pt(126,163,20)} ${pt(137,173,21)} ${pt(140,187,16)}C${pt(145,199,12)} ${pt(149,216,6)} ${pt(150,239,0)}`;
  out += `<path class="pi-ethernet-case" d="${ethRoute}"/><path class="pi-ethernet" d="${ethRoute}"/>`;

  // Black USB lead leaves the lower right-side port and curls around the
  // front-right corner, ending just beyond the case near the Ethernet lead.
  const blackUsb: Point3 = [112.35,194.4,13.4];
  const usbRoute = `M${pt(...blackUsb)}C${pt(121,196,17)} ${pt(127,205,17)} ${pt(128,214,13)}C${pt(130,220,9)} ${pt(136,228,5)} ${pt(139,239,0)}`;
  out += `<path class="pi-front-usb-case" d="${usbRoute}"/><path class="pi-front-usb" d="${usbRoute}"/>`;
  // Inline styles keep the assembly self-contained alongside existing materials.
  return `<g><style>
    .m-pi-red {--anatomy-paper:#c52c32;--anatomy-top:#e13b40;--anatomy-shade-0:#70141b;--anatomy-shade-1:#8d1a21;--anatomy-shade-2:#a5232a;--anatomy-shade-3:#b92830;--anatomy-mid:#861a20;--anatomy-faint:#ff6465}
    .m-pi-seam {--anatomy-paper:#70171d;--anatomy-top:#891a21;--anatomy-shade-0:#4b0e13;--anatomy-shade-1:#591116;--anatomy-shade-2:#64131a;--anatomy-shade-3:#73171e;--anatomy-mid:#4b0e13;--anatomy-faint:#a42b32}
    .m-pi-dark {--anatomy-paper:#202327;--anatomy-top:#292c31;--anatomy-shade-0:#0b0d0f;--anatomy-shade-1:#101215;--anatomy-shade-2:#15181b;--anatomy-shade-3:#1b1e21;--anatomy-mid:#383c42;--anatomy-faint:#4d5156}
    .pi-ribbon-line {fill:none;stroke:#b4b1a2;stroke-width:.48}
    .pi-ribbon-end {fill:none;stroke:#7d786d;stroke-width:1}
    .pi-ethernet-case,.pi-front-usb-case {fill:none;stroke:#080b0e;stroke-width:10px;stroke-linecap:round;stroke-linejoin:round}
    .pi-ethernet {fill:none;stroke:#2878cf;stroke-width:6.2px;stroke-linecap:round;stroke-linejoin:round}
    .pi-front-usb {fill:none;stroke:#252a2f;stroke-width:6.1px;stroke-linecap:round;stroke-linejoin:round}
    .pi-lens {fill:#244155}.pi-glint {fill:#9ac5df}
    .screen-clock text {fill:#3e5061;font-family:monospace}
  </style>${out}</g>`;
}
