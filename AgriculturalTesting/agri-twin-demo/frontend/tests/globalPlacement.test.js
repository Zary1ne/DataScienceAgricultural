import test from "node:test";
import assert from "node:assert/strict";

import { buildScenarioRegions } from "../src/scene/scenarioBuilder.js";
import {
  constrainGlobalPlacement,
  getFieldBounds,
  globalDeviceRotation,
  isGlobalPlacementAllowed,
  nearestFieldCenter,
} from "../src/scene/globalPlacement.js";

function regions() {
  return buildScenarioRegions([
    { id: "g1", terrainKey: "plain", plotCount: 9, areaMu: 1 },
  ]).regions;
}

test("global stations cannot be centered inside the plot area", () => {
  const built = regions();
  const field = built[0];
  const inside = field.originXZ;
  assert.equal(isGlobalPlacementAllowed("irrigationStation", inside.x, inside.z, built), false);
  assert.equal(isGlobalPlacementAllowed("irrigationStation", inside.x, inside.z + 20, built), true);
});

test("nearest field center finds the closest plot group", () => {
  const built = buildScenarioRegions([
    { id: "g1", terrainKey: "plain", plotCount: 4, areaMu: 1 },
    { id: "g2", terrainKey: "hill", plotCount: 4, areaMu: 1 },
  ]).regions;
  const leftTarget = nearestFieldCenter(built[0].originXZ.x - 10, built[0].originXZ.z, built);
  assert.ok(Math.abs(leftTarget.x - built[0].originXZ.x) < 1);
});

test("irrigation station pipe direction points toward the nearest field edge", () => {
  const built = regions();
  const field = built[0];
  const bounds = getFieldBounds(built)[0];
  const x = bounds.maxX + 10;
  const z = field.originXZ.z;
  const rotation = globalDeviceRotation("irrigationStation", x, z, built);
  const localPipe = { x: -Math.cos(rotation), z: Math.sin(rotation) };
  assert.ok(localPipe.x < -0.99);
  assert.ok(Math.abs(localPipe.z) < 0.01);
});

test("stations along the north or south side stay perpendicular to the field edge", () => {
  const built = regions();
  const field = getFieldBounds(built)[0];
  const x = field.minX + 1;
  const z = field.maxZ + 10;
  const rotation = globalDeviceRotation("irrigationStation", x, z, built);
  const localPipe = { x: -Math.cos(rotation), z: Math.sin(rotation) };
  assert.ok(Math.abs(localPipe.x) < 0.01);
  assert.ok(Math.abs(localPipe.z) > 0.99);
});

test("dragging a global station into a field slides it to the nearest valid edge", () => {
  const built = regions();
  const field = built[0];
  const constrained = constrainGlobalPlacement(
    "irrigationStation",
    field.originXZ.x,
    field.originXZ.z,
    built,
  );
  assert.ok(constrained);
  assert.equal(
    isGlobalPlacementAllowed("irrigationStation", constrained.x, constrained.z, built),
    true,
  );
  assert.ok(
    constrained.x !== field.originXZ.x || constrained.z !== field.originXZ.z,
    "invalid center must be moved to a field boundary",
  );
});
