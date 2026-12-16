"use client";

import { useDeferredValue, useEffect, useMemo, useReducer, useState } from "react";
import { ThemeToggle } from "@/components/application/theme/theme-toggle";
import { Chip } from "@/components/base/badges/chip";
import { Notification } from "@/components/base/notification/notification";
import { Skeleton } from "@/components/base/skeleton/skeleton";
import { ACTIVE, channelsForOutput, channelsForPins, initialState, reduce, type Devices, type NanoPin } from "@/lib/contract";
import { OutputPinConflict } from "@/lib/fault";
import { createSimSource } from "@/lib/sim";
import { createLiveSource } from "@/lib/source";
import { BenchFigure } from "@/components/bench/bench-figure";
import Link from "next/link";
import { RiCpuLine } from "@remixicon/react";
import { ChartTheme } from "@/components/charts/chart-theme";
import { FaultWindow } from "./analytics";
import { buildPiData } from "@/components/bench/pi-screen";
import { Lazy, useThrottled } from "./lazy";
import { PinHeat } from "./pin-heat";
import { isFail, isJudged } from "@/lib/stats";
import { Evidence } from "./evidence";
import { FaultCombos, FindingRate, VoltageShift } from "./search-insight";
import { Timeline } from "./timeline";
import { Pace } from "./pace";
import { Pairs } from "./pairs";
import { Parallel } from "./parallel";
import { Summary } from "./summary";
import { Controls } from "./controls";
import { TrialTable } from "./trial-table";
import { BenchMap, SOURCE_LABEL } from "./bench-map";
import { FaultProfilePanel } from "./fault-profile-panel";
import { InfoNotice, PinConflictNotice } from "./notices";
import { SearchLive } from "@/components/algorithm/search-live";

const API_URL = process.env.NEXT_PUBLIC_API_URL;
const DEVICES: [keyof Devices, string][] = [["backend", "Backend"], ["pi", "Raspberry Pi"], ["nano", "Nano"]];

