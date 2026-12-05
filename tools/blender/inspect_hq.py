import bpy

files = [
    r"D:\AgriculturalTest\assets\blender\rice_diseases_hq\rice_disease_blast_hq.blend",
    r"D:\AgriculturalTest\assets\blender\rice_diseases_hq\rice_disease_brown_spot_hq.blend",
]

for path in files:
    bpy.ops.wm.open_mainfile(filepath=path)
    print("====", path)
    scene = bpy.context.scene
    print("camera", scene.camera.name if scene.camera else None,
          "engine", scene.render.engine,
          "frames", scene.frame_start, scene.frame_end)
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type != "VIEW_3D":
                continue
            for space in area.spaces:
                if space.type != "VIEW_3D":
                    continue
                print("SHADING", screen.name, space.shading.type, space.shading.color_type,
                      space.shading.light)
                break
            break
        else:
            continue
        break
    for obj in scene.objects:
        if obj.type != "MESH" or not obj.name.startswith("Rice_"):
            continue
        mesh = obj.data
        print("OBJ", obj.name, "verts", len(mesh.vertices),
              "tris", sum(max(0, len(p.vertices) - 2) for p in mesh.polygons),
              "mats", [m.name for m in mesh.materials],
              "colors", [c.name for c in mesh.color_attributes],
              "active", mesh.color_attributes.active_color.name if mesh.color_attributes.active_color else None)
        for mat in mesh.materials:
            if not mat or not mat.use_nodes:
                continue
            bsdf = mat.node_tree.nodes.get("Principled BSDF")
            base = bsdf.inputs["Base Color"] if bsdf else None
            print("  MAT", mat.name, "diffuse", tuple(round(v, 3) for v in mat.diffuse_color),
                  "base_linked", bool(base and base.is_linked),
                  "rough", round(bsdf.inputs["Roughness"].default_value, 3) if bsdf else None)
        col = mesh.color_attributes.active_color
        if col:
            brown = green = 0
            for i in range(0, len(col.data), 7):
                c = col.data[i].color
                if c[0] > c[1] * 1.15 and c[0] > c[2] * 1.3:
                    brown += 1
                elif c[1] > c[0] * 1.1:
                    green += 1
            print("  COLOR_SAMPLE brown", brown, "green", green)
