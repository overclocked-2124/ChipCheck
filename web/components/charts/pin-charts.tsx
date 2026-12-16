"use client";

import { useMemo, useState } from "react";
import { cx } from "@/utils/cx";

const mix = (pct: number) => `color-mix(in srgb, var(--color-text-error-primary) ${Math.round(pct)}%, var(--color-background-secondary-default))`;

export interface Cell { n: number; f: number }

/** Failure share on a grid: every cell is "tests here / tests that failed", blank when nothing was tested. Plain SVG, any number of rows. */
export function HeatGrid({ rows, cols, cell, label, rowW = 44 }: {
  rows: readonly string[];
  cols: readonly string[];
  cell: (r: number, c: number) => Cell | null;
  label: string;
  rowW?: number;
}) {
  const W = 640, top = 6, bottom = 26, cw = (W - rowW - 4) / cols.length, ch = Math.min(22, Math.max(14, 360 / rows.length));
  const H = top + rows.length * ch + bottom;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={label}>
      {rows.map((name, r) => (
        <g key={name}>
          <text x={rowW - 6} y={top + r * ch + ch / 2 + 4} textAnchor="end" fontSize={11} className="fill-text-secondary font-mono">{name}</text>
          {cols.map((_, c) => {
            const v = cell(r, c);
            return (
              <rect key={c} x={rowW + c * cw + 1} y={top + r * ch + 1} width={cw - 2} height={ch - 2} rx={3} fill={v ? mix(8 + (v.f / v.n) * 92) : "transparent"} stroke={v ? "none" : "var(--color-border-button-default)"} strokeDasharray={v ? undefined : "2 3"} strokeOpacity={0.6}>
                <title>{v ? `${name}, ${cols[c]} V: ${v.f} of ${v.n} tests failed` : `${name}, ${cols[c]} V: not tested`}</title>
              </rect>
            );
          })}
        </g>
      ))}
      {cols.map((c, i) => (i % 2 === 0 ? <text key={c} x={rowW + i * cw + cw / 2} y={H - 8} textAnchor="middle" fontSize={10} className="fill-text-secondary">{c}</text> : null))}
      <text x={W - 2} y={H - 8} textAnchor="end" fontSize={10} className="fill-text-secondary">V</text>
    </svg>
  );
}

export interface LadderRow { label: string; color?: string; range: [number, number] | null }

/** One row per pin on a shared voltage axis. A pin whose range spans the whole axis does not matter, so those fold away. */
export function RangeLadder({ rows, max, fixedFold = false }: { rows: readonly LadderRow[]; max: number; fixedFold?: boolean }) {
  const [all, setAll] = useState(false);
  const matters = (r: LadderRow) => r.range !== null && !(r.range[0] <= 0.001 && r.range[1] >= max - 0.001);
  const shown = useMemo(() => {
    const m = rows.filter(matters);
    return all || fixedFold ? rows : m.length ? m : rows;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, all, fixedFold]);
  const hidden = rows.length - shown.length;
  const W = 640, L = 52, R = 70, rh = 26, H = shown.length * rh + 30, x = (v: number) => L + (v / max) * (W - L - R);
  return (
    <div className="flex flex-col gap-2">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Failing voltage range of each pin">
        {[0, 1, 2, 3].filter((v) => v <= max).map((v) => (
          <g key={v}>
            <line x1={x(v)} x2={x(v)} y1={0} y2={H - 22} stroke="var(--color-border-button-default)" />
            <text x={x(v)} y={H - 8} textAnchor="middle" fontSize={10} className="fill-text-secondary">{v} V</text>
          </g>
        ))}
        {shown.map((r, i) => (
          <g key={r.label} transform={`translate(0 ${i * rh})`}>
            <text x={L - 8} y={rh / 2 + 4} textAnchor="end" fontSize={11} className="fill-text-primary font-mono">{r.label}</text>
            <rect x={L} y={7} width={W - L - R} height={12} rx={6} className="fill-background-secondary-default" />
            {r.range ? (
              <>
                <rect x={x(r.range[0])} y={5} width={Math.max(3, x(r.range[1]) - x(r.range[0]))} height={16} rx={5} fill={matters(r) ? "var(--color-text-error-primary)" : "var(--color-foreground-icon-tertiary)"} opacity={matters(r) ? 0.9 : 0.35} />
                <text x={W - R + 8} y={rh / 2 + 4} fontSize={10} className="fill-text-secondary tabular-nums">{matters(r) ? `${r.range[0].toFixed(2)}–${r.range[1].toFixed(2)}` : "any level"}</text>
              </>
            ) : <text x={W - R + 8} y={rh / 2 + 4} fontSize={10} className="fill-text-secondary">not found</text>}
          </g>
        ))}
      </svg>
      {!fixedFold && rows.some((r) => !matters(r)) ? (
        <button type="button" onClick={() => setAll((a) => !a)} className={cx("self-start rounded-full border border-border-button-default px-3 py-1 text-caption-1-medium text-text-secondary outline-offset-2 hover:bg-background-secondary-default focus-visible:outline-2 focus-visible:outline-accent-500")}>
          {all ? "Show only pins that matter" : `Show ${hidden} more pin${hidden === 1 ? "" : "s"} that do not matter`}
        </button>
      ) : null}
    </div>
  );
}
