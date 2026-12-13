"""Build 7 whole-plant rice disease models with symptom geometry + colours.

Outputs .blend (open directly in Blender) and .glb, plus preview renders.
Diseases follow the 9-class classifier list (healthy/other excluded).

  bacterial_blight  白叶枯病
  blast             稻瘟病（叶瘟 + 穗颈瘟病斑）
  neck_blast        穗颈瘟（白穗）
  sheath_blight     纹枯病
  bacterial_streak  细菌性条斑病
  brown_spot        胡麻叶斑病
  insect            虫害（白穗 + 缺刻/枯斑）
"""

from __future__ import annotations

import json
import math
import os
import random
import sys

import bpy
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import rice_lib as R
import render_lib as V

ROOT = r"D:\AgriculturalTest"
OUT = os.path.join(ROOT, "assets", "blender", "rice_diseases")
PREVIEW = os.path.join(OUT, "previews")
REPORT = os.path.join(ROOT, "assets", "blender", "reports")

DISEASES = {
    "bacterial_blight": {
        "cn": "白叶枯病",
        "symptoms": "叶缘/叶尖黄白色波浪状条斑，向叶基扩展，后期叶片枯白卷曲",
        "colors": "病斑中心 #E8DDA0，边缘 #C9A24A，枯尖 #7A5A2A",
    },
    "blast": {
        "cn": "稻瘟病",
        "symptoms": "叶片梭形病斑，灰白中心 + 褐色边缘 + 黄色晕圈；穗颈出现褐色坏死",
        "colors": "中心 #D8D2C0，边缘 #6B4A2A，晕圈 #D9C86A",
    },
    "neck_blast": {
        "cn": "穗颈瘟",
        "symptoms": "穗颈/枝梗褐色坏死，稻穗失水呈白穗，谷粒干瘪灰白",
        "colors": "穗颈坏死 #4A3220，白穗 #DED8C8，干瘪谷 #C8C0AC",
    },
    "sheath_blight": {
        "cn": "纹枯病",
        "symptoms": "叶鞘近水面处椭圆形云纹状病斑，灰白中心 + 褐色边缘，植株轻度倒伏",
        "colors": "中心 #CFCABB，边缘 #6B4A2A，叶鞘黄化 #B8A85A",
    },
    "bacterial_streak": {
        "cn": "细菌性条斑病",
        "symptoms": "沿叶脉延伸的细窄半透明黄色条斑，多条平行，叶尖黄化",
        "colors": "条斑 #E0D48A，边缘 #C4A94E，叶尖 #B8A24E",
    },
    "brown_spot": {
        "cn": "胡麻叶斑病",
        "symptoms": "叶片散生褐色椭圆形小斑，外围黄色晕圈，严重时叶面密布",
        "colors": "病斑 #7A4A28，晕圈 #D9C86A",
    },
    "insect": {
        "cn": "虫害",
        "symptoms": "叶片缺刻/孔洞与褐色枯斑，稻穗被害呈白穗，谷粒空瘪",
        "colors": "缺刻枯斑 #6B4A2A，白穗 #DED8C8，虫粪褐点 #4A3020",
    },
}

BASE = dict(
    height=0.72, tiller_count=3, leaf_count=6, leaf_len=0.34,
    leaf_width=0.019, leaf_alpha=56, leaf_droop=36, leaf_fold=0.22,
    segments=4, stem_radius=0.0035, sheath=0.42,
    panicle={"length": 0.19, "grains": 32, "branches": 5, "upright": 58,
             "droop": 62, "grain_color": "#b8b05a", "grain_tip": "#a09848"},
    colors={"leaf_base": "#4f8a37", "leaf_tip": "#74a845",
            "stem": "#6d8c3c", "stem_dark": "#506d2c",
            "sheath": "#879c4a", "panicle": "#9aa652",
            "grain": "#b8b05a", "grain_tip": "#a09848"},
    rng=301,
)

C_BROWN_DARK = R.hex_lin("#4A3220")
C_BROWN = R.hex_lin("#6B4A2A")
C_GRAY = R.hex_lin("#C9BFA6")
C_HALO = R.hex_lin("#D9C86A")
C_BLIGHT = R.hex_lin("#D8CB8E")
C_BLIGHT_EDGE = R.hex_lin("#A9853E")
C_DEAD = R.hex_lin("#6B4E24")
C_WHITE_HEAD = R.hex_lin("#DED8C8")
C_STREAK = R.hex_lin("#CFC27A")
C_SHEATH_GRAY = R.hex_lin("#AFA894")
C_SPOT = R.hex_lin("#7A4A28")
C_HOLE = R.hex_lin("#2B2116")


