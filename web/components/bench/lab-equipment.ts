import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

// Equipment sits on the same millimetre grid as the bench. Each instrument is
// a separate group so the scene can hide it when the camera approaches it.
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const material = (color: string, roughness = .65, metalness = 0) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness });
const M = {
  case: material("#dddcd2", .72), edge: material("#a9a99e", .65),
  panel: material("#30383c", .58), black: material("#202327", .52),
  rubber: material("#292b2e", .86), steel: material("#aab3b6", .3, .72),
  darkSteel: material("#586168", .37, .6), red: material("#c44139", .46),
  blue: material("#2875b8", .46), yellow: material("#d8a92c", .64),
  brass: material("#b99551", .32, .65), white: material("#e2e3db", .56),
  screen: new THREE.MeshStandardMaterial({ color: "#102b2b", emissive: "#092420", emissiveIntensity: .45, roughness: .24, metalness: .1 }),
  lit: new THREE.MeshStandardMaterial({ color: "#52df8b", emissive: "#32e67c", emissiveIntensity: 1.8, roughness: .3 }),
};
const cube = new THREE.BoxGeometry(1, 1, 1);
function mesh(g: THREE.Group, geometry: THREE.BufferGeometry, mat: THREE.Material, p: THREE.Vector3) {
  const m = new THREE.Mesh(geometry, mat); m.position.copy(p);
  m.castShadow = true; m.receiveShadow = true; g.add(m); return m;
}
function box(g: THREE.Group, mat: THREE.Material, p: THREE.Vector3, w: number, h: number, d: number, radius = 0) {
  if (radius) return mesh(g, new RoundedBoxGeometry(w, h, d, 2, radius), mat, p);
  const m = mesh(g, cube, mat, p); m.scale.set(w, h, d); return m;
}
function rod(g: THREE.Group, mat: THREE.Material, a: THREE.Vector3, b: THREE.Vector3, r: number, r2 = r, sides = 14) {
  const direction = b.clone().sub(a);
  const m = mesh(g, new THREE.CylinderGeometry(r2, r, direction.length(), sides), mat, a.clone().lerp(b, .5));
  m.quaternion.setFromUnitVectors(V(0, 1, 0), direction.normalize()); return m;
}
function cable(g: THREE.Group, mat: THREE.Material, pts: THREE.Vector3[], r: number, segments = 48) {
  return mesh(g, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), segments, r, 8, false), mat, V(0, 0, 0));
}
function instrument(parent: THREE.Group, name: string, x: number, z: number) {
  const g = new THREE.Group(); g.name = name; g.position.set(x, -3, z); parent.add(g); return g;
}

