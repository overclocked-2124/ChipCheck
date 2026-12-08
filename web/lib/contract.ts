// The agreement between this website and the (not yet built) FastAPI backend.
// Names follow chipcheck/models.py and contracts/raspi_pins.yaml.
//
//   POST /api/campaigns                      body: StartRequest
//   POST /api/campaigns/{id}/{pause|resume|stop}
//   WS   /ws                                 server sends ServerEvent; the first one is a snapshot

export const V_MAX = 3.3;

export const CHANNELS = [
  { key: "led1_voltage", name: "Blue", label: "LED 1", pin: "D3", color: "var(--color-chart-6)", tone: "text-chart-6" },
  { key: "led2_voltage", name: "Green", label: "LED 2", pin: "D5", color: "var(--color-chart-7)", tone: "text-chart-7" },
  { key: "led3_voltage", name: "Yellow", label: "LED 3", pin: "D6", color: "var(--color-chart-8)", tone: "text-chart-8" },
] as const;
export const BUZZER_PIN = "D9";

export type ChannelKey = (typeof CHANNELS)[number]["key"];
export type Voltages = Record<ChannelKey, number>;
export type Planner = "tpe" | "random";
export type Phase = "exploration" | "discovery" | "confirmation" | "boundary";
export type Outcome = "PASS" | "DUT_FAILURE" | "INVALID_EXPERIMENT" | "INCONCLUSIVE" | "SAFETY_ABORT";
export type CampaignStatus = "idle" | "running" | "paused" | "completed" | "stopped" | "error";
export type Link = "connected" | "disconnected" | "unknown";

export interface Trial {
  id: number;
  phase: Phase;
  requested: Voltages;
  applied: Voltages | null; // null until the bench reports back
  buzzer_working: boolean | null;
  outcome: Outcome | null; // null while running
  timestamp: string;
}

export interface StartRequest { planner: Planner; budget: number; seed: number }
export interface Campaign extends StartRequest { id: string; status: CampaignStatus; error?: string }
export interface Devices { backend: Link; pi: Link; nano: Link }

export type ServerEvent =
  | { type: "snapshot"; campaign: Campaign | null; trials: Trial[]; devices: Devices }
  | { type: "campaign"; campaign: Campaign }
  | { type: "trial"; trial: Trial } // sent when proposed, then again with the result
  | { type: "devices"; devices: Devices }
  | { type: "link"; backend: Link }; // raised by the website itself, never sent by the server

export interface State { loaded: boolean; campaign: Campaign | null; trials: Trial[]; devices: Devices }

export const initialState: State = {
  loaded: false,
  campaign: null,
  trials: [],
  devices: { backend: "unknown", pi: "unknown", nano: "unknown" },
};

export function reduce(state: State, event: ServerEvent): State {
  switch (event.type) {
    case "snapshot":
      return { loaded: true, campaign: event.campaign, trials: event.trials, devices: event.devices };
    case "campaign": {
      const isNew = event.campaign.id !== state.campaign?.id;
      return { ...state, loaded: true, campaign: event.campaign, trials: isNew ? [] : state.trials };
    }
    case "trial": {
      const i = state.trials.findIndex((t) => t.id === event.trial.id);
      const trials = i < 0 ? [...state.trials, event.trial] : state.trials.with(i, event.trial);
      return { ...state, trials };
    }
    case "devices":
      return { ...state, loaded: true, devices: { ...event.devices, backend: "connected" } };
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