def add_halo_and_spot(builder, leaf, t, side, size_t, size_side, rng,
                      outer=C_BROWN, inner=C_GRAY):
    """Paint a chlorotic halo, brown rim and necrotic centre into the blade."""
    leaf.lesions.append((float(t), float(side), float(size_t), float(size_side)))
    if getattr(builder, "use_decals", False):
        # 贴花里已经画好黄晕/褐边/灰心，一个四边形贴上去即可
        R.add_leaf_lesion(builder, leaf, t, side, size_t * 0.82, size_side * 0.92,
                          C_HALO, C_HALO, segments=14, lift=0.00012)
        return
    if leaf.grid_u and leaf.grid_v:
        R.paint_leaf_lesion(builder, leaf, t, side, size_t * 1.85, size_side * 1.45,
                            C_HALO, 0.30)
        R.paint_leaf_lesion(builder, leaf, t, side, size_t * 1.30, size_side * 1.12,
                            outer, 0.60)
        R.paint_leaf_lesion(builder, leaf, t, side, size_t * 0.72, size_side * 0.58,
                            inner, 0.92)
        return
    # 低模叶片是两条 strip，没有可染色的网格，改用贴合叶面的病斑几何
    R.add_leaf_lesion(builder, leaf, t, side, size_t * 0.70, size_side * 0.95,
                      C_HALO, C_HALO, segments=14, lift=0.00008)
    R.add_leaf_lesion(builder, leaf, t, side, size_t * 0.52, size_side * 0.78,
                      outer, outer, segments=14, lift=0.00014)
    R.add_leaf_lesion(builder, leaf, t, side, size_t * 0.30, size_side * 0.45,
                      inner, inner, segments=10, lift=0.00020)


def disease_blast(builder, leaves, rng):
    for leaf in leaves:
        if rng.random() > 0.70:
            continue
        for _ in range(rng.randint(4, 6)):
            t = rng.uniform(0.16, 0.88)
            side = rng.uniform(-0.30, 0.30)
            add_halo_and_spot(builder, leaf, t, side,
                              rng.uniform(0.050, 0.085),
                              rng.uniform(0.30, 0.48), rng)
        R.recolor_leaf(builder, leaf, lambda t, c: R.mix(c, C_HALO, 0.12 * t))
    return "blast"


def disease_bacterial_blight(builder, leaves, rng):
    for leaf in leaves:
        if rng.random() > 0.80:
            continue
        side = 1.0 if rng.random() < 0.5 else -1.0
        R.add_leaf_streak(builder, leaf, rng.uniform(0.40, 0.55), 0.97,
                          0.38 * side, 1.02 * side,
                          C_BLIGHT, C_BLIGHT_EDGE, steps=14, lift=0.00018)
        if rng.random() < 0.75:
            R.add_leaf_streak(builder, leaf, rng.uniform(0.58, 0.72), 0.96,
                              0.62 * side, 1.00 * side,
                              C_BLIGHT, C_BLIGHT_EDGE, steps=12, lift=0.00017)
        R.recolor_leaf(
            builder, leaf,
            lambda t, c: R.mix(c, C_DEAD, max(0.0, (t - 0.78)) / 0.22 * 0.95),
        )
    return "bacterial_blight"


def disease_neck_blast(builder, leaves, rng):
    # leaf colours stay mostly healthy; the head is whitened in build_disease
    for leaf in leaves:
        R.recolor_leaf(builder, leaf, lambda t, c: R.mix(c, C_HALO, 0.10 * t))
    return "neck_blast"


def disease_sheath_blight(builder, leaves, rng):
    for leaf in leaves:
        if leaf.index <= 2:
            R.recolor_leaf(builder, leaf, lambda t, c: R.mix(c, C_HALO, 0.45 * (1.0 - t)))
        if rng.random() < 0.5:
            for _ in range(rng.randint(1, 3)):
                t = rng.uniform(0.3, 0.9)
                R.add_leaf_lesion(builder, leaf, t, rng.uniform(-0.2, 0.2),
                                  rng.uniform(0.03, 0.05), 0.4,
                                  C_BROWN, C_SHEATH_GRAY, segments=14)
    return "sheath_blight"


def disease_bacterial_streak(builder, leaves, rng):
    for leaf in leaves:
        if rng.random() > 0.80:
            continue
        count = rng.randint(4, 6)
        for i in range(count):
            lane = rng.uniform(-0.78, 0.78)
            width = 0.07
            R.add_leaf_streak(builder, leaf, rng.uniform(0.18, 0.32), 0.985,
                              lane - width, lane + width,
                              C_STREAK, C_BLIGHT_EDGE, steps=12, lift=0.00017)
        R.recolor_leaf(
            builder, leaf,
            lambda t, c: R.mix(c, C_HALO, max(0.0, (t - 0.68)) / 0.32 * 0.85),
        )
    return "bacterial_streak"


