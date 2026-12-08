"use client";

import Link from "next/link";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { ThemeToggle } from "@/components/application/theme/theme-toggle";
import { SegmentedControl, SegmentedControlItem } from "@/components/base/segmented-control/segmented-control";
import { ChartTheme } from "@/components/charts/chart-theme";
import { cx } from "@/utils/cx";
import { RUNS, type Run, type RunKey } from "./data";
import { Bullets, DotWaffle, Gauges, PhaseSankey, Scope, Sunburst } from "./flow";
import { Lazy } from "./kit";
import { Bands, Barcode, Dumbbell, SeedBox, Slope, Survival } from "./planners";
import { AndFunnel, EdgeZoom, FailRadar, PolarShare, RangeBars, RangeRings, SpaceWaterfall, Treemap, UpSet } from "./region";
import { Andrews, Beeswarm, BoxPlot, BubbleGrid, Hexbin, Histogram, Matrix, PairHeatmap, ParallelAxes, RadViz, ShareByLevel, Violins } from "./space";
import { Candles, Confidence, Horizon, LevelsOverTime, Ridgeline, RollingRate, Sparks, Stream, TestWaffle, ZoomCurve } from "./time";

interface Entry { id: string; title: string; shows: string; chart: (run: Run) => ReactNode; tag?: "MUI Pro" | "MUI Premium" | "Experimental"; fixed?: boolean }
const entry = (title: string, shows: string, chart: Entry["chart"], tag?: Entry["tag"], fixed?: boolean) => ({ title, shows, chart, tag, fixed });

