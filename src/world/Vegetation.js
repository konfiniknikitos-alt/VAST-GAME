import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { WORLD } from '../core/constants.js';
import { collectMeshParts } from '../loaders/ModelLoader.js';

/**
 * Vegetation: pines and grass, placed on the analytic terrain.
 *
 * Both source models are merged per material and rendered through
 * InstancedMesh — a few draw calls for hundreds of objects.
 */

function seededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** Force alpha-cutout rendering for foliage cards (BLEND sorts badly and
 * looks like dark blobs; MASK textures need explicit alphaTest anyway).
 * Adds a slight emissive lift: pine leaf textures are dark olive and crown
 * undersides (lit only by hemisphere ground) render near-black against sky. */
function sanitizeFoliageMaterial(mat) {
  mat.transparent = false;
  mat.side = THREE.DoubleSide;
  if (mat.map) mat.alphaTest = 0.35;
  mat.shadowSide = THREE.DoubleSide;
  if (!mat.emissive) mat.emissive = new THREE.Color(0x000000);
  mat.emissive.setHex(0x3a4d28);
  mat.emissiveIntensity = 0.75;
  return mat;
}

/** Merge a glTF scene into [(geometry, material)] with node transforms baked. */
function bakeModel(root) {
  const byMat = new Map();
  for (const { node, material } of collectMeshParts(root)) {
    let geom = node.geometry.clone();
    if (node.isSkinnedMesh) {
      // Bake rest-pose skinning: v' = Σ w·(J·IBM)·v
      geom = bakeSkinnedGeometry(node);
    } else {
      geom.applyMatrix4(node.matrixWorld.clone());
    }
    geom.deleteAttribute('tangent');
    geom.deleteAttribute('skinIndex');
    geom.deleteAttribute('skinWeight');
    const key = material.uuid;
    if (!byMat.has(key)) byMat.set(key, { material, geoms: [] });
    byMat.get(key).geoms.push(geom);
  }
  const out = [];
  for (const { material, geoms } of byMat.values()) {
    const merged = geoms.length === 1 ? geoms[0] : mergeGeometries(geoms, false);
    merged.computeBoundingSphere();
    out.push({ geometry: merged, material });
  }
  return out;
}

function bakeSkinnedGeometry(skinned) {
  const geo = skinned.geometry;
  const pos = geo.attributes.position;
  const joints = geo.attributes.skinIndex;
  const weights = geo.attributes.skinWeight;
  const bones = skinned.skeleton.bones;
  const invBinds = skinned.skeleton.boneInverses;
  const out = new Float32Array(pos.count * 3);
  const M = new THREE.Matrix4(), V = new THREE.Vector3();
  const tmp = [new THREE.Matrix4(), new THREE.Matrix4()];
  for (let i = 0; i < pos.count; i++) {
    V.set(pos.getX(i), pos.getY(i), pos.getZ(i)).applyMatrix4(skinned.bindMatrix);
    M.makeScale(0, 0, 0);
    for (let k = 0; k < 4; k++) {
      const w = weights.getComponent(i, k);
      if (w <= 0) continue;
      const b = bones[joints.getComponent(i, k)];
      tmp[0].multiplyMatrices(b.matrixWorld, invBinds[joints.getComponent(i, k)]);
      tmp[1].makeScale(w, w, w);
      tmp[0].premultiply(tmp[1]);
      M.add(tmp[0]);
    }
    V.applyMatrix4(M);
    out[i * 3] = V.x; out[i * 3 + 1] = V.y; out[i * 3 + 2] = V.z;
  }
  const g = geo.clone();
  g.setAttribute('position', new THREE.BufferAttribute(out, 3));
  return g;
}

function normalizePivot(parts) {
  // Shift geometry so the model base (min Y) sits at y = 0, centered on XZ.
  const box = new THREE.Box3();
  for (const p of parts) {
    p.geometry.computeBoundingBox();
    box.union(p.geometry.boundingBox);
  }
  const cx = (box.min.x + box.max.x) / 2;
  const cz = (box.min.z + box.max.z) / 2;
  const dy = -box.min.y;
  const m = new THREE.Matrix4().makeTranslation(-cx, dy, -cz);
  for (const p of parts) p.geometry.applyMatrix4(m);
  box.translate(m);
  return { height: box.max.y - box.min.y, radius: Math.max(box.max.x - box.min.x, box.max.z - box.min.z) / 2 };
}

function scatterPositions(count, rand, opts) {
  const pts = [];
  let guard = count * 60;
  while (pts.length < count && guard-- > 0) {
    const x = (rand() * 2 - 1) * opts.radius;
    const z = (rand() * 2 - 1) * opts.radius;
    const d = Math.hypot(x, z);
    if (d > opts.radius) continue;
    if (d < opts.keepout) continue;
    let ok = true;
    for (const p of pts) {
      if ((p.x - x) ** 2 + (p.z - z) ** 2 < opts.minDist ** 2) { ok = false; break; }
    }
    if (ok) pts.push({ x, z, rot: rand() * Math.PI * 2, scaleJitter: 0.75 + rand() * 0.5 });
  }
  return pts;
}

export class Vegetation {
  constructor(scene, terrain, loader) {
    this.colliders = []; // {x, z, r}
    this.rand = seededRandom(1337);
  }

  async init(scene, terrain, loader) {
    await this._initTrees(scene, terrain, loader);
    await this._initGrass(scene, terrain, loader);
  }

