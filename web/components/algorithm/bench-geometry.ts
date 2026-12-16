// World layout and static paths for the edge-finding bench (Fig. 1 on /algorithm).
//
// The object: a base plate carrying one rail per input pin. On each rail a slider sits at the level (drive code
// 0..255, so 1 world unit = 1 code) that pin gets in the current trial. A Nano block at the back drives the rails; an
// output lamp (the testing pin) shows pass (lit) or failure (dark). Two jaws per rail close in on that pin's fault
// edges during localization. Everything that moves is built once at code 0 and translated along x.
import {
  axisVector,
  boxCorners,
  corners,
  cylinder,
  fitProjection,
  insetPlan,
  iso,
  lineOnTop,
  onTop,
  planOutline,
  ring,
  segment,
  slabOf,
  topMatrix,
  type Flat,
  type Plan,
  type Point3,
  type Projection,
} from "@/components/iso/iso-kit";

export const WIDTH = 960;
export const HEIGHT = 560;
export const AZ = 90;

export const RAIL_GAP = 22;
export const FIRST_RAIL = 22;
export const RAIL_Z = 10; // base top
export const RAIL_TOP = 13;
export const RAIL_X0 = -14;
export const RAIL_X1 = 270;
export const CODE_MAX = 255;
const VOLT = CODE_MAX / 3.3;

export const railY = (lane: number) => FIRST_RAIL + lane * RAIL_GAP;

export interface Bench {
  P: Projection;
  lanes: number;
  base: Plan;
  /** Screen offset of one code along x. */
  unit: Flat;
  at: (p: Point3) => Flat;
}

export function benchOf(lanes: number): Bench {
  const depth = railY(lanes - 1) + 24;
  const base: Plan = { x: -104, y: 0, w: 434, d: depth, r: 7 };
  const P = fitProjection([...boxCorners(base, 0, 10), [-90, 10, 34], [306, 12, 46]], WIDTH, HEIGHT, { pad: 30, azimuth: AZ, elevation: 62 });
  return { P, lanes, base, unit: axisVector(P, [1, 0, 0]), at: (p) => iso(p, P) };
}

const NANO: (b: Bench) => Plan = (b) => ({ x: -96, y: 10, w: 34, d: railY(b.lanes - 1) + 4, r: 3 });
export const LAMP_AT: [number, number] = [300, 12];

