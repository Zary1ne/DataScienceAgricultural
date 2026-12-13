// 室外天空环境贴图：给 MeshStandardMaterial 提供环境反射/环境漫反射，
// 让叶片有蜡质高光和天光过渡，而不是纯平行光的死板漫反射。
// 用程序化渐变生成，不额外请求 HDRI 资源；按 renderer 缓存 PMREM 结果。

import * as THREE from "three";

const ENV_CACHE = new WeakMap();

const SKY_TOP = new THREE.Color(0x24374f);
const SKY_HORIZON = new THREE.Color(0x6d879c);
const SKY_GROUND = new THREE.Color(0x121a13);

function createSkyTexture() {
  const width = 96;
  const height = 48;
  const data = new Uint8Array(width * height * 4);
  const color = new THREE.Color();
  for (let y = 0; y < height; y += 1) {
    // DataTexture 第 0 行对应 v=0（天底），最后一行对应 v=1（天顶）
    const t = y / (height - 1);
    if (t < 0.5) {
      color.copy(SKY_GROUND).lerp(SKY_HORIZON, THREE.MathUtils.smoothstep(t * 2, 0, 1));
    } else {
      color.copy(SKY_HORIZON).lerp(SKY_TOP, THREE.MathUtils.smoothstep((t - 0.5) * 2, 0, 1));
    }
    const r = Math.round(color.r * 255);
    const g = Math.round(color.g * 255);
    const b = Math.round(color.b * 255);
    for (let x = 0; x < width; x += 1) {
      const index = (y * width + x) * 4;
      data[index] = r;
      data[index + 1] = g;
      data[index + 2] = b;
      data[index + 3] = 255;
    }
  }
  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** 给场景挂上室外环境贴图；同一 renderer 只烘焙一次。 */
export function applyOutdoorEnvironment(scene, renderer) {
  if (!scene || !renderer) return null;
  let env = ENV_CACHE.get(renderer);
  if (!env) {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const source = createSkyTexture();
    env = pmrem.fromEquirectangular(source).texture;
    source.dispose();
    pmrem.dispose();
    ENV_CACHE.set(renderer, env);
  }
  scene.environment = env;
  return env;
}
