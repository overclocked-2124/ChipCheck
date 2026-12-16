"use client";

import { useMemo, useState } from "react";
import { CODE_MAX, TPE_STARTUP, fmtV, type TraceTrial } from "@/lib/algorithm-trace";
import { cx } from "@/utils/cx";

interface Props {
  pins: readonly string[];
  trials: readonly TraceTrial[];
  /** Index of the trial being shown; -1 before the first. */
  at: number;
  /** Index of the first failure, which ends discovery. */
  anchorAt: number | null;
  /** Noise-free failing range per pin, when known. */
  truth: ([number, number] | null)[] | null;
  dark: boolean;
}

const W = 640;
const H = 150;
const PAD = 8;
const GRID = 128;
const xOf = (code: number) => PAD + (code / CODE_MAX) * (W - PAD * 2);

/** Parzen estimate on 0..255: a sum of Gaussian bumps at each sample, mixed with a flat prior (as Optuna does). */
function density(codes: number[], bw: number): number[] {
  const out = new Array<number>(GRID + 1).fill(0);
  for (let i = 0; i <= GRID; i++) {
    const x = (i / GRID) * CODE_MAX;
    let s = 0;
    for (const c of codes) s += Math.exp(-0.5 * ((x - c) / bw) ** 2) / (bw * Math.sqrt(2 * Math.PI));
    out[i] = (s + 1 / CODE_MAX) / (codes.length + 1);
  }
  return out;
}

const path = (ys: number[], top: number, max: number) =>
  ys.map((y, i) => `${i ? "L" : "M"}${xOf((i / GRID) * CODE_MAX).toFixed(1)} ${(top - (y / max) * (top - 10)).toFixed(1)}`).join("");

