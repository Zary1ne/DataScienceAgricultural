# Blender 水稻模型资产与孪生平台接入说明

> 生成环境：Blender 5.3.0（Steam 安装：`d:\happy\steam\steamapps\common\Blender\blender.exe`），
> 全部模型由 `tools/blender/` 下的参数化脚本无头生成，可重复构建。
> 孪生平台接入：`agri-twin-demo/frontend`（Vue 3 + Three.js r160）。

## 1. 资产总览

| 类别 | 数量 | Glb / Blend 目录 | 说明 |
| --- | --- | --- | --- |
| 生育期整株 | 7 | `assets/blender/rice_stages/` | 发芽、幼苗、分蘖、拔节、抽穗、灌浆、成熟；每个含野外版与近景高精度版 |
| 生育期近景中模 | 7 | `assets/blender/rice_stages_near/` | 选中地块 8.5m 机位使用，约 2k–23k 面/株 |
| 稻穗 billboard 贴图 | 9 | `assets/blender/rice_panicles/` | 抽穗/灌浆/成熟 + 6 个胁迫的 RGBA 稻穗 sprite；野外卡片使用 |
| 环境胁迫整株 | 6 | `assets/blender/rice_stress/` | 干旱缺水、涝害积水、低温冷害、高温热害、寡照徒长、倒伏 |
| 病害整株 | 7 | `assets/blender/rice_diseases/` | 白叶枯病、稻瘟病、穗颈瘟、纹枯病、细菌性条斑病、胡麻叶斑病、虫害 |
| 前端运行时 GLB | 42 | `frontend/public/models/rice/` | 生育期 `stages/`、近景高精 `stages_detail/`、近景中模 `stages_near/`、胁迫 `stress/`、胁迫近景 `stress_near/`、稻穗卡片 `panicles/` |

每个模型都带顶点色（glTF `COLOR_0`）和单一材质，能在 Blender Solid / Material Preview 与 Three.js 中直接显示颜色。

### 1.1 生育期模型（孪生平台使用）

| 文件 | 株高（m） | 三角面（野外版） | 说明 |
| --- | --- | --- | --- |
| `rice_germination.blend/.glb` | 0.06 | 181 | 种谷 + 芽鞘 |
| `rice_seedling.blend/.glb` | 0.16 | 185 | 5 叶幼苗 |
| `rice_tillering.blend/.glb` | 0.38 | 495 | 3 分蘖、叶片展开 |
| `rice_jointing.blend/.glb` | 0.58 | 495 | 茎秆拔节 |
| `rice_heading.blend/.glb` | 0.73 | 495 | 抽穗；稻穗拆到 `_panicles.glb` 贴图卡片 |
| `rice_filling.blend/.glb` | 0.84 | 495 | 灌浆；稻穗拆到 `_panicles.glb` 贴图卡片 |
| `rice_maturity.blend/.glb` | 0.89 | 495 | 成熟；稻穗拆到 `_panicles.glb` 贴图卡片 |

近景版 `*_detail` 为 2k–35k 面，`*_near` 为 2k–23k 面，稻穗都是 3D 几何；野外版把稻穗拆成独立的 `rice_<stage>_panicles.glb`：每个稻穗两片交叉 quad + RGBA 贴图（alphaTest），在 7px 远景里保持实心穗形。`rice_<stage>.blend` 里同时有植株对象和 `Rice_<stage>_PanicleCards` 卡片对象；要看 3D 稻穗请打开 `rice_<stage>_detail.blend` 或 `rice_<stage>_near.blend`。

### 1.2 环境胁迫模型

| 文件 | 病害/胁迫表现 | 主要上色 |
| --- | --- | --- |
| `rice_stress_drought` | 株型矮化、叶片卷曲下垂、叶尖枯褐 | 灰绿 `#6F7F3E` → 枯黄 `#A8943C` |
| `rice_stress_waterlogging` | 下部叶黄化、茎叶徒长、轻微倾斜 | 黄绿 `#A8A848`，穗偏灰 |
| `rice_stress_cold` | 植株矮小、分蘖少、叶尖/叶鞘紫红 | 紫红 `#7C3F56` |
| `rice_stress_heat` | 叶尖叶缘灼白、穗小、籽粒发白 | 灼白 `#D9CBA0` |
| `rice_stress_shade` | 细高、叶薄而窄、淡黄绿 | 淡黄绿 `#A8B84E` → `#C8D27A` |
| `rice_stress_lodging` | 熟期倒伏、茎秆弯折、穗贴地 | 金黄 `#CDB45C` + 下部褐化 |

