"""Parametric rice plant geometry library for Blender (headless safe).

Coordinate system: Z up, plant base at origin, metres.
All colours are converted from sRGB hex to scene-linear before being written
into the POINT colour attribute, so both Cycles/EEVEE and glTF COLOR_0 look right.

The builder produces one mesh with a single vertex-colour material.  Disease
symptom geometry is generated as thin surface patches offset along the leaf
normal, so it reads in Solid/Material view and exports to GLB unchanged.
"""

from __future__ import annotations

import math
import os
import random

import bmesh
import bpy
from mathutils import Matrix, Vector

TAU = math.pi * 2.0
UP = Vector((0.0, 0.0, 1.0))

# --------------------------------------------------------------------------- #
# PBR 图集：叶片 / 茎秆 / 稻穗 / 谷粒 / 病斑 共用一张贴图，导出后前端只需一次采样
# --------------------------------------------------------------------------- #
PROJECT_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TEXTURE_DIR = os.path.join(PROJECT_ROOT, "assets", "blender", "rice_textures")
ATLAS_IMAGE = os.path.join(TEXTURE_DIR, "atlas.png")
ATLAS_NORMAL = os.path.join(TEXTURE_DIR, "atlas_normal.png")
ATLAS_ROUGHNESS = os.path.join(TEXTURE_DIR, "atlas_roughness.png")
# 材质槽 → 图集 U 区间
ATLAS_REGIONS = {
    0: (0.00, 0.60),  # 叶片
    1: (0.60, 0.74),  # 茎秆 / 叶鞘
    2: (0.74, 0.84),  # 稻穗枝梗
    3: (0.84, 0.93),  # 谷粒
    4: (0.84, 0.93),  # 种子沿用谷粒
    5: (0.93, 1.00),  # 病斑
}
TEXTURE_EXPORT = True


def set_atlas_quality(high: bool):
    """野外 LOD 用 512 小图，近景/细节用 1024。"""
    global ATLAS_IMAGE, ATLAS_NORMAL, ATLAS_ROUGHNESS
    suffix = "" if high else "_small"
    ATLAS_IMAGE = os.path.join(TEXTURE_DIR, f"atlas{suffix}.png")
    ATLAS_NORMAL = os.path.join(TEXTURE_DIR, f"atlas_normal{suffix}.png")
    ATLAS_ROUGHNESS = os.path.join(TEXTURE_DIR, f"atlas_roughness{suffix}.png")


# --------------------------------------------------------------------------- #
# colour helpers
# --------------------------------------------------------------------------- #
def _srgb_to_linear(channel: float) -> float:
    if channel <= 0.04045:
        return channel / 12.92
    return ((channel + 0.055) / 1.055) ** 2.4


def hex_lin(value, alpha: float = 1.0):
    """'#RRGGBB' or (r,g,b) 0-255 -> linear RGBA tuple."""
    if isinstance(value, str):
        text = value.lstrip("#")
        rgb = tuple(int(text[i:i + 2], 16) / 255.0 for i in (0, 2, 4))
    else:
        rgb = tuple(float(c) / 255.0 for c in value[:3])
    return (
        _srgb_to_linear(rgb[0]),
        _srgb_to_linear(rgb[1]),
        _srgb_to_linear(rgb[2]),
        alpha,
    )


def mix(c1, c2, t: float):
    t = clamp01(t)
    return tuple(c1[i] + (c2[i] - c1[i]) * t for i in range(4))


def shade(color, factor: float):
    return (color[0] * factor, color[1] * factor, color[2] * factor, color[3])


def clamp01(v: float) -> float:
    return 0.0 if v < 0.0 else (1.0 if v > 1.0 else v)


def smoothstep(edge0: float, edge1: float, x: float) -> float:
    if edge1 <= edge0:
        return 0.0 if x < edge0 else 1.0
    t = clamp01((x - edge0) / (edge1 - edge0))
    return t * t * (3.0 - 2.0 * t)


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


# --------------------------------------------------------------------------- #
# mesh builder
# --------------------------------------------------------------------------- #
class MeshBuilder:
    def __init__(self):
        self.verts = []
        self.faces = []
        self.colors = []
        self.uvs = []
        self.face_materials = []
        self.current_material = 0

    # -- primitives ------------------------------------------------------- #
    def vertex(self, point, color):
        self.verts.append((float(point[0]), float(point[1]), float(point[2])))
        self.colors.append((float(color[0]), float(color[1]), float(color[2]), float(color[3])))
        self.uvs.append((0.0, 0.0))
        return len(self.verts) - 1

    def set_uv(self, index, u, v):
        if 0 <= index < len(self.uvs):
            self.uvs[index] = (float(u), float(v))

    def face(self, indices):
        if len(set(indices)) < 3:
            return
        self.faces.append(tuple(indices))
        self.face_materials.append(self.current_material)

    def quad(self, p0, p1, p2, p3, c0, c1, c2, c3, uvs=None):
        i0 = self.vertex(p0, c0)
        i1 = self.vertex(p1, c1)
        i2 = self.vertex(p2, c2)
        i3 = self.vertex(p3, c3)
        if uvs:
            for index, uv in zip((i0, i1, i2, i3), uvs):
                self.set_uv(index, uv[0], uv[1])
        self.face((i0, i1, i2, i3))

    def tri(self, p0, p1, p2, c0, c1, c2, uvs=None):
        i0 = self.vertex(p0, c0)
        i1 = self.vertex(p1, c1)
        i2 = self.vertex(p2, c2)
        if uvs:
            for index, uv in zip((i0, i1, i2), uvs):
                self.set_uv(index, uv[0], uv[1])
        self.face((i0, i1, i2))

    # -- tube ------------------------------------------------------------- #
    def tube(self, path, radii, sides, color_at, cap_start=True, cap_end=True,
             up_hint=UP, twist=0.0):
        """path: list[Vector]; radii: list[float] same length; color_at(i, t)."""
        n = len(path)
        rings = []
        for i, point in enumerate(path):
            if i == 0:
                tangent = (path[1] - path[0])
            elif i == n - 1:
                tangent = (path[-1] - path[-2])
            else:
                tangent = (path[i + 1] - path[i - 1])
            if tangent.length < 1e-9:
                tangent = UP.copy()
            tangent.normalize()
            ref = up_hint
            if abs(tangent.dot(ref)) > 0.97:
                ref = Vector((1.0, 0.0, 0.0))
            side = tangent.cross(ref)
            if side.length < 1e-9:
                side = Vector((1.0, 0.0, 0.0))
            side.normalize()
            upward = side.cross(tangent).normalized()
            radius = radii[i]
            ring = []
            phase = twist * i
            for j in range(sides):
                angle = TAU * j / sides + phase
                offset = side * (math.cos(angle) * radius) + upward * (math.sin(angle) * radius)
                index = self.vertex(point + offset, color_at(i, j / sides))
                self.set_uv(index, i / max(1, n - 1), j / max(1, sides))
                ring.append(index)
            rings.append(ring)
        for i in range(n - 1):
            for j in range(sides):
                k = (j + 1) % sides
                self.face((rings[i][j], rings[i][k], rings[i + 1][k], rings[i + 1][j]))
        if cap_start:
            center = self.vertex(path[0], color_at(0, 0.0))
            for j in range(sides):
                k = (j + 1) % sides
                self.face((center, rings[0][k], rings[0][j]))
        if cap_end:
            center = self.vertex(path[-1], color_at(n - 1, 1.0))
            for j in range(sides):
                k = (j + 1) % sides
                self.face((center, rings[-1][j], rings[-1][k]))

    # -- low poly grain --------------------------------------------------- #
    def grain(self, center, direction, length, width, color_body, color_tip,
              sides=4, squash=0.72):
        """Cheap diamond grain: 2 apexes + one equatorial ring (2*sides tris)."""
        direction = Vector(direction)
        if direction.length < 1e-9:
            direction = UP.copy()
        direction.normalize()
        ref = UP if abs(direction.dot(UP)) < 0.95 else Vector((1.0, 0.0, 0.0))
        side = direction.cross(ref).normalized()
        upward = side.cross(direction).normalized()
        ring = []
        for j in range(sides):
            angle = TAU * j / sides
            point = (Vector(center) +
                     side * (math.cos(angle) * width) +
                     upward * (math.sin(angle) * width * squash))
            ring.append(self.vertex(point, color_body))
        tip_a = self.vertex(Vector(center) - direction * (length * 0.5), color_tip)
        tip_b = self.vertex(Vector(center) + direction * (length * 0.5), color_tip)
        for j in range(sides):
            k = (j + 1) % sides
            self.face((tip_a, ring[k], ring[j]))
            self.face((tip_b, ring[j], ring[k]))

    # -- spindle (grain / seed) ------------------------------------------- #
    def spindle(self, center, direction, length, radius, sides, color_center,
                color_tip=None, squash=1.0):
        direction = Vector(direction)
        if direction.length < 1e-9:
            direction = UP.copy()
        direction.normalize()
        ref = UP if abs(direction.dot(UP)) < 0.95 else Vector((1.0, 0.0, 0.0))
        side = direction.cross(ref).normalized()
        upward = side.cross(direction).normalized()
        color_tip = color_tip or color_center
        half = length * 0.5
        center = Vector(center)
        ring_specs = [
            (-half, 0.30, color_tip),
            (-half * 0.55, 0.72, mix(color_tip, color_center, 0.55)),
            (half * 0.10, 1.0, color_center),
            (half * 0.62, 0.62, mix(color_center, color_tip, 0.45)),
        ]
        rings = []
        for offset, scale, color in ring_specs:
            ring = []
            for j in range(sides):
                angle = TAU * j / sides
                point = (center + direction * offset +
                         side * (math.cos(angle) * radius * scale) +
                         upward * (math.sin(angle) * radius * scale * squash))
                ring.append(self.vertex(point, color))
            rings.append(ring)
        tip_a = self.vertex(center + direction * (-half - radius * 0.55), color_tip)
        tip_b = self.vertex(center + direction * (half + radius * 0.25), color_tip)
        for j in range(sides):
            k = (j + 1) % sides
            self.face((tip_a, rings[0][k], rings[0][j]))
            self.face((tip_b, rings[-1][j], rings[-1][k]))
        for i in range(len(rings) - 1):
            for j in range(sides):
                k = (j + 1) % sides
                self.face((rings[i][j], rings[i][k], rings[i + 1][k], rings[i + 1][j]))

    # -- surface patch ---------------------------------------------------- #
    def patch(self, center, side_dir, normal, radius_a, radius_b, color_at,
              segments=10, lift=0.0006):
        """Elliptical patch lying on a surface; color_at(ring_t, angle)."""
        center = Vector(center) + normal * lift
        side_dir = Vector(side_dir).normalized()
        normal = Vector(normal).normalized()
        other = normal.cross(side_dir).normalized()
        rings = []
        for ring_t in (1.0, 0.62):
            ring = []
            for j in range(segments):
                angle = TAU * j / segments
                point = (center + side_dir * (math.cos(angle) * radius_a * ring_t) +
                         other * (math.sin(angle) * radius_b * ring_t))
                ring.append(self.vertex(point, color_at(ring_t, angle)))
            rings.append(ring)
        center_index = self.vertex(center, color_at(0.0, 0.0))
        for j in range(segments):
            k = (j + 1) % segments
            self.face((center_index, rings[1][j], rings[1][k]))
            self.face((rings[1][j], rings[0][j], rings[0][k], rings[1][k]))

    # -- output ----------------------------------------------------------- #
    def triangle_count(self):
        return sum(max(0, len(face) - 2) for face in self.faces)