def disease_brown_spot(builder, leaves, rng):
    for leaf in leaves:
        if rng.random() > 0.82:
            continue
        for _ in range(rng.randint(8, 14)):
            t = rng.uniform(0.12, 0.92)
            side = rng.uniform(-0.6, 0.6)
            add_halo_and_spot(builder, leaf, t, side,
                              rng.uniform(0.018, 0.030),
                              rng.uniform(0.26, 0.40), rng,
                              outer=C_BROWN, inner=C_BROWN_DARK)
    return "brown_spot"


def disease_insect(builder, leaves, rng):
    for leaf in leaves:
        if rng.random() < 0.80:
            # chewed margin: large irregular necrotic bites along one edge
            side = 1.0 if rng.random() < 0.5 else -1.0
            for _ in range(rng.randint(3, 6)):
                t = rng.uniform(0.20, 0.90)
                R.add_leaf_lesion(builder, leaf, t, 0.85 * side,
                                  rng.uniform(0.03, 0.055), 0.55,
                                  C_DEAD, C_BROWN_DARK, segments=14)
            # feeding holes near the midrib
            for _ in range(rng.randint(1, 3)):
                t = rng.uniform(0.30, 0.85)
                R.add_leaf_lesion(builder, leaf, t, rng.uniform(-0.2, 0.2),
                                  rng.uniform(0.018, 0.030), 0.30,
                                  C_BROWN_DARK, C_HOLE, segments=12)
            R.recolor_leaf(
                builder, leaf,
                lambda t, c: R.mix(c, C_HALO, max(0.0, (t - 0.72)) / 0.28 * 0.8),
            )
    return "insect"


HANDLERS = {
    "bacterial_blight": disease_bacterial_blight,
    "blast": disease_blast,
    "neck_blast": disease_neck_blast,
    "sheath_blight": disease_sheath_blight,
    "bacterial_streak": disease_bacterial_streak,
    "brown_spot": disease_brown_spot,
    "insect": disease_insect,
}


def add_neck_lesion(builder, stems, col, length=0.05):
    """Dark necrotic collar hugging the peduncle just below each panicle."""
    for stem in stems:
        if len(stem["path"]) < 2:
            continue
        top = stem["path"][-1]
        axis = (top - stem["path"][0])
        if axis.length < 1e-6:
            axis = UP.copy()
        axis.normalize()
        points = [top - axis * length, top - axis * (length * 0.55),
                  top - axis * (length * 0.18), top + axis * 0.002]
        radii = [0.0040, 0.0052, 0.0048, 0.0036]
        builder.tube(points, radii, 6, lambda i, j: col)


UP = Vector((0.0, 0.0, 1.0))


def build_disease(key, detail=1.8, hq=False, base_overrides=None,
                  post_process=None, high_fidelity=False,
                  decals=False, lesion_texture=None, rng_seed=None):
    cfg = R.make_config(**dict(BASE))
    cfg["detail"] = detail
    cfg["segments"] = cfg["segments"] + 2
    if base_overrides:
        for name, value in base_overrides.items():
            cfg[name] = value
    cfg["rng"] = BASE["rng"] + list(DISEASES).index(key) * 13
    if rng_seed is not None:
        cfg["rng"] = rng_seed
    builder, leaves, stats = R.build_plant(cfg, high_fidelity=high_fidelity)
    if decals and lesion_texture:
        builder.use_decals = True
        builder.lesion_texture = lesion_texture
    rng = random.Random(cfg["rng"] + 5)

    HANDLERS[key](builder, leaves, rng)

    if key in ("neck_blast", "insect"):
        # only the panicle turns sterile white (not the upper leaves)
        for start, end in stats.get("panicle_ranges", []):
            for i in range(start, end):
                builder.colors[i] = R.mix(builder.colors[i], C_WHITE_HEAD, 0.85)
        add_neck_lesion(builder, stats.get("stems", []), C_BROWN_DARK,
                        0.06 if key == "neck_blast" else 0.03)
    elif key == "sheath_blight":
        add_sheath_spots(builder, rng, stats.get("stems", []))
        R.bend_builder(builder, 12.0, 0.26, azimuth=120.0)
    elif key == "bacterial_blight":
        R.bend_builder(builder, 5.0, 0.30, azimuth=250.0)
    elif key == "blast":
        add_neck_lesion(builder, stats.get("stems", []), C_BROWN, 0.035)

    if key in ("blast", "brown_spot", "insect"):
        # 伴随症状：病叶叶尖先失水枯死
        for leaf in leaves:
            R.recolor_leaf(
                builder, leaf,
                lambda t, c: R.mix(c, C_DEAD, max(0.0, (t - 0.70)) / 0.30 * 0.85),
            )

    if post_process:
        post_process(key, builder, leaves, rng)

    if high_fidelity:
        for leaf in leaves:
            R.deform_leaf_lesions(builder, leaf)

    obj_name = f"Rice_{DISEASES[key]['cn']}"
    obj = R.builder_to_object(builder, obj_name, material_name=f"MAT_{key}", hq=hq)
    obj["disease"] = key
    obj["disease_cn"] = DISEASES[key]["cn"]
    obj["symptoms"] = DISEASES[key]["symptoms"]
    obj["colors"] = DISEASES[key]["colors"]
    return obj, stats


