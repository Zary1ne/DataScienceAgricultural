"""Find a rectangular all-leaf patch in healthy photos and save it as a strip."""

import glob
import os

import numpy as np
from PIL import Image

ROOT = r"D:\AgriculturalTesting"
OUT = r"D:\AgriculturalTest\assets\blender\rice_textures"
os.makedirs(OUT, exist_ok=True)

SOURCES = [
    r"D:\AgriculturalTesting\_ml\raw\rice10\rice leafs\train\healthy\healthy (1).jpg",
    r"D:\AgriculturalTesting\_ml\raw\rice10\rice leafs\train\healthy\healthy (2).jpg",
    r"D:\AgriculturalTesting\_ml\raw\rice10\rice leafs\train\healthy\healthy (3).jpg",
    r"D:\AgriculturalTesting\_ml\data_v5\train\健康\A_paddy__100002.jpg",
]


def green_mask(rgb):
    r, g, b = rgb[:, :, 0], rgb[:, :, 1], rgb[:, :, 2]
    return (g > r * 1.05) & (g > b * 1.12) & (g > 45) & (r < 170)


def largest_rect(mask):
    """Largest all-True axis-aligned rectangle; returns (x0, y0, x1, y1, area)."""
    heights = np.zeros(mask.shape[1], dtype=np.int32)
    best = (0, 0, 0, 0, 0)
    for y in range(mask.shape[0]):
        heights = np.where(mask[y], heights + 1, 0)
        stack = []
        for x in range(mask.shape[1] + 1):
            h = heights[x] if x < mask.shape[1] else 0
            start = x
            while stack and stack[-1][1] > h:
                sx, sh = stack.pop()
                area = sh * (x - sx)
                if area > best[4]:
                    best = (sx, y - sh + 1, x, y + 1, area)
                start = sx
            stack.append((start, h))
    return best


for index, path in enumerate(SOURCES):
    if not os.path.isfile(path):
        continue
    image = Image.open(path).convert("RGB")
    rgb = np.asarray(image)
    mask = green_mask(rgb)
    x0, y0, x1, y1, area = largest_rect(mask)
    w, h = x1 - x0, y1 - y0
    print("SRC", os.path.basename(path), image.size, "rect", (x0, y0, x1, y1), "size", (w, h))
    if w < 60 or h < 200:
        continue
    crop = image.crop((x0, y0, x1, y1)).resize((512, 1536), Image.LANCZOS)
    out = os.path.join(OUT, f"leaf_green_{index}.png")
    crop.save(out)
    print("LEAF", out)
