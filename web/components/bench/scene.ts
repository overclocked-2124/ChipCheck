// The real bench, drawn to scale (1 mm = 4 world units) with the anatomy isometric kit.
// Board coordinates are millimetres seen from above: x to the right, y toward the front.
// Raspberry Pi 4 Model B (85 x 56 mm), classic Arduino Nano (45 x 18 mm), half-size breadboard.
import {
  boxCorners, cylinder, depthOf, faceTextSvg, figureSvg, fitProjection, iso, slabOf, solidSvg, topMatrix,
  type Point3, type Projection,
} from "../iso/iso-kit.ts";
import { ALL_PINS, DEFAULT_OUTPUT_PIN, type NanoPin } from "../../lib/contract.ts";

const S = 4;
const W = 1200, H = 600;

export const NANO_BACK = ["D12", "D11", "D10", "D9", "D8", "D7", "D6", "D5", "D4", "D3", "D2", "GND", "RST", "RX0", "TX1"];
export const NANO_FRONT = ["D13", "3V3", "AREF", "A0", "A1", "A2", "A3", "A4", "A5", "A6", "A7", "5V", "RST", "GND", "VIN"];

const PI = { x: 0, y: 0 };
const BB = { x: 112, y: 0 };
const col = (i: number) => BB.x + 4.7 + i * 2.54;
const ROW = { a: 12.7, b: 15.24, c: 17.78, f: 30.48, g: 33.02, h: 35.56, i: 38.1, j: 40.64, minus: 47.4, plus: 50 };
const BB_TOP = 8.5;
const NANO = { x: BB.x, y: ROW.c - 1.27, z: BB_TOP + 2.4 };
const NANO_TOP = NANO.z + 1.6;
const LED_COLS = [16, 19, 22, 25]; // inputs on D3, D5, D6, D9
const LED_PINS = ["D3", "D5", "D6", "D9"];
const OUT_COL = 28; // the output LED on D10
// Laptop behind the bench, drawn well under real size so the bench stays the subject. Lid tilted back 15 degrees.
const K = 0.37;
const LAP = { x: 44, y: -126, w: 300 * K, d: 210 * K, z: -3, h: 7, lid: 200 * K, tilt: (15 * Math.PI) / 180, t: 4 };

const mm = (p: Point3): Point3 => [p[0] * S, p[1] * S, p[2] * S];

interface Item { box: [number, number, number, number, number, number]; svg: string }

// Painter's order for boxes that do not interpenetrate: whatever is behind or below is drawn first.
function paint(items: Item[], P: Projection) {
  const E = 0.01;
  const behind = (a: Item, b: Item) =>
    a.box[3] <= b.box[0] + E || a.box[4] <= b.box[1] + E || a.box[5] <= b.box[2] + E;
  const mid = (t: Item) => depthOf(mm([(t.box[0] + t.box[3]) / 2, (t.box[1] + t.box[4]) / 2, (t.box[2] + t.box[5]) / 2]), P);
  const left = [...items].sort((a, b) => mid(a) - mid(b));
  let out = "";
  while (left.length) {
    let at = left.findIndex((a) => left.every((b) => a === b || !behind(b, a) || behind(a, b)));
    if (at < 0) at = 0;
    out += left.splice(at, 1)[0].svg;
  }
  return out;
}

