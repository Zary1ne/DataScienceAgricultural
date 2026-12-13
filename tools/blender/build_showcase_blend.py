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

import math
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
HDRI = os.path.join(ROOT, "assets", "blender", "studio_1k.hdr")


def setup_studio():
    V.add_ground(size=1.9)
    setup_hdri_world()
    V.add_sun(energy=2.6, angle_deg=3.0, rotation=(52.0, 6.0, 38.0))
    V.add_fill(energy=22.0, location=(2.6, -2.2, 2.2))


def setup_hdri_world(strength=0.42):
    """真实 HDRI 环境光：既有环境反射，也直接当背景。"""
    world = bpy.data.worlds.new("HDRIWorld")
    bpy.context.scene.world = world
    world.use_nodes = True
    nodes = world.node_tree.nodes
    links = world.node_tree.links
    background = nodes.get("Background")
    if os.path.exists(HDRI):
        env = nodes.new("ShaderNodeTexEnvironment")
        env.location = (-420, 200)
        env.image = bpy.data.images.load(HDRI, check_existing=True)
        links.new(env.outputs["Color"], background.inputs["Color"])
    else:
        background.inputs["Color"].default_value = (0.11, 0.13, 0.12, 1.0)
    background.inputs["Strength"].default_value = strength
    bpy.context.scene.render.film_transparent = False


def setup_sky_world(strength=0.18):
    """备用：Nishita 物理天空（强光容易过曝，默认不启用）。"""
    world = bpy.data.worlds.new("SkyWorld")
    bpy.context.scene.world = world
    world.use_nodes = True
    nodes = world.node_tree.nodes
    links = world.node_tree.links
    background = nodes.get("Background")
    sky = nodes.new("ShaderNodeTexSky")
    sky.location = (-320, 180)
    try:
        sky.sky_type = "NISHITA"
        sky.sun_elevation = math.radians(42.0)
        sky.sun_rotation = math.radians(122.0)
        sky.altitude = 200.0
        sky.air_density = 1.1
        sky.dust_density = 1.8
        sky.sun_disc = False
    except Exception:
        pass
    links.new(sky.outputs["Color"], background.inputs["Color"])
    background.inputs["Strength"].default_value = strength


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


def apply_material(obj):
    """顶点色 × 图集细节 → 底色；再补叶肉透光、SSS 与绒毛高光。"""
    for mat in obj.data.materials:
        if not mat or not mat.use_nodes:
            continue
        nodes = mat.node_tree.nodes
        links = mat.node_tree.links
        if any(node.type == "BSDF_TRANSPARENT" for node in nodes):
            continue  # 病斑贴花材质自带 alpha 混合，不参与改写
        bsdf = nodes.get("Principled BSDF")
        if not bsdf:
            continue
        base_input = bsdf.inputs["Base Color"]
        color_socket = None
        if base_input.is_linked:
            source = base_input.links[0].from_socket
            attr = nodes.new("ShaderNodeVertexColor")
            attr.layer_name = "Col"
            attr.location = (source.node.location.x - 200,
                             source.node.location.y - 300)
            mix, in_a, in_b, out = _make_multiply(nodes)
            mix.location = (source.node.location.x + 200, source.node.location.y)
            links.new(source, in_a)
            links.new(attr.outputs["Color"], in_b)
            links.new(out, base_input)
            color_socket = out

        for name, value in (("Subsurface Weight", 0.12),
                            ("Subsurface Scale", 0.02),
                            ("Sheen Weight", 0.06),
                            ("Specular IOR Level", 0.42)):
            try:
                bsdf.inputs[name].default_value = value
            except Exception:
                pass
        try:
            bsdf.inputs["Subsurface Radius"].default_value = (0.9, 0.5, 0.18)
        except Exception:
            pass

        # 叶片透光：逆光时叶脉会透出光，是"像照片"的关键
        output = next((n for n in nodes if n.type == "OUTPUT_MATERIAL"), None)
        if not output or not output.inputs["Surface"].is_linked:
            continue
        surface = output.inputs["Surface"].links[0].from_socket
        try:
            translucent = nodes.new("ShaderNodeBsdfTranslucent")
            translucent.location = (surface.node.location.x + 120,
                                    surface.node.location.y - 320)
            if color_socket:
                links.new(color_socket, translucent.inputs["Color"])
            blend = nodes.new("ShaderNodeMixShader")
            blend.location = (surface.node.location.x + 360,
                              surface.node.location.y)
            blend.inputs["Fac"].default_value = 0.05
            links.new(surface, blend.inputs[1])
            links.new(translucent.outputs["BSDF"], blend.inputs[2])
            links.new(blend.outputs["Shader"], output.inputs["Surface"])
        except Exception:
            pass