### 1.3 病害模型（不接入项目，直接用 Blender 打开）

目录：`D:\AgriculturalTest\assets\blender\rice_diseases\`

| Blender 文件 | 病害 | 典型症状（已建模） | 标志色 |
| --- | --- | --- | --- |
| `rice_disease_bacterial_blight.blend` | 白叶枯病 | 叶缘/叶尖黄白色波浪条斑，向叶基扩展，叶尖枯褐 | 中心 `#E8DDA0`、边缘 `#C9A24A` |
| `rice_disease_blast.blend` | 稻瘟病 | 叶片梭形病斑：灰白中心 + 褐色边缘 + 黄晕；穗颈褐色坏死环 | 中心 `#D8D2C0`、边缘 `#6B4A2A`、晕 `#D9C86A` |
| `rice_disease_neck_blast.blend` | 穗颈瘟 | 穗颈褐色坏死，稻穗失水成白穗，谷粒灰白干瘪 | 坏死 `#4A3220`、白穗 `#DED8C8` |
| `rice_disease_sheath_blight.blend` | 纹枯病 | 基部叶鞘云纹状病斑（灰白心 + 褐边），下部叶黄化，植株轻倒伏 | 中心 `#C6C0AE`、边缘 `#6B4A2A` |
| `rice_disease_bacterial_streak.blend` | 细菌性条斑病 | 沿叶脉多条细窄半透明黄斑，叶尖黄化 | 条斑 `#E0D48A` |
| `rice_disease_brown_spot.blend` | 胡麻叶斑病 | 叶片散生褐色椭圆小斑，外围黄晕 | 斑 `#7A4A28`、晕 `#D9C86A` |
| `rice_disease_insect.blend` | 虫害 | 叶缘缺刻状枯斑、叶面蛀孔、白穗、空瘪粒 | 枯斑 `#6B4A2A`、蛀孔 `#2B2116`、白穗 `#DED8C8` |

每个 `.blend` 内已放置整株网格（对象名 `Rice_<病害中文名>`）、相机、太阳光、补光与地面；视口默认 `Solid + 顶点色`，打开即可看到病斑配色，切到 Material Preview 可看材质光照。对象自定义属性内含 `disease_cn` / `symptoms` / `colors`。
预览图：`assets/blender/rice_diseases/previews/<key>_iso.png`、`_closeup.png`，纹枯病额外有 `_base.png`；总览拼图 `diseases_sheet.png`、`diseases_closeup_sheet.png`。

### 1.4 写实向 HQ 病害模型（P1–P3）

