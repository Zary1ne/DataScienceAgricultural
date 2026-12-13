"""用 PBR 图集重建全部水稻模型（生育期 / 环境胁迫 / 病害）。

只导出 GLB，不渲染预览。输出直接写入前端 public/models/rice，
病斑模型额外写入 assets/blender/rice_diseases。

用法（headless）：
  blender -b -P tools/blender/build_textured.py
"""

from __future__ import annotations

import os
import sys

import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import build_diseases as BD  # noqa: E402
import build_stages as BS  # noqa: E402
import build_stress as BSTR  # noqa: E402
import rice_lib as R  # noqa: E402

ROOT = r"D:\AgriculturalTest"
PUBLIC = os.path.join(
    ROOT, "AgriculturalTesting", "agri-twin-demo", "frontend", "public", "models", "rice"
)
DISEASE_OUT = os.path.join(ROOT, "assets", "blender", "rice_diseases")


def export(obj, path):
    R.export_glb(path, [obj], texcoords=True)
    return os.path.getsize(path)


def build_stage_lods():
    report = {}
    for stage in BS.STAGES:
        # 前端 riceModelCatalog 约定：stages_near 目录里仍然是 <stage>.glb
        for detail, subdir, high in (
            (1.0, "stages", False),
            (1.55, "stages_near", False),
            (2.2, "stages_detail", True),
        ):
            R.reset_scene()
            cfg = dict(BS.CONFIGS[stage])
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
            builder, _leaves, stats = R.build_plant(cfg, card_mode=card_mode)
            R.set_atlas_quality(high)
            name = f"Rice_{stage}" + ("_Detail" if detail > 2 else
                                       ("_Near" if detail > 1.5 else ""))
            obj = R.builder_to_object(builder, name, material_name=f"MAT_{stage}")
            obj["stage"] = stage
            obj["triangles"] = stats["triangles"]
            filename = f"{stage}.glb"
            target = os.path.join(PUBLIC, subdir, filename)
            size = export(obj, target)
            report[f"{stage}_{subdir}"] = {"glb": target, "bytes": size}
            print("TEXTURED", subdir, stage, size, flush=True)
    return report


def build_stress_lods():
    report = {}
    for key, cfg in BSTR.STRESS.items():
        for detail, subdir, suffix, high in (
            (1.0, "stress", "", False),
            (1.9, "stress_near", "", False),
        ):
            R.reset_scene()
            config = R.make_config(**dict(cfg))
            config["detail"] = detail
            config["name"] = f"rice_stress_{key}"
            config["rng"] = cfg["rng"] + (7 if detail > 1.5 else 0)
            if detail > 1.5:
                config["tiller_count"] = cfg["tiller_count"] + 1
                config["leaf_count"] = cfg["leaf_count"] + 1
                config["segments"] = config["segments"] + 2
            card_mode = detail <= 1.5 and bool(config.get("panicle"))
            builder, leaves, _stats = R.build_plant(config, card_mode=card_mode)
            BSTR.apply_stress(key, builder, leaves)
            R.set_atlas_quality(high)
            name = f"Rice_Stress_{key}" + ("_Near" if detail > 1.5 else "")
            obj = R.builder_to_object(builder, name, material_name=f"MAT_stress_{key}")
            obj["stress"] = key
            target = os.path.join(PUBLIC, subdir, f"{key}{suffix}.glb")
            size = export(obj, target)
            report[f"{key}_{subdir}"] = {"glb": target, "bytes": size}
            print("TEXTURED", subdir, key, size, flush=True)
    return report


def build_disease_models():
    report = {}
    for key in BD.DISEASES:
        R.reset_scene()
        R.set_atlas_quality(True)
        obj, _stats = BD.build_disease(key, detail=1.8)
        target = os.path.join(DISEASE_OUT, f"rice_disease_{key}.glb")
        size = export(obj, target)
        report[key] = {"glb": target, "bytes": size}
        print("TEXTURED disease", key, size, flush=True)
    return report


def main():
    os.makedirs(PUBLIC, exist_ok=True)
    report = {}
    report.update(build_stage_lods())
    report.update(build_stress_lods())
    report.update(build_disease_models())
    print("BUILD_TEXTURED_DONE", len(report))


if __name__ == "__main__":
    main()
