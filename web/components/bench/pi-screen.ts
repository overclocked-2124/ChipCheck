// A port of raspberry_code/pi_screen.py to a 2D canvas, so the 3D bench's Pi display shows what the real TFT shows.
// Same eight pages, same layout and colours. The data comes from the dashboard's own trials instead of the Pi bridge.
import { V_MAX, type Campaign, type Devices, type Trial } from "../../lib/contract.ts";

type RGB = readonly [number, number, number];
const BG: RGB = [11, 14, 18], PANEL: RGB = [22, 27, 34], LINE: RGB = [44, 52, 62], TEXT: RGB = [230, 235, 240], DIM: RGB = [125, 135, 148];
const GREEN: RGB = [52, 211, 153], RED: RGB = [248, 113, 113], AMBER: RGB = [251, 191, 36], BLUE: RGB = [96, 165, 250];

export const PAGE_SECONDS = 10;
export const SCREENS = ["OVERVIEW", "STATE SPACE", "CONVERGENCE", "PIN MAP", "FAULT REGION", "PHASES", "LATEST", "HEALTH"] as const;
export const SCREEN_W = 480;
export const SCREEN_H = 320;
const STATUS_COLOR: Record<string, RGB> = { IDLE: DIM, RUNNING: AMBER, COMPLETED: GREEN, FAILED: RED };

export type Verdict = "pass" | "fail" | "error" | "run";
export interface PiItem { id: number; verdict: Verdict; phase: string; inputs: Record<string, number>; at: number | null }
export interface PiData {
  status: string; // IDLE RUNNING COMPLETED FAILED OFFLINE
  connected: boolean; // a Nano is connected
  exp: number | null; // the test on show
  items: PiItem[]; // tests up to the one on show, oldest first
  live: { pin: string; value: number }[]; // the shown test's input levels
  verdict: Verdict | null; // the shown test's output
  linkText: string;
}

export const emptyPi = (): PiData => ({ status: "IDLE", connected: false, exp: null, items: [], live: [], verdict: null, linkText: "NO LINK" });

/** The dashboard's trials as the Pi bridge would report them, up to and including the test on show. */
export function buildPiData(trials: readonly Trial[], shown: Trial | undefined, campaign: Pick<Campaign, "status"> | null, devices: Devices, simulated: boolean): PiData {
  const at = shown ? trials.findIndex((t) => t.id === shown.id) : trials.length - 1;
  const upto = at >= 0 ? trials.slice(0, at + 1) : [];
  const verdictOf = (t: Trial): Verdict => (t.outcome === "PASS" ? "pass" : t.outcome === "DUT_FAILURE" ? "fail" : t.outcome === null ? "run" : "error");
  const cur = upto.at(-1);
  const state = !campaign ? "IDLE" : campaign.status === "running" || campaign.status === "stopping" ? "RUNNING" : campaign.status === "failed" ? "FAILED" : "COMPLETED";
  return {
    status: devices.backend === "disconnected" ? "OFFLINE" : state,
    connected: devices.nano === "connected",
    exp: cur?.id ?? null,
    items: upto.map((t) => ({ id: t.id, verdict: verdictOf(t), phase: t.phase, inputs: t.requested, at: Number.isFinite(Date.parse(t.timestamp)) ? Date.parse(t.timestamp) : null })),
    live: cur ? Object.entries(cur.applied ?? cur.requested).map(([pin, value]) => ({ pin, value })) : [],
    verdict: cur ? verdictOf(cur) : null,
    linkText: simulated ? "SIMULATED" : devices.backend === "connected" ? "LINK OK" : "LINK DOWN",
  };
}

