"use client";

// "Is the adaptive planner worth it?" Thirty seeds of each planner, 120 search tests per run.
import { LineChart } from "@mui/x-charts/LineChart";
import { C, chartSx } from "@/components/charts/chart-theme";
import { RANDOM, SEEDS, TPE, mix, quantile } from "./data";
import { L, Svg, T, W } from "./kit";

const tpe = SEEDS.filter((s) => s.planner === "tpe");
const random = SEEDS.filter((s) => s.planner === "random");
const GROUPS = [{ name: "Adaptive (TPE)", color: TPE, runs: tpe }, { name: "Random", color: RANDOM, runs: random }];
const LENGTH = tpe[0].fails.length;
const EXPLORE = Math.floor(LENGTH * 0.25);
const cumulative = (f: number[]) => { let n = 0; return f.map((v) => (n += v)); };

export function Bands() {
  const lines = GROUPS.map((g) => {
    const curves = g.runs.map((r) => cumulative(r.fails));
    const at = (q: number) => Array.from({ length: LENGTH }, (_, i) => +quantile(curves.map((c) => c[i]), q).toFixed(1));
    return { ...g, low: at(0.1), mid: at(0.5), high: at(0.9) };
  });
  return (
    <LineChart
      height={320}
      margin={{ left: 0, right: 12, bottom: 0 }}
      xAxis={[{ height: 52, data: Array.from({ length: LENGTH }, (_, i) => i + 1), label: "Test" }]}
      yAxis={[{ label: "Failures found", width: 48 }]}
      grid={{ horizontal: true }}
      series={lines.flatMap((g) => [
        { id: `${g.name}-mid`, data: g.mid, label: `${g.name} median`, color: g.color, showMark: false },
        { id: `${g.name}-lo`, data: g.low, label: `${g.name} 10th percentile`, color: mix(g.color, 55, "transparent"), showMark: false },
        { id: `${g.name}-hi`, data: g.high, label: `${g.name} 90th percentile`, color: mix(g.color, 55, "transparent"), showMark: false },
      ])}
      sx={{ ...chartSx, '& path[data-series$="-lo"], & path[data-series$="-hi"]': { strokeDasharray: "4 4" } }}
    />
  );
}

export function Barcode() {
  const w = (W - 56) / LENGTH, h = 5;
  return (
    <>
      <Svg h={2 * (30 * h + 22) + 14} label="Every test of every seed as a barcode" className="mx-auto w-full max-w-3xl">
        {GROUPS.map((g, k) => (
          <g key={g.name} transform={`translate(56 ${14 + k * (30 * h + 22)})`}>
            <text x="-56" y="12" {...L}>{g.name.split(" ")[0]}</text>
            <rect width={w * LENGTH} height={30 * h} fill="var(--color-background-secondary-default)" />
            {g.runs.map((r, row) => r.fails.map((f, i) => (f ? <rect key={`${row}-${i}`} x={i * w} y={row * h} width={w - 0.6} height={h - 0.8} fill={C.fail} /> : null)))}
            <line x1={EXPLORE * w} x2={EXPLORE * w} y1="-4" y2={30 * h + 4} stroke="var(--color-text-primary)" strokeDasharray="3 3" />
          </g>
        ))}
        <text x={56 + EXPLORE * w + 4} y="10" {...T}>search starts</text>
      </Svg>
      <p className="text-caption-1-medium text-text-secondary">Rows are seeds, columns are tests 1 to {LENGTH}, red marks a failure.</p>
    </>
  );
}
