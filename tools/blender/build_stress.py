"""Build 6 environment-stress rice models (whole plant) + previews.

drought / waterlogging / cold / heat / shade / lodging
"""

from __future__ import annotations

import json
import os
import sys

import bpy

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import rice_lib as R
import render_lib as V

ROOT = r"D:\AgriculturalTest"
OUT = os.path.join(ROOT, "assets", "blender", "rice_stress")
PREVIEW = os.path.join(OUT, "previews")
REPORT = os.path.join(ROOT, "assets", "blender", "reports")

STRESS_CN = {
    "drought": "干旱缺水",
    "waterlogging": "涝害积水",
    "cold": "低温冷害",
    "heat": "高温热害",
    "shade": "寡照徒长",
    "lodging": "倒伏",
}

STRESS = {
    "drought": dict(
        height=0.55, tiller_count=2, leaf_count=5, leaf_len=0.30,
        leaf_width=0.013, leaf_alpha=46, leaf_droop=52, leaf_fold=0.5,
        segments=5, stem_radius=0.0030, sheath=0.40,
        panicle={"length": 0.14, "grains": 12, "branches": 4, "upright": 52,
                 "droop": 55, "grain_color": "#bdae72", "grain_tip": "#9d8c52"},
        colors={"leaf_base": "#6f7f3e", "leaf_tip": "#a8943c",
                "stem": "#7a7f3e", "stem_dark": "#5f6430",
                "sheath": "#8a8a48", "panicle": "#a89450",
                "grain": "#bdae72", "grain_tip": "#9d8c52"},
        rng=101,
    ),
    "waterlogging": dict(
        height=0.62, tiller_count=3, leaf_count=5, leaf_len=0.34,
        leaf_width=0.017, leaf_alpha=50, leaf_droop=45, leaf_fold=0.28,
        segments=5, stem_radius=0.0031, sheath=0.45,
        panicle={"length": 0.16, "grains": 16, "branches": 4, "upright": 62,
                 "droop": 50, "grain_color": "#b8b078", "grain_tip": "#9c9460"},
        colors={"leaf_base": "#6a8a3a", "leaf_tip": "#a8a848",
                "stem": "#7f8a44", "stem_dark": "#647030",
                "sheath": "#8c9648", "panicle": "#a8a460",
                "grain": "#b8b078", "grain_tip": "#9c9460"},
        rng=102,
    ),
    "cold": dict(
        height=0.40, tiller_count=2, leaf_count=5, leaf_len=0.25,
        leaf_width=0.014, leaf_alpha=55, leaf_droop=35, leaf_fold=0.28,
        segments=5, stem_radius=0.0028, sheath=0.42,
        panicle={"length": 0.12, "grains": 10, "branches": 4, "upright": 58,
                 "droop": 40, "grain_color": "#c0c09a", "grain_tip": "#a0a078"},
        colors={"leaf_base": "#6a8a44", "leaf_tip": "#8a5a62",
                "stem": "#6f7f44", "stem_dark": "#58683a",
                "sheath": "#7f8a4c", "panicle": "#8a9a54",
                "grain": "#c0c09a", "grain_tip": "#a0a078"},
        rng=103,
    ),
    "heat": dict(
        height=0.58, tiller_count=2, leaf_count=5, leaf_len=0.32,
        leaf_width=0.014, leaf_alpha=50, leaf_droop=45, leaf_fold=0.4,
        segments=5, stem_radius=0.0030, sheath=0.42,
        panicle={"length": 0.15, "grains": 12, "branches": 4, "upright": 56,
                 "droop": 55, "grain_color": "#d8d0a8", "grain_tip": "#b8ae84"},
        colors={"leaf_base": "#6a8438", "leaf_tip": "#cbbf8a",
                "stem": "#7a8a44", "stem_dark": "#5f6c34",
                "sheath": "#8a9448", "panicle": "#b0a878",
                "grain": "#d8d0a8", "grain_tip": "#b8ae84"},
        rng=104,
    ),
    "shade": dict(
        height=0.85, tiller_count=3, leaf_count=5, leaf_len=0.36,
        leaf_width=0.012, leaf_alpha=70, leaf_droop=30, leaf_fold=0.18,
        segments=5, stem_radius=0.0022, sheath=0.45,
        panicle={"length": 0.15, "grains": 10, "branches": 4, "upright": 66,
                 "droop": 45, "grain_color": "#c8c888", "grain_tip": "#aaa868"},
        colors={"leaf_base": "#a8b84e", "leaf_tip": "#c8d27a",
                "stem": "#b0b85a", "stem_dark": "#8f9848",
                "sheath": "#b8bd68", "panicle": "#b8c070",
                "grain": "#c8c888", "grain_tip": "#aaa868"},
        rng=105,
    ),
    "lodging": dict(
        height=0.82, tiller_count=3, leaf_count=5, leaf_len=0.31,
        leaf_width=0.018, leaf_alpha=54, leaf_droop=40, leaf_fold=0.2,
        segments=5, stem_radius=0.0035, sheath=0.38,
        panicle={"length": 0.20, "grains": 36, "branches": 5, "upright": 58,
                 "droop": 95, "grain_color": "#dcb84c", "grain_tip": "#c79c35"},
        colors={"leaf_base": "#9a9440", "leaf_tip": "#c8a84e",
                "stem": "#a89848", "stem_dark": "#847432",
                "sheath": "#b0a04c", "panicle": "#cdb45c"},
        rng=106,
    ),
}

