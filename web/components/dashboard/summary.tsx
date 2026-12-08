import { RiCheckLine } from "@remixicon/react";
import type { Campaign, Phase, Trial } from "@/lib/contract";
import { Gauge, gaugeClasses } from "@mui/x-charts/Gauge";
import { SparkLineChart } from "@mui/x-charts/SparkLineChart";
import { C } from "@/components/charts/chart-theme";
import { REPLAYS, coverageCurve, isFail, isJudged, isSearch, stats } from "@/lib/stats";
import { cx } from "@/utils/cx";

export const PHASES: [Phase, string][] = [["exploration", "Explore"], ["discovery", "Search"], ["confirmation", "Replay failure"], ["boundary", "Find edges"]];
const percent = (v: number) => `${Math.round(v * 100)}%`;

export function Summary({ trials, campaign, animate }: { trials: Trial[]; campaign: Campaign | null; animate: boolean }) {
  const s = stats(trials);
  const search = trials.filter((t) => isSearch(t) && isJudged(t));
  const buckets = Array.from({ length: Math.ceil(search.length / 10) }, (_, i) => search.slice(i * 10, i * 10 + 10).filter(isFail).length);
  const coverage = coverageCurve(search);
  const running = campaign?.status === "running";
  const current = trials.at(-1)?.phase;
  const edges = s.windows.reduce((n, w) => n + Number(w.lowMeasured) + Number(w.highMeasured), 0);
  const failed = s.failures > 0;

  const headline = !trials.length ? "Ready to test"
    : !failed ? (campaign?.status === "completed" ? "No failure found" : "No failure yet")
    : edges === 6 ? "Fault window measured"
    : `Buzzer fails: first seen at test ${s.firstFailure}`;
  const detail = !trials.length ? "Start a campaign to look for LED levels that silence the buzzer."
    : !failed ? `${s.search} search tests so far. This does not prove there is no fault.`
    : edges === 6 ? "Each pin has a passing test just outside both ends of its failing range."
    : `${edges} of 6 range edges measured so far.`;

  return (
    <section aria-label="Result" className={cx("overflow-hidden rounded-3xl border bg-background-primary-default transition-colors duration-700", failed ? "border-text-error-primary" : "border-border-button-default")}>
      <div className="flex flex-wrap items-center justify-between gap-4 p-5">
        <div className="min-w-0">
          <h2 key={headline} className={cx("text-title-2-medium animate-rise transition-colors", failed && "text-text-error-primary")}>{headline}</h2>
          <p className="text-body-regular text-text-secondary">{detail}</p>
        </div>
        <ol aria-label="Campaign phases" className="flex flex-wrap gap-1">
          {PHASES.filter(([phase]) => phase !== "confirmation" || s.phases.confirmation > 0).map(([phase, label]) => {
            const active = running && current === phase;
            const over = s.phases[phase] > 0 && !active;
            return (
              <li key={phase} aria-current={active ? "step" : undefined} className={cx("flex items-center gap-2 rounded-xl px-3 py-1.5 transition-colors duration-500", active ? "bg-accent-500 text-text-white" : "bg-background-secondary-default", !active && !over && "text-text-tertiary")}>
                {over && <RiCheckLine aria-label="has run" className="size-4" />}
                <span className="text-body-medium">{label}</span>
                <span className="text-caption-1-medium tabular-nums">{s.phases[phase]}</span>
              </li>
            );
          })}
        </ol>
      </div>
      <dl className="grid grid-cols-1 gap-px border-t border-border-table bg-border-table sm:grid-cols-2 xl:grid-cols-4">
        <Stat
          label="Share of inputs that fail"
          value={s.rate === null ? "n/a" : percent(s.rate)}
          note={s.rate === null ? "Needs random exploration tests" : `95% range ${percent(s.interval[0])} to ${percent(s.interval[1])}, from ${s.randomFails} of ${s.random} random tests`}
          chart={
            <Gauge
              width={92} height={64} value={s.rate === null ? 0 : s.rate * 100} startAngle={-100} endAngle={100} innerRadius="72%" cornerRadius="50%" text=""
              skipAnimation={!animate}
              sx={{ [`& .${gaugeClasses.valueArc}`]: { fill: C.fail, transition: "all .5s" }, [`& .${gaugeClasses.referenceArc}`]: { fill: "var(--color-background-secondary-default)" } }}
            />
          }
        />
        <Stat
          label="Tests to first failure"
          value={s.firstFailure === null ? "None" : String(s.firstFailure)}
          note={s.discarded ? `${s.discarded} discarded tests not counted` : "Bars: failures in each block of 10 search tests"}
          chart={buckets.length > 1 ? <SparkLineChart plotType="bar" data={buckets} width={110} height={48} color={C.fail} showTooltip valueFormatter={(v) => `${v} failures`} skipAnimation={!animate} /> : null}
        />
        {s.replays.total ? (
          <Stat label="Failure reproduced" value={`${s.replays.failed}/${s.replays.total}`} note="Same levels, run again" chart={<Segments total={REPLAYS} on={s.replays.failed} seen={s.replays.total} />} />
        ) : (
          <Stat
            label="Range edges measured"
            value={`${edges}/6`}
            note={failed ? "Low and high edge of each pin, bracketed by a pass" : "Edge probes start after the search finds a failure"}
            chart={<Segments total={6} on={edges} seen={6} />}
          />
        )}
        <Stat
          label="Input space covered"
          value={percent(s.covered / s.cells)}
          note={`${s.covered} of ${s.cells} level combinations (4 bands per pin)`}
          chart={coverage.length > 1 ? <SparkLineChart data={coverage} width={110} height={48} area curve="monotoneX" color={C.accent} showTooltip valueFormatter={(v) => `${v} cells`} skipAnimation={!animate} /> : null}
        />
      </dl>
    </section>
  );
}

function Stat({ label, value, note, chart }: { label: string; value: string; note: string; chart?: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-x-3 gap-y-1 bg-background-primary-default p-5">
      <dt className="col-span-2 text-body-medium text-text-secondary">{label}</dt>
      <dd className="text-title-1-medium tabular-nums">{value}</dd>
      <dd aria-hidden className="row-span-2 self-center">{chart}</dd>
      <dd className="text-caption-1-medium text-text-secondary">{note}</dd>
    </div>
  );
}

function Segments({ total, on, seen }: { total: number; on: number; seen: number }) {
  return (
    <span className="flex w-24 gap-1">
      {Array.from({ length: total }, (_, i) => (
        <span key={i} className={cx("h-2 flex-1 rounded-full transition-colors duration-500", i < on ? "bg-text-error-primary" : i < seen ? "bg-foreground-icon-tertiary" : "bg-background-secondary-default")} />
      ))}
    </span>
  );
}
