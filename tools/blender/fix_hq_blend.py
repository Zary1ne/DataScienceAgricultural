"""Fix HQ disease .blend files: show vertex colours in Solid view and make the
turntable rotation linear."""

import glob
import os

import bpy
from bpy_extras import anim_utils

ROOT = r"D:\AgriculturalTest\assets\blender\rice_diseases_hq"


def set_vertex_viewport():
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
                    space.shading.curvature_ridge_factor = 1.5
                    space.shading.curvature_valley_factor = 1.2
                    changed += 1
                except Exception:
                    pass
    return changed


def make_turntable_linear(obj):
    animation = obj.animation_data
    if not animation or not animation.action:
        return 0
    action = animation.action
    fcurves = []
    try:
        bag = anim_utils.action_get_channelbag_for_slot(action, animation.action_slot)
        if bag:
            fcurves = list(bag.fcurves)
    except Exception:
        pass
    if not fcurves:
        try:
            fcurves = list(action.fcurves)
        except Exception:
            pass
    count = 0
    for fcurve in fcurves:
        for key in fcurve.keyframe_points:
            key.interpolation = "LINEAR"
            count += 1
    return count


def main():
    files = sorted(glob.glob(os.path.join(ROOT, "rice_disease_*_hq.blend")))
    for path in files:
        bpy.ops.wm.open_mainfile(filepath=path)
        scene = bpy.context.scene
        spaces = set_vertex_viewport()
        scene.frame_start = 1
        scene.frame_end = 96
        scene.render.fps = 24
        keys = 0
        for obj in scene.objects:
            if obj.type != "MESH":
                continue
            mesh = obj.data
            if mesh.color_attributes:
                mesh.color_attributes.active_color = mesh.color_attributes.get("Col") or \
                    mesh.color_attributes[0]
                mesh.color_attributes.render_color_index = 0
            keys += make_turntable_linear(obj)
        bpy.ops.wm.save_as_mainfile(filepath=path)
        print("FIXED", os.path.basename(path), "spaces", spaces, "keys", keys)


main()
