import { REPLAYS, exploreCount } from "./stats.ts";
import { OUTPUT_PIN_CONFLICT_RE, OutputPinConflict } from "./fault.ts";
import {
  DEFAULT_OUTPUT_PIN,
  channelsForOutput,
  isNanoPin,
  type BenchSource,
  type Campaign,
  type CampaignStatus,
  type Capabilities,
  type Devices,
  type FaultProfile,
  type FaultState,
  type PinDrive,
  type Mode,
  type NanoPin,
  type Outcome,
  type Phase,
  type Pins,
  type Region,
  type ServerEvent,
  type StartRequest,
  type Trial,
  type Voltages,
} from "./contract.ts";

export type Command = "stop";

export interface Source {
  simulated: boolean;
  subscribe(listener: (event: ServerEvent) => void): () => void;
  start(request: StartRequest): Promise<void>;
  command(action: Command): Promise<void>;
  /** Throws OutputPinConflict when the active fault profile uses `pin` and no reset was requested. */
  setOutputPin(pin: NanoPin, options?: { resetConflictingFault?: boolean }): Promise<{ faultReset: boolean }>;
  faultProfile(): Promise<FaultState>;
  setFaultProfile(profile: FaultProfile, blind: boolean): Promise<FaultState>;
  resetFaultProfile(): Promise<FaultState>;
}

/** A non-2xx backend reply with a readable message. */
export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

/** Turns a FastAPI `detail` (string, {code,message,retryable} or a validation list) into one sentence. */
export function readableDetail(detail: unknown, status: number, path = ""): string {
  if (typeof detail === "string" && detail) return detail;
  if (Array.isArray(detail) && detail.length) {
    return detail
      .map((d) => {
        const where = Array.isArray(d?.loc) ? d.loc.slice(1).join(".") : "";
        return `${where ? `${where}: ` : ""}${d?.msg ?? "invalid value"}`;
      })
      .join("; ");
  }
  if (detail && typeof detail === "object" && typeof (detail as { message?: unknown }).message === "string") {
    const d = detail as { message: string; retryable?: boolean };
    return d.retryable ? `${d.message} Trying again may work.` : d.message;
  }
  return `Backend answered ${status}${path ? ` for ${path}` : ""}`;
}

const DRIVES: PinDrive[] = ["P", "D", "X"];
export function toCapabilities(raw: unknown): Capabilities | null {
  const c = raw as { board?: unknown; pins?: Record<string, unknown> } | null | undefined;
  if (!c || typeof c.board !== "string" || !c.pins) return null;
  return {
    board: c.board,
    pins: Object.fromEntries(Object.entries(c.pins).map(([pin, d]) => [pin, DRIVES.includes(d as PinDrive) ? (d as PinDrive) : "X"])),
  };
}

export function toFaultState(raw: Partial<FaultState>): FaultState {
  const hidden = raw.source === "hidden" || raw.blind === true;
  return {
    source: raw.source === "override" || raw.source === "hidden" ? raw.source : "default",
    profile: hidden ? null : (raw.profile ?? null),
    revision: Number(raw.revision ?? 0),
    digest: String(raw.digest ?? ""),
    sync: raw.sync === "acknowledged" || raw.sync === "pending" || raw.sync === "failed" ? raw.sync : "not_applicable",
    sync_error: raw.sync_error ?? null,
    locked: Boolean(raw.locked),
    blind: hidden,
    ...(raw.blind_enforcement ? { blind_enforcement: raw.blind_enforcement } : {}),
  };
}

const clock = () => new Date().toTimeString().slice(0, 8);

// ---- backend reply shapes (backend/campaign_manager.py) ----
interface ApiCampaign {
  campaign_id: string;
  planner: "tpe" | "random";
  mode: Mode;
  budget: number;
  seed: number;
  status: CampaignStatus;
  created_at: string;
  confirmation_replays: number;
  algorithm?: string;
  output_pin?: string | null;
  input_pins?: string[];
  localized_regions: Record<string, { low: number; high: number }>[];
  error?: string | null;
}
interface ApiResult {
  experiment_id: number;
  phase: string;
  outcome: string;
  inputs: Record<string, number>;
  metrics: Record<string, unknown>;
  completed_at: string;
}
interface ApiChannel { name: string; role: string; value: number; pin: string }
interface ApiLive { experiment_id: number | null; status: string; channels: ApiChannel[] }

const PHASES: Phase[] = ["exploration", "discovery", "confirmation", "boundary"];
const OUTCOMES: Outcome[] = ["PASS", "DUT_FAILURE", "INVALID_EXPERIMENT", "INCONCLUSIVE", "SAFETY_ABORT"];
const DONE: CampaignStatus[] = ["completed", "stopped", "failed"];
const PAGE = 500;

const volts = (inputs: Record<string, number>, pinKeys: readonly string[]) =>
  Object.fromEntries(pinKeys.map((key) => [key, Number(inputs[key] ?? 0)])) as Voltages;

