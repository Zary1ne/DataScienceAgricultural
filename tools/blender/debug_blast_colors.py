import bpy

path = r"D:\AgriculturalTest\assets\blender\rice_diseases_hq\rice_disease_blast_hq.blend"
bpy.ops.wm.open_mainfile(filepath=path)
obj = next(o for o in bpy.context.scene.objects if o.type == "MESH" and o.name.startswith("Rice_"))
mesh = obj.data
col = mesh.color_attributes.get("Col")
print("verts", len(mesh.vertices), "faces", len(mesh.polygons),
      "colors", len(col.data), "slots", [m.name for m in mesh.materials])
brown = pale = green = dark = 0
for i in range(0, len(col.data), 3):
    r, g, b, a = col.data[i].color
    if r > g * 1.08 and g > b * 1.10 and r > 0.08:
        brown += 1
    elif r > 0.20 and g > 0.18 and b > 0.10:
        pale += 1
    elif g > r * 1.05:
        green += 1
    else:
        dark += 1
total = brown + pale + green + dark
print("brown", brown, "pale", pale, "green", green, "dark", dark, "total", total)
from collections import Counter
print("material faces", Counter(p.material_index for p in mesh.polygons))
