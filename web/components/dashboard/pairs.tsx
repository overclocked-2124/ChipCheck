"use client";

import { useState } from "react";
import { ScatterChart } from "@mui/x-charts/ScatterChart";
import { Heatmap } from "@mui/x-charts-pro/Heatmap";
import { useDrawingArea, useXScale, useYScale } from "@mui/x-charts/hooks";
import type { ScatterItemIdentifier } from "@mui/x-charts/models";
import { SegmentedControl, SegmentedControlItem } from "@/components/base/segmented-control/segmented-control";
import { CHANNELS, V_MAX, toDuty, type Region, type Trial } from "@/lib/contract";
import { isFail, isJudged, windows, type Window } from "@/lib/stats";
import { C, chartSx, useDark } from "@/components/charts/chart-theme";
import { Panel } from "./panel";

// Every pair of the four LEDs: 6 small plots that together show the 4D failing box.
const PAIRS = CHANNELS.flatMap((_, a) => CHANNELS.map((_, b) => [a, b] as const).filter(([, b]) => b > a));
const BANDS = 8;
const band = (v: number) => Math.min(BANDS - 1, Math.floor((toDuty(v) / 256) * BANDS));
const bandLabels = Array.from({ length: BANDS }, (_, i) => `${((i / BANDS) * V_MAX).toFixed(1)}`);

