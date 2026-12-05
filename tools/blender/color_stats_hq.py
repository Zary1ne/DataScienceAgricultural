import glob
import os

import bpy

ROOT = r"D:\AgriculturalTest\assets\blender\rice_diseases_hq"

for path in sorted(glob.glob(os.path.join(ROOT, "rice_disease_*_hq.blend"))):
    bpy.ops.wm.open_mainfile(filepath=path)
    obj = next(o for o in bpy.context.scene.objects
               if o.type == "MESH" and o.name.startswith("Rice_"))
    col = obj.data.color_attributes.get("Col") or obj.data.color_attributes[0]
    n = len(col.data)
    sr = sg = sb = 0.0
    brown = pale = 0
    step = max(1, n // 5000)
    count = 0
    for i in range(0, n, step):
        r, g, b, a = col.data[i].color
        sr += r
        sg += g
        sb += b
        count += 1
        if r > g * 1.05 and g > b * 1.15:
            brown += 1
        elif r > 0.45 and g > 0.45 and b > 0.3:
            pale += 1
    print(os.path.basename(path),
          "avg", (round(sr / count, 3), round(sg / count, 3), round(sb / count, 3)),
          "brown%", round(brown / count * 100, 1),
          "pale%", round(pale / count * 100, 1))
