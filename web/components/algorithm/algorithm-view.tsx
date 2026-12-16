"use client";

import "@/components/iso/iso.css";
import "./algorithm.css";
import { useEffect, useMemo, useReducer, useState } from "react";
import Link from "next/link";
import { RiArrowLeftLine, RiPauseFill, RiPlayFill, RiSkipBackFill, RiSkipForwardFill, RiArrowLeftSLine, RiArrowRightSLine } from "@remixicon/react";
import { ThemeToggle } from "@/components/application/theme/theme-toggle";
import { Button } from "@/components/base/buttons/button";
import { Chip } from "@/components/base/badges/chip";
import { SegmentedControl, SegmentedControlItem } from "@/components/base/segmented-control/segmented-control";
import { Switch } from "@/components/base/switch/switch";
import { Plate } from "@/components/iso/react/draw";
import { ACTIVE, channelsForPins, initialState, reduce, type FaultProfile, type NanoPin, type Trial } from "@/lib/contract";
import { BenchFigure } from "@/components/bench/bench-figure";
import { buildPiData } from "@/components/bench/pi-screen";
import { createLiveSource } from "@/lib/source";
import { codeVolts, fromTrials, traceAt, truthSlices, type TraceState, type TraceTrial } from "@/lib/algorithm-trace";
import RUNS from "@/lib/algorithm-runs.json";
import { cx } from "@/utils/cx";
import { useDark } from "@/components/charts/chart-theme";
import { BENCH_KEYS, EdgeBench, stageLabel } from "./edge-bench";
import { Found, Stepper } from "./panels";
import { TpeView } from "./tpe-view";


const API_URL = process.env.NEXT_PUBLIC_API_URL;

interface RecordedRun {
  id: string;
  title: string;
  planner: "tpe" | "random";
  seed: number;
  pins: string[];
  profile: FaultProfile;
  trials: TraceTrial[];
}
const RECORDED = (RUNS as unknown as { runs: RecordedRun[] }).runs;
const SPEEDS = [1, 4, 15, 50] as const;

function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const q = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(q.matches);
    const on = () => setReduced(q.matches);
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);
  return reduced;
}

