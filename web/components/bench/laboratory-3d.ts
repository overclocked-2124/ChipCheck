import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { addLabEquipment } from "./lab-equipment";

const material = (color: THREE.ColorRepresentation, roughness = .78, metalness = 0) =>
  new THREE.MeshStandardMaterial({ color, roughness, metalness });

// Tileable, low contrast laminate grain. All textures are generated locally.
function grainTexture(seed: number, contrast: number, repeatX: number, repeatY: number) {
  const size = 256, pixels = new Uint8Array(size * size * 4);
  let state = seed >>> 0;
  const random = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 4294967296; };
  for (let y = 0; y < size; y++) {
    const row = (random() - .5) * contrast * .17;
    for (let x = 0; x < size; x++) {
      const i = (y * size + x) * 4;
      const v = Math.max(0, Math.min(255, Math.round(235 + row + (random() - .5) * contrast)));
      pixels[i] = pixels[i + 1] = pixels[i + 2] = v; pixels[i + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(pixels, size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repeatX, repeatY);
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipMapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}

function contactTexture() {
  const w = 256, h = 128, pixels = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = Math.abs((x + .5) / w * 2 - 1), v = Math.abs((y + .5) / h * 2 - 1);
    const dx = Math.max(0, u - .86), dy = Math.max(0, v - .82);
    const a = Math.max(0, 1 - Math.sqrt((dx / .14) ** 2 + (dy / .18) ** 2));
    const i = (y * w + x) * 4; pixels[i + 3] = Math.round(255 * a * a * (3 - 2 * a));
  }
  const t = new THREE.DataTexture(pixels, w, h, THREE.RGBAFormat);
  t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
}

/** Furnished laboratory, measured in the same millimetres as the bench. */
export function addLaboratory(scene: THREE.Scene): () => void {
  const room = new THREE.Group(); room.name = "Laboratory"; scene.add(room);
  const graphite = material("#525b61", .88); graphite.map = grainTexture(38713, 24, 12, 7);
  const edge = material("#242b31", .69), trim = material("#64727a", .43, .48);
  const steel = material("#535f65", .56, .38), foot = material("#242a2d", .83);
  const wall = material("#c0c5bd"), ceiling = material("#d9dbd3");
  const cabinet = material("#aab6b1"), inset = material("#83928c"), handle = material("#687772", .42, .52);
  const frame = material("#667875", .52, .25), blind = material("#c6cbc1", .67);
  const floor = material("#858c83", .86); floor.map = grainTexture(64891, 15, 42, 38);
  const grout = material("#767e76", .89);
  const light = new THREE.MeshStandardMaterial({ color: "#e8eee3", emissive: "#dcebdc", emissiveIntensity: .7, roughness: .55 });
  const darkGlass = material("#6b898e", .35, .18);
  const cube = new THREE.BoxGeometry(1, 1, 1);
  // Batch the repeated room furniture and architectural details by material.
  const batches = new Map<THREE.Material, THREE.Matrix4[]>();
  const dummy = new THREE.Object3D();
  function block(mat: THREE.Material, x: number, y: number, z: number, w: number, h: number, d: number, yaw = 0) {
    dummy.position.set(x, y, z); dummy.rotation.set(0, yaw, 0); dummy.scale.set(w, h, d); dummy.updateMatrix();
    const list = batches.get(mat) ?? []; list.push(dummy.matrix.clone()); batches.set(mat, list);
  }
  function rounded(mat: THREE.Material, x: number, y: number, z: number, w: number, h: number, d: number, radius: number) {
    const mesh = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 2, radius), mat);
    mesh.position.set(x, y, z); mesh.receiveShadow = true; mesh.castShadow = true; room.add(mesh); return mesh;
  }
  function shadow(x: number, y: number, z: number, w: number, d: number, opacity: number, tex: THREE.Texture) {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
    mesh.rotation.x = -Math.PI / 2; mesh.position.set(x, y, z); room.add(mesh);
  }

  // Table top has a rounded edge, inset laminate face, and a steel support frame.
  rounded(edge, 145, -22, 115, 1600, 30, 850, 9);
  rounded(trim, 145, -31, 115, 1594, 4, 844, 2);
  rounded(graphite, 145, -9, 115, 1594, 12, 844, 5);
  const surface = new THREE.Mesh(new THREE.PlaneGeometry(1584, 834), graphite);
  surface.rotation.x = -Math.PI / 2; surface.position.set(145, -2.96, 115); surface.receiveShadow = true; room.add(surface);
  // Narrow antistatic border and joints along the ends of the worktop.
  const seam = material("#444d52", .88);
  for (const z of [-299, 529]) block(seam, 145, -2.91, z, 1574, .1, .7);
  for (const x of [-641, 931]) block(seam, x, -2.91, 115, .7, .1, 828);
  for (const x of [-350, 640]) block(seam, x, -2.91, 115, .65, .1, 827);
  for (const z of [-255, 485]) {
    block(steel, 145, -63, z, 1510, 42, 32);
    for (const x of [-565, 145, 855]) {
      block(steel, x, -398, z, 43, 650, 43);
      block(trim, x, -709, z, 47, 24, 47);
      block(steel, x, -730, z, 24, 22, 24);
      block(foot, x, -748, z, 68, 23, 68);
    }
  }
  for (const x of [-565, 145, 855]) {
    block(steel, x, -65, 115, 32, 40, 740);
    block(steel, x, -615, 115, 25, 27, 740);
  }
  const ao = contactTexture();
  shadow(145, -759.2, 115, 1910, 1130, .30, ao);
  shadow(150, -2.83, 115, 327, 257, .52, ao);

  // The room encloses the bench in every direction.
  block(floor, 150, -780, 100, 6000, 40, 5550);
  block(ceiling, 150, 2360, 100, 6000, 40, 5550);
  block(wall, 150, 790, -2675, 6000, 3140, 70);
  block(wall, 150, 790, 2875, 6000, 3140, 70);
  block(wall, -2850, 790, 100, 70, 3140, 5550);
  block(wall, 3150, 790, 100, 70, 3140, 5550);
  // Floor tile joints and skirting.
  for (let x = -2800; x <= 3100; x += 600) block(grout, x, -759.8, 100, 1.4, .35, 5480);
  for (let z = -2600; z <= 2800; z += 600) block(grout, 150, -759.8, z, 5940, .35, 1.4);
  for (const z of [-2633, 2833]) block(inset, 150, -695, z, 5940, 130, 18);
  for (const x of [-2808, 3108]) block(inset, x, -695, 100, 18, 130, 5480);

  // Wall-local coordinates use positive Z toward the room.
  function wallDetails(ox: number, oz: number, yaw: number) {
    const cos = Math.cos(yaw), sin = Math.sin(yaw);
    return (mat: THREE.Material, x: number, y: number, z: number, w: number, h: number, d: number) =>
      block(mat, ox + cos * x + sin * z, y, oz - sin * x + cos * z, w, h, d, yaw);
  }
  const back = wallDetails(150, -2638, 0), left = wallDetails(-2812, 100, Math.PI / 2);
  // Daylight glazing with a quiet sky gradient and partially raised Venetian blinds.
  const skyPixels = new Uint8Array(2 * 64 * 4);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 2; x++) {
    const i = (y * 2 + x) * 4, t = y / 63;
    skyPixels[i] = 186 + 28 * t; skyPixels[i + 1] = 211 + 20 * t; skyPixels[i + 2] = 220 + 12 * t; skyPixels[i + 3] = 255;
  }
  const skyTexture = new THREE.DataTexture(skyPixels, 2, 64, THREE.RGBAFormat);
  skyTexture.colorSpace = THREE.SRGBColorSpace; skyTexture.needsUpdate = true;
  const glazing = new THREE.MeshBasicMaterial({ map: skyTexture });
  function windows(detail: ReturnType<typeof wallDetails>, count: number, spacing: number) {
    for (let i = 0; i < count; i++) {
      const x = (i - (count - 1) / 2) * spacing, w = spacing - 65;
      detail(frame, x, 1190, 15, w + 38, 1335, 32);
      detail(glazing, x, 1190, 34, w, 1295, 5);
      detail(frame, x, 1190, 40, 22, 1300, 14);
      detail(frame, x, 1080, 40, w, 19, 14);
      detail(blind, x, 515, 56, w + 60, 42, 125);
      detail(blind, x, 1850, 54, w + 10, 42, 44);
      for (let j = 0; j < 8; j++) detail(blind, x, 1818 - j * 35, 59, w - 8, 12, 31);
      detail(frame, x - w * .43, 1690, 77, 3, 300, 3);
      detail(frame, x + w * .43, 1690, 77, 3, 300, 3);
    }
  }
  windows(back, 5, 1110); windows(left, 3, 1200);

  // Storage cabinets on the remaining two walls, with recessed doors and pulls.
  const right = wallDetails(3112, 100, -Math.PI / 2), front = wallDetails(150, 2838, Math.PI);
  function cabinets(detail: ReturnType<typeof wallDetails>, count: number, spacing: number) {
    for (let i = 0; i < count; i++) {
      const x = (i - (count - 1) / 2) * spacing;
      detail(inset, x, -705, 245, spacing - 30, 110, 445);
      detail(cabinet, x, -30, 245, spacing - 18, 1250, 450);
      detail(trim, x, 605, 245, spacing - 10, 28, 470);
      for (const sign of [-1, 1]) {
        const dx = x + sign * spacing / 4;
        detail(inset, dx, -35, 475, spacing / 2 - 23, 1190, 15);
        detail(cabinet, dx, -30, 485, spacing / 2 - 31, 1170, 12);
        detail(handle, x + sign * 40, 75, 511, 15, 180, 22);
      }
      detail(cabinet, x, 1460, 110, spacing - 28, 700, 210);
      detail(inset, x, 1460, 222, spacing - 50, 668, 14);
      detail(cabinet, x, 1460, 231, spacing - 62, 650, 10);
    }
  }
  cabinets(right, 5, 930); cabinets(front, 5, 1000);
  // Open storage bays and shallow shelves on the wall below the glazing.
  // Local coordinates face into the room, like the cabinets above.
  for (const x of [-1850, 1850]) {
    back(inset, x, -130, 140, 760, 1230, 245);
    back(cabinet, x, -130, 265, 714, 1190, 18);
    for (const y of [-650, -285, 80, 470]) {
      back(trim, x, y, 278, 740, 24, 320);
      if (y === 470) continue;
      for (let k = 0; k < 4; k++) {
        const sx = x - 265 + k * 175;
        const bin = k % 2 ? cabinet : blind;
        back(bin, sx, y + 106, 290, 145, 178, 235);
        back(handle, sx, y + 135, 412, 50, 10, 8);
      }
    }
  }
  // Suspended fluorescent panels and their metal housings.
  for (const x of [-1700, 150, 2000]) for (const z of [-1500, 150, 1800]) {
    block(trim, x, 2328, z, 230, 35, 1250);
    block(light, x, 2307, z, 192, 12, 1195);
  }

  for (const [mat, matrices] of batches) {
    const mesh = new THREE.InstancedMesh(cube, mat, matrices.length);
    matrices.forEach((m, i) => mesh.setMatrixAt(i, m));
    mesh.instanceMatrix.needsUpdate = true; mesh.receiveShadow = true; room.add(mesh);
  }

  const equipment = new THREE.Group(); equipment.name = "Laboratory instruments"; room.add(equipment);
  addLabEquipment(equipment);
  room.updateMatrixWorld(true);
  // Hide an instrument only when it lies between the camera and the project.
  // This keeps the project visible as the camera circles the table.
  const props = equipment.children.map(object => ({ object, bounds: new THREE.Box3().setFromObject(object) }));
  const targets = [new THREE.Vector3(150, 12, 115), new THREE.Vector3(0, 10, 0), new THREE.Vector3(300, 10, 0), new THREE.Vector3(0, 10, 230), new THREE.Vector3(300, 10, 230)];
  const ray = new THREE.Ray(), direction = new THREE.Vector3(), hit = new THREE.Vector3();
  const prior = scene.onBeforeRender;
  const before: typeof scene.onBeforeRender = function (...args) {
    prior.apply(scene, args);
    const camera = args[2]; camera.getWorldPosition(ray.origin);
    for (const prop of props) {
      prop.object.visible = true;
      for (const target of targets) {
        direction.subVectors(target, ray.origin); const distance = direction.length();
        if (!distance) continue;
        ray.direction.copy(direction).normalize();
        if (ray.intersectBox(prop.bounds, hit) && hit.distanceTo(ray.origin) < distance - 3) {
          prop.object.visible = false; break;
        }
      }
    }
  };
  scene.onBeforeRender = before;
  return () => {
    if (scene.onBeforeRender === before) scene.onBeforeRender = prior;
    scene.remove(room);
    const geometries = new Set<THREE.BufferGeometry>(), materials = new Set<THREE.Material>(), textures = new Set<THREE.Texture>();
    room.traverse(object => {
      if (!(object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points)) return;
      geometries.add(object.geometry);
      for (const mat of Array.isArray(object.material) ? object.material : [object.material]) {
        materials.add(mat);
        for (const value of Object.values(mat)) if (value instanceof THREE.Texture) textures.add(value);
      }
    });
    geometries.forEach(g => g.dispose()); materials.forEach(m => m.dispose()); textures.forEach(t => t.dispose());
  };
}