目录：`D:\AgriculturalTest\assets\blender\rice_diseases_hq\`

在低模病害资产基础上重做了几何、材质、病斑与渲染，7 个 `.blend` 每株 **13.4 万–15.3 万三角面**：

| 文件 | 病害 | 三角面 |
| --- | --- | --- |
| `rice_disease_bacterial_blight_hq.blend` | 白叶枯病 | 135,746 |
| `rice_disease_blast_hq.blend` | 稻瘟病 | 140,176 |
| `rice_disease_neck_blast_hq.blend` | 穗颈瘟 | 134,074 |
| `rice_disease_sheath_blight_hq.blend` | 纹枯病 | 135,742 |
| `rice_disease_bacterial_streak_hq.blend` | 细菌性条斑病 | 138,178 |
| `rice_disease_brown_spot_hq.blend` | 胡麻叶斑病 | 152,620 |
| `rice_disease_insect_hq.blend` | 虫害 | 142,354 |

P1（几何）：
- 叶片改为 **u×v 共享顶点连续网格**（u=44+，v=15），不再是逐段独立四边形；
- 横截面为弧形 + 中脊 + 叶缘下卷，双层薄壳（0.12 mm）并带 UV；
- 分蘖/叶片/稻穗仍由参数化布局生成，但每片叶是连续曲面。

P2（材质）：
- 6 个材质槽：Leaf / Stem / Panicle / Grain / Seed / Lesion；
- 叶片 albedo 来自 `D:\AgriculturalTesting\_ml\raw\rice10\...\healthy` 实拍图：自动找纯叶片矩形、去光照平坦化，UV 映射到 3D 叶面；保留真实叶色与微纹理；
- 病斑材质支持 **真实照片贴花**（RGBA + alpha 裁切）；目前 `blast` 已使用 `rice_textures\decals\blast.png`，其余病种仍用顶点色/薄片病斑；
- 茎/穗轴/谷粒/病斑分别设置粗糙度、凹凸和高光。

P3（病斑）：
- 病斑不再靠凸起的几何贴片：顶点色画晕圈/棕边/灰心，几何薄片只保留很薄的中心并贴合叶面；
- 稻瘟病使用真实病斑照片贴花（alpha 裁切），贴花 UV 沿叶面方向放置；
- 每个病斑记录中心，生成后对叶片网格做局部凹陷；
- 虫害保留白穗、叶面褐色蛀斑；穗颈瘟保留穗颈坏死与白穗；
- 蓝本仍是参数化病害逻辑，不是扫描贴图。

渲染/查看：
- `PreviewCam`（整株 3/4）+ `SymptomCam`（病斑特写）；视口默认 `Solid + 顶点色`，按空格播放 360° 转台（1–96 帧）；
- Cycles 128 采样、AgX、1600×1600 主图；EEVEE 96 帧转台；
- 预览：`previews/<key>_front|iso|closeup.png`、`<key>_turntable.gif`、`<key>_turntable/frame_*.png`，总览 `previews/diseases_hq_sheet.png`。

重建：

```powershell
& "d:\happy\steam\steamapps\common\Blender\blender.exe" -b -P D:\AgriculturalTest\tools\blender\build_diseases_hq.py
```

限制：实拍图目前只用于叶片 albedo 和稻瘟病病斑贴花；其余病种仍靠程序化顶点色/薄片病斑，虫害孔洞仍是深色病斑而非真正穿孔；要全病种照片级，需要逐病种手工抠病斑贴花 + 真实法线/粗糙度贴图。

实拍素材来源：`D:\AgriculturalTesting\_ml\data_v5`（15,802 张分类图）、`_ml\raw\_leafspot_crops`（3,268 张叶片特写）、`_ml\raw\rice10`（1600×1200 高清图）。纹理生成脚本：`tools\make_leaf_textures.py`、`tools\find_leaf_texture.py`、`tools\make_lesion_decals.py`。

## 2. 孪生平台接入方式

### 2.1 文件职责

| 文件 | 职责 |
| --- | --- |
| `src/scene/riceModelCatalog.js` | 模型清单、`selectRiceModel()` 生育期/胁迫选择、GLB URL；纯逻辑可单测 |
| `src/scene/riceModelLoader.js` | `preloadRiceModels()` 启动时预加载 13 个野外 GLB + 13 个近景 GLB + 9 个稻穗卡片 GLB；`loadRiceDetailModel()` 按需加载近景高精 GLB；失败时保持程序化回退 |
| `src/scene/blenderRiceBatches.js` | 用 GLB 几何驱动全局 `InstancedMesh`：植株和稻穗卡片两组实例、按模型紧凑分配槽位、LOD、风摆、健康/枯黄染色 |
| `src/scene/riceMaterial.js` | `createBlenderRiceMaterial()` 植株材质；`createBlenderRiceCardMaterial()` 稻穗贴图材质（alphaTest + 风摆 + 实例可见性） |
| `src/scene/paddyFieldBuilder.js` | 模型就绪则直接用 Blender 批次；未就绪先用程序化稻株，加载完成后无缝替换 |
| `src/components/PlotCloseup.vue` | 近景面板改用 `stages_detail` 高精度 GLB（96 株实例） |
| `src/main.js` | 应用启动即预加载模型 |

### 2.2 生育期/胁迫选择规则

```
progress 0–100 → stageForProgress() → 7 个生育期模型
若 plotState.stressed 且 growthRatePct < 50，且 stressReason 命中：
  缺水/空气干燥 → drought
  积水/湿度过高 → waterlogging（成熟期 ≥65% 时用 lodging）
  低温 → cold，高温 → heat，寡照 → shade