const SECTIONS: { key: string; title: string; items: ReturnType<typeof entry>[] }[] = [
  { key: "region", title: "What breaks it", items: [
    entry("Failing range bars", "The measured failing level range of each LED.", (r) => <RangeBars run={r} />, "MUI Premium"),
    entry("Range rings", "The same ranges as arcs of the 0 to 3.3 V scale.", (r) => <RangeRings run={r} />, "MUI Premium"),
    entry("Fault radar", "Upper and lower edge of the region against the average passing test.", (r) => <FailRadar run={r} />),
    entry("All-four funnel", "How few tests have every LED in range at once. That is the fault.", (r) => <AndFunnel run={r} />, "MUI Pro"),
    entry("UpSet plot", "Every combination of LEDs in range: only all four together fails.", (r) => <UpSet run={r} />),
    entry("Input space waterfall", "How much of the space each LED's range rules out.", (r) => <SpaceWaterfall run={r} />),
    entry("Edge close-ups", "The eight edges code by code, from the probes.", (r) => <EdgeZoom run={r} />),
    entry("Corner treemap", "The 16 low/high corners: size is tests, colour is failure share.", (r) => <Treemap run={r} />),
    entry("Polar failure share", "Failure share by level, with level running around the circle. Bands with under 3 tests show 0.", (r) => <PolarShare run={r} />, "MUI Premium"),
  ] },
  { key: "space", title: "Where tests landed", items: [
    entry("Scatter matrix", "All six pin pairs at once, with each pin's histogram.", (r) => <Matrix run={r} />),
    entry("Failure heatmap", "Failure share for each level cell of a pin pair.", (r) => <PairHeatmap run={r} />, "MUI Pro"),
    entry("Bubble grid", "Like the heatmap, but bubble size shows how many tests back each cell.", (r) => <BubbleGrid run={r} />),
    entry("Hexbin", "Failure share in hexagonal cells.", (r) => <Hexbin run={r} />),
    entry("Parallel coordinates", "Each test as one line through its four levels.", (r) => <ParallelAxes run={r} />),
    entry("Failure share by level", "One curve per LED: where its level makes failure likely.", (r) => <ShareByLevel run={r} />),
    entry("Level histogram", "Passes and failures per level band.", (r) => <Histogram run={r} />),
    entry("Violin plot", "Shape of passing (left) against failing (right) levels.", (r) => <Violins run={r} />),
    entry("Box plot", "Median and quartiles of passing and failing levels.", (r) => <BoxPlot run={r} />),
    entry("Beeswarm", "Every tested level as its own dot.", (r) => <Beeswarm run={r} />),
    entry("RadViz", "Four dimensions flattened: each LED pulls the dot toward itself.", (r) => <RadViz run={r} />, "Experimental"),
    entry("Andrews curves", "Each test as a wave built from its four levels.", (r) => <Andrews run={r} />, "Experimental"),
  ] },
  { key: "time", title: "How the search went", items: [
    entry("Failures over time, zoomable", "Adaptive against random in one run each. Drag the slider to zoom.", () => <ZoomCurve />, "MUI Pro", true),
    entry("Test waffle", "Every test in order, coloured by phase and result.", (r) => <TestWaffle run={r} />),
    entry("Levels over time", "Which levels the planner tried, test by test.", (r) => <LevelsOverTime run={r} />),
    entry("Ridgeline", "How the tried levels shift block by block.", (r) => <Ridgeline run={r} />),
    entry("Streamgraph", "Tests per level band over time.", (r) => <Stream run={r} />),
    entry("Horizon chart", "How often each LED was inside its failing range, over time.", (r) => <Horizon run={r} />),
    entry("Rolling failure rate", "Share of the last 20 tests that failed.", (r) => <RollingRate run={r} />),
    entry("Estimate with confidence band", "The failure share narrowing as random tests add up.", (r) => <Confidence run={r} />),
    entry("Level sparklines", "A compact trace of each LED's tried levels.", (r) => <Sparks run={r} />),
    entry("Level candlesticks", "Per 10 tests: first, highest, lowest and last level tried.", (r) => <Candles run={r} />, "MUI Premium"),
  ] },
  { key: "planners", title: "Adaptive vs random", items: [
    entry("Median with spread", "Failures found over tests, across 30 seeds each.", () => <Bands />, undefined, true),
    entry("Barcode of all runs", "Every test of every seed: where failures cluster.", () => <Barcode />, undefined, true),
    entry("Box plot per planner", "Spread of failures found per run.", () => <SeedBox />, undefined, true),
    entry("Dumbbell per seed", "The gap between the planners, seed by seed.", () => <Dumbbell />, undefined, true),
    entry("Hit rate slope", "Same while exploring, then the planner pulls away.", () => <Slope />, undefined, true),
    entry("Time to first new failure", "Share of runs that had found one by each test.", () => <Survival />, undefined, true),
  ] },
  { key: "campaign", title: "Campaign and hardware", items: [
    entry("PWM scope", "What one test puts on the Nano's pins.", (r) => <Scope run={r} />),
    entry("Progress gauges", "Budget, replays, edges and probe cost.", (r) => <Gauges run={r} />),
    entry("Bullet charts", "Planner results against what random testing would give.", (r) => <Bullets run={r} />),
    entry("Test flow (Sankey)", "Which phases the tests went to and how they ended.", (r) => <PhaseSankey run={r} />, "MUI Pro"),
    entry("Phase sunburst", "Phases inside, results outside.", (r) => <Sunburst run={r} />),
    entry("100-square waffle", "The failure rate as squares you can count.", (r) => <DotWaffle run={r} />),
  ] },
];

// Stable numbers, so "keep 3, drop 12" always means the same chart.
const NUMBERED = SECTIONS.reduce<{ key: string; title: string; items: Entry[] }[]>((acc, s) => {
  const start = acc.reduce((n, x) => n + x.items.length, 0);
  return [...acc, { ...s, items: s.items.map((item, i) => ({ ...item, id: `V${String(start + i + 1).padStart(2, "0")}` })) }];
}, []);
const COUNT = NUMBERED.reduce((n, s) => n + s.items.length, 0);

type Votes = Record<string, "keep" | "drop">;
const KEY = "chipcheck:gallery-votes";
const listeners = new Set<() => void>();
const read = () => { try { return localStorage.getItem(KEY) ?? "{}"; } catch { return "{}"; } };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

function useVotes() {
  const votes = JSON.parse(useSyncExternalStore(subscribe, read, () => "{}")) as Votes;
  const vote = (id: string, v: "keep" | "drop") => {
    const next = { ...votes };
    if (next[id] === v) delete next[id]; else next[id] = v;
    try { localStorage.setItem(KEY, JSON.stringify(next)); } catch {}
    listeners.forEach((l) => l());
  };
  return [votes, vote] as const;
}

const WIDE = new Set(["Scatter matrix", "Barcode of all runs"]);

