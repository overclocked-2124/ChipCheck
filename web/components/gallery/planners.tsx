"use client";

// "Is the adaptive planner worth it?" Thirty seeds of each planner, 120 search tests per run.
import { LineChart } from "@mui/x-charts/LineChart";
import { C, chartSx } from "@/components/charts/chart-theme";
import { RANDOM, SEEDS, TPE, mix, quantile } from "./data";
import { GRID, L, Legend, Svg, T, W } from "./kit";

const tpe = SEEDS.filter((s) => s.planner === "tpe");
const random = SEEDS.filter((s) => s.planner === "random");
const GROUPS = [{ name: "Adaptive (TPE)", color: TPE, runs: tpe }, { name: "Random", color: RANDOM, runs: random }];
const LENGTH = tpe[0].fails.length;
const EXPLORE = Math.floor(LENGTH * 0.25);
const total = (f: number[]) => f.reduce((a, b) => a + b, 0);
const cumulative = (f: number[]) => { let n = 0; return f.map((v) => (n += v)); };
const legend = <Legend items={GROUPS.map((g) => [g.color, g.name] as [string, string])} />;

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

export function SeedBox() {
  const max = Math.max(...SEEDS.map((s) => total(s.fails)));
  const x = (v: number) => 90 + (v / max) * (W - 110);
  return (
    <Svg h={230} label="Failures per seed for each planner, box plot with every seed">
      {[0, 0.25, 0.5, 0.75, 1].map((f) => <g key={f}><line x1={x(f * max)} x2={x(f * max)} y1="14" y2="196" stroke={GRID} strokeDasharray="2 4" /><text x={x(f * max)} y="210" textAnchor="middle" {...T}>{Math.round(f * max)}</text></g>)}
      {GROUPS.map((g, row) => {
        const values = g.runs.map((r) => total(r.fails)), y = 60 + row * 96;
        const [lo, q1, med, q3, hi] = [0, 0.25, 0.5, 0.75, 1].map((q) => x(quantile(values, q)));
        return (
          <g key={g.name}>
            <text x="0" y={y + 4} {...L}>{g.name.split(" ")[0]}</text>
            <line x1={lo} x2={hi} y1={y} y2={y} stroke={g.color} strokeWidth="1.5" />
            <rect x={q1} width={Math.max(2, q3 - q1)} y={y - 18} height="36" rx="5" fill={g.color} fillOpacity="0.25" stroke={g.color} />
            <line x1={med} x2={med} y1={y - 18} y2={y + 18} stroke={g.color} strokeWidth="3" />
            {g.runs.map((r, i) => <circle key={r.seed} cx={x(total(r.fails))} cy={y + 24 + (i % 4) * 5} r="2.5" fill={g.color}><title>{`Seed ${r.seed}: ${total(r.fails)} failures`}</title></circle>)}
            <text x={med} y={y - 24} textAnchor="middle" {...L}>median {Math.round(quantile(values, 0.5))}</text>
          </g>
        );
      })}
      <text x={x(max / 2)} y="226" textAnchor="middle" {...T}>Failures found in {LENGTH} tests</text>
    </Svg>
  );
}

export function Dumbbell() {
  const max = Math.max(...SEEDS.map((s) => total(s.fails)));
  const x = (v: number) => 60 + (v / max) * (W - 74);
  return (
    <>
      <Svg h={tpe.length * 12 + 30} label="Per seed, failures found by each planner">
        {tpe.map((a, i) => {
          const b = random.find((r) => r.seed === a.seed)!, y = 8 + i * 12;
          return (
            <g key={a.seed}>
              {i % 5 === 0 && <text x="0" y={y + 3} {...T}>Seed {a.seed}</text>}
              <line x1={x(total(b.fails))} x2={x(total(a.fails))} y1={y} y2={y} stroke={GRID} strokeWidth="3" />
              <circle cx={x(total(b.fails))} cy={y} r="4" fill={RANDOM} />
              <circle cx={x(total(a.fails))} cy={y} r="4" fill={TPE} />
              <title>{`Seed ${a.seed}: adaptive ${total(a.fails)}, random ${total(b.fails)}`}</title>
            </g>
          );
        })}
        {[0, 0.5, 1].map((f) => <text key={f} x={x(f * max)} y={tpe.length * 12 + 22} textAnchor="middle" {...T}>{Math.round(f * max)}</text>)}
      </Svg>
      {legend}
    </>
  );
}

export function Survival() {
  const x = (i: number) => 40 + (i / 40) * (W - 50), y = (v: number) => 250 - v * 230;
  return (
    <>
      <Svg h={290} label="Share of seeds that found a new failure by test number">
        {[0, 0.5, 1].map((v) => <g key={v}><line x1="40" x2={W - 10} y1={y(v)} y2={y(v)} stroke={GRID} strokeDasharray="2 4" /><text x="34" y={y(v) + 3} textAnchor="end" {...T}>{v * 100}%</text></g>)}
        {GROUPS.map((g, row) => {
          const firsts = g.runs.map((r) => r.fails.indexOf(1, 1) + 1).filter((n) => n > 0);
          const d = Array.from({ length: 41 }, (_, t) => `${t ? "H" : "M"}${x(t)}${t ? "V" : " "}${y(firsts.filter((f) => f <= t).length / g.runs.length)}`).join("");
          return <path key={g.name} d={d} fill="none" stroke={g.color} strokeWidth={row ? 2 : 4} strokeDasharray={row ? "5 4" : undefined} />;
        })}
        {[2, 10, 20, 30, 40].map((t) => <text key={t} x={x(t)} y="266" textAnchor="middle" {...T}>{t}</text>)}
        <text x={W / 2} y="284" textAnchor="middle" {...L}>Test number (the fixed first test is not counted)</text>
      </Svg>
      {legend}
    </>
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

export function Slope() {
  const rate = (runs: typeof tpe, a: number, b: number) => runs.reduce((n, r) => n + total(r.fails.slice(a, b)), 0) / (runs.length * (b - a));
  const y = (v: number) => 240 - v * 320;
  return (
    <>
      <Svg h={280} label="Hit rate during exploration and during search">
        {["Exploration (random for both)", "Planner search"].map((label, i) => (
          <g key={label}><line x1={140 + i * 280} x2={140 + i * 280} y1="20" y2="244" stroke={GRID} /><text x={140 + i * 280} y="268" textAnchor="middle" {...L}>{label}</text></g>
        ))}
        {GROUPS.map((g, row) => {
          const a = rate(g.runs, 1, EXPLORE), b = rate(g.runs, EXPLORE, LENGTH);
          return (
            <g key={g.name}>
              <line x1="140" x2="420" y1={y(a)} y2={y(b)} stroke={g.color} strokeWidth="3" />
              <circle cx="140" cy={y(a)} r="6" fill={g.color} />
              <circle cx="420" cy={y(b)} r="6" fill={g.color} />
              <text x="128" y={y(a) + (row ? 14 : -4)} textAnchor="end" {...L}>{Math.round(a * 100)}%</text>
              <text x="432" y={y(b) + 4} {...L}>{Math.round(b * 100)}%</text>
            </g>
          );
        })}
      </Svg>
      {legend}
    </>
  );
}
