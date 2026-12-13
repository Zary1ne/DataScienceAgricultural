"""把项目里用到的水稻模型导出成可直接用 Blender 打开的 .blend 展示文件。

每个文件都已配置好：图集材质（贴图已打包进 .blend）、太阳光 + 补光 + 环境光、
自动取景相机、EEVEE 渲染设置，打开即可旋转演示或直接出图。
病/旱/虫害的叶片带叶尖下垂与叶缘卷曲，成丛文件把 5 株水稻散成一丛，
更接近田间实拍而不是单株标本照。

输出（assets/blender/showcase/）：
  rice_stage_<stage>.blend       7 个生育期
  rice_stress_<key>.blend        6 个环境胁迫
  rice_disease_<key>.blend       7 个病害
  *_clump.blend                  以上 20 项的 5 株成丛版

用法：blender -b -P tools/blender/build_showcase_blend.py
可选环境变量：
  SHOWCASE_ONLY=stage|stress|disease   只重建一类
  SHOWCASE_KEYS=blast,brown_spot       只重建指定条目
  SHOWCASE_CLUMP=0                     跳过成丛文件
"""

from __future__ import annotations

import math
import os
import random
import sys

import bpy
from mathutils import Vector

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
TAU = math.pi * 2.0

# 病/旱/虫害叶片形态：叶尖下垂 + 叶缘卷曲（下层老叶更重，build_plant 内部按叶位加权）
DISEASE_LEAF = {
    "bacterial_blight": dict(leaf_tip_droop=28.0, leaf_curl=0.28, leaf_roll=20.0),
    "blast": dict(leaf_tip_droop=16.0, leaf_curl=0.20),
    "neck_blast": dict(leaf_tip_droop=10.0, leaf_curl=0.14),
    "sheath_blight": dict(leaf_tip_droop=12.0, leaf_curl=0.16),
    "bacterial_streak": dict(leaf_tip_droop=16.0, leaf_curl=0.20),
    "brown_spot": dict(leaf_tip_droop=12.0, leaf_curl=0.18),
    "insect": dict(leaf_tip_droop=20.0, leaf_curl=0.26),
}

STRESS_LEAF = {
    "drought": dict(leaf_tip_droop=34.0, leaf_curl=0.42, leaf_roll=22.0),
    "waterlogging": dict(leaf_tip_droop=10.0, leaf_curl=0.20),
    "cold": dict(leaf_tip_droop=12.0, leaf_curl=0.22),
    "heat": dict(leaf_tip_droop=22.0, leaf_curl=0.32),
    "shade": dict(leaf_tip_droop=6.0, leaf_curl=0.10),
    "lodging": dict(leaf_tip_droop=26.0, leaf_curl=0.26),
}

# 成丛展示：同一份高模做 2 个形态，再复制到 5 株，只改朝向/位置/尺度
CLUMP_COUNT = 5
CLUMP_DIRECTION = (0.68, -0.86, 0.26)
CLUMP_ENABLED = os.environ.get("SHOWCASE_CLUMP", "1").strip() != "0"
# SHOWCASE_KEYS=blast,brown_spot 只重建指定条目，方便调试
ONLY_KEYS = {k.strip() for k in os.environ.get("SHOWCASE_KEYS", "").split(",")
             if k.strip()}


def setup_studio():
    V.add_ground(size=24.0, color=(0.058, 0.050, 0.036))
    setup_hdri_world()
    V.add_sun(energy=3.2, angle_deg=3.0, rotation=(52.0, 6.0, 38.0))
    V.add_fill(energy=20.0, location=(2.6, -2.2, 2.2))