/** TPE for one pin, drawn from the discovery tests so far: where failures sit (l), where passes sit (g), and l/g. */
export function TpeView({ pins, trials, at, anchorAt, truth, dark }: Props) {
  const [picked, setPicked] = useState<number | null>(null);
  const last = anchorAt != null ? Math.min(at, anchorAt) : at;
  const seen = useMemo(() => trials.slice(0, last + 1), [trials, last]);
  const good = seen.filter((t) => t.fail === true);
  const bad = seen.filter((t) => t.fail === false);
  // Before any failure there is nothing to learn from: TPE samples at random.
  const learning = good.length > 0 && seen.length > TPE_STARTUP;
  const pin = picked ?? Math.max(0, truth ? truth.findIndex((r) => r && r[0] > 0 && r[1] < CODE_MAX) : 0);

  const model = useMemo(() => {
    const bw = Math.max(10, 70 / Math.sqrt(Math.max(seen.length, 1)));
    const l = density(good.map((t) => t.codes[pin]!), bw);
    const g = density(bad.map((t) => t.codes[pin]!), bw);
    const ratio = l.map((v, i) => v / g[i]!);
    const best = ratio.reduce((b, v, i) => (v > ratio[b]! ? i : b), 0);
    return { l, g, ratio, best, bw };
  }, [good, bad, pin, seen.length]);

  const dMax = Math.max(...model.l, ...model.g);
  const rMax = Math.max(...model.ratio);
  const range = truth?.[pin];

  return (
    <section className="iso flex flex-col gap-3 rounded-3xl border border-border-button-default bg-background-primary-default p-4" data-theme={dark ? undefined : "light"} aria-label="How TPE chooses">
      <div className="flex flex-col gap-1">
        <h2 className="text-body-semibold">How TPE chooses the next test</h2>
        <p className="text-body-regular text-text-secondary">
          TPE sorts past tests into <b className="text-text-primary">failed</b> and <b className="text-text-primary">passed</b>, smooths each pile into a curve per pin, and tries the level where
          failures are common and passes are rare. {learning ? null : `It stays random until there is a failure and ${TPE_STARTUP} tests.`}
        </p>
      </div>

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Pin">
        {pins.map((p, i) => (
          <button
            key={p}
            type="button"
            onClick={() => setPicked(i)}
            aria-pressed={i === pin}
            className={cx("rounded-full border px-2.5 py-0.5 text-caption-1-medium outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent-500", i === pin ? "border-accent-500 bg-accent-500 text-text-white" : "border-border-button-default text-text-secondary hover:bg-background-secondary-default")}
          >
            {p}
          </button>
        ))}
      </div>

      <svg viewBox={`0 0 ${W} ${H * 2 + 44}`} className="w-full" role="img" aria-label={`Failed and passed densities for ${pins[pin]}, and the ratio TPE maximizes`}>
        {/* 1. the two piles */}
        <text x={PAD} y={12} fontSize={11} fill="var(--anatomy-muted)">1. Where tests on {pins[pin]} failed (red) and passed (grey)</text>
        <g transform="translate(0 16)">
          {range ? <rect x={xOf(range[0])} y={0} width={Math.max(2, xOf(range[1]) - xOf(range[0]))} height={H} fill="var(--anatomy-red)" opacity={0.08} /> : null}
          <line x1={PAD} x2={W - PAD} y1={H} y2={H} stroke="var(--anatomy-faint)" />
          <path d={path(model.g, H, dMax)} fill="none" stroke="var(--anatomy-mid)" strokeWidth={2} />
          <path d={path(model.l, H, dMax)} fill="none" stroke="var(--anatomy-red)" strokeWidth={2.2} opacity={good.length ? 1 : 0.25} />
          {bad.map((t, i) => <line key={`b${i}`} x1={xOf(t.codes[pin]!)} x2={xOf(t.codes[pin]!)} y1={H - 1} y2={H - 7} stroke="var(--anatomy-mid)" opacity={0.6} />)}
          {good.map((t, i) => <line key={`g${i}`} x1={xOf(t.codes[pin]!)} x2={xOf(t.codes[pin]!)} y1={H - 1} y2={H - 14} stroke="var(--anatomy-red)" strokeWidth={1.6} />)}
        </g>
        {/* 2. the score */}
        <text x={PAD} y={H + 36} fontSize={11} fill="var(--anatomy-muted)">2. Failed ÷ passed: the next test goes at the peak</text>
        <g transform={`translate(0 ${H + 40})`}>
          <line x1={PAD} x2={W - PAD} y1={H} y2={H} stroke="var(--anatomy-faint)" />
          <path d={path(model.ratio, H, rMax)} fill="none" stroke="var(--anatomy-blue)" strokeWidth={2.4} opacity={learning ? 1 : 0.3} />
          {learning ? (
            <g>
              <line x1={xOf((model.best / GRID) * CODE_MAX)} x2={xOf((model.best / GRID) * CODE_MAX)} y1={14} y2={H} stroke="var(--anatomy-blue)" strokeDasharray="3 3" />
              <circle cx={xOf((model.best / GRID) * CODE_MAX)} cy={H - (model.ratio[model.best]! / rMax) * (H - 10)} r={5} fill="var(--anatomy-blue)" />
              <text x={Math.min(W - 110, xOf((model.best / GRID) * CODE_MAX) + 9)} y={26} fontSize={11} fill="var(--anatomy-text)">tries ≈ {fmtV((model.best / GRID) * CODE_MAX)}</text>
            </g>
          ) : (
            <text x={W / 2} y={H / 2} textAnchor="middle" fontSize={12} fill="var(--anatomy-muted)">No failure yet, so nothing to steer by. Sampling at random.</text>
          )}
          {[0, 1, 2, 3].map((v) => (
            <text key={v} x={xOf((v / 3.3) * CODE_MAX)} y={H + 14} fontSize={10} textAnchor="middle" fill="var(--anatomy-muted)">{v} V</text>
          ))}
        </g>
      </svg>
      <p className="text-caption-1-medium text-text-secondary">
        {good.length} failed and {bad.length} passed so far{range ? "; the faint red band is where this pin truly matters" : ""}. Pin {pins[pin]} is one of {pins.length}: TPE does this for every pin at once, then combines the picks.
      </p>
    </section>
  );
}
