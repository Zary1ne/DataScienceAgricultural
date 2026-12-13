<script setup>
// 全屏露天水田场景：支持子区域拾取、自由视角与天气演示
import { ref, reactive, onMounted, onBeforeUnmount, watch } from "vue";
import * as THREE from "three";
import { createPaddyFieldScene } from "../scene/paddyFieldBuilder.js";
import {
  ACTUAL_WEATHER_DEFAULTS,
  shouldShowRain,
  shouldShowSnow,
  computeWindStrength,
} from "../scene/weatherState.js";
import { createSnowParticles } from "../scene/snowParticles.js";
import { createSkyDome, resolveSkyCondition } from "../scene/skyDome.js";
import { applyOutdoorEnvironment } from "../scene/environmentMap.js";
import { GLOBAL_PLOT_ID } from "../scene/farmComponents.js";

const props = defineProps({
  plotStates: { type: Object, default: () => ({}) },
  /** 旧 prop：天气 key 字符串，向后兼容 */
  weather: { type: String, default: "sunny" },
  /** 新 prop：来自 weatherState.js 的 WeatherSnapshot */
  weatherSnapshot: { type: Object, default: null },
  componentManager: { type: Object, default: null },
  regionConfig: { type: Object, default: null },
  regionConfigs: { type: Array, default: null },
  previewMode: { type: Boolean, default: false },
  soilProfileMode: { type: Boolean, default: false },
  soilProfileKey: { type: String, default: "plain" },
  placementActive: { type: Boolean, default: false },
  globalPlacementActive: { type: Boolean, default: false },
  /** P3: 收割进度 0~1 —— 驱动水稻变矮、变灰成为稻茬 */
  harvestAmount: { type: Number, default: 0 },
});

const emit = defineEmits(["select", "component-select", "soil-select", "soil-layers-change", "ground-click", "view-change"]);

const container = ref(null);
const label = reactive({ visible: false, x: 0, y: 0, name: "", status: "" });
const soilLabel = reactive({ visible: false, x: 0, y: 0, name: "" });
const showFps = import.meta.env.DEV;
const fps = ref("--");

let renderer = null;
let scene = null;
let camera = null;
let rafId = 0;
let resizeObserver = null;
let farm = null;
let starField = null;
let selectionRing = null;
let hoverRing = null;
let clock = null;
let skyDome = null;
let weatherGroup = null;
let rainStreaks = null;
let windStreaks = null;
let rainGeometry = null;
let windGeometry = null;
let rainPositions = null;
let windPositions = null;
let rainUniforms = null;
let rainLineCount = 0;
let rainQualityScale = 1;
let snowSystem = null;
let renderPixelScale = 1;
// 画质：基础 DPR（受设备像素比与上限约束）与低帧率自适应
let renderDpr = 1;
let renderQualityLocked = false;
let lowFpsSeconds = 0;
let weatherUpdateAccumulator = 0;
let cloudGroup = null;
let cloudMaterial = null;
let clouds = [];
let sunGroup = null;
let sunLight = null;
let ambientLight = null;
let hemisphereLight = null;

const flashes = new Map();
let currentSnapshot = props.weatherSnapshot || ACTUAL_WEATHER_DEFAULTS;
let currentWeather = currentSnapshot.key;
let appliedSoilProfileKey = props.soilProfileKey;
let selectedId = null;
let hoveredId = null;
let inspectionMode = false;
let savedOrbitState = null;
// P6: 巡检云台（PTZ）状态 —— 相机位置固定，只做 ±90° 水平摇头
// 注意只更新相机姿态，不触发场景重建
let inspectionCameraPos = null;      // 进入巡检时的相机世界坐标（固定不动）
let inspectionBaseForward = null;    // 进入巡检时的初始朝向
let inspectionYaw = 0;               // 当前实际偏航角（弧度）
let inspectionYawTarget = 0;         // 目标偏航角（键盘/拖拽累加，rAF 插值逼近）
let inspectionPitch = 0;             // 当前实际俯仰角（相对初始视角）
let inspectionPitchTarget = 0;       // 目标俯仰角
let inspectionDragging = false;
let inspectionLastX = 0;
let inspectionLastY = 0;
// P6: 进入巡检时的镜头过渡（500ms 平滑推进，避免瞬移）
let inspectionTransition = null;
const INSPECTION_TRANSITION_MS = 500;
const INSPECTION_MAX_YAW = Math.PI / 2;   // ±90°
const INSPECTION_Y_AXIS = new THREE.Vector3(0, 1, 0);
const inspectionForward = new THREE.Vector3();
const inspectionLookAt = new THREE.Vector3();
const inspectionRight = new THREE.Vector3();
// P11: 俯仰（Pitch）—— 相对初始视角最多 ±60°，同时保证不会越过天顶/地底导致倒转
const INSPECTION_MAX_PITCH = Math.PI / 3;          // ±60°
const INSPECTION_SAFE_PITCH = Math.PI / 2 - 0.09;  // 距水平 ±85° 的安全边界
// P12: 缩放（Zoom）—— 通过 FOV 实现，20°（最远放大）~ 80°（最广视野）
const INSPECTION_MIN_FOV = 20;
const INSPECTION_MAX_FOV = 80;
let inspectionFovTarget = null;
function sceneCenter() {
  const regions = activeRegionConfigs();
  if (regions.length) {
    const cells = regions.flatMap((region) => region.cells.map((cell) => ({
      x: region.originXZ.x + cell.centerXZ.x,
      z: region.originXZ.z + cell.centerXZ.z,
    })));
    return new THREE.Vector3(
      (Math.min(...cells.map((cell) => cell.x)) + Math.max(...cells.map((cell) => cell.x))) / 2,
      0.6,
      (Math.min(...cells.map((cell) => cell.z)) + Math.max(...cells.map((cell) => cell.z))) / 2
    );
  }
  const region = props.regionConfig;
  return new THREE.Vector3(
    (region?.originXZ?.x ?? 40) + (region?.sceneCenterXZ?.x ?? 0),
    0.6,
    (region?.originXZ?.z ?? 0) + (region?.sceneCenterXZ?.z ?? 0)
  );
}

function activeRegionConfigs() {
  if (Array.isArray(props.regionConfigs)) return props.regionConfigs;
  return props.regionConfig ? [props.regionConfig] : [];
}
// 全局巡检时适当放大视野，尽量把两块田同时纳入画面
const INSPECTION_GLOBAL_FOV = 70;
let inspectionBaseFov = null;
const weatherCenterX = 40;
const weatherHalfWidth = 130;
const weatherHalfDepth = 55;

const target = new THREE.Vector3(40, 1.5, 0);
let radius = 150;
let theta = 0;
let phi = Math.PI / 3;
let dragging = false;
let panning = false;
let lastX = 0;
let lastY = 0;
let downX = 0;
let downY = 0;
let autoRotate = false;
let canvasDown = false;
let cameraTransition = null;
let fpsFrameCount = 0;
let fpsWindowStart = 0;
let componentDragging = false;
let draggedComponentId = null;
let componentDragMoved = false;
let layoutRebuildTimer = 0;
let previewNeedsRender = true;

const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const panRight = new THREE.Vector3();
const panUp = new THREE.Vector3();
const dragPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const dragWorldPoint = new THREE.Vector3();
const soilMarkerWorld = new THREE.Vector3();

function showSoilMarker(point, layer) {
  if (!point || !layer) return;
  soilMarkerWorld.copy(point);
  const layerName = layer.horizon || layer.name || "土壤层";
  soilLabel.name = layer.thicknessLabel
    ? `${layerName} · ${layer.thicknessLabel}`
    : layerName;
  soilLabel.visible = true;
}

function clearSoilMarker() {
  soilLabel.visible = false;
  soilLabel.name = "";
}

function updateCamera() {
  const cameraY = target.y + radius * Math.cos(phi);
  camera.position.set(
    target.x + radius * Math.sin(phi) * Math.sin(theta),
    props.soilProfileMode ? cameraY : Math.max(1.2, cameraY),
    target.z + radius * Math.sin(phi) * Math.cos(theta)
  );
  camera.lookAt(target);
}

function overviewRadius() {
  const aspect = camera?.aspect || 1.4;
  const halfVertical = THREE.MathUtils.degToRad((camera?.fov || 42) / 2);
  const halfHorizontal = Math.atan(Math.tan(halfVertical) * aspect);
  const regions = activeRegionConfigs();
  const worldCells = regions.flatMap((region) => region.cells.map((cell) => ({
    x: region.originXZ.x + cell.centerXZ.x,
    z: region.originXZ.z + cell.centerXZ.z,
  })));
  const cellHalfSpan = worldCells.length
    ? Math.max(
        (Math.max(...worldCells.map((cell) => cell.x)) - Math.min(...worldCells.map((cell) => cell.x))) / 2,
        (Math.max(...worldCells.map((cell) => cell.z)) - Math.min(...worldCells.map((cell) => cell.z))) / 2,
      )
    : 0;
  const baseSpan = Math.max(22, cellHalfSpan + 6, props.regionConfig?.viewRadiusM ?? 0);
  if (props.soilProfileMode) {
    // Soil mode owns a wider footprint than the plots. Keep the complete
    // monolith outside the camera and leave a clean visual margin around it.
    const soilSpan = Math.max(22, cellHalfSpan + 10);
    return THREE.MathUtils.clamp(soilSpan / Math.tan(halfHorizontal) * 1.12, 36, 180);
  }
  return THREE.MathUtils.clamp(baseSpan / Math.tan(halfHorizontal) * 1.04, 48, 220);
}