// A soft footprint provides a contact shadow even when shadow maps are off.
const shadowSize = 64;
const shadowPixels = new Uint8Array(shadowSize * shadowSize * 4);
for (let y = 0; y < shadowSize; y++) for (let x = 0; x < shadowSize; x++) {
  const dx = (x + .5) / shadowSize * 2 - 1, dy = (y + .5) / shadowSize * 2 - 1;
  const edge = Math.max(Math.abs(dx), Math.abs(dy));
  const i = (y * shadowSize + x) * 4;
  shadowPixels[i + 3] = Math.round(100 * (1 - THREE.MathUtils.smoothstep(edge, .62, 1)));
}
const shadowTexture = new THREE.DataTexture(shadowPixels, shadowSize, shadowSize, THREE.RGBAFormat);
shadowTexture.magFilter = THREE.LinearFilter; shadowTexture.minFilter = THREE.LinearFilter; shadowTexture.needsUpdate = true;
const shadowMat = new THREE.MeshBasicMaterial({ map: shadowTexture, transparent: true, depthWrite: false, opacity: .8 });
function shadow(g: THREE.Group, w: number, d: number, x = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), shadowMat);
  m.rotation.x = -Math.PI / 2; m.position.set(x, .08, z); g.add(m);
}
function text(g: THREE.Group, value: string, x: number, y: number, z: number, w: number, h: number, color = "#d5dbd6") {
  if (typeof document === "undefined") return;
  const canvas = document.createElement("canvas"); canvas.width = 512; canvas.height = 96;
  const ctx = canvas.getContext("2d"); if (!ctx) return;
  ctx.fillStyle = color; ctx.font = "600 58px Arial"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillText(value, 256, 48, 500);
  const tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  m.position.set(x, y, z); g.add(m);
}
function frontRound(g: THREE.Group, mat: THREE.Material, x: number, y: number, z: number, r: number, depth: number) {
  return rod(g, mat, V(x, y, z - depth / 2), V(x, y, z + depth / 2), r, r, 20);
}
function knob(g: THREE.Group, x: number, y: number, r: number, turn: number) {
  frontRound(g, M.darkSteel, x, y, 2, r + .7, 1.4);
  frontRound(g, M.rubber, x, y, 4.6, r, 4);
  const mark = box(g, M.white, V(x + Math.sin(turn) * r * .56, y + Math.cos(turn) * r * .56, 6.7), .8, r * .8, .24);
  mark.rotation.z = -turn;
}
function feet(g: THREE.Group, w: number, d: number) {
  for (const x of [-w * .37, w * .37]) for (const z of [-d * .32, d * .32])
    rod(g, M.rubber, V(x, .15, z), V(x, 4, z), 5, 4, 12);
}
function vents(g: THREE.Group, x: number, y: number, z: number, count: number, span: number) {
  const m = new THREE.InstancedMesh(cube, M.black, count); const matrix = new THREE.Matrix4();
  for (let i = 0; i < count; i++) {
    matrix.makeScale(span, .14, 1.15); matrix.setPosition(x, y, z + i * 2.8); m.setMatrixAt(i, matrix);
  }
  m.instanceMatrix.needsUpdate = true; g.add(m);
}
function waveform(g: THREE.Group, cx: number, cy: number, w: number, h: number) {
  box(g, M.black, V(cx, cy, 2), w + 6, h + 6, 2, 1);
  box(g, M.screen, V(cx, cy, 3.2), w, h, .7, .3);
  const grid: number[] = [];
  const left = cx - w / 2, bottom = cy - h / 2;
  for (let i = 1; i < 10; i++) { const x = left + w * i / 10; grid.push(x, bottom, 3.62, x, bottom + h, 3.62); }
  for (let i = 1; i < 8; i++) { const y = bottom + h * i / 8; grid.push(left, y, 3.62, left + w, y, 3.62); }
  const geo = new THREE.BufferGeometry(); geo.setAttribute("position", new THREE.Float32BufferAttribute(grid, 3));
  g.add(new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: "#3e8170", transparent: true, opacity: .5 })));
  // Flat strips keep the trace readable on both wide and narrow displays.
  const trace = (width: number, opacity: number, color: string, z: number) => {
    const positions: number[] = [], indices: number[] = [];
    for (let i = 0; i <= 180; i++) {
      const t = i / 180, x = left + 2 + t * (w - 4);
      const y = cy + h * .25 * Math.tanh(2.7 * Math.sin(t * Math.PI * 6 - .6)) + Math.sin(t * Math.PI * 38) * .25;
      positions.push(x, y - width / 2, z, x, y + width / 2, z);
      if (i < 180) { const a = i * 2; indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
    const geometry = new THREE.BufferGeometry(); geometry.setIndex(indices); geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    g.add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, side: THREE.DoubleSide, depthWrite: opacity === 1 })));
  };
  trace(2.3, .22, "#6af5a0", 3.7); trace(.7, 1, "#83fba6", 3.8);
  text(g, "CH1  1.00V", left + 17, bottom + 3.6, 3.9, 30, 4.5, "#82eaa0");
}
function oscilloscope(parent: THREE.Group) {
  const g = instrument(parent, "lab:oscilloscope", -140, -185);
  shadow(g, 270, 164); feet(g, 240, 134);
  box(g, M.case, V(0, 70, 0), 244, 134, 136, 5);
  box(g, M.edge, V(0, 9, 0), 240, 7, 133, 2);
  vents(g, 0, 137.1, -48, 17, 150);
  // Carry handle with open center.
  box(g, M.black, V(-76, 145, -45), 10, 15, 9, 2);
  box(g, M.black, V(76, 145, -45), 10, 15, 9, 2);
  box(g, M.rubber, V(0, 153, -45), 160, 8, 10, 3);
  const panel = new THREE.Group(); panel.position.set(0, 70, 72); panel.rotation.x = -.08; g.add(panel);
  box(panel, M.panel, V(0, 0, 0), 234, 121, 3, 3);
  waveform(panel, -36, 1, 135, 87);
  text(panel, "DIGITAL OSCILLOSCOPE", -36, 55, 1.7, 120, 8);
  for (const [x, y, r, t] of [[64, 30, 8, -.7], [98, 30, 8, .3], [64, -1, 6, .8], [98, -1, 6, -.6]] as const) knob(panel, x, y, r, t);
  text(panel, "VERTICAL", 80, 46, 2, 40, 6);
  text(panel, "TIMEBASE", 80, 12, 2, 40, 6);
  for (const x of [57, 76, 95]) box(panel, M.edge, V(x, -21, 3), 11, 5, 3, 1);
  for (const x of [59, 82, 105]) {
    frontRound(panel, M.steel, x, -43, 3, 4.2, 3); frontRound(panel, M.black, x, -43, 5, 2.2, 1);
  }
  frontRound(panel, M.lit, -106, -54, 2, 1.7, 1);
}
function supply(parent: THREE.Group) {
  const g = instrument(parent, "lab:power-supply", 430, -185);
  shadow(g, 202, 158); feet(g, 174, 128);
  box(g, M.case, V(0, 55, 0), 180, 103, 132, 4);
  vents(g, 0, 106.7, -50, 19, 128);
  const panel = new THREE.Group(); panel.position.set(0, 55, 68); g.add(panel);
  box(panel, M.panel, V(0, 0, 0), 172, 96, 3, 2);
  text(panel, "DC POWER SUPPLY", -15, 39, 2, 103, 7);
  for (const [x, value] of [[-44, "3.30 V"], [9, "0.12 A"]] as const) {
    box(panel, M.black, V(x, 18, 2), 48, 23, 2, 2);
    box(panel, M.screen, V(x, 18, 3.1), 43, 18, 1, 1);
    text(panel, value, x, 18, 3.8, 40, 12, "#83e9a5");
  }
  knob(panel, 54, 20, 8, -.4); knob(panel, 54, -12, 7, .5);
  text(panel, "V / A", 54, 35, 2, 23, 5);
  for (const [x, mat] of [[-49, M.red], [-22, M.black], [5, M.blue]] as const) {
    frontRound(panel, M.steel, x, -22, 3, 5.5, 2); frontRound(panel, mat, x, -22, 6, 4.4, 5);
    frontRound(panel, M.black, x, -22, 8.7, 1.7, 1);
  }
  frontRound(panel, M.lit, -69, -36, 2, 1.6, 1);
}
function probe(g: THREE.Group, x: number, z: number, accent: THREE.Material) {
  const p = (u: number) => V(x, 5, z + u);
  rod(g, M.steel, p(0), p(16), .55, .4, 10);
  rod(g, M.black, p(16), p(29), 2.1, 3.1, 14);
  rod(g, M.rubber, p(29), p(73), 3.1, 3.8, 16);
  rod(g, accent, p(30), p(34), 3.35, 3.35, 16);
  rod(g, M.black, p(73), p(81), 3.2, 1.8, 14);
  for (let i = 0; i < 4; i++) rod(g, M.black, p(55 + i * 3), p(56 + i * 3), 3.9, 3.9, 14);
  cable(g, M.rubber, [p(81), V(x + 10, 3, z + 96), V(x + 32, 1.8, z + 101), V(x + 46, 1.8, z + 83), V(x + 42, 1.8, z + 65)], 1.4);
}
function probes(parent: THREE.Group) {
  const g = instrument(parent, "lab:scope-probes", -370, -120);
  shadow(g, 83, 198, 20, 46); probe(g, 0, -25, M.blue);
  probe(g, 13, -13, M.red);
}

