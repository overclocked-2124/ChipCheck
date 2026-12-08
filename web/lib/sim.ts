// Stand-in for the backend when none is configured. Values are random and no planner runs, but
// the campaign mirrors the backend's 18-pin setup: 17 inputs + 1 selectable testing/output pin
// (default D10; D0/D1 and A0/A1 excluded). Search stops at the first failure, replays it, then
// binary-searches both edges of each of the 17 input pins (34 edges).
import {
  DEFAULT_OUTPUT_PIN,
  V_MAX,
  channelsForOutput,
  type Campaign,
  type ChannelDef,
  type NanoPin,
  type Phase,
  type Region,
  type ServerEvent,
  type Trial,
  type Voltages,
} from "./contract.ts";
import type { Source } from "./source.ts";
import { exploreCount } from "./stats.ts";

// Option A fault window matching Nano18PinFaultController.ino & MockNanoDriver (0.30..3.00 V-eq).
export const SIM_FAIL_LOW = 23;
export const SIM_FAIL_HIGH = 232;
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

const toVolts = (channels: readonly ChannelDef[], codes: number[]) =>
  Object.fromEntries(channels.map((c, i) => [c.key, (codes[i] * V_MAX) / 255])) as Voltages;

const fails = (codes: number[]) => codes.every((v) => v >= SIM_FAIL_LOW && v <= SIM_FAIL_HIGH);

export function createSimSource(stepMs = 400): Source {
  let emit: (e: ServerEvent) => void = () => {};
  let campaign: Campaign | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: Trial | null = null;
  let next = 1;
  let random = rng(0);
  let steps: Generator<Step, void, boolean> | null = null;
  let step: Step | null = null;
  let region: number[][] | null = null;
  let currentOutputPin: NanoPin = DEFAULT_OUTPUT_PIN;
  let activeChannels: ChannelDef[] = channelsForOutput(DEFAULT_OUTPUT_PIN);

  const publish = (patch: Partial<Campaign>) => {
    campaign = { ...campaign!, ...patch };
    emit({ type: "campaign", campaign });
  };

  function* plan(budget: number, count: number): Generator<Step, void, boolean> {
    let anchor: number[] | null = null;
    const explore = exploreCount(budget);
    for (let i = 0; i < budget && !anchor; i++) {
      const codes: number[] = Array.from({ length: count }, () => Math.floor(random() * 256));
      if (yield { codes, phase: i < explore ? "exploration" : "discovery" }) anchor = codes;
    }
    if (!anchor) return;
    for (let i = 0; i < SIM_REPLAYS; i++) yield { codes: anchor, phase: "confirmation" };
    region = anchor.map((c) => [c, c]);
    for (let pin = 0; pin < count; pin++) {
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
      id: next++,
      phase,
      requested: toVolts(activeChannels, codes),
      applied: null,
      output_working: null,
      outcome: null,
      timestamp: new Date().toISOString(),
    };
    emit({ type: "trial", trial: pending });
    timer = setTimeout(finish, phase === "boundary" ? stepMs / 6 : stepMs);
  }

  function finish() {
    const { codes, phase } = step!;
    const fail = fails(codes);
    emit({
      type: "trial",
      trial: { ...pending!, applied: pending!.requested, output_working: !fail, outcome: fail ? "DUT_FAILURE" : "PASS" },
    });
    pending = null;
    step = steps!.next(fail).value || null;
    if (!step) {
      const regions: Region[] = region
        ? [
            Object.fromEntries(
              activeChannels.map((c, i) => [
                c.key,
                { low: (region![i][0] * V_MAX) / 255, high: (region![i][1] * V_MAX) / 255 },
              ]),
            ) as Region,
          ]
        : [];
      publish({ status: "completed", regions });
    } else timer = setTimeout(propose, phase === "boundary" ? stepMs / 16 : stepMs / 3);
  }

  function halt() {
    clearTimeout(timer);
    if (pending) emit({ type: "trial", trial: { ...pending, outcome: "INCONCLUSIVE" } });
    pending = null;
  }

  return {
    simulated: true,
    subscribe(listener) {
      emit = listener;
      emit({
        type: "snapshot",
        campaign: null,
        trials: [],
        devices: { backend: "unknown", pi: "unknown", nano: "unknown" },
        outputPin: currentOutputPin,
      });
      return () => {
        clearTimeout(timer);
        emit = () => {};
      };
    },
    async setOutputPin(pin) {
      currentOutputPin = pin;
      activeChannels = channelsForOutput(pin);
      emit({ type: "output_pin", outputPin: pin });
    },
    async start(request) {
      if (request.mode === "pi") {
        throw new Error("No backend is connected, so there is no Raspberry Pi to run on. Set NEXT_PUBLIC_API_URL.");
      }
      clearTimeout(timer);
      pending = null;
      region = null;
      next = 1;
      currentOutputPin = request.outputPin ?? currentOutputPin;
      activeChannels = channelsForOutput(currentOutputPin);
      random = rng(request.seed);
      campaign = {
        ...request,
        outputPin: currentOutputPin,
        inputPins: activeChannels.map((c) => c.key),
        id: `sim-${Date.now()}`,
        status: "running",
        replays: SIM_REPLAYS,
        regions: [],
      };
      emit({ type: "campaign", campaign });
      steps = plan(request.budget, activeChannels.length);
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
