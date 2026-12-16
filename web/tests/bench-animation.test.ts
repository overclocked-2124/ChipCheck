import { test } from "node:test";
import assert from "node:assert/strict";
import { Group, InstancedMesh, Mesh, MeshStandardMaterial } from "three";
import { addSignals } from "../components/bench/signals-3d.ts";
import { createFlow } from "../components/bench/flow-3d.ts";
import { createGlow } from "../components/bench/glow-3d.ts";
import { V_MAX, type Trial } from "../lib/contract.ts";

const trial: Trial = {
  id: 1, timestamp: "", phase: "exploration", outcome: null,
  requested: { D2: V_MAX }, applied: null, output_working: null,
};

function signals() {
  const group = new Group();
  addSignals(group);
  const parts = group.children.filter((item): item is Mesh => item instanceof Mesh && !!item.userData.pin);
  return { group, parts };
}

test("live pulses, idle inspection, reduced motion and stopped tests", () => {
  const { group, parts } = signals();
  const flow = createFlow(group, parts);
  flow.update(undefined, "D10", null, false, false);
  assert.equal(flow.tick(1), false);
  flow.update(trial, "D10", null, true, false);
  assert.equal(flow.tick(2), true);
  const pulses = group.getObjectByName("Signal flow")!.children.find(m => m instanceof InstancedMesh);
  assert.ok(pulses instanceof InstancedMesh && pulses.count > 0);
  const before = pulses.instanceMatrix.array.slice(0, 16);
  flow.tick(2.05);
  assert.notDeepEqual(pulses.instanceMatrix.array.slice(0, 16), before);
  flow.update({ ...trial, applied: { D2: 0 } }, "D10", null, true, false);
  assert.equal(flow.tick(2.1), false);
  assert.equal(pulses.count, 0);
  flow.update(trial, "D10", null, false, false);
  assert.equal(flow.tick(3), false);
  flow.update(trial, "D10", "D3", false, false);
  assert.equal(flow.tick(4), true);
  flow.update(trial, "D10", "D3", true, true);
  assert.equal(flow.tick(5), false);
  const still = pulses.instanceMatrix.array.slice(0, 16);
  flow.tick(5.5);
  assert.deepEqual(pulses.instanceMatrix.array.slice(0, 16), still);
  flow.dispose();
  assert.equal(group.getObjectByName("Signal flow"), undefined);
});

test("LEDs follow applied drive and the reported output independently", () => {
  const { group, parts } = signals();
  const glow = createGlow(group, parts);
  const intensity = (pin: string) => (parts.find(m => m.userData.colorName && m.userData.pin === pin)!.material as MeshStandardMaterial).emissiveIntensity;
  glow.update(undefined, "D10", null, false, true);
  glow.tick(1);
  const idle = intensity("D2"), waiting = intensity("D10");
  glow.update(trial, "D10", null, true, true);
  glow.tick(2);
  assert.ok(intensity("D2") > idle);
  assert.equal(intensity("D10"), waiting);
  glow.update({ ...trial, applied: { D2: 0 }, output_working: true }, "D10", null, false, true);
  assert.equal(glow.tick(3), false);
  assert.equal(intensity("D2"), idle);
  assert.ok(intensity("D10") > waiting);
  glow.dispose();
});
