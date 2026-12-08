"use client";

import { useState } from "react";
import { ScatterChart } from "@mui/x-charts/ScatterChart";
import type { ScatterItemIdentifier } from "@mui/x-charts/models";
import { useDrawingArea, useXScale, useYScale } from "@mui/x-charts/hooks";
import { SegmentedControl, SegmentedControlItem } from "@/components/base/segmented-control/segmented-control";
import { CHANNELS, V_MAX, toDuty, type Trial } from "@/lib/contract";
import { isFail, isJudged, windows, type Window } from "@/lib/stats";
import { C, chartSx } from "@/components/charts/chart-theme";
import { Panel } from "./panel";

const PAIRS = { "0-1": [0, 1], "0-2": [0, 2], "1-2": [1, 2] } as const;
type Pair = keyof typeof PAIRS;
const BANDS = 8;

export function Pairs({ trials, selected, onSelect, animate }: { trials: Trial[]; selected: Trial | undefined; onSelect: (id: number) => void; animate: boolean }) {
  const [pair, setPair] = useState<Pair>("0-1");
  const [mode, setMode] = useState<"points" | "density">("points");
  const [a, b] = PAIRS[pair];
  const x = CHANNELS[a], y = CHANNELS[b];
  // Edge probes would draw a solid cross through the plot; the failing box summarises them.
  const judged = trials.filter((t) => isJudged(t) && t.phase !== "boundary");
  const found = windows(trials);
  const box = found[a]?.probed && found[b]?.probed ? [found[a], found[b]] as const : null;
  const point = (t: Trial) => ({ id: t.id, x: +t.requested[x.key].toFixed(3), y: +t.requested[y.key].toFixed(3) });

  return (
    <Panel
      title="Pin against pin"
      action={
        <div className="flex max-w-full flex-wrap gap-2">
          <div className="max-w-full overflow-x-auto">
          <SegmentedControl aria-label="Pins" selectedKeys={[pair]} onSelectionChange={(k) => setPair([...k][0] as Pair)}>
            {Object.keys(PAIRS).map((id) => {
              const [i, j] = PAIRS[id as Pair];
              return <SegmentedControlItem key={id} id={id}>{CHANNELS[i].name} × {CHANNELS[j].name}</SegmentedControlItem>;
            })}
          </SegmentedControl>
          </div>
          <SegmentedControl aria-label="View" selectedKeys={[mode]} onSelectionChange={(k) => setMode([...k][0] as "points" | "density")}>
            <SegmentedControlItem id="points">Points</SegmentedControlItem>
            <SegmentedControlItem id="density">Heatmap</SegmentedControlItem>
          </SegmentedControl>
        </div>
      }
    >
      {mode === "points" ? (
        <ScatterChart
          height={320}
          skipAnimation={!animate}
          margin={{ left: 0, right: 12, top: 8, bottom: 0 }}
          xAxis={[{ min: 0, max: V_MAX, label: `${x.name} ${x.pin} (V)` }]}
          yAxis={[{ min: 0, max: V_MAX, label: `${y.name} ${y.pin} (V)`, width: 48 }]}
          grid={{ horizontal: true, vertical: true }}
          series={[
            { id: "pass", label: "Pass", data: judged.filter((t) => !isFail(t)).map(point), color: C.pass, markerSize: 3.5, valueFormatter: (v) => v && `Test ${v.id}: ${v.x} V, ${v.y} V` },
            { id: "fail", label: "Failure", data: judged.filter(isFail).map(point), color: C.fail, markerSize: 5, valueFormatter: (v) => v && `Test ${v.id}: ${v.x} V, ${v.y} V` },
          ]}
          onItemClick={(_: unknown, item: ScatterItemIdentifier) => {
            const series = item.seriesId === "fail" ? judged.filter(isFail) : judged.filter((t) => !isFail(t));
            const hit = series[item.dataIndex];
            if (hit) onSelect(hit.id);
          }}
          slotProps={{ legend: { direction: "horizontal", position: { vertical: "top", horizontal: "end" } } }}
          sx={chartSx}
        >
          {box && <FailBox x={box[0]} y={box[1]} />}
          {selected && <Crosshair vx={selected.requested[x.key]} vy={selected.requested[y.key]} />}
        </ScatterChart>
      ) : (
        <Heatmap trials={judged} ax={a} ay={b} />
      )}
      <p className="text-caption-1-medium text-text-secondary">
        {mode === "points"
          ? "Each dot is one search test; click one to replay it on the bench. The dashed box is the measured failing range of both pins."
          : `Cells split each pin into ${BANDS} bands. Colour is the share of tests in the cell that failed; empty cells were never tested.`}
      </p>
    </Panel>
  );
}

