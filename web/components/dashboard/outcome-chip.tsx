import { Chip, type ChipColor } from "@/components/base/badges/chip";
import type { Outcome } from "@/lib/contract";

const OUTCOMES: Record<Outcome, [ChipColor, string]> = {
  PASS: ["lime", "Pass"],
  DUT_FAILURE: ["rose", "Failure"],
  INVALID_EXPERIMENT: ["neutral", "Invalid"],
  INCONCLUSIVE: ["yellow", "Inconclusive"],
  SAFETY_ABORT: ["orange", "Safety abort"],
};

export function OutcomeChip({ outcome }: { outcome: Outcome | null }) {
  const [color, label] = outcome ? OUTCOMES[outcome] : (["blue", "Running"] as const);
  return <Chip color={color} variant="caption">{label}</Chip>;
}
