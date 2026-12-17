import * as THREE from "three";
import { ALL_PINS, type NanoPin } from "@/lib/contract";

type Anchor = {
  pin: NanoPin;
  kind: "led" | "header";
  point: THREE.Vector3;
  outward: THREE.Vector3;
  corners: THREE.Vector3[];
  label: HTMLDivElement;
  leader: SVGLineElement;
  dot: SVGCircleElement;
};
type Rect = { x: number; y: number; w: number; h: number };
type Projected = { anchor: Anchor; x: number; y: number; dx: number; dy: number; footprint: Rect; extent: number };

const SVG = "http://www.w3.org/2000/svg";
const LABEL_HEIGHT = 17;
const LABEL_GAP = 3;

function intersects(a: Rect, b: Rect, gap = LABEL_GAP) {
  return a.x < b.x + b.w + gap && a.x + a.w + gap > b.x &&
    a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;
}

/** A screen-space overlay. Projection runs only when the camera or viewport changes. */
export function createPinLabels(
  host: HTMLElement,
  group: THREE.Group,
  interactive: THREE.Mesh[],
  camera: THREE.PerspectiveCamera,
  initialOutput: NanoPin,
) {
  const layer = document.createElement("div");
  layer.setAttribute("aria-hidden", "true");
  Object.assign(layer.style, {
    position: "absolute", inset: "0", overflow: "hidden", pointerEvents: "none", zIndex: "2",
  });
  const lines = document.createElementNS(SVG, "svg");
  Object.assign(lines.style, { position: "absolute", inset: "0", width: "100%", height: "100%" });
  layer.appendChild(lines);
  const anchors: Anchor[] = [];
  const occluders: THREE.Box3[] = [];
  group.updateMatrixWorld(true);
  const position = new THREE.Vector3();
  for (const mesh of interactive) {
    const pin = mesh.userData.pin as NanoPin | undefined;
    const kind = mesh.userData.colorName ? "led" : mesh.userData.kind === "pin" ? "header" : null;
    if (!pin || !ALL_PINS.includes(pin) || !kind) continue;
    mesh.getWorldPosition(position);
    const point = position.clone();
    // Label the top of each lens or exposed header contact.
    point.y += kind === "led" ? 3.35 : 2.6;
    const side = kind === "led" ? (point.x < 140 ? -1 : 1) : (point.x < 162 ? -1 : 1);
    const outward = point.clone().add(new THREE.Vector3(side * 12, 0, 0));
    mesh.geometry.computeBoundingBox();
    const box = mesh.geometry.boundingBox!;
    const corners: THREE.Vector3[] = [];
    for (const x of [box.min.x, box.max.x]) for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) {
      corners.push(new THREE.Vector3(x, y, z).applyMatrix4(mesh.matrixWorld));
    }
    const label = document.createElement("div");
    label.textContent = pin;
    Object.assign(label.style, {
      position: "absolute", left: "0", top: "0", display: "none", boxSizing: "border-box",
      height: `${LABEL_HEIGHT}px`, padding: "1px 4px", borderRadius: "3px",
      font: "600 10px/13px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
      letterSpacing: "0.01em", whiteSpace: "nowrap", color: "#f1f5f9",
      background: "rgba(17,25,36,.91)", border: "1px solid rgba(180,197,214,.53)",
      boxShadow: "0 1px 3px rgba(0,0,0,.35)",
    });
    const leader = document.createElementNS(SVG, "line");
    leader.setAttribute("stroke", "#cbd5e1");
    leader.setAttribute("stroke-opacity", ".78");
    leader.setAttribute("stroke-width", "1");
    const dot = document.createElementNS(SVG, "circle");
    dot.setAttribute("r", "1.5");
    dot.setAttribute("fill", "#e2e8f0");
    lines.append(leader, dot);
    layer.appendChild(label);
    anchors.push({ pin, kind, point, outward, corners, label, leader, dot });
  }
  // Boxes approximate opaque boards and housings for low-angle occlusion.
  group.traverse(object => {
    if (!(object instanceof THREE.Mesh) || object.userData.pin ||
      !(object.geometry instanceof THREE.BoxGeometry)) return;
    const material = Array.isArray(object.material) ? object.material[0] : object.material;
    if (!material || material.transparent) return;
    object.geometry.computeBoundingBox();
    const box = object.geometry.boundingBox?.clone().applyMatrix4(object.matrixWorld);
    if (!box) return;
    const size = box.getSize(new THREE.Vector3());
    if (Math.max(size.x, size.y, size.z) >= 12) occluders.push(box);
  });
  host.appendChild(layer);
  let width = 0, height = 0, output = initialOutput;
  const projected = new THREE.Vector3();
  const direction = new THREE.Vector3();
  const ray = new THREE.Ray();
  const intersection = new THREE.Vector3();
  function setVisible(anchor: Anchor, visible: boolean) {
    anchor.label.style.display = visible ? "block" : "none";
    anchor.leader.style.display = visible ? "" : "none";
    anchor.dot.style.display = visible ? "" : "none";
  }
  function styleOutput(anchor: Anchor) {
    const selected = anchor.pin === output;
    anchor.label.style.color = selected ? "#bcf9dc" : "#f1f5f9";
    anchor.label.style.borderColor = selected ? "#70dca6" : "rgba(180,197,214,.53)";
    anchor.leader.setAttribute("stroke", selected ? "#70dca6" : "#cbd5e1");
    anchor.dot.setAttribute("fill", selected ? "#70dca6" : "#e2e8f0");
  }
  function update() {
    if (!width || !height) return;
    camera.updateMatrixWorld();
    const candidates: Projected[] = [];
    const visibleLedPins = new Set<NanoPin>();
    for (const anchor of anchors) {
      setVisible(anchor, false);
      if (camera.position.y <= 0) continue;
      projected.copy(anchor.point).project(camera);
      if (projected.z < -1 || projected.z > 1 || Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1) continue;
      direction.copy(anchor.point).sub(camera.position);
      const distance = direction.length();
      ray.set(camera.position, direction.normalize());
      if (occluders.some(box => {
        const hit = ray.intersectBox(box, intersection);
        return Boolean(hit && camera.position.distanceTo(hit) < distance - 1);
      })) continue;
      const x = (projected.x + 1) * width / 2;
      const y = (1 - projected.y) * height / 2;
      const px = projected.x, py = projected.y;
      projected.copy(anchor.outward).project(camera);
      let dx = (projected.x - px) * width / 2;
      let dy = (py - projected.y) * height / 2;
      const length = Math.hypot(dx, dy);
      // Header labels are only useful once adjacent contacts have room.
      const scalePoint = anchor.point.clone().add(new THREE.Vector3(0, 0, 2.54)).project(camera);
      const pitch = Math.hypot((scalePoint.x - px) * width / 2, (scalePoint.y - py) * height / 2);
      if (anchor.kind === "header" && pitch < 13) continue;
      if (length < 1) { dx = x < width / 2 ? -1 : 1; dy = 0; }
      else { dx /= length; dy /= length; }
      // At close zoom the lens occupies many pixels. Project its bounds so labels
      // stay outside the visible material as the camera moves.
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, extent = 0;
      for (const corner of anchor.corners) {
        projected.copy(corner).project(camera);
        const cx = (projected.x + 1) * width / 2;
        const cy = (1 - projected.y) * height / 2;
        minX = Math.min(minX, cx); maxX = Math.max(maxX, cx);
        minY = Math.min(minY, cy); maxY = Math.max(maxY, cy);
        extent = Math.max(extent, (cx - x) * dx + (cy - y) * dy);
      }
      const footprint = { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
      extent = Math.max(extent,
        ((dx > 0 ? maxX : minX) - x) * dx + ((dy > 0 ? maxY : minY) - y) * dy);
      candidates.push({ anchor, x, y, dx, dy, footprint, extent });
      if (anchor.kind === "led") visibleLedPins.add(anchor.pin);
    }
    // LEDs take priority over duplicate header labels when both are in view.
    candidates.sort((a, b) => Number(a.anchor.kind === "header") - Number(b.anchor.kind === "header") || a.y - b.y);
    const occupied: Rect[] = [
      { x: 0, y: 0, w: 170, h: 48 },
      { x: width - 130, y: 0, w: 130, h: 130 },
      { x: 0, y: height - 37, w: Math.min(width, 360), h: 37 },
    ];
    const points = candidates.map(({ footprint }) => footprint);
    for (const { anchor, x, y, dx, dy, extent } of candidates) {
      if (anchor.kind === "header" && visibleLedPins.has(anchor.pin)) continue;
      const w = anchor.pin.length * 6.2 + 10;
      const h = LABEL_HEIGHT;
      const support = Math.abs(dx) * w / 2 + Math.abs(dy) * h / 2;
      let best: Rect | undefined;
      let bestCost = Infinity;
      for (let lane = 0; lane < 5; lane++) {
        for (const shift of [0, 12, -12, 24, -24, 36, -36, 48, -48, 60, -60]) {
          const offset = extent + support + 8 + lane * 13;
          const rect = { x: x + dx * offset - dy * shift - w / 2, y: y + dy * offset + dx * shift - h / 2, w, h };
          if (rect.x < 3 || rect.y < 3 || rect.x + w > width - 3 || rect.y + h > height - 3) continue;
          if (occupied.some(other => intersects(rect, other)) || points.some(other => intersects(rect, other, 1))) continue;
          const cost = lane * 13 + Math.abs(shift) * 0.8;
          if (cost < bestCost) { best = rect; bestCost = cost; }
        }
      }
      if (!best) continue;
      occupied.push(best);
      const endX = THREE.MathUtils.clamp(x, best.x, best.x + w);
      const endY = THREE.MathUtils.clamp(y, best.y, best.y + h);
      anchor.label.style.width = `${w}px`;
      anchor.label.style.transform = `translate3d(${Math.round(best.x)}px,${Math.round(best.y)}px,0)`;
      anchor.leader.setAttribute("x1", String(x));
      anchor.leader.setAttribute("y1", String(y));
      anchor.leader.setAttribute("x2", String(endX));
      anchor.leader.setAttribute("y2", String(endY));
      anchor.dot.setAttribute("cx", String(x));
      anchor.dot.setAttribute("cy", String(y));
      setVisible(anchor, true);
    }
  }
  anchors.forEach(styleOutput);
  return {
    update,
    resize(w: number, h: number) { width = w; height = h; },
    setOutputPin(pin: NanoPin) { output = pin; anchors.forEach(styleOutput); },
    dispose() { layer.remove(); },
  };
}
