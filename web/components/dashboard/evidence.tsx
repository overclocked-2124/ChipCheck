"use client";

import { memo } from "react";
import { Bands, Barcode } from "@/components/evidence/planners";
import { Panel } from "./panel";

/** Recorded benchmark, not the current run: 30 seeds each of the adaptive (TPE) and random planners against the same fault rule. */
export const Evidence = memo(function Evidence() {
  return (
    <div className="grid items-start gap-4 xl:grid-cols-2">
      <Panel title="Does the adaptive planner beat random?" description="Failures found by search test, median of 30 seeds each, with the spread as a band.">
        <Bands />
        <p className="text-caption-1-medium text-text-secondary">Recorded benchmark against the simulated Nano, not the current run.</p>
      </Panel>
      <Panel title="When each run hit a failure" description="One row per seed, one mark per failure. Dense marks early mean an early find.">
        <Barcode />
      </Panel>
    </div>
  );
});
