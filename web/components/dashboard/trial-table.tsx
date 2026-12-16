"use client";

import { memo } from "react";
import type { ChannelDef, NanoPin, Trial } from "@/lib/contract";
import { OutcomeChip } from "./outcome-chip";
import { Panel } from "./panel";
import { PHASES } from "./summary";

const SHOWN = 60;

// A plain table with memoised rows: only the newest row is new on each test, so a campaign never re-renders the whole log.
const Row = memo(function Row({ t, channels, onSelect }: { t: Trial; channels: readonly ChannelDef[]; onSelect: (id: number) => void }) {
  return (
    <tr
      tabIndex={0}
      onClick={() => onSelect(t.id)}
      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelect(t.id); } }}
      className="cursor-pointer border-b border-border-table outline-offset-[-2px] hover:bg-background-secondary-default focus-visible:outline-2 focus-visible:outline-accent-500"
    >
      <td className="px-3 py-1.5 tabular-nums">{t.id}</td>
      <td className="whitespace-nowrap px-3 py-1.5">{PHASES.find(([id]) => id === t.phase)?.[1]}</td>
      <td className="px-3 py-1.5">{t.output_working === null ? "n/a" : t.output_working ? "Lit" : "Dark"}</td>
      <td className="px-3 py-1.5"><OutcomeChip outcome={t.outcome} /></td>
      {channels.map((c) => <td key={c.key} className="px-3 py-1.5 tabular-nums">{(t.requested[c.key] ?? 0).toFixed(2)}</td>)}
    </tr>
  );
});

export function TrialTable({
  trials,
  channels,
  outputPin,
  onSelect,
}: {
  trials: Trial[];
  channels: readonly ChannelDef[];
  outputPin: NanoPin;
  onSelect: (id: number) => void;
}) {
  const rows = trials.slice(-SHOWN).reverse();
  return (
    <Panel
      title="Test log"
      description={`Pin columns show the requested drive level in volts (code x 3.3 / 255), not a measurement. Output ${outputPin} is the testing pin of the analysed campaign.`}
      action={<span className="text-caption-1-medium text-text-secondary">{trials.length > SHOWN ? `Latest ${SHOWN} of ${trials.length}. ` : ""}Select a row to replay it.</span>}
    >
      {rows.length === 0 ? (
        <p className="grid h-[24rem] place-items-center text-body-regular text-text-secondary">No tests yet. Start a campaign to fill this table.</p>
      ) : (
        <div className="h-[24rem] overflow-auto">
          <table className="w-full min-w-max border-collapse text-left text-caption-1-medium" aria-label="Tests, newest first">
            <thead className="sticky top-0 z-[1] bg-background-primary-default text-text-secondary">
              <tr className="border-b border-border-table">
                <th scope="col" className="px-3 py-2 font-medium">Test</th>
                <th scope="col" className="px-3 py-2 font-medium">Phase</th>
                <th scope="col" className="px-3 py-2 font-medium">Out ({outputPin})</th>
                <th scope="col" className="px-3 py-2 font-medium">Outcome</th>
                {channels.map((c) => <th key={c.key} scope="col" className="whitespace-nowrap px-3 py-2 font-medium">{c.pin} (V)</th>)}
              </tr>
            </thead>
            <tbody>{rows.map((t) => <Row key={`${t.id}-${t.outcome}`} t={t} channels={channels} onSelect={onSelect} />)}</tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}
