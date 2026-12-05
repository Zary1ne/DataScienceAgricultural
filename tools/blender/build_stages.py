"""Build the 7 rice growth-stage models (field + detail LOD) and previews.

Usage (headless):
  blender -b -P build_stages.py -- [--stages tillering,maturity] [--no-render]
Environment fallback: RICE_STAGES=tillering,maturity  RICE_ENGINE=WORKBENCH|EEVEE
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
OUT = os.path.join(ROOT, "assets", "blender", "rice_stages")
PREVIEW = os.path.join(OUT, "previews")
REPORT = os.path.join(ROOT, "assets", "blender", "reports")

STAGES = ["germination", "seedling", "tillering", "jointing", "heading", "filling", "maturity"]

STAGE_CN = {
    "germination": "发芽期",
    "seedling": "幼苗期",
    "tillering": "分蘖期",
    "jointing": "拔节期",
    "heading": "抽穗期",
    "filling": "灌浆期",
    "maturity": "成熟期",
}

PANICLE_GREEN = {"length": 0.16, "grains": 24, "branches": 5, "upright": 70,
                 "droop": 40, "grain_color": "#a9b552", "grain_tip": "#8fa044"}
PANICLE_FILL = {"length": 0.19, "grains": 32, "branches": 5, "upright": 52,
                "droop": 75, "grain_color": "#cdc25c", "grain_tip": "#b3a94a"}
PANICLE_RIPE = {"length": 0.20, "grains": 40, "branches": 5, "upright": 30,
                "droop": 100, "grain_color": "#dcb84c", "grain_tip": "#c79c35"}

CONFIGS = {
    "germination": R.make_config(
        name="rice_germination", height=0.045, tiller_count=1, leaf_count=2,
        leaf_len=0.030, leaf_width=0.005, leaf_alpha=76, leaf_droop=14,
        leaf_bend=14, segments=4, stem_radius=0.0016, sheath=0.15,
        seed={"length": 0.010, "shoot": 0.028},
        colors={"leaf_base": "#8fae48", "leaf_tip": "#c2d472",
                "stem": "#9ab04e", "stem_dark": "#7a9440",
                "sheath": "#bcc472", "seed": "#b08a48", "seed_dark": "#8a6630"},
        rng=11,
    ),
    "seedling": R.make_config(
        name="rice_seedling", height=0.115, tiller_count=1, leaf_count=5,
        leaf_len=0.15, leaf_width=0.011, leaf_alpha=62, leaf_droop=30,
        leaf_bend=10, segments=6, stem_radius=0.0022, sheath=0.30,
        colors={"leaf_base": "#6aa03e", "leaf_tip": "#9cc95c",
                "stem": "#7fa044", "stem_dark": "#62853a",
                "sheath": "#9cb25a"},
        rng=21,
    ),
    "tillering": R.make_config(
        name="rice_tillering", height=0.30, tiller_count=3, leaf_count=5,
        leaf_len=0.31, leaf_width=0.020, leaf_alpha=55, leaf_droop=36,
        leaf_bend=9, segments=5, stem_radius=0.0030, sheath=0.45,
        colors={"leaf_base": "#4f8a37", "leaf_tip": "#74ab48",
                "stem": "#6a8a3a", "stem_dark": "#4f6b2b",
                "sheath": "#83984a"},
        rng=31,
    ),
    "jointing": R.make_config(
        name="rice_jointing", height=0.48, tiller_count=3, leaf_count=5,
        leaf_len=0.37, leaf_width=0.021, leaf_alpha=58, leaf_droop=34,
        leaf_bend=8, segments=5, stem_radius=0.0034, sheath=0.45,
        colors={"leaf_base": "#4a8434", "leaf_tip": "#71a244",
                "stem": "#6d8c3c", "stem_dark": "#506d2c",
                "sheath": "#879c4a"},
        rng=41,
    ),
    "heading": R.make_config(
        name="rice_heading", height=0.64, tiller_count=3, leaf_count=5,
        leaf_len=0.35, leaf_width=0.020, leaf_alpha=60, leaf_droop=32,
        leaf_bend=8, segments=5, stem_radius=0.0036, sheath=0.42,
        panicle=dict(PANICLE_GREEN),
        colors={"leaf_base": "#4a8434", "leaf_tip": "#78983c",
                "stem": "#6d8c3c", "stem_dark": "#506d2c",
                "sheath": "#879c4a", "panicle": "#8fae4a"},
        rng=51,
    ),
    "filling": R.make_config(
        name="rice_filling", height=0.75, tiller_count=3, leaf_count=5,
        leaf_len=0.33, leaf_width=0.019, leaf_alpha=58, leaf_droop=34,
        leaf_bend=8, segments=5, stem_radius=0.0036, sheath=0.40,
        panicle=dict(PANICLE_FILL),
        colors={"leaf_base": "#628c36", "leaf_tip": "#9a9a44",
                "stem": "#7e8c3c", "stem_dark": "#5c7030",
                "sheath": "#99a04e", "panicle": "#b8ae52"},
        rng=61,
    ),
    "maturity": R.make_config(
        name="rice_maturity", height=0.82, tiller_count=3, leaf_count=5,
        leaf_len=0.31, leaf_width=0.018, leaf_alpha=54, leaf_droop=40,
        leaf_bend=9, segments=5, stem_radius=0.0035, sheath=0.38,
        panicle=dict(PANICLE_RIPE),
        colors={"leaf_base": "#9a9440", "leaf_tip": "#c8a84e",
                "stem": "#a89848", "stem_dark": "#847432",
                "sheath": "#b0a04c", "panicle": "#cdb45c"},
        rng=71,
    ),
}


def build_stage(stage: str, detail: float):
    cfg = dict(CONFIGS[stage])
    cfg["detail"] = detail
    if detail > 1.5:
        cfg["tiller_count"] = cfg["tiller_count"] + 2
        cfg["leaf_count"] = cfg["leaf_count"] + 1
        cfg["segments"] = cfg["segments"] + 2
        if cfg.get("panicle"):
            cfg["panicle"] = dict(cfg["panicle"])
            cfg["panicle"]["grains"] = cfg["panicle"].get("grains", 12) * 2
            cfg["panicle"]["branches"] = cfg["panicle"].get("branches", 4) + 2
        cfg["rng"] = cfg["rng"] + 17
    card_mode = detail <= 1.5 and bool(cfg.get("panicle"))
    builder, leaves, stats = R.build_plant(cfg, card_mode=card_mode)
    name = f"Rice_{stage}" + ("_Detail" if detail > 1.5 else "")
    obj = R.builder_to_object(builder, name, material_name=f"MAT_{stage}")
    obj["stage"] = stage
    obj["stage_cn"] = STAGE_CN[stage]
    obj["triangles"] = stats["triangles"]

    cards_obj = None
    if card_mode and stats.get("panicle_anchors"):
        texture = os.path.join(ROOT, "assets", "blender", "rice_panicles", f"{stage}.png")
        cards_obj = R.build_panicle_cards(
            stats["panicle_anchors"], texture, f"Rice_{stage}_PanicleCards"
        )
        cards_obj["stage"] = stage
        cards_obj["lod"] = "card"
        cards_obj["texture"] = texture
    return obj, cards_obj, leaves, stats


def setup_studio():
    V.add_ground()
    V.setup_world((0.11, 0.13, 0.12), 0.55)
    V.add_sun(energy=4.2, angle_deg=2.0, rotation=(54.0, 8.0, 36.0))
    V.add_fill(energy=35.0, location=(2.6, -2.2, 2.2))


def render_views(obj, prefix, res=(720, 720), engine="WORKBENCH"):
    points = V.mesh_world_points(obj, stride=2)
    views = [
        ("front", (0.0, -1.0, 0.22)),
        ("side", (1.0, 0.0, 0.22)),
        ("iso", (0.85, -0.85, 0.55)),
    ]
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
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    cfg_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "job_stages.json")
    job = {}
    if os.path.isfile(cfg_path):
        with open(cfg_path, "r", encoding="utf-8") as fh:
            job = json.load(fh)
    only = list(job.get("stages") or [])
    render = job.get("render", True)
    for i, arg in enumerate(argv):
        if arg == "--stages" and i + 1 < len(argv):
            only = [s.strip() for s in argv[i + 1].split(",") if s.strip()]
        if arg == "--no-render":
            render = False
    stages = only or STAGES
    engine = job.get("engine", "WORKBENCH")
    res = tuple(job.get("res", [720, 720]))
    os.makedirs(OUT, exist_ok=True)
    os.makedirs(PREVIEW, exist_ok=True)
    os.makedirs(REPORT, exist_ok=True)
    report = {}
    for stage in stages:
        for detail, suffix in ((1.0, ""), (2.2, "_detail")):
            R.reset_scene()
            setup_studio()
            obj, cards_obj, leaves, stats = build_stage(stage, detail)
            info = R.mesh_stats(obj)
            info.update({"stage": stage, "detail": detail, "leaves": len(leaves)})
            if cards_obj:
                info["card_object"] = cards_obj.name
            blend_path = os.path.join(OUT, f"rice_{stage}{suffix}.blend")
            R.save_blend(blend_path)
            glb_path = os.path.join(OUT, f"rice_{stage}{suffix}.glb")
            R.export_glb(glb_path, [obj])
            info["blend"] = blend_path
            info["glb"] = glb_path
            info["glb_bytes"] = os.path.getsize(glb_path)
            if cards_obj:
                cards_path = os.path.join(OUT, f"rice_{stage}_panicles.glb")
                R.export_glb(cards_path, [cards_obj], texcoords=True)
                info["cards_glb"] = cards_path
                info["cards_glb_bytes"] = os.path.getsize(cards_path)
            if render and suffix:
                # 预览展示 detail 模型（3D 稻穗）；野外 LOD 的稻穗卡片不用于近看
                paths = render_views(obj, stage, res=res, engine=engine)
                info["previews"] = paths
            report[f"{stage}{suffix}"] = info
            print("STAGE_BUILT", json.dumps(info, ensure_ascii=False))
    with open(os.path.join(REPORT, "stages.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)
    print("BUILD_STAGES_DONE", len(report))


if __name__ == "__main__":
    main()
