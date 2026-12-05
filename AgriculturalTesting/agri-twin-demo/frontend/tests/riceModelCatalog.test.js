import assert from "node:assert/strict";
import test from "node:test";
import {
  RICE_STAGE_MODEL_KEYS,
  RICE_STRESS_MODEL_KEYS,
  riceModelUrl,
  selectRiceModel,
  stressModelForReason,
} from "../src/scene/riceModelCatalog.js";

test("healthy plots follow the seven growth-stage models", () => {
  const cases = [
    [0, "germination"],
    [5, "germination"],
    [15, "seedling"],
    [35, "tillering"],
    [55, "jointing"],
    [70, "heading"],
    [85, "filling"],
    [95, "maturity"],
    [100, "maturity"],
  ];
  for (const [progress, expected] of cases) {
    const result = selectRiceModel({ progress, stressed: false });
    assert.equal(result.kind, "stage");
    assert.equal(result.modelKey, expected, `progress ${progress}`);
    assert.equal(result.stageKey, expected);
  }
});

test("stress reasons map to the six environment models", () => {
  const mapping = {
    缺水: "drought",
    空气干燥: "drought",
    积水: "waterlogging",
    湿度过高: "waterlogging",
    低温: "cold",
    高温: "heat",
    寡照: "shade",
  };
  for (const [reason, key] of Object.entries(mapping)) {
    assert.equal(stressModelForReason(reason), key);
    const result = selectRiceModel({ progress: 45, stressed: true, stressReason: reason });
    assert.equal(result.kind, "stress");
    assert.equal(result.modelKey, key, reason);
  }
});

test("stress models are not used before the seedling stage ends", () => {
  for (const progress of [0, 12, 25]) {
    const result = selectRiceModel({ progress, stressed: true, stressReason: "缺水" });
    assert.equal(result.kind, "stage");
    assert.equal(result.modelKey, result.stageKey);
  }
});

test("waterlogging at late maturity switches to lodging", () => {
  const result = selectRiceModel({ progress: 70, stressed: true, stressReason: "积水" });
  assert.equal(result.modelKey, "lodging");
  assert.equal(result.kind, "stress");
});

test("unknown or missing stress reasons keep the stage model", () => {
  for (const reason of [null, "", "CO₂不足", "未知原因"]) {
    const result = selectRiceModel({ progress: 60, stressed: true, stressReason: reason });
    assert.equal(result.kind, "stage");
  }
});

test("model URLs resolve to the public GLB layout", () => {
  assert.equal(riceModelUrl("tillering"), "models/rice/stages/tillering.glb");
  assert.equal(
    riceModelUrl("maturity", { detail: true }),
    "models/rice/stages_detail/maturity.glb"
  );
  assert.equal(riceModelUrl("drought"), "models/rice/stress/drought.glb");
  assert.equal(riceModelUrl("maturity_near"), "models/rice/stages_near/maturity.glb");
  assert.equal(riceModelUrl("drought_near"), "models/rice/stress_near/drought.glb");
  assert.equal(riceModelUrl("unknown"), null);
  assert.equal(RICE_STAGE_MODEL_KEYS.length, 7);
  assert.equal(RICE_STRESS_MODEL_KEYS.length, 6);
});
