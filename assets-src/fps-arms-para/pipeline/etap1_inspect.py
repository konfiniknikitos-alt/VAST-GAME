# ETAP 1: full technical analysis of FPS_ARMS_RIG_1.blend (para, CC0)
import bpy, json, sys
from mathutils import Vector

PATH = "/home/user/VAST-GAME/assets-src/fps-arms-para/FPS_ARMS_RIG_1.blend"
bpy.ops.wm.open_mainfile(filepath=PATH)

rep = {}
print("== OBJECTS ==")
rep["objects"] = []
for ob in bpy.data.objects:
    rep["objects"].append({"name": ob.name, "type": ob.type,
                           "dims": [round(v, 4) for v in ob.dimensions],
                           "scale": [round(v, 4) for v in ob.scale]})
    print(f"{ob.type:10s} {ob.name:30s} dims={[round(v,3) for v in ob.dimensions]} scale={[round(v,3) for v in ob.scale]}")

print("\n== MESHES ==")
rep["meshes"] = []
for ob in bpy.data.objects:
    if ob.type != "MESH":
        continue
    me = ob.data
    vgs = [{"name": vg.name, "verts": int(vg.index)} for vg in ob.vertex_groups]
    mats = []
    for m in ob.data.materials:
        texs = []
        if m and m.use_nodes:
            for n in m.node_tree.nodes:
                if n.type == "TEX_IMAGE" and n.image:
                    texs.append({"name": n.image.name, "path": n.image.filepath,
                                 "size": list(n.image.size)})
        elif m and m.texture_slots:
            for slot in m.texture_slots:
                if slot and slot.texture and slot.texture.image:
                    texs.append({"name": slot.texture.image.name, "path": slot.texture.image.filepath,
                                 "size": list(slot.texture.image.size)})
        mats.append({"name": m.name if m else None, "textures": texs})
    uvs = [uv.name for uv in me.uv_layers]
    rep["meshes"].append({"name": ob.name, "verts": len(me.vertices), "polys": len(me.polygons),
                          "uvs": uvs, "vertex_groups": vgs, "materials": mats,
                          "modifiers": [md.type for md in ob.modifiers]})
    print(f"{ob.name}: verts={len(me.vertices)} polys={len(me.polygons)} uvs={uvs}")
    print(f"  modifiers: {[md.type for md in ob.modifiers]}")
    print(f"  vertex_groups({len(vgs)}): {[v['name'] for v in vgs]}")
    for m in mats:
        print(f"  material {m['name']}: textures={m['textures']}")

print("\n== ARMATURES ==")
rep["armatures"] = []
for ob in bpy.data.objects:
    if ob.type != "ARMATURE":
        continue
    arm = ob.data
    print(f"armature {ob.name}: bones={len(arm.bones)}")
    bone_rows = []
    for b in arm.bones:
        pb = ob.pose.bones.get(b.name)
        cons = []
        if pb:
            for c in pb.constraints:
                cons.append({"type": c.type,
                             "target": getattr(getattr(c, "target", None), "name", None),
                             "subtarget": getattr(c, "subtarget", "")})
        axis = {"x": [round(v, 3) for v in (b.matrix_local.to_3x3() @ Vector((1,0,0)))],
                "y": [round(v, 3) for v in (b.matrix_local.to_3x3() @ Vector((0,1,0)))],
                "z": [round(v, 3) for v in (b.matrix_local.to_3x3() @ Vector((0,0,1)))]}
        row = {"name": b.name, "parent": b.parent.name if b.parent else None,
               "deform": b.use_deform, "head": [round(v, 4) for v in b.head_local],
               "tail": [round(v, 4) for v in b.tail_local],
               "len": round((b.tail_local - b.head_local).length, 4),
               "constraints": cons, "axis": axis}
        bone_rows.append(row)
        ik_mark = " IK!" if any(c["type"] == "IK" for c in cons) else ""
        print(f"  {b.name:22s} parent={b.parent.name if b.parent else '-':20s} deform={b.use_deform} len={row['len']:.4f}{ik_mark}")
        for c in cons:
            print(f"      constraint {c['type']} target={c['target']} subtarget={c['subtarget']}")
    rep["armatures"].append({"name": ob.name, "bones": bone_rows})

print("\n== IK SUMMARY ==")
iks = [c for a in rep["armatures"] for b in a["bones"] for c in b["constraints"] if c["type"] == "IK"]
handles = [b["name"] for a in rep["armatures"] for b in a["bones"] if b["name"].lower().startswith(("handle", "ik", "ctrl", "control", "target"))]
print("IK constraints:", iks)
print("handle/ik/ctrl bones:", handles)
rep["ik_constraints"] = iks
rep["handle_bones"] = handles

print("\n== SCENE ==")
sc = bpy.context.scene
print("unit system:", sc.unit_settings.system, "scale_length:", sc.unit_settings.scale_length)

with open("/home/user/VAST-GAME/assets-src/fps-arms-para/etap1_report.json", "w") as f:
    json.dump(rep, f, indent=1)
print("\nREPORT SAVED etap1_report.json")
