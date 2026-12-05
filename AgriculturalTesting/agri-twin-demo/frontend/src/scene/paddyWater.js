import * as THREE from "three";

const VERTEX_SHADER = `
  uniform float uTime;
  uniform float uWind;
  uniform float uPhase;
  uniform float uWaveScale;
  uniform float uInletFlow;
  uniform float uOutletFlow;
  varying vec2 vUv;
  varying vec2 vWorldXZ;
  varying float vWave;

  #include <fog_pars_vertex>

  void main() {
    vUv = uv;
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldXZ = worldPosition.xz;
    float plotPhase = uPhase + sin(worldPosition.x * 0.31 + worldPosition.z * 0.23) * 0.9;
    float broadWave = sin(worldPosition.x * 1.23 * uWaveScale + worldPosition.z * 0.76 * uWaveScale + uTime * (1.15 + uPhase * 0.08) + plotPhase);
    float crossWave = sin(worldPosition.x * 0.54 * uWaveScale - worldPosition.z * 1.61 * uWaveScale - uTime * (0.65 + fract(plotPhase) * 0.24));
    float wave = broadWave * 0.0062 + crossWave * 0.0046;
    wave *= 0.46 + uWind * 1.2 + uInletFlow * 0.55 + uOutletFlow * 0.34;
    vWave = wave;

    vec3 transformed = position;
    transformed.y += wave;
    vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    #include <fog_vertex>
  }
`;

const FRAGMENT_SHADER = `
  uniform float uTime;
  uniform float uRain;
  uniform float uWind;
  uniform float uSun;
  uniform float uOpacity;
  uniform float uPhase;
  uniform float uWaveScale;
  uniform float uInletFlow;
  uniform float uOutletFlow;
  uniform vec3 uDeepColor;
  uniform vec3 uShallowColor;
  uniform vec3 uSkyColor;
  varying vec2 vUv;
  varying vec2 vWorldXZ;
  varying float vWave;

  #include <fog_pars_fragment>

  float hash21(vec2 point) {
    point = fract(point * vec2(123.34, 456.21));
    point += dot(point, point + 45.32);
    return fract(point.x * point.y);
  }

  float rainRipples(vec2 worldXZ) {
    vec2 grid = worldXZ * 0.92;
    vec2 cell = floor(grid);
    vec2 local = fract(grid) - 0.5;
    float seed = hash21(cell);
    float phase = fract(uTime * (0.31 + seed * 0.27) + seed);
    float radius = phase * 0.68;
    float ring = 1.0 - smoothstep(0.025, 0.07, abs(length(local) - radius));
    return ring * (1.0 - phase) * step(0.2, seed);
  }

  float inletRipples(vec2 uv) {
    vec2 delta = (uv - vec2(0.02, 0.5)) * vec2(1.2, 1.45);
    float distanceFromInlet = length(delta);
    float rings = sin(distanceFromInlet * 58.0 - uTime * 7.0 + uPhase) * 0.5 + 0.5;
    float envelope = smoothstep(0.62, 0.0, distanceFromInlet);
    float wash = smoothstep(0.82, 0.0, distanceFromInlet);
    return rings * envelope * uInletFlow + wash * uInletFlow * 0.16;
  }

  float outletVortex(vec2 uv) {
    vec2 delta = uv - vec2(0.98, 0.5);
    float distanceFromOutlet = length(delta);
    float angle = atan(delta.y, delta.x);
    float swirl = sin(angle * 3.0 - uTime * 8.5 + distanceFromOutlet * 36.0 + uPhase) * 0.5 + 0.5;
    return swirl * smoothstep(0.4, 0.02, distanceFromOutlet) * uOutletFlow;
  }

  void main() {
    float wind = clamp(uWind, 0.0, 1.0);
    float rain = clamp(uRain, 0.0, 1.0);
    float sun = clamp(uSun, 0.0, 1.0);
    float localPhase = uPhase + hash21(floor(vWorldXZ * 0.13) + 0.5) * 4.7;
    float surfaceA = sin(vWorldXZ.x * 2.2 * uWaveScale + vWorldXZ.y * 1.37 + uTime * 1.12 + localPhase);
    float surfaceB = sin(vWorldXZ.x * 0.88 - vWorldXZ.y * 1.95 * uWaveScale - uTime * (0.66 + localPhase * 0.03));
    float surface = surfaceA * 0.5 + 0.5;
    surface = mix(surface, surfaceB * 0.5 + 0.5, 0.38 + wind * 0.24);
    float ripple = rainRipples(vWorldXZ) * rain;
    float inflowRipple = 0.0;
    float outflowSwirl = 0.0;
    if (uInletFlow > 0.001) inflowRipple = inletRipples(vUv);
    if (uOutletFlow > 0.001) outflowSwirl = outletVortex(vUv);
    float gridPulse = smoothstep(0.78, 1.0, surface + vWave * 22.0);

    vec3 color = mix(uDeepColor, uShallowColor, 0.42 + surface * 0.16 + wind * 0.08);
    color = mix(color, uSkyColor, 0.11 + sun * 0.12 + wind * 0.04);
    color += vec3(0.22, 0.28, 0.24) * gridPulse * (0.12 + sun * 0.22);
    color += vec3(0.72, 0.84, 0.86) * ripple * 0.38;
    color += vec3(0.38, 0.84, 0.77) * inflowRipple * 0.3;
    color -= vec3(0.13, 0.1, 0.04) * outflowSwirl * 0.16;

    float alpha = uOpacity + surface * 0.025 + ripple * 0.06 + inflowRipple * 0.035;
    alpha = clamp(alpha, 0.62, 0.93);
    gl_FragColor = vec4(color, alpha);

    #include <fog_fragment>
  }
`;

