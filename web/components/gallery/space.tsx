"use client";

// "Where does it fail?" Views of the four-dimensional input space.
import { Heatmap } from "@mui/x-charts-pro/Heatmap";
import { BarChart } from "@mui/x-charts/BarChart";
import { LineChart } from "@mui/x-charts/LineChart";
import { C, chartSx, useDark } from "@/components/charts/chart-theme";
import { PINS, V_MAX, band, heat, quantile, share, volts, type Row, type Run } from "./data";
import { GRID, L, Legend, PASS_FAIL, Svg, T, W, WithPair, WithPin } from "./kit";

const dot = (fail: boolean) => (fail ? C.fail : C.pass);
const tip = (r: Row) => `Test ${r.id} ${r.fail ? "failed" : "passed"}: ${r.v.map((v, i) => `${PINS[i].name} ${v.toFixed(2)}`).join(", ")}`;
const sorted = (rows: Row[]) => [...rows].sort((a, b) => Number(a.fail) - Number(b.fail)); // failures drawn on top

export function Matrix({ run }: { run: Run }) {
  const S = 128, O = 28, pad = 6;
  const at = (code: number) => pad + (code / 255) * (S - 2 * pad);
  return (
    <>
      <svg viewBox={`0 0 ${O + 4 * S} ${4 * S + O}`} className="mx-auto w-full max-w-2xl" role="img" aria-label="Scatter matrix of all four LED levels">
        {PINS.map((py, j) => PINS.map((px, i) => {
          const x = O + i * S, y = j * S;
          const bins = Array.from({ length: 12 }, (_, k) => run.search.filter((r) => band(r.c[i], 12) === k));
          const max = Math.max(1, ...bins.map((b) => b.length));
          return (
            <g key={`${i}${j}`} transform={`translate(${x} ${y})`}>
              <rect x="1" y="1" width={S - 2} height={S - 2} rx="8" fill="none" stroke={GRID} />
              {i === j
                ? bins.map((b, k) => {
                    const f = b.filter((r) => r.fail).length, bw = (S - 2 * pad) / 12, h = (n: number) => (n / max) * (S - 36);
                    return (
                      <g key={k}>
                        <rect x={pad + k * bw + 1} width={bw - 2} y={S - pad - h(b.length)} height={h(b.length)} fill={C.pass} opacity="0.45" />
                        <rect x={pad + k * bw + 1} width={bw - 2} y={S - pad - h(f)} height={h(f)} fill={C.fail} />
                      </g>
                    );
                  })
                : sorted(run.search).map((r) => <circle key={r.id} cx={at(r.c[i])} cy={S - at(r.c[j])} r="1.9" fill={dot(r.fail)} opacity={r.fail ? 0.9 : 0.5} />)}
              {i === j && <text x={S / 2} y="18" textAnchor="middle" {...L}>{px.name}</text>}
              {i !== j && <rect x={at(run.region[i][0])} width={at(run.region[i][1]) - at(run.region[i][0])} y={S - at(run.region[j][1])} height={at(run.region[j][1]) - at(run.region[j][0])} fill="none" stroke={C.fail} strokeDasharray="3 3" />}
              {i === 0 && <text transform={`translate(-8 ${S / 2}) rotate(-90)`} textAnchor="middle" {...T}>{py.name}</text>}
              {j === 3 && <text x={S / 2} y={S + 14} textAnchor="middle" {...T}>{px.name}</text>}
            </g>
          );
        }))}
      </svg>
      <Legend items={PASS_FAIL} />
    </>
  );
}

export function PairHeatmap({ run }: { run: Run }) {
  const dark = useDark();
  const N = 8;
  const labels = Array.from({ length: N }, (_, i) => ((i * V_MAX) / N).toFixed(1));
  return (
    <WithPair>
      {(a, b) => {
        const data: [number, number, number][] = [];
        for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
          const cell = run.search.filter((r) => band(r.c[a], N) === i && band(r.c[b], N) === j);
          if (cell.length) data.push([i, j, Math.round(share(cell) * 100)]);
        }
        return (
          <Heatmap
            height={320}
            margin={{ left: 0, right: 8, top: 8, bottom: 0 }}
            xAxis={[{ height: 52, data: labels, label: `${PINS[a].name} from (V)` }]}
            yAxis={[{ data: labels, label: `${PINS[b].name} from (V)`, width: 52, reverse: true }]}
            zAxis={[{ min: 0, max: 100, colorMap: { type: "continuous", color: dark ? ["#26332c", "#ff6b6b"] : ["#f1f4f2", "#d92d20"] } }]}
            series={[{ data, label: "Failure share", valueFormatter: (v) => (v === null ? "" : `${v}% of tests here failed`), highlightScope: { highlight: "item", fade: "global" } }]}
            sx={chartSx}
          />
        );
      }}
    </WithPair>
  );
}

