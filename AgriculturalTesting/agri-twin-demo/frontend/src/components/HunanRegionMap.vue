<template>
  <section class='region-entry' role='dialog' aria-label='湖南省种植区域选择'>
    <header class='entry-head'>
      <div class='entry-brand'>
        <span class='entry-brand-mark'>A</span>
        <div>
          <strong>AgriTwin · 湖南省种植区域</strong>
          <span>HUNAN AGRICULTURAL REGIONS</span>
        </div>
      </div>
      <button type='button' class='entry-exit' @click='exitMap'>返回平台</button>
    </header>

    <div class='entry-content'>
      <section class='map-panel'>
        <div class='map-heading'>
          <div class='heading-copy'>
            <span class='map-eyebrow'>PROVINCE SELECT</span>
            <h1>选择种植产区</h1>
            <p>点击地图区域查看产区资料，再进入数字孪生场景。</p>
          </div>
          <div class='map-status' aria-label='数据状态'>
            <span class='status-dot'></span>
            <span>数据在线</span>
            <span class='status-divider'></span>
            <strong>{{ regions.length }} 个产区</strong>
            <span class='status-divider'></span>
            <strong>50 个地块</strong>
          </div>
        </div>

        <div class='map-frame'>
          <svg class='hunan-map' :viewBox='HUNAN_MAP_VIEWBOX' role='img' aria-label='湖南省五个种植区域地图'>
            <defs>
              <clipPath id='hunan-outline-clip'><path :d='HUNAN_PROVINCE_PATH' /></clipPath>
              <filter id='region-glow' x='-40%' y='-40%' width='180%' height='180%'>
                <feGaussianBlur stdDeviation='9' result='blur' />
                <feMerge><feMergeNode in='blur' /><feMergeNode in='SourceGraphic' /></feMerge>
              </filter>
            </defs>

            <path class='province-shadow' :d='HUNAN_PROVINCE_PATH' />
            <g clip-path='url(#hunan-outline-clip)'>
              <g
                v-for='(region, index) in regions'
                :key='region.key'
                class='map-region'
                :class='[`region-${region.key}`, { selected: selectedKey === region.key }]'
                :style='regionDelay(index)'
                role='button'
                tabindex='0'
                :aria-label='region.name'
                :aria-pressed='selectedKey === region.key'
                @click='selectRegion(region)'
                @keydown.enter.prevent='selectRegion(region)'
              >
                <template v-for='cityName in HUNAN_REGION_CITY_NAMES[region.key]' :key='cityName'>
                  <path
                    v-for='(cityPath, pathIndex) in HUNAN_CITY_PATHS[cityName]'
                    :key='`shape-${cityName}-${pathIndex}`'
                    class='region-shape'
                    :d='cityPath'
                  />
                  <path
                    v-for='(cityPath, pathIndex) in HUNAN_CITY_PATHS[cityName]'
                    :key='`edge-${cityName}-${pathIndex}`'
                    class='region-edge'
                    :d='cityPath'
                  />
                </template>
                <text class='region-label' :x='HUNAN_REGION_LABELS[region.key].x' :y='HUNAN_REGION_LABELS[region.key].y'>{{ region.short }}</text>
              </g>
            </g>
            <path class='province-outline' :d='HUNAN_PROVINCE_PATH' />
          </svg>
          <div class='map-caption'>
            <span><i></i> 已选产区</span>
            <span>湖南省 · 五大种植区域</span>
          </div>
        </div>
      </section>

      <aside class='entry-info'>
        <template v-if='selectedRegion'>
          <div :key='selectedRegion.key' class='entry-info-content'>
            <div class='entry-info-status'>
              <span class='entry-info-dot'></span>
              <span>数据在线</span>
              <span class='info-divider'></span>
              <span>5 个产区 / 50 个地块</span>
            </div>
            <div class='entry-title-row'>
              <div>
                <span class='entry-info-kicker'>SELECTED REGION</span>
                <h2>{{ selectedRegion.name }}</h2>
                <span class='entry-region-tag'>{{ selectedRegion.short }} · {{ terrainCore }}<template v-if='selectedRegion.plotCount'> / {{ selectedRegion.plotCount }} 块地块</template></span>
              </div>
              <span class='risk-badge'>风险监测</span>
            </div>
            <p class='entry-description'>{{ selectedRegion.description }}</p>
            <dl class='entry-facts'>
              <div><dt>地形</dt><dd>{{ selectedRegion.terrain }}</dd></div>
              <div><dt>气候</dt><dd>{{ selectedRegion.climate }}</dd></div>
              <div><dt>土壤</dt><dd>{{ selectedRegion.soil }}</dd></div>
              <div><dt>主要风险</dt><dd>{{ selectedRegion.risk }}</dd></div>
            </dl>
            <div class='entry-location'>
              <span>参考坐标</span>
              <strong class='num'>{{ selectedRegion.coordinates.latitude.toFixed(2) }}°N · {{ selectedRegion.coordinates.longitude.toFixed(2) }}°E</strong>
            </div>
            <button type='button' class='entry-enter' @click='enterRegion(selectedRegion)'>
              进入 {{ selectedRegion.short }} 产区 <span aria-hidden='true'>→</span>
            </button>
          </div>
        </template>
        <div v-else class='entry-info-empty'>
          <span class='entry-info-dot'></span>
          <h2>选择一个产区</h2>
          <p>点击地图中的区域，查看该产区的种植条件与主要风险。</p>
        </div>
      </aside>

      <nav class='region-index' aria-label='五大种植区域索引'>
        <button
          v-for='(region, index) in regions'
          :key='region.key'
          type='button'
          class='region-index-item'
          :class='{ active: selectedKey === region.key }'
          :style='regionDelay(index)'
          :aria-pressed='selectedKey === region.key'
          @click='selectRegion(region)'
        >
          <span class='index-number num'>0{{ index + 1 }}</span>
          <span class='index-copy'>
            <strong>{{ region.short }}</strong>
            <small>{{ terrainText(region) }}</small>
          </span>
        </button>
      </nav>
    </div>
  </section>