const LOW_DETAIL_FRAGMENT_SHADER = `
  uniform float uTime;
  uniform float uRain;
  uniform float uWind;
  uniform float uSun;
  uniform float uOpacity;
  uniform float uPhase;
  uniform float uWaveScale;
  uniform vec3 uDeepColor;
  uniform vec3 uShallowColor;
  uniform vec3 uSkyColor;
  varying vec2 vUv;
  varying vec2 vWorldXZ;
  varying float vWave;

  #include <fog_pars_fragment>

  float hash21(vec2 point) {
    point = fract(point * vec2(123.34, 456.21));
    point += dot(point, point + 45.32);
    return fract(point.x * point.y);
  }

  void main() {
    float wind = clamp(uWind, 0.0, 1.0);
    float rain = clamp(uRain, 0.0, 1.0);
    float sun = clamp(uSun, 0.0, 1.0);
    float localPhase = uPhase + hash21(floor(vWorldXZ * 0.11) + 0.5) * 5.1;
    float surfaceA = sin(vWorldXZ.x * 1.85 * uWaveScale + vWorldXZ.y * 1.18 + uTime * 1.04 + localPhase);
    float surfaceB = sin(vWorldXZ.x * 0.72 - vWorldXZ.y * 1.55 * uWaveScale - uTime * 0.68 + uPhase);
    float surface = mix(surfaceA * 0.5 + 0.5, surfaceB * 0.5 + 0.5, 0.42 + wind * 0.2);
    float lightBand = smoothstep(0.8, 1.0, surface + vWave * 18.0);

    vec3 color = mix(uDeepColor, uShallowColor, 0.4 + surface * 0.14 + wind * 0.06);
    color = mix(color, uSkyColor, 0.1 + sun * 0.1);
    color += vec3(0.24, 0.42, 0.4) * lightBand * (0.08 + rain * 0.12 + sun * 0.12);
    float alpha = clamp(uOpacity + surface * 0.025 + rain * 0.025, 0.64, 0.91);
    gl_FragColor = vec4(color, alpha);

    #include <fog_fragment>
  }
`;

export function createPaddyWaterMaterial(options = {}) {
  const waterUniforms = {
    uTime: { value: 0 },
    uRain: { value: 0 },
    uWind: { value: 0.1 },
    uSun: { value: 0.55 },
    uOpacity: { value: options.opacity ?? 0.79 },
    uPhase: { value: options.phase ?? 0 },
    uWaveScale: { value: options.waveScale ?? 1 },
    uInletFlow: { value: 0 },
    uOutletFlow: { value: 0 },
    uDeepColor: { value: new THREE.Color(options.deepColor ?? 0x315b58) },
    uShallowColor: { value: new THREE.Color(options.shallowColor ?? 0x58988c) },
    uSkyColor: { value: new THREE.Color(options.skyColor ?? 0x9bbfd0) },
  };
  const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, waterUniforms]);
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: VERTEX_SHADER,
    fragmentShader: options.detail === 'low' ? LOW_DETAIL_FRAGMENT_SHADER : FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: true,
    toneMapped: false,
  });
  material.userData.waterUniforms = uniforms;
  material.userData.detail = options.detail === 'low' ? 'low' : 'high';
  return material;
}

export function updatePaddyWaterMaterial(material, time, wetness = {}) {
  const uniforms = material?.userData?.waterUniforms;
  if (!uniforms) return;
  const rainMmH = Math.max(0, Number(wetness.rain) || 0);
  const windMs = Math.max(0, Number(wetness.wind) || 0);
  const lightLux = Math.max(0, Number(wetness.light) || 0);
  uniforms.uTime.value = time;
  uniforms.uRain.value = Math.min(1, rainMmH / 14);
  uniforms.uWind.value = Math.min(1, windMs / 12);
  uniforms.uSun.value = Math.min(1, lightLux / 30000);
  uniforms.uInletFlow.value = Math.min(1, Math.max(0, Number(wetness.inletFlow) || 0));
  uniforms.uOutletFlow.value = Math.min(1, Math.max(0, Number(wetness.outletFlow) || 0));
}

export function smoothRippleFlow(current, target, dt) {
  const from = Math.max(0, Math.min(1, Number(current) || 0));
  const to = Math.max(0, Math.min(1, Number(target) || 0));
  const step = Math.max(0, Number(dt) || 0);
  const rate = to > from ? 5.5 : 1.5;
  return from + (to - from) * (1 - Math.exp(-rate * step));
}
