// The website's view of the laptop FastAPI backend (backend/app.py) and contracts/nano_5led.yaml.
// Four PWM inputs on the Nano drive LEDs; a fifth LED on D10 is the output under test.
// The website polls the backend; lib/source.ts turns the replies into the events below.

export const V_MAX = 3.3;

// LED colours are this drawing's choice; the backend only knows led1..led4.
export const CHANNELS = [
  { key: "led1", name: "Blue", label: "LED 1", pin: "D3", color: "var(--color-chart-6)", tone: "text-chart-6" },
  { key: "led2", name: "Green", label: "LED 2", pin: "D5", color: "var(--color-chart-7)", tone: "text-chart-7" },
  { key: "led3", name: "Yellow", label: "LED 3", pin: "D6", color: "var(--color-chart-8)", tone: "text-chart-8" },
  { key: "led4", name: "Purple", label: "LED 4", pin: "D9", color: "var(--color-chart-5)", tone: "text-chart-5" },
] as const;
export const OUTPUT = { key: "output_working", name: "Output", label: "Output LED", pin: "D10" } as const;

export type ChannelKey = (typeof CHANNELS)[number]["key"];
export type Voltages = Record<ChannelKey, number>;
export type Planner = "tpe" | "random";
export type Mode = "simulator" | "pi";
export type Phase = "exploration" | "discovery" | "confirmation" | "boundary";
export type Outcome = "PASS" | "DUT_FAILURE" | "INVALID_EXPERIMENT" | "INCONCLUSIVE" | "SAFETY_ABORT";
export type CampaignStatus = "idle" | "running" | "stopping" | "completed" | "stopped" | "failed";
export type Link = "connected" | "disconnected" | "unknown";

export interface Trial {
  id: number; // backend experiment_id; it skips numbers for rejected proposals
  phase: Phase;
  requested: Voltages;
  applied: Voltages | null; // null until the bench reports back
  output_working: boolean | null; // the D10 LED lit (pass) or dark (fail)
  outcome: Outcome | null; // null while running
  timestamp: string;
}

export interface Range { low: number; high: number }
export type Region = Record<ChannelKey, Range>;

export interface StartRequest { planner: Planner; budget: number; seed: number; mode: Mode }
export interface Campaign extends StartRequest {
  id: string;
  status: CampaignStatus;
  replays: number; // confirmation_replays
  randomTests?: number; // leading search tests that were random draws, not steered
  regions: Region[]; // backend localized_regions, filled in as edges are measured
  error?: string;
}
export interface Devices { backend: Link; pi: Link; nano: Link }
export type Pins = Partial<Record<ChannelKey | "output_working", string>>;

export type ServerEvent =
  | { type: "snapshot"; campaign: Campaign | null; trials: Trial[]; devices: Devices }
  | { type: "campaign"; campaign: Campaign }
  | { type: "trial"; trial: Trial } // sent when a test starts (Pi only), then again with the result
  | { type: "devices"; devices: Devices; pins?: Pins }
  | { type: "link"; backend: Link }; // raised by the website itself

export interface State { loaded: boolean; campaign: Campaign | null; trials: Trial[]; devices: Devices; pins: Pins }

export const initialState: State = {
  loaded: false,
  campaign: null,
  trials: [],
  devices: { backend: "unknown", pi: "unknown", nano: "unknown" },
  pins: {},
};

export const ACTIVE: CampaignStatus[] = ["running", "stopping"];

export function reduce(state: State, event: ServerEvent): State {
  switch (event.type) {
    case "snapshot":
      return { ...state, loaded: true, campaign: event.campaign, trials: event.trials, devices: event.devices };
    case "campaign": {
      const isNew = event.campaign.id !== state.campaign?.id;
      return { ...state, loaded: true, campaign: event.campaign, trials: isNew ? [] : state.trials };
    }
    case "trial": {
      const i = state.trials.findIndex((t) => t.id === event.trial.id);
      if (i >= 0) return { ...state, trials: state.trials.with(i, event.trial) };
      // Keep id order even if a result arrives after a later in-flight test.
      const trials = [...state.trials, event.trial];
      if (trials.length > 1 && trials.at(-2)!.id > event.trial.id) trials.sort((a, b) => a.id - b.id);
      return { ...state, trials };
    }
    case "devices":
      return { ...state, loaded: true, devices: { ...event.devices, backend: "connected" }, pins: event.pins ?? state.pins };
    case "link":
      return {
        ...state,
        devices: event.backend === "connected"
          ? { ...state.devices, backend: "connected" }
          : { backend: event.backend, pi: "unknown", nano: "unknown" },
      };
  }
}

export const toDuty = (volts: number) => Math.round((volts / V_MAX) * 255);
// The contract scales levels to 3.3 V, but a classic Nano drives its pins at 5 V.
export const NANO_PIN_VOLTS = 5;
export const pinVolts = (duty: number) => (duty / 255) * NANO_PIN_VOLTS;

export function counts(trials: Trial[]) {
  let passed = 0, failed = 0, discarded = 0;
  for (const t of trials) {
    if (t.outcome === "PASS") passed++;
    else if (t.outcome === "DUT_FAILURE") failed++;
    else if (t.outcome !== null) discarded++;
  }
  return { passed, failed, discarded, done: passed + failed + discarded };
}
