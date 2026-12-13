"""生成 7 种病害的病斑贴花贴图（带 alpha），供 Blender 展示用。

贴图坐标约定：x = 叶片横向（窄），y = 沿叶长方向（长），所以细长病斑沿 y 画。
输出：assets/blender/rice_lesions/<disease>.png（512×512 RGBA）
"""

from __future__ import annotations

import os

import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, "assets", "blender", "rice_lesions")
SIZE = 512

YY, XX = np.mgrid[0:SIZE, 0:SIZE]
X = (XX / (SIZE - 1)) * 2.0 - 1.0
Y = (YY / (SIZE - 1)) * 2.0 - 1.0

C_BROWN_DARK = (74, 45, 22)
C_BROWN = (122, 78, 40)
C_GRAY = (206, 198, 174)
C_PALE = (226, 216, 180)
C_HALO = (214, 198, 108)
C_STREAK = (226, 214, 132)
C_WHITE = (232, 226, 206)


def smoothstep(edge0, edge1, value):
    t = np.clip((value - edge0) / max(1e-6, (edge1 - edge0)), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def rgb(color, alpha):
    canvas = np.zeros((SIZE, SIZE, 4), dtype=np.float32)
    canvas[..., 0] = color[0] / 255.0
    canvas[..., 1] = color[1] / 255.0
    canvas[..., 2] = color[2] / 255.0
    canvas[..., 3] = alpha
    return canvas


def noise(freq=7.0, seed=3):
    rng = np.random.default_rng(seed)
    acc = np.zeros((SIZE, SIZE), dtype=np.float32)
    weight = 0.0
    for k in range(1, 5):
        f = freq * k
        weight += 1.0 / k
        phase = rng.uniform(0, np.pi * 2, 4)
        acc += (np.sin(f * X + phase[0]) * np.cos(f * 0.9 * Y + phase[1])
                + np.sin(f * 1.3 * Y + phase[2]) * np.cos(f * 0.7 * X + phase[3])) / k
    acc /= max(1e-6, weight)
    return acc


def overlay(base, color, alpha):
    src = rgb(color, alpha)
    out_a = src[..., 3] + base[..., 3] * (1.0 - src[..., 3])
    safe = np.maximum(out_a, 1e-6)
    for c in range(3):
        out = (src[..., c] * src[..., 3]
               + base[..., c] * base[..., 3] * (1.0 - src[..., 3])) / safe
        base[..., c] = out
    base[..., 3] = out_a
    return base


def spindle(width=0.42, length=0.86):
    """梭形（稻瘟病）：两头尖、中间宽。"""
    inner = 1.0 - (np.abs(Y) / length) ** 1.7
    half = width * np.clip(inner, 0.0, 1.0) ** 0.55
    return np.clip((half - np.abs(X)) * 10.0, 0.0, 1.0)


def blast():
    canvas = np.zeros((SIZE, SIZE, 4), dtype=np.float32)
    halo = spindle(0.62, 0.95) * 0.55
    canvas = overlay(canvas, C_HALO, halo * smoothstep(-0.2, 0.4, noise(5.0, 11)))
    rim = spindle(0.50, 0.90)
    canvas = overlay(canvas, C_BROWN, rim)
    core = spindle(0.34, 0.74) * smoothstep(-0.5, 0.2, noise(9.0, 5))
    canvas = overlay(canvas, C_GRAY, core)
    speck = spindle(0.20, 0.55) * smoothstep(0.15, 0.6, noise(13.0, 7)) * 0.8
    canvas = overlay(canvas, C_WHITE, speck)
    return canvas


def brown_spot():
    canvas = np.zeros((SIZE, SIZE, 4), dtype=np.float32)
    radius = np.sqrt((X / 0.34) ** 2 + (Y / 0.30) ** 2)
    halo = np.clip((1.35 - radius) * 2.2, 0.0, 1.0) * 0.6
    canvas = overlay(canvas, C_HALO, halo)
    rim = np.clip((1.12 - radius) * 5.0, 0.0, 1.0)
    canvas = overlay(canvas, C_BROWN, rim)
    core = np.clip((0.85 - radius) * 6.0, 0.0, 1.0) * 0.9
    canvas = overlay(canvas, C_BROWN_DARK, core)
    return canvas


def bacterial_streak():
    canvas = np.zeros((SIZE, SIZE, 4), dtype=np.float32)
    for offset, width, seed in ((-0.30, 0.10, 21), (0.0, 0.14, 23), (0.32, 0.09, 29)):
        wiggle = 0.06 * np.sin(Y * 5.5 + seed) + 0.03 * np.sin(Y * 13.0 + seed)
        band = np.abs(X - offset - wiggle)
        alpha = np.clip((width - band) * 12.0, 0.0, 1.0)
        alpha *= np.clip(1.0 - (np.abs(Y) / 0.95) ** 3, 0.0, 1.0)
        alpha *= smoothstep(-0.35, 0.5, noise(11.0, seed)) * 0.95 + 0.25
        canvas = overlay(canvas, C_STREAK, np.clip(alpha, 0.0, 1.0))
    edge = np.clip((np.abs(X) - 0.55) * 4.0, 0.0, 1.0) * 0.35
    canvas = overlay(canvas, C_HALO, edge)
    return canvas


def sheath_blight():
    canvas = np.zeros((SIZE, SIZE, 4), dtype=np.float32)
    blob = noise(4.0, 31)
    radius = np.sqrt((X / 0.85) ** 2 + (Y / 0.88) ** 2)
    shape = np.clip((1.05 + 0.22 * blob - radius) * 3.0, 0.0, 1.0)
    canvas = overlay(canvas, C_BROWN, shape)
    inner = np.clip((0.88 + 0.18 * blob - radius) * 4.0, 0.0, 1.0)
    canvas = overlay(canvas, C_GRAY, inner)
    cloud = smoothstep(0.1, 0.7, noise(7.0, 37)) * inner * 0.7
    canvas = overlay(canvas, C_PALE, cloud)
    return canvas


def bacterial_blight():
    canvas = np.zeros((SIZE, SIZE, 4), dtype=np.float32)
    wave = 0.55 + 0.12 * np.sin(Y * 4.2) + 0.05 * np.sin(Y * 11.0)
    core = np.clip((wave - np.abs(X)) * 6.0, 0.0, 1.0)
    core *= np.clip((Y + 0.95) * 2.0, 0.0, 1.0)
    canvas = overlay(canvas, C_PALE, core)
    rim = np.clip((wave + 0.10 - np.abs(X)) * 6.0, 0.0, 1.0) * (1.0 - core)
    canvas = overlay(canvas, C_HALO, rim * 0.85)
    return canvas


def insect():
    canvas = rgb(C_BROWN, np.zeros((SIZE, SIZE), dtype=np.float32))
    hole = np.sqrt((X / 0.36) ** 2 + (Y / 0.28) ** 2) - 0.12 * np.sin(Y * 8.0)
    rim = np.clip((1.25 - hole) * 5.0, 0.0, 1.0)
    canvas = overlay(canvas, C_BROWN_DARK, rim)
    outside = np.clip((1.02 - hole) * 6.0, 0.0, 1.0)
    # 只保留环状边缘，中间挖空
    canvas[..., 3] *= outside * (1.0 - np.clip((0.92 - hole) * 8.0, 0.0, 1.0))
    chewed = smoothstep(0.3, 0.8, noise(10.0, 47)) * outside * 0.6
    canvas = overlay(canvas, C_HALO, chewed)
    return canvas


def generic():
    canvas = np.zeros((SIZE, SIZE, 4), dtype=np.float32)
    radius = np.sqrt((X / 0.55) ** 2 + (Y / 0.70) ** 2)
    noise_v = noise(6.0, 53)
    shape = np.clip((1.1 + 0.2 * noise_v - radius) * 3.5, 0.0, 1.0)
    canvas = overlay(canvas, C_HALO, shape * 0.5)
    body = np.clip((0.92 + 0.16 * noise_v - radius) * 4.0, 0.0, 1.0)
    canvas = overlay(canvas, C_BROWN, body)
    dead = np.clip((0.55 + 0.18 * noise_v - radius) * 5.0, 0.0, 1.0)
    canvas = overlay(canvas, C_GRAY, dead)
    return canvas


BUILDERS = {
    "blast": blast,
    "brown_spot": brown_spot,
    "bacterial_streak": bacterial_streak,
    "sheath_blight": sheath_blight,
    "bacterial_blight": bacterial_blight,
    "insect": insect,
    "neck_blast": generic,
}


def main():
    os.makedirs(OUT, exist_ok=True)
    for key, builder in BUILDERS.items():
        canvas = builder()
        data = np.clip(canvas, 0.0, 1.0)
        image = Image.fromarray((data * 255.0).astype(np.uint8), mode="RGBA")
        path = os.path.join(OUT, f"{key}.png")
        image.save(path)
        print("LESION", key, os.path.getsize(path), flush=True)


if __name__ == "__main__":
    main()
