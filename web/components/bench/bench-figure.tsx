"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { RiArrowLeftSLine, RiArrowRightSLine, RiFullscreenExitLine, RiFullscreenLine, RiPauseLine, RiPlayLine, RiResetLeftLine } from "@remixicon/react";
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
import { Bench3D } from "./bench-3d";
import type { PiData } from "./pi-screen";
import "../iso/iso.css";
import "./materials.css";

type View = "bench" | "nano" | "controller" | "pi" | "left" | "right";
const VIEWS: [View, string][] = [["bench", "Overview"], ["nano", "Main Nano"], ["controller", "Rear Nano"], ["pi", "Pi + camera"], ["left", "Left LEDs"], ["right", "Right LEDs"]];

interface Props {
  trial: Trial | undefined;
  channels: readonly ChannelDef[];
  outputPin: NanoPin;
  canSelectOutputPin: boolean;
  onSelectOutputPin: (pin: NanoPin) => void;
  replaying: boolean;
  running: boolean;
  onLive: () => void;
  /** Ids of tests where the testing pin went dark, oldest first, and a way to show one on the bench. */
  failedIds?: readonly number[];
  onReview?: (id: number) => void;
  /** Keep the signal flow going on the shown test even when no campaign is running (recorded runs). */
  flowWhenPaused?: boolean;
  /** What the Pi's own screen would show. */
  piData?: PiData;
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
  failedIds = [],
  onReview,
  flowWhenPaused = false,
  piData,
}: Props) {
  const [fallbackReady, setFallbackReady] = useState(false);
  const scene = useMemo(() => fallbackReady ? buildScene(outputPin) : null, [fallbackReady, outputPin]);
  const markup = useMemo(() => ({ __html: scene?.svg ?? "" }), [scene]);
  const root = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>("bench");
  const [viewRevision, setViewRevision] = useState(0);
  const [hoveredPin, setHoveredPin] = useState<NanoPin | null>(null);
  const [lockedPin, setLockedPin] = useState<NanoPin | null>(null);
  const inspectedPin = hoveredPin ?? lockedPin;
  const [motionPaused, setMotionPaused] = useState(false);
  const [systemReduced, setSystemReduced] = useState(true);
  const reducedMotion = motionPaused || systemReduced;

  useEffect(() => {
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setSystemReduced(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);
  const elements = useRef<Map<string, SVGElement[]>>(new Map());
  const expandButton = useRef<HTMLButtonElement>(null);
  const [expanded, setExpanded] = useState(false);
  const outputMeta = outputForPin(outputPin);
  const channelByPin = useMemo(() => new Map(channels.map((c) => [c.key, c])), [channels]);

  useEffect(() => {
    if (!expanded) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    expandButton.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setExpanded(false);
        return;
      }
      if (event.key !== "Tab") return;
      const section = root.current?.closest("section");
      const focusable = section?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])'
      );
      if (!focusable?.length) return;
      const first = focusable[0]!;
      const last = focusable[focusable.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [expanded]);

  useEffect(() => {
    const svg = root.current?.querySelector("svg");
    if (!svg || !scene) return;
    const to = scene.views[view].split(" ").map(Number);
    const from = (svg.getAttribute("viewBox") ?? scene.views.bench).split(" ").map(Number);
    if (reducedMotion) { svg.setAttribute("viewBox", to.join(" ")); return; }
    const start = performance.now(), ms = 650;
    let frame = 0;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / ms), e = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
      svg.setAttribute("viewBox", from.map((v, i) => (v + (to[i] - v) * e).toFixed(1)).join(" "));
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [view, viewRevision, scene, reducedMotion]);

  // Collect the scene's live elements once per drawing. Trial updates only change attributes.
  useEffect(() => {
    const cache = new Map<string, SVGElement[]>();
    root.current?.querySelectorAll<SVGElement>(
      "[data-wire], [data-flow], [data-glow], [data-core], [data-value], [data-pin-glow], [data-tag], [data-alarm]"
    ).forEach((element) => {
      for (const attr of ["wire", "flow", "glow", "core", "value", "pin-glow", "tag", "alarm"]) {
        const value = element.getAttribute(`data-${attr}`);
        if (value === null) continue;
        const key = `${attr}:${value}`;
        const list = cache.get(key) ?? [];
        list.push(element);
        cache.set(key, list);
      }
    });
    elements.current = cache;
  }, [scene]);

  useEffect(() => {
    if (!scene) return;
    const live = running && !replaying;
    const get = (key: string) => elements.current.get(key) ?? [];
    const values = trial?.applied ?? trial?.requested;
    channels.forEach((channel, n) => {
      const volts = values?.[channel.key] ?? 0;
      const level = Math.min(1, Math.max(0, volts / V_MAX));
      const key = `led${n}`;
      get(`value:${key}`).forEach(e => { e.textContent = `${volts.toFixed(2)} V`; });
      get(`flow:${key}`).forEach(e => {
        e.style.setProperty("--flow", String(.25 + level * .7));
        e.toggleAttribute("data-on", live && level > 0);
      });
      get(`wire:${key}`).forEach(e => e.toggleAttribute("data-on", level > 0));
      for (const attr of ["glow", "core"]) {
        get(`${attr}:${n}`).forEach(e => {
          e.style.opacity = String(level);
          e.style.setProperty("--bench-level", String(level));
        });
      }
      get(`pin-glow:${channel.key}`).forEach(e => {
        e.style.opacity = String(level);
        e.style.setProperty("--bench-level", String(level));
      });
    });
    const lit = trial?.output_working === true, dark = trial?.output_working === false;
    get(`pin-glow:${outputPin}`).forEach(e => {
      e.style.opacity = lit ? "1" : "0";
      e.style.setProperty("--bench-level", lit ? "1" : "0");
    });
    for (const attr of ["wire", "flow"]) get(`${attr}:out`).forEach(e => e.toggleAttribute("data-on", lit && (attr === "wire" || live)));
    for (const attr of ["glow", "core"]) get(`${attr}:out`).forEach(e => {
      e.style.opacity = lit ? "1" : "0";
      e.style.setProperty("--bench-level", lit ? "1" : "0");
    });
    get("value:out").forEach(e => { e.textContent = dark ? "DARK" : lit ? "lit" : "waiting"; });
    for (const key of ["tag:out", "alarm:"]) get(key).forEach(e => e.toggleAttribute("data-fail", dark));
    const inFlight = Boolean(trial && trial.outcome === null);
    const back = running && !inFlight && trial?.output_working != null;
    for (const key of ["eth", "usb"]) get(`flow:${key}`).forEach(e => {
      e.toggleAttribute("data-on", live && (inFlight || back));
      e.setAttribute("data-dir", inFlight ? "out" : "back");
    });
    get("value:eth").forEach(e => { e.textContent = inFlight ? `test ${trial!.id} out` : back ? "result back" : "idle"; });
  }, [trial, running, replaying, scene, channels, outputPin]);

  useEffect(() => {
    const key = inspectedPin === outputPin ? "out" : `led${channels.findIndex(c => c.key === inspectedPin)}`;
    for (const [name, list] of elements.current) {
      const [kind, value] = name.split(":");
      if (kind !== "wire" && kind !== "flow" && kind !== "pin-glow" && kind !== "glow" && kind !== "core") continue;
      list.forEach(e => e.toggleAttribute("data-inspected", Boolean(inspectedPin) && (kind === "pin-glow" ? value === inspectedPin : value === key)));
    }
  }, [inspectedPin, channels, outputPin, scene]);

  return (
    <>
      <style>{`
        .bench[data-inspecting] .jumper-flow[data-inspected] {
          stroke: #ffc366; opacity: .95; animation: bench-flow .7s linear infinite;
        }
        .bench[data-inspecting] .jumper[data-inspected] { stroke: #004bd1; opacity: 1; }
        .bench[data-inspecting] [data-core][data-inspected],
        .bench[data-inspecting] [data-glow][data-inspected] {
          opacity: var(--bench-level, 0) !important; filter: none !important;
        }
        .bench[data-inspecting] .pin-led:not([data-inspected]) { opacity: var(--bench-level, 0) !important; }
        [data-motion-paused] .bench .jumper-flow, [data-motion-paused] .bench .eth-flow,
        [data-motion-paused] .bench .usb-flow, [data-motion-paused] .bench .alarm {
          animation-play-state: paused !important;
        }
        @media (prefers-reduced-motion: reduce) {
          .bench[data-inspecting] .jumper-flow[data-inspected] { animation: none !important; }
        }
      `}</style>
      {expanded && <div className="fixed inset-0 z-40 bg-background-full/80" aria-hidden="true" />}
    <section
      role={expanded ? "dialog" : undefined}
      aria-modal={expanded || undefined}
      aria-label={expanded ? "Expanded live bench" : undefined}
      className={cx(
        "flex min-w-0 flex-col rounded-3xl border border-border-button-default bg-background-primary-default",
        expanded
          ? "fixed inset-2 z-50 max-h-[calc(100dvh-1rem)] overflow-y-auto shadow-2xl"
          : "overflow-hidden",
      )}
    >
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <h2 className="whitespace-nowrap text-headline-semibold">{trial ? `Live bench, test ${trial.id}` : "Live bench"}</h2>
          {trial && <span key={trial.outcome ?? "run"} className="animate-rise"><OutcomeChip outcome={trial.outcome} /></span>}
          {replaying && <Button variant="secondary" size="small" onClick={onLive}>Back to live</Button>}
        </div>
        <div className="max-w-full min-w-0 overflow-x-auto sm:mx-auto">
          <SegmentedControl aria-label="Zoom" selectedKeys={[view]} onSelectionChange={(keys) => { setView([...keys][0] as View); setViewRevision(n => n + 1); }}>
            {VIEWS.map(([id, label]) => <SegmentedControlItem key={id} id={id} onClick={() => { setView(id); setViewRevision(n => n + 1); }}>{label}</SegmentedControlItem>)}
          </SegmentedControl>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {onReview ? (
            <div className="flex items-center gap-1 text-caption-1-medium text-text-secondary" role="group" aria-label="Review failures">
              <span className="mr-1">Failures</span>
              <Button size="small" variant="secondary" iconOnly leadingIcon={RiArrowLeftSLine} disabled={!failedIds.length} aria-label="Previous failure" onClick={() => { const at = trial ? failedIds.findLastIndex((id) => id < trial.id) : -1; onReview(failedIds[at >= 0 ? at : failedIds.length - 1]!); }} />
              <span className="min-w-10 text-center tabular-nums text-text-primary">{failedIds.length ? `${Math.max(0, failedIds.indexOf(trial?.id ?? -1)) + (failedIds.includes(trial?.id ?? -1) ? 1 : 0)}/${failedIds.length}` : "none"}</span>
              <Button size="small" variant="secondary" iconOnly leadingIcon={RiArrowRightSLine} disabled={!failedIds.length} aria-label="Next failure" onClick={() => { const at = trial ? failedIds.findIndex((id) => id > trial.id) : -1; onReview(failedIds[at >= 0 ? at : 0]!); }} />
            </div>
          ) : null}
          <Button
            variant="secondary"
            size="small"
            iconOnly
            leadingIcon={motionPaused || systemReduced ? RiPlayLine : RiPauseLine}
            aria-label={systemReduced ? "Motion reduced by your system" : motionPaused ? "Resume motion" : "Pause motion"}
            disabled={systemReduced}
            onClick={() => setMotionPaused(value => !value)}
            title={systemReduced ? "Motion is reduced by your system preference" : motionPaused ? "Resume motion" : "Pause motion (tests continue)"}
          />
          <Button
            variant="secondary"
            size="small"
            iconOnly
            leadingIcon={RiResetLeftLine}
            aria-label="Reset view"
            title="Reset view"
            onClick={() => { setView("bench"); setViewRevision(n => n + 1); }}
          />
          <Button
            ref={expandButton}
            variant="secondary"
            size="small"
            iconOnly
            leadingIcon={expanded ? RiFullscreenExitLine : RiFullscreenLine}
            aria-expanded={expanded}
            aria-controls="live-bench-content"
            aria-label={expanded ? "Close expanded view" : "Expand bench"}
            title={expanded ? "Close expanded view" : "Expand bench"}
            onClick={() => setExpanded(value => !value)}
          />
        </div>
      </header>

      <div id="live-bench-content" className="relative">
        <div ref={root} data-motion-paused={reducedMotion ? "" : undefined}>
          <Bench3D
            view={view}
            viewRevision={viewRevision}
            outputPin={outputPin}
            channels={channels}
            trial={trial}
            inspectedPin={inspectedPin}
            running={Boolean(trial) && (running || replaying || flowWhenPaused)}
            reducedMotion={reducedMotion}
            piData={piData}
            onInspect={setHoveredPin}
            onFallback={() => setFallbackReady(true)}
            fallback={<div className="bench iso" data-inspecting={inspectedPin ? "" : undefined} dangerouslySetInnerHTML={markup} />}
          />
        </div>
        {trial?.output_working != null && (
          <p key={`${trial.id}-${trial.output_working}`} role="status" className={`animate-verdict absolute top-3 left-3 rounded-xl px-3 py-1.5 text-headline-medium text-text-white shadow-lg ${trial.output_working ? "bg-accent-500" : "bg-text-error-primary"}`}>
            {trial.output_working ? `Pass: ${outputPin} lit` : `Fail: ${outputPin} dark`}
          </p>
        )}
      </div>

      <div className="border-t border-border-table">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-caption-1-medium text-text-secondary">
          <span>
            {channels.length} inputs · Testing pin <strong className="font-mono text-text-primary">{outputPin}</strong>
          </span>
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="inline-flex items-center gap-1.5"><span aria-hidden className="size-2 rounded-full bg-[#56e9ff]" />Signal flow</span>
            <span className="inline-flex items-center gap-1.5"><span aria-hidden className="size-2 rounded-full bg-[#ffc366]" />Trace preview</span>
            <span className="text-text-tertiary">
              {inspectedPin ? `Tracing ${inspectedPin}` : running && !replaying && trial ? "Live signal view" : replaying || (flowWhenPaused && trial) ? "Recorded test" : "Signal view idle"}. Routes are illustrative.
            </span>
          </span>
        </div>
        <ul className="grid grid-cols-2 gap-px border-t border-border-table bg-border-table sm:grid-cols-3 md:grid-cols-6">
          {ALL_PINS.map((pin) => {
            const isOutput = pin === outputPin;
            const channel = channelByPin.get(pin);
            const volts = (trial?.applied ?? trial?.requested)?.[pin];
            const duty = volts === undefined ? 0 : toDuty(volts);
            const color = channel?.color ?? "var(--color-accent-500)";
            const traced = inspectedPin === pin;
            const locked = lockedPin === pin;
            return (
              <li key={pin} className={cx(
                "flex min-w-0 flex-col bg-background-primary-default",
                traced && "bg-background-secondary-default ring-1 ring-inset ring-accent-500",
              )}
                onPointerEnter={event => { if (event.pointerType === "mouse") setHoveredPin(pin); }}
                onPointerLeave={event => { if (event.pointerType === "mouse") setHoveredPin(null); }}
                onFocus={() => setHoveredPin(pin)}
                onBlur={event => {
                  if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHoveredPin(null);
                }}
              >
                <button
                  type="button"
                  aria-pressed={locked}
                  aria-label={`Trace ${pin}`}
                  onClick={() => {
                    setLockedPin(current => current === pin ? null : pin);
                    setHoveredPin(pin);
                  }}
                  className="flex w-full flex-1 flex-col justify-between gap-1 p-3 text-left"
                >
                  <span className="flex items-center justify-between gap-1 text-caption-1-medium text-text-secondary">
                    <span className="flex items-center gap-1.5 font-mono text-text-primary">
                      <span aria-hidden className="size-2 rounded-full" style={{ background: color }} />
                      {pin}
                    </span>
                    {isOutput ? <Chip variant="caption" color={trial?.output_working === false ? "rose" : "lime"}>OUT</Chip>
                      : <span className="tabular-nums">{duty}/255</span>}
                  </span>
                  <span className={cx("text-headline-medium tabular-nums", isOutput && trial?.output_working === false && "text-text-error-primary")}>
                    {isOutput ? trial?.output_working === true ? "Lit" : trial?.output_working === false ? "Dark" : "Waiting" : `${(volts ?? 0).toFixed(2)} V`}
                  </span>
                  {!isOutput && <span aria-hidden className="block h-1 overflow-hidden rounded-full bg-background-secondary-default">
                    <span className="block h-full rounded-full transition-[width] duration-300 ease-out" style={{ width: `${((volts ?? 0) / V_MAX) * 100}%`, background: color }} />
                  </span>}
                  <span className="text-caption-1-medium text-text-tertiary tabular-nums">
                    {locked ? "Trace pinned" : isOutput ? outputMeta.label : `${pinVolts(duty).toFixed(2)} V eq`}
                  </span>
                </button>
                {!isOutput && canSelectOutputPin && <button
                  type="button"
                  className="border-t border-border-table px-3 py-1.5 text-left text-caption-1-medium text-text-secondary hover:text-text-primary"
                  onClick={() => onSelectOutputPin(pin)}
                >Set as output</button>}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
    </>
  );
}
