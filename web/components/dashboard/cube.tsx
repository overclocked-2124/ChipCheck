"use client";

import { useEffect, useRef, useState } from "react";
import { CHANNELS, V_MAX, type Trial } from "@/lib/contract";
import { isFail, isJudged, windows } from "@/lib/stats";
import { Panel } from "./panel";

const W = 420, H = 360, EL = (24 * Math.PI) / 180;
type V3 = [number, number, number];

// The whole input space as a cube: one axis per LED. Drag to turn it.
export function InputCube({ trials, selected }: { trials: Trial[]; selected: Trial | undefined }) {
  const [az, setAz] = useState(0.7);
  const drag = useRef<{ x: number; az: number } | null>(null);
  const [idle, setIdle] = useState(true);

  // A slow turn so the depth reads, stopped while the reader is holding it or prefers stillness.
  useEffect(() => {
    if (!idle || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let frame = 0, last = performance.now();
    const tick = (now: number) => {
      setAz((a) => a + ((now - last) / 1000) * 0.18);
      last = now;
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [idle]);

  const s = 178, cx = W / 2, cy = H / 2 + 6;
  const project = ([x, y, z]: V3) => {
    const u = x / V_MAX - 0.5, v = y / V_MAX - 0.5, w = z / V_MAX - 0.5;
    const rx = u * Math.cos(az) - v * Math.sin(az);
    const depth = u * Math.sin(az) + v * Math.cos(az);
    return { x: cx + s * rx, y: cy - s * (w * Math.cos(EL) - depth * Math.sin(EL)), depth };
  };
  const P = (p: V3) => { const q = project(p); return `${q.x.toFixed(1)},${q.y.toFixed(1)}`; };
  const corners = (lo: V3, hi: V3): V3[] => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i & 1 ? hi[0] : lo[0], i & 2 ? hi[1] : lo[1], i & 4 ? hi[2] : lo[2]]);
  const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const FACES = [[0, 1, 3, 2], [4, 5, 7, 6], [0, 1, 5, 4], [2, 3, 7, 6], [0, 2, 6, 4], [1, 3, 7, 5]];
  const outer = corners([0, 0, 0], [V_MAX, V_MAX, V_MAX]);
  const near = Math.max(...outer.map((p) => project(p).depth));
  const keyOf = (t: Trial): V3 => [t.requested[CHANNELS[0].key], t.requested[CHANNELS[1].key], t.requested[CHANNELS[2].key]];

  const dots = trials.filter(isJudged).map((t) => ({ t, p: project(keyOf(t)) })).sort((a, b) => b.p.depth - a.p.depth);
  const found = windows(trials);
  const box = found.length === 3 && found.every((w) => w.probed) ? corners(found.map((w) => w.low) as V3, found.map((w) => w.high) as V3) : null;
  const sel = selected && project(keyOf(selected));

  return (
    <Panel title="All three pins in 3D" action={<span className="text-caption-1-medium text-text-secondary">Drag to turn</span>}>
      <svg
        viewBox={`0 0 ${W} ${H}`} className="mx-auto w-full max-w-lg cursor-grab touch-none select-none active:cursor-grabbing" role="img"
        aria-label={`Input cube with ${dots.length} tests. ${box ? "The measured failing box is drawn inside." : ""}`}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, az }; setIdle(false); }}
        onPointerMove={(e) => { if (drag.current) setAz(drag.current.az - (e.clientX - drag.current.x) / 140); }}
        onPointerUp={() => { drag.current = null; }}
        onPointerLeave={() => { drag.current = null; setIdle(true); }}
        onPointerEnter={() => setIdle(false)}
      >
        {/* floor grid */}
        {[0.25, 0.5, 0.75].map((f) => (
          <g key={f} className="stroke-border-button-default" strokeWidth="0.75">
            <polyline points={`${P([f * V_MAX, 0, 0])} ${P([f * V_MAX, V_MAX, 0])}`} fill="none" />
            <polyline points={`${P([0, f * V_MAX, 0])} ${P([V_MAX, f * V_MAX, 0])}`} fill="none" />
          </g>
        ))}
        {EDGES.map(([i, j]) => {
          const front = Math.max(project(outer[i]).depth, project(outer[j]).depth) >= near - 1e-6;
          return <polyline key={`${i}${j}`} points={`${P(outer[i])} ${P(outer[j])}`} className="stroke-text-tertiary" strokeWidth={front ? 1.2 : 0.8} strokeDasharray={front ? undefined : "3 4"} fill="none" />;
        })}
        {box && FACES.map((f) => (
          <polygon key={f.join()} points={f.map((i) => P(box[i])).join(" ")} fill="color-mix(in srgb, var(--color-text-error-primary) 9%, transparent)" stroke="var(--color-text-error-primary)" strokeWidth="1" strokeOpacity="0.7" />
        ))}
        {dots.map(({ t, p }) => {
          const fail = isFail(t), probe = t.phase === "boundary";
          const r = probe ? 1.4 : fail ? 3.6 : 2.6;
          const fade = 0.45 + 0.55 * ((p.depth + 0.9) / 1.8);
          return <circle key={t.id} cx={p.x} cy={p.y} r={r} opacity={fade} style={{ fill: fail ? "var(--color-text-error-primary)" : "var(--color-foreground-icon-tertiary)" }} />;
        })}
        {sel && selected && (
          <g style={{ stroke: "var(--color-text-primary)" }} fill="none">
            <polyline points={`${sel.x},${sel.y} ${P([...keyOf(selected).slice(0, 2), 0] as V3)}`} strokeDasharray="2 3" />
            <circle cx={sel.x} cy={sel.y} r="7" strokeWidth="2" />
          </g>
        )}
        {CHANNELS.map((c, i) => {
          const end: V3 = [0, 0, 0]; end[i] = V_MAX * 1.12;
          const q = project(end);
          return (
            <g key={c.key}>
              <polyline points={`${P([0, 0, 0])} ${q.x},${q.y}`} stroke={c.color} strokeWidth="2.5" strokeLinecap="round" fill="none" />
              <text x={q.x} y={q.y - 6} textAnchor="middle" fontSize="12" className="fill-text-secondary">{c.name}</text>
            </g>
          );
        })}
      </svg>
      <p className="text-caption-1-medium text-text-secondary">
        Corner at the coloured axes is 0 V on every LED, the far corners {V_MAX} V. Grey dots passed, red dots failed, small dots are edge probes; the red box is the failing region once all its edges are measured.
      </p>
    </Panel>
  );
}
