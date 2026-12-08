"use client";

// Campaign anatomy and what the hardware actually puts on its pins.
import { useState } from "react";
import { SankeyChart } from "@mui/x-charts-pro/SankeyChart";
import { Gauge, gaugeClasses } from "@mui/x-charts/Gauge";
import { PieChart } from "@mui/x-charts/PieChart";
import { C, chartSx } from "@/components/charts/chart-theme";
import { PHASES, PHASE_COLORS, PINS, V_MAX, type Run } from "./data";
import { GRID, L, Legend, PASS_FAIL, Svg, T, W } from "./kit";

const split = (run: Run) => PHASES.map((_, p) => [false, true].map((fail) => run.rows.filter((r) => r.phase === p && r.fail === fail).length));

export function Sunburst({ run }: { run: Run }) {
  const counts = split(run);
  const inner = PHASES.map((label, p) => ({ id: label, label, value: counts[p][0] + counts[p][1], color: PHASE_COLORS[p] })).filter((d) => d.value);
  const outer = PHASES.flatMap((label, p) => counts[p].map((value, f) => ({ id: `${label}${f}`, label: `${label}: ${f ? "failed" : "passed"}`, value, color: f ? C.fail : C.pass }))).filter((d) => d.value);
  return (
    <>
      <PieChart
        height={300}
        hideLegend
        series={[
          { data: inner, innerRadius: 50, outerRadius: 95, paddingAngle: 1, cornerRadius: 4, highlightScope: { highlight: "item", fade: "global" } },
          { data: outer, innerRadius: 102, outerRadius: 135, paddingAngle: 1, cornerRadius: 4, highlightScope: { highlight: "item", fade: "global" } },
        ]}
      />
      <Legend items={[...PHASES.map((p, i) => [PHASE_COLORS[i], p] as [string, string]), ...PASS_FAIL]} />
    </>
  );
}

export function PhaseSankey({ run }: { run: Run }) {
  const counts = split(run);
  const links = PHASES.flatMap((p, i) => [
    ...(counts[i][0] + counts[i][1] ? [{ source: "All tests", target: p, value: counts[i][0] + counts[i][1] }] : []),
    ...(counts[i][0] ? [{ source: p, target: "Passed", value: counts[i][0] }] : []),
    ...(counts[i][1] ? [{ source: p, target: "Failed", value: counts[i][1] }] : []),
  ]);
  const used = new Set(links.flatMap((l) => [l.source, l.target]));
  const nodes = [
    { id: "All tests", color: "var(--color-accent-800)" },
    ...PHASES.map((id, i) => ({ id, color: PHASE_COLORS[i] })),
    { id: "Passed", color: C.pass },
    { id: "Failed", color: C.fail },
  ].filter((n) => used.has(n.id)).map((n) => ({ ...n, label: n.id }));
  return <SankeyChart height={320} series={{ data: { nodes, links }, linkOptions: { color: "target", opacity: 0.35 } }} sx={chartSx} />;
}

export function Gauges({ run }: { run: Run }) {
  const replays = run.rows.filter((r) => r.phase === 2);
  const probes = run.rows.filter((r) => r.phase === 3).length;
  const items = [
    { label: "Search budget used", value: run.search.length, max: run.budget, text: `${run.search.length}/${run.budget}` },
    { label: "Replays that failed again", value: replays.filter((r) => r.fail).length, max: Math.max(1, replays.length), text: replays.length ? `${replays.filter((r) => r.fail).length}/${replays.length}` : "none run" },
    { label: "Edges measured", value: run.region.length * 2, max: 8, text: `${run.region.length * 2}/8` },
    { label: "Tests spent on edges", value: probes, max: run.rows.length, text: `${Math.round((probes / run.rows.length) * 100)}%` },
  ];
  return (
    <ul className="grid grid-cols-2 gap-3">
      {items.map((g) => (
        <li key={g.label} className="flex flex-col items-center">
          <Gauge height={120} value={g.value} valueMax={g.max} startAngle={-110} endAngle={110} innerRadius="75%" cornerRadius="50%" text={g.text} sx={{ [`& .${gaugeClasses.valueArc}`]: { fill: C.accent }, [`& .${gaugeClasses.referenceArc}`]: { fill: "var(--color-background-secondary-default)" } }} />
          <span className="text-center text-caption-1-medium text-text-secondary">{g.label}</span>
        </li>
      ))}
    </ul>
  );
}