// ---- a few pygame-shaped helpers over the canvas ----------------------------------------------------------------
interface R { x: number; y: number; w: number; h: number }
const rect = (x: number, y: number, w: number, h: number): R => ({ x, y, w, h });
const inflate = (r: R, dx: number, dy: number): R => rect(r.x - dx / 2, r.y - dy / 2, r.w + dx, r.h + dy);
const right = (r: R) => r.x + r.w, bottom = (r: R) => r.y + r.h, cx = (r: R) => r.x + r.w / 2, cy = (r: R) => r.y + r.h / 2;
const css = (c: RGB) => `rgb(${c[0]},${c[1]},${c[2]})`;
const lerp = (a: RGB, b: RGB, t: number): RGB => { const k = Math.max(0, Math.min(1, t)); return [0, 1, 2].map((i) => Math.trunc(a[i]! + (b[i]! - a[i]!) * k)) as unknown as RGB; };

interface Font { px: number; mono: boolean; h: number }
const font = (px: number, mono: boolean): Font => ({ px, mono, h: Math.round(px * 1.17) });
const fontCss = (f: Font) => `700 ${f.px}px ${f.mono ? "'DejaVu Sans Mono','Liberation Mono',ui-monospace,monospace" : "'DejaVu Sans','Liberation Sans',ui-sans-serif,Arial,sans-serif"}`;

class Pen {
  readonly g: CanvasRenderingContext2D;
  constructor(g: CanvasRenderingContext2D) { this.g = g; }
  fillRect(c: RGB, r: R, border = 0, radius = 0) {
    const g = this.g; g.beginPath();
    if (radius) g.roundRect(r.x, r.y, r.w, r.h, radius); else g.rect(r.x, r.y, r.w, r.h);
    if (border) { g.lineWidth = border; g.strokeStyle = css(c); g.stroke(); } else { g.fillStyle = css(c); g.fill(); }
  }
  line(c: RGB, a: [number, number], b: [number, number], width = 1) { const g = this.g; g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.lineWidth = width; g.strokeStyle = css(c); g.stroke(); }
  lines(c: RGB, pts: [number, number][], width = 1) { if (pts.length < 2) return; const g = this.g; g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.lineWidth = width; g.lineJoin = "round"; g.strokeStyle = css(c); g.stroke(); }
  circle(c: RGB, p: [number, number], r: number, width = 0) { const g = this.g; g.beginPath(); g.arc(p[0], p[1], r, 0, Math.PI * 2); if (width) { g.lineWidth = width; g.strokeStyle = css(c); g.stroke(); } else { g.fillStyle = css(c); g.fill(); } }
  /** Text with its top-left (or another anchor) at the point. Returns the width. */
  text(f: Font, s: string, c: RGB, x: number, y: number, anchor: "tl" | "tr" | "tc" | "mc" | "mr" | "bc" = "tl"): number {
    const g = this.g; g.font = fontCss(f); g.textBaseline = "top"; g.fillStyle = css(c);
    const w = g.measureText(s).width;
    const left = anchor === "tl" ? x : anchor === "tr" || anchor === "mr" ? x - w : x - w / 2;
    const top = anchor === "tl" || anchor === "tr" || anchor === "tc" ? y : anchor === "bc" ? y - f.h : y - f.h / 2;
    g.textAlign = "left"; g.fillText(s, left, top + (f.h - f.px) / 2 - 1);
    return w;
  }
  width(f: Font, s: string) { this.g.font = fontCss(f); return this.g.measureText(s).width; }
}

const fonts = { big: font(26, false), mid: font(21, false), small: font(13, true), vf: font(10, true), huge: font(53, false) };
const volts = (it: PiItem) => Object.entries(it.inputs).filter(([, v]) => Number.isFinite(v)) as [string, number][];
const centered = (p: Pen, f: Font, r: R, s: string, c: RGB = DIM) => p.text(f, s, c, cx(r), cy(r), "mc");

