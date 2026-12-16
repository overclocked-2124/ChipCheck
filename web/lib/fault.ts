// Fault profile maths. Mirrors raspberry_code/fault_profile.py (FaultEvaluator, box_margin,
// xorshift32, digest, validate); tests/fixtures/fault_golden.json is the shared truth.
import { ALL_PINS, V_MAX, type FaultMode, type FaultProfile, type FaultState, type NanoPin } from "./contract.ts";

export const DEFAULT_LOW = 23;
export const DEFAULT_HIGH = 232;
export const MAX_FAULT_PINS = 17;

export const DEFAULT_PROFILE: FaultProfile = { mode: "default", label: "General default", boxes: [], linear: null, noise: null };

export const MODE_LABELS: Record<FaultMode, string> = {
  default: "General default",
  sparse_box: "Sparse box",
  linear_droop: "Linear droop",
  disjoint_dual: "Disjoint dual box",
  intermittent: "Intermittent edge",
  no_fault: "No fault",
};

// ---- evaluation ----
export interface NoiseState { x: number }

export const newNoiseState = (profile: FaultProfile): NoiseState => ({ x: profile.noise?.seed ?? 0 });

export function xorshift32(x: number): number {
  x = (x ^ (x << 13)) >>> 0;
  x = (x ^ (x >>> 17)) >>> 0;
  return (x ^ (x << 5)) >>> 0;
}

function boxMargin(box: FaultProfile["boxes"][number], byPin: Map<string, number>): number {
  let margin = Infinity;
  for (const t of box) {
    const code = byPin.get(t.pin) as number;
    margin = Math.min(margin, code - t.lo, t.hi - code);
  }
  return margin;
}

/** True when the device under test fails. Intermittent mode advances `noise` (stateful, like the Nano). */
export function evaluateFault(profile: FaultProfile, codes: readonly number[], inputPins: readonly string[], noise: NoiseState): boolean {
  switch (profile.mode) {
    case "default":
      return codes.every((c) => c >= DEFAULT_LOW && c <= DEFAULT_HIGH);
    case "no_fault":
      return false;
    default:
  }
  const byPin = new Map(inputPins.map((pin, i) => [pin, codes[i]]));
  if (profile.mode === "linear_droop") {
    const { threshold, terms } = profile.linear!;
    return terms.reduce((sum, t) => sum + t.weight * (byPin.get(t.pin) as number), 0) >= threshold;
  }
  if (profile.mode === "disjoint_dual") return profile.boxes.some((box) => boxMargin(box, byPin) >= 0);
  const margin = boxMargin(profile.boxes[0], byPin);
  let failed = margin >= 0;
  if (profile.mode === "intermittent" && Math.abs(margin) <= profile.noise!.edge_band) {
    noise.x = xorshift32(noise.x);
    if (noise.x % 100 < profile.noise!.flip_pct) failed = !failed;
  }
  return failed;
}

// ---- digest (FNV-1a 32) ----
const FIRMWARE_MODE: Record<FaultMode, { code: number }> = {
  default: { code: 0 }, no_fault: { code: 1 }, sparse_box: { code: 2 }, intermittent: { code: 2 }, disjoint_dual: { code: 3 }, linear_droop: { code: 4 },
};

export function pinToGpio(pin: string): number {
  const n = pin.startsWith("A") ? 14 + Number(pin.slice(1)) : Number(pin.slice(1));
  return n;
}

const le32 = (v: number) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
const boxBytes = (box: FaultProfile["boxes"][number]) => [box.length, ...box.flatMap((t) => [pinToGpio(t.pin), t.lo, t.hi])];

export function digestOf(profile: FaultProfile): string {
  const bytes = [FIRMWARE_MODE[profile.mode].code];
  if (profile.mode === "sparse_box" || profile.mode === "intermittent") bytes.push(...boxBytes(profile.boxes[0]));
  else if (profile.mode === "disjoint_dual") bytes.push(2, ...profile.boxes.flatMap(boxBytes));
  else if (profile.mode === "linear_droop") {
    const { threshold, terms } = profile.linear!;
    bytes.push(...le32(threshold >>> 0), terms.length, ...terms.flatMap((t) => [pinToGpio(t.pin), t.weight & 255]));
  }
  if (profile.noise) bytes.push(0x4e, profile.noise.edge_band, profile.noise.flip_pct, ...le32(profile.noise.seed >>> 0));
  let h = 0x811c9dc5;
  for (const b of bytes) h = Math.imul(h ^ b, 0x01000193) >>> 0;
  return h.toString(16).toUpperCase().padStart(8, "0");
}

