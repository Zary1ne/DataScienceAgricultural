import bpy

path = r"D:\AgriculturalTest\assets\blender\rice_diseases\rice_disease_blast.blend"
bpy.ops.wm.open_mainfile(filepath=path)
scene = bpy.context.scene
print("CAMERA", scene.camera.name if scene.camera else None)
print("OBJECTS", [o.name for o in scene.objects])
for screen in bpy.data.screens:
    for area in screen.areas:
        if area.type == "VIEW_3D":
            for space in area.spaces:
                if space.type == "VIEW_3D":
                    print("SHADING", screen.name, space.shading.type, space.shading.color_type)
                    raise SystemExit
