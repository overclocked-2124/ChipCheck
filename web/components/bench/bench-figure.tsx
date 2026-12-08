"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/base/buttons/button";
import { Chip } from "@/components/base/badges/chip";
import { SegmentedControl, SegmentedControlItem } from "@/components/base/segmented-control/segmented-control";
import { OutcomeChip } from "@/components/dashboard/outcome-chip";
import { BUZZER_PIN, CHANNELS, V_MAX, pinVolts, toDuty, type Trial } from "@/lib/contract";
import { buildScene } from "./scene";
import "../iso/iso.css";
import "./materials.css";

type View = "signals" | "path" | "bench" | "nano" | "pi";
const VIEWS: [View, string][] = [["signals", "Signals"], ["path", "Data path"], ["bench", "Whole bench"], ["nano", "Nano"], ["pi", "Pi 4"]];

export function BenchFigure({ trial, replaying, onLive }: { trial: Trial | undefined; replaying: boolean; onLive: () => void }) {
  const scene = useMemo(buildScene, []);
  const root = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>("signals");

  // Glide between zoom levels: ease the viewBox from wherever it is now to the new frame.
  useEffect(() => {
    const svg = root.current?.querySelector("svg");
    if (!svg) return;
    const to = scene.views[view].split(" ").map(Number);
    const from = (svg.getAttribute("viewBox") ?? scene.views.bench).split(" ").map(Number);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) { svg.setAttribute("viewBox", to.join(" ")); return; }
    const start = performance.now(), ms = 650;
    let frame = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / ms), e = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
      svg.setAttribute("viewBox", from.map((v, i) => (v + (to[i] - v) * e).toFixed(1)).join(" "));
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [view, scene]);

  // Move only what changed: the drawing itself is never re-rendered.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const all = (selector: string) => el.querySelectorAll<SVGElement>(selector);
    CHANNELS.forEach((channel, n) => {
      const volts = (trial?.applied ?? trial?.requested)?.[channel.key] ?? 0;
      const level = volts / V_MAX;
      all(`[data-value="led${n}"]`).forEach((e) => (e.textContent = `${volts.toFixed(2)} V`));
      all(`[data-flow="led${n}"]`).forEach((e) => e.style.setProperty("--flow", String(0.25 + level * 0.7)));
      all(`[data-glow="${n}"]`).forEach((e) => (e.style.opacity = String(level)));
      all(`[data-core="${n}"]`).forEach((e) => (e.style.opacity = String(level)));
      all(`[data-wire="led${n}"], [data-flow="led${n}"]`).forEach((e) => e.toggleAttribute("data-on", level > 0));
    });
    all(`[data-wire="buzz"], [data-flow="buzz"]`).forEach((e) => e.toggleAttribute("data-on", trial?.buzzer_working === true));
    const silent = trial?.buzzer_working === false;
    all('[data-value="buzz"]').forEach((e) => (e.textContent = silent ? "SILENT" : trial?.buzzer_working ? "sounds" : "waiting"));
    all('[data-tag="buzz"], [data-alarm]').forEach((e) => e.toggleAttribute("data-fail", silent));
    // The command goes laptop -> Pi -> Nano while a test runs; the verdict comes back the same way.
    const inFlight = Boolean(trial && trial.outcome === null), back = Boolean(trial && trial.outcome !== null && trial.buzzer_working !== null);
    all('[data-flow="eth"], [data-flow="usb"]').forEach((e) => { e.toggleAttribute("data-on", inFlight || back); e.setAttribute("data-dir", inFlight ? "out" : "back"); });
    all('[data-value="eth"]').forEach((e) => (e.textContent = inFlight ? `test ${trial!.id} out` : back ? "result back" : "to laptop"));
    all("[data-waves]").forEach((e) =>
      e.setAttribute("data-state", trial?.buzzer_working === true ? "on" : trial?.buzzer_working === false ? "off" : "idle"));
  }, [trial, scene]);

  return (
    <section className="flex min-w-0 flex-col overflow-hidden rounded-3xl border border-border-button-default bg-background-primary-default">
      <header className="flex flex-wrap items-center justify-between gap-2 p-5 pb-3">
        <div className="flex items-center gap-2">
          <h2 className="text-headline-medium">{trial ? `Live bench, test ${trial.id}` : "Live bench"}</h2>
          {trial && <span key={trial.outcome ?? "run"} className="animate-rise"><OutcomeChip outcome={trial.outcome} /></span>}
          {replaying && <Button variant="secondary" size="small" onClick={onLive}>Back to live</Button>}
        </div>
        <SegmentedControl aria-label="Zoom" selectedKeys={[view]} onSelectionChange={(keys) => setView([...keys][0] as View)}>
          {VIEWS.map(([id, label]) => <SegmentedControlItem key={id} id={id}>{label}</SegmentedControlItem>)}
        </SegmentedControl>
      </header>

      <div className="relative">
        <div ref={root} className="bench iso" dangerouslySetInnerHTML={{ __html: scene.svg }} />
        {trial?.buzzer_working != null && (
          <p key={`${trial.id}-${trial.buzzer_working}`} role="status" className={`animate-verdict absolute top-3 left-3 rounded-xl px-3 py-1.5 text-headline-medium text-text-white shadow-lg ${trial.buzzer_working ? "bg-accent-600" : "bg-text-error-primary"}`}>
            {trial.buzzer_working ? "Pass: buzzer sounds" : "Fail: buzzer silent"}
          </p>
        )}
      </div>

      <ul className="grid grid-cols-2 gap-px bg-border-table md:grid-cols-4">
        {CHANNELS.map((channel) => {
          const volts = trial?.requested[channel.key];
          const duty = volts === undefined ? 0 : toDuty(volts);
          return (
            <li key={channel.key} className="bg-background-primary-default p-4">
              <p className="flex items-center gap-2 text-caption-1-medium text-text-secondary">
                <span aria-hidden className="size-2 rounded-full" style={{ background: channel.color }} />
                {channel.name} LED
                <Chip variant="caption" color="neutral" className="font-mono">{channel.pin}</Chip>
              </p>
              <p className="text-title-2-medium tabular-nums">{(volts ?? 0).toFixed(2)} V</p>
              <span aria-hidden className="mt-1 block h-1 overflow-hidden rounded-full bg-background-secondary-default">
                <span className="block h-full rounded-full transition-[width] duration-500 ease-out" style={{ width: `${((volts ?? 0) / V_MAX) * 100}%`, background: channel.color }} />
              </span>
              <p className="text-caption-1-medium text-text-secondary tabular-nums">
                Duty {duty} of 255, {pinVolts(duty).toFixed(2)} V average at the pin
                {trial && !trial.applied && (trial.outcome ? ", not measured" : ", pending")}
              </p>
            </li>
          );
        })}
        <li className="bg-background-primary-default p-4">
          <p className="flex items-center gap-2 text-caption-1-medium text-text-secondary">
            Buzzer <Chip variant="caption" color="neutral" className="font-mono">{BUZZER_PIN}</Chip>
          </p>
          <p className={`text-title-2-medium transition-colors duration-300 ${trial?.buzzer_working === false ? "text-text-error-primary" : ""}`}>
            {trial?.buzzer_working === true ? "Working" : trial?.buzzer_working === false ? "Silent" : "Waiting"}
          </p>
          <p className="text-caption-1-medium text-text-secondary">LED levels are on the 3.3 V contract scale</p>
        </li>
      </ul>
    </section>
  );
}
