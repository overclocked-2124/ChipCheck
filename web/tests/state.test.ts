import assert from "node:assert/strict";
import { test } from "node:test";
import { counts, initialState, reduce, toDuty, type ServerEvent, type State } from "../lib/contract.ts";
import { SIM_FIXTURE_FAIL_BOX, SIM_REPLAYS, createSimSource } from "../lib/sim.ts";
import { toCampaign, toTrial } from "../lib/source.ts";
import { EDGES, stats, wilson } from "../lib/stats.ts";

const v = { led1: 1, led2: 2, led3: 3, led4: 0.5 };
const trial = (id: number, outcome: "PASS" | "DUT_FAILURE" | "INCONCLUSIVE", phase: "exploration" | "discovery" | "confirmation" = "exploration") =>
  ({ id, phase, requested: v, applied: null, output_working: null, outcome, timestamp: "" });

async function run(budget: number, seed: number, stepMs = 0) {
  let state: State = initialState;
  const source = createSimSource(stepMs);
  const done = new Promise<void>((resolve) => {
    source.subscribe((event: ServerEvent) => {
      state = reduce(state, event);
      if (state.campaign?.status === "completed") resolve();
    });
  });
  await source.start({ planner: "random", budget, seed, mode: "simulator" });
  await done;
  return state;
}

test("voltages convert to duty codes", () => {
  assert.equal(toDuty(0), 0);
  assert.equal(toDuty(3.3), 255);
});

test("a campaign with no failure runs to its budget", async () => {
  const state = await run(3, 1);
  assert.equal(counts(state.trials.filter((t) => t.phase !== "boundary")).done, 3);
});

test("stopping marks the test in flight inconclusive", async () => {
  let state: State = initialState;
  const source = createSimSource(1000);
  source.subscribe((event) => { state = reduce(state, event); });
  await source.start({ planner: "tpe", budget: 5, seed: 1, mode: "simulator" });
  await source.command("stop");
  assert.equal(state.campaign?.status, "stopped");
  assert.deepEqual(state.trials.map((t) => t.outcome), ["INCONCLUSIVE"]);
});

test("the simulator refuses Pi mode without a backend", async () => {
  await assert.rejects(createSimSource(0).start({ planner: "tpe", budget: 5, seed: 1, mode: "pi" }));
});

test("statistics use random tests for the failure share and bound it", () => {
  const a = stats([trial(1, "PASS"), trial(2, "INCONCLUSIVE"), trial(3, "DUT_FAILURE"), trial(4, "DUT_FAILURE", "confirmation"), trial(5, "DUT_FAILURE", "discovery")]);
  assert.equal(a.firstFailure, 3);
  assert.equal(a.rate, 0.5);
  assert.equal(a.hitRate, 1);
  assert.deepEqual(a.replays, { failed: 1, total: 1 });
  assert.equal(a.discarded, 1);
  const [low, high] = wilson(0, 3);
  assert.equal(low, 0);
  assert.ok(high > 0.5 && high < 0.6);
});

test("a single-region campaign stops at the first failure, replays it and brackets all 8 edges", async () => {
  const state = await run(60, 42);
  const s = stats(state.trials);
  const search = state.trials.filter((t) => t.phase === "exploration" || t.phase === "discovery");
  assert.equal(search.at(-1)?.outcome, "DUT_FAILURE");
  assert.equal(search.filter((t) => t.outcome === "DUT_FAILURE").length, 1);
  assert.deepEqual(s.replays, { failed: SIM_REPLAYS, total: SIM_REPLAYS });
  assert.equal(EDGES, 8);
  assert.deepEqual(s.windows.map((w) => [toDuty(w.low), toDuty(w.high)]), SIM_FIXTURE_FAIL_BOX);
  assert.ok(s.windows.every((w) => w.lowMeasured && w.highMeasured));
  // The simulator reports its region the way the backend does, and it agrees with the probes.
  const final = stats(state.trials, state.campaign!.regions);
  assert.equal(final.final, true);
  assert.deepEqual(final.windows.map((w) => [toDuty(w.low), toDuty(w.high)]), SIM_FIXTURE_FAIL_BOX);
});

test("backend replies map onto campaigns and trials", () => {
  const c = toCampaign({
    campaign_id: "c1", planner: "tpe", mode: "pi", budget: 60, seed: 42, status: "running", created_at: "", confirmation_replays: 3,
    localized_regions: [{ led1: { low: 1, high: 2 }, led2: { low: 1, high: 2 }, led3: { low: 0.5, high: 2.5 }, led4: { low: 0.7, high: 2.4 } }],
  });
  assert.equal(c.regions[0].led4.high, 2.4);
  const t = toTrial({ experiment_id: 7, phase: "boundary", outcome: "DUT_FAILURE", inputs: v, metrics: { output_working: 0 }, completed_at: "x" });
  assert.equal(t.output_working, false);
  assert.equal(t.requested.led4, 0.5);
});