</template>

<script setup>
import { computed } from 'vue';
import {
  HUNAN_MAP_VIEWBOX,
  HUNAN_PROVINCE_PATH,
  HUNAN_CITY_PATHS,
  HUNAN_REGION_CITY_NAMES,
  HUNAN_REGION_LABELS,
} from '../scene/hunanMapData.js';

const props = defineProps({
  regions: { type: Array, required: true },
  selectedKey: { type: String, default: null },
});

const emit = defineEmits(['select', 'enter', 'exit']);

const selectedRegion = computed(() => props.regions.find((region) => region.key === props.selectedKey) || null);
const terrainCore = computed(() => terrainText(selectedRegion.value));

function terrainText(region) {
  return region?.terrain?.split(' · ')[0] || '区域档案';
}

function regionDelay(index) {
  return { '--entry-delay': `${index * 60}ms` };
}

function selectRegion(region) { emit('select', region); }
function enterRegion(region) { emit('enter', region); }
function exitMap() { emit('exit'); }
</script>

<style scoped>
.region-entry {
  position: fixed;
  inset: 0;
  z-index: 160;
  display: flex;
  flex-direction: column;
  min-height: 100vh;
  overflow: hidden;
  color: #f2f7f5;
  background: linear-gradient(135deg, #0b1113 0%, #111a1c 48%, #152022 100%);
  font-family: 'Inter Tight', 'Segoe UI', 'Microsoft YaHei', sans-serif;
}

.region-entry::before { content: none; }

.entry-head {
  position: relative;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 68px;
  padding: 10px max(32px, calc((100vw - 1280px) / 2));
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  background: rgba(11, 17, 19, 0.72);
}

.entry-brand {
  display: flex;
  align-items: center;
  gap: 12px;
}

.entry-brand-mark {
  display: grid;
  width: 34px;
  height: 34px;
  place-items: center;
  border: 1px solid rgba(61, 220, 151, 0.42);
  border-radius: 8px;
  background: rgba(61, 220, 151, 0.08);
  color: #9ff3d6;
  font: 600 16px/1 ui-monospace, SFMono-Regular, Consolas, monospace;
}

.entry-brand strong,
.entry-brand span { display: block; }

.entry-brand strong {
  color: #f2f7f5;
  font-size: 14px;
  font-weight: 600;
}

.entry-brand span {
  margin-top: 4px;
  color: #7e9290;
  font-size: 12px;
  letter-spacing: 0.12em;
}

.entry-exit {
  min-height: 36px;
  padding: 8px 14px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-radius: 7px;
  background: rgba(20, 30, 32, 0.72);
  color: #a9bab8;
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  transition: border-color 0.24s ease, color 0.24s ease, background 0.24s ease;
}

.entry-exit:hover,
.entry-exit:focus-visible {
  outline: none;
  border-color: rgba(61, 220, 151, 0.46);
  background: rgba(61, 220, 151, 0.08);
  color: #f2f7f5;
}

.entry-content {
  position: relative;
  z-index: 1;
  display: grid;
  grid-template-columns: minmax(0, 1.55fr) 360px;
  grid-template-areas:
    'map info'
    'index index';
  align-items: center;
  gap: 20px 40px;
  width: min(1280px, calc(100vw - 80px));
  flex: 1;
  min-height: 0;
  margin: 0 auto;
  padding: 14px 0 24px;
}

.map-panel { grid-area: map; min-width: 0; min-height: 0; }

.map-heading {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 20px;
  margin-bottom: 10px;
}

.map-eyebrow,
.entry-info-kicker {
  display: block;
  color: #7e9290;
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.14em;
}

.map-heading h1 {
  margin: 6px 0;
  color: #f2f7f5;
  font-size: clamp(30px, 3.4vw, 46px);
  font-weight: 600;
  line-height: 1.05;
  letter-spacing: 0;
}

.map-heading p {
  margin: 0;
  color: #a9bab8;
  font-size: 14px;
  line-height: 1.55;
}

.map-status {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 32px;
  padding: 6px 10px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 7px;
  background: rgba(20, 30, 32, 0.72);
  color: #a9bab8;
  font-size: 12px;
  white-space: nowrap;
}

.map-status strong { color: #f2f7f5; font-weight: 600; }

.status-dot,
.entry-info-dot {
  width: 7px;
  height: 7px;
  flex: 0 0 7px;
  border-radius: 50%;
  background: #3ddc97;
  box-shadow: 0 0 10px rgba(61, 220, 151, 0.72);
}

.status-divider,
.info-divider {
  width: 1px;
  height: 13px;
  background: rgba(255, 255, 255, 0.12);
}

.map-frame {
  position: relative;
  height: min(72vh, 640px);
  min-height: 430px;
}

.hunan-map {
  display: block;
  width: 100%;
  height: 100%;
  overflow: visible;
  shape-rendering: geometricPrecision;
  filter: drop-shadow(0 18px 22px rgba(0, 0, 0, 0.55)) drop-shadow(0 0 18px rgba(61, 220, 151, 0.08));
}

.province-shadow { fill: rgba(0, 0, 0, 0.38); transform: translate(8px, 12px); }
.province-outline { fill: none; stroke: rgba(242, 247, 245, 0.18); stroke-width: 1.2; pointer-events: none; }

.map-region {
  cursor: pointer;
  outline: none;
  transform-box: fill-box;
  transform-origin: center;
  opacity: 0;
  animation: region-enter 0.42s ease-out forwards;
  animation-delay: var(--entry-delay, 0ms);
  transition: transform 0.24s ease, filter 0.24s ease;
}

.region-shape {
  stroke: #071011;
  stroke-width: 1.5;
  paint-order: stroke fill;
  transition: fill 0.24s ease, stroke 0.24s ease, filter 0.24s ease;
}

.region-edge {
  fill: none;
  stroke: rgba(255, 255, 255, 0.13);
  stroke-width: 0.75;
  pointer-events: none;
  transition: stroke 0.24s ease, opacity 0.24s ease;
}

.region-plain .region-shape { fill: #276b5a; }
.region-hill .region-shape { fill: #7fa55e; }
.region-south .region-shape { fill: #2d5e86; }
.region-east .region-shape { fill: #c09250; }
.region-mountain .region-shape { fill: #8a72b8; }

.region-label {
  fill: #f2f7f5;
  font-size: 13px;
  font-weight: 600;
  text-anchor: middle;
  pointer-events: none;
}

.map-region:hover { transform: translateY(-4px); filter: brightness(1.1); }
.map-region.selected { transform: translateY(-8px); filter: url(#region-glow); }
.map-region.selected .region-shape { fill: #3ddc97; stroke: #9ff3d6; stroke-width: 1.8; }
.map-region.selected .region-edge { stroke: rgba(255, 255, 255, 0.72); }
.map-region:focus-visible .region-shape { stroke: #f2b84b; stroke-width: 2; }

.map-caption {
  position: absolute;
  right: 4px;
  bottom: 2px;
  left: 4px;
  display: flex;
  justify-content: space-between;
  color: #7e9290;
  font-size: 12px;
}

.map-caption span { display: inline-flex; align-items: center; gap: 7px; }
.map-caption i { width: 7px; height: 7px; border-radius: 50%; background: #3ddc97; }

.entry-info {
  grid-area: info;
  align-self: center;
  min-width: 0;
  max-height: calc(100vh - 150px);
  overflow-y: auto;
  padding: 22px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 8px;
  background: rgba(20, 30, 32, 0.72);
}

.entry-info-content { animation: card-fade 0.24s ease-out both; }
.entry-info-status { display: flex; align-items: center; gap: 8px; color: #a9bab8; font-size: 12px; }

.entry-title-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-top: 18px;
}

.entry-title-row h2 {
  margin: 6px 0 7px;
  color: #f2f7f5;
  font-size: 26px;
  font-weight: 600;
  line-height: 1.15;
  letter-spacing: 0;
}

.entry-region-tag { color: #a9bab8; font-size: 12px; line-height: 1.5; }

.risk-badge {
  flex: 0 0 auto;
  padding: 5px 8px;
  border: 1px solid rgba(242, 184, 75, 0.35);
  border-radius: 5px;
  background: rgba(242, 184, 75, 0.08);
  color: #f2b84b;
  font-size: 12px;
}

.entry-description {
  margin: 16px 0;
  color: #a9bab8;
  font-size: 14px;
  line-height: 1.7;
}

.entry-facts {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  margin: 0;
}

.entry-facts > div {
  min-width: 0;
  min-height: 86px;
  padding: 11px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 7px;
  background: rgba(11, 17, 19, 0.38);
}

.entry-facts dt { color: #7e9290; font-size: 12px; }
.entry-facts dd { margin: 7px 0 0; color: #f2f7f5; font-size: 13px; line-height: 1.5; overflow-wrap: anywhere; }

.entry-location {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  margin-top: 14px;
  color: #7e9290;
  font-size: 12px;
}

.entry-location strong,
.num { font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-variant-numeric: tabular-nums; }
.entry-location strong { color: #a9bab8; font-size: 12px; font-weight: 500; }

.entry-enter {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: 100%;
  min-height: 48px;
  margin-top: 18px;
  padding: 0 16px;
  border: 1px solid #3ddc97;
  border-radius: 7px;
  background: #3ddc97;
  color: #07110d;
  font: inherit;
  font-size: 14px;
  font-weight: 700;
  cursor: pointer;
  transition: background 0.24s ease, box-shadow 0.24s ease, transform 0.24s ease;
}

.entry-enter:hover,
.entry-enter:focus-visible {
  outline: none;
  background: #62e8ad;
  box-shadow: 0 8px 24px rgba(61, 220, 151, 0.22);
  transform: translateY(-1px);
}

.region-index {
  grid-area: index;
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 8px;
  min-width: 0;
}

.region-index-item {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
  min-height: 54px;
  padding: 8px 10px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 7px;
  background: rgba(20, 30, 32, 0.62);
  color: #a9bab8;
  font: inherit;
  text-align: left;
  cursor: pointer;
  opacity: 0;
  animation: region-enter 0.42s ease-out forwards;
  animation-delay: var(--entry-delay, 0ms);
  transition: border-color 0.24s ease, background 0.24s ease, transform 0.24s ease;
}

.region-index-item:hover,
.region-index-item:focus-visible {
  outline: none;
  border-color: rgba(255, 255, 255, 0.2);
  transform: translateY(-2px);
}

.region-index-item.active { border-color: rgba(61, 220, 151, 0.58); background: rgba(61, 220, 151, 0.1); }
.index-number { color: #7e9290; font-size: 12px; }
.index-copy { display: grid; min-width: 0; gap: 3px; }
.index-copy strong { color: #f2f7f5; font-size: 13px; font-weight: 600; }
.index-copy small { color: #7e9290; font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }

.entry-info-empty { display: grid; min-height: 320px; place-content: center; text-align: center; }
.entry-info-empty .entry-info-dot { margin: 0 auto 12px; }
.entry-info-empty h2 { color: #f2f7f5; font-size: 26px; }
.entry-info-empty p { max-width: 260px; margin: 0; color: #a9bab8; font-size: 14px; line-height: 1.7; }

@keyframes region-enter {
  from { opacity: 0; }
  to { opacity: 1; }
}

@keyframes card-fade {
  from { opacity: 0; transform: translateY(6px); }
  to { opacity: 1; transform: translateY(0); }
}

.map-region.selected .region-label { fill: #07110d; }

@media (max-width: 900px) {
  .region-entry { height: auto; overflow: auto; }
  .entry-head { padding: 10px 20px; }
  .entry-content {
    grid-template-columns: minmax(0, 1fr);
    grid-template-areas: 'map' 'info' 'index';
    grid-template-rows: max-content max-content max-content;
    align-items: start;
    flex: none;
    width: min(720px, calc(100vw - 32px));
    min-height: auto;
    padding: 20px 0 28px;
  }
  .map-heading { align-items: flex-start; flex-direction: column; gap: 10px; }
  .map-frame { height: min(62vh, 520px); min-height: 380px; }
  .entry-info { width: 100%; max-height: none; }
  .region-index { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}

@media (max-width: 560px) {
  .entry-head { min-height: 60px; padding: 8px 14px; }
  .entry-brand-mark { width: 30px; height: 30px; }
  .entry-brand strong { font-size: 13px; }
  .entry-brand span { display: none; }
  .entry-content { width: calc(100vw - 24px); gap: 16px; padding: 14px 0 22px; }
  .map-heading h1 { font-size: 30px; }
  .map-heading p { font-size: 13px; }
  .map-status { width: 100%; justify-content: center; }
  .map-frame { height: 380px; min-height: 380px; }
  .entry-info { padding: 18px; }
  .entry-title-row h2 { font-size: 26px; }
  .entry-facts { grid-template-columns: minmax(0, 1fr); }
  .entry-facts > div { min-height: 74px; }
  .region-index { grid-template-columns: minmax(0, 1fr); }
  .region-index-item { min-height: 48px; }
}
</style>