轻度胁迫（growthRatePct ≥ 50）保留生育期模型，只做枯黄染色
幼苗期（progress < 26）不切换成年株胁迫模型
选中地块且相机距离 < 30m → 该地块切到对应 *_near 中模
```

野外模型按真实株高导出，`blenderRiceBatches.js` 里统一乘 `FIELD_MODEL_SCALE = 1.8` 适配大田镜头；近景面板乘 2.0。

### 2.3 画质与取景（2026-12-05 第 1 步调整）

- 主渲染器：`antialias: true`，DPR = `min(devicePixelRatio, 1.75)`；低帧率自适应：连续 3 秒 <45fps 降到 1.25，连续 6 秒降到 1.0。`?hq=1` 可锁定高画质（DPR 上限 2），用于截图/演示。
- 雾：默认 `near=80 / far=380`，雨天 `55/300`，阴天 `70/340`；色调映射曝光从 1.15 调到 1.0。
- 选中地块聚焦半径：19m → **8.5m**；近景面板相机：约 17.6m → **8m**，`minDistance` 2.4。
- 近景中模：新增 `frontend/public/models/rice/stages_near/` 与 `stress_near/`；选中地块且相机 <30m 时，该地块 140 株切 `*_near`（约 2k–23k 面/株），其余地块仍用野外低模，避免全场加面。
- 野外 LOD 稻穗：植株 GLB 不含 3D 稻穗，稻穗拆成独立 `panicles/<key>.glb`（每个稻穗两片交叉 quad + RGBA sprite，alphaTest 0.1，关闭 mipmap 防止远距离 alpha 被平均掉）；透明像素保留谷粒 RGB，避免 mipmap 把卡片平均成黑色。heading/filling/maturity 植株降到 **495 面/株**，稻穗卡片只有 8 个三角面 + 一张 256×512 贴图。
- 胁迫株型阈值：只有生长速率 <50% 的**重度**胁迫才切换成胁迫株型；轻度胁迫保留生育期模型，仅做枯黄染色，避免默认天气下永远看不到抽穗/成熟模型。
- 验证截图：`D:\AgriculturalTest\.screenshots\quality_after_day64_dsf1.png`、`quality_after_day64_dsf2.png`、`quality_closeup_maturity_dsf2.png`、`lod_lab_near.png`、`lod_lab_field.png`。
- 仍存在：默认 42m 总览下 1px≈5cm，稻穗约 7px；几何卡片能让穗变成实心色块，但没有真实谷粒纹理。若要接近照片级，需要第 4 步：稻穗贴图 billboard（带 alpha 的烘焙卡片）。

### 2.4 回退与性能

- GLB 加载失败/未就绪：自动保留原程序化稻株（`proceduralRiceFactory.js` 未改动），不影响测试与旧场景。
- 每个模型一个 `InstancedMesh`，按当前模型紧凑分配实例，`count` 只覆盖使用该模型的地块；总实例数仍为 7000 槽位。
- 风摆由 `aSwayWeight`（按株高烘焙）+ 每实例相位/振幅驱动，与天气风级联动。

## 3. 重建方式

```powershell
$blender = "d:\happy\steam\steamapps\common\Blender\blender.exe"

# 生育期（7 个，含 previews；job_stages.json 控制子集/引擎）
& $blender -b -P D:\AgriculturalTest\tools\blender\build_stages.py

# 生育期近景中模（7 个 *_near）
& $blender -b -P D:\AgriculturalTest\tools\blender\build_near.py

# 稻穗 billboard sprite（9 张 RGBA PNG，Pillow，不需要 Blender）
& python D:\AgriculturalTest\tools\blender\make_panicle_sprites.py

# 环境胁迫（6 个）
& $blender -b -P D:\AgriculturalTest\tools\blender\build_stress.py

# 病害（7 个 .blend + 预览）
& $blender -b -P D:\AgriculturalTest\tools\blender\build_diseases.py
```

也可以走 DSH 的 `blender_run(kind="headless", script_file=...)` 作业通道。构建脚本输出报告到 `assets/blender/reports/{stages,stress,diseases}.json`。

重新构建后同步前端资源：

```powershell
Copy-Item assets\blender\rice_stages\rice_*.glb `
  AgriculturalTesting\agri-twin-demo\frontend\public\models\rice\stages\ -Force
# 近景高精：rice_<stage>_detail.glb → stages_detail\<stage>.glb
# 近景中模：rice_<stage>_near.glb → stages_near\<stage>.glb
# 稻穗卡片：rice_<stage>_panicles.glb → panicles\<stage>.glb
# 胁迫：rice_stress_<key>.glb → stress\<key>.glb
# 胁迫近景：rice_stress_<key>_detail.glb → stress_near\<key>.glb
# 胁迫稻穗卡片：rice_stress_<key>_panicles.glb → panicles\<key>.glb
```

