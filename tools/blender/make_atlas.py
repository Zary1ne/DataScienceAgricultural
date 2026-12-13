"""生成水稻植株 PBR 图集（底色 / 法线 / 粗糙度）。

图集按 U 方向分五个区域，供 rice_lib 把叶片、茎、稻穗、谷粒和病斑
重映射到同一张材质，导出后前端只需一份贴图：

    [0.00-0.60] 叶片      [0.60-0.74] 茎秆
    [0.74-0.84] 稻穗枝梗  [0.84-0.93] 谷粒      [0.93-1.00] 病斑(带 alpha)

用法：python tools/blender/make_atlas.py
"""

from __future__ import annotations

import os

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT_DIR = os.path.join(ROOT, "assets", "blender", "rice_textures")

W, H = 1024, 512
REGIONS = {
    "leaf": (0.00, 0.60),
    "stem": (0.60, 0.74),
    "panicle": (0.74, 0.84),
    "grain": (0.84, 0.93),
    "lesion": (0.93, 1.00),
}


def _span(name):
    u0, u1 = REGIONS[name]
    return int(round(u0 * W)), int(round(u1 * W))


def value_noise(width, height, scale, octaves=4, seed=0):
    """多倍频值噪声，返回 0-1 的浮点场。"""
    rng = np.random.default_rng(seed)
    total = np.zeros((height, width), dtype=np.float32)
    amplitude = 1.0
    norm = 0.0
    for level in range(octaves):
        cells_x = max(2, int(scale * (2 ** level)))
        cells_y = max(2, int(scale * (2 ** level) * height / width))
        grid = rng.random((cells_y, cells_x)).astype(np.float32)
        layer = Image.fromarray((grid * 255).astype(np.uint8)).resize(
            (width, height), Image.BICUBIC
        )
        total += np.asarray(layer, dtype=np.float32) / 255.0 * amplitude
        norm += amplitude
        amplitude *= 0.5
    return np.clip(total / norm, 0.0, 1.0)


