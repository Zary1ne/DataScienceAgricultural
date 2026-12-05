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
  assert.equal(visual.scale.x, 3.5);
});
