import test from "node:test";
import assert from "node:assert/strict";

import { buildScenarioRegions } from "../src/scene/scenarioBuilder.js";
import {
  createPlotEnvironmentBias,
  createPlotInitialParams,
} from "../src/scene/plotEnvironmentModel.js";

const BASE = Object.freeze({
  waterLevelCm: 2,
  co2Ppm: 600,
  temperatureC: 25,
  humidityPct: 72,
  lightLux: 15000,
  growthStage: "germination",
  healthPct: 100,
});

function regionFor(terrainKey = "plain", plotCount = 12) {
  return buildScenarioRegions([
    { id: "env-test", terrainKey, plotCount, areaMu: 1 },
  ]).regions[0];
}

test("plot initial environment parameters are deterministic and independent", () => {
  const cells = regionFor("plain").cells;
  const first = createPlotInitialParams(cells[0], "plain", BASE);
  const second = createPlotInitialParams(cells[1], "plain", BASE);
  assert.deepEqual(first, createPlotInitialParams(cells[0], "plain", BASE));
  assert.notEqual(first, second);
  assert.notEqual(first.humidityPct, second.humidityPct);
  assert.notEqual(first.co2Ppm, second.co2Ppm);
  assert.equal(BASE.humidityPct, 72);
});

test("initial environmental variation remains in physical bounds", () => {
  for (const terrainKey of ["plain", "hill", "south", "mountain", "east"]) {
    for (const cell of regionFor(terrainKey, 15).cells) {
      const params = createPlotInitialParams(cell, terrainKey, BASE);
      assert.ok(params.waterLevelCm >= 0 && params.waterLevelCm <= 12);
      assert.ok(params.humidityPct >= 0 && params.humidityPct <= 100);
      assert.ok(params.co2Ppm >= 300 && params.co2Ppm <= 2000);
      assert.ok(params.temperatureC >= 0 && params.temperatureC <= 45);
      assert.ok(params.lightLux >= 100 && params.lightLux <= 30000);
    }
  }
});

test("persistent plot environment bias is non-zero and deterministic", () => {
  const first = createPlotEnvironmentBias("G1Plain-R01-C01");
  const second = createPlotEnvironmentBias("G1Plain-R01-C01");
  const other = createPlotEnvironmentBias("G1Plain-R01-C02");
  assert.deepEqual(first, second);
  assert.notDeepEqual(first, other);
  assert.ok(Math.abs(first.humidityPct) > 0);
  assert.ok(Math.abs(first.co2Ppm) > 0);
});
