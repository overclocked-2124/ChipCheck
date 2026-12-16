import * as THREE from "three";
import { ALL_PINS, V_MAX, type NanoPin, type Trial } from "../../lib/contract.ts";

type Route = {
  pin: NanoPin;
  path: THREE.Curve<THREE.Vector3>;
  length: number;
  lens?: THREE.Vector3;
  phase: number;
  /** Positions and tangents sampled once, so the animation never walks the curve again. */
  pts: Float32Array;
  tans: Float32Array;
  count: number;
};

const UP = new THREE.Vector3(0, 1, 0);
const LIVE = new THREE.Color("#009bc9");
const PREVIEW = new THREE.Color("#ffc366");
const WHITE = new THREE.Color("#7cecff");
const WARM_WHITE = new THREE.Color("#fff0c7");

/** Signal overlays follow the very same curves as the physical jumper meshes. */
export function createFlow(group: THREE.Group, interactive: THREE.Mesh[]) {
  const root = new THREE.Group();
  root.name = "Signal flow";
  group.add(root);
  const routes: Route[] = [];
  for (const mesh of interactive) {
    const pin = mesh.userData.pin as NanoPin | undefined;
    if (!pin || !ALL_PINS.includes(pin) || !(mesh.geometry instanceof THREE.TubeGeometry) || mesh.userData.kind !== "wire") continue;
    const path = mesh.geometry.parameters.path;
    const lens = interactive.find(m => m.userData.pin === pin && m.userData.colorName);
    const length = path.getLength();
    const count = Math.max(24, Math.ceil(length / 2.5));
    const pts = new Float32Array(count * 3), tans = new Float32Array(count * 3);
    const p = new THREE.Vector3(), t = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      path.getPointAt(i / (count - 1), p);
      path.getTangentAt(i / (count - 1), t).normalize();
      pts.set([p.x, p.y, p.z], i * 3);
      tans.set([t.x, t.y, t.z], i * 3);
    }
    routes.push({ pin, path, length, lens: lens?.position.clone(), phase: 0, pts, tans, count });
  }

  // Two instanced batches keep every moving streak and its soft wake inexpensive.
  const capacity = Math.max(1, routes.length * 8);
  const shape = new THREE.SphereGeometry(1, 6, 4);
  const coreMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  const glowMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.42, depthWrite: false, toneMapped: false });
  const batches = [coreMat, glowMat].map(material => {
    const mesh = new THREE.InstancedMesh(shape, material, capacity);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.count = 0;
    root.add(mesh);
    return mesh;
  });
  const [cores, glows] = batches;
  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();
  const position = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const guideMat = new THREE.MeshBasicMaterial({ color: PREVIEW, transparent: true, opacity: 0.86, depthWrite: false, toneMapped: false });
  let guide: THREE.Group | undefined;
  const guides = new Map<NanoPin, THREE.Group>();
  let selected: NanoPin | null = null;
  let active: { route: Route; level: number; preview: boolean }[] = [];
  let reduced = false;
  let lastSeconds: number | undefined;

  function showGuide(route: Route) {
    guide = new THREE.Group();
    guides.set(route.pin, guide);
    root.add(guide);
    function addTube(curve: THREE.Curve<THREE.Vector3>, radius: number, segments: number) {
      guide!.add(new THREE.Mesh(new THREE.TubeGeometry(curve, segments, radius, 7, false), guideMat));
    }
    // Lift the thin route marker just above the cable jacket.
    const points = Array.from({ length: 49 }, (_, i) => route.path.getPointAt(i / 48).addScaledVector(UP, 0.84));
    addTube(new THREE.CatmullRomCurve3(points), 0.19, 64);
    function ring(center: THREE.Vector3, radius: number) {
      const mesh = new THREE.Mesh(new THREE.TorusGeometry(radius, 0.44, 8, 36), guideMat);
      mesh.rotation.x = Math.PI / 2;
      mesh.position.copy(center);
      guide!.add(mesh);
    }
    const start = route.path.getPointAt(0);
    ring(start.clone().addScaledVector(UP, -3.35), 1.48);
    const end = route.path.getPointAt(1);
    ring(new THREE.Vector3(end.x, 8.85, end.z), 1.55);
    if (!route.lens) return;
    const lens = route.lens;
    const left = lens.x < 140;
    const sign = left ? 1 : -1;
    const rx = lens.x + sign * 11.05;
    const rz = lens.z + 1.25;
    // Contact field, resistor body and LED leg connect the cable to its lens.
    const pointsToLens = [
      new THREE.Vector3(end.x, 8.85, end.z),
      new THREE.Vector3(rx + sign * 6.3, 8.85, rz),
      new THREE.Vector3(rx + sign * 5.2, 12.55, rz),
      new THREE.Vector3(rx - sign * 5.2, 12.55, rz),
      new THREE.Vector3(rx - sign * 6.3, 8.85, rz),
      new THREE.Vector3(lens.x, 8.85, rz),
      new THREE.Vector3(lens.x, 13.3, rz),
      new THREE.Vector3(lens.x, 15, lens.z),
    ];
    const trace = new THREE.CurvePath<THREE.Vector3>();
    for (let i = 1; i < pointsToLens.length; i++) trace.add(new THREE.LineCurve3(pointsToLens[i - 1]!, pointsToLens[i]!));
    addTube(trace, 0.42, 60);
    ring(new THREE.Vector3(lens.x, 13.5, lens.z), 3.65);
  }

  function tick(seconds: number): boolean {
    let count = 0;
    function streak(mesh: THREE.InstancedMesh, index: number, route: Route, distance: number, width: number, length: number, color: THREE.Color) {
      const f = THREE.MathUtils.clamp(distance / route.length, 0, 1) * (route.count - 1);
      const i = Math.min(route.count - 2, Math.floor(f)), k = f - i, a = i * 3, b = a + 3;
      position.set(route.pts[a]! + (route.pts[b]! - route.pts[a]!) * k, route.pts[a + 1]! + (route.pts[b + 1]! - route.pts[a + 1]!) * k, route.pts[a + 2]! + (route.pts[b + 2]! - route.pts[a + 2]!) * k);
      tangent.set(route.tans[a]!, route.tans[a + 1]!, route.tans[a + 2]!);
      dummy.position.copy(position).addScaledVector(UP, 0.34);
      dummy.quaternion.setFromUnitVectors(UP, tangent.normalize());
      dummy.scale.set(width, length, width);
      dummy.updateMatrix();
      mesh.setMatrixAt(index, dummy.matrix);
      mesh.setColorAt(index, color);
    }
    const elapsed = lastSeconds === undefined ? 0 : Math.max(0, Math.min(0.1, seconds - lastSeconds));
    lastSeconds = seconds;
    for (const { route, level, preview } of active) {
      const spacing = 30;
      const speed = 35 + 22 * level;
      if (!reduced) route.phase = (route.phase + elapsed * speed) % spacing;
      const phase = reduced ? 5 : route.phase;
      tint.copy(preview ? PREVIEW : LIVE);
      const coreColor = preview ? WARM_WHITE : WHITE;
      for (let d = phase + 3; d < route.length - 1 && count < capacity; d += spacing) {
        const size = 0.7 + 0.3 * level;
        streak(cores!, count, route, d, 0.92 * size, 1.8 * size, coreColor);
        streak(glows!, count, route, d - 0.5, 1.65 * size, 4.1 * size, tint);
        count++;
      }
    }
    for (const mesh of batches) {
      mesh.count = count;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    return !reduced && active.length > 0;
  }

  function update(trial: Trial | undefined, outputPin: NanoPin, inspectedPin: NanoPin | null, running: boolean, reduceMotion: boolean) {
    reduced = reduceMotion;
    if (selected !== inspectedPin) {
      if (guide) root.remove(guide);
      guide = undefined;
      selected = inspectedPin;
      const route = routes.find(r => r.pin === selected);
      if (route) {
        guide = guides.get(route.pin);
        if (guide) root.add(guide);
        else showGuide(route);
      }
    }
    const wasAnimating = !reduced && active.length > 0;
    const values = trial?.applied ?? trial?.requested;
    active = [];
    for (const route of routes) {
      if (inspectedPin) {
        if (route.pin === inspectedPin) active.push({ route, level: 0.75, preview: true });
        continue;
      }
      if (!running || !trial) continue;
      const level = route.pin === outputPin
        ? Number(trial.output_working === true)
        : THREE.MathUtils.clamp((values?.[route.pin] ?? 0) / V_MAX, 0, 1);
      if (level > 0) active.push({ route, level, preview: false });
    }
    if (!wasAnimating || reduced || active.length === 0) lastSeconds = undefined;
  }

  function dispose() {
    for (const cached of guides.values()) {
      cached.traverse(obj => { if (obj instanceof THREE.Mesh) obj.geometry.dispose(); });
    }
    guides.clear();
    group.remove(root);
    for (const mesh of batches) mesh.dispose();
    shape.dispose();
    coreMat.dispose(); glowMat.dispose(); guideMat.dispose();
  }

  return { update, tick, dispose };
}
