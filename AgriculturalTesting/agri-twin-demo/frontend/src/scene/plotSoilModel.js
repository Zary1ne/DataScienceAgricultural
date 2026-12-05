import { getSoilRegionProfile } from "./soilProfiles.js";

const MIN_LAYER_THICKNESS_CM = 4;

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function round(value, digits = 1) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function hashString(value) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function seededUnit(seed, salt) {
  let value = Math.imul(seed ^ salt, 0x45d9f3b);
  value = Math.imul(value ^ (value >>> 16), 0x45d9f3b);
  value ^= value >>> 16;
  return (value >>> 0) / 4294967295;
}

function layerInfo(profile, descriptor, options) {
  const thicknessCm = Math.max(0, options.depthCm[1] - options.depthCm[0]);
  return {
    key: descriptor.key,
    name: descriptor.name,
    horizon: descriptor.name,
    texture: descriptor.texture,
    regionName: profile.regionName,
    plotId: options.plotId,
    plotName: options.plotName,
    depthCm: [...options.depthCm],
    depthLabel: `${(options.depthCm[0] / 100).toFixed(2)}-${(options.depthCm[1] / 100).toFixed(2)} m`,
    thicknessCm,
    thicknessM: thicknessCm / 100,
    thicknessLabel: `${(thicknessCm / 100).toFixed(2)} m`,
    color: descriptor.base,
    base: descriptor.base,
    flecks: [...(descriptor.flecks || [])],
    moisture: options.moisture,
    temperatureC: options.temperatureC,
    ph: options.ph,
    description: descriptor.description,
  };
}

/**
 * Derives a stable plot-scale soil profile from a regional template.
 * Variation is spatial and deterministic so rebuilding a scenario never
 * reshuffles soil properties for the same plot.
 */
export function createPlotSoilProfile(cell = {}, regionKey = "plain") {
  const profile = getSoilRegionProfile(regionKey);
  const plotId = String(cell.id || `${regionKey}:soil-plot`);
  const plotName = cell.displayName || plotId;
  const seed = hashString(`${regionKey}:${plotId}`);
  const elevationM = Number(cell.elevationM) || 0;
  const column = Math.max(1, Number(cell.column) || 1);
  const row = Math.max(1, Number(cell.row) || 1);
  const depthScale = 0.92 + seededUnit(seed, 2) * 0.16;
  const moistureOffset =
    (seededUnit(seed, 3) - 0.5) * 7 -
    elevationM * 0.55 +
    (((column + row) % 3) - 1) * 0.7;
  const temperatureOffset =
    (seededUnit(seed, 4) - 0.5) * 1.1 - elevationM * 0.18;
  const phOffset = (seededUnit(seed, 5) - 0.5) * 0.28;

  let cursorCm = Number(profile.layers[0]?.depthCm?.[0]) || 0;
  const layers = profile.layers.map((descriptor, index) => {
    const baseThickness = Math.max(
      MIN_LAYER_THICKNESS_CM,
      descriptor.depthCm[1] - descriptor.depthCm[0],
    );
    const layerScale = 0.96 + seededUnit(seed, 20 + index) * 0.08;
    const thicknessCm = Math.max(
      MIN_LAYER_THICKNESS_CM,
      Math.round(baseThickness * depthScale * layerScale),
    );
    const depthCm = [Math.round(cursorCm), Math.round(cursorCm + thicknessCm)];
    cursorCm = depthCm[1];

    const layerMoistureNoise = (seededUnit(seed, 40 + index) - 0.5) * 1.4;
    const layerTemperatureNoise = (seededUnit(seed, 60 + index) - 0.5) * 0.35;
    const layerPhNoise = (seededUnit(seed, 80 + index) - 0.5) * 0.08;
    const moisture = round(clamp(
      descriptor.moisture + moistureOffset - index * 0.65 + layerMoistureNoise,
      5,
      98,
    ));
    const temperatureC = round(clamp(
      descriptor.temperatureC + temperatureOffset + layerTemperatureNoise,
      -5,
      50,
    ));
    const ph = round(clamp(
      descriptor.ph + phOffset + layerPhNoise,
      3.5,
      9.5,
    ), 2);

    return layerInfo(profile, descriptor, {
      plotId,
      plotName,
      depthCm,
      moisture,
      temperatureC,
      ph,
    });
  });

  const topCm = layers[0]?.depthCm?.[0] || 0;
  const bottomCm = layers.at(-1)?.depthCm?.[1] || topCm;
  return {
    plotId,
    plotName,
    regionKey,
    regionName: profile.regionName,
    totalDepthCm: round(bottomCm - topCm),
    totalDepthM: round((bottomCm - topCm) / 100, 2),
    layers,
  };
}

export function clonePlotSoilProfile(profile, plotId = profile?.plotId) {
  if (!profile) return null;
  return {
    ...profile,
    plotId,
    plotName: profile.plotName,
    layers: (profile.layers || []).map((layer) => ({
      ...layer,
      plotId,
      depthCm: [...layer.depthCm],
      flecks: [...(layer.flecks || [])],
    })),
  };
}

export function soilProfileFingerprint(profile) {
  if (!profile) return "";
  return (profile.layers || [])
    .map((layer) => [
      layer.key,
      layer.depthCm.join("-"),
      layer.moisture,
      layer.temperatureC,
      layer.ph,
    ].join(":"))
    .join("|");
}
