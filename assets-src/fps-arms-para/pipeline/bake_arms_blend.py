# ETAP 2 bake FINAL: fully deterministic, no operators, no parent traps.
# 1) unparent mesh from armature (armature MODIFIER keeps the skin binding)
# 2) strip constraints, clear pose; re-parent hands under forearms; drop .control
# 3) bake flip M + uniform scale into edit_bones (from SNAPSHOT — connected bones!)
#    and into mesh data; all object matrices -> identity
# 4) verify: chain lengths, reach, mesh bounds, identity worlds
import bpy, math
from mathutils import Matrix, Vector

SRC = "/home/user/VAST-GAME/assets-src/fps-arms-para/FPS_ARMS_RIG_1.blend"
REACH = 0.52

bpy.ops.wm.open_mainfile(filepath=SRC)
arm_ob = next(o for o in bpy.data.objects if o.type == "ARMATURE")
body = next(o for o in bpy.data.objects if o.type == "MESH")

B0 = arm_ob.data.bones
pairs = [("clavicle.R","deltoid.R"),("deltoid.R","upper_arm.R"),("upper_arm.R","forearm.R"),
         ("forearm.R","hand.R"),("hand.R","palm_index.R"),("palm_index.R","f_index.01.R"),
         ("f_index.01.R","f_index.02.R"),("f_index.02.R","f_index.03.R")]
raw_len = {(a, b): (B0[b].head_local - B0[a].head_local).length for a, b in pairs}
reach_raw = (B0["hand.R"].head_local - B0["upper_arm.R"].head_local).length
s = REACH / reach_raw
M = Matrix.Scale(s, 4) @ arm_ob.matrix_world.copy()   # rot180(Z)+t, then scale
print(f"reach raw {reach_raw:.4f} -> s {s:.6f}")

# --- 1) unparent the mesh (modifier keeps the binding) -------------------------
mw = body.matrix_world.copy()
body.parent = None
body.matrix_world = mw

# --- 2) rest pose, constraints, pose storage -----------------------------------
arm_ob.data.pose_position = "REST"
for pb in arm_ob.pose.bones:
    for c in list(pb.constraints):
        pb.constraints.remove(c)
    pb.matrix_basis = Matrix.Identity(4)

# --- 3a) armature: snapshot, bake M into edit bones, re-parent hands ------------
bpy.context.view_layer.objects.active = arm_ob
bpy.ops.object.mode_set(mode="EDIT")
raw_ht = {b.name: (b.head.copy(), b.tail.copy(), b.matrix.copy()) for b in arm_ob.data.edit_bones}
eb = arm_ob.data.edit_bones
for b in eb:
    h0, t0, bm = raw_ht[b.name]
    h = M @ h0
    t = M @ t0
    b.head, b.tail = h, t
    ydir = (t - h).normalized()
    old_z = (bm.to_3x3() @ Vector((0, 0, 1))).normalized()
    new_z = (M.to_3x3() @ old_z).normalized()
    ref = ydir.cross(Vector((0, 0, 1)))
    if ref.length < 1e-6:
        ref = Vector((1, 0, 0))
    ref.normalize()
    proj = new_z - ydir * new_z.dot(ydir)
    if proj.length < 1e-6:
        b.roll = 0.0
    else:
        proj.normalize()
        ang = math.acos(max(-1.0, min(1.0, ref.dot(proj))))
        b.roll = ang if ydir.dot(ydir.cross(ref).cross(proj)) >= 0 else -ang
for name in [b.name for b in eb if b.name.endswith(".control")]:
    side = name.split(".")[1]
    for b in eb:
        if b.parent and b.parent.name == name:
            b.parent = eb[f"forearm.{side}"]
            b.use_connect = False
    eb.remove(eb[name])
bpy.ops.object.mode_set(mode="OBJECT")
arm_ob.matrix_world = Matrix.Identity(4)

# --- 3b) mesh: bake M into data, object -> identity ----------------------------
body.data.transform(M)
body.matrix_world = Matrix.Identity(4)

# --- 4) verify -------------------------------------------------------------------
bpy.context.view_layer.update()
_ = bpy.context.evaluated_depsgraph_get()
B = arm_ob.data.bones
ok = True
for a, b in pairs:
    d = (B[b].head_local - B[a].head_local).length
    want = raw_len[(a, b)] * s
    good = abs(d - want) < 1e-4
    ok = ok and good
    print(f"chain {a}->{b}: {d:.4f} want {want:.4f} {'OK' if good else 'BAD'}")
reach2 = (B["hand.R"].head_local - B["upper_arm.R"].head_local).length
print(f"reach {reach2:.4f} handParent {B['hand.R'].parent.name} bones {len(B)}")
ok = ok and abs(reach2 - REACH) < 1e-3 and B["hand.R"].parent.name == "forearm.R"
xs = [v.co.x for v in body.data.vertices]
zs = [v.co.z for v in body.data.vertices]
ys = [v.co.y for v in body.data.vertices]
mesh_ok = abs(max(xs) - 0.623) < 0.02 and abs(min(xs) + 0.623) < 0.02
print(f"mesh x: {min(xs):.3f}..{max(xs):.3f} y: {min(ys):.3f}..{max(ys):.3f} z: {min(zs):.3f}..{max(zs):.3f} {'OK' if mesh_ok else 'BAD'}")
for ob in (arm_ob, body):
    mwv = ob.matrix_world
    ident = all(abs(mwv[i][j] - (1.0 if i == j else 0.0)) < 1e-6 for i in range(4) for j in range(4))
    print(f"world {ob.name}: {'I' if ident else 'NOT I'}")
    ok = ok and ident
if not ok or not mesh_ok:
    raise SystemExit("ABORT: verification failed")

# --- node material with texture ---------------------------------------------------
m = body.data.materials[0]
m.use_nodes = True
nt = m.node_tree
for n in list(nt.nodes):
    nt.nodes.remove(n)
outn = nt.nodes.new("ShaderNodeOutputMaterial")
bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
nt.links.new(bsdf.outputs["BSDF"], outn.inputs["Surface"])
img = bpy.data.images["new_diff"]
tex = nt.nodes.new("ShaderNodeTexImage")
tex.image = img
tex.image.colorspace_settings.name = "sRGB"
nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
if not img.packed_file:
    img.pack()

bpy.ops.wm.save_as_mainfile(filepath="/tmp/arms_baked.blend")
print("baked blend saved")
