"use client";

import { useState } from "react";
import { RiPlayFill, RiStopFill } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { Meter } from "@/components/base/meter/meter";
import { NumberField } from "@/components/base/number-field/number-field";
import { SegmentedControl, SegmentedControlItem } from "@/components/base/segmented-control/segmented-control";
import {
  ACTIVE,
  ALL_PINS,
  counts,
  type Campaign,
  type ChannelDef,
  type Mode,
  type NanoPin,
  type Planner,
  type StartRequest,
  type Trial,
} from "@/lib/contract";
import type { Command } from "@/lib/source";
import { PieChart } from "@mui/x-charts/PieChart";
import { C } from "@/components/charts/chart-theme";
import { Panel } from "./panel";

interface Props {
  campaign: Campaign | null;
  trials: Trial[];
  channels: readonly ChannelDef[];
  outputPin: NanoPin;
  ready: boolean;
  piAvailable: boolean;
  onOutputPinChange: (pin: NanoPin) => void;
  onStart: (request: StartRequest) => void;
  onCommand: (action: Command) => void;
}

export function Controls({
  campaign,
  trials,
  channels,
  outputPin,
  ready,
  piAvailable,
  onOutputPinChange,
  onStart,
  onCommand,
}: Props) {
  const [planner, setPlanner] = useState<Planner>("tpe");
  const [budget, setBudget] = useState(1000);
  const [mode, setMode] = useState<Mode>("simulator");
  const [seed, setSeed] = useState(42);
  const status = campaign?.status ?? "idle";
  const active = ACTIVE.includes(status);
  const done = counts(trials.filter((t) => t.phase !== "boundary")).done;
  const probes = counts(trials).done - done;
  const total = campaign?.budget ?? budget;
  const valid = Number.isFinite(budget) && Number.isFinite(seed);

  return (
    <Panel title="Run a campaign">
      <div className="flex flex-col gap-1">
        <span className="text-body-medium">Run on</span>
        <SegmentedControl
          aria-label="Run on"
          className="self-start"
          isDisabled={active}
          selectedKeys={[mode]}
          onSelectionChange={(keys) => setMode([...keys][0] as Mode)}
        >
          <SegmentedControlItem id="simulator">Simulator</SegmentedControlItem>
          <SegmentedControlItem id="pi" isDisabled={!piAvailable}>Raspberry Pi</SegmentedControlItem>
        </SegmentedControl>
        {!piAvailable && <span className="text-caption-1-medium text-text-secondary">The Raspberry Pi needs the backend and a reachable Pi.</span>}
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor="output-pin-select" className="text-body-medium">
          Testing (output) pin
        </label>
        <select
          id="output-pin-select"
          value={outputPin}
          disabled={active || !ready}
          onChange={(e) => onOutputPinChange(e.target.value as NanoPin)}
          className="h-9 rounded-xl border border-border-button-default bg-background-primary-default px-3 text-body-medium text-text-primary outline-none focus:border-accent-500 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {ALL_PINS.map((pin) => (
            <option key={pin} value={pin}>
              {pin} (output)
            </option>
          ))}
        </select>
        <span className="text-caption-1-medium text-text-secondary">
          1 testing pin + {channels.length} inputs ({ALL_PINS.length} pins total; A0, A1 excluded).
        </span>
      </div>

      <div className="flex flex-col gap-1">
        <span className="text-body-medium">Planner</span>
        <SegmentedControl
          aria-label="Planner"
          className="self-start"
          isDisabled={active}
          selectedKeys={[planner]}
          onSelectionChange={(keys) => setPlanner([...keys][0] as Planner)}
        >
          <SegmentedControlItem id="tpe">Adaptive (TPE)</SegmentedControlItem>
          <SegmentedControlItem id="random">Random</SegmentedControlItem>
        </SegmentedControl>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2 xl:grid-cols-1">
        <NumberField label="Test budget" value={budget} onChange={setBudget} minValue={10} maxValue={5000} step={10} isDisabled={active} />
        <NumberField label="Seed" value={seed} onChange={setSeed} minValue={0} maxValue={999999} isDisabled={active} formatOptions={{ useGrouping: false }} />
      </div>
      <div className="flex flex-wrap gap-2">
        {!active && (
          <Button
            leadingIcon={RiPlayFill}
            disabled={!ready || !valid}
            onClick={() => onStart({ planner, budget, seed, mode: piAvailable ? mode : "simulator", outputPin })}
          >
            Start campaign
          </Button>
        )}
        {active && (
          <Button variant="danger" leadingIcon={RiStopFill} disabled={status === "stopping"} onClick={() => onCommand("stop")}>
            {status === "stopping" ? "Stopping" : "Stop"}
          </Button>
        )}
      </div>
      <Meter label="Budget used" value={done} maxValue={total} valueLabel={`${done} of ${total}`} />
      {done + probes > 0 && <Spend trials={trials} />}
      {campaign && (
        <p className="text-caption-1-medium text-text-secondary">
          {campaign.mode === "pi" ? "On the Raspberry Pi" : "On the simulator"} (output {campaign.outputPin}), {status}.
          {probes > 0 && ` Plus ${probes} edge probes, which are outside the budget.`}
        </p>
      )}
    </Panel>
  );
}

const SPEND = [
  { phase: "exploration", label: "Explore (random)", color: "var(--phase-explore)" },
  { phase: "discovery", label: "Search (planner)", color: "var(--phase-search)" },
  { phase: "confirmation", label: "Replay", color: "var(--phase-replay)" },
  { phase: "boundary", label: "Edge probes", color: "var(--phase-probe)" },
] as const;

// Where the tests went: the search budget against the probes spent measuring edges.
function Spend({ trials }: { trials: Trial[] }) {
  const data = SPEND.map((s, id) => ({ id, label: s.label, color: s.color, value: trials.filter((t) => t.phase === s.phase && t.outcome !== null).length })).filter((d) => d.value);
  const total = data.reduce((n, d) => n + d.value, 0);
  return (
    <div className="flex items-center gap-3 border-t border-border-table pt-4">
      <div className="relative">
        <PieChart width={104} height={104} hideLegend series={[{ data, innerRadius: 34, outerRadius: 50, paddingAngle: 2, cornerRadius: 3 }]} margin={0} />
        <span className="pointer-events-none absolute inset-0 grid place-items-center text-headline-medium tabular-nums">{total}</span>
      </div>
      <ul className="flex flex-col gap-1 text-caption-1-medium text-text-secondary">
        {data.map((d) => (
          <li key={d.id} className="flex items-center gap-2 tabular-nums">
            <span aria-hidden className="size-2 rounded-full" style={{ background: d.color }} />
            {d.label} <span className="text-text-primary">{d.value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