def setup_hdri_world(strength=0.60):
    """HDRI 负责环境光/反射，相机看到的是干净的无缝渐变背景。

    直接用 HDRI 当背景会把影棚里的桌子、灯架拍进来；用 Light Path 的
    Is Camera Ray 把"相机所见"和"照明"分开，既有真实环境光，画面又干净。
    """
    world = bpy.data.worlds.new("HDRIWorld")
    bpy.context.scene.world = world
    world.use_nodes = True
    nodes = world.node_tree.nodes
    links = world.node_tree.links
    output = nodes.get("World Output")

    env_bg = nodes.new("ShaderNodeBackground")
    env_bg.location = (-200, 260)
    env_bg.inputs["Strength"].default_value = strength
    if os.path.exists(HDRI):
        env = nodes.new("ShaderNodeTexEnvironment")
        env.location = (-460, 300)
        env.image = bpy.data.images.load(HDRI, check_existing=True)
        links.new(env.outputs["Color"], env_bg.inputs["Color"])
    else:
        env_bg.inputs["Color"].default_value = (0.11, 0.13, 0.12, 1.0)

    # 背景：由地面褐色过渡到柔和天光（用视线方向 Z 做垂直渐变）
    coords = nodes.new("ShaderNodeTexCoord")
    coords.location = (-900, -180)
    separate = nodes.new("ShaderNodeSeparateXYZ")
    separate.location = (-720, -180)
    remap = nodes.new("ShaderNodeMapRange")
    remap.location = (-630, -300)
    remap.inputs["From Min"].default_value = -1.0
    remap.inputs["From Max"].default_value = 1.0
    remap.inputs["To Min"].default_value = 0.0
    remap.inputs["To Max"].default_value = 1.0
    ramp = nodes.new("ShaderNodeValToRGB")
    ramp.location = (-540, -180)
    ramp.color_ramp.interpolation = "EASE"
    stops = ramp.color_ramp.elements
    stops[0].position = 0.0
    stops[0].color = (0.020, 0.020, 0.017, 1.0)
    stops[1].position = 1.0
    stops[1].color = (0.520, 0.552, 0.572, 1.0)
    mid = stops.new(0.46)
    mid.color = (0.105, 0.110, 0.102, 1.0)
    top = stops.new(0.68)
    top.color = (0.290, 0.312, 0.330, 1.0)
    links.new(coords.outputs["Normal"], separate.inputs["Vector"])
    links.new(separate.outputs["Z"], remap.inputs["Value"])
    links.new(remap.outputs["Result"], ramp.inputs["Fac"])

    bg = nodes.new("ShaderNodeBackground")
    bg.location = (-200, -180)
    bg.inputs["Strength"].default_value = 1.0
    links.new(ramp.outputs["Color"], bg.inputs["Color"])

    light_path = nodes.new("ShaderNodeLightPath")
    light_path.location = (-460, 40)
    mix = nodes.new("ShaderNodeMixShader")
    mix.location = (40, 120)
    links.new(light_path.outputs["Is Camera Ray"], mix.inputs["Fac"])
    links.new(env_bg.outputs["Background"], mix.inputs[1])
    links.new(bg.outputs["Background"], mix.inputs[2])
    if output:
        links.new(mix.outputs["Shader"], output.inputs["Surface"])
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


def render_polish(scene, cam, focus_obj=None, fstop=4.0, focus_distance=None):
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
        cam.data.dof.aperture_fstop = fstop
        if focus_obj is not None:
            cam.data.dof.focus_object = focus_obj
        elif focus_distance is not None:
            cam.data.dof.focus_distance = focus_distance
    except Exception:
        pass


def _viewport_material_mode():
    # 打开文件时默认进入材质预览，直接看到贴图
    try:
        for screen in bpy.data.screens:
            for area in screen.areas:
                for space in area.spaces:
                    if space.type == "VIEW_3D":
                        space.shading.type = "MATERIAL"
    except Exception:
        pass


def _pack_and_save(path):
    try:
        bpy.ops.file.pack_all()
    except Exception as exc:  # 贴图仍在磁盘上，不影响打开
        print("PACK_WARN", exc, flush=True)
    R.save_blend(path)
    return os.path.getsize(path)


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
    _viewport_material_mode()
    return _pack_and_save(path)


def _clump_objects(objs, count=CLUMP_COUNT, radius=None, seed=11):
    """把少量植株散成一丛：副本共享网格，只改朝向/位置/尺度。"""
    rng = random.Random(seed)
    if radius is None:
        # 丛的半径随株高走，幼苗期才不会散成一地
        height = max(max(v.co.z for v in obj.data.vertices) for obj in objs)
        radius = max(0.022, height * 0.19)
    total = list(objs)
    unique = len(total)
    for i in range(count - unique):
        source = total[i % unique]
        dup = source.copy()
        dup.name = f"{source.name}_c{i}"
        bpy.context.scene.collection.objects.link(dup)
        total.append(dup)
    for i, obj in enumerate(total):
        angle = TAU * i / count + rng.uniform(-0.20, 0.20)
        r = radius * rng.uniform(0.32, 1.0)
        obj.location = (math.cos(angle) * r, math.sin(angle) * r, 0.0)
        obj.rotation_euler = (0.0, 0.0, rng.uniform(0.0, TAU))
        scale = rng.uniform(0.86, 1.08)
        obj.scale = (scale, scale, scale)
    return total


