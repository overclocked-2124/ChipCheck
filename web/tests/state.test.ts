import assert from "node:assert/strict";
import { test } from "node:test";
import { counts, initialState, reduce, toDuty, type ServerEvent } from "../lib/contract.ts";
import { createSimSource } from "../lib/sim.ts";
import { stats, wilson } from "../lib/stats.ts";

test("voltages convert to duty codes", () => {
  assert.equal(toDuty(0), 0);
  assert.equal(toDuty(3.3), 255);
});

test("a simulated campaign runs to its budget", async () => {
  let state = initialState;
  const source = createSimSource(1);
  const done = new Promise<void>((resolve) => {
    source.subscribe((event: ServerEvent) => {
      state = reduce(state, event);
      if (state.campaign?.status === "completed") resolve();
    });
  });
  await source.start({ planner: "random", budget: 5, seed: 1 });
  await done;
  // Edge probes may follow a failure; they sit outside the budget.
  const budgeted = state.trials.filter((t) => t.phase !== "boundary");
  assert.equal(budgeted.length, 5);
  assert.equal(counts(budgeted).done, 5);
});

test("stopping marks the test in flight inconclusive", async () => {
  let state = initialState;
  const source = createSimSource(1000);
  source.subscribe((event) => { state = reduce(state, event); });
  await source.start({ planner: "tpe", budget: 5, seed: 1 });
  await source.command("stop");
  assert.equal(state.campaign?.status, "stopped");
  assert.deepEqual(state.trials.map((t) => t.outcome), ["INCONCLUSIVE"]);
});

test("statistics count search tests only and bound the failure rate", () => {
  const v = { led1_voltage: 1, led2_voltage: 2, led3_voltage: 3 };
  const trial = (id: number, outcome: "PASS" | "DUT_FAILURE" | "INCONCLUSIVE", phase: "exploration" | "discovery" | "confirmation" = "exploration") =>
    ({ id, phase, requested: v, applied: null, buzzer_working: null, outcome, timestamp: "" });
  const a = stats([trial(1, "PASS"), trial(2, "INCONCLUSIVE"), trial(3, "DUT_FAILURE"), trial(4, "DUT_FAILURE", "confirmation"), trial(5, "DUT_FAILURE", "discovery")]);
  assert.equal(a.firstFailure, 3);
  assert.equal(a.rate, 0.5); // exploration only
  assert.equal(a.hitRate, 1);
  assert.equal(a.exploreEnd, 3);
  assert.deepEqual(a.replays, { failed: 1, total: 1 });
  assert.equal(a.discarded, 1);
  assert.equal(a.covered, 1);
  const [low, high] = wilson(0, 3);
  assert.equal(low, 0);
  assert.ok(high > 0.5 && high < 0.6);
});

test("a finished campaign brackets the failing window of every pin", async () => {
  let state = initialState;
  const source = createSimSource(0);
  const done = new Promise<void>((resolve) => {
    source.subscribe((event: ServerEvent) => {
      state = reduce(state, event);
      if (state.campaign?.status === "completed") resolve();
    });
  });
  await source.start({ planner: "random", budget: 100, seed: 42 });
  await done;
  const s = stats(state.trials);
  assert.equal(s.search, 100);
  assert.equal(s.random, 25);
  assert.equal(s.replays.total, 0);
  const found = s.windows;
  assert.deepEqual(found.map((w) => [toDuty(w.low), toDuty(w.high)]), [[62, 193], [78, 216], [39, 193]]);
  assert.ok(found.every((w) => w.lowMeasured && w.highMeasured));
});
