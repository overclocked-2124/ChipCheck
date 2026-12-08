import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ALL_PINS,
  CHANNELS,
  DEFAULT_OUTPUT_PIN,
  channelsForOutput,
  counts,
  initialState,
  reduce,
  toDuty,
  type NanoPin,
  type ServerEvent,
  type State,
} from "../lib/contract.ts";
import { SIM_FAIL_HIGH, SIM_FAIL_LOW, SIM_REPLAYS, createSimSource } from "../lib/sim.ts";
import { toCampaign, toTrial } from "../lib/source.ts";
import { EDGES, stats, wilson } from "../lib/stats.ts";

const sampleVoltages = Object.fromEntries(CHANNELS.map((c, idx) => [c.key, Number((0.4 + idx * 0.1).toFixed(2))]));
const trial = (
  id: number,
  outcome: "PASS" | "DUT_FAILURE" | "INCONCLUSIVE",
  phase: "exploration" | "discovery" | "confirmation" = "exploration",
) => ({ id, phase, requested: sampleVoltages, applied: null, output_working: null, outcome, timestamp: "" });

async function run(budget: number, seed: number, stepMs = 0, outputPin: NanoPin = DEFAULT_OUTPUT_PIN) {
  let state: State = initialState;
  const source = createSimSource(stepMs);
  const done = new Promise<void>((resolve) => {
    source.subscribe((event: ServerEvent) => {
      state = reduce(state, event);
      if (state.campaign?.status === "completed") resolve();
    });
  });
  await source.start({ planner: "random", budget, seed, mode: "simulator", outputPin });
  await done;
  return state;
}

test("18-pin Nano pool excludes UART and A0/A1 and yields 17 inputs per output pin", () => {
  assert.equal(ALL_PINS.length, 18);
  assert.ok(!(ALL_PINS as readonly string[]).includes("A0"));
  assert.ok(!(ALL_PINS as readonly string[]).includes("A1"));
  assert.equal(EDGES, 34);
  const inputsForD13 = channelsForOutput("D13");
  const keysForD13: readonly string[] = inputsForD13.map((c) => c.key);
  assert.equal(inputsForD13.length, 17);
  assert.ok(!keysForD13.includes("D13") && !keysForD13.includes("A0") && !keysForD13.includes("A1"));
});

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
  source.subscribe((event) => {
    state = reduce(state, event);
  });
  await source.start({ planner: "tpe", budget: 5, seed: 1, mode: "simulator", outputPin: DEFAULT_OUTPUT_PIN });
  await source.command("stop");
  assert.equal(state.campaign?.status, "stopped");
  assert.deepEqual(
    state.trials.map((t) => t.outcome),
    ["INCONCLUSIVE"],
  );
});

test("switching outputPin updates state and excludes that pin from active inputs", async () => {
  let state: State = initialState;
  const source = createSimSource(0);
  source.subscribe((event) => {
    state = reduce(state, event);
  });
  await source.setOutputPin("A5");
  assert.equal(state.outputPin, "A5");
  assert.equal(channelsForOutput(state.outputPin).length, 17);
});

test("the simulator refuses Pi mode without a backend", async () => {
  await assert.rejects(
    createSimSource(0).start({ planner: "tpe", budget: 5, seed: 1, mode: "pi", outputPin: DEFAULT_OUTPUT_PIN }),
  );
});

test("statistics use random tests for the failure share and bound it", () => {
  const a = stats([
    trial(1, "PASS"),
    trial(2, "INCONCLUSIVE"),
    trial(3, "DUT_FAILURE"),
    trial(4, "DUT_FAILURE", "confirmation"),
    trial(5, "DUT_FAILURE", "discovery"),
  ]);
  assert.equal(a.firstFailure, 3);
  assert.equal(a.rate, 0.5);
  assert.equal(a.hitRate, 1);
  assert.deepEqual(a.replays, { failed: 1, total: 1 });
  assert.equal(a.discarded, 1);
  const [low, high] = wilson(0, 3);
  assert.equal(low, 0);
  assert.ok(high > 0.5 && high < 0.6);
});

test("a single-region campaign stops at the first failure, replays it and brackets all 34 edges", async () => {
  const state = await run(20, 6, 0, "A3");
  const activeChannels = channelsForOutput("A3");
  const s = stats(state.trials, [], activeChannels);
  const search = state.trials.filter((t) => t.phase === "exploration" || t.phase === "discovery");
  assert.equal(search.length, 3);
  assert.equal(search.at(-1)?.outcome, "DUT_FAILURE");
  assert.equal(search.filter((t) => t.outcome === "DUT_FAILURE").length, 1);
  assert.deepEqual(s.replays, { failed: SIM_REPLAYS, total: SIM_REPLAYS });
  assert.equal(s.edgesTotal, 34);
  const expectedBox = Array.from({ length: 17 }, () => [SIM_FAIL_LOW, SIM_FAIL_HIGH]);
  assert.deepEqual(
    s.windows.map((w) => [toDuty(w.low), toDuty(w.high)]),
    expectedBox,
  );
  assert.ok(s.windows.every((w) => w.lowMeasured && w.highMeasured));
  // The simulator reports its region the way the backend does, and it agrees with the probes.
  const final = stats(state.trials, state.campaign!.regions, activeChannels);
  assert.equal(final.final, true);
  assert.ok(!final.windows.some((w) => w.key === "A3" || w.key === "A0" || w.key === "A1"));
  assert.deepEqual(
    final.windows.map((w) => [toDuty(w.low), toDuty(w.high)]),
    expectedBox,
  );
});

test("backend replies map onto 17-input campaigns and trials", () => {
  const inputsForD13 = channelsForOutput("D13").map((c) => c.key);
  const localized = Object.fromEntries(inputsForD13.map((pin) => [pin, { low: 0.7, high: 2.4 }]));
  localized.A7 = { low: 0.5, high: 2.5 };
  const c = toCampaign({
    campaign_id: "c1",
    planner: "tpe",
    mode: "pi",
    budget: 100,
    seed: 42,
    status: "running",
    created_at: "",
    confirmation_replays: 3,
    output_pin: "D13",
    input_pins: inputsForD13,
    localized_regions: [localized],
  });
  assert.equal(c.outputPin, "D13");
  assert.equal(c.inputPins.length, 17);
  assert.ok(!c.inputPins.includes("D13"));
  assert.equal(c.regions[0].D2.high, 2.4);
  assert.equal(c.regions[0].A7.low, 0.5);

  const apiInputs = Object.fromEntries(inputsForD13.map((pin) => [pin, 1.0]));
  apiInputs.A7 = 0.5;
  const t = toTrial(
    {
      experiment_id: 7,
      phase: "boundary",
      outcome: "DUT_FAILURE",
      inputs: apiInputs,
      metrics: { output_working: 0 },
      completed_at: "x",
    },
    0,
    c.inputPins,
  );
  assert.equal(t.output_working, false);
  assert.equal(t.requested.A7, 0.5);
});