# --------------------------------------------------------------------------- #
# leaf geometry
# --------------------------------------------------------------------------- #
def leaf_path(base, azimuth, length, alpha0_deg, droop_deg, segments,
              bend_deg=0.0, bend_power=1.4, tip_droop_deg=0.0):
    """Arc of a leaf blade: starts at alpha0 above horizontal, ends drooping.

    ``tip_droop_deg`` 只在叶尖段额外加大下垂角，用来表现病叶/受旱叶的蔫垂。
    """
    azimuth = math.radians(azimuth)
    alpha0 = math.radians(alpha0_deg)
    droop = math.radians(droop_deg)
    bend = math.radians(bend_deg)
    step = length / segments
    point = Vector(base)
    points = [point.copy()]
    for i in range(1, segments + 1):
        t = i / segments
        angle = alpha0 - (alpha0 + droop) * (t ** bend_power)
        if tip_droop_deg:
            angle -= math.radians(tip_droop_deg) * smoothstep(0.22, 1.0, t)
        # 超过 -86° 叶片会翻到自身背面，截断避免横截面法线翻转
        angle = max(angle, math.radians(-86.0))
        az = azimuth + bend * (t ** 1.6)
        direction = Vector((math.cos(angle) * math.cos(az),
                            math.cos(angle) * math.sin(az),
                            math.sin(angle)))
        point = point + direction * step
        points.append(point.copy())
    return points


def leaf_width_factor(t: float) -> float:
    if t <= 0.0:
        return 0.46
    if t >= 1.0:
        return 0.0
    base = 0.46 + 0.54 * smoothstep(0.0, 0.28, t)
    taper = (1.0 - smoothstep(0.50, 1.0, t)) ** 0.62
    return max(0.0, base * taper)


def _leaf_section(side_t: float, half: float, fold: float, curl_t: float):
    """叶片横截面：返回 (横向偏移, 沿法线高度)。

    curl_t 随叶尖增大时，叶缘一边上抬一边内收，形成失水卷筒的形态。
    """
    ridge = 0.40 * half * math.exp(-((side_t / 0.10) ** 2))
    edge = 0.10 * half * (abs(side_t) ** 8)
    height = (fold + curl_t) * half * (side_t * side_t) + ridge - edge
    lateral = side_t * half * (1.0 - 0.30 * curl_t * min(1.0, side_t * side_t))
    return lateral, height


class LeafRecord:
    """Everything a symptom generator needs to paint on a leaf."""

    __slots__ = ("points", "azimuth", "width", "tiller", "index", "length",
                 "fold", "color_base", "color_tip", "segs", "vstart", "vend",
                 "sides", "normals", "grid_u", "grid_v", "front_start",
                 "back_start", "lesions", "curl")

    def __init__(self, points, azimuth, width, tiller, index, length, fold,
                 color_base, color_tip, segs, vstart=0, vend=0,
                 sides=None, normals=None, grid_u=0, grid_v=0,
                 front_start=0, back_start=0, curl=0.0):
        self.points = points
        self.azimuth = azimuth
        self.width = width
        self.tiller = tiller
        self.index = index
        self.length = length
        self.fold = fold
        self.color_base = color_base
        self.color_tip = color_tip
        self.segs = segs
        self.vstart = vstart
        self.vend = vend
        self.sides = sides or []
        self.normals = normals or []
        self.grid_u = grid_u
        self.grid_v = grid_v
        self.front_start = front_start
        self.back_start = back_start
        self.curl = curl
        self.lesions = []

    def frame(self, t: float):
        """Return (center, side, normal, half_width) at parameter t (0..1)."""
        segs = len(self.points) - 1
        x = clamp01(t) * segs
        i0 = min(segs - 1, int(math.floor(x)))
        frac = x - i0
        p0, p1 = self.points[i0], self.points[i0 + 1]
        center = p0.lerp(p1, frac)
        tangent = (p1 - p0)
        if tangent.length < 1e-9:
            tangent = Vector((0.0, 0.0, 1.0))
        tangent.normalize()
        if self.sides and len(self.sides) > i0 + 1:
            side = self.sides[i0].lerp(self.sides[i0 + 1], frac)
            normal = self.normals[i0].lerp(self.normals[i0 + 1], frac)
        else:
            az = math.radians(self.azimuth)
            side = Vector((-math.sin(az), math.cos(az), 0.0))
            normal = side.cross(tangent)
            if normal.z < 0.0:
                normal = -normal
        side.normalize()
        normal.normalize()
        half = self.width * leaf_width_factor(t) * 0.5
        return center, side, normal, half

    def surface_point(self, t: float, side_t: float, lift: float = 0.0):
        center, side, normal, half = self.frame(t)
        # match the thin-shell grid: parabolic arc + midrib ridge - edge curl
        curl_t = self.curl * smoothstep(0.18, 1.0, t)
        lateral, height = _leaf_section(side_t, half, self.fold, curl_t)
        point = center + side * lateral + normal * (height + lift)
        return point, side, normal, half


