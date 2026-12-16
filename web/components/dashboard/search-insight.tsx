"use client";

import { useMemo, useState } from "react";
import { V_MAX, type ChannelDef, type Region, type Trial } from "@/lib/contract";
import { isFail, isJudged, isSearch, stats, windows } from "@/lib/stats";
import { Panel } from "./panel";

const W = 640;
const grid = "var(--color-border-button-default)";
const search = (trials: Trial[]) => trials.filter((t) => isSearch(t) && isJudged(t));

/** A pin matters when its failing range is narrower than the whole 0 to 3.3 V axis. */
function matterPins(trials: Trial[], regions: Region[], channels: readonly ChannelDef[]) {
  const w = windows(trials, regions, channels);
  return channels
    .map((c, i) => ({ c, w: w[i] }))
    .filter((x): x is { c: ChannelDef; w: NonNullable<typeof x.w> } => Boolean(x.w?.probed) && (x.w!.low > 0.01 || x.w!.high < V_MAX - 0.01))
    .sort((a, b) => a.w.high - a.w.low - (b.w.high - b.w.low));
}

const Empty = ({ children }: { children: string }) => <p className="grid h-40 place-items-center text-center text-body-regular text-text-secondary">{children}</p>;

/** Where the planner tried one pin, block of tests by block of tests: the ridges slide toward the failing range as it learns. */
export function VoltageShift({ trials, regions, channels }: { trials: Trial[]; regions: Region[]; channels: readonly ChannelDef[] }) {
  const [picked, setPicked] = useState<string | null>(null);
  const matters = useMemo(() => matterPins(trials, regions, channels), [trials, regions, channels]);
  const key = picked ?? matters[0]?.c.key ?? channels[0]?.key ?? "";
  const rows = search(trials);
  const block = Math.max(8, Math.ceil(rows.length / 10));
  const ridges = useMemo(() => {
    const out: { from: number; ys: number[]; n: number }[] = [];
    for (let i = 0; i < rows.length; i += block) {
      const chunk = rows.slice(i, i + block).map((t) => t.requested[key] ?? 0);
      const ys = Array.from({ length: 65 }, (_, g) => {
        const x = (g / 64) * V_MAX;
        return chunk.reduce((s, v) => s + Math.exp(-0.5 * ((x - v) / 0.18) ** 2), 0) / chunk.length;
      });
      out.push({ from: rows[i]!.id, ys, n: chunk.length });
    }
    return out;
  }, [rows, block, key]);
  const win = matters.find((m) => m.c.key === key)?.w;
  const L = 58, R = 8, step = 22, H = ridges.length * step + 70, x = (v: number) => L + (v / V_MAX) * (W - L - R);
  const pins = matters.length ? matters.map((m) => m.c) : channels;
  return (
    <Panel
      title="How the tried voltages shift over time"
      description="Each ridge is one block of search tests. Higher means more tries at that voltage."
      action={
        <select aria-label="Pin" value={key} onChange={(e) => setPicked(e.target.value)} className="h-8 rounded-lg border border-border-button-default bg-background-primary-default px-2 font-mono text-caption-1-medium text-text-primary outline-none focus:border-accent-500">
          {pins.map((c) => <option key={c.key} value={c.key}>{c.pin}</option>)}
        </select>
      }
    >
      {rows.length < 12 ? <Empty>Ridges appear after a dozen search tests.</Empty> : (
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`Voltages tried on ${key} over time`}>
          {win ? <rect x={x(win.low)} y={0} width={Math.max(2, x(win.high) - x(win.low))} height={H - 24} fill="var(--color-text-error-primary)" opacity={0.08} /> : null}
          {[0, 1, 2, 3].map((v) => <g key={v}><line x1={x(v)} x2={x(v)} y1={0} y2={H - 24} stroke={grid} /><text x={x(v)} y={H - 8} textAnchor="middle" fontSize={10} className="fill-text-secondary">{v} V</text></g>)}
          {ridges.map((r, i) => {
            const base = 56 + i * step, d = r.ys.map((y, g) => `${g ? "L" : "M"}${x((g / 64) * V_MAX).toFixed(1)} ${(base - y * 46).toFixed(1)}`).join("");
            return (
              <g key={r.from}>
                <path d={`${d}L${x(V_MAX)} ${base}L${x(0)} ${base}Z`} fill="var(--color-accent-500)" opacity={0.18 + (i / ridges.length) * 0.35} stroke="var(--color-accent-500)" strokeWidth={1} />
                <text x={L - 6} y={base} textAnchor="end" fontSize={9} className="fill-text-secondary tabular-nums">#{r.from}</text>
              </g>
            );
          })}
        </svg>
      )}
      <p className="text-caption-1-medium text-text-secondary">{win ? `The shaded band is where ${channels.find((c) => c.key === key)?.pin} fails. ` : ""}Random tests spread over the whole axis; a steering planner bunches up where failures were found.</p>
    </Panel>
  );
}