def smoothstep(edge0, edge1, x):
    t = np.clip((x - edge0) / max(1e-6, (edge1 - edge0)), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def _leaf_region():
    """叶片：主脉 + 平行细脉 + 叶缘/叶尖色差 + 斑驳。"""
    x0, x1 = _span("leaf")
    w = x1 - x0
    u = np.linspace(0.0, 1.0, w, dtype=np.float32)[None, :]
    v = np.linspace(0.0, 1.0, H, dtype=np.float32)[:, None]
    uu = np.broadcast_to(u, (H, w))
    vv = np.broadcast_to(v, (H, w))

    base = np.zeros((H, w, 3), dtype=np.float32)
    base[..., 0] = 0.243
    base[..., 1] = 0.435
    base[..., 2] = 0.118

    # 叶尖逐渐转黄、叶基略深
    tip = smoothstep(0.62, 1.0, uu)
    base[..., 0] += tip * 0.16
    base[..., 1] += tip * 0.10
    base[..., 2] -= tip * 0.03
    base *= (0.94 + 0.10 * smoothstep(0.0, 0.35, uu))[..., None]

    # 叶缘失绿、轻微褐化
    edge = 1.0 - smoothstep(0.0, 0.075, np.minimum(vv, 1.0 - vv))
    base[..., 0] += edge * 0.10
    base[..., 1] -= edge * 0.06
    base[..., 2] -= edge * 0.02

    # 主脉（中间一条浅色带，带一点阴影）
    mid = np.exp(-((vv - 0.5) ** 2) / (2 * 0.017 ** 2))
    mid_shadow = np.exp(-((vv - 0.5) ** 2) / (2 * 0.032 ** 2)) - mid
    base += mid[..., None] * np.array([0.16, 0.15, 0.09], dtype=np.float32)
    base -= np.clip(mid_shadow, 0, 1)[..., None] * np.array([0.03, 0.03, 0.02], np.float32)

    # 平行细脉：沿叶片长度方向，轻微起伏
    phase = np.sin(uu * 26.0 + vv * 4.0) * 0.004
    vein = np.sin((vv + phase) * np.pi * 2 * 46.0)
    vein = (vein > 0.90).astype(np.float32) * 0.10
    base += vein[..., None] * np.array([0.08, 0.09, 0.05], np.float32)

    # 横向小脉，弱一些
    cross = (np.sin(uu * np.pi * 2 * 80.0 + vv * 6.0) > 0.96).astype(np.float32) * 0.05
    base += cross[..., None] * np.array([0.05, 0.05, 0.03], np.float32)

    # 大尺度斑驳 + 细颗粒
    mottle = value_noise(w, H, 5, 4, seed=11) - 0.5
    grain = value_noise(w, H, 26, 3, seed=12) - 0.5
    base *= (1.0 + mottle * 0.16 + grain * 0.10)[..., None]

    # 零散小褐斑
    rng = np.random.default_rng(21)
    for _ in range(26):
        cx, cy = rng.integers(8, w - 8), rng.integers(24, H - 24)
        r = rng.integers(2, 6)
        yy, xx = np.ogrid[-r:r + 1, -r:r + 1]
        mask = (xx ** 2 + yy ** 2) <= r * r
        patch = base[cy - r:cy + r + 1, cx - r:cx + r + 1]
        patch[mask] = patch[mask] * 0.55 + np.array([0.30, 0.18, 0.07], np.float32) * 0.45

    # 高度场（用于法线）：主脉高、细脉微高、叶缘略低
    height = (
        mid * 0.55
        + vein * 0.9
        + cross * 0.4
        + (mottle * 0.35 + grain * 0.25)
        - edge * 0.15
    )
    return np.clip(base, 0, 1), height


def _stem_region():
    x0, x1 = _span("stem")
    w = x1 - x0
    u = np.linspace(0.0, 1.0, w, dtype=np.float32)[None, :]
    v = np.linspace(0.0, 1.0, H, dtype=np.float32)[:, None]
    uu = np.broadcast_to(u, (H, w))
    vv = np.broadcast_to(v, (H, w))

    base = np.zeros((H, w, 3), dtype=np.float32)
    base[..., 0] = 0.318
    base[..., 1] = 0.435
    base[..., 2] = 0.153

    # 纵向纤维（沿茎长方向即 x 方向）
    fibers = np.sin(vv * np.pi * 2 * 34.0 + np.sin(uu * 4.0) * 0.8)
    fibers = (fibers > 0.2).astype(np.float32) * 0.10
    base += fibers[..., None] * np.array([0.06, 0.09, 0.03], np.float32)

    # 叶鞘节间：周期性浅色横带
    band = smoothstep(0.86, 1.0, np.sin(uu * np.pi * 2 * 3.0) * 0.5 + 0.5)
    base += band[..., None] * np.array([0.10, 0.11, 0.05], np.float32)

    # 白粉感（偏冷的高光区）
    bloom = value_noise(w, H, 8, 3, seed=31)
    base = base * (0.92 + bloom * 0.18)[..., None]

    height = fibers * 0.7 + band * 0.35 + (bloom - 0.5) * 0.4
    return np.clip(base, 0, 1), height


def _panicle_region():
    x0, x1 = _span("panicle")
    w = x1 - x0
    v = np.linspace(0.0, 1.0, H, dtype=np.float32)[:, None]
    vv = np.broadcast_to(v, (H, w))
    base = np.zeros((H, w, 3), dtype=np.float32)
    base[..., 0] = 0.455
    base[..., 1] = 0.490
    base[..., 2] = 0.165
    streak = (np.sin(vv * np.pi * 2 * 40.0) > 0.5).astype(np.float32) * 0.06
    base += streak[..., None] * np.array([0.06, 0.07, 0.03], np.float32)
    mottle = value_noise(w, H, 6, 3, seed=41) - 0.5
    base *= (1.0 + mottle * 0.14)[..., None]
    return np.clip(base, 0, 1), streak + mottle * 0.3


def _grain_region():
    x0, x1 = _span("grain")
    w = x1 - x0
    u = np.linspace(0.0, 1.0, w, dtype=np.float32)[None, :]
    v = np.linspace(0.0, 1.0, H, dtype=np.float32)[:, None]
    uu = np.broadcast_to(u, (H, w))
    vv = np.broadcast_to(v, (H, w))
    base = np.zeros((H, w, 3), dtype=np.float32)
    base[..., 0] = 0.760
    base[..., 1] = 0.640
    base[..., 2] = 0.250
    # 谷粒两端偏绿、中间偏金
    base *= (0.92 + 0.12 * np.sin(vv * np.pi))[..., None]
    striate = (np.sin(vv * np.pi * 2 * 60.0 + uu * 2.0) > 0.72).astype(np.float32) * 0.05
    base += striate[..., None] * np.array([0.08, 0.06, 0.02], np.float32)
    base = base * (0.95 + value_noise(w, H, 10, 3, seed=51)[..., None] * 0.10)
    return np.clip(base, 0, 1), striate


def _lesion_region():
    """病斑：褐色边缘 + 灰白中心 + 黄晕，背景全透明。"""
    x0, x1 = _span("lesion")
    w = x1 - x0
    base = np.zeros((H, w, 3), dtype=np.float32)
    alpha = np.zeros((H, w), dtype=np.float32)
    height = np.zeros((H, w), dtype=np.float32)

    cy, cx = H // 2, w // 2
    yy, xx = np.mgrid[0:H, 0:w]
    dx = (xx - cx) / (w * 0.34)
    dy = (yy - cy) / (H * 0.20)
    dist = np.sqrt(dx ** 2 + dy ** 2)

    halo = smoothstep(1.25, 0.75, dist)
    rim = smoothstep(1.05, 0.72, dist) - smoothstep(0.72, 0.42, dist)
    core = smoothstep(0.62, 0.16, dist)

    base += halo[..., None] * np.array([0.72, 0.64, 0.28], np.float32)
    base += rim[..., None] * np.array([0.30, 0.17, 0.07], np.float32)
    base += core[..., None] * np.array([0.80, 0.78, 0.70], np.float32)
    base = np.clip(base, 0, 1)

    noise = value_noise(w, H, 9, 4, seed=61) - 0.5
    base *= (1.0 + noise * 0.25)[..., None]

    alpha = np.clip(halo * 0.92 + core * 0.08, 0, 1)
    alpha *= 0.75 + noise * 0.25
    height = rim * 0.8 - core * 0.7 + noise * 0.2
    return base, height, np.clip(alpha, 0, 1)


def neutral_detail(color, low=0.58, span=0.40, floor=0.30):
    """把彩色区域压成中性明度细节图。

    植株的颜色来自顶点色（生育期 / 胁迫 / 病害染色），贴图只负责叶脉、
    斑驳、纤维这些明度细节；两者在材质里相乘，避免绿色被乘两次而发黑。
    """
    lum = color[..., 0] * 0.2126 + color[..., 1] * 0.7152 + color[..., 2] * 0.0722
    lo = float(np.percentile(lum, 4))
    hi = float(np.percentile(lum, 96))
    norm = np.clip((lum - lo) / max(1e-5, hi - lo), 0.0, 1.0)
    detail = np.clip(low + span * norm, floor, 1.0)
    return np.repeat(detail[..., None], 3, axis=-1)


def build_atlas():
    color = np.zeros((H, W, 3), dtype=np.float32)
    height = np.zeros((H, W), dtype=np.float32)
    alpha = np.ones((H, W), dtype=np.float32)

    leaf_color, leaf_h = _leaf_region()
    stem_color, stem_h = _stem_region()
    pan_color, pan_h = _panicle_region()
    grain_color, grain_h = _grain_region()
    lesion_color, lesion_h, lesion_a = _lesion_region()

    leaf_color = neutral_detail(leaf_color, low=0.44, span=0.54)
    stem_color = neutral_detail(stem_color, low=0.52, span=0.46)
    pan_color = neutral_detail(pan_color, low=0.72, span=0.26)
    grain_color = neutral_detail(grain_color, low=0.74, span=0.24)
    lesion_color = neutral_detail(lesion_color, low=0.62, span=0.36)

    for name, col, hgt in (
        ("leaf", leaf_color, leaf_h),
        ("stem", stem_color, stem_h),
        ("panicle", pan_color, pan_h),
        ("grain", grain_color, grain_h),
    ):
        x0, x1 = _span(name)
        color[:, x0:x1] = col
        height[:, x0:x1] = hgt

    x0, x1 = _span("lesion")
    color[:, x0:x1] = lesion_color
    height[:, x0:x1] = lesion_h
    alpha[:, x0:x1] = lesion_a

    # 法线：高度场求梯度
    gy, gx = np.gradient(height.astype(np.float32))
    strength = 3.2
    nx = -gx * strength * W / 1024.0
    ny = -gy * strength * H / 512.0
    nz = np.ones_like(nx)
    length = np.sqrt(nx ** 2 + ny ** 2 + nz ** 2)
    normal = np.stack([nx / length, ny / length, nz / length], axis=-1)
    normal = (normal * 0.5 + 0.5) * 255.0

    # 粗糙度：叶脉略光滑，病斑最粗糙，谷粒较光滑
    rough = np.full((H, W), 0.62, dtype=np.float32)
    lx0, lx1 = _span("leaf")
    rough[:, lx0:lx1] = 0.55 + height[:, lx0:lx1] * 0.10
    sx0, sx1 = _span("stem")
    rough[:, sx0:sx1] = 0.66
    px0, px1 = _span("panicle")
    rough[:, px0:px1] = 0.60
    gx0, gx1 = _span("grain")
    rough[:, gx0:gx1] = 0.38
    rough[:, x0:x1] = np.clip(0.80 + height[:, x0:x1] * 0.10, 0, 1)

    os.makedirs(OUT_DIR, exist_ok=True)
    rgba = np.concatenate(
        [np.clip(color, 0, 1) * 255.0, np.clip(alpha, 0, 1)[..., None] * 255.0], axis=-1
    ).astype(np.uint8)
    Image.fromarray(rgba, mode="RGBA").save(os.path.join(OUT_DIR, "atlas.png"))
    Image.fromarray(normal.astype(np.uint8), mode="RGB").save(
        os.path.join(OUT_DIR, "atlas_normal.png")
    )
    Image.fromarray((np.clip(rough, 0, 1) * 255.0).astype(np.uint8), mode="L").save(
        os.path.join(OUT_DIR, "atlas_roughness.png")
    )

    # 野外 LOD 用小图，减少 GLB 体积
    small = Image.fromarray(rgba, mode="RGBA").resize((512, 256), Image.LANCZOS)
    small.save(os.path.join(OUT_DIR, "atlas_small.png"))
    Image.fromarray(normal.astype(np.uint8), mode="RGB").resize(
        (512, 256), Image.LANCZOS
    ).save(os.path.join(OUT_DIR, "atlas_normal_small.png"))
    Image.fromarray((np.clip(rough, 0, 1) * 255.0).astype(np.uint8), mode="L").resize(
        (512, 256), Image.LANCZOS
    ).save(os.path.join(OUT_DIR, "atlas_roughness_small.png"))
    print("ATLAS_DONE", OUT_DIR)


if __name__ == "__main__":
    build_atlas()
