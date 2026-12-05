export const HYDROLOGY_DEFAULTS = Object.freeze({
  canalWidthM: 1.15,
  canalSetbackM: 3.6,
  branchWidthM: 0.85,
});

function boundsOf(cells) {
  return cells.reduce((bounds, cell) => ({
    minX: Math.min(bounds.minX, cell.centerXZ.x - cell.widthM / 2),
    maxX: Math.max(bounds.maxX, cell.centerXZ.x + cell.widthM / 2),
    minZ: Math.min(bounds.minZ, cell.centerXZ.z - cell.depthM / 2),
    maxZ: Math.max(bounds.maxZ, cell.centerXZ.z + cell.depthM / 2),
  }), { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity });
}

function average(values) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

/**
 * Builds an explicit, directed water-supply graph for one region.
 *
 * source -> main canal -> row branch -> plot inlet -> plot
 *        -> plot outlet -> drainage canal -> outfall
 */
export function buildHydrologyNetwork(region, options = {}) {
  const cells = Array.isArray(region?.cells) ? region.cells : [];
  if (!cells.length) {
    return {
      regionId: region?.id || null,
      nodes: [],
      edges: [],
      branches: [],
      plotConnections: {},
    };
  }

  const canalWidthM = Number(options.canalWidthM) || HYDROLOGY_DEFAULTS.canalWidthM;
  const canalSetbackM = Number(options.canalSetbackM) || HYDROLOGY_DEFAULTS.canalSetbackM;
  const branchWidthM = Number(options.branchWidthM) || HYDROLOGY_DEFAULTS.branchWidthM;
  const bounds = boundsOf(cells);
  const regionId = region.id || 'region';
  const baseElevation = Math.min(...cells.map((cell) => Number(cell.elevationM) || 0));
  const mainX = bounds.minX - canalSetbackM;
  const drainX = bounds.maxX + canalSetbackM;
  const mainStartZ = bounds.minZ - 1.8;
  const sourceZ = bounds.maxZ + 4.2;
  const mainEndZ = sourceZ;
  const sourceNodeId = `${regionId}:water-source`;
  const mainNodeId = `${regionId}:main-canal`;
  const drainNodeId = `${regionId}:drain-canal`;
  const outfallNodeId = `${regionId}:outfall`;

  const nodes = [
    { id: sourceNodeId, kind: 'source', x: mainX, z: sourceZ, elevationM: baseElevation },
    { id: mainNodeId, kind: 'main-canal', x: mainX, z: 0, elevationM: baseElevation },
    { id: drainNodeId, kind: 'drain-canal', x: drainX, z: 0, elevationM: baseElevation },
    { id: outfallNodeId, kind: 'outfall', x: drainX, z: sourceZ, elevationM: baseElevation },
  ];
  const edges = [];
  const branches = [];
  const plotConnections = {};

  const addEdge = (from, to, kind, plotId = null) => {
    edges.push({ id: `${from}->${to}`, from, to, kind, plotId });
  };
  const addNode = (node) => {
    nodes.push(node);
    return node.id;
  };

  addEdge(sourceNodeId, mainNodeId, 'source-to-main');
  addEdge(drainNodeId, outfallNodeId, 'drain-to-outfall');

  const rowGroups = new Map();
  for (const cell of cells) {
    const rowKey = Number.isFinite(Number(cell.row)) ? Number(cell.row) : cell.centerXZ.z;
    const group = rowGroups.get(rowKey) || [];
    group.push(cell);
    rowGroups.set(rowKey, group);
  }

  for (const [rowKey, rowCells] of [...rowGroups.entries()].sort((a, b) => a[0] - b[0])) {
    const sortedCells = [...rowCells].sort((a, b) => a.centerXZ.x - b.centerXZ.x);
    const rowZ = average(sortedCells.map((cell) => cell.centerXZ.z));
    const rowElevation = average(sortedCells.map((cell) => Number(cell.elevationM) || 0));
    const firstInletX = Math.min(...sortedCells.map((cell) => cell.centerXZ.x - cell.widthM / 2));
    const branchNodeId = `${regionId}:branch:${rowKey}`;
    addNode({
      id: branchNodeId,
      kind: 'branch-canal',
      x: mainX,
      z: rowZ,
      elevationM: rowElevation,
      row: rowKey,
    });
    addEdge(mainNodeId, branchNodeId, 'main-to-branch');
    branches.push({
      id: branchNodeId,
      row: rowKey,
      elevationM: rowElevation,
      from: { x: mainX, z: rowZ, elevationM: baseElevation },
      to: { x: firstInletX - 0.35, z: rowZ, elevationM: rowElevation },
      widthM: branchWidthM,
    });

    for (const cell of sortedCells) {
      const elevationM = Number(cell.elevationM) || 0;
      const inletNodeId = `${cell.id}:inlet`;
      const outletNodeId = `${cell.id}:outlet`;
      const plotNodeId = `${cell.id}:water-body`;
      const inletX = cell.centerXZ.x - cell.widthM / 2;
      const outletX = cell.centerXZ.x + cell.widthM / 2;
      addNode({
        id: inletNodeId,
        kind: 'plot-inlet',
        plotId: cell.id,
        x: inletX,
        z: cell.centerXZ.z,
        elevationM,
      });
      addNode({
        id: plotNodeId,
        kind: 'plot',
        plotId: cell.id,
        x: cell.centerXZ.x,
        z: cell.centerXZ.z,
        elevationM,
      });
      addNode({
        id: outletNodeId,
        kind: 'plot-outlet',
        plotId: cell.id,
        x: outletX,
        z: cell.centerXZ.z,
        elevationM,
      });

      addEdge(branchNodeId, inletNodeId, 'branch-to-inlet', cell.id);
      addEdge(inletNodeId, plotNodeId, 'inlet-to-plot', cell.id);
      addEdge(plotNodeId, outletNodeId, 'plot-to-outlet', cell.id);
      addEdge(outletNodeId, drainNodeId, 'outlet-to-drain', cell.id);

      plotConnections[cell.id] = {
        plotId: cell.id,
        row: cell.row,
        column: cell.column,
        sourceNodeId,
        mainCanalId: mainNodeId,
        branchNodeId,
        inletNodeId,
        plotNodeId,
        outletNodeId,
        drainCanalId: drainNodeId,
        outfallNodeId,
        chain: [
          sourceNodeId,
          mainNodeId,
          branchNodeId,
          inletNodeId,
          plotNodeId,
          outletNodeId,
          drainNodeId,
          outfallNodeId,
        ],
      };
    }
  }

  return {
    regionId,
    canalWidthM,
    branchWidthM,
    sourceNodeId,
    outfallNodeId,
    mainCanal: {
      id: mainNodeId,
      x: mainX,
      zStart: mainStartZ,
      zEnd: mainEndZ,
      elevationM: baseElevation,
      widthM: canalWidthM,
    },
    drainCanal: {
      id: drainNodeId,
      x: drainX,
      zStart: mainStartZ,
      zEnd: mainEndZ,
      elevationM: baseElevation,
      widthM: canalWidthM,
    },
    source: { x: mainX, z: sourceZ, elevationM: baseElevation },
    outfall: { x: drainX, z: sourceZ, elevationM: baseElevation },
    branches,
    nodes,
    edges,
    plotConnections,
  };
}

export function hydrologySummary(network) {
  if (!network) return null;
  return {
    sourceNodeId: network.sourceNodeId,
    mainCanalId: network.mainCanal?.id || null,
    drainCanalId: network.drainCanal?.id || null,
    branchCount: network.branches?.length || 0,
    plotCount: Object.keys(network.plotConnections || {}).length,
  };
}
