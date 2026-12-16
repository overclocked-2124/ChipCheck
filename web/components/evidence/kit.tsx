"use client";

import type { ReactNode } from "react";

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