def add_leaf_hq(builder: MeshBuilder, base, azimuth, length, width, alpha0,
                droop, segments, color_base, color_tip, fold=0.28,
                bend=0.0, roll=12.0, across=11, thickness=0.00012,
                shade_fn=None, curl=0.0, tip_droop=0.0):
    """Continuous, closed, thin-shell leaf: shared u×v grid + arc section.

    ``curl`` 让叶缘随叶尖抬起并内收（失水卷曲），``tip_droop`` 让叶尖额外下垂。
    """
    vstart = len(builder.verts)
    points = leaf_path(base, azimuth, length, alpha0, droop, segments, bend,
                       tip_droop_deg=tip_droop)
    az = math.radians(azimuth)
    side0 = Vector((-math.sin(az), math.cos(az), 0.0))
    frames_side = []
    frames_normal = []
    for u in range(segments + 1):
        t = u / segments
        if u == 0:
            tangent = points[1] - points[0]
        elif u == segments:
            tangent = points[-1] - points[-2]
        else:
            tangent = points[u + 1] - points[u - 1]
        if tangent.length < 1e-9:
            tangent = UP.copy()
        tangent.normalize()
        normal0 = side0.cross(tangent)
        if normal0.length < 1e-9:
            normal0 = UP.copy()
        normal0.normalize()
        if normal0.z < 0.0:
            normal0 = -normal0
        angle = math.radians(roll * (t ** 1.15))
        side = side0 * math.cos(angle) + normal0 * math.sin(angle)
        normal = -side0 * math.sin(angle) + normal0 * math.cos(angle)
        frames_side.append(side)
        frames_normal.append(normal)

    u_count = segments + 1
    v_count = max(3, across)
    front_start = len(builder.verts)
    for u in range(u_count):
        t = u / segments
        half = width * leaf_width_factor(t) * 0.5
        curl_t = curl * smoothstep(0.18, 1.0, t)
        for v in range(v_count):
            side_t = -1.0 + 2.0 * v / (v_count - 1)
            lateral, height = _leaf_section(side_t, half, fold, curl_t)
            point = (points[u] + frames_side[u] * lateral +
                     frames_normal[u] * (height + thickness))
            color = mix(color_base, color_tip, t ** 1.3)
            color = shade(color, 0.88 + 0.12 * (1.0 - abs(side_t)))
            if abs(side_t) < 0.10:
                color = shade(color, 1.0 + 0.18 * (1.0 - abs(side_t) / 0.10))
            if shade_fn:
                color = shade_fn(color, t, side_t)
            color = (color[0], color[1], color[2], 0.0)
            index = builder.vertex(point, color)
            builder.set_uv(index, t, v / (v_count - 1))

    back_start = len(builder.verts)
    for u in range(u_count):
        t = u / segments
        half = width * leaf_width_factor(t) * 0.5
        curl_t = curl * smoothstep(0.18, 1.0, t)
        for v in range(v_count):
            side_t = -1.0 + 2.0 * v / (v_count - 1)
            lateral, height = _leaf_section(side_t, half, fold, curl_t)
            point = (points[u] + frames_side[u] * lateral +
                     frames_normal[u] * (height - thickness))
            color = mix(color_base, color_tip, t ** 1.3)
            color = shade(color, 0.80 + 0.10 * (1.0 - abs(side_t)))
            if abs(side_t) < 0.10:
                color = shade(color, 1.0 + 0.10 * (1.0 - abs(side_t) / 0.10))
            color = (color[0], color[1], color[2], 0.0)
            index = builder.vertex(point, color)
            builder.set_uv(index, t, v / (v_count - 1))

    def front(u, v):
        return front_start + u * v_count + v

    def back(u, v):
        return back_start + u * v_count + v

    for u in range(segments):
        for v in range(v_count - 1):
            builder.face((front(u, v), front(u, v + 1),
                          front(u + 1, v + 1), front(u + 1, v)))
            builder.face((back(u, v), back(u + 1, v),
                          back(u + 1, v + 1), back(u, v + 1)))
    for u in range(segments):
        builder.face((front(u, 0), front(u + 1, 0),
                      back(u + 1, 0), back(u, 0)))
        builder.face((front(u, v_count - 1), back(u, v_count - 1),
                      back(u + 1, v_count - 1), front(u + 1, v_count - 1)))
    for v in range(v_count - 1):
        builder.face((front(0, v), back(0, v),
                      back(0, v + 1), front(0, v + 1)))
        builder.face((front(segments, v), front(segments, v + 1),
                      back(segments, v + 1), back(segments, v)))

    return LeafRecord(points, azimuth, width, -1, -1, length, fold,
                      color_base, color_tip, segments, vstart, len(builder.verts),
                      frames_side, frames_normal, u_count, v_count,
                      front_start, back_start, curl=curl)


def add_leaf(builder: MeshBuilder, base, azimuth, length, width, alpha0,
             droop, segments, color_base, color_tip, fold=0.30,
             bend=0.0, roll=22.0, shade_fn=None, curl=0.0, tip_droop=0.0):
    """Build one leaf blade as two ribbon strips (left + right of the midrib).

    ``roll`` twists the blade around its own axis so the flat face catches light
    instead of always being seen edge-on.
    """
    vstart = len(builder.verts)
    points = leaf_path(base, azimuth, length, alpha0, droop, segments, bend,
                       tip_droop_deg=tip_droop)
    az = math.radians(azimuth)
    side0 = Vector((-math.sin(az), math.cos(az), 0.0))
    frame_sides = []
    frame_normals = []
    for i in range(segments):
        t0 = i / segments
        t1 = (i + 1) / segments
        p0, p1 = points[i], points[i + 1]
        tangent = (p1 - p0)
        tangent.normalize()
        normal0 = side0.cross(tangent)
        if normal0.length < 1e-9:
            normal0 = UP.copy()
        normal0.normalize()
        if normal0.z < 0.0:
            normal0 = -normal0
        # twist gradually from the base to the tip
        roll0 = math.radians(roll * (t0 ** 1.15))
        roll1 = math.radians(roll * (t1 ** 1.15))
        side_a = side0 * math.cos(roll0) + normal0 * math.sin(roll0)
        normal_a = -side0 * math.sin(roll0) + normal0 * math.cos(roll0)
        side_b = side0 * math.cos(roll1) + normal0 * math.sin(roll1)
        normal_b = -side0 * math.sin(roll1) + normal0 * math.cos(roll1)
        frame_sides.append(side_a)
        frame_normals.append(normal_a)

        w0 = width * leaf_width_factor(t0) * 0.5
        w1 = width * leaf_width_factor(t1) * 0.5
        c0 = mix(color_base, color_tip, t0 ** 1.3)
        c1 = mix(color_base, color_tip, t1 ** 1.3)
        if shade_fn:
            c0 = shade_fn(c0, t0, 0.0)
            c1 = shade_fn(c1, t1, 0.0)
        edge_c0 = shade(c0, 0.9)
        edge_c1 = shade(c1, 0.9)
        curl0 = fold + curl * smoothstep(0.18, 1.0, t0)
        curl1 = fold + curl * smoothstep(0.18, 1.0, t1)
        mid0 = p0 + normal_a * (w0 * 0.08)
        mid1 = p1 + normal_b * (w1 * 0.08)
        edge_r0 = p0 + side_a * w0 + normal_a * (curl0 * w0 * 1.6)
        edge_r1 = p1 + side_b * w1 + normal_b * (curl1 * w1 * 1.6)
        edge_l0 = p0 - side_a * w0 + normal_a * (curl0 * w0 * 1.6)
        edge_l1 = p1 - side_b * w1 + normal_b * (curl1 * w1 * 1.6)
        builder.quad(mid0, edge_r0, edge_r1, mid1,
                     c0, edge_c0, edge_c1, c1,
                     uvs=((t0, 0.5), (t0, 0.02), (t1, 0.02), (t1, 0.5)))
        builder.quad(mid0, mid1, edge_l1, edge_l0,
                     c0, c1, edge_c1, edge_c0,
                     uvs=((t0, 0.5), (t1, 0.5), (t1, 0.98), (t0, 0.98)))
    frame_sides.append(side_b)
    frame_normals.append(normal_b)
    return LeafRecord(points, azimuth, width, -1, -1, length, fold,
                      color_base, color_tip, segments, vstart, len(builder.verts),
                      frame_sides, frame_normals, curl=curl)


# --------------------------------------------------------------------------- #
# plant configuration / assembly
# --------------------------------------------------------------------------- #
DEFAULT_COLORS = {
    "leaf_base": "#4d7a2a",
    "leaf_tip": "#6f9a35",
    "stem": "#6a8a3a",
    "stem_dark": "#4f6b2b",
    "sheath": "#8a9a4a",
    "panicle": "#8fae4a",
    "grain": "#c9c05a",
    "grain_tip": "#b8b050",
    "seed": "#b08a48",
    "seed_dark": "#8a6630",
    "root": "#d8cbb0",
}


def make_config(**overrides):
    cfg = {
        "name": "plant",
        "height": 0.55,
        "tiller_count": 4,
        "main_lean": 4.0,
        "leaf_count": 5,
        "leaf_len": 0.30,
        "leaf_width": 0.013,
        "leaf_alpha": 60.0,
        "leaf_droop": 58.0,
        "leaf_bend": 6.0,
        "leaf_fold": 0.16,
        "segments": 8,
        "stem_sides": 5,
        "stem_radius": 0.0032,
        "sheath": 0.26,
        "panicle": None,
        "seed": None,
        "colors": dict(DEFAULT_COLORS),
        "rng": 7,
        "detail": 1.0,
    }
    cfg.update(overrides)
    if overrides.get("colors"):
        colors = dict(DEFAULT_COLORS)
        colors.update(overrides["colors"])
        cfg["colors"] = colors
    return cfg


