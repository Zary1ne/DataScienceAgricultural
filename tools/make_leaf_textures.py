"""Extract leaf albedo strips and lesion decals from the training photos."""

import os
from PIL import Image, ImageDraw, ImageFont

ROOT = r"D:\AgriculturalTesting"
OUT = r"D:\AgriculturalTest\assets\blender\rice_textures"
os.makedirs(OUT, exist_ok=True)

HEALTHY = r"D:\AgriculturalTesting\_ml\raw\rice10\rice leafs\train\healthy\healthy (1).jpg"
BLAST = r"D:\AgriculturalTesting\_ml\raw\_leafspot_crops\稻瘟病\20231006_164402_jpg.rf.1e28d781239b264ba58769db7b24d273.jpg"

image = Image.open(HEALTHY).convert("RGB")
width, height = image.size
print("healthy", width, height)

# vertical strips that follow broad leaves; will be inspected, then picked
candidates = {
    "c1": (1280, 20, 1500, 1180),
    "c2": (1300, 40, 1460, 1160),
    "c3": (760, 20, 1030, 1180),
    "c4": (120, 20, 340, 1180),
}
for name, box in candidates.items():
    crop = image.crop(box)
    crop = crop.resize((512, 1536), Image.LANCZOS)
    out = os.path.join(OUT, f"leaf_{name}.png")
    crop.save(out)
    print("LEAF", out, crop.size)

# lesion decal: isolate brown necrotic pixels in the blast crop
blast = Image.open(BLAST).convert("RGB")
w, h = blast.size
pixels = blast.load()
mask = Image.new("L", (w, h), 0)
mp = mask.load()
for y in range(h):
    for x in range(w):
        r, g, b = pixels[x, y]
        if r > g * 1.08 and g > b * 1.03 and r > 45 and (r - g) > 8:
            mp[x, y] = 255
bbox = mask.getbbox()
if bbox:
    pad = 6
    bbox = (max(0, bbox[0] - pad), max(0, bbox[1] - pad),
            min(w, bbox[2] + pad), min(h, bbox[3] + pad))
    mask = mask.crop(bbox)
    rgba = blast.crop(bbox).convert("RGBA")
    rgba.putalpha(mask)
    out = os.path.join(OUT, "lesion_blast_decal.png")
    rgba.save(out)
    print("DECAL", out, rgba.size, "bbox", bbox)