export function buildScene(outputPin: NanoPin = DEFAULT_OUTPUT_PIN) {
  const extent = { x: -10 * S, y: -14 * S, w: 216 * S, d: 82 * S, r: 6 * S };
  const P = fitProjection([...boxCorners(extent, -3 * S, 0), ...boxCorners({ ...extent, y: 0, d: 56 * S }, 0, 22 * S)], W, H, { pad: 10, azimuth: 68, elevation: 46 });
  const at = (x: number, y: number, z: number) => iso(mm([x, y, z]), P);
  const pt = (x: number, y: number, z: number) => at(x, y, z).map((v) => v.toFixed(1)).join(" ");

  const box = (m: string, x: number, y: number, w: number, d: number, z: number, h: number, r = 0.4, extra = ""): Item => ({
    box: [x, y, z, x + w, y + d, z + h],
    svg: `<g class="m-${m}">${solidSvg(slabOf({ x: x * S, y: y * S, w: w * S, d: d * S, r: r * S }, z * S, h * S, P, r > 1.5 ? 8 : 3, 0), { tone: "mid" })}${extra}</g>`,
  });
  const round = (m: string, x: number, y: number, r: number, z: number, h: number, extra = ""): Item => ({
    box: [x - r, y - r, z, x + r, y + r, z + h],
    svg: `<g class="m-${m}">${solidSvg(cylinder(x * S, y * S, r * S, z * S, h * S, P, 28, 0), { tone: "mid" })}${extra}</g>`,
  });
  // A flat disc or square printed on a top face.
  const disc = (x: number, y: number, z: number, r: number, cls: string) => {
    const ring = Array.from({ length: 14 }, (_, i) => pt(x + r * Math.cos((i / 14) * 2 * Math.PI), y + r * Math.sin((i / 14) * 2 * Math.PI), z));
    return `<path class="${cls}" d="M${ring.join("L")}Z"/>`;
  };
  const flat = (x: number, y: number, w: number, d: number, z: number, cls: string) =>
    `<path class="${cls}" d="M${pt(x, y, z)}L${pt(x + w, y, z)}L${pt(x + w, y + d, z)}L${pt(x, y + d, z)}Z"/>`;
  const text = (x: number, y: number, z: number, label: string, size: number, cls = "silk", anchor: "start" | "middle" | "end" = "start", along: "x" | "y" = "x") =>
    `<g class="${cls}">${faceTextSvg(topMatrix(mm([x, y, 0]).slice(0, 2) as [number, number], z * S, P, along), label, { size: size * S, anchor })}</g>`;
  const line = (points: Point3[], cls: string) => `<path class="${cls}" d="M${points.map((p) => pt(...p)).join("L")}"/>`;
  const curve = (a: Point3, b: Point3, lift: number, cls: string, attr = "") => {
    const c1: Point3 = [a[0], a[1], a[2] + lift], c2: Point3 = [b[0], b[1], b[2] + lift];
    return `<path class="${cls}" ${attr} d="M${pt(...a)}C${pt(...c1)} ${pt(...c2)} ${pt(...b)}"/>`;
  };
  const pins = (x: number, y: number, nx: number, ny: number, z: number): Item[] => {
    const out: Item[] = [];
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) out.push(box("gold", x + i * 2.54 - 0.32, y + j * 2.54 - 0.32, 0.64, 0.64, z, 6, 0.1));
    return out;
  };

  // ---- bench mat ----
  let mat = box("mat", -10, -14, 216, 82, -3, 3, 6).svg;
  for (let x = 0; x <= 200; x += 10) mat += line([[x, -8, 0], [x, 64, 0]], "grid");
  for (let y = 0; y <= 60; y += 10) mat += line([[-8, y, 0], [204, y, 0]], "grid");

  // ---- Raspberry Pi 4 Model B ----
  const pz = 4, top = pz + 1.4;
  const holes: [number, number][] = [[3.5, 3.5], [61.5, 3.5], [3.5, 52.5], [61.5, 52.5]];
  let piBoard = holes.map(([x, y]) => round("brass", x, y, 2.2, 0, pz).svg).join("");
  let piPrint = holes.map(([x, y]) => disc(x, y, top, 3, "gold-pad") + disc(x, y, top, 1.35, "drill")).join("");
  for (let i = 0; i < 18; i++) piPrint += line([[14 + i * 1.1, 33, top], [14 + i * 1.1, 37 + (i % 4), top], [20 + i * 1.1, 43, top]], "trace");
  for (let i = 0; i < 46; i++) {
    const x = 8 + ((i * 17) % 52), y = 33 + ((i * 7) % 11);
    piPrint += flat(x, y, 1.3, 0.7, top, i % 3 ? "smd" : "smd tan");
  }
  piPrint += text(26, 46, top, "Raspberry Pi 4 Model B", 1.9, "silk", "middle") + text(26, 49, top, "© Raspberry Pi 2018", 1.3, "silk", "middle");
  piPrint += text(57, 9, top, "GPIO", 1.8) + text(61, 21, top, "ETH", 1.6) + text(11, 49, top, "POWER IN", 1.2, "silk", "middle");
  piBoard += box("pcb-pi", PI.x, PI.y, 85, 56, pz, 1.4, 3, piPrint).svg;

  const piParts: Item[] = [
    box("plastic", 7.1, 1, 50.8, 5.1, top, 2.5), ...pins(8.37, 2.23, 20, 2, top + 2.5),
    box("plastic", 56.5, 9.6, 5.1, 5.1, top, 2.5), ...pins(57.8, 10.9, 2, 2, top + 2.5),
    box("steel", 7, 9, 13, 11, top, 1.8, 0.8, text(13.5, 15, top + 1.8, "2.4/5GHz", 1.5, "etch", "middle")),
    box("steel", 22, 16.5, 15, 15, top, 2.4, 1.2,
      text(29.5, 23, top + 2.4, "BROADCOM", 2, "etch", "middle") + text(29.5, 26.5, top + 2.4, "BCM2711", 1.7, "etch", "middle")),
    box("chip", 40, 17, 10, 14.5, top, 1.2, 0.5, text(45, 24.5, top + 1.2, "LPDDR4", 1.4, "chip-text", "middle")),
    box("chip", 61, 34, 7, 7, top, 1, 0.3, disc(62.2, 35.2, top + 1, 0.5, "pin1")),
    box("chip", 59, 17, 6, 6, top, 1, 0.3), box("chip", 9, 40, 6, 6, top, 1, 0.3),
    box("ivory", 2, 18, 4, 22, top, 5.5), box("chip", 3.2, 20, 1.6, 18, top + 5.5, 0.2, 0.2),
    box("ivory", 45.5, 40, 4, 15, top, 5.5), box("chip", 46.7, 42, 1.6, 11, top + 5.5, 0.2, 0.2),
    // front edge: USB-C power, two micro HDMI, audio
    box("steel", 6.7, 50.5, 9, 7, top, 3.2, 1.4), box("steel", 22.8, 50.5, 6.5, 7.2, top, 3, 0.6),
    box("steel", 36.3, 50.5, 6.5, 7.2, top, 3, 0.6),
    box("chip", 50.5, 45, 7, 11, top, 6, 0.6), round("chip", 54, 56.8, 0.8, top + 2, 2),
    // right edge: Ethernet, USB 3 (blue), USB 2
    box("steel", 66, 2.2, 22, 16, top, 13.5, 0.5,
      flat(68, 4, 16, 12.4, top + 13.5, "stamp") + disc(85, 5, top + 13.5, 0.8, "led-act") + disc(85, 15.4, top + 13.5, 0.8, "led-link")),
    box("steel", 70, 22.4, 18, 13.2, top, 16, 0.4, flat(72, 24.4, 12, 9.2, top + 16, "stamp")),
    box("usb3", 88, 23.8, 0.3, 10.4, top + 3, 4.5, 0.1), box("usb3", 88, 23.8, 0.3, 10.4, top + 10, 4.5, 0.1),
    box("steel", 70, 40.4, 18, 13.2, top, 16, 0.4, flat(72, 42.4, 12, 9.2, top + 16, "stamp")),
    box("chip", 88, 41.8, 0.3, 10.4, top + 3, 4.5, 0.1), box("chip", 88, 41.8, 0.3, 10.4, top + 10, 4.5, 0.1),
    box("steel", 0.5, 22, 1.5, 12, pz - 1.6, 1.4, 0.2),
  ];
  for (const [x, y] of [[53, 20], [53, 24], [53, 28], [18, 41], [18, 45]]) piParts.push(box("tan", x, y, 3.2, 1.8, top, 1.1, 0.3));
  piParts.push(round("steel", 56, 36, 2.6, top, 4), round("steel", 20, 36.5, 2.2, top, 3.6));
  const pi = piBoard + paint(piParts, P);

  // ---- half-size breadboard ----
  let holesSvg = "";
  const ys = [12.7, 15.24, 17.78, 20.32, 22.86, 30.48, 33.02, 35.56, 38.1, 40.64];
  for (let i = 0; i < 30; i++) {
    for (const y of ys) holesSvg += flat(col(i) - 0.5, y - 0.5, 1, 1, BB_TOP, "hole");
    if (i % 6 !== 5) for (const y of [3, 5.5, ROW.minus, ROW.plus]) holesSvg += flat(col(i) - 0.5, y - 0.5, 1, 1, BB_TOP, "hole");
  }
  holesSvg += flat(BB.x + 2, 25.2, 79, 3, BB_TOP, "channel");
  holesSvg += line([[BB.x + 3, 1.2, BB_TOP], [BB.x + 80, 1.2, BB_TOP]], "rail-red") + line([[BB.x + 3, 7.4, BB_TOP], [BB.x + 80, 7.4, BB_TOP]], "rail-blue");
  holesSvg += line([[BB.x + 3, 45.4, BB_TOP], [BB.x + 80, 45.4, BB_TOP]], "rail-blue") + line([[BB.x + 3, 52.2, BB_TOP], [BB.x + 80, 52.2, BB_TOP]], "rail-red");
  for (const i of [0, 4, 9, 14, 19, 24, 29]) holesSvg += text(col(i), 43.6, BB_TOP, String(i + 1), 1.5, "bb-text", "middle");
  ["a", "b", "c", "d", "e"].forEach((r, n) => (holesSvg += text(BB.x + 80.6, ys[n] + 0.6, BB_TOP, r, 1.5, "bb-text")));
  ["f", "g", "h", "i", "j"].forEach((r, n) => (holesSvg += text(BB.x + 80.6, ys[n + 5] + 0.6, BB_TOP, r, 1.5, "bb-text")));
  const board = box("bread", BB.x, BB.y, 83, 55, 0, BB_TOP, 1.5, holesSvg).svg;

  // ---- classic Arduino Nano ----
  const nz = NANO_TOP, nx = NANO.x, ny = NANO.y;
  const pinX = (i: number) => nx + 4.72 + i * 2.54;
  let nanoPrint = "";
  NANO_BACK.forEach((name, i) => {
    const px = pinX(i), py = ny + 1.27;
    const isPool = (ALL_PINS as readonly string[]).includes(name);
    const isOut = name === outputPin;
    nanoPrint += disc(px, py, nz, 0.95, "gold-pad") + text(px - 0.45, ny + 2.6, nz, name, 1.25, "silk-pin", "start", "y");
    if (isPool) {
      const [sx, sy] = at(px, py, nz + 0.15);
      nanoPrint += `<circle data-pin-glow="${name}" data-role="${isOut ? "output" : "input"}" class="pin-led" cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="2.6" style="opacity:0"/>`;
      if (isOut) {
        nanoPrint += `<circle class="pin-led-ring" cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="4.1"/>`;
      }
    }
  });
  NANO_FRONT.forEach((name, i) => {
    const px = pinX(i), py = ny + 16.51;
    const isPool = (ALL_PINS as readonly string[]).includes(name);
    const isOut = name === outputPin;
    nanoPrint += disc(px, py, nz, 0.95, "gold-pad") + text(px - 0.45, ny + 15.3, nz, name, 1.25, "silk-pin", "end", "y");
    if (isPool) {
      const [sx, sy] = at(px, py, nz + 0.15);
      nanoPrint += `<circle data-pin-glow="${name}" data-role="${isOut ? "output" : "input"}" class="pin-led" cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="2.6" style="opacity:0"/>`;
      if (isOut) {
        nanoPrint += `<circle class="pin-led-ring" cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="4.1"/>`;
      }
    } else if (name === "A0" || name === "A1") {
      const [sx, sy] = at(px, py, nz + 0.15);
      nanoPrint += `<circle class="pin-muted" cx="${sx.toFixed(1)}" cy="${sy.toFixed(1)}" r="2.0"/>`;
    }
  });
  for (const [x, y] of [[1.6, 1.6], [43.4, 1.6], [1.6, 16.4], [43.4, 16.4]]) nanoPrint += disc(nx + x, ny + y, nz, 0.9, "drill");
  nanoPrint += text(nx + 15, ny + 9.4, nz, "ARDUINO", 1.7, "silk", "middle") + text(nx + 15, ny + 11, nz, "NANO V3", 1.2, "silk", "middle");
  const nanoParts: Item[] = [
    box("steel", nx - 1.5, ny + 5.4, 9.4, 7.7, nz, 3.9, 0.9, flat(nx + 0.5, ny + 6.8, 5.5, 4.9, nz + 3.9, "stamp")),
    box("steel", nx + 31.5, ny + 7.3, 4, 3.4, nz, 1.6, 0.3), round("copper", nx + 33.5, ny + 9, 1, nz + 1.6, 1),
    box("steel", nx + 16.8, ny + 7, 2.6, 4.6, nz, 1.1, 1),
    box("plastic", nx + 38, ny + 5.2, 4.8, 7.6, nz, 2.4), ...pins(nx + 39.13, ny + 6.46, 2, 3, nz + 2.4),
  ];
  ["TX", "RX", "PWR", "L"].forEach((name, i) => {
    nanoParts.push(box("ivory", nx + 10 + i * 0.01, ny + 6.2 + i * 1.65, 1.6, 0.9, nz, 0.7, 0.1, name === "PWR" ? disc(nx + 10.8, ny + 6.65 + i * 1.65, nz + 0.7, 0.45, "led-pwr") : ""));
  });
  // ATmega328P, mounted at 45 degrees
  const chip = (r: number): [number, number][] => [[nx + 25 - r, ny + 9], [nx + 25, ny + 9 - r], [nx + 25 + r, ny + 9], [nx + 25, ny + 9 + r]];
  let legs = "";
  const c = chip(5.4);
  for (let e = 0; e < 4; e++) for (let i = 1; i <= 8; i++) {
    const [ax, ay] = c[e], [bx, by] = c[(e + 1) % 4], t = i / 9;
    const x = ax + (bx - ax) * t, y = ay + (by - ay) * t, ux = (nx + 25 - x), uy = (ny + 9 - y), len = Math.hypot(ux, uy);
    legs += line([[x, y, nz + 0.1], [x + (ux / len) * 1.4, y + (uy / len) * 1.4, nz + 0.5]], "leg");
  }
  const face = chip(4.4).map(([x, y]) => pt(x, y, nz + 1.2)).join("L");
  const drop = chip(4.4).map(([x, y]) => pt(x, y, nz)).join("L");
  nanoPrint += legs + `<path class="chip-side" d="M${drop}Z"/><path class="chip-top" d="M${face}Z"/>`;
  nanoPrint += text(nx + 25, ny + 9, nz + 1.2, "ATMEGA", 1.15, "chip-text", "middle") + text(nx + 25, ny + 10.5, nz + 1.2, "328P-AU", 1.05, "chip-text", "middle");
  let nano = "";
  nano += box("plastic", pinX(0) - 1.27, ny, 15 * 2.54, 2.54, BB_TOP, 2.4, 0.2).svg;
  nano += box("plastic", pinX(0) - 1.27, ny + 15.24, 15 * 2.54, 2.54, BB_TOP, 2.4, 0.2).svg;
  nano += box("pcb-nano", nx, ny, 45, 18, NANO.z, 1.6, 1, nanoPrint).svg;
  nano += paint(nanoParts, P);

  // ---- cables: USB from the Pi to the Nano, Ethernet off to the laptop ----
  const usbPi = box("plastic", 88.3, 25, 9, 8, top + 8.5, 6.5, 1.6).svg;
  const usbNano = box("plastic", nx - 10.5, ny + 5, 9, 8.5, nz - 0.4, 4.8, 1.6).svg;
  const usbCable = curve([97.3, 29, top + 11.7], [nx - 10.5, ny + 9.2, nz + 2], 9, "cable");
  const ez = top + 7;
  const ethRoute = `M${pt(99.5, 10.2, ez)}C${pt(105, 10.2, ez)} ${pt(104, 10, 1.6)} ${pt(104, 4, 1.6)}L${pt(104, -9, 1.6)}C${pt(104, -12, 1.6)} ${pt(104, -13.5, 0.6)} ${pt(104, -14, 0)}`;
  let eth = box("clear", 88, 6, 6, 8.4, top + 2.8, 8.2, 0.6, flat(89, 7.6, 4.5, 5.2, top + 11, "rj-contacts")).svg;
  eth += box("boot", 94, 7, 5.5, 6.4, top + 3.8, 6.4, 1.4).svg;
  eth += `<path class="cable-eth-case" d="${ethRoute}"/><path class="cable-eth" data-wire="eth" d="${ethRoute}"/><path class="eth-flow" data-flow="eth" d="${ethRoute}"/>`;
  const usbFlow = curve([97.3, 29, top + 11.7], [nx - 10.5, ny + 9.2, nz + 2], 9, "usb-flow", 'data-flow="usb"');

  // ---- laptop: runs the planner and this website, linked to the Pi by Ethernet ----
  const lapTop = LAP.z + LAP.h;
  let keys = "";
  const key = (cx: number, cy: number, w: number, d: number, cls: string) => flat(LAP.x + cx * K, LAP.y + cy * K, w * K, d * K, lapTop, cls);
  for (let r = 0; r < 5; r++) for (let c = 0; c < 14; c++) keys += key(28 + c * 17.5, 16 + r * 17, 15, 14.5, "key");
  keys += key(28 + 4 * 17.5, 16 + 5 * 17, 6 * 17.5 - 2.5, 14.5, "key") + key(105, 125, 90, 62, "trackpad");
  let laptop = box("alu", LAP.x, LAP.y, LAP.w, LAP.d, LAP.z, LAP.h, 4, keys).svg;
  // Ethernet port and plug on the right side of the base.
  const PORT_Y = LAP.y + LAP.d * 0.45, side = LAP.x + LAP.w;
  const port = `M${pt(side + 0.05, PORT_Y, LAP.z + 1)}L${pt(side + 0.05, PORT_Y + 13, LAP.z + 1)}L${pt(side + 0.05, PORT_Y + 13, LAP.z + 6)}L${pt(side + 0.05, PORT_Y, LAP.z + 6)}Z`;
  laptop += `<path class="lap-port" d="${port}"/>`;
  laptop += box("clear", side, PORT_Y + 0.5, 6, 12, LAP.z + 1, 5, 0.6).svg + box("boot", side + 6, PORT_Y + 1.2, 6, 10.6, LAP.z + 1.4, 4.4, 1.4).svg;
  // Lid: a slab hinged on the back edge. lidPt(x, v, t): x across, v up the lid, t through it.
  const up: Point3 = [0, -Math.sin(LAP.tilt), Math.cos(LAP.tilt)], out: Point3 = [0, Math.cos(LAP.tilt), Math.sin(LAP.tilt)];
  const lidPt = (x: number, v: number, t: number) => pt(x, LAP.y + 4 + up[1] * v + out[1] * t, lapTop + up[2] * v + out[2] * t);
  const quad = (a: string, b: string, c: string, d: string, cls: string) => `<path class="${cls}" d="M${a}L${b}L${c}L${d}Z"/>`;
  const x0 = LAP.x + 1, x1 = LAP.x + LAP.w - 1;
  laptop += quad(lidPt(x1, 0, 0), lidPt(x1, 0, LAP.t), lidPt(x1, LAP.lid, LAP.t), lidPt(x1, LAP.lid, 0), "lid-side");
  laptop += quad(lidPt(x0, LAP.lid, 0), lidPt(x1, LAP.lid, 0), lidPt(x1, LAP.lid, LAP.t), lidPt(x0, LAP.lid, LAP.t), "lid-top");
  laptop += quad(lidPt(x0, 0, LAP.t), lidPt(x1, 0, LAP.t), lidPt(x1, LAP.lid, LAP.t), lidPt(x0, LAP.lid, LAP.t), "lid-bezel");
  const S0 = LAP.t + 0.05, sx0 = x0 + 10 * K, sx1 = x1 - 10 * K, sv0 = 12 * K, sv1 = LAP.lid - 10 * K;
  laptop += quad(lidPt(sx0, sv0, S0), lidPt(sx1, sv0, S0), lidPt(sx1, sv1, S0), lidPt(sx0, sv1, S0), "lid-screen");
  // A small copy of this dashboard on the screen: header, four LED strips with their failing windows, a chart.
  const sw = sx1 - sx0, panel = (u0: number, u1: number, v0: number, v1: number, cls: string) =>
    quad(lidPt(sx0 + sw * u0, v0, S0), lidPt(sx0 + sw * u1, v0, S0), lidPt(sx0 + sw * u1, v1, S0), lidPt(sx0 + sw * u0, v1, S0), cls);
  laptop += panel(0.04, 0.3, sv1 - 16 * K, sv1 - 7 * K, "ui-accent") + panel(0.7, 0.96, sv1 - 16 * K, sv1 - 7 * K, "ui-dim");
  [[0.25, 0.62], [0.3, 0.7], [0.18, 0.62], [0.22, 0.58]].forEach(([a, b], i) => {
    const v = sv1 - (34 + i * 22) * K;
    laptop += panel(0.04, 0.6, v - 10 * K, v, "ui-track") + panel(0.04 + a * 0.56, 0.04 + b * 0.56, v - 10 * K, v, "ui-fail");
  });
  laptop += panel(0.66, 0.96, sv0 + 12 * K, sv1 - 30 * K, "ui-dim");
  laptop += `<path class="ui-line" d="M${[0, 0.2, 0.35, 0.5, 0.7, 1].map((f, i) => lidPt(sx0 + sw * (0.68 + 0.26 * f), sv0 + (20 + [4, 30, 22, 60, 48, 90][i]) * K, S0)).join("L")}"/>`;
  laptop += text(LAP.x + LAP.w / 2, LAP.y + LAP.d - 6, lapTop, "LAPTOP", 3, "silk-dark", "middle");

  // Cat6 from the Pi off the back of the mat, along the desk and into the laptop's side.
  const deskRoute = `M${pt(104, -14, 0)}C${pt(104, -19, -3)} ${pt(110, -28, LAP.z)} ${pt(140, -29, LAP.z)}L${pt(158, -30, LAP.z)}C${pt(184, -31, LAP.z)} ${pt(184, PORT_Y + 6.5, LAP.z)} ${pt(side + 12, PORT_Y + 6.5, LAP.z + 3.5)}`;
  const desk = `<path class="cable-eth-case" d="${deskRoute}"/><path class="cable-eth" d="${deskRoute}"/><path class="eth-flow" data-flow="eth" d="${deskRoute}"/>`;

  // ---- jumpers from the Nano pins to the LEDs ----
  const pinCol = (name: string) => NANO_BACK.indexOf(name);
  const jumper = (a: Point3, b: Point3, lift: number, colour: string, key: string) =>
    box("plastic", a[0] - 0.9, a[1] - 0.9, 1.8, 1.8, a[2] - 4, 4, 0.2).svg +
    box("plastic", b[0] - 0.9, b[1] - 0.9, 1.8, 1.8, b[2] - 4, 4, 0.2).svg +
    curve(a, b, lift, `jumper-case`) + curve(a, b, lift, `jumper ${colour}`, `data-wire="${key}"`) + curve(a, b, lift, "jumper-flow", `data-flow="${key}"`);
  const z = BB_TOP + 4;
  let wires = "";
  wires += jumper([col(11), ROW.a, z], [col(13), ROW.minus, z], 8, "w-black", "gnd");
  [3, 2, 1, 0].forEach((n) => {
    wires += jumper([col(pinCol(LED_PINS[n])), ROW.a, z], [col(LED_COLS[n]), ROW.f, z], 14 + n * 4, ["w-blue", "w-green", "w-yellow", "w-purple"][n], `led${n}`);
  });
  wires += jumper([col(pinCol("D10")), ROW.b, z], [col(OUT_COL), ROW.f, z], 34, "w-orange", "out");

  // ---- LEDs with their series resistors: four inputs and the output LED ----
  let outputs = "";
  const led = (cIndex: number, n: string) => {
    const x = col(cIndex) + 1.27, y = ROW.h;
    const r0: Point3 = [col(cIndex + 1), ROW.i, BB_TOP], r1: Point3 = [col(cIndex + 1), ROW.minus, BB_TOP];
    const ry = (t: number): Point3 => [col(cIndex + 1), ROW.i + (ROW.minus - ROW.i) * t, BB_TOP + 2.4];
    let out = line([r0, ry(0.12), ry(0.88), r1], "lead") + line([ry(0.2), ry(0.8)], "res-body");
    ["#e8721c", "#e8721c", "#6b3d1e", "#c9a23a"].forEach((band, k) => {
      out += line([ry(0.3 + k * 0.12), ry(0.36 + k * 0.12)], "res-band").replace('class="res-band"', `class="res-band" style="stroke:${band}"`);
    });
    const tip = at(x, y, BB_TOP + 10);
    out += line([[col(cIndex), ROW.h, BB_TOP], [x - 0.9, y, BB_TOP + 4]], "lead") + line([[col(cIndex + 1), ROW.h, BB_TOP], [x + 0.9, y, BB_TOP + 4]], "lead");
    out += `<circle data-glow="${n}" class="glow" cx="${tip[0].toFixed(1)}" cy="${tip[1].toFixed(1)}" r="${(9 * S * P.scale).toFixed(1)}" fill="url(#glow${n})"/>`;
    out += round(`led${n}`, x, y, 3, BB_TOP + 4, 1.2).svg + round(`led${n}`, x, y, 2.5, BB_TOP + 5.2, 4.4).svg;
    const dome = at(x, y, BB_TOP + 9.6);
    const r = 2.5 * S * P.scale;
    out += `<g class="m-led${n}"><ellipse class="dome" cx="${dome[0].toFixed(1)}" cy="${dome[1].toFixed(1)}" rx="${r.toFixed(1)}" ry="${(r * 0.88).toFixed(1)}"/><ellipse data-core="${n}" class="core" cx="${dome[0].toFixed(1)}" cy="${dome[1].toFixed(1)}" rx="${r.toFixed(1)}" ry="${(r * 0.88).toFixed(1)}"/><ellipse class="glint" cx="${(dome[0] - r * 0.35).toFixed(1)}" cy="${(dome[1] - r * 0.3).toFixed(1)}" rx="${(r * 0.22).toFixed(1)}" ry="${(r * 0.14).toFixed(1)}"/></g>`;
    return out;
  };
  LED_COLS.forEach((cIndex, n) => (outputs += led(cIndex, String(n))));
  outputs += led(OUT_COL, "out");

  // ---- pin tags ----
  // Live callouts: each hangs below its part and carries the pin and its present value.
  const tag = (x: number, key: string, pin: string, drop: number) => {
    const [sx, sy] = at(x, ROW.plus + 0.5, BB_TOP);
    return `<g class="tag" data-tag="${key}" transform="translate(${sx.toFixed(1)} ${sy.toFixed(1)})"><path d="M0 0V${drop}"/><circle r="2.5"/><g transform="translate(0 ${drop})"><rect x="-29" width="58" height="34" rx="8"/><text class="tag-pin" y="13" text-anchor="middle">${pin}</text><text class="tag-value" data-value="${key}" y="27" text-anchor="middle">0.00 V</text></g></g>`;
  };
  const samplePins = ALL_PINS.filter((p) => p !== outputPin).slice(0, 4);
  let tags = samplePins.map((pin, n) => tag(col(LED_COLS[n]) + 1.27, `led${n}`, pin, n % 2 ? 50 : 12)).join("");
  tags += tag(col(OUT_COL) + 1.27, "out", `${outputPin} OUT`, 12);
  const [bx, by] = at(col(OUT_COL) + 1.27, ROW.h, BB_TOP + 7);
  tags += `<g class="alarm" data-alarm><circle cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" r="26"/><circle cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" r="36"/></g>`;

  const defs = ["0", "1", "2", "3", "out"].map((n) => `<radialGradient id="glow${n}"><stop offset="0" class="g${n}" stop-opacity=".95"/><stop offset=".35" class="g${n}" stop-opacity=".45"/><stop offset="1" class="g${n}" stop-opacity="0"/></radialGradient>`).join("");
  const [ex, ey] = at(146, -29, LAP.z);
  tags += `<g class="tag" data-tag="eth" data-layer="away" transform="translate(${ex.toFixed(1)} ${ey.toFixed(1)})"><path d="M0 0V-30"/><circle r="2.5"/><g transform="translate(0 -64)"><rect x="-44" width="88" height="34" rx="8"/><text class="tag-pin" y="13" text-anchor="middle">ETHERNET</text><text class="tag-value" data-value="eth" y="27" text-anchor="middle">idle</text></g></g>`;
  // Layers marked "away" (the laptop and its cable) are hidden in the board view.
  const away = (inner: string) => `<g data-layer="away">${inner}</g>`;
  const body = `<defs>${defs}</defs>${away(laptop + desk)}${mat}${pi}${eth}${usbPi}${board}${nano}${usbNano}${usbCable}${usbFlow}${wires}${outputs}${tags}`;
  const svg = figureSvg({
    width: W, height: H,
    label: `Laptop on Ethernet to a Raspberry Pi 4, joined by USB to an Arduino Nano on a breadboard. 17 pins from D2..D13 and A2..A7 act as inputs (A0, A1 excluded) and ${outputPin} is selected as the testing output pin.`,
    body,
  });

  // Close-up viewBoxes, so the pins can be inspected.
  const frame = (x0: number, y0: number, x1: number, y1: number, h: number) => {
    const pts = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].flatMap(([x, y]) => [at(x, y, 0), at(x, y, h)]);
    const xs = pts.map((p) => p[0]), yv = pts.map((p) => p[1]);
    const minX = Math.min(...xs), minY = Math.min(...yv);
    let w = Math.max(...xs) - minX, hh = Math.max(...yv) - minY;
    const cx = minX + w / 2, cy = minY + hh / 2;
    if (w / hh > W / H) hh = (w * H) / W; else w = (hh * W) / H;
    return `${(cx - w / 2).toFixed(0)} ${(cy - hh / 2).toFixed(0)} ${w.toFixed(0)} ${hh.toFixed(0)}`;
  };
  // A frame around any set of world points, padded and matched to the figure's aspect.
  const frameOf = (points: Point3[], pad = 0.04) => {
    const q = points.map((p) => at(...p));
    const xs = q.map((p) => p[0]), yv = q.map((p) => p[1]);
    let w = Math.max(...xs) - Math.min(...xs), hh = Math.max(...yv) - Math.min(...yv);
    const cx = Math.min(...xs) + w / 2, cy = Math.min(...yv) + hh / 2;
    w *= 1 + pad * 2; hh *= 1 + pad * 2;
    if (w / hh > W / H) hh = (w * H) / W; else w = (hh * W) / H;
    return `${(cx - w / 2).toFixed(0)} ${(cy - hh / 2).toFixed(0)} ${w.toFixed(0)} ${hh.toFixed(0)}`;
  };
  const lidTop = (x: number): Point3 => [x, LAP.y + 4 + up[1] * LAP.lid, lapTop + up[2] * LAP.lid];
  const laptopPts: Point3[] = [[LAP.x, LAP.y + LAP.d, LAP.z], [LAP.x + LAP.w, LAP.y + LAP.d, LAP.z], [186, -50, LAP.z], lidTop(LAP.x), lidTop(LAP.x + LAP.w)];
  return {
    svg,
    views: {
      bench: frameOf([...laptopPts, [-10, 68, -3], [206, 68, -3], [206, -14, 0], [-10, -14, 0], [140, 66, 30]], 0.02),
      laptop: frameOf([...laptopPts, [0, 56, 0], [100, 56, 0], [100, 0, 20]]),
      board: frameOf([[-10, -14, -3], [-10, 68, -3], [206, 68, -3], [206, -14, 0], [150, 30, 34], [168, 82, 0]], 0.01),
      nano: frame(106, 12, 160, 38, 14),
      pi: frame(0, 0, 92, 56, 20),
    },
  };
}