export function BubbleGrid({ run }: { run: Run }) {
  const N = 6, S = 46, X = 150;
  return (
    <WithPair>
      {(a, b) => {
        const cells = Array.from({ length: N * N }, (_, k) => run.search.filter((r) => band(r.c[a], N) === k % N && band(r.c[b], N) === Math.floor(k / N)));
        const max = Math.max(1, ...cells.map((c) => c.length));
        return (
          <Svg h={N * S + 36} label="Bubble grid: size is how many tests, colour is how many failed">
            {cells.map((cell, k) => {
              const cx = X + (k % N) * S + S / 2, cy = (N - 1 - Math.floor(k / N)) * S + S / 2;
              return (
                <g key={k}>
                  <circle cx={cx} cy={cy} r={cell.length ? 4 + Math.sqrt(cell.length / max) * (S / 2 - 6) : 1.5} fill={cell.length ? heat(share(cell)) : GRID}>
                    <title>{`${cell.length} tests, ${cell.filter((r) => r.fail).length} failed`}</title>
                  </circle>
                </g>
              );
            })}
            <text x={X + (N * S) / 2} y={N * S + 18} textAnchor="middle" {...L}>{PINS[a].name}: 0 to {V_MAX} V</text>
            <text transform={`translate(${X - 14} ${(N * S) / 2}) rotate(-90)`} textAnchor="middle" {...L}>{PINS[b].name}</text>
          </Svg>
        );
      }}
    </WithPair>
  );
}

export function Hexbin({ run }: { run: Run }) {
  const R = 19, S = 300, X = (W - S) / 2, wide = Math.sqrt(3) * R;
  const corners = Array.from({ length: 6 }, (_, i) => [R * Math.sin((i * Math.PI) / 3), R * Math.cos((i * Math.PI) / 3)]);
  return (
    <WithPair>
      {(a, b) => {
        const bins = new Map<string, { cx: number; cy: number; rows: Row[] }>();
        for (const r of run.search) {
          const px = (r.c[a] / 255) * S, py = S - (r.c[b] / 255) * S;
          const row0 = Math.round(py / (1.5 * R));
          let best = { d: Infinity, cx: 0, cy: 0 };
          for (const row of [row0 - 1, row0, row0 + 1]) {
            const offset = Math.abs(row % 2) * (wide / 2);
            const cx = Math.round((px - offset) / wide) * wide + offset, cy = row * 1.5 * R;
            const d = (cx - px) ** 2 + (cy - py) ** 2;
            if (d < best.d) best = { d, cx, cy };
          }
          const key = `${best.cx.toFixed(0)},${best.cy.toFixed(0)}`;
          if (!bins.has(key)) bins.set(key, { cx: best.cx, cy: best.cy, rows: [] });
          bins.get(key)!.rows.push(r);
        }
        return (
          <Svg h={S + 60} label="Hexagonal bins coloured by failure share">
            {[...bins.values()].map(({ cx, cy, rows }) => (
              <polygon key={`${cx},${cy}`} points={corners.map(([x, y]) => `${X + cx + x * 0.94},${20 + cy + y * 0.94}`).join(" ")} fill={heat(share(rows))} opacity={Math.min(1, 0.45 + rows.length / 6)}>
                <title>{`${rows.length} tests, ${rows.filter((r) => r.fail).length} failed`}</title>
              </polygon>
            ))}
            <text x={W / 2} y={S + 54} textAnchor="middle" {...L}>{PINS[a].name} across, {PINS[b].name} up</text>
          </Svg>
        );
      }}
    </WithPair>
  );
}

export function ParallelAxes({ run }: { run: Run }) {
  const x = (i: number) => 50 + (i * (W - 100)) / 3, y = (code: number) => 270 - (code / 255) * 240;
  return (
    <>
      <Svg label="Parallel coordinates across the four LEDs">
        {sorted(run.search).map((r) => (
          <path key={r.id} d={r.c.map((c, i) => `${i ? "L" : "M"}${x(i)} ${y(c)}`).join("")} fill="none" stroke={dot(r.fail)} strokeWidth={r.fail ? 1.3 : 0.8} strokeOpacity={r.fail ? 0.55 : 0.28}><title>{tip(r)}</title></path>
        ))}
        {PINS.map((p, i) => (
          <g key={p.key}>
            <rect x={x(i) - 5} width="10" y={y(run.region[i][1])} height={y(run.region[i][0]) - y(run.region[i][1])} rx="3" fill="none" stroke={C.fail} strokeWidth="1.5" />
            <line x1={x(i)} x2={x(i)} y1={30} y2={270} stroke={p.color} strokeWidth="2" />
            <text x={x(i)} y={18} textAnchor="middle" {...L}>{p.name} {p.pin}</text>
            <text x={x(i)} y={286} textAnchor="middle" {...T}>0 V</text>
          </g>
        ))}
      </Svg>
      <Legend items={PASS_FAIL} />
    </>
  );
}

