<script setup>
// 识别结果里的 3D 病株预览：加载 Blender 导出的病害 GLB，支持拖拽旋转、滚轮缩放。
import { computed, ref, onMounted, onBeforeUnmount, watch } from "vue";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";

const props = defineProps({
  disease: { type: String, default: "" },
});

// 后端 labels.json 的中文类别 → public/models/rice/diseases 下的文件名
const DISEASE_MODELS = {
  白叶枯病: "bacterial_blight",
  稻瘟病: "blast",
  穗颈瘟: "neck_blast",
  纹枯病: "sheath_blight",
  细菌性条斑病: "bacterial_streak",
  胡麻叶斑病: "brown_spot",
  虫害: "insect",
};

const hasModel = computed(() => Boolean(DISEASE_MODELS[props.disease]));
const state = ref("idle");
const statusText = computed(() => {
  if (state.value === "loading") return "正在加载 3D 病株…";
  if (state.value === "error") return "3D 病株加载失败";
  return "";
});

const host = ref(null);
const container = ref(null);

let renderer = null;
let scene = null;
let camera = null;
let controls = null;
let root = null;
let rafId = 0;
let resizeObserver = null;
let visibleObserver = null;
let running = false;
let disposeToken = 0;
const loader = new GLTFLoader();

function modelUrl(name) {
  const key = DISEASE_MODELS[name];
  if (!key) return null;
  return `${import.meta.env.BASE_URL}models/rice/diseases/${key}.glb`;
}

// 统一把任意株高的模型缩放到 1m 高，底面贴地、水平居中，相机参数就能固定
function normalize(object) {
  const box = new THREE.Box3().setFromObject(object);
  const size = box.getSize(new THREE.Vector3());
  const height = size.y > 1e-4 ? size.y : 1;
  object.scale.setScalar(1 / height);
  box.setFromObject(object);
  const center = box.getCenter(new THREE.Vector3());
  object.position.x -= center.x;
  object.position.z -= center.z;
  object.position.y -= box.min.y;
}

// 分别按高度/宽度算距离取较大值，让细长植株在宽画布里也接近满屏
function frameObject(object) {
  const box = new THREE.Box3().setFromObject(object);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const vFov = THREE.MathUtils.degToRad(camera.fov);
  const hFov = 2 * Math.atan(Math.tan(vFov / 2) * camera.aspect);
  const distV = (size.y * 0.5) / Math.tan(vFov / 2);
  const distH = (size.x * 0.5) / Math.tan(hFov / 2);
  const distance = Math.max(distV, distH) * 1.03;
  const dir = new THREE.Vector3(0.58, 0.42, 1).normalize();
  camera.position.copy(center).addScaledVector(dir, distance);
  controls.target.copy(center);
  controls.minDistance = distance * 0.5;
  controls.maxDistance = distance * 1.9;
  controls.update();
}

function clearRoot() {
  if (!root) return;
  scene.remove(root);
  root.traverse((child) => {
    if (child.isMesh) {
      child.geometry.dispose();
      const materials = Array.isArray(child.material) ? child.material : [child.material];
      materials.forEach((mat) => mat && mat.dispose());
    }
  });
  root = null;
}

async function loadDisease(name) {
  if (!scene) return;
  const token = ++disposeToken;
  clearRoot();
  const url = modelUrl(name);
  if (!url) {
    state.value = "idle";
    return;
  }
  state.value = "loading";
  try {
    const gltf = await loader.loadAsync(url);
    if (token !== disposeToken) {
      // 期间切换了病害或组件已卸载，丢掉这次结果
      gltf.scene.traverse((child) => {
        if (child.isMesh) {
          child.geometry.dispose();
          const materials = Array.isArray(child.material) ? child.material : [child.material];
          materials.forEach((mat) => mat && mat.dispose());
        }
      });
      return;
    }
    root = gltf.scene;
    root.traverse((child) => {
      if (!child.isMesh) return;
      child.frustumCulled = false;
      const materials = Array.isArray(child.material) ? child.material : [child.material];
      materials.forEach((mat) => {
        if (!mat) return;
        // 叶片是薄壳、病斑是单面贴花，必须双面
        mat.side = THREE.DoubleSide;
        mat.roughness = Math.min(1, (mat.roughness ?? 0.8) * 0.9 + 0.12);
        mat.metalness = 0;
        mat.envMapIntensity = 0.4;
      });
    });
    normalize(root);
    scene.add(root);
    frameObject(root);
    state.value = "ready";
  } catch (err) {
    if (token === disposeToken) {
      console.warn("[disease-3d] 加载失败", name, err);
      state.value = "error";
    }
  }
}