def build_plant(cfg, builder=None, card_mode=False, high_fidelity=False):
    """Assemble a full rice plant.  Returns (builder, leaves, stats).

    card_mode=True skips the 3D panicle and records anchor points so the caller
    can build textured billboard cards in a separate object.
    high_fidelity=True uses continuous thin-shell leaves, dense grids, and
    material slots for leaf / stem / panicle / grain / seed / lesion.
    """
    builder = builder or MeshBuilder()
    builder.paint_lesions = True
    rng = random.Random(cfg["rng"])
    colors = {k: hex_lin(v) for k, v in cfg["colors"].items()}
    detail = cfg.get("detail", 1.0)
    segments = max(3, int(round(cfg["segments"] * detail)))
    stem_sides = max(4, int(round(cfg["stem_sides"] * detail)))
    leaves = []

    tiller_count = cfg["tiller_count"]
    base_height = cfg["height"]
    spread = cfg.get("tiller_spread", 13.0)
    panicle_ranges = []
    panicle_anchors = []
    stems = []
    for tiller in range(tiller_count):
        if tiller == 0:
            azimuth = rng.uniform(0.0, TAU)
            lean = spread * 0.18
            height = base_height
            base_radius = 0.0
        else:
            share = (tiller - 1) / max(1, tiller_count - 1)
            azimuth = TAU * share + rng.uniform(-0.32, 0.32)
            lean = spread * rng.uniform(0.75, 1.30)
            height = base_height * rng.uniform(0.70, 0.94)
            base_radius = rng.uniform(0.010, 0.032)

        base = Vector((math.cos(azimuth) * base_radius,
                       math.sin(azimuth) * base_radius,
                       0.0))
        lean_dir = Vector((math.cos(azimuth), math.sin(azimuth), 0.0))
        top = base + lean_dir * (math.tan(math.radians(lean)) * height) + UP * height

        stem_path = []
        stem_radii = []
        stem_rings = max(3, int(round(3 * detail)))
        for i in range(stem_rings + 1):
            t = i / stem_rings
            point = base.lerp(top, t) + lean_dir * (math.sin(t * math.pi) * 0.006)
            stem_path.append(point)
            radius = cfg["stem_radius"] * lerp(1.30, 0.55, t)
            stem_radii.append(radius)

        def stem_color(i, j, _rings=stem_rings):
            t = i / max(1, _rings)
            return mix(colors["stem_dark"], colors["stem"], smoothstep(0.0, 0.5, t))

        builder.current_material = 1
        builder.tube(stem_path, stem_radii, stem_sides, stem_color)
        stems.append({"path": stem_path, "azimuth": azimuth, "height": height})

        # leaf sheaths wrap the lower 55% of the culm
        sheath_top_t = clamp01(cfg["sheath"])
        sheath_rings = max(2, int(round(2 * detail)))
        sheath_path = []
        sheath_radii = []
        for i in range(sheath_rings + 1):
            t = i / sheath_rings
            stem_t = sheath_top_t * t
            point = stem_path[0].lerp(stem_path[-1], stem_t)
            sheath_path.append(point)
            bulge = 1.0 + 0.28 * math.sin(math.pi * t) ** 2
            sheath_radii.append(cfg["stem_radius"] * lerp(1.55, 1.18, t) * bulge)
        sheath_color = mix(colors["sheath"], colors["stem_dark"], 0.22)
        builder.current_material = 1
        builder.tube(sheath_path, sheath_radii, max(4, stem_sides),
                     lambda i, j: shade(sheath_color, 0.88 + 0.12 * (i % 2)),
                     cap_start=False)

        # leaves spiral around the tiller, lower ones flatter, upper ones upright
        leaf_count = cfg["leaf_count"]
        plant_curl = cfg.get("leaf_curl", 0.0)
        plant_tip_droop = cfg.get("leaf_tip_droop", 0.0)
        for index in range(leaf_count):
            if leaf_count == 1:
                t_node = 0.80
            else:
                t_node = 0.10 + 0.87 * (index / (leaf_count - 1))
            attach = stem_path[min(stem_rings, max(1, int(round(t_node * stem_rings))))]
            leaf_az = math.degrees(azimuth) + index * 137.5 + rng.uniform(-10.0, 10.0)
            rank = index / max(1, leaf_count - 1)
            # lower leaves long/flat, upper leaves shorter and more upright
            length = cfg["leaf_len"] * lerp(1.10, 0.66, rank) * rng.uniform(0.92, 1.08)
            alpha = cfg["leaf_alpha"] * lerp(0.72, 1.12, rank)
            droop = cfg["leaf_droop"] * lerp(1.05, 0.55, rank)
            width = cfg["leaf_width"] * rng.uniform(0.92, 1.08)
            # 病/旱最先表现在下层老叶：卷曲和蔫垂都从低叶开始更重
            curl = plant_curl * lerp(1.18, 0.78, rank)
            tip_droop = plant_tip_droop * lerp(1.22, 0.70, rank)
            # 每片叶略有明暗/黄绿差异，避免整株一个颜色（塑料感的主要来源）
            jitter = 0.93 + 0.14 * (((tiller * 5 + index * 3 + 2) % 7) / 6.0)
            leaf_base = shade(
                mix(colors["leaf_base"], hex_lin("#87903f"), 0.16 * (1.0 - rank)),
                jitter)
            leaf_tip = shade(
                mix(colors["leaf_tip"], hex_lin("#a8a24e"), 0.12 * (1.0 - rank)),
                jitter)
            builder.current_material = 0
            if high_fidelity:
                leaf = add_leaf_hq(
                    builder, attach, leaf_az, length, width, alpha, droop,
                    max(56, segments), leaf_base, leaf_tip,
                    fold=cfg["leaf_fold"], bend=cfg["leaf_bend"],
                    roll=cfg.get("leaf_roll", 12.0) * rng.uniform(0.7, 1.2),
                    across=17, thickness=0.00012,
                    shade_fn=lambda c, t, _s: shade(c, 0.88 + 0.12 * (1.0 - t)),
                    curl=curl, tip_droop=tip_droop,
                )
            else:
                leaf = add_leaf(
                    builder, attach, leaf_az, length, width, alpha, droop,
                    segments, leaf_base, leaf_tip,
                    fold=cfg["leaf_fold"], bend=cfg["leaf_bend"],
                    roll=cfg.get("leaf_roll", 12.0) * rng.uniform(0.7, 1.2),
                    shade_fn=lambda c, t, _s: shade(c, 0.88 + 0.12 * (1.0 - t)),
                    curl=curl, tip_droop=tip_droop,
                )
            leaf.tiller = tiller
            leaf.index = index
            leaves.append(leaf)

        # panicle
        panicle_cfg = cfg.get("panicle")
        if panicle_cfg and tiller < max(1, int(round(tiller_count * 0.70))):
            if card_mode:
                panicle_anchors.append({
                    "base": Vector(stem_path[-1]),
                    "azimuth": azimuth,
                    "cfg": dict(panicle_cfg),
                })
            else:
                pstart = len(builder.verts)
                builder.current_material = 2
                _add_panicle(builder, stem_path[-1], azimuth, lean_dir,
                             panicle_cfg, colors, rng, detail)
                panicle_ranges.append((pstart, len(builder.verts)))

    seed_cfg = cfg.get("seed")
    if seed_cfg:
        builder.current_material = 4
        _add_seed(builder, seed_cfg, colors, rng, detail)

    stats = {
        "tillers": tiller_count,
        "leaves": len(leaves),
        "triangles": builder.triangle_count(),
        "panicle_ranges": panicle_ranges,
        "panicle_anchors": panicle_anchors,
        "stems": stems,
    }
    return builder, leaves, stats


def _add_panicle(builder, base, azimuth, lean_dir, panicle_cfg, colors, rng, detail):
    if detail <= 1.5:
        _add_panicle_impostor(builder, base, azimuth, panicle_cfg, colors, rng)
        return
    return _add_panicle_3d(builder, base, azimuth, lean_dir, panicle_cfg, colors, rng, detail)


def _add_panicle_impostor(builder, base, azimuth, panicle_cfg, colors, rng):
    """Two crossed tapered ribbons that read as a solid panicle at distance."""
    length = panicle_cfg.get("length", 0.20)
    droop = math.radians(panicle_cfg.get("droop", 40.0))
    upright = math.radians(panicle_cfg.get("upright", 70.0))
    grain_color = hex_lin(panicle_cfg.get("grain_color", "#c9c05a"))
    rachis_color = colors["panicle"]
    gold = hex_lin("#e6d58a")

    segments = 5
    az = math.radians(azimuth)
    path = [Vector(base)]
    point = Vector(base)
    for i in range(segments):
        t = (i + 1) / segments
        angle = upright - (upright + droop) * (t ** 1.55)
        az_t = az + math.radians(10.0) * math.sin(t * math.pi)
        direction = Vector((math.cos(angle) * math.cos(az_t),
                            math.cos(angle) * math.sin(az_t),
                            math.sin(angle)))
        point = point + direction * (length / segments)
        path.append(point.copy())

    side_h = Vector((-math.sin(az), math.cos(az), 0.0))
    width = 0.060
    for plane in ("front", "side"):
        prev = None
        for i in range(segments + 1):
            t = i / segments
            p = path[i]
            if i == 0:
                tangent = path[1] - path[0]
            elif i == segments:
                tangent = path[-1] - path[-2]
            else:
                tangent = path[i + 1] - path[i - 1]
            tangent.normalize()
            if plane == "front":
                side = side_h
            else:
                side = tangent.cross(side_h)
                if side.length < 1e-6:
                    side = Vector((1.0, 0.0, 0.0))
                side.normalize()
            profile = 0.15 + 0.85 * (math.sin(math.pi * t) ** 0.7)
            profile *= 1.0 + 0.28 * math.sin(t * 30.0)
            half = width * 0.5 * profile
            center_color = shade(rachis_color, 0.82)
            edge_color = mix(grain_color, gold, 0.12 + 0.18 * t)
            left = p - side * half
            right = p + side * half
            if prev:
                builder.quad(prev[0], prev[1], p, left,
                             prev[2], prev[3], center_color, edge_color)
                builder.quad(prev[1], prev[4], right, p,
                             prev[3], prev[5], edge_color, center_color)
            prev = (left, p, edge_color, center_color, right, edge_color)


