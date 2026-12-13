import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { createBlenderRiceBatches } from "../src/scene/blenderRiceBatches.js";

function makeModelSet(keys) {
  const models = new Map();
  for (const key of keys) {
    const geometry = new THREE.BoxGeometry(0.2, 0.5, 0.2);
    geometry.translate(0, 0.25, 0);
    models.set(key, { geometry, height: 0.5 });
  }
  return models;
}

function makeRegion() {
  return [
    {
      originXZ: { x: 0, z: 0 },
      cells: [
        {
          id: "Plain-R01-C01",
          widthM: 10,
          depthM: 10,
          centerXZ: { x: 0, z: 0 },
          elevationM: 0,
          defaultParams: { growthStage: "tillering", healthPct: 100 },
        },
      ],
    },
  ];
}

test("GLB batches allocate instances to the selected stage model", () => {
  const modelSet = makeModelSet(["tillering", "drought", "maturity"]);
  const states = {
    "Plain-R01-C01": {
      params: { growthStage: "tillering", healthPct: 100 },
      physiologicalProgress: 45,
      stressed: false,
      stressReason: null,
    },
  };
  const batches = createBlenderRiceBatches(states, makeRegion(), null, modelSet);
  try {
    assert.equal(batches.groups.get("tillering").mesh.count, 140);
    assert.equal(batches.groups.get("drought").mesh.count, 0);
    batches.update(0, { wind: 1 }, null, 0, 0);
  } finally {
    batches.dispose();
  }
});

test("clump shadows only draw instances backed by real plots", () => {
  const modelSet = makeModelSet(["tillering"]);
  const states = {
    "Plain-R01-C01": {
      params: { growthStage: "tillering", healthPct: 100 },
      physiologicalProgress: 45,
      stressed: false,
      stressReason: null,
    },
  };
  const batches = createBlenderRiceBatches(states, makeRegion(), null, modelSet);
  try {
    const shadows = batches.root.getObjectByName("RiceClumpShadows");
    assert.equal(shadows.count, 140);

    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();
    for (let index = 0; index < shadows.count; index += 1) {
      shadows.getMatrixAt(index, matrix);
      position.setFromMatrixPosition(matrix);
      assert.ok(Number.isFinite(position.x));
      assert.ok(Number.isFinite(position.z));
      assert.ok(position.y > 0, `shadow ${index} should sit above the field`);
    }

    batches.setGlobalInstanceLimit(7000);
    assert.equal(shadows.count, 140);

    const secondCell = {
      ...makeRegion()[0].cells[0],
      id: "Plain-R01-C02",
      centerXZ: { x: 11, z: 0 },
    };
    const twoPlotBatches = createBlenderRiceBatches(
      { ...states, [secondCell.id]: states["Plain-R01-C01"] },
      [{ ...makeRegion()[0], cells: [makeRegion()[0].cells[0], secondCell] }],
      null,
      modelSet
    );
    try {
      assert.equal(
        twoPlotBatches.root.getObjectByName("RiceClumpShadows").count,
        280
      );
    } finally {
      twoPlotBatches.dispose();
    }
  } finally {
    batches.dispose();
  }
});

test("a stressed plot re-allocates to the matching environment model", () => {
  const modelSet = makeModelSet(["tillering", "drought"]);
  const states = {
    "Plain-R01-C01": {
      params: { growthStage: "tillering", healthPct: 40 },
      physiologicalProgress: 45,
      stressed: false,
      stressReason: null,
    },
  };
  const batches = createBlenderRiceBatches(states, makeRegion(), null, modelSet);
  try {
    assert.equal(batches.groups.get("drought").mesh.count, 0);
    states["Plain-R01-C01"].stressed = true;
    states["Plain-R01-C01"].stressReason = "缺水";
    batches.update(1, { wind: 1 }, null, 0, 0);
    assert.equal(batches.groups.get("drought").mesh.count, 140);
    assert.equal(batches.groups.get("tillering").mesh.count, 0);
  } finally {
    batches.dispose();
  }
});

