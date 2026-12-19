import * as THREE from "three";
import { PLAIN_REGION_CONFIG } from './regionConfigs.ts';
import { createRiceInstanceBatches } from "./riceInstanceBatches.js";
import { createBlenderRiceBatches } from "./blenderRiceBatches.js";
import { getRiceModelSet, onRiceModelsReady } from "./riceModelLoader.js";
import {
  PLANTS_PER_PLOT,
  createPlotPlantLayout,
  getRicePartVisibility,
  maturityCompactAt,
  riceHeightScaleAt,
} from "./riceBatchMath.js";
import {
  ProceduralRiceFactory,
  PROCEDURAL_RICE_MODEL_KEY,
} from "./proceduralRiceFactory.js";
import {
  createFarmComponentVisual,
  disposeFarmComponentVisual,
  setFarmComponentVisualEnabled,
} from "./farmComponentVisualFactory.js";
import { ZERO_COMPONENT_EFFECTS } from "./farmComponentRates.js";
import { GLOBAL_PLOT_ID } from "./farmComponents.js";
import { getSoilRegionProfile } from "./soilProfiles.js";
import {
  getSoilGlbModelConfig,
  instantiateSoilGlbLayers,
  loadSoilDetailSource,
} from "./soilModelLoader.js";
import { applyHydraulicHumidityFeedback } from "./plotSimulation.js";
import { buildHydrologyNetwork } from "./hydrology.js";
import { createHydraulicSystem } from "./hydrologySimulation.js";
import {
  constrainGlobalPlacement,
  globalDeviceRotation,
  isGlobalPlacementAllowed,
} from "./globalPlacement.js";
import {
  createPaddyWaterMaterial,
  smoothRippleFlow,
  updatePaddyWaterMaterial,
} from "./paddyWater.js";

const MUD_LAYER_DEPTH_M = 0.4;
const SELECTION_RING_CLEARANCE_M = 0.02;
const LEVEE_HEIGHT_M = 0.5;
const BUND_TOP_RATIO = 0.62;
const PADDY_WATER_SURFACE_OFFSET_M = 0.012;

function addMesh(parent, geometry, material, x, y, z) {
  const object = new THREE.Mesh(geometry, material);
  object.position.set(x, y, z);
  object.castShadow = false;
  object.receiveShadow = false;
  parent.add(object);
  return object;
}

