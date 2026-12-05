import glob
import os

import bpy

ROOT = r"D:\AgriculturalTest\assets\blender\rice_diseases_hq"

for path in sorted(glob.glob(os.path.join(ROOT, "rice_disease_*_hq.blend"))):
    bpy.ops.wm.open_mainfile(filepath=path)
    scene = bpy.context.scene
    shading = None
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                for space in area.spaces:
                    if space.type == "VIEW_3D":
                        shading = (space.shading.type, space.shading.color_type)
                        break
                break
        if shading:
            break
    cameras = [o.name for o in scene.objects if o.type == "CAMERA"]
    meshes = [o for o in scene.objects if o.type == "MESH" and o.name.startswith("Rice_")]
    tris = 0
    for obj in meshes:
        tris += sum(max(0, len(p.vertices) - 2) for p in obj.data.polygons)
    print(os.path.basename(path), "shading", shading,
          "frames", (scene.frame_start, scene.frame_end),
          "cameras", cameras, "tris", tris)
