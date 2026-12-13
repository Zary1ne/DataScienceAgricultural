import test from "node:test";
import assert from "node:assert/strict";

import { createFarmComponentVisual } from "../src/scene/farmComponentVisualFactory.js";

test("global irrigation station exposes two pipe jets and running rotors", () => {
  const visual = createFarmComponentVisual({
    id: "station-1",
    type: "irrigationStation",
    plotId: "global",
    enabled: true,
  });
  assert.equal(visual.userData.irrigationJets.length, 2);
  assert.equal(visual.userData.irrigationRotors.length, 2);
  assert.ok(visual.userData.irrigationIndicator);
  assert.equal(visual.userData.waterFlowMaterials.length, 2);
  assert.ok(visual.userData.waterFlowMaterials.every((material) => material.isShaderMaterial));
  assert.equal(visual.scale.x, 3.5);
});

test("drainage station outlet uses animated water-flow shader jets", () => {
  const visual = createFarmComponentVisual({
    id: "drainage-station-1",
    type: "drainageStation",
    plotId: "global",
    enabled: true,
  });

  assert.equal(visual.userData.drainageJets.length, 2);
  assert.equal(visual.userData.waterFlowMaterials.length, 2);
  visual.userData.drainageJets.forEach((jet) => {
    assert.equal(jet.visible, true);
    assert.equal(jet.userData.keepMaterialState, true);
    assert.ok(Number.isFinite(jet.material.userData.waterFlowUniforms.uTime.value));
  });
});