function multimeter(parent: THREE.Group) {
  const g = instrument(parent, "lab:multimeter", 630, -58);
  shadow(g, 88, 133);
  box(g, M.yellow, V(0, 9, 0), 68, 18, 110, 6);
  box(g, M.rubber, V(0, 10, 0), 61, 17, 102, 4);
  const face = new THREE.Group(); face.position.y = 19; face.rotation.x = -Math.PI / 2; g.add(face);
  box(face, M.panel, V(0, 0, 0), 57, 98, 2, 3);
  box(face, M.black, V(0, 31, 1.5), 48, 22, 2, 2);
  box(face, material("#718777", .28), V(0, 31, 2.6), 43, 17, 1, 1);
  text(face, "3.300", 0, 31, 3.2, 35, 12, "#18372a");
  text(face, "DIGITAL MULTIMETER", 0, 46, 1.3, 49, 4);
  frontRound(face, M.darkSteel, 0, 1, 2, 17, 2);
  frontRound(face, M.black, 0, 1, 4, 13, 4);
  const pointer = box(face, M.white, V(4, 7, 6.1), 2, 10, .5, .3); pointer.rotation.z = -.5;
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI * 2 / 12;
    const tick = box(face, M.edge, V(Math.sin(a) * 19, 1 + Math.cos(a) * 19, 1.2), .7, 2.1, .3);
    tick.rotation.z = -a;
  }
  for (const [x, mat] of [[-17, M.red], [0, M.black], [17, M.blue]] as const) {
    frontRound(face, mat, x, -36, 2, 4, 2); frontRound(face, M.black, x, -36, 3.1, 1.8, 1);
  }
  cable(g, M.rubber, [V(17, 22, 36), V(23, 17, 54), V(43, 3, 67), V(53, 2, 87), V(35, 2, 103), V(6, 2, 94)], 1.15);
  cable(g, M.red, [V(-17, 22, 36), V(-24, 17, 54), V(-44, 3, 69), V(-49, 2, 85), V(-29, 2, 97), V(-8, 2, 89)], 1.15);
}

