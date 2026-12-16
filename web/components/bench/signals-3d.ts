import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { ALL_PINS, DEFAULT_OUTPUT_PIN, type NanoPin } from "../../lib/contract.ts";
import { LED_TERMINALS } from "./led.ts";

// Bench dimensions are millimetres. The SVG bench's (x, plane-y, height) maps
// to Three's (x, height, z), with positive z toward the viewer.
const BOARD_TOP = 8.5;
const HOLE_PITCH = 2.54;
const LED_ROWS = [
  { x: 8, z: 12, side: "left", rows: [2, 5, 8, 11, 14, 18], colors: ["clear", "green", "yellow", "blue", "red", "clear"] },
  { x: 8, z: 76, side: "left", rows: [2, 6, 10, 14, 18], colors: ["yellow", "blue", "red", "clear", "green"] },
  { x: 244, z: 46, side: "right", rows: [3, 10, 17], colors: ["yellow", "red", "blue"] },
  { x: 244, z: 118, side: "right", rows: [2, 7, 12, 18], colors: ["yellow", "red", "clear", "blue"] },
] as const;
const LENS: Record<string, THREE.ColorRepresentation> = {
  clear: "#c3d6d5", red: "#b92130", green: "#219d55", blue: "#246bc4", yellow: "#d6a920",
};
// Insulation follows the physical socket order in each photographed bank.
const PVC = {
  white: "#e5e3d9", yellow: "#e5bc25", orange: "#eb7826", blue: "#2777c7",
  green: "#32a461", red: "#c83a3d", brown: "#79543d", black: "#25272a", purple: "#8956a9",
} as const;
type PvcColor = keyof typeof PVC;
const BANK_PVC: readonly (readonly PvcColor[])[] = [
  ["white", "yellow", "orange", "blue", "green", "yellow"],
  ["orange", "red", "brown", "black", "white"],
  ["white", "white", "black"],
  ["black", "brown", "red", "yellow"],
];
const LOOP_PVC: readonly (readonly PvcColor[])[] = [
  ["purple", "yellow", "blue"], ["blue", "green"], ["purple"], ["purple", "white"],
];
const RIBBON_PVC: readonly PvcColor[] = ["orange", "yellow", "green", "blue", "purple", "red", "white", "black", "blue"];

const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const standard = (color: THREE.ColorRepresentation, opts: Partial<THREE.MeshStandardMaterialParameters> = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.05, ...opts });
const pvc = (color: PvcColor) => new THREE.MeshPhysicalMaterial({
  color: PVC[color], roughness: 0.34, metalness: 0, clearcoat: 0.3, clearcoatRoughness: 0.28,
});
function tagged(mesh: THREE.Mesh, pin: NanoPin, kind: "led" | "wire") {
  mesh.userData.pin = pin;
  mesh.userData.kind = kind;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}
function box(group: THREE.Group, size: [number, number, number], pos: [number, number, number], material: THREE.Material) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
  mesh.position.set(...pos);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}
function tube(group: THREE.Group, curve: THREE.Curve<THREE.Vector3>, radius: number, material: THREE.Material, pin?: NanoPin, segments = 48) {
  const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, segments, radius, 7, false), material);
  if (pin) tagged(mesh, pin, "wire");
  else { mesh.castShadow = true; mesh.receiveShadow = true; }
  group.add(mesh);
  return mesh;
}
function cylinderBetween(group: THREE.Group, a: THREE.Vector3, b: THREE.Vector3, radius: number, material: THREE.Material, pin?: NanoPin, kind?: "led" | "wire") {
  const delta = new THREE.Vector3().subVectors(b, a);
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, delta.length(), 12), material);
  mesh.position.copy(a).add(b).multiplyScalar(0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.normalize());
  if (pin && kind) tagged(mesh, pin, kind);
  else { mesh.castShadow = true; mesh.receiveShadow = true; }
  group.add(mesh);
  return mesh;
}
function pinPoint(pin: string): THREE.Vector3 {
  const back = ["D12", "D11", "D10", "D9", "D8", "D7", "D6", "D5", "D4", "D3", "D2", "GND", "RST", "RX0", "TX1"];
  const front = ["D13", "3V3", "AREF", "A0", "A1", "A2", "A3", "A4", "A5", "A6", "A7", "5V", "RST", "GND", "VIN"];
  const bi = back.indexOf(pin), fi = front.indexOf(pin);
  if (bi >= 0) return v(154.86, 21.4, 150.52 - HOLE_PITCH * bi);
  return v(170.1, 21.4, 150.52 - HOLE_PITCH * fi);
}
function terminalPin(key: string): NanoPin {
  if (key === "out") return DEFAULT_OUTPUT_PIN;
  const n = Number(key.slice(3));
  return ALL_PINS.filter((pin) => pin !== DEFAULT_OUTPUT_PIN)[n]!;
}
function terminalPos(point: readonly number[]) { return v(point[0]!, point[2]!, point[1]!); }
function holeRows() { return Array.from({ length: 21 }, (_, i) => 3.1 + i * HOLE_PITCH); }

