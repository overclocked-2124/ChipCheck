"use client";

// "What exactly breaks it?" Views of the measured failing region and the interaction behind it.
import { BarChartPremium } from "@mui/x-charts-premium/BarChartPremium";
import { RadialBarChart } from "@mui/x-charts-premium/RadialBarChart";
import { RadialLineChart } from "@mui/x-charts-premium/RadialLineChart";
import { FunnelChart } from "@mui/x-charts-pro/FunnelChart";
import { RadarChart } from "@mui/x-charts/RadarChart";
import { BarChart } from "@mui/x-charts/BarChart";
import { C, chartSx } from "@/components/charts/chart-theme";
import { PINS, V_MAX, band, heat, inside, share, volts, type Run } from "./data";
import { GRID, L, Legend, Svg, T, W } from "./kit";

const names = PINS.map((p) => p.name);
const lows = (run: Run) => run.region.map(([lo]) => +volts(lo).toFixed(2));
const highs = (run: Run) => run.region.map(([, hi]) => +volts(hi).toFixed(2));

export function RangeBars({ run }: { run: Run }) {
  return (
    <BarChartPremium
      height={280}
      layout="horizontal"
      margin={{ left: 0, right: 16, bottom: 0 }}
      yAxis={[{ data: names, scaleType: "band", width: 64 }]}
      xAxis={[{ height: 52, min: 0, max: V_MAX, label: "Level (V)" }]}
      series={[{ type: "rangeBar", data: run.region.map(([lo, hi]) => [+volts(lo).toFixed(2), +volts(hi).toFixed(2)] as [number, number]), label: "Failing range", color: C.fail, valueFormatter: (v) => (v ? `${v[0]} to ${v[1]} V` : "") }]}
      grid={{ vertical: true }}
      borderRadius={6}
      sx={chartSx}
    />
  );
}

export function RangeRings({ run }: { run: Run }) {
  const lo = lows(run), hi = highs(run);
  const grey = "var(--ring-pass)";
  const wide = (v: number | null) => (v === null ? null : `${v.toFixed(2)} V wide`);
  return (
    <>
      <RadialBarChart
        height={340}
        hideLegend
        margin={{ left: 120, right: 8, top: 28, bottom: 32 }}
        radiusAxis={[{ scaleType: "band", data: names.map((n, i) => `${n}  ${lo[i].toFixed(2)} to ${hi[i].toFixed(2)} V`), minRadius: 36 }]}
        rotationAxis={[{ min: 0, max: V_MAX, startAngle: 0, endAngle: 270, valueFormatter: (v: number) => `${v} V` }]}
        series={[
          { layout: "horizontal", data: lo, stack: "r", color: grey, label: "Passes below", valueFormatter: wide },
          { layout: "horizontal", data: hi.map((h, i) => +(h - lo[i]).toFixed(2)), stack: "r", color: C.fail, label: "Fails", valueFormatter: wide },
          { layout: "horizontal", data: hi.map((h) => +(V_MAX - h).toFixed(2)), stack: "r", color: grey, label: "Passes above", valueFormatter: wide },
        ]}
      />
      <Legend items={[["var(--color-text-error-primary)", "Fails"], [grey, "Passes"]]} />
    </>
  );
}

export function FailRadar({ run }: { run: Run }) {
  const mean = PINS.map((_, i) => {
    const passes = run.search.filter((r) => !r.fail);
    return +(passes.reduce((n, r) => n + r.v[i], 0) / (passes.length || 1)).toFixed(2);
  });
  return (
    <RadarChart
      height={320}
      radar={{ metrics: names.map((name) => ({ name, min: 0, max: V_MAX })) }}
      series={[
        { label: "Upper edge", data: highs(run), color: C.fail, fillArea: true },
        { label: "Lower edge", data: lows(run), color: "var(--color-accent-500)", fillArea: true },
        { label: "Average passing level", data: mean, color: C.muted },
      ]}
      sx={chartSx}
    />
  );
}

export function PolarShare({ run }: { run: Run }) {
  const N = 12;
  return (
    <RadialLineChart
      height={340}
      rotationAxis={[{ scaleType: "point", data: Array.from({ length: N }, (_, k) => `${((k * V_MAX) / N).toFixed(1)} V`), endAngle: 330 }]}
      radiusAxis={[{ min: 0, minRadius: 20 }]}
      series={PINS.map((p, i) => ({
        label: p.name, color: p.color, curve: "catmullRom" as const,
        data: Array.from({ length: N }, (_, k) => { const cell = run.search.filter((r) => band(r.c[i], N) === k); return cell.length >= 3 ? Math.round(share(cell) * 100) : 0; }),
      }))}
      grid={{ radius: true, rotation: true }}
    />
  );
}