function sceneFocusY() {
  return props.soilProfileMode ? -4.6 : 1.5;
}

function overviewPhi() {
  return Math.PI / 3;
}

function riceOverviewRadius() {
  const aspect = camera?.aspect || 1.4;
  const halfVertical = THREE.MathUtils.degToRad((camera?.fov || 42) / 2);
  const halfHorizontal = Math.atan(Math.tan(halfVertical) * aspect);
  const cells = activeRegionConfigs().flatMap((region) => region.cells.map((cell) => ({
    x: region.originXZ.x + cell.centerXZ.x,
    z: region.originXZ.z + cell.centerXZ.z,
  })));
  if (!cells.length) return 36;
  const halfSpan = Math.max(
    (Math.max(...cells.map((cell) => cell.x)) - Math.min(...cells.map((cell) => cell.x))) / 2,
    (Math.max(...cells.map((cell) => cell.z)) - Math.min(...cells.map((cell) => cell.z))) / 2,
  );
  return THREE.MathUtils.clamp((Math.max(18, halfSpan) + 4) / Math.tan(halfHorizontal) * 1.06, 28, 220);
}

function focusRiceFields(immediate = false) {
  if (inspectionMode) exitInspectionView();
  autoRotate = false;
  const center = sceneCenter();
  center.y = 1.2;
  const nextRadius = riceOverviewRadius();
  const nextPhi = 0.32;
  if (immediate) {
    cameraTransition = null;
    target.copy(center);
    radius = nextRadius;
    theta = 0;
    phi = nextPhi;
    updateCamera();
    return;
  }
  transitionCameraTo(center, nextRadius, 0, nextPhi);
}

// P11: 俯仰限幅 —— 相对初始视角不超过 ±60°，同时保证总俯仰不越过 ±85°（防止倒转）
function clampInspectionPitch(pitch) {
  if (!inspectionBaseForward) return pitch;
  const basePitch = Math.asin(THREE.MathUtils.clamp(inspectionBaseForward.y, -1, 1));
  const min = Math.max(-INSPECTION_MAX_PITCH, -INSPECTION_SAFE_PITCH - basePitch);
  const max = Math.min(INSPECTION_MAX_PITCH, INSPECTION_SAFE_PITCH - basePitch);
  return THREE.MathUtils.clamp(pitch, min, max);
}

// P12: 缩放目标 —— delta > 0 拉远（FOV 变大），delta < 0 放大（FOV 变小）
function adjustInspectionZoom(delta) {
  if (!inspectionMode) return;
  const base = inspectionFovTarget ?? camera.fov;
  inspectionFovTarget = THREE.MathUtils.clamp(base + delta, INSPECTION_MIN_FOV, INSPECTION_MAX_FOV);
}

// P6: 巡检云台 —— 相机原地不动，绕自身 Y 轴摇头（±90°）+ 俯仰（±60°）
// 每帧只改 camera 的位置/朝向，不触碰场景对象，零重排
function updateInspectionCamera(dt) {
  if (!inspectionMode || !inspectionCameraPos || !inspectionBaseForward) return;
  // 1) 进入巡检的 500ms 推进：位置 lerp + 朝向 slerp
  if (inspectionTransition) {
    const transition = inspectionTransition;
    transition.elapsed += dt * 1000;
    const progress = Math.min(1, transition.elapsed / transition.duration);
    const eased = progress * progress * (3 - 2 * progress);   // smoothstep
    camera.position.lerpVectors(transition.fromPos, transition.toPos, eased);
    camera.quaternion.slerpQuaternions(transition.fromQuat, transition.toQuat, eased);
    if (transition.fromFov !== transition.toFov) {
      camera.fov = transition.fromFov + (transition.toFov - transition.fromFov) * eased;
      camera.updateProjectionMatrix();
    }
    if (progress >= 1) inspectionTransition = null;
    return;
  }
  // 2) 稳态：机位固定，只做 ±90° 摇头
  const diff = inspectionYawTarget - inspectionYaw;
  // 平滑插值（指数逼近），避免键盘/拖拽造成的突跳
  inspectionYaw = Math.abs(diff) > 0.0005
    ? inspectionYaw + diff * Math.min(1, dt * 10)
    : inspectionYawTarget;

  // P11: 俯仰同样做阻尼插值
  const pitchDiff = inspectionPitchTarget - inspectionPitch;
  inspectionPitch = Math.abs(pitchDiff) > 0.0005
    ? inspectionPitch + pitchDiff * Math.min(1, dt * 10)
    : inspectionPitchTarget;

  // P12: 缩放阻尼 —— FOV 平滑逼近目标值，避免滚轮/按键造成画面抖动
  if (inspectionFovTarget != null) {
    const fovDiff = inspectionFovTarget - camera.fov;
    if (Math.abs(fovDiff) > 0.05) {
      camera.fov += fovDiff * Math.min(1, dt * 8);
      camera.updateProjectionMatrix();
    } else if (camera.fov !== inspectionFovTarget) {
      camera.fov = inspectionFovTarget;
      camera.updateProjectionMatrix();
    }
  }

  camera.position.copy(inspectionCameraPos);
  // 先绕世界 Y 轴偏航，再绕"局部右向量"俯仰 —— 两者互不干扰，不会发生万向节翻转
  inspectionForward.copy(inspectionBaseForward).applyAxisAngle(INSPECTION_Y_AXIS, inspectionYaw);
  inspectionRight.crossVectors(inspectionForward, INSPECTION_Y_AXIS).normalize();
  inspectionForward.applyAxisAngle(inspectionRight, inspectionPitch);
  inspectionLookAt.copy(camera.position).add(inspectionForward);
  camera.lookAt(inspectionLookAt);
}

function shortestAngleDelta(from, to) {
  const fullTurn = Math.PI * 2;
  return ((to - from + Math.PI) % fullTurn + fullTurn) % fullTurn - Math.PI;
}

function transitionCameraTo(nextTarget, nextRadius, nextTheta, nextPhi) {
  if (inspectionMode) return;
  cameraTransition = {
    fromTarget: target.clone(),
    toTarget: nextTarget.clone(),
    fromRadius: radius,
    toRadius: nextRadius,
    fromTheta: theta,
    thetaDelta: shortestAngleDelta(theta, nextTheta),
    fromPhi: phi,
    toPhi: nextPhi,
    elapsed: 0,
    duration: 0.45,
  };
}

function updateCameraTransition(dt) {
  if (inspectionMode || !cameraTransition) return;
  const transition = cameraTransition;
  transition.elapsed = Math.min(transition.elapsed + dt, transition.duration);
  const progress = transition.elapsed / transition.duration;
  const eased = progress * progress * (3 - 2 * progress);
  target.lerpVectors(transition.fromTarget, transition.toTarget, eased);
  radius = THREE.MathUtils.lerp(transition.fromRadius, transition.toRadius, eased);
  theta = transition.fromTheta + transition.thetaDelta * eased;
  phi = THREE.MathUtils.lerp(transition.fromPhi, transition.toPhi, eased);
  updateCamera();
  if (progress >= 1) cameraTransition = null;
}

function setupRings() {
  const ringGeo = new THREE.RingGeometry(0.86, 0.96, 48);
  ringGeo.rotateX(-Math.PI / 2);
  selectionRing = new THREE.Mesh(
    ringGeo,
    new THREE.MeshBasicMaterial({
      color: 0x00e5ff,
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
      depthTest: false,
    })
  );
  selectionRing.position.y = 0.04;
  selectionRing.renderOrder = 20;
  scene.add(selectionRing);

  const hoverGeo = new THREE.RingGeometry(0.82, 0.9, 40);
  hoverGeo.rotateX(-Math.PI / 2);
  hoverRing = new THREE.Mesh(
    hoverGeo,
    new THREE.MeshBasicMaterial({ color: 0x9fe8ff, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false })
  );
  hoverRing.position.y = 0.03;
  scene.add(hoverRing);
}

function createWeatherStreaks(count, isRain) {
  const positions = new Float32Array(count * 6);
  const linePhases = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const offset = i * 6;
    const x = (Math.random() - 0.5) * weatherHalfWidth * 2;
    const y = isRain ? 9 + Math.random() * 13 : 7 + Math.random() * 6;
    const z = (Math.random() - 0.5) * weatherHalfDepth * 2;
    positions[offset] = x;
    positions[offset + 1] = y;
    positions[offset + 2] = z;
    positions[offset + 3] = x + (isRain ? 0.22 : 2.8);
    positions[offset + 4] = y - (isRain ? 1.25 : 0.08);
    positions[offset + 5] = z + 0.08;
    const phase = Math.random() * 24;
    linePhases[i * 2] = phase;
    linePhases[i * 2 + 1] = phase;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute("aLinePhase", new THREE.BufferAttribute(linePhases, 1));
  const uniforms = isRain
    ? {
        uTime: { value: 0 },
        uSpeed: { value: 26 },
        uColor: { value: new THREE.Color(0x9bdcff) },
        uOpacity: { value: 0.72 },
      }
    : null;
  const material = isRain
    ? new THREE.ShaderMaterial({
        uniforms,
        transparent: true,
        depthWrite: false,
        vertexShader: `
          attribute float aLinePhase;
          uniform float uTime;
          uniform float uSpeed;
          void main() {
            vec3 p = position;
            float travel = mod(uTime * uSpeed + aLinePhase, 24.0);
            p.y = mod(p.y - travel + 24.0, 24.0);
            gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
          }
        `,
        fragmentShader: `
          uniform vec3 uColor;
          uniform float uOpacity;
          void main() {
            gl_FragColor = vec4(uColor, uOpacity);
          }
        `,
      })
    : new THREE.LineBasicMaterial({
        color: 0xc3d1db,
        transparent: true,
        opacity: 0.7,
        depthWrite: false,
      });
  const lines = new THREE.LineSegments(geometry, material);
  lines.frustumCulled = false;
  lines.visible = false;
  return { lines, geometry, positions: isRain ? null : positions, uniforms };
}

