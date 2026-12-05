import test from 'node:test';
import assert from 'node:assert/strict';

import { buildScenarioRegions } from '../src/scene/scenarioBuilder.js';
import { buildHydrologyNetwork } from '../src/scene/hydrology.js';
import { createHydraulicSystem } from '../src/scene/hydrologySimulation.js';

function setup(plotCount = 4) {
  const region = buildScenarioRegions([{ id: 'group-1', terrainKey: 'plain', plotCount, areaMu: 1 }]).regions[0];
  const network = buildHydrologyNetwork(region);
  const system = createHydraulicSystem(network);
  const plotStates = Object.fromEntries(region.cells.map((cell) => [cell.id, {
    currentStage: 'tillering',
    params: { waterLevelCm: 2, growthStage: 'tillering' },
  }]));
  return { region, network, system, plotStates };
}

test('an irrigation request opens the inlet and adds bounded water', () => {
  const { system, plotStates } = setup();
  const plotId = Object.keys(plotStates)[0];
  const result = system.step(1, {
    plotStates,
    irrigationPlotIds: new Set([plotId]),
    weatherSnapshot: { rain: 0 },
  });
  assert.equal(result.runtime[plotId].inletOpen, true);
  assert.ok(result.deltas[plotId].inletCm > 0);
  assert.ok(result.deltas[plotId].deltaCm <= 8);
  assert.ok(system.state.sourceFlow > 0);
});

test('an excessive water level opens drainage and sends water through the outfall', () => {
  const { system, plotStates } = setup();
  const plotId = Object.keys(plotStates)[0];
  plotStates[plotId].params.waterLevelCm = 8;
  const result = system.step(1, {
    plotStates,
    drainagePlotIds: new Set([plotId]),
    weatherSnapshot: { rain: 0 },
  });
  assert.equal(result.runtime[plotId].outletOpen, true);
  assert.ok(result.deltas[plotId].outletCm > 0);
  assert.ok(result.runtime[plotId].outletFlowCmPerSecond > 0);
  assert.ok(system.state.drainFlow > 0);
  assert.equal(result.runtime[plotId].drainLevel, system.state.drainLevel);
});

test('manual plot gates can open and close independently of automatic control', () => {
  const { system, plotStates } = setup();
  const plotId = Object.keys(plotStates)[0];
  plotStates[plotId].params.waterLevelCm = 4.2;

  const opened = system.step(1, {
    plotStates,
    manualOutletModes: new Map([[plotId, true]]),
    weatherSnapshot: { rain: 0 },
  });
  assert.equal(opened.runtime[plotId].outletOpen, true);
  assert.equal(opened.runtime[plotId].outletManualMode, 'open');
  assert.ok(opened.deltas[plotId].outletCm > 0);

  plotStates[plotId].params.waterLevelCm = 8;
  const closed = system.step(1, {
    plotStates,
    manualOutletModes: new Map([[plotId, false]]),
    weatherSnapshot: { rain: 0 },
  });
  assert.equal(closed.runtime[plotId].outletOpen, false);
  assert.equal(closed.runtime[plotId].outletManualMode, 'closed');
});

test('a closed intake gate blocks every plot inlet regardless of local requests', () => {
  const { system, plotStates } = setup();
  const plotId = Object.keys(plotStates)[0];
  plotStates[plotId].params.waterLevelCm = 0.5;
  const beforeMain = system.state.mainLevel;
  let result;
  for (let index = 0; index < 10; index += 1) {
    result = system.step(1, {
      plotStates,
      manualInletModes: new Map([[plotId, true]]),
      intakeGateOpen: false,
      weatherSnapshot: { rain: 0 },
    });
  }
  assert.equal(result.runtime[plotId].inletOpen, false);
  assert.equal(result.runtime[plotId].inletBlockedByIntake, true);
  assert.equal(result.state.sourceFlow, 0);
  assert.ok(result.state.mainLevel < beforeMain);
});

test('a closed outfall causes canal backpressure and stops plot drainage', () => {
  const { system, plotStates } = setup();
  const plotId = Object.keys(plotStates)[0];
  plotStates[plotId].params.waterLevelCm = 10;
  let result;
  for (let index = 0; index < 60; index += 1) {
    result = system.step(1, {
      plotStates,
      drainagePlotIds: new Set([plotId]),
      outfallGateOpen: false,
      weatherSnapshot: { rain: 0 },
    });
  }
  assert.equal(result.state.drainFlow, 0);
  assert.equal(result.state.backpressure, true);
  assert.equal(result.runtime[plotId].outletOpen, false);
  assert.equal(result.runtime[plotId].outletBlockedByBackpressure, true);
  assert.ok(result.state.drainLevel >= 0.9);
});

test('rainfall raises the main canal above dry weather', () => {
  const dry = setup();
  const wet = setup();
  for (let index = 0; index < 8; index += 1) {
    dry.system.step(1, { plotStates: dry.plotStates, weatherSnapshot: { rain: 0 } });
    wet.system.step(1, { plotStates: wet.plotStates, weatherSnapshot: { rain: 60 } });
  }
  assert.ok(wet.system.state.mainLevel > dry.system.state.mainLevel);
  assert.ok(wet.system.state.sourceFlow > dry.system.state.sourceFlow);
});

test('all plots and branch levels remain inside display-safe bounds', () => {
  const { system, plotStates } = setup(25);
  const result = system.step(2, {
    plotStates,
    irrigationPlotIds: new Set(Object.keys(plotStates)),
    globalSupply: 3,
    weatherSnapshot: { rain: 120 },
  });
  assert.equal(Object.keys(result.runtime).length, 25);
  assert.ok(result.state.mainLevel >= 0.2 && result.state.mainLevel <= 0.9);
  assert.ok(result.state.drainLevel >= 0.05 && result.state.drainLevel <= 0.98);
  assert.ok(Object.values(result.state.branchLevels).every((level) => level >= 0.2 && level <= 0.82));
});