C_BROWN = R.hex_lin("#7a5a2a")
C_DRY = R.hex_lin("#b89a4a")
C_YELLOW = R.hex_lin("#c9bf62")
C_PURPLE = R.hex_lin("#7c3f56")
C_SCORCH = R.hex_lin("#d9cba0")


def apply_stress(key, builder, leaves):
    if key == "drought":
        for leaf in leaves:
            if leaf.index <= 1:
                R.recolor_leaf(builder, leaf, lambda t, c: R.mix(c, C_DRY, 0.55 + 0.35 * t))
            else:
                R.recolor_leaf(builder, leaf, lambda t, c: R.mix(c, C_BROWN, max(0.0, (t - 0.62)) * 1.9))
        R.bend_builder(builder, 9.0, 0.24, azimuth=40.0)
    elif key == "waterlogging":
        for leaf in leaves:
            amount = 0.72 if leaf.index <= 1 else 0.34
            R.recolor_leaf(builder, leaf, lambda t, c, a=amount: R.mix(c, C_YELLOW, a * (0.45 + 0.55 * t)))
        R.bend_builder(builder, 6.0, 0.28, azimuth=200.0)
    elif key == "cold":
        for leaf in leaves:
            amount = 0.65 if leaf.index <= 1 else 0.4
            R.recolor_leaf(
                builder, leaf,
                lambda t, c, a=amount: R.mix(c, C_PURPLE, max(0.0, (t - 0.52)) / 0.48 * a),
            )
        R.recolor_plant(builder, lambda z, c: R.mix(c, C_PURPLE, 0.16 * max(0.0, 0.45 - z) / 0.45))
    elif key == "heat":
        for leaf in leaves:
            R.recolor_leaf(
                builder, leaf,
                lambda t, c: R.mix(c, C_SCORCH, max(0.0, (t - 0.45)) / 0.55 * 0.9),
            )
        R.recolor_plant(builder, lambda z, c: R.mix(c, C_SCORCH, 0.12 if z > 0.5 else 0.0))
    elif key == "shade":
        for leaf in leaves:
            R.recolor_leaf(builder, leaf, lambda t, c: R.mix(c, C_YELLOW, 0.12 * (1.0 - t)))
    elif key == "lodging":
        for leaf in leaves:
            if leaf.index <= 1:
                R.recolor_leaf(builder, leaf, lambda t, c: R.mix(c, C_BROWN, 0.35 * t))
        R.bend_builder(builder, 68.0, 0.34, azimuth=35.0)


