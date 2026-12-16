"use client";

import { useMemo } from "react";
import { V_MAX, toDuty, type ChannelDef, type Trial } from "@/lib/contract";
import { isFail, isJudged } from "@/lib/stats";
import { HeatGrid, type Cell } from "@/components/charts/pin-charts";
import { Panel } from "./panel";

const BANDS = 12;
const band = (v: number) => Math.min(BANDS - 1, Math.floor((toDuty(v) / 256) * BANDS));
export const bandLabels = Array.from({ length: BANDS }, (_, i) => ((i / BANDS) * V_MAX).toFixed(1));

/** Every input pin at once: the share of tests that failed at each voltage band. Scales to any pin count. */
export function PinHeat({ trials, channels }: { trials: Trial[]; channels: readonly ChannelDef[] }) {
  const grid = useMemo(() => {
    const cells = channels.map(() => Array.from({ length: BANDS }, (): Cell => ({ n: 0, f: 0 })));
    for (const t of trials.filter(isJudged)) {
      channels.forEach((c, r) => {
        const cell = cells[r]![band(t.requested[c.key] ?? 0)]!;
        cell.n++;
        if (isFail(t)) cell.f++;
      });
    }
    return cells;
  }, [trials, channels]);
  const tested = trials.some(isJudged);
  return (
    <Panel title="Failure share, every pin and voltage">
      {tested ? (
        <HeatGrid rows={channels.map((c) => c.pin)} cols={bandLabels} cell={(r, c) => (grid[r]![c]!.n ? grid[r]![c]! : null)} label="Share of tests that failed, per pin and voltage band" />
      ) : (
        <p className="grid h-40 place-items-center text-center text-body-regular text-text-secondary">Fills in as tests finish.</p>
      )}
      <p className="text-caption-1-medium text-text-secondary">
        Rows are pins, columns are voltage bands. Redder cells failed more often; dashed cells were never tested. A pin that matters shows red in one band; a pin that does not shows the same shade all along its row.
      </p>
    </Panel>
  );
}
