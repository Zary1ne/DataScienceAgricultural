import { buildScenarioRegions, normalizeScenarioGroups } from './scenarioBuilder.js';
import {
  createLayoutFromRegion,
  normalizeLayoutForRegion,
  regionFromLayout,
} from './scenarioLayout.js';

export const PREVIEW_SCENARIO_STORAGE_KEY = 'agri-twin-scenario:v1';

function defaultScenario() {
  const groups = normalizeScenarioGroups([
    { id: 'preview-group', terrainKey: 'plain', plotCount: 25, areaMu: 1 },
  ]);
  const built = buildScenarioRegions(groups);
  return {
    groups,
    regions: built.regions,
    totalPlots: built.totalPlots,
    source: 'default',
  };
}

export function loadPreviewScenario(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem?.(PREVIEW_SCENARIO_STORAGE_KEY);
    if (!raw) return defaultScenario();

    const parsed = JSON.parse(raw);
    const groups = normalizeScenarioGroups(parsed?.groups || []);
    const built = buildScenarioRegions(groups);
    if (!built.totalPlots) return defaultScenario();

    const regions = built.regions.map((region) => {
      const storedLayout = normalizeLayoutForRegion(
        region,
        parsed?.layouts?.[region.scenarioGroupId],
      );
      return regionFromLayout(
        region,
        storedLayout || createLayoutFromRegion(region),
      );
    });

    return {
      groups,
      regions,
      totalPlots: regions.reduce((total, region) => total + region.cells.length, 0),
      source: 'stored',
    };
  } catch (error) {
    return defaultScenario();
  }
}
