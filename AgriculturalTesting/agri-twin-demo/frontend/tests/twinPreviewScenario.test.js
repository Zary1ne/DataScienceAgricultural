import test from 'node:test';
import assert from 'node:assert/strict';
import { buildScenarioRegions } from '../src/scene/scenarioBuilder.js';
import { createLayoutFromRegion } from '../src/scene/scenarioLayout.js';
import {
  PREVIEW_SCENARIO_STORAGE_KEY,
  loadPreviewScenario,
} from '../src/scene/twinPreviewScenario.js';

function storageWith(value) {
  return {
    getItem(key) {
      return key === PREVIEW_SCENARIO_STORAGE_KEY ? value : null;
    },
  };
}

test('preview falls back to a complete 5x5 plain-field scene', () => {
  const preview = loadPreviewScenario(storageWith(null));
  assert.equal(preview.source, 'default');
  assert.equal(preview.totalPlots, 25);
  assert.equal(preview.regions.length, 1);
  assert.equal(preview.regions[0].key, 'plain');
  assert.equal(preview.regions[0].cells.length, 25);
});

test('preview restores the confirmed studio scenario and merged layout', () => {
  const groups = [{ id: 'group-a', terrainKey: 'plain', plotCount: 25, areaMu: 1 }];
  const built = buildScenarioRegions(groups);
  const layout = createLayoutFromRegion(built.regions[0]);
  layout.blocks[0] = { ...layout.blocks[0], colEnd: 2 };
  layout.blocks.splice(1, 1);

  const preview = loadPreviewScenario(
    storageWith(JSON.stringify({ groups, layouts: { 'group-a': layout } })),
  );

  assert.equal(preview.source, 'stored');
  assert.equal(preview.totalPlots, 24);
  assert.equal(preview.regions[0].cells.length, 24);
  assert.equal(preview.regions[0].cells[0].widthM, 21);
});

test('preview ignores corrupt storage instead of dropping the scene', () => {
  const preview = loadPreviewScenario(storageWith('{not-json'));
  assert.equal(preview.source, 'default');
  assert.equal(preview.totalPlots, 25);
});
