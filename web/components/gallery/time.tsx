"use client";

// "How did the search go?" Views over test order.
import { useState } from "react";
import { CandlestickChart } from "@mui/x-charts-premium/CandlestickChart";
import { LineChartPro } from "@mui/x-charts-pro/LineChartPro";
import { LineChart } from "@mui/x-charts/LineChart";
import { ScatterChart } from "@mui/x-charts/ScatterChart";
import { SparkLineChart } from "@mui/x-charts/SparkLineChart";
import { C, chartSx } from "@/components/charts/chart-theme";
import { PHASES, PHASE_COLORS, PINS, RANDOM, RUNS, TPE, V_MAX, band, chunk, inside, mix, volts, wilson, type Row, type Run } from "./data";
import { GRID, L, Legend, Svg, T, W, WithPin } from "./kit";

const running = (rows: Row[]) => { let n = 0; return rows.map((r) => (n += r.fail ? 1 : 0)); };
const rolling = (rows: Row[], size: number, hit: (r: Row) => boolean) =>
  rows.map((_, i) => { const w = rows.slice(Math.max(0, i - size + 1), i + 1); return Math.round((w.filter(hit).length / w.length) * 100); });

export function ZoomCurve() {
  const n = Math.max(RUNS.tpe.search.length, RUNS.random.search.length);
  return (
    <LineChartPro
      height={320}
      margin={{ left: 0, right: 12, bottom: 0 }}
      xAxis={[{ height: 52, data: Array.from({ length: n }, (_, i) => i + 1), label: "Search test", zoom: { slider: { enabled: true } } }]}
      yAxis={[{ label: "Failures found", width: 48 }]}
      grid={{ horizontal: true }}
      series={[
        { data: running(RUNS.tpe.search), label: "Adaptive (TPE)", color: TPE, curve: "stepAfter", showMark: false, area: true },
        { data: running(RUNS.random.search), label: "Random", color: RANDOM, curve: "stepAfter", showMark: false },
      ]}
      sx={{ ...chartSx, "& .MuiLineChart-area": { fillOpacity: 0.15 } }}
    />
  );
}

export function TestWaffle({ run }: { run: Run }) {
  const cols = 40, s = W / cols;
  return (
    <>
      <Svg h={Math.ceil(run.rows.length / cols) * s + 4} label="One square per test, in order">
        {run.rows.map((r, i) => (
          <rect key={r.id} x={(i % cols) * s + 1} y={Math.floor(i / cols) * s + 1} width={s - 2} height={s - 2} rx="2.5" fill={r.fail ? C.fail : PHASE_COLORS[r.phase]} opacity={r.fail ? (r.phase === 3 ? 0.45 : 1) : 0.45}>
            <title>{`Test ${r.id}, ${PHASES[r.phase]}: ${r.fail ? "failed" : "passed"}`}</title>
          </rect>
        ))}
      </Svg>
      <Legend items={[["var(--color-text-error-primary)", "Failure"], ...PHASES.map((p, i) => [PHASE_COLORS[i], `${p} pass`] as [string, string])]} />
    </>
  );
}

export function LevelsOverTime({ run }: { run: Run }) {
  return (
    <WithPin>
      {(pin) => {
        const points = (fail: boolean) => run.search.filter((r) => r.fail === fail).map((r) => ({ id: r.id, x: r.id, y: +r.v[pin].toFixed(2) }));
        return (
          <ScatterChart
            height={300}
            margin={{ left: 0, right: 12, bottom: 0 }}
            xAxis={[{ height: 52, label: "Test", min: 0 }]}
            yAxis={[{ min: 0, max: V_MAX, label: `${PINS[pin].name} (V)`, width: 48 }]}
            series={[
              { data: points(false), label: "Pass", color: C.pass, markerSize: 3 },
              { data: points(true), label: "Failure", color: C.fail, markerSize: 4 },
            ]}
            grid={{ horizontal: true }}
            sx={chartSx}
          />
        );
      }}
    </WithPin>
  );
}

export function Stream({ run }: { run: Run }) {
  const N = 6, blocks = chunk(run.search, Math.max(1, Math.ceil(run.search.length / 16)));
  return (
    <WithPin>
      {(pin) => (
        <LineChart
          height={300}
          margin={{ left: 0, right: 12, bottom: 0 }}
          xAxis={[{ height: 52, data: blocks.map((b) => b[0].id), scaleType: "point", label: "Block starting at test" }]}
          yAxis={[{ label: "Width = tests per band", width: 28, disableTicks: true, valueFormatter: () => "" }]}
          series={Array.from({ length: N }, (_, k) => ({
            data: blocks.map((b) => b.filter((r) => band(r.c[pin], N) === k).length),
            label: `${((k * V_MAX) / N).toFixed(1)} V+`, stack: "s", stackOffset: "silhouette" as const, stackOrder: "none" as const,
            area: true, showMark: false, curve: "catmullRom" as const, color: mix(PINS[pin].color, 20 + k * 16),
          }))}
          sx={chartSx}
        />
      )}
    </WithPin>
  );
}

