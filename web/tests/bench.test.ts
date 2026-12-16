import assert from "node:assert/strict";
import { test } from "node:test";
import { buildScene } from "../components/bench/scene.ts";
import { ALL_PINS, channelsForOutput } from "../lib/contract.ts";

test("every supported output keeps all 18 bench channels connected", () => {
  const locations = new Set<string>();
  for (const output of ALL_PINS) {
    const { svg } = buildScene(output);
    assert.doesNotMatch(svg, /NaN|Infinity|undefined|power ?bank/);
    assert.deepEqual([...svg.matchAll(/data-led-label="([^"]+)"/g)].map(m => m[1]).sort(), [...ALL_PINS].sort());
    const led = svg.match(/<ellipse [^>]*data-core="out"[^>]*>/)?.[0];
    assert.ok(led);
    locations.add(led.match(/cx="[^"]+" cy="[^"]+"/)?.[0] ?? "");
    assert.ok(svg.includes(`data-pin-glow="${output}" data-role="output"`));
    const keys = ["out", ...channelsForOutput(output).map((_, i) => "led" + i)];
    for (const attr of ["wire", "core", "glow"]) {
      const values = [...svg.matchAll(new RegExp('data-' + attr + '="([^"]+)"', 'g'))].map(m => m[1]);
      for (const key of keys) assert.ok(values.includes(attr === "wire" ? key : key.replace(/^led/, "")), output + " missing " + attr + " for " + key);
    }
  }
  assert.equal(locations.size, ALL_PINS.length, "each physical pin has its own LED");
});

test("bench detail views have distinct, finite frames", () => {
  const { views } = buildScene();
  assert.equal(new Set(Object.values(views)).size, 6);
  for (const frame of Object.values(views)) {
    const bounds = frame.split(" ").map(Number);
    assert.equal(bounds.length, 4);
    assert.ok(bounds.every(Number.isFinite) && bounds[2] > 0 && bounds[3] > 0);
  }
});