function solderStand(parent: THREE.Group) {
  const g = instrument(parent, "lab:soldering-stand", 550, 158);
  shadow(g, 123, 99);
  box(g, M.rubber, V(0, 1.5, 0), 110, 3, 84, 4);
  box(g, M.darkSteel, V(0, 5, 0), 106, 5, 80, 4);
  box(g, M.steel, V(-28, 8.4, 19), 35, 2, 29, 2);
  box(g, M.yellow, V(-28, 10, 19), 30, 2, 24, 2);
  // A slanted spring holder around the iron's hot end.
  const a = V(-17, 10, -25), b = V(20, 51, 18);
  const axis = b.clone().sub(a).normalize();
  const right = new THREE.Vector3().crossVectors(axis, V(0, 1, 0)).normalize();
  const other = new THREE.Vector3().crossVectors(axis, right).normalize();
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 144; i++) {
    const t = i / 144, angle = t * Math.PI * 2 * 8;
    pts.push(a.clone().lerp(b, t).addScaledVector(right, Math.cos(angle) * 7).addScaledVector(other, Math.sin(angle) * 7));
  }
  cable(g, M.steel, pts, .9, 160);
  rod(g, M.steel, V(-21, 8, -27), a, 3, 2);
  const tip = V(-21, 12, -30), grip = V(34, 65, 35), end = V(64, 77, 70);
  rod(g, M.steel, tip, b, .75, 2.2);
  rod(g, M.darkSteel, b, grip, 3.1, 4.5);
  rod(g, M.black, grip, end, 5, 5.5);
  const gripAxis = end.clone().sub(grip).normalize();
  for (let i = 1; i <= 5; i++) {
    const p = grip.clone().lerp(end, i / 7);
    rod(g, M.rubber, p, p.clone().addScaledVector(gripAxis, 1), 5.4, 5.4, 14);
  }
  cable(g, M.rubber, [end, V(77, 60, 83), V(83, 17, 91), V(91, 5, 93), V(104, 3, 91), V(128, 3, 71), V(141, 3, 42)], 2);
}

function solderSpool(parent: THREE.Group) {
  const g = instrument(parent, "lab:solder-spool", 735, 215);
  shadow(g, 66, 66);
  rod(g, M.blue, V(0, 1, 0), V(0, 4, 0), 24, 24, 32);
  rod(g, M.darkSteel, V(0, 4, 0), V(0, 35, 0), 17, 17, 28);
  // Instanced turns keep the wound solder visible at low draw cost.
  const ring = new THREE.TorusGeometry(17.5, .68, 6, 32);
  const turns = new THREE.InstancedMesh(ring, M.steel, 22);
  const temp = new THREE.Object3D(); temp.rotation.x = Math.PI / 2;
  for (let i = 0; i < 22; i++) { temp.position.set(0, 5.4 + i * 1.31, 0); temp.updateMatrix(); turns.setMatrixAt(i, temp.matrix); }
  turns.instanceMatrix.needsUpdate = true; g.add(turns);
  rod(g, M.blue, V(0, 34, 0), V(0, 37, 0), 24, 24, 32);
  rod(g, M.black, V(0, 37.01, 0), V(0, 37.1, 0), 6, 6, 24);
  cable(g, M.steel, [V(15, 18, 10), V(27, 12, 17), V(36, 2, 28), V(50, 1, 32), V(59, 1, 25)], .65, 32);
}

function tweezers(parent: THREE.Group) {
  const g = instrument(parent, "lab:precision-tweezers", -320, 235);
  shadow(g, 28, 112);
  const tail = V(0, 3, 47);
  for (const sign of [-1, 1]) {
    rod(g, M.steel, tail, V(sign * 4, 3.5, -21), 2, 1.5, 10);
    rod(g, M.steel, V(sign * 4, 3.5, -21), V(sign * .7, 1.2, -46), 1.5, .25, 10);
  }
  for (let i = 0; i < 7; i++) box(g, M.darkSteel, V(0, 5.15, 9 + i * 3.1), 6, .25, .6);
}

/** Add independent, camera cullable lab instruments around the clear work area. */
export function addLabEquipment(group: THREE.Group) {
  oscilloscope(group); supply(group); probes(group); multimeter(group);
  solderStand(group); solderSpool(group); tweezers(group);
  return group;
}
