"use client";

import { V_MAX, type ChannelDef, type Region, type Trial } from "@/lib/contract";
import { anchorOf, isFail, isJudged, isSearch, probeAxis, stats } from "@/lib/stats";
import { cx } from "@/utils/cx";
import { Panel } from "./panel";

export function FaultWindow({
  trials,
  regions,
  channels,
  selected,
}: {
  trials: Trial[];
  regions: Region[];
  channels: readonly ChannelDef[];
  selected: Trial | undefined;
}) {
  const { windows, final } = stats(trials, regions, channels);
  const anchor = anchorOf(trials);
  const probes = trials
    .filter((t) => isJudged(t) && t.phase === "boundary")
    .map((t) => ({ t, axis: probeAxis(t, anchor, channels) }));
  const pct = (v: number) => `${(Math.min(Math.max(v, 0), V_MAX) / V_MAX) * 100}%`;
  const search = trials.filter((t) => isSearch(t) && isJudged(t));

  return (
    <Panel
      title={`Which levels turn the testing pin off (${channels.length} inputs)`}
      action={
        <div className="flex flex-wrap gap-4 text-caption-1-medium text-text-secondary">
          <span className="flex items-center gap-1.5"><span className="h-3 w-0.5 bg-foreground-icon-tertiary" />Passed (top)</span>
          <span className="flex items-center gap-1.5"><span className="h-3 w-0.5 bg-text-error-primary" />Failed (bottom)</span>
          <span className="flex items-center gap-1.5"><span className="h-3 w-5 rounded-sm border border-text-error-primary bg-background-secondary-default" />Failing range</span>
        </div>
      }
    >
      <ul className="grid grid-cols-1 gap-x-6 gap-y-3 lg:grid-cols-2">
        {channels.map((channel, chIndex) => {
          const w = windows.find((x) => x.key === channel.key && x.probed);
          const edge = (v: number, measured: boolean) => `${measured ? "" : "~"}${v.toFixed(2)}`;
          return (
            <li key={channel.key} className="grid gap-x-3 gap-y-1 sm:grid-cols-[4.5rem_minmax(0,1fr)_9.5rem] sm:items-center">
              <p className="flex items-center gap-2 font-mono text-body-medium">
                <span aria-hidden className="size-2.5 rounded-full" style={{ background: channel.color }} />
                {channel.pin}
              </p>
              <div
                className="relative h-9 rounded-lg bg-background-secondary-default"
                role="img"
                aria-label={w ? `${channel.pin} fails from ${w.low.toFixed(2)} to ${w.high.toFixed(2)}` : `${channel.pin}: range not measured`}
              >
                {w && (
                  <span
                    className="absolute inset-y-0 border-x-2 border-text-error-primary transition-[left,width] duration-500 ease-out"
                    style={{
                      left: pct(w.low),
                      width: pct(w.high - w.low),
                      borderLeftStyle: w.lowMeasured ? "solid" : "dashed",
                      borderRightStyle: w.highMeasured ? "solid" : "dashed",
                      background: "color-mix(in srgb, var(--color-text-error-primary) 16%, transparent)",
                    }}
                  />
                )}
                {probes.filter((p) => p.axis === chIndex).map(({ t }) => (
                  <span
                    key={`p${t.id}`}
                    className={cx("absolute h-2 w-px", isFail(t) ? "bottom-1.5 bg-text-error-primary" : "top-1.5 bg-foreground-icon-tertiary")}
                    style={{ left: pct(t.requested[channel.key] ?? 0), opacity: 0.55 }}
                  />
                ))}
                {search.map((t) => (
                  <span
                    key={t.id}
                    className={cx("absolute h-2.5 w-0.5 animate-tick rounded-full", isFail(t) ? "bottom-1 bg-text-error-primary" : "top-1 bg-foreground-icon-tertiary")}
                    style={{ left: pct(t.requested[channel.key] ?? 0) }}
                  />
                ))}
                {selected && (
                  <span
                    className="absolute -inset-y-1 w-0.5 bg-text-primary transition-[left] duration-300 ease-out"
                    style={{ left: pct(selected.requested[channel.key] ?? 0) }}
                  />
                )}
              </div>
              <p className="text-caption-1-medium tabular-nums sm:text-right">
                {w ? `${edge(w.low, w.lowMeasured)} to ${edge(w.high, w.highMeasured)} V` : <span className="text-text-tertiary">{windows.length ? "Not probed yet" : "No failure yet"}</span>}
              </p>
            </li>
          );
        })}
      </ul>
      <p className="text-caption-1-medium text-text-secondary">
        Levels run from 0 to {V_MAX} V on the contract scale. Tall ticks are search tests, short ticks edge probes. {final ? "Ranges are the final localized region of the run." : "Ranges hold the other pins at the first failing test; ~ marks an edge not yet bracketed by a pass."} The black line is the test shown on the bench.
      </p>
    </Panel>
  );
}
