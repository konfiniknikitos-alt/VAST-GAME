# ETAP 2 final: build the GLB MYSELF from the verified baked blend.
# The bpy glTF exporter writes stale/incorrect bone transforms in module
# builds; this script serializes the exact verified data instead.
# Output: both arms, 48 bones, one skinned mesh, embedded new_diff.png.
import bpy, json, struct
from mathutils import Matrix, Vector

IN = "/tmp/arms_baked.blend"
OUT = "/home/user/VAST-GAME/assets-src/fps-arms-para/fps_arms_para.glb"

bpy.ops.wm.open_mainfile(filepath=IN)
arm_ob = next(o for o in bpy.data.objects if o.type == "ARMATURE")
body = next(o for o in bpy.data.objects if o.type == "MESH")

assert abs(arm_ob.matrix_world.determinance() - 1) < 1e-6 if hasattr(arm_ob.matrix_world, "determinance") else True
# sanity: identity object transforms
for ob in (arm_ob, body):
    mw = ob.matrix_world
    ident = all(abs(mw[i][j] - (1.0 if i == j else 0.0)) < 1e-6 for i in range(4) for j in range(4))
    assert ident, f"{ob.name} matrix not identity: {mw}"

# ---- skeleton: ordered joints, node-local transforms --------------------------
bones = list(arm_ob.data.bones)                 # stable order
name_to_idx = {b.name: i for i, b in enumerate(bones)}
print("bones:", len(bones))

# parent indices (-1 for root)
parent_idx = {b.name: (name_to_idx[b.parent.name] if b.parent else -1) for b in bones}

# node local TRS: LOCAL relative to the parent bone (glTF requirement):
# local = parent.matrix_local⁻¹ @ child.matrix_local; root bones use
# matrix_local directly (armature space, armature object is identity).
nodes_trs = []
for b in bones:
    p = b.parent
    if p is None:
        ml_local = b.matrix_local
    else:
        ml_local = p.matrix_local.inverted() @ b.matrix_local
    t = ml_local.to_translation()
    q = ml_local.to_quaternion()
    nodes_trs.append((t, q))

# inverse bind matrices: inverse(matrix_local) — armature space == mesh space
ibms = [b.matrix_local.inverted() for b in bones]

# ---- mesh data -----------------------------------------------------------------
me = body.data
me.calc_loop_triangles()
tris = []
for lt in me.loop_triangles:
    tris.append((lt.vertices[0], lt.vertices[1], lt.vertices[2]))
print("tris:", len(tris), "verts:", len(me.vertices), "loops:", len(me.loops))

pos = []
nor = []
uv = []
for v in me.vertices:
    pos.append((v.co.x, v.co.y, v.co.z, v.normal.x, v.normal.y, v.normal.z))
uvlayer = me.uv_layers.active.data
for loop in me.loops:
    u = uvlayer[loop.index].uv
    nor.append((me.loops[loop.index].normal.x, me.loops[loop.index].normal.y, me.loops[loop.index].normal.z))
    uv.append((u.x, 1.0 - u.y))
# per-loop normals/uvs need per-vertex splitting — use per-vertex normal + per-loop uv via duplicated verts?
# Simpler: average-vertex approach — Blender verts carry normals; UVs are per-loop.
# Expand to per-loop vertices (standard glTF: flat arrays indexed by indices).

vert_pos = []
vert_nor = []
vert_uv = []
vert_joint = []
vert_weight = []
indices = []
remap = {}
vg_index_to_joint = {}
for vg in body.vertex_groups:
    vg_index_to_joint[vg.index] = name_to_idx[vg.name]