def frame_clump(objs, path, fstop=5.6):
    """成丛取景：低机位、略大景深，让前排病叶清楚、后排自然虚化。"""
    bpy.context.view_layer.update()
    seen = set()
    for obj in objs:
        if obj.data.name in seen:
            continue
        seen.add(obj.data.name)
        apply_material(obj)
    points = []
    for obj in objs:
        points.extend(V.mesh_world_points(obj, stride=3))
    lo = [min(p[i] for p in points) for i in range(3)]
    hi = [max(p[i] for p in points) for i in range(3)]
    height = hi[2] - lo[2]
    # 幼苗太小，按大株的景深会糊成一片
    if height < 0.16:
        fstop = 22.0
    elif height < 0.35:
        fstop = 9.0
    cam = V.add_camera(points, CLUMP_DIRECTION, lens=58.0, res=(1400, 1200),
                       margin=1.06)
    focus_point = Vector(((lo[0] + hi[0]) * 0.5, (lo[1] + hi[1]) * 0.5,
                          lo[2] + height * 0.55))
    focus_distance = (cam.location - focus_point).length
    scene = bpy.context.scene
    V.configure_eevee(scene, samples=96)
    render_polish(scene, cam, None, fstop=fstop, focus_distance=focus_distance)
    scene.render.resolution_x = 1400
    scene.render.resolution_y = 1200
    _viewport_material_mode()
    return _pack_and_save(path)


def stage_cfg(stage, seed_offset=0):
    cfg = dict(BS.CONFIGS[stage])
    cfg["detail"] = 1.55
    cfg["tiller_count"] = cfg["tiller_count"] + 1
    cfg["leaf_count"] = cfg["leaf_count"] + 1
    if cfg.get("panicle"):
        cfg["panicle"] = dict(cfg["panicle"])
        cfg["panicle"]["grains"] = int(cfg["panicle"].get("grains", 12) * 1.6)
        cfg["panicle"]["branches"] = cfg["panicle"].get("branches", 4) + 1
    cfg["rng"] = cfg["rng"] + seed_offset
    return cfg


def stress_cfg(key, seed_offset=0):
    cfg = R.make_config(**dict(BSTR.STRESS[key]))
    cfg["detail"] = 1.9
    cfg["name"] = f"rice_stress_{key}"
    cfg["tiller_count"] = cfg["tiller_count"] + 1
    cfg["leaf_count"] = cfg["leaf_count"] + 1
    cfg["segments"] = cfg["segments"] + 2
    cfg["rng"] = cfg["rng"] + seed_offset
    cfg.update(STRESS_LEAF.get(key, {}))
    return cfg


def disease_seed(key):
    return BD.BASE["rng"] + list(BD.DISEASES).index(key) * 13


def build_stage_blends():
    for stage in BS.STAGES:
        if ONLY_KEYS and stage not in ONLY_KEYS:
            continue
        R.reset_scene()
        setup_studio()
        R.set_atlas_quality(True)
        cfg = stage_cfg(stage)
        builder, _leaves, stats = R.build_plant(cfg, card_mode=False, high_fidelity=True)
        obj = R.builder_to_object(builder, f"Rice_Stage_{stage}",
                                  material_name=f"MAT_{stage}")
        obj["stage"] = stage
        obj["triangles"] = stats["triangles"]
        path = os.path.join(OUT, f"rice_stage_{stage}.blend")
        size = frame_and_finish(obj, path)
        print("BLEND", "stage", stage, size, flush=True)

        if not CLUMP_ENABLED:
            continue
        R.reset_scene()
        setup_studio()
        R.set_atlas_quality(True)
        objs = []
        for variant, offset in enumerate((0, 137)):
            builder, _leaves, _stats = R.build_plant(
                stage_cfg(stage, offset), card_mode=False, high_fidelity=True)
            objs.append(R.builder_to_object(
                builder, f"Rice_Stage_{stage}_g{variant}",
                material_name=f"MAT_{stage}_g{variant}"))
        group = _clump_objects(objs, seed=stage_seed(stage))
        for member in group:
            member["stage"] = stage
            member["group_size"] = CLUMP_COUNT
        path = os.path.join(OUT, f"rice_stage_{stage}_clump.blend")
        size = frame_clump(group, path)
        print("BLEND", "stage_clump", stage, size, flush=True)


