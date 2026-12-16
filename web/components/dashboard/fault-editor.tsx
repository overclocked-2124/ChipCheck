"use client";

import { RiAddLine, RiDeleteBinLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { Input } from "@/components/base/input/input";
import { SegmentedControl, SegmentedControlItem } from "@/components/base/segmented-control/segmented-control";
import { MODE_LABELS } from "@/lib/fault";
import { cx } from "@/utils/cx";
import {
  CUSTOM_MODES,
  defaultRow,
  formatVolts,
  nextFreePin,
  rowCodes,
  withMode,
  withUnit,
  type CustomMode,
  type Draft,
  type DraftRow,
  type Unit,
} from "./fault-draft";

const selectClass =
  "h-9 w-full rounded-xl border border-border-button-default bg-background-primary-default px-3 text-body-medium text-text-primary outline-none focus-visible:ring-2 focus-visible:ring-border-focus-ring disabled:cursor-not-allowed disabled:opacity-50";

interface Props {
  draft: Draft;
  onChange: (draft: Draft) => void;
  inputPins: readonly string[];
  disabled: boolean;
}

/** Pin select that offers only free input pins. A pin that stopped being an input stays visible so it can be fixed. */
function PinSelect({ id, label, value, used, inputPins, disabled, onChange }: { id: string; label: string; value: string; used: readonly string[]; inputPins: readonly string[]; disabled: boolean; onChange: (pin: string) => void }) {
  const options = inputPins.filter((p) => p === value || !used.includes(p));
  return (
    <select id={id} aria-label={label} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={selectClass}>
      {!inputPins.includes(value) && <option value={value}>{value} (not an input)</option>}
      {options.map((p) => <option key={p} value={p}>{p}</option>)}
    </select>
  );
}

export function FaultEditor({ draft, onChange, inputPins, disabled }: Props) {
  const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch });
  const setRow = (b: number, r: number, patch: Partial<DraftRow>) =>
    set({ boxes: draft.boxes.map((box, bi) => (bi === b ? box.map((row, ri) => (ri === r ? { ...row, ...patch } : row)) : box)) });
  const unitLabel = draft.unit === "volts" ? "V" : "code";

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <label htmlFor="fault-mode" className="text-body-medium">Rule type</label>
          <select id="fault-mode" value={draft.mode} disabled={disabled} onChange={(e) => onChange(withMode(draft, e.target.value as CustomMode, inputPins))} className={selectClass}>
            {CUSTOM_MODES.map((m) => <option key={m} value={m}>{MODE_LABELS[m]}</option>)}
          </select>
        </div>
        <Input size="small" label="Label (optional)" value={draft.label} isDisabled={disabled} maxLength={80} onChange={(label) => set({ label })} />
      </div>

      {draft.mode !== "linear_droop" && (
        <div className="flex flex-col gap-1">
          <span className="text-body-medium">Enter levels as</span>
          <SegmentedControl aria-label="Enter levels as" className="self-start" isDisabled={disabled} selectedKeys={[draft.unit]} onSelectionChange={(keys) => onChange(withUnit(draft, [...keys][0] as Unit))}>
            <SegmentedControlItem id="volts">Volts (0 to 3.3)</SegmentedControlItem>
            <SegmentedControlItem id="codes">Codes (0 to 255)</SegmentedControlItem>
          </SegmentedControl>
          <span className="text-caption-1-medium text-text-secondary">A level is stored as a drive code (code = level x 255 / 3.3). A low volt value rounds up and a high one rounds down, so the stored range never grows past what you typed.</span>
        </div>
      )}

      {draft.mode !== "linear_droop" &&
        draft.boxes.map((box, b) => {
          const used = box.map((r) => r.pin);
          const next = nextFreePin(used, inputPins);
          return (
            <fieldset key={b} className="flex min-w-0 flex-col gap-2 rounded-2xl border border-border-table p-3">
              <legend className="px-1 text-body-semibold">{draft.mode === "disjoint_dual" ? `Box ${b + 1}: fails when every pin is in range` : "Fails when every pin is in range"}</legend>
              <p aria-hidden className="grid grid-cols-[5.5rem_minmax(0,1fr)_minmax(0,1fr)_2.25rem] gap-2 text-caption-1-medium text-text-secondary">
                <span>Pin</span><span>Low ({unitLabel})</span><span>High ({unitLabel})</span><span />
              </p>
              {box.map((row, r) => {
                const codes = rowCodes(row, draft.unit);
                const tag = `Box ${b + 1} row ${r + 1}`;
                return (
                  <div key={r} className="flex flex-col gap-1">
                    <div className="grid grid-cols-[5.5rem_minmax(0,1fr)_minmax(0,1fr)_2.25rem] items-center gap-2">
                      <PinSelect id={`fault-pin-${b}-${r}`} label={`${tag} pin`} value={row.pin} used={used} inputPins={inputPins} disabled={disabled} onChange={(pin) => setRow(b, r, { pin })} />
                      <Input size="small" aria-label={`${tag} low ${draft.unit}`} inputMode="decimal" value={row.lo} isDisabled={disabled} onChange={(lo) => setRow(b, r, { lo })} />
                      <Input size="small" aria-label={`${tag} high ${draft.unit}`} inputMode="decimal" value={row.hi} isDisabled={disabled} onChange={(hi) => setRow(b, r, { hi })} />
                      <Button iconOnly variant="ghost" size="small" leadingIcon={RiDeleteBinLine} aria-label={`Remove ${tag}`} disabled={disabled || box.length === 1} onClick={() => set({ boxes: draft.boxes.map((x, bi) => (bi === b ? x.filter((_, ri) => ri !== r) : x)) })} />
                    </div>
                    <p className={cx("text-caption-1-medium tabular-nums", "error" in codes ? "text-text-error-primary" : "text-text-secondary")}>
                      {"error" in codes
                        ? codes.error
                        : draft.unit === "volts"
                          ? `Stored as codes ${codes.lo} to ${codes.hi} (${formatVolts(codes.lo)} to ${formatVolts(codes.hi)} V)`
                          : `Codes ${codes.lo} to ${codes.hi} (${formatVolts(codes.lo)} to ${formatVolts(codes.hi)} V)`}
                    </p>
                  </div>
                );
              })}
              <Button variant="secondary" size="small" leadingIcon={RiAddLine} className="self-start" disabled={disabled || next === null} onClick={() => set({ boxes: draft.boxes.map((x, bi) => (bi === b ? [...x, defaultRow(next!, draft.unit)] : x)) })}>
                Add pin
              </Button>
            </fieldset>
          );
        })}

      {draft.mode === "linear_droop" && (
        <fieldset className="flex min-w-0 flex-col gap-2 rounded-2xl border border-border-table p-3">
          <legend className="px-1 text-body-semibold">Fails when the weighted sum of codes reaches the threshold</legend>
          <div className="max-w-xs">
            <Input size="small" label="Threshold" inputMode="numeric" value={draft.threshold} isDisabled={disabled} onChange={(threshold) => set({ threshold })} />
          </div>
          <p aria-hidden className="grid grid-cols-[5.5rem_minmax(0,1fr)_2.25rem] gap-2 text-caption-1-medium text-text-secondary"><span>Pin</span><span>Weight (-100 to 100)</span><span /></p>
          {draft.terms.map((term, i) => {
            const used = draft.terms.map((t) => t.pin);
            const patch = (p: Partial<typeof term>) => set({ terms: draft.terms.map((t, ti) => (ti === i ? { ...t, ...p } : t)) });
            return (
              <div key={i} className="grid grid-cols-[5.5rem_minmax(0,1fr)_2.25rem] items-center gap-2">
                <PinSelect id={`fault-term-${i}`} label={`Term ${i + 1} pin`} value={term.pin} used={used} inputPins={inputPins} disabled={disabled} onChange={(pin) => patch({ pin })} />
                <Input size="small" aria-label={`Term ${i + 1} weight`} inputMode="numeric" value={term.weight} isDisabled={disabled} onChange={(weight) => patch({ weight })} />
                <Button iconOnly variant="ghost" size="small" leadingIcon={RiDeleteBinLine} aria-label={`Remove term ${i + 1}`} disabled={disabled || draft.terms.length === 1} onClick={() => set({ terms: draft.terms.filter((_, ti) => ti !== i) })} />
              </div>
            );
          })}
          <Button variant="secondary" size="small" leadingIcon={RiAddLine} className="self-start" disabled={disabled || nextFreePin(draft.terms.map((t) => t.pin), inputPins) === null} onClick={() => set({ terms: [...draft.terms, { pin: nextFreePin(draft.terms.map((t) => t.pin), inputPins)!, weight: "10" }] })}>
            Add pin
          </Button>
        </fieldset>
      )}

      {draft.mode === "intermittent" && (
        <fieldset className="grid gap-3 rounded-2xl border border-border-table p-3 sm:grid-cols-3">
          <legend className="px-1 text-body-semibold">Noise near the box edge</legend>
          <Input size="small" label="Edge band (codes)" hint="0 to 255" inputMode="numeric" value={draft.band} isDisabled={disabled} onChange={(band) => set({ band })} />
          <Input size="small" label="Flip chance (%)" hint="0 to 100" inputMode="numeric" value={draft.pct} isDisabled={disabled} onChange={(pct) => set({ pct })} />
          <Input size="small" label="Seed" hint="1 or more" inputMode="numeric" value={draft.seed} isDisabled={disabled} onChange={(seed) => set({ seed })} />
        </fieldset>
      )}
    </div>
  );
}