// ---- validation (client side; the backend repeats it) ----
export function referencedPins(profile: FaultProfile): string[] {
  const pins = [...profile.boxes.flat().map((t) => t.pin), ...(profile.linear?.terms.map((t) => t.pin) ?? [])];
  return [...new Set(pins)];
}

/** First problem with a profile for these input pins, or null when it is valid. */
export function validateProfile(profile: FaultProfile, inputPins: readonly string[]): string | null {
  const inputs = new Set(inputPins);
  const outputs = ALL_PINS.filter((p) => !inputs.has(p));
  const isInt = Number.isInteger;
  const pinProblem = (pins: string[]) => {
    for (const pin of pins) {
      if (inputs.has(pin)) continue;
      return (outputs as readonly string[]).includes(pin) ? `${pin} is the output pin, so it cannot be part of the rule.` : `${pin} is not an active input pin.`;
    }
    const dup = pins.find((p, i) => pins.indexOf(p) !== i);
    return dup ? `${dup} appears twice in one rule.` : null;
  };
  const m = profile.mode;
  const wantBoxes = m === "sparse_box" || m === "intermittent" ? 1 : m === "disjoint_dual" ? 2 : 0;
  if (!(m in MODE_LABELS)) return `Unknown mode ${String(m)}.`;
  if (profile.boxes.length !== wantBoxes) return `${MODE_LABELS[m]} needs ${wantBoxes} box${wantBoxes === 1 ? "" : "es"}, not ${profile.boxes.length}.`;
  if ((profile.linear !== null) !== (m === "linear_droop")) return m === "linear_droop" ? "Linear droop needs a linear rule." : `${MODE_LABELS[m]} must not have a linear rule.`;
  if ((profile.noise !== null) !== (m === "intermittent")) return m === "intermittent" ? "Intermittent edge needs noise settings." : `${MODE_LABELS[m]} must not have noise.`;
  if (profile.label.length > 80) return "The label can be at most 80 characters.";
  for (const box of profile.boxes) {
    if (box.length < 1 || box.length > MAX_FAULT_PINS) return `A box needs 1 to ${MAX_FAULT_PINS} pins.`;
    const p = pinProblem(box.map((t) => t.pin));
    if (p) return p;
    for (const t of box) {
      if (![t.lo, t.hi].every(isInt) || !(t.lo >= 0 && t.lo <= t.hi && t.hi <= 255)) return `${t.pin}: codes must be whole numbers with 0 <= low <= high <= 255.`;
    }
  }
  if (profile.linear) {
    const { threshold, terms } = profile.linear;
    if (terms.length < 1 || terms.length > MAX_FAULT_PINS) return `A linear rule needs 1 to ${MAX_FAULT_PINS} terms.`;
    const p = pinProblem(terms.map((t) => t.pin));
    if (p) return p;
    if (!isInt(threshold) || threshold < -(2 ** 31) || threshold > 2 ** 31 - 1) return "The threshold must be a whole number that fits in 32 bits.";
    for (const t of terms) if (!isInt(t.weight) || t.weight === 0 || t.weight < -100 || t.weight > 100) return `${t.pin}: weight must be a whole number from -100 to 100, not 0.`;
  }
  if (profile.noise) {
    const { edge_band: band, flip_pct: pct, seed } = profile.noise;
    if (![band, pct, seed].every(isInt) || band < 0 || band > 255 || pct < 0 || pct > 100 || seed < 1 || seed > 0xffffffff) {
      return "Noise needs edge band 0 to 255, flip percent 0 to 100 and a seed from 1 to 4294967295.";
    }
  }
  return null;
}

