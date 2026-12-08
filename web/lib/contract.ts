// The website's view of the laptop FastAPI backend (backend/app.py) and contracts/nano_18pin.yaml.
// Canonical 18-pin Arduino Nano pool: D2..D13 and A2..A7 (D0/D1 UART and A0/A1 are excluded).
// One pin is selected in the UI as the testing/output pin (default D10); the remaining 17 act as inputs.

export const V_MAX = 3.3;

export const ALL_PINS = [
  "D2", "D3", "D4", "D5", "D6", "D7", "D8", "D9", "D10", "D11", "D12", "D13",
  "A2", "A3", "A4", "A5", "A6", "A7",
] as const;

export type NanoPin = (typeof ALL_PINS)[number];
export const DEFAULT_OUTPUT_PIN: NanoPin = "D10";

export function isNanoPin(value: unknown): value is NanoPin {
  return typeof value === "string" && (ALL_PINS as readonly string[]).includes(value);
}

export interface ChannelDef {
  key: NanoPin;
  name: NanoPin;
  label: string;
  pin: NanoPin;
  color: string;
  tone: string;
}

const CHART_COUNT = 9;

export function channelsForOutput(outputPin: NanoPin = DEFAULT_OUTPUT_PIN): ChannelDef[] {
  return ALL_PINS.filter((pin) => pin !== outputPin).map((pin, idx) => {
    const slot = (idx % CHART_COUNT) + 1;
    return {
      key: pin,
      name: pin,
      label: pin,
      pin,
      color: `var(--color-chart-${slot})`,
      tone: `text-chart-${slot}`,
    };
  });
}

export function outputForPin(outputPin: NanoPin = DEFAULT_OUTPUT_PIN) {
  return {
    key: "output_working",
    name: "Output",
    label: "Testing pin",
    pin: outputPin,
  } as const;
}

export const CHANNELS = channelsForOutput(DEFAULT_OUTPUT_PIN);
export const OUTPUT = outputForPin(DEFAULT_OUTPUT_PIN);

export type ChannelKey = string;
export type Voltages = Record<string, number>;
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
  output_working: boolean | null; // testing/output pin lit (pass) or dark (fail)
  outcome: Outcome | null; // null while running
  timestamp: string;
}

export interface Range { low: number; high: number }
export type Region = Record<string, Range>;

export interface StartRequest {
  planner: Planner;
  budget: number;
  seed: number;
  mode: Mode;
  outputPin: NanoPin;
}
export interface Campaign extends StartRequest {
  id: string;
  status: CampaignStatus;
  replays: number; // confirmation_replays
  inputPins: NanoPin[];
  randomTests?: number; // leading search tests that were random draws, not steered
  regions: Region[]; // backend localized_regions, filled in as edges are measured
  error?: string;
}
export interface Devices { backend: Link; pi: Link; nano: Link }
export type Pins = Record<string, string>;

export type ServerEvent =
  | { type: "snapshot"; campaign: Campaign | null; trials: Trial[]; devices: Devices; outputPin?: NanoPin }
  | { type: "campaign"; campaign: Campaign }
  | { type: "trial"; trial: Trial } // sent when a test starts (Pi only), then again with the result
  | { type: "devices"; devices: Devices; pins?: Pins; outputPin?: NanoPin }
  | { type: "output_pin"; outputPin: NanoPin }
  | { type: "link"; backend: Link }; // raised by the website itself

export interface State {
  loaded: boolean;
  campaign: Campaign | null;
  trials: Trial[];
  devices: Devices;
  pins: Pins;
  outputPin: NanoPin;
}

export const initialState: State = {
  loaded: false,
  campaign: null,
  trials: [],
  devices: { backend: "unknown", pi: "unknown", nano: "unknown" },
  pins: {},
  outputPin: DEFAULT_OUTPUT_PIN,
};

export const ACTIVE: CampaignStatus[] = ["running", "stopping"];

export function reduce(state: State, event: ServerEvent): State {
  switch (event.type) {
    case "snapshot":
      return {
        ...state,
        loaded: true,
        campaign: event.campaign,
        trials: event.trials,
        devices: event.devices,
        outputPin: event.campaign?.outputPin ?? event.outputPin ?? state.outputPin,
      };
    case "campaign": {
      const isNew = event.campaign.id !== state.campaign?.id;
      return {
        ...state,
        loaded: true,
        campaign: event.campaign,
        outputPin: event.campaign.outputPin,
        trials: isNew ? [] : state.trials,
      };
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
      return {
        ...state,
        loaded: true,
        devices: { ...event.devices, backend: "connected" },
        pins: event.pins ?? state.pins,
        outputPin:
          state.campaign && ACTIVE.includes(state.campaign.status)
            ? state.outputPin
            : (event.outputPin ?? state.outputPin),
      };
    case "output_pin":
      return { ...state, outputPin: event.outputPin };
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
// The contract scales levels to 3.3 V; Nano 33 IoT/BLE drives 3.3 V GPIO and classic Nano drives 5 V.
export const NANO_PIN_VOLTS = 3.3;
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