for lt in me.loop_triangles:
    for li in lt.loops:
        v = me.loops[li].vertex_index
        u = uvlayer[li].uv
        n = me.loops[li].normal
        key = (v, round(u.x, 6), round(u.y, 6))
        i = remap.get(key)
        if i is None:
            i = len(vert_pos)
            remap[key] = i
            vert_pos.append(tuple(me.vertices[v].co))
            vert_nor.append(tuple(n))
            vert_uv.append((u.x, 1.0 - u.y))
            # skin: up to 4 groups
            ws = []
            for g in me.vertices[v].groups:
                j = vg_index_to_joint.get(g.group)
                if j is not None and g.weight > 1e-5:
                    ws.append((j, g.weight))
            ws.sort(key=lambda x: -x[1])
            ws = ws[:4]
            s = sum(w for _, w in ws) or 1.0
            while len(ws) < 4:
                ws.append((0, 0.0))
            vert_joint.append(tuple(w[0] for w in ws))
            vert_weight.append(tuple(w[1] / s for w in ws))
        indices.append(i)
print("expanded verts:", len(vert_pos), "indices:", len(indices))

# ---- texture --------------------------------------------------------------------
img = bpy.data.images["new_diff"]
w, h = img.size
# export as PNG bytes (save to temp and read)
img.save_render("/tmp/new_diff_export.png")
png_bytes = open("/tmp/new_diff_export.png", "rb").read()
print("texture:", w, h, len(png_bytes), "bytes")

# ---- binary buffer assembly -------------------------------------------------------
def pad4(n):
    return (4 - n % 4) % 4

chunks = []
def add(data, alignment=4):
    while (sum(len(c) for c in chunks)) % alignment:
        chunks.append(b"\x00")
    chunks.append(data)
    return sum(len(c) for c in chunks) - len(data)   # offset

buffer_views = []
accessors = []

def add_view(data, target=None):
    off = add(data)
    bv = {"buffer": 0, "byteOffset": off, "byteLength": len(data)}
    if target is not None:
        bv["target"] = target
    buffer_views.append(bv)
    return len(buffer_views) - 1

def add_accessor_int(bv_idx, comp_type, count, acc_type):
    accessors.append({"bufferView": bv_idx, "componentType": comp_type, "count": count, "type": acc_type})
    return len(accessors) - 1

def add_accessor_f(bv_idx, comp_type, count, acc_type, mn=None, mx=None):
    a = {"bufferView": bv_idx, "componentType": comp_type, "count": count, "type": acc_type}
    if mn is not None:
        a["min"] = mn
        a["max"] = mx
    accessors.append(a)
    return len(accessors) - 1

# positions
parr = struct.pack(f"<{len(vert_pos)*3}f", *[c for v in vert_pos for c in v])
pv = add_view(parr, 34962)
pmin = [min(v[i] for v in vert_pos) for i in range(3)]
pmax = [max(v[i] for v in vert_pos) for i in range(3)]
pacc = add_accessor_f(pv, 5126, len(vert_pos), "VEC3", pmin, pmax)
# normals
narr = struct.pack(f"<{len(vert_nor)*3}f", *[c for v in vert_nor for c in v])
nv = add_view(narr, 34962)
nacc = add_accessor_f(nv, 5126, len(vert_nor), "VEC3")
# uvs
uarr = struct.pack(f"<{len(vert_uv)*2}f", *[c for v in vert_uv for c in v])
uvv = add_view(uarr, 34962)
uvacc = add_accessor_f(uvv, 5126, len(vert_uv), "VEC2")
# joints (ubyte4)
jarr = struct.pack(f"<{len(vert_joint)*4}B", *[c for v in vert_joint for c in v])
jv = add_view(jarr, 34962)
jacc = add_accessor_int(jv, 5121, len(vert_joint), "VEC4")
# weights (float4)
warr = struct.pack(f"<{len(vert_weight)*4}f", *[c for v in vert_weight for c in v])
wv = add_view(warr, 34962)
wacc = add_accessor_f(wv, 5126, len(vert_weight), "VEC4")
# indices (uint32)
iarr = struct.pack(f"<{len(indices)}I", *indices)
iv = add_view(iarr, 34963)
iacc = add_accessor_int(iv, 5125, len(indices), "SCALAR")
# texture
tv = add_view(png_bytes)
img_idx = len(buffer_views) - 1