function setupWeatherEffects() {
  weatherGroup = new THREE.Group();
  weatherGroup.position.x = weatherCenterX;
  scene.add(weatherGroup);

  const rain = createWeatherStreaks(180, true);
  rainStreaks = rain.lines;
  rainGeometry = rain.geometry;
  rainUniforms = rain.uniforms;
  rainLineCount = 180;
  weatherGroup.add(rainStreaks);

  snowSystem = createSnowParticles({
    halfWidth: weatherHalfWidth,
    halfDepth: weatherHalfDepth,
  });
  weatherGroup.add(snowSystem.points);

  const wind = createWeatherStreaks(100, false);
  windStreaks = wind.lines;
  windGeometry = wind.geometry;
  windPositions = wind.positions;
  weatherGroup.add(windStreaks);

  cloudGroup = new THREE.Group();
  cloudMaterial = new THREE.MeshBasicMaterial({
    color: 0x8999a8,
    transparent: true,
    opacity: 0.84,
    depthTest: false,
    depthWrite: false,
  });
  const cloudShape = new THREE.SphereGeometry(1, 12, 8);
  for (let i = 0; i < 5; i++) {
    const cloud = new THREE.Group();
    const width = 3.5 + Math.random() * 1.3;
    cloud.position.set((i - 3) * 3.5 + (Math.random() - 0.5), 2.5 + Math.random() * 2.5, -15);
    cloud.scale.set(width, 1.15 + Math.random() * 0.6, 1.8 + Math.random() * 1.4);
    for (let puff = 0; puff < 3; puff++) {
      const mesh = new THREE.Mesh(cloudShape, cloudMaterial);
      mesh.position.set((puff - 1.5) * 0.52, Math.sin(puff * 1.7) * 0.12, (puff % 2) * 0.2);
      mesh.scale.set(0.75 + Math.random() * 0.3, 0.5 + Math.random() * 0.28, 0.68 + Math.random() * 0.24);
      cloud.add(mesh);
    }
    cloud.userData.phase = i * 1.9;
    clouds.push(cloud);
    cloudGroup.add(cloud);
  }
  cloudGroup.visible = false;
  camera.add(cloudGroup);

  sunGroup = new THREE.Group();
  sunGroup.position.set(-6, 4.5, -15);
  const sunDisc = new THREE.Mesh(
    new THREE.SphereGeometry(2.1, 20, 16),
    new THREE.MeshBasicMaterial({ color: 0xffd77b })
  );
  const sunHalo = new THREE.Mesh(
    new THREE.SphereGeometry(3.5, 20, 16),
    new THREE.MeshBasicMaterial({ color: 0xffc763, transparent: true, opacity: 0.17, depthWrite: false })
  );
  sunGroup.add(sunHalo, sunDisc);
  sunGroup.visible = false;
  camera.add(sunGroup);
}

function setupStars() {
  const count = 520;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const r = 90 + Math.random() * 60;
    const a = Math.random() * Math.PI * 2;
    const b = Math.random() * Math.PI * 0.5;
    positions[i * 3] = Math.cos(a) * Math.cos(b) * r;
    positions[i * 3 + 1] = Math.sin(b) * r + 6;
    positions[i * 3 + 2] = Math.sin(a) * Math.cos(b) * r;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  starField = new THREE.Points(
    geo,
    new THREE.PointsMaterial({ color: 0x9fc8ff, size: 0.7, transparent: true, opacity: 0.55, depthWrite: false })
  );
  scene.add(starField);
}

function applyWeather() {
  if (!weatherGroup) return;
  // 视觉效果按 snapshot 数值阈值触发（交接文档 P1 要求）
  const isSnow = shouldShowSnow(currentSnapshot);
  const isRain = shouldShowRain(currentSnapshot) && !isSnow;
  const isPrecipitation = isRain || isSnow;
  const windStrength = computeWindStrength(currentSnapshot); // 0~1
  const isCloudy = currentSnapshot.key === "cloudy" || currentSnapshot.light < 12000;
  const isSunny = !isPrecipitation && !isCloudy && currentSnapshot.wind < 3;
  const isWindy = windStrength > 0.5;

  skyDome?.setCondition(resolveSkyCondition({
    isSnow,
    isRain,
    isCloudy,
    isWindy,
  }));

  rainStreaks.visible = isRain;
  if (snowSystem) snowSystem.points.visible = isSnow;
  windStreaks.visible = isWindy;
  // SkyDome owns the sky, sun and three cloud layers. Keep the legacy
  // camera-attached puffs hidden so they cannot double-render.
  if (cloudGroup) cloudGroup.visible = false;
  if (sunGroup) sunGroup.visible = false;

  if (sunLight) sunLight.intensity = isSunny ? 1.95 : isSnow ? 1.0 : isRain ? 0.58 : isCloudy ? 1.7 : 1.2;
  if (ambientLight) ambientLight.intensity = isSunny ? 1.16 : isSnow ? 0.68 : isRain ? 0.5 : isCloudy ? 1.02 : 0.68;
  if (hemisphereLight) hemisphereLight.intensity = isSunny ? 1.28 : isSnow ? 0.72 : isRain ? 0.52 : isCloudy ? 1.18 : 0.72;

  scene.background.setHex(
    isRain ? 0x172431 : isSnow ? 0x475762 : isCloudy ? 0x273440 : isWindy ? 0x263645 : 0x344c61
  );
  scene.fog.color.setHex(
    isRain ? 0x172431 : isSnow ? 0x3a4954 : isCloudy ? 0x202c36 : isWindy ? 0x1b2b38 : 0x0a0e17
  );
  scene.fog.near = isRain ? 55 : isSnow ? 60 : isCloudy ? 70 : 80;
  scene.fog.far = isRain ? 300 : isSnow ? 320 : isCloudy ? 340 : 380;
  if (starField) starField.visible = false;
  if (!isPrecipitation && renderPixelScale !== 1) setRenderPixelScale(1);
}

function setRenderPixelScale(scale) {
  if (!renderer) return;
  const next = THREE.MathUtils.clamp(scale, 0.65, 1);
  if (Math.abs(next - renderPixelScale) < 0.01) return;
  renderPixelScale = next;
  renderer.setPixelRatio(renderDpr * renderPixelScale);
}

function adjustRenderQuality(fpsValue) {
  if (!renderer || renderQualityLocked) return;
  if (fpsValue > 0 && fpsValue < 45) lowFpsSeconds += 1;
  else lowFpsSeconds = 0;
  let next = renderDpr;
  if (lowFpsSeconds >= 3 && renderDpr > 1.25) next = 1.25;
  else if (lowFpsSeconds >= 6 && renderDpr > 1.0) next = 1.0;
  if (next !== renderDpr) {
    renderDpr = next;
    renderer.setPixelRatio(renderDpr * renderPixelScale);
    console.info("[render] adaptive DPR", renderDpr);
  }
}

function adjustRainQuality(fpsValue) {
  if (!rainGeometry || !rainUniforms) return;
  const nextScale = fpsValue > 0 && fpsValue < 26
    ? 0.5
    : fpsValue < 30
      ? 0.68
      : fpsValue < 35
        ? 0.84
      : 1;
  if (nextScale !== rainQualityScale) {
    rainQualityScale = nextScale;
    const lines = Math.max(48, Math.floor(rainLineCount * nextScale));
    rainGeometry.setDrawRange(0, lines * 2);
    rainUniforms.uOpacity.value = nextScale < 1 ? 0.6 : 0.72;
  }
  const pixelScale = fpsValue > 0 && fpsValue < 27
    ? 0.72
    : fpsValue < 32
      ? 0.84
      : 1;
  if (!renderQualityLocked) setRenderPixelScale(pixelScale);
}

function updateWeatherEffects(t, dt) {
  if (rainUniforms) rainUniforms.uTime.value = t;
  if (skyDome) {
    skyDome.update(t, dt, {
      wind: computeWindStrength(currentSnapshot),
      cameraPosition: camera.position,
    });
  }
  if (snowSystem?.points.visible) {
    snowSystem.update({
      time: t,
      wind: computeWindStrength(currentSnapshot),
    });
  }
  if (computeWindStrength(currentSnapshot) > 0.5 && windPositions) {
    for (let i = 0; i < windPositions.length; i += 6) {
      windPositions[i] += dt * 12;
      windPositions[i + 3] += dt * 12;
      if (windPositions[i] > weatherHalfWidth) {
        const x = -weatherHalfWidth;
        const y = 7 + Math.random() * 6;
        const z = (Math.random() - 0.5) * weatherHalfDepth * 2;
        windPositions[i] = x;
        windPositions[i + 1] = y;
        windPositions[i + 2] = z;
        windPositions[i + 3] = x + 2.8;
        windPositions[i + 4] = y - 0.08;
        windPositions[i + 5] = z + 0.08;
      }
    }
    windGeometry.attributes.position.needsUpdate = true;
  }
  if (cloudGroup && cloudGroup.visible) {
    const drift = computeWindStrength(currentSnapshot) > 0.5
      ? 2.3
      : shouldShowRain(currentSnapshot)
      ? 0.52
      : 0.28;
    clouds.forEach((cloud) => {
      cloud.position.x += dt * drift;
      cloud.position.y += dt * Math.sin(t * 0.4 + cloud.userData.phase) * 0.08;
      if (cloud.position.x > 36) cloud.position.x = -36;
    });
  }
}

