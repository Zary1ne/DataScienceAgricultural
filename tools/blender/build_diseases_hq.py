"""High-fidelity disease models: dense geometry + SSS/bump material + Cycles heroes
+ EEVEE turntable MP4s.  Standalone .blend assets, not used by the web app."""

from __future__ import annotations

import json
import math
import os
import random
import sys

import bpy
from bpy_extras import anim_utils
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_diseases as D
import rice_lib as R
import render_lib as V

ROOT = r"D:\AgriculturalTest"
OUT = os.path.join(ROOT, "assets", "blender", "rice_diseases_hq")
PREVIEW = os.path.join(OUT, "previews")
REPORT = os.path.join(ROOT, "assets", "blender", "reports")

HQ_OVERRIDES = {
    "tiller_count": 4,
    "leaf_count": 7,
    "segments": 6,
    "leaf_width": 0.021,
    "leaf_len": 0.36,
    "leaf_fold": 0.55,
    "leaf_roll": 26.0,
    "colors": {
        "leaf_base": "#f2f5e8",
        "leaf_tip": "#ffffff",
        "stem": "#4d6628",
        "stem_dark": "#354a1e",
        "sheath": "#5f7536",
        "panicle": "#7f8a40",
        "grain": "#b8b05a",
        "grain_tip": "#a09848",
    },
    "panicle": {
        "length": 0.21,
        "grains": 120,
        "branches": 10,
        "upright": 58,
        "droop": 74,
        "grain_color": "#c9b04a",
        "grain_tip": "#b2963a",
    },
}

HERO_VIEWS = [
    ("front", (0.0, -1.0, 0.24)),
    ("iso", (0.8, -0.8, 0.52)),
    ("closeup", (0.5, -0.85, 0.32)),
]


def boost_hq_symptoms(key, builder, leaves, rng):
    """Give every disease a distinct overall tint and cover all leaves with
    symptoms, so the models are instantly distinguishable."""
    tint_spec = {
        "bacterial_blight": (D.C_HALO, 0.24),
        "blast": (D.C_HALO, 0.12),
        "neck_blast": (None, 0.0),
        "sheath_blight": (D.C_HALO, 0.10),
        "bacterial_streak": (D.C_HALO, 0.16),
        "brown_spot": (D.C_HALO, 0.10),
        "insect": (D.C_DEAD, 0.12),
    }
    tint, amount = tint_spec.get(key, (None, 0.0))
    for leaf in leaves:
        if tint is not None and amount > 0:
            def tint_leaf(t, color, _tint=tint, _amount=amount):
                return R.mix(color, _tint, _amount * (0.45 + 0.55 * t))
            R.recolor_leaf(builder, leaf, tint_leaf)
        if key == "sheath_blight" and leaf.index <= 2:
            R.recolor_leaf(builder, leaf,
                           lambda t, c: R.mix(c, D.C_HALO, 0.45 * (1.0 - 0.4 * t)))

    if key == "blast":
        for leaf in leaves:
            D.add_halo_and_spot(
                builder, leaf, rng.uniform(0.15, 0.90), rng.uniform(-0.55, 0.55),
                rng.uniform(0.035, 0.055), rng.uniform(0.25, 0.40), rng)
    elif key == "brown_spot":
        for leaf in leaves:
            for _ in range(4):
                D.add_halo_and_spot(
                    builder, leaf, rng.uniform(0.12, 0.92), rng.uniform(-0.6, 0.6),
                    rng.uniform(0.018, 0.030), rng.uniform(0.30, 0.50), rng,
                    outer=D.C_BROWN, inner=D.C_BROWN_DARK)
    elif key == "bacterial_blight":
        for leaf in leaves:
            side = 1.0 if rng.random() < 0.5 else -1.0
            R.add_leaf_streak(
                builder, leaf, rng.uniform(0.35, 0.50), 0.97,
                0.38 * side, 1.02 * side,
                D.C_BLIGHT, D.C_BLIGHT_EDGE, steps=14, lift=0.00018)
    elif key == "bacterial_streak":
        for leaf in leaves:
            for lane in (-0.35, 0.35):
                R.add_leaf_streak(
                    builder, leaf, rng.uniform(0.20, 0.35), 0.96,
                    lane - 0.06, lane + 0.06,
                    D.C_STREAK, D.C_BLIGHT_EDGE, steps=12, lift=0.00017)
    elif key == "insect":
        for leaf in leaves:
            side = 1.0 if rng.random() < 0.5 else -1.0
            for _ in range(2):
                R.add_leaf_lesion(
                    builder, leaf, rng.uniform(0.25, 0.85), 0.88 * side,
                    rng.uniform(0.03, 0.05), 0.50,
                    D.C_DEAD, D.C_BROWN_DARK, segments=14)