/** Share of the last 20 search tests that failed, against the random baseline. */
export function FindingRate({ trials, channels }: { trials: Trial[]; channels: readonly ChannelDef[] }) {
  const s = stats(trials, [], channels);
  const rows = search(trials), WIN = 20;
  if (rows.length < WIN + 2) return <Panel title="Is the search finding more failures?"><Empty>Appears after about 20 search tests.</Empty></Panel>;
  const pts = rows.map((_, i) => { const w = rows.slice(Math.max(0, i - WIN + 1), i + 1); return w.filter(isFail).length / w.length; });
  const top = Math.max(0.1, ...pts, s.rate ?? 0), L = 44, H = 240, x = (i: number) => L + (i / (pts.length - 1)) * (W - L - 8), y = (v: number) => 10 + (1 - v / top) * (H - 40);
  const line = pts.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join("");
  return (
    <Panel title="Is the search finding more failures?" description={`Share of the last ${WIN} search tests that failed. A climbing line means the planner is closing in.`}>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Rolling failure share over search tests">
        {[0, 0.5, 1].map((f) => <g key={f}><line x1={L} x2={W - 8} y1={y(top * f)} y2={y(top * f)} stroke={grid} /><text x={L - 6} y={y(top * f) + 4} textAnchor="end" fontSize={10} className="fill-text-secondary">{Math.round(top * f * 100)}%</text></g>)}
        {s.rate !== null ? <><line x1={L} x2={W - 8} y1={y(s.rate)} y2={y(s.rate)} stroke="var(--color-foreground-icon-tertiary)" strokeDasharray="5 5" /><text x={W - 10} y={y(s.rate) - 5} textAnchor="end" fontSize={10} className="fill-text-secondary">random baseline {Math.round(s.rate * 100)}%</text></> : null}
        <path d={line} fill="none" stroke="var(--color-accent-500)" strokeWidth={2.4} />
        <text x={W - 8} y={H - 8} textAnchor="end" fontSize={10} className="fill-text-secondary">search test, 1 to {rows.length}</text>
      </svg>
    </Panel>
  );
}

/** Tests left after requiring one more matter-pin to sit inside its failing range, then which combinations actually occurred. */
export function FaultCombos({ trials, regions, channels }: { trials: Trial[]; regions: Region[]; channels: readonly ChannelDef[] }) {
  const pins = useMemo(() => matterPins(trials, regions, channels).slice(0, 5), [trials, regions, channels]);
  const rows = search(trials);
  if (!pins.length || rows.length < 10) return <Panel title="How rare is the failing combination?"><Empty>Appears once the pins that matter are known.</Empty></Panel>;
  const inRange = (t: Trial) => pins.map((p) => { const v = t.requested[p.c.key] ?? 0; return v >= p.w.low - 1e-6 && v <= p.w.high + 1e-6; });
  let left = rows;
  const steps = [{ label: "All search tests", n: rows.length }, ...pins.map((p, i) => { left = left.filter((t) => inRange(t)[i]); return { label: `+ ${p.c.pin} in range`, n: left.length }; })];
  const combos = new Map<string, { n: number; f: number }>();
  for (const t of rows) { const k = inRange(t).map((b) => (b ? 1 : 0)).join(""); const c = combos.get(k) ?? { n: 0, f: 0 }; c.n++; if (isFail(t)) c.f++; combos.set(k, c); }
  const cols = [...combos].sort((a, b) => b[1].n - a[1].n).slice(0, 12);
  const top = Math.max(1, steps[0]!.n), rh = 30, L0 = 118;
  const Hf = steps.length * rh + 4, cw = (W - 110) / Math.max(cols.length, 1), maxN = Math.max(1, ...cols.map(([, c]) => c.n)), Hb = 90;
  return (
    <Panel title="How rare is the failing combination?" description={`Only ${pins.length} of ${channels.length} pins matter. Each step requires one more of them to be inside its failing range.`}>
      <svg viewBox={`0 0 ${W} ${Hf}`} className="w-full" role="img" aria-label="Search tests left after requiring each pin in range">
        {steps.map((s, i) => {
          const w = Math.max(2, (s.n / top) * (W - L0 - 90)), last = i === steps.length - 1;
          return (
            <g key={s.label} transform={`translate(0 ${i * rh})`}>
              <text x={L0 - 8} y={rh / 2 + 3} textAnchor="end" fontSize={11} className="fill-text-secondary">{s.label}</text>
              <rect x={L0} y={4} width={w} height={rh - 10} rx={5} fill={last ? "var(--color-text-error-primary)" : `color-mix(in srgb, var(--color-chart-9) ${92 - i * 14}%, var(--color-background-primary-default))`} />
              <text x={L0 + w + 8} y={rh / 2 + 3} fontSize={11} className="fill-text-primary tabular-nums">{s.n} ({((s.n / top) * 100).toFixed(s.n && s.n < top / 10 ? 1 : 0)}%)</text>
            </g>
          );
        })}
      </svg>
      <h4 className="text-body-semibold">Which combinations occurred</h4>
      <svg viewBox={`0 0 ${W} ${Hb + pins.length * 18 + 8}`} className="w-full" role="img" aria-label="Combinations of matter pins inside their failing range, and how many tests had each">
        {cols.map(([k, c], i) => {
          const cx0 = 104 + i * cw + cw / 2, h = (c.n / maxN) * (Hb - 18), all = !k.includes("0");
          return (
            <g key={k}>
              <rect x={cx0 - Math.min(14, cw * 0.32)} y={Hb - h} width={Math.min(28, cw * 0.64)} height={h} rx={3} fill={c.f ? "var(--color-text-error-primary)" : "var(--color-foreground-icon-tertiary)"} opacity={all || c.f ? 1 : 0.45} />
              <text x={cx0} y={Hb - h - 4} textAnchor="middle" fontSize={9} className="fill-text-secondary tabular-nums">{c.n}</text>
              {k.split("").map((b, p) => <circle key={p} cx={cx0} cy={Hb + 12 + p * 18} r={4.5} fill={b === "1" ? "var(--color-text-primary)" : "var(--color-border-button-default)"} />)}
            </g>
          );
        })}
        {pins.map((p, i) => <text key={p.c.key} x={96} y={Hb + 16 + i * 18} textAnchor="end" fontSize={11} className="fill-text-secondary font-mono">{p.c.pin}</text>)}
      </svg>
      <p className="text-caption-1-medium text-text-secondary">Each column is one pattern of which pins were in range. Red columns contained at least one failure.</p>
    </Panel>
  );
}
