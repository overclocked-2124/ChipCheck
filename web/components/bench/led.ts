import { paint, S, type Drawing, type Item } from "./drawing.ts";
import type { Point3 } from "../iso/iso-kit.ts";

// The four adhesive mini breadboards, in the same order as the wiring harness.
const BANKS = [
  { x: 8, y: 12, side: "left", rows: [2, 5, 8, 11, 14, 18], colors: ["clear", "green", "yellow", "blue", "red", "clear"] },
  { x: 8, y: 76, side: "left", rows: [2, 6, 10, 14, 18], colors: ["yellow", "blue", "red", "clear", "green"] },
  { x: 244, y: 46, side: "right", rows: [3, 10, 17], colors: ["yellow", "red", "blue"] },
  { x: 244, y: 118, side: "right", rows: [2, 7, 12, 18], colors: ["yellow", "red", "clear", "blue"] },
] as const;

const BOARD_TOP = 8.5;
const holeY = (row: number) => 3.1 + row * 2.54;
const keyFor = (n: number) => n === 5 ? "out" : `led${n < 5 ? n : n - 1}`;

export const LED_TERMINALS = BANKS.flatMap((bank, b) => {
  const first = BANKS.slice(0, b).reduce((n, v) => n + v.rows.length, 0);
  return bank.rows.map((row, index) => ({
    key: keyFor(first + index),
    point: [bank.x + (bank.side === "left" ? 30.24 : 4.84), bank.y + holeY(row), 12.5] as Point3,
    bank: b,
    index,
  }));
});

const COLORS = {
  clear: ["#697980", "#d6e2e5", "#f7ffff", "#ffffff"],
  yellow: ["#77500b", "#e5af08", "#fff46b", "#ffe83b"],
  blue: ["#102c76", "#195bcb", "#70c6ff", "#368cff"],
  red: ["#640e19", "#c51b31", "#ff777a", "#ff3547"],
  green: ["#0c4825", "#1c9e4c", "#79e99e", "#43ed78"],
} as const;
type LensColor = keyof typeof COLORS;

// The projected outline of a set of points gives the lens a rounded, solid silhouette.
function hull(points: [number, number][]) {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (a: number[], b: number[], c: number[]) =>
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const half = (p: [number, number][]) => {
    const out: [number, number][] = [];
    for (const v of p) {
      while (out.length > 1 && cross(out[out.length - 2], out[out.length - 1], v) <= 0) out.pop();
      out.push(v);
    }
    return out;
  };
  return [...half(sorted).slice(0, -1), ...half(sorted.reverse()).slice(0, -1)];
}