export function Gallery() {
  const [runKey, setRunKey] = useState<RunKey>("tpe");
  const [votes, vote] = useVotes();
  const run = RUNS[runKey];
  const list = (v: "keep" | "drop") => Object.keys(votes).filter((k) => votes[k] === v).sort().join(", ") || "none";

  return (
    <ChartTheme>
      <main className="mx-auto flex max-w-[1400px] flex-col gap-6 p-4 md:p-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-title-2-medium">Chart gallery</h1>
            <p className="text-body-regular text-text-secondary">{COUNT} ways to show a ChipCheck campaign. Mark each Keep or Drop, then send me the line below.</p>
          </div>
          <div className="flex items-center gap-3">
            <Link href="/" className="text-body-medium text-accent-500 underline">Back to dashboard</Link>
            <ThemeToggle appearance="segmented" size="small" />
          </div>
        </header>

        <div className="sticky top-0 z-10 -mx-4 flex flex-col gap-2 border-b border-border-table bg-background-full px-4 py-3 md:-mx-6 md:px-6">
          <div className="max-w-full overflow-x-auto">
            <SegmentedControl aria-label="Campaign shown" className="self-start" selectedKeys={[runKey]} onSelectionChange={(k) => setRunKey([...k][0] as RunKey)}>
              <SegmentedControlItem id="tpe">Adaptive run, 200 tests</SegmentedControlItem>
              <SegmentedControlItem id="random">Random run, 200 tests</SegmentedControlItem>
              <SegmentedControlItem id="site">Site default (stops at first failure)</SegmentedControlItem>
            </SegmentedControl>
          </div>
          <nav aria-label="Sections" className="flex gap-4 overflow-x-auto text-body-medium whitespace-nowrap text-text-secondary">
            {NUMBERED.map((s) => <a key={s.key} href={`#${s.key}`} className="hover:text-text-primary">{s.title} ({s.items.length})</a>)}
          </nav>
          <p className="text-caption-1-medium text-text-secondary select-all">Keep: {list("keep")}. Drop: {list("drop")}.</p>
        </div>

        <p className="text-caption-1-medium text-text-secondary">
          Recorded from the real planner and the backend&apos;s mock Nano, not from hardware. {runKey === "site" && "This run has almost no search tests, so most charts of search tests are nearly empty: that is what the default setting gives them. "}
          &quot;Adaptive vs random&quot; always shows its own 30 seeds.
        </p>

        {NUMBERED.map((s) => (
          <section key={s.key} id={s.key} aria-label={s.title} className="flex scroll-mt-36 flex-col gap-3">
            <h2 className="text-headline-medium">{s.title}</h2>
            <div className="grid items-start gap-4 xl:grid-cols-2">
              {s.items.map((item) => (
                <article key={item.id} id={item.id} className={cx("flex min-w-0 flex-col gap-3 rounded-3xl border bg-background-primary-default p-5", WIDE.has(item.title) && "xl:col-span-2", votes[item.id] === "keep" ? "border-accent-500" : "border-border-button-default", votes[item.id] === "drop" && "opacity-50")}>
                  <header className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <h3 className="text-body-medium"><span className="text-accent-500 tabular-nums">{item.id}</span> {item.title}{item.tag && <span className="ml-2 rounded-md bg-background-secondary-default px-1.5 py-0.5 text-caption-1-medium text-text-secondary">{item.tag}</span>}</h3>
                      <p className="text-caption-1-medium text-text-secondary">{item.shows}</p>
                    </div>
                    <div className="flex gap-1">
                      {(["keep", "drop"] as const).map((v) => (
                        <button key={v} type="button" aria-pressed={votes[item.id] === v} onClick={() => vote(item.id, v)} className={cx("cursor-pointer rounded-lg border border-border-button-default px-2.5 py-1 text-caption-1-medium capitalize", v === "keep" ? "aria-pressed:bg-accent-500 aria-pressed:text-text-white" : "aria-pressed:bg-text-error-primary aria-pressed:text-text-white")}>{v}</button>
                      ))}
                    </div>
                  </header>
                  <Lazy key={item.fixed ? "fixed" : runKey}>{item.chart(run)}</Lazy>
                </article>
              ))}
            </div>
          </section>
        ))}
      </main>
    </ChartTheme>
  );
}
