"""Build RGBA lesion decals from the labelled leaf close-up photos."""

import glob
import os

import numpy as np
from PIL import Image, ImageFilter

ROOT = r"D:\AgriculturalTesting\_ml"
OUT = r"D:\AgriculturalTest\assets\blender\rice_textures\decals"
os.makedirs(OUT, exist_ok=True)

CLASSES = {
    "blast": r"raw\_leafspot_crops\稻瘟病",
    "brown_spot": r"raw\_leafspot_crops\胡麻叶斑病",
    "bacterial_blight": r"raw\_leafspot_crops\白叶枯病",
    "sheath_blight": r"raw\_leafspot_crops\纹枯病",
    "neck_blast": r"raw\_leafspot_crops\穗颈瘟",
    "insect": r"raw\_leafspot_crops\虫害",
}
STREAK_DIR = r"raw\phil\resized_raw_images\resized_raw_images\bacterial_leaf_streak"


def lesion_mask(arr):
    r = arr[:, :, 0].astype(np.float32)
    g = arr[:, :, 1].astype(np.float32)
    b = arr[:, :, 2].astype(np.float32)
    green = (g > r * 1.04) & (g > b * 1.06) & (g > 40)
    bright = (r + g + b) > 120
    colored = (r > g * 1.02) | (r > b * 1.25) | ((g > b * 1.30) & (r > 70))
    return (~green) & bright & colored


def best_crop(paths, limit=160):
    best = None
    for path in paths[:limit]:
        try:
            image = Image.open(path).convert("RGB")
        except Exception:
            continue
        arr = np.asarray(image)
        mask = lesion_mask(arr)
        ratio = float(mask.mean())
        if ratio < 0.015:
            continue
        ys, xs = np.where(mask)
        if len(xs) < 80:
            continue
        bbox = (xs.min(), ys.min(), xs.max() + 1, ys.max() + 1)
        area = (bbox[2] - bbox[0]) * (bbox[3] - bbox[1])
        score = ratio * area
        if best is None or score > best[0]:
            best = (score, path, image, mask, bbox)
    return best


def save_decal(key, dir_path, limit=160):
    paths = sorted(glob.glob(os.path.join(ROOT, dir_path, "*.jpg")))
    paths += sorted(glob.glob(os.path.join(ROOT, dir_path, "*.png")))
    best = best_crop(paths, limit=limit)
    if not best:
        print("MISS", key, len(paths))
        return
    score, path, image, mask, bbox = best
    pad = 8
    w, h = image.size
    bbox = (max(0, bbox[0] - pad), max(0, bbox[1] - pad),
            min(w, bbox[2] + pad), min(h, bbox[3] + pad))
    rgba = image.crop(bbox).convert("RGBA")
    alpha = Image.fromarray((mask[bbox[1]:bbox[3], bbox[0]:bbox[2]] * 255).astype(np.uint8))
    alpha = alpha.filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.GaussianBlur(1.2))
    rgba.putalpha(alpha)
    out = os.path.join(OUT, f"{key}.png")
    rgba.save(out)
    print("DECAL", key, rgba.size, "from", os.path.basename(path), "score", round(score))


for key, rel in CLASSES.items():
    save_decal(key, rel)
save_decal("bacterial_streak", STREAK_DIR)