def render_polish(scene, cam, focus_obj):
    """接触阴影/AO + 微距景深，让叶腋有暗部、画面像实拍。"""
    eevee = scene.eevee

    def _set(target, name, value):
        try:
            setattr(target, name, value)
        except Exception as exc:
            print("EEVEE_WARN", name, value, exc, flush=True)

    _set(eevee, "use_raytracing", True)
    _set(eevee, "ray_tracing_method", "SCREEN")
    _set(eevee.ray_tracing_options, "use_denoise", True)
    _set(eevee.ray_tracing_options, "trace_max_roughness", 0.6)
    _set(eevee, "use_fast_gi", True)
    _set(eevee, "fast_gi_method", "AMBIENT_OCCLUSION_ONLY")
    _set(eevee, "fast_gi_distance", 0.22)
    _set(eevee, "fast_gi_quality", 0.6)
    _set(eevee, "fast_gi_ray_count", 4)
    _set(eevee, "fast_gi_step_count", 8)
    _set(eevee, "use_shadows", True)
    _set(eevee, "shadow_ray_count", 2)
    _set(eevee, "shadow_step_count", 8)
    try:
        cam.data.dof.use_dof = True
        cam.data.dof.focus_object = focus_obj
        cam.data.dof.aperture_fstop = 4.0
    except Exception:
        pass


def frame_and_finish(obj, path):
    apply_material(obj)
    points = V.mesh_world_points(obj, stride=2)
    cam = V.add_camera(points, (0.74, -0.80, 0.34), lens=62.0, res=(1200, 1200),
                       margin=1.10)
    scene = bpy.context.scene
    V.configure_eevee(scene, samples=96)
    render_polish(scene, cam, obj)
    scene.render.resolution_x = 1200
    scene.render.resolution_y = 1200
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
        builder, _leaves, stats = R.build_plant(cfg, card_mode=False, high_fidelity=True)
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
        builder, leaves, _stats = R.build_plant(config, card_mode=False, high_fidelity=True)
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
        # high_fidelity：薄壳密网格叶片；decals：病斑用带 alpha 的贴花贴在叶面上
        lesion = os.path.join(ROOT, "assets", "blender", "rice_lesions",
                              f"{key}.png")
        obj, _stats = BD.build_disease(
            key, detail=2.0, high_fidelity=True,
            decals=os.path.isfile(lesion), lesion_texture=lesion,
        )
        path = os.path.join(OUT, f"rice_disease_{key}.blend")
        size = frame_and_finish(obj, path)
        print("BLEND", "disease", key, size, flush=True)


def main():
    os.makedirs(OUT, exist_ok=True)
    only = os.environ.get("SHOWCASE_ONLY", "").strip().lower()
    if only in ("", "stage"):
        build_stage_blends()
    if only in ("", "stress"):
        build_stress_blends()
    if only in ("", "disease"):
        build_disease_blends()
    total = len([f for f in os.listdir(OUT) if f.endswith(".blend")])
    print("BLEND_SHOWCASE_DONE", total, OUT, flush=True)


if __name__ == "__main__":
    main()
