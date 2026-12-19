# ETAP 2b: export GLB from the BAKED blend in a FRESH process (no stale depsgraph)
import bpy, os
from mathutils import Vector

IN = "/tmp/arms_baked.blend"
OUT = "/home/user/VAST-GAME/assets-src/fps-arms-para/fps_arms_para.glb"
REACH = 0.52

bpy.ops.wm.open_mainfile(filepath=IN)
arm_ob = next(o for o in bpy.data.objects if o.type == "ARMATURE")
body = next(o for o in bpy.data.objects if o.type == "MESH")

B = arm_ob.data.bones
pairs = [("upper_arm.R","forearm.R"),("forearm.R","hand.R"),("palm_index.R","f_index.01.R")]
reach = (B["hand.R"].head_local - B["upper_arm.R"].head_local).length
print(f"open: reach={reach:.4f} handParent={B['hand.R'].parent.name} bones={len(B)}")
for a, b in pairs:
    print(f"  |{a}->{b}| = {(B[b].head_local - B[a].head_local).length:.4f}")
assert B["hand.R"].parent.name == "forearm.R"

bpy.context.view_layer.update()
bpy.ops.export_scene.gltf(
    filepath=OUT,
    export_format="GLB",
    export_animations=False,
    export_apply=False,
    export_yup=True,
    export_skins=True,
    export_all_influences=False,
    export_materials="EXPORT",
    export_image_format="AUTO",
    export_morph=False,
    export_cameras=False,
)
print("exported:", OUT, os.path.getsize(OUT), "bytes")
