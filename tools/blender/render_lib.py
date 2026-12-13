"""Headless preview rendering helpers: framing, studio setup, workbench/EEVEE."""

from __future__ import annotations

import math
import os

import bpy
from mathutils import Vector


def _cam_basis(direction):
    d = Vector(direction).normalized()
    fwd = -d
    up = Vector((0.0, 0.0, 1.0))
    if abs(fwd.dot(up)) > 0.995:
        up = Vector((0.0, 1.0, 0.0))
    z_axis = -fwd
    y_axis = (up - z_axis * up.dot(z_axis)).normalized()
    x_axis = y_axis.cross(z_axis).normalized()
    return d, fwd, x_axis, y_axis, z_axis


def fit_view(points, direction, lens=60.0, res=(800, 800), margin=1.16, iters=60):
    """Return (camera_position, look_at) that fits all points in frame."""
    d, fwd, x_axis, y_axis, _ = _cam_basis(direction)
    sensor = 36.0
    tan_h = (sensor * 0.5) / lens
    tan_v = tan_h * (res[1] / float(res[0]))

    pts = [Vector(p) for p in points]
    lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    look = (lo + hi) * 0.5
    dist = max(hi.x - lo.x, hi.y - lo.y, hi.z - lo.z) * 1.9 + 0.4
    target = 1.0 / margin
    for _ in range(iters):
        cam = look + d * dist
        k = 0.0
        nx, ny = [], []
        behind = False
        for p in pts:
            v = p - cam
            depth = v.dot(fwd)
            if depth <= 1e-6:
                behind = True
                break
            ax = v.dot(x_axis) / (depth * tan_h)
            ay = v.dot(y_axis) / (depth * tan_v)
            nx.append(ax)
            ny.append(ay)
            k = max(k, abs(ax), abs(ay))
        if behind:
            dist *= 1.8
            continue
        dist *= (k / target) ** 0.85
        cx = (min(nx) + max(nx)) * 0.5
        cy = (min(ny) + max(ny)) * 0.5
        look = look + x_axis * (cx * dist * tan_h) + y_axis * (cy * dist * tan_v)
        if k <= target * 1.004 and abs(cx) < 0.004 and abs(cy) < 0.004:
            break
    return look + d * dist, look


def add_camera(points, direction, lens=60.0, res=(800, 800), margin=1.16):
    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_data.lens = lens
    cam_data.sensor_width = 36.0
    cam = bpy.data.objects.new("PreviewCam", cam_data)
    bpy.context.scene.collection.objects.link(cam)
    cam.location, look = fit_view(points, direction, lens, res, margin)
    target = Vector(look)
    quat = (target - cam.location).to_track_quat("-Z", "Y")
    cam.rotation_euler = quat.to_euler()
    bpy.context.scene.camera = cam
    return cam


def add_sun(energy=3.2, angle_deg=3.0, rotation=(50.0, 8.0, 35.0)):
    data = bpy.data.lights.new("Sun", "SUN")
    data.energy = energy
    data.angle = math.radians(angle_deg)
    sun = bpy.data.objects.new("Sun", data)
    bpy.context.scene.collection.objects.link(sun)
    sun.rotation_euler = tuple(math.radians(a) for a in rotation)
    return sun


def add_fill(energy=60.0, location=(3.0, -2.0, 2.5)):
    data = bpy.data.lights.new("Fill", "AREA")
    data.energy = energy
    data.size = 4.0
    fill = bpy.data.objects.new("Fill", data)
    bpy.context.scene.collection.objects.link(fill)
    fill.location = location
    direction = Vector((0.0, 0.0, 0.5)) - Vector(location)
    fill.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    return fill


