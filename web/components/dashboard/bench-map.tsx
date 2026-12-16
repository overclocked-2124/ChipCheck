import type { BenchSource, Capabilities, NanoPin, PinDrive } from "@/lib/contract";
import { cx } from "@/utils/cx";
import { Panel } from "./panel";

export const SOURCE_LABEL: Record<BenchSource, string> = {
  browser: "Browser simulation",
  backend_simulator: "Backend simulator",
  nano: "Nano seeded firmware",
};

const DRIVE: Record<PinDrive, { letter: string; words: string }> = {
  P: { letter: "P", words: "PWM" },
  D: { letter: "D", words: "Digital: code 128 or more drives HIGH" },
  X: { letter: "X", words: "Cannot drive" },
};

interface Props {
  source: BenchSource | null;
  lost: boolean;
  capabilities: Capabilities | null;
  inputPins: readonly NanoPin[];
  outputPin: NanoPin;
}

/** The pins the bench uses right now: which one is tested, which are driven, and how each can be driven. */
export function BenchMap({ source, lost, capabilities, inputPins, outputPin }: Props) {
  const stuck = capabilities ? inputPins.filter((p) => capabilities.pins[p] === "X") : [];
  return (
    <Panel title="Bench pins" description={`Source: ${source ? SOURCE_LABEL[source] : "not known yet"}${lost ? " (last known)" : ""}`}>
      <p className="text-body-regular">
        Testing pin <span className="font-mono text-body-semibold">{outputPin}</span>, {inputPins.length} input pins driven with requested levels.
      </p>
      <ul aria-label="Input pins and how each can be driven" className="grid grid-cols-3 gap-2">
        {inputPins.map((pin) => {
          const drive = capabilities?.pins[pin];
          return (
            <li key={pin} className={cx("flex items-center justify-between gap-1 rounded-xl border px-2 py-1", drive === "X" ? "border-text-error-primary" : "border-border-table")}>
              <span className="font-mono text-caption-1-medium">{pin}</span>
              {drive && (
                <span title={DRIVE[drive].words} aria-label={`${pin}: ${DRIVE[drive].words}`} className="font-mono text-caption-1-semibold">
                  {DRIVE[drive].letter}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {capabilities ? (
        <p className="text-caption-1-medium text-text-secondary">
          Board {capabilities.board}. P = PWM, D = digital only (a code of 128 or more drives HIGH), X = cannot drive.
          {stuck.length > 0 && ` ${stuck.join(", ")} cannot be driven, so levels requested on them are not applied.`}
        </p>
      ) : (
        <p className="text-caption-1-medium text-text-secondary">
          {source === "browser"
            ? "The browser simulation accepts any level on every pin. Drive limits come from a backend."
            : "The backend has not reported which pins can be driven."}
        </p>
      )}
      <p className="text-caption-1-medium text-text-secondary">Voltages everywhere on this page are requested drive levels (code x 3.3 / 255), not measurements.</p>
    </Panel>
  );
}