export function AndFunnel({ run }: { run: Run }) {
  let rows = run.search;
  const steps = [{ value: rows.length, label: "All search tests", color: "var(--color-chart-9)" }];
  PINS.forEach((p, i) => {
    rows = rows.filter((r) => inside(run, r, i));
    steps.push({ value: rows.length, label: `+ ${p.name} in range`, color: i === 3 ? "var(--color-text-error-primary)" : `color-mix(in srgb, var(--color-chart-9) ${85 - i * 15}%, var(--color-background-primary-default))` });
  });
  return (
    <>
      <FunnelChart height={300} series={[{ data: steps, sectionLabel: { position: { vertical: "middle", horizontal: "center" } }, curve: "linear" }]} sx={chartSx} />
      <ol className="grid grid-cols-5 gap-1 text-center text-caption-1-medium text-text-secondary">
        {steps.map((s) => <li key={s.label}><span className="block text-body-medium text-text-primary tabular-nums">{s.value}</span>{s.label}</li>)}
      </ol>
    </>
  );
}

export function UpSet({ run }: { run: Run }) {
  const sets = Array.from({ length: 16 }, (_, mask) => ({
    mask, rows: run.search.filter((r) => PINS.every((_, i) => inside(run, r, i) === Boolean(mask & (1 << i)))),
  })).sort((a, b) => b.rows.length - a.rows.length);
  const max = Math.max(1, ...sets.map((s) => s.rows.length));
  const x = (k: number) => 80 + k * ((W - 88) / 16) + 12;
  return (
    <Svg h={300} label="UpSet plot: which pins were in range, how many tests, and how many failed">
      <text x="0" y="20" {...L}>Tests</text>
      {sets.map(({ mask, rows }, k) => {
        const h = (n: number) => (n / max) * 140, fails = rows.filter((r) => r.fail).length;
        const on = PINS.map((_, i) => i).filter((i) => mask & (1 << i));
        return (
          <g key={mask}>
            <rect x={x(k) - 10} width="20" y={170 - h(rows.length)} height={h(rows.length)} rx="3" fill={C.pass} opacity="0.5" />
            <rect x={x(k) - 10} width="20" y={170 - h(fails)} height={h(fails)} rx="3" fill={C.fail} />
            <text x={x(k)} y={164 - h(rows.length)} textAnchor="middle" {...T}>{rows.length}</text>
            {on.length > 1 && <line x1={x(k)} x2={x(k)} y1={196 + on[0] * 24} y2={196 + on.at(-1)! * 24} stroke="var(--color-text-secondary)" strokeWidth="3" />}
            {PINS.map((p, i) => <circle key={p.key} cx={x(k)} cy={196 + i * 24} r="6.5" fill={mask & (1 << i) ? p.color : GRID} />)}
            <title>{`In range: ${on.map((i) => PINS[i].name).join(", ") || "none"}. ${fails} of ${rows.length} failed.`}</title>
          </g>
        );
      })}
      {PINS.map((p, i) => <text key={p.key} x="0" y={200 + i * 24} {...L}>{p.name} in range</text>)}
    </Svg>
  );
}

export function SpaceWaterfall({ run }: { run: Run }) {
  const widths = run.region.map(([lo, hi]) => (hi - lo + 1) / 256);
  const left = widths.reduce<number[]>((acc, w) => [...acc, acc.at(-1)! * w], [1]);
  const labels = ["All inputs", ...PINS.map((p) => `${p.name} range`), "Fails"];
  const after = [...left, left.at(-1)!].map((v) => +(v * 100).toFixed(1));
  const base = [0, ...left.slice(1).map((v) => +(v * 100).toFixed(1)), 0];
  const step = after.map((v, i) => (i === 0 || i === 5 ? v : +((left[i - 1] - left[i]) * 100).toFixed(1)));
  return (
    <BarChart
      height={300}
      margin={{ left: 0, right: 8, bottom: 0 }}
      xAxis={[{ data: labels, scaleType: "band" }]}
      yAxis={[{ min: 0, max: 100, label: "Share of input space (%)", width: 48 }]}
      series={[
        { data: base, stack: "w", color: "transparent", valueFormatter: () => null },
        { data: step.map((v, i) => (i === 5 ? 0 : v)), stack: "w", label: "Ruled out by this pin", color: C.pass },
        { data: step.map((v, i) => (i === 5 ? v : 0)), stack: "w", label: "Left: all four in range", color: C.fail },
      ]}
      borderRadius={3}
      sx={chartSx}
    />
  );
}