function addOuterBoard(group: THREE.Group, bank: typeof LED_ROWS[number]) {
  // Ivory foam backing, white ABS body, shallow center trench and the two
  // dense contact fields typical of an adhesive mini breadboard.
  box(group, [34.6, 1.4, 54.6], [bank.x + 17.5, 0.7, bank.z + 27.5], standard("#d7d3c8", { roughness: 0.9 }));
  box(group, [35, 7.1, 55], [bank.x + 17.5, 4.95, bank.z + 27.5], standard("#f1f0e9", { roughness: 0.82 }));
  const holeMat = standard("#898a82", { roughness: 0.95 });
  const holeGeo = new THREE.CylinderGeometry(0.53, 0.53, 0.045, 12);
  const holes = new THREE.InstancedMesh(holeGeo, holeMat, 210);
  const m = new THREE.Matrix4(); let n = 0;
  for (const rz of holeRows()) for (const rx of [4.84, 19.84]) for (let col = 0; col < 5; col++) {
    const x = bank.x + rx + col * HOLE_PITCH;
    m.makeTranslation(x, 8.52, bank.z + rz);
    holes.setMatrixAt(n++, m);
  }
  holes.count = n; holes.instanceMatrix.needsUpdate = true; group.add(holes);
  box(group, [3.2, 0.035, 48.2], [bank.x + 17.1, 8.53, bank.z + 27.2], standard("#b9b8b0", { roughness: 0.95 }));
  // Recessed channel and two moulded mounting bores.
  const channel = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.045, 48.2), standard("#898a82"));
  channel.position.set(bank.x + 17.1, 8.55, bank.z + 27.2); group.add(channel);
  for (const zz of [1.4, 53.5]) {
    const bore = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 0.9, 0.06, 20), standard("#8b8a81"));
    bore.position.set(bank.x + 17.1, 8.58, bank.z + zz); group.add(bore);
  }
}

