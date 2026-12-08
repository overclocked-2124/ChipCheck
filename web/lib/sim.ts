// Stand-in for the backend when none is configured. Values are random and no planner runs, but
// the campaign follows the backend's default path (single_region): search until the first
// failure, replay it, then binary-search both edges of every pin.
import { CHANNELS, V_MAX, type Campaign, type Phase, type Region, type ServerEvent, type Trial, type Voltages } from "./contract.ts";
import type { Source } from "./source.ts";
import { exploreCount } from "./stats.ts";

// Development fixture only: the default fault box of raspberry_code/nano_driver.py, in PWM codes.
export const SIM_FIXTURE_FAIL_BOX = [[62, 193], [78, 216], [39, 193], [54, 185]];
export const SIM_REPLAYS = 3;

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

const toVolts = (codes: number[]) => Object.fromEntries(CHANNELS.map((c, i) => [c.key, (codes[i] * V_MAX) / 255])) as Voltages;
const fails = (codes: number[]) => codes.every((v, i) => v >= SIM_FIXTURE_FAIL_BOX[i][0] && v <= SIM_FIXTURE_FAIL_BOX[i][1]);

export function createSimSource(stepMs = 600): Source {
  let emit: (e: ServerEvent) => void = () => {};
  let campaign: Campaign | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: Trial | null = null;
  let next = 1;
  let random = rng(0);
  let steps: Generator<Step, void, boolean> | null = null;
  let step: Step | null = null;
  let region: number[][] | null = null;

  const publish = (patch: Partial<Campaign>) => {
    campaign = { ...campaign!, ...patch };
    emit({ type: "campaign", campaign });
  };

  function* plan(budget: number): Generator<Step, void, boolean> {
    let anchor: number[] | null = null;
    const explore = exploreCount(budget);
    for (let i = 0; i < budget && !anchor; i++) {
      const codes: number[] = CHANNELS.map(() => Math.floor(random() * 256));
      if (yield { codes, phase: i < explore ? "exploration" : "discovery" }) anchor = codes;
    }
    if (!anchor) return;
    for (let i = 0; i < SIM_REPLAYS; i++) yield { codes: anchor, phase: "confirmation" };
    region = anchor.map((c) => [c, c]);
    for (let pin = 0; pin < CHANNELS.length; pin++) {
      for (const end of [0, 1]) {
        let fail = anchor[pin], pass = end * 255;
        if (yield { codes: anchor.with(pin, pass), phase: "boundary" }) fail = pass;
        else while (Math.abs(fail - pass) > 1) {
          const mid = Math.floor((fail + pass) / 2);
          if (yield { codes: anchor.with(pin, mid), phase: "boundary" }) fail = mid;
          else pass = mid;
        }
        region[pin][end] = fail;
      }
    }
  }

  function propose() {
    const { codes, phase } = step!;
    pending = {
      id: next++, phase, requested: toVolts(codes), applied: null,
      output_working: null, outcome: null, timestamp: new Date().toISOString(),
    };
    emit({ type: "trial", trial: pending });
    // Dozens of edge probes follow, so the stand-in runs them faster.
    timer = setTimeout(finish, phase === "boundary" ? stepMs / 3 : stepMs);
  }

  function finish() {
    const { codes, phase } = step!;
    const fail = fails(codes);
    emit({ type: "trial", trial: { ...pending!, applied: pending!.requested, output_working: !fail, outcome: fail ? "DUT_FAILURE" : "PASS" } });
    pending = null;
    step = steps!.next(fail).value || null;
    if (!step) {
      const regions: Region[] = region ? [Object.fromEntries(CHANNELS.map((c, i) => [c.key, { low: (region![i][0] * V_MAX) / 255, high: (region![i][1] * V_MAX) / 255 }])) as Region] : [];
      publish({ status: "completed", regions });
    } else timer = setTimeout(propose, phase === "boundary" ? stepMs / 12 : stepMs / 3);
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
      if (request.mode === "pi") throw new Error("No backend is connected, so there is no Raspberry Pi to run on. Set NEXT_PUBLIC_API_URL.");
      clearTimeout(timer);
      pending = null;
      region = null;
      next = 1;
      random = rng(request.seed);
      campaign = { ...request, id: `sim-${Date.now()}`, status: "running", replays: SIM_REPLAYS, regions: [] };
      emit({ type: "campaign", campaign });
      steps = plan(request.budget);
      step = steps.next(false).value || null;
      propose();
    },
    async command(action) {
      if (!campaign || action !== "stop") return;
      halt();
      publish({ status: "stopped" });
    },
  };
}
