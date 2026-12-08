// Stand-in for the backend while it does not exist. Values are random and no planner runs.
import { CHANNELS, V_MAX, type Campaign, type ServerEvent, type Trial, type Voltages, type Phase } from "./contract.ts";
import type { Source } from "./source.ts";
import { exploreCount } from "./stats.ts";

// Development fixture only: scenario 2 of hardware/ArduinoNanoFaultDemo, in PWM duty codes.
const SIM_FIXTURE_FAIL_BOX = [[62, 193], [78, 216], [39, 193]];

interface Step { codes: number[]; phase: Phase }

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createSimSource(stepMs = 600): Source {
  let emit: (e: ServerEvent) => void = () => {};
  let campaign: Campaign | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: Trial | null = null;
  let next = 1;
  let random = rng(0);
  let steps: Generator<Step, void, boolean> | null = null;
  let step: Step | null = null;

  const publish = (status: Campaign["status"]) => {
    campaign = { ...campaign!, status };
    emit({ type: "campaign", campaign });
  };

  // The default path of chipcheck/campaign (no --single-region): random exploration, then
  // search for the whole budget, so no replays fit. Then walk each pin of the first failure
  // one code at a time to find where it stops failing; those probes are outside the budget.
  function* plan(budget: number): Generator<Step, void, boolean> {
    let anchor: number[] | null = null;
    const explore = exploreCount(budget);
    for (let i = 0; i < budget; i++) {
      const codes: number[] = CHANNELS.map(() => Math.floor(random() * 256));
      const failed = yield { codes, phase: i < explore ? "exploration" : "discovery" };
      if (failed) anchor ??= codes;
    }
    if (!anchor) return;
    for (let pin = 0; pin < CHANNELS.length; pin++) {
      for (const direction of [-1, 1]) {
        for (let code = anchor[pin] + direction; code >= 0 && code <= 255; code += direction) {
          if (!(yield { codes: anchor.with(pin, code), phase: "boundary" })) break;
        }
      }
    }
  }

  function propose() {
    const { codes, phase } = step!;
    const requested = Object.fromEntries(CHANNELS.map((c, i) => [c.key, (codes[i] * V_MAX) / 255])) as Voltages;
    pending = {
      id: next++, phase, requested, applied: null,
      buzzer_working: null, outcome: null, timestamp: new Date().toISOString(),
    };
    emit({ type: "trial", trial: pending });
    // Edge probes come in hundreds, so the stand-in runs them faster.
    timer = setTimeout(finish, phase === "boundary" ? stepMs / 12 : stepMs);
  }

  function finish() {
    const { codes, phase } = step!;
    const fail = codes.every((v, i) => v >= SIM_FIXTURE_FAIL_BOX[i][0] && v <= SIM_FIXTURE_FAIL_BOX[i][1]);
    emit({
      type: "trial",
      trial: { ...pending!, applied: pending!.requested, buzzer_working: !fail, outcome: fail ? "DUT_FAILURE" : "PASS" },
    });
    pending = null;
    step = steps!.next(fail).value || null;
    if (!step) publish("completed");
    else timer = setTimeout(propose, phase === "boundary" ? 0 : stepMs / 3);
  }

  // Drop the test in flight; it counts as inconclusive, never as pass or fail.
  function halt() {
    clearTimeout(timer);
    if (pending) emit({ type: "trial", trial: { ...pending, outcome: "INCONCLUSIVE" } });
    pending = null;
  }

  return {
    simulated: true,
    subscribe(listener) {
      emit = listener;
      emit({ type: "snapshot", campaign: null, trials: [], devices: { backend: "unknown", pi: "unknown", nano: "unknown" } });
      return () => { clearTimeout(timer); emit = () => {}; };
    },
    async start(request) {
      clearTimeout(timer);
      pending = null;
      next = 1;
      random = rng(request.seed);
      campaign = { ...request, id: `sim-${Date.now()}`, status: "running" };
      emit({ type: "campaign", campaign });
      steps = plan(request.budget);
      step = steps.next().value || null;
      propose();
    },
    async command(action) {
      if (!campaign) return;
      if (action === "resume" && campaign.status === "paused") { publish("running"); propose(); }
      if (action === "pause" && campaign.status === "running") { halt(); publish("paused"); }
      if (action === "stop") { halt(); publish("stopped"); }
    },
  };
}