// ---- voltage <-> code ----
const EPS = 1e-9;
export const codeToVolts = (code: number) => (code * V_MAX) / 255;
/** Smallest code whose level is at least `v`. */
export const voltsToLowCode = (v: number) => Math.min(255, Math.max(0, Math.ceil((v * 255) / V_MAX - EPS)));
/** Largest code whose level is at most `v`. */
export const voltsToHighCode = (v: number) => Math.min(255, Math.max(0, Math.floor((v * 255) / V_MAX + EPS)));

/** Codes covered by a typed volt interval: ceil the low end, floor the high end. Null when no code fits. */
export function intervalFromVolts(low: number, high: number): { lo: number; hi: number } | null {
  if (!Number.isFinite(low) || !Number.isFinite(high) || low < 0 || high > V_MAX + EPS) return null;
  const lo = voltsToLowCode(low), hi = voltsToHighCode(high);
  return lo <= hi ? { lo, hi } : null;
}

// ---- presets (benchmark parity with Sutej's S0..S5) ----
export interface Preset { id: string; name: string; blurb: string; profile: FaultProfile }

const box = (...t: [string, number, number][]) => t.map(([pin, lo, hi]) => ({ pin, lo, hi }));
const S1_BOX = () => box(["D3", 60, 140], ["D7", 130, 210], ["A4", 40, 120]);

export const PRESETS: Preset[] = [
  { id: "S0", name: "General default", blurb: "Every input between codes 23 and 232 fails.", profile: DEFAULT_PROFILE },
  { id: "S1", name: "Sparse 3-pin", blurb: "Only D3, D7 and A4 matter.", profile: { mode: "sparse_box", label: "Sparse 3-pin", boxes: [S1_BOX()], linear: null, noise: null } },
  {
    id: "S2", name: "Coupled power droop", blurb: "A weighted sum over D2, D5, D8 and A2.",
    profile: { mode: "linear_droop", label: "Coupled power droop", boxes: [], noise: null, linear: { threshold: 19705, terms: [["D2", 35], ["D5", 30], ["D8", 25], ["A2", 25]].map(([pin, weight]) => ({ pin: pin as string, weight: weight as number })) } },
  },
  {
    id: "S3", name: "Disjoint dual-mode", blurb: "Two separate failing windows on D3 and D4.",
    profile: { mode: "disjoint_dual", label: "Disjoint dual-mode", boxes: [box(["D3", 30, 95], ["D4", 170, 240]), box(["D3", 175, 240], ["D4", 25, 95])], linear: null, noise: null },
  },
  { id: "S4", name: "Intermittent edge", blurb: "The S1 box, with random flips near its edge.", profile: { mode: "intermittent", label: "Intermittent edge", boxes: [S1_BOX()], linear: null, noise: { edge_band: 12, flip_pct: 20, seed: 42 } } },
  { id: "S5", name: "No fault", blurb: "Never fails. Checks for false alarms.", profile: { mode: "no_fault", label: "No fault", boxes: [], linear: null, noise: null } },
];

/** Why a preset cannot be applied with this output pin, or null when it can. */
export function presetBlocker(preset: Preset, outputPin: NanoPin): string | null {
  return referencedPins(preset.profile).includes(outputPin) ? `Uses ${outputPin}, which is the current output pin.` : null;
}

// ---- errors shared by the sources ----
/** The backend (or simulator) refused an output-pin change because the active profile uses that pin. */
export class OutputPinConflict extends Error {
  pin: NanoPin;
  constructor(pin: NanoPin, message: string) {
    super(message);
    this.name = "OutputPinConflict";
    this.pin = pin;
  }
}

export const OUTPUT_PIN_CONFLICT_RE = /used by the active fault profile/i;
export const outputPinConflictMessage = (pin: string) => `Pin ${pin} is used by the active fault profile; reset or edit it first`;

export function faultStateFor(profile: FaultProfile, revision: number, locked: boolean, blind: boolean): FaultState {
  return {
    source: blind ? "hidden" : profile.mode === "default" ? "default" : "override",
    profile: blind ? null : profile,
    revision,
    digest: digestOf(profile),
    sync: "not_applicable",
    sync_error: null,
    locked,
    blind,
    ...(blind ? { blind_enforcement: "presentation_only" } : {}),
  };
}