# IBMs (float 4x4, column-major)
# mathutils Matrix rows -> glTF column-major: m[row][col]; column-major = for col: for row
ibm_list = []
for m in ibms:
    for col in range(4):
        for row in range(4):
            ibm_list.append(m[row][col])
ibm_data = struct.pack(f"<{len(ibm_list)}f", *ibm_list)
ibmv = add_view(ibm_data)
ibmacc = add_accessor_f(ibmv, 5126, len(ibms), "MAT4")

# ---- nodes -------------------------------------------------------------------------
gltf_nodes = []
def node(name, children=None, translation=None, rotation=None, skin_idx=None, mesh_idx=None):
    n = {"name": name}
    if children: n["children"] = children
    if translation: n["translation"] = [round(c, 6) for c in translation]
    if rotation: n["rotation"] = [round(c, 6) for c in rotation]
    if mesh_idx is not None: n["mesh"] = mesh_idx
    if skin_idx is not None: n["skin"] = skin_idx
    gltf_nodes.append(n)
    return len(gltf_nodes) - 1

# bone nodes in joint order; children lists from parent_idx
kids = {i: [] for i in range(len(bones))}
for i, b in enumerate(bones):
    p = parent_idx[b.name]
    if p >= 0:
        kids[p].append(i)
bone_node_idx = {}
for i, b in enumerate(bones):
    t, q = nodes_trs[i]
    bone_node_idx[i] = node(b.name, children=kids[i] if kids[i] else None,
                            translation=(t.x, t.y, t.z), rotation=(q.x, q.y, q.z, q.w))
skin = {"joints": [bone_node_idx[i] for i in range(len(bones))],
        "inverseBindMatrices": ibmacc}

# root armature node -> ROOT bones only + mesh (glTF: single parent per node)
mesh_node = node("ArmsMesh", skin_idx=0, mesh_idx=0)
root_bones = [bone_node_idx[i] for i, b in enumerate(bones) if parent_idx[b.name] < 0]
root = node("ArmsRig", children=root_bones + [mesh_node])
scene_nodes = [root]

gltf = {
    "asset": {"version": "2.0", "generator": "vast-manual-glb"},
    "scene": 0,
    "scenes": [{"nodes": scene_nodes}],
    "nodes": gltf_nodes,
    "meshes": [{
        "name": "Arms",
        "primitives": [{
            "attributes": {"POSITION": pacc, "NORMAL": nacc, "TEXCOORD_0": uvacc,
                           "JOINTS_0": jacc, "WEIGHTS_0": wacc},
            "indices": iacc,
            "material": 0,
        }],
    }],
    "materials": [{
        "name": "Skin",
        "pbrMetallicRoughness": {"baseColorTexture": {"index": 0}, "metallicFactor": 0.0, "roughnessFactor": 0.9},
        "doubleSided": True,
    }],
    "textures": [{"sampler": 0, "source": 0}],
    "images": [{"bufferView": img_idx, "mimeType": "image/png", "name": "new_diff"}],
    "samplers": [{"magFilter": 9729, "minFilter": 9987, "wrapS": 10497, "wrapT": 10497}],
    "skins": [skin],
    "accessors": accessors,
    "bufferViews": buffer_views,
    "buffers": [{"byteLength": sum(len(c) for c in chunks)}],
}

json_data = json.dumps(gltf, separators=(",", ":")).encode()
while len(json_data) % 4:
    json_data += b" "
bin_data = b"".join(chunks)
while len(bin_data) % 4:
    bin_data += b"\x00"

total = 12 + 8 + len(json_data) + 8 + len(bin_data)
out = bytearray()
out += struct.pack("<III", 0x46546C67, 2, total)
out += struct.pack("<II", len(json_data), 0x4E4F534A)
out += json_data
out += struct.pack("<II", len(bin_data), 0x004E4942)
out += bin_data
open(OUT, "wb").write(out)
print("WROTE", OUT, len(out), "bytes; joints:", len(skin["joints"]), "verts:", len(vert_pos), "tris:", len(indices)//3)