def _add_panicle_3d(builder, base, azimuth, lean_dir, panicle_cfg, colors, rng, detail):
    builder.current_material = 2
    length = panicle_cfg.get("length", 0.20)
    droop = math.radians(panicle_cfg.get("droop", 40.0))
    upright = math.radians(panicle_cfg.get("upright", 70.0))
    heavy = detail if detail > 1.5 else 1.0
    grain_count = max(2, int(round(panicle_cfg.get("grains", 24) * heavy)))
    branch_count = max(2, int(round(panicle_cfg.get("branches", 5) * heavy)))
    grain_color = hex_lin(panicle_cfg.get("grain_color", "#c9c05a"))
    grain_tip = hex_lin(panicle_cfg.get("grain_tip", "#b8b050"))
    rachis_color = colors["panicle"]

    segments = max(5, int(round(6 * detail)))
    az = math.radians(azimuth)
    # rachis arcs over and hangs down; a mild S-curve in plan keeps it organic
    path = [Vector(base)]
    point = Vector(base)
    for i in range(segments):
        t = (i + 1) / segments
        angle = upright - (upright + droop) * (t ** 1.55)
        az_t = az + math.radians(14.0) * math.sin(t * math.pi)
        direction = Vector((math.cos(angle) * math.cos(az_t),
                            math.cos(angle) * math.sin(az_t),
                            math.sin(angle)))
        point = point + direction * (length / segments)
        path.append(point.copy())
    radii = [0.0017 * (1.0 - 0.55 * i / segments) for i in range(segments + 1)]
    builder.tube(path, radii, 4, lambda i, j: shade(rachis_color, 0.92 + 0.08 * (i % 2)),
                 cap_start=False)

    grains_per_branch = max(5, int(round(grain_count / branch_count)))
    fan_start, fan_end = math.radians(-120.0), math.radians(120.0)
    for b in range(branch_count):
        bt = 0.24 + 0.72 * (b / max(1, branch_count - 1))
        idx = min(segments, max(1, int(round(bt * segments))))
        origin = path[idx]
        fan_az = az + fan_start + (fan_end - fan_start) * (b / max(1, branch_count - 1))
        branch_len = length * (0.23 - 0.045 * bt) * rng.uniform(0.9, 1.1)
        bp = [origin]
        p = origin.copy()
        bsegs = max(2, int(round(3 * detail)))
        for s in range(bsegs):
            st = (s + 1) / bsegs
            ang = math.radians(42.0) - math.radians(72.0) * st
            direction = Vector((math.cos(ang) * math.cos(fan_az),
                                math.cos(ang) * math.sin(fan_az),
                                math.sin(ang)))
            p = p + direction * (branch_len / bsegs)
            bp.append(p.copy())
        builder.tube(bp, [0.0007] * len(bp), 3,
                     lambda i, j: shade(rachis_color, 0.9), cap_start=False)
        # grains in two alternating rows, tightly packed like a real ear
        for g in range(grains_per_branch):
            gt = (g + 0.7) / max(1, grains_per_branch)
            gi = min(len(bp) - 1, max(1, int(round(gt * (len(bp) - 1)))))
            center = bp[gi]
            tangent = (bp[gi] - bp[max(0, gi - 1)]).normalized()
            out = center - origin
            side = tangent.cross(UP)
            if side.length < 1e-6:
                side = Vector((1.0, 0.0, 0.0))
            side.normalize()
            row = 1.0 if g % 2 == 0 else -1.0
            center = center + side * (row * 0.0042)
            grain_dir = (tangent * 0.52 + side * (row * 0.42) +
                         out.normalized() * 0.12).normalized()
            size = 0.0128 * rng.uniform(0.92, 1.06)
            builder.current_material = 3
            if detail <= 1.5:
                builder.grain(center, grain_dir, size, size * 0.29,
                              grain_color, grain_tip, sides=4)
            else:
                builder.spindle(center, grain_dir, size * 1.05, size * 0.24, 5,
                                grain_color, grain_tip, squash=0.7)
            builder.current_material = 2


def _add_seed(builder, seed_cfg, colors, rng, detail):
    length = seed_cfg.get("length", 0.009)
    center = Vector((0.0, 0.0, length * 0.42))
    builder.spindle(center, UP, length, length * 0.30, 6,
                    colors["seed"], colors["seed_dark"], squash=0.85)
    # tiny coleoptile shoot
    shoot_len = seed_cfg.get("shoot", 0.02)
    path = [center + UP * (length * 0.4)]
    p = path[0].copy()
    steps = max(3, int(round(4 * detail)))
    for i in range(steps):
        t = (i + 1) / steps
        p = p + Vector((0.004 * t, 0.002 * t, shoot_len / steps))
        path.append(p.copy())
    green = mix(colors["leaf_base"], colors["leaf_tip"], 0.35)
    builder.tube(path, [0.0011 * (1.0 - 0.5 * i / steps) for i in range(steps + 1)],
                 4, lambda i, j: green, cap_start=False)


# --------------------------------------------------------------------------- #
# symptoms
# --------------------------------------------------------------------------- #
def recolor_leaf(builder, leaf, fn):
    """Repaint one leaf; fn(t, current_rgba) -> rgba."""
    if leaf.grid_u and leaf.grid_v and leaf.front_start > 0:
        # 高模薄壳：按 u×v 网格定位叶位，否则会把整片叶误当成叶尖
        u_count, v_count = leaf.grid_u, leaf.grid_v
        for layer in (leaf.front_start, leaf.back_start):
            if layer <= 0:
                continue
            for u in range(u_count):
                t = u / max(1, u_count - 1)
                for v in range(v_count):
                    index = layer + u * v_count + v
                    if index >= len(builder.colors):
                        continue
                    current = builder.colors[index]
                    mixed = fn(t, current)
                    builder.colors[index] = (mixed[0], mixed[1], mixed[2],
                                             max(current[3], 0.22))
        return
    segs = max(1, leaf.segs)
    for i in range(leaf.vstart, min(leaf.vend, len(builder.colors))):
        seg = (i - leaf.vstart) // 8
        t = min(1.0, seg / segs)
        current = builder.colors[i]
        mixed = fn(t, current)
        builder.colors[i] = (mixed[0], mixed[1], mixed[2],
                             max(current[3], 0.22))


def recolor_plant(builder, fn):
    """Repaint every vertex; fn(z, current_rgba) -> rgba."""
    for i, v in enumerate(builder.verts):
        builder.colors[i] = fn(v[2], builder.colors[i])


def bend_builder(builder, angle_deg, height, azimuth=90.0, start=0.0):
    """Cantilever-like bend of the whole plant toward `azimuth`."""
    axis_az = math.radians(azimuth)
    axis = Vector((-math.sin(axis_az), math.cos(axis_az), 0.0))
    span = max(1e-5, height)
    for index, value in enumerate(builder.verts):
        weight = smoothstep(start, start + span, value[2])
        point = Vector(value)
        point.rotate(Matrix.Rotation(math.radians(angle_deg) * weight, 4, axis))
        builder.verts[index] = (point.x, point.y, point.z)


def deform_leaf_lesions(builder, leaf, depth=0.0016, darkness=0.38):
    """Sink and darken the leaf grid around every recorded lesion centre."""
    if not leaf.lesions or not leaf.grid_u or not leaf.grid_v:
        return
    u_count, v_count = leaf.grid_u, leaf.grid_v
    lesion_color = (0.16, 0.09, 0.035, 1.0)
    for layer_start, sign in ((leaf.front_start, -1.0), (leaf.back_start, 1.0)):
        if layer_start <= 0:
            continue
        for u in range(u_count):
            t = u / max(1, u_count - 1)
            _, _, normal, _ = leaf.frame(t)
            for v in range(v_count):
                side = -1.0 + 2.0 * v / max(1, v_count - 1)
                weight = 0.0
                for t0, s0, rt, rs in leaf.lesions:
                    dt = (t - t0) / max(1e-4, rt)
                    ds = (side - s0) / max(1e-4, rs)
                    distance = dt * dt + ds * ds
                    if distance < 1.0:
                        weight = max(weight, (1.0 - distance) ** 2)
                if weight <= 0.0:
                    continue
                index = layer_start + u * v_count + v
                if index >= len(builder.verts):
                    continue
                point = Vector(builder.verts[index]) + normal * (sign * depth * weight)
                builder.verts[index] = (point.x, point.y, point.z)
                color = builder.colors[index]
                blended = mix(color, lesion_color, darkness * weight)
                builder.colors[index] = (blended[0], blended[1], blended[2],
                                         max(color[3], darkness * weight))


