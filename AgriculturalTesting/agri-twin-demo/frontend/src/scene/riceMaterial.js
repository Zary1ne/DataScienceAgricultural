import * as THREE from "three";

const NO_WIND = Object.freeze({
  uTime: { value: 0 },
  uWindSpeed: { value: 0 },
});

function growthMorphCode(partKey) {
  if (partKey === "leaves") {
    return `
float leafOpen = smoothstep(aPartPhase, min(aPartPhase + 0.075, 1.0), aGrowth);
float leafLift = smoothstep(aPartPhase + 0.01, min(aPartPhase + 0.19, 1.0), aGrowth);
float leafTip = clamp(aTip, 0.0, 1.0);
transformed.y = mix(0.045 + leafTip * 0.012, transformed.y, leafOpen);
transformed.xz *= mix(0.06, 1.0, leafLift);
float matureDroop = smoothstep(0.78, 1.0, aGrowth) * leafTip * leafTip;
transformed.y -= matureDroop * 0.11;
transformed.xz *= 1.0 + matureDroop * 0.08;`;
  }
  if (partKey === "tillerStems") {
    return `
float tillerOpen = smoothstep(aPartPhase, min(aPartPhase + 0.055, 1.0), aGrowth);
transformed.y *= mix(0.08, 1.0, tillerOpen);
transformed.xz *= mix(0.08, 1.0, tillerOpen);`;
  }
  if (partKey === "panicle") {
    return `
float headOpen = smoothstep(0.545, 0.615, aGrowth);
transformed.y = 1.04 + (transformed.y - 1.04) * mix(0.12, 1.0, headOpen);
transformed.xz *= mix(0.35, 1.0, headOpen);`;
  }
  if (partKey === "grains") {
    return `
float grainPlump = smoothstep(0.69, 0.92, aGrowth);
transformed.y = 1.07 + (transformed.y - 1.07) * mix(0.45, 1.0, grainPlump);
transformed.xz *= mix(0.72, 1.0, grainPlump);`;
  }
  return "";
}

export function createRicePartMaterial(partKey, options = {}) {  const windUniforms = options.windUniforms || NO_WIND;
  const material = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    vertexColors: true,
    side: THREE.DoubleSide,
  });
  const morphCode = growthMorphCode(partKey);

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.uniforms.uWindSpeed = windUniforms.uWindSpeed;
    shader.vertexShader = shader.vertexShader.replace(
      "#include <common>",
      `#include <common>
attribute float aVisible;
attribute float aPhase;
attribute float aSwayAmp;
attribute float aSwayWeight;
attribute float aGrowth;
attribute float aPartPhase;
attribute float aTip;
uniform float uTime;
uniform float uWindSpeed;`
    );
    shader.vertexShader = shader.vertexShader.replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
if (aVisible < 0.5) {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  return;
}
${morphCode}
float riceSwayPhase = uTime * (1.4 + aSwayAmp) + aPhase;
float riceSway = sin(riceSwayPhase) * uWindSpeed * aSwayAmp * aSwayWeight * 0.045;
transformed.x += riceSway * max(transformed.y, 0.0);
transformed.z += cos(riceSwayPhase * 0.73) * riceSway * 0.36 * max(transformed.y, 0.0);`
    );
  };
  material.customProgramCacheKey = () => `rice-growth-${partKey}-v3`;
  return material;
}

/**
 * Blender GLB 稻株材质：模型按生育期/胁迫分档，不再做生长形变，
 * 只保留实例可见性、风摆、顶点色与实例色（健康/枯黄染色）。
 *
 * 贴图来自 GLB 内嵌的 PBR 图集：底色图集只提供明度细节（叶脉/斑驳），
 * 颜色仍由顶点色决定；法线图补叶脉起伏，粗糙度图区分叶面与蜡质茎秆。
 */
export function createBlenderRiceMaterial(options = {}) {
  const windUniforms = options.windUniforms || NO_WIND;
  const map = options.map || null;
  const normalMap = options.normalMap || null;
  const roughnessMap = options.roughnessMap || null;
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map,
    normalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughnessMap,
    roughness: roughnessMap ? 1 : 0.7,
    metalness: 0,
    vertexColors: true,
    side: THREE.DoubleSide,
    envMapIntensity: options.envMapIntensity ?? 0.5,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.uniforms.uWindSpeed = windUniforms.uWindSpeed;
    shader.vertexShader = shader.vertexShader.replace(
      "#include <common>",
      `#include <common>
attribute float aVisible;
attribute float aPhase;
attribute float aSwayAmp;
attribute float aSwayWeight;
uniform float uTime;
uniform float uWindSpeed;`
    );
    shader.vertexShader = shader.vertexShader.replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
if (aVisible < 0.5) {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  return;
}
float riceSwayPhase = uTime * (1.4 + aSwayAmp) + aPhase;
float riceSway = sin(riceSwayPhase) * uWindSpeed * aSwayAmp * aSwayWeight * 0.045;
transformed.x += riceSway * max(transformed.y, 0.0);
transformed.z += cos(riceSwayPhase * 0.73) * riceSway * 0.36 * max(transformed.y, 0.0);`
    );
  };
  material.customProgramCacheKey = () => "rice-blender-standard-v1";
  return material;
}

/**
 * 稻穗贴图 billboard 材质：alphaTest 裁切、双面、风摆与实例可见性。
 */
export function createBlenderRiceCardMaterial(options = {}) {
  const windUniforms = options.windUniforms || NO_WIND;
  const material = new THREE.MeshLambertMaterial({
    map: options.map || null,
    alphaTest: 0.1,
    transparent: false,
    depthWrite: true,
    side: THREE.DoubleSide,
  });
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = windUniforms.uTime;
    shader.uniforms.uWindSpeed = windUniforms.uWindSpeed;
    shader.vertexShader = shader.vertexShader.replace(
      "#include <common>",
      `#include <common>
attribute float aVisible;
attribute float aPhase;
attribute float aSwayAmp;
attribute float aSwayWeight;
uniform float uTime;
uniform float uWindSpeed;`
    );
    shader.vertexShader = shader.vertexShader.replace(
      "#include <begin_vertex>",
      `#include <begin_vertex>
if (aVisible < 0.5) {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
  return;
}
float cardPhase = uTime * (1.4 + aSwayAmp) + aPhase;
float cardSway = sin(cardPhase) * uWindSpeed * aSwayAmp * aSwayWeight * 0.045;
transformed.x += cardSway * max(transformed.y, 0.0);
transformed.z += cos(cardPhase * 0.73) * cardSway * 0.36 * max(transformed.y, 0.0);`
    );
  };
  material.customProgramCacheKey = () => "rice-card-v1";
  return material;
}
