import { REPLAYS, exploreCount } from "./stats.ts";
import { CHANNELS, type Campaign, type CampaignStatus, type ChannelKey, type Devices, type Mode, type Outcome, type Phase, type Pins, type Region, type ServerEvent, type StartRequest, type Trial, type Voltages } from "./contract.ts";

export type Command = "stop";

export interface Source {
  simulated: boolean;
  subscribe(listener: (event: ServerEvent) => void): () => void;
  start(request: StartRequest): Promise<void>;
  command(action: Command): Promise<void>;
}

// ---- backend reply shapes (backend/campaign_manager.py) ----
interface ApiCampaign {
  campaign_id: string; planner: "tpe" | "random"; mode: Mode; budget: number; seed: number;
  status: CampaignStatus; created_at: string; confirmation_replays: number; algorithm?: string;
  localized_regions: Record<string, { low: number; high: number }>[]; error?: string | null;
}
interface ApiResult {
  experiment_id: number; phase: string; outcome: string; inputs: Record<string, number>;
  metrics: Record<string, unknown>; completed_at: string;
}
interface ApiChannel { name: string; role: string; value: number; pin: string }
interface ApiLive { experiment_id: number | null; status: string; channels: ApiChannel[] }

const PHASES: Phase[] = ["exploration", "discovery", "confirmation", "boundary"];
const OUTCOMES: Outcome[] = ["PASS", "DUT_FAILURE", "INVALID_EXPERIMENT", "INCONCLUSIVE", "SAFETY_ABORT"];
const DONE: CampaignStatus[] = ["completed", "stopped", "failed"];
const PAGE = 500;

const volts = (inputs: Record<string, number>) =>
  Object.fromEntries(CHANNELS.map((c) => [c.key, Number(inputs[c.key] ?? 0)])) as Voltages;

export function toCampaign(c: ApiCampaign): Campaign {
  // The backend calls every search test "discovery"; this many of them were random draws.
  const randomTests = c.algorithm?.startsWith("sutej2") ? (c.planner === "random" ? c.budget : exploreCount(c.budget)) : 0;
  return {
    randomTests,
    id: c.campaign_id, planner: c.planner, mode: c.mode, budget: c.budget, seed: c.seed,
    status: c.status, replays: c.confirmation_replays, error: c.error ?? undefined,
    regions: (c.localized_regions ?? []).filter((r) => CHANNELS.every((ch) => r[ch.key]))
      .map((r) => Object.fromEntries(CHANNELS.map((ch) => [ch.key, { low: r[ch.key].low, high: r[ch.key].high }])) as Region),
  };
}

export function toTrial(r: ApiResult, randomTests = 0): Trial {
  const output = r.metrics?.output_working;
  const requested = volts(r.inputs);
  return {
    id: r.experiment_id,
    phase: r.phase === "discovery" && r.experiment_id <= randomTests ? "exploration" : PHASES.includes(r.phase as Phase) ? (r.phase as Phase) : "discovery",
    requested, applied: requested,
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
  let emit: (e: ServerEvent) => void = () => {};

  async function call<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await fetch(base + path, { ...init, headers: { "content-type": "application/json" }, cache: "no-store" });
    if (!response.ok) {
      const detail = await response.json().then((b) => b?.detail, () => null);
      throw new Error(typeof detail === "string" ? detail : `Backend answered ${response.status} for ${path}`);
    }
    return response.json() as Promise<T>;
  }

  async function results(id: string): Promise<Trial[]> {
    const out: Trial[] = [];
    for (;;) {
      const since = cursor === null ? "" : `&since_id=${cursor}`;
      const page = await call<{ items: ApiResult[]; count: number }>(`/api/campaigns/${id}/results?limit=${PAGE}${since}`);
      for (const item of page.items) {
        const trial = toTrial(item, campaign?.randomTests);
        lastPhase = trial.phase;
        out.push(trial);
        cursor = Math.max(cursor ?? -1, item.experiment_id);
      }
      if (page.count < PAGE) return out;
    }
  }

  async function devices(): Promise<{ devices: Devices; pins: Pins }> {
    const h = await call<{ pi_reachable: boolean; device_connected: boolean; bench_config?: { inputs?: Record<string, { pin: string }>; outputs?: Record<string, { pin: string; metric_name?: string }> } | null }>("/api/health");
    const pins: Pins = {};
    for (const [key, spec] of Object.entries(h.bench_config?.inputs ?? {})) pins[key as ChannelKey] = spec.pin;
    for (const spec of Object.values(h.bench_config?.outputs ?? {})) if (spec.metric_name === "output_working") pins.output_working = spec.pin;
    return {
      devices: { backend: "connected", pi: h.pi_reachable ? "connected" : "disconnected", nano: h.device_connected ? "connected" : h.pi_reachable ? "disconnected" : "unknown" },
      pins,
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
            // Restore on page load: the newest campaign and all of its results.
            const [{ items }, health] = await Promise.all([call<{ items: ApiCampaign[] }>("/api/campaigns"), devices()]);
            const latest = [...items].sort((a, b) => a.created_at.localeCompare(b.created_at)).at(-1);
            campaign = latest ? toCampaign(latest) : null;
            cursor = null;
            const trials = campaign ? await results(campaign.id) : [];
            linked = true;
            emit({ type: "snapshot", campaign, trials, devices: health.devices });
            emit({ type: "devices", ...health });
          } else {
            if (campaign && !DONE.includes(campaign.status)) {
              const id = campaign.id;
              for (const trial of await results(id)) emit({ type: "trial", trial });
              const next = toCampaign(await call<ApiCampaign>(`/api/campaigns/${id}`));
              if (campaign?.id === id) {
                if (DONE.includes(next.status)) for (const trial of await results(id)) emit({ type: "trial", trial });
                campaign = next;
                emit({ type: "campaign", campaign: next });
              }
              // The test in flight is visible only on the Pi; the simulator answers at once.
              if (next.mode === "pi" && !DONE.includes(next.status)) {
                const live = await call<{ live_state: ApiLive | null }>("/api/live");
                const s = live.live_state;
                if (s?.status === "RUNNING" && s.experiment_id !== null && s.experiment_id > (cursor ?? -1) && s.experiment_id !== shownLive) {
                  shownLive = s.experiment_id;
                  const inputs = Object.fromEntries(s.channels.filter((c) => c.role === "input").map((c) => [c.name, c.value]));
                  emit({ type: "trial", trial: { id: s.experiment_id, phase: lastPhase, requested: volts(inputs), applied: null, output_working: null, outcome: null, timestamp: new Date().toISOString() } });
                }
              }
            }
            if (tick++ % 5 === 0) emit({ type: "devices", ...(await devices()) });
          }
        } catch (error) {
          linked = false;
          emit({ type: "link", backend: "disconnected" });
          console.warn("ChipCheck backend:", (error as Error).message);
        }
        if (!stopped) timer = setTimeout(loop, linked ? intervalMs : 2000);
      };
      loop();
      return () => { stopped = true; clearTimeout(timer); emit = () => {}; };
    },
    async start(request) {
      const created = toCampaign(await call<ApiCampaign>("/api/campaigns", { method: "POST", body: JSON.stringify({ ...request, confirmation_replays: REPLAYS }) }));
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
