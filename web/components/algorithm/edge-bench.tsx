"use client";

import { useMemo, type CSSProperties } from "react";
import { FaceText, Line, Solid, Wire } from "@/components/iso/react/draw";
import type { TraceState, TraceTrial } from "@/lib/algorithm-trace";
import { CODE_MAX, HEIGHT, WIDTH, bandOnRail, benchOf, movingArt, onPlate, onRail, staticArt, truthLine } from "./bench-geometry";

interface Props {
  pins: readonly string[];
  trace: TraceState;
  /** The trial shown (codes on every rail and the lamp). */
  trial: TraceTrial | null;
  /** True failing range per pin, from the fault rule, when it may be shown. */
  truth: ([number, number] | null)[] | null;
  /** Slider travel time in ms (shorter at high playback speed, 0 for reduced motion). */
  moveMs: number;
}

const PARK_LOW = -4;
const PARK_HIGH = CODE_MAX + 4;

export function EdgeBench({ pins, trace, trial, truth, moveMs }: Props) {
  const bench = useMemo(() => benchOf(pins.length), [pins.length]);
  const art = useMemo(() => staticArt(bench), [bench]);
  const moving = useMemo(() => pins.map((_, lane) => movingArt(bench, lane)), [bench, pins]);
  const [ux, uy] = bench.unit;
  const shift = (code: number): CSSProperties => ({ transform: `translate(${(code * ux).toFixed(2)}px, ${(code * uy).toFixed(2)}px)` });
  const lamp = trial?.fail === false ? "lit" : trial?.fail === true ? "dark" : "idle";

  return (
    <svg
      className="iso-svg ab"
      viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      role="img"
      aria-label={`Edge-finding bench: ${pins.length} rails, one per input pin. Each slider sits at the level its pin gets in the current trial; red bands are the failing range found so far and the jaws close in on each edge.`}
      style={{ "--ab-ms": `${moveMs}ms` } as CSSProperties}
    >
      <path className="iso-halo" d={art.plate.fill} />
      {art.feet.map((foot, i) => <Solid key={`f${i}`} paths={foot} tone="lo" />)}
      <Solid paths={art.plate} tone="lo" inner={<Line d={art.groove} tone="faint" />} />
      {art.screws.map((s, i) => (
        <g key={`s${i}`}>
          <Line d={s.ring} tone="faint" />
          <circle className="ab-screw" cx={s.at[0]} cy={s.at[1]} r={0.9} />
        </g>
      ))}

      {/* Output lamp (the testing pin) and its wire from the Nano. */}
      <Wire from={art.wireEnds[0]} to={art.wireEnds[1]} tone="lo" />
      <Line d={art.wire} tone="mid" />
      <Solid paths={art.lampFoot} tone="mid" />
      <Solid paths={art.lampPost} tone="mid" />
      <Solid paths={art.lampCup} tone="mid" />
      <g className="ab-lamp" data-state={lamp}>
        <circle className="ab-glow" cx={art.glow[0]} cy={art.glow[1]} r={26} />
        <Solid paths={art.lampLens} tone="hi" lit={lamp === "lit"} />
      </g>

      {/* Nano block driving the rails. */}
      <Solid paths={art.carrier} tone="mid" />
      <Solid paths={art.board} tone="mid" />
      <Solid paths={art.usb} tone="mid" />
      <Solid paths={art.chip} tone="hi" />
      {art.header.map(([x, y], i) => <circle key={`h${i}`} className="ab-screw" cx={x} cy={y} r={0.8} />)}

      {/* Scale strip along the front. */}
      <Solid paths={art.strip} tone="mid" inner={<><Line d={art.minor} tone="lo" /><Line d={art.major} tone="mid" /></>} />
      {art.volts.map(({ v, m }) => <FaceText key={`v${v}`} transform={m} size={4.6} tone="mid">{v === 3 ? "3 V" : String(v)}</FaceText>)}

      {art.rails.map((rail, lane) => {
        const l = trace.lanes[lane];
        const parts = moving[lane];
        const anchor = l?.anchor ?? null;
        const focus = trace.focus?.lane === lane ? trace.focus : null;
        const edge = focus ? l[focus.side] : null;
        const lo = l?.low ? (l.low.found ?? l.low.fail) : anchor;
        const hi = l?.high ? (l.high.found ?? l.high.fail) : anchor;
        const solved = l?.low?.found != null && l?.high?.found != null;
        const lowJaw = l?.low?.pass ?? PARK_LOW;
        const highJaw = l?.high?.pass ?? PARK_HIGH;
        const code = trial?.codes[lane] ?? 0;
        const t = truth?.[lane];
        return (
          <g key={pins[lane]} data-lane={pins[lane]}>
            {t && (t[0] > 0 || t[1] < CODE_MAX) ? <Line d={truthLine(bench, lane, t[0], t[1])} tone="hi" dashed /> : null}
            {anchor !== null ? (
              <g className="ab-move" style={shift(anchor)}><Solid paths={parts.peg} tone="hi" lit /></g>
            ) : null}
            <Line d={rail.lead} tone="lo" />
            <Solid paths={rail.bar} tone="mid" inner={<Line d={rail.ticks} tone="faint" />} />
            {lo !== null && hi !== null ? <path className="ab-fault" data-solved={solved ? "" : undefined} data-free={solved && lo === 0 && hi === CODE_MAX ? "" : undefined} d={bandOnRail(bench, lane, lo, hi)} /> : null}
            {edge && edge.pass !== null && edge.found === null ? (
              <path className="ab-window" d={bandOnRail(bench, lane, Math.min(edge.fail, edge.pass), Math.max(edge.fail, edge.pass), 13.1)} />
            ) : null}
            {[l?.low, l?.high].flatMap((e) => e?.probes ?? []).map((p) => {
              const [x, y] = onRail(bench, lane, p.code);
              return <circle key={`p${p.at}`} className="ab-probe" data-fail={p.fail === true ? "" : undefined} data-pass={p.fail === false ? "" : undefined} cx={x} cy={y} r={1.15} />;
            })}
            <Solid paths={rail.stop} tone="mid" />
            {anchor !== null ? (
              <>
                <g className="ab-move" style={shift(lowJaw)}><Solid paths={parts.jaw} tone="hi" lit={focus?.side === "low"} /></g>
                <g className="ab-move" style={shift(highJaw)}><Solid paths={parts.jaw} tone="hi" lit={focus?.side === "high"} /></g>
              </>
            ) : null}
            <g className="ab-move" style={shift(code)}>
              <Solid paths={parts.slider} tone="hi" lit={Boolean(focus)} />
              <Solid paths={parts.knob} tone="hi" />
            </g>
            {l?.samples.map((s) => {
              const [x, y] = onPlate(bench, lane, s.code, 7.5);
              return <circle key={`d${s.at}`} className="ab-sample" data-fail={s.fail === true ? "" : undefined} data-new={s.at === trace.at ? "" : undefined} cx={x} cy={y} r={s.fail ? 1.3 : 0.75} />;
            })}
          </g>
        );
      })}
      {/* Pin names, engraved on the plate in front of each rail. */}
      {art.labels.map((m, i) => (
        <FaceText key={`l${i}`} transform={m} size={10} tone="hi">{pins[i]}</FaceText>
      ))}
    </svg>
  );
}

export const BENCH_KEYS = [
  { mark: "raised" as const, label: "Slider: the level this pin gets in the trial shown" },
  { mark: "red" as const, label: "Failing range found so far (grey: the pin does not matter)" },
  { mark: "lit" as const, label: "Jaws: closest level known to pass" },
  { mark: "dashed" as const, label: "True range from the fault rule (only where the pin matters)" },
];

export function stageLabel(stage: TraceState["stage"]) {
  return { idle: "Not started", discovery: "Searching for a failure", confirmation: "Replaying the failure", boundary: "Finding the edges", done: "Fault box found", stopped: "Stopped" }[stage];
}

