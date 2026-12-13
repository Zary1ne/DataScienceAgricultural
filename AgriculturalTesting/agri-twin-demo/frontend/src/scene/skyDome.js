import * as THREE from "three";

const SKY_RADIUS = 300;

export const SKY_PRESETS = Object.freeze({
  sunny: Object.freeze({
    zenith: 0x3b7eb7,
    horizon: 0xd6ebf2,
    ground: 0x8da4a2,
    cloud: 0xffffff,
    cloudShadow: 0xb9c9cf,
    highCloud: 0.3,
    midCloud: 0.16,
    lowCloud: 0.04,
    cloudOpacity: 0.78,
    sunVisibility: 1,
  }),
  cloudy: Object.freeze({
    zenith: 0x6898ba,
    horizon: 0xd5e4e8,
    ground: 0x91a3a1,
    cloud: 0xf3f7f8,
    cloudShadow: 0xb3c1c7,
    highCloud: 0.4,
    midCloud: 0.62,
    lowCloud: 0.24,
    cloudOpacity: 0.86,
    sunVisibility: 0.34,
  }),
  rain: Object.freeze({
    zenith: 0x172633,
    horizon: 0x475963,
    ground: 0x43534f,
    cloud: 0xa8b3b8,
    cloudShadow: 0x4b5862,
    highCloud: 0.66,
    midCloud: 0.95,
    lowCloud: 0.9,
    cloudOpacity: 1,
    sunVisibility: 0.04,
  }),
  snow: Object.freeze({
    zenith: 0x586d7a,
    horizon: 0xbecbd1,
    ground: 0x8d9b9b,
    cloud: 0xebf2f5,
    cloudShadow: 0x9eabb2,
    highCloud: 0.54,
    midCloud: 0.84,
    lowCloud: 0.72,
    cloudOpacity: 0.94,
    sunVisibility: 0.1,
  }),
  wind: Object.freeze({
    zenith: 0x3d6382,
    horizon: 0xc1d4dd,
    ground: 0x879a97,
    cloud: 0xe5edf0,
    cloudShadow: 0xa0b1b9,
    highCloud: 0.64,
    midCloud: 0.48,
    lowCloud: 0.18,
    cloudOpacity: 0.84,
    sunVisibility: 0.45,
  }),
});

export function resolveSkyCondition({
  isSnow = false,
  isRain = false,
  isCloudy = false,
  isWindy = false,
} = {}) {
  if (isSnow) return "snow";
  if (isRain) return "rain";
  if (isCloudy) return "cloudy";
  if (isWindy) return "wind";
  return "sunny";
}

const VERTEX_SHADER = `
  varying vec3 vDirection;

  void main() {
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vDirection = normalize(worldPosition.xyz - cameraPosition);
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const FRAGMENT_SHADER = `
  uniform float uTime;
  uniform float uWind;
  uniform float uHighCloud;
  uniform float uMidCloud;
  uniform float uLowCloud;
  uniform float uCloudOpacity;
  uniform float uSunVisibility;
  uniform vec3 uZenithColor;
  uniform vec3 uHorizonColor;
  uniform vec3 uGroundColor;
  uniform vec3 uCloudColor;
  uniform vec3 uCloudShadowColor;
  uniform vec3 uSunColor;
  uniform vec3 uSunDirection;
  varying vec3 vDirection;

  float hash21(vec2 point) {
    point = fract(point * vec2(123.34, 456.21));
    point += dot(point, point + 45.32);
    return fract(point.x * point.y);
  }

  float noise2(vec2 point) {
    vec2 cell = floor(point);
    vec2 local = fract(point);
    local = local * local * (3.0 - 2.0 * local);
    float a = hash21(cell);
    float b = hash21(cell + vec2(1.0, 0.0));
    float c = hash21(cell + vec2(0.0, 1.0));
    float d = hash21(cell + vec2(1.0, 1.0));
    return mix(mix(a, b, local.x), mix(c, d, local.x), local.y);
  }

  float cloudNoise(vec2 point) {
    return noise2(point) * 0.64 + noise2(point * 2.07 + 9.4) * 0.36;
  }

  void main() {
    vec3 direction = normalize(vDirection);
    float upward = clamp(direction.y, -1.0, 1.0);
    float skyBlend = smoothstep(0.0, 0.7, max(upward, 0.0));
    vec3 sky = mix(uHorizonColor, uZenithColor, skyBlend);
    vec3 lowerSky = mix(uGroundColor, uHorizonColor, smoothstep(-0.38, 0.02, upward));
    sky = mix(lowerSky, sky, smoothstep(-0.06, 0.12, upward));

    vec2 cloudUv = direction.xz / (abs(direction.y) + 0.26);
    float motion = uTime * (0.16 + uWind * 0.9);
    float high = smoothstep(mix(0.7, 0.42, uHighCloud), 0.84, cloudNoise(cloudUv * 0.72 + vec2(motion * 0.018, motion * 0.004))) * uHighCloud;
    float middle = smoothstep(mix(0.72, 0.43, uMidCloud), 0.86, cloudNoise(cloudUv * 1.5 - vec2(motion * 0.031, -motion * 0.008))) * uMidCloud;
    float low = smoothstep(mix(0.76, 0.5, uLowCloud), 0.9, cloudNoise(cloudUv * 2.75 + vec2(-motion * 0.052, motion * 0.014))) * uLowCloud;
    float horizonMask = smoothstep(-0.12, 0.1, upward);
    float coverage = clamp((high * 0.4 + middle * 0.76 + low * 1.08) * horizonMask, 0.0, 1.0);
    float cloudLight = 0.58 + (1.0 - low) * 0.42;
    vec3 clouds = mix(uCloudShadowColor, uCloudColor, cloudLight);
    sky = mix(sky, clouds, coverage * uCloudOpacity * 0.92);

    vec3 sunDirection = normalize(uSunDirection);
    float sunDot = max(dot(direction, sunDirection), 0.0);
    float sunDisc = smoothstep(0.99925, 0.99982, sunDot);
    float sunGlow = pow(sunDot, 20.0) * 0.34 + pow(sunDot, 6.0) * 0.07;
    float sunMask = (1.0 - coverage * 0.92) * uSunVisibility;
    sky += uSunColor * (sunDisc * 1.3 + sunGlow) * sunMask;

    float dither = (hash21(gl_FragCoord.xy) - 0.5) / 255.0;
    gl_FragColor = vec4(sky + dither, 1.0);
  }