def add_symptom_camera(obj):
    points = V.mesh_world_points(obj, stride=2)
    height = max(p.z for p in points)
    look = Vector((0.0, 0.0, height * 0.56))
    cam_data = bpy.data.cameras.new("SymptomCam")
    cam_data.lens = 85.0
    cam = bpy.data.objects.new("SymptomCam", cam_data)
    bpy.context.scene.collection.objects.link(cam)
    cam.location = look + Vector((0.34, -0.46, 0.12))
    cam.rotation_euler = (look - cam.location).to_track_quat("-Z", "Y").to_euler()
    return cam


def setup_hq_studio():
    V.add_ground(color=(0.26, 0.28, 0.27), size=2.2)
    V.setup_world((0.46, 0.48, 0.46), 0.70)
    V.add_sun(energy=3.0, angle_deg=1.6, rotation=(50.0, 10.0, 28.0))
    V.add_fill(energy=70.0, location=(2.6, -1.8, 1.8))
    rim_data = bpy.data.lights.new("Rim", "AREA")
    rim_data.energy = 100.0
    rim_data.size = 2.5
    rim = bpy.data.objects.new("Rim", rim_data)
    bpy.context.scene.collection.objects.link(rim)
    rim.location = (-1.6, -1.2, 2.2)
    rim.rotation_euler = (math.radians(60), 0, math.radians(-28))


def apply_dof(camera, target, fstop):
    camera.data.dof.use_dof = True
    camera.data.dof.focus_distance = (camera.location - target).length
    camera.data.dof.aperture_fstop = fstop


def set_vertex_viewport():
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
                except Exception:
                    pass


def make_turntable_linear(obj):
    animation = obj.animation_data
    if not animation or not animation.action:
        return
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
    for fcurve in fcurves:
        for key in fcurve.keyframe_points:
            key.interpolation = "LINEAR"


def configure_cycles(scene):
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 128
    scene.cycles.use_denoising = True
    try:
        scene.cycles.denoiser = "OPENIMAGEDENOISE"
    except Exception:
        pass
    scene.cycles.device = "CPU"
    scene.render.film_transparent = False
    try:
        scene.view_settings.view_transform = "AgX"
        scene.view_settings.look = "AgX - Medium High Contrast"
        scene.view_settings.exposure = -0.35
    except Exception:
        pass


def clear_cameras():
    for cam in [o for o in bpy.context.scene.objects if o.type == "CAMERA"]:
        bpy.data.objects.remove(cam, do_unlink=True)


def hero_renders(obj, key, res=(1600, 1600)):
    points = V.mesh_world_points(obj, stride=2)
    height = max(p.z for p in points)
    target = Vector((0.0, 0.0, height * 0.52))
    configure_cycles(bpy.context.scene)
    paths = []
    for label, direction in HERO_VIEWS:
        clear_cameras()
        if label == "closeup":
            look = Vector((0.0, 0.0, height * 0.62))
            cam_data = bpy.data.cameras.new("PreviewCam")
            cam_data.lens = 85.0
            cam = bpy.data.objects.new("PreviewCam", cam_data)
            bpy.context.scene.collection.objects.link(cam)
            cam.location = look + Vector((0.36, -0.48, 0.10))
            cam.rotation_euler = (look - cam.location).to_track_quat("-Z", "Y").to_euler()
            bpy.context.scene.camera = cam
            apply_dof(cam, look, 8.0)
        else:
            V.add_camera(points, direction, lens=70.0, res=res, margin=1.12)
            apply_dof(bpy.context.scene.camera, target, 8.0)
        path = os.path.join(PREVIEW, f"{key}_{label}.png")
        V.render_image(path, res=res)
        paths.append(path)
    return paths