export function Ridgeline({ run }: { run: Run }) {
  const blocks = chunk(run.search, Math.max(1, Math.ceil(run.search.length / 8)));
  const grid = Array.from({ length: 60 }, (_, i) => (i / 59) * V_MAX);
  const x = (v: number) => 90 + (v / V_MAX) * (W - 100);
  return (
    <WithPin>
      {(pin) => (
        <Svg h={blocks.length * 34 + 60} label="Distribution of tried levels in each block of tests">
          {blocks.map((b, i) => {
            const d = grid.map((g) => b.reduce((n, r) => n + Math.exp(-0.5 * ((g - r.v[pin]) / 0.16) ** 2), 0) / b.length);
            const base = 44 + i * 34, scale = 58 / Math.max(0.35, ...d);
            return (
              <g key={i}>
                <path d={`M${x(0)} ${base}${d.map((v, k) => `L${x(grid[k])} ${base - v * scale}`).join("")}L${x(V_MAX)} ${base}Z`} fill={mix(PINS[pin].color, 70)} fillOpacity="0.8" stroke={PINS[pin].color} />
                <text x="0" y={base - 2} {...T}>Tests {b[0].id} to {b.at(-1)!.id}</text>
              </g>
            );
          })}
          {[run.region[pin][0], run.region[pin][1]].map((code) => <line key={code} x1={x(volts(code))} x2={x(volts(code))} y1="6" y2={blocks.length * 34 + 14} stroke={C.fail} strokeDasharray="4 4" />)}
          <text x={x(V_MAX / 2)} y={blocks.length * 34 + 40} textAnchor="middle" {...L}>{PINS[pin].name} level, 0 to {V_MAX} V. Dashed: failing range</text>
        </Svg>
      )}
    </WithPin>
  );
}

const hasWebGL = () => typeof document !== "undefined" && Boolean(document.createElement("canvas").getContext("webgl2"));
type Candle = [number, number, number, number]; // first, highest, lowest, last

// MUI's candlestick draws with WebGL only; this stands in where the browser has none.
function SvgCandles({ data, label }: { data: Candle[]; label: string }) {
  const w = (W - 44) / data.length, y = (v: number) => 250 - (v / V_MAX) * 230;
  return (
    <Svg h={274} label={label}>
      {[0, 1, 2, 3].map((v) => <g key={v}><line x1="40" x2={W} y1={y(v)} y2={y(v)} stroke={GRID} strokeDasharray="2 4" /><text x="34" y={y(v) + 3} textAnchor="end" {...T}>{v}</text></g>)}
      {data.map(([o, h, l, c], i) => {
        const x = 44 + i * w + w / 2, color = c >= o ? C.accent : C.fail;
        return (
          <g key={i}>
            <line x1={x} x2={x} y1={y(h)} y2={y(l)} stroke={color} strokeWidth="1.5" />
            <rect x={x - w * 0.3} width={w * 0.6} y={y(Math.max(o, c))} height={Math.max(1.5, Math.abs(y(o) - y(c)))} rx="1.5" fill={color} />
            <title>{`first ${o}, highest ${h}, lowest ${l}, last ${c} V`}</title>
          </g>
        );
      })}
      <text x={W / 2} y="270" textAnchor="middle" {...L}>{label}</text>
    </Svg>
  );
}

export function Candles({ run }: { run: Run }) {
  const blocks = chunk(run.search, 10);
  const [webgl] = useState(hasWebGL);
  const candles = (pin: number): Candle[] => blocks.map((b) => { const v = b.map((r) => +r.v[pin].toFixed(2)); return [v[0], Math.max(...v), Math.min(...v), v.at(-1)!]; });
  return (
    <WithPin>
      {(pin) => !webgl ? <SvgCandles data={candles(pin)} label={`${PINS[pin].name} (V), each candle is 10 tests. Green: ended higher than it began`} /> : (
        <CandlestickChart
          height={300}
          margin={{ left: 0, right: 12, bottom: 0 }}
          xAxis={[{ height: 52, data: blocks.map((b) => b[0].id), scaleType: "band", label: "Block of 10 tests, starting at" }]}
          yAxis={[{ min: 0, max: V_MAX, label: `${PINS[pin].name} (V)`, width: 48 }]}
          series={[{ data: candles(pin), label: "first / highest / lowest / last level" }]}
          grid={{ horizontal: true }}
          sx={chartSx}
        />
      )}
    </WithPin>
  );
}

