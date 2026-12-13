import * as THREE from "three";

export const SNOW_PARTICLE_COUNT = 1200;

const VERTEX_SHADER = `
  uniform float uTime;
  uniform float uWind;
  uniform float uHeight;
  attribute float aPhase;
  attribute float aSpeed;
  attribute float aSize;
  varying float vAlpha;

  void main() {
    vec3 transformed = position;
    transformed.y = mod(position.y - uTime * aSpeed, uHeight);
    transformed.x += sin(uTime * (0.55 + aPhase * 0.03) + aPhase) * 0.42;
    transformed.x += uWind * (1.2 + aPhase * 0.08);
    transformed.z += cos(uTime * 0.38 + aPhase * 1.7) * 0.18;

    vec4 mvPosition = modelViewMatrix * vec4(transformed, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    gl_PointSize = clamp(aSize * (12.0 / max(5.0, -mvPosition.z)), 1.25, 7.0);
    vAlpha = smoothstep(0.0, 2.4, transformed.y);
  }
`;

const FRAGMENT_SHADER = `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying float vAlpha;

  void main() {
    vec2 offset = gl_PointCoord - vec2(0.5);
    float distanceToCenter = length(offset);
    if (distanceToCenter > 0.5) discard;
    float edge = smoothstep(0.5, 0.12, distanceToCenter);
    gl_FragColor = vec4(uColor, edge * uOpacity * vAlpha);
  }
`;

function makeRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value += 0x6d2b79f5;
    let next = value;
    next = Math.imul(next ^ (next >>> 15), next | 1);
    next ^= next + Math.imul(next ^ (next >>> 7), next | 61);
    return ((next ^ (next >>> 14)) >>> 0) / 4294967296;
  };
}

export function createSnowParticles(options = {}) {
  const count = Number.isInteger(options.count) && options.count > 0
    ? options.count
    : SNOW_PARTICLE_COUNT;
  const halfWidth = Number(options.halfWidth) || 130;
  const halfDepth = Number(options.halfDepth) || 55;
  const height = Number(options.height) || 24;
  const random = makeRandom(0x5a0f19);
  const positions = new Float32Array(count * 3);
  const phases = new Float32Array(count);
  const speeds = new Float32Array(count);
  const sizes = new Float32Array(count);

  for (let index = 0; index < count; index += 1) {
    const offset = index * 3;
    positions[offset] = (random() - 0.5) * halfWidth * 2;
    positions[offset + 1] = random() * height;
    positions[offset + 2] = (random() - 0.5) * halfDepth * 2;
    phases[index] = random() * Math.PI * 2;
    speeds[index] = 1.1 + random() * 1.7;
    sizes[index] = 10 + random() * 10;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("aPhase", new THREE.BufferAttribute(phases, 1));
  geometry.setAttribute("aSpeed", new THREE.BufferAttribute(speeds, 1));
  geometry.setAttribute("aSize", new THREE.BufferAttribute(sizes, 1));

  const uniforms = {
    uTime: { value: 0 },
    uWind: { value: 0 },
    uHeight: { value: height },
    uColor: { value: new THREE.Color(0xf3f9ff) },
    uOpacity: { value: 0.82 },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: VERTEX_SHADER,
    fragmentShader: FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  });
  const points = new THREE.Points(geometry, material);
  points.name = "SnowParticles";
  points.frustumCulled = false;
  points.visible = false;
  points.renderOrder = 3;

  function update({ time = 0, wind = 0 } = {}) {
    uniforms.uTime.value = Number(time) || 0;
    uniforms.uWind.value = THREE.MathUtils.clamp(Number(wind) || 0, 0, 1);
  }

  function dispose() {
    geometry.dispose();
    material.dispose();
  }

  return { points, geometry, material, uniforms, update, dispose };
}
