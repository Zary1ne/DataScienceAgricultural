// 从 public/models/rice 预加载 Blender 导出的 GLB，转换成可实例化的几何体。
// 只加载一次；失败时保持程序化稻株作为回退。

import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  RICE_PANICLE_CARD_KEYS,
  RICE_STAGE_MODEL_KEYS,
  RICE_STRESS_MODEL_KEYS,
  riceModelUrl,
  ricePanicleCardUrl,
} from "./riceModelCatalog.js";

const MODELS = new Map();
const DETAIL_MODELS = new Map();
const listeners = new Set();
let status = "idle";
let loadPromise = null;
let lastError = null;

export function getRiceModelSet() {
  return status === "ready" ? MODELS : null;
}

export function getRiceModelStatus() {
  return status;
}

export function getRiceModelError() {
  return lastError;
}

/** 模型就绪后回调（已就绪会同步触发）；返回取消订阅函数 */
export function onRiceModelsReady(listener) {
  if (typeof listener !== "function") return () => {};
  if (status === "ready") {
    listener(MODELS);
    return () => {};
  }
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function preloadRiceModels() {
  if (loadPromise) return loadPromise;
  status = "loading";
  const base = (import.meta.env && import.meta.env.BASE_URL) || "/";
  const baseUrl = base.endsWith("/") ? base : `${base}/`;
  const loader = new GLTFLoader();
  const baseKeys = [...RICE_STAGE_MODEL_KEYS, ...RICE_STRESS_MODEL_KEYS];
  const nearKeys = baseKeys.map((key) => `${key}_near`);
  const modelKeys = [...baseKeys, ...nearKeys];
  const loadModel = async (key) => {
    const path = riceModelUrl(key);
    const gltf = await loader.loadAsync(`${baseUrl}${path}`);
    MODELS.set(key, extractRiceModel(gltf, key));
  };

  loadPromise = Promise.allSettled(modelKeys.map(loadModel))
    .then(async (results) => {
      results.forEach((result, index) => {
        if (result.status === "rejected") {
          console.warn(
            `[rice-model] ${modelKeys[index]} failed:`,
            result.reason?.message || result.reason
          );
        }
      });
      if (!baseKeys.every((key) => MODELS.has(key))) {
        throw new Error("base rice models failed to load");
      }

      // 稻穗贴图卡片：与植株 GLB 分开加载，失败时只是没有稻穗，不影响整株
      const cardResults = await Promise.allSettled(
        RICE_PANICLE_CARD_KEYS.map(async (key) => {
          const model = MODELS.get(key);
          if (!model) return;
          const gltf = await loader.loadAsync(
            `${baseUrl}${ricePanicleCardUrl(key)}`
          );
          model.cards = extractRiceCard(gltf, key);
        })
      );
      cardResults.forEach((result, index) => {
        if (result.status === "rejected") {
          console.warn(
            `[rice-model] panicle cards ${RICE_PANICLE_CARD_KEYS[index]} failed:`,
            result.reason?.message || result.reason
          );
        }
      });

      status = "ready";
      for (const listener of listeners) {
        try {
          listener(MODELS);
        } catch (error) {
          console.error("[rice-model] listener failed", error);
        }
      }
      listeners.clear();
      return MODELS;
    })
    .catch((error) => {
      status = "failed";
      lastError = error;
      console.warn("[rice-model] GLB preload failed; procedural rice stays active", error);
      throw error;
    });
  return loadPromise;
}

function extractRiceCard(gltf, key) {
  gltf.scene.updateMatrixWorld(true);
  let source = null;
  gltf.scene.traverse((object) => {
    if (!source && object.isMesh && object.material && object.material.map) {
      source = object;
    }
  });
  if (!source) {
    throw new Error(`Rice card GLB ${key} contains no textured mesh`);
  }
  const geometry = source.geometry.clone();
  geometry.applyMatrix4(source.matrixWorld);
  for (const name of ["uv1", "uv2", "tangent", "skinIndex", "skinWeight", "color"]) {
    if (geometry.attributes[name]) geometry.deleteAttribute(name);
  }
  const count = geometry.attributes.position.count;
  geometry.setAttribute(
    "aSwayWeight",
    new THREE.BufferAttribute(new Float32Array(count).fill(0.9), 1)
  );
  geometry.computeBoundingSphere();

  const map = source.material.map;
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;
  // 稻穗卡片很窄，mipmap 会把 alpha 平均到 0.1 以下导致远距离整张卡片被裁掉
  map.generateMipmaps = false;
  map.minFilter = THREE.LinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  const material = new THREE.MeshLambertMaterial({
    map,
    alphaTest: 0.1,
    transparent: false,
    depthWrite: true,
    side: THREE.DoubleSide,
  });
  return { geometry, material, map };
}

function extractRiceModel(gltf, key) {
  const geometries = [];
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((object) => {
    if (!object.isMesh || !object.geometry) return;
    const geometry = object.geometry.clone();
    geometry.applyMatrix4(object.matrixWorld);
    geometries.push(geometry);
  });
  if (!geometries.length) {
    throw new Error(`Rice GLB ${key} contains no mesh`);
  }
  let geometry = geometries.length === 1
    ? geometries[0]
    : mergeGeometries(geometries.map(prepareAttributes), false);
  if (!geometry) {
    throw new Error(`Rice GLB ${key} merge failed`);
  }
  geometry = prepareAttributes(geometry);
  geometry.computeBoundingBox();
  const bbox = geometry.boundingBox;
  const minY = bbox.min.y;
  const height = Math.max(0.001, bbox.max.y - minY);

  const position = geometry.attributes.position;
  const sway = new Float32Array(position.count);
  for (let index = 0; index < position.count; index += 1) {
    const t = Math.min(1, Math.max(0, (position.getY(index) - minY) / height));
    sway[index] = Math.pow(t, 1.25);
  }
  geometry.setAttribute("aSwayWeight", new THREE.BufferAttribute(sway, 1));
  geometry.computeBoundingSphere();

  const indexCount = geometry.index ? geometry.index.count : position.count;
  return {
    key,
    geometry,
    height,
    triangles: Math.round(indexCount / 3),
  };
}

function prepareAttributes(geometry) {
  for (const name of ["uv", "uv1", "uv2", "tangent", "skinIndex", "skinWeight"]) {
    if (geometry.attributes[name]) geometry.deleteAttribute(name);
  }
  if (!geometry.attributes.normal) geometry.computeVertexNormals();
  if (!geometry.attributes.color) {
    const count = geometry.attributes.position.count;
    const colors = new Float32Array(count * 3).fill(1);
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  }
  return geometry;
}

/** 近景面板用的高精度生育期模型，按需加载并缓存。 */
export async function loadRiceDetailModel(stageKey) {
  if (DETAIL_MODELS.has(stageKey)) return DETAIL_MODELS.get(stageKey);
  const base = (import.meta.env && import.meta.env.BASE_URL) || "/";
  const baseUrl = base.endsWith("/") ? base : `${base}/`;
  const loader = new GLTFLoader();
  const gltf = await loader.loadAsync(
    `${baseUrl}${riceModelUrl(stageKey, { detail: true })}`
  );
  const model = extractRiceModel(gltf, `${stageKey}_detail`);
  DETAIL_MODELS.set(stageKey, model);
  return model;
}

export function getRiceDetailModel(stageKey) {
  return DETAIL_MODELS.get(stageKey) || null;
}
