import test from 'node:test';
import assert from 'node:assert/strict';

import { buildScenarioRegions } from '../src/scene/scenarioBuilder.js';
import { buildHydrologyNetwork, hydrologySummary } from '../src/scene/hydrology.js';

function regionFor(terrainKey, plotCount = 7) {
  return buildScenarioRegions([{ id: 'group-1', terrainKey, plotCount, areaMu: 1 }]).regions[0];
}

test('every plot has a directed source-to-outfall supply chain', () => {
  const region = regionFor('plain');
  const network = buildHydrologyNetwork(region);
  assert.equal(Object.keys(network.plotConnections).length, region.cells.length);

  for (const cell of region.cells) {
    const connection = network.plotConnections[cell.id];
    assert.ok(connection);
    assert.equal(connection.chain[0], network.sourceNodeId);
    assert.equal(connection.chain.at(-1), network.outfallNodeId);
    assert.ok(connection.chain.includes(connection.inletNodeId));
    assert.ok(connection.chain.includes(connection.outletNodeId));
  }
});

test('main canal, row branches, inlets, outlets and drainage are connected', () => {
  const region = regionFor('hill', 9);
  const network = buildHydrologyNetwork(region);
  const summary = hydrologySummary(network);

  assert.ok(summary.mainCanalId);
  assert.ok(summary.drainCanalId);
  assert.equal(network.mainCanal.zEnd, network.source.z);
  assert.equal(network.drainCanal.zEnd, network.outfall.z);
  assert.equal(summary.branchCount, new Set(region.cells.map((cell) => cell.row)).size);
  assert.equal(summary.plotCount, 9);
  assert.equal(new Set(network.nodes.map((node) => node.id)).size, network.nodes.length);
  assert.equal(new Set(network.edges.map((edge) => edge.id)).size, network.edges.length);
});

test('the water graph remains acyclic for irregular terrain', () => {
  for (const terrainKey of ['plain', 'hill', 'south', 'mountain', 'east']) {
    const network = buildHydrologyNetwork(regionFor(terrainKey, 12));
    const adjacency = new Map();
    for (const edge of network.edges) {
      const next = adjacency.get(edge.from) || [];
      next.push(edge.to);
      adjacency.set(edge.from, next);
    }
    const visiting = new Set();
    const visited = new Set();
    const visit = (nodeId) => {
      if (visiting.has(nodeId)) return false;
      if (visited.has(nodeId)) return true;
      visiting.add(nodeId);
      for (const next of adjacency.get(nodeId) || []) {
        if (!visit(next)) return false;
      }
      visiting.delete(nodeId);
      visited.add(nodeId);
      return true;
    };
    assert.equal(visit(network.sourceNodeId), true);
  }
});

test('expanded plot rectangles still receive one inlet and one outlet', () => {
  const region = regionFor('mountain', 5);
  region.cells[0] = {
    ...region.cells[0],
    widthM: region.cells[0].widthM * 2,
    centerXZ: { ...region.cells[0].centerXZ },
  };
  const network = buildHydrologyNetwork(region);
  const connection = network.plotConnections[region.cells[0].id];
  assert.ok(connection.inletNodeId.endsWith(':inlet'));
  assert.ok(connection.outletNodeId.endsWith(':outlet'));
});