// —— 拾取 ——
function pickAt(clientX, clientY) {
  if (!farm || !renderer) return null;
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);

  const componentHits = raycaster.intersectObjects(farm.componentPickables, true);
  for (const hit of componentHits) {
    let object = hit.object;
    while (object && !object.userData.componentId) object = object.parent;
    if (object) return { kind: "component", id: object.userData.componentId };
  }

  const infrastructureHits = raycaster.intersectObjects(farm.infrastructurePickables || [], true);
  for (const hit of infrastructureHits) {
    let object = hit.object;
    while (object && !object.userData.infrastructureId && !object.userData.infrastructureInstanceIds) {
      object = object.parent;
    }
    if (!object) continue;
    const id = object.userData.infrastructureId ||
      object.userData.infrastructureInstanceIds?.[hit.instanceId];
    if (id) return { kind: "infrastructure", id };
  }

  const plotHit = raycaster.intersectObjects(farm.pickables, false)
    .find((hit) => hit.object.userData.objectId);

  // P7: 大田外围底板 —— 给全局设备提供落点
  const soilHits = farm.soilPickables?.length
    ? raycaster.intersectObjects(farm.soilPickables, false)
    : [];
  let soilHit = null;
  let soilLayer = null;
  let soilPlotId = null;
  for (const hit of soilHits) {
    const instance = Number.isInteger(hit.instanceId) && hit.object.userData.soilInstanceLookup
      ? hit.object.userData.soilInstanceLookup[hit.instanceId]
      : null;
    const layer = instance?.layer || hit.object.userData.soilLayer;
    if (!layer) continue;
    soilHit = hit;
    soilLayer = layer;
    soilPlotId = instance?.plotId || hit.object.userData.plotId || layer.plotId || null;
    break;
  }
  if (soilHit && (!plotHit || soilHit.distance <= plotHit.distance)) {
    return {
      kind: "soil",
      id: `soil-${soilPlotId || "plot"}-${soilLayer.key}`,
      plotId: soilPlotId,
      layer: soilLayer,
      point: soilHit.point.clone(),
    };
  }
  if (plotHit) {
    return {
      kind: "plot",
      id: plotHit.object.userData.objectId,
      point: plotHit.point.clone(),
    };
  }

  const groundObjects = farm.groundPickables?.length
    ? farm.groundPickables
    : farm.groundMesh
      ? [farm.groundMesh]
      : [];
  if (groundObjects.length) {
    const groundHits = raycaster.intersectObjects(groundObjects, false);
    if (groundHits.length) {
      return { kind: "ground", point: groundHits[0].point.clone() };
    }
  }
  return null;
}

function pointOnHorizontalPlane(clientX, clientY, planeY) {
  if (!renderer || !camera) return null;
  const rect = renderer.domElement.getBoundingClientRect();
  pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
  pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  dragPlane.constant = -planeY;
  return raycaster.ray.intersectPlane(dragPlane, dragWorldPoint)
    ? dragWorldPoint.clone()
    : null;
}

function moveDraggedComponent(clientX, clientY) {
  if (!farm || !draggedComponentId) return;
  const entry = farm.componentRegistry.get(draggedComponentId);
  const component = entry?.component;
  if (!component) return;
  const isGlobal = component.plotId === GLOBAL_PLOT_ID;

  if (isGlobal) {
    const currentY = farm.getGroundYAt?.(
      component.placement?.x ?? 40,
      component.placement?.z ?? -18,
    ) ?? farm.getPrimaryGroundY?.() ?? -0.6;
    const point = pointOnHorizontalPlane(clientX, clientY, currentY);
    if (!point) return;
    const rawX = THREE.MathUtils.clamp(point.x, -42, 122);
    const rawZ = THREE.MathUtils.clamp(point.z, -42, 42);
    const constrained = farm.constrainGlobalPlacement?.(
      component.type,
      rawX,
      rawZ,
    ) || { x: rawX, z: rawZ };
    const placement = {
      x: constrained.x,
      z: constrained.z,
      rotationY: farm.getGlobalDeviceRotation?.(
        component.type,
        constrained.x,
        constrained.z,
        component.placement?.rotationY ?? 0,
      ) ?? component.placement?.rotationY ?? 0,
    };
    componentManagerUpdatePlacement(component.id, placement);
    const groundY = farm.getGroundYAt?.(placement.x, placement.z) ?? currentY;
    entry.group.position.set(placement.x, groundY, placement.z);
    entry.group.rotation.y = placement.rotationY;
    entry.group.updateMatrixWorld(true);
    return;
  }

  const plot = farm.registry.get(component.plotId);
  if (!plot) return;
  const plotWorld = plot.group.getWorldPosition(new THREE.Vector3());
  const point = pointOnHorizontalPlane(clientX, clientY, plotWorld.y);
  if (!point) return;
  const localPoint = plot.group.worldToLocal(point.clone());
  const xLimit = Math.max(0.5, (plot.meta?.widthM ?? 10) / 2 - 0.8);
  const zLimit = Math.max(0.5, (plot.meta?.depthM ?? 10) / 2 - 0.8);
  const x = THREE.MathUtils.clamp(localPoint.x, -xLimit, xLimit);
  const z = THREE.MathUtils.clamp(localPoint.z, -zLimit, zLimit);
  const rotationY = component.type === "sunshade" ? 0 : Math.atan2(x, z);
  const placement = { x, z, rotationY };
  componentManagerUpdatePlacement(component.id, placement);
  entry.group.position.set(x, 0.02, z);
  entry.group.rotation.y = rotationY;
  entry.group.updateMatrixWorld(true);
}

function componentManagerUpdatePlacement(componentId, placement) {
  props.componentManager?.updatePlacement?.(componentId, placement);
}

function onPointerDown(e) {
  // P6: 巡检模式下，左键拖拽 = 云台左右摇镜头 / 上下俯仰
  if (inspectionMode) {
    inspectionDragging = true;
    inspectionLastX = e.clientX;
    inspectionLastY = e.clientY;
    if (renderer) renderer.domElement.style.cursor = "move";
    return;
  }
  if (e.button === 0 && !e.altKey) {
    const picked = pickAt(e.clientX, e.clientY);
    if (picked?.kind === "component") {
      componentDragging = true;
      draggedComponentId = picked.id;
      componentDragMoved = false;
      canvasDown = true;
      dragging = false;
      panning = false;
      downX = e.clientX;
      downY = e.clientY;
      lastX = e.clientX;
      lastY = e.clientY;
      if (renderer) renderer.domElement.style.cursor = "move";
      e.preventDefault();
      return;
    }
  }
  cameraTransition = null;
  // 左键按照片查看方式平移；Alt+左键保持轨道旋转。中键、右键继续平移。
  const rotatingWithAlt = e.button === 0 && e.altKey;
  panning = e.button === 1 || e.button === 2 || (e.button === 0 && !e.altKey);
  if (panning || rotatingWithAlt) e.preventDefault();
  canvasDown = true;
  dragging = true;
  autoRotate = false;
  if (renderer) renderer.domElement.style.cursor = "grabbing";
  lastX = e.clientX;
  lastY = e.clientY;
  downX = e.clientX;
  downY = e.clientY;
}

function onPointerMove(e) {
  // P6: 巡检云台拖拽 —— 右拖看右（偏航角减小），限制 ±90°
  if (inspectionMode) {
    if (!inspectionDragging) return;
    const dx = e.clientX - inspectionLastX;
    const dy = e.clientY - inspectionLastY;
    inspectionLastX = e.clientX;
    inspectionLastY = e.clientY;
    inspectionYawTarget = THREE.MathUtils.clamp(
      inspectionYawTarget - dx * 0.004,
      -INSPECTION_MAX_YAW,
      INSPECTION_MAX_YAW
    );
    // P11: 上拖抬头、下拖低头（相对初始视角 ±60°，并做安全限幅）
    inspectionPitchTarget = clampInspectionPitch(inspectionPitchTarget - dy * 0.004);
    return;
  }
  if (componentDragging) {
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    if (Math.abs(e.clientX - downX) + Math.abs(e.clientY - downY) > 2) {
      componentDragMoved = true;
    }
    lastX = e.clientX;
    lastY = e.clientY;
    if (componentDragMoved) moveDraggedComponent(e.clientX, e.clientY);
    return;
  }
  if (dragging) {
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    if (panning) {
      camera.updateMatrixWorld();
      panRight.setFromMatrixColumn(camera.matrixWorld, 0);
      panRight.normalize();
      panUp.setFromMatrixColumn(camera.matrixWorld, 1);
      panUp.normalize();
      if (!props.soilProfileMode) {
        panRight.y = 0;
        panUp.y = 0;
        panRight.normalize();
        panUp.normalize();
      }
      const scale = radius * 0.0018;
      target.addScaledVector(panRight, -dx * scale);
      target.addScaledVector(panUp, props.soilProfileMode ? dy * scale : -dy * scale);
      if (props.soilProfileMode) {
        target.x = THREE.MathUtils.clamp(target.x, -180, 260);
        target.y = THREE.MathUtils.clamp(target.y, -80, 80);
        target.z = THREE.MathUtils.clamp(target.z, -180, 180);
      } else {
        target.x = THREE.MathUtils.clamp(target.x, -20, 120);
        target.z = THREE.MathUtils.clamp(target.z, -60, 60);
      }
    } else {
      theta -= dx * 0.005;
      phi -= dy * 0.004;
      phi = props.soilProfileMode
        ? Math.max(0.08, Math.min(Math.PI - 0.08, phi))
        : Math.max(0.18, Math.min(Math.PI / 2 - 0.05, phi));
    }
    updateCamera();
    return;
  }
  const picked = pickAt(e.clientX, e.clientY);
  hoveredId = picked?.kind === "plot" ? picked.id : null;
  const hoveredComponent = picked?.kind === "component"
    ? farm?.componentRegistry.get(picked.id)?.component
    : null;
  if (renderer) {
    renderer.domElement.style.cursor =
      hoveredComponent?.plotId === GLOBAL_PLOT_ID
        ? "move"
        : picked?.kind === "plot" && props.placementActive
        ? "crosshair"
        : picked?.kind === "plot" || picked?.kind === "component" || picked?.kind === "soil" || picked?.kind === "infrastructure"
          ? "pointer"
          : "grab";
  }
}

