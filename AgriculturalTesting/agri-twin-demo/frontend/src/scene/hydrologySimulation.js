import { getStageProfile } from "./riceGrowthModel.js";

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function finite(value, fallback = 0) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : fallback;
}

const DRAIN_BACKPRESSURE_LEVEL = 0.9;
const DRAIN_CAPACITY_LEVEL = 0.98;

/**
 * Lightweight hydraulic controller for the visual demo.
 * It does not attempt full CFD; it conserves the direction of flow through the
 * network and applies bounded, stage-aware changes to each plot.
 */
export function createHydraulicSystem(network) {
  const connections = Object.values(network?.plotConnections || {});
  const branchLevels = Object.fromEntries(
    (network?.branches || []).map((branch) => [String(branch.row), 0.52]),
  );
  const state = {
    mainLevel: 0.52,
    drainLevel: 0.12,
    branchLevels,
    sourceFlow: 0,
    drainFlow: 0,
    plotDemandFlow: 0,
    intakeGateOpen: true,
    outfallGateOpen: true,
    backpressure: false,
    lastStepAt: 0,
  };
  const plotRuntime = Object.fromEntries(
    connections.map((connection) => [connection.plotId, {
      plotId: connection.plotId,
      inletOpen: false,
      outletOpen: false,
      inletFlowCmPerSecond: 0,
      outletFlowCmPerSecond: 0,
      deltaCm: 0,
      mainLevel: state.mainLevel,
      drainLevel: state.drainLevel,
      sourceFlow: state.sourceFlow,
      drainFlow: state.drainFlow,
      branchLevel: branchLevels[String(connection.row)] || state.mainLevel,
      intakeGateOpen: true,
      outfallGateOpen: true,
      inletBlockedByIntake: false,
      outletBlockedByBackpressure: false,
    }]),
  );

  function step(dtSeconds, options = {}) {
    const dt = clamp(finite(dtSeconds, 0), 0, 2);
    if (!dt || !connections.length) {
      return { state, runtime: plotRuntime, deltas: {} };
    }

    const plotStates = options.plotStates || {};
    const irrigationPlotIds = options.irrigationPlotIds || new Set();
    const drainagePlotIds = options.drainagePlotIds || new Set();
    const manualInletModes = options.manualInletModes || new Map();
    const manualOutletModes = options.manualOutletModes || new Map();
    const weather = options.weatherSnapshot || {};
    const rainMmH = Math.max(0, finite(weather.rain, 0));
    const globalSupply = Math.max(0, finite(options.globalSupply, 0));
    const globalDrainage = Math.max(0, finite(options.globalDrainage, 0));
    const rainSupply = Math.min(0.26, rainMmH / 45);
    const plotDemand = Math.max(0, finite(state.plotDemandFlow, 0));
    const intakeGateOpen = options.intakeGateOpen !== false;
    const outfallGateOpen = options.outfallGateOpen !== false;
    state.intakeGateOpen = intakeGateOpen;
    state.outfallGateOpen = outfallGateOpen;
    state.backpressure = !outfallGateOpen && state.drainLevel >= DRAIN_BACKPRESSURE_LEVEL;
    const mainTarget = intakeGateOpen
      ? clamp(
          0.42 + rainSupply + globalSupply * 0.2 + Math.min(0.08, plotDemand * 0.35),
          0.28,
          0.88,
        )
      : 0.14;
    state.mainLevel += (mainTarget - state.mainLevel) * Math.min(1, dt * 0.18);
    state.sourceFlow = intakeGateOpen ? Math.max(0, rainSupply + globalSupply * 0.8) : 0;

    const deltas = {};
    let drainReturn = 0;
    let totalSupply = 0;
    for (const connection of connections) {
      const plotState = plotStates[connection.plotId];
      const params = plotState?.params;
      if (!params) continue;
      const ideal = getStageProfile(plotState.currentStage || params.growthStage || 'tillering').ideal.waterLevelCm;
      const low = ideal[0];
      const high = ideal[1];
      const level = finite(params.waterLevelCm, low);
      const rowKey = String(connection.row);
      const branchTarget = clamp(state.mainLevel - 0.08, intakeGateOpen ? 0.2 : 0.06, 0.82);
      state.branchLevels[rowKey] = finite(state.branchLevels[rowKey], branchTarget)
        + (branchTarget - finite(state.branchLevels[rowKey], branchTarget)) * Math.min(1, dt * 0.24);
      const branchLevel = state.branchLevels[rowKey];

      const inletMode = manualInletModes.get(connection.plotId);
      const outletMode = manualOutletModes.get(connection.plotId);
      const irrigationRequested = intakeGateOpen && (
        inletMode === true ||
        (inletMode !== false && (irrigationPlotIds.has(connection.plotId) || level < low - 0.08))
      );
      const drainageRequested = outletMode === true ||
        (outletMode !== false && (drainagePlotIds.has(connection.plotId) || level > high + 0.12));
      const inletOpen = irrigationRequested && level < high;
      const outletOpen = drainageRequested && level > low && !state.backpressure;
      const inletRate = inletOpen
        ? (irrigationPlotIds.has(connection.plotId) ? 0.105 : 0.028) * (0.35 + branchLevel)
        : 0;
      const outletRate = outletOpen
        ? (drainagePlotIds.has(connection.plotId) ? 0.13 : 0.04) + globalDrainage * 0.04
        : 0;
      const inletCm = inletOpen ? Math.min(Math.max(0, high - level), inletRate * dt) : 0;
      const outletCm = outletOpen ? Math.min(Math.max(0, level - low), outletRate * dt) : 0;
      const deltaCm = inletCm - outletCm;

      plotRuntime[connection.plotId] = {
        plotId: connection.plotId,
        inletOpen,
        outletOpen,
        inletFlowCmPerSecond: inletCm / dt,
        outletFlowCmPerSecond: outletCm / dt,
        deltaCm,
        mainLevel: state.mainLevel,
        drainLevel: state.drainLevel,
        branchLevel,
        inletManualMode: inletMode === undefined ? null : inletMode ? 'open' : 'closed',
        outletManualMode: outletMode === undefined ? null : outletMode ? 'open' : 'closed',
        intakeGateOpen,
        outfallGateOpen,
        inletBlockedByIntake: !intakeGateOpen,
        outletBlockedByBackpressure: state.backpressure,
      };
      deltas[connection.plotId] = { inletCm, outletCm, deltaCm };
      totalSupply += inletCm;
      drainReturn += outletCm;
    }

    const averageDemandFlow = totalSupply / Math.max(1, connections.length) / dt;
    state.plotDemandFlow = averageDemandFlow;
    state.sourceFlow = intakeGateOpen
      ? Math.max(0, rainSupply + globalSupply * 0.8 + averageDemandFlow * 3.5)
      : 0;
    state.mainLevel = clamp(
      state.mainLevel - totalSupply * 0.0015 + rainSupply * dt * 0.012,
      intakeGateOpen ? 0.2 : 0.08,
      0.9,
    );

    const drainReturnFlow = drainReturn / dt;
    if (outfallGateOpen) {
      const releaseRate = 0.012 + Math.max(0, state.drainLevel - 0.08) * 0.12;
      state.drainLevel = clamp(
        state.drainLevel + (drainReturnFlow * 0.03 - releaseRate + globalDrainage * 0.015) * dt,
        0.06,
        0.86,
      );
      state.drainFlow = Math.max(
        0,
        drainReturnFlow + Math.max(0, state.drainLevel - 0.08) * 1.4,
      );
    } else {
      state.drainLevel = clamp(
        state.drainLevel + (drainReturnFlow * 0.15 + globalDrainage * 0.02) * dt,
        0.06,
        DRAIN_CAPACITY_LEVEL,
      );
      state.drainFlow = 0;
    }
    state.backpressure = !outfallGateOpen && state.drainLevel >= DRAIN_BACKPRESSURE_LEVEL;
    for (const runtime of Object.values(plotRuntime)) {
      runtime.mainLevel = state.mainLevel;
      runtime.drainLevel = state.drainLevel;
      runtime.sourceFlow = state.sourceFlow;
      runtime.drainFlow = state.drainFlow;
      runtime.intakeGateOpen = state.intakeGateOpen;
      runtime.outfallGateOpen = state.outfallGateOpen;
      runtime.inletBlockedByIntake = !state.intakeGateOpen;
      runtime.outletBlockedByBackpressure = state.backpressure;
    }
    state.lastStepAt += dt;
    return { state, runtime: plotRuntime, deltas };
  }

  function getPlotStatus(plotId) {
    return plotRuntime[plotId] || null;
  }

  return { state, plotRuntime, step, getPlotStatus };
}
