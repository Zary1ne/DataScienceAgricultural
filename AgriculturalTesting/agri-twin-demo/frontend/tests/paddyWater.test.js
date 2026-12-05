import test from "node:test";
import assert from "node:assert/strict";

import { smoothRippleFlow } from "../src/scene/paddyWater.js";

test("ripple flow ramps in faster than it fades out", () => {
  const attack = smoothRippleFlow(0, 1, 1 / 60);
  const release = 1 - smoothRippleFlow(1, 0, 1 / 60);
  assert.ok(attack > 0.05);
  assert.ok(release < 0.03);
});

test("ripple flow decays smoothly toward zero", () => {
  let value = 1;
  for (let index = 0; index < 120; index += 1) {
    value = smoothRippleFlow(value, 0, 1 / 60);
  }
  assert.ok(value > 0);
  assert.ok(value < 0.08);
  assert.equal(smoothRippleFlow(1, 0, 0), 1);
});