function addLedAndResistor(group: THREE.Group, pin: NanoPin, bank: typeof LED_ROWS[number], row: number, colorName: string) {
  const left = bank.side === "left";
  const rz = bank.z + 3.1 + row * HOLE_PITCH;
  const lx = bank.x + (left ? 8.4 : 26.6) + (left ? -0.65 : 0.65);
  const rx = bank.x + (left ? 18.8 : 16.2);
  const leadMaterial = standard("#c8c8bf", { metalness: 0.78, roughness: 0.28 });
  const resin = standard("#b49365", { roughness: 0.38 });
  const darkBand = standard("#533b2a", { roughness: 0.4 });
  const redBand = standard("#a93426", { roughness: 0.4 });
  const goldBand = standard("#c4a34c", { metalness: 0.55, roughness: 0.3 });

  // Tinned LED legs with a visible bend into the contact rows.
  for (const dz of [-1.27, 1.27]) {
    const foot = v(lx - (left ? 0.3 : -0.3), BOARD_TOP, rz + dz);
    const shoulder = v(lx - (left ? 0.3 : -0.3), 11.8, rz + dz);
    const near = v(lx, 13.1, rz + dz * 0.82);
    cylinderBetween(group, foot, shoulder, 0.21, leadMaterial, pin, "led");
    cylinderBetween(group, shoulder, near, 0.21, leadMaterial, pin, "led");
  }
  const flange = new THREE.Mesh(new THREE.CylinderGeometry(2.7, 2.7, 0.75, 24), standard("#b9b8ad", { metalness: 0.18, roughness: 0.34 }));
  flange.position.set(lx, 12.25, rz); tagged(flange, pin, "led"); group.add(flange);
  const lensColor = LENS[colorName] ?? "#f3ffff";
  const lensMat = new THREE.MeshPhysicalMaterial({
    color: lensColor, emissive: lensColor, emissiveIntensity: 0,
    roughness: 0.22, metalness: 0, clearcoat: 0.9, clearcoatRoughness: 0.13,
    vertexColors: true,
  });
  const lens = new THREE.Mesh(new THREE.SphereGeometry(2.35, 24, 18, 0, Math.PI * 2, 0, Math.PI * 0.63), lensMat);
  // Darker resin near the base gives the dome depth even when unpowered.
  const positions = lens.geometry.getAttribute("position");
  const shades = new Float32Array(positions.count * 3);
  for (let i = 0; i < positions.count; i++) {
    const height = THREE.MathUtils.clamp((positions.getY(i) + 0.95) / 3.3, 0, 1);
    const shade = 0.59 + 0.41 * height;
    shades.set([shade, shade, shade], i * 3);
  }
  lens.geometry.setAttribute("color", new THREE.BufferAttribute(shades, 3));
  lens.position.set(lx, 15.0, rz); lens.scale.y = 1.42; tagged(lens, pin, "led");
  lens.userData.colorName = colorName; group.add(lens);
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(2.55, 2.65, 0.62, 24), standard("#d4d4ca", { metalness: 0.15, roughness: 0.32 }));
  rim.position.set(lx, 13.25, rz); tagged(rim, pin, "led"); group.add(rim);

  // Axial resistor spans the central trench with formed tinned leads.
  const zRes = rz + 1.25;
  const leadA = v(rx - 6.3, BOARD_TOP, zRes), bodyA = v(rx - 5.2, 11.6, zRes);
  const bodyB = v(rx + 5.2, 11.6, zRes), leadB = v(rx + 6.3, BOARD_TOP, zRes);
  cylinderBetween(group, leadA, bodyA, 0.19, leadMaterial, pin, "led");
  cylinderBetween(group, bodyB, leadB, 0.19, leadMaterial, pin, "led");
  const body = new THREE.Mesh(new THREE.CylinderGeometry(0.92, 0.92, 7.4, 16), resin);
  body.rotation.z = Math.PI / 2; body.position.set(rx, 11.6, zRes); tagged(body, pin, "led"); group.add(body);
  for (const [x, mat] of [[rx - 2.65, redBand], [rx - 0.95, redBand], [rx + 0.8, darkBand], [rx + 2.55, goldBand]] as const) {
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.94, 0.94, 0.42, 16), mat);
    band.rotation.z = Math.PI / 2; band.position.set(x, 11.6, zRes); tagged(band, pin, "led"); group.add(band);
  }
}

const bootGeometry = new RoundedBoxGeometry(2.02, 3.6, 2.02, 2, 0.16);
// One moulded relief with two shallow ribs, widening into the housing.
const collarGeometry = new THREE.LatheGeometry([
  [0.88, -0.48], [0.94, -0.38], [0.94, -0.22], [0.82, -0.12],
  [0.88, 0.02], [0.88, 0.15], [0.79, 0.25], [0.85, 0.38],
  [0.85, 0.50], [0.79, 0.62],
].map(([x, y]) => new THREE.Vector2(x!, y!)), 12);
const auxiliaryBoot = standard("#25262a", { roughness: 0.56, metalness: 0.02 });
const auxiliaryCollar = standard("#343539", { roughness: 0.48, metalness: 0.02 });

// Position is the cable exit; the boot extends down to the socket surface.
function addPlug(group: THREE.Group, position: THREE.Vector3, pin?: NanoPin) {
  const boot = new THREE.Mesh(bootGeometry, pin ? standard("#25262a", { roughness: 0.56, metalness: 0.02 }) : auxiliaryBoot);
  boot.position.copy(position); boot.position.y -= 2;
  const collar = new THREE.Mesh(collarGeometry, pin ? standard("#343539", { roughness: 0.48, metalness: 0.02 }) : auxiliaryCollar);
  collar.position.copy(position); collar.position.y -= 0.15;
  for (const mesh of [boot, collar]) {
    if (pin) tagged(mesh, pin, "wire");
    else { mesh.castShadow = true; mesh.receiveShadow = true; }
    group.add(mesh);
  }
}

