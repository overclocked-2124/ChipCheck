import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import type { FaultProfile, Trial } from "../lib/contract.ts";
import { CODE_MAX, fromTrials, traceAt, truthSlices, type TraceTrial } from "../lib/algorithm-trace.ts";

interface Run {
  id: string;
  planner: "tpe" | "random";
  pins: string[];
  profile: FaultProfile;
  first_failure_trial: number | null;
  trials: TraceTrial[];
  regions: Record<string, [number, number]>[];
}
// Real backend runs (tests/fixtures/make_algorithm_runs.py).
const runs: Run[] = JSON.parse(readFileSync(new URL("../lib/algorithm-runs.json", import.meta.url), "utf8")).runs;

test("every recorded run replays without a mismatch and recovers the backend's region", () => {
  assert.ok(runs.length >= 4);
  for (const run of runs) {
    const end = traceAt(run.pins, run.trials, run.trials.length - 1, run.planner, true);
    assert.equal(end.inconsistent, null, run.id);
    assert.equal(end.stage, "done", run.id);
    assert.equal(end.anchorAt, run.first_failure_trial, run.id);
    assert.deepEqual(end.region, run.pins.map((p) => run.regions[0][p]), run.id);
  }
});

test("for noise-free rules the localized region is the true slice through the anchor", () => {
  for (const run of runs.filter((r) => r.profile.mode !== "intermittent")) {
    const end = traceAt(run.pins, run.trials, run.trials.length - 1, run.planner, true);
    assert.deepEqual(truthSlices(run.profile, run.pins, end.anchor!), end.region, run.id);
  }
});

test("the bracket only ever narrows and the edge is one code from a passing probe", () => {
  const run = runs.find((r) => r.id === "s1-tpe")!;
  let width = Infinity;
  let lastLane = -1;
  for (let at = run.first_failure_trial! + 1; at < run.trials.length; at++) {
    const s = traceAt(run.pins, run.trials, at, run.planner);
    if (!s.focus) continue;
    const e = s.lanes[s.focus.lane][s.focus.side]!;
    if (s.focus.lane !== lastLane || e.probes.length === 1) width = Infinity;
    lastLane = s.focus.lane;
    if (e.pass !== null) {
      const w = Math.abs(e.pass - e.fail);
      assert.ok(w <= width, `bracket grew at trial ${at}`);
      width = w;
    }
    if (e.found !== null && e.found !== 0 && e.found !== CODE_MAX) assert.equal(Math.abs(e.found - e.pass!), 1);
  }
});

test("a tampered probe is reported, not explained away", () => {
  const run = runs.find((r) => r.id === "s1-tpe")!;
  const trials = run.trials.map((t) => ({ ...t, codes: [...t.codes] }));
  trials[run.first_failure_trial! + 3].codes[0] ^= 1;
  const s = traceAt(run.pins, trials, trials.length - 1, run.planner, true);
  assert.match(s.inconsistent ?? "", /not the probe/);
});

test("live trials convert to codes and an unanswered probe waits", () => {
  const pins = ["D2", "D3"];
  const trial = (requested: Record<string, number>, outcome: Trial["outcome"], phase: Trial["phase"] = "discovery"): Trial => ({
    id: 1, phase, requested, applied: null, output_working: null, outcome, timestamp: "",
  });
  const t = fromTrials([trial({ D2: 1.65, D3: 0 }, "DUT_FAILURE"), trial({ D2: 0, D3: 0 }, null, "boundary")], pins);
  assert.deepEqual(t[0], { phase: "discovery", codes: [128, 0], fail: true });
  const s = traceAt(pins, t, 1);
  assert.equal(s.stage, "boundary");
  assert.match(s.narration, /waiting/);
});

test("before any trial the trace is idle", () => {
  assert.equal(traceAt(["D2"], [], -1).stage, "idle");
});
