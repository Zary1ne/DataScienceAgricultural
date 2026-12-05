import test from "node:test";
import assert from "node:assert/strict";

import { buildScenarioRegions } from "../src/scene/scenarioBuilder.js";
import {
  clonePlotSoilProfile,
  createPlotSoilProfile,
  soilProfileFingerprint,
} from "../src/scene/plotSoilModel.js";

function regionFor(terrainKey = "plain", plotCount = 6) {
  return buildScenarioRegions([
    { id: "soil-test", terrainKey, plotCount, areaMu: 1 },
  ]).regions[0];
}

test("plot soil profiles are deterministic for the same plot", () => {
  const cell = regionFor().cells[0];
  const first = createPlotSoilProfile(cell, "plain");
  const second = createPlotSoilProfile(cell, "plain");
  assert.equal(soilProfileFingerprint(first), soilProfileFingerprint(second));
});

test("soil layers stay contiguous and report the derived total depth", () => {
  const region = regionFor("hill", 9);
  region.cells.forEach((cell) => {
    const profile = createPlotSoilProfile(cell, "hill");
    assert.equal(profile.layers.length, 4);
    assert.equal(profile.layers[0].depthCm[0], 0);
    for (let index = 1; index < profile.layers.length; index += 1) {
      assert.equal(
        profile.layers[index].depthCm[0],
        profile.layers[index - 1].depthCm[1],
      );
    }
    const bottom = profile.layers.at(-1).depthCm[1];
    assert.equal(profile.totalDepthCm, bottom);
    assert.equal(profile.totalDepthM, Math.round(bottom) / 100);
  });
});

test("different plots receive controlled but independent soil variation", () => {
  const region = regionFor("south", 12);
  const profiles = region.cells.map((cell) => createPlotSoilProfile(cell, "south"));
  assert.ok(new Set(profiles.map(soilProfileFingerprint)).size > 1);
  profiles.forEach((profile) => {
    profile.layers.forEach((layer) => {
      assert.ok(layer.moisture >= 5 && layer.moisture <= 98);
      assert.ok(layer.temperatureC >= -5 && layer.temperatureC <= 50);
      assert.ok(layer.ph >= 3.5 && layer.ph <= 9.5);
    });
  });
});

test("cloning a soil profile does not share nested layer arrays", () => {
  const cell = regionFor("mountain", 1).cells[0];
  const source = createPlotSoilProfile(cell, "mountain");
  const clone = clonePlotSoilProfile(source, "split-plot");
  clone.layers[0].depthCm[1] = 99;
  clone.layers[0].flecks.push("#000000");
  assert.notEqual(source.layers[0].depthCm[1], 99);
  assert.notEqual(source.layers[0].flecks.at(-1), "#000000");
  assert.equal(clone.layers[0].plotId, "split-plot");
  assert.equal(source.layers[0].plotId, cell.id);
});

test("Dongting plot profile keeps lake parent material as the deepest layer", () => {
  const cell = regionFor("plain", 1).cells[0];
  const profile = createPlotSoilProfile(cell, "plain");
  assert.equal(profile.layers[0].key, "plow-layer");
  assert.equal(profile.layers.at(-1).key, "lake-parent");
  assert.ok(profile.layers.at(-1).depthCm[0] < profile.layers.at(-1).depthCm[1]);
});