function FailBox({ x, y }: { x: Window; y: Window }) {
  const sx = useXScale<"linear">(), sy = useYScale<"linear">();
  const x0 = sx(x.low), x1 = sx(x.high), y0 = sy(y.high), y1 = sy(y.low);
  return (
    <rect
      x={x0} y={y0} width={x1 - x0} height={y1 - y0} rx={4}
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
      <line x1={sx(vx)} x2={sx(vx)} y1={top} y2={top + height} strokeDasharray="2 3" opacity={0.5} />
      <line x1={left} x2={left + width} y1={sy(vy)} y2={sy(vy)} strokeDasharray="2 3" opacity={0.5} />
      <circle cx={sx(vx)} cy={sy(vy)} r={8} fill="none" strokeWidth={2} />
    </g>
  );
}

function Heatmap({ trials, ax, ay }: { trials: Trial[]; ax: number; ay: number }) {
  const [hover, setHover] = useState<[number, number] | null>(null);
  const band = (v: number) => Math.min(BANDS - 1, Math.floor((toDuty(v) / 256) * BANDS));
  const cells = Array.from({ length: BANDS }, () => Array.from({ length: BANDS }, () => ({ n: 0, f: 0 })));
  for (const t of trials) {
    const c = cells[band(t.requested[CHANNELS[ax].key])][band(t.requested[CHANNELS[ay].key])];
    c.n++;
    if (isFail(t)) c.f++;
  }
  const S = 34, L = 44, B = 36, TOP = 10;
  const edge = (i: number) => ((i / BANDS) * V_MAX).toFixed(1);
  const h = hover && cells[hover[0]][hover[1]];
  return (
    <div className="flex flex-col items-center gap-2">
      <svg viewBox={`0 0 ${L + S * BANDS + 8} ${TOP + S * BANDS + B}`} className="w-full max-w-md" role="img" aria-label={`Failure share by ${CHANNELS[ax].name} and ${CHANNELS[ay].name} level band`} onPointerLeave={() => setHover(null)}>
        {cells.map((col, i) => col.map((c, j) => (
          <rect
            key={`${i}-${j}`} x={L + i * S + 1} y={TOP + (BANDS - 1 - j) * S + 1} width={S - 2} height={S - 2} rx={5}
            onPointerEnter={() => setHover([i, j])}
            style={{
              fill: c.n ? `color-mix(in srgb, var(--color-text-error-primary) ${Math.round(12 + (c.f / c.n) * 88)}%, var(--color-background-secondary-default))` : "transparent",
              stroke: hover?.[0] === i && hover?.[1] === j ? "var(--color-text-primary)" : "var(--color-border-button-default)",
              strokeDasharray: c.n ? undefined : "2 3",
              transition: "fill .4s",
            }}
          />
        )))}
        <g fontSize="10" className="fill-text-tertiary">
          {Array.from({ length: BANDS + 1 }, (_, i) => i).filter((i) => i % 2 === 0).map((i) => (
            <g key={i}>
              <text x={L + i * S} y={TOP + S * BANDS + 14} textAnchor="middle">{edge(i)}</text>
              <text x={L - 6} y={TOP + (BANDS - i) * S + 4} textAnchor="end">{edge(i)}</text>
            </g>
          ))}
          <text x={L + (S * BANDS) / 2} y={TOP + S * BANDS + 32} textAnchor="middle" className="fill-text-secondary">{CHANNELS[ax].name} (V)</text>
          <text transform={`translate(10 ${TOP + (S * BANDS) / 2}) rotate(-90)`} textAnchor="middle" className="fill-text-secondary">{CHANNELS[ay].name} (V)</text>
        </g>
      </svg>
      <p className="min-h-5 text-caption-1-medium text-text-secondary tabular-nums" aria-live="polite">
        {h ? (h.n ? `${h.f} of ${h.n} failed (${Math.round((h.f / h.n) * 100)}%)` : "Not tested") : "Hover a cell to read it"}
      </p>
    </div>
  );
}
