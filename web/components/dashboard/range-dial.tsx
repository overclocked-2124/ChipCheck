"use client";

import { RadialBarChart } from "@mui/x-charts-premium/RadialBarChart";
import { V_MAX, type ChannelDef, type Region, type Trial } from "@/lib/contract";
import { stats } from "@/lib/stats";
import { C } from "@/components/charts/chart-theme";
import { Panel } from "./panel";

export function RangeDial({
  trials,
  regions,
  channels,
}: {
  trials: Trial[];
  regions: Region[];
  channels: readonly ChannelDef[];
}) {
  const { windows, final } = stats(trials, regions, channels);
  const found = channels.map((c) => windows.find((w) => w.key === c.key && w.probed));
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
          height={320}
          hideLegend
          rotationAxis={[{ min: 0, max: V_MAX, startAngle: 0, endAngle: 270 }]}
          radiusAxis={[{ scaleType: "band", data: channels.map((c) => c.pin), minRadius: 24 }]}
          series={[
            { id: "below", data: below, stack: "r", layout: "horizontal", color: C.grid, label: "Passes below", valueFormatter: fmt },
            { id: "fail", data: inside, stack: "r", layout: "horizontal", color: C.fail, label: "Fails", valueFormatter: fmt },
            { id: "above", data: above, stack: "r", layout: "horizontal", color: C.grid, label: "Passes above", valueFormatter: fmt },
          ]}
        />
      )}
      <ul className="grid grid-cols-2 gap-x-3 gap-y-1 text-caption-1-medium text-text-secondary tabular-nums sm:grid-cols-3">
        {channels.map((c, i) => (
          <li key={c.key} className="flex items-center gap-1.5">
            <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: c.color }} />
            <span className="font-mono text-text-primary">{c.pin}:</span>
            <span>{found[i] ? `${found[i]!.low.toFixed(2)}–${found[i]!.high.toFixed(2)}` : "n/a"}</span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
