"""把项目里用到的水稻模型导出成可直接用 Blender 打开的 .blend 展示文件。

每个文件都已配置好：图集材质（贴图已打包进 .blend）、太阳光 + 补光 + 环境光、
自动取景相机、EEVEE 渲染设置，打开即可旋转演示或直接出图。

输出（assets/blender/showcase/）：
  rice_stage_<stage>.blend     7 个生育期
  rice_stress_<key>.blend      6 个环境胁迫
  rice_disease_<key>.blend     7 个病害

用法：blender -b -P tools/blender/build_showcase_blend.py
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
import render_lib as V  # noqa: E402
import rice_lib as R  # noqa: E402

ROOT = r"D:\AgriculturalTest"
OUT = os.path.join(ROOT, "assets", "blender", "showcase")


def setup_studio():
    V.add_ground(size=2.6)
    V.setup_world((0.11, 0.13, 0.12), 0.55)
    V.add_sun(energy=4.2, angle_deg=2.0, rotation=(54.0, 8.0, 36.0))
    V.add_fill(energy=35.0, location=(2.6, -2.2, 2.2))


def _make_multiply(nodes):
    """返回 (节点, 输入A, 输入B, 输出)；兼容新旧 Mix 节点。"""
    try:
        mix = nodes.new("ShaderNodeMixRGB")
        mix.blend_type = "MULTIPLY"
        mix.inputs["Fac"].default_value = 1.0
        return mix, mix.inputs["Color1"], mix.inputs["Color2"], mix.outputs["Color"]
    except Exception:
        mix = nodes.new("ShaderNodeMix")
        mix.data_type = "RGBA"
        mix.blend_type = "MULTIPLY"
        mix.inputs[0].default_value = 1.0
        return mix, mix.inputs[6], mix.inputs[7], mix.outputs[2]


def apply_vertex_color(obj):
    """图集底色只是中性明度图，颜色由顶点色决定，这里把两者相乘后接 Base Color。"""
    for mat in obj.data.materials:
        if not mat or not mat.use_nodes:
            continue
        nodes = mat.node_tree.nodes
        links = mat.node_tree.links
        bsdf = nodes.get("Principled BSDF")
        if not bsdf:
            continue
        base_input = bsdf.inputs["Base Color"]
        if not base_input.is_linked:
            continue
        source = base_input.links[0].from_socket
        attr = nodes.new("ShaderNodeVertexColor")
        attr.layer_name = "Col"
        attr.location = (source.node.location.x - 200, source.node.location.y - 300)
        mix, in_a, in_b, out = _make_multiply(nodes)
        mix.location = (source.node.location.x + 200, source.node.location.y)
        links.new(source, in_a)
        links.new(attr.outputs["Color"], in_b)
        links.new(out, base_input)


def frame_and_finish(obj, path):
    apply_vertex_color(obj)
    points = V.mesh_world_points(obj, stride=2)
    V.add_camera(points, (0.78, -0.78, 0.42), lens=58.0, res=(1100, 1100),
                 margin=1.16)
    scene = bpy.context.scene
    V.configure_eevee(scene, samples=64)
    scene.render.resolution_x = 1100
    scene.render.resolution_y = 1100
    # 打开文件时默认进入材质预览，直接看到贴图
    try:
        for screen in bpy.data.screens:
            for area in screen.areas:
                for space in area.spaces:
                    if space.type == "VIEW_3D":
                        space.shading.type = "MATERIAL"
    except Exception:
        pass
    try:
        bpy.ops.file.pack_all()
    except Exception as exc:  # 贴图仍在磁盘上，不影响打开
        print("PACK_WARN", exc, flush=True)
    R.save_blend(path)
    return os.path.getsize(path)


def build_stage_blends():
    for stage in BS.STAGES:
        R.reset_scene()
        setup_studio()
        cfg = dict(BS.CONFIGS[stage])
        cfg["detail"] = 1.55
        cfg["tiller_count"] = cfg["tiller_count"] + 1
        cfg["leaf_count"] = cfg["leaf_count"] + 1
        if cfg.get("panicle"):
            cfg["panicle"] = dict(cfg["panicle"])
            cfg["panicle"]["grains"] = int(cfg["panicle"].get("grains", 12) * 1.6)
            cfg["panicle"]["branches"] = cfg["panicle"].get("branches", 4) + 1
        R.set_atlas_quality(True)
        builder, _leaves, stats = R.build_plant(cfg, card_mode=False)
        obj = R.builder_to_object(builder, f"Rice_Stage_{stage}",
                                  material_name=f"MAT_{stage}")
        obj["stage"] = stage
        obj["triangles"] = stats["triangles"]
        path = os.path.join(OUT, f"rice_stage_{stage}.blend")
        size = frame_and_finish(obj, path)
        print("BLEND", "stage", stage, size, flush=True)


def build_stress_blends():
    for key, cfg in BSTR.STRESS.items():
        R.reset_scene()
        setup_studio()
        config = R.make_config(**dict(cfg))
        config["detail"] = 1.9
        config["name"] = f"rice_stress_{key}"
        config["tiller_count"] = cfg["tiller_count"] + 1
        config["leaf_count"] = cfg["leaf_count"] + 1
        config["segments"] = cfg["segments"] + 2
        R.set_atlas_quality(True)
        builder, leaves, _stats = R.build_plant(config, card_mode=False)
        BSTR.apply_stress(key, builder, leaves)
        obj = R.builder_to_object(builder, f"Rice_Stress_{key}",
                                  material_name=f"MAT_stress_{key}")
        obj["stress"] = key
        obj["stress_cn"] = BSTR.STRESS_CN[key]
        path = os.path.join(OUT, f"rice_stress_{key}.blend")
        size = frame_and_finish(obj, path)
        print("BLEND", "stress", key, size, flush=True)


def build_disease_blends():
    for key in BD.DISEASES:
        R.reset_scene()
        setup_studio()
        R.set_atlas_quality(True)
        # 病斑是靠逐顶点染色画到叶面上的，默认段数太粗会把斑点漏掉
        obj, _stats = BD.build_disease(
            key, detail=1.8, base_overrides={"segments": 14}
        )
        path = os.path.join(OUT, f"rice_disease_{key}.blend")
        size = frame_and_finish(obj, path)
        print("BLEND", "disease", key, size, flush=True)


def main():
    os.makedirs(OUT, exist_ok=True)
    build_stage_blends()
    build_stress_blends()
    build_disease_blends()
    total = len([f for f in os.listdir(OUT) if f.endswith(".blend")])
    print("BLEND_SHOWCASE_DONE", total, OUT, flush=True)


if __name__ == "__main__":
    main()
