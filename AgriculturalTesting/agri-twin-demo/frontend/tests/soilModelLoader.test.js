import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import {
  getSoilGlbModelConfig,
  instantiateSoilGlbLayers,
  soilGlbLayerIndex,
} from "../src/scene/soilModelLoader.js";

test("soil GLB height ranges map to the four soil layers", () => {
  assert.equal(soilGlbLayerIndex(1.1), 0);
  assert.equal(soilGlbLayerIndex(0.9), 1);
  assert.equal(soilGlbLayerIndex(0.5), 2);
  assert.equal(soilGlbLayerIndex(0.1), 3);
});

test("soil GLB meshes are grouped into four independently movable layers", () => {
  const source = new THREE.Group();
  const geometry = new THREE.BoxGeometry(1, 0.2, 1);
  const material = new THREE.MeshStandardMaterial({ color: 0x665544 });
  [1.1, 0.9, 0.5, 0.1].forEach((y, index) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `layer-${index}`;
    mesh.position.y = y;
    source.add(mesh);
  });

  const model = instantiateSoilGlbLayers(source, {
    width: 9,
    depth: 9,
    height: 3.2,
  });

  assert.equal(model.layers.length, 4);
  assert.equal(model.baseY, -3.2);
  assert.ok(model.layers.every((group) => group.children.length === 1));
  assert.ok(model.layers.every((group) => group.position.y === -3.2));
  assert.ok(Math.abs(model.layers[0].scale.y - 3.2 / 1.2) < 1e-6);
  assert.notEqual(model.layers[0].children[0].material, material);
});

test("Xiangzhong selects the red-soil GLB with its own layer thresholds", () => {
  const config = getSoilGlbModelConfig("hill");
  assert.equal(config?.path, "models/soil/red_soil_detail.glb");
  assert.equal(config?.height, 1.18);
  assert.deepEqual(
    [1.1, 0.9, 0.5, 0.1].map((y) => soilGlbLayerIndex(y, config.layerThresholds)),
    [0, 1, 2, 3],
  );
  assert.equal(getSoilGlbModelConfig("mountain"), null);
});

test("red-soil GLB scales from its own 1.18m source height", () => {
  const config = getSoilGlbModelConfig("hill");
  const source = new THREE.Group();
  const geometry = new THREE.BoxGeometry(1, 0.2, 1);
  const material = new THREE.MeshStandardMaterial({ color: 0x665544 });
  [1.1, 0.9, 0.5, 0.1].forEach((y, index) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `red-layer-${index}`;
    mesh.position.y = y;
    source.add(mesh);
  });

  const model = instantiateSoilGlbLayers(source, {
    width: 9,
    depth: 9,
    height: 3.2,
  }, config);

  assert.equal(model.layers.length, 4);
  assert.ok(Math.abs(model.layers[0].scale.y - 3.2 / 1.18) < 1e-6);
});

test("South selects the karst GLB with 1.37m layer thresholds", () => {
  const config = getSoilGlbModelConfig("south");
  assert.equal(config?.path, "models/soil/karst_soil_detail.glb");
  assert.equal(config?.height, 1.37);
  assert.deepEqual(
    [1.2, 1.0, 0.6, 0.2].map((y) => soilGlbLayerIndex(y, config.layerThresholds)),
    [0, 1, 2, 3],
  );
});

test("karst GLB scales from its own 1.37m source height", () => {
  const config = getSoilGlbModelConfig("south");
  const source = new THREE.Group();
  const geometry = new THREE.BoxGeometry(1, 0.2, 1);
  const material = new THREE.MeshStandardMaterial({ color: 0x665544 });
  [1.2, 1.0, 0.6, 0.2].forEach((y, index) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `karst-layer-${index}`;
    mesh.position.y = y;
    source.add(mesh);
  });

  const model = instantiateSoilGlbLayers(source, {
    width: 9,
    depth: 9,
    height: 3.2,
  }, config);

  assert.equal(model.layers.length, 4);
  assert.ok(Math.abs(model.layers[0].scale.y - 3.2 / 1.37) < 1e-6);
});