function onPointerUp(e) {
  if (inspectionMode) {
    inspectionDragging = false;
    if (renderer) renderer.domElement.style.cursor = "move";
    return;
  }
  if (componentDragging) {
    const componentId = draggedComponentId;
    const moved = Math.abs(e.clientX - downX) + Math.abs(e.clientY - downY);
    componentDragging = false;
    draggedComponentId = null;
    componentDragMoved = false;
    canvasDown = false;
    if (renderer) renderer.domElement.style.cursor = "grab";
    if (componentId) {
      const entry = farm?.componentRegistry.get(componentId);
      if (entry?.component) {
        setSelected(null, { focusCamera: false });
        emit("component-select", entry.component);
      }
    }
    return;
  }
  if (!canvasDown) return;
  canvasDown = false;
  const moved = Math.abs(e.clientX - downX) + Math.abs(e.clientY - downY);
  dragging = false;
  panning = false;
  if (e.button === 0 && moved < 6) {
    const picked = pickAt(e.clientX, e.clientY);
    if (picked?.kind === "soil") showSoilMarker(picked.point, picked.layer);
    else clearSoilMarker();
    if (picked?.kind === "component") {
      hoveredId = null;
      // 选中装置只更新详情面板，不改变用户当前观察视角。
      setSelected(null, { focusCamera: false });
      const entry = farm.componentRegistry.get(picked.id);
      const component = entry?.component || null;
      emit("component-select", component);
    } else if (picked?.kind === "infrastructure") {
      hoveredId = null;
      setSelected(null, { focusCamera: false });
      emit("select", farm.getInfrastructureMeta?.(picked.id) || null);
    } else if (picked?.kind === "ground") {
      // P7: 命中大田外围底板 —— 交给上层判断是否处于放置模式
      hoveredId = null;
      setSelected(null);
      emit("select", null);
      emit("ground-click", { point: picked.point });
    } else if (picked?.kind === "soil") {
      if (props.globalPlacementActive) {
        hoveredId = null;
        setSelected(null, { focusCamera: false });
        emit("select", null);
        emit("ground-click", { point: picked.point });
        return;
      }
      hoveredId = null;
      if (picked.plotId && farm.registry.has(picked.plotId)) {
        setSelected(picked.plotId, { focusCamera: false });
      } else {
        setSelected(null, { focusCamera: false });
      }
      if (farm.expandSelectedSoilLayers?.()) emit("soil-layers-change", true);
      if (picked.plotId && picked.layer?.key) {
        farm.highlightSelectedSoilLayer?.(picked.plotId, picked.layer.key);
      }
      emit("soil-select", picked.layer || null);
    } else {
      const id = picked?.id || null;
      const entry = id ? farm.registry.get(id) : null;
      if (props.placementActive && entry) {
        farm.clearSoilPlotSelection?.();
        label.visible = false;
      } else {
        setSelected(id, { focusCamera: false });
      }
      const meta = entry?.meta || null;
      const localPoint = picked?.point && entry?.group
        ? entry.group.worldToLocal(picked.point.clone())
        : null;
      emit(
        "select",
        meta
          ? {
              ...meta,
              placementPoint: localPoint
                ? { x: localPoint.x, z: localPoint.z }
                : null,
            }
          : null
      );
    }
  }
  if (renderer) renderer.domElement.style.cursor = "grab";
}

function onWheel(e) {
  e.preventDefault();
  // P12: 巡检模式下滚轮缩放镜头（上滚放大 / 下滚拉远），由 FOV 阻尼插值实现
  if (inspectionMode) {
    adjustInspectionZoom(e.deltaY * 0.02);
    return;
  }
  cameraTransition = null;
  radius += e.deltaY * 0.022;
  radius = Math.max(8, Math.min(240, radius));
  updateCamera();
}

function onContextMenu(e) {
  e.preventDefault();
}

// P6: 巡检云台键盘控制 —— A/← 左摇，D/→ 右摇，限幅 ±90°
function onInspectionKeyDown(e) {
  if (!inspectionMode) return;
  // 正在输入框/滑块里操作时不抢键
  const target = e.target;
  const tagName = target?.tagName;
  if (tagName === "INPUT" || tagName === "TEXTAREA" || tagName === "SELECT" || target?.isContentEditable) {
    return;
  }
  const key = e.key;
  if (key === "a" || key === "A" || key === "ArrowLeft") {
    inspectionYawTarget = Math.min(inspectionYawTarget + 0.12, INSPECTION_MAX_YAW);
    e.preventDefault();
  } else if (key === "d" || key === "D" || key === "ArrowRight") {
    inspectionYawTarget = Math.max(inspectionYawTarget - 0.12, -INSPECTION_MAX_YAW);
    e.preventDefault();
  } else if (key === "w" || key === "W" || key === "ArrowUp") {
    // P11: 抬头
    inspectionPitchTarget = clampInspectionPitch(inspectionPitchTarget + 0.08);
    e.preventDefault();
  } else if (key === "s" || key === "S" || key === "ArrowDown") {
    // P11: 低头
    inspectionPitchTarget = clampInspectionPitch(inspectionPitchTarget - 0.08);
    e.preventDefault();
  } else if (key === "q" || key === "Q" || key === "+" || key === "=") {
    // P12: 放大（FOV 变小）
    adjustInspectionZoom(-2);
    e.preventDefault();
  } else if (key === "e" || key === "E" || key === "-" || key === "_") {
    // P12: 拉远（FOV 变大）
    adjustInspectionZoom(2);
    e.preventDefault();
  }
}

function setSelected(id, { focusCamera = true } = {}) {
  const previousId = selectedId;
  selectedId = id;
  if (!id || !farm) {
    label.visible = false;
    farm?.clearSoilPlotSelection?.();
    if (previousId && focusCamera) {
      const center = sceneCenter();
      center.y = sceneFocusY();
      transitionCameraTo(center, overviewRadius(), 0, overviewPhi());
    }
    return;
  }
  const entry = farm.registry.get(id);
  if (!entry) {
    label.visible = false;
    return;
  }
  const worldPosition = entry.group.getWorldPosition(new THREE.Vector3());
  selectionRing.position.set(
    worldPosition.x,
    worldPosition.y + entry.top + 0.03,
    worldPosition.z
  );
  label.name = entry.meta?.name || id;
  label.status = entry.meta?.status || "normal";
  label.visible = true;
  farm.selectSoilPlot?.(id);
  if (focusCamera) {
    const soilTargetPose = farm.getSoilInspectionTargetPose?.();
    const focusRadius = soilTargetPose
      ? Math.max(18, Math.max(soilTargetPose.widthM, soilTargetPose.depthM) * 1.7)
      : Math.max(14, Math.min(entry.meta?.widthM ?? 10, entry.meta?.depthM ?? 10) * 1.9);
    transitionCameraTo(
      soilTargetPose
        ? new THREE.Vector3(soilTargetPose.x, soilTargetPose.y, soilTargetPose.z)
        : new THREE.Vector3(worldPosition.x, worldPosition.y + 0.5, worldPosition.z),
      focusRadius,
      theta,
      phi
    );
  }
}

function flashObject(id, color = 0xff3b30, duration = 1400, scaleUp = true) {
  if (!farm) return;
  const entry = farm.registry.get(id);
  if (!entry) return;

  const existing = flashes.get(id);
  if (existing) {
    clearTimeout(existing.timer);
    existing.light.parent && existing.light.parent.remove(existing.light);
    // 先把上一次放大还原，否则连续点击会不断叠加缩放
    entry.group.scale.setScalar(existing.baseScale);
    flashes.delete(id);
  }

  const light = new THREE.PointLight(color, 3, 14, 2);
  light.position.set(0, entry.top + 0.2, 0);
  entry.group.add(light);
  const baseScale = entry.group.scale.x;
  // 关闭设备时只做光效，不再放大，保证取消后回到原始大小
  if (scaleUp) entry.group.scale.setScalar(baseScale * 1.08);

  const timer = setTimeout(() => {
    entry.group.scale.setScalar(baseScale);
    if (light.parent) light.parent.remove(light);
    flashes.delete(id);
  }, duration);
  flashes.set(id, { light, timer, baseScale });
}

function focusObject(id) {
  setSelected(id);
}

