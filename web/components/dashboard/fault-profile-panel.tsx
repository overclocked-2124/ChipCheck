"use client";

import { useState } from "react";
import { RiArrowDownSLine, RiArrowRightSLine, RiCheckLine, RiErrorWarningLine, RiRestartLine, RiSubtractLine, RiTimeLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { Chip, type ChipColor } from "@/components/base/badges/chip";
import { Switch } from "@/components/base/switch/switch";
import type { FaultProfile, FaultState, FaultSync, NanoPin } from "@/lib/contract";
import { PRESETS, digestOf, presetBlocker } from "@/lib/fault";
import { cx } from "@/utils/cx";
import { FaultEditor } from "./fault-editor";
import { buildProfile, newDraft } from "./fault-draft";
import { Panel } from "./panel";

// Each sync state has its own icon and words, so colour is never the only signal.
const SYNC: Record<FaultSync, { color: ChipColor; text: string; Icon: typeof RiCheckLine }> = {
  acknowledged: { color: "lime", text: "Sync: acknowledged", Icon: RiCheckLine },
  pending: { color: "yellow", text: "Sync: pending", Icon: RiTimeLine },
  failed: { color: "rose", text: "Sync: failed", Icon: RiErrorWarningLine },
  not_applicable: { color: "neutral", text: "Sync: not applicable", Icon: RiSubtractLine },
};

interface Props {
  fault: FaultState | null;
  inputPins: readonly NanoPin[];
  outputPin: NanoPin;
  /** A campaign is running or stopping. */
  active: boolean;
  /** The backend (or browser simulation) can be reached right now. */
  connected: boolean;
  onApply: (profile: FaultProfile, blind: boolean) => Promise<unknown>;
  onReset: () => Promise<unknown>;
}

export function FaultProfilePanel({ fault, inputPins, outputPin, active, connected, onApply, onReset }: Props) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(() => newDraft(inputPins));
  const [blind, setBlind] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const locked = active || Boolean(fault?.locked);
  const blocker = !connected
    ? "The backend connection is lost, so the fault profile cannot be changed."
    : !fault
      ? "This backend does not report a fault profile."
      : locked
        ? "A campaign is running. The fault profile cannot change until it finishes."
        : fault.blind && fault.blind_enforcement === "enforced"
          ? "The blind profile is enforced by the backend. Only the evaluator, with the evaluator token, can change or reset it."
          : null;
  const disabled = blocker !== null || busy;

  const act = async (job: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await job();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const built = buildProfile(draft, inputPins);
  const shownProfile = fault && !fault.blind ? fault.profile : null;
  const activeDigest = fault && !fault.blind ? fault.digest : null;
  const sync = fault ? SYNC[fault.sync] : null;

  return (
    <Panel
      title="Fault profile"
      description="The rule the bench uses to decide when the device fails. The planner never sees it."
      action={
        <Button variant="secondary" size="small" leadingIcon={RiRestartLine} disabled={disabled || fault?.source === "default"} onClick={() => act(onReset)}>
          Reset to default
        </Button>
      }
    >
      {/* Status header. The live region announces sync changes. */}
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {fault ? (
            fault.source === "hidden" ? (
              <Chip variant="caption" color="purple">Fault source: hidden (blind)</Chip>
            ) : fault.source === "override" ? (
              <Chip variant="caption" color="yellow">Fault source: website override ({fault.profile?.label || "unnamed"})</Chip>
            ) : (
              <Chip variant="caption" color="neutral">Fault source: general default (firmware)</Chip>
            )
          ) : (
            <Chip variant="caption" color="neutral">Fault source: unknown</Chip>
          )}
          <div role="status" aria-live="polite" className="flex flex-wrap items-center gap-2">
            {sync ? (
              <Chip variant="caption" color={sync.color} className="inline-flex items-center gap-1">
                <sync.Icon aria-hidden className="size-3.5" />
                {sync.text}
              </Chip>
            ) : (
              <Chip variant="caption" color="neutral">Sync: unknown</Chip>
            )}
            {fault?.sync_error && <span className="text-caption-1-medium text-text-error-primary">{fault.sync_error}</span>}
          </div>
        </div>
        {fault && (
          <p className="font-mono text-caption-1-medium text-text-secondary tabular-nums">
            revision {fault.revision} · digest {fault.digest || "n/a"}
          </p>
        )}
        {fault?.blind && (
          <p className="text-body-regular text-text-secondary">
            Blind mode is on. The rule, label and preset name are hidden here.
            {fault.blind_enforcement === "presentation_only" && <strong className="font-semibold text-text-primary"> Masking is presentation only: the backend still sends the rule to anyone who asks.</strong>}
          </p>
        )}
        {blocker && <p className="text-body-regular text-text-secondary">{blocker}</p>}
        {error && <p role="alert" className="text-body-regular text-text-error-primary">{error}</p>}
      </div>

      {/* Preset quick-bar */}
      <div className="flex flex-col gap-2">
        <h4 className="text-body-semibold">Presets</h4>
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {PRESETS.map((preset) => {
            const reason = presetBlocker(preset, outputPin);
            const current = activeDigest !== null && activeDigest === digestOf(preset.profile) && shownProfile?.mode === preset.profile.mode;
            const reasonId = `preset-reason-${preset.id}`;
            return (
              <li key={preset.id} className={cx("flex min-w-0 flex-col items-start gap-1 rounded-2xl border p-3", current ? "border-accent-500" : "border-border-table")}>
                <Button
                  variant={current ? "primary" : "secondary"}
                  size="small"
                  aria-pressed={current}
                  aria-describedby={reason ? reasonId : undefined}
                  disabled={disabled || reason !== null}
                  onClick={() => act(() => (preset.id === "S0" ? onReset() : onApply(preset.profile, blind)))}
                >
                  {preset.name}
                </Button>
                <span className="text-caption-1-medium text-text-secondary">{preset.blurb}</span>
                {reason && <span id={reasonId} className="text-caption-1-medium text-text-error-primary">Unavailable: {reason}</span>}
              </li>
            );
          })}
        </ul>
      </div>

      {/* Blind toggle */}
      <div className="flex flex-col gap-1">
        <Switch isSelected={blind} onChange={setBlind} isDisabled={disabled}>Blind mode</Switch>
        <span className="text-caption-1-medium text-text-secondary">Hides the rule from observers. It takes effect the next time you apply a profile or preset.</span>
      </div>

      {/* Custom editor, collapsed by default */}
      <div className="flex flex-col gap-3 border-t border-border-table pt-4">
        <button
          type="button"
          aria-expanded={open}
          aria-controls="fault-editor"
          onClick={() => setOpen(!open)}
          className="flex w-fit items-center gap-1 rounded-lg text-body-semibold outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring"
        >
          {open ? <RiArrowDownSLine aria-hidden className="size-5" /> : <RiArrowRightSLine aria-hidden className="size-5" />}
          Custom rule
        </button>
        <div id="fault-editor" className={cx("flex flex-col gap-4", !open && "hidden")}>
          <FaultEditor draft={draft} onChange={setDraft} inputPins={inputPins} disabled={disabled} />
          {built.error && <p id="fault-draft-error" className="text-body-regular text-text-error-primary">{built.error}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={disabled || built.profile === null} aria-describedby={built.error ? "fault-draft-error" : undefined} onClick={() => built.profile && act(() => onApply(built.profile, blind))}>
              Apply to bench
            </Button>
            {blocker && <span className="text-caption-1-medium text-text-secondary">{blocker}</span>}
          </div>
        </div>
      </div>
    </Panel>
  );
}
