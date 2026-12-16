"use client";

import "@/components/iso/iso.css";
import "./algorithm.css";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { RiArrowLeftSLine, RiArrowRightLine, RiArrowRightSLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { Chip } from "@/components/base/badges/chip";
import { ACTIVE, type Campaign, type ChannelDef, type FaultState, type Trial } from "@/lib/contract";
import { fromTrials, traceAt, truthSlices } from "@/lib/algorithm-trace";
import { useDark } from "@/components/charts/chart-theme";
import { EdgeBench, stageLabel } from "./edge-bench";
import { cx } from "@/utils/cx";
import { Found, Stepper, type Jump } from "./panels";

interface Props {
  trials: Trial[];
  campaign: Campaign | null;
  channels: readonly ChannelDef[];
  fault: FaultState | null;
  /** The browser simulation searches at random, so its narration must not mention TPE. */
  simulated: boolean;
  /** A trial picked elsewhere on the dashboard; the scene shows the search as it was at that trial. */
  selected?: Trial;
  onLive: () => void;
  /** Show a test on the whole dashboard, the 3D bench included. */
  onSelect: (id: number) => void;
}

function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const q = window.matchMedia("(prefers-reduced-motion: reduce)");
    const on = () => setReduced(q.matches);
    on();
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);
  return reduced;
}

/** The search, live: the same trace model as /algorithm, fed by the dashboard's own trial stream. */
export function SearchLive({ trials, campaign, channels, fault, simulated, selected, onLive, onSelect }: Props) {
  const reduced = useReducedMotion();
  const pins = useMemo(() => channels.map((c) => c.key as string), [channels]);
  const dark = useDark();
  const traced = useMemo(() => fromTrials(trials, pins), [trials, pins]);
  const picked = selected ? trials.findIndex((t) => t.id === selected.id) : -1;
  const at = picked >= 0 ? picked : traced.length - 1;
  const planner = simulated ? "random" : (campaign?.planner ?? "tpe");
  const finished = Boolean(campaign && !ACTIVE.includes(campaign.status));
  const trace = useMemo(() => traceAt(pins, traced, at, planner, finished), [pins, traced, at, planner, finished]);
  const profile = fault && !fault.blind ? fault.profile : null;
  const truth = useMemo(() => (profile && trace.anchor ? truthSlices(profile, pins, trace.anchor) : null), [profile, pins, trace.anchor]);
  const trial = at >= 0 ? (traced[at] ?? null) : null;
  const go = (to: number) => { const t = trials[Math.max(0, Math.min(trials.length - 1, to))]; if (t) onSelect(t.id); };
  const jump = (to: Jump) => {
    const first = (pred: (t: Trial) => boolean) => trials.findIndex(pred);
    const i = to === "discovery" ? 0 : to === "boundary" ? first((t) => t.phase === "boundary") : trials.length - 1;
    go(i < 0 ? (trace.anchorAt ?? 0) : i);
  };
  const edges = trace.lanes.reduce((n, l) => n + (l.low?.found != null ? 1 : 0) + (l.high?.found != null ? 1 : 0), 0);

  const legend: [string, string][] = [
    ["bg-[#d4453a]", "Failing range"],
    ["bg-text-primary", "Level this pin gets"],
    ["bg-foreground-icon-tertiary", "Closest known pass"],
  ];
  return (
    <section className="flex flex-col gap-2.5 rounded-3xl border border-border-button-default bg-background-primary-default p-3 sm:p-4" aria-label="The search, live">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-headline-semibold">The search, live</h2>
          <Chip variant="caption" color={trace.stage === "done" ? "lime" : trace.stage === "idle" ? "neutral" : "cyan"}>{stageLabel(trace.stage)}</Chip>
          {picked >= 0 ? <Chip variant="caption" color="yellow">Replaying test {at + 1}</Chip> : null}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1" role="group" aria-label="Step through tests">
            <Button size="small" variant="secondary" iconOnly leadingIcon={RiArrowLeftSLine} aria-label="Previous test" disabled={at <= 0} onClick={() => go(at - 1)} />
            <span className="min-w-20 text-center text-caption-1-medium tabular-nums text-text-secondary">{trials.length ? `Test ${at + 1} of ${trials.length}` : "No tests yet"}</span>
            <Button size="small" variant="secondary" iconOnly leadingIcon={RiArrowRightSLine} aria-label="Next test" disabled={at >= trials.length - 1} onClick={() => go(at + 1)} />
          </div>
          {picked >= 0 ? <Button size="small" variant="secondary" onClick={onLive}>Back to live</Button> : null}
          <Link href="/algorithm" className="flex items-center gap-1 text-caption-1-medium text-(--accent-ink) underline-offset-4 hover:underline">
            Recorded run <RiArrowRightLine className="size-3.5" aria-hidden />
          </Link>
        </div>
      </div>
      <Stepper compact trace={trace} pins={pins.length} edges={edges} planner={planner} onJump={trials.length ? jump : undefined} />
      <div className="grid items-stretch gap-2.5 lg:h-[22rem] lg:grid-cols-[minmax(0,1fr)_17rem]">
        <div className="iso flex min-h-[18rem] min-w-0 flex-col justify-center rounded-2xl bg-background-secondary-default p-2" data-theme={dark ? undefined : "light"}>
          <div className="[&_svg]:mx-auto [&_svg]:max-h-[19rem] [&_svg]:w-full">
            <EdgeBench pins={pins} trace={trace} trial={trial} truth={truth} moveMs={reduced ? 0 : 160} />
          </div>
          <ul className="flex flex-wrap justify-center gap-x-4 gap-y-1 px-2 pt-1 text-caption-1-medium text-text-secondary">
            {legend.map(([tone, label]) => <li key={label} className="flex items-center gap-1.5"><span aria-hidden className={cx("h-1.5 w-4 rounded-full", tone)} />{label}</li>)}
            {truth ? <li className="flex items-center gap-1.5"><span aria-hidden className="w-4 border-t border-dashed border-text-secondary" />True rule</li> : null}
          </ul>
        </div>
        <div className="flex min-h-0 flex-col gap-2.5">
          <div className="flex min-h-[9.5rem] shrink-0 flex-col gap-2 rounded-2xl bg-background-secondary-default p-3">
            <p className="text-body-regular" aria-live="polite">{trace.narration}</p>
            {trial ? (
              <p className="flex items-center gap-2 text-caption-1-medium text-text-secondary">
                Output:
                <Chip variant="caption" color={trial.fail === true ? "rose" : trial.fail === false ? "lime" : "neutral"}>
                  {trial.fail === true ? "dark (failure)" : trial.fail === false ? "lit (pass)" : "waiting"}
                </Chip>
              </p>
            ) : null}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto rounded-3xl"><Found trace={trace} truth={truth} /></div>
        </div>
      </div>
    </section>
  );
}