function drawHistory(p: Pen, items: PiItem[], cur: number | null, r: R, now: number) {
  const small = fonts.small;
  const ordered = [...items].sort((a, b) => a.id - b.id);
  const n = Math.max(4, Math.min(Math.floor(r.w / 14), 24, Math.max(10, ordered.length)));
  const shown = ordered.slice(-n);
  const gap = 3, cw = Math.min(26, Math.floor((r.w - gap * (n - 1)) / n)), ch = Math.min(r.h - small.h - 4, cw + 10), y = r.y;
  const x0 = right(r) - (cw * n + gap * (n - 1));
  for (let k = 0; k < n; k++) {
    const c = rect(x0 + k * (cw + gap), y, cw, ch);
    p.fillRect(PANEL, c, 0, 4);
    const idx = k - (n - shown.length);
    if (idx < 0) continue;
    const it = shown[idx]!, m: [number, number] = [cx(c), cy(c)], d = Math.max(3, Math.floor(cw / 4));
    if (it.verdict === "pass") { p.fillRect(GREEN, c, 0, 4); p.lines(BG, [[m[0] - d, m[1]], [m[0] - Math.floor(d / 3), m[1] + d], [m[0] + d, m[1] - d]], 3); }
    else if (it.verdict === "fail") { p.fillRect(RED, c, 0, 4); p.line(BG, [m[0] - d, m[1] - d], [m[0] + d, m[1] + d], 3); p.line(BG, [m[0] - d, m[1] + d], [m[0] + d, m[1] - d], 3); }
    else if (it.verdict === "error") { p.fillRect(AMBER, c, 0, 4); p.circle(BG, m, Math.max(2, Math.floor(d / 2))); }
    else p.fillRect(AMBER, c, 2 + (Math.floor(now * 3) % 2), 4);
    if (it.id === cur) p.fillRect(TEXT, inflate(c, 4, 4), 2, 6);
  }
  const done = items.filter((i) => i.verdict === "pass" || i.verdict === "fail"), fails = done.filter((i) => i.verdict === "fail").length;
  p.text(small, `#${shown[0]?.id ?? ""}`, DIM, x0, y + ch + 2);
  p.text(small, `#${shown.at(-1)?.id ?? ""}   ${done.length - fails} pass / ${fails} fail`, DIM, right(r), y + ch + 2, "tr");
}

function axes(p: Pen, plot: R, xlab: string, ymax: string, xmax: string) {
  p.line(LINE, [plot.x, bottom(plot)], [right(plot), bottom(plot)]);
  p.line(LINE, [plot.x, plot.y], [plot.x, bottom(plot)]);
  p.text(fonts.small, ymax, DIM, plot.x + 4, plot.y);
  p.text(fonts.small, xmax, DIM, right(plot), bottom(plot) + 1, "tr");
  p.text(fonts.small, xlab, DIM, plot.x, bottom(plot) + 1);
}

function drawConvergence(p: Pen, plot: R, judged: PiItem[]) {
  const n = judged.length;
  if (n < 2) return centered(p, fonts.small, plot, "needs 2 trials");
  const cum: number[] = []; let c = 0;
  for (const i of judged) { c += i.verdict === "fail" ? 1 : 0; cum.push(c); }
  const ymax = Math.max(4, c), body = rect(plot.x + 4, plot.y + 14, plot.w - 8, plot.h - 32);
  for (const g of [0.5, 1]) { const y = bottom(body) - Math.trunc(body.h * g); p.line(LINE, [body.x, y], [right(body), y]); }
  const pts = cum.map((v, k): [number, number] => [body.x + Math.trunc((body.w * k) / (n - 1)), bottom(body) - Math.trunc((body.h * v) / ymax)]);
  const stepped: [number, number][] = [];
  pts.forEach((pt, k) => { if (k) stepped.push([pt[0], pts[k - 1]![1]]); stepped.push(pt); });
  p.lines(RED, stepped, 3);
  p.circle(TEXT, pts.at(-1)!, 5); p.circle(RED, pts.at(-1)!, 3);
  if (c === 0) p.text(fonts.small, `no failures in ${n} tests`, GREEN, cx(body), body.y + body.h / 3, "mc");
  axes(p, body, "trial 1", `${ymax} fails`, `${judged.at(-1)?.id ?? n}`);
}