def turntable(obj, key, frames=96, fps=24, res=(1024, 1024)):
    scene = bpy.context.scene
    points = V.mesh_world_points(obj, stride=2)
    clear_cameras()
    V.add_camera(points, (0.8, -0.8, 0.5), lens=55.0, res=res, margin=1.15)
    try:
        scene.render.engine = "BLENDER_EEVEE"
    except TypeError:
        scene.render.engine = "BLENDER_EEVEE_NEXT"
    if hasattr(scene.eevee, "taa_render_samples"):
        scene.eevee.taa_render_samples = 48
    scene.render.film_transparent = False

    obj.rotation_euler = (0.0, 0.0, 0.0)
    obj.keyframe_insert(data_path="rotation_euler", index=2, frame=1)
    obj.rotation_euler = (0.0, 0.0, math.tau)
    obj.keyframe_insert(data_path="rotation_euler", index=2, frame=frames + 1)

    scene.frame_start = 1
    scene.frame_end = frames
    scene.render.fps = fps
    scene.render.resolution_x = res[0]
    scene.render.resolution_y = res[1]
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    frame_dir = os.path.join(PREVIEW, f"{key}_turntable")
    os.makedirs(frame_dir, exist_ok=True)
    scene.render.filepath = os.path.join(frame_dir, "frame_")
    bpy.ops.render.render(animation=True)
    obj.animation_data_clear()
    return frame_dir


def main():
    os.makedirs(OUT, exist_ok=True)
    os.makedirs(PREVIEW, exist_ok=True)
    os.makedirs(REPORT, exist_ok=True)
    job_cfg = os.path.join(os.path.dirname(os.path.abspath(__file__)), "job_hq.json")
    selected = None
    if os.path.isfile(job_cfg):
        with open(job_cfg, "r", encoding="utf-8") as fh:
            selected = json.load(fh).get("diseases")
    report = {}
    for key, meta in D.DISEASES.items():
        if selected and key not in selected:
            continue
        R.reset_scene()
        setup_hq_studio()
        obj, stats = D.build_disease(
            key, detail=3.4, hq=True, base_overrides=HQ_OVERRIDES,
            post_process=boost_hq_symptoms, high_fidelity=True
        )
        obj["disease"] = key
        obj["disease_cn"] = meta["cn"]
        obj["symptoms"] = meta["symptoms"]
        obj["colors"] = meta["colors"]

        points = V.mesh_world_points(obj, stride=2)
        V.add_camera(points, (0.8, -0.8, 0.52), lens=55.0, res=(1280, 1280), margin=1.12)
        add_symptom_camera(obj)
        V.configure_eevee(bpy.context.scene, samples=32)
        # 把转台动画写进 .blend，打开后按空格即可旋转
        obj.rotation_euler = (0.0, 0.0, 0.0)
        obj.keyframe_insert(data_path="rotation_euler", index=2, frame=1)
        obj.rotation_euler = (0.0, 0.0, math.tau)
        obj.keyframe_insert(data_path="rotation_euler", index=2, frame=97)
        make_turntable_linear(obj)
        set_vertex_viewport()
        bpy.context.scene.frame_start = 1
        bpy.context.scene.frame_end = 96
        bpy.context.scene.render.fps = 24

        info = R.mesh_stats(obj)
        info.update({"disease": key, "disease_cn": meta["cn"],
                     "symptoms": meta["symptoms"], "colors": meta["colors"]})
        blend_path = os.path.join(OUT, f"rice_disease_{key}_hq.blend")
        R.save_blend(blend_path)
        info["blend"] = blend_path
        info["heroes"] = hero_renders(obj, key)
        info["turntable"] = turntable(obj, key)
        report[key] = info
        print("HQ_BUILT", json.dumps(info, ensure_ascii=False))
    with open(os.path.join(REPORT, "diseases_hq.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)
    print("BUILD_HQ_DONE", len(report))


if __name__ == "__main__":
    main()