export function Bullets({ run }: { run: Run }) {
  const found = run.search.filter((r) => r.fail).length;
  const volume = run.region.reduce((n, [lo, hi]) => n * ((hi - lo + 1) / 256), 1);
  const items = [
    { label: "Failure rate in search", value: found / run.search.length, mark: volume, note: "line: what random testing would hit" },
    ...PINS.map((p, i) => ({
      label: `${p.name}: tests inside range`,
      value: run.search.filter((r) => r.c[i] >= run.region[i][0] && r.c[i] <= run.region[i][1]).length / run.search.length,
      mark: (run.region[i][1] - run.region[i][0] + 1) / 256,
      note: "line: width of the range",
    })),
  ];
  return (
    <ul className="flex flex-col gap-3">
      {items.map((b) => (
        <li key={b.label} title={b.note}>
          <p className="flex justify-between text-caption-1-medium text-text-secondary"><span>{b.label}</span><span className="tabular-nums">{Math.round(b.value * 100)}% (random {Math.round(b.mark * 100)}%)</span></p>
          <span className="relative mt-1 block h-5 rounded-md bg-background-secondary-default">
            <span className="absolute inset-y-1.5 left-0 rounded-full bg-accent-500" style={{ width: `${b.value * 100}%` }} />
            <span className="absolute inset-y-0 w-0.5 bg-text-primary" style={{ left: `${b.mark * 100}%` }} />
          </span>
        </li>
      ))}
    </ul>
  );
}

export function DotWaffle({ run }: { run: Run }) {
  const pct = Math.round((run.search.filter((r) => r.fail).length / run.search.length) * 100);
  return (
    <div className="flex flex-col items-center gap-3">
      <div className="grid grid-cols-10 gap-1.5" role="img" aria-label={`${pct} of every 100 search tests failed`}>
        {Array.from({ length: 100 }, (_, i) => <span key={i} className="size-5 rounded-md" style={{ background: i < pct ? C.fail : "var(--color-background-secondary-default)" }} />)}
      </div>
      <p className="text-body-medium">{pct} of every 100 search tests failed</p>
    </div>
  );
}

const HZ = ["490 Hz", "976 Hz", "976 Hz", "490 Hz"]; // classic Nano: D5 and D6 run on Timer0

export function Scope({ run }: { run: Run }) {
  const [fail, setFail] = useState(true);
  const pick = run.search.find((r) => r.fail === fail) ?? run.rows.find((r) => r.fail === fail)!;
  const x0 = 96, span = W - x0 - 10, ms = 6;
  const x = (t: number) => x0 + (t / ms) * span;
  return (
    <>
      <div className="flex gap-2">
        {[true, false].map((f) => (
          <button key={String(f)} type="button" onClick={() => setFail(f)} aria-pressed={fail === f} className="cursor-pointer rounded-lg px-3 py-1 text-body-medium aria-pressed:bg-accent-500 aria-pressed:text-text-white">
            {f ? "A failing test" : "A passing test"}
          </button>
        ))}
      </div>
      <Svg h={5 * 52 + 20} label="PWM waveforms on the four input pins and the output pin">
        {Array.from({ length: ms + 1 }, (_, t) => <g key={t}><line x1={x(t)} x2={x(t)} y1="0" y2={5 * 52} stroke={GRID} strokeDasharray="2 4" /><text x={x(t)} y={5 * 52 + 14} textAnchor="middle" {...T}>{t} ms</text></g>)}
        {PINS.map((p, i) => {
          const duty = pick.c[i] / 255, period = 1000 / (i === 1 || i === 2 ? 976 : 490), top = i * 52 + 10, base = top + 30;
          let d = `M${x(0)} ${base}`;
          for (let t = 0; t < ms; t += period) {
            if (duty > 0) d += `L${x(t)} ${base}L${x(t)} ${top}L${x(Math.min(ms, t + period * duty))} ${top}`;
            if (duty < 1 && t + period * duty < ms) d += `L${x(t + period * duty)} ${base}L${x(Math.min(ms, t + period))} ${base}`;
          }
          return (
            <g key={p.key}>
              <text x="0" y={top + 12} {...L}>{p.name} {p.pin}</text>
              <text x="0" y={top + 26} {...T}>{Math.round(duty * 100)}% · {HZ[i]}</text>
              <path d={d} fill="none" stroke={p.color} strokeWidth="2" />
            </g>
          );
        })}
        <text x="0" y={4 * 52 + 22} {...L}>Output D10</text>
        <text x="0" y={4 * 52 + 36} {...T}>{pick.fail ? "stays low: LED dark" : "high: LED lit"}</text>
        <line x1={x(0)} x2={x(ms)} y1={4 * 52 + (pick.fail ? 40 : 10)} y2={4 * 52 + (pick.fail ? 40 : 10)} stroke={pick.fail ? C.fail : C.accent} strokeWidth="3" />
      </Svg>
      <p className="text-caption-1-medium text-text-secondary">Drawn from the duty codes of test {pick.id}; a 5 V pin, so average voltage is duty × 5 V, not the {V_MAX} V contract level. Not a measurement.</p>
    </>
  );
}
