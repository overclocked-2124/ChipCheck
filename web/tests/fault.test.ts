import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ALL_PINS, channelsForPins, initialState, reduce, type FaultProfile, type ServerEvent, type State } from "../lib/contract.ts";
import {
  DEFAULT_PROFILE,
  OutputPinConflict,
  PRESETS,
  codeToVolts,
  digestOf,
  evaluateFault,
  intervalFromVolts,
  newNoiseState,
  presetBlocker,
  validateProfile,
  voltsToHighCode,
  voltsToLowCode,
  xorshift32,
} from "../lib/fault.ts";
import { createSimSource } from "../lib/sim.ts";
import { readableDetail, toFaultState } from "../lib/source.ts";
import { boxCount, buildProfile, newDraft, rowCodes, withMode, withUnit } from "../components/dashboard/fault-draft.ts";

interface Golden {
  input_pins: string[];
  output_pin: string;
  xorshift32_from_42: number[];
  fnv1a32: { hex: string; digest: string }[];
  profiles: Record<string, { profile: FaultProfile; digest: string; cases: { codes: number[]; fails: boolean }[] }>;
}
const golden: Golden = JSON.parse(readFileSync(new URL("../../tests/fixtures/fault_golden.json", import.meta.url), "utf8"));
const inputs = golden.input_pins;

test("xorshift32 matches the reference sequence from seed 42", () => {
  let x = 42;
  for (const want of golden.xorshift32_from_42) {
    x = xorshift32(x);
    assert.equal(x, want);
  }
});

test("every golden profile is valid, has the reference digest and reproduces every case in order", () => {
  for (const [name, entry] of Object.entries(golden.profiles)) {
    assert.equal(validateProfile(entry.profile, inputs), null, `${name} validates`);
    assert.equal(digestOf(entry.profile), entry.digest, `${name} digest`);
    const noise = newNoiseState(entry.profile); // intermittent noise is stateful, so cases run in order
    entry.cases.forEach((c, i) => {
      assert.equal(evaluateFault(entry.profile, c.codes, inputs, noise), c.fails, `${name} case ${i}`);
    });
  }
});

test("presets are the golden S0..S5 profiles", () => {
  for (const preset of PRESETS) {
    const entry = golden.profiles[preset.id];
    assert.deepEqual(preset.profile, entry.profile, preset.id);
  }
});

test("a preset that uses the output pin is blocked with a reason", () => {
  const s1 = PRESETS.find((p) => p.id === "S1")!;
  assert.equal(presetBlocker(s1, "D10"), null);
  assert.match(presetBlocker(s1, "D7")!, /D7/);
  assert.equal(presetBlocker(PRESETS[0], "D3"), null);
});

test("voltage to code uses ceil for the low end, floor for the high end and rejects empty intervals", () => {
  for (let c = 0; c <= 255; c++) {
    assert.equal(voltsToLowCode(codeToVolts(c)), c);
    assert.equal(voltsToHighCode(codeToVolts(c)), c);
  }
  assert.deepEqual(intervalFromVolts(1.0, 2.0), { lo: 78, hi: 154 });
  assert.deepEqual(intervalFromVolts(0, 3.3), { lo: 0, hi: 255 });
  assert.equal(intervalFromVolts(1.0, 1.005), null); // 77.27 up -> 78, 77.58 down -> 77
  assert.equal(intervalFromVolts(2, 1), null);
  assert.equal(intervalFromVolts(0, 3.4), null);
});

test("validation rejects the output pin, duplicates, bad ranges and misplaced fields", () => {
  const s1 = PRESETS[1].profile;
  assert.equal(validateProfile(s1, inputs), null);
  assert.match(validateProfile(s1, inputs.filter((p) => p !== "D7"))!, /D7/); // D7 became the output pin
  assert.match(validateProfile({ ...s1, boxes: [[{ pin: "D10", lo: 0, hi: 9 }]] }, inputs)!, /output pin/);
  assert.match(validateProfile({ ...s1, boxes: [[{ pin: "D3", lo: 0, hi: 9 }, { pin: "D3", lo: 0, hi: 9 }]] }, inputs)!, /twice/);
  assert.ok(validateProfile({ ...s1, boxes: [[{ pin: "D3", lo: 9, hi: 8 }]] }, inputs));
  assert.ok(validateProfile({ ...s1, boxes: [[{ pin: "D3", lo: 0, hi: 256 }]] }, inputs));
  assert.ok(validateProfile({ ...s1, boxes: [] }, inputs));
  assert.ok(validateProfile({ ...s1, noise: { edge_band: 1, flip_pct: 1, seed: 1 } }, inputs)); // box mode must not carry noise
  assert.ok(validateProfile({ ...DEFAULT_PROFILE, linear: { threshold: 1, terms: [] } }, inputs));
  const s2 = PRESETS[2].profile;
  assert.ok(validateProfile({ ...s2, linear: { threshold: 1, terms: [{ pin: "D2", weight: 0 }] } }, inputs));
  assert.ok(validateProfile({ ...s2, linear: { threshold: 1, terms: [{ pin: "D2", weight: 101 }] } }, inputs));
  assert.ok(validateProfile({ ...s2, linear: { threshold: 2 ** 31, terms: [{ pin: "D2", weight: 1 }] } }, inputs));
  const s4 = PRESETS[4].profile;
  assert.ok(validateProfile({ ...s4, noise: { edge_band: 12, flip_pct: 101, seed: 1 } }, inputs));
  assert.ok(validateProfile({ ...s4, noise: { edge_band: 12, flip_pct: 20, seed: 0 } }, inputs));
  assert.ok(validateProfile({ ...s4, noise: { edge_band: 256, flip_pct: 20, seed: 1 } }, inputs));
  assert.ok(validateProfile({ ...s4, noise: null }, inputs));
});