function createBundGeometry() {
  const bottom = 0.5;
  const top = bottom * BUND_TOP_RATIO;
  const positions = [
    -bottom, 0, -0.5, bottom, 0, -0.5, top, 1, -0.5, -top, 1, -0.5,
    -bottom, 0, 0.5, bottom, 0, 0.5, top, 1, 0.5, -top, 1, 0.5,
  ];
  const indices = [
    0, 1, 2, 0, 2, 3,
    5, 4, 7, 5, 7, 6,
    3, 2, 6, 3, 6, 7,
    4, 0, 3, 4, 3, 7,
    1, 5, 6, 1, 6, 2,
    0, 4, 5, 0, 5, 1,
  ];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function collectBundSegments(region) {
  const edgeMap = new Map();
  const quantize = (value) => Math.round(value * 1000) / 1000;
  const addEdge = (axis, fixed, start, end, elevationM) => {
    const a = quantize(Math.min(start, end));
    const b = quantize(Math.max(start, end));
    if (b - a < 0.01) return;
    const f = quantize(fixed);
    const key = `${axis}:${f}:${a}:${b}`;
    const existing = edgeMap.get(key);
    if (existing) {
      existing.elevations.push(elevationM);
      return;
    }
    edgeMap.set(key, { axis, fixed: f, start: a, end: b, elevations: [elevationM] });
  };

  for (const cell of region.cells) {
    const elevationM = Number(cell.elevationM) || 0;
    const x0 = cell.centerXZ.x - cell.widthM / 2;
    const x1 = cell.centerXZ.x + cell.widthM / 2;
    const z0 = cell.centerXZ.z - cell.depthM / 2;
    const z1 = cell.centerXZ.z + cell.depthM / 2;
    addEdge('x', z0, x0, x1, elevationM);
    addEdge('x', z1, x0, x1, elevationM);
    addEdge('z', x0, z0, z1, elevationM);
    addEdge('z', x1, z0, z1, elevationM);
  }

  return [...edgeMap.values()].map((edge) => ({
    axis: edge.axis,
    fixed: edge.fixed,
    start: edge.start,
    end: edge.end,
    elevationM: Math.max(...edge.elevations),
  }));
}

function addBundNetwork(regionRoot, region, resources) {
  const segments = collectBundSegments(region);
  if (!segments.length) return;
  const bundWidthM = Math.max(0.65, Number(region.leveeWidthM) || 1);
  const earthGeometry = createBundGeometry();
  const grassGeometry = new THREE.BoxGeometry(1, 1, 1);
  const earthMaterial = new THREE.MeshLambertMaterial({ color: 0x6b5b3f });
  const grassMaterial = new THREE.MeshLambertMaterial({ color: 0x536d38 });
  const earth = new THREE.InstancedMesh(earthGeometry, earthMaterial, segments.length);
  const grass = new THREE.InstancedMesh(grassGeometry, grassMaterial, segments.length);
  const scratch = new THREE.Object3D();

  segments.forEach((segment, index) => {
    const length = segment.end - segment.start;
    const midpoint = (segment.start + segment.end) / 2;
    const x = segment.axis === 'z' ? segment.fixed : midpoint;
    const z = segment.axis === 'x' ? segment.fixed : midpoint;
    scratch.position.set(x, segment.elevationM - 0.03, z);
    scratch.rotation.set(0, segment.axis === 'x' ? Math.PI / 2 : 0, 0);
    scratch.scale.set(bundWidthM, LEVEE_HEIGHT_M, length + bundWidthM * 0.04);
    scratch.updateMatrix();
    earth.setMatrixAt(index, scratch.matrix);

    scratch.position.set(x, segment.elevationM + LEVEE_HEIGHT_M - 0.015, z);
    scratch.scale.set(bundWidthM * BUND_TOP_RATIO, 0.055, length * 0.97);
    scratch.updateMatrix();
    grass.setMatrixAt(index, scratch.matrix);
  });

  earth.instanceMatrix.needsUpdate = true;
  grass.instanceMatrix.needsUpdate = true;
  earth.name = `${region.rootName}_BundEarth`;
  grass.name = `${region.rootName}_BundGrass`;
  regionRoot.add(earth, grass);
  resources.geometries.add(earthGeometry);
  resources.geometries.add(grassGeometry);
  resources.materials.add(earthMaterial);
  resources.materials.add(grassMaterial);
  resources.instanced.add(earth);
  resources.instanced.add(grass);
}

const SITE_PAD_TOP_OFFSET_M = -0.08;
const SITE_PAD_THICKNESS_M = 0.9;
const SITE_PAD_MARGIN_X_M = 16;
const SITE_PAD_MARGIN_Z_M = 12.5;

function addSitePadRing(regionRoot, region, resources) {
  if (!region.cells.length) return null;
  const field = {
    minX: Math.min(...region.cells.map((cell) => cell.centerXZ.x - cell.widthM / 2)),
    maxX: Math.max(...region.cells.map((cell) => cell.centerXZ.x + cell.widthM / 2)),
    minZ: Math.min(...region.cells.map((cell) => cell.centerXZ.z - cell.depthM / 2)),
    maxZ: Math.max(...region.cells.map((cell) => cell.centerXZ.z + cell.depthM / 2)),
  };
  const pad = {
    minX: field.minX - SITE_PAD_MARGIN_X_M,
    maxX: field.maxX + SITE_PAD_MARGIN_X_M,
    minZ: field.minZ - SITE_PAD_MARGIN_Z_M,
    maxZ: field.maxZ + SITE_PAD_MARGIN_Z_M,
  };
  const topY = Math.min(...region.cells.map((cell) => Number(cell.elevationM) || 0)) + SITE_PAD_TOP_OFFSET_M;
  const sideMaterial = new THREE.MeshLambertMaterial({ color: 0x574735 });
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  resources.geometries.add(geometry);
  resources.materials.add(sideMaterial);

  const segments = [
    {
      name: "west",
      centerX: (pad.minX + field.minX) / 2,
      centerZ: (pad.minZ + pad.maxZ) / 2,
      width: field.minX - pad.minX,
      depth: pad.maxZ - pad.minZ,
    },
    {
      name: "east",
      centerX: (field.maxX + pad.maxX) / 2,
      centerZ: (pad.minZ + pad.maxZ) / 2,
      width: pad.maxX - field.maxX,
      depth: pad.maxZ - pad.minZ,
    },
    {
      name: "north",
      centerX: (field.minX + field.maxX) / 2,
      centerZ: (pad.minZ + field.minZ) / 2,
      width: field.maxX - field.minX,
      depth: field.minZ - pad.minZ,
    },
    {
      name: "south",
      centerX: (field.minX + field.maxX) / 2,
      centerZ: (field.maxZ + pad.maxZ) / 2,
      width: field.maxX - field.minX,
      depth: pad.maxZ - field.maxZ,
    },
  ].filter((segment) => segment.width > 0.1 && segment.depth > 0.1);

  const meshes = segments.map((segment) => {
    const topTexture = createGrassTexture(
      Math.max(2, segment.width / 9),
      Math.max(2, segment.depth / 9),
    );
    const topMaterial = new THREE.MeshLambertMaterial({ map: topTexture });
    const materials = [
      sideMaterial,
      sideMaterial,
      topMaterial,
      sideMaterial,
      sideMaterial,
      sideMaterial,
    ];
    const mesh = new THREE.Mesh(geometry, materials);
    mesh.name = `${region.rootName}_SitePad_${segment.name}`;
    mesh.position.set(
      segment.centerX,
      topY - SITE_PAD_THICKNESS_M / 2,
      segment.centerZ,
    );
    mesh.scale.set(segment.width, SITE_PAD_THICKNESS_M, segment.depth);
    mesh.userData.isSitePad = true;
    mesh.userData.groundY = topY;
    mesh.userData.sitePadBounds = {
      minX: segment.centerX - segment.width / 2,
      maxX: segment.centerX + segment.width / 2,
      minZ: segment.centerZ - segment.depth / 2,
      maxZ: segment.centerZ + segment.depth / 2,
    };
    regionRoot.add(mesh);
    resources.materials.add(topMaterial);
    resources.textures.add(topTexture);
    return mesh;
  });

  return { meshes, bounds: pad, topY };
}

function addCanalSegment(parent, resources, options) {
  const {
    x, z, axis, length, width, elevationM, boxGeometry, waterGeometry,
    waterMaterial, bankMaterial, bedMaterial, flowDirection = 1, flowColor = 0xb7efe8,
  } = options;
  const group = new THREE.Group();
  group.name = 'IrrigationCanal';
  group.position.set(x, elevationM, z);
  group.rotation.y = axis === 'x' ? Math.PI / 2 : 0;

  const bed = addMesh(group, boxGeometry, bedMaterial, 0, -0.19, 0);
  bed.scale.set(width, 0.16, length + width * 0.4);
  for (const side of [-1, 1]) {
    const bank = addMesh(group, boxGeometry, bankMaterial, side * width * 0.43, -0.055, 0);
    bank.scale.set(width * 0.22, 0.22, length + width * 0.5);
  }
  const water = addMesh(group, waterGeometry, waterMaterial, 0, -0.035, 0);
  water.scale.set(width * 0.62, 1, length * 0.985);
  water.renderOrder = 1;

  const flowGeometry = new THREE.PlaneGeometry(0.18, 0.44);
  flowGeometry.rotateX(-Math.PI / 2);
  const flowMaterial = new THREE.MeshBasicMaterial({
    color: flowColor,
    transparent: true,
    opacity: 0.7,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const flowCount = Math.max(3, Math.min(10, Math.round(length / 6)));
  const flowMarkers = new THREE.InstancedMesh(flowGeometry, flowMaterial, flowCount);
  flowMarkers.name = 'CanalFlowMarkers';
  flowMarkers.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  flowMarkers.frustumCulled = false;
  flowMarkers.visible = false;
  group.add(flowMarkers);
  resources.geometries.add(flowGeometry);
  resources.materials.add(flowMaterial);
  resources.instanced.add(flowMarkers);

  parent.add(group);
  return {
    group,
    water,
    flowMarkers,
    flowCount,
    flowLength: length,
    flowDirection,
    flowPhase: ((length * 0.17 + width * 1.3) % 1 + 1) % 1,
  };
}

function addCanalEndpointGate(parent, resources, point, width, color, name) {
  const group = new THREE.Group();
  group.name = name;
  group.position.set(point.x, point.elevationM || 0, point.z);

  const concreteMaterial = new THREE.MeshLambertMaterial({ color: 0x777668 });
  const gateMaterial = new THREE.MeshLambertMaterial({
    color,
    emissive: 0x000000,
    emissiveIntensity: 0.8,
  });
  const endpointGeometry = new THREE.BoxGeometry(1, 1, 1);
  for (const side of [-1, 1]) {
    const pillar = addMesh(group, endpointGeometry, concreteMaterial, side * width * 0.56, 0.2, 0);
    pillar.scale.set(0.14, 0.52, 0.34);
  }
  const beam = addMesh(group, endpointGeometry, concreteMaterial, 0, 0.46, 0);
  beam.scale.set(width * 1.26, 0.12, 0.34);
  const gate = addMesh(group, endpointGeometry, gateMaterial, 0, 0.12, 0);
  gate.scale.set(width * 0.82, 0.3, 0.08);
  parent.add(group);
  resources.geometries.add(endpointGeometry);
  resources.materials.add(concreteMaterial);
  resources.materials.add(gateMaterial);
  return { group, gate, material: gateMaterial };
}

const OUTFALL_FLOW_VERTEX = `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const OUTFALL_FLOW_FRAGMENT = `
  uniform float uTime;
  uniform float uIntensity;
  uniform vec3 uColor;
  varying vec2 vUv;

  void main() {
    float wave = sin(vUv.y * 34.0 - uTime * 12.0 + sin(vUv.x * 15.0 + uTime * 1.8) * 1.3) * 0.5 + 0.5;
    float edge = smoothstep(0.0, 0.06, vUv.x) * (1.0 - smoothstep(0.94, 1.0, vUv.x));
    float alpha = (0.2 + wave * 0.62) * edge * uIntensity;
    vec3 color = mix(uColor * 0.55, min(vec3(1.0), uColor * 1.35), wave);
    gl_FragColor = vec4(color, alpha);
  }
`;

function addOutfallFlowVisual(group, resources, width) {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uIntensity: { value: 0 },
      uColor: { value: new THREE.Color(0xe3b05f) },
    },
    vertexShader: OUTFALL_FLOW_VERTEX,
    fragmentShader: OUTFALL_FLOW_FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const ribbonGeometry = new THREE.PlaneGeometry(width * 0.72, 1.15, 1, 8);
  ribbonGeometry.rotateX(-Math.PI / 2);
  const ribbon = new THREE.Mesh(ribbonGeometry, material);
  ribbon.position.set(0, 0.09, 0.62);
  ribbon.renderOrder = 2;

  const fallGeometry = new THREE.PlaneGeometry(width * 0.72, 0.62, 1, 8);
  const fall = new THREE.Mesh(fallGeometry, material);
  fall.position.set(0, -0.18, 1.17);
  fall.renderOrder = 2;
  fall.visible = false;

  const meshes = [ribbon, fall];
  meshes.forEach((mesh) => {
    mesh.visible = false;
    mesh.frustumCulled = false;
    group.add(mesh);
  });
  resources.geometries.add(ribbonGeometry);
  resources.geometries.add(fallGeometry);
  resources.materials.add(material);

  return {
    material,
    meshes,
    update(time, active, intensity = 1) {
      const visible = Boolean(active);
      const strength = THREE.MathUtils.clamp(Number(intensity) || 0, 0, 1);
      meshes.forEach((mesh) => {
        mesh.visible = visible;
      });
      if (!visible) return;
      material.uniforms.uTime.value = time;
      material.uniforms.uIntensity.value = 0.35 + strength * 0.65;
      fall.scale.y = 0.9 + Math.sin(time * 5.4) * 0.08;
    },
  };
}

function addHydrologyVisuals(
  regionRoot,
  region,
  network,
  resources,
  waterMaterial,
  boxGeometry,
  waterGeometry,
  infrastructureRegistry,
  infrastructurePickables,
) {
  if (!network?.mainCanal || !network?.drainCanal) return;
  const bedMaterial = new THREE.MeshLambertMaterial({ color: 0x4b4435 });
  const bankMaterial = new THREE.MeshLambertMaterial({ color: 0x75684a });
  resources.materials.add(bedMaterial);
  resources.materials.add(bankMaterial);

  const main = network.mainCanal;
  const mainVisual = addCanalSegment(regionRoot, resources, {
    x: main.x,
    z: (main.zStart + main.zEnd) / 2,
    axis: 'z',
    length: main.zEnd - main.zStart,
    width: main.widthM,
    elevationM: main.elevationM,
    boxGeometry,
    waterGeometry,
    waterMaterial,
    bedMaterial,
    bankMaterial,
    flowDirection: -1,
  });
  const drain = network.drainCanal;
  const drainVisual = addCanalSegment(regionRoot, resources, {
    x: drain.x,
    z: (drain.zStart + drain.zEnd) / 2,
    axis: 'z',
    length: drain.zEnd - drain.zStart,
    width: drain.widthM,
    elevationM: drain.elevationM,
    boxGeometry,
    waterGeometry,
    waterMaterial,
    bedMaterial,
    bankMaterial,
    flowDirection: 1,
    flowColor: 0xe3b05f,
  });
  const sourceEndpoint = addCanalEndpointGate(
    regionRoot,
    resources,
    network.source,
    main.widthM,
    0x58c7bd,
    `${region.rootName}_SourceIntake`,
  );
  const outfallEndpoint = addCanalEndpointGate(
    regionRoot,
    resources,
    network.outfall,
    drain.widthM,
    0xd7a14e,
    `${region.rootName}_OutfallGate`,
  );
  const outfallFlow = addOutfallFlowVisual(
    outfallEndpoint.group,
    resources,
    drain.widthM,
  );
  const sourceInfrastructureId = `${region.id}:source-intake`;
  const outfallInfrastructureId = `${region.id}:outfall-gate`;
  sourceEndpoint.group.userData.infrastructureId = sourceInfrastructureId;
  outfallEndpoint.group.userData.infrastructureId = outfallInfrastructureId;
  infrastructureRegistry.set(sourceInfrastructureId, {
    id: sourceInfrastructureId,
    kind: 'source-intake',
    regionId: region.id,
  });
  infrastructureRegistry.set(outfallInfrastructureId, {
    id: outfallInfrastructureId,
    kind: 'outfall-gate',
    regionId: region.id,
  });
  infrastructurePickables.push(sourceEndpoint.group, outfallEndpoint.group);

  const branchVisuals = [];
  for (const branch of network.branches) {
    const length = Math.max(0.5, Math.abs(branch.to.x - branch.from.x));
    const visual = addCanalSegment(regionRoot, resources, {
      x: (branch.from.x + branch.to.x) / 2,
      z: branch.to.z,
      axis: 'x',
      length,
      width: branch.widthM,
      elevationM: branch.elevationM,
      boxGeometry,
      waterGeometry,
      waterMaterial,
      bedMaterial,
      bankMaterial,
      flowDirection: 1,
    });
    branchVisuals.push({ row: String(branch.row), ...visual });
  }

  const gateGeometry = new THREE.BoxGeometry(1, 1, 1);
  const gateMaterial = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const gates = new THREE.InstancedMesh(gateGeometry, gateMaterial, region.cells.length * 2);
  const scratch = new THREE.Object3D();
  const gateEntries = [];
  const gateInstanceIds = [];
  let gateIndex = 0;
  for (const cell of region.cells) {
    const y = (Number(cell.elevationM) || 0) + LEVEE_HEIGHT_M * 0.52;
    const entries = { plotId: cell.id, inletIndex: gateIndex, outletIndex: gateIndex + 1 };
    for (const [side, gate] of [[-1, 'inlet'], [1, 'outlet']]) {
      scratch.position.set(cell.centerXZ.x + side * cell.widthM / 2, y, cell.centerXZ.z);
      scratch.rotation.set(0, 0, 0);
      scratch.scale.set(0.2, 0.28, 0.62);
      scratch.updateMatrix();
      gates.setMatrixAt(gateIndex, scratch.matrix);
      const infrastructureId = `${cell.id}:${gate}`;
      gateInstanceIds[gateIndex] = infrastructureId;
      infrastructureRegistry.set(infrastructureId, {
        id: infrastructureId,
        kind: 'plot-gate',
        gate,
        regionId: region.id,
        plotId: cell.id,
        plotName: cell.displayName || `${region.name} ${cell.row}行${cell.column}列`,
        row: cell.row,
        column: cell.column,
      });
      gateIndex += 1;
    }
    gateEntries.push(entries);
  }
  gates.instanceMatrix.needsUpdate = true;
  gates.name = `${region.rootName}_WaterGates`;
  gates.userData.infrastructureInstanceIds = gateInstanceIds;
  regionRoot.add(gates);
  infrastructurePickables.push(gates);
  resources.geometries.add(gateGeometry);
  resources.materials.add(gateMaterial);
  resources.instanced.add(gates);
  return {
    mainVisual,
    drainVisual,
    outfallFlow,
    mainWater: mainVisual.water,
    drainWater: drainVisual.water,
    branches: branchVisuals,
    gates,
    gateEntries: gateEntries,
    sourceEndpoint,
    outfallEndpoint,
  };
}

function buildRegion(
  root,
  region,
  plotStates,
  registry,
  pickables,
  resources,
  infrastructureRegistry,
  infrastructurePickables,
  previewMode = false,
  showTerrainDecor = true,
  waterDetailMode = 'high',
) {
  const regionRoot = new THREE.Group();
  regionRoot.name = region.rootName;
  regionRoot.position.set(region.originXZ.x, 0, region.originXZ.z);
  root.add(regionRoot);
  const hydrology = buildHydrologyNetwork(region);

  const mudMaterial = new THREE.MeshLambertMaterial({
    color: 0x403126,
  });
  const waterMaterial = createPaddyWaterMaterial();
  const plotWaterMaterial = createPaddyWaterMaterial({ detail: waterDetailMode });
  resources.materials.add(mudMaterial);
  resources.materials.add(waterMaterial);
  resources.materials.add(plotWaterMaterial);

  const mudGeometry = new THREE.BoxGeometry(1, MUD_LAYER_DEPTH_M, 1);
  const waterGeometry = new THREE.PlaneGeometry(1, 1, 12, 12);
  waterGeometry.rotateX(-Math.PI / 2);
  const canalBoxGeometry = new THREE.BoxGeometry(1, 1, 1);
  const inletJetGeometry = new THREE.CylinderGeometry(0.055, 0.14, 0.68, 8, 1, true);
  const inletRippleGeometry = new THREE.RingGeometry(0.1, 0.34, 22);
  const outletRippleGeometry = new THREE.RingGeometry(0.12, 0.36, 24, 1, 0, Math.PI * 1.55);
  inletRippleGeometry.rotateX(-Math.PI / 2);
  outletRippleGeometry.rotateX(-Math.PI / 2);
  const inletJetMaterial = new THREE.MeshBasicMaterial({
    color: 0x8ce9de,
    transparent: true,
    opacity: 0.68,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
  const inletRippleMaterial = new THREE.MeshBasicMaterial({
    color: 0x7fe4d9,
    transparent: true,
    opacity: 0.5,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  const outletRippleMaterial = new THREE.MeshBasicMaterial({
    color: 0xe2b365,
    transparent: true,
    opacity: 0.46,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: false,
  });
  resources.geometries.add(mudGeometry);
  resources.geometries.add(waterGeometry);
  resources.geometries.add(canalBoxGeometry);
  resources.geometries.add(inletJetGeometry);
  resources.geometries.add(inletRippleGeometry);
  resources.geometries.add(outletRippleGeometry);
  resources.materials.add(inletJetMaterial);
  resources.materials.add(inletRippleMaterial);
  resources.materials.add(outletRippleMaterial);

  const scratchObject = new THREE.Object3D();
  const mudInstances = new THREE.InstancedMesh(mudGeometry, mudMaterial, region.cells.length);
  mudInstances.name = `${region.rootName}_MudInstances`;
  mudInstances.castShadow = false;
  mudInstances.receiveShadow = false;
  mudInstances.instanceMatrix.setUsage(THREE.StaticDrawUsage);
  resources.instanced.add(mudInstances);
  let mudIndex = 0;

  region.cells.forEach((cell) => {
    const mudY = cell.elevationM ?? 0;
    const state = plotStates[cell.id];
    const params = state ? state.params : cell.defaultParams;
    const plotGroup = new THREE.Group();
    plotGroup.name = cell.id;
    plotGroup.position.set(cell.centerXZ.x, mudY, cell.centerXZ.z);
    plotGroup.userData.plotId = cell.id;
    regionRoot.add(plotGroup);

    scratchObject.position.set(cell.centerXZ.x, mudY - MUD_LAYER_DEPTH_M / 2, cell.centerXZ.z);
    scratchObject.rotation.set(0, 0, 0);
    scratchObject.scale.set(cell.widthM, 1, cell.depthM);
    scratchObject.updateMatrix();
    mudInstances.setMatrixAt(mudIndex, scratchObject.matrix);
    mudIndex += 1;

    // The plot group's Y is the mud surface, so world water Y is mud Y plus waterLevelCm / 100.
    const waterY = params.waterLevelCm / 100 + PADDY_WATER_SURFACE_OFFSET_M;
    const waterPhase = (Number(cell.row) * 0.73 + Number(cell.column) * 1.17) % (Math.PI * 2);
    const water = addMesh(plotGroup, waterGeometry, plotWaterMaterial, 0, waterY, 0);
    water.userData.renderPhase = waterPhase;
    water.userData.renderWaveScale = 0.82 + ((Number(cell.row) + Number(cell.column)) % 5) * 0.055;
    water.userData.inletFlowVisual = 0;
    water.userData.outletFlowVisual = 0;
    water.onBeforeRender = (_renderer, _scene, _camera, _geometry, material) => {
      const uniforms = material.userData.waterUniforms;
      if (!uniforms) return;
      uniforms.uPhase.value = water.userData.renderPhase;
      uniforms.uWaveScale.value = water.userData.renderWaveScale;
      uniforms.uInletFlow.value = water.userData.inletFlowVisual;
      uniforms.uOutletFlow.value = water.userData.outletFlowVisual;
    };
    const waterInset = Math.max(0.24, (Number(region.leveeWidthM) || 1) * 0.44);
    water.scale.set(
      Math.max(1, cell.widthM - waterInset * 2),
      1,
      Math.max(1, cell.depthM - waterInset * 2),
    );
    water.userData.objectId = cell.id;
    pickables.push(water);

    const inletJet = addMesh(
      plotGroup,
      inletJetGeometry,
      inletJetMaterial,
      -cell.widthM / 2 + 0.34,
      waterY + 0.28,
      0,
    );
    inletJet.rotation.z = -0.2;
    inletJet.visible = false;
    const inletRipple = addMesh(
      plotGroup,
      inletRippleGeometry,
      inletRippleMaterial,
      -cell.widthM / 2 + 0.5,
      waterY + 0.004,
      0,
    );
    inletRipple.visible = false;
    inletRipple.renderOrder = 2;
    const outletVortex = addMesh(
      plotGroup,
      outletRippleGeometry,
      outletRippleMaterial,
      cell.widthM / 2 - 0.5,
      waterY + 0.004,
      0,
    );
    outletVortex.visible = false;
    outletVortex.renderOrder = 2;

    const metrics = [
      { label: "水位", value: params.waterLevelCm, unit: "cm" },
      { label: "CO₂", value: params.co2Ppm, unit: "ppm" },
      { label: "温度", value: params.temperatureC, unit: "°C" },
      { label: "湿度", value: params.humidityPct, unit: "%" },
      { label: "光照", value: params.lightLux, unit: "lux" },
      { label: "生长阶段", value: params.growthStage, unit: "" },
      { label: "健康值", value: params.healthPct, unit: "%" },
    ];

    registry.set(cell.id, {
      group: plotGroup,
      top: waterY + SELECTION_RING_CLEARANCE_M,
      waterMesh: water,
      waterMaterial: plotWaterMaterial,
      inletJet,
      inletRipple,
      outletVortex,
      waterFlow: null,
      targetWaterY: waterY,   // P4: 目标水位，用于 lerp 平滑过渡
      meta: {
        id: cell.id,
        name: cell.displayName || `${region.name} ${cell.row}行${cell.column}格`,
        type: "plot",
        regionId: region.id,
        row: cell.row,
        column: cell.column,
        widthM: cell.widthM,
        depthM: cell.depthM,
        elevationM: mudY,
        status: "normal",
        desc: "独立参数容器；当前显示初始化演示值。",
        mudElevationM: mudY,
        plantCountTarget: cell.plantCountTarget,
        plantModelKey: cell.plantModelKey,
        metrics,
        waterSupply: hydrology.plotConnections[cell.id] || null,
      },
    });
  });
  mudInstances.instanceMatrix.needsUpdate = true;
  regionRoot.add(mudInstances);

  addBundNetwork(regionRoot, region, resources);
  const sitePad = addSitePadRing(regionRoot, region, resources);
  const hydraulicVisuals = addHydrologyVisuals(
    regionRoot,
    region,
    hydrology,
    resources,
    waterMaterial,
    canalBoxGeometry,
    waterGeometry,
    infrastructureRegistry,
    infrastructurePickables,
  );
  if (!previewMode && showTerrainDecor) buildTerrainDecor(regionRoot, region, resources);
  return {
    waterMaterial,
    waterMaterials: [waterMaterial, plotWaterMaterial],
    hydrology,
    hydraulicVisuals,
    regionRoot,
    sitePad,
  };
}

function addTerrainMesh(parent, geometry, material, position, scale, rotationY = 0) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(position.x, position.y, position.z);
  mesh.rotation.y = rotationY;
  mesh.scale.set(scale.x, scale.y, scale.z);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  parent.add(mesh);
  return mesh;
}

function createMountainMassifGeometry(width, depth, height, seed = 1) {
  const columns = 18;
  const rows = 8;
  const positions = [];
  const colors = [];
  const indices = [];
  const low = new THREE.Color(0x304a31);
  const middle = new THREE.Color(0x4b633b);
  const high = new THREE.Color(0x69736a);

  for (let row = 0; row <= rows; row += 1) {
    const v = row / rows;
    for (let column = 0; column <= columns; column += 1) {
      const u = (column / columns) * 2 - 1;
      const edge = Math.max(0, 1 - u * u) ** 0.62;
      // Near the field edge (v = 1) the terrain starts at ground level and rises away from it.
      const frontRise = Math.pow(1 - v, 0.82);
      const ridge =
        0.76 +
        0.16 * Math.sin((u * 3.1 + seed * 1.7) * Math.PI) +
        0.08 * Math.sin((u * 7.3 - seed * 0.9) * Math.PI);
      const y = height * edge * frontRise * ridge;
      positions.push(u * width / 2, y, (v - 0.5) * depth);

      const level = THREE.MathUtils.clamp(y / Math.max(height, 0.001), 0, 1);
      const color = new THREE.Color();
      if (level < 0.52) color.copy(low).lerp(middle, level / 0.52);
      else color.copy(middle).lerp(high, (level - 0.52) / 0.48);
      colors.push(color.r, color.g, color.b);
    }
  }

  for (let row = 0; row < rows; row += 1) {
    for (let column = 0; column < columns; column += 1) {
      const a = row * (columns + 1) + column;
      const b = a + 1;
      const c = a + columns + 1;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function addMountainMassif(parent, resources, x, z, width, depth, height, seed) {
  const geometry = createMountainMassifGeometry(width, depth, height, seed);
  const material = new THREE.MeshLambertMaterial({
    vertexColors: true,
    flatShading: true,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, 0, z);
  mesh.userData.terrainLandform = true;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  parent.add(mesh);
  resources.geometries.add(geometry);
  resources.materials.add(material);
  return mesh;
}

function terrainNoise(seed, salt) {
  const value = Math.sin(seed * 12.9898 + salt * 78.233) * 43758.5453;
  return value - Math.floor(value);
}

function createForestPatch(options) {
  const {
    centerX,
    centerZ,
    width,
    depth,
    count,
    minScale = 1.25,
    maxScale = 2.25,
    baseY = 0,
    seed = 1,
    field = null,
  } = options;
  const positions = [];
  const clearance = maxScale * 1.8;
  for (let index = 0; index < count; index += 1) {
    const angle = terrainNoise(seed + index, 1) * Math.PI * 2;
    const radius = Math.sqrt(terrainNoise(seed + index, 2));
    const x = centerX + Math.cos(angle) * width * 0.5 * radius;
    const z = centerZ + Math.sin(angle) * depth * 0.5 * radius;
    if (
      field &&
      x > field.minX - clearance &&
      x < field.maxX + clearance &&
      z > field.minZ - clearance &&
      z < field.maxZ + clearance
    ) {
      continue;
    }
    const scale = minScale + (maxScale - minScale) * terrainNoise(seed + index, 3);
    const y = baseY + (terrainNoise(seed + index, 4) - 0.5) * 0.28;
    positions.push([x, y, z, scale]);
  }
  return positions;
}

function addForest(parent, resources, positions) {
  if (!positions.length) return;
  const ordered = [...positions].sort(
    (a, b) => terrainNoise(a[0] * 0.37 + a[2] * 0.19, 19) - terrainNoise(b[0] * 0.37 + b[2] * 0.19, 19)
  );
  const spaced = [];
  for (const candidate of ordered) {
    const candidateRadius = candidate[3] * 1.45;
    const overlaps = spaced.some((other) => {
      const dx = candidate[0] - other[0];
      const dz = candidate[2] - other[2];
      const minimum = candidateRadius + other[3] * 1.45;
      return dx * dx + dz * dz < minimum * minimum;
    });
    if (!overlaps) spaced.push(candidate);
  }
  positions = spaced;
  if (!positions.length) return;
  parent.userData.forestTrees = [...(parent.userData.forestTrees || []), ...positions];
  const trunkGeometry = new THREE.CylinderGeometry(1, 1, 1, 6);
  const lowerGeometry = new THREE.ConeGeometry(1, 1, 8);
  const upperGeometry = new THREE.ConeGeometry(1, 1, 7);
  const broadleafGeometry = new THREE.DodecahedronGeometry(1, 0);
  const trunkMaterial = new THREE.MeshLambertMaterial({ color: 0x5a422c });
  const foliageMaterial = new THREE.MeshLambertMaterial({ color: 0x315c37, flatShading: true });
  const trunks = new THREE.InstancedMesh(trunkGeometry, trunkMaterial, positions.length);
  const coniferPositions = positions.filter((_, index) => index % 4 !== 0);
  const broadleafPositions = positions.filter((_, index) => index % 4 === 0);
  const lowerCanopy = new THREE.InstancedMesh(lowerGeometry, foliageMaterial, coniferPositions.length);
  const upperCanopy = new THREE.InstancedMesh(upperGeometry, foliageMaterial, coniferPositions.length);
  const broadleafCanopy = new THREE.InstancedMesh(broadleafGeometry, foliageMaterial, broadleafPositions.length);
  const scratch = new THREE.Object3D();
  const color = new THREE.Color();
  let coniferIndex = 0;
  let broadleafIndex = 0;

  positions.forEach(([x, y, z, scale], index) => {
    const treeScale = scale * 1.65;
    const rotation = Math.sin(x * 1.7 + z * 0.9) * Math.PI;
    scratch.position.set(x, y + 0.6 * treeScale, z);
    scratch.rotation.set(0, rotation, 0);
    scratch.scale.set(0.11 * treeScale, 1.2 * treeScale, 0.11 * treeScale);
    scratch.updateMatrix();
    trunks.setMatrixAt(index, scratch.matrix);

    if (index % 4 === 0) {
      scratch.position.set(x, y + 1.45 * treeScale, z);
      scratch.scale.set(0.8 * treeScale, 0.88 * treeScale, 0.8 * treeScale);
      scratch.updateMatrix();
      broadleafCanopy.setMatrixAt(broadleafIndex, scratch.matrix);
      color.setHSL(0.28 + (index % 6) * 0.006, 0.32, 0.25 + (index % 4) * 0.02);
      broadleafCanopy.setColorAt(broadleafIndex, color);
      broadleafIndex += 1;
      return;
    }

    scratch.position.set(x, y + 1.35 * treeScale, z);
    scratch.scale.set(0.72 * treeScale, 1.5 * treeScale, 0.72 * treeScale);
    scratch.updateMatrix();
    lowerCanopy.setMatrixAt(coniferIndex, scratch.matrix);

    scratch.position.set(x, y + 2.05 * treeScale, z);
    scratch.scale.set(0.48 * treeScale, 1.15 * treeScale, 0.48 * treeScale);
    scratch.updateMatrix();
    upperCanopy.setMatrixAt(coniferIndex, scratch.matrix);

    color.setHSL(0.31 + (index % 5) * 0.006, 0.34, 0.2 + (index % 4) * 0.022);
    lowerCanopy.setColorAt(coniferIndex, color);
    upperCanopy.setColorAt(coniferIndex, color.clone().offsetHSL(0, 0, 0.025));
    coniferIndex += 1;
  });

  trunks.instanceMatrix.needsUpdate = true;
  lowerCanopy.instanceMatrix.needsUpdate = true;
  upperCanopy.instanceMatrix.needsUpdate = true;
  broadleafCanopy.instanceMatrix.needsUpdate = true;
  if (lowerCanopy.instanceColor) lowerCanopy.instanceColor.needsUpdate = true;
  if (upperCanopy.instanceColor) upperCanopy.instanceColor.needsUpdate = true;
  if (broadleafCanopy.instanceColor) broadleafCanopy.instanceColor.needsUpdate = true;
  parent.add(trunks, lowerCanopy, upperCanopy, broadleafCanopy);
  resources.instanced.add(trunks);
  resources.instanced.add(lowerCanopy);
  resources.instanced.add(upperCanopy);
  resources.instanced.add(broadleafCanopy);
  resources.geometries.add(trunkGeometry);
  resources.geometries.add(lowerGeometry);
  resources.geometries.add(upperGeometry);
  resources.geometries.add(broadleafGeometry);
  resources.materials.add(trunkMaterial);
  resources.materials.add(foliageMaterial);
}

export function buildTerrainDecor(regionRoot, region, resources) {
  const halfW = region.totalWidthM / 2;
  const halfD = region.totalDepthM / 2;
  const field = {
    minX: Math.min(...region.cells.map((cell) => cell.centerXZ.x - cell.widthM / 2)),
    maxX: Math.max(...region.cells.map((cell) => cell.centerXZ.x + cell.widthM / 2)),
    minZ: Math.min(...region.cells.map((cell) => cell.centerXZ.z - cell.depthM / 2)),
    maxZ: Math.max(...region.cells.map((cell) => cell.centerXZ.z + cell.depthM / 2)),
  };
  const earth = new THREE.MeshLambertMaterial({ color: 0x53623e });
  const terraceEarth = new THREE.MeshLambertMaterial({ color: 0x465f31 });
  const rock = new THREE.MeshLambertMaterial({ color: 0x7b8580 });
  const bank = new THREE.MeshLambertMaterial({ color: 0x6b684f });
  const water = new THREE.MeshLambertMaterial({ color: 0x2e7186, transparent: true, opacity: 0.72 });
  resources.materials.add(earth);
  resources.materials.add(terraceEarth);
  resources.materials.add(rock);
  resources.materials.add(bank);
  resources.materials.add(water);

  const box = new THREE.BoxGeometry(1, 1, 1);
  const mound = new THREE.ConeGeometry(1, 1, 7);
  const crag = new THREE.DodecahedronGeometry(1, 0);
  resources.geometries.add(box);
  resources.geometries.add(mound);
  resources.geometries.add(crag);

  if (region.terrain === 'plain') {
    return;
  }

  if (region.terrain === 'hill') {
    const mounds = [
      [-halfW - 13, -6, 7, 5], [halfW + 13, 5, 8, 6], [-8, -halfD - 12, 9, 5],
      [11, halfD + 13, 8, 4],
    ];
    for (const [x, z, sx, sy] of mounds) {
      addTerrainMesh(regionRoot, mound, earth, { x, y: sy / 2 - 0.45, z }, { x: sx, y: sy, z: sx * 0.72 }, x * 0.07);
    }
    addMountainMassif(regionRoot, resources, 0, -halfD - 17, 86, 28, 9, 3);
    addMountainMassif(regionRoot, resources, 0, -halfD - 51, 58, 22, 13, 23);
    const forest = [
      ...createForestPatch({ centerX: 0, centerZ: -halfD - 8, width: halfW * 2 + 24, depth: 13, count: 46, minScale: 1.45, maxScale: 2.45, seed: 31, field }),
      ...createForestPatch({ centerX: -halfW - 9, centerZ: -2, width: 12, depth: halfD * 2 + 18, count: 26, minScale: 1.4, maxScale: 2.4, seed: 37, field }),
      ...createForestPatch({ centerX: halfW + 9, centerZ: -2, width: 12, depth: halfD * 2 + 18, count: 26, minScale: 1.4, maxScale: 2.4, seed: 41, field }),
      ...createForestPatch({ centerX: -halfW - 6, centerZ: halfD + 7, width: 13, depth: 11, count: 14, minScale: 1.35, maxScale: 2.25, seed: 43, field }),
      ...createForestPatch({ centerX: halfW + 6, centerZ: halfD + 7, width: 13, depth: 11, count: 14, minScale: 1.35, maxScale: 2.25, seed: 47, field }),
      ...createForestPatch({ centerX: -halfW - 18, centerZ: -halfD - 14, width: 12, depth: 14, count: 18, minScale: 1.35, maxScale: 2.3, seed: 51, field }),
      ...createForestPatch({ centerX: halfW + 18, centerZ: -halfD - 14, width: 12, depth: 14, count: 18, minScale: 1.35, maxScale: 2.3, seed: 57, field }),
    ];
    addForest(regionRoot, resources, forest);
    return;
  }

  if (region.terrain === 'karst') {
    const crags = [
      [-halfW - 10, -halfD + 1, 4.2, 8], [halfW + 11, -halfD - 3, 4.6, 9],
      [-halfW - 11, halfD - 2, 3.8, 6.5], [halfW + 10, halfD + 3, 4.1, 7.2],
      [0, -halfD - 11, 5.4, 10.5], [-halfW - 15, -3, 3.4, 5.8],
      [halfW + 15, 1, 3.7, 6.2], [-halfW - 13, -halfD - 10, 4.7, 8.7],
      [halfW + 14, -halfD - 12, 4.9, 9.1],
    ];
    for (const [x, z, width, height] of crags) {
      addTerrainMesh(regionRoot, crag, rock, { x, y: height / 2 - 0.5, z }, { x: width, y: height / 2, z: width * 0.72 }, x * 0.05);
    }
    addMountainMassif(regionRoot, resources, 0, -halfD - 16, 48, 18, 7.5, 13);
    const forest = [
      ...createForestPatch({ centerX: 0, centerZ: -halfD - 7.2, width: halfW * 2 + 12, depth: 8, count: 20, minScale: 1.4, maxScale: 2.35, seed: 53, field }),
      ...createForestPatch({ centerX: -halfW - 7, centerZ: 1, width: 6, depth: 18, count: 9, minScale: 1.3, maxScale: 2.1, seed: 59, field }),
      ...createForestPatch({ centerX: -halfW - 6, centerZ: halfD + 7, width: 10, depth: 9, count: 9, minScale: 1.3, maxScale: 2.1, seed: 61, field }),
      ...createForestPatch({ centerX: halfW + 6, centerZ: halfD + 7, width: 10, depth: 9, count: 9, minScale: 1.3, maxScale: 2.1, seed: 67, field }),
    ];
    addForest(regionRoot, resources, forest);
    return;
  }

  if (region.terrain === 'terrace') {
    // 主田后方布置四级退台，每级都留出独立水面和挡土墙，避免山体压住田面。
    for (let index = 0; index < 4; index += 1) {
      const shelfWidth = region.totalWidthM + 8 - index * 3.2;
      const shelfDepth = 3.25 + (index % 2) * 0.55;
      const shelfY = 0.55 + index * 0.92;
      const shelfZ = -halfD - 4.8 - index * 5.35;
      const segmentCount = index % 2 === 0 ? 3 : 4;
      const gap = 0.55;
      const segmentWidth = (shelfWidth - gap * (segmentCount - 1)) / segmentCount;
      for (let segment = 0; segment < segmentCount; segment += 1) {
        const x = -shelfWidth / 2 + segmentWidth / 2 + segment * (segmentWidth + gap) + Math.sin(index * 2.7 + segment * 1.3) * 0.35;
        const z = shelfZ + Math.cos(index * 1.9 + segment * 1.7) * 0.32;
        const y = shelfY + Math.sin(segment * 1.4 + index) * 0.06;
        addTerrainMesh(regionRoot, box, terraceEarth, { x, y, z }, { x: segmentWidth, y: 0.34, z: shelfDepth });
        addTerrainMesh(regionRoot, box, bank, { x, y: y - 0.48, z: z + shelfDepth / 2 + 0.16 }, { x: segmentWidth, y: 1.05, z: 0.32 });
        addTerrainMesh(regionRoot, box, water, { x, y: y + 0.2, z: z - 0.12 }, { x: segmentWidth - 0.8, y: 0.04, z: shelfDepth - 1.35 });
      }
    }
    for (const side of [-1, 1]) {
      for (let index = 0; index < 3; index += 1) {
        const shelfWidth = 2.8;
        const shelfDepth = 8.6 - index * 1.15;
        const shelfY = 0.6 + index * 0.78;
        const shelfX = side * (halfW + 3.9 + index * 3.15);
        const shelfZ = -1.1 + index * 1.45;
        addTerrainMesh(regionRoot, box, terraceEarth, { x: shelfX, y: shelfY, z: shelfZ }, { x: shelfWidth, y: 0.32, z: shelfDepth });
        addTerrainMesh(regionRoot, box, bank, { x: shelfX - side * (shelfWidth / 2 + 0.16), y: shelfY - 0.42, z: shelfZ }, { x: 0.34, y: 1.0, z: shelfDepth });
        addTerrainMesh(regionRoot, box, water, { x: shelfX, y: shelfY + 0.2, z: shelfZ }, { x: shelfWidth - 0.65, y: 0.04, z: shelfDepth - 0.8 });
      }
    }
    for (let step = 0; step < 5; step += 1) {
      addTerrainMesh(regionRoot, box, bank, { x: -halfW - 2.3 - step * 1.1, y: 0.16 + step * 0.27, z: -2.8 }, { x: 1.05, y: 0.34, z: 1.3 });
    }
    addTerrainMesh(regionRoot, box, bank, { x: 0, y: 0.2, z: halfD + 2.4 }, { x: region.totalWidthM + 9, y: 1.2, z: 1.5 });
    addMountainMassif(regionRoot, resources, 0, -halfD - 43, 42, 26, 17, 5);
    addMountainMassif(regionRoot, resources, -halfW - 30, -halfD - 16, 27, 22, 12, 9);
    addMountainMassif(regionRoot, resources, halfW + 31, -halfD - 17, 28, 23, 13, 15);
    const forest = [
      ...createForestPatch({ centerX: -halfW - 10, centerZ: -halfD - 12, width: 10, depth: 28, count: 30, minScale: 1.55, maxScale: 2.8, seed: 71, field }),
      ...createForestPatch({ centerX: halfW + 10, centerZ: -halfD - 12, width: 10, depth: 28, count: 30, minScale: 1.55, maxScale: 2.8, seed: 79, field }),
      ...createForestPatch({ centerX: 0, centerZ: -halfD - 27, width: halfW * 2 + 26, depth: 15, count: 38, minScale: 1.45, maxScale: 2.55, seed: 83, field }),
      ...createForestPatch({ centerX: -halfW - 18, centerZ: -halfD - 2, width: 8, depth: 14, count: 14, minScale: 1.35, maxScale: 2.35, seed: 89, field }),
      ...createForestPatch({ centerX: halfW + 18, centerZ: -halfD - 2, width: 8, depth: 14, count: 14, minScale: 1.35, maxScale: 2.35, seed: 97, field }),
      ...createForestPatch({ centerX: -halfW - 7, centerZ: halfD + 7, width: 10, depth: 10, count: 10, minScale: 1.4, maxScale: 2.4, seed: 103, field }),
      ...createForestPatch({ centerX: halfW + 7, centerZ: halfD + 7, width: 10, depth: 10, count: 10, minScale: 1.4, maxScale: 2.4, seed: 109, field }),
    ];
    addForest(regionRoot, resources, forest);
    return;
  }

  addTerrainMesh(regionRoot, box, water, { x: 0, y: -0.42, z: halfD + 4.6 }, { x: region.totalWidthM + 18, y: 0.16, z: 3.6 });
  addTerrainMesh(regionRoot, box, bank, { x: 0, y: -0.05, z: halfD + 2.55 }, { x: region.totalWidthM + 18, y: 0.75, z: 0.6 });
  addMountainMassif(regionRoot, resources, 0, -halfD - 14, 38, 18, 8, 6);
  addMountainMassif(regionRoot, resources, -halfW - 17, -halfD - 7, 20, 16, 6, 10);
  addMountainMassif(regionRoot, resources, halfW + 18, -halfD - 9, 21, 17, 6.5, 14);
  const forest = [
    ...createForestPatch({ centerX: 0, centerZ: -halfD - 8.2, width: halfW * 2 + 20, depth: 9, count: 30, minScale: 1.4, maxScale: 2.55, seed: 101, field }),
    ...createForestPatch({ centerX: -halfW - 9, centerZ: -halfD - 1, width: 7, depth: 18, count: 12, minScale: 1.3, maxScale: 2.25, seed: 107, field }),
    ...createForestPatch({ centerX: halfW + 9, centerZ: -halfD - 1, width: 7, depth: 18, count: 12, minScale: 1.3, maxScale: 2.25, seed: 113, field }),
    ...createForestPatch({ centerX: -halfW - 7, centerZ: halfD + 7, width: 11, depth: 9, count: 11, minScale: 1.35, maxScale: 2.25, seed: 127, field }),
    ...createForestPatch({ centerX: halfW + 7, centerZ: halfD + 7, width: 11, depth: 9, count: 11, minScale: 1.35, maxScale: 2.25, seed: 131, field }),
  ];
  addForest(regionRoot, resources, forest);
}

function componentPlacement(type) {
  const placements = {
    irrigation: { x: -4.25, z: 0, rotationY: -Math.PI / 2 },
    ventilation: { x: 4.25, z: 0, rotationY: Math.PI / 2 },
    co2Supply: { x: 0, z: -4.25, rotationY: Math.PI },
    camera: { x: 0, z: 4.25, rotationY: 0 },
    // P6: 新增三种设备落位（放在田块四角/中央，互相不重叠）
    pestLamp: { x: -4.25, z: -4.25, rotationY: Math.PI / 4 },
    sunshade: { x: 0, z: 0, rotationY: 0 },            // 罩在田块正中
    heater: { x: 4.25, z: -4.25, rotationY: -Math.PI / 4 },
    // P15: 智能排水泵放在右前角，排水口朝向田块内侧
    drainage: { x: 4.05, z: 4.05, rotationY: -Math.PI / 2 },
  };
  // 兜底：未登记的型号也给一个合法落位，避免 syncComponents 因 placement 为 undefined 抛错
  return placements[type] || { x: 0, z: 0, rotationY: 0 };
}

// 可平铺的柔和草纹。避免随机小方块在远处缩略后产生明显像素噪点。
let grassPatternCanvas = null;

function grassRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value += 0x6d2b79f5;
    let next = value;
    next = Math.imul(next ^ (next >>> 15), next | 1);
    next ^= next + Math.imul(next ^ (next >>> 7), next | 61);
    return ((next ^ (next >>> 14)) >>> 0) / 4294967296;
  };
}

function createGrassPatternCanvas() {
  if (grassPatternCanvas) return grassPatternCanvas;

  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  const random = grassRandom(0x5ea4f13);
  const rgba = (color, alpha) => `rgba(${color[0]}, ${color[1]}, ${color[2]}, ${alpha})`;
  const base = [61, 88, 52];
  const shades = [
    [41, 69, 42],
    [75, 105, 61],
    [51, 80, 45],
    [91, 119, 67],
    [36, 61, 38],
  ];

  ctx.fillStyle = `rgb(${base[0]}, ${base[1]}, ${base[2]})`;
  ctx.fillRect(0, 0, size, size);

  function forWrappedCopies(x, y, radius, draw) {
    for (let offsetY = -1; offsetY <= 1; offsetY += 1) {
      for (let offsetX = -1; offsetX <= 1; offsetX += 1) {
        const copyX = x + offsetX * size;
        const copyY = y + offsetY * size;
        if (
          copyX + radius < 0 ||
          copyX - radius > size ||
          copyY + radius < 0 ||
          copyY - radius > size
        ) {
          continue;
        }
        draw(copyX, copyY);
      }
    }
  }

  // 大尺度色斑先打散纯色感，再叠加小尺度草丝；边缘通过环绕复制保持平铺无缝。
  for (let index = 0; index < 170; index += 1) {
    const x = random() * size;
    const y = random() * size;
    const radius = 7 + random() * 36;
    const color = shades[index % shades.length];
    const alpha = 0.035 + random() * 0.055;
    forWrappedCopies(x, y, radius, (drawX, drawY) => {
      const gradient = ctx.createRadialGradient(drawX, drawY, 0, drawX, drawY, radius);
      gradient.addColorStop(0, rgba(color, alpha));
      gradient.addColorStop(0.64, rgba(color, alpha * 0.55));
      gradient.addColorStop(1, rgba(color, 0));
      ctx.fillStyle = gradient;
      ctx.beginPath();
      ctx.arc(drawX, drawY, radius, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  ctx.lineCap = "round";
  for (let index = 0; index < 2600; index += 1) {
    const x = random() * size;
    const y = random() * size;
    const angle = -Math.PI / 2 + (random() - 0.5) * 1.15;
    const length = 1.4 + random() * 5.2;
    const endX = Math.cos(angle) * length;
    const endY = Math.sin(angle) * length;
    const color = shades[index % shades.length];
    ctx.strokeStyle = rgba(color, 0.08 + random() * 0.16);
    ctx.lineWidth = 0.45 + random() * 0.85;
    forWrappedCopies(x, y, length + 2, (drawX, drawY) => {
      ctx.beginPath();
      ctx.moveTo(drawX, drawY);
      ctx.lineTo(drawX + endX, drawY + endY);
      ctx.stroke();
    });
  }

  for (let index = 0; index < 760; index += 1) {
    const x = random() * size;
    const y = random() * size;
    const radius = 0.45 + random() * 0.75;
    ctx.fillStyle = rgba(shades[index % shades.length], 0.08 + random() * 0.12);
    forWrappedCopies(x, y, radius + 1, (drawX, drawY) => {
      ctx.beginPath();
      ctx.arc(drawX, drawY, radius, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  grassPatternCanvas = canvas;
  return grassPatternCanvas;
}

function createGrassTexture(repeatX = 18, repeatY = 10) {
  const texture = new THREE.CanvasTexture(createGrassPatternCanvas());
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeatX, repeatY);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  return texture;
}

function createSoilTexture(baseColor, fleckColors, fleckCount, seed = 1) {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = baseColor;
  ctx.fillRect(0, 0, size, size);
  let value = seed * 9301 + 49297;
  const random = () => {
    value = (value * 9301 + 49297) % 233280;
    return value / 233280;
  };
  for (let index = 0; index < fleckCount; index += 1) {
    ctx.fillStyle = fleckColors[index % fleckColors.length];
    const radius = 0.5 + random() * 2.4;
    ctx.beginPath();
    ctx.ellipse(random() * size, random() * size, radius, radius * (0.5 + random()), random() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(3, 2);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  return texture;
}

function hashSoilSeed(text) {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function soilRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value += 0x6d2b79f5;
    let next = value;
    next = Math.imul(next ^ (next >>> 15), next | 1);
    next ^= next + Math.imul(next ^ (next >>> 7), next | 61);
    return ((next ^ (next >>> 14)) >>> 0) / 4294967296;
  };
}

function hexToRgb(color) {
  const normalized = String(color || '#777777').replace('#', '');
  const numeric = Number.parseInt(
    normalized.length === 3
      ? normalized.split('').map((part) => part + part).join('')
      : normalized,
    16,
  );
  return [
    (numeric >> 16) & 255,
    (numeric >> 8) & 255,
    numeric & 255,
  ];
}

function rgbaColor(rgb, alpha) {
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}

function drawSoilWrapped(size, x, y, radius, draw, wrapY = true) {
  const yStart = wrapY ? -1 : 0;
  const yEnd = wrapY ? 1 : 0;
  for (let offsetY = yStart; offsetY <= yEnd; offsetY += 1) {
    for (let offsetX = -1; offsetX <= 1; offsetX += 1) {
      const drawX = x + offsetX * size;
      const drawY = y + offsetY * size;
      if (
        drawX + radius < 0 ||
        drawX - radius > size ||
        drawY + radius < 0 ||
        drawY - radius > size
      ) {
        continue;
      }
      draw(drawX, drawY);
    }
  }
}

function resolveSoilTextureStyle(layer, index, totalLayers) {
  const text = `${layer?.key || ''} ${layer?.name || ''} ${layer?.texture || ''}`.toLowerCase();
  if (/母岩|bedrock/.test(text)) return 'bedrock';
  if (/母质|parent|colluvium|风化|砾/.test(text)) return 'gravel';
  if (/淋溶|leach|bleach/.test(text)) return 'leached';
  if (/网纹|淀积|illuv|clay|黏|潴育|waterlogged|犁底|plow-pan/.test(text)) return 'clay';
  if (index === 0 || /耕|top|有机|腐殖|humus/.test(text)) return 'humus';
  return index >= totalLayers - 1 ? 'gravel' : 'clay';
}

function createSoilSurfaceCanvases(baseColor, fleckColors, seed, style, isTop) {
  const size = 768;
  const random = soilRandom(seed);
  const colors = (fleckColors?.length ? fleckColors : ['#6d5944', '#4b3b2d', '#826b50'])
    .map(hexToRgb);
  const baseRgb = hexToRgb(baseColor);
  const albedo = document.createElement('canvas');
  const bump = document.createElement('canvas');
  albedo.width = albedo.height = size;
  bump.width = bump.height = size;
  const ctx = albedo.getContext('2d');
  const bumpCtx = bump.getContext('2d');

  ctx.fillStyle = baseColor;
  ctx.fillRect(0, 0, size, size);
  bumpCtx.fillStyle = '#808080';
  bumpCtx.fillRect(0, 0, size, size);

  if (!isTop) {
    const shade = ctx.createLinearGradient(0, 0, 0, size);
    shade.addColorStop(0, 'rgba(255,255,255,0.055)');
    shade.addColorStop(0.48, 'rgba(255,255,255,0)');
    shade.addColorStop(1, 'rgba(0,0,0,0.11)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, size, size);

    const bandCount = style === 'clay' ? 4 : 3;
    for (let band = 1; band <= bandCount; band += 1) {
      const y = (band / (bandCount + 1)) * size + (random() - 0.5) * 18;
      ctx.strokeStyle = rgbaColor(colors[band % colors.length], 0.12);
      ctx.lineWidth = 2 + random() * 3;
      ctx.beginPath();
      for (let x = 0; x <= size; x += 24) {
        const wave = y + Math.sin(x * 0.013 + band * 1.7) * 6 + Math.sin(x * 0.005 + band) * 3;
        if (x === 0) ctx.moveTo(x, wave);
        else ctx.lineTo(x, wave);
      }
      ctx.stroke();
    }
  }

  function traceIrregular(canvasCtx, x, y, radiusX, radiusY, angles) {
    canvasCtx.beginPath();
    angles.forEach(([angle, ratio], index) => {
      const px = x + Math.cos(angle) * radiusX * ratio;
      const py = y + Math.sin(angle) * radiusY * ratio;
      if (index === 0) canvasCtx.moveTo(px, py);
      else canvasCtx.lineTo(px, py);
    });
    canvasCtx.closePath();
  }

  const blobCount = style === 'bedrock' ? 32 : style === 'gravel' ? 68 : style === 'clay' ? 92 : 118;
  for (let index = 0; index < blobCount; index += 1) {
    const x = random() * size;
    const y = random() * size;
    const baseRadius = style === 'bedrock' ? 38 + random() * 62
      : style === 'gravel' ? 8 + random() * 15
        : style === 'clay' ? 12 + random() * 24
          : 5 + random() * 12;
    const radiusX = baseRadius * (0.75 + random() * 0.55);
    const radiusY = baseRadius * (0.55 + random() * 0.45);
    const pointCount = 5 + Math.floor(random() * 4);
    const offset = random() * Math.PI * 2;
    const angles = Array.from({ length: pointCount }, (_, pointIndex) => [
      offset + (pointIndex / pointCount) * Math.PI * 2,
      0.72 + random() * 0.35,
    ]);
    const color = colors[index % colors.length];
    const alpha = style === 'leached' ? 0.18 + random() * 0.16 : 0.22 + random() * 0.22;
    const wrapRadius = Math.max(radiusX, radiusY) + 5;
    const wrapAxis = (drawX, drawY) => {
      traceIrregular(ctx, drawX, drawY, radiusX, radiusY, angles);
      ctx.fillStyle = rgbaColor(color, alpha);
      ctx.fill();
      ctx.strokeStyle = rgbaColor(
        baseRgb.map((part) => Math.max(0, part - 34)),
        style === 'gravel' || style === 'bedrock' ? 0.62 : 0.36,
      );
      ctx.lineWidth = style === 'bedrock' ? 3.2 : style === 'gravel' ? 1.8 : 1.15;
      ctx.stroke();

      traceIrregular(bumpCtx, drawX, drawY, radiusX, radiusY, angles);
      const bumpValue = style === 'bedrock' ? 164 : 104 + Math.round(random() * 58);
      bumpCtx.fillStyle = `rgba(${bumpValue}, ${bumpValue}, ${bumpValue}, 0.32)`;
      bumpCtx.fill();
      bumpCtx.strokeStyle = 'rgba(42,42,42,0.45)';
      bumpCtx.lineWidth = Math.max(1, ctx.lineWidth * 0.75);
      bumpCtx.stroke();

      if (style === 'gravel' || style === 'bedrock') {
        ctx.strokeStyle = `rgba(255,246,225,${0.12 + random() * 0.12})`;
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(drawX - radiusX * 0.35, drawY - radiusY * 0.42);
        ctx.lineTo(drawX + radiusX * 0.18, drawY - radiusY * 0.5);
        ctx.stroke();
      }
    };
    drawSoilWrapped(size, x, y, wrapRadius, wrapAxis, isTop);
  }

  const particleCount = style === 'humus' ? 1250 : 920;
  for (let index = 0; index < particleCount; index += 1) {
    const x = random() * size;
    const y = random() * size;
    const radius = 0.55 + random() * 2.4;
    const color = colors[index % colors.length];
    drawSoilWrapped(size, x, y, radius + 2, (drawX, drawY) => {
      ctx.fillStyle = rgbaColor(color, 0.16 + random() * 0.34);
      ctx.beginPath();
      ctx.ellipse(
        drawX,
        drawY,
        radius,
        radius * (0.45 + random() * 0.65),
        random() * Math.PI,
        0,
        Math.PI * 2,
      );
      ctx.fill();
      const bumpValue = 75 + Math.round(random() * 105);
      bumpCtx.fillStyle = `rgba(${bumpValue}, ${bumpValue}, ${bumpValue}, 0.28)`;
      bumpCtx.beginPath();
      bumpCtx.arc(drawX, drawY, radius * 0.8, 0, Math.PI * 2);
      bumpCtx.fill();
    }, isTop);
  }

  if (style === 'humus') {
    ctx.lineCap = 'round';
    for (let index = 0; index < 36; index += 1) {
      const x = random() * size;
      const y = random() * size * (isTop ? 0.75 : 0.58);
      const length = 24 + random() * 78;
      const lean = (random() - 0.5) * 42;
      ctx.strokeStyle = `rgba(205, 174, 126, ${0.18 + random() * 0.22})`;
      ctx.lineWidth = 0.75 + random() * 1.6;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.bezierCurveTo(
        x + lean * 0.25,
        y + length * 0.38,
        x - lean * 0.3,
        y + length * 0.7,
        x + lean * 0.45,
        y + length,
      );
      ctx.stroke();
    }
  }

  if (style === 'leached' && !isTop) {
    for (let index = 0; index < 34; index += 1) {
      const x = random() * size;
      const y = random() * size;
      const length = 18 + random() * 58;
      ctx.strokeStyle = `rgba(242, 231, 205, ${0.12 + random() * 0.12})`;
      ctx.lineWidth = 1 + random() * 2;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (random() - 0.5) * 9, y + length);
      ctx.stroke();
    }
  }

  if (style === 'clay' || style === 'bedrock') {
    const crackCount = style === 'bedrock' ? 24 : 14;
    for (let index = 0; index < crackCount; index += 1) {
      let x = random() * size;
      let y = random() * size;
      const segments = 3 + Math.floor(random() * 5);
      ctx.strokeStyle = `rgba(32, 25, 20, ${style === 'bedrock' ? 0.52 : 0.28})`;
      ctx.lineWidth = style === 'bedrock' ? 2.2 : 1.2;
      bumpCtx.strokeStyle = 'rgba(28,28,28,0.5)';
      bumpCtx.lineWidth = 1.4;
      ctx.beginPath();
      bumpCtx.beginPath();
      ctx.moveTo(x, y);
      bumpCtx.moveTo(x, y);
      for (let segment = 0; segment < segments; segment += 1) {
        x += (random() - 0.5) * 42;
        y += 10 + random() * 24;
        ctx.lineTo(x, y);
        bumpCtx.lineTo(x, y);
      }
      ctx.stroke();
      bumpCtx.stroke();
    }
  }

  if (!isTop) {
    const topEdge = ctx.createLinearGradient(0, 0, 0, 22);
    topEdge.addColorStop(0, 'rgba(255,248,230,0.12)');
    topEdge.addColorStop(1, 'rgba(255,248,230,0)');
    ctx.fillStyle = topEdge;
    ctx.fillRect(0, 0, size, 22);
    const bottomEdge = ctx.createLinearGradient(0, size - 22, 0, size);
    bottomEdge.addColorStop(0, 'rgba(18,13,10,0)');
    bottomEdge.addColorStop(1, 'rgba(18,13,10,0.16)');
    ctx.fillStyle = bottomEdge;
    ctx.fillRect(0, size - 22, size, 22);
  }

  return { albedo, bump };
}

function createSoilLayerCanvases(baseColor, fleckColors, seed, options = {}) {
  const style = options.style || 'clay';
  return {
    side: createSoilSurfaceCanvases(baseColor, fleckColors, seed, style, false),
    top: createSoilSurfaceCanvases(baseColor, fleckColors, seed ^ 0x7f4a7c15, style, true),
  };
}

function createSoilFaceMaterial(canvases, repeatX, repeatY, bumpScale = 0.075, face = 'side') {
  const source = canvases[face] || canvases.side;
  const map = new THREE.CanvasTexture(source.albedo);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = face === 'side' ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
  map.repeat.set(Math.max(0.75, repeatX), face === 'side' ? 1 : Math.max(0.75, repeatY));
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;

  const bumpMap = new THREE.CanvasTexture(source.bump);
  bumpMap.wrapS = map.wrapS;
  bumpMap.wrapT = map.wrapT;
  bumpMap.repeat.copy(map.repeat);
  bumpMap.colorSpace = THREE.NoColorSpace;
  bumpMap.anisotropy = 4;

  const material = new THREE.MeshStandardMaterial({
    map,
    bumpMap,
    bumpScale,
    color: 0xffffff,
    roughness: 0.97,
    metalness: 0,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  return { material, textures: [map, bumpMap] };
}

function soilLayerInfo(profile, layer, isGrass = false) {
  const thicknessCm = Math.max(0, layer.depthCm[1] - layer.depthCm[0]);
  return {
    key: layer.key,
    name: isGrass ? "草皮层" : layer.name,
    horizon: isGrass ? `${layer.name}表面` : layer.name,
    texture: layer.texture,
    regionName: profile.regionName,
    depthCm: [...layer.depthCm],
    depthLabel: `${(layer.depthCm[0] / 100).toFixed(2)}-${(layer.depthCm[1] / 100).toFixed(2)} m`,
    thicknessCm,
    thicknessM: thicknessCm / 100,
    thicknessLabel: `${(thicknessCm / 100).toFixed(2)} m`,
    color: layer.base,
    moisture: layer.moisture,
    temperatureC: layer.temperatureC,
    ph: layer.ph,
    description: isGrass
      ? `草皮覆盖下为${layer.texture}，${layer.description}`
      : layer.description,
  };
}

const SOIL_PROFILE_VISUAL_DEPTH_M = 12.2;
const SOIL_GRASS_VISUAL_HEIGHT_M = 0.2;
const SOIL_VISUAL_SCALES = [
  { scaleX: 1, scaleZ: 1 },
  { scaleX: 0.995, scaleZ: 0.995 },
  { scaleX: 0.975, scaleZ: 0.98 },
  { scaleX: 0.95, scaleZ: 0.965 },
  { scaleX: 0.92, scaleZ: 0.94 },
];

function buildVisualSoilLayers(profile) {
  const topCm = profile.layers[0].depthCm[0];
  const bottomCm = profile.layers[profile.layers.length - 1].depthCm[1];
  const totalCm = Math.max(1, bottomCm - topCm);
  let top = -0.44;
  const soilLayers = profile.layers.map((descriptor, index) => {
    const thicknessCm = Math.max(1, descriptor.depthCm[1] - descriptor.depthCm[0]);
    const height = SOIL_PROFILE_VISUAL_DEPTH_M * thicknessCm / totalCm;
    const layer = {
      ...SOIL_VISUAL_SCALES[index + 1],
      top,
      height,
      descriptor,
      profileIndex: index,
    };
    top -= height;
    return layer;
  });
  return [
    {
      ...SOIL_VISUAL_SCALES[0],
      top: -0.28,
      height: SOIL_GRASS_VISUAL_HEIGHT_M,
      descriptor: profile.layers[0],
      profileIndex: 0,
      isGrassCap: true,
    },
    ...soilLayers,
  ];
}

function addSoilMonolith(root, resources, bounds, regionKey = 'plain') {
  const margin = 10;
  const width = Math.max(26, bounds.maxX - bounds.minX + margin * 2);
  const depth = Math.max(22, bounds.maxZ - bounds.minZ + margin * 2);
  const centerX = (bounds.minX + bounds.maxX) / 2;
  const centerZ = (bounds.minZ + bounds.maxZ) / 2;
  const group = new THREE.Group();
  group.name = 'FloatingSoilProfile';
  const profile = getSoilRegionProfile(regionKey);
  const soilPickables = [];

  const layers = buildVisualSoilLayers(profile);

  const box = new THREE.BoxGeometry(1, 1, 1);
  resources.geometries.add(box);
  layers.forEach((layer, index) => {
    const isGrass = Boolean(layer.isGrassCap);
    const profileIndex = layer.profileIndex;
    const descriptor = layer.descriptor;
    const texture = createSoilTexture(
      isGrass ? '#43692f' : descriptor.base,
      isGrass ? ['#5f853d', '#2f4f27', '#799a48'] : descriptor.flecks,
      [260, 620, 520, 680, 900][index] || 620,
      index + 1,
    );
    const material = new THREE.MeshLambertMaterial({
      map: texture,
      color: 0xffffff,
      flatShading: true,
    });
    const mesh = new THREE.Mesh(box, material);
    mesh.name = `SoilLayer_${isGrass ? 'Grass' : descriptor.key}`;
    mesh.userData.soilProfileIndex = profileIndex;
    mesh.userData.soilVisualIndex = index;
    mesh.userData.isGrassCap = isGrass;
    mesh.userData.soilLayer = soilLayerInfo(profile, descriptor, isGrass);
    mesh.position.set(centerX, layer.top - layer.height / 2, centerZ);
    mesh.scale.set(width * layer.scaleX, layer.height, depth * layer.scaleZ);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    group.add(mesh);
    soilPickables.push(mesh);
    resources.materials.add(material);
    resources.textures.add(texture);
  });

  const grassEdge = new THREE.Mesh(
    new THREE.PlaneGeometry(width + 0.5, depth + 0.5),
    new THREE.MeshLambertMaterial({ color: 0x496e34, transparent: true, opacity: 0.92 })
  );
  grassEdge.rotation.x = -Math.PI / 2;
  grassEdge.position.set(centerX, -0.265, centerZ);
  group.add(grassEdge);
  resources.geometries.add(grassEdge.geometry);
  resources.materials.add(grassEdge.material);

  root.add(group);
  return { group, soilPickables };
}

function addGlobalSoilBase(root, resources, bounds, regionKey = 'plain') {
  const margin = 20;
  const width = Math.max(150, bounds.maxX - bounds.minX + margin * 2);
  const depth = Math.max(96, bounds.maxZ - bounds.minZ + margin * 2);
  const centerX = (bounds.minX + bounds.maxX) / 2;
  const centerZ = (bounds.minZ + bounds.maxZ) / 2;
  const profile = getSoilRegionProfile(regionKey);
  const totalCm = Math.max(1, profile.layers.at(-1).depthCm[1]);
  const visualDepthM = 3.2;
  const topY = -0.6;
  const group = new THREE.Group();
  group.name = "GlobalSoilBase";
  const box = new THREE.BoxGeometry(1, 1, 1);
  resources.geometries.add(box);
  const soilPickables = [];
  let cursorY = topY;
  profile.layers.forEach((layer) => {
    const thicknessCm = Math.max(1, layer.depthCm[1] - layer.depthCm[0]);
    const height = Math.max(0.08, visualDepthM * thicknessCm / totalCm);
    const material = new THREE.MeshLambertMaterial({
      color: layer.base,
      flatShading: true,
    });
    const mesh = new THREE.Mesh(box, material);
    mesh.name = `GlobalSoilLayer_${layer.key}`;
    mesh.position.set(centerX, cursorY - height / 2, centerZ);
    mesh.scale.set(width, height, depth);
    mesh.userData.soilLayer = soilLayerInfo(profile, layer);
    mesh.userData.isGlobalSoilBase = true;
    group.add(mesh);
    soilPickables.push(mesh);
    resources.materials.add(material);
    cursorY -= height;
  });
  root.add(group);
  return { group, soilPickables };
}

const SOIL_BOX_VISUAL_DEPTH_M = 3.2;
const SOIL_BOX_TOP_OFFSET_M = -0.58;
const SOIL_BOX_FOOTPRINT_SCALE = 0.78;
const SOIL_INSPECTION_DEPTH_M = 3.2;
const SOIL_INSPECTION_TARGET_Y_M = 3.9;
const SOIL_INSPECTION_GAP_M = 0.2;
const SOIL_INSPECTION_BASE_SCALE = 1.15;
const SOIL_INSPECTION_MIN_SCALE = 0.65;
const SOIL_INSPECTION_MAX_SCALE = 2.4;

function soilLayerVisualMetrics(profile, layerIndex, totalHeight, gap = 0) {
  const totalCm = Math.max(1, profile.totalDepthCm || 1);
  let topOffset = 0;
  for (let index = 0; index <= layerIndex; index += 1) {
    const layer = profile.layers[index];
    const height = Math.max(0.04, totalHeight * layer.thicknessCm / totalCm);
    if (index === layerIndex) {
      return { topOffset, height, centerY: -(topOffset + height / 2) };
    }
    topOffset += height + gap;
  }
  return { topOffset: 0, height: 0.04, centerY: -0.02 };
}

const PARCEL_RICE_COUNT = 36;

function selectedRiceColor(partKey, progress) {
  if (partKey === "seed") return new THREE.Color(0xc9a55a);
  if (partKey === "panicle") return new THREE.Color(0xc7b455);
  if (partKey === "grains") return new THREE.Color(0xd8bd62);
  const maturity = THREE.MathUtils.clamp(progress / 100, 0, 1);
  return new THREE.Color().setHSL(0.29 - maturity * 0.08, 0.48, 0.38 + maturity * 0.08);
}

function createSelectedParcelRice(plotId, state, cell, widthM, depthM, modelSet = null) {
  const wrapper = new THREE.Group();
  wrapper.name = `SelectedParcelRice_${plotId}`;

  if (modelSet?.size) {
    const previewCell = {
      ...cell,
      id: plotId,
      centerXZ: { x: 0, z: 0 },
      elevationM: 0,
      widthM,
      depthM,
    };
    const previewRegion = [{
      id: `selected-preview-${plotId}`,
      name: 'Selected parcel',
      originXZ: { x: 0, z: 0 },
      cells: [previewCell],
      totalWidthM: widthM,
      totalDepthM: depthM,
    }];
    const batches = createBlenderRiceBatches(
      { [plotId]: state },
      previewRegion,
      plotId,
      modelSet,
    );
    const selectedShadows = batches.root.getObjectByName('RiceClumpShadows');
    if (selectedShadows) selectedShadows.count = PLANTS_PER_PLOT;
    wrapper.add(batches.root);
    wrapper.scale.setScalar(0.82);
    let disposed = false;
    return {
      group: wrapper,
      mode: 'blender',
      update(time, weatherSnapshot, harvestAmount) {
        if (disposed) return;
        // A small positive distance activates the selected plot's near GLB stage model.
        batches.update(time, weatherSnapshot, plotId, 0.1, harvestAmount);
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        wrapper.remove(batches.root);
        batches.dispose();
        wrapper.clear();
      },
    };
  }

  const progress = THREE.MathUtils.clamp(
    Number.isFinite(state?.physiologicalProgress) ? state.physiologicalProgress : 35,
    0,
    100,
  );
  const factory = new ProceduralRiceFactory();
  const prototype = factory.createPlant(PROCEDURAL_RICE_MODEL_KEY, { detail: "high" });
  const prototypeMeshes = [];
  prototype.traverse((object) => {
    if (object.isMesh && object.userData.batchPartKey) prototypeMeshes.push(object);
  });
  const layout = createPlotPlantLayout(
    plotId,
    PARCEL_RICE_COUNT,
    widthM * 0.86,
    depthM * 0.86,
    0.34,
    0.24,
  );
  const visibility = getRicePartVisibility(progress);
  const heightScale = riceHeightScaleAt(progress);
  const compact = maturityCompactAt(progress);
  const group = wrapper;
  const materials = [];
  const geometries = [];
  const scratch = new THREE.Object3D();

  prototypeMeshes.forEach((prototypeMesh) => {
    const partKey = prototypeMesh.userData.batchPartKey;
    const material = new THREE.MeshLambertMaterial({
      color: selectedRiceColor(partKey, progress),
      vertexColors: true,
      side: THREE.DoubleSide,
    });
    const batch = new THREE.InstancedMesh(
      prototypeMesh.geometry,
      material,
      PARCEL_RICE_COUNT,
    );
    batch.name = `SelectedParcelRice_${plotId}_${partKey}`;
    batch.visible = visibility[partKey] !== false;
    batch.frustumCulled = false;
    layout.forEach((plant, index) => {
      scratch.position.set(plant.x, 0.015, plant.z);
      scratch.rotation.set(plant.tiltX, plant.yaw, plant.tiltZ);
      scratch.scale.set(
        (1.02 + plant.height * 0.14) * (1 + compact * 0.08),
        plant.height * heightScale,
        (1.02 + plant.height * 0.14) * (1 + compact * 0.08),
      );
      scratch.updateMatrix();
      batch.setMatrixAt(index, scratch.matrix);
    });
    batch.instanceMatrix.needsUpdate = true;
    group.add(batch);
    materials.push(material);
    geometries.push(prototypeMesh.geometry);
  });

  return {
    group,
    mode: 'procedural-fallback',
    update() {},
    dispose() {
      materials.forEach((material) => material.dispose());
      geometries.forEach((geometry) => geometry.dispose());
      group.clear();
    },
  };
}

function createPlotSoilBoxSystem(
  root,
  regions,
  regionRoots,
  plotStates,
  resources,
  getRiceModelSet,
) {
  const boxGeometry = new THREE.BoxGeometry(1, 1, 1);
  const edgeGeometry = new THREE.EdgesGeometry(boxGeometry);
  resources.geometries.add(boxGeometry);
  resources.geometries.add(edgeGeometry);

  const pickables = [];
  const records = new Map();
  const soilCanvasCache = new Map();
  const scratch = new THREE.Object3D();
  const scratchColor = new THREE.Color();
  const dimmedColor = new THREE.Color(0x4d5955);
  const hiddenMatrix = new THREE.Matrix4().makeScale(0, 0, 0);
  const edgeMaterial = new THREE.LineBasicMaterial({
    color: 0x2a2119,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
  });
  resources.materials.add(edgeMaterial);
  let selection = null;
  let highlightedLayerKey = null;

  for (const region of regions) {
    const regionRoot = regionRoots.get(region.id);
    if (!regionRoot) continue;
    const items = region.cells
      .map((cell) => ({ cell, profile: plotStates[cell.id]?.soil || null }))
      .filter((item) => item.profile?.layers?.length);
    if (!items.length) continue;
    const layerCount = Math.max(...items.map((item) => item.profile.layers.length));

    for (let layerIndex = 0; layerIndex < layerCount; layerIndex += 1) {
      const layerItems = items.filter((item) => item.profile.layers[layerIndex]);
      if (!layerItems.length) continue;
      const material = new THREE.MeshLambertMaterial({
        color: 0xffffff,
        flatShading: true,
      });
      resources.materials.add(material);
      const mesh = new THREE.InstancedMesh(boxGeometry, material, layerItems.length);
      mesh.name = `${region.rootName}_PlotSoilLayer_${layerIndex}`;
      mesh.frustumCulled = false;
      mesh.userData.isPlotSoilOverview = true;
      mesh.userData.soilInstanceLookup = [];

      layerItems.forEach((item, instanceIndex) => {
        const { cell, profile } = item;
        const layer = profile.layers[layerIndex];
        const metrics = soilLayerVisualMetrics(
          profile,
          layerIndex,
          SOIL_BOX_VISUAL_DEPTH_M,
        );
        scratch.position.set(
          cell.centerXZ.x,
          cell.elevationM + SOIL_BOX_TOP_OFFSET_M + metrics.centerY,
          cell.centerXZ.z,
        );
        scratch.rotation.set(0, 0, 0);
        scratch.scale.set(
          cell.widthM * SOIL_BOX_FOOTPRINT_SCALE,
          metrics.height,
          cell.depthM * SOIL_BOX_FOOTPRINT_SCALE,
        );
        scratch.updateMatrix();
        mesh.setMatrixAt(instanceIndex, scratch.matrix);
        mesh.setColorAt(instanceIndex, scratchColor.set(layer.color));
        mesh.userData.soilInstanceLookup[instanceIndex] = {
          plotId: cell.id,
          layer,
        };

        const record = records.get(cell.id) || {
          cell,
          profile,
          regionRoot,
          instances: [],
        };
        record.instances.push({
          mesh,
          instanceIndex,
          matrix: scratch.matrix.clone(),
          color: new THREE.Color(layer.color),
        });
        records.set(cell.id, record);
      });

      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      regionRoot.add(mesh);
      pickables.push(mesh);
      resources.instanced.add(mesh);
    }
  }

  function setOverviewVisible(record, visible) {
    for (const instance of record.instances) {
      instance.mesh.setMatrixAt(
        instance.instanceIndex,
        visible ? instance.matrix : hiddenMatrix,
      );
      instance.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  function setOverviewDimmed(activePlotId = null) {
    for (const [plotId, record] of records) {
      const dimmed = Boolean(activePlotId) && plotId !== activePlotId;
      for (const instance of record.instances) {
        instance.mesh.setColorAt(
          instance.instanceIndex,
          dimmed
            ? scratchColor.copy(instance.color).lerp(dimmedColor, 0.58)
            : instance.color,
        );
        instance.mesh.instanceColor.needsUpdate = true;
      }
    }
  }

  function applySelectionLayerPositions(section, gap) {
    const topShift = Math.max(0, section.layers.length - 1) * gap;
    for (const layer of section.layers) {
      layer.mesh.position.y = layer.centerY + (section.layers.length - 1 - layer.index) * gap;
    }
    if (section.surfaceGroup) section.surfaceGroup.position.y = topShift;
  }

  function captureMaterialBases(materials) {
    return materials.map((material) => ({
      material,
      color: material.color ? material.color.clone() : null,
      emissiveHex: material.emissive ? material.emissive.getHex() : 0,
      emissiveIntensity: Number.isFinite(material.emissiveIntensity)
        ? material.emissiveIntensity
        : 0,
    }));
  }

  function replaceSelectionLayersWithGlb(section, model) {
    const materialsToDispose = new Set();
    section.layers.forEach((layer) => {
      layer.ownedMaterials?.forEach((material) => materialsToDispose.add(material));
      if (layer.mesh?.parent) layer.mesh.parent.remove(layer.mesh);
    });
    section.pickables.forEach((mesh) => {
      const index = pickables.indexOf(mesh);
      if (index >= 0) pickables.splice(index, 1);
    });
    materialsToDispose.forEach((material) => material.dispose());
    section.extraTextures?.forEach((texture) => texture.dispose());
    section.extraTextures = [];

    const glbPickables = [];
    const glbLayers = model.layers.map((group, index) => {
      const profileLayer = section.record.profile.layers[index] || null;
      group.traverse((object) => {
        if (!object.isMesh) return;
        object.userData.plotId = section.plotId;
        object.userData.soilLayer = profileLayer;
        object.userData.isPlotSoilInspectionLayer = true;
        glbPickables.push(object);
      });
      section.group.add(group);
      const ownedMaterials = group.userData.ownedMaterials || [];
      return {
        mesh: group,
        index,
        centerY: model.baseY,
        layerKey: profileLayer?.key || `glb-layer-${index}`,
        baseColor: new THREE.Color(0xffffff),
        ownedMaterials,
        ownedMaterialBases: captureMaterialBases(ownedMaterials),
      };
    });
    section.layers = glbLayers;
    section.pickables = glbPickables;
    pickables.push(...glbPickables);
    applySelectionLayerPositions(section, section.currentGap);
  }

  function requestSoilGlbLayers(section) {
    const regionKey = section.record.profile.regionKey;
    const sourceModel = getSoilGlbModelConfig(regionKey);
    if (!sourceModel) return;
    const requestToken = Symbol(`soil-glb-${section.plotId}`);
    section.glbRequestToken = requestToken;
    loadSoilDetailSource(regionKey)
      .then((source) => {
        if (!selection || selection !== section || selection.glbRequestToken !== requestToken) {
          return;
        }
        const model = instantiateSoilGlbLayers(source, {
          width: section.record.cell.widthM * 0.9,
          depth: section.record.cell.depthM * 0.9,
          height: SOIL_INSPECTION_DEPTH_M,
        }, sourceModel);
        if (model.empty) return;
        replaceSelectionLayersWithGlb(section, model);
      })
      .catch((error) => {
        console.warn('[soil-model] GLB load failed; procedural soil stays active', error);
      });
  }

  function clearSelection() {
    if (!selection) return;
    setOverviewVisible(selection.record, true);
    setOverviewDimmed(null);
    selection.parcelRice?.dispose();
    if (selection.group.parent) selection.group.parent.remove(selection.group);
    const ownedMaterials = new Set();
    selection.layers.forEach((layer) => {
      layer.ownedMaterials?.forEach((material) => ownedMaterials.add(material));
    });
    selection.extraMaterials?.forEach((material) => ownedMaterials.add(material));
    ownedMaterials.forEach((material) => material.dispose());
    selection.extraTextures?.forEach((texture) => texture.dispose());
    selection.extraGeometries?.forEach((geometry) => geometry.dispose());
    selection.pickables.forEach((mesh) => {
      const index = pickables.indexOf(mesh);
      if (index >= 0) pickables.splice(index, 1);
    });
    highlightedLayerKey = null;
    selection = null;
  }

  function highlightSoilLayer(plotId, layerKey) {
    if (!selection || selection.plotId !== plotId) return false;
    highlightedLayerKey = highlightedLayerKey === layerKey ? null : layerKey;
    const highlightColor = new THREE.Color(0x9ff3d6);
    for (const layer of selection.layers) {
      const selected = layer.layerKey === highlightedLayerKey;
      layer.ownedMaterialBases.forEach((base) => {
        const material = base.material;
        if (base.color && material.color) material.color.copy(base.color);
        if (material.emissive) material.emissive.setHex(base.emissiveHex);
        material.emissiveIntensity = base.emissiveIntensity;
        if (selected) {
          if (material.color) material.color.lerp(highlightColor, 0.12);
          if (material.emissive) material.emissive.setHex(0x123b32);
          material.emissiveIntensity = 0.72;
        }
        material.needsUpdate = true;
      });
    }
    return highlightedLayerKey;
  }

  function selectPlot(plotId) {
    if (selection?.plotId === plotId) return true;
    clearSelection();
    const record = records.get(plotId);
    if (!record) return false;

    setOverviewVisible(record, false);
    const group = new THREE.Group();
    group.name = `SelectedPlotSoil_${plotId}`;
    group.position.set(
      record.cell.centerXZ.x,
      record.cell.elevationM + SOIL_BOX_TOP_OFFSET_M,
      record.cell.centerXZ.z,
    );
    group.scale.setScalar(1);
    const layers = [];
    const selectionPickables = [];
    const extraMaterials = [];
    const extraGeometries = [];
    const extraTextures = [];
    record.profile.layers.forEach((layer, index) => {
      const metrics = soilLayerVisualMetrics(
        record.profile,
        index,
        SOIL_INSPECTION_DEPTH_M,
      );
      const layerWidth = record.cell.widthM * 0.9;
      const layerDepth = record.cell.depthM * 0.9;
      const seed = hashSoilSeed(`${record.profile.regionName}:${layer.key}`);
      const cacheKey = `${record.profile.regionName}:${layer.key}`;
      let canvases = soilCanvasCache.get(cacheKey);
      if (!canvases) {
        canvases = createSoilLayerCanvases(layer.base, layer.flecks, seed, {
          style: resolveSoilTextureStyle(layer, index, record.profile.layers.length),
        });
        soilCanvasCache.set(cacheKey, canvases);
      }
      const topFace = createSoilFaceMaterial(
        canvases,
        layerWidth / 2.8,
        layerDepth / 2.8,
        0.06 + index * 0.01,
        'top',
      );
      const xFace = createSoilFaceMaterial(
        canvases,
        layerDepth / 3.2,
        1,
        0.07 + index * 0.012,
        'side',
      );
      const zFace = createSoilFaceMaterial(
        canvases,
        layerWidth / 3.2,
        1,
        0.07 + index * 0.012,
        'side',
      );
      const ownedMaterials = [topFace.material, xFace.material, zFace.material];
      const ownedTextures = [
        ...topFace.textures,
        ...xFace.textures,
        ...zFace.textures,
      ];
      const mesh = new THREE.Mesh(boxGeometry, [
        xFace.material,
        xFace.material,
        topFace.material,
        topFace.material,
        zFace.material,
        zFace.material,
      ]);
      mesh.name = `SelectedSoilLayer_${plotId}_${layer.key}`;
      mesh.scale.set(
        layerWidth,
        metrics.height,
        layerDepth,
      );
      mesh.position.y = metrics.centerY;
      mesh.userData.plotId = plotId;
      mesh.userData.soilLayer = layer;
      mesh.userData.isPlotSoilInspectionLayer = true;
      group.add(mesh);
      selectionPickables.push(mesh);
      pickables.push(mesh);

      const outline = new THREE.LineSegments(edgeGeometry, edgeMaterial);
      mesh.add(outline);
      extraTextures.push(...ownedTextures);
      layers.push({
        mesh,
        index,
        centerY: metrics.centerY,
        layerKey: layer.key,
        baseColor: new THREE.Color(layer.color),
        ownedMaterials,
        ownedMaterialBases: captureMaterialBases(ownedMaterials),
        ownedTextures,
      });
    });

    const parcelWidth = record.cell.widthM * 0.9;
    const parcelDepth = record.cell.depthM * 0.9;
    const topLayer = record.profile.layers[0];
    const topMaterial = new THREE.MeshLambertMaterial({ color: topLayer.color });
    const waterMaterial = new THREE.MeshBasicMaterial({
      color: 0x5eb6c1,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const bundMaterial = new THREE.MeshLambertMaterial({ color: 0x6f6046 });
    extraMaterials.push(topMaterial, waterMaterial, bundMaterial);

    const surfaceGroup = new THREE.Group();
    surfaceGroup.name = `SelectedParcelSurface_${plotId}`;
    group.add(surfaceGroup);

    const cap = new THREE.Mesh(boxGeometry, topMaterial);
    cap.name = `SelectedPlotSurface_${plotId}`;
    cap.scale.set(parcelWidth, 0.12, parcelDepth);
    cap.position.y = 0.06;
    surfaceGroup.add(cap);

    const waterGeometry = new THREE.PlaneGeometry(parcelWidth * 0.86, parcelDepth * 0.86);
    waterGeometry.rotateX(-Math.PI / 2);
    extraGeometries.push(waterGeometry);
    const water = new THREE.Mesh(waterGeometry, waterMaterial);
    water.position.y = 0.125;
    surfaceGroup.add(water);

    const bundHeight = 0.18;
    const bundWidth = 0.28;
    [
      { x: 0, z: -parcelDepth / 2, sx: parcelWidth, sz: bundWidth },
      { x: 0, z: parcelDepth / 2, sx: parcelWidth, sz: bundWidth },
      { x: -parcelWidth / 2, z: 0, sx: bundWidth, sz: parcelDepth },
      { x: parcelWidth / 2, z: 0, sx: bundWidth, sz: parcelDepth },
    ].forEach((bund) => {
      const mesh = new THREE.Mesh(boxGeometry, bundMaterial);
      mesh.position.set(bund.x, 0.09, bund.z);
      mesh.scale.set(bund.sx, bundHeight, bund.sz);
      surfaceGroup.add(mesh);
    });

    const parcelRice = createSelectedParcelRice(
      plotId,
      plotStates[plotId],
      record.cell,
      parcelWidth,
      parcelDepth,
      getRiceModelSet?.(),
    );
    parcelRice.group.position.y = 0.14;
    surfaceGroup.add(parcelRice.group);

    record.regionRoot.add(group);
    selection = {
      plotId,
      record,
      group,
      layers,
      pickables: selectionPickables,
      currentY: group.position.y,
      targetY: record.cell.elevationM + SOIL_INSPECTION_TARGET_Y_M,
      currentGap: 0,
      targetGap: 0,
      currentScale: 1,
      targetScale: SOIL_INSPECTION_BASE_SCALE,
      layersExpanded: false,
      surfaceGroup,
      extraMaterials,
      extraGeometries,
      extraTextures,
      parcelRice,
    };
    setOverviewDimmed(plotId);
    requestSoilGlbLayers(selection);
    return true;
  }

  function adjustSelectionScale(factor) {
    if (!selection) return false;
    const numeric = Number(factor);
    if (!Number.isFinite(numeric) || numeric <= 0) return false;
    selection.targetScale = THREE.MathUtils.clamp(
      selection.targetScale * numeric,
      SOIL_INSPECTION_MIN_SCALE,
      SOIL_INSPECTION_MAX_SCALE,
    );
    return true;
  }

  function resetSelectionScale() {
    if (!selection) return false;
    selection.targetScale = SOIL_INSPECTION_BASE_SCALE;
    return true;
  }

  function setSelectionLayersExpanded(expanded) {
    if (!selection) return false;
    selection.layersExpanded = Boolean(expanded);
    selection.targetGap = selection.layersExpanded ? SOIL_INSPECTION_GAP_M : 0;
    return true;
  }

  function getSelectionPose() {
    if (!selection) return null;
    const surfacePoint = new THREE.Vector3(
      0,
      (selection.surfaceGroup?.position.y || 0) + 0.32,
      0,
    );
    selection.group.localToWorld(surfacePoint);
    return {
      plotId: selection.plotId,
      x: surfacePoint.x,
      y: surfacePoint.y,
      z: surfacePoint.z,
      widthM: selection.record.cell.widthM * 0.9 * selection.group.scale.x,
      depthM: selection.record.cell.depthM * 0.9 * selection.group.scale.z,
    };
  }

  function getSelectionTargetPose() {
    if (!selection) return null;
    const point = selection.group.getWorldPosition(new THREE.Vector3());
    return {
      plotId: selection.plotId,
      x: point.x,
      y: selection.record.cell.elevationM +
        SOIL_INSPECTION_TARGET_Y_M -
        SOIL_INSPECTION_DEPTH_M * SOIL_INSPECTION_BASE_SCALE / 2,
      z: point.z,
      widthM: selection.record.cell.widthM * 0.9 * SOIL_INSPECTION_BASE_SCALE,
      depthM: selection.record.cell.depthM * 0.9 * SOIL_INSPECTION_BASE_SCALE,
    };
  }

  function replaceSelectedRice(plotId, state) {
    if (!selection || selection.plotId !== plotId) return;
    selection.parcelRice?.dispose();
    const parcelWidth = selection.record.cell.widthM * 0.9;
    const parcelDepth = selection.record.cell.depthM * 0.9;
    const parcelRice = createSelectedParcelRice(
      plotId,
      state,
      selection.record.cell,
      parcelWidth,
      parcelDepth,
      getRiceModelSet?.(),
    );
    parcelRice.group.position.y = 0.14;
    selection.surfaceGroup.add(parcelRice.group);
    selection.parcelRice = parcelRice;
  }

  function setRiceModels(models) {
    if (!selection) return false;
    replaceSelectedRice(selection.plotId, plotStates[selection.plotId]);
    return Boolean(models?.size || getRiceModelSet?.()?.size);
  }

  function update(dt, context = {}) {
    if (!selection) return;
    const lerp = Math.min(1, Math.max(0.05, dt * 4.2));
    selection.currentY += (selection.targetY - selection.currentY) * lerp;
    selection.currentGap += (selection.targetGap - selection.currentGap) * lerp;
    selection.currentScale += (selection.targetScale - selection.currentScale) * lerp;
    selection.group.position.y = selection.currentY;
    selection.group.scale.setScalar(selection.currentScale);
    applySelectionLayerPositions(selection, selection.currentGap);
    selection.parcelRice?.update(
      context.time || 0,
      context.weatherSnapshot,
      context.harvestAmount || 0,
    );
  }

  return {
    pickables,
    selectPlot,
    clearSelection,
    adjustSelectionScale,
    resetSelectionScale,
    expandSelectedSoilLayers: () => setSelectionLayersExpanded(true),
    collapseSelectedSoilLayers: () => setSelectionLayersExpanded(false),
    isSelectedSoilExpanded: () => Boolean(selection?.layersExpanded),
    getSelectionPose,
    getSelectionTargetPose,
    update,
    setRiceModels,
    highlightSoilLayer,
    getSelectedPlotId: () => selection?.plotId || null,
  };
}

export function createPaddyFieldScene(
  plotStates = {},
  componentManager = null,
  regionOrRegions = PLAIN_REGION_CONFIG,
  options = {}
) {
  const regions = Array.isArray(regionOrRegions) ? regionOrRegions : [regionOrRegions];
  const totalPlotCount = regions.reduce((total, region) => total + region.cells.length, 0);
  const waterDetailMode = totalPlotCount > 25 ? 'low' : 'high';
  const previewMode = Boolean(options.previewMode);
  const soilProfileMode = Boolean(options.soilProfileMode);
  let currentSoilProfileKey = options.soilProfileKey || 'plain';
  const showTerrainDecor = options.showTerrainDecor !== false && !soilProfileMode;
  const root = new THREE.Group();
  root.name = "OpenRiceFields";
  const registry = new Map();
  const componentRegistry = new Map();
  const pickables = [];
  const componentPickables = [];
  const infrastructurePickables = [];
  const infrastructureRegistry = new Map();
  let soilPickables = [];
  let soilBoxSystem = null;
  const paddyWaterMaterials = [];
  const hydrologyNetworks = {};
  const hydraulicBindings = [];
  const regionRoots = new Map();
  const sitePads = [];
  const manualGateModes = new Map();
  const globalWaterGateState = {
    intakeOpen: true,
    outfallOpen: true,
  };
  const componentVisuals = new Map();
  const resources = {
    geometries: new Set(),
    materials: new Set(),
    textures: new Set(),
    instanced: new Set(),
  };
  let riceBatches;
  let unsubscribeRiceModels = null;
  let riceSceneDisposed = false;
  let riceModelSet = previewMode ? null : getRiceModelSet();
  if (previewMode) {
    const previewRoot = new THREE.Group();
    previewRoot.name = 'RicePreviewPlaceholder';
    riceBatches = {
      root: previewRoot,
      update() {},
      setGlobalInstanceLimit() {},
      dispose() { previewRoot.clear(); },
    };
  } else if (riceModelSet) {
    // Blender 稻株：按生育期/环境胁迫分档的 GLB 几何
    riceBatches = createBlenderRiceBatches(
      plotStates,
      regions,
      options.selectedPlotId ?? null,
      riceModelSet
    );
    riceBatches.setGlobalInstanceLimit(totalPlotCount * PLANTS_PER_PLOT);
  } else {
    // GLB 尚未就绪时先用程序化稻株，加载完成后无缝替换
    riceBatches = createRiceInstanceBatches(plotStates, regions);
    riceBatches.setGlobalInstanceLimit(riceBatches.instanceCapacity);
    unsubscribeRiceModels = onRiceModelsReady((models) => {
      riceModelSet = models;
      soilBoxSystem?.setRiceModels(models);
      if (riceSceneDisposed || !root.parent) return;
      const upgraded = createBlenderRiceBatches(
        plotStates,
        regions,
        options.selectedPlotId ?? null,
        models
      );
      root.remove(riceBatches.root);
      riceBatches.dispose();
      riceBatches = upgraded;
      riceBatches.setGlobalInstanceLimit(totalPlotCount * PLANTS_PER_PLOT);
      root.add(riceBatches.root);
    });
  }
  let simulationAccumulator = 0;
  let elapsedSeconds = 0;

  const worldBounds = regions.flatMap((region) => region.cells.map((cell) => ({
    minX: region.originXZ.x + cell.centerXZ.x - cell.widthM / 2,
    maxX: region.originXZ.x + cell.centerXZ.x + cell.widthM / 2,
    minZ: region.originXZ.z + cell.centerXZ.z - cell.depthM / 2,
    maxZ: region.originXZ.z + cell.centerXZ.z + cell.depthM / 2,
  })));
  const minX = worldBounds.length ? Math.min(...worldBounds.map((item) => item.minX)) : 0;
  const maxX = worldBounds.length ? Math.max(...worldBounds.map((item) => item.maxX)) : 80;
  const minZ = worldBounds.length ? Math.min(...worldBounds.map((item) => item.minZ)) : -20;
  const maxZ = worldBounds.length ? Math.max(...worldBounds.map((item) => item.maxZ)) : 20;

  regions.forEach((region) => {
    const built = buildRegion(
      root,
      region,
      plotStates,
      registry,
      pickables,
      resources,
      infrastructureRegistry,
      infrastructurePickables,
      previewMode,
      showTerrainDecor,
      waterDetailMode,
    );
    if (built?.regionRoot) regionRoots.set(region.id, built.regionRoot);
    if (built?.sitePad) sitePads.push(built.sitePad);
    if (built?.waterMaterials?.length) paddyWaterMaterials.push(...built.waterMaterials);
    if (built?.hydrology) hydrologyNetworks[region.id] = built.hydrology;
    if (built?.hydrology && built?.hydraulicVisuals) {
      hydraulicBindings.push({
        regionId: region.id,
        network: built.hydrology,
        system: createHydraulicSystem(built.hydrology),
        visuals: built.hydraulicVisuals,
      });
    }
  });
  if (soilProfileMode && regions.length) {
    soilBoxSystem = createPlotSoilBoxSystem(
      root,
      regions,
      regionRoots,
      plotStates,
      resources,
      () => riceModelSet,
    );
    soilPickables = soilBoxSystem.pickables;
  }
  root.add(riceBatches.root);

  // P9: 大田外围草地底板 —— 带纹理的草绿平面（同时作为全局设备的拾取面）
  // 位于田块下方（y=-0.62），不会遮挡任何稻田
  const groundWidth = Math.max(130, maxX - minX + 74);
  const groundDepth = Math.max(82, maxZ - minZ + 54);
  const groundGeometry = new THREE.PlaneGeometry(groundWidth, groundDepth);
  groundGeometry.rotateX(-Math.PI / 2);
  const groundTexture = createGrassTexture(
    Math.max(10, groundWidth / 11),
    Math.max(7, groundDepth / 11),
  );
  const groundMaterial = new THREE.MeshLambertMaterial({ map: groundTexture });
  const groundMesh = new THREE.Mesh(groundGeometry, groundMaterial);
  groundMesh.name = "GlobalGround";
  groundMesh.position.set((minX + maxX) / 2, soilProfileMode ? -13.6 : -0.62, (minZ + maxZ) / 2);
  if (soilProfileMode) {
    groundMaterial.transparent = true;
    groundMaterial.opacity = 0;
    groundMaterial.depthWrite = false;
    groundMaterial.colorWrite = false;
  }
  groundMesh.userData.isGlobalGround = true;
  groundMesh.receiveShadow = false;
  root.add(groundMesh);
  resources.geometries.add(groundGeometry);
  resources.materials.add(groundMaterial);
  resources.textures.add(groundTexture);

  const groundPickables = [
    ...sitePads.flatMap((sitePad) => sitePad.meshes),
    groundMesh,
  ];

  function getGroundYAt(x, z) {
    for (const sitePad of sitePads) {
      const hit = sitePad.meshes.find((mesh) => {
        const bounds = mesh.userData.sitePadBounds;
        return bounds && x >= bounds.minX && x <= bounds.maxX && z >= bounds.minZ && z <= bounds.maxZ;
      });
      if (hit) return hit.userData.groundY;
    }
    return sitePads[0]?.topY ?? -0.6;
  }

  function syncComponents() {
    const components = componentManager ? componentManager.components : [];
    const componentsById = new Map(components.map((component) => [component.id, component]));

    for (const [componentId, visual] of componentVisuals) {
      if (componentsById.has(componentId)) continue;
      if (visual.parent) visual.parent.remove(visual);
      disposeFarmComponentVisual(visual);
      componentVisuals.delete(componentId);
      componentRegistry.delete(componentId);
    }

    for (const component of components) {
      const existingVisual = componentVisuals.get(component.id);
      if (existingVisual) {
        setFarmComponentVisualEnabled(existingVisual, component.enabled);
        continue;
      }

      const isGlobal = component.plotId === GLOBAL_PLOT_ID;
      const plot = isGlobal ? null : registry.get(component.plotId);
      if (!isGlobal && !plot) continue;

      const visual = createFarmComponentVisual(component);
      if (isGlobal) {
        // P7: 大田外围设备 —— 直接放在世界坐标，不挂到任何地块 group
        const placement = component.placement || { x: 40, z: -18, rotationY: 0 };
        visual.position.set(
          placement.x,
          getGroundYAt(placement.x, placement.z),
          placement.z,
        );
        visual.rotation.y = globalDeviceRotation(
          component.type,
          placement.x,
          placement.z,
          regions,
          placement.rotationY ?? 0,
        );
        root.add(visual);
      } else {
        const placement = component.placement || componentPlacement(component.type);
        visual.position.set(placement.x, 0.02, placement.z);
        visual.rotation.y = placement.rotationY ?? 0;
        plot.group.add(visual);
        // P5: 灌溉喷水粒子 — 延迟注入 placement 和 plot 边界信息
        if (visual.userData.sprinkler) {
          visual.userData.sprinkler.configure(placement, 5, placement.rotationY ?? 0);
        }
      }
      componentVisuals.set(component.id, visual);
      componentRegistry.set(component.id, {
        group: visual,
        component,
        plotId: component.plotId,
      });
      componentPickables.push(visual);
    }

    for (let index = componentPickables.length - 1; index >= 0; index -= 1) {
      if (!componentVisuals.has(componentPickables[index].userData.componentId)) {
        componentPickables.splice(index, 1);
      }
    }
  }

  function applySoilProfile(nextRegionKey) {
    if (!soilProfileMode || !soilBoxSystem) return false;
    currentSoilProfileKey = nextRegionKey;
    return true;
  }

  syncComponents();

  let lastDispatchContext = {};

  function syncComponentActivity() {
    if (!componentManager) return;
    componentManager.components.forEach((component) => {
      const visual = componentVisuals.get(component.id);
      if (visual) {
        const active = componentManager.isControlComponent(component.id)
          ? componentManager.isActive(component.id)
          : component.enabled;
        setFarmComponentVisualEnabled(visual, active);
      }
    });
  }

  const inletGateColor = new THREE.Color(0x66ddd1);
  const outletGateColor = new THREE.Color(0xe3b05f);
  const closedGateColor = new THREE.Color(0x68746f);

  function syncHydraulicWaterLevels(binding, dt) {
    const levelToWorldY = (level) => -0.065 + THREE.MathUtils.clamp(level, 0, 1) * 0.13;
    const lerp = Math.min(1, Math.max(0.05, dt * 5));
    if (binding.visuals.mainWater) {
      const targetY = levelToWorldY(binding.system.state.mainLevel);
      binding.visuals.mainWater.position.y += (targetY - binding.visuals.mainWater.position.y) * lerp;
    }
    if (binding.visuals.drainWater) {
      const targetY = levelToWorldY(binding.system.state.drainLevel);
      binding.visuals.drainWater.position.y += (targetY - binding.visuals.drainWater.position.y) * lerp;
    }
    for (const branch of binding.visuals.branches || []) {
      const level = binding.system.state.branchLevels[branch.row] ?? binding.system.state.mainLevel;
      const targetY = levelToWorldY(level);
      branch.water.position.y += (targetY - branch.water.position.y) * lerp;
    }
  }

  function syncHydraulicGates(binding) {
    const gates = binding.visuals.gates;
    if (!gates) return;
    for (const entry of binding.visuals.gateEntries || []) {
      const runtime = binding.system.getPlotStatus(entry.plotId);
      gates.setColorAt(entry.inletIndex, runtime?.inletOpen ? inletGateColor : closedGateColor);
      gates.setColorAt(entry.outletIndex, runtime?.outletOpen ? outletGateColor : closedGateColor);
    }
    if (gates.instanceColor) gates.instanceColor.needsUpdate = true;
    if (binding.visuals.sourceEndpoint?.material) {
      binding.visuals.sourceEndpoint.material.emissive.setHex(
        binding.system.state.sourceFlow > 0.005 ? 0x144f48 : 0x000000,
      );
    }
    if (binding.visuals.outfallEndpoint?.material) {
      binding.visuals.outfallEndpoint.material.emissive.setHex(
        binding.system.state.drainFlow > 0.005 ? 0x5b3b10 : 0x000000,
      );
    }
  }

  const flowScratch = new THREE.Object3D();

  function animateCanalFlow(visual, time, active, water, speedScale = 1) {
    const markers = visual?.flowMarkers;
    if (!markers) return;
    markers.visible = active;
    if (!active) return;

    const count = visual.flowCount || 1;
    const span = Math.max(0.4, (visual.flowLength || 1) - 0.4);
    for (let index = 0; index < count; index += 1) {
      const raw = (time * 0.18 * speedScale + index / count + (visual.flowPhase || 0)) % 1;
      const progress = raw < 0 ? raw + 1 : raw;
      const z = visual.flowDirection < 0
        ? span / 2 - progress * span
        : -span / 2 + progress * span;
      flowScratch.position.set(0, (water?.position.y || -0.035) + 0.006, z);
      flowScratch.rotation.set(0, 0, 0);
      flowScratch.scale.set(1, 1, 1);
      flowScratch.updateMatrix();
      markers.setMatrixAt(index, flowScratch.matrix);
    }
    markers.instanceMatrix.needsUpdate = true;
  }

  function syncHydraulicFlow(binding, time) {
    const connections = Object.values(binding.network?.plotConnections || {});
    const inletRows = new Set();
    let anyInletOpen = false;
    let anyOutletOpen = false;
    for (const connection of connections) {
      const runtime = binding.system.getPlotStatus(connection.plotId);
      if (runtime?.inletOpen) {
        anyInletOpen = true;
        inletRows.add(String(connection.row));
      }
      if (runtime?.outletOpen) anyOutletOpen = true;
    }

    animateCanalFlow(
      binding.visuals.mainVisual,
      time,
      anyInletOpen ||
        binding.system.state.sourceFlow > 0.005 ||
        (binding.system.state.intakeGateOpen && binding.system.state.mainLevel > 0.205),
      binding.visuals.mainWater,
      anyInletOpen ? 1.25 : 0.72,
    );
    const drainActive =
      anyOutletOpen ||
      binding.system.state.drainFlow > 0.005 ||
      (binding.system.state.outfallGateOpen && binding.system.state.drainLevel > 0.061);
    animateCanalFlow(
      binding.visuals.drainVisual,
      time,
      drainActive,
      binding.visuals.drainWater,
      anyOutletOpen ? 1.2 : 0.62,
    );
    binding.visuals.outfallFlow?.update(
      time,
      binding.system.state.drainFlow > 0.005,
      THREE.MathUtils.clamp(binding.system.state.drainFlow / 0.12, 0, 1),
    );
    for (const branch of binding.visuals.branches || []) {
      animateCanalFlow(
        branch,
        time,
        inletRows.has(String(branch.row)),
        branch.water,
      );
    }
  }

  function runDispatchTick(context = {}, dtSeconds = 1) {
    lastDispatchContext = { ...lastDispatchContext, ...context };
    const environment = {
      weather: lastDispatchContext.weather,
      weatherSnapshot: lastDispatchContext.weatherSnapshot,
      selectedPlotId: lastDispatchContext.selectedPlotId,
      elapsedSeconds,
    };
    componentManager?.beginAutoControlCycle();
    const irrigationPlotIds = new Set();
    const drainagePlotIds = new Set();
    const manualInletModes = new Map();
    const manualOutletModes = new Map();
    for (const [plotId, modes] of manualGateModes) {
      if (typeof modes.inlet === 'boolean') manualInletModes.set(plotId, modes.inlet);
      if (typeof modes.outlet === 'boolean') manualOutletModes.set(plotId, modes.outlet);
    }
    let globalSupply = 0;
    let globalDrainage = 0;
    const humidityBeforeTick = {};
    Object.values(plotStates).forEach((state) => {
      humidityBeforeTick[state.id] = state.params.humidityPct;
      // 自然环境先推进一次，避免每个组件重复执行天气和回归。
      state.update?.(dtSeconds, {
        ...environment,
        componentEffects: { ...ZERO_COMPONENT_EFFECTS },
      });
      // 随后按固定优先级逐个组件执行，每个组件都基于最新状态重新判断。
      const components = componentManager?.listDispatchComponents(state.id) || [];
      components.forEach((component) => {
        const componentEffects = componentManager.effectsForComponent(state.id, component, {
          params: state.params,
          stage: state.currentStage,
        });
        const waterEffect = Number(componentEffects.waterLevelCmPerSecond) || 0;
        if (waterEffect > 0.0001) irrigationPlotIds.add(state.id);
        if (waterEffect < -0.0001) drainagePlotIds.add(state.id);
        if (component.plotId === GLOBAL_PLOT_ID && waterEffect > 0.0001) globalSupply = 1;
        if (component.plotId === GLOBAL_PLOT_ID && waterEffect < -0.0001) globalDrainage = 1;
        // Water is routed through the canal network; keep all other device effects direct.
        state.applyComponentStep?.(dtSeconds, {
          ...componentEffects,
          waterLevelCmPerSecond: 0,
          hydraulicDrainage: waterEffect < -0.0001,
        });
      });
    });

    for (const binding of hydraulicBindings) {
      const hydraulic = binding.system.step(dtSeconds, {
        plotStates,
        irrigationPlotIds,
        drainagePlotIds,
        weatherSnapshot: environment.weatherSnapshot,
        globalSupply,
        globalDrainage,
        manualInletModes,
        manualOutletModes,
        intakeGateOpen: globalWaterGateState.intakeOpen,
        outfallGateOpen: globalWaterGateState.outfallOpen,
      });
      for (const [plotId, runtime] of Object.entries(hydraulic.runtime)) {
        const connection = binding.network?.plotConnections?.[plotId];
        if (connection) Object.assign(connection, runtime);
        const plot = registry.get(plotId);
        if (plot) {
          plot.waterFlow = runtime;
        }
        const manual = manualGateModes.get(plotId);
        if (manual?.inlet === true && !runtime.inletOpen) delete manual.inlet;
        if (manual?.outlet === true && !runtime.outletOpen) delete manual.outlet;
        if (manual && !Object.keys(manual).length) manualGateModes.delete(plotId);
      }
      for (const [plotId, delta] of Object.entries(hydraulic.deltas)) {
        const state = plotStates[plotId];
        if (!state || Math.abs(delta.deltaCm) < 0.000001) continue;
        state.params.waterLevelCm = Math.max(0, Math.min(12, state.params.waterLevelCm + delta.deltaCm));
        const runtime = hydraulic.runtime[plotId];
        const nextParams = applyHydraulicHumidityFeedback(state.params, dtSeconds, {
          inletFlowCmPerSecond: runtime?.inletFlowCmPerSecond || 0,
          outletFlowCmPerSecond: runtime?.outletFlowCmPerSecond || 0,
          previousHumidityPct: humidityBeforeTick[plotId],
        });
        state.params.humidityPct = nextParams.humidityPct;
        state.seekGrowth?.(state.physiologicalProgress, state.simulatedDay);
      }
      syncHydraulicWaterLevels(binding, dtSeconds);
      syncHydraulicGates(binding);
      syncHydraulicFlow(binding, elapsedSeconds);
    }

    Object.values(plotStates).forEach((state) => {
      const plot = registry.get(state.id);
      if (plot) {
        const waterY = state.params.waterLevelCm / 100 + PADDY_WATER_SURFACE_OFFSET_M;
        plot.targetWaterY = waterY;
        plot.top = waterY + SELECTION_RING_CLEARANCE_M;
      }
    });
    syncComponentActivity();
  }

  function getInfrastructureMeta(infrastructureId) {
    const record = infrastructureRegistry.get(infrastructureId);
    if (!record) return null;
    const binding = hydraulicBindings.find((item) => item.regionId === record.regionId);
    if (!binding) return null;

    if (record.kind === 'plot-gate') {
      const runtime = binding.system.getPlotStatus(record.plotId);
      const gateOpen = record.gate === 'inlet' ? Boolean(runtime?.inletOpen) : Boolean(runtime?.outletOpen);
      const flow = record.gate === 'inlet'
        ? Number(runtime?.inletFlowCmPerSecond) || 0
        : Number(runtime?.outletFlowCmPerSecond) || 0;
      return {
        id: record.id,
        type: 'infrastructure',
        infrastructureKind: record.kind,
        name: `${record.plotName} · ${record.gate === 'inlet' ? '进水闸' : '排水闸'}`,
        facilityLabel: record.gate === 'inlet' ? '田块进水闸' : '田块排水闸',
        locationLabel: `第 ${record.row} 行 · 第 ${record.column} 列 · ${record.gate === 'inlet' ? '西侧' : '东侧'}`,
        status: 'normal',
        gateOpen,
        flowCmPerSecond: flow,
        desc: record.gate === 'inlet'
          ? '从行支渠向当前田块补水，到达阶段水位上限后自动关闭。'
          : '把当前田块的水排入东侧排水渠，到达阶段水位下限后自动关闭。',
      };
    }

    const isSource = record.kind === 'source-intake';
    const gateOpen = isSource
      ? globalWaterGateState.intakeOpen
      : globalWaterGateState.outfallOpen;
    const flow = isSource ? binding.system.state.sourceFlow : binding.system.state.drainFlow;
    return {
      id: record.id,
      type: 'infrastructure',
      infrastructureKind: record.kind,
      name: isSource ? '主渠水源进水门架' : '排水渠总出水口',
      facilityLabel: isSource ? '水源总进水口' : '总出水口',
      locationLabel: isSource ? '主渠起点' : '排水渠末端',
      status: 'normal',
      gateOpen,
      blocked: !gateOpen,
      flowCmPerSecond: flow,
      desc: isSource
        ? '水源经此进入主渠，再由支渠分配到各田块。'
        : '排水渠水流经此排出整个场景，所有田块排水最终汇入这里。',
    };
  }

  return {
    root,
    previewMode,
    soilProfileMode,
    regionConfig: regions[0] || null,
    regionConfigs: regions,
    registry,
    componentRegistry,
    pickables,
    componentPickables,
    infrastructurePickables,
    soilPickables,
    soilBoxSystem,
    hydrologyNetworks,
    hydraulicBindings,
    groundMesh,
    groundPickables,
    sitePads,
    riceBatches,
    applySoilProfile,
    syncComponents,
    getPlotWaterSupply(plotId) {
      return registry.get(plotId)?.meta?.waterSupply || null;
    },
    getInfrastructureMeta,
    getWaterNetworkState() {
      return {
        intakeOpen: globalWaterGateState.intakeOpen,
        outfallOpen: globalWaterGateState.outfallOpen,
        backpressure: hydraulicBindings.some((binding) => binding.system.state.backpressure),
        intakeBlocked: !globalWaterGateState.intakeOpen,
        outfallBlocked: !globalWaterGateState.outfallOpen,
      };
    },
    getGroundYAt,
    getPrimaryGroundY() {
      return sitePads[0]?.topY ?? -0.6;
    },
    isGlobalPlacementAllowed(type, x, z) {
      return isGlobalPlacementAllowed(type, x, z, regions);
    },
    getGlobalDeviceRotation(type, x, z, fallback = 0) {
      return globalDeviceRotation(type, x, z, regions, fallback);
    },
    constrainGlobalPlacement(type, x, z) {
      return constrainGlobalPlacement(type, x, z, regions);
    },
    setGlobalWaterGate(gate, open) {
      if (gate !== 'intake' && gate !== 'outfall') return false;
      const next = Boolean(open);
      if (gate === 'intake') globalWaterGateState.intakeOpen = next;
      else globalWaterGateState.outfallOpen = next;
      runDispatchTick(lastDispatchContext, 0.2);
      return true;
    },
    selectSoilPlot(plotId) {
      return Boolean(soilBoxSystem?.selectPlot(plotId));
    },
    highlightSelectedSoilLayer(plotId, layerKey) {
      return Boolean(soilBoxSystem?.highlightSoilLayer(plotId, layerKey));
    },
    highlightSelectedSoilLayer(plotId, layerKey) {
      return Boolean(soilBoxSystem?.highlightSoilLayer(plotId, layerKey));
    },
    clearSoilPlotSelection() {
      soilBoxSystem?.clearSelection();
    },
    adjustSelectedSoilScale(factor) {
      return Boolean(soilBoxSystem?.adjustSelectionScale(factor));
    },
    resetSelectedSoilScale() {
      return Boolean(soilBoxSystem?.resetSelectionScale());
    },
    expandSelectedSoilLayers() {
      return Boolean(soilBoxSystem?.expandSelectedSoilLayers());
    },
    collapseSelectedSoilLayers() {
      return Boolean(soilBoxSystem?.collapseSelectedSoilLayers());
    },
    isSelectedSoilExpanded() {
      return Boolean(soilBoxSystem?.isSelectedSoilExpanded());
    },
    getSoilInspectionPose() {
      return soilBoxSystem?.getSelectionPose?.() || null;
    },
    getSoilInspectionTargetPose() {
      return soilBoxSystem?.getSelectionTargetPose?.() || null;
    },
    setPlotGate(plotId, gate, mode = null) {
      if (!registry.has(plotId) || (gate !== 'inlet' && gate !== 'outlet')) return false;
      const modes = manualGateModes.get(plotId) || {};
      if (mode === true || mode === false) modes[gate] = mode;
      else delete modes[gate];
      if (Object.keys(modes).length) manualGateModes.set(plotId, modes);
      else manualGateModes.delete(plotId);
      runDispatchTick(lastDispatchContext, 0.2);
      return true;
    },
    dispatchNow() {
      elapsedSeconds += 1;
      runDispatchTick(lastDispatchContext, 1);
      return true;
    },
    update(time, dt, context = {}) {
      const snapshot = context.weatherSnapshot || {};
      for (const material of paddyWaterMaterials) {
        updatePaddyWaterMaterial(material, time, {
          rain: snapshot.rain,
          wind: snapshot.wind,
          light: snapshot.light,
          inletFlow: material.userData.inletFlow,
          outletFlow: material.userData.outletFlow,
        });
      }
      simulationAccumulator += Math.min(Math.max(dt, 0), 1);
      // —— 每秒一次的模拟 tick（参数更新）——
      while (simulationAccumulator >= 1) {
        simulationAccumulator -= 1;
        elapsedSeconds += 1;
        runDispatchTick(context, 1);
      }

      // —— 每帧都做：水面 lerp 平滑升降 ——
      // speed=4 ≈ 0.25s 到达目标，视觉上"缓缓升起"但不拖慢
      const lerp = Math.min(1, dt * 4);
      registry.forEach((plot) => {
        if (plot.waterMesh) {
          const cur = plot.waterMesh.position.y;
          const tgt = plot.targetWaterY ?? cur;
          if (Math.abs(cur - tgt) > 0.0005) {
            plot.waterMesh.position.y = cur + (tgt - cur) * lerp;
          }
        }
        const flow = plot.waterFlow;
        const inletFlow = Number(flow?.inletFlowCmPerSecond) || 0;
        const outletFlow = Number(flow?.outletFlowCmPerSecond) || 0;
        if (plot.waterMesh) {
          const inletTarget = Math.min(1, inletFlow / 0.14);
          const outletTarget = Math.min(1, outletFlow / 0.14);
          plot.waterMesh.userData.inletFlowVisual = smoothRippleFlow(
            plot.waterMesh.userData.inletFlowVisual,
            inletTarget,
            dt,
          );
          plot.waterMesh.userData.outletFlowVisual = smoothRippleFlow(
            plot.waterMesh.userData.outletFlowVisual,
            outletTarget,
            dt,
          );
        }
        const inletVisual = Number(plot.waterMesh?.userData.inletFlowVisual) || 0;
        const outletVisual = Number(plot.waterMesh?.userData.outletFlowVisual) || 0;
        const surfaceY = plot.waterMesh?.position.y ?? 0;
        if (plot.inletJet) {
          plot.inletJet.visible = inletFlow > 0.001;
          if (plot.inletJet.visible) {
            const pulse = 0.86 + Math.sin(time * 8.5) * 0.08;
            plot.inletJet.position.y = surfaceY + 0.28;
            plot.inletJet.scale.y = pulse;
          }
        }
        if (plot.inletRipple) {
          plot.inletRipple.visible = inletVisual > 0.01;
          if (plot.inletRipple.visible) {
            const pulse = 0.82 + (Math.sin(time * 4.6) * 0.5 + 0.5) * 0.38;
            plot.inletRipple.position.y = surfaceY + 0.004;
            plot.inletRipple.scale.setScalar(pulse * (0.35 + inletVisual * 0.65));
          }
        }
        if (plot.outletVortex) {
          plot.outletVortex.visible = outletVisual > 0.01;
          if (plot.outletVortex.visible) {
            plot.outletVortex.position.y = surfaceY + 0.004;
            plot.outletVortex.rotation.y += dt * 1.8;
            plot.outletVortex.scale.setScalar(
              (0.88 + Math.sin(time * 3.8) * 0.08) * (0.35 + outletVisual * 0.65),
            );
          }
        }
      });
      for (const binding of hydraulicBindings) {
        syncHydraulicWaterLevels(binding, dt);
        syncHydraulicFlow(binding, time);
      }

      soilBoxSystem?.update(dt, {
        time,
        weatherSnapshot: context.weatherSnapshot || context.weather,
        harvestAmount: context.harvestAmount || 0,
      });

      riceBatches.update(
        time,
        context.weatherSnapshot || context.weather,
        context.selectedPlotId,
        context.cameraDistance || 0,
        context.harvestAmount || 0
      );

      // P5: 每帧更新灌溉喷水粒子（只有 enabled=true 时才物理模拟）
      // 性能保底：直接遍历 Map，跳过 disabled 的
      componentVisuals.forEach((group) => {
        if (!group.userData.enabled) return;
        const sprinkler = group.userData.sprinkler;
        if (sprinkler) sprinkler.update(dt);
        const drainageJets = group.userData.drainageJets;
        if (drainageJets) {
          drainageJets.forEach((jet, index) => {
            const pulse = 0.96 + Math.sin(time * 8.5 + index * 1.4) * 0.04;
            jet.scale.set(1, pulse, 1);
          });
        }
        const waterFlowMaterials = group.userData.waterFlowMaterials;
        if (waterFlowMaterials) {
          waterFlowMaterials.forEach((material) => {
            const uniforms = material.userData?.waterFlowUniforms;
            if (uniforms) uniforms.uTime.value = time;
          });
        }
        const irrigationJets = group.userData.irrigationJets;
        if (irrigationJets) {
          irrigationJets.forEach((jet, index) => {
            const pulse = 0.9 + Math.sin(time * 5.2 + index * 1.7) * 0.1;
            jet.scale.set(1, pulse, 1);
          });
        }
        const irrigationRotors = group.userData.irrigationRotors;
        if (irrigationRotors) {
          irrigationRotors.forEach((rotor, index) => {
            rotor.rotation.y += dt * (4.2 + index * 0.45);
          });
        }
        const humidifierMist = group.userData.humidifierMist;
        if (humidifierMist) {
          humidifierMist.forEach((puff, index) => {
            const pulse = 0.82 + Math.sin(time * 2.8 + index * 1.1) * 0.18;
            puff.scale.setScalar(pulse);
          });
        }
        const dehumidifierFan = group.userData.dehumidifierFan;
        if (dehumidifierFan) {
          const fans = Array.isArray(dehumidifierFan) ? dehumidifierFan : [dehumidifierFan];
          fans.forEach((fan) => {
            fan.rotation.z += dt * 5.2;
          });
        }
      });
    },
    dispose() {
      riceSceneDisposed = true;
      if (unsubscribeRiceModels) {
        unsubscribeRiceModels();
        unsubscribeRiceModels = null;
      }
      soilBoxSystem?.clearSelection();
      for (const visual of componentVisuals.values()) {
        if (visual.parent) visual.parent.remove(visual);
        disposeFarmComponentVisual(visual);
      }
      componentVisuals.clear();
      componentRegistry.clear();
      componentPickables.length = 0;
      riceBatches.dispose();
      resources.instanced.forEach((mesh) => mesh.dispose());
      resources.instanced.clear();
      resources.geometries.forEach((geometry) => geometry.dispose());
      resources.materials.forEach((material) => material.dispose());
      resources.textures.forEach((texture) => texture.dispose());
    },
  };
}