export function toCampaign(c: ApiCampaign): Campaign {
  const outputPin: NanoPin = isNanoPin(c.output_pin) ? c.output_pin : DEFAULT_OUTPUT_PIN;
  const inputPins: NanoPin[] =
    c.input_pins && c.input_pins.length
      ? c.input_pins.filter(isNanoPin)
      : channelsForOutput(outputPin).map((ch) => ch.key);
  const randomTests = c.algorithm?.startsWith("sutej2")
    ? c.planner === "random"
      ? c.budget
      : exploreCount(c.budget)
    : 0;
  return {
    randomTests,
    id: c.campaign_id,
    planner: c.planner,
    mode: c.mode,
    budget: c.budget,
    seed: c.seed,
    outputPin,
    inputPins,
    status: c.status,
    replays: c.confirmation_replays,
    error: c.error ?? undefined,
    regions: (c.localized_regions ?? []).map(
      (r) =>
        Object.fromEntries(
          inputPins
            .filter((pin) => r[pin] !== undefined)
            .map((pin) => [pin, { low: r[pin].low, high: r[pin].high }]),
        ) as Region,
    ),
  };
}

export function toTrial(
  r: ApiResult,
  randomTests = 0,
  inputPins: readonly string[] = channelsForOutput(DEFAULT_OUTPUT_PIN).map((c) => c.key),
): Trial {
  const output = r.metrics?.output_working;
  const keys = inputPins.length ? inputPins : Object.keys(r.inputs);
  const requested = volts(r.inputs, keys);
  return {
    id: r.experiment_id,
    phase:
      r.phase === "discovery" && r.experiment_id <= randomTests
        ? "exploration"
        : PHASES.includes(r.phase as Phase)
          ? (r.phase as Phase)
          : "discovery",
    requested,
    applied: requested,
    output_working: output === 1 || output === true ? true : output === 0 || output === false ? false : null,
    outcome: OUTCOMES.includes(r.outcome as Outcome) ? (r.outcome as Outcome) : "INCONCLUSIVE",
    timestamp: r.completed_at,
  };
}