test("the editor draft turns typed volts into codes and reports every problem", () => {
  const draft = newDraft(inputs);
  const built = buildProfile({ ...draft, boxes: [[{ pin: "D3", lo: "1.00", hi: "2.00" }]] }, inputs);
  assert.deepEqual(built.profile?.boxes, [[{ pin: "D3", lo: 78, hi: 154 }]]);
  assert.match(buildProfile({ ...draft, boxes: [[{ pin: "D3", lo: "1.00", hi: "1.005" }]] }, inputs).error!, /No drive code/);
  assert.match(buildProfile({ ...draft, boxes: [[{ pin: "D10", lo: "1", hi: "2" }]] }, inputs).error!, /output pin/);
  assert.ok("error" in rowCodes({ pin: "D3", lo: "", hi: "1" }, "volts"));
  assert.deepEqual(rowCodes({ pin: "D3", lo: "10", hi: "20" }, "codes"), { lo: 10, hi: 20 });
  const codes = withUnit({ ...draft, boxes: [[{ pin: "D3", lo: "1.00", hi: "2.00" }]] }, "codes");
  assert.deepEqual(codes.boxes[0][0], { pin: "D3", lo: "77", hi: "155" });
  assert.equal(boxCount(withMode(draft, "disjoint_dual", inputs).mode), 2);
  assert.equal(withMode(draft, "disjoint_dual", inputs).boxes.length, 2);
  const linear = buildProfile({ ...draft, mode: "linear_droop", threshold: "100", terms: [{ pin: "D2", weight: "5" }] }, inputs);
  assert.deepEqual(linear.profile?.linear, { threshold: 100, terms: [{ pin: "D2", weight: 5 }] });
  const noisy = buildProfile({ ...draft, mode: "intermittent", band: "10", pct: "5", seed: "7" }, inputs);
  assert.deepEqual(noisy.profile?.noise, { edge_band: 10, flip_pct: 5, seed: 7 });
});

test("backend error details become readable messages", () => {
  assert.equal(readableDetail("fault profile not synchronized", 409), "fault profile not synchronized");
  assert.equal(readableDetail({ code: "BAD_FLT", message: "Pin D3 is not an input", retryable: false }, 422), "Pin D3 is not an input");
  assert.match(readableDetail({ code: "PI_TIMEOUT", message: "The Pi did not answer.", retryable: true }, 422), /Pi did not answer.*again/);
  assert.equal(readableDetail([{ loc: ["body", "profile", "mode"], msg: "bad mode" }], 422), "profile.mode: bad mode");
  assert.equal(readableDetail(undefined, 500, "/x"), "Backend answered 500 for /x");
});

test("a blind backend reply carries no rule", () => {
  const f = toFaultState({ source: "hidden", revision: 3, digest: "ABCD0123", sync: "pending", blind: true, blind_enforcement: "presentation_only", profile: PRESETS[1].profile });
  assert.equal(f.profile, null);
  assert.equal(f.sync, "pending");
  assert.equal(f.blind_enforcement, "presentation_only");
});

// ---- browser simulator ----
function connect(stepMs = 0) {
  let state: State = initialState;
  const source = createSimSource(stepMs);
  source.subscribe((e: ServerEvent) => (state = reduce(state, e)));
  return { source, get: () => state };
}

async function finished(source: ReturnType<typeof connect>["source"], get: () => State, seed: number, budget = 60) {
  await source.start({ planner: "random", budget, seed, mode: "simulator", outputPin: "D10" });
  for (let i = 0; i < 2000 && get().campaign?.status !== "completed"; i++) await new Promise((r) => setTimeout(r, 1));
  return get();
}