function drawStateSpace(p: Pen, plot: R, judged: PiItem[]) {
  const rows = judged.slice(-300).filter((i) => volts(i).length);
  if (rows.length < 2) return centered(p, fonts.small, plot, "needs 2 trials");
  const names = volts(rows[0]!).map(([k]) => k);
  const variance = (k: string) => { const vs = rows.map((r) => r.inputs[k] ?? 0), m = vs.reduce((a, b) => a + b, 0) / vs.length; return vs.reduce((a, v) => a + (v - m) ** 2, 0) / vs.length; };
  const [nx, ny] = [...names].sort((a, b) => variance(b) - variance(a)).slice(0, 2) as [string, string];
  const body = rect(plot.x + 4, plot.y + 14, plot.w - 8, plot.h - 32);
  for (const g of [1 / 3, 2 / 3]) {
    p.line(LINE, [body.x + Math.trunc(body.w * g), body.y], [body.x + Math.trunc(body.w * g), bottom(body)]);
    p.line(LINE, [body.x, body.y + Math.trunc(body.h * g)], [right(body), body.y + Math.trunc(body.h * g)]);
  }
  const at = (it: PiItem): [number, number] => [body.x + Math.trunc(body.w * Math.min(1, (it.inputs[nx] ?? 0) / V_MAX)), bottom(body) - Math.trunc(body.h * Math.min(1, (it.inputs[ny] ?? 0) / V_MAX))];
  for (const it of rows) {
    const [x, y] = at(it);
    if (it.verdict === "fail") { p.line(RED, [x - 6, y - 6], [x + 6, y + 6], 3); p.line(RED, [x - 6, y + 6], [x + 6, y - 6], 3); } else p.circle(GREEN, [x, y], 5);
  }
  p.circle(TEXT, at(rows.at(-1)!), 10, 3);
  axes(p, body, nx, ny, `${nx} 3.3V`);
}

function drawPinMap(p: Pen, plot: R, judged: PiItem[]) {
  if (!judged.length) return centered(p, fonts.small, plot, "waiting for trials");
  const sums: Record<string, number> = {}, fsums: Record<string, number> = {}; let nf = 0;
  for (const it of judged) {
    const bad = it.verdict === "fail"; if (bad) nf++;
    for (const [k, x] of volts(it)) { sums[k] = (sums[k] ?? 0) + x; if (bad) fsums[k] = (fsums[k] ?? 0) + x; }
  }
  const pins = Object.keys(sums), cols = 6, rows = Math.ceil(pins.length / cols), gap = 5;
  const tw = Math.floor((plot.w - gap * (cols - 1)) / cols), th = Math.floor((plot.h - gap * (rows - 1)) / Math.max(1, rows));
  pins.forEach((k, i) => {
    const r = rect(plot.x + (i % cols) * (tw + gap), plot.y + Math.floor(i / cols) * (th + gap), tw, th), avg = sums[k]! / judged.length;
    p.fillRect(lerp([28, 36, 48], [59, 130, 246], avg / 3.3), r, 0, 6);
    p.text(fonts.vf, k, TEXT, r.x + 6, r.y + 4);
    p.text(fonts.small, avg.toFixed(1), TEXT, cx(r), bottom(r) - 3, "bc");
    if (nf && Math.abs((fsums[k] ?? 0) / nf - avg) > 0.5) p.fillRect(RED, r, 2, 6);
  });
}

