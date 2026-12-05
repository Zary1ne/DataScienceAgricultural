"""Post-process every generated .blend: frame camera + vertex-colour viewport."""

import glob
import math
import os
import sys

import bpy
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import render_lib as V

ROOT = r"D:\AgriculturalTest\assets\blender"


def set_viewport_vertex_color():
    changed = 0
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type != "VIEW_3D":
                continue
            for space in area.spaces:
                if space.type != "VIEW_3D":
                    continue
                try:
                    space.shading.type = "SOLID"
                    space.shading.color_type = "VERTEX"
                    space.shading.light = "STUDIO"
                    space.shading.studio_light = "rim.sl"
                    space.shading.show_cavity = True
                    space.shading.cavity_type = "BOTH"
                    changed += 1
                except Exception:
                    pass
    return changed


def ensure_camera():
    scene = bpy.context.scene
    meshes = [obj for obj in scene.objects if obj.type == "MESH" and obj.name.startswith("Rice_")]
    if not meshes:
        return 0
    if scene.camera:
        return 1
    points = []
    for obj in meshes:
        matrix = obj.matrix_world
        points.extend([matrix @ v.co for v in obj.data.vertices])
    if not points:
        return 0
    V.add_camera(points, (0.85, -0.85, 0.55), lens=58.0, res=(900, 900), margin=1.12)
    return 1


def main():
    files = sorted(glob.glob(os.path.join(ROOT, "rice_stages", "*.blend")))
    files += sorted(glob.glob(os.path.join(ROOT, "rice_stress", "*.blend")))
    files += sorted(glob.glob(os.path.join(ROOT, "rice_diseases", "*.blend")))
    for path in files:
        bpy.ops.wm.open_mainfile(filepath=path)
        count = set_viewport_vertex_color()
        has_camera = ensure_camera()
        scene = bpy.context.scene
        scene.render.resolution_x = 900
        scene.render.resolution_y = 900
        bpy.ops.wm.save_as_mainfile(filepath=path)
        print("FIXED", os.path.basename(path), "spaces", count, "camera", has_camera)
    print("FIX_DONE", len(files))


if __name__ == "__main__":
    main()