def add_sheath_spots(builder, rng, stems):
    """Oval sheath-blight blotches near the water line (lower culm)."""
    for stem in stems:
        path = stem["path"]
        if len(path) < 2:
            continue
        base, top = path[0], path[-1]
        height = stem["height"]
        for k in range(5):
            level = 0.025 + k * 0.045 + rng.uniform(-0.008, 0.008)
            t = min(1.0, level / max(0.05, height))
            point = base.lerp(top, t)
            angle = stem["azimuth"] + rng.uniform(-1.1, 1.1)
            R.add_sheath_lesion(
                builder,
                point,
                math.degrees(angle), level, 0.0082,
                C_BROWN, C_SHEATH_GRAY, size=0.018 + rng.uniform(-0.003, 0.006),
            )


def setup_studio():
    V.add_ground(size=2.5)
    V.setup_world((0.10, 0.12, 0.11), 0.55)
    V.add_sun(energy=4.2, angle_deg=2.0, rotation=(54.0, 8.0, 36.0))
    V.add_fill(energy=30.0, location=(2.4, -2.0, 2.0))


def render_views(obj, prefix, res=(900, 900), extra_base=False):
    points = V.mesh_world_points(obj, stride=2)
    views = [("front", (0.0, -1.0, 0.25)),
             ("iso", (0.85, -0.85, 0.55))]
    if extra_base:
        views.append(("base", (0.55, -0.85, 0.18)))
    views.append(("closeup", (0.55, -0.85, 0.30)))
    paths = []
    for label, direction in views:
        for cam in [o for o in bpy.context.scene.objects if o.type == "CAMERA"]:
            bpy.data.objects.remove(cam, do_unlink=True)
        if label in ("closeup", "base"):
            height = max(p.z for p in points)
            look_z = height * (0.24 if label == "base" else 0.58)
            look = Vector((0.0, 0.0, look_z))
            cam_data = bpy.data.cameras.new("PreviewCam")
            cam_data.lens = 85.0
            cam = bpy.data.objects.new("PreviewCam", cam_data)
            bpy.context.scene.collection.objects.link(cam)
            offset = Vector((0.24, -0.32, 0.10)) if label == "base" else Vector((0.32, -0.42, 0.16))
            cam.location = look + offset
            cam.rotation_euler = (look - cam.location).to_track_quat("-Z", "Y").to_euler()
            bpy.context.scene.camera = cam
        else:
            V.add_camera(points, direction, lens=58.0, res=res, margin=1.14)
        V.configure_eevee(bpy.context.scene, samples=32)
        path = os.path.join(PREVIEW, f"{prefix}_{label}.png")
        V.render_image(path, res=res)
        paths.append(path)
    return paths


def main():
    os.makedirs(OUT, exist_ok=True)
    os.makedirs(PREVIEW, exist_ok=True)
    os.makedirs(REPORT, exist_ok=True)
    report = {}
    for key, meta in DISEASES.items():
        R.reset_scene()
        setup_studio()
        obj, stats = build_disease(key)
        info = R.mesh_stats(obj)
        info.update({"disease": key, "disease_cn": meta["cn"],
                     "symptoms": meta["symptoms"], "colors": meta["colors"]})
        # leave a framed camera + render settings in the .blend
        points = V.mesh_world_points(obj, stride=2)
        V.add_camera(points, (0.85, -0.85, 0.55), lens=58.0, res=(900, 900), margin=1.12)
        V.configure_eevee(bpy.context.scene, samples=32)
        blend_path = os.path.join(OUT, f"rice_disease_{key}.blend")
        R.save_blend(blend_path)
        glb_path = os.path.join(OUT, f"rice_disease_{key}.glb")
        R.export_glb(glb_path, [obj])
        info.update({"blend": blend_path, "glb": glb_path,
                     "glb_bytes": os.path.getsize(glb_path)})
        info["previews"] = render_views(obj, key, extra_base=(key == "sheath_blight"))
        report[key] = info
        print("DISEASE_BUILT", json.dumps(info, ensure_ascii=False))
    with open(os.path.join(REPORT, "diseases.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)
    print("BUILD_DISEASES_DONE", len(report))


if __name__ == "__main__":
    main()
