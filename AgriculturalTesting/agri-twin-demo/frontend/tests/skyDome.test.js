import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import {
  SKY_PRESETS,
  createSkyDome,
  resolveSkyCondition,
} from "../src/scene/skyDome.js";

test("sky condition precedence follows precipitation, cloud and wind state", () => {
  assert.equal(resolveSkyCondition({ isSnow: true, isRain: true }), "snow");
  assert.equal(resolveSkyCondition({ isRain: true, isCloudy: true }), "rain");
  assert.equal(resolveSkyCondition({ isCloudy: true, isWindy: true }), "cloudy");
  assert.equal(resolveSkyCondition({ isWindy: true }), "wind");
  assert.equal(resolveSkyCondition(), "sunny");
});

test("rain and snow use denser low cloud layers than clear weather", () => {
  assert.ok(SKY_PRESETS.rain.lowCloud > SKY_PRESETS.sunny.lowCloud);
  assert.ok(SKY_PRESETS.rain.midCloud > SKY_PRESETS.cloudy.midCloud);
  assert.ok(SKY_PRESETS.snow.sunVisibility < SKY_PRESETS.wind.sunVisibility);
});

test("sky dome follows the camera and smoothly applies weather presets", () => {
  const sky = createSkyDome();
  try {
    assert.equal(sky.mesh.name, "SkyDome");
    assert.equal(sky.mesh.renderOrder, -1000);
    assert.equal(sky.material.side, THREE.BackSide);
    assert.equal(sky.material.depthTest, false);

    sky.setCondition("rain");
    sky.update(12, 100, {
      wind: 0.8,
      cameraPosition: new THREE.Vector3(8, 15, -4),
    });
    assert.deepEqual(sky.mesh.position.toArray(), [8, 15, -4]);
    assert.ok(Math.abs(sky.uniforms.uMidCloud.value - SKY_PRESETS.rain.midCloud) < 1e-6);
    assert.ok(Math.abs(sky.uniforms.uLowCloud.value - SKY_PRESETS.rain.lowCloud) < 1e-6);
    assert.ok(sky.uniforms.uWind.value > 0.79);
  } finally {
    sky.dispose();
  }
});
