"use client";

import { useDeferredValue, useEffect, useMemo, useReducer, useState } from "react";
import { ThemeToggle } from "@/components/application/theme/theme-toggle";
import { Chip } from "@/components/base/badges/chip";
import { Notification } from "@/components/base/notification/notification";
import { Skeleton } from "@/components/base/skeleton/skeleton";
import { ACTIVE, channelsForOutput, initialState, reduce, type Devices } from "@/lib/contract";
import { createSimSource } from "@/lib/sim";
import { createLiveSource } from "@/lib/source";
import { BenchFigure } from "@/components/bench/bench-figure";
import Link from "next/link";
import { RiCpuLine } from "@remixicon/react";
import { ChartTheme } from "@/components/charts/chart-theme";
import { FaultWindow } from "./analytics";
import { RangeDial } from "./range-dial";
import { Timeline } from "./timeline";
import { Pace } from "./pace";
import { Pairs } from "./pairs";
import { Parallel } from "./parallel";
import { Summary } from "./summary";
import { Controls } from "./controls";
import { TrialTable } from "./trial-table";

const API_URL = process.env.NEXT_PUBLIC_API_URL;
const DEVICES: [keyof Devices, string][] = [["backend", "Backend"], ["pi", "Raspberry Pi"], ["nano", "Nano"]];

export function Dashboard() {
  const source = useMemo(() => (API_URL ? createLiveSource(API_URL) : createSimSource()), []);
  const [state, dispatch] = useReducer(reduce, initialState);
  const [selected, setSelected] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => source.subscribe(dispatch), [source]);

  const run = (action: Promise<void>) => {
    setError(null);
    action.catch((e: Error) => setError(e.message));
  };

  const trials = useDeferredValue(state.trials);
  const active = Boolean(state.campaign && ACTIVE.includes(state.campaign.status));
  const outputPin = state.campaign && active ? state.campaign.outputPin : state.outputPin;
  const channels = useMemo(() => channelsForOutput(outputPin), [outputPin]);
  const fast = state.campaign?.status === "running" && state.trials.at(-1)?.phase === "boundary";
  const replayed = state.trials.find((t) => t.id === selected);
  const shown = replayed ?? state.trials.at(-1);
  const regions = state.campaign?.regions ?? [];
  const problem = error ?? state.campaign?.error ?? (state.devices.backend === "disconnected" ? "Can't reach the backend. Retrying." : null);
  const canSelectOutputPin = !active && (source.simulated || state.devices.backend === "connected");

  return (
    <ChartTheme>
      <main className="mx-auto flex max-w-[1400px] flex-col gap-4 p-4 md:p-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <span aria-hidden className="flex size-9 items-center justify-center rounded-xl bg-accent-500 text-text-white"><RiCpuLine className="size-5" /></span>
            <h1 className="text-title-2-semibold">ChipCheck</h1>
            {source.simulated && <Chip color="yellow" variant="caption">Simulated data</Chip>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {DEVICES.map(([key, label]) => {
              const link = state.devices[key];
              return (
                <Chip key={key} variant="caption" color={link === "connected" ? "lime" : link === "disconnected" ? "rose" : "neutral"}>
                  {label}: {source.simulated ? "not used" : link}
                </Chip>
              );
            })}
            <Link href="/gallery" className="px-2 text-body-medium text-(--accent-ink) underline-offset-4 hover:underline">Chart gallery</Link>
            <ThemeToggle appearance="segmented" size="small" />
          </div>
        </header>

        {source.simulated && (
          <p className="text-body-regular text-text-secondary">
            No backend is connected. Test values are random, the planner choice has no effect, and results are not from hardware.
          </p>
        )}
        {problem && <Notification status="error" title="Something went wrong" description={problem} dismissible={Boolean(error)} onDismiss={() => setError(null)} />}

        {!state.loaded && state.devices.backend !== "disconnected" ? (
          <Skeleton className="h-96 rounded-3xl" />
        ) : (
          <>
            <Summary trials={trials} campaign={state.campaign} channels={channels} outputPin={outputPin} animate={!fast} />
            <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_19rem]">
              <BenchFigure
                trial={shown}
                channels={channels}
                outputPin={outputPin}
                canSelectOutputPin={canSelectOutputPin}
                onSelectOutputPin={(pin) => run(source.setOutputPin(pin))}
                running={active}
                replaying={Boolean(replayed)}
                onLive={() => setSelected(null)}
              />
              <Controls
                campaign={state.campaign}
                trials={state.trials}
                channels={channels}
                outputPin={outputPin}
                ready={source.simulated || state.devices.backend === "connected"}
                piAvailable={!source.simulated && state.devices.pi === "connected"}
                onOutputPinChange={(pin) => run(source.setOutputPin(pin))}
                onStart={(request) => { setSelected(null); run(source.start(request)); }}
                onCommand={(action) => run(source.command(action))}
              />
            </div>
            <FaultWindow trials={trials} regions={regions} channels={channels} selected={shown} />
            <div className="grid items-start gap-4 xl:grid-cols-[3fr_2fr]">
              <Timeline trials={trials} channels={channels} selected={shown} onSelect={setSelected} animate={!fast} />
              <RangeDial trials={trials} regions={regions} channels={channels} />
            </div>
            <Pairs trials={trials} regions={regions} channels={channels} selected={shown} onSelect={setSelected} animate={!fast} />
            <Parallel trials={trials} regions={regions} channels={channels} selected={replayed} onSelect={setSelected} />
            <Pace trials={trials} channels={channels} budget={state.campaign?.budget ?? 1000} animate={!fast} />
            <TrialTable trials={state.trials} channels={channels} outputPin={outputPin} onSelect={setSelected} />
          </>
        )}
      </main>
    </ChartTheme>
  );
}

function Group({ title, note }: { title: string; note: string }) {
  return (
    <div className="mt-8 border-b border-border-button-default pb-3">
      <h2 className="border-l-4 border-accent-500 pl-3 text-title-1-semibold">{title}</h2>
      <p className="pl-4 text-body-regular text-text-secondary">{note}</p>
    </div>
  );
}