function resize() {
  const el = container.value;
  if (!renderer || !camera || !el) return;
  const w = el.clientWidth;
  const h = el.clientHeight;
  if (!w || !h) return;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
}

function animate() {
  if (!running) return;
  rafId = requestAnimationFrame(animate);
  controls.update();
  renderer.render(scene, camera);
}

function start() {
  if (running || !renderer) return;
  running = true;
  animate();
}

function stop() {
  running = false;
  cancelAnimationFrame(rafId);
}

onMounted(() => {
  const el = container.value;
  const w = el.clientWidth || 1;
  const h = el.clientHeight || 1;

  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(38, w / h, 0.01, 50);
  camera.position.set(1.05, 0.72, 1.55);
  camera.lookAt(0, 0.46, 0);

  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(w, h, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.32;
  renderer.domElement.style.display = "block";
  el.appendChild(renderer.domElement);

  // 室内环境贴图：给叶片一点柔和的环境反射，避免纯平行光下的"塑料感"
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  pmrem.dispose();

  scene.add(new THREE.HemisphereLight(0xe6f0ff, 0x2b3a24, 1.6));
  const key = new THREE.DirectionalLight(0xfff4de, 3.4);
  key.position.set(2.4, 3.4, 2.2);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xa8d4ff, 1.6);
  rim.position.set(-2.6, 1.8, -2.4);
  scene.add(rim);

  controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 0.46, 0);
  controls.enablePan = false;
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 0.7;
  controls.maxDistance = 3.6;
  controls.minPolarAngle = 0.35;
  controls.maxPolarAngle = Math.PI * 0.52;
  controls.autoRotate = true;
  controls.autoRotateSpeed = 1.1;
  controls.update();

  resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(el);

  // 卡片滚出视口就停止渲染，避免一屏多个 canvas 同时跑
  visibleObserver = new IntersectionObserver(
    ([entry]) => (entry.isIntersecting ? start() : stop()),
    { threshold: 0.05 }
  );
  visibleObserver.observe(host.value || el);

  loadDisease(props.disease);
  start();
});

watch(
  () => props.disease,
  (name) => loadDisease(name)
);

onBeforeUnmount(() => {
  disposeToken++;
  stop();
  if (resizeObserver) resizeObserver.disconnect();
  if (visibleObserver) visibleObserver.disconnect();
  if (controls) controls.dispose();
  clearRoot();
  if (renderer) {
    const dom = renderer.domElement;
    renderer.dispose();
    if (dom && dom.parentNode) dom.parentNode.removeChild(dom);
  }
  renderer = null;
  scene = null;
  camera = null;
});
</script>

<template>
  <div v-if="hasModel" ref="host" class="disease-viewer">
    <div ref="container" class="dv-canvas"></div>
    <div v-if="state === 'loading' || state === 'error'" class="dv-status">{{ statusText }}</div>
    <div v-else class="dv-hint">拖拽旋转 · 滚轮缩放</div>
  </div>
</template>

<style scoped>
.disease-viewer {
  position: relative;
  flex: 0 0 auto;
  width: 100%;
  height: 250px;
  min-height: 250px;
  border-radius: 14px;
  overflow: hidden;
  border: 1px solid var(--agri-line-soft);
  background:
    radial-gradient(120% 85% at 50% 16%, rgba(232, 198, 110, 0.14), transparent 60%),
    radial-gradient(100% 78% at 50% 100%, rgba(74, 98, 66, 0.5), transparent 72%),
    #0a111d;
  touch-action: none;
}

.dv-canvas {
  width: 100%;
  height: 100%;
}

.dv-hint,
.dv-status {
  position: absolute;
  left: 50%;
  bottom: 8px;
  transform: translateX(-50%);
  padding: 3px 10px;
  border-radius: 980px;
  font-size: 11px;
  letter-spacing: 0.04em;
  white-space: nowrap;
  pointer-events: none;
  color: rgba(236, 230, 216, 0.6);
  background: rgba(7, 11, 18, 0.55);
  backdrop-filter: blur(6px);
}

.dv-status {
  top: 50%;
  bottom: auto;
  transform: translate(-50%, -50%);
  color: var(--agri-gold);
}
</style>
