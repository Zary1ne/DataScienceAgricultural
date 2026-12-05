"""Generate panicle billboard sprites (RGBA PNG) for field-LOD cards."""

import math
import os
import random

from PIL import Image, ImageDraw

ROOT = r"D:\AgriculturalTest"
OUT = os.path.join(ROOT, "assets", "blender", "rice_panicles")

SCALE = 3
W, H = 256, 512

PALETTES = {
    "heading": {"rachis": "#7f9a44", "grain": "#a9b552", "tip": "#c2cf72", "density": 1.0},
    "filling": {"rachis": "#9a9648", "grain": "#cdc25c", "tip": "#e0d27a", "density": 1.0},
    "maturity": {"rachis": "#b08c3a", "grain": "#dcb84c", "tip": "#f0d27a", "density": 1.0},
    "drought": {"rachis": "#8f7c3e", "grain": "#bdae72", "tip": "#d6c58a", "density": 0.55},
    "waterlogging": {"rachis": "#8f8a4c", "grain": "#b8b078", "tip": "#d0c890", "density": 0.7},
    "cold": {"rachis": "#7f8a4c", "grain": "#c0c09a", "tip": "#d8d8b8", "density": 0.55},
    "heat": {"rachis": "#9a8f5a", "grain": "#d8d0a8", "tip": "#eee6c8", "density": 0.6},
    "shade": {"rachis": "#9aa456", "grain": "#c8c888", "tip": "#dddca8", "density": 0.5},
    "lodging": {"rachis": "#a8843a", "grain": "#dcb84c", "tip": "#f0d27a", "density": 0.95},
}


def hex_rgb(value, alpha=255):
    text = value.lstrip("#")
    return tuple(int(text[i:i + 2], 16) for i in (0, 2, 4)) + (alpha,)


def shade(rgb, factor):
    return tuple(min(255, max(0, int(c * factor))) for c in rgb[:3]) + (rgb[3],)


def bezier(p0, p1, p2, p3, t):
    u = 1 - t
    return (
        u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
        u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
    )


def draw_panicle(key, palette):
    rng = random.Random(hash(key) & 0xFFFF)
    rachis = hex_rgb(palette["rachis"])
    grain = hex_rgb(palette["grain"])
    tip = hex_rgb(palette["tip"])
    density = palette["density"]
    width, height = W * SCALE, H * SCALE
    # 透明像素也保留谷粒 RGB，避免缩小时的 mipmap 把卡片平均成黑色
    image = Image.new("RGBA", (width, height), grain[:3] + (0,))
    draw = ImageDraw.Draw(image)

    # hanging rachis: starts near the top, bends over and drops down
    p0 = (0.50 * width, 0.05 * height)
    p1 = (0.62 * width, 0.22 * height)
    p2 = (0.66 * width, 0.55 * height)
    p3 = (0.56 * width, 0.94 * height)
    rachis_points = [bezier(p0, p1, p2, p3, i / 60) for i in range(61)]
    draw.line(rachis_points, fill=rachis, width=max(2, int(1.6 * SCALE)), joint="curve")

    # solid tapered body so the card still shows at 1–2 px
    body_color = shade(grain, 0.92)
    body_half = []
    for index, point in enumerate(rachis_points):
        t = index / 60
        half = 0.16 * width * (math.sin(math.pi * t) ** 0.55)
        body_half.append((point[0] - half, point[1]))
    right = []
    for index in range(len(rachis_points) - 1, -1, -1):
        point = rachis_points[index]
        t = index / 60
        half = 0.16 * width * (math.sin(math.pi * t) ** 0.55)
        right.append((point[0] + half, point[1]))
    draw.polygon(body_half + right, fill=body_color[:3] + (235,))

    branch_count = max(8, int(round(16 * density)))
    grain_len = 10 * SCALE
    grain_wid = 5 * SCALE
    for branch in range(branch_count):
        t = 0.08 + 0.86 * (branch / max(1, branch_count - 1))
        origin = bezier(p0, p1, p2, p3, t)
        side = 1 if branch % 2 == 0 else -1
        # branch length shrinks near the tip
        length = (0.20 + 0.05 * (branch % 3)) * (1.0 - 0.35 * t) * width
        start_angle = math.radians(48 - 6 * (branch % 3))
        grains = max(5, int(round((10 - 3 * t) * density)))
        gx, gy = origin
        step = length / max(1, grains)
        for index in range(grains):
            u = (index + 1) / max(1, grains)
            angle = start_angle + math.radians(52) * u
            dx = side * math.cos(angle)
            dy = math.sin(angle)
            gx += dx * step
            gy += dy * step
            row = 1 if index % 2 == 0 else -1
            px = gx + dy * row * 2.4 * SCALE
            py = gy + dx * row * 1.2 * SCALE
            color = grain
            if u > 0.72:
                color = tip
            color = shade(color, rng.uniform(0.88, 1.08))
            box = [px - grain_wid * 0.5, py - grain_len * 0.5,
                   px + grain_wid * 0.5, py + grain_len * 0.5]
            draw.ellipse(box, fill=color)
            # tiny awn at the grain tip
            draw.line([(px, py - grain_len * 0.5), (px + dx * 4 * SCALE, py - grain_len * 0.5 - 5 * SCALE)],
                      fill=shade(color, 1.05), width=max(1, SCALE))
    # top grains along the rachis
    for index in range(4):
        gx, gy = rachis_points[2 + index * 2]
        draw.ellipse([gx - grain_wid * 0.5, gy - grain_len * 0.5,
                      gx + grain_wid * 0.5, gy + grain_len * 0.5],
                     fill=shade(grain, 1.05))

    image = image.resize((W, H), Image.LANCZOS)
    return image


def main():
    os.makedirs(OUT, exist_ok=True)
    for key, palette in PALETTES.items():
        image = draw_panicle(key, palette)
        path = os.path.join(OUT, f"{key}.png")
        image.save(path)
        print("SPRITE", path, image.size, os.path.getsize(path))


main()
