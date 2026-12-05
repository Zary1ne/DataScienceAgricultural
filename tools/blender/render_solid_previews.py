"""Render Solid + Vertex Color previews from the saved HQ cameras."""

import glob
import os

import bpy

import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import render_lib as V

ROOT = r"D:\AgriculturalTest\assets\blender\rice_diseases_hq"
PREVIEW = os.path.join(ROOT, "previews")


def main():
    for path in sorted(glob.glob(os.path.join(ROOT, "rice_disease_*_hq.blend"))):
        key = os.path.basename(path).replace("rice_disease_", "").replace("_hq.blend", "")
        bpy.ops.wm.open_mainfile(filepath=path)
        scene = bpy.context.scene
        V.configure_workbench(scene, bg=(0.13, 0.15, 0.14))
        scene.render.film_transparent = True
        out = os.path.join(PREVIEW, f"{key}_solid.png")
        V.render_image(out, res=(900, 900))
        print("SOLID", out)


main()
