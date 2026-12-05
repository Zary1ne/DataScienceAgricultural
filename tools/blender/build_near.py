"""Build mid-LOD 'near' rice stage models for the selected-plot camera.

detail=1.55: more leaf segments, extra tiller/leaf, thicker panicle (spindles),
target roughly 10-20k tris/plant, used only for the selected plot (140 plants).
"""

from __future__ import annotations

import json
import os
import sys

import bpy

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_stages as B
import rice_lib as R
import render_lib as V

ROOT = r"D:\AgriculturalTest"
OUT = os.path.join(ROOT, "assets", "blender", "rice_stages_near")
PREVIEW = os.path.join(OUT, "previews")
REPORT = os.path.join(ROOT, "assets", "blender", "reports")


def main():
    os.makedirs(OUT, exist_ok=True)
    os.makedirs(PREVIEW, exist_ok=True)
    os.makedirs(REPORT, exist_ok=True)
    report = {}
    for stage in B.STAGES:
        R.reset_scene()
        B.setup_studio()
        obj, _cards_obj, leaves, stats = B.build_stage(stage, 1.55)
        obj.name = f"Rice_{stage}_Near"
        obj["stage"] = stage
        obj["stage_cn"] = B.STAGE_CN[stage]
        obj["lod"] = "near"
        obj["triangles"] = stats["triangles"]
        info = R.mesh_stats(obj)
        info.update({"stage": stage, "lod": "near", "leaves": len(leaves)})

        points = V.mesh_world_points(obj, stride=2)
        V.add_camera(points, (0.85, -0.85, 0.55), lens=58.0, res=(900, 900), margin=1.12)
        V.configure_eevee(bpy.context.scene, samples=24)

        blend_path = os.path.join(OUT, f"rice_{stage}_near.blend")
        R.save_blend(blend_path)
        glb_path = os.path.join(OUT, f"rice_{stage}_near.glb")
        R.export_glb(glb_path, [obj])
        info.update({"blend": blend_path, "glb": glb_path,
                     "glb_bytes": os.path.getsize(glb_path)})
        if stage in ("tillering", "filling", "maturity"):
            info["previews"] = [
                V.render_image(os.path.join(PREVIEW, f"{stage}_near_iso.png"), res=(720, 720))
                for _ in [0]
            ]
        report[stage] = info
        print("NEAR_BUILT", json.dumps(info, ensure_ascii=False))
    with open(os.path.join(REPORT, "near.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)
    print("BUILD_NEAR_DONE", len(report))


if __name__ == "__main__":
    main()
