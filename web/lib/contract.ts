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
  return channelsForPins(ALL_PINS.filter((pin) => pin !== outputPin));
}

/** Channels for an explicit input map, so a finished campaign keeps the pins it actually ran with. */
export function channelsForPins(pins: readonly NanoPin[]): ChannelDef[] {
  return pins.map((pin, idx) => {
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

// ---- fault profile (docs/handoff/fault-profile-contract.md sections 1 and 6) ----
export type FaultMode = "default" | "sparse_box" | "linear_droop" | "disjoint_dual" | "intermittent" | "no_fault";
export interface FaultBoxTerm { pin: string; lo: number; hi: number } // integer drive codes 0..255
export interface FaultLinearTerm { pin: string; weight: number }
export interface FaultProfile {
  mode: FaultMode;
  label: string;
  boxes: FaultBoxTerm[][];
  linear: { threshold: number; terms: FaultLinearTerm[] } | null;
  noise: { edge_band: number; flip_pct: number; seed: number } | null;
}
export type FaultSync = "acknowledged" | "pending" | "failed" | "not_applicable";
export interface FaultState {
  source: "default" | "override" | "hidden";
  profile: FaultProfile | null; // null when blind
  revision: number;
  digest: string;
  sync: FaultSync;
  sync_error: string | null;
  locked: boolean;
  blind: boolean;
  blind_enforcement?: string; // "presentation_only" when the backend has no evaluator token
}

/** P = PWM, D = digital only (code >= 128 drives HIGH), X = cannot drive. */
export type PinDrive = "P" | "D" | "X";
export interface Capabilities { board: string; pins: Record<string, PinDrive> }
/** Where results come from. The browser simulation never talks to a backend. */
export type BenchSource = "browser" | "backend_simulator" | "nano";

export type ServerEvent =
  | { type: "snapshot"; campaign: Campaign | null; trials: Trial[]; devices: Devices; outputPin?: NanoPin }
  | { type: "campaign"; campaign: Campaign }
  | { type: "trial"; trial: Trial } // sent when a test starts (Pi only), then again with the result
  | { type: "devices"; devices: Devices; pins?: Pins; outputPin?: NanoPin; capabilities?: Capabilities | null; bench?: BenchSource }
  | { type: "output_pin"; outputPin: NanoPin }
  | { type: "fault"; fault: FaultState | null }
  | { type: "link"; backend: Link; at?: string }; // raised by the website itself; `at` is HH:MM:SS

export interface State {
  loaded: boolean;
  campaign: Campaign | null;
  trials: Trial[];
  devices: Devices;
  pins: Pins;
  outputPin: NanoPin;
  fault: FaultState | null;
  capabilities: Capabilities | null;
  bench: BenchSource | null; // last known source; kept when the backend is lost
  lostAt: string | null; // HH:MM:SS of the first failed poll since the last good one
}

export const initialState: State = {
  loaded: false,
  campaign: null,
  trials: [],
  devices: { backend: "unknown", pi: "unknown", nano: "unknown" },
  pins: {},
  outputPin: DEFAULT_OUTPUT_PIN,
  fault: null,
  capabilities: null,
  bench: null,
  lostAt: null,
};

export const ACTIVE: CampaignStatus[] = ["running", "stopping"];

// The live source repeats health, fault and campaign reads every few hundred milliseconds. An unchanged answer must not
// re-render the whole dashboard, so those events are dropped when they say nothing new.
const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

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
      if (!isNew && state.loaded && same(event.campaign, state.campaign)) return state;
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
      if (
        state.loaded && state.lostAt === null && same(state.devices, { ...event.devices, backend: "connected" }) &&
        (event.capabilities === undefined || same(event.capabilities, state.capabilities)) &&
        (event.bench === undefined || event.bench === state.bench) && (event.pins === undefined || same(event.pins, state.pins)) &&
        (event.outputPin === undefined || event.outputPin === state.outputPin)
      ) return state;
      return {
        ...state,
        loaded: true,
        devices: { ...event.devices, backend: "connected" },
        lostAt: null,
        capabilities: event.capabilities === undefined ? state.capabilities : event.capabilities,
        bench: event.bench ?? state.bench,
        pins: event.pins ?? state.pins,
        outputPin:
          state.campaign && ACTIVE.includes(state.campaign.status)
            ? state.outputPin
            : (event.outputPin ?? state.outputPin),
      };
    case "output_pin":
      return { ...state, outputPin: event.outputPin };
    case "fault":
      if (!event.fault || same(event.fault, state.fault)) return state;
      return { ...state, fault: event.fault };
    case "link":
      return {
        ...state,
        lostAt: event.backend === "connected" ? null : (state.lostAt ?? event.at ?? null),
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
