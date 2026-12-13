<template>
  <div class='page-container'>
    <div class='page-head'>
      <h1 class='page-title'>我的农场</h1>
      <div class='head-actions'>
        <button class='pill-btn pill-btn-ghost' @click='$router.push(`/messages`)'>
          查看消息
          <span v-if='state.unread' class='pill-badge num'>{{ state.unread }}</span>
        </button>
        <button class='pill-btn' @click='$router.push(`/twin/studio`)'>进入孪生操作界面</button>
      </div>
    </div>

    <div class='stat-grid'>
      <StatCard label='地块数' :value='previewPlotCount' icon='🌱' color='#c9a04a' />
      <StatCard label='在线设备' :value='overview.onlineDevices' icon='📡' color='#8aa0c0' />
      <StatCard label='今日识别次数' :value='overview.todayDetections' icon='🔍' color='#e8c66e' />
      <StatCard label='未读消息' :value='state.unread' icon='💬' color='#f0dca8' />
    </div>

    <div class='twin-main'>
      <div class='twin-scene'>
        <TwinScene
          ref='sceneRef'
          :plot-states='plotStates'
          :region-configs='previewRegions'
          :weather-snapshot='previewWeather'
          :soil-profile-mode='true'
          :soil-profile-key='previewRegionKey'
          @select='onSelect'
        />
        <div class='scene-context'>
          <span>{{ previewRegionLabel }}</span>
          <span>{{ previewPlotCount }} 块田</span>
          <span>{{ previewWeatherLabel }}</span>
        </div>
        <div v-if='selectedObj' class='obj-info'>
          <div class='obj-info-head'>
            <span class='obj-info-name'>{{ selectedObj.name }}</span>
            <span class='obj-badge' :class='statusClass(selectedObj.status)'>{{ statusText(selectedObj.status) }}</span>
          </div>
          <p class='obj-info-desc'>{{ selectedObj.desc }}</p>
          <div class='obj-info-metrics'>
            <div v-for='m in selectedObj.metrics || []' :key='m.label' class='obj-info-metric'>
              <span class='obj-info-label'>{{ m.label }}</span>
              <span class='obj-info-value num'>{{ formatMetric(m) }}</span>
            </div>
          </div>
        </div>
        <button class='enter-studio' @click='$router.push(`/twin/studio`)'>进入全屏操作界面 →</button>
      </div>

      <div class='twin-side'>
        <section class='card'>
          <h3 class='card-title'>最近告警</h3>
          <ul class='alert-list'>
            <li v-for='a in alerts' :key='a.id' class='alert-item'>
              <span class='alert-dot'></span>
              <div class='alert-body'>
                <div class='alert-text'>{{ a.text }}</div>
                <div class='alert-time num'>{{ a.time }}</div>
              </div>
            </li>
          </ul>
        </section>

        <section class='card'>
          <h3 class='card-title'>快捷入口</h3>
          <div class='quick-grid'>
            <button class='quick-btn' @click='$router.push(`/detect`)'>病害识别</button>
            <button class='quick-btn' @click='$router.push(`/community`)'>共享社区</button>
            <button class='quick-btn' @click='$router.push(`/messages`)'>消息中心</button>
            <button class='quick-btn' @click='onSettings'>个人设置</button>
          </div>
        </section>
      </div>
    </div>

    <section class='card demo-card'>
      <div>
        <h3 class='card-title'>数据联动演示</h3>
        <p class='card-subtitle'>模拟当前场景中田块的巡检高亮</p>
      </div>
      <button class='pill-btn pill-btn-ghost' @click='triggerAlert'>模拟告警触发</button>
    </section>
  </div>
</template>

<script setup>
import { reactive, ref, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import state, { setUnread } from '../store.js';
import TwinScene from '../components/TwinScene.vue';
import StatCard from '../components/StatCard.vue';
import { getOverview } from '../api.js';
import { createInitialPlotStates } from '../scene/regionConfigs.ts';
import { loadPreviewScenario } from '../scene/twinPreviewScenario.js';
import { buildSnapshotFromKey } from '../scene/weatherState.js';

const router = useRouter();
const sceneRef = ref(null);
const preview = loadPreviewScenario(window.localStorage);
const previewRegions = preview.regions;
const previewPlotCount = preview.totalPlots;
const previewRegionKey = preview.regions[0]?.key || 'plain';
const previewWeather = buildSnapshotFromKey('sunny');
const previewWeatherLabel = `晴 ${Math.round(previewWeather.temperature)}°C`;
const plotStates = reactive(createInitialPlotStates(preview.regions));
const regionLabels = {
  plain: '洞庭湖平原区',
  hill: '湘中丘陵区',
  south: '湘南丘陵区',
  mountain: '湘西山区',
  east: '湘东山地过渡带',
};
const previewRegionLabel = [...new Set(
  preview.regions.map((region) => regionLabels[region.key] || region.name),
)].join(' · ');
const alerts = ref([
  { id: 'field-ready', text: '水稻田块参数正常', time: '刚刚' },
]);
const selectedObj = ref(null);
const overview = ref({
  plots: previewPlotCount,
  onlineDevices: 0,
  todayDetections: 0,
});

function onSelect(obj) {
  selectedObj.value = obj;
}

function formatMetric(metric) {
  const value = Number(metric?.value);
  if (!Number.isFinite(value)) return `${metric?.value ?? '--'}${metric?.unit || ''}`;
  const digits = Math.abs(value) >= 1000 ? 0 : Math.abs(value) >= 10 ? 1 : 2;
  return `${Number(value.toFixed(digits))}${metric?.unit || ''}`;
}

function statusText(status) {
  return status === 'warning' ? '告警' : status === 'danger' ? '故障' : '正常';
}

function statusClass(status) {
  return status === 'warning' ? 'is-warning' : status === 'danger' ? 'is-danger' : 'is-normal';
}

function onSettings() {
  router.push('/settings');
}

function nowTime() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function triggerAlert() {
  alerts.value.unshift({
    id: 'al-' + Date.now(),
    text: '水田子区域巡检提示（模拟告警）',
    time: nowTime(),
  });
  const firstPlotId = previewRegions[0]?.cells[0]?.id;
  if (firstPlotId) sceneRef.value?.highlightPlots([firstPlotId]);
}

onMounted(async () => {
  try {
    const ov = await getOverview();
    overview.value = { ...ov, plots: previewPlotCount };
    setUnread(ov.unreadMessages);
  } catch (error) {
    // 后端未连接时由全局提示条处理。
  }
});
</script>

<style scoped>
.page-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 20px;
}