export function AlgorithmView() {
  const [runId, setRunId] = useState<string>(API_URL ? "live" : RECORDED[0].id);
  const [at, setAt] = useState(-1);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(4);
  const [showTruth, setShowTruth] = useState(true);
  const reduced = useReducedMotion();
  const dark = useDark();

  // Live campaign, when a backend is configured.
  const live = useMemo(() => (API_URL ? createLiveSource(API_URL) : null), []);
  const [state, dispatch] = useReducer(reduce, initialState);
  useEffect(() => (live ? live.subscribe(dispatch) : undefined), [live]);

  const recorded = RECORDED.find((r) => r.id === runId);
  const pins = useMemo(() => recorded?.pins ?? state.campaign?.inputPins ?? [], [recorded, state.campaign?.inputPins]);
  const trials = useMemo(() => recorded?.trials ?? fromTrials(state.trials, pins), [recorded, state.trials, pins]);
  const planner = recorded?.planner ?? state.campaign?.planner ?? "tpe";
  const liveRunning = !recorded && Boolean(state.campaign && ACTIVE.includes(state.campaign.status));
  const finished = recorded ? true : Boolean(state.campaign && !ACTIVE.includes(state.campaign.status));
  const profile = recorded?.profile ?? (state.fault?.blind ? null : state.fault?.profile) ?? null;
  const last = trials.length - 1;
  const [follow, setFollow] = useState(true);

  // A new run starts from the top and plays; a live campaign follows the newest trial until you take the controls.
  useEffect(() => {
    setAt(recorded ? -1 : last);
    setPlaying(Boolean(recorded));
    setFollow(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId]);
  useEffect(() => {
    if (!recorded && follow) setAt(last);
  }, [recorded, follow, last]);

  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      setAt((a) => {
        if (a >= last) {
          setPlaying(false);
          return a;
        }
        return a + 1;
      });
    }, 1000 / speed);
    return () => clearInterval(id);
  }, [playing, speed, last]);

  const trace: TraceState = useMemo(() => traceAt(pins, trials, at, planner, finished), [pins, trials, at, planner, finished]);
  const truth = useMemo(() => (showTruth && profile && trace.anchor ? truthSlices(profile, pins, trace.anchor) : null), [showTruth, profile, pins, trace.anchor]);
  const trial = at >= 0 ? trials[at] ?? null : null;
  // The same step, as the physical bench: the stepped test's voltages on the LEDs and its verdict on the output lamp.
  const benchChannels = useMemo(() => channelsForPins(pins as NanoPin[]), [pins]);
  const benchAll: Trial[] = useMemo(
    () =>
      trials.map((t, i) => ({
        id: i + 1,
        phase: t.phase,
        requested: Object.fromEntries(pins.map((p, k) => [p, codeVolts(t.codes[k] ?? 0)])),
        applied: null,
        output_working: t.fail === null ? null : !t.fail,
        outcome: t.fail === null ? null : t.fail ? "DUT_FAILURE" : "PASS",
        timestamp: "",
      })),
    [trials, pins],
  );
  const benchTrial: Trial | undefined = at >= 0 ? benchAll[at] : undefined;
  const piData = useMemo(
    () => buildPiData(benchAll, benchTrial, { status: playing ? "running" : "completed" }, { backend: "connected", pi: "unknown", nano: "connected" }, true),
    [benchAll, benchTrial, playing],
  );
  const failedAt = useMemo(() => trials.flatMap((t, i) => (t.fail ? [i] : [])), [trials]);
  const moveMs = reduced ? 0 : Math.round(Math.min(420, Math.max(70, (1000 / speed) * 0.8)));

  const take = (fn: () => void) => {
    setFollow(false);
    fn();
  };
  const go = (to: number) => take(() => setAt(Math.max(-1, Math.min(last, to))));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest("input, textarea, [role=radiogroup], [role=group]")) return;
      if (e.key === " ") {
        e.preventDefault();
        take(() => setPlaying((p) => !p && at < last));
      } else if (e.key === "ArrowRight") go(at + 1);
      else if (e.key === "ArrowLeft") go(at - 1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const edges = trace.lanes.reduce((n, l) => n + (l.low?.found != null ? 1 : 0) + (l.high?.found != null ? 1 : 0), 0);
  const readout = at < 0 ? "Ready" : `Trial ${at + 1} of ${trials.length} · ${stageLabel(trace.stage)}`;

  return (
    <main className="mx-auto flex max-w-[1240px] flex-col gap-5 p-4 md:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <Link href="/" className="flex items-center gap-1 text-body-medium text-(--accent-ink) underline-offset-4 hover:underline">
            <RiArrowLeftLine className="size-4" aria-hidden /> Dashboard
          </Link>
          <h1 className="text-title-2-semibold">How the search finds a fault</h1>
        </div>
        <ThemeToggle appearance="segmented" size="small" />
      </header>

      <p className="max-w-[78ch] text-body-regular text-text-secondary">
        The chip under test fails only for some combinations of input levels. The search first tries whole combinations until the output
        fails once. It then holds that failing point and moves one pin at a time, halving the gap each probe, to find exactly where each
        pin stops causing the failure. Step through a real run below.
      </p>

      <section className="flex flex-col gap-3 rounded-3xl border border-border-button-default bg-background-primary-default p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-body-medium text-text-secondary">Run</span>
          {API_URL ? (
            <RunButton active={runId === "live"} onClick={() => setRunId("live")}>
              Live campaign{state.campaign ? ` (${state.campaign.status})` : ""}
            </RunButton>
          ) : null}
          {RECORDED.map((r) => (
            <RunButton key={r.id} active={runId === r.id} onClick={() => setRunId(r.id)}>{r.title}</RunButton>
          ))}
        </div>
        {recorded ? (
          <p className="text-caption-1-medium text-text-secondary">
            Recorded from the backend search ({recorded.planner === "tpe" ? "TPE" : "random"}, seed {recorded.seed}) against the simulated Nano with
            the “{recorded.profile.label}” fault rule. Every probe is replayed exactly as it ran.
          </p>
        ) : (
          <p className="text-caption-1-medium text-text-secondary">
            {state.campaign ? `Following campaign ${state.campaign.id} as it runs.` : "No campaign yet. Start one on the dashboard and it appears here."}
            {state.fault?.blind ? " The fault rule is hidden (blind mode), so the true range is not shown." : ""}
          </p>
        )}
      </section>

      <Stepper trace={trace} pins={pins.length} edges={edges} planner={planner} onJump={(to) => go(to === "discovery" ? 0 : to === "boundary" ? Math.max(0, trials.findIndex((t) => t.phase === "boundary")) : last)} />

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="iso min-w-0" data-theme={dark ? undefined : "light"}>
          <Plate fig="Fig. 1" title="Edge-finding bench" hint="Space to play, arrows to step" readout={readout} keys={BENCH_KEYS}>
            <EdgeBench pins={pins} trace={trace} trial={trial} truth={truth} moveMs={moveMs} />
          </Plate>
        </div>

        <aside className="flex flex-col gap-3">
          <section className="flex flex-col gap-3 rounded-3xl border border-border-button-default bg-background-primary-default p-4">
            <h2 className="text-body-semibold">What is happening</h2>
            <p className="min-h-[4lh] lg:min-h-[8lh] text-body-regular" aria-live="polite">{trace.narration}</p>
            {trial ? (
              <p className="flex items-center gap-2 text-caption-1-medium text-text-secondary">
                Output pin:
                <Chip variant="caption" color={trial.fail === true ? "rose" : trial.fail === false ? "lime" : "neutral"}>
                  {trial.fail === true ? "dark (failure)" : trial.fail === false ? "lit (pass)" : "waiting"}
                </Chip>
              </p>
            ) : null}
          </section>
          <Found trace={trace} truth={truth} />
          {profile ? (
            <Switch isSelected={showTruth} onChange={setShowTruth}>Show the true fault rule</Switch>
          ) : null}
        </aside>
      </div>

      {planner === "tpe" ? <TpeView pins={pins} trials={trials} at={at} anchorAt={trace.anchorAt} truth={truth} dark={dark} /> : null}

      <BenchFigure
        trial={benchTrial}
        channels={benchChannels}
        outputPin="D10"
        canSelectOutputPin={false}
        onSelectOutputPin={() => {}}
        replaying={false}
        running={playing}
        flowWhenPaused
        piData={piData}
        onLive={() => take(() => setAt(last))}
        failedIds={failedAt.map((i) => i + 1)}
        onReview={(id) => go(id - 1)}
      />

      <section className="flex flex-col gap-3 rounded-3xl border border-border-button-default bg-background-primary-default p-4" aria-label="Playback">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="small" variant="secondary" iconOnly leadingIcon={RiSkipBackFill} aria-label="Back to the start" onClick={() => take(() => { setPlaying(false); setAt(-1); })} />
          <Button size="small" variant="secondary" iconOnly leadingIcon={RiArrowLeftSLine} aria-label="Previous trial" disabled={at < 0} onClick={() => go(at - 1)} />
          <Button size="small" iconOnly leadingIcon={playing ? RiPauseFill : RiPlayFill} aria-label={playing ? "Pause" : "Play"} disabled={!playing && at >= last} onClick={() => take(() => setPlaying((p) => !p))} />
          <Button size="small" variant="secondary" iconOnly leadingIcon={RiArrowRightSLine} aria-label="Next trial" disabled={at >= last} onClick={() => go(at + 1)} />
          <Button size="small" variant="secondary" iconOnly leadingIcon={RiSkipForwardFill} aria-label="Jump to the end" onClick={() => take(() => { setPlaying(false); setAt(last); })} />
          {trace.anchorAt !== null || firstFailure(trials) !== null ? (
            <Button size="small" variant="ghost" onClick={() => take(() => { setPlaying(false); setAt(firstFailure(trials)!); })}>First failure</Button>
          ) : null}
          {!recorded && !follow ? (
            <Button size="small" variant="ghost" onClick={() => { setPlaying(false); setFollow(true); }}>Follow live</Button>
          ) : null}
          <span className="ml-auto flex items-center gap-2 text-caption-1-medium text-text-secondary">
            Speed
            <SegmentedControl aria-label="Playback speed" selectedKeys={[String(speed)]} onSelectionChange={(k) => setSpeed(Number([...k][0]) as (typeof SPEEDS)[number])}>
              {SPEEDS.map((s) => <SegmentedControlItem key={s} id={String(s)}>{s}/s</SegmentedControlItem>)}
            </SegmentedControl>
          </span>
        </div>
        <PhaseStrip trials={trials} at={at} anchorAt={firstFailure(trials)} />
        <input
          type="range"
          className="ab-scrub w-full"
          min={-1}
          max={Math.max(last, 0)}
          value={at}
          onChange={(e) => go(Number(e.target.value))}
          aria-label="Trial"
          aria-valuetext={readout}
        />
        {liveRunning ? <p className="text-caption-1-medium text-text-secondary">Live: new trials arrive as the bench answers.</p> : null}
      </section>
    </main>
  );
}

function RunButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cx(
        "rounded-full border px-3 py-1 text-body-medium outline-offset-2 transition-colors focus-visible:outline-2 focus-visible:outline-accent-500",
        active ? "border-accent-500 bg-accent-500 text-text-white" : "border-border-button-default text-text-primary hover:bg-background-secondary-default",
      )}
    >
      {children}
    </button>
  );
}

const firstFailure = (trials: readonly TraceTrial[]) => {
  const i = trials.findIndex((t) => t.fail === true);
  return i < 0 ? null : i;
};

function PhaseStrip({ trials, at, anchorAt }: { trials: readonly TraceTrial[]; at: number; anchorAt: number | null }) {
  if (!trials.length) return null;
  const pct = (i: number) => `${((i + 0.5) / trials.length) * 100}%`;
  return (
    <div className="relative h-3 overflow-hidden rounded-full bg-background-secondary-default" aria-hidden>
      {anchorAt !== null ? (
        <>
          <div className="absolute inset-y-0 left-0 bg-border-button-default" style={{ width: pct(anchorAt) }} />
          <div className="absolute inset-y-0 right-0 bg-accent-500/40" style={{ left: pct(anchorAt) }} />
          <div className="absolute inset-y-0 w-1 -translate-x-1/2 bg-chart-5" style={{ left: pct(anchorAt) }} />
        </>
      ) : (
        <div className="absolute inset-0 bg-border-button-default" />
      )}
      {at >= 0 ? <div className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-text-primary" style={{ left: pct(at) }} /> : null}
    </div>
  );
}