function drawRegion(p: Pen, plot: R, judged: PiItem[]) {
  if (!judged.length) return centered(p, fonts.small, plot, "waiting for trials");
  const lo: Record<string, number> = {}, hi: Record<string, number> = {}, flo: Record<string, number> = {}, fhi: Record<string, number> = {};
  for (const it of judged) for (const [k, x] of volts(it)) {
    lo[k] = Math.min(lo[k] ?? x, x); hi[k] = Math.max(hi[k] ?? x, x);
    if (it.verdict === "fail") { flo[k] = Math.min(flo[k] ?? x, x); fhi[k] = Math.max(fhi[k] ?? x, x); }
  }
  const pins = Object.keys(lo), cols = 2, rows = Math.ceil(pins.length / cols), cw = Math.floor((plot.w - 14) / cols), rh = Math.floor(plot.h / Math.max(1, rows));
  pins.forEach((k, i) => {
    const x0 = plot.x + Math.floor(i / rows) * (cw + 14), y0 = plot.y + (i % rows) * rh;
    p.text(fonts.vf, k, DIM, x0, y0 + (rh - fonts.vf.h) / 2);
    const tr = rect(x0 + 44, y0 + Math.floor(rh / 2) - 4, cw - 48, 8);
    p.fillRect(BG, tr, 0, 4);
    p.fillRect([74, 88, 108], rect(tr.x + Math.trunc((tr.w * lo[k]!) / 3.3), tr.y, Math.max(3, Math.trunc((tr.w * (hi[k]! - lo[k]!)) / 3.3)), tr.h), 0, 4);
    if (k in flo) p.fillRect(RED, rect(tr.x + Math.trunc((tr.w * flo[k]!) / 3.3), tr.y - 3, Math.max(4, Math.trunc((tr.w * (fhi[k]! - flo[k]!)) / 3.3)), tr.h + 6), 0, 3);
  });
}

function drawPhases(p: Pen, plot: R, judged: PiItem[]) {
  const { mid, small } = fonts;
  if (!judged.length) return centered(p, small, plot, "waiting for trials");
  const by = new Map<string, [number, number]>();
  for (const it of judged) { const d = by.get(it.phase || "?") ?? [0, 0]; d[it.verdict === "fail" ? 1 : 0]++; by.set(it.phase || "?", d); }
  const mx = Math.max(...[...by.values()].map(([a, b]) => a + b)), rh = Math.min(34, Math.floor((plot.h - 70) / Math.max(1, by.size)));
  let y = plot.y;
  for (const [name, [ok, bad]] of by) {
    p.text(small, name.slice(0, 11), DIM, plot.x, y + (rh - small.h) / 2);
    const x0 = plot.x + 110, full = plot.w - 110 - 56, wok = Math.trunc((full * ok) / mx), wbad = Math.trunc((full * bad) / mx);
    if (wok) p.fillRect(GREEN, rect(x0, y + 4, wok, rh - 10), 0, 4);
    if (wbad) p.fillRect(RED, rect(x0 + wok + (wok ? 2 : 0), y + 4, wbad, rh - 10), 0, 4);
    p.text(small, `${ok}/${ok + bad}`, TEXT, right(plot), y + (rh - small.h) / 2, "tr");
    y += rh;
  }
  const stamps = judged.map((i) => i.at).filter((v): v is number => v !== null);
  const span = stamps.length > 1 ? (Math.max(...stamps) - Math.min(...stamps)) / 1000 : 0;
  const rate = span > 1 && judged.length > 1 ? `${Math.round((60 * (judged.length - 1)) / span)}/min` : "-";
  const avg = span > 0 && judged.length > 1 ? `${Math.round((span * 1000) / (judged.length - 1))} ms` : "-";
  const tiles = rect(plot.x, bottom(plot) - 46, plot.w, 46);
  [["RATE", rate], ["AVG TRIAL", avg], ["TOTAL", `${Math.round(span)} s`]].forEach(([lab, val], k) => {
    const r = rect(tiles.x + k * Math.floor(tiles.w / 3), tiles.y, Math.floor(tiles.w / 3) - 6, tiles.h);
    p.fillRect(BG, r, 0, 6);
    p.text(small, lab!, DIM, r.x + 8, r.y + 4);
    p.text(mid, val!, TEXT, r.x + 8, r.y + 4 + small.h);
  });
}

