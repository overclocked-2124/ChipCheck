"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { SegmentedControl, SegmentedControlItem } from "@/components/base/segmented-control/segmented-control";
import { PINS, PAIRS } from "./data";

// Hand-built SVG charts share one canvas width and these text styles.
export const W = 560;
export const T = { fontSize: 10, className: "fill-text-tertiary" } as const;
export const L = { fontSize: 11, className: "fill-text-secondary" } as const;
export const GRID = "var(--color-border-button-default)";

export function Svg({ h = 300, label, children, className = "w-full" }: { h?: number; label: string; children: ReactNode; className?: string }) {
  return <svg viewBox={`0 0 ${W} ${h}`} className={className} role="img" aria-label={label}>{children}</svg>;
}

export function Legend({ items }: { items: [string, string][] }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-caption-1-medium text-text-secondary">
      {items.map(([color, label]) => (
        <li key={label} className="flex items-center gap-1.5">
          <span aria-hidden className="size-2.5 rounded-sm" style={{ background: color }} />
          {label}
        </li>
      ))}
    </ul>
  );
}

export const PASS_FAIL: [string, string][] = [["var(--color-foreground-icon-tertiary)", "Pass"], ["var(--color-text-error-primary)", "Failure"]];

function Choice({ label, options, value, onChange }: { label: string; options: string[]; value: number; onChange: (i: number) => void }) {
  return (
    <div className="max-w-full overflow-x-auto">
      <SegmentedControl aria-label={label} className="self-start" selectedKeys={[String(value)]} onSelectionChange={(k) => onChange(Number([...k][0]))}>
        {options.map((o, i) => <SegmentedControlItem key={o} id={String(i)}>{o}</SegmentedControlItem>)}
      </SegmentedControl>
    </div>
  );
}

export function WithPin({ children }: { children: (pin: number) => ReactNode }) {
  const [pin, setPin] = useState(0);
  return (
    <>
      <Choice label="LED" options={PINS.map((p) => p.name)} value={pin} onChange={setPin} />
      {children(pin)}
    </>
  );
}

export function WithPair({ children }: { children: (a: number, b: number) => ReactNode }) {
  const [i, setI] = useState(0);
  return (
    <>
      <Choice label="Pin pair" options={PAIRS.map(([a, b]) => `${PINS[a].pin} × ${PINS[b].pin}`)} value={i} onChange={setI} />
      <p className="text-caption-1-medium text-text-secondary">{PINS[PAIRS[i][0]].name} across, {PINS[PAIRS[i][1]].name} up</p>
      {children(...(PAIRS[i] as unknown as [number, number]))}
    </>
  );
}

// Charts mount only when they come near the screen, so forty of them do not block the page.
export function Lazy({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (seen) return;
    const observer = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) setSeen(true); }, { rootMargin: "500px" });
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, [seen]);
  return <div ref={ref} className="flex min-h-80 min-w-0 flex-col justify-center gap-3">{seen ? children : null}</div>;
}
