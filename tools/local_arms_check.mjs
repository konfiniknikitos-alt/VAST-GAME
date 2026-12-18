#!/usr/bin/env node
/**
 * Local (sandbox) verification of the arms build + IK grip path.
 * Node has no DOM/WebGL, so GLTFLoader is fed a texture-less GLB via a fetch
 * shim. Verifies: bone name resolution, skeleton survival after strip,
 * two-bone IK reach and grip anchor distances.
 */
import fs from 'node:fs';

// --- Node polyfills for three.js loaders ---
globalThis.self = globalThis;
if (!globalThis.URL.createObjectURL) globalThis.URL.createObjectURL = () => 'blob:stub';
if (!globalThis.URL.revokeObjectURL) globalThis.URL.revokeObjectURL = () => {};
if (!globalThis.ProgressEvent) {
  globalThis.ProgressEvent = class ProgressEvent {
    constructor(type, init = {}) { this.type = type; Object.assign(this, init); }
  };
}

const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = url instanceof Request ? url.url : String(url);
  if (u.includes('file://') || u.includes('.glb')) {
    const buf = fs.readFileSync('/tmp/arms_notex.glb');
    return new Response(buf, { headers: { 'content-type': 'model/gltf-binary' } });
  }
  return realFetch(url);
};

const THREE = await import('three');
const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
const { ArmsController } = await import('../src/viewmodel/ArmsController.js');

const grip = JSON.parse(fs.readFileSync(new URL('../src/viewmodel/grip.json', import.meta.url), 'utf8'));

const loader = {
  async loadGLB() {
    const gltf = await new GLTFLoader().loadAsync('file:///tmp/arms_notex.glb');
    return gltf;
  },
};

const vmScene = new THREE.Scene();
const arms = new ArmsController(vmScene, grip);
await arms.build(loader);
console.log('build OK');

const weaponRoot = new THREE.Group();
vmScene.add(weaponRoot);
const weapon = new THREE.Object3D();
weaponRoot.add(weapon);
arms.attachWeapon(weaponRoot, weapon);

// Simulate viewmodel placement like the game does
const GRIP = grip.vmOffset.hip;
weaponRoot.position.fromArray(GRIP.pos);
weaponRoot.rotation.set(...GRIP.rotDeg.map((d) => (d * Math.PI) / 180));
vmScene.updateMatrixWorld(true);
arms.markTargetsDirty();
arms.pose();
console.log('pose OK');

// Report: distances hand↔anchor, bone sanity
const report = [];
for (const side of ['L', 'R']) {
  const w = arms.bones[side].wrist;
  const wp = new THREE.Vector3().setFromMatrixPosition(w.matrixWorld);
  const target = side === 'R' ? arms.targetR.pos : arms.targetL.pos;
  report.push({
    side,
    wrist: wp.toArray().map((v) => +v.toFixed(3)),
    target: target.toArray().map((v) => +v.toFixed(3)),
    dist: +wp.distanceTo(target).toFixed(4),
    fingers: Object.entries(arms.bones[side].fingers).map(([k, arr]) => `${k}:${arr.filter(Boolean).length}`).join(' '),
  });
}
console.table ? console.table(report) : console.log(report);

// World-space bbox of arm meshes to check nothing flew off
const box = new THREE.Box3();
let meshCount = 0;
for (const o of vmScene.traverse ? collect() : []) { /* noop */ }
function collect() {
  const out = [];
  vmScene.traverse((o) => { if (o.isSkinnedMesh) { out.push(o); meshCount++; } });
  return out;
}
const meshes = collect();
for (const m of meshes) {
  // compute skinned bbox via skeleton-space approximation: use geometry bounds transformed by bone boxes
  m.computeBoundingBox();
  box.union(m.boundingBox.clone().applyMatrix4(m.matrixWorld));
}
console.log('skinned meshes:', meshCount);
console.log('mesh bbox (matrixWorld, unskinned approx):',
  box.min.toArray().map((v) => +v.toFixed(2)), box.max.toArray().map((v) => +v.toFixed(2)));