def paint_leaf_lesion(builder, leaf, t_center, side_t, radius_t, radius_side,
                      color, weight=0.9):
    """Paint a soft, irregular necrotic patch directly onto the leaf grid."""
    if not leaf.grid_u or not leaf.grid_v:
        return
    u_count, v_count = leaf.grid_u, leaf.grid_v
    for layer_start in (leaf.front_start, leaf.back_start):
        if layer_start <= 0:
            continue
        for u in range(u_count):
            t = u / max(1, u_count - 1)
            for v in range(v_count):
                side = -1.0 + 2.0 * v / max(1, v_count - 1)
                phase = t_center * 19.0 + side_t * 11.0
                wobble = 1.0 + 0.14 * math.sin(7.0 * (t + side) + phase)
                dt = (t - t_center) / max(1e-4, radius_t * wobble)
                ds = (side - side_t) / max(1e-4, radius_side * wobble)
                distance = dt * dt + ds * ds
                if distance >= 1.0:
                    continue
                index = layer_start + u * v_count + v
                if index >= len(builder.colors):
                    continue
                amount = weight * ((1.0 - distance) ** 0.62)
                blended = mix(builder.colors[index], color, amount)
                builder.colors[index] = (blended[0], blended[1], blended[2],
                                         max(builder.colors[index][3], amount))


def add_leaf_lesion(builder, leaf, t_center, side_t, radius_t, radius_side,
                    color_outer, color_inner, segments=10, lift=0.00018):
    """Elliptical spot that conforms to the curved leaf surface."""
    previous = builder.current_material
    builder.current_material = 5
    leaf.lesions.append((float(t_center), float(side_t),
                         float(radius_t), float(radius_side)))
    if getattr(builder, "use_decals", False) and getattr(builder, "lesion_texture", None):
        nu, nv = 3, 5
        grid = []
        for i in range(nu + 1):
            row = []
            tt = t_center + (i / nu - 0.5) * 2.0 * radius_t * 0.90
            for j in range(nv + 1):
                ss = side_t + (j / nv - 0.5) * 2.0 * radius_side * 0.90
                point, _, _, _ = leaf.surface_point(
                    min(0.995, max(0.005, tt)),
                    max(-0.94, min(0.94, ss)), 0.00052)
                index = builder.vertex(point, (1.0, 1.0, 1.0, 1.0))
                builder.set_uv(index, j / nv, i / nu)
                row.append(index)
            grid.append(row)
        for i in range(nu):
            for j in range(nv):
                builder.face((grid[i][j], grid[i + 1][j],
                              grid[i + 1][j + 1], grid[i][j + 1]))
        builder.current_material = previous
        return

    if getattr(builder, "paint_lesions", False) and leaf.grid_u:
        paint_leaf_lesion(builder, leaf, t_center, side_t, radius_t,
                          radius_side, color_outer, 0.95)
        paint_leaf_lesion(builder, leaf, t_center, side_t, radius_t * 0.55,
                          radius_side * 0.55, color_inner, 0.95)
        builder.current_material = previous
        return
    rings = []
    for ring_scale, color in ((1.0, color_outer), (0.50, color_inner)):
        ring = []
        for j in range(segments):
            angle = TAU * j / segments
            phase = t_center * 23.0 + side_t * 13.0
            wobble = 1.0 + 0.09 * math.sin(5.0 * angle + phase) \
                + 0.05 * math.sin(9.0 * angle + phase * 1.7)
            t = clamp01(t_center + math.cos(angle) * radius_t * ring_scale * wobble)
            t = min(0.995, max(0.005, t))
            side_t_local = max(-0.94, min(0.94,
                side_t + math.sin(angle) * radius_side * ring_scale * wobble))
            point, _, _, _ = leaf.surface_point(t, side_t_local, lift)
            ring.append(builder.vertex(point, color))
        rings.append(ring)
    center = leaf.surface_point(min(0.995, max(0.005, t_center)), side_t, lift)[0]
    center_index = builder.vertex(center, color_inner)
    for j in range(segments):
        k = (j + 1) % segments
        builder.face((center_index, rings[1][j], rings[1][k]))
        builder.face((rings[1][j], rings[0][j], rings[0][k], rings[1][k]))
    builder.current_material = previous


def add_leaf_streak(builder, leaf, t0, t1, side_from, side_to,
                    color_core, color_edge, steps=6, lift=0.00020, width_scale=1.0):
    """Long lesion band following the blade surface (blight / streak diseases)."""
    previous = builder.current_material
    builder.current_material = 5
    prev = None
    for i in range(steps + 1):
        t = lerp(t0, t1, i / steps)
        taper = math.sin(math.pi * clamp01((t - t0) / max(1e-5, t1 - t0))) ** 0.45
        width = (0.35 + 0.65 * taper) * width_scale
        p_in, _, _, _ = leaf.surface_point(t, max(-0.94, min(0.94, side_from * width)), lift)
        p_out, _, _, _ = leaf.surface_point(t, max(-0.94, min(0.94, side_to * width)), lift)
        if prev:
            builder.quad(prev[0], p_in, p_out, prev[1],
                         color_core, color_core, color_edge, color_edge)
        prev = (p_in, p_out)
    builder.current_material = previous


def add_sheath_lesion(builder, stem_point, azimuth, height, radius,
                      color_outer, color_inner, size=0.012):
    """Cloud-like blotch wrapped around a vertical culm / leaf sheath."""
    previous = builder.current_material
    builder.current_material = 5
    az = math.radians(azimuth)
    radius = max(0.002, radius)
    spread_angle = min(1.15, size / radius * 0.55)
    half_height = size * 0.42
    segments = 10
    rings = []
    for ring_scale, color in ((1.0, color_outer), (0.45, color_inner)):
        ring = []
        for j in range(segments):
            angle = TAU * j / segments
            da = math.cos(angle) * spread_angle * ring_scale
            dz = math.sin(angle) * half_height * ring_scale
            point = (Vector(stem_point) +
                     Vector((math.cos(az + da), math.sin(az + da), 0.0)) * (radius + 0.00025) +
                     Vector((0.0, 0.0, dz)))
            ring.append(builder.vertex(point, color))
        rings.append(ring)
    center = (Vector(stem_point) +
              Vector((math.cos(az), math.sin(az), 0.0)) * (radius + 0.00025))
    center_index = builder.vertex(center, color_inner)
    for j in range(segments):
        k = (j + 1) % segments
        builder.face((center_index, rings[1][j], rings[1][k]))
        builder.face((rings[1][j], rings[0][j], rings[0][k], rings[1][k]))
    builder.current_material = previous


# --------------------------------------------------------------------------- #
# Blender object / material / export
# --------------------------------------------------------------------------- #
def make_panicle_card_material(texture_path: str):
    mat = bpy.data.materials.new("MAT_panicle_card")
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    bsdf = nodes.get("Principled BSDF")
    tex = nodes.new("ShaderNodeTexImage")
    tex.image = bpy.data.images.load(texture_path, check_existing=True)
    tex.image.colorspace_settings.name = "sRGB"
    tex.interpolation = "Linear"
    links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])
    bsdf.inputs["Roughness"].default_value = 0.8
    bsdf.inputs["Metallic"].default_value = 0.0
    mat.use_backface_culling = False
    try:
        mat.blend_method = "CLIP"
    except Exception:
        pass
    try:
        mat.surface_render_method = "DITHERED"
    except Exception:
        pass
    return mat


def build_panicle_cards(anchors, texture_path: str, name: str):
    """Two crossed quads per panicle anchor, UV-mapped to a baked sprite."""
    verts = []
    faces = []
    uvs = []
    width = 0.16
    for anchor in anchors:
        base = Vector(anchor["base"])
        az = math.radians(anchor["azimuth"])
        cfg = anchor["cfg"]
        length = float(cfg.get("length", 0.20))
        outward = Vector((math.cos(az), math.sin(az), 0.0))
        side_h = Vector((-math.sin(az), math.cos(az), 0.0))
        top = base + outward * 0.01
        bottom = base + outward * 0.06 - UP * (length * 0.98)
        for side in (side_h, outward):
            p0 = top - side * (width * 0.5)
            p1 = top + side * (width * 0.5)
            p2 = bottom + side * (width * 0.5)
            p3 = bottom - side * (width * 0.5)
            start = len(verts)
            verts.extend([p0, p1, p2, p3])
            uvs.extend([(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)])
            faces.append((start, start + 1, start + 2, start + 3))

    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([tuple(v) for v in verts], [], faces)
    mesh.validate(verbose=False)
    mesh.update()
    uv_layer = mesh.uv_layers.new(name="UVMap")
    for poly in mesh.polygons:
        for loop_index in poly.loop_indices:
            vertex_index = mesh.loops[loop_index].vertex_index
            uv_layer.data[loop_index].uv = uvs[vertex_index]
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    mesh.materials.append(make_panicle_card_material(texture_path))
    return obj


