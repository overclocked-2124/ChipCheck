"use client";

import { Table, TableBody, TableCell, TableColumn, TableHeader, TableRow } from "@/components/base/table/table";
import { CHANNELS, type Trial } from "@/lib/contract";
import { OutcomeChip } from "./outcome-chip";
import { Panel } from "./panel";
import { PHASES } from "./summary";

const SHOWN = 12;

export function TrialTable({ trials, onSelect }: { trials: Trial[]; onSelect: (id: number) => void }) {
  const rows = trials.slice(-SHOWN).reverse();
  return (
    <Panel
      title="Tests"
      action={<span className="text-caption-1-medium text-text-secondary">{trials.length > SHOWN ? `Latest ${SHOWN} of ${trials.length}. ` : ""}Select a row to replay it.</span>}
    >
      {rows.length === 0 ? (
        <p className="text-body-regular text-text-secondary">No tests yet. Start a campaign to fill this table.</p>
      ) : (
        <Table size="sm" aria-label="Tests, newest first" onRowAction={(key) => onSelect(Number(key))}>
          <TableHeader>
            <TableColumn isRowHeader>Test</TableColumn>
            {CHANNELS.map((c) => <TableColumn key={c.key}>{c.label} (V)</TableColumn>)}
            <TableColumn>Phase</TableColumn>
            <TableColumn>Output LED</TableColumn>
            <TableColumn>Outcome</TableColumn>
          </TableHeader>
          <TableBody>
            {rows.map((t) => (
              <TableRow key={`${t.id}-${t.outcome}`} id={t.id} className="cursor-pointer">
                <TableCell className="tabular-nums">{t.id}</TableCell>
                {CHANNELS.map((c) => <TableCell key={c.key} className="tabular-nums">{t.requested[c.key].toFixed(2)}</TableCell>)}
                <TableCell>{PHASES.find(([id]) => id === t.phase)?.[1]}</TableCell>
                <TableCell>{t.output_working === null ? "n/a" : t.output_working ? "Lit" : "Dark"}</TableCell>
                <TableCell><OutcomeChip outcome={t.outcome} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </Panel>
  );
}