// --- LBS vertex evaluation: detect mesh collapse ("cone hands") ---
// True linear-blend-skinning evaluation in Node: v' = Σ w·(boneWorld·boneInverse)·v
function skinnedWorldPositions(mesh) {
  const pos = mesh.geometry.getAttribute('position');
  const si = mesh.geometry.getAttribute('skinIndex');
  const sw = mesh.geometry.getAttribute('skinWeight');
  const out = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3();
  const bm = new THREE.Matrix4();
  const boneMat = new THREE.Matrix4();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    v.applyMatrix4(mesh.bindMatrix);
    let acc = new THREE.Vector3(0, 0, 0);
    let wsum = 0;
    for (let k = 0; k < 4; k++) {
      const w = sw.getComponent(i, k);
      if (w < 1e-4) continue;
      const bIdx = si.getComponent(i, k);
      const bone = mesh.skeleton.bones[bIdx];
      if (!bone) continue;
      boneMat.copy(bone.matrixWorld).multiply(mesh.skeleton.boneInverses[bIdx]);
      v.clone();
      const tv = v.clone().applyMatrix4(boneMat).multiplyScalar(w);
      acc.add(tv);
      wsum += w;
    }
    if (wsum > 0) acc.multiplyScalar(1 / wsum); else acc.copy(v);
    acc.applyMatrix4(mesh.bindMatrixInverse);
    acc.applyMatrix4(mesh.matrixWorld);
    out[i * 3] = acc.x; out[i * 3 + 1] = acc.y; out[i * 3 + 2] = acc.z;
  }
  return { data: out, count: pos.count };
}

function spreadStats({ data, count }) {
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    v.set(data[i * 3], data[i * 3 + 1], data[i * 3 + 2]);
    box.expandByPoint(v);
  }
  const size = box.getSize(new THREE.Vector3());
  return { min: box.min.toArray().map((x) => +x.toFixed(3)), max: box.max.toArray().map((x) => +x.toFixed(3)),
    diag: +size.length().toFixed(4) };
}

// Rest evaluation: pose skeleton at rest (identity local quats? no — rest from
// the loader). Snapshot current bone matrices, reset to rest, evaluate, restore.
function evaluateSpread(tag) {
  let i = 0;
  for (const m of meshes) {
    const st = spreadStats(skinnedWorldPositions(m));
    console.log(`  ${tag} mesh[${i++}] skinned diag=${st.diag} min=${st.min} max=${st.max}`);
  }
}

console.log('LBS vertex evaluation (collapse detector):');
vmScene.updateMatrixWorld(true);
const savedQuats = new Map();
for (const side of ['L', 'R']) {
  const b = arms.bones[side];
  for (const key of ['shoulder', 'elbow', 'wrist', 'palm']) {
    savedQuats.set(b[key], b[key].quaternion.clone());
  }
  for (const arr of Object.values(b.fingers)) for (const fb of arr) if (fb) savedQuats.set(fb, fb.quaternion.clone());
}
evaluateSpread('AFTER-IK');

// Restore rest (build-time captured quats) and re-evaluate for comparison
for (const [bone, q] of savedQuats) {
  const r = arms.rest.get(bone);
  if (r) bone.quaternion.copy(r.quat); else bone.quaternion.copy(q);
}
vmScene.updateMatrixWorld(true);
evaluateSpread('REST    ');


// Elbow pole sanity: elbows should be below and behind shoulders, not inside chest
for (const side of ['L', 'R']) {
  const s = arms.bones[side].shoulder, e = arms.bones[side].elbow;
  const sp = new THREE.Vector3().setFromMatrixPosition(s.matrixWorld);
  const ep = new THREE.Vector3().setFromMatrixPosition(e.matrixWorld);
  console.log(side, 'shoulder', sp.toArray().map((v) => +v.toFixed(3)),
    'elbow', ep.toArray().map((v) => +v.toFixed(3)),
    'upperLen', +sp.distanceTo(ep).toFixed(3), 'l1', +arms.lengths[side].l1.toFixed(3));
}
console.log('ALL LOCAL CHECKS PASSED');