test("LOD hides casters without changing the allocated plot count", () => {
  const modelSet = makeModelSet(["tillering"]);
  const states = {
    "Plain-R01-C01": {
      params: { growthStage: "tillering", healthPct: 100 },
      physiologicalProgress: 45,
      stressed: false,
      stressReason: null,
    },
  };
  const batches = createBlenderRiceBatches(states, makeRegion(), "Plain-R01-C01", modelSet);
  try {
    const group = batches.groups.get("tillering");
    const countBefore = group.mesh.count;
    batches.update(0, { wind: 1 }, "Plain-R01-C01", 500, 0);
    assert.equal(group.mesh.count, countBefore);
    const visible = Array.from(group.visible.array.slice(0, 140));
    assert.ok(visible.every((value) => value === 0 || value === 1));
  } finally {
    batches.dispose();
  }
});

test("mild stress keeps the stage model, severe stress switches morphology", () => {
  const modelSet = makeModelSet(["tillering", "drought"]);
  const states = {
    "Plain-R01-C01": {
      params: { growthStage: "tillering", healthPct: 70 },
      physiologicalProgress: 45,
      stressed: true,
      stressReason: "缺水",
      growthRatePct: 55,
    },
  };
  const batches = createBlenderRiceBatches(states, makeRegion(), null, modelSet);
  try {
    assert.equal(batches.groups.get("tillering").mesh.count, 140);
    assert.equal(batches.groups.get("drought").mesh.count, 0);
    states["Plain-R01-C01"].growthRatePct = 30;
    batches.update(0, { wind: 1 }, null, 0, 0);
    batches.update(0, { wind: 1 }, null, 0, 0);
    assert.equal(batches.groups.get("drought").mesh.count, 140);
    assert.equal(batches.groups.get("tillering").mesh.count, 0);
  } finally {
    batches.dispose();
  }
});

test("textured panicle cards share the plant instance allocation", () => {
  const modelSet = makeModelSet(["tillering"]);
  const cardGeometry = new THREE.BoxGeometry(0.1, 0.3, 0.01);
  cardGeometry.translate(0, 0.5, 0);
  modelSet.get("tillering").cards = {
    geometry: cardGeometry,
    material: new THREE.MeshBasicMaterial({ map: new THREE.Texture() }),
    map: new THREE.Texture(),
  };
  const states = {
    "Plain-R01-C01": {
      params: { growthStage: "tillering", healthPct: 100 },
      physiologicalProgress: 45,
      stressed: false,
      stressReason: null,
    },
  };
  const batches = createBlenderRiceBatches(states, makeRegion(), null, modelSet);
  try {
    const group = batches.groups.get("tillering");
    assert.ok(group.cards);
    assert.equal(group.cards.mesh.count, 140);
    batches.update(0, { wind: 1 }, null, 0, 0);
    assert.equal(group.cards.mesh.count, 140);
    assert.ok(group.cards.visible.array.slice(0, 140).every((value) => value === 0 || value === 1));
  } finally {
    batches.dispose();
  }
});

test("the selected plot switches to its near model when the camera is close", () => {
  const modelSet = makeModelSet(["tillering", "tillering_near"]);
  const states = {
    "Plain-R01-C01": {
      params: { growthStage: "tillering", healthPct: 100 },
      physiologicalProgress: 45,
      stressed: false,
      stressReason: null,
    },
  };
  const batches = createBlenderRiceBatches(states, makeRegion(), "Plain-R01-C01", modelSet);
  try {
    batches.update(0, { wind: 1 }, "Plain-R01-C01", 8, 0);
    batches.update(0, { wind: 1 }, "Plain-R01-C01", 8, 0);
    assert.equal(batches.groups.get("tillering_near").mesh.count, 140);
    assert.equal(batches.groups.get("tillering").mesh.count, 0);
    batches.update(0, { wind: 1 }, "Plain-R01-C01", 60, 0);
    batches.update(0, { wind: 1 }, "Plain-R01-C01", 60, 0);
    assert.equal(batches.groups.get("tillering_near").mesh.count, 0);
    assert.equal(batches.groups.get("tillering").mesh.count, 140);
  } finally {
    batches.dispose();
  }
});