/** Static parts, back to front where it matters. Rails are returned per lane so live parts can sit between them. */
export function staticArt(b: Bench) {
  const { P, base } = b;
  const nano = NANO(b);
  const feet = corners(base, 16).map(([x, y]) => cylinder(x, y, 7, 0, 3.2, P, 24));
  const plate = slabOf(base, 3, 7, P, 8, 1.2);
  const groove = planOutline(insetPlan(base, 4.5), RAIL_Z, P, 8);
  const screws = corners(base, 9).map(([x, y]) => ({ ring: ring(x, y, 2.1, RAIL_Z, P, 18), at: b.at([x, y, RAIL_Z]) }));

  // Scale strip along the front edge, 0..3.3 V, minor every 0.1 V, major every 0.5 V.
  const stripY = railY(b.lanes - 1) + 10;
  const strip = slabOf({ x: -4, y: stripY, w: CODE_MAX + 8, d: 8, r: 1 }, RAIL_Z, 1, P, 3, 0.4);
  const minor: string[] = [];
  const major: string[] = [];
  for (let tenth = 0; tenth <= 33; tenth++) {
    const x = (tenth / 10) * VOLT;
    (tenth % 5 === 0 ? major : minor).push(lineOnTop([x, stripY], [x, stripY + (tenth % 5 === 0 ? 4.2 : 2.4)], RAIL_Z + 1, P));
  }
  const volts = [0, 1, 2, 3].map((v) => ({ v, m: topMatrix([v * VOLT - 1.8, stripY + 7.4], RAIL_Z + 1, P) }));

  // Nano block: a carrier with a board on top, a chip, a header row (one pin per rail) and a USB socket.
  const carrier = slabOf(nano, RAIL_Z, 12, P, 4, 0.8);
  const board = slabOf(insetPlan(nano, 3), RAIL_Z + 12, 1.6, P, 3, 0.4);
  const chip = slabOf({ x: nano.x + 9, y: nano.y + nano.d / 2 - 14, w: 14, d: 28, r: 1 }, RAIL_Z + 13.6, 2.2, P, 2, 0.4);
  const usb = slabOf({ x: nano.x + 10, y: nano.y - 4, w: 12, d: 7, r: 1 }, RAIL_Z + 13.6, 3.2, P, 2, 0.3);
  const header = Array.from({ length: b.lanes }, (_, i) => b.at([nano.x + nano.w - 5, railY(i), RAIL_Z + 13.6]));
  const labels = Array.from({ length: b.lanes }, (_, i) => topMatrix([RAIL_X0 - 34, railY(i) + 4.5], RAIL_Z, P));

  // Output lamp on a post at the back right, wired from the Nano along the back edge of the plate.
  const [lx, ly] = LAMP_AT;
  const lampFoot = cylinder(lx, ly, 9, RAIL_Z, 3, P, 36, 0.6);
  const lampPost = cylinder(lx, ly, 4.5, RAIL_Z + 3, 22, P, 28);
  const lampCup = cylinder(lx, ly, 7, RAIL_Z + 25, 5, P, 36, 0.5);
  const lampLens = cylinder(lx, ly, 5.2, RAIL_Z + 30, 3.4, P, 32);
  const wire = onTop([[nano.x + nano.w - 4, nano.y + 3], [nano.x + nano.w + 6, 5], [lx - 12, 5], [lx - 8, ly]], RAIL_Z + 0.3, P);
  const wireEnds: Flat[] = [b.at([nano.x + nano.w - 4, nano.y + 3, RAIL_Z + 0.3]), b.at([lx - 8, ly, RAIL_Z + 0.3])];
  const glow = b.at([lx, ly, RAIL_Z + 34]);

  // Rails: a bar from the Nano to an end stop, with a faint tick every 0.5 V on its top face.
  const rails = Array.from({ length: b.lanes }, (_, i) => {
    const y = railY(i);
    const bar = slabOf({ x: RAIL_X0, y: y - 2.5, w: RAIL_X1 - RAIL_X0, d: 5, r: 1.2 }, RAIL_Z, 3, P, 3, 0.4);
    const stop = slabOf({ x: RAIL_X1 - 1, y: y - 4, w: 6, d: 8, r: 1 }, RAIL_Z, 6, P, 3, 0.4);
    const ticks = [1, 2, 3, 4, 5, 6].map((h) => lineOnTop([h * 0.5 * VOLT, y - 2.5], [h * 0.5 * VOLT, y + 2.5], RAIL_TOP, P)).join("");
    const lead = segment([nano.x + nano.w - 5, y, RAIL_Z + 13.6], [nano.x + nano.w + 2, y, RAIL_Z + 0.3], P) + lineOnTop([RAIL_X0 - 8, y], [RAIL_X0, y], RAIL_Z + 0.3, P);
    return { y, bar, stop, ticks, lead };
  });

  return { feet, plate, groove, screws, strip, minor: minor.join(""), major: major.join(""), volts, carrier, board, chip, usb, header, labels, lampFoot, lampPost, lampCup, lampLens, wire, wireEnds, glow, rails };
}

/** Parts that move along a rail, built at code 0 (translate by `code * unit`). */
export function movingArt(b: Bench, lane: number) {
  const { P } = b;
  const y = railY(lane);
  return {
    slider: slabOf({ x: -5, y: y - 5.5, w: 10, d: 11, r: 1.6 }, RAIL_TOP, 5, P, 3, 0.5),
    knob: cylinder(0, y, 2.3, RAIL_TOP + 5, 2.4, P, 20, 0.3),
    pointer: b.at([0, y + 5.5, RAIL_TOP + 2.5]),
    jaw: slabOf({ x: -1.6, y: y - 4.5, w: 3.2, d: 9, r: 0.6 }, RAIL_TOP, 3.6, P, 2, 0.3),
    peg: cylinder(0, y - 6.5, 1.5, RAIL_Z, 6, P, 16, 0.2),
  };
}

/** A band on a rail's top face from code `lo` to `hi` (inclusive). */
export const bandOnRail = (b: Bench, lane: number, lo: number, hi: number, z = RAIL_TOP + 0.05) => {
  const y = railY(lane);
  return onTop([[lo - 0.5, y - 2.5], [hi + 0.5, y - 2.5], [hi + 0.5, y + 2.5], [lo - 0.5, y + 2.5]], z, b.P, true);
};

/** The true range of a pin (from the fault rule), as a line on the plate just behind its rail. */
export const truthLine = (b: Bench, lane: number, lo: number, hi: number) => lineOnTop([lo, railY(lane) - 6.5], [hi, railY(lane) - 6.5], RAIL_Z, b.P);
export const onPlate = (b: Bench, lane: number, code: number, dy: number): Flat => b.at([code, railY(lane) + dy, RAIL_Z]);
export const onRail = (b: Bench, lane: number, code: number): Flat => b.at([code, railY(lane), RAIL_TOP + 0.1]);
