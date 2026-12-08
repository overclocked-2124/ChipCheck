"use client";

import { useState } from "react";
import { LineChart } from "@mui/x-charts/LineChart";
import { ChartsReferenceLine } from "@mui/x-charts/ChartsReferenceLine";
import { useDrawingArea, useXScale } from "@mui/x-charts/hooks";
import { V_MAX, type ChannelDef, type Trial } from "@/lib/contract";
import { isFail, isJudged } from "@/lib/stats";
import { chartSx } from "@/components/charts/chart-theme";
import { cx } from "@/utils/cx";
import { Panel } from "./panel";
import { PHASES } from "./summary";

export function Timeline({
  trials,
  channels,
  selected,
  onSelect,
  animate,
}: {
  trials: Trial[];
  channels: readonly ChannelDef[];
  selected: Trial | undefined;
  onSelect: (id: number) => void;
  animate: boolean;
}) {
  const [visibleKeys, setVisibleKeys] = useState<string[] | null>(null);
  const shownChannels = visibleKeys === null
    ? channels.slice(0, 4)
    : channels.filter((c) => visibleKeys.includes(c.key));
  const activeChannels = shownChannels.length ? shownChannels : channels.slice(0, 4);

  const tests = trials.filter(isJudged);
  const ids = tests.map((t) => t.id);
  // The replays are only three tests wide, so their label would collide with the next one.
  const starts = PHASES.filter(([phase]) => phase !== "confirmation").map(([phase, label]) => ({ label, at: tests.find((t) => t.phase === phase)?.id })).filter((p) => p.at !== undefined && p.at !== ids[0]);

  const togglePin = (key: string) => {
    const cur = new Set<string>(activeChannels.map((c) => c.key));
    if (cur.has(key) && cur.size > 1) cur.delete(key);
    else cur.add(key);
    setVisibleKeys([...cur]);
  };

  return (
    <Panel title="Test timeline" action={<span className="text-caption-1-medium text-text-secondary">Red ticks: testing pin failed</span>}>
      <div className="flex flex-wrap items-center gap-1">
        {channels.map((c) => {
          const on = activeChannels.some((a) => a.key === c.key);
          return (
            <button
              key={c.key}
              type="button"
              onClick={() => togglePin(c.key)}
              className={cx(
                "flex items-center gap-1 rounded-lg border px-2 py-0.5 font-mono text-caption-1-medium transition-colors",
                on
                  ? "border-accent-500 bg-background-secondary-default text-text-primary"
                  : "border-border-button-default text-text-tertiary hover:text-text-secondary",
              )}
            >
              <span aria-hidden className="size-1.5 rounded-full" style={{ background: c.color }} />
              {c.pin}
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setVisibleKeys(activeChannels.length === channels.length ? null : channels.map((c) => c.key))}
          className="ml-auto rounded-lg border border-border-button-default px-2 py-0.5 text-caption-1-medium text-text-secondary hover:text-text-primary"
        >
          {activeChannels.length === channels.length ? "First 4" : `All ${channels.length}`}
        </button>
      </div>

      {tests.length < 2 ? (
        <p className="grid h-64 place-items-center text-body-regular text-text-secondary">The timeline fills in as tests finish.</p>
      ) : (
        <LineChart
          height={280}
          skipAnimation={!animate}
          margin={{ left: 0, right: 12, top: 12, bottom: 0 }}
          xAxis={[{ height: 52, data: ids, scaleType: "linear", min: ids[0], max: ids.at(-1), label: "Test", valueFormatter: (v: number) => `${v}` }]}
          yAxis={[{ min: 0, max: V_MAX, label: "Level (V)", width: 48 }]}
          grid={{ horizontal: true }}
          series={activeChannels.map((c) => ({
            id: c.key,
            data: tests.map((t) => +(t.requested[c.key] ?? 0).toFixed(3)),
            label: c.pin,
            color: c.color,
            curve: "stepAfter" as const,
            showMark: false,
            valueFormatter: (v: number | null) => (v === null ? "" : `${v.toFixed(2)} V`),
          }))}
          onAxisClick={(_, data) => { const id = Number(data?.axisValue); if (Number.isFinite(id)) onSelect(id); }}
          slotProps={{ legend: { direction: "horizontal", position: { vertical: "top", horizontal: "end" } } }}
          sx={chartSx}
        >
          <FailTicks tests={tests} />
          {starts.map((p) => <ChartsReferenceLine key={p.label} x={p.at!} label={p.label} labelAlign="start" />)}
          {selected && isJudged(selected) && <ChartsReferenceLine x={selected.id} lineStyle={{ stroke: "var(--color-text-primary)", strokeDasharray: "none" }} />}
        </LineChart>
      )}
    </Panel>
  );
}

function FailTicks({ tests }: { tests: Trial[] }) {
  const x = useXScale<"linear">();
  const { top, height } = useDrawingArea();
  return (
    <g pointerEvents="none">
      {tests.filter(isFail).map((t) => (
        <rect key={t.id} x={x(t.id) - 1} y={top + height - 8} width={2} height={8} rx={1} style={{ fill: "var(--color-text-error-primary)" }} />
      ))}
    </g>
  );
}
