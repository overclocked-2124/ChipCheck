"use client";

import { CODE_MAX, TPE_STARTUP, fmtV, type TraceState } from "@/lib/algorithm-trace";
import { cx } from "@/utils/cx";

export type Jump = "discovery" | "boundary" | "done";

/** The three phases of the search. With `onJump`, each phase that has been reached becomes a button that moves the whole view to its first test. */
export function Stepper({ trace, pins, edges, planner, onJump, compact = false }: { trace: TraceState; pins: number; edges: number; planner: string; onJump?: (to: Jump) => void; compact?: boolean }) {
  const order = ["discovery", "confirmation", "boundary", "done"];
  const reached = (stage: string) => trace.stage !== "idle" && order.indexOf(trace.stage === "stopped" ? "boundary" : trace.stage) >= order.indexOf(stage);
  const steps = [
    {
      key: "discovery",
      title: "1. Find any failure",
      detail: `${trace.discovery.count} proposals${planner === "tpe" ? `, first ${TPE_STARTUP} random` : ""}`,
      done: trace.anchor !== null,
    },
    {
      key: "boundary",
      title: "2. Hold it, move one pin",
      detail: trace.anchor ? `${trace.boundaryCount} probes, ${edges} of ${pins * 2} edges` : "Waits for a failure",
      done: trace.stage === "done",
    },
    { key: "done", title: "3. Fault box", detail: trace.region ? "Every edge found" : "Not yet", done: trace.stage === "done" },
  ];
  return (
    <ol className={cx("grid sm:grid-cols-3", compact ? "gap-1.5" : "gap-2")} aria-label="Search phases">
      {steps.map((s) => {
        const current = !s.done && reached(s.key === "boundary" ? "confirmation" : s.key) && trace.stage !== "idle";
        return (
          <li
            key={s.key}
            aria-current={current ? "step" : undefined}
            className={cx(
              compact ? "flex flex-col rounded-xl border px-3 py-1.5" : "flex flex-col gap-0.5 rounded-2xl border px-4 py-3",
              current ? "border-accent-500 bg-background-primary-default" : s.done ? "border-border-button-default bg-background-secondary-default" : "border-border-button-default opacity-70",
            )}
          >
            {onJump && (s.key === "discovery" || s.done || current || (s.key === "boundary" && trace.anchor)) ? (
              <button type="button" onClick={() => onJump(s.key as Jump)} className="flex flex-col gap-0.5 rounded-lg text-left outline-offset-4 focus-visible:outline-2 focus-visible:outline-accent-500">
                <span className={compact ? "text-body-medium" : "text-body-semibold"}>{s.title}</span>
                <span className="truncate text-caption-1-medium text-text-secondary">{s.detail}</span>
              </button>
            ) : (
              <>
                <span className={compact ? "text-body-medium" : "text-body-semibold"}>{s.title}</span>
                <span className="truncate text-caption-1-medium text-text-secondary">{s.detail}</span>
              </>
            )}
          </li>
        );
      })}
    </ol>
  );
}

export function Found({ trace, truth }: { trace: TraceState; truth: ([number, number] | null)[] | null }) {
  const rows = trace.lanes
    .map((l, i) => ({ pin: l.pin, lo: l.low?.found ?? null, hi: l.high?.found ?? null, t: truth?.[i] ?? null }))
    .filter((r) => r.lo !== null && r.hi !== null && (r.lo > 0 || r.hi < CODE_MAX));
  if (!trace.anchor) return null;
  return (
    <section className="flex flex-col gap-2 rounded-3xl border border-border-button-default bg-background-primary-default p-4">
      <h2 className="text-body-semibold">Pins that matter</h2>
      {rows.length === 0 ? (
        <p className="text-body-regular text-text-secondary">None narrowed yet. A pin whose edges are the ends of the range does not matter.</p>
      ) : (
        <ul className="flex flex-col gap-1 text-body-regular">
          {rows.map((r) => (
            <li key={r.pin} className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="text-body-semibold">{r.pin}</span>
              <span className="tabular-nums">{fmtV(r.lo!)} to {fmtV(r.hi!)}</span>
              {r.t ? (
                <span className="w-full text-caption-1-medium text-text-secondary">
                  {r.t[0] === r.lo && r.t[1] === r.hi ? "Matches the rule exactly" : `Rule: ${fmtV(r.t[0])} to ${fmtV(r.t[1])}`}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
