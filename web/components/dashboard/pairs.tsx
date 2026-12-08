"use client";

import { useState } from "react";
import { ScatterChart } from "@mui/x-charts/ScatterChart";
import { Heatmap } from "@mui/x-charts-pro/Heatmap";
import { useDrawingArea, useXScale, useYScale } from "@mui/x-charts/hooks";
import type { ScatterItemIdentifier } from "@mui/x-charts/models";
import { SegmentedControl, SegmentedControlItem } from "@/components/base/segmented-control/segmented-control";
import { V_MAX, toDuty, type ChannelDef, type Region, type Trial } from "@/lib/contract";
import { isFail, isJudged, windows, type Window } from "@/lib/stats";
import { C, chartSx, useDark } from "@/components/charts/chart-theme";
import { Panel } from "./panel";

const BANDS = 8;
const band = (v: number) => Math.min(BANDS - 1, Math.floor((toDuty(v) / 256) * BANDS));
const bandLabels = Array.from({ length: BANDS }, (_, i) => `${((i / BANDS) * V_MAX).toFixed(1)}`);

export function Pairs({
  trials,
  regions,
  channels,
  selected,
  onSelect,
  animate,
}: {
  trials: Trial[];
  regions: Region[];
  channels: readonly ChannelDef[];
  selected: Trial | undefined;
  onSelect: (id: number) => void;
  animate: boolean;
}) {
  const [mode, setMode] = useState<"points" | "density">("points");
  const [xPin, setXPin] = useState<string>(() => channels[0]?.key ?? "");
  const [yPin, setYPin] = useState<string>(() => channels[1]?.key ?? channels[0]?.key ?? "");

  const xIdx = Math.max(0, channels.findIndex((c) => c.key === xPin));
  const rawYIdx = channels.findIndex((c) => c.key === yPin);
  const yIdx = rawYIdx >= 0 && rawYIdx !== xIdx ? rawYIdx : (xIdx + 1) % channels.length;

  const xCh = channels[xIdx];
  const yCh = channels[yIdx];
  const judged = trials.filter(isJudged);
  const found = windows(trials, regions, channels);
  const box = found[xIdx]?.probed && found[yIdx]?.probed ? ([found[xIdx], found[yIdx]] as const) : null;

  return (
    <Panel
      title="Pin against pin"
      action={
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-caption-1-medium text-text-secondary">
            X
            <select
              aria-label="X axis pin"
              value={xCh.key}
              onChange={(e) => setXPin(e.target.value)}
              className="h-8 rounded-lg border border-border-button-default bg-background-primary-default px-2 font-mono text-caption-1-medium text-text-primary outline-none focus:border-accent-500"
            >
              {channels.map((c) => <option key={c.key} value={c.key}>{c.pin}</option>)}
            </select>
          </label>
          <label className="flex items-center gap-1.5 text-caption-1-medium text-text-secondary">
            Y
            <select
              aria-label="Y axis pin"
              value={yCh.key}
              onChange={(e) => setYPin(e.target.value)}
              className="h-8 rounded-lg border border-border-button-default bg-background-primary-default px-2 font-mono text-caption-1-medium text-text-primary outline-none focus:border-accent-500"
            >
              {channels.map((c) => <option key={c.key} value={c.key}>{c.pin}</option>)}
            </select>
          </label>
          <SegmentedControl aria-label="View" selectedKeys={[mode]} onSelectionChange={(k) => setMode([...k][0] as "points" | "density")}>
            <SegmentedControlItem id="points">Points</SegmentedControlItem>
            <SegmentedControlItem id="density">Heatmap</SegmentedControlItem>
          </SegmentedControl>
        </div>
      }
    >
      <figure className="flex min-w-0 flex-col gap-1">
        <figcaption className="flex items-center gap-1.5 font-mono text-caption-1-medium text-text-secondary">
          <span aria-hidden className="size-2 rounded-full" style={{ background: xCh.color }} />{xCh.pin}
          <span>×</span>
          <span aria-hidden className="size-2 rounded-full" style={{ background: yCh.color }} />{yCh.pin}
        </figcaption>
        {mode === "points"
          ? <PairScatter x={xCh} y={yCh} judged={judged} box={box} selected={selected} onSelect={onSelect} animate={animate} />
          : <PairHeat x={xCh} y={yCh} judged={judged} />}
      </figure>
      <p className="text-caption-1-medium text-text-secondary">
        {mode === "points"
          ? `Showing ${xCh.pin} vs ${yCh.pin} out of ${channels.length} active inputs. Grey dots passed, red failed, small dots are edge probes. Click a dot to replay it.`
          : `Each pin split into ${BANDS} bands. Colour is the share of tests in the cell that failed; blank cells were never tested.`}
      </p>
    </Panel>
  );
}

