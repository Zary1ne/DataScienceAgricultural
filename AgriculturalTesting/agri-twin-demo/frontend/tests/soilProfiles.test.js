import test from "node:test";
import assert from "node:assert/strict";

import {
  SOIL_REGION_PROFILES,
  getSoilRegionProfile,
} from "../src/scene/soilProfiles.js";

const REGION_KEYS = ["plain", "hill", "south", "mountain", "east"];

test("every Hunan region exposes four distinct soil horizons", () => {
  for (const regionKey of REGION_KEYS) {
    const profile = getSoilRegionProfile(regionKey);
    assert.equal(profile.layers.length, 4);
    assert.equal(new Set(profile.layers.map((layer) => layer.key)).size, 4);
    assert.ok(profile.layers.every((layer) => layer.texture && layer.description));
    assert.ok(profile.layers.every((layer) => layer.depthCm[0] < layer.depthCm[1]));
  }
});

test("regional profiles use different surface soil names and colors", () => {
  const surfaces = REGION_KEYS.map((regionKey) => getSoilRegionProfile(regionKey).layers[0]);
  assert.ok(new Set(surfaces.map((layer) => layer.texture)).size >= 4);
  assert.equal(new Set(surfaces.map((layer) => layer.base)).size, REGION_KEYS.length);
  assert.equal(
    new Set(REGION_KEYS.map((regionKey) => getSoilRegionProfile(regionKey).regionName)).size,
    REGION_KEYS.length,
  );
  assert.equal(SOIL_REGION_PROFILES.mountain.regionName, "湘西山区");
});

test("unknown region keys fall back to the plain profile", () => {
  assert.equal(getSoilRegionProfile("unknown"), SOIL_REGION_PROFILES.plain);
});

test("Dongting profile colors match the realistic soil GLB albedo palette", () => {
  assert.deepEqual(
    SOIL_REGION_PROFILES.plain.layers.map((layer) => layer.base),
    ["#3e2916", "#533d2b", "#534736", "#434e50"],
  );
});

test("Xiangzhong profile matches the realistic red-soil GLB palette and depths", () => {
  const layers = SOIL_REGION_PROFILES.hill.layers;
  assert.deepEqual(
    layers.map((layer) => layer.base),
    ["#42382d", "#564938", "#704d41", "#796348"],
  );
  assert.deepEqual(
    layers.map((layer) => layer.depthCm),
    [[0, 19], [19, 42], [42, 80], [80, 118]],
  );
});

test("South profile matches the realistic karst-soil GLB palette and depths", () => {
  const layers = SOIL_REGION_PROFILES.south.layers;
  assert.deepEqual(
    layers.map((layer) => layer.base),
    ["#423528", "#685f4a", "#847e6c", "#714c35"],
  );
  assert.deepEqual(
    layers.map((layer) => layer.depthCm),
    [[0, 22], [22, 50], [50, 93], [93, 137]],
  );
});