  async _initTrees(scene, terrain, loader) {
    const rand = this.rand;
    const configs = [
      { file: 'pine_tree.glb', count: WORLD.TREE_COUNT_A, scale: [0.038, 0.054] },
      { file: 'pine_tree 2.glb', count: WORLD.TREE_COUNT_B, scale: [2.1, 3.0] },
    ];

    const allPts = [];
    for (const cfg of configs) {
      const gltf = await loader.loadGLB(cfg.file);
      const parts = bakeModel(gltf.scene);
      const info = normalizePivot(parts);

      const pts = scatterPositions(cfg.count, rand, {
        radius: WORLD.BOUNDS - 8,
        keepout: WORLD.TREE_KEEPOUT,
        minDist: WORLD.TREE_MIN_DIST,
      });
      for (const pt of pts) allPts.push(pt);

      for (const { geometry, material } of parts) {
        sanitizeFoliageMaterial(material);
        const inst = new THREE.InstancedMesh(geometry, material, pts.length);
        inst.castShadow = true;
        inst.receiveShadow = true;
        inst.name = `tree-${cfg.file}`;
        const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), P = new THREE.Vector3();
        pts.forEach((pt, i) => {
          const s = cfg.scale[0] + (cfg.scale[1] - cfg.scale[0]) * (pt.scaleJitter - 0.75) / 0.5;
          P.set(pt.x, terrain.getHeight(pt.x, pt.z) - 0.25, pt.z);
          Q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), pt.rot);
          S.setScalar(s);
          M.compose(P, Q, S);
          inst.setMatrixAt(i, M);
        });
        inst.instanceMatrix.needsUpdate = true;
        scene.add(inst);
      }
      // Trunk colliders (radius from model footprint × tree scale).
      for (const pt of pts) {
        const s = cfg.scale[0] + (cfg.scale[1] - cfg.scale[0]) * (pt.scaleJitter - 0.75) / 0.5;
        this.colliders.push({ x: pt.x, z: pt.z, r: Math.max(0.35, info.radius * s * 0.12) });
      }
    }
  }

  async _initGrass(scene, terrain, loader) {
    const rand = this.rand;
    const gltf = await loader.loadGLB('realtime_grass.glb');
    const parts = bakeModel(gltf.scene);

    // The source model = many small blade cards + 1 big base plane.
    // Keep only the small card parts for instancing (base plane replaced by terrain).
    const blades = parts.filter((p) => {
      p.geometry.computeBoundingBox();
      const size = p.geometry.boundingBox.getSize(new THREE.Vector3());
      return size.y < 6; // blade cards are small; the plane is large
    });
    if (!blades.length) blades.push(...parts);

    // Normalize the patch: single pivot at the base, ~2.4 m footprint.
    const box = new THREE.Box3();
    for (const p of blades) { p.geometry.computeBoundingBox(); box.union(p.geometry.boundingBox); }
    const maxExt = Math.max(box.max.x - box.min.x, box.max.z - box.min.z);
    const normScale = 2.4 / maxExt;
    const m = new THREE.Matrix4().makeTranslation(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2)
      .multiply(new THREE.Matrix4().makeScale(normScale, normScale, normScale));
    for (const p of blades) p.geometry.applyMatrix4(m);

    // Gentle wind sway in the vertex shader (per-instance phase).
    const uTime = { value: 0 };
    this.windTime = uTime;
    for (const { geometry, material } of blades) {
      const mat = material.clone();
      sanitizeFoliageMaterial(mat);
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uTime = uTime;
        shader.vertexShader = 'uniform float uTime;\n' + shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          #ifdef USE_INSTANCING
            float wPhase = instanceMatrix[3].x * 0.35 + instanceMatrix[3].z * 0.41;
            float wAmt = smoothstep(0.0, 1.1, transformed.y) * 0.12;
            transformed.x += sin(uTime * 1.7 + wPhase) * wAmt;
            transformed.z += cos(uTime * 1.3 + wPhase * 1.13) * wAmt * 0.6;
          #endif`
        );
      };
      const inst = new THREE.InstancedMesh(geometry, mat, WORLD.GRASS_PATCHES);
      inst.receiveShadow = true;
      inst.castShadow = false;
      inst.frustumCulled = false;
      inst.name = 'grass';
      const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), P = new THREE.Vector3();
      const up = new THREE.Vector3(0, 1, 0), n = new THREE.Vector3();
      let placed = 0, guard = WORLD.GRASS_PATCHES * 40;
      while (placed < WORLD.GRASS_PATCHES && guard-- > 0) {
        const x = (rand() * 2 - 1) * WORLD.GRASS_RADIUS;
        const z = (rand() * 2 - 1) * WORLD.GRASS_RADIUS;
        if (Math.hypot(x, z) > WORLD.GRASS_RADIUS) continue;
        terrain.getNormal(x, z, n);
        if (n.y < 0.82) continue; // no grass on steep slopes
        P.set(x, terrain.getHeight(x, z) - 0.03, z);
        Q.setFromAxisAngle(up, rand() * Math.PI * 2);
        const s = (0.8 + rand() * 0.8);
        S.set(s, s * (0.85 + rand() * 0.4), s);
        M.compose(P, Q, S);
        inst.setMatrixAt(placed, M);
        placed++;
      }
      inst.count = placed;
      inst.instanceMatrix.needsUpdate = true;
      scene.add(inst);
    }
  }

  update(t) {
    if (this.windTime) this.windTime.value = t;
  }
}
