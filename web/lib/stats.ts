// Every number on the dashboard is derived here, from the trials alone.
import { CHANNELS, toDuty, type ChannelKey, type Region, type Trial } from "./contract.ts";

export const REPLAYS = 3; // the website asks the backend for this many; its own default is 0
export const EDGES = CHANNELS.length * 2;
// Below this many random tests a failure share or coverage figure says nothing.
export const MIN_RANDOM = 10;
// The backend's TPE planner samples at random for its first 20 tests before it starts steering.
export const exploreCount = (budget: number) => Math.min(20, budget);
export const BINS = 4; // coverage grid per pin

export const isFail = (t: Trial) => t.outcome === "DUT_FAILURE";
export const isJudged = (t: Trial) => t.outcome === "PASS" || isFail(t);
// Replays and edge probes are aimed at a known failure, so only search tests describe the input space.
export const isSearch = (t: Trial) => t.phase === "exploration" || t.phase === "discovery";

/** 95% Wilson score interval for k failures in n tests. */
export function wilson(k: number, n: number): [number, number] {
  if (!n) return [0, 1];
  const z = 1.96, p = k / n, d = 1 + (z * z) / n;
  const mid = (p + (z * z) / (2 * n)) / d;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, mid - half), Math.min(1, mid + half)];
}

export interface Window {
  key: ChannelKey;
  low: number; // lowest and highest failing level seen on this pin, with the other pins held at the anchor
  high: number;
  lowMeasured: boolean; // a passing test one code outside brackets the edge
  highMeasured: boolean;
  probed: boolean; // false while only the anchor itself has been tried on this pin
}

export const anchorOf = (trials: Trial[]) => trials.find((t) => isSearch(t) && isFail(t));

/** Which pin an edge probe moves away from the anchor, or -1. */
export function probeAxis(t: Trial, anchor: Trial | undefined) {
  if (!anchor || t.phase !== "boundary") return -1;
  const moved = CHANNELS.map((c, i) => (toDuty(t.requested[c.key]) !== toDuty(anchor.requested[c.key]) ? i : -1)).filter((i) => i >= 0);
  return moved.length === 1 ? moved[0] : -1;
}

/**
 * The failing interval of each pin through the first failure found. Once the backend reports
 * its localized region, that is the answer; until then the window is estimated from the probes.
 */
export function windows(trials: Trial[], regions: Region[] = []): Window[] {
  if (regions.length) {
    const r = regions[0];
    return CHANNELS.map(({ key }) => ({ key, low: r[key].low, high: r[key].high, lowMeasured: true, highMeasured: true, probed: true }));
  }
  const anchor = anchorOf(trials);
  if (!anchor) return [];
  return CHANNELS.map(({ key }) => {
    const line = trials.filter((t) => isJudged(t) && CHANNELS.every((o) => o.key === key || toDuty(t.requested[o.key]) === toDuty(anchor.requested[o.key])));
    const failing = line.filter(isFail).map((t) => t.requested[key]);
    const low = Math.min(...failing), high = Math.max(...failing);
    const passes = new Set(line.filter((t) => !isFail(t)).map((t) => toDuty(t.requested[key])));
    const lowMeasured = toDuty(low) === 0 || passes.has(toDuty(low) - 1);
    const highMeasured = toDuty(high) === 255 || passes.has(toDuty(high) + 1);
    return { key, low, high, lowMeasured, highMeasured, probed: high > low || lowMeasured || highMeasured };
  });
}

/** Distinct level cells visited after each search test. */
export function coverageCurve(search: Trial[]) {
  const seen = new Set<string>();
  const cell = (v: number) => Math.min(BINS - 1, Math.floor((toDuty(v) / 256) * BINS));
  return search.map((t) => seen.add(CHANNELS.map((c) => cell(t.requested[c.key])).join()).size);
}

export function stats(trials: Trial[], regions: Region[] = []) {
  const search = trials.filter((t) => isSearch(t) && isJudged(t));
  const failures = search.filter(isFail);
  let found = 0;
  const replays = trials.filter((t) => t.phase === "confirmation" && isJudged(t));
  const cell = (v: number) => Math.min(BINS - 1, Math.floor((toDuty(v) / 256) * BINS));
  const phases = { exploration: 0, discovery: 0, confirmation: 0, boundary: 0 };
  for (const t of trials) if (t.outcome !== null) phases[t.phase]++;
  // Exploration tests are uniform random for both planners, so only they estimate how much of
  // the input space fails. Search tests are steered by the planner and measure its aim instead.
  const random = search.filter((t) => t.phase === "exploration");
  const randomFails = random.filter(isFail).length;
  const steered = search.filter((t) => t.phase === "discovery");
  return {
    search: search.length,
    failures: failures.length,
    random: random.length,
    randomFails,
    rate: random.length ? randomFails / random.length : null,
    interval: wilson(randomFails, random.length),
    hitRate: steered.length ? steered.filter(isFail).length / steered.length : null,
    exploreEnd: random.at(-1)?.id ?? null,
    firstFailure: failures[0]?.id ?? null,
    cumulative: search.map((t) => ({ id: t.id, phase: t.phase, failures: (found += isFail(t) ? 1 : 0) })),
    replays: { failed: replays.filter(isFail).length, total: replays.length },
    covered: new Set(search.map((t) => CHANNELS.map((c) => cell(t.requested[c.key])).join())).size,
    cells: BINS ** CHANNELS.length,
    phases,
    discarded: trials.filter((t) => t.outcome !== null && !isJudged(t)).length,
    windows: windows(trials, regions),
    final: regions.length > 0,
  };
}