// P7: 告警聚合高亮 —— 一次性点亮同类全部地块（矩形边框 + 半透明填充）
let alertHighlightGroup = null;
let alertHighlightTimer = 0;
let alertHighlightMaterials = [];

function clearPlotHighlights() {
  if (alertHighlightTimer) {
    clearTimeout(alertHighlightTimer);
    alertHighlightTimer = 0;
  }
  if (!alertHighlightGroup) return;
  alertHighlightGroup.children.forEach((child) => child.geometry?.dispose());
  alertHighlightGroup.clear();
  alertHighlightMaterials.forEach((material) => material.dispose());
  alertHighlightMaterials = [];
}

function highlightPlots(ids, color = 0xfbbf24, duration = 3000) {
  if (!farm || !Array.isArray(ids) || ids.length === 0) return;
  if (!alertHighlightGroup) {
    alertHighlightGroup = new THREE.Group();
    alertHighlightGroup.name = "AlertHighlights";
    scene.add(alertHighlightGroup);
  }
  clearPlotHighlights();

  const fillMaterial = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity: 0.2,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const edgeMaterial = new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.95 });
  alertHighlightMaterials = [fillMaterial, edgeMaterial];

  ids.forEach((id) => {
    const entry = farm.registry.get(id);
    if (!entry?.waterMesh) return;
    const world = entry.group.getWorldPosition(new THREE.Vector3());
    const width = Math.max(2, (entry.meta?.widthM ?? 10) - 0.6);
    const depth = Math.max(2, (entry.meta?.depthM ?? 10) - 0.6);
    const plane = new THREE.PlaneGeometry(width, depth);
    const fill = new THREE.Mesh(plane, fillMaterial);
    fill.rotation.x = -Math.PI / 2;
    fill.position.set(world.x, world.y + (entry.top ?? 0.05) + 0.02, world.z);
    // 亮色边框（地块四边），比纯填充更容易在俯视视角看清
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(plane), edgeMaterial);
    edges.rotation.x = -Math.PI / 2;
    edges.position.set(fill.position.x, fill.position.y + 0.01, fill.position.z);
    alertHighlightGroup.add(fill, edges);
  });

  alertHighlightTimer = setTimeout(clearPlotHighlights, duration);
}

function resetView() {
  if (inspectionMode) exitInspectionView();
  autoRotate = false;
  clearSoilMarker();
  setSelected(null, { focusCamera: false });
  emit("select", null);
  focusRegion();
}

function focusRegion() {
  if (inspectionMode) exitInspectionView();
  autoRotate = false;
  emit("view-change", "region");
  const center = sceneCenter();
  center.y = sceneFocusY();
  transitionCameraTo(
    center,
    overviewRadius(),
    0,
    overviewPhi()
  );
}

function enterInspectionView(componentId) {
  if (inspectionMode || !farm) return false;
  const entry = farm.componentRegistry.get(componentId);
  if (!entry || entry.component.type !== "camera" || !entry.component.enabled) {
    return false;
  }

  cameraTransition = null;
  autoRotate = false;
  savedOrbitState = {
    target: target.clone(),
    radius,
    theta,
    phi,
  };

  const position = entry.group.getWorldPosition(new THREE.Vector3());
  const rotation = entry.group.getWorldQuaternion(new THREE.Quaternion());
  const deviceForward = new THREE.Vector3(0, 0, -1).applyQuaternion(rotation).normalize();

  // P10: 全局摄像头没有所属地块 —— 初始 lookAt 强制死盯全场几何中心 (40, 0, 0)
  const isGlobalCamera = entry.component.plotId === GLOBAL_PLOT_ID;
  const plotCenter = isGlobalCamera
    ? sceneCenter()
    : entry.group.parent
      ? entry.group.parent.getWorldPosition(new THREE.Vector3())
      : position.clone().addScaledVector(deviceForward, 8);

  // P7: 机位高度按模型实际云台高度计算（全局塔顶约 15.6m，田内约 3.7m），不能贴地
  const headLocalY = entry.group.userData.cameraHeadY ?? 1.06;
  const worldScaleY = entry.group.getWorldScale(new THREE.Vector3()).y || 1;
  const cameraPosition = position.clone().addScaledVector(deviceForward, 1.15);
  cameraPosition.y = position.y + headLocalY * worldScaleY + 0.06;
  // 注视点：全局摄像头死盯全场中心；田内摄像头望向所属地块中心
  const inspectionTarget = isGlobalCamera
    ? sceneCenter()
    : new THREE.Vector3(plotCenter.x, plotCenter.y + 0.6, plotCenter.z);

  // P10: 打印机位 / 注视点 / 模型前向，便于核对朝向是否正确
  console.log(
    `[巡检] ${componentId} 机位=(${cameraPosition.x.toFixed(2)}, ${cameraPosition.y.toFixed(2)}, ${cameraPosition.z.toFixed(2)})`,
    `lookAt=(${inspectionTarget.x.toFixed(2)}, ${inspectionTarget.y.toFixed(2)}, ${inspectionTarget.z.toFixed(2)})`,
    `模型前向=(${deviceForward.x.toFixed(2)}, ${deviceForward.y.toFixed(2)}, ${deviceForward.z.toFixed(2)})`
  );

  const offset = cameraPosition.clone().sub(inspectionTarget);
  radius = Math.max(offset.length(), 1);
  theta = Math.atan2(offset.x, offset.z);
  phi = Math.acos(THREE.MathUtils.clamp(offset.y / radius, -1, 1));
  target.copy(inspectionTarget);

  // P6: 云台基准 —— 机位固定，正前方即 baseYaw = 0，左右各 ±90°
  inspectionCameraPos = cameraPosition.clone();
  inspectionBaseForward = inspectionTarget.clone().sub(cameraPosition).normalize();
  inspectionYaw = 0;
  inspectionYawTarget = 0;
  inspectionPitch = 0;
  inspectionPitchTarget = 0;
  inspectionDragging = false;

  // 500ms 平滑推进：位置 lerp + 朝向 slerp，从当前全局视角切入巡检机位
  const targetQuat = new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().lookAt(inspectionCameraPos, inspectionTarget, camera.up)
  );
  // P10: 全局巡检时视野放大到 70°，过渡期间平滑过渡 FOV
  inspectionBaseFov = camera.fov;
  const targetFov = isGlobalCamera ? INSPECTION_GLOBAL_FOV : camera.fov;
  inspectionFovTarget = targetFov;
  inspectionTransition = {
    elapsed: 0,
    duration: INSPECTION_TRANSITION_MS,
    fromPos: camera.position.clone(),
    toPos: inspectionCameraPos.clone(),
    fromQuat: camera.quaternion.clone(),
    toQuat: targetQuat,
    fromFov: camera.fov,
    toFov: targetFov,
  };

  inspectionMode = true;
  if (renderer) renderer.domElement.style.cursor = "move";
  return true;
}

function exitInspectionView() {
  if (!inspectionMode || !savedOrbitState) return false;
  cameraTransition = null;
  inspectionMode = false;
  // P6: 清空云台状态，回到轨道相机
  inspectionCameraPos = null;
  inspectionBaseForward = null;
  inspectionYaw = 0;
  inspectionYawTarget = 0;
  inspectionPitch = 0;
  inspectionPitchTarget = 0;
  inspectionDragging = false;
  inspectionTransition = null;
  inspectionFovTarget = null;
  if (inspectionBaseFov != null) {
    camera.fov = inspectionBaseFov;
    camera.updateProjectionMatrix();
    inspectionBaseFov = null;
  }
  target.copy(savedOrbitState.target);
  radius = savedOrbitState.radius;
  theta = savedOrbitState.theta;
  phi = savedOrbitState.phi;
  savedOrbitState = null;
  if (renderer) renderer.domElement.style.cursor = "grab";
  updateCamera();
  return true;
}

function applySoilProfile(regionKey = props.soilProfileKey) {
  if (regionKey === appliedSoilProfileKey) return true;
  const applied = Boolean(farm?.applySoilProfile?.(regionKey));
  if (applied) {
    clearSoilMarker();
    appliedSoilProfileKey = regionKey;
    previewNeedsRender = true;
  }
  return applied;
}

defineExpose({
  flashObject,
  focusObject,
  focusRegion,
  resetView,
  selectObject: setSelected,
  syncComponents: () => farm?.syncComponents(),
  dispatchNow: () => farm?.dispatchNow(),
  getPlotWaterSupply: (plotId) => farm?.getPlotWaterSupply?.(plotId) || null,
  getInfrastructureMeta: (infrastructureId) => farm?.getInfrastructureMeta?.(infrastructureId) || null,
  getWaterNetworkState: () => farm?.getWaterNetworkState?.() || null,
  setPlotGate: (plotId, gate, mode) => farm?.setPlotGate?.(plotId, gate, mode) || false,
  setGlobalWaterGate: (gate, open) => farm?.setGlobalWaterGate?.(gate, open) || false,
  isGlobalPlacementAllowed: (type, x, z) => farm?.isGlobalPlacementAllowed?.(type, x, z) || false,
  getGlobalDeviceRotation: (type, x, z, fallback = 0) =>
    farm?.getGlobalDeviceRotation?.(type, x, z, fallback) ?? fallback,
  selectSoilPlot: (plotId) => farm?.selectSoilPlot?.(plotId) || false,
  highlightSoilLayer: (plotId, layerKey) =>
    farm?.highlightSelectedSoilLayer?.(plotId, layerKey) || false,
  clearSoilPlotSelection: () => farm?.clearSoilPlotSelection?.(),
  adjustSoilInspectionScale: (factor) => farm?.adjustSelectedSoilScale?.(factor) || false,
  resetSoilInspectionScale: () => farm?.resetSelectedSoilScale?.() || false,
  clearSelectionView: () => setSelected(null, { focusCamera: false }),
  expandSoilInspectionLayers: () => {
    const expanded = farm?.expandSelectedSoilLayers?.() || false;
    if (expanded) emit("soil-layers-change", true);
    return expanded;
  },
  collapseSoilInspectionLayers: () => {
    const collapsed = farm?.collapseSelectedSoilLayers?.() || false;
    if (collapsed) emit("soil-layers-change", false);
    return collapsed;
  },
  isSoilInspectionExpanded: () => Boolean(farm?.isSelectedSoilExpanded?.()),
  enterInspectionView,
  exitInspectionView,
  highlightPlots,
  clearPlotHighlights,
  applySoilProfile,
  clearSoilMarker,
  focusRiceFields,
});

