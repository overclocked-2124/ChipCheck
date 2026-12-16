import * as THREE from "three";
import { V_MAX, type NanoPin, type Trial } from "../../lib/contract.ts";

const EMISSION: Record<string, string> = {
  clear: "#d8f7ff",
  red: "#ff273b",
  green: "#25ff75",
  blue: "#268aff",
  yellow: "#ffd329",
};
const HOT: Record<string, string> = {
  clear: "#ffffff",
  red: "#ffd5b8",
  green: "#d5ffb7",
  blue: "#c5e4ff",
  yellow: "#fff4bc",
};

/** A shared, soft radial falloff. Data textures also work without a DOM. */
function radialTexture(core: boolean) {
  const size = 64;
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const r = Math.hypot((x + 0.5) / size * 2 - 1, (y + 0.5) / size * 2 - 1);
    const falloff = Math.max(0, 1 - r);
    const alpha = core ? Math.pow(falloff, 1.5) : Math.pow(falloff, 2) * (3 - 2 * falloff);
    const i = (y * size + x) * 4;
    pixels.set([255, 255, 255, Math.round(alpha * 255)], i);
  }
  const texture = new THREE.DataTexture(pixels, size, size, THREE.RGBAFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/** LED light is composited locally, without adding a per-LED scene light. */
export function createGlow(group: THREE.Group, interactive: THREE.Mesh[]) {
  const haloTexture = radialTexture(false);
  const coreTexture = radialTexture(true);
  const spillGeometry = new THREE.PlaneGeometry(15, 15);
  const entries = interactive.flatMap(lens => {
    if (!lens.userData.colorName || !(lens.material instanceof THREE.MeshStandardMaterial)) return [];
    const name = String(lens.userData.colorName);
    const material = lens.material;
    const color = new THREE.Color(EMISSION[name] ?? EMISSION.clear);
    const hot = new THREE.Color(HOT[name] ?? HOT.clear);
    material.emissive.copy(color);
    material.emissiveIntensity = 0;
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: haloTexture, color, blending: THREE.AdditiveBlending,
      transparent: true, opacity: 0, depthWrite: false, depthTest: true, toneMapped: false,
    }));
    halo.position.copy(lens.position);
    halo.position.y += 3.3;
    halo.scale.set(15, 15, 1);
    const center = new THREE.Sprite(new THREE.SpriteMaterial({
      map: coreTexture, color: hot, blending: THREE.AdditiveBlending,
      transparent: true, opacity: 0, depthWrite: false, depthTest: true, toneMapped: false,
    }));
    center.position.copy(halo.position);
    center.scale.set(4.7, 4.7, 1);
    const spill = new THREE.Mesh(spillGeometry, new THREE.MeshBasicMaterial({
      map: haloTexture, color, blending: THREE.AdditiveBlending,
      transparent: true, opacity: 0, depthWrite: false, depthTest: true, toneMapped: false,
      polygonOffset: true, polygonOffsetFactor: -1,
    }));
    spill.rotation.x = -Math.PI / 2;
    spill.position.set(lens.position.x, 8.62, lens.position.z);
    group.add(halo, center, spill);
    halo.visible = center.visible = spill.visible = false;
    return [{ lens, material, halo, center, spill, level: 0, target: 0 }];
  });

  let lastTime: number | undefined;
  let reducedMotion = false;
  function update(trial: Trial | undefined, outputPin: NanoPin, _inspectedPin: NanoPin | null, _running: boolean, reduced: boolean) {
    reducedMotion = reduced;
    const voltages = trial?.applied ?? trial?.requested;
    for (const entry of entries) {
      const pin = entry.lens.userData.pin as NanoPin;
      const voltage = voltages?.[pin] ?? 0;
      entry.target = pin === outputPin
        ? Number(trial?.output_working === true)
        : THREE.MathUtils.clamp(Number.isFinite(voltage) ? voltage / V_MAX : 0, 0, 1);
    }
  }

  function tick(seconds: number) {
    const dt = lastTime === undefined ? 1 / 60 : THREE.MathUtils.clamp(seconds - lastTime, 0, 0.1);
    lastTime = seconds;
    let moving = false;
    for (const entry of entries) {
      const delta = entry.target - entry.level;
      if (reducedMotion || Math.abs(delta) < 0.002) entry.level = entry.target;
      else {
        const tau = delta > 0 ? 0.085 : 0.14;
        entry.level += delta * (1 - Math.exp(-dt / tau));
        moving = true;
      }
      // Perceptual response keeps low PWM levels visible while preserving zero.
      // Any drive at all must read as lit: a floor keeps a 0.1 V LED visibly on, and zero stays dark.
      const intensity = entry.level > 0.004 ? 0.32 + 0.68 * Math.pow(entry.level, 0.6) : 0;
      entry.material.emissiveIntensity = intensity * 3.2;
      entry.halo.material.opacity = intensity * 0.85;
      entry.center.material.opacity = intensity * 0.95;
      entry.spill.material.opacity = intensity * 0.29;
      entry.halo.visible = entry.center.visible = entry.spill.visible = intensity > 0;
    }
    return moving;
  }

  function dispose() {
    for (const { halo, center, spill } of entries) {
      group.remove(halo, center, spill);
      halo.material.dispose();
      center.material.dispose();
      spill.material.dispose();
    }
    spillGeometry.dispose();
    haloTexture.dispose();
    coreTexture.dispose();
  }
  return { update, tick, dispose };
}