export function RadViz({ run }: { run: Run }) {
  const cx = W / 2, cy = 160, R = 130;
  const anchor = (i: number) => [cx + R * Math.cos((i * Math.PI) / 2 - Math.PI / 2), cy + R * Math.sin((i * Math.PI) / 2 - Math.PI / 2)];
  return (
    <>
      <Svg h={320} label="RadViz projection of four dimensions">
        <circle cx={cx} cy={cy} r={R} fill="none" stroke={GRID} />
        {sorted(run.search).map((r) => {
          const total = r.c.reduce((a, b) => a + b, 0) || 1;
          const p = r.c.reduce((acc, c, i) => [acc[0] + (anchor(i)[0] * c) / total, acc[1] + (anchor(i)[1] * c) / total], [0, 0]);
          return <circle key={r.id} cx={p[0]} cy={p[1]} r="2.8" fill={dot(r.fail)} opacity="0.75"><title>{tip(r)}</title></circle>;
        })}
        {PINS.map((p, i) => {
          const [x, y] = anchor(i);
          return (
            <g key={p.key}>
              <circle cx={x} cy={y} r="7" fill={p.color} />
              <text x={x + (i === 1 ? 14 : i === 3 ? -14 : 0)} y={y + (i === 0 ? -14 : i === 2 ? 22 : 4)} textAnchor={i === 1 ? "start" : i === 3 ? "end" : "middle"} {...L}>{p.name}</text>
            </g>
          );
        })}
      </Svg>
      <Legend items={PASS_FAIL} />
    </>
  );
}