## 4. 验证

- `node --test tests/*.test.js`：**119 条全部通过**（含 `riceModelCatalog.test.js`、`blenderRiceBatches.test.js`）。
- `vite build`：构建通过。
- 浏览器实测（Chrome headless + CDP，截图在 `D:\AgriculturalTest\.screenshots\`）：
  - `quality_after_day64_dsf1.png` / `quality_after_day64_dsf2.png`：画质调整前后、模拟 2x DPR
  - `quality_closeup_maturity_dsf2.png`：近景面板 8m 相机
  - `lod_lab_near.png` / `lod_lab_field.png`：同一地块 9m 中模 vs 42m 野外 LOD
  - `billboard_field_42m_v5.png` / `billboard_field_42m_v5_crop.png`：稻穗贴图卡片 42m 全图与局部
  - `near_after_sunny.png`：主场景选中地块 + `*_near`
- 病害/胁迫模型另有 Blender 预览图，见各目录 `previews/`。

## 5. 已知限制

- 模型按生育期离散切换，阶段内不再做叶片展开/籽粒灌浆的连续形变；株高变化与 LOD 仍在实例矩阵里连续处理。
- 田间 7000 株实例：成熟期植株 495 面/株 + 稻穗卡片 8 面/株；选中地块的 `*_near` 最多约 23k 面/株 × 140 株，仍建议中端显卡实测帧率。
- 稻穗 billboard 在 42m 下约 7px 高，能看到实心金色穗形，但不会出现照片级谷粒细节；18–30m 建议选中地块切 `*_near` 3D 穗。
- 病害模型的病斑是几何贴片 + 顶点色，不依赖贴图；导入其他引擎时需保留 `COLOR_0`。
- 病害模型不参与孪生场景的植株实例化，但已接入病害识别页：GLB 位于 `frontend/public/models/rice/diseases/<key>.glb`，由 `DiseaseModelViewer.vue` 按识别结果的类别加载，页面内同时提供「病害 3D 模型库」切换预览。

## 6. 展示用 .blend（汇报 / 答辩）

`assets/blender/showcase/` 里的 40 个 `.blend` 是专门给演示用的，打开即可旋转或直接渲染：

| 文件 | 数量 | 说明 |
| --- | --- | --- |
| `rice_stage_<stage>.blend` | 7 | 生育期单株近景，1200×1200，62mm 微距取景 |
| `rice_stress_<key>.blend` | 6 | 环境胁迫单株 |
| `rice_disease_<key>.blend` | 7 | 病害单株，病斑用带 alpha 的贴花贴在叶面上 |
| `<以上同名>_clump.blend` | 20 | 5 株成丛，低机位 58mm，背景无缝渐变，适合当"田间实拍"版 |

每个文件都已打包贴图（`bpy.ops.file.pack_all()`），换电脑不会丢图；文件里保留了相机、太阳光、补光、HDRI 环境光与 EEVEE 接触阴影/景深设置，打开后直接 `F12` 即可出图。对象自定义属性里带 `stage` / `stress` / `disease` 与中文名，便于脚本批量调用。

病/旱/虫害的植株在建模时就做了**叶尖额外下垂 + 叶缘卷曲**（下层老叶更重），所以叶片形态会随病害一起变形，而不只是换颜色。

重新生成：

```powershell
# 全部 40 个文件（约 1 分钟）
& $blender -b -P D:\AgriculturalTest\tools\blender\build_showcase_blend.py

# 只重建病害；只重建某一个；跳过成丛
$env:SHOWCASE_ONLY="disease"
$env:SHOWCASE_KEYS="blast,brown_spot"
$env:SHOWCASE_CLUMP="0"
```

> `assets/` 在 `.gitignore` 中，`.blend` 不进仓库；换机器时用上面的命令重新生成即可。

