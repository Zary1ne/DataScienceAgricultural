import assert from "node:assert/strict";
import test from "node:test";
import {
  SNOW_PARTICLE_COUNT,
  createSnowParticles,
} from "../src/scene/snowParticles.js";

test("snow uses a fixed medium particle count and starts hidden", () => {
  const snow = createSnowParticles();
  try {
    const positions = snow.geometry.getAttribute("position");
    assert.equal(SNOW_PARTICLE_COUNT, 1200);
    assert.equal(snow.points.name, "SnowParticles");
    assert.equal(snow.points.visible, false);
    assert.equal(positions.count, SNOW_PARTICLE_COUNT);
    assert.equal(snow.geometry.getAttribute("aSpeed").count, SNOW_PARTICLE_COUNT);
    assert.equal(snow.geometry.getAttribute("aSize").count, SNOW_PARTICLE_COUNT);
  } finally {
    snow.dispose();
  }
});

test("snow updates time and wind without changing its particle count", () => {
  const snow = createSnowParticles({ count: 32 });
  try {
    snow.update({ time: 12.5, wind: 0.7 });
    assert.equal(snow.uniforms.uTime.value, 12.5);
    assert.equal(snow.uniforms.uWind.value, 0.7);
    assert.equal(snow.geometry.getAttribute("position").count, 32);

    snow.update({ time: 1, wind: 5 });
    assert.equal(snow.uniforms.uWind.value, 1);
  } finally {
    snow.dispose();
  }
});
