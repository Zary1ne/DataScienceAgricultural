// 用 Blender 导出的 GLB 稻株几何驱动全局实例批次。
// 与 procedural 版保持同一套地块布局、LOD 与可见性语义，但每个生育期/胁迫
// 是一个独立几何体；初始化与生育期切换时按模型重新分配实例区间。

import * as THREE from "three";
import { selectRiceModel } from "./riceModelCatalog.js";
import {
  createBlenderRiceCardMaterial,
  createBlenderRiceMaterial,
} from "./riceMaterial.js";
import { computeWindStrength } from "./weatherState.js";
import {
  MAX_PLANT_COUNT,
  PLANTS_PER_PLOT,
  createPlotPlantLayout,
  createVisibilityMask,
  hash01,
  maturityVisibleCountAt,
} from "./riceBatchMath.js";
import { getRiceDetailProfile } from "./riceInstanceBatches.js";

const STAGE_FALLBACK_PROGRESS = Object.freeze({
  germination: 3,
  seedling: 15,
  tillering: 32,
  jointing: 50,
  heading: 65,
  filling: 80,
  maturity: 92,
});

// 轻度胁迫只做枯黄染色，重度胁迫才切换成胁迫株型；
// 否则默认天气下几乎永远看不到抽穗/成熟模型。
const STRESS_MODEL_GROWTH_RATE_CUTOFF = 50;

const scratchObject = new THREE.Object3D();
const scratchColor = new THREE.Color();
const scratchBase = new THREE.Color();
const white = new THREE.Color(1, 1, 1);
const WARM_TINT = new THREE.Color(1.12, 0.98, 0.66);
const CLUMP_SHADOW_COLOR = 0x142c18;
// Blender 模型按真实株高（成熟期约 0.9m）导出；大田镜头较远，
// 统一放大到演示尺度，保证分蘖后地块呈连续稻浪而不是零星绿点。
const FIELD_MODEL_SCALE = 1.8;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function bushinessAt(progress) {
  const rise = THREE.MathUtils.smoothstep(progress, 18, 32);
  const fall = 1 - THREE.MathUtils.smoothstep(progress, 45, 58);
  return rise * fall;
}

function droopAt(progress) {
  return THREE.MathUtils.smoothstep(progress, 86, 100) * 0.1;
}

function createInstancedAttribute() {
  const attribute = new THREE.InstancedBufferAttribute(
    new Float32Array(MAX_PLANT_COUNT),
    1
  );
  attribute.setUsage(THREE.DynamicDrawUsage);
  return attribute;
}

function createInstanceColors() {
  const colors = new THREE.InstancedBufferAttribute(
    new Float32Array(MAX_PLANT_COUNT * 3).fill(1),
    3
  );
  colors.setUsage(THREE.DynamicDrawUsage);
  return colors;
}

function addRange(attribute, start, count, itemSize) {
  attribute.addUpdateRange(start * itemSize, count * itemSize);
  attribute.needsUpdate = true;
}

/**
 * @param {object} plotStates
 * @param {Array} regions
 * @param {string|null} selectedPlotId
 * @param {Map<string,{geometry:THREE.BufferGeometry,height:number}>} modelSet
 */