export function Horizon({ run }: { run: Run }) {
  const rows = run.search;
  const x = (i: number) => 70 + (i / Math.max(1, rows.length - 1)) * (W - 76);
  return (
    <>
      <Svg h={4 * 52 + 24} label="Horizon chart: how often each LED was inside its failing range">
        {PINS.map((p, pin) => {
          const values = rolling(rows, 20, (r) => inside(run, r, pin));
          const top = pin * 52 + 4;
          return (
            <g key={p.key}>
              <clipPath id={`hz${pin}`}><rect x="70" y={top} width={W - 76} height="44" /></clipPath>
              <rect x="70" y={top} width={W - 76} height="44" fill="var(--color-background-secondary-default)" />
              <g clipPath={`url(#hz${pin})`}>
                {[0, 1, 2].map((layer) => (
                  <path key={layer} fill={p.color} opacity="0.42" d={`M${x(0)} ${top + 44}${values.map((v, i) => `L${x(i)} ${top + 44 - Math.max(0, v - layer * 33.4) * (44 / 33.4)}`).join("")}L${x(rows.length - 1)} ${top + 44}Z`} />
                ))}
              </g>
              <text x="0" y={top + 26} {...L}>{p.name}</text>
            </g>
          );
        })}
        <text x="70" y={4 * 52 + 18} {...T}>First test</text>
        <text x={W - 6} y={4 * 52 + 18} textAnchor="end" {...T}>Last test</text>
      </Svg>
      <p className="text-caption-1-medium text-text-secondary">Share of the last 20 tests inside the range. Each darker layer is another third.</p>
    </>
  );
}

export function RollingRate({ run }: { run: Run }) {
  return (
    <LineChart
      height={300}
      margin={{ left: 0, right: 12, bottom: 0 }}
      xAxis={[{ height: 52, data: run.search.map((r) => r.id), label: "Test" }]}
      yAxis={[{ min: 0, max: 100, label: "Failed, last 20 tests (%)", width: 48 }]}
      grid={{ horizontal: true }}
      series={[{ data: rolling(run.search, 20, (r) => r.fail), label: "Rolling failure rate", color: C.fail, area: true, showMark: false, curve: "monotoneX" }]}
      sx={{ ...chartSx, "& .MuiLineChart-area": { fillOpacity: 0.18 } }}
    />
  );
}

export function Confidence({ run }: { run: Run }) {
  const rows = run.planner === "random" ? run.search : run.search.filter((r) => r.phase === 0);
  const x = (i: number) => 40 + (i / Math.max(1, rows.length - 1)) * (W - 50), y = (v: number) => 260 - v * 2.4 * 240;
  let k = 0;
  const est = rows.map((r, i) => { k += r.fail ? 1 : 0; const [lo, hi] = wilson(k, i + 1); return { p: k / (i + 1), lo, hi }; });
  const clip = (v: number) => y(Math.min(v, 1 / 2.4));
  const true4 = run.region.reduce((n, [lo, hi]) => n * ((hi - lo + 1) / 256), 1);
  if (rows.length < 2) return <p className="text-body-regular text-text-secondary">Needs at least two random tests; this run stopped after {rows.length}.</p>;
  return (
    <>
      <Svg h={290} label="Failure share estimate narrowing as random tests accumulate">
        {[0, 0.1, 0.2, 0.3, 0.4].map((v) => <g key={v}><line x1="40" x2={W - 10} y1={y(v)} y2={y(v)} stroke={GRID} strokeDasharray="2 4" /><text x="34" y={y(v) + 3} textAnchor="end" {...T}>{v * 100}%</text></g>)}
        <path d={`M${est.map((e, i) => `${x(i)} ${clip(e.hi)}`).join("L")}L${[...est].reverse().map((e, i) => `${x(rows.length - 1 - i)} ${clip(e.lo)}`).join("L")}Z`} fill={C.accent} opacity="0.2" />
        <path d={`M${est.map((e, i) => `${x(i)} ${clip(e.p)}`).join("L")}`} fill="none" stroke={C.accent} strokeWidth="2" />
        <line x1="40" x2={W - 10} y1={y(true4)} y2={y(true4)} stroke={C.fail} strokeDasharray="6 4" />
        <text x={W - 10} y={y(true4) - 6} textAnchor="end" {...L}>measured box: {(true4 * 100).toFixed(1)}%</text>
        <text x={W / 2} y="284" textAnchor="middle" {...T}>{rows.length} random tests</text>
      </Svg>
      <Legend items={[["var(--color-accent-500)", "Estimate with 95% band"], ["var(--color-text-error-primary)", "Share implied by the measured edges"]]} />
    </>
  );
}

export function Sparks({ run }: { run: Run }) {
  return (
    <ul className="flex flex-col divide-y divide-border-table">
      {PINS.map((p, i) => (
        <li key={p.key} className="grid grid-cols-[6rem_minmax(0,1fr)_5rem] items-center gap-3 py-2">
          <span className="text-body-medium">{p.name} {p.pin}</span>
          <div className="h-12 w-full min-w-0"><SparkLineChart data={run.search.map((r) => +r.v[i].toFixed(2))} color={p.color} showTooltip showHighlight /></div>
          <span className="text-right text-caption-1-medium text-text-secondary tabular-nums">{Math.round((run.search.filter((r) => inside(run, r, i)).length / run.search.length) * 100)}% in range</span>
        </li>
      ))}
    </ul>
  );
}