export function drawLedBoards(ctx: Drawing): string {
  const { P, at, pt, box, round, flat, line, curve } = ctx;
  const px = S * P.scale;
  const gradients = Object.entries(COLORS).map(([name, [dark, mid, light, glow]]) =>
    `<linearGradient id="lb-lens-${name}" x1="0" y1=".15" x2="1" y2=".8" gradientUnits="objectBoundingBox"><stop offset="0" stop-color="${light}"/><stop offset=".22" stop-color="${mid}"/><stop offset=".53" stop-color="${mid}"/><stop offset="1" stop-color="${dark}"/></linearGradient><radialGradient id="lb-glow-${name}"><stop offset="0" stop-color="${glow}" stop-opacity=".85"/><stop offset=".38" stop-color="${glow}" stop-opacity=".38"/><stop offset="1" stop-color="${glow}" stop-opacity="0"/></radialGradient>`
  ).join("");
  let output = `<defs>${gradients}</defs>`;

  BANKS.forEach((bank, bankIndex) => {
    const { x, y } = bank;
    const left = bank.side === "left";
    let print = "";
    // Two banks of five contacts, with the insulating channel between them.
    for (let row = 0; row < 21; row++) {
      const hy = y + holeY(row);
      for (const start of [4.84, 19.84]) for (let col = 0; col < 5; col++) {
        const hx = x + start + col * 2.54;
        print += flat(hx - .57, hy - .57, 1.14, 1.14, BOARD_TOP, "hole");
      }
    }
    print += flat(x + 15.5, y + 3.1, 3.2, 48.2, BOARD_TOP, "channel");
    // Mounting holes at the ends of the recessed channel.
    for (const hy of [1.4, 53.5]) {
      print += `<path d="M${Array.from({ length: 20 }, (_, i) => pt(x + 17.1 + .86 * Math.cos(i * Math.PI / 10), y + hy + .86 * Math.sin(i * Math.PI / 10), BOARD_TOP)).join("L")}Z" fill="#76766e"/>`;
    }
    output += box("ivory", x + .4, y + .4, 34.2, 54.2, 0, 1.4, 1).svg;
    output += box("bread", x, y, 35, 55, 1.4, 7.1, 1.2, print).svg;

    const parts: Item[] = [];
    bank.rows.forEach((row, index) => {
      const terminal = LED_TERMINALS.find((v) => v.bank === bankIndex && v.index === index)!;
      const hy = y + holeY(row);
      const lx = x + (left ? 8.4 : 26.6);
      const rx = x + (left ? 18.8 : 16.2);
      const ty = hy + 1.25;
      const color = bank.colors[index] as LensColor;
      const key = terminal.key === "out" ? "out" : terminal.key.slice(3);

      // Resistor leads bend down into the board on either side of the channel.
      const leadA: Point3 = [rx - 6.3, ty, BOARD_TOP];
      const leadB: Point3 = [rx + 6.3, ty, BOARD_TOP];
      let svg = line([leadA, [rx - 6.3, ty, 10.1], [rx - 5.2, ty, 11.6], [rx + 5.2, ty, 11.6], [rx + 6.3, ty, 10.1], leadB], "lead");
      const stroke = (a: number, b: number, z: number, width: number, fill: string) =>
        `<path d="M${pt(rx + a, ty, z)}L${pt(rx + b, ty, z)}" fill="none" stroke="${fill}" stroke-width="${(width * px).toFixed(2)}" stroke-linecap="round"/>`;
      svg += stroke(-3.7, 3.7, 11.6, 1.85, "#735938");
      svg += stroke(-3.7, 3.7, 11.9, 1.55, "#c8a977");
      ["#b63c2b", "#b63c2b", "#57341e", "#b79a44"].forEach((c, n) => {
        const a = -2.7 + n * 1.65;
        svg += stroke(a, a + .42, 11.9, 1.57, c);
      });
      parts.push({ box: [rx - 6.3, ty - .8, BOARD_TOP, rx + 6.3, ty + .8, 12.6], svg });

      // The two tinned legs, base flange, cylindrical epoxy body and domed cap.
      const lean = left ? -0.65 : 0.65;
      const cx = lx + lean;
      svg = line([[lx, hy - 1.27, BOARD_TOP], [lx, hy - 1.27, 11.8], [cx, hy - 1.0, 13]], "lead");
      svg += line([[lx, hy + 1.27, BOARD_TOP], [lx, hy + 1.27, 11.8], [cx, hy + 1.0, 13]], "lead");
      svg += round("steel", cx, hy, 2.75, 12.0, .35).svg;
      const ring: [number, number][] = [];
      for (const [z, r] of [[12.4, 2.65], [13.1, 2.65], [13.3, 2.35], [16.8, 2.35], [17.7, 2.15], [18.45, 1.65], [18.9, .9], [19.1, .15]]) {
        for (let i = 0; i < 28; i++) {
          const a = i * Math.PI / 14;
          ring.push(at(cx + r * Math.cos(a), hy + r * Math.sin(a), z));
        }
      }
      const outline = hull(ring).map(([a, b]) => `${a.toFixed(1)} ${b.toFixed(1)}`).join("L");
      const [gx, gy] = at(cx, hy, 17.1);
      const [hx, hyy] = at(cx - .7, hy - .7, 18.1);
      svg += `<circle data-glow="${key}" class="glow" cx="${gx.toFixed(1)}" cy="${gy.toFixed(1)}" r="${(8 * px).toFixed(1)}" fill="url(#lb-glow-${color})"/>`;
      svg += `<path d="M${outline}Z" fill="url(#lb-lens-${color})" stroke="${COLORS[color][0]}" stroke-width=".55"/>`;
      svg += `<ellipse data-core="${key}" class="core" cx="${gx.toFixed(1)}" cy="${gy.toFixed(1)}" rx="${(1.75 * px).toFixed(1)}" ry="${(1.45 * px).toFixed(1)}" style="fill:${COLORS[color][3]}"/>`;
      svg += `<ellipse cx="${hx.toFixed(1)}" cy="${hyy.toFixed(1)}" rx="${(.69 * px).toFixed(1)}" ry="${(.35 * px).toFixed(1)}" fill="#ffffff" opacity=".72"/>`;
      parts.push({ box: [lx - 2.8, hy - 2.8, BOARD_TOP, lx + 2.8, hy + 2.8, 19.1], svg });

      // Female Dupont housing at the inside edge, where the scene's jumper ends.
      const tx = terminal.point[0];
      svg = box("plastic", tx - .9, hy - .9, 1.8, 1.8, BOARD_TOP, 4, .2).svg;
      parts.push({ box: [tx - .9, hy - .9, BOARD_TOP, tx + .9, hy + .9, 12.5], svg });
    });
    // A short bent common-ground link on each mini board.
    const gx = x + (left ? 32.5 : 2.6);
    const gy = y + 48.82;
    output += paint(parts, P);

    // Neat raised wire loops leave the outer contact rail and curl back to nearby holes.
    // Molded dark Dupont boots anchor each leg at the breadboard surface.
    const loopPairs = bank.rows.length >= 5
      ? [[0, 2], [2, 4], [3, bank.rows.length - 1]]
      : [[0, 1], [1, 2]];
    const palette = ["w-purple", "w-yellow", "w-blue"];
    loopPairs.forEach(([first, last], loopIndex) => {
      const edgeX = x + (left ? 4.84 : 30.24);
      const outward = left ? -1 : 1;
      const startY = y + holeY(bank.rows[first]);
      const endY = y + holeY(bank.rows[last]);
      const z = BOARD_TOP + 4.1;
      const a: Point3 = [edgeX, startY, z];
      const b: Point3 = [edgeX, endY, z];
      const spread = 8.5 + loopIndex * 1.2;
      const lift = 8.2 + loopIndex * 1.1;
      const c1: Point3 = [edgeX + outward * spread, startY + 1.8, z + lift];
      const c2: Point3 = [edgeX + outward * spread, endY - 1.8, z + lift];
      const d = `M${pt(...a)}C${pt(...c1)} ${pt(...c2)} ${pt(...b)}`;
      output += box("plastic", edgeX - .9, startY - .9, 1.8, 1.8, BOARD_TOP, 4.3, .25).svg;
      output += box("plastic", edgeX - .9, endY - .9, 1.8, 1.8, BOARD_TOP, 4.3, .25).svg;
      output += `<path class="jumper-case" d="${d}"/><path class="jumper ${palette[loopIndex]}" d="${d}"/><path class="jumper-flow" d="${d}" style="opacity:.28;stroke-width:1.2px"/>`;
    });
    output += curve([gx, gy - 5.1, BOARD_TOP + .1], [gx, gy + 1.5, BOARD_TOP + .1], 3.2, "jumper-case");
    output += curve([gx, gy - 5.1, BOARD_TOP + .1], [gx, gy + 1.5, BOARD_TOP + .1], 3.2, "jumper w-black");
  });
  return output;
}
