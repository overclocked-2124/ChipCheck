"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * Renders its children only once they come near the viewport, and stops re-rendering them while they are far away.
 * A campaign adds a test every few hundred milliseconds; without this every chart on the page redraws for each one,
 * which is what made the live bench stutter.
 */
export function Lazy({ children, minHeight = 320 }: { children: ReactNode; minHeight?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const held = useRef<ReactNode>(null);
  const [near, setNear] = useState(false);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const watch = new IntersectionObserver(([entry]) => {
      const now = Boolean(entry?.isIntersecting);
      setNear(now);
      if (now) setSeen(true);
    }, { rootMargin: "700px 0px" });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  // Far away: hand React the very same element as last time so it skips the whole subtree.
  if (near || !held.current) held.current = children;
  return <div ref={box} style={seen ? undefined : { minHeight }}>{seen ? held.current : null}</div>;
}

/** A value that changes at most once per `ms`, for things the eye cannot follow any faster. */
export function useThrottled<T>(value: T, ms: number): T {
  const [out, setOut] = useState(value);
  const latest = useRef(value);
  latest.current = value;
  const last = useRef(0);
  useEffect(() => {
    const wait = Math.max(0, last.current + ms - Date.now());
    const id = setTimeout(() => { last.current = Date.now(); setOut(latest.current); }, wait);
    return () => clearTimeout(id);
  }, [value, ms]);
  return out;
}