def setup_studio():
    V.add_ground()
    V.setup_world((0.11, 0.13, 0.12), 0.55)
    V.add_sun(energy=4.2, angle_deg=2.0, rotation=(54.0, 8.0, 36.0))
    V.add_fill(energy=35.0, location=(2.6, -2.2, 2.2))


def render_views(obj, prefix, res=(820, 820), engine="EEVEE"):
    points = V.mesh_world_points(obj, stride=2)
    views = [("front", (0.0, -1.0, 0.24)), ("side", (1.0, 0.0, 0.24)),
             ("iso", (0.85, -0.85, 0.55))]
    paths = []
    for label, direction in views:
        for cam in [o for o in bpy.context.scene.objects if o.type == "CAMERA"]:
            bpy.data.objects.remove(cam, do_unlink=True)
        V.add_camera(points, direction, lens=58.0, res=res, margin=1.14)
        path = os.path.join(PREVIEW, f"{prefix}_{label}.png")
        if engine == "WORKBENCH":
            V.configure_workbench(bpy.context.scene)
        else:
            V.configure_eevee(bpy.context.scene, samples=24)
        V.render_image(path, res=res)
        paths.append(path)
    return paths


def main():
    os.makedirs(OUT, exist_ok=True)
    os.makedirs(PREVIEW, exist_ok=True)
    os.makedirs(REPORT, exist_ok=True)
    report = {}
    for key, cfg in STRESS.items():
        for detail, suffix in ((1.0, ""), (1.9, "_detail")):
            R.reset_scene()
            setup_studio()
            config = R.make_config(**dict(cfg))
            config["detail"] = detail
            config["name"] = f"rice_stress_{key}"
            config["rng"] = cfg["rng"] + (7 if detail > 1.5 else 0)
            if detail > 1.5:
                config["tiller_count"] = cfg["tiller_count"] + 1
                config["leaf_count"] = cfg["leaf_count"] + 1
                config["segments"] = cfg["segments"] + 2
            card_mode = detail <= 1.5 and bool(config.get("panicle"))
            builder, leaves, stats = R.build_plant(config, card_mode=card_mode)
            apply_stress(key, builder, leaves)
            name = f"Rice_Stress_{key}" + ("_Detail" if detail > 1.5 else "")
            obj = R.builder_to_object(builder, name, material_name=f"MAT_stress_{key}")
            obj["stress"] = key
            obj["stress_cn"] = STRESS_CN[key]

            cards_obj = None
            if card_mode and stats.get("panicle_anchors"):
                texture = os.path.join(ROOT, "assets", "blender", "rice_panicles",
                                       f"{key}.png")
                cards_obj = R.build_panicle_cards(
                    stats["panicle_anchors"], texture,
                    f"Rice_Stress_{key}_PanicleCards"
                )
                cards_obj["stress"] = key
                cards_obj["lod"] = "card"

            info = R.mesh_stats(obj)
            info.update({"stress": key, "detail": detail})
            blend_path = os.path.join(OUT, f"rice_stress_{key}{suffix}.blend")
            R.save_blend(blend_path)
            glb_path = os.path.join(OUT, f"rice_stress_{key}{suffix}.glb")
            R.export_glb(glb_path, [obj])
            info.update({"blend": blend_path, "glb": glb_path,
                         "glb_bytes": os.path.getsize(glb_path)})
            if cards_obj:
                cards_path = os.path.join(OUT, f"rice_stress_{key}_panicles.glb")
                R.export_glb(cards_path, [cards_obj], texcoords=True)
                info["cards_glb"] = cards_path
                info["cards_glb_bytes"] = os.path.getsize(cards_path)
            if suffix:
                # 预览展示 detail 模型（3D 稻穗），野外 LOD 用卡片
                info["previews"] = render_views(obj, key)
            report[f"{key}{suffix}"] = info
            print("STRESS_BUILT", json.dumps(info, ensure_ascii=False))
    with open(os.path.join(REPORT, "stress.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)
    print("BUILD_STRESS_DONE", len(report))


if __name__ == "__main__":
    main()
