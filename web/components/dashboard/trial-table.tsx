"use client";

import { Table, TableBody, TableCell, TableColumn, TableHeader, TableRow } from "@/components/base/table/table";
import type { ChannelDef, NanoPin, Trial } from "@/lib/contract";
import { OutcomeChip } from "./outcome-chip";
import { Panel } from "./panel";
import { PHASES } from "./summary";

const SHOWN = 12;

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
        <p className="text-body-regular text-text-secondary">No tests yet. Start a campaign to fill this table.</p>
      ) : (
        <div className="overflow-x-auto">
          <Table size="sm" aria-label="Tests, newest first" onRowAction={(key) => onSelect(Number(key))}>
            <TableHeader>
              <TableColumn isRowHeader>Test</TableColumn>
              <TableColumn>Phase</TableColumn>
              <TableColumn>Out ({outputPin})</TableColumn>
              <TableColumn>Outcome</TableColumn>
              {channels.map((c) => <TableColumn key={c.key}>{c.pin} (V req.)</TableColumn>)}
            </TableHeader>
            <TableBody>
              {rows.map((t) => (
                <TableRow key={`${t.id}-${t.outcome}`} id={t.id} className="cursor-pointer">
                  <TableCell className="tabular-nums">{t.id}</TableCell>
                  <TableCell>{PHASES.find(([id]) => id === t.phase)?.[1]}</TableCell>
                  <TableCell>{t.output_working === null ? "n/a" : t.output_working ? "Lit" : "Dark"}</TableCell>
                  <TableCell><OutcomeChip outcome={t.outcome} /></TableCell>
                  {channels.map((c) => (
                    <TableCell key={c.key} className="tabular-nums">
                      {(t.requested[c.key] ?? 0).toFixed(2)}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Panel>
  );
}
