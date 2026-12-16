import { cylinder, depthOf, faceTextSvg, iso, slabOf, solidSvg, topMatrix, type Point3, type Projection } from "../iso/iso-kit.ts";

export const S = 4;
export const mm = (p: Point3): Point3 => [p[0] * S, p[1] * S, p[2] * S];
export interface Item { box: [number, number, number, number, number, number]; svg: string }

// Painter's order for boxes that do not interpenetrate: whatever is behind or below is drawn first.
export function paint(items: Item[], P: Projection) {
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

export function createDrawing(P: Projection) {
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
  return { P, at, pt, box, round, disc, flat, text, line, curve };
}
export type Drawing = ReturnType<typeof createDrawing>;
