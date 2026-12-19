import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

export const SOIL_GLB_DIMENSIONS = Object.freeze({
  width: 4.8,
  depth: 4.8,
  height: 1.2,
  layerThresholds: Object.freeze([1, 0.77, 0.37]),
});

export const SOIL_GLB_MODELS = Object.freeze({
  plain: Object.freeze({
    path: 'models/soil/agritwin_soil_detail.glb',
    width: 4.8,
    depth: 4.8,
    height: 1.2,
    layerThresholds: Object.freeze([1, 0.77, 0.37]),
  }),
  hill: Object.freeze({
    path: 'models/soil/red_soil_detail.glb',
    width: 4.8,
    depth: 4.8,
    height: 1.18,
    layerThresholds: Object.freeze([0.99, 0.76, 0.38]),
  }),
  south: Object.freeze({
    path: 'models/soil/karst_soil_detail.glb',
    width: 4.8,
    depth: 4.8,
    height: 1.37,
    layerThresholds: Object.freeze([1.15, 0.87, 0.44]),
  }),
});

const soilSourcePromises = new Map();

function assetUrl(path) {
  const base = (import.meta.env && import.meta.env.BASE_URL) || "/";
  const normalizedBase = base.endsWith("/") ? base : `${base}/`;
  return `${normalizedBase}${path}`;
}

export function getSoilGlbModelConfig(regionKey = 'plain') {
  return SOIL_GLB_MODELS[regionKey] || null;
}

export function loadSoilDetailSource(regionKey = 'plain') {
  const config = getSoilGlbModelConfig(regionKey);
  if (!config) {
    return Promise.reject(new Error(`No soil GLB configured for region: ${regionKey}`));
  }
  if (!soilSourcePromises.has(regionKey)) {
    const loader = new GLTFLoader();
    const promise = loader.loadAsync(assetUrl(config.path))
      .then((gltf) => {
        gltf.scene.updateMatrixWorld(true);
        return gltf.scene;
      })
      .catch((error) => {
        soilSourcePromises.delete(regionKey);
        throw error;
      });
    soilSourcePromises.set(regionKey, promise);
  }
  return soilSourcePromises.get(regionKey);
}

export function soilGlbLayerIndex(y, thresholds = SOIL_GLB_DIMENSIONS.layerThresholds) {
  const [topMin, secondMin, thirdMin] = thresholds;
  if (y >= topMin) return 0;
  if (y >= secondMin) return 1;
  if (y >= thirdMin) return 2;
  return 3;
}

const TEXTURE_KEYS = [
  "map",
  "normalMap",
  "roughnessMap",
  "metalnessMap",
  "aoMap",
  "emissiveMap",
];

function cloneSourceMaterial(source, materialCache) {
  if (materialCache.has(source)) return materialCache.get(source);
  const cloned = source.clone();
  TEXTURE_KEYS.forEach((key) => {
    const texture = cloned[key];
    if (!texture) return;
    texture.anisotropy = 8;
    texture.needsUpdate = true;
  });
  materialCache.set(source, cloned);
  return cloned;
}

export function instantiateSoilGlbLayers(source, dimensions = {}, sourceModel = {}) {
  const width = Number(dimensions.width) || SOIL_GLB_DIMENSIONS.width;
  const depth = Number(dimensions.depth) || SOIL_GLB_DIMENSIONS.depth;
  const height = Number(dimensions.height) || SOIL_GLB_DIMENSIONS.height;
  const sourceWidth = Number(sourceModel.width) || SOIL_GLB_DIMENSIONS.width;
  const sourceDepth = Number(sourceModel.depth) || SOIL_GLB_DIMENSIONS.depth;
  const sourceHeight = Number(sourceModel.height) || SOIL_GLB_DIMENSIONS.height;
  const thresholds = Array.isArray(sourceModel.layerThresholds) && sourceModel.layerThresholds.length === 3
    ? sourceModel.layerThresholds
    : SOIL_GLB_DIMENSIONS.layerThresholds;
  source.updateMatrixWorld(true);

  const buckets = [[], [], [], []];
  source.traverse((object) => {
    if (!object.isMesh || !object.geometry) return;
    const bounds = new THREE.Box3().setFromObject(object);
    const centerY = (bounds.min.y + bounds.max.y) / 2;
    buckets[soilGlbLayerIndex(centerY, thresholds)].push(object);
  });

  const materialCache = new Map();
  const layers = buckets.map((objects, index) => {
    const group = new THREE.Group();
    group.name = `SoilGlbLayer_${index}`;
    const groupMaterials = new Set();
    const position = new THREE.Vector3();
    const quaternion = new THREE.Quaternion();
    const scale = new THREE.Vector3();

    objects.forEach((sourceMesh) => {
      sourceMesh.matrixWorld.decompose(position, quaternion, scale);
      const sourceMaterial = sourceMesh.material;
      const material = Array.isArray(sourceMaterial)
        ? sourceMaterial.map((item) => {
            const cloned = cloneSourceMaterial(item, materialCache);
            groupMaterials.add(cloned);
            return cloned;
          })
        : cloneSourceMaterial(sourceMaterial, materialCache);
      if (!Array.isArray(material)) groupMaterials.add(material);

      const mesh = new THREE.Mesh(sourceMesh.geometry, material);
      mesh.name = sourceMesh.name;
      mesh.position.copy(position);
      mesh.quaternion.copy(quaternion);
      mesh.scale.copy(scale);
      mesh.castShadow = false;
      mesh.receiveShadow = false;
      mesh.frustumCulled = true;
      group.add(mesh);
    });

    group.scale.set(
      width / sourceWidth,
      height / sourceHeight,
      depth / sourceDepth,
    );
    group.position.set(0, -height, 0);
    group.userData.ownedMaterials = [...groupMaterials];
    return group;
  });

  return {
    layers,
    baseY: -height,
    empty: buckets.every((bucket) => bucket.length === 0),
  };
}
