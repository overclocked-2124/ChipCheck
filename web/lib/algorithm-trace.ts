// Rebuilds what the Sutej-2 search (backend/algorithm.py) was doing at any trial, from the trial list alone.
//
// The search has three phases:
//   1. Discovery: Optuna TPE (first 20 trials random start-up) or Random proposes a level for every input pin until
//      the output fails. That failing point is the anchor.
//   2. Confirmation (optional, 0 replays by default): the anchor is replayed.
//   3. Localization: for each pin in order, the lower edge then the upper edge. Hold every other pin at the anchor,
//      try the end of the range (0 or 255). If it still fails, that end is the edge. Otherwise bisect between the
//      anchor (fails) and the end (passes) until the two are one code apart; the failing side is the edge.
// Localization is deterministic once the anchor is known, so this model replays it step by step and checks every
// probe against the one the algorithm must have sent. A mismatch is reported instead of guessed around.
import { V_MAX, toDuty, type FaultProfile, type Phase, type Trial } from "./contract.ts";
import { evaluateFault, newNoiseState } from "./fault.ts";

export const CODE_MAX = 255;
export const TPE_STARTUP = 20;

export interface TraceTrial {
  phase: Phase;
  codes: number[];
  /** true = output went dark (failure), false = pass, null = no verdict (pending, inconclusive, stopped). */
  fail: boolean | null;
}

export type Side = "low" | "high";
export interface Probe { code: number; fail: boolean | null; at: number; kind: "end" | "mid" }
export interface EdgeSearch {
  side: Side;
  probes: Probe[];
  /** Current bracket: `fail` is the code known to fail (inside), `pass` the code known to pass (outside). */
  fail: number;
  pass: number | null;
  found: number | null;
}
export interface Lane {
  pin: string;
  anchor: number | null;
  /** Discovery proposals for this pin (every proposal sets every pin). */
  samples: { code: number; fail: boolean | null; at: number }[];
  low: EdgeSearch | null;
  high: EdgeSearch | null;
}
export type Stage = "idle" | "discovery" | "confirmation" | "boundary" | "done" | "stopped";
export interface Focus { lane: number; side: Side; kind: "end" | "mid" }

export interface TraceState {
  stage: Stage;
  /** Index of the last trial included, -1 before the first. */
  at: number;
  total: number;
  anchorAt: number | null;
  anchor: number[] | null;
  lanes: Lane[];
  focus: Focus | null;
  discovery: { count: number; failures: number };
  confirmation: { count: number; reproduced: number };
  boundaryCount: number;
  /** Localized interval per pin, once every edge is found. */
  region: [number, number][] | null;
  inconsistent: string | null;
  narration: string;
}

export const codeVolts = (code: number) => (code * V_MAX) / CODE_MAX;
export const fmtV = (code: number) => `${codeVolts(code).toFixed(2)} V`;

/** Live trials (voltages + outcome) to the trace's integer form. */
export function fromTrials(trials: readonly Trial[], pins: readonly string[]): TraceTrial[] {
  return trials.map((t) => ({
    phase: t.phase,
    codes: pins.map((p) => toDuty(t.requested[p] ?? 0)),
    fail: t.outcome === "DUT_FAILURE" ? true : t.outcome === "PASS" ? false : null,
  }));
}

const sameCodes = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((v, i) => v === b[i]);
const isDiscovery = (p: Phase) => p === "discovery" || p === "exploration";