export function Pairs({ trials, regions, selected, onSelect, animate }: { trials: Trial[]; regions: Region[]; selected: Trial | undefined; onSelect: (id: number) => void; animate: boolean }) {
  const [mode, setMode] = useState<"points" | "density">("points");
  const judged = trials.filter(isJudged);
  const found = windows(trials, regions);

  return (
    <Panel
      title="LED against LED"
      action={
        <SegmentedControl aria-label="View" selectedKeys={[mode]} onSelectionChange={(k) => setMode([...k][0] as "points" | "density")}>
          <SegmentedControlItem id="points">Points</SegmentedControlItem>
          <SegmentedControlItem id="density">Heatmap</SegmentedControlItem>
        </SegmentedControl>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {PAIRS.map(([a, b]) => {
          const box = found[a]?.probed && found[b]?.probed ? [found[a], found[b]] as const : null;
          return (
            <figure key={`${a}${b}`} className="flex min-w-0 flex-col gap-1">
              <figcaption className="flex items-center gap-1.5 text-caption-1-medium text-text-secondary">
                <span aria-hidden className="size-2 rounded-full" style={{ background: CHANNELS[a].color }} />{CHANNELS[a].name}
                <span>×</span>
                <span aria-hidden className="size-2 rounded-full" style={{ background: CHANNELS[b].color }} />{CHANNELS[b].name}
              </figcaption>
              {mode === "points"
                ? <PairScatter a={a} b={b} judged={judged} box={box} selected={selected} onSelect={onSelect} animate={animate} />
                : <PairHeat a={a} b={b} judged={judged} />}
            </figure>
          );
        })}
      </div>
      <p className="text-caption-1-medium text-text-secondary">
        {mode === "points"
          ? "Grey dots passed, red failed, small dots are edge probes. Click a dot to replay it. The dashed box is the failing range of both LEDs."
          : `Each LED split into ${BANDS} bands. Colour is the share of tests in the cell that failed; blank cells were never tested.`}
      </p>
    </Panel>
  );
}

function PairScatter({ a, b, judged, box, selected, onSelect, animate }: {
  a: number; b: number; judged: Trial[]; box: readonly [Window, Window] | null; selected: Trial | undefined; onSelect: (id: number) => void; animate: boolean;
}) {
  const x = CHANNELS[a], y = CHANNELS[b];
  const groups = {
    probe: judged.filter((t) => t.phase === "boundary"),
    pass: judged.filter((t) => t.phase !== "boundary" && !isFail(t)),
    fail: judged.filter((t) => t.phase !== "boundary" && isFail(t)),
  };
  const point = (t: Trial) => ({ id: t.id, x: +t.requested[x.key].toFixed(3), y: +t.requested[y.key].toFixed(3) });
  const fmt = (v: { id?: string | number; x: number; y: number } | null) => (v ? `Test ${v.id}: ${v.x} V, ${v.y} V` : "");
  return (
    <ScatterChart
      height={220}
      skipAnimation={!animate}
      hideLegend
      margin={{ left: 0, right: 8, top: 6, bottom: 0 }}
      xAxis={[{ min: 0, max: V_MAX, tickNumber: 4, height: 24 }]}
      yAxis={[{ min: 0, max: V_MAX, tickNumber: 4, width: 32 }]}
      grid={{ horizontal: true, vertical: true }}
      series={[
        { id: "probe", label: "Edge probe", data: groups.probe.map(point), color: C.probe, markerSize: 1.6, valueFormatter: fmt },
        { id: "pass", label: "Pass", data: groups.pass.map(point), color: C.pass, markerSize: 3.5, valueFormatter: fmt },
        { id: "fail", label: "Failure", data: groups.fail.map(point), color: C.fail, markerSize: 5, valueFormatter: fmt },
      ]}
      onItemClick={(_: unknown, item: ScatterItemIdentifier) => {
        const hit = groups[item.seriesId as keyof typeof groups]?.[item.dataIndex];
        if (hit) onSelect(hit.id);
      }}
      sx={chartSx}
    >
      {box && <FailBox x={box[0]} y={box[1]} />}
      {selected && <Crosshair vx={selected.requested[x.key]} vy={selected.requested[y.key]} />}
    </ScatterChart>
  );
}

function PairHeat({ a, b, judged }: { a: number; b: number; judged: Trial[] }) {
  const dark = useDark();
  const cells = new Map<string, { n: number; f: number }>();
  for (const t of judged) {
    const k = `${band(t.requested[CHANNELS[a].key])},${band(t.requested[CHANNELS[b].key])}`;
    const c = cells.get(k) ?? { n: 0, f: 0 };
    c.n++;
    if (isFail(t)) c.f++;
    cells.set(k, c);
  }
  const data = [...cells].map(([k, c]) => { const [i, j] = k.split(",").map(Number); return [i, j, +(c.f / c.n).toFixed(2)] as [number, number, number]; });
  return (
    <Heatmap
      height={220}
      margin={{ left: 0, right: 4, top: 4, bottom: 0 }}
      hideLegend
      xAxis={[{ data: bandLabels, height: 24, tickLabelInterval: (_: unknown, i: number) => i % 2 === 0 }]}
      yAxis={[{ data: bandLabels, reverse: true, width: 32, tickLabelInterval: (_: unknown, i: number) => i % 2 === 0 }]}
      series={[{ data, highlightScope: { highlight: "item", fade: "global" }, valueFormatter: (v) => (v === null ? "" : `${Math.round(Number(v) * 100)}% failed`) }]}
      zAxis={[{ min: 0, max: 1, colorMap: { type: "continuous", min: 0, max: 1, color: dark ? ["#20302a", "#f87171"] : ["#e8f3ec", "#dc2626"] } }]}
      sx={{ ...chartSx, "& .MuiHeatmap-cell": { rx: 3 } }}
    />
  );
}

function FailBox({ x, y }: { x: Window; y: Window }) {
  const sx = useXScale<"linear">(), sy = useYScale<"linear">();
  const x0 = sx(x.low), x1 = sx(x.high), y0 = sy(y.high), y1 = sy(y.low);
  return (
    <rect
      x={x0} y={y0} width={x1 - x0} height={y1 - y0} rx={3}
      fill="color-mix(in srgb, var(--color-text-error-primary) 10%, transparent)"
      stroke={C.fail} strokeDasharray="5 4" strokeWidth={1.5} pointerEvents="none"
      style={{ transition: "all .4s cubic-bezier(.2,.8,.2,1)" }}
    />
  );
}

function Crosshair({ vx, vy }: { vx: number; vy: number }) {
  const sx = useXScale<"linear">(), sy = useYScale<"linear">();
  const { left, top, width, height } = useDrawingArea();
  return (
    <g pointerEvents="none" style={{ stroke: "var(--color-text-primary)" }}>
      <line x1={sx(vx)} x2={sx(vx)} y1={top} y2={top + height} strokeDasharray="2 3" opacity={0.4} />
      <line x1={left} x2={left + width} y1={sy(vy)} y2={sy(vy)} strokeDasharray="2 3" opacity={0.4} />
      <circle cx={sx(vx)} cy={sy(vy)} r={6} fill="none" strokeWidth={2} />
    </g>
  );
}