test("the simulator reports a default, unsynchronised fault state", async () => {
  const { source, get } = connect();
  const f = await source.faultProfile();
  assert.equal(f.source, "default");
  assert.equal(f.sync, "not_applicable");
  assert.equal(f.digest, "050C5D1F");
  assert.equal(get().fault?.revision, 0);
});

test("the simulator applies a profile, bumps the revision and uses it for verdicts", async () => {
  const { source, get } = connect();
  const applied = await source.setFaultProfile(PRESETS[1].profile, false); // S1: D3, D7, A4 box
  assert.equal(applied.revision, 1);
  assert.equal(applied.source, "override");
  assert.equal(get().fault?.digest, digestOf(PRESETS[1].profile));
  const state = await finished(source, get, 6);
  const pins = state.campaign!.inputPins;
  const fails = state.trials.filter((t) => t.outcome === "DUT_FAILURE");
  assert.ok(fails.length > 0);
  for (const t of state.trials.filter((x) => x.outcome !== null)) {
    const code = (p: string) => Math.round((t.requested[p] * 255) / 3.3);
    assert.ok(pins.includes("D3"));
    const inBox = [["D3", 60, 140], ["D7", 130, 210], ["A4", 40, 120]].every(([p, lo, hi]) => code(p as string) >= (lo as number) && code(p as string) <= (hi as number));
    assert.equal(t.outcome === "DUT_FAILURE", inBox, `test ${t.id}`);
  }
});

test("no fault never fails and the run uses its whole budget", async () => {
  const { source, get } = connect();
  await source.setFaultProfile(PRESETS[5].profile, false);
  const state = await finished(source, get, 3, 12);
  assert.equal(state.trials.length, 12);
  assert.ok(state.trials.every((t) => t.outcome === "PASS"));
});

test("the simulator rejects profile changes while a run is active and invalid profiles", async () => {
  const { source } = connect(1000);
  await assert.rejects(source.setFaultProfile({ ...PRESETS[1].profile, boxes: [[{ pin: "D10", lo: 0, hi: 9 }]] }, false), /output pin/);
  await source.start({ planner: "tpe", budget: 5, seed: 1, mode: "simulator", outputPin: "D10" });
  assert.equal((await source.faultProfile()).locked, true);
  await assert.rejects(source.setFaultProfile(PRESETS[5].profile, false), /campaign is running/);
  await assert.rejects(source.resetFaultProfile(), /campaign is running/);
  await source.command("stop");
});

test("blind mode hides the profile and says masking is presentation only", async () => {
  const { source } = connect();
  const f = await source.setFaultProfile(PRESETS[3].profile, true);
  assert.equal(f.source, "hidden");
  assert.equal(f.profile, null);
  assert.equal(f.blind_enforcement, "presentation_only");
  assert.ok(f.digest && f.revision === 1);
});

test("changing the output pin to one the profile uses is refused unless a reset is requested", async () => {
  const { source, get } = connect();
  await source.setFaultProfile(PRESETS[1].profile, false);
  await assert.rejects(source.setOutputPin("D7"), (e: unknown) => e instanceof OutputPinConflict && /used by the active fault profile/.test((e as Error).message));
  assert.equal(get().outputPin, "D10");
  const res = await source.setOutputPin("D7", { resetConflictingFault: true });
  assert.equal(res.faultReset, true);
  assert.equal(get().outputPin, "D7");
  assert.equal(get().fault?.source, "default");
  assert.deepEqual(await source.setOutputPin("D3"), { faultReset: false });
});

test("a finished campaign keeps its own pin map when the bench output pin changes", async () => {
  const { source, get } = connect();
  const state = await finished(source, get, 6);
  const own = channelsForPins(state.campaign!.inputPins).map((c) => c.key);
  await source.setOutputPin("A5");
  const after = get();
  assert.equal(after.outputPin, "A5");
  assert.equal(after.campaign!.outputPin, "D10");
  assert.deepEqual(channelsForPins(after.campaign!.inputPins).map((c) => c.key), own);
  assert.ok(!own.includes("D10") && own.includes("A5"));
  assert.equal(ALL_PINS.length - 1, own.length);
});

test("losing the backend keeps the last known source and records when", () => {
  const live: State = { ...initialState, loaded: true, bench: "nano" as const };
  const lost = reduce(reduce(live, { type: "link", backend: "disconnected", at: "10:11:12" }), { type: "link", backend: "disconnected", at: "10:11:14" });
  assert.equal(lost.bench, "nano");
  assert.equal(lost.lostAt, "10:11:12");
  assert.equal(lost.devices.backend, "disconnected");
  const back = reduce(lost, { type: "devices", devices: lost.devices });
  assert.equal(back.lostAt, null);
  assert.equal(back.bench, "nano");
});