// Polls the laptop backend. Every reply becomes one of the ServerEvents the reducer already knows.
export function createLiveSource(base: string, intervalMs = 700): Source {
  let campaign: Campaign | null = null;
  let cursor: number | null = null; // highest experiment_id received
  let lastPhase: Phase = "exploration";
  let currentOutputPin: NanoPin = DEFAULT_OUTPUT_PIN;
  let emit: (e: ServerEvent) => void = () => {};

  async function call<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await fetch(base + path, {
      ...init,
      headers: { "content-type": "application/json" },
      cache: "no-store",
    });
    if (!response.ok) {
      const detail = await response.json().then((b) => b?.detail, () => null);
      throw new ApiError(response.status, readableDetail(detail, response.status, path));
    }
    return response.json() as Promise<T>;
  }

  async function results(c: Campaign): Promise<Trial[]> {
    const out: Trial[] = [];
    for (;;) {
      const since = cursor === null ? "" : `&since_id=${cursor}`;
      const page = await call<{ items: ApiResult[]; count: number }>(
        `/api/campaigns/${c.id}/results?limit=${PAGE}${since}`,
      );
      for (const item of page.items) {
        const trial = toTrial(item, c.randomTests, c.inputPins);
        lastPhase = trial.phase;
        out.push(trial);
        cursor = Math.max(cursor ?? -1, item.experiment_id);
      }
      if (page.count < PAGE) return out;
    }
  }

  async function faultCall(path: string, init?: RequestInit): Promise<FaultState> {
    const fault = toFaultState(await call<Partial<FaultState>>(`/api/bench/fault-profile${path}`, init));
    emit({ type: "fault", fault });
    return fault;
  }
  // Older backends have no fault endpoint; that must not look like a lost connection.
  const refreshFault = () => faultCall("").catch(() => undefined);

  async function devices(): Promise<{ devices: Devices; pins: Pins; outputPin: NanoPin; capabilities: Capabilities | null; bench: BenchSource }> {
    const h = await call<{
      pi_reachable: boolean;
      device_connected: boolean;
      output_pin?: string | null;
      capabilities?: unknown;
      bench_config?: {
        output_pin?: string;
        inputs?: Record<string, { pin: string }>;
        outputs?: Record<string, { pin: string; metric_name?: string }>;
      } | null;
    }>("/api/health");
    const pins: Pins = {};
    for (const [key, spec] of Object.entries(h.bench_config?.inputs ?? {})) pins[key] = spec.pin;
    for (const spec of Object.values(h.bench_config?.outputs ?? {})) {
      if (spec.metric_name === "output_working") pins.output_working = spec.pin;
    }
    const rawOut = h.bench_config?.output_pin ?? h.output_pin;
    const outputPin = isNanoPin(rawOut) ? rawOut : currentOutputPin;
    currentOutputPin = outputPin;
    const capabilities = toCapabilities(h.capabilities);
    return {
      capabilities,
      bench: h.pi_reachable && h.device_connected && capabilities?.board !== "MOCK" ? "nano" : "backend_simulator",
      devices: {
        backend: "connected",
        pi: h.pi_reachable ? "connected" : "disconnected",
        nano: h.device_connected ? "connected" : h.pi_reachable ? "disconnected" : "unknown",
      },
      pins,
      outputPin,
    };
  }

  return {
    simulated: false,
    subscribe(listener) {
      emit = listener;
      let stopped = false, timer: ReturnType<typeof setTimeout> | undefined, tick = 0, linked = false;
      let shownLive: number | null = null;

      const loop = async () => {
        try {
          if (!linked) {
            const [{ items }, health] = await Promise.all([call<{ items: ApiCampaign[] }>("/api/campaigns"), devices()]);
            const latest = [...items].sort((a, b) => a.created_at.localeCompare(b.created_at)).at(-1);
            campaign = latest ? toCampaign(latest) : null;
            cursor = null;
            const trials = campaign ? await results(campaign) : [];
            linked = true;
            emit({ type: "snapshot", campaign, trials, devices: health.devices, outputPin: health.outputPin });
            emit({ type: "devices", ...health });
            await refreshFault();
          } else {
            if (campaign && !DONE.includes(campaign.status)) {
              const cur = campaign;
              for (const trial of await results(cur)) emit({ type: "trial", trial });
              const next = toCampaign(await call<ApiCampaign>(`/api/campaigns/${cur.id}`));
              if (campaign?.id === cur.id) {
                if (DONE.includes(next.status)) for (const trial of await results(next)) emit({ type: "trial", trial });
                campaign = next;
                emit({ type: "campaign", campaign: next });
              }
              if (next.mode === "pi" && !DONE.includes(next.status)) {
                const live = await call<{ live_state: ApiLive | null }>("/api/live");
                const s = live.live_state;
                if (s?.status === "RUNNING" && s.experiment_id !== null && s.experiment_id > (cursor ?? -1) && s.experiment_id !== shownLive) {
                  shownLive = s.experiment_id;
                  const inputs = Object.fromEntries(s.channels.filter((c) => c.role === "input").map((c) => [c.name, c.value]));
                  emit({
                    type: "trial",
                    trial: {
                      id: s.experiment_id,
                      phase: lastPhase,
                      requested: volts(inputs, next.inputPins),
                      applied: null,
                      output_working: null,
                      outcome: null,
                      timestamp: new Date().toISOString(),
                    },
                  });
                }
              }
            }
            if (tick++ % 5 === 0) {
              emit({ type: "devices", ...(await devices()) });
              await refreshFault();
            }
          }
        } catch (error) {
          linked = false;
          emit({ type: "link", backend: "disconnected", at: clock() });
          console.warn("ChipCheck backend:", (error as Error).message);
        }
        if (!stopped) timer = setTimeout(loop, linked ? intervalMs : 2000);
      };
      loop();
      return () => {
        stopped = true;
        clearTimeout(timer);
        emit = () => {};
      };
    },
    async setOutputPin(pin, options) {
      let res: { output_pin: string; fault_reset_to_default?: boolean };
      try {
        res = await call("/api/bench/config", {
          method: "POST",
          body: JSON.stringify({ output_pin: pin, ...(options?.resetConflictingFault ? { reset_conflicting_fault: true } : {}) }),
        });
      } catch (error) {
        if (error instanceof ApiError && error.status === 409 && OUTPUT_PIN_CONFLICT_RE.test(error.message)) throw new OutputPinConflict(pin, error.message);
        throw error;
      }
      const confirmed = isNanoPin(res.output_pin) ? res.output_pin : pin;
      currentOutputPin = confirmed;
      emit({ type: "output_pin", outputPin: confirmed });
      const faultReset = res.fault_reset_to_default === true;
      if (faultReset) await refreshFault();
      return { faultReset };
    },
    faultProfile: () => faultCall(""),
    setFaultProfile: (profile, blind) => faultCall("", { method: "POST", body: JSON.stringify({ profile, blind }) }),
    resetFaultProfile: () => faultCall("", { method: "DELETE" }),
    async start(request) {
      const created = toCampaign(
        await call<ApiCampaign>("/api/campaigns", {
          method: "POST",
          body: JSON.stringify({
            contract_path: "contracts/nano_18pin.yaml",
            output_pin: request.outputPin,
            planner: request.planner,
            budget: request.budget,
            seed: request.seed,
            mode: request.mode,
            confirmation_replays: REPLAYS,
          }),
        }),
      );
      campaign = created;
      cursor = null;
      emit({ type: "campaign", campaign: created });
    },
    async command(action) {
      if (!campaign) throw new Error("No campaign to stop yet.");
      const next = toCampaign(await call<ApiCampaign>(`/api/campaigns/${campaign.id}/${action}`, { method: "POST" }));
      campaign = next;
      emit({ type: "campaign", campaign: next });
    },
  };
}