export function Andrews({ run }: { run: Run }) {
  const steps = Array.from({ length: 61 }, (_, i) => -Math.PI + (i / 60) * 2 * Math.PI);
  const f = (r: Row, t: number) => {
    const [a, b, c, d] = r.c.map((x) => x / 255);
    return a / Math.SQRT2 + b * Math.sin(t) + c * Math.cos(t) + d * Math.sin(2 * t);
  };
  const x = (i: number) => 20 + (i / 60) * (W - 40), y = (v: number) => 220 - v * 90;
  return (
    <>
      <Svg label="Andrews curves, one wave per test">
        <line x1="20" x2={W - 20} y1={y(0)} y2={y(0)} stroke={GRID} />
        {sorted(run.search).map((r) => (
          <path key={r.id} d={steps.map((t, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(f(r, t)).toFixed(1)}`).join("")} fill="none" stroke={dot(r.fail)} strokeWidth={r.fail ? 1.2 : 0.7} strokeOpacity={r.fail ? 0.5 : 0.25}><title>{tip(r)}</title></path>
        ))}
      </Svg>
      <Legend items={PASS_FAIL} />
    </>
  );
}

const groups = (run: Run, i: number) => [run.search.filter((r) => !r.fail).map((r) => r.v[i]), run.search.filter((r) => r.fail).map((r) => r.v[i])];
const colX = (i: number) => 52 + i * ((W - 60) / 4);
const lvl = (v: number) => 260 - (v / V_MAX) * 240;

function LevelAxes({ run }: { run: Run }) {
  return (
    <>
      {[0, V_MAX / 2, V_MAX].map((v) => (
        <g key={v}>
          <line x1="34" x2={W} y1={lvl(v)} y2={lvl(v)} stroke={GRID} strokeDasharray="2 4" />
          <text x="30" y={lvl(v) + 3} textAnchor="end" {...T}>{v.toFixed(1)}</text>
        </g>
      ))}
      {PINS.map((p, i) => (
        <g key={p.key}>
          <rect x={colX(i) + 2} width={(W - 60) / 4 - 14} y={lvl(volts(run.region[i][1]))} height={lvl(volts(run.region[i][0])) - lvl(volts(run.region[i][1]))} rx="6" fill={C.fail} opacity="0.07" />
          <text x={colX(i) + (W - 60) / 8 - 6} y="286" textAnchor="middle" {...L}>{p.name}</text>
        </g>
      ))}
    </>
  );
}

export function Beeswarm({ run }: { run: Run }) {
  return (
    <>
      <Svg label="Beeswarm of tested levels per LED, passes left and failures right">
        <LevelAxes run={run} />
        {PINS.map((p, i) => groups(run, i).map((values, g) => {
          const mid = colX(i) + 30 + g * 56, placed: [number, number][] = [];
          return [...values].sort((a, b) => a - b).map((v, k) => {
            const y = lvl(v);
            let dx = 0;
            for (let n = 0; n < 40; n++) {
              dx = (n % 2 ? 1 : -1) * Math.ceil(n / 2) * 3.4;
              if (!placed.some(([px, py]) => (px - dx) ** 2 + (py - y) ** 2 < 11)) break;
            }
            placed.push([dx, y]);
            return <circle key={`${p.key}${g}${k}`} cx={mid + Math.max(-26, Math.min(26, dx))} cy={y} r="1.8" fill={dot(g === 1)} />;
          });
        }))}
      </Svg>
      <Legend items={PASS_FAIL} />
    </>
  );
}

export function Violins({ run }: { run: Run }) {
  const grid = Array.from({ length: 50 }, (_, i) => (i / 49) * V_MAX);
  const density = (values: number[]) => grid.map((g) => values.reduce((n, v) => n + Math.exp(-0.5 * ((g - v) / 0.18) ** 2), 0) / (values.length || 1));
  return (
    <>
      <Svg label="Violin plot of passing and failing levels per LED">
        <LevelAxes run={run} />
        {PINS.map((p, i) => {
          const [pass, fail] = groups(run, i).map(density);
          const max = Math.max(...pass, ...fail), mid = colX(i) + (W - 60) / 8 - 6;
          const half = (d: number[], side: number) => `M${mid} ${lvl(0)}${d.map((v, k) => `L${mid + side * (v / max) * 52} ${lvl(grid[k])}`).join("")}L${mid} ${lvl(V_MAX)}Z`;
          return (
            <g key={p.key}>
              <path d={half(pass, -1)} fill={C.pass} opacity="0.55" />
              <path d={half(fail, 1)} fill={C.fail} opacity="0.75" />
            </g>
          );
        })}
      </Svg>
      <Legend items={PASS_FAIL} />
    </>
  );
}

export function BoxPlot({ run }: { run: Run }) {
  return (
    <>
      <Svg label="Box plot of passing and failing levels per LED">
        <LevelAxes run={run} />
        {PINS.map((p, i) => groups(run, i).map((values, g) => {
          if (!values.length) return null;
          const x = colX(i) + 14 + g * 54, [lo, q1, med, q3, hi] = [0, 0.25, 0.5, 0.75, 1].map((q) => lvl(quantile(values, q)));
          return (
            <g key={`${p.key}${g}`} stroke={dot(g === 1)} strokeWidth="1.5">
              <line x1={x + 15} x2={x + 15} y1={lo} y2={hi} />
              <rect x={x} width="30" y={q3} height={Math.max(1, q1 - q3)} rx="3" fill={dot(g === 1)} fillOpacity="0.25" />
              <line x1={x} x2={x + 30} y1={med} y2={med} strokeWidth="2.5" />
              <title>{`${g ? "Failures" : "Passes"}: median ${quantile(values, 0.5).toFixed(2)} V of ${values.length}`}</title>
            </g>
          );
        }))}
      </Svg>
      <Legend items={PASS_FAIL} />
    </>
  );
}

export function Histogram({ run }: { run: Run }) {
  const N = 16, labels = Array.from({ length: N }, (_, i) => ((i * V_MAX) / N).toFixed(1));
  return (
    <WithPin>
      {(pin) => {
        const count = (fail: boolean) => labels.map((_, k) => run.search.filter((r) => r.fail === fail && band(r.c[pin], N) === k).length);
        return (
          <BarChart
            height={300}
            margin={{ left: 0, right: 8, bottom: 0 }}
            xAxis={[{ height: 52, data: labels, label: `${PINS[pin].name} level from (V)`, scaleType: "band" }]}
            yAxis={[{ label: "Tests", width: 44 }]}
            series={[
              { data: count(true), label: "Failure", stack: "t", color: C.fail },
              { data: count(false), label: "Pass", stack: "t", color: C.pass },
            ]}
            borderRadius={3}
            sx={chartSx}
          />
        );
      }}
    </WithPin>
  );
}

export function ShareByLevel({ run }: { run: Run }) {
  const N = 12, x = Array.from({ length: N }, (_, i) => +(((i + 0.5) * V_MAX) / N).toFixed(2));
  return (
    <LineChart
      height={300}
      margin={{ left: 0, right: 8, bottom: 0 }}
      xAxis={[{ height: 52, data: x, scaleType: "point", label: "LED level, band centre (V)" }]}
      yAxis={[{ min: 0, label: "Failure share (%)", width: 48 }]}
      grid={{ horizontal: true }}
      series={PINS.map((p, i) => ({
        data: x.map((_, k) => {
          const cell = run.search.filter((r) => band(r.c[i], N) === k);
          return cell.length >= 3 ? Math.round(share(cell) * 100) : null; // too few tests to state a share
        }),
        label: p.name, color: p.color, curve: "monotoneX" as const, showMark: false,
      }))}
      sx={chartSx}
    />
  );
}