export function Dashboard() {
  const source = useMemo(() => (API_URL ? createLiveSource(API_URL) : createSimSource()), []);
  const [state, dispatch] = useReducer(reduce, initialState);
  const [selected, setSelected] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<{ pin: NanoPin; message: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => source.subscribe(dispatch), [source]);

  const run = (action: Promise<unknown>) => {
    setError(null);
    action.catch((e: Error) => setError(e.message));
  };

  // A refused output-pin change offers a retry that also resets the fault profile.
  const changePin = (pin: NanoPin, resetConflictingFault = false) => {
    setError(null);
    setConflict(null);
    source.setOutputPin(pin, { resetConflictingFault }).then(
      (r) => setNotice(r.faultReset ? `The fault profile was reset to the general default because it used ${pin}.` : null),
      (e: Error) => (e instanceof OutputPinConflict ? setConflict({ pin, message: e.message }) : setError(e.message)),
    );
  };

  const live = useDeferredValue(state.trials);
  // Charts and logs follow at about two updates a second; the bench and the timeline cursor stay immediate.
  const trials = useThrottled(live, 700);
  const active = Boolean(state.campaign && ACTIVE.includes(state.campaign.status));
  // The bench as it is now (controls, bench figure, fault editor)...
  const benchOutput = state.campaign && active ? state.campaign.outputPin : state.outputPin;
  const benchChannels = useMemo(() => channelsForOutput(benchOutput), [benchOutput]);
  // ...versus the campaign being analysed, which keeps the pin map it ran with.
  const analysis = state.campaign;
  const outputPin = analysis?.outputPin ?? benchOutput;
  const campaignPins = analysis?.inputPins;
  const channels = useMemo(() => (campaignPins ? channelsForPins(campaignPins) : channelsForOutput(outputPin)), [campaignPins, outputPin]);
  const staleAnalysis = Boolean(analysis) && outputPin !== benchOutput;
  const fast = state.campaign?.status === "running" && state.trials.at(-1)?.phase === "boundary";
  const replayed = state.trials.find((t) => t.id === selected);
  const shown = replayed ?? state.trials.at(-1);
  const piData = useMemo(() => buildPiData(state.trials, shown, state.campaign, state.devices, source.simulated), [state.trials, shown, state.campaign, state.devices, source.simulated]);
  const regions = state.campaign?.regions ?? [];
  const connected = source.simulated || state.devices.backend === "connected";
  const lost = !source.simulated && state.devices.backend === "disconnected";
  const benchSource = source.simulated ? "browser" : state.bench;
  const sourceName = benchSource ? SOURCE_LABEL[benchSource] : "unknown source";
  const problem =
    error ??
    state.campaign?.error ??
    (lost ? `Connection lost${state.lostAt ? ` at ${state.lostAt}` : ""}. Showing the last known source (${sourceName}) and campaign. Nothing has been switched to the browser simulation. Retrying.` : null);
  const canSelectOutputPin = !active && connected;

  return (
    <ChartTheme>
      <main className="mx-auto flex max-w-[1400px] flex-col gap-4 p-4 md:p-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <span aria-hidden className="flex size-9 items-center justify-center rounded-xl bg-accent-500 text-text-white"><RiCpuLine className="size-5" /></span>
            <h1 className="text-title-2-semibold">ChipCheck</h1>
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
            <Link href="/algorithm" className="px-2 text-body-medium text-(--accent-ink) underline-offset-4 hover:underline">How the search works</Link>
            <ThemeToggle appearance="segmented" size="small" />
          </div>
        </header>

        {source.simulated && (
          <p className="text-body-regular text-text-secondary">
            No backend is connected. Test values are random, the planner choice has no effect, and results are not from hardware.
          </p>
        )}
        {conflict && (
          <PinConflictNotice pin={conflict.pin} message={conflict.message} onKeep={() => setConflict(null)} onReset={() => changePin(conflict.pin, true)} />
        )}
        {notice && <InfoNotice onDismiss={() => setNotice(null)}>{notice}</InfoNotice>}
        {staleAnalysis && (
          <p role="status" className="rounded-2xl bg-background-secondary-default px-4 py-2 text-body-regular">
            The analysis below is for output {outputPin}. The bench now uses {benchOutput}. Start a new campaign to analyse {benchOutput}.
          </p>
        )}
        {problem && <Notification status="error" title="Something went wrong" description={problem} dismissible={Boolean(error)} onDismiss={() => setError(null)} />}

        {!state.loaded && state.devices.backend !== "disconnected" ? (
          <Skeleton className="h-96 rounded-3xl" />
        ) : (
          <>
            <div className="grid items-stretch gap-4 xl:grid-cols-2">
              <Controls
                campaign={state.campaign}
                trials={state.trials}
                channels={benchChannels}
                outputPin={benchOutput}
                ready={connected}
                piAvailable={!source.simulated && state.devices.pi === "connected"}
                onOutputPinChange={(pin) => changePin(pin)}
                onStart={(request) => { setSelected(null); run(source.start(request)); }}
                onCommand={(action) => run(source.command(action))}
              />
              <Summary trials={trials} campaign={state.campaign} channels={channels} outputPin={outputPin} animate={!fast} />
            </div>
            <div>
              <BenchFigure
                trial={staleAnalysis ? undefined : shown}
                channels={benchChannels}
                outputPin={benchOutput}
                canSelectOutputPin={canSelectOutputPin}
                onSelectOutputPin={(pin) => changePin(pin)}
                running={active}
                replaying={!staleAnalysis && Boolean(replayed)}
                onLive={() => setSelected(null)}
                failedIds={trials.filter((t) => isJudged(t) && isFail(t)).map((t) => t.id)}
                onReview={(id) => setSelected(id)}
                piData={piData}
              />
            </div>
            <Lazy>
              <FaultWindow trials={trials} regions={regions} channels={channels} selected={shown} />
            </Lazy>
            <Lazy>
              <div className="grid items-start gap-4 xl:grid-cols-[3fr_2fr]">
                <Timeline trials={trials} channels={channels} selected={shown} onSelect={setSelected} animate={!fast} />
                <PinHeat trials={trials} channels={channels} />
              </div>
            </Lazy>
            <Lazy>
              <Parallel trials={trials} regions={regions} channels={channels} selected={replayed} onSelect={setSelected} />
            </Lazy>
            <Lazy>
              <TrialTable trials={trials} channels={channels} outputPin={outputPin} onSelect={setSelected} />

              <SearchLive trials={trials} campaign={state.campaign} channels={channels} fault={state.fault} simulated={source.simulated} selected={replayed} onLive={() => setSelected(null)} onSelect={setSelected} />
            </Lazy>
            <Lazy>
              <div className="grid items-start gap-4 xl:grid-cols-2">
                <VoltageShift trials={trials} regions={regions} channels={channels} />
                <FindingRate trials={trials} channels={channels} />
              </div>
            </Lazy>
            <Lazy>
              <FaultCombos trials={trials} regions={regions} channels={channels} />
            </Lazy>
            <Lazy>
              <Pairs trials={trials} regions={regions} channels={channels} selected={shown} onSelect={setSelected} animate={!fast} />
            </Lazy>
            <Lazy>
              <Pace trials={trials} channels={channels} budget={state.campaign?.budget ?? 1000} animate={!fast} />
            </Lazy>
            <Lazy>
              <Evidence />
            </Lazy>
            <Lazy>
              <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_19rem]">
                <FaultProfilePanel
                  fault={state.fault}
                  inputPins={benchChannels.map((c) => c.pin)}
                  outputPin={benchOutput}
                  active={active}
                  connected={connected}
                  onApply={(profile, blind) => source.setFaultProfile(profile, blind)}
                  onReset={() => source.resetFaultProfile()}
                />
                <BenchMap source={benchSource} lost={lost} capabilities={state.capabilities} inputPins={benchChannels.map((c) => c.pin)} outputPin={benchOutput} />
              </div>

            </Lazy>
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
