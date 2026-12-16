// The custom rule editor's draft: everything is a string while the person types, and becomes a
// FaultProfile only when it parses and validates. Pure, so it is unit tested without a browser.
import { V_MAX, type FaultMode, type FaultProfile } from "../../lib/contract.ts";
import { MODE_LABELS, MAX_FAULT_PINS, codeToVolts, intervalFromVolts, validateProfile } from "../../lib/fault.ts";

export type Unit = "volts" | "codes";
export type CustomMode = Extract<FaultMode, "sparse_box" | "disjoint_dual" | "linear_droop" | "intermittent">;
export const CUSTOM_MODES: CustomMode[] = ["sparse_box", "disjoint_dual", "linear_droop", "intermittent"];

export interface DraftRow { pin: string; lo: string; hi: string }
export interface DraftTerm { pin: string; weight: string }
export interface Draft {
  mode: CustomMode;
  unit: Unit;
  label: string;
  boxes: DraftRow[][];
  threshold: string;
  terms: DraftTerm[];
  band: string;
  pct: string;
  seed: string;
}

export const defaultRow = (pin: string, unit: Unit): DraftRow => (unit === "volts" ? { pin, lo: "0.50", hi: "2.00" } : { pin, lo: "39", hi: "155" });

export const boxCount = (mode: FaultMode) => (mode === "disjoint_dual" ? 2 : mode === "sparse_box" || mode === "intermittent" ? 1 : 0);

export function newDraft(inputPins: readonly string[]): Draft {
  const [a, b, c] = inputPins;
  return {
    mode: "sparse_box",
    unit: "volts",
    label: "",
    boxes: [[defaultRow(a, "volts")]],
    threshold: "5000",
    terms: [{ pin: b ?? a, weight: "10" }, { pin: c ?? a, weight: "10" }].filter((t, i, all) => all.findIndex((x) => x.pin === t.pin) === i),
    band: "12",
    pct: "20",
    seed: "42",
  };
}

/** Changing the mode keeps what fits: the right number of boxes, filled from the first box. */
export function withMode(draft: Draft, mode: CustomMode, inputPins: readonly string[]): Draft {
  const want = boxCount(mode);
  const first = draft.boxes[0] ?? [defaultRow(inputPins[0], draft.unit)];
  const boxes = Array.from({ length: want }, (_, i) => draft.boxes[i] ?? first.map((r) => ({ ...r })));
  return { ...draft, mode, boxes };
}

const number = (text: string) => (text.trim() === "" ? NaN : Number(text));

export type Codes = { lo: number; hi: number } | { error: string };

/** The effective codes for one row as typed, in the draft's unit. */
export function rowCodes(row: DraftRow, unit: Unit): Codes {
  const lo = number(row.lo), hi = number(row.hi);
  if (Number.isNaN(lo) || Number.isNaN(hi)) return { error: "Enter both a low and a high value." };
  if (unit === "codes") {
    if (!Number.isInteger(lo) || !Number.isInteger(hi)) return { error: "Codes are whole numbers." };
    if (lo < 0 || hi > 255) return { error: "Codes run from 0 to 255." };
    return lo <= hi ? { lo, hi } : { error: "Low must not be above high." };
  }
  if (lo < 0 || hi > V_MAX) return { error: `Volts run from 0 to ${V_MAX}.` };
  if (lo > hi) return { error: "Low must not be above high." };
  return intervalFromVolts(lo, hi) ?? { error: "No drive code falls inside this voltage range. Widen it." };
}

export const formatVolts = (codes: number) => codeToVolts(codes).toFixed(2);

/** Re-expresses the typed values in another unit (volts round to the nearest code, codes to 2 decimals). */
export function withUnit(draft: Draft, unit: Unit): Draft {
  if (unit === draft.unit) return draft;
  const convert = (text: string) => {
    const n = number(text);
    if (Number.isNaN(n)) return text;
    return unit === "codes" ? String(Math.round((n * 255) / V_MAX)) : codeToVolts(n).toFixed(2);
  };
  return { ...draft, unit, boxes: draft.boxes.map((box) => box.map((r) => ({ ...r, lo: convert(r.lo), hi: convert(r.hi) }))) };
}

export type Built = { profile: FaultProfile; error: null } | { profile: null; error: string };

export function buildProfile(draft: Draft, inputPins: readonly string[]): Built {
  const fail = (error: string): Built => ({ profile: null, error });
  const label = draft.label.trim() || `Custom ${MODE_LABELS[draft.mode].toLowerCase()}`;
  const profile: FaultProfile = { mode: draft.mode, label, boxes: [], linear: null, noise: null };

  if (draft.mode === "linear_droop") {
    const threshold = number(draft.threshold);
    if (Number.isNaN(threshold)) return fail("Enter a threshold.");
    const terms = draft.terms.map((t) => ({ pin: t.pin, weight: number(t.weight) }));
    if (terms.some((t) => Number.isNaN(t.weight))) return fail("Enter a weight for every pin.");
    profile.linear = { threshold, terms };
  } else {
    for (const [i, box] of draft.boxes.slice(0, boxCount(draft.mode)).entries()) {
      const terms = [];
      for (const row of box) {
        const codes = rowCodes(row, draft.unit);
        if ("error" in codes) return fail(`${draft.mode === "disjoint_dual" ? `Box ${i + 1}, ` : ""}${row.pin}: ${codes.error}`);
        terms.push({ pin: row.pin, lo: codes.lo, hi: codes.hi });
      }
      profile.boxes.push(terms);
    }
  }
  if (draft.mode === "intermittent") {
    const [edge_band, flip_pct, seed] = [number(draft.band), number(draft.pct), number(draft.seed)];
    if ([edge_band, flip_pct, seed].some(Number.isNaN)) return fail("Enter the edge band, flip percent and seed.");
    profile.noise = { edge_band, flip_pct, seed };
  }
  const problem = validateProfile(profile, inputPins);
  return problem ? fail(problem) : { profile, error: null };
}

/** The first input pin not yet used in this list, for the Add pin button. */
export function nextFreePin(used: readonly string[], inputPins: readonly string[]): string | null {
  return used.length >= MAX_FAULT_PINS ? null : (inputPins.find((p) => !used.includes(p)) ?? null);
}
