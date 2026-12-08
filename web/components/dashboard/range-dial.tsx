"use client";

import { RadialBarChart } from "@mui/x-charts-premium/RadialBarChart";
import { CHANNELS, V_MAX, type Region, type Trial } from "@/lib/contract";
import { stats } from "@/lib/stats";
import { C } from "@/components/charts/chart-theme";
import { Panel } from "./panel";

// One ring per LED on a 0 to 3.3 V dial. The red arc is where that LED's level turns the output
// LED off; the grey arcs either side are levels that pass.
export function RangeDial({ trials, regions }: { trials: Trial[]; regions: Region[] }) {
  const { windows, final } = stats(trials, regions);
  const found = CHANNELS.map((c) => windows.find((w) => w.key === c.key && w.probed));
  const ready = found.some(Boolean);
  const below = found.map((w) => +(w?.low ?? V_MAX).toFixed(3));
  const inside = found.map((w) => +(w ? w.high - w.low : 0).toFixed(3));
  const above = found.map((w) => +(w ? V_MAX - w.high : 0).toFixed(3));
  const fmt = (v: number | null) => (v === null ? "" : `${v.toFixed(2)} V`);

  return (
    <Panel title="Failing range dial" action={<span className="text-caption-1-medium text-text-secondary">{final ? "Final" : "Estimated so far"}</span>}>
      {!ready ? (
        <p className="grid h-64 place-items-center text-center text-body-regular text-text-secondary">Rings fill in once edge probes start.</p>
      ) : (
        <RadialBarChart
          height={300}
          hideLegend
          rotationAxis={[{ min: 0, max: V_MAX, startAngle: 0, endAngle: 270 }]}
          radiusAxis={[{ scaleType: "band", data: CHANNELS.map((c) => `${c.name} ${c.pin}`), minRadius: 40 }]}
          series={[
            { id: "below", data: below, stack: "r", layout: "horizontal", color: C.grid, label: "Passes below", valueFormatter: fmt },
            { id: "fail", data: inside, stack: "r", layout: "horizontal", color: C.fail, label: "Fails", valueFormatter: fmt },
            { id: "above", data: above, stack: "r", layout: "horizontal", color: C.grid, label: "Passes above", valueFormatter: fmt },
          ]}
        />
      )}
      <ul className="grid grid-cols-2 gap-x-4 gap-y-1 text-caption-1-medium text-text-secondary tabular-nums">
        {CHANNELS.map((c, i) => (
          <li key={c.key} className="flex items-center gap-2">
            <span aria-hidden className="size-2 rounded-full" style={{ background: c.color }} />
            {c.name}: {found[i] ? `${found[i]!.low.toFixed(2)} to ${found[i]!.high.toFixed(2)} V` : "not measured"}
          </li>
        ))}
      </ul>
    </Panel>
  );
}