function drawLatest(p: Pen, plot: R, judged: PiItem[], live: PiData["live"]) {
  const { small } = fonts;
  const vals: [string, number][] = judged.length ? volts(judged.at(-1)!) : live.map((c) => [c.pin, c.value]);
  if (!vals.length) return centered(p, small, plot, "waiting for trials");
  const cols = 3, rows = Math.ceil(vals.length / cols), cw = Math.floor(plot.w / cols), rh = Math.floor(plot.h / rows);
  vals.forEach(([k, v], i) => {
    const x0 = plot.x + Math.floor(i / rows) * cw, y0 = plot.y + (i % rows) * rh;
    p.text(small, k, DIM, x0, y0 + (rh - small.h) / 2);
    p.fillRect(BLUE, rect(x0 + 44, y0 + Math.floor(rh / 2) - 4, Math.max(2, Math.trunc(((cw - 100) * v) / 3.3)), 8), 0, 4);
    p.text(small, v.toFixed(2), TEXT, x0 + cw - 12, y0 + (rh - small.h) / 2, "tr");
  });
}

function drawHealth(p: Pen, plot: R) {
  // The Pi reports its own link time and CPU temperature; a browser has neither, so show the empty gauges honestly.
  const half = Math.floor((plot.h - 8) / 2);
  [["LAPTOP LINK", plot.y], ["CPU TEMP", plot.y + half + 8]].forEach(([label, y]) => {
    const r = rect(plot.x, y as number, plot.w, half);
    p.fillRect(BG, r, 0, 6);
    p.text(fonts.small, label as string, DIM, r.x + 8, r.y + 4);
    p.text(fonts.small, "n/a here", DIM, right(r) - 8, r.y + 4, "tr");
  });
  centered(p, fonts.small, rect(plot.x, plot.y, plot.w, plot.h), "shown on the Pi itself", DIM);
}