def builder_to_object(builder: MeshBuilder, name: str, material_name=None,
                      smooth=True, hq=False):
    # keep the model on/above the ground plane (lodged plants dip below z=0)
    if builder.verts:
        lowest = min(v[2] for v in builder.verts)
        if lowest < 0.0:
            builder.verts = [(v[0], v[1], v[2] - lowest) for v in builder.verts]
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(builder.verts, [], builder.faces)
    mesh.validate(verbose=False)
    mesh.update()

    color_layer = mesh.color_attributes.new(name="Col", type="FLOAT_COLOR",
                                            domain="POINT")
    for i, color in enumerate(builder.colors):
        if i < len(color_layer.data):
            color_layer.data[i].color = color
    mesh.color_attributes.active_color = color_layer
    mesh.color_attributes.render_color_index = 0

    if hq and len(builder.uvs) == len(builder.verts):
        uv_layer = mesh.uv_layers.new(name="UVMap")
        for poly in mesh.polygons:
            for loop_index in poly.loop_indices:
                vertex_index = mesh.loops[loop_index].vertex_index
                uv_layer.data[loop_index].uv = builder.uvs[vertex_index]

    if smooth:
        mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    mesh.update()

    # make every closed component point outward
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    mesh.update()

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)

    if TEXTURE_EXPORT and os.path.isfile(ATLAS_IMAGE):
        # 图集模式：所有材质槽重映射到同一张贴图，导出后前端只需一个材质
        uv_layer = mesh.uv_layers[0] if mesh.uv_layers else mesh.uv_layers.new(name="UVMap")
        decal_path = getattr(builder, "lesion_texture", None)
        decal_on = bool(getattr(builder, "use_decals", False)
                        and decal_path and os.path.isfile(decal_path))
        for poly in mesh.polygons:
            slot = builder.face_materials[poly.index] if poly.index < len(builder.face_materials) else 0
            if decal_on and slot == 5:
                continue  # 病斑贴花保留自己的 0-1 UV
            u0, u1 = ATLAS_REGIONS.get(slot, ATLAS_REGIONS[0])
            for loop_index in poly.loop_indices:
                vertex_index = mesh.loops[loop_index].vertex_index
                uv = builder.uvs[vertex_index] if vertex_index < len(builder.uvs) else (0.5, 0.5)
                uv_layer.data[loop_index].uv = (u0 + (u1 - u0) * uv[0], uv[1])
        material = make_atlas_material(material_name or name + "_Mat")
        mesh.materials.append(material)
        for polygon in mesh.polygons:
            polygon.material_index = 0
        if decal_on:
            mesh.materials.append(_make_decal_material(
                (material_name or name + "_Mat") + "_Lesion", decal_path))
            for polygon in mesh.polygons:
                slot = builder.face_materials[polygon.index] if polygon.index < len(builder.face_materials) else 0
                if slot == 5:
                    polygon.material_index = 1
    elif hq:
        materials = make_hq_plant_materials(
            material_name or name + "_Mat",
            lesion_texture=getattr(builder, "lesion_texture", None)
        )
        for material in materials:
            mesh.materials.append(material)
        for index, polygon in enumerate(mesh.polygons):
            slot = builder.face_materials[index] if index < len(builder.face_materials) else 0
            polygon.material_index = max(0, min(len(materials) - 1, slot))
    else:
        material = make_vertex_color_material(material_name or name + "_Mat")
        mesh.materials.append(material)
    return obj


def make_atlas_material(name: str):
    """单材质：底色图集 + 法线 + 粗糙度，顶点色继续作为阶段/病斑染色。"""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    bsdf = nodes.get("Principled BSDF")

    tex = nodes.new("ShaderNodeTexImage")
    tex.location = (-560, 260)
    tex.image = bpy.data.images.load(ATLAS_IMAGE, check_existing=True)
    tex.image.colorspace_settings.name = "sRGB"
    tex.interpolation = "Linear"
    links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    if "Alpha" in [socket.name for socket in bsdf.inputs]:
        links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])

    if os.path.isfile(ATLAS_NORMAL):
        normal_tex = nodes.new("ShaderNodeTexImage")
        normal_tex.location = (-560, 20)
        normal_tex.image = bpy.data.images.load(ATLAS_NORMAL, check_existing=True)
        normal_tex.image.colorspace_settings.name = "Non-Color"
        normal_map = nodes.new("ShaderNodeNormalMap")
        normal_map.location = (-280, 20)
        normal_map.inputs["Strength"].default_value = 0.85
        links.new(normal_tex.outputs["Color"], normal_map.inputs["Color"])
        links.new(normal_map.outputs["Normal"], bsdf.inputs["Normal"])

    if os.path.isfile(ATLAS_ROUGHNESS):
        rough_tex = nodes.new("ShaderNodeTexImage")
        rough_tex.location = (-560, -220)
        rough_tex.image = bpy.data.images.load(ATLAS_ROUGHNESS, check_existing=True)
        rough_tex.image.colorspace_settings.name = "Non-Color"
        links.new(rough_tex.outputs["Color"], bsdf.inputs["Roughness"])

    bsdf.inputs["Metallic"].default_value = 0.0
    try:
        bsdf.inputs["IOR"].default_value = 1.42
        bsdf.inputs["Specular IOR Level"].default_value = 0.42
        bsdf.inputs["Sheen Weight"].default_value = 0.25
        bsdf.inputs["Sheen Roughness"].default_value = 0.65
        bsdf.inputs["Subsurface Weight"].default_value = 0.06
        bsdf.inputs["Subsurface Radius"].default_value = (0.8, 0.35, 0.1)
        bsdf.inputs["Subsurface Scale"].default_value = 0.015
    except Exception:
        pass

    mat.use_backface_culling = False
    for attr, value in (("blend_method", "CLIP"), ("alpha_threshold", 0.35),
                        ("show_transparent_back", False)):
        try:
            setattr(mat, attr, value)
        except Exception:
            pass
    return mat