export function Treemap({ run }: { run: Run }) {
  const cells = Array.from({ length: 16 }, (_, mask) => {
    const rows = run.search.filter((r) => r.c.every((c, i) => (c > 127) === Boolean(mask & (1 << i))));
    return { mask, rows };
  }).filter((c) => c.rows.length).sort((a, b) => b.rows.length - a.rows.length);
  // Slice and dice: split the list in half by weight, alternating direction.
  const out: { x: number; y: number; w: number; h: number; mask: number; rows: Run["search"] }[] = [];
  const split = (items: typeof cells, x: number, y: number, w: number, h: number) => {
    if (items.length === 1) { out.push({ x, y, w, h, ...items[0] }); return; }
    const total = items.reduce((n, c) => n + c.rows.length, 0);
    let sum = 0, k = 0;
    while (k < items.length - 1 && sum + items[k].rows.length / 2 < total / 2) sum += items[k++].rows.length;
    k = Math.max(1, k);
    const part = items.slice(0, k).reduce((n, c) => n + c.rows.length, 0) / total;
    if (w > h) { split(items.slice(0, k), x, y, w * part, h); split(items.slice(k), x + w * part, y, w * (1 - part), h); }
    else { split(items.slice(0, k), x, y, w, h * part); split(items.slice(k), x, y + h * part, w, h * (1 - part)); }
  };
  if (cells.length) split(cells, 0, 0, W, 300);
  return (
    <Svg label="Treemap of the sixteen low and high corners of the input space">
      {out.map((c) => {
        const code = PINS.map((p, i) => `${p.name[0]}${c.mask & (1 << i) ? "↑" : "↓"}`).join(" ");
        return (
          <g key={c.mask}>
            <rect x={c.x + 1.5} y={c.y + 1.5} width={Math.max(0, c.w - 3)} height={Math.max(0, c.h - 3)} rx="6" fill={heat(share(c.rows))} />
            {c.w > 70 && c.h > 34 && (
              <>
                <text x={c.x + 8} y={c.y + 18} fontSize="11" className="fill-text-primary">{code}</text>
                <text x={c.x + 8} y={c.y + 32} fontSize="10" className="fill-text-primary">{Math.round(share(c.rows) * 100)}% of {c.rows.length}</text>
              </>
            )}
            <title>{`${code}: ${c.rows.filter((r) => r.fail).length} of ${c.rows.length} failed`}</title>
          </g>
        );
      })}
    </Svg>
  );
}

export function EdgeZoom({ run }: { run: Run }) {
  const probes = run.rows.filter((r) => r.phase === 3);
  const cell = 24, X = 120;
  return (
    <Svg h={8 * 34 + 24} label="The eight measured edges, code by code">
      {PINS.flatMap((p, i) => run.region[i].map((edge, side) => {
        const y = i * 68 + side * 34;
        return (
          <g key={`${p.key}${side}`}>
            <circle cx="6" cy={y + 13} r="5" fill={p.color} />
            <text x="18" y={y + 17} {...L}>{p.name} {side ? "high" : "low"} edge</text>
            {Array.from({ length: 12 }, (_, k) => {
              const code = edge + k - (side ? 5 : 6);
              const hit = probes.find((r) => r.c[i] === code && r.c.every((c, j) => j === i || (c >= run.region[j][0] && c <= run.region[j][1])));
              return (
                <g key={code}>
                  <rect x={X + k * (cell + 2)} y={y + 2} width={cell} height="22" rx="4" fill={hit ? (hit.fail ? C.fail : C.pass) : "none"} stroke={GRID} opacity={hit && !hit.fail ? 0.55 : 1} />
                  <title>{`Code ${code}: ${hit ? (hit.fail ? "failed" : "passed") : "not probed"}`}</title>
                </g>
              );
            })}
            <text x={X + 12 * (cell + 2) + 6} y={y + 17} {...T}>{edge} = {volts(edge).toFixed(2)} V</text>
          </g>
        );
      }))}
    </Svg>
  );
}
