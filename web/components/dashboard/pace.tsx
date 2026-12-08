"use client";

import { LineChart } from "@mui/x-charts/LineChart";
import { ChartsReferenceLine } from "@mui/x-charts/ChartsReferenceLine";
import type { Trial } from "@/lib/contract";
import { MIN_RANDOM, stats } from "@/lib/stats";
import { C, chartSx } from "@/components/charts/chart-theme";
import { Panel } from "./panel";

// Failures found so far against the pace random testing would give. A planner that aims well
// pulls above the dashed line once exploration ends.
export function Pace({ trials, budget, animate }: { trials: Trial[]; budget: number; animate: boolean }) {
  const s = stats(trials);
  // With single-region search there are only a handful of search tests; the pace says nothing then.
  if (s.search < MIN_RANDOM) return null;
  const ids = s.cumulative.map((p) => p.id);
  const pace = s.rate === null ? [] : s.cumulative.map((_, i) => +(s.rate! * (i + 1)).toFixed(2));
  return (
    <Panel
      title="Failure pace"
      action={<span className="text-caption-1-medium text-text-secondary tabular-nums">{s.hitRate === null ? "Planner hit rate n/a" : `Planner hit rate ${Math.round(s.hitRate * 100)}% in search`}</span>}
    >
      {ids.length < 2 ? (
        <p className="grid h-64 place-items-center text-body-regular text-text-secondary">The pace curve appears after two judged tests.</p>
      ) : (
        <LineChart
          height={280}
          skipAnimation={!animate}
          margin={{ left: 0, right: 12, top: 12, bottom: 0 }}
          xAxis={[{ data: ids, min: 1, max: Math.max(budget, ids.at(-1)!), label: "Test", valueFormatter: (v: number) => `${v}` }]}
          yAxis={[{ min: 0, label: "Failures found", width: 48 }]}
          grid={{ horizontal: true }}
          series={[
            { id: "found", data: s.cumulative.map((p) => p.failures), label: "Found", curve: "stepAfter", area: true, showMark: false, color: C.accent },
            ...(pace.length ? [{ id: "pace", data: pace, label: "Random pace", curve: "linear" as const, showMark: false, color: C.muted }] : []),
          ]}
          slotProps={{ legend: { direction: "horizontal", position: { vertical: "top", horizontal: "end" } } }}
          sx={{ ...chartSx, "& .MuiLineChart-area": { fillOpacity: 0.3 }, "& path[data-series=\"pace\"]": { strokeDasharray: "5 5" } }}
        >
          {s.exploreEnd !== null && <ChartsReferenceLine x={s.exploreEnd} label="Search starts" labelAlign="start" />}
        </LineChart>
      )}
      <p className="text-caption-1-medium text-text-secondary">
        Random pace is the failure share of the {s.random} random exploration tests times the tests run. In this simulation every test is random, so the two lines track each other.
      </p>
    </Panel>
  );
}
