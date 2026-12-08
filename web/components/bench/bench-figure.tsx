"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/base/buttons/button";
import { Chip } from "@/components/base/badges/chip";
import { SegmentedControl, SegmentedControlItem } from "@/components/base/segmented-control/segmented-control";
import { OutcomeChip } from "@/components/dashboard/outcome-chip";
import {
  ALL_PINS,
  V_MAX,
  outputForPin,
  pinVolts,
  toDuty,
  type ChannelDef,
  type NanoPin,
  type Trial,
} from "@/lib/contract";
import { cx } from "@/utils/cx";
import { buildScene } from "./scene";
import "../iso/iso.css";
import "./materials.css";

type View = "board" | "bench" | "laptop" | "nano" | "pi";
const VIEWS: [View, string][] = [["board", "Board and Pi"], ["bench", "Whole setup"], ["laptop", "Laptop link"], ["nano", "Nano"], ["pi", "Pi 4"]];

interface Props {
  trial: Trial | undefined;
  channels: readonly ChannelDef[];
  outputPin: NanoPin;
  canSelectOutputPin: boolean;
  onSelectOutputPin: (pin: NanoPin) => void;
  replaying: boolean;
  running: boolean;
  onLive: () => void;
}

export function BenchFigure({
  trial,
  channels,
  outputPin,
  canSelectOutputPin,
  onSelectOutputPin,
  replaying,
  running,
  onLive,
}: Props) {
  const scene = useMemo(() => buildScene(outputPin), [outputPin]);
  const markup = useMemo(() => ({ __html: scene.svg }), [scene]);
  const root = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>("board");
  const outputMeta = outputForPin(outputPin);
  const channelByPin = useMemo(() => new Map(channels.map((c) => [c.key, c])), [channels]);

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

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const all = (selector: string) => el.querySelectorAll<SVGElement>(selector);
    const values = trial?.applied ?? trial?.requested;

    // Drive the 4 representative breadboard LED animations from the first 4 active input pins.
    channels.slice(0, 4).forEach((channel, n) => {
      const volts = values?.[channel.key] ?? 0;
      const level = volts / V_MAX;
      all(`[data-value="led${n}"]`).forEach((e) => (e.textContent = `${volts.toFixed(2)} V`));
      all(`[data-flow="led${n}"]`).forEach((e) => e.style.setProperty("--flow", String(0.25 + level * 0.7)));
      all(`[data-glow="${n}"]`).forEach((e) => (e.style.opacity = String(level)));
      all(`[data-core="${n}"]`).forEach((e) => (e.style.opacity = String(level)));
      all(`[data-wire="led${n}"], [data-flow="led${n}"]`).forEach((e) => e.toggleAttribute("data-on", level > 0));
    });

    // Drive every one of the 17 Nano header input LED pads on the Nano drawing.
    channels.forEach((channel) => {
      const volts = values?.[channel.key] ?? 0;
      const level = Math.min(1, Math.max(0, volts / V_MAX));
      all(`[data-pin-glow="${channel.key}"]`).forEach((e) => (e.style.opacity = String(level)));
    });

    const lit = trial?.output_working === true, dark = trial?.output_working === false;
    all(`[data-pin-glow="${outputPin}"]`).forEach((e) => (e.style.opacity = lit ? "1" : "0"));
    all(`[data-wire="out"], [data-flow="out"]`).forEach((e) => e.toggleAttribute("data-on", lit));
    all('[data-glow="out"], [data-core="out"]').forEach((e) => (e.style.opacity = lit ? "1" : "0"));
    all('[data-value="out"]').forEach((e) => (e.textContent = dark ? "DARK" : lit ? "lit" : "waiting"));
    all('[data-tag="out"], [data-alarm]').forEach((e) => e.toggleAttribute("data-fail", dark));

    const inFlight = Boolean(trial && trial.outcome === null), back = running && !inFlight && trial?.output_working != null;
    all('[data-flow="eth"], [data-flow="usb"]').forEach((e) => { e.toggleAttribute("data-on", inFlight || back); e.setAttribute("data-dir", inFlight ? "out" : "back"); });
    all('[data-value="eth"]').forEach((e) => (e.textContent = inFlight ? `test ${trial!.id} out` : back ? "result back" : "idle"));
  }, [trial, running, scene, channels, outputPin]);

  return (
    <section className="flex min-w-0 flex-col overflow-hidden rounded-3xl border border-border-button-default bg-background-primary-default">
      <header className="flex flex-wrap items-center justify-between gap-2 p-5 pb-3">
        <div className="flex items-center gap-2">
          <h2 className="text-headline-semibold">{trial ? `Live bench, test ${trial.id}` : "Live bench"}</h2>
          {trial && <span key={trial.outcome ?? "run"} className="animate-rise"><OutcomeChip outcome={trial.outcome} /></span>}
          {replaying && <Button variant="secondary" size="small" onClick={onLive}>Back to live</Button>}
        </div>
        <div className="max-w-full overflow-x-auto">
          <SegmentedControl aria-label="Zoom" selectedKeys={[view]} onSelectionChange={(keys) => setView([...keys][0] as View)}>
            {VIEWS.map(([id, label]) => <SegmentedControlItem key={id} id={id}>{label}</SegmentedControlItem>)}
          </SegmentedControl>
        </div>
      </header>

      <div className="relative">
        <div ref={root} className="bench iso" data-only={view === "board" ? "board" : undefined} dangerouslySetInnerHTML={markup} />
        {trial?.output_working != null && (
          <p key={`${trial.id}-${trial.output_working}`} role="status" className={`animate-verdict absolute top-3 left-3 rounded-xl px-3 py-1.5 text-headline-medium text-text-white shadow-lg ${trial.output_working ? "bg-accent-500" : "bg-text-error-primary"}`}>
            {trial.output_working ? `Pass: ${outputPin} lit` : `Fail: ${outputPin} dark`}
          </p>
        )}
      </div>

      <div className="border-t border-border-table">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-caption-1-medium text-text-secondary">
          <span>
            18 active Nano pins ({channels.length} inputs + testing pin <strong className="font-mono text-text-primary">{outputPin}</strong>; A0, A1 excluded).
          </span>
          {canSelectOutputPin && <span>Click any pin below to set it as the testing pin.</span>}
        </div>
        <ul className="grid grid-cols-2 gap-px border-t border-border-table bg-border-table sm:grid-cols-3 md:grid-cols-6">
          {ALL_PINS.map((pin) => {
            if (pin === outputPin) {
              return (
                <li
                  key={pin}
                  className={cx(
                    "flex flex-col justify-between gap-1 bg-background-secondary-default p-3 ring-1 ring-inset",
                    trial?.output_working === false ? "ring-text-error-primary" : "ring-accent-500",
                  )}
                >
                  <p className="flex items-center justify-between gap-1 text-caption-1-medium">
                    <span className="font-mono text-text-primary">{pin}</span>
                    <Chip variant="caption" color={trial?.output_working === false ? "rose" : "lime"}>OUT</Chip>
                  </p>
                  <p className={cx("text-headline-medium transition-colors", trial?.output_working === false ? "text-text-error-primary" : "text-text-primary")}>
                    {trial?.output_working === true ? "Lit" : trial?.output_working === false ? "Dark" : "Waiting"}
                  </p>
                  <p className="text-caption-1-medium text-text-secondary">{outputMeta.label}</p>
                </li>
              );
            }
            const channel = channelByPin.get(pin);
            const volts = trial?.requested[pin];
            const duty = volts === undefined ? 0 : toDuty(volts);
            const color = channel?.color ?? "var(--color-accent-500)";
            return (
              <li key={pin} className="bg-background-primary-default">
                <button
                  type="button"
                  disabled={!canSelectOutputPin}
                  onClick={() => onSelectOutputPin(pin)}
                  title={canSelectOutputPin ? `Use ${pin} as testing/output pin` : undefined}
                  className="flex h-full w-full flex-col justify-between gap-1 p-3 text-left transition-colors hover:bg-background-secondary-default disabled:cursor-default disabled:hover:bg-background-primary-default"
                >
                  <p className="flex items-center justify-between gap-1 text-caption-1-medium text-text-secondary">
                    <span className="flex items-center gap-1.5 font-mono text-text-primary">
                      <span aria-hidden className="size-2 rounded-full" style={{ background: color }} />
                      {pin}
                    </span>
                    <span className="tabular-nums">{duty}/255</span>
                  </p>
                  <p className="text-headline-medium tabular-nums">{(volts ?? 0).toFixed(2)} V</p>
                  <span aria-hidden className="block h-1 overflow-hidden rounded-full bg-background-secondary-default">
                    <span className="block h-full rounded-full transition-[width] duration-300 ease-out" style={{ width: `${((volts ?? 0) / V_MAX) * 100}%`, background: color }} />
                  </span>
                  <p className="text-caption-1-medium text-text-tertiary tabular-nums">
                    {pinVolts(duty).toFixed(2)} V eq
                  </p>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