export function createBlenderRiceBatches(
  plotStates = {},
  regions = [],
  selectedPlotId = null,
  modelSet
) {
  if (!modelSet || modelSet.size === 0) {
    throw new Error("createBlenderRiceBatches requires a non-empty model set");
  }
  const root = new THREE.Group();
  root.name = "RicePlantBatchesBlender";
  const windUniforms = {
    uTime: { value: 0 },
    uWindSpeed: { value: 0.1 },
  };

  const groups = new Map();
  const ownedGeometries = [];
  const ownedMaterials = [];
  for (const [key, model] of modelSet) {
    const geometry = model.geometry.clone();
    geometry.computeBoundingBox();
    const visible = createInstancedAttribute();
    const phase = createInstancedAttribute();
    const swayAmp = createInstancedAttribute();
    geometry.setAttribute("aVisible", visible);
    geometry.setAttribute("aPhase", phase);
    geometry.setAttribute("aSwayAmp", swayAmp);

    const material = createBlenderRiceMaterial({
      windUniforms,
      map: model.maps?.map || null,
      normalMap: model.maps?.normalMap || null,
      roughnessMap: model.maps?.roughnessMap || null,
    });
    const mesh = new THREE.InstancedMesh(geometry, material, MAX_PLANT_COUNT);
    mesh.instanceColor = createInstanceColors();
    mesh.name = `RiceBatchGLB_${key}`;
    mesh.count = 0;
    mesh.visible = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    root.add(mesh);

    let cards = null;
    if (model.cards) {
      const cardGeometry = model.cards.geometry.clone();
      const cardVisible = createInstancedAttribute();
      const cardPhase = createInstancedAttribute();
      const cardSwayAmp = createInstancedAttribute();
      cardGeometry.setAttribute("aVisible", cardVisible);
      cardGeometry.setAttribute("aPhase", cardPhase);
      cardGeometry.setAttribute("aSwayAmp", cardSwayAmp);
      const cardMaterial = createBlenderRiceCardMaterial({
        map: model.cards.material.map,
        windUniforms,
      });
      const cardMesh = new THREE.InstancedMesh(
        cardGeometry,
        cardMaterial,
        MAX_PLANT_COUNT
      );
      cardMesh.instanceColor = createInstanceColors();
      cardMesh.name = `RiceBatchCards_${key}`;
      cardMesh.count = 0;
      cardMesh.visible = false;
      cardMesh.castShadow = false;
      cardMesh.receiveShadow = false;
      cardMesh.frustumCulled = false;
      cardMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      root.add(cardMesh);
      cards = {
        mesh: cardMesh,
        geometry: cardGeometry,
        material: cardMaterial,
        visible: cardVisible,
        phase: cardPhase,
        swayAmp: cardSwayAmp,
      };
      ownedGeometries.push(cardGeometry);
      ownedMaterials.push(cardMaterial);
    }

    groups.set(key, {
      key,
      mesh,
      geometry,
      material,
      visible,
      phase,
      swayAmp,
      cards,
      cursor: 0,
      height: model.height,
    });
    ownedGeometries.push(geometry);
    ownedMaterials.push(material);
  }

  const plotCount = regions.reduce((total, region) => total + region.cells.length, 0);
  const { nearCount, farCount, midCount, farDistance, midDistance } =
    getRiceDetailProfile(plotCount);
  let lodVisibleCount = nearCount;

  const plots = new Map();
  let plotOrdinal = 0;
  for (const region of regions) {
    for (const cell of region.cells) {
      const layout = createPlotPlantLayout(
        cell.id,
        PLANTS_PER_PLOT,
        cell.widthM,
        cell.depthM
      );
      plots.set(cell.id, {
        id: cell.id,
        config: cell,
        layout,
        worldX: region.originXZ.x + cell.centerXZ.x,
        worldZ: region.originXZ.z + cell.centerXZ.z,
        mudY: cell.elevationM ?? 0,
        modelKey: null,
        slotStart: 0,
        // 根部暗色圆片始终按地块固定槽位，避免近景模型复用 0..140 时互相覆盖
        shadowStart: plotOrdinal * PLANTS_PER_PLOT,
        progress: null,
        colorProgress: null,
        healthPct: null,
        stressed: null,
        visibleCount: null,
        harvest: null,
        mask: null,
      });
      plotOrdinal += 1;
    }
  }

  const clumpShadowGeometry = new THREE.CircleGeometry(0.38, 10);
  clumpShadowGeometry.rotateX(-Math.PI / 2);
  const clumpShadowMaterial = new THREE.MeshBasicMaterial({
    color: CLUMP_SHADOW_COLOR,
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
  });
  const clumpShadows = new THREE.InstancedMesh(
    clumpShadowGeometry,
    clumpShadowMaterial,
    MAX_PLANT_COUNT
  );
  clumpShadows.name = "RiceClumpShadows";
  const shadowInstanceCount = plotOrdinal * PLANTS_PER_PLOT;
  clumpShadows.count = shadowInstanceCount;
  clumpShadows.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  clumpShadows.frustumCulled = false;
  root.add(clumpShadows);

  let harvestAmount = 0;
  let needsRebuild = true;
  let currentCameraDistance = 0;

  function plotProgress(plot) {
    const state = plotStates[plot.id];
    const params = state ? state.params : plot.config.defaultParams;
    return Number.isFinite(state?.physiologicalProgress)
      ? clamp(state.physiologicalProgress, 0, 100)
      : (STAGE_FALLBACK_PROGRESS[params?.growthStage] ?? 32);
  }

  function plotHealth(plot) {
    const state = plotStates[plot.id];
    const params = state ? state.params : plot.config.defaultParams;
    return Number.isFinite(params?.healthPct) ? params.healthPct : 100;
  }

  function plotStress(plot) {
    const state = plotStates[plot.id];
    const health = plotHealth(plot);
    const mild = Boolean(state?.stressed) || health < 35;
    const rate = Number(state?.growthRatePct);
    const severe = Number.isFinite(rate) ? rate < STRESS_MODEL_GROWTH_RATE_CUTOFF : mild;
    return {
      stressed: mild,
      severeStress: mild && severe,
      stressReason: state?.stressReason ?? null,
    };
  }

  function modelKeyForPlot(plot) {
    const { severeStress, stressReason } = plotStress(plot);
    const selection = selectRiceModel({
      progress: plotProgress(plot),
      stressed: severeStress,
      stressReason,
    });
    const baseKey = groups.has(selection.modelKey)
      ? selection.modelKey
      : (groups.has("tillering") ? "tillering" : groups.keys().next().value);
    // 选中地块在近处切中模，其他地块仍用野外低模，控制总面数
    if (
      plot.id === selectedPlotId &&
      currentCameraDistance > 0 &&
      currentCameraDistance < 30
    ) {
      const nearKey = `${baseKey}_near`;
      if (groups.has(nearKey)) return nearKey;
    }
    return baseKey;
  }

  function writeStaticAttributes(plot) {
    const group = groups.get(plot.modelKey);
    if (!group) return;
    const start = plot.slotStart;
    for (const part of [group, group.cards]) {
      if (!part) continue;
      for (let index = 0; index < PLANTS_PER_PLOT; index += 1) {
        const plant = plot.layout[index];
        part.phase.array[start + index] = plant.phase;
        part.swayAmp.array[start + index] = plant.swayAmp;
      }
      addRange(part.phase, start, PLANTS_PER_PLOT, 1);
      addRange(part.swayAmp, start, PLANTS_PER_PLOT, 1);
    }
  }

  function writeClumpShadows(plot) {
    const start = plot.shadowStart;
    for (let index = 0; index < PLANTS_PER_PLOT; index += 1) {
      const plant = plot.layout[index];
      const scale = 0.82 + hash01(plot.id, index, "clump-shadow") * 0.36;
      scratchObject.position.set(
        plot.worldX + plant.x,
        plot.mudY + 0.012,
        plot.worldZ + plant.z
      );
      scratchObject.rotation.set(0, 0, 0);
      scratchObject.scale.set(scale, 1, scale);
      scratchObject.updateMatrix();
      clumpShadows.setMatrixAt(start + index, scratchObject.matrix);
    }
    addRange(clumpShadows.instanceMatrix, start, PLANTS_PER_PLOT, 16);
  }

  function rebuildAllocation(force = false) {
    const keys = new Map();
    let changed = force;
    for (const plot of plots.values()) {
      const key = modelKeyForPlot(plot);
      keys.set(plot.id, key);
      if (plot.modelKey !== key) changed = true;
    }
    if (!changed) return false;

    for (const group of groups.values()) group.cursor = 0;
    for (const plot of plots.values()) {
      const key = keys.get(plot.id);
      const group = groups.get(key);
      plot.modelKey = key;
      plot.slotStart = group.cursor;
      group.cursor += PLANTS_PER_PLOT;
    }
    for (const group of groups.values()) {
      group.mesh.count = group.cursor;
      group.mesh.visible = group.cursor > 0;
      if (group.cards) {
        group.cards.mesh.count = group.cursor;
        group.cards.mesh.visible = group.cursor > 0;
      }
    }
    for (const plot of plots.values()) {
      writeStaticAttributes(plot);
      writeClumpShadows(plot);
      updatePlot(plot, true, true);
    }
    return true;
  }

  function updatePlot(plot, force = false, skipModelCheck = false) {
    const state = plotStates[plot.id];
    const params = state ? state.params : plot.config.defaultParams;
    const selected = plot.id === selectedPlotId;
    const progress = plotProgress(plot);
    const healthPct = plotHealth(plot);
    const { stressed } = plotStress(plot);

    if (!skipModelCheck) {
      const key = modelKeyForPlot(plot);
      if (key !== plot.modelKey) {
        needsRebuild = true;
        return;
      }
    }

    const group = groups.get(plot.modelKey);
    if (!group) return;

    const baseVisibleCount = selected ? PLANTS_PER_PLOT : lodVisibleCount;
    const visibleCount = maturityVisibleCountAt(baseVisibleCount, progress);
    const harvestStep = Math.round(harvestAmount * 20) / 20;

    const matrixChanged =
      force ||
      plot.progress == null ||
      Math.abs(plot.progress - progress) >= 0.8 ||
      plot.stressed !== stressed ||
      plot.harvest !== harvestStep ||
      plot.visibleCount !== visibleCount;
    const colorChanged =
      force ||
      plot.colorProgress == null ||
      Math.abs(plot.colorProgress - progress) >= 2 ||
      plot.stressed !== stressed ||
      (plot.healthPct != null && Math.abs(plot.healthPct - healthPct) >= 0.5);
    const visibilityChanged =
      force ||
      plot.visibleCount !== visibleCount ||
      plot.layoutVisibleCount !== visibleCount;
    if (!matrixChanged && !colorChanged && !visibilityChanged) return;

    if (visibilityChanged) {
      plot.mask = createVisibilityMask(plot.id, visibleCount);
    }

    if (matrixChanged) {
      const heightScale =
        FIELD_MODEL_SCALE * (1 - 0.82 * harvestStep) * (stressed ? 0.94 : 1);
      const bush = bushinessAt(progress);
      const droop = droopAt(progress) * (stressed ? 1.4 : 1);
      for (let index = 0; index < PLANTS_PER_PLOT; index += 1) {
        if (plot.mask && plot.mask[index] !== 1) continue;
        const plant = plot.layout[index];
        scratchObject.position.set(
          plot.worldX + plant.x,
          plot.mudY + 0.015,
          plot.worldZ + plant.z
        );
        scratchObject.rotation.set(
          plant.tiltX * (1 + bush * 0.5) + droop * Math.sin(plant.yaw),
          plant.yaw,
          plant.tiltZ * (1 + bush * 0.5) + droop * Math.cos(plant.yaw)
        );
        const widthScale =
          FIELD_MODEL_SCALE * (1.02 + plant.height * 0.14) * (1 + bush * 0.16);
        scratchObject.scale.set(
          widthScale,
          plant.height * heightScale,
          widthScale
        );
        scratchObject.updateMatrix();
        group.mesh.setMatrixAt(plot.slotStart + index, scratchObject.matrix);
        if (group.cards) {
          group.cards.mesh.setMatrixAt(plot.slotStart + index, scratchObject.matrix);
        }
      }
      addRange(group.mesh.instanceMatrix, plot.slotStart, PLANTS_PER_PLOT, 16);
      if (group.cards) {
        addRange(group.cards.mesh.instanceMatrix, plot.slotStart, PLANTS_PER_PLOT, 16);
      }
    }

    if (colorChanged) {
      const stressModel = group.key !== selectStageOnly(progress).modelKey;
      const dryAmount = stressModel
        ? 0
        : clamp((1 - healthPct / 100) * 0.5 + (stressed ? 0.22 : 0), 0, 0.7);
      scratchBase.copy(white).lerp(WARM_TINT, dryAmount);
      for (let index = 0; index < PLANTS_PER_PLOT; index += 1) {
        const variation = 0.96 + hash01(plot.id, index, "color") * 0.08;
        scratchColor.copy(scratchBase).multiplyScalar(variation);
        group.mesh.setColorAt(plot.slotStart + index, scratchColor);
        if (group.cards) {
          group.cards.mesh.setColorAt(plot.slotStart + index, scratchColor);
        }
      }
      addRange(group.mesh.instanceColor, plot.slotStart, PLANTS_PER_PLOT, 3);
      if (group.cards) {
        addRange(group.cards.mesh.instanceColor, plot.slotStart, PLANTS_PER_PLOT, 3);
      }
      plot.colorProgress = progress;
      plot.healthPct = healthPct;
      plot.stressed = stressed;
    }

    if (visibilityChanged) {
      for (const part of [group, group.cards]) {
        if (!part) continue;
        for (let index = 0; index < PLANTS_PER_PLOT; index += 1) {
          part.visible.array[plot.slotStart + index] =
            plot.mask && plot.mask[index] === 1 ? 1 : 0;
        }
        addRange(part.visible, plot.slotStart, PLANTS_PER_PLOT, 1);
      }
      plot.layoutVisibleCount = visibleCount;
    }

    plot.progress = progress;
    plot.visibleCount = visibleCount;
    plot.harvest = harvestStep;
  }

  function update(
    time,
    weatherSnapshot,
    nextSelectedPlotId = selectedPlotId,
    cameraDistance = 0,
    nextHarvestAmount = 0
  ) {
    selectedPlotId = nextSelectedPlotId;
    currentCameraDistance = Number(cameraDistance) || 0;
    harvestAmount = clamp(Number(nextHarvestAmount) || 0, 0, 1);
    const nextLod =
      cameraDistance > farDistance
        ? farCount
        : cameraDistance > midDistance
          ? midCount
          : nearCount;
    if (nextLod !== lodVisibleCount) {
      lodVisibleCount = nextLod;
      for (const plot of plots.values()) plot.visibleCount = null;
    }
    if (needsRebuild) {
      needsRebuild = false;
      rebuildAllocation(false);
    }
    clumpShadows.visible = cameraDistance <= midDistance;
    windUniforms.uTime.value = time;
    const snapshot =
      typeof weatherSnapshot === "string"
        ? { wind: weatherSnapshot === "sunny" ? 1 : weatherSnapshot === "cloudy" ? 2 : weatherSnapshot === "rain" ? 3 : 12 }
        : weatherSnapshot;
    windUniforms.uWindSpeed.value = computeWindStrength(snapshot);
    for (const plot of plots.values()) updatePlot(plot);
  }

  function setGlobalInstanceLimit(count) {
    if (!Number.isInteger(count) || count < 0 || count > MAX_PLANT_COUNT) {
      throw new RangeError(
        `Global instance limit must be from 0 to ${MAX_PLANT_COUNT}`
      );
    }
    // 根影使用固定的地块槽位，不能绘制尚未写入的容量实例。
    clumpShadows.count = Math.min(count, shadowInstanceCount);
  }

  function dispose() {
    for (const group of groups.values()) {
      group.mesh.dispose();
      if (group.cards) group.cards.mesh.dispose();
    }
    for (const geometry of ownedGeometries) geometry.dispose();
    for (const material of ownedMaterials) material.dispose();
    clumpShadows.dispose();
    clumpShadowGeometry.dispose();
    clumpShadowMaterial.dispose();
    root.clear();
  }

  rebuildAllocation(true);

  return { root, groups, plots, update, setGlobalInstanceLimit, dispose };
}

function selectStageOnly(progress) {
  return selectRiceModel({ progress, stressed: false, stressReason: null });
}
