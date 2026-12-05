import { hash01 } from "./riceBatchMath.js";
import { getSoilRegionProfile } from "./soilProfiles.js";

const REGION_PHASE = Object.freeze({
  plain: 0.35,
  hill: 1.15,
  south: 2.05,
  mountain: 2.85,
  east: 3.65,
});

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function round(value, digits = 1) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function spatialWave(cell, regionKey) {
  const row = Math.max(1, Number(cell.row) || 1);
  const column = Math.max(1, Number(cell.column) || 1);
  const phase = REGION_PHASE[regionKey] || 0;
  return Math.sin(row * 0.82 + column * 0.57 + phase) * 0.65 +
    Math.cos(row * 0.31 - column * 0.93 + phase * 0.7) * 0.35;
}

function plotNoise(plotId, salt) {
  return hash01(plotId, 0, salt) - 0.5;
}

/**
 * Creates independent but spatially coherent starting conditions for one plot.
 * It does not mutate the shared default parameter object.
 */
export function createPlotInitialParams(cell = {}, regionKey = "plain", baseParams = {}) {
  const plotId = String(cell.id || `${regionKey}:plot`);
  const row = Math.max(1, Number(cell.row) || 1);
  const column = Math.max(1, Number(cell.column) || 1);
  const elevationM = Number(cell.elevationM) || 0;
  const wave = spatialWave(cell, regionKey);

  const waterLevelCm = round(clamp(
    Number(baseParams.waterLevelCm) + wave * 0.38 + plotNoise(plotId, "water") * 0.4 +
      (3 - column) * 0.06 - (row - 3) * 0.04 - elevationM * 0.035,
    0,
    12,
  ));
  const humidityPct = round(clamp(
    Number(baseParams.humidityPct) + wave * 4.4 + plotNoise(plotId, "humidity") * 3 +
      (3 - column) * 0.45 - (row - 3) * 0.25 - elevationM * 0.3,
    0,
    100,
  ));
  const co2Ppm = Math.round(clamp(
    Number(baseParams.co2Ppm) + wave * 22 + plotNoise(plotId, "co2") * 18 - elevationM * 1.8,
    300,
    2000,
  ));
  const temperatureC = round(clamp(
    Number(baseParams.temperatureC) + wave * 0.42 + plotNoise(plotId, "temperature") * 0.3 - elevationM * 0.06,
    0,
    45,
  ));
  const lightLux = Math.round(clamp(
    Number(baseParams.lightLux) * (1 + wave * 0.035 + plotNoise(plotId, "light") * 0.025),
    100,
    30000,
  ));

  return {
    ...baseParams,
    waterLevelCm,
    humidityPct,
    co2Ppm,
    temperatureC,
    lightLux,
    baseLightLux: lightLux,
  };
}

export function createPlotEnvironmentBias(plotId) {
  const id = String(plotId || "default-plot");
  return {
    humidityPct: round((hash01(id, 0, "humidity-bias") - 0.5) * 8),
    co2Ppm: Math.round((hash01(id, 0, "co2-bias") - 0.5) * 34),
    temperatureC: round((hash01(id, 0, "temperature-bias") - 0.5) * 0.7),
  };
}