/** One frame, like pi_screen.draw(). `page` is 0..7; `now` is seconds and only drives the running-pill blink. */
export function drawPiScreen(g: CanvasRenderingContext2D, d: PiData, page: number, now: number): void {
  const w = SCREEN_W, h = SCREEN_H, p = new Pen(g), { big, mid, small, huge } = fonts;
  g.clearRect(0, 0, w, h);
  p.fillRect(BG, rect(0, 0, w, h));
  const pad = Math.max(6, Math.floor(w / 60)), hh = Math.floor(h / 9);
  const status = d.status;

  p.text(big, "CHIPCHECK", TEXT, pad, (hh - big.h) / 2);
  let col = STATUS_COLOR[status] ?? RED;
  const lw = p.width(mid, status), pill = rect(w - pad - (lw + 24), hh / 2 - (hh - 10) / 2, lw + 24, hh - 10);
  if (status === "RUNNING" && Math.floor(now * 3) % 2) col = [Math.floor(col[0] / 2) + 40, Math.floor(col[1] / 2) + 40, Math.floor(col[2] / 2) + 20];
  p.fillRect(col, pill, 0, pill.h / 2);
  p.text(mid, status, BG, cx(pill), cy(pill), "mc");
  p.circle(d.connected ? GREEN : RED, [pill.x - 18, hh / 2], 6);
  const link = d.connected ? "NANO" : "NO NANO";
  p.text(small, link, DIM, pill.x - 28, (hh - small.h) / 2, "tr");
  p.line(LINE, [0, hh], [w, hh]);

  const fh = Math.floor(h / 9), fy = h - fh;
  p.line(LINE, [0, fy], [w, fy]);
  const done = d.items.filter((i) => i.verdict === "pass" || i.verdict === "fail").length;
  p.text(small, `DONE ${done}/${d.items.length}   ${d.linkText}`, DIM, pad, fy + (fh - small.h) / 2);
  for (let k = 0; k < SCREENS.length; k++) p.circle(k === page ? TEXT : LINE, [w - pad - 8 - 14 * (SCREENS.length - 1 - k), fy + fh / 2], 4);
  p.text(small, SCREENS[page]!, DIM, w - pad - 14 * SCREENS.length - 6, fy + (fh - small.h) / 2, "tr");

  const judged = d.items.filter((i) => i.verdict === "pass" || i.verdict === "fail").sort((a, b) => a.id - b.id);
  const fails = judged.filter((i) => i.verdict === "fail");
  const first = fails[0]?.id ?? null;
  const share = judged.length ? `${Math.round((100 * fails.length) / judged.length)}%` : "-";
  const [oc, ot]: [RGB, string] = d.verdict === null || status === "IDLE" || status === "OFFLINE" ? [DIM, "-"] : d.verdict === "run" ? [AMBER, "..."] : d.verdict === "pass" ? [GREEN, "PASS"] : d.verdict === "fail" ? [RED, "FAIL"] : [DIM, "-"];
  const exp = d.exp;
  const top = hh + pad, bot = fy - pad, full = rect(pad, top, w - 2 * pad, bot - top);

  const panel = (title: string, sub = ""): R => {
    p.fillRect(PANEL, full, 0, 8);
    const inner = inflate(full, -16, -12);
    p.text(mid, title, TEXT, inner.x, inner.y);
    if (sub) p.text(small, sub, DIM, right(inner), inner.y + (mid.h - small.h) / 2, "tr");
    const y0 = inner.y + mid.h + 6;
    return rect(inner.x, y0, inner.w, bottom(inner) - y0);
  };
  const summary = `${judged.length} tests   ${fails.length} fails   first fail ${first !== null ? "#" + first : "-"}`;

  if (page === 0) {
    const th = Math.floor(h * 0.2);
    p.text(small, "TRIAL", DIM, pad, hh + 4);
    const nw = p.text(huge, exp !== null ? String(exp) : "-", TEXT, pad, hh + 4 + small.h - 4);
    const histLeft = pad + Math.max(nw, p.width(small, "TRIAL")) + pad * 2;
    drawHistory(p, d.items, exp, rect(histLeft, hh + 8, w - pad - histLeft, th - 14), now);
    p.line(LINE, [0, hh + th], [w, hh + th]);
    const top2 = hh + th + pad, tw = Math.floor(w * 0.34), tiles = rect(w - pad - tw, top2, tw, bot - top2), area = rect(pad, top2, tiles.x - 2 * pad, bot - top2);
    const list: [string, string, RGB][] = [["TESTS", String(judged.length), TEXT], ["FAILS", share, fails.length ? RED : TEXT], ["1ST FAIL", first !== null ? `#${first}` : "-", TEXT], ["OUTPUT", ot, oc]];
    const gap = 6, tileH = Math.floor((tiles.h - gap * (list.length - 1)) / list.length);
    list.forEach(([label, value, color], k) => {
      const r = rect(tiles.x, tiles.y + k * (tileH + gap), tiles.w, tileH);
      p.fillRect(PANEL, r, 0, 8);
      p.text(small, label, DIM, r.x + 8, cy(r) - small.h / 2);
      p.text(mid, value, color, right(r) - 8, cy(r), "mr");
    });
    p.fillRect(PANEL, area, 0, 8);
    const inner = inflate(area, -12, -10);
    p.text(small, "CONVERGENCE", DIM, inner.x, inner.y);
    drawConvergence(p, rect(inner.x, inner.y + small.h + 6, inner.w, inner.h - small.h - 6), judged);
  } else if (page === 1) drawStateSpace(p, panel("STATE SPACE", summary), judged);
  else if (page === 2) drawConvergence(p, panel("CONVERGENCE", "cumulative failures found"), judged);
  else if (page === 3) drawPinMap(p, panel("PIN MAP", "average voltage per pin"), judged);
  else if (page === 4) drawRegion(p, panel("FAULT REGION", "red = range where it failed"), judged);
  else if (page === 5) drawPhases(p, panel("PHASES", "pass / fail per phase"), judged);
  else if (page === 6) drawLatest(p, panel("LATEST TRIAL", `#${exp ?? "-"}  ${ot}`), judged, d.live);
  else drawHealth(p, panel("PI HEALTH", "last 60 s"));
}