/** State of the search after trials[0..at]. `planner` only changes the narration. */
export function traceAt(pins: readonly string[], trials: readonly TraceTrial[], at: number, planner: "tpe" | "random" = "tpe", finished = false): TraceState {
  const last = Math.min(at, trials.length - 1);
  const lanes: Lane[] = pins.map((pin) => ({ pin, anchor: null, samples: [], low: null, high: null }));
  const s: TraceState = {
    stage: last < 0 ? "idle" : "discovery",
    at: last,
    total: trials.length,
    anchorAt: null,
    anchor: null,
    lanes,
    focus: null,
    discovery: { count: 0, failures: 0 },
    confirmation: { count: 0, reproduced: 0 },
    boundaryCount: 0,
    region: null,
    inconsistent: null,
    narration: "",
  };
  // Localization cursor.
  let lane = 0;
  let side: Side = "low";
  let edge: EdgeSearch | null = null;
  let localizing = true;
  let story = "Nothing has run yet. Start a campaign or pick a recorded run.";

  for (let i = 0; i <= last; i++) {
    const t = trials[i];
    if (s.anchor === null) {
      if (!isDiscovery(t.phase)) {
        s.inconsistent = `Trial ${i + 1} is a ${t.phase} step before any failure was found.`;
        break;
      }
      s.discovery.count++;
      t.codes.forEach((code, p) => lanes[p]?.samples.push({ code, fail: t.fail, at: i }));
      story = discoveryStory(s.discovery.count, t.fail, planner);
      if (t.fail) {
        s.discovery.failures++;
        s.anchor = [...t.codes];
        s.anchorAt = i;
        lanes.forEach((l, p) => (l.anchor = t.codes[p]));
      }
      continue;
    }
    if (t.phase === "confirmation") {
      s.stage = "confirmation";
      s.confirmation.count++;
      if (t.fail) s.confirmation.reproduced++;
      story = `Replay ${s.confirmation.count} of the anchor: the failure ${t.fail ? "repeated" : t.fail === false ? "did not repeat" : "gave no verdict"}.`;
      continue;
    }
    if (t.phase !== "boundary" || !localizing) {
      s.inconsistent = `Trial ${i + 1} (${t.phase}) does not fit the search after localization ${localizing ? "started" : "finished"}.`;
      break;
    }
    // A boundary probe: work out which probe the algorithm had to send next and check it.
    s.stage = "boundary";
    s.boundaryCount++;
    const anchor = s.anchor;
    const end = side === "low" ? 0 : CODE_MAX;
    if (!edge) {
      edge = { side, probes: [], fail: anchor[lane], pass: null, found: null };
      lanes[lane][side] = edge;
    }
    const expected = edge.pass === null ? end : Math.floor((edge.fail + edge.pass) / 2);
    const kind: Probe["kind"] = edge.pass === null ? "end" : "mid";
    if (!sameCodes(t.codes, anchor.with(lane, expected))) {
      s.inconsistent = `Trial ${i + 1} is not the probe the search should send next (${pins[lane]} at ${expected}).`;
      break;
    }
    edge.probes.push({ code: expected, fail: t.fail, at: i, kind });
    s.focus = { lane, side, kind };
    const where = `${pins[lane]} ${side === "low" ? "lower" : "upper"} edge`;
    if (t.fail === null) {
      story = `${where}: probe at ${fmtV(expected)} is waiting for a verdict.`;
      localizing = false;
      continue;
    }
    if (kind === "end") {
      if (t.fail) {
        edge.found = end;
        story = `${where}: with ${pins[lane]} at ${fmtV(end)} and every other pin held at the anchor, the output still fails. The fault reaches the end of the range, so the edge is ${fmtV(end)}.`;
      } else {
        edge.pass = end;
        story = `${where}: ${pins[lane]} at ${fmtV(end)} passes, so the edge lies between the anchor (${fmtV(edge.fail)}, fails) and ${fmtV(end)}. Bisecting.`;
        if (Math.abs(edge.fail - end) <= 1) edge.found = edge.fail;
      }
    } else {
      if (t.fail) edge.fail = expected;
      else edge.pass = expected;
      const gap = Math.abs(edge.fail - (edge.pass as number));
      story = `${where}: halfway probe at ${fmtV(expected)} ${t.fail ? "fails, so the edge is further out" : "passes, so the edge is further in"}. ` +
        (gap <= 1 ? "" : `Now between ${fmtV(Math.min(edge.fail, edge.pass!))} and ${fmtV(Math.max(edge.fail, edge.pass!))}, about ${Math.ceil(Math.log2(gap))} probes to go.`);
      if (gap <= 1) edge.found = edge.fail;
    }
    if (edge.found !== null) {
      if (kind === "mid") story += `Edge found at ${fmtV(edge.found)}.`;
      edge = null;
      if (side === "low") side = "high";
      else {
        side = "low";
        lane++;
        if (lane >= pins.length) localizing = false;
      }
    }
  }

  if (!s.inconsistent && s.anchor && lanes.every((l) => l.low?.found != null && l.high?.found != null)) {
    s.region = lanes.map((l) => [l.low!.found!, l.high!.found!]);
    s.stage = "done";
    s.focus = null;
    const narrow = lanes.filter((l) => l.low!.found! > 0 || l.high!.found! < CODE_MAX);
    story = narrow.length
      ? `Fault box found in ${s.discovery.count + s.confirmation.count + s.boundaryCount} trials. ${narrow.length} of ${pins.length} pins matter: ` +
        narrow.map((l) => `${l.pin} ${fmtV(l.low!.found!)}–${fmtV(l.high!.found!)}`).join(", ") + ". Every other pin can sit anywhere."
      : `Localization finished: no single pin moves the output out of the failure; it fails across every pin's full range.`;
  } else if (s.anchor === null && last >= 0 && finished && last === trials.length - 1) {
    s.stage = "done";
    story = `The budget ran out after ${s.discovery.count} proposals without a failure, so there was nothing to localize.`;
  } else if (finished && last === trials.length - 1 && s.stage !== "done") {
    s.stage = "stopped";
    story += " The campaign ended here.";
  }
  s.narration = s.inconsistent ?? story;
  return s;
}

function discoveryStory(n: number, fail: boolean | null, planner: "tpe" | "random"): string {
  const how =
    planner === "random"
      ? `Proposal ${n}: random search picks an independent level for each of the pins.`
      : n <= TPE_STARTUP
        ? `Proposal ${n}: TPE's start-up sample ${n} of ${TPE_STARTUP}, chosen at random to seed its model.`
        : `Proposal ${n}: a TPE sample. Every result so far is a pass, so TPE has no failure to steer toward yet and keeps covering the whole range.`;
  const verdict =
    fail === true
      ? " The output went dark: a failure. This point becomes the anchor, and discovery stops."
      : fail === false
        ? " The output stayed lit: pass."
        : " Waiting for the bench.";
  return how + verdict;
}

/**
 * The true failing interval of each pin with the others held at the anchor, from the fault rule itself
 * (noise left out). This is what localization should recover; null where the anchor itself passes without noise.
 */
export function truthSlices(profile: FaultProfile, pins: readonly string[], anchor: readonly number[]): ([number, number] | null)[] {
  const rule: FaultProfile = profile.mode === "intermittent" ? { ...profile, mode: "sparse_box", noise: null } : profile;
  const fails = (codes: number[]) => evaluateFault(rule, codes, pins, newNoiseState(rule));
  return pins.map((_, p) => {
    if (!fails([...anchor])) return null;
    let lo = anchor[p];
    let hi = anchor[p];
    while (lo > 0 && fails(anchor.with(p, lo - 1))) lo--;
    while (hi < CODE_MAX && fails(anchor.with(p, hi + 1))) hi++;
    return [lo, hi];
  });
}
