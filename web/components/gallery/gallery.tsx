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
  { key: "region", title: "What makes it fail", items: [
    entry("Failing voltage range of each LED", "Each red bar spans the voltages that fail, on a 0 to 3.3 V scale.", (r) => <RangeBars run={r} />, "MUI Premium"),
    entry("Failing ranges on one dial", "One ring per LED, clockwise from 0 V. Red fails, grey passes.", (r) => <RangeRings run={r} />, "MUI Premium"),
    entry("Fault edges against a typical passing test", "Red is the upper edge of the failing range, green the lower, grey the average pass.", (r) => <FailRadar run={r} />),
    entry("How rare is it for all four to be in range?", "Each step keeps only tests with one more LED inside its range. The last step fails.", (r) => <AndFunnel run={r} />, "MUI Pro"),
    entry("Which combinations of LEDs fail?", "Dots show which LEDs were in range. Only the column with all four turns red.", (r) => <UpSet run={r} />),
    entry("How much of the input space does each LED rule out?", "Grey steps are ruled out. The red bar is the share that still fails.", (r) => <SpaceWaterfall run={r} />),
    entry("Exactly where each range starts and ends", "Eight edges, one PWM code per square. Red failed, grey passed, empty was not probed.", (r) => <EdgeZoom run={r} />),
    entry("Which low or high corners fail most?", "Each tile is a low/high mix of the four LEDs. Bigger means more tests, redder means more failures.", (r) => <Treemap run={r} />),
    entry("Failure share around the voltage circle", "Voltage runs around, failure share runs outward. Bands with under 3 tests show 0.", (r) => <PolarShare run={r} />, "MUI Premium"),
  ] },
  { key: "space", title: "Where the tests landed", items: [
    entry("Every LED pair at a glance", "Six pair plots with each LED's histogram. Red dots failed.", (r) => <Matrix run={r} />),
    entry("Failure share for a pair of LEDs", "Redder cells failed more often. Pick the pair above the chart.", (r) => <PairHeatmap run={r} />, "MUI Pro"),
    entry("Failure share, and how much evidence backs it", "Colour is failure share, bubble size is the number of tests.", (r) => <BubbleGrid run={r} />),
    entry("Where failures cluster", "Redder hexagons failed more often.", (r) => <Hexbin run={r} />),
    entry("All four voltages of every test", "One line per test. Red lines failed.", (r) => <ParallelAxes run={r} />),
    entry("Which voltages make failure likely?", "One curve per LED. Higher means more tests at that voltage failed.", (r) => <ShareByLevel run={r} />),
    entry("Passes and failures at each voltage", "Bars count tests per voltage band.", (r) => <Histogram run={r} />),
    entry("Do failing tests use different voltages?", "Passing levels on the left, failing on the right. Wider means more tests.", (r) => <Violins run={r} />),
    entry("Typical passing and failing voltage", "Line is the median, box the middle half.", (r) => <BoxPlot run={r} />),
    entry("Every voltage tried", "One dot per test per LED.", (r) => <Beeswarm run={r} />),
    entry("Four LEDs flattened to one plane", "Each dot is pulled toward the LEDs with the highest voltage.", (r) => <RadViz run={r} />, "Experimental"),
    entry("Each test drawn as a wave", "Tests with similar voltages make similar curves.", (r) => <Andrews run={r} />, "Experimental"),
  ] },
  { key: "time", title: "How the search went", items: [
    entry("Failures found: adaptive against random", "One run of each. Drag the slider to zoom.", () => <ZoomCurve />, "MUI Pro", true),
    entry("Every test in order", "One square per test, shaded by phase. Red failed.", (r) => <TestWaffle run={r} />),
    entry("Voltages the planner tried, test by test", "Watch the points gather where failures are.", (r) => <LevelsOverTime run={r} />),
    entry("How the tried voltages shift over time", "One ridge per block of tests.", (r) => <Ridgeline run={r} />),
    entry("Where the testing effort went", "Band thickness is the number of tests at that voltage level.", (r) => <Stream run={r} />),
    entry("How often each LED was in its failing range", "Darker means more of the recent tests were inside the range.", (r) => <Horizon run={r} />),
    entry("Is the search finding more failures?", "Share of the last 20 tests that failed.", (r) => <RollingRate run={r} />),
    entry("How sure are we of the failure share?", "The band narrows as random tests add up.", (r) => <Confidence run={r} />),
    entry("Voltage trace of each LED", "A compact line per LED, in test order.", (r) => <Sparks run={r} />),
    entry("Voltage spread per 10 tests", "First, highest, lowest and last voltage in each block.", (r) => <Candles run={r} />, "MUI Premium"),
  ] },
  { key: "planners", title: "Adaptive against random", items: [
    entry("Which planner finds more failures?", "Median over 30 seeds each, with the spread as a band.", () => <Bands />, undefined, true),
    entry("When each run hit a failure", "One row per seed, one mark per failure.", () => <Barcode />, undefined, true),
    entry("Failures per run, by planner", "Line is the median, box the middle half.", () => <SeedBox />, undefined, true),
    entry("Adaptive minus random, seed by seed", "The line joins both planners on the same seed.", () => <Dumbbell />, undefined, true),
    entry("Hit rate while exploring and while searching", "Both start level, then the adaptive planner pulls ahead.", () => <Slope />, undefined, true),
    entry("How soon does a run find a new failure?", "Share of runs that had found one by each test.", () => <Survival />, undefined, true),
  ] },
  { key: "campaign", title: "Campaign and hardware", items: [
    entry("What one test puts on the Nano's pins", "Pulse width of each pin.", (r) => <Scope run={r} />),
    entry("Campaign progress", "Budget used, replays, edges measured and probe cost.", (r) => <Gauges run={r} />),
    entry("Planner results against random testing", "The marker is what random testing would give.", (r) => <Bullets run={r} />),
    entry("Where the tests went and how they ended", "Width is the number of tests.", (r) => <PhaseSankey run={r} />, "MUI Pro"),
    entry("Results inside each phase", "Phases on the inner ring, pass or fail outside.", (r) => <Sunburst run={r} />),
    entry("The failure share as 100 squares", "Red squares out of 100.", (r) => <DotWaffle run={r} />),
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

const WIDE = new Set(["Every LED pair at a glance", "When each run hit a failure"]);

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
            <h1 className="text-display-4-semibold">Chart gallery</h1>
            <p className="text-body-regular text-text-secondary">{COUNT} views of one ChipCheck campaign. Mark each Keep or Drop, then send the line below.</p>
          </div>
          <div className="flex items-center gap-3">
            <Link href="/" className="text-body-medium text-(--accent-ink) underline underline-offset-4">Back to dashboard</Link>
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
          <nav aria-label="Sections" className="flex flex-wrap gap-x-4 gap-y-1 text-body-medium whitespace-nowrap text-text-secondary">
            {NUMBERED.map((s) => <a key={s.key} href={`#${s.key}`} className="hover:text-text-primary">{s.title} ({s.items.length})</a>)}
          </nav>
          <p className="text-caption-1-medium text-text-secondary select-all">Keep: {list("keep")}. Drop: {list("drop")}.</p>
        </div>

        <p className="text-caption-1-medium text-text-secondary">
          Recorded from the real planner and the backend&apos;s mock Nano, not from hardware. {runKey === "site" && "This run has almost no search tests, so most charts of search tests are nearly empty: that is what the default setting gives them. "}
          &quot;Adaptive against random&quot; always shows its own 30 seeds.
        </p>

        {NUMBERED.map((s) => (
          <section key={s.key} id={s.key} aria-label={s.title} className="flex scroll-mt-36 flex-col gap-3">
            <h2 className="mt-4 border-l-4 border-accent-500 pl-3 text-title-1-semibold">{s.title}</h2>
            <div className="grid items-start gap-4 xl:grid-cols-2">
              {s.items.map((item) => (
                <article key={item.id} id={item.id} className={cx("flex min-w-0 flex-col gap-3 rounded-3xl border bg-background-primary-default p-5", WIDE.has(item.title) && "xl:col-span-2", votes[item.id] === "keep" ? "border-accent-500" : "border-border-button-default", votes[item.id] === "drop" && "opacity-50")}>
                  <header className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <h3 className="text-headline-semibold"><span className="mr-2 font-mono text-caption-1-medium text-(--accent-ink)">{item.id}</span>{item.title}{item.tag && <span className="ml-2 rounded-md bg-background-secondary-default px-1.5 py-0.5 text-caption-1-medium text-text-secondary">{item.tag}</span>}</h3>
                      <p className="mt-0.5 text-body-regular text-text-secondary">{item.shows}</p>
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
