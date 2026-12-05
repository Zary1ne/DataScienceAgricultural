"""Build labelled contact sheets from rendered previews (Pillow)."""

import os
import sys

from PIL import Image, ImageDraw, ImageFont

ROOT = r"D:\AgriculturalTest"
FONT_PATH = r"C:\Windows\Fonts\msyh.ttc"


def font(size):
    try:
        return ImageFont.truetype(FONT_PATH, size)
    except Exception:
        return ImageFont.load_default()


def sheet(items, out_path, columns, title, cell=360, label_h=44):
    rows = (len(items) + columns - 1) // columns
    width = columns * cell
    height = rows * (cell + label_h) + 64
    canvas = Image.new("RGB", (width, height), (18, 22, 24))
    draw = ImageDraw.Draw(canvas)
    draw.text((20, 16), title, fill=(225, 235, 230), font=font(26))
    for index, (path, label) in enumerate(items):
        col = index % columns
        row = index // columns
        x = col * cell
        y = 64 + row * (cell + label_h)
        if os.path.isfile(path):
            image = Image.open(path).convert("RGB")
            image = image.resize((cell, cell), Image.LANCZOS)
            canvas.paste(image, (x, y))
        draw.rectangle([x, y + cell, x + cell, y + cell + label_h], fill=(26, 34, 36))
        text = label
        while draw.textlength(text, font=font(20)) > cell - 16 and len(text) > 1:
            text = text[:-1]
        draw.text((x + 10, y + cell + 10), text, fill=(210, 225, 220), font=font(20))
        draw.rectangle([x, y, x + cell - 1, y + cell + label_h - 1], outline=(60, 74, 76))
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    canvas.save(out_path)
    print("SHEET", out_path, canvas.size)


STAGES = [
    ("germination", "发芽期"),
    ("seedling", "幼苗期"),
    ("tillering", "分蘖期"),
    ("jointing", "拔节期"),
    ("heading", "抽穗期"),
    ("filling", "灌浆期"),
    ("maturity", "成熟期"),
]
STRESS = [
    ("drought", "干旱缺水"),
    ("waterlogging", "涝害积水"),
    ("cold", "低温冷害"),
    ("heat", "高温热害"),
    ("shade", "寡照徒长"),
    ("lodging", "倒伏"),
]
DISEASES = [
    ("bacterial_blight", "白叶枯病"),
    ("blast", "稻瘟病"),
    ("neck_blast", "穗颈瘟"),
    ("sheath_blight", "纹枯病"),
    ("bacterial_streak", "细菌性条斑病"),
    ("brown_spot", "胡麻叶斑病"),
    ("insect", "虫害"),
]


def main():
    stage_dir = os.path.join(ROOT, "assets", "blender", "rice_stages", "previews")
    stress_dir = os.path.join(ROOT, "assets", "blender", "rice_stress", "previews")
    disease_dir = os.path.join(ROOT, "assets", "blender", "rice_diseases", "previews")
    sheet([(os.path.join(stage_dir, f"{key}_iso.png"), f"{label}  {key}")
           for key, label in STAGES],
          os.path.join(stage_dir, "stages_sheet.png"), 4, "水稻生育期整株模型（Blender 5.3）")
    sheet([(os.path.join(stress_dir, f"{key}_iso.png"), f"{label}  {key}")
           for key, label in STRESS],
          os.path.join(stress_dir, "stress_sheet.png"), 3, "水稻环境胁迫整株模型（Blender 5.3）")
    sheet([(os.path.join(disease_dir, f"{key}_iso.png"), f"{label}  {key}")
           for key, label in DISEASES],
          os.path.join(disease_dir, "diseases_sheet.png"), 4, "水稻病害整株模型（Blender 5.3）")
    sheet([(os.path.join(disease_dir, f"{key}_closeup.png"), f"{label} 局部")
           for key, label in DISEASES],
          os.path.join(disease_dir, "diseases_closeup_sheet.png"), 4, "病害症状局部（整株上的表现）")


main()