function addJumper(group: THREE.Group, pin: NanoPin, terminal: THREE.Vector3, index: number, color: PvcColor) {
  const start = pinPoint(pin);
  const left = index < 11;
  const towardCenter = left ? 1 : -1;
  const rise = 22 + (index % 5) * 1.65;
  const curve = new THREE.CubicBezierCurve3(
    start,
    v(start.x - towardCenter * 2, start.y + rise, start.z + (terminal.z - start.z) * 0.12),
    v(terminal.x + towardCenter * 9, terminal.y + rise + 3, terminal.z + (start.z - terminal.z) * 0.08),
    terminal,
  );
  tube(group, curve, 0.78, pvc(color), pin);
  addPlug(group, start, pin);
  addPlug(group, terminal, pin);
}

function addOuterLoops(group: THREE.Group, bank: typeof LED_ROWS[number]) {
  const bankIndex = LED_ROWS.indexOf(bank);
  const left = bank.side === "left";
  const pairs = bank.rows.length === 6 ? [[0, 2], [1, 3], [4, 5]]
    : bank.rows.length === 5 ? [[0, 2], [1, 3]]
    : bank.rows.length === 4 ? [[0, 2], [1, 3]] : [[0, 2]];
  const edgeX = bank.x + (left ? 4.84 : 30.24);
  const outward = left ? -1 : 1;
  pairs.forEach(([first, last], i) => {
    const a = v(edgeX, 12.5, bank.z + 3.1 + bank.rows[first!]! * HOLE_PITCH);
    const b = v(edgeX, 12.5, bank.z + 3.1 + bank.rows[last!]! * HOLE_PITCH);
    const spread = 8.5 + i * 1.8;
    const curve = new THREE.CubicBezierCurve3(a,
      v(edgeX + outward * spread, 24 + i * 1.5, a.z + 1.8),
      v(edgeX + outward * spread, 24 + i * 1.5, b.z - 1.8), b);
    tube(group, curve, 0.72, pvc(LOOP_PVC[bankIndex]![i]!), undefined, 28);
    addPlug(group, a); addPlug(group, b);
  });
}

function addInterNanoBundle(group: THREE.Group) {
  const names = ["TX1", "RX0", "GND", "D2", "D3", "D4", "D5", "5V", "3V3"] as const;
  const back = ["D12", "D11", "D10", "D9", "D8", "D7", "D6", "D5", "D4", "D3", "D2", "GND", "RST", "RX0", "TX1"];
  const front = ["D13", "3V3", "AREF", "A0", "A1", "A2", "A3", "A4", "A5", "A6", "A7", "5V", "RST", "GND", "VIN"];
  names.forEach((name, i) => {
    const bi = back.indexOf(name), fi = front.indexOf(name);
    const a = bi >= 0 ? v(141.72 + bi * HOLE_PITCH, 21.4, 18.27) : v(141.72 + fi * HOLE_PITCH, 21.4, 33.51);
    const b = pinPoint(name);
    const hump = 31 + i * 0.55;
    const points = [a, v(a.x + (i - 4) * 0.6, 22, a.z + 9), v(160 + (i - 4) * 1.1, hump, 43 + i * 0.9), v(b.x, hump, 74 + i * 0.7), b];
    tube(group, new THREE.CatmullRomCurve3(points), 0.82, pvc(RIBBON_PVC[i]!));
    addPlug(group, a); addPlug(group, b);
  });
}

/** Add the four LED banks and all signal wiring to the shared physical bench group. */
export function addSignals(group: THREE.Group) {
  LED_ROWS.forEach((bank) => { addOuterBoard(group, bank); addOuterLoops(group, bank); });
  let terminalIndex = 0;
  LED_ROWS.forEach((bank) => bank.rows.forEach((row, i) => {
    const terminal = LED_TERMINALS[terminalIndex]!;
    const pin = terminalPin(terminal.key);
    addLedAndResistor(group, pin, bank, row, bank.colors[i]!);
    terminalIndex++;
  }));
  LED_TERMINALS.forEach((terminal, i) => addJumper(group, terminalPin(terminal.key), terminalPos(terminal.point), i, BANK_PVC[terminal.bank]![terminal.index]!));
  addInterNanoBundle(group);
}