`;

const COLOR_KEYS = ["zenith", "horizon", "ground", "cloud", "cloudShadow"];
const CLOUD_KEYS = ["highCloud", "midCloud", "lowCloud", "cloudOpacity", "sunVisibility"];

function presetTarget(preset) {
  return {
    colors: Object.fromEntries(COLOR_KEYS.map((key) => [key, new THREE.Color(preset[key])])),
    values: Object.fromEntries(CLOUD_KEYS.map((key) => [key, preset[key]])),
  };
}

export function createSkyDome(options = {}) {
  const radius = Number(options.radius) || SKY_RADIUS;
  const geometry = new THREE.SphereGeometry(radius, 32, 18);
  const initial = SKY_PRESETS.sunny;
  const uniforms = {
    uTime: { value: 0 },
    uWind: { value: 0 },
    uHighCloud: { value: initial.highCloud },
    uMidCloud: { value: initial.midCloud },
    uLowCloud: { value: initial.lowCloud },
    uCloudOpacity: { value: initial.cloudOpacity },
    uSunVisibility: { value: initial.sunVisibility },
    uZenithColor: { value: new THREE.Color(initial.zenith) },
    uHorizonColor: { value: new THREE.Color(initial.horizon) },
    uGroundColor: { value: new THREE.Color(initial.ground) },
    uCloudColor: { value: new THREE.Color(initial.cloud) },
    uCloudShadowColor: { value: new THREE.Color(initial.cloudShadow) },
    uSunColor: { value: new THREE.Color(0xfff0c8) },
    uSunDirection: { value: new THREE.Vector3(0.42, 0.56, 0.72).normalize() },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "SkyDome";
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;

  let target = presetTarget(initial);
  let currentWind = 0;
  const colorUniformByKey = {
    zenith: uniforms.uZenithColor.value,
    horizon: uniforms.uHorizonColor.value,
    ground: uniforms.uGroundColor.value,
    cloud: uniforms.uCloudColor.value,
    cloudShadow: uniforms.uCloudShadowColor.value,
  };
  const valueUniformByKey = {
    highCloud: uniforms.uHighCloud,
    midCloud: uniforms.uMidCloud,
    lowCloud: uniforms.uLowCloud,
    cloudOpacity: uniforms.uCloudOpacity,
    sunVisibility: uniforms.uSunVisibility,
  };

  function setCondition(condition) {
    const preset = SKY_PRESETS[condition] || SKY_PRESETS.sunny;
    target = presetTarget(preset);
  }

  function update(time, dt, { wind = 0, cameraPosition = null } = {}) {
    uniforms.uTime.value = Number(time) || 0;
    const nextWind = THREE.MathUtils.clamp(Number(wind) || 0, 0, 1);
    currentWind += (nextWind - currentWind) * Math.min(1, Math.max(0, dt) * 2.2);
    uniforms.uWind.value = currentWind;

    const blend = 1 - Math.exp(-Math.max(0, dt) * 1.55);
    for (const key of COLOR_KEYS) {
      colorUniformByKey[key].lerp(target.colors[key], blend);
    }
    for (const key of CLOUD_KEYS) {
      const uniform = valueUniformByKey[key];
      uniform.value += (target.values[key] - uniform.value) * blend;
    }
    if (cameraPosition) mesh.position.copy(cameraPosition);
  }

  function dispose() {
    geometry.dispose();
    material.dispose();
  }

  return { mesh, geometry, material, uniforms, setCondition, update, dispose };
}