function rebuild({ focusSelection = true } = {}) {
  clearPlotHighlights();
  if (farm) {
    scene.remove(farm.root);
    farm.dispose();
  }
  farm = createPaddyFieldScene(
    props.plotStates,
    props.componentManager,
    activeRegionConfigs(),
    {
      previewMode: props.previewMode,
      soilProfileMode: props.soilProfileMode,
      soilProfileKey: props.soilProfileKey,
    }
  );
  appliedSoilProfileKey = props.soilProfileKey;
  scene.add(farm.root);
  setSelected(selectedId, { focusCamera: focusSelection });
  previewNeedsRender = true;
}

function scheduleLayoutRebuild() {
  clearTimeout(layoutRebuildTimer);
  layoutRebuildTimer = setTimeout(() => {
    layoutRebuildTimer = 0;
    previewNeedsRender = true;
    if (inspectionMode) exitInspectionView();
    hoveredId = null;
    const keptSelectionId = selectedId;
    rebuild({ focusSelection: false });
    const keptEntry = keptSelectionId ? farm?.registry.get(keptSelectionId) : null;
    if (keptEntry) {
      selectedId = keptSelectionId;
      setSelected(keptSelectionId, { focusCamera: false });
      const worldPosition = keptEntry.group.getWorldPosition(new THREE.Vector3());
      target.set(worldPosition.x, worldPosition.y + 0.5, worldPosition.z);
      radius = Math.max(
        radius,
        Math.min(keptEntry.meta?.widthM ?? 10, keptEntry.meta?.depthM ?? 10) * 1.9
      );
      emit("select", { ...keptEntry.meta });
    } else {
      selectedId = null;
      label.visible = false;
      emit("select", null);
      target.copy(sceneCenter());
      target.y = sceneFocusY();
      radius = overviewRadius();
    }
    updateCamera();
  }, 240);
}

function disposeGroupResources(group) {
  const geometries = new Set();
  const materials = new Set();
  group.traverse((object) => {
    if (object.geometry) geometries.add(object.geometry);
    if (Array.isArray(object.material)) object.material.forEach((material) => materials.add(material));
    else if (object.material) materials.add(object.material);
  });
  geometries.forEach((geometry) => geometry.dispose());
  materials.forEach((material) => material.dispose());
}

onMounted(() => {
  const el = container.value;
  const w = el.clientWidth || 1;
  const h = el.clientHeight || 1;

  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0a0e17);
  scene.fog = new THREE.Fog(0x0a0e17, 80, 380);

  camera = new THREE.PerspectiveCamera(42, w / h, 0.1, 500);

  renderQualityLocked = new URLSearchParams(window.location.search).get("hq") === "1";
  renderDpr = renderQualityLocked
    ? Math.min(window.devicePixelRatio || 1, 2)
    : Math.min(window.devicePixelRatio || 1, 1.75);
  renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: false,
    powerPreference: "high-performance",
  });
  // 画质：不再把 pixelRatio 锁 1；DPR 上限 1.75，低帧率时自适应降到 1.25 / 1
  renderer.setPixelRatio(renderDpr);
  renderer.setSize(w, h);
  // P4 性能优化：彻底关阴影（稻田大面积阴影计算极贵）
  renderer.shadowMap.enabled = false;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.style.display = "block";
  el.appendChild(renderer.domElement);
  applyOutdoorEnvironment(scene, renderer);

  hemisphereLight = new THREE.HemisphereLight(0xcbeaff, 0x687257, 0.8);
  scene.add(hemisphereLight);
  ambientLight = new THREE.AmbientLight(0xd8e4e8, 0.82);
  scene.add(ambientLight);

  sunLight = new THREE.DirectionalLight(0xfff5dc, 1.9);
  sunLight.position.set(24, 34, 16);
  // P4: 关阴影投射
  sunLight.castShadow = false;
  scene.add(sunLight);

  const rim = new THREE.PointLight(0x00e5ff, 1.6, 80);
  rim.position.set(-18, 14, -14);
  scene.add(rim);
  const rim2 = new THREE.PointLight(0x3d8bff, 1.1, 70);
  rim2.position.set(22, 10, 18);
  scene.add(rim2);

  clock = new THREE.Clock();
  skyDome = createSkyDome();
  scene.add(skyDome.mesh);
  setupRings();
  setupWeatherEffects();
  setupStars();
  rebuild();
  applyWeather();

  target.copy(sceneCenter());
  target.y = sceneFocusY();
  radius = overviewRadius();
  updateCamera();

  const dom = renderer.domElement;
  dom.addEventListener("pointerdown", onPointerDown);
  dom.addEventListener("contextmenu", onContextMenu);
  window.addEventListener("pointermove", onPointerMove);
  window.addEventListener("pointerup", onPointerUp);
  window.addEventListener("keydown", onInspectionKeyDown);
  dom.addEventListener("wheel", onWheel, { passive: false });

  resizeObserver = new ResizeObserver(() => {
    const nw = el.clientWidth;
    const nh = el.clientHeight;
    if (!nw || !nh) return;
    camera.aspect = nw / nh;
    camera.updateProjectionMatrix();
    const dprCap = renderQualityLocked
      ? Math.min(window.devicePixelRatio || 1, 2)
      : Math.min(window.devicePixelRatio || 1, 1.75);
    renderDpr = Math.min(renderDpr || dprCap, dprCap);
    renderer.setPixelRatio(renderDpr * renderPixelScale);
    renderer.setSize(nw, nh);
  });
  resizeObserver.observe(el);

  const tmp = new THREE.Vector3();

  const animate = () => {
    rafId = requestAnimationFrame(animate);
    if (showFps) {
      const now = performance.now();
      if (!fpsWindowStart) fpsWindowStart = now;
      fpsFrameCount += 1;
      const elapsed = now - fpsWindowStart;
      if (elapsed >= 1000) {
        const fpsValue = Math.round((fpsFrameCount * 1000) / elapsed);
        fps.value = String(fpsValue);
        adjustRainQuality(fpsValue);
        adjustRenderQuality(fpsValue);
        fpsFrameCount = 0;
        fpsWindowStart = now;
      }
    }

    const dt = clock.getDelta();
    const t = clock.elapsedTime;

    if (props.previewMode && !previewNeedsRender) return;

    if (autoRotate && !dragging) {
      theta += dt * 0.09;
      updateCamera();
    }

    updateCameraTransition(dt);
    // P6: 巡检云台插值（只改相机姿态，不触发场景重建）
    updateInspectionCamera(dt);
    farm.update(t, dt, {
      weather: currentWeather,              // 旧字段，向后兼容
      weatherSnapshot: currentSnapshot,      // 新字段，来自 weatherState.js
      selectedPlotId: selectedId,
      // P3 性能：给水稻实例批次做距离 LOD（巡检视角恒为近距）
      cameraDistance: inspectionMode ? 0 : camera.position.distanceTo(target),
      harvestAmount: props.harvestAmount,
    });

    updateWeatherEffects(t, dt);

    if (starField) starField.rotation.y += dt * 0.008;

    // 选中 / 悬停指示环
    if (selectionRing) {
      const want = selectedId ? 0.55 : 0;
      selectionRing.material.opacity += (want - selectionRing.material.opacity) * Math.min(1, dt * 6);
      const selectedEntry = selectedId && farm.registry.get(selectedId);
      if (selectedEntry) {
        const pulse = 1 + Math.sin(t * 2.4) * 0.035;
        const soilPose = farm.getSoilInspectionPose?.();
        if (soilPose) {
          selectionRing.visible = false;
          selectionRing.scale.set(
            soilPose.widthM / 2 * pulse,
            1,
            soilPose.depthM / 2 * pulse,
          );
          selectionRing.position.set(soilPose.x, soilPose.y, soilPose.z);
        } else {
          selectionRing.visible = true;
          selectionRing.scale.set(
            (selectedEntry.meta?.widthM ?? 10) / 2 * pulse,
            1,
            (selectedEntry.meta?.depthM ?? 10) / 2 * pulse
          );
          const worldPosition = selectedEntry.group.getWorldPosition(new THREE.Vector3());
          selectionRing.position.set(
            worldPosition.x,
            worldPosition.y + selectedEntry.top + 0.03,
            worldPosition.z
          );
        }
      } else {
        selectionRing.visible = true;
        selectionRing.scale.set(1, 1, 1);
      }
    }
    if (hoverRing) {
      const hoverEntry = hoveredId && farm.registry.get(hoveredId);
      if (hoverEntry) {
        hoverRing.scale.set(
          (hoverEntry.meta?.widthM ?? 10) / 2,
          1,
          (hoverEntry.meta?.depthM ?? 10) / 2
        );
        const worldPosition = hoverEntry.group.getWorldPosition(new THREE.Vector3());
        hoverRing.position.set(
          worldPosition.x,
          worldPosition.y + hoverEntry.top + 0.02,
          worldPosition.z
        );
      }
      const want = hoverEntry && hoveredId !== selectedId ? 0.28 : 0;
      hoverRing.material.opacity += (want - hoverRing.material.opacity) * Math.min(1, dt * 8);
    }

    // 选中标签跟随投影
    if (label.visible && selectedId && farm) {
      const entry = farm.registry.get(selectedId);
      if (entry) {
        const soilPose = farm.getSoilInspectionPose?.();
        if (soilPose) {
          tmp.set(soilPose.x, soilPose.y + 0.9, soilPose.z);
        } else {
          const worldPosition = entry.group.getWorldPosition(new THREE.Vector3());
          tmp.set(worldPosition.x, worldPosition.y + entry.top + 0.9, worldPosition.z);
        }
        tmp.project(camera);
        const rect = renderer.domElement.getBoundingClientRect();
        label.x = (tmp.x * 0.5 + 0.5) * rect.width;
        label.y = (-tmp.y * 0.5 + 0.5) * rect.height;
        label.visible = tmp.z < 1;
      }
    }

    if (soilLabel.visible) {
      tmp.copy(soilMarkerWorld).project(camera);
      const rect = renderer.domElement.getBoundingClientRect();
      soilLabel.x = (tmp.x * 0.5 + 0.5) * rect.width;
      soilLabel.y = (-tmp.y * 0.5 + 0.5) * rect.height;
      soilLabel.visible = tmp.z < 1;
    }

    renderer.render(scene, camera);
    previewNeedsRender = false;
  };
  animate();
});

