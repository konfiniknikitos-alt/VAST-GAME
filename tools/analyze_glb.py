#!/usr/bin/env python3
"""GLB/GLTF scene analyzer for VAST-GAME asset pipeline.

Dumps node hierarchy, skeletons (joints), meshes, materials, animations,
and world-space bounding boxes. Usage: python3 tools/analyze_glb.py <file.glb>
"""
import json
import struct
import sys

import numpy as np


def load_glb(path):
    with open(path, "rb") as fh:
        magic, ver, length = struct.unpack("<III", fh.read(12))
        assert magic == 0x46546C67, "not a GLB"
        chunks = {}
        while fh.tell() < length:
            clen, ctype = struct.unpack("<II", fh.read(8))
            data = fh.read(clen)
            if ctype == 0x4E4F534A:  # JSON
                chunks["json"] = json.loads(data)
            elif ctype == 0x004E4942:  # BIN
                chunks["bin"] = data
        return chunks["json"], chunks.get("bin", b"")


def mat_of(node):
    if "matrix" in node:
        m = np.array(node["matrix"], dtype=float).reshape(4, 4).T
        return m
    m = np.eye(4)
    t = node.get("translation", [0, 0, 0])
    r = node.get("rotation", [0, 0, 0, 1])
    s = node.get("scale", [1, 1, 1])
    x, y, z, w = r
    R = np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ])
    m[:3, :3] = R @ np.diag(s)
    m[:3, 3] = t
    return m


def main(path):
    js, _bin = load_glb(path)
    nodes = js.get("nodes", [])
    meshes = js.get("meshes", [])
    skins = js.get("skins", [])
    anims = js.get("animations", [])
    mats = js.get("materials", [])
    accessors = js.get("accessors", [])

    print(f"== {path} ==")
    print(f"nodes={len(nodes)} meshes={len(meshes)} skins={len(skins)} "
          f"animations={len(anims)} materials={len(mats)}")
    print(f"extensionsRequired: {js.get('extensionsRequired')}")

    print("\n-- MATERIALS --")
    for i, m in enumerate(mats):
        pbr = m.get("pbrMetallicRoughness", {})
        print(f"  [{i}] {m.get('name','?')} baseColor={pbr.get('baseColorFactor')} "
              f"metal={pbr.get('metallicFactor')} rough={pbr.get('roughnessFactor')} "
              f"doubleSided={m.get('doubleSided')}")

    print("\n-- MESHES --")
    for i, m in enumerate(meshes):
        for j, p in enumerate(m.get("primitives", [])):
            pos = p.get("attributes", {}).get("POSITION")
            cnt = accessors[pos]["count"] if pos is not None else 0
            print(f"  mesh[{i}] '{m.get('name','?')}' prim{j}: verts={cnt} "
                  f"material={p.get('material')} mode={p.get('mode', 4)}")

    print("\n-- SKINS --")
    for i, s in enumerate(skins):
        print(f"  skin[{i}] '{s.get('name','?')}' joints={len(s.get('joints', []))} "
              f"skeleton={s.get('skeleton')}")

    print("\n-- ANIMATIONS --")
    for a in anims:
        print(f"  '{a.get('name','?')}': channels={len(a.get('channels', []))}")
    if not anims:
        print("  (none)")

    # compute world matrices
    world = {}

    def visit(idx, parent):
        m = parent @ mat_of(nodes[idx])
        world[idx] = m
        for c in nodes[idx].get("children", []):
            visit(c, m)

    roots = [i for i, n in enumerate(nodes) if not _is_child(i, nodes)]
    for r in roots:
        visit(r, np.eye(4))

    print("\n-- NODE TREE --")

    def print_tree(idx, depth, parent_mat):
        n = nodes[idx]
        m = world[idx]
        kind = ""
        if "mesh" in n:
            kind = f" MESH:{meshes[n['mesh']].get('name', '?')}"
        if "skin" in n:
            kind += f" SKIN:{n['skin']}"
        pos = m[:3, 3]
        line = (f"{'  ' * depth}[{idx}] '{n.get('name', '?')}'"
                f"{kind} t=({pos[0]:.3f},{pos[1]:.3f},{pos[2]:.3f})")
        print(line)
        for c in n.get("children", []):
            print_tree(c, depth + 1, m)

    for r in roots:
        print_tree(r, 0, np.eye(4))

    # world bbox of mesh primitives (approx: use accessor min/max transformed)
    print("\n-- WORLD BBOX (approx, per top mesh node) --")
    for idx, n in enumerate(nodes):
        if "mesh" not in n:
            continue
        mesh = meshes[n["mesh"]]
        lo = np.array([1e9] * 3)
        hi = np.array([-1e9] * 3)
        for p in mesh.get("primitives", []):
            acc = accessors[p["attributes"]["POSITION"]]
            mn, mx = acc.get("min"), acc.get("max")
            if not mn or not mx:
                continue
            corners = []
            for cx in (mn[0], mx[0]):
                for cy in (mn[1], mx[1]):
                    for cz in (mn[2], mx[2]):
                        corners.append(np.array([cx, cy, cz, 1.0]))
            pts = np.stack([world[idx] @ c for c in corners])[:, :3]
            lo = np.minimum(lo, pts.min(axis=0))
            hi = np.maximum(hi, pts.max(axis=0))
        print(f"  '{n.get('name','?')}': min=({lo[0]:.3f},{lo[1]:.3f},{lo[2]:.3f}) "
              f"max=({hi[0]:.3f},{hi[1]:.3f},{hi[2]:.3f})")


def _is_child(i, nodes):
    return any(i in n.get("children", []) for n in nodes)


if __name__ == "__main__":
    main(sys.argv[1])