def _hq_part_material(name, roughness, sss=0.0, transmission=0.0, sheen=0.0,
                      bump=0.004, veins=False, color=(0.2, 0.35, 0.1, 1.0),
                      specular=0.35, albedo_texture=None, texture_scale_u=1.0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    bsdf = nodes.get("Principled BSDF")

    attr = nodes.new("ShaderNodeVertexColor")
    attr.layer_name = "Col"
    attr.location = (-620, 300)

    texcoord = nodes.new("ShaderNodeTexCoord")
    texcoord.location = (-820, -80)

    base_output = attr.outputs["Color"]
    if veins:
        mottle = nodes.new("ShaderNodeTexNoise")
        mottle.inputs["Scale"].default_value = 4.5
        mottle.inputs["Detail"].default_value = 5.0
        mottle.inputs["Roughness"].default_value = 0.55
        mottle.location = (-600, 120)
        links.new(texcoord.outputs["UV"], mottle.inputs["Vector"])
        ramp = nodes.new("ShaderNodeValToRGB")
        ramp.color_ramp.elements[0].position = 0.32
        ramp.color_ramp.elements[0].color = (0.55, 0.62, 0.45, 1.0)
        ramp.color_ramp.elements[1].color = (1.0, 1.0, 0.94, 1.0)
        ramp.location = (-380, 120)
        links.new(mottle.outputs["Fac"], ramp.inputs["Fac"])
        mix = nodes.new("ShaderNodeMixRGB")
        mix.blend_type = "MULTIPLY"
        mix.inputs["Fac"].default_value = 0.70
        mix.location = (-170, 220)
        links.new(attr.outputs["Color"], mix.inputs["Color1"])
        links.new(ramp.outputs["Color"], mix.inputs["Color2"])
        base_output = mix.outputs["Color"]
    links.new(base_output, bsdf.inputs["Base Color"])

    noise = nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 240.0
    noise.inputs["Detail"].default_value = 8.0
    noise.inputs["Roughness"].default_value = 0.58
    noise.location = (-600, -120)
    links.new(texcoord.outputs["UV"], noise.inputs["Vector"])

    bump_noise = nodes.new("ShaderNodeBump")
    bump_noise.inputs["Strength"].default_value = bump
    bump_noise.inputs["Distance"].default_value = 0.0015
    bump_noise.location = (-300, -160)
    links.new(noise.outputs["Fac"], bump_noise.inputs["Height"])

    if veins:
        wave = nodes.new("ShaderNodeTexWave")
        wave.wave_type = "BANDS"
        wave.bands_direction = "Y"
        wave.inputs["Scale"].default_value = 14.0
        wave.inputs["Distortion"].default_value = 3.5
        wave.inputs["Detail"].default_value = 2.0
        wave.location = (-600, -380)
        links.new(texcoord.outputs["UV"], wave.inputs["Vector"])
        math_node = nodes.new("ShaderNodeMath")
        math_node.operation = "MULTIPLY"
        math_node.inputs[1].default_value = 0.20
        math_node.location = (-380, -360)
        links.new(wave.outputs["Fac"], math_node.inputs[0])
        vein_mix = nodes.new("ShaderNodeMixRGB")
        vein_mix.blend_type = "MIX"
        vein_mix.inputs["Color2"].default_value = (0.42, 0.52, 0.22, 1.0)
        vein_mix.location = (-120, 80)
        links.new(base_output, vein_mix.inputs["Color1"])
        links.new(math_node.outputs["Value"], vein_mix.inputs["Fac"])
        links.new(vein_mix.outputs["Color"], bsdf.inputs["Base Color"])
        bump_vein = nodes.new("ShaderNodeBump")
        bump_vein.inputs["Strength"].default_value = 0.22
        bump_vein.inputs["Distance"].default_value = 0.0012
        bump_vein.location = (-300, -380)
        links.new(wave.outputs["Fac"], bump_vein.inputs["Height"])
        links.new(bump_vein.outputs["Normal"], bump_noise.inputs["Normal"])
    links.new(bump_noise.outputs["Normal"], bsdf.inputs["Normal"])

    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = 0.0
    try:
        bsdf.inputs["IOR"].default_value = 1.42
        bsdf.inputs["Transmission Weight"].default_value = transmission
        bsdf.inputs["Subsurface Weight"].default_value = sss
        bsdf.inputs["Subsurface Radius"].default_value = (1.0, 0.30, 0.12)
        bsdf.inputs["Subsurface Scale"].default_value = 0.02
        bsdf.inputs["Sheen Weight"].default_value = sheen
        bsdf.inputs["Sheen Roughness"].default_value = 0.55
        bsdf.inputs["Specular IOR Level"].default_value = specular
    except Exception:
        pass

    if albedo_texture and os.path.isfile(albedo_texture):
        tex = nodes.new("ShaderNodeTexImage")
        tex.image = bpy.data.images.load(albedo_texture, check_existing=True)
        tex.image.colorspace_settings.name = "sRGB"
        tex.interpolation = "Linear"
        tex.extension = "REPEAT"
        tex.location = (-620, 620)
        if abs(texture_scale_u - 1.0) > 1e-6:
            mapping = nodes.new("ShaderNodeMapping")
            mapping.inputs["Scale"].default_value = (texture_scale_u, 1.0, 1.0)
            mapping.location = (-820, 620)
            links.new(texcoord.outputs["UV"], mapping.inputs["Vector"])
            links.new(mapping.outputs["Vector"], tex.inputs["Vector"])
        else:
            links.new(texcoord.outputs["UV"], tex.inputs["Vector"])
        mix_tex = nodes.new("ShaderNodeMixRGB")
        mix_tex.blend_type = "MIX"
        mix_tex.location = (-160, 600)
        links.new(tex.outputs["Color"], mix_tex.inputs["Color1"])
        links.new(attr.outputs["Color"], mix_tex.inputs["Color2"])
        links.new(attr.outputs["Alpha"], mix_tex.inputs["Fac"])
        links.new(mix_tex.outputs["Color"], bsdf.inputs["Base Color"])
        bump_tex = nodes.new("ShaderNodeBump")
        bump_tex.inputs["Strength"].default_value = 0.10
        bump_tex.inputs["Distance"].default_value = 0.0010
        bump_tex.location = (-160, 420)
        links.new(tex.outputs["Color"], bump_tex.inputs["Height"])
        links.new(bump_tex.outputs["Normal"], bsdf.inputs["Normal"])

    mat.use_backface_culling = False
    mat.diffuse_color = color
    return mat


def make_hq_plant_materials(base_name: str, lesion_texture=None):
    """Leaf / stem / panicle / grain / seed / lesion material slots."""
    lesion = _hq_part_material(base_name + "_Lesion", 0.95, bump=0.0040,
                               specular=0.12, color=(0.22, 0.14, 0.06, 1))
    if lesion_texture and os.path.isfile(lesion_texture):
        lesion = _make_decal_material(base_name + "_Lesion", lesion_texture)
    return [
        _hq_part_material(base_name + "_Leaf", 0.95, sss=0.0, transmission=0.0,
                          sheen=0.0, bump=0.0022, veins=True,
                          specular=0.0, color=(0.14, 0.30, 0.07, 1),
                          albedo_texture=os.path.join(
                              os.path.dirname(os.path.dirname(
                                  os.path.dirname(os.path.abspath(__file__)))),
                              "assets", "blender", "rice_textures",
                              "leaf_tile.png"),
                          texture_scale_u=3.0),
        _hq_part_material(base_name + "_Stem", 0.62, sss=0.03, sheen=0.05,
                          bump=0.0030, specular=0.28, color=(0.18, 0.30, 0.09, 1)),
        _hq_part_material(base_name + "_Panicle", 0.72, sheen=0.06,
                          bump=0.0035, specular=0.25, color=(0.30, 0.34, 0.10, 1)),
        _hq_part_material(base_name + "_Grain", 0.38, sss=0.04, sheen=0.18,
                          bump=0.0015, specular=0.40, color=(0.55, 0.45, 0.12, 1)),
        _hq_part_material(base_name + "_Seed", 0.62, bump=0.0030,
                          specular=0.25, color=(0.28, 0.22, 0.10, 1)),
        lesion,
    ]


def _make_decal_material(name, texture_path):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    output = nodes.get("Material Output")
    bsdf = nodes.get("Principled BSDF")
    tex = nodes.new("ShaderNodeTexImage")
    tex.image = bpy.data.images.load(texture_path, check_existing=True)
    tex.image.colorspace_settings.name = "sRGB"
    tex.interpolation = "Linear"
    links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.92
    bsdf.inputs["Metallic"].default_value = 0.0
    try:
        bsdf.inputs["Specular IOR Level"].default_value = 0.08
    except Exception:
        pass

    transparent = nodes.new("ShaderNodeBsdfTransparent")
    greater = nodes.new("ShaderNodeMath")
    greater.operation = "GREATER_THAN"
    greater.inputs[1].default_value = 0.28
    links.new(tex.outputs["Alpha"], greater.inputs[0])
    mix = nodes.new("ShaderNodeMixShader")
    links.new(greater.outputs["Value"], mix.inputs["Fac"])
    links.new(transparent.outputs["BSDF"], mix.inputs[1])
    links.new(bsdf.outputs["BSDF"], mix.inputs[2])
    links.new(mix.outputs["Shader"], output.inputs["Surface"])
    mat.use_backface_culling = False
    mat.diffuse_color = (0.25, 0.16, 0.08, 1.0)
    return mat


def make_vertex_color_material(name: str):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    bsdf = nodes.get("Principled BSDF")
    attr = nodes.new("ShaderNodeVertexColor")
    attr.layer_name = "Col"
    attr.location = (-320, 240)
    links.new(attr.outputs["Color"], bsdf.inputs["Base Color"])
    bsdf.inputs["Roughness"].default_value = 0.62
    bsdf.inputs["Metallic"].default_value = 0.0
    mat.use_backface_culling = False
    mat.diffuse_color = (0.22, 0.42, 0.10, 1.0)
    return mat


def make_hq_vertex_color_material(name: str):
    """写真向材质：顶点色 + 轻微噪声凹凸 + 叶片次表面散射 + 柔和 sheen。"""
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    links = mat.node_tree.links
    bsdf = nodes.get("Principled BSDF")

    attr = nodes.new("ShaderNodeVertexColor")
    attr.layer_name = "Col"
    attr.location = (-520, 260)
    links.new(attr.outputs["Color"], bsdf.inputs["Base Color"])

    geometry = nodes.new("ShaderNodeNewGeometry")
    noise = nodes.new("ShaderNodeTexNoise")
    noise.inputs["Scale"].default_value = 180.0
    noise.inputs["Detail"].default_value = 8.0
    noise.inputs["Roughness"].default_value = 0.55
    noise.location = (-520, -60)
    links.new(geometry.outputs["Position"], noise.inputs["Vector"])

    bump = nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.006
    bump.location = (-220, -60)
    links.new(noise.outputs["Fac"], bump.inputs["Height"])
    links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    bsdf.inputs["Roughness"].default_value = 0.52
    bsdf.inputs["Metallic"].default_value = 0.0
    try:
        bsdf.inputs["Subsurface Weight"].default_value = 0.06
        bsdf.inputs["Subsurface Radius"].default_value = (1.0, 0.35, 0.15)
        bsdf.inputs["Subsurface Scale"].default_value = 0.05
    except Exception:
        pass
    try:
        bsdf.inputs["Sheen Weight"].default_value = 0.30
        bsdf.inputs["Sheen Roughness"].default_value = 0.55
    except Exception:
        pass
    mat.use_backface_culling = False
    mat.diffuse_color = (0.24, 0.48, 0.12, 1.0)
    return mat


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0
    scene.render.fps = 24
    return scene


def save_blend(path: str):
    os_dir = __import__("os").path.dirname(path)
    __import__("os").makedirs(os_dir, exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=path)
    return path


def export_glb(path: str, objects, texcoords: bool = True):
    import os
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objects:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.export_scene.gltf(
        filepath=path,
        export_format="GLB",
        use_selection=True,
        export_apply=True,
        export_yup=True,
        export_vertex_color="ACTIVE",
        export_normals=True,
        export_tangents=True,
        export_texcoords=texcoords,
        export_image_format="AUTO",
        export_cameras=False,
        export_lights=False,
        export_attributes=False,
    )
    return path


def mesh_stats(obj):
    mesh = obj.data
    triangles = sum(max(0, len(p.vertices) - 2) for p in mesh.polygons)
    xs = [v.co.x for v in mesh.vertices]
    ys = [v.co.y for v in mesh.vertices]
    zs = [v.co.z for v in mesh.vertices]
    return {
        "verts": len(mesh.vertices),
        "faces": len(mesh.polygons),
        "triangles": triangles,
        "bbox_min": [min(xs), min(ys), min(zs)],
        "bbox_max": [max(xs), max(ys), max(zs)],
    }