function PairScatter({ x, y, judged, box, selected, onSelect, animate }: {
  x: ChannelDef; y: ChannelDef; judged: Trial[]; box: readonly [Window, Window] | null; selected: Trial | undefined; onSelect: (id: number) => void; animate: boolean;
}) {
  const groups = {
    probe: judged.filter((t) => t.phase === "boundary"),
    pass: judged.filter((t) => t.phase !== "boundary" && !isFail(t)),
    fail: judged.filter((t) => t.phase !== "boundary" && isFail(t)),
  };
  const point = (t: Trial) => ({ id: t.id, x: +(t.requested[x.key] ?? 0).toFixed(3), y: +(t.requested[y.key] ?? 0).toFixed(3) });
  const fmt = (v: { id?: string | number; x: number; y: number } | null) => (v ? `Test ${v.id}: ${v.x} V, ${v.y} V` : "");
  return (
    <ScatterChart
      height={280}
      skipAnimation={!animate}
      hideLegend
      margin={{ left: 0, right: 12, top: 8, bottom: 0 }}
      xAxis={[{ min: 0, max: V_MAX, tickNumber: 5, label: `${x.pin} (V)`, height: 36 }]}
      yAxis={[{ min: 0, max: V_MAX, tickNumber: 5, label: `${y.pin} (V)`, width: 44 }]}
      grid={{ horizontal: true, vertical: true }}
      series={[
        { id: "probe", label: "Edge probe", data: groups.probe.map(point), color: C.probe, markerSize: 2.0, valueFormatter: fmt },
        { id: "pass", label: "Pass", data: groups.pass.map(point), color: C.pass, markerSize: 3.8, valueFormatter: fmt },
        { id: "fail", label: "Failure", data: groups.fail.map(point), color: C.fail, markerSize: 5.5, valueFormatter: fmt },
      ]}
      onItemClick={(_: unknown, item: ScatterItemIdentifier) => {
        const hit = groups[item.seriesId as keyof typeof groups]?.[item.dataIndex];
        if (hit) onSelect(hit.id);
      }}
      sx={chartSx}
    >
      {box && <FailBox x={box[0]} y={box[1]} />}
      {selected && <Crosshair vx={selected.requested[x.key] ?? 0} vy={selected.requested[y.key] ?? 0} />}
    </ScatterChart>
  );
}

function PairHeat({ x, y, judged }: { x: ChannelDef; y: ChannelDef; judged: Trial[] }) {
  const dark = useDark();
  const cells = new Map<string, { n: number; f: number }>();
  for (const t of judged) {
    const k = `${band(t.requested[x.key] ?? 0)},${band(t.requested[y.key] ?? 0)}`;
    const c = cells.get(k) ?? { n: 0, f: 0 };
    c.n++;
    if (isFail(t)) c.f++;
    cells.set(k, c);
  }
  const data = [...cells].map(([k, c]) => { const [i, j] = k.split(",").map(Number); return [i, j, +(c.f / c.n).toFixed(2)] as [number, number, number]; });
  return (
    <Heatmap
      height={280}
      margin={{ left: 0, right: 8, top: 8, bottom: 0 }}
      hideLegend
      xAxis={[{ data: bandLabels, height: 28, tickLabelInterval: (_: unknown, i: number) => i % 2 === 0 }]}
      yAxis={[{ data: bandLabels, reverse: true, width: 38, tickLabelInterval: (_: unknown, i: number) => i % 2 === 0 }]}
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
