"use client";

import { LineChart } from "@mui/x-charts/LineChart";
import { ChartsReferenceLine } from "@mui/x-charts/ChartsReferenceLine";
import { useDrawingArea, useXScale } from "@mui/x-charts/hooks";
import { CHANNELS, V_MAX, type Trial } from "@/lib/contract";
import { isFail, isJudged } from "@/lib/stats";
import { chartSx } from "@/components/charts/chart-theme";
import { Panel } from "./panel";
import { PHASES } from "./summary";

// Every test in order with the level each LED was set to. The edge scan shows as one LED
// stepping away from the failing point while the others hold still.
export function Timeline({ trials, selected, onSelect, animate }: { trials: Trial[]; selected: Trial | undefined; onSelect: (id: number) => void; animate: boolean }) {
  const tests = trials.filter(isJudged);
  const ids = tests.map((t) => t.id);
  const starts = PHASES.map(([phase, label]) => ({ label, at: tests.find((t) => t.phase === phase)?.id })).filter((p) => p.at !== undefined && p.at !== ids[0]);

  return (
    <Panel title="Test timeline" action={<span className="text-caption-1-medium text-text-secondary">Red ticks: output LED failed</span>}>
      {tests.length < 2 ? (
        <p className="grid h-64 place-items-center text-body-regular text-text-secondary">The timeline fills in as tests finish.</p>
      ) : (
        <LineChart
          height={300}
          skipAnimation={!animate}
          margin={{ left: 0, right: 12, top: 12, bottom: 0 }}
          xAxis={[{ data: ids, scaleType: "linear", min: ids[0], max: ids.at(-1), label: "Test", valueFormatter: (v: number) => `${v}` }]}
          yAxis={[{ min: 0, max: V_MAX, label: "Level (V)", width: 48 }]}
          grid={{ horizontal: true }}
          series={CHANNELS.map((c) => ({ id: c.key, data: tests.map((t) => +t.requested[c.key].toFixed(3)), label: `${c.name} ${c.pin}`, color: c.color, curve: "stepAfter" as const, showMark: false, valueFormatter: (v: number | null) => (v === null ? "" : `${v.toFixed(2)} V`) }))}
          onAxisClick={(_, data) => { const id = Number(data?.axisValue); if (Number.isFinite(id)) onSelect(id); }}
          slotProps={{ legend: { direction: "horizontal", position: { vertical: "top", horizontal: "end" } } }}
          sx={chartSx}
        >
          <FailTicks tests={tests} />
          {starts.map((p) => <ChartsReferenceLine key={p.label} x={p.at!} label={p.label} labelAlign="start" />)}
          {selected && isJudged(selected) && <ChartsReferenceLine x={selected.id} lineStyle={{ stroke: "var(--color-text-primary)", strokeDasharray: "none" }} />}
        </LineChart>
      )}
      <p className="text-caption-1-medium text-text-secondary">Click anywhere on the chart to replay that test on the bench.</p>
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
