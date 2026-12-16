import { test } from "node:test";
import assert from "node:assert/strict";
import { Box3, Group, Mesh, MeshStandardMaterial } from "three";
import { ALL_PINS } from "../lib/contract.ts";
import { addHardware } from "../components/bench/hardware-3d.ts";
import { addSignals } from "../components/bench/signals-3d.ts";

test("3D bench has a traceable header, wire and independent LED for every channel", () => {
  const bench = new Group();
  addHardware(bench);
  addSignals(bench);
  bench.updateMatrixWorld(true);
  const channels = new Map<string, Set<string>>();
  const owners = new Map<MeshStandardMaterial, string>();
  bench.traverse(mesh => {
    if (!(mesh instanceof Mesh)) return;
    const { kind, pin } = mesh.userData;
    if (!pin || !["led", "wire", "pin"].includes(kind)) return;
    assert.ok(mesh.material instanceof MeshStandardMaterial, pin + " " + kind);
    const owner = owners.get(mesh.material);
    assert.ok(!owner || owner === pin, pin + " shares its highlight with " + owner);
    owners.set(mesh.material, pin);
    const kinds = channels.get(pin) ?? new Set();
    kinds.add(kind);
    channels.set(pin, kinds);
  });
  for (const pin of ALL_PINS) {
    assert.deepEqual(channels.get(pin), new Set(["pin", "wire", "led"]), pin);
  }
  const bounds = new Box3().setFromObject(bench);
  assert.ok([...bounds.min.toArray(), ...bounds.max.toArray()].every(Number.isFinite));
  assert.ok(bounds.max.y > 25 && bounds.max.y < 150, "jumper height in mm");
});