onBeforeUnmount(() => {
  cancelAnimationFrame(rafId);
  clearTimeout(layoutRebuildTimer);
  if (resizeObserver) resizeObserver.disconnect();
  const dom = renderer && renderer.domElement;
  if (dom) {
    dom.removeEventListener("pointerdown", onPointerDown);
    dom.removeEventListener("contextmenu", onContextMenu);
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", onPointerUp);
    window.removeEventListener("keydown", onInspectionKeyDown);
    dom.removeEventListener("wheel", onWheel);
  }
  flashes.forEach((f) => clearTimeout(f.timer));
  flashes.clear();
  clearPlotHighlights();
  if (alertHighlightGroup) {
    scene.remove(alertHighlightGroup);
    alertHighlightGroup = null;
  }
  if (farm) farm.dispose();
  if (skyDome) {
    scene.remove(skyDome.mesh);
    skyDome.dispose();
    skyDome = null;
  }
  if (weatherGroup) disposeGroupResources(weatherGroup);
  if (cloudGroup) disposeGroupResources(cloudGroup);
  if (sunGroup) disposeGroupResources(sunGroup);
  if (starField) disposeGroupResources(starField);
  if (selectionRing) disposeGroupResources(selectionRing);
  if (hoverRing) disposeGroupResources(hoverRing);
  if (renderer) {
    renderer.dispose();
    if (dom && dom.parentNode) dom.parentNode.removeChild(dom);
  }
});

watch(
  () => props.plotStates,
  () => rebuild(),
  { deep: false }
);

watch(
  () => props.regionConfig,
  (next, previous) => {
    if (!next || next.key === previous?.key) return;
    scheduleLayoutRebuild();
  },
  { deep: false }
);

watch(
  () => props.regionConfigs,
  (next, previous) => {
    if (!next || next === previous) return;
    scheduleLayoutRebuild();
  },
  { deep: false }
);

watch(
  () => props.previewMode,
  () => scheduleLayoutRebuild(),
  { deep: false }
);

watch(
  () => props.soilProfileMode,
  (next, previous) => {
    if (next && !previous) {
      theta = 0;
      phi = overviewPhi();
      cameraTransition = null;
    }
    scheduleLayoutRebuild();
  },
  { deep: false }
);

watch(
  () => props.soilProfileKey,
  (next) => {
    if (next && next !== appliedSoilProfileKey) applySoilProfile(next);
  },
  { flush: "sync" }
);

watch(
  () => props.componentManager?.components.map((component) => [component.id, component.enabled]),
  () => farm?.syncComponents(),
  { deep: true }
);

watch(
  () => props.weatherSnapshot,
  (snap) => {
    if (snap) {
      currentSnapshot = snap;
      currentWeather = snap.key;
    } else {
      // fallback 到旧 weather prop
      currentSnapshot = ACTUAL_WEATHER_DEFAULTS;
      currentWeather = props.weather;
    }
    applyWeather();
  },
  { immediate: true }
);

// 旧 weather prop 也 watch 一下，向后兼容（没有传 weatherSnapshot 时用）
watch(
  () => props.weather,
  (w) => {
    if (!props.weatherSnapshot) {
      currentSnapshot = ACTUAL_WEATHER_DEFAULTS;
      currentWeather = w;
      applyWeather();
    }
  }
);

</script>

<template>
  <div class="twin-scene">
    <div ref="container" class="scene-canvas"></div>
    <button class="view-reset" type="button" aria-label="复位场景视角" @click="resetView">复位视角</button>
    <div v-if="showFps" class="fps-badge">FPS {{ fps }}</div>
    <div
      v-if="label.visible"
      class="obj-label"
      :class="'is-' + label.status"
      :style="{ left: label.x + 'px', top: label.y + 'px' }"
    >
      <span class="dot"></span>{{ label.name }}
    </div>
    <div
      v-if="soilLabel.visible"
      class="soil-layer-marker"
      :style="{ left: soilLabel.x + 'px', top: soilLabel.y + 'px' }"
    >
      <span class="soil-layer-pin"></span>
      <span class="soil-layer-name">{{ soilLabel.name }}</span>
    </div>
  </div>
</template>

<style scoped>
.twin-scene {
  position: absolute;
  inset: 0;
  background: #0a0e17;
  overflow: hidden;
}

.scene-canvas {
  width: 100%;
  height: 100%;
  touch-action: none;
}

.view-reset {
  position: absolute;
  top: 14px;
  right: 14px;
  z-index: 2;
  padding: 7px 12px;
  border: 1px solid rgba(126, 181, 220, 0.28);
  border-radius: 999px;
  background: rgba(10, 20, 32, 0.76);
  color: #b7d8e8;
  font: inherit;
  font-size: 11px;
  cursor: pointer;
  backdrop-filter: blur(8px);
  transition: background 0.18s ease, border-color 0.18s ease, color 0.18s ease;
}

.fps-badge {
  position: fixed;
  right: 12px;
  bottom: 12px;
  z-index: 20;
  padding: 6px 9px;
  border: 1px solid rgba(100, 230, 180, 0.34);
  border-radius: 8px;
  background: rgba(5, 17, 22, 0.82);
  color: #8af0bd;
  font: 600 11px/1.2 ui-monospace, SFMono-Regular, Consolas, monospace;
  pointer-events: none;
}

.view-reset:hover {
  border-color: rgba(0, 229, 255, 0.55);
  background: rgba(13, 61, 81, 0.9);
  color: #e2fbff;
}

.view-reset:focus-visible {
  outline: 2px solid #5bd8f0;
  outline-offset: 2px;
}

.obj-label {
  position: absolute;
  transform: translate(-50%, -100%);
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 8px;
  font-size: 12px;
  font-weight: 600;
  color: #dff4ff;
  background: rgba(10, 20, 32, 0.78);
  border: 1px solid rgba(0, 229, 255, 0.45);
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.45);
  pointer-events: none;
  white-space: nowrap;
}

.obj-label .dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: #34d399;
}

.obj-label.is-warning .dot {
  background: #ff9f0a;
}

.obj-label.is-danger .dot {
  background: #ff3b30;
}

.soil-layer-marker {
  position: absolute;
  z-index: 4;
  width: 8px;
  height: 8px;
  transform: translate(-4px, -50%);
  pointer-events: none;
}

.soil-layer-pin {
  display: block;
  width: 8px;
  height: 8px;
  border: 1px solid rgba(255, 255, 255, 0.9);
  border-radius: 50%;
  background: #ffffff;
  box-shadow:
    0 0 0 3px rgba(255, 255, 255, 0.18),
    0 0 14px rgba(255, 255, 255, 0.95);
  animation: soil-pin-pulse 1.8s ease-in-out infinite;
}

.soil-layer-name {
  position: absolute;
  left: 16px;
  top: 50%;
  transform: translateY(-50%);
  padding: 4px 8px;
  border: 1px solid rgba(255, 255, 255, 0.34);
  border-radius: 6px;
  background: rgba(8, 19, 27, 0.82);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.4);
  color: #f4fbff;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.2;
  white-space: nowrap;
}

@keyframes soil-pin-pulse {
  0%,
  100% {
    box-shadow:
      0 0 0 3px rgba(255, 255, 255, 0.16),
      0 0 12px rgba(255, 255, 255, 0.82);
  }
  50% {
    box-shadow:
      0 0 0 6px rgba(255, 255, 255, 0.06),
      0 0 18px rgba(255, 255, 255, 1);
  }
}

.scene-hint {
  position: absolute;
  left: 16px;
  bottom: 14px;
  font-size: 12px;
  color: rgba(190, 225, 240, 0.55);
  pointer-events: none;
  letter-spacing: 0.4px;
}
</style>
