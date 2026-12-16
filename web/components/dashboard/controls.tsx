"use client";

import { useEffect, useRef, useState } from "react";
import { RiArrowDownSLine, RiPlayFill, RiStopFill } from "@remixicon/react";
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
import { cx } from "@/utils/cx";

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
  // The simulator is for internal testing: its switch only appears with ?internal in the address.
  const [internal, setInternal] = useState(false);
  useEffect(() => setInternal(new URLSearchParams(window.location.search).has("internal")), []);
  const [pick, setMode] = useState<Mode | null>(null);
  const mode: Mode = internal && pick ? pick : piAvailable ? "pi" : "simulator";
  const [seed, setSeed] = useState(42);
  const status = campaign?.status ?? "idle";
  const active = ACTIVE.includes(status);
  const done = counts(trials.filter((t) => t.phase !== "boundary")).done;
  const probes = counts(trials).done - done;
  const total = campaign?.budget ?? budget;
  const valid = Number.isFinite(budget) && Number.isFinite(seed);

  return (
    <section className="flex h-full flex-col gap-3 rounded-3xl border border-border-button-default bg-background-primary-default p-4" aria-label="Run a campaign">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="text-title-2-semibold">Run a campaign</h2>
          {campaign ? (
            <span className="text-caption-1-medium text-text-secondary">
              {campaign.mode === "pi" ? "On the Raspberry Pi" : "On the simulator"} · output {campaign.outputPin} · {status}
              {probes > 0 && ` · plus ${probes} edge probes outside the budget`}
            </span>
          ) : null}
        </div>
        {!active ? (
          <Button leadingIcon={RiPlayFill} disabled={!ready || !valid} onClick={() => onStart({ planner, budget, seed, mode, outputPin })}>
            Start campaign
          </Button>
        ) : (
          <Button variant="danger" leadingIcon={RiStopFill} disabled={status === "stopping"} onClick={() => onCommand("stop")}>
            {status === "stopping" ? "Stopping" : "Stop"}
          </Button>
        )}
      </header>

      <div className="grid gap-x-5 gap-y-3 sm:grid-cols-[auto_auto_minmax(0,1fr)_minmax(0,1fr)] sm:items-end">
        {internal ? (
          <div className="flex flex-col gap-1">
            <span className="text-caption-1-medium text-text-secondary">Run on (internal)</span>
            <SegmentedControl aria-label="Run on" className="self-start" isDisabled={active} selectedKeys={[mode]} onSelectionChange={(keys) => setMode([...keys][0] as Mode)}>
              <SegmentedControlItem id="simulator">Simulator</SegmentedControlItem>
              <SegmentedControlItem id="pi" isDisabled={!piAvailable}>Raspberry Pi</SegmentedControlItem>
            </SegmentedControl>
          </div>
        ) : null}
        <div className="flex flex-col gap-1">
          <span className="text-caption-1-medium text-text-secondary">Planner</span>
          <SegmentedControl aria-label="Planner" className="self-start" isDisabled={active} selectedKeys={[planner]} onSelectionChange={(keys) => setPlanner([...keys][0] as Planner)}>
            <SegmentedControlItem id="tpe">Adaptive (TPE)</SegmentedControlItem>
            <SegmentedControlItem id="random">Random</SegmentedControlItem>
          </SegmentedControl>
        </div>
        <PinPicker value={outputPin} others={channels.length} disabled={active || !ready} onChange={onOutputPinChange} />
        <NumberField label="Test budget" value={budget} onChange={setBudget} minValue={10} maxValue={5000} step={10} isDisabled={active} />
        <NumberField label="Seed" value={seed} onChange={setSeed} minValue={0} maxValue={999999} isDisabled={active} formatOptions={{ useGrouping: false }} />
      </div>

      <div className="mt-auto flex flex-col gap-2 border-t border-border-table pt-3">
        <Meter label="Budget used" value={done} maxValue={total} valueLabel={`${done} of ${total}`} />
        {done + probes > 0 && <Spend trials={trials} />}
      </div>
    </section>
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
  const data = SPEND.map((s) => ({ ...s, value: trials.filter((t) => t.phase === s.phase && t.outcome !== null).length })).filter((d) => d.value);
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-caption-1-medium text-text-secondary">
      {data.map((d) => (
        <li key={d.phase} className="flex items-center gap-1.5 tabular-nums">
          <span aria-hidden className="size-2 rounded-full" style={{ background: d.color }} />
          {d.label} <span className="text-text-primary">{d.value}</span>
        </li>
      ))}
    </ul>
  );
}

/** The testing pin: the one whose LED shows pass or fail. A small popover of pins instead of a browser select. */
function PinPicker({ value, others, disabled, onChange }: { value: NanoPin; others: number; disabled: boolean; onChange: (pin: NanoPin) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  return (
    <div ref={box} className="relative flex flex-col gap-1">
      <span id="testing-pin-label" className="text-caption-1-medium text-text-secondary">Testing pin</span>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-labelledby="testing-pin-label"
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        className="flex h-10 min-w-24 items-center justify-between gap-2 rounded-xl border border-border-button-default bg-background-primary-default px-3 font-mono text-body-medium outline-offset-2 hover:bg-background-secondary-default focus-visible:outline-2 focus-visible:outline-accent-500 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {value}
        <RiArrowDownSLine aria-hidden className={cx("size-4 text-text-secondary transition-transform", open && "rotate-180")} />
      </button>
      {open ? (
        <div role="listbox" aria-labelledby="testing-pin-label" className="absolute left-0 top-full z-20 mt-1 w-64 rounded-2xl border border-border-button-default bg-background-primary-default p-2 shadow-lg">
          <div className="grid grid-cols-6 gap-1">
            {ALL_PINS.map((pin) => (
              <button
                key={pin}
                type="button"
                role="option"
                aria-selected={pin === value}
                onClick={() => { onChange(pin); setOpen(false); }}
                className={cx("h-8 rounded-lg font-mono text-caption-1-medium outline-offset-1 focus-visible:outline-2 focus-visible:outline-accent-500", pin === value ? "bg-accent-500 text-text-white" : "text-text-secondary hover:bg-background-secondary-default")}
              >
                {pin}
              </button>
            ))}
          </div>
          <p className="px-1 pt-2 text-caption-1-medium text-text-tertiary">Its LED shows pass or fail. The other {others} pins are inputs.</p>
        </div>
      ) : null}
    </div>
  );
}