.head-actions {
  display: flex;
  align-items: center;
  gap: 12px;
}

.pill-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  margin-left: 8px;
  font-size: 12px;
  background: #ff3b30;
  color: #fff;
  border-radius: 980px;
}

.stat-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 20px;
  margin-bottom: 20px;
}

.twin-main {
  display: grid;
  grid-template-columns: 65fr 35fr;
  gap: 20px;
  margin-bottom: 20px;
}

.twin-scene {
  position: relative;
  height: 520px;
  overflow: hidden;
  border-radius: 18px;
  background: #0a0e17;
}

.scene-context {
  position: absolute;
  top: 14px;
  left: 14px;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 8px;
  max-width: calc(100% - 120px);
  padding: 8px 12px;
  border: 1px solid rgba(126, 181, 220, 0.24);
  border-radius: 10px;
  background: rgba(8, 16, 27, 0.74);
  color: rgba(225, 240, 247, 0.9);
  font-size: 11px;
  pointer-events: none;
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
}

.scene-context span + span::before {
  content: '';
  display: inline-block;
  width: 3px;
  height: 3px;
  margin-right: 8px;
  border-radius: 50%;
  background: rgba(126, 181, 220, 0.55);
  vertical-align: middle;
}

.obj-info {
  position: absolute;
  left: 14px;
  bottom: 14px;
  z-index: 2;
  width: 252px;
  padding: 14px;
  border-radius: 14px;
  background: rgba(10, 17, 29, 0.88);
  border: 1px solid rgba(236, 230, 216, 0.12);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  box-shadow: 0 14px 38px rgba(0, 0, 0, 0.45);
  animation: fadeUp 0.24s ease;
  pointer-events: none;
}

@keyframes fadeUp {
  from {
    opacity: 0;
    transform: translateY(6px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.obj-info-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.obj-info-name {
  font-size: 15px;
  font-weight: 600;
  color: var(--agri-ink);
}

.obj-badge {
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 980px;
}

.obj-badge.is-normal {
  color: #dff4ff;
  background: rgba(52, 211, 153, 0.14);
  border: 1px solid rgba(52, 211, 153, 0.28);
}

.obj-badge.is-warning {
  color: #ffd28a;
  background: rgba(255, 159, 10, 0.16);
}

.obj-badge.is-danger {
  color: #ff9a93;
  background: rgba(255, 59, 48, 0.14);
}

.obj-info-desc {
  margin-top: 8px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--agri-muted);
}

.obj-info-metrics {
  margin-top: 10px;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
}

.obj-info-metric {
  padding: 7px 9px;
  border-radius: 10px;
  background: rgba(236, 230, 216, 0.05);
}

.obj-info-label {
  display: block;
  font-size: 11px;
  color: var(--agri-muted);
}

.obj-info-value {
  display: block;
  margin-top: 2px;
  font-size: 14px;
  font-weight: 600;
  color: var(--agri-ink);
}

.enter-studio {
  position: absolute;
  right: 16px;
  bottom: 16px;
  z-index: 3;
  border: 1px solid rgba(232, 198, 110, 0.3);
  background: rgba(6, 10, 18, 0.76);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
  color: #f0dca8;
  font-size: 13px;
  font-weight: 500;
  padding: 10px 18px;
  border-radius: 980px;
  cursor: pointer;
  transition: background 0.2s ease, transform 0.2s ease;
}

.enter-studio:hover {
  background: rgba(232, 198, 110, 0.16);
  transform: translateY(-1px);
}

.twin-side {
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.alert-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.alert-item {
  display: flex;
  gap: 10px;
  align-items: flex-start;
}

.alert-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #ff9f0a;
  margin-top: 6px;
  flex: 0 0 auto;
}

.alert-text {
  font-size: 14px;
  color: var(--agri-ink);
}

.alert-time {
  font-size: 12px;
  color: var(--agri-muted);
  margin-top: 3px;
}

.quick-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}

.quick-btn {
  border: 1px solid var(--agri-line-soft);
  background: rgba(236, 230, 216, 0.04);
  color: var(--agri-ink);
  font-size: 14px;
  padding: 14px 8px;
  border-radius: 14px;
  cursor: pointer;
  transition: background 0.2s ease, border-color 0.2s ease, color 0.2s ease;
}

.quick-btn:hover {
  background: rgba(232, 198, 110, 0.12);
  border-color: rgba(232, 198, 110, 0.3);
  color: var(--agri-gold-bright);
}

.demo-card {
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
}

@media (max-width: 900px) {
  .stat-grid {
    grid-template-columns: 1fr 1fr;
  }

  .twin-main {
    grid-template-columns: 1fr;
  }

  .twin-scene {
    height: 440px;
  }

  .page-head,
  .demo-card {
    align-items: flex-start;
    flex-direction: column;
    gap: 12px;
  }
}
</style>