def add_ground(color=(0.045, 0.055, 0.040), size=3.0):
    mesh = bpy.data.meshes.new("PreviewGround")
    half = size * 0.5
    mesh.from_pydata([(-half, -half, 0.0), (half, -half, 0.0),
                      (half, half, 0.0), (-half, half, 0.0)], [], [(0, 1, 2, 3)])
    mesh.update()
    obj = bpy.data.objects.new("PreviewGround", mesh)
    bpy.context.scene.collection.objects.link(obj)
    mat = bpy.data.materials.new("PreviewGroundMat")
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    bsdf = nodes.get("Principled BSDF")
    bsdf.inputs["Roughness"].default_value = 0.95

    # 土壤微起伏与深浅斑驳：避免地面像一块纯色板
    coords = nodes.new("ShaderNodeTexCoord")
    coords.location = (-620, 0)
    noise = nodes.new("ShaderNodeTexNoise")
    noise.location = (-440, 120)
    noise.inputs["Scale"].default_value = 55.0
    noise.inputs["Detail"].default_value = 8.0
    noise.inputs["Roughness"].default_value = 0.62
    links.new(coords.outputs["Object"], noise.inputs["Vector"])

    mottle_ramp = nodes.new("ShaderNodeValToRGB")
    mottle_ramp.location = (-260, 300)
    mottle_ramp.color_ramp.elements[0].position = 0.25
    mottle_ramp.color_ramp.elements[0].color = (0.72, 0.70, 0.64, 1.0)
    mottle_ramp.color_ramp.elements[1].position = 0.78
    mottle_ramp.color_ramp.elements[1].color = (1.30, 1.26, 1.16, 1.0)
    links.new(noise.outputs["Fac"], mottle_ramp.inputs["Fac"])

    mottle = nodes.new("ShaderNodeMixRGB")
    mottle.location = (-260, 240)
    mottle.blend_type = "MULTIPLY"
    mottle.inputs["Fac"].default_value = 1.0
    mottle.inputs["Color1"].default_value = (color[0], color[1], color[2], 1.0)
    links.new(mottle_ramp.outputs["Color"], mottle.inputs["Color2"])
    links.new(mottle.outputs["Color"], bsdf.inputs["Base Color"])

    bump = nodes.new("ShaderNodeBump")
    bump.location = (-260, -80)
    bump.inputs["Strength"].default_value = 0.32
    bump.inputs["Distance"].default_value = 0.012
    links.new(noise.outputs["Fac"], bump.inputs["Height"])
    links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    mesh.materials.append(mat)
    obj.location = (0.0, 0.0, -0.002)
    return obj


def setup_world(color=(0.16, 0.18, 0.16), strength=0.8):
    scene = bpy.context.scene
    world = bpy.data.worlds.new("PreviewWorld")
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs[0].default_value = (color[0], color[1], color[2], 1.0)
    bg.inputs[1].default_value = strength
    scene.world = world
    return world


def configure_workbench(scene, bg=(0.13, 0.15, 0.14)):
    scene.render.engine = "BLENDER_WORKBENCH"
    shading = scene.display.shading
    shading.light = "STUDIO"
    shading.studio_light = "rim.sl"
    shading.color_type = "VERTEX"
    shading.show_shadows = True
    shading.shadow_intensity = 0.35
    shading.show_cavity = True
    shading.cavity_type = "BOTH"
    shading.curvature_ridge_factor = 1.6
    shading.curvature_valley_factor = 1.2
    shading.show_specular_highlight = True
    shading.background_type = "VIEWPORT"
    shading.background_color = bg


def configure_eevee(scene, samples=24):
    try:
        scene.render.engine = "BLENDER_EEVEE"
    except TypeError:
        scene.render.engine = "BLENDER_EEVEE_NEXT"
    eevee = scene.eevee
    if hasattr(eevee, "taa_render_samples"):
        eevee.taa_render_samples = samples
    scene.render.film_transparent = False
    # accurate colour preview instead of the default AgX film look
    try:
        scene.view_settings.view_transform = "Standard"
        scene.view_settings.look = "None"
        scene.view_settings.exposure = 0.0
        scene.view_settings.gamma = 1.0
    except Exception:
        pass


def render_image(path, res=(800, 800)):
    scene = bpy.context.scene
    scene.render.resolution_x = res[0]
    scene.render.resolution_y = res[1]
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.filepath = path
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.render.render(write_still=True)
    return path


def mesh_world_points(obj, stride=1):
    matrix = obj.matrix_world
    points = [matrix @ v.co for v in obj.data.vertices]
    if stride > 1:
        points = points[::stride]
    return points
