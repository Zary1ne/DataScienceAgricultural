"""HQ disease previews: contact sheet + animated GIF turntable previews."""

import glob
import os

from PIL import Image, ImageDraw, ImageFont

ROOT = r"D:\AgriculturalTest"
HQ = os.path.join(ROOT, "assets", "blender", "rice_diseases_hq")
PREVIEW = os.path.join(HQ, "previews")
FONT = r"C:\Windows\Fonts\msyh.ttc"

DISEASES = [
    ("bacterial_blight", "白叶枯病"),
    ("blast", "稻瘟病"),
    ("neck_blast", "穗颈瘟"),
    ("sheath_blight", "纹枯病"),
    ("bacterial_streak", "细菌性条斑病"),
    ("brown_spot", "胡麻叶斑病"),
    ("insect", "虫害"),
]


def font(size):
    try:
        return ImageFont.truetype(FONT, size)
    except Exception:
        return ImageFont.load_default()


def make_sheet():
    cell = 460
    label_h = 48
    columns = 4
    rows = (len(DISEASES) + columns - 1) // columns
    canvas = Image.new("RGB", (columns * cell, 64 + rows * (cell + label_h)),
                       (22, 24, 24))
    draw = ImageDraw.Draw(canvas)
    draw.text((20, 18), "水稻病害整株模型 · HQ（Cycles 渲染）", fill=(235, 240, 235), font=font(26))
    for index, (key, label) in enumerate(DISEASES):
        col = index % columns
        row = index // columns
        x = col * cell
        y = 64 + row * (cell + label_h)
        path = os.path.join(PREVIEW, f"{key}_iso.png")
        if os.path.isfile(path):
            image = Image.open(path).convert("RGB").resize((cell, cell), Image.LANCZOS)
            canvas.paste(image, (x, y))
        draw.rectangle([x, y + cell, x + cell, y + cell + label_h], fill=(32, 36, 36))
        draw.text((x + 12, y + cell + 12), f"{label}  {key}", fill=(218, 228, 222),
                  font=font(20))
        draw.rectangle([x, y, x + cell - 1, y + cell + label_h - 1], outline=(64, 74, 74))
    out = os.path.join(PREVIEW, "diseases_hq_sheet.png")
    canvas.save(out)
    print("SHEET", out, canvas.size)


def make_gifs():
    for key, label in DISEASES:
        frame_dir = os.path.join(PREVIEW, f"{key}_turntable")
        files = sorted(glob.glob(os.path.join(frame_dir, "frame_*.png")))
        if not files:
            continue
        frames = []
        for path in files:
            image = Image.open(path).convert("RGB")
            image.thumbnail((256, 256), Image.LANCZOS)
            frames.append(image)
        out = os.path.join(PREVIEW, f"{key}_turntable.gif")
        frames[0].save(out, save_all=True, append_images=frames[1:],
                        duration=50, loop=0, optimize=False)
        print("GIF", out, len(frames))


make_sheet()
make_gifs()