def stage_seed(stage):
    return 17 + BS.STAGES.index(stage) * 5


def build_stress_blends():
    for key in BSTR.STRESS:
        if ONLY_KEYS and key not in ONLY_KEYS:
            continue
        R.reset_scene()
        setup_studio()
        R.set_atlas_quality(True)
        builder, leaves, _stats = R.build_plant(stress_cfg(key),
                                                card_mode=False, high_fidelity=True)
        BSTR.apply_stress(key, builder, leaves)
        obj = R.builder_to_object(builder, f"Rice_Stress_{key}",
                                  material_name=f"MAT_stress_{key}")
        obj["stress"] = key
        obj["stress_cn"] = BSTR.STRESS_CN[key]
        path = os.path.join(OUT, f"rice_stress_{key}.blend")
        size = frame_and_finish(obj, path)
        print("BLEND", "stress", key, size, flush=True)

        if not CLUMP_ENABLED:
            continue
        R.reset_scene()
        setup_studio()
        R.set_atlas_quality(True)
        objs = []
        for variant, offset in enumerate((0, 151)):
            builder, leaves, _stats = R.build_plant(
                stress_cfg(key, offset), card_mode=False, high_fidelity=True)
            BSTR.apply_stress(key, builder, leaves)
            objs.append(R.builder_to_object(
                builder, f"Rice_Stress_{key}_g{variant}",
                material_name=f"MAT_stress_{key}_g{variant}"))
        group = _clump_objects(objs, seed=23 + list(BSTR.STRESS).index(key) * 7)
        for member in group:
            member["stress"] = key
            member["stress_cn"] = BSTR.STRESS_CN[key]
            member["group_size"] = CLUMP_COUNT
        path = os.path.join(OUT, f"rice_stress_{key}_clump.blend")
        size = frame_clump(group, path)
        print("BLEND", "stress_clump", key, size, flush=True)


def _disease_object(key, variant=None, offset=0):
    lesion = os.path.join(ROOT, "assets", "blender", "rice_lesions",
                          f"{key}.png")
    # high_fidelity：薄壳密网格叶片；decals：病斑用带 alpha 的贴花贴在叶面上
    obj, _stats = BD.build_disease(
        key, detail=2.0, high_fidelity=True,
        decals=os.path.isfile(lesion), lesion_texture=lesion,
        base_overrides=DISEASE_LEAF.get(key, {}),
        rng_seed=disease_seed(key) + offset,
    )
    if variant is not None:
        obj.name = f"Rice_{BD.DISEASES[key]['cn']}_g{variant}"
    return obj


def build_disease_blends():
    for key in BD.DISEASES:
        if ONLY_KEYS and key not in ONLY_KEYS:
            continue
        R.reset_scene()
        setup_studio()
        R.set_atlas_quality(True)
        obj = _disease_object(key)
        path = os.path.join(OUT, f"rice_disease_{key}.blend")
        size = frame_and_finish(obj, path)
        print("BLEND", "disease", key, size, flush=True)

        if not CLUMP_ENABLED:
            continue
        R.reset_scene()
        setup_studio()
        R.set_atlas_quality(True)
        objs = [_disease_object(key, variant, offset)
                for variant, offset in enumerate((0, 97))]
        group = _clump_objects(objs, seed=31 + list(BD.DISEASES).index(key) * 9)
        for member in group:
            member["disease"] = key
            member["disease_cn"] = BD.DISEASES[key]["cn"]
            member["group_size"] = CLUMP_COUNT
        path = os.path.join(OUT, f"rice_disease_{key}_clump.blend")
        size = frame_clump(group, path)
        print("BLEND", "disease_clump", key, size, flush=True)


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
    print("BLEND_SHOWCASE_DONE", total, OUT,
          "clump" if CLUMP_ENABLED else "single", flush=True)


if __name__ == "__main__":
    main()
