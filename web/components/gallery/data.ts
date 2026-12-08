// Everything in the gallery comes from runs.json: real chipcheck campaigns run against the
// backend's mock Nano (4-pin reference fixture, no hardware).
import { V_MAX } from "@/lib/contract";
import raw from "./runs.json";

export const PINS = [
  { key: "led1", name: "Blue", label: "LED 1", pin: "D3", color: "var(--color-chart-6)", tone: "text-chart-6" },
  { key: "led2", name: "Green", label: "LED 2", pin: "D5", color: "var(--color-chart-7)", tone: "text-chart-7" },
  { key: "led3", name: "Yellow", label: "LED 3", pin: "D6", color: "var(--color-chart-8)", tone: "text-chart-8" },
  { key: "led4", name: "Purple", label: "LED 4", pin: "D9", color: "var(--color-chart-5)", tone: "text-chart-5" },
] as const;
export { V_MAX };
export const PHASES = ["Explore", "Search", "Replay", "Edge probes"] as const;
export const PHASE_COLORS = ["var(--phase-explore)", "var(--phase-search)", "var(--phase-replay)", "var(--phase-probe)"];
export const TPE = "var(--color-accent-500)";
export const RANDOM = "var(--color-foreground-icon-tertiary)";

export interface Row { id: number; phase: number; fail: boolean; c: number[]; v: number[] }
export interface Run { planner: string; budget: number; confirmed: number; region: [number, number][]; rows: Row[]; search: Row[] }

export const volts = (code: number) => (code * V_MAX) / 255;
export const mix = (color: string, pct: number, base = "var(--color-background-secondary-default)") => `color-mix(in srgb, ${color} ${Math.round(pct)}%, ${base})`;
export const heat = (share: number) => mix("var(--color-text-error-primary)", 8 + share * 92);

type RawRun = { planner: string; budget: number; confirmed: number; region: number[][]; rows: number[][] };
function parse(r: RawRun): Run {
  const rows = r.rows.map(([id, phase, fail, ...c]) => ({ id, phase, fail: fail === 1, c, v: c.map(volts) }));
  return { planner: r.planner, budget: r.budget, confirmed: r.confirmed, region: r.region as [number, number][], rows, search: rows.filter((x) => x.phase < 2) };
}

export const RUNS = {
  tpe: parse(raw.main.tpe),
  random: parse(raw.main.random),
  site: parse(raw.demo), // the website's default: stop at the first failure, replay, measure edges
};
export type RunKey = keyof typeof RUNS;

export const SEEDS = raw.seeds.map((s) => ({ planner: s.planner, seed: s.seed, fails: [...s.fails].map(Number) }));

export const inside = (run: Run, row: Row, pin: number) => row.c[pin] >= run.region[pin][0] && row.c[pin] <= run.region[pin][1];
export const share = (rows: Row[]) => (rows.length ? rows.filter((r) => r.fail).length / rows.length : 0);
export const band = (code: number, n: number) => Math.min(n - 1, Math.floor((code / 256) * n));
export const PAIRS = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]] as const;

export function quantile(values: number[], q: number) {
  const s = [...values].sort((a, b) => a - b);
  if (!s.length) return 0;
  const at = (s.length - 1) * q, lo = Math.floor(at);
  return s[lo] + (s[Math.ceil(at)] - s[lo]) * (at - lo);
}

export function wilson(k: number, n: number): [number, number] {
  if (!n) return [0, 1];
  const z = 1.96, p = k / n, d = 1 + (z * z) / n;
  const mid = (p + (z * z) / (2 * n)) / d, half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, mid - half), Math.min(1, mid + half)];
}

export const chunk = <T,>(items: T[], size: number) => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
