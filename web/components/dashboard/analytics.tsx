"use client";

import { CHANNELS, V_MAX, type Region, type Trial } from "@/lib/contract";
import { anchorOf, isFail, isJudged, isSearch, probeAxis, stats } from "@/lib/stats";
import { cx } from "@/utils/cx";
import { Panel } from "./panel";

export function FaultWindow({ trials, regions, selected }: { trials: Trial[]; regions: Region[]; selected: Trial | undefined }) {
  const { windows, final } = stats(trials, regions);
  const anchor = anchorOf(trials);
  // An edge probe moves one LED with the others held, so it is drawn only on that LED's row.
  const probes = trials.filter((t) => isJudged(t) && t.phase === "boundary").map((t) => ({ t, axis: probeAxis(t, anchor) }));
  const pct = (v: number) => `${(v / V_MAX) * 100}%`;
  const search = trials.filter((t) => isSearch(t) && isJudged(t));
  return (
    <Panel
      title="Which levels turn the output LED off"
      action={
        <div className="flex flex-wrap gap-4 text-caption-1-medium text-text-secondary">
          <span className="flex items-center gap-1.5"><span className="h-3 w-0.5 bg-foreground-icon-tertiary" />Passed (top)</span>
          <span className="flex items-center gap-1.5"><span className="h-3 w-0.5 bg-text-error-primary" />Failed (bottom)</span>
          <span className="flex items-center gap-1.5"><span className="h-3 w-5 rounded-sm border border-text-error-primary bg-background-secondary-default" />Failing range</span>
        </div>
      }
    >
      <ul className="flex flex-col gap-4">
        {CHANNELS.map((channel) => {
          const w = windows.find((x) => x.key === channel.key && x.probed);
          const edge = (v: number, measured: boolean) => `${measured ? "" : "~"}${v.toFixed(2)}`;
          return (
            <li key={channel.key} className="grid gap-x-4 gap-y-1 sm:grid-cols-[7rem_minmax(0,1fr)_11rem] sm:items-center">
              <p className="flex items-center gap-2 text-body-medium">
                <span aria-hidden className="size-2.5 rounded-full" style={{ background: channel.color }} />
                {channel.name} {channel.pin}
              </p>
              <div className="relative h-10 rounded-lg bg-background-secondary-default" role="img" aria-label={w ? `${channel.name} fails from ${w.low.toFixed(2)} to ${w.high.toFixed(2)}` : `${channel.name}: range not measured`}>
                {w && (
                  <span
                    className="absolute inset-y-0 border-x-2 border-text-error-primary transition-[left,width] duration-500 ease-out"
                    style={{ left: pct(w.low), width: pct(w.high - w.low), borderLeftStyle: w.lowMeasured ? "solid" : "dashed", borderRightStyle: w.highMeasured ? "solid" : "dashed", background: "color-mix(in srgb, var(--color-text-error-primary) 16%, transparent)" }}
                  />
                )}
                {probes.filter((p) => p.axis === CHANNELS.indexOf(channel)).map(({ t }) => (
                  <span key={`p${t.id}`} className={cx("absolute h-2 w-px", isFail(t) ? "bottom-2 bg-text-error-primary" : "top-2 bg-foreground-icon-tertiary")} style={{ left: pct(t.requested[channel.key]), opacity: 0.55 }} />
                ))}
                {search.map((t) => (
                  <span key={t.id} className={cx("absolute h-3 w-0.5 animate-tick rounded-full", isFail(t) ? "bottom-1.5 bg-text-error-primary" : "top-1.5 bg-foreground-icon-tertiary")} style={{ left: pct(t.requested[channel.key]) }} />
                ))}
                {selected && <span className="absolute -inset-y-1 w-0.5 bg-text-primary transition-[left] duration-300 ease-out" style={{ left: pct(selected.requested[channel.key]) }} />}
              </div>
              <p className="text-body-medium tabular-nums sm:text-right">
                {w ? `${edge(w.low, w.lowMeasured)} to ${edge(w.high, w.highMeasured)} V` : <span className="text-text-tertiary">{windows.length ? "Edges not probed yet" : "No failure yet"}</span>}
              </p>
            </li>
          );
        })}
      </ul>
      <p className="text-caption-1-medium text-text-secondary">
        Levels run from 0 to {V_MAX} V on the contract scale. Tall ticks are search tests, short ticks edge probes. {final ? "Ranges are the final localized region of the run." : "Ranges hold the other LEDs at the first failing test; ~ marks an edge not yet bracketed by a pass."} The black line is the test shown on the bench.
      </p>
    </Panel>
  );
}
