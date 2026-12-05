// 孪生平台使用的 Blender 水稻模型目录（7 个生育期 + 6 个环境胁迫）
// 纯逻辑模块：不依赖 three，可在 Node 中直接单测。

import { stageForProgress } from "./riceGrowthModel.js";

export const RICE_MODEL_BASE_PATH = "models/rice";

export const RICE_STAGE_MODEL_KEYS = Object.freeze([
  "germination",
  "seedling",
  "tillering",
  "jointing",
  "heading",
  "filling",
  "maturity",
]);

export const RICE_STAGE_MODELS = Object.freeze({
  germination: Object.freeze({ label: "发芽期", heightM: 0.06 }),
  seedling: Object.freeze({ label: "幼苗期", heightM: 0.24 }),
  tillering: Object.freeze({ label: "分蘖期", heightM: 0.46 }),
  jointing: Object.freeze({ label: "拔节期", heightM: 0.66 }),
  heading: Object.freeze({ label: "抽穗期", heightM: 0.82 }),
  filling: Object.freeze({ label: "灌浆期", heightM: 0.92 }),
  maturity: Object.freeze({ label: "成熟期", heightM: 0.95 }),
});

export const RICE_STRESS_MODEL_KEYS = Object.freeze([
  "drought",
  "waterlogging",
  "cold",
  "heat",
  "shade",
  "lodging",
]);

// 有稻穗、需要贴图 billboard 的野外模型（生育期 + 胁迫）
export const RICE_PANICLE_CARD_KEYS = Object.freeze([
  "heading",
  "filling",
  "maturity",
  "drought",
  "waterlogging",
  "cold",
  "heat",
  "shade",
  "lodging",
]);

export function ricePanicleCardUrl(modelKey) {
  return `${RICE_MODEL_BASE_PATH}/panicles/${modelKey}.glb`;
}

export const RICE_STRESS_MODELS = Object.freeze({
  drought: Object.freeze({ label: "干旱缺水", heightM: 0.62 }),
  waterlogging: Object.freeze({ label: "涝害积水", heightM: 0.70 }),
  cold: Object.freeze({ label: "低温冷害", heightM: 0.50 }),
  heat: Object.freeze({ label: "高温热害", heightM: 0.68 }),
  shade: Object.freeze({ label: "寡照徒长", heightM: 0.98 }),
  lodging: Object.freeze({ label: "倒伏", heightM: 0.45 }),
});

// 环境受阻原因（riceGrowthModel.describeStressDetail.reason）→ 胁迫模型
const STRESS_REASON_MODEL = Object.freeze({
  缺水: "drought",
  空气干燥: "drought",
  积水: "waterlogging",
  湿度过高: "waterlogging",
  低温: "cold",
  高温: "heat",
  寡照: "shade",
});

/** 环境胁迫原因 → 模型 key；无对应模型时返回 null */
export function stressModelForReason(reason) {
  if (!reason) return null;
  return STRESS_REASON_MODEL[reason] || null;
}

/**
 * 单株模型选择：正常按生育期，受胁迫且已过幼苗期时切换为环境胁迫模型。
 * @returns {{ stageKey: string, modelKey: string, kind: "stage"|"stress" }}
 */
export function selectRiceModel({ progress = 0, stressed = false, stressReason = null } = {}) {
  const value = Number.isFinite(Number(progress)) ? Number(progress) : 0;
  const stageKey = stageForProgress(value);
  if (!stressed) {
    return { stageKey, modelKey: stageKey, kind: "stage" };
  }
  const stressKey = stressModelForReason(stressReason);
  // 幼苗期之前不切成年株胁迫模型，避免形体与生育期不符
  if (!stressKey || value < 26) {
    return { stageKey, modelKey: stageKey, kind: "stage" };
  }
  // 成熟期积水严重时按倒伏处理
  if (stressKey === "waterlogging" && value >= 65) {
    return { stageKey, modelKey: "lodging", kind: "stress" };
  }
  return { stageKey, modelKey: stressKey, kind: "stress" };
}

/** 模型 key → public 目录下的 GLB 相对路径 */
export function riceModelUrl(modelKey, { detail = false } = {}) {
  if (typeof modelKey === "string" && modelKey.endsWith("_near")) {
    const base = modelKey.slice(0, -"_near".length);
    if (RICE_STAGE_MODELS[base]) {
      return `${RICE_MODEL_BASE_PATH}/stages_near/${base}.glb`;
    }
    if (RICE_STRESS_MODELS[base]) {
      return `${RICE_MODEL_BASE_PATH}/stress_near/${base}.glb`;
    }
    return null;
  }
  if (RICE_STAGE_MODELS[modelKey]) {
    return `${RICE_MODEL_BASE_PATH}/${detail ? "stages_detail" : "stages"}/${modelKey}.glb`;
  }
  if (RICE_STRESS_MODELS[modelKey]) {
    return `${RICE_MODEL_BASE_PATH}/stress/${modelKey}.glb`;
  }
  return null;
}

/** 选中地块近景用的中模 key，例如 maturity → maturity_near */
export function riceNearModelKey(modelKey) {
  return `${modelKey}_near`;
}

export function isKnownRiceModel(modelKey) {
  if (typeof modelKey === "string" && modelKey.endsWith("_near")) {
    const base = modelKey.slice(0, -"_near".length);
    return Boolean(RICE_STAGE_MODELS[base] || RICE_STRESS_MODELS[base]);
  }
  return Boolean(RICE_STAGE_MODELS[modelKey] || RICE_STRESS_MODELS[modelKey]);
}
