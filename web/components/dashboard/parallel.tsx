"use client";

import { useState } from "react";
import { V_MAX, type ChannelDef, type Region, type Trial } from "@/lib/contract";
import { isFail, isJudged, windows } from "@/lib/stats";
import { Panel } from "./panel";

const W = 1140, H = 310, T = 32, B = 24, PAD = 42;
const yv = (v: number) => H - B - (v / V_MAX) * (H - T - B);

// Parallel coordinates across all active input pins.
export function Parallel({
  trials,
  regions,
  channels,
  selected,
  onSelect,
}: {
  trials: Trial[];
  regions: Region[];
  channels: readonly ChannelDef[];
  selected: Trial | undefined;
  onSelect: (id: number) => void;
}) {
  const [hover, setHover] = useState<Trial | null>(null);
  const tests = trials.filter((t) => isJudged(t) && t.phase !== "boundary");
  const probes = trials.filter((t) => isJudged(t) && t.phase === "boundary");
  const found = windows(trials, regions, channels);
  const ax = (i: number) =>
    channels.length <= 1 ? W / 2 : PAD + (i * (W - 2 * PAD)) / (channels.length - 1);
  const path = (t: Trial) =>
    channels.map((c, i) => `${i ? "L" : "M"}${ax(i).toFixed(1)} ${yv(t.requested[c.key] ?? 0).toFixed(1)}`).join("");
  const focus = hover ?? selected;
  const ordered = [...tests.filter((t) => !isFail(t)), ...tests.filter(isFail)];

  return (
    <Panel
      title={`Every test across ${channels.length} pins`}
      action={
        <div className="flex gap-4 text-caption-1-medium text-text-secondary">
          <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 bg-foreground-icon-tertiary" />Pass</span>
          <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 bg-text-error-primary" />Failure</span>
          <span className="flex items-center gap-1.5"><span className="h-px w-4 bg-text-tertiary" />Edge probe</span>
        </div>
      }
    >
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full"
        role="img"
        aria-label={`Parallel coordinates of ${tests.length} tests across ${channels.length} input pins`}
        onPointerLeave={() => setHover(null)}
      >
        {[0, V_MAX / 2, V_MAX].map((v) => (
          <text key={v} x={PAD - 10} y={yv(v) + 4} textAnchor="end" fontSize="10" className="fill-text-tertiary">
            {v.toFixed(v ? 2 : 0)}
          </text>
        ))}
        {channels.map((c, i) => {
          const w = found[i]?.probed ? found[i] : null;
          return (
            <g key={c.key}>
              {w && (
                <rect
                  x={ax(i) - 5}
                  y={yv(w.high)}
                  width={10}
                  height={Math.max(1, yv(w.low) - yv(w.high))}
                  rx={3}
                  fill="color-mix(in srgb, var(--color-text-error-primary) 16%, transparent)"
                  stroke="var(--color-text-error-primary)"
                  strokeWidth="1"
                  style={{ transition: "all .4s" }}
                />
              )}
              <line x1={ax(i)} x2={ax(i)} y1={T} y2={H - B} className="stroke-text-tertiary" strokeWidth="1.2" />
              <circle cx={ax(i) - 11} cy={T - 14} r="3.2" fill={c.color} />
              <text x={ax(i) - 5} y={T - 10} fontSize="11" className="fill-text-secondary font-mono">{c.pin}</text>
            </g>
          );
        })}
        {probes.map((t) => (
          <path
            key={`p${t.id}`}
            d={path(t)}
            fill="none"
            strokeWidth={0.6}
            strokeOpacity={focus ? 0.06 : 0.22}
            pointerEvents="none"
            style={{ stroke: isFail(t) ? "var(--color-text-error-primary)" : "var(--color-text-tertiary)" }}
          />
        ))}
        {ordered.map((t) => (
          <path
            key={t.id}
            d={path(t)}
            fill="none"
            onPointerEnter={() => setHover(t)}
            onClick={() => onSelect(t.id)}
            className="cursor-pointer"
            strokeWidth={isFail(t) ? 1.6 : 1}
            strokeOpacity={focus ? 0.12 : isFail(t) ? 0.75 : 0.35}
            style={{ stroke: isFail(t) ? "var(--color-text-error-primary)" : "var(--color-foreground-icon-tertiary)", transition: "stroke-opacity .25s" }}
          />
        ))}
        {focus && (
          <g pointerEvents="none">
            <path d={path(focus)} fill="none" strokeWidth="3" style={{ stroke: isFail(focus) ? "var(--color-text-error-primary)" : "var(--color-text-primary)" }} />
            {channels.map((c, i) => (
              <circle
                key={c.key}
                cx={ax(i)}
                cy={yv(focus.requested[c.key] ?? 0)}
                r="3.5"
                className="fill-background-primary-default"
                style={{ stroke: "var(--color-text-primary)" }}
                strokeWidth="2"
              />
            ))}
          </g>
        )}
      </svg>
      <p className="min-h-5 text-caption-1-medium text-text-secondary tabular-nums" aria-live="polite">
        {focus
          ? `Test ${focus.id}, ${isFail(focus) ? "failure" : "pass"}: ${channels.map((c) => `${c.pin} ${(focus.requested[c.key] ?? 0).toFixed(2)}V`).join(", ")}`
          : "Hover a line to read it, click to replay it. Red brackets are the measured failing range of each pin."}
      </p>
    </Panel>
  );
}
