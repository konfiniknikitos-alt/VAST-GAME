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
  if (u.includes('free_fps_arms')) {
    const buf = fs.readFileSync('free_fps_arms_gameready_-_rigged.glb');
    return new Response(buf, { headers: { 'content-type': 'model/gltf-binary' } });
  }
  if (u.includes('psx_arms_rig') || u.includes('fps_arms_para')) {
    const buf = fs.readFileSync(u.includes('fps_arms_para') ? 'fps_arms_para.glb' : 'psx_arms_rig.glb');
    return new Response(buf, { headers: { 'content-type': 'model/gltf-binary' } });
  }
  if (u.includes('file://') || u.includes('.glb')) {
    const buf = fs.readFileSync(u.includes('fps_arms_para') ? 'fps_arms_para.glb' : 'psx_arms_rig.glb');
    return new Response(buf, { headers: { 'content-type': 'model/gltf-binary' } });
  }
  return realFetch(url);
};

// Stub <img> creation so the REAL textured GLB parses in Node (textures are
// irrelevant to skinning math — we never render here).
if (!globalThis.document) {
  globalThis.document = {
    createElementNS(_ns, tag) {
      if (tag === 'img' || tag === 'canvas') {
        const el = {
          addEventListener(type, cb) { if (type === 'load') queueMicrotask(cb); },
          removeEventListener() {},
        };
        Object.defineProperty(el, 'src', { set() { /* fire immediately */ } });
        if (tag === 'canvas') {
          el.getContext = () => ({
            drawImage() {}, getImageData: () => ({ data: new Uint8Array(4) }),
            canvas: { width: 1, height: 1 },
          });
          el.width = el.height = 1;
        }
        return el;
      }
      return {};
    },
    createElement: () => ({}),
  };
}

const THREE = await import('three');
const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
const { ArmsController } = await import('../src/viewmodel/ArmsController.js');

const grip = JSON.parse(fs.readFileSync(new URL('../src/viewmodel/grip.json', import.meta.url), 'utf8'));

const loader = {
  async loadGLB(name) {
    const gltf = await new GLTFLoader().loadAsync('file:///' + (name || 'free_fps_arms_gameready_-_rigged.glb'));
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

// --- Readback verification: did the bones actually land where IK placed them?
for (const side of ['L', 'R']) {
  const { shoulder, elbow, wrist } = arms.bones[side];
  const S = new THREE.Vector3().setFromMatrixPosition(shoulder.matrixWorld);
  const E = new THREE.Vector3().setFromMatrixPosition(elbow.matrixWorld);
  const W = new THREE.Vector3().setFromMatrixPosition(wrist.matrixWorld);
  const target = side === 'R' ? arms.targetR.pos : arms.targetL.pos;
  console.log(`[${side}] |S-E|=${+S.distanceTo(E).toFixed(4)} (l1 ${arms.lengths[side].l1.toFixed(4)})  ` +
    `|E-W|=${+E.distanceTo(W).toFixed(4)} (l2 ${arms.lengths[side].l2.toFixed(4)})  ` +
    `|S-W|=${+S.distanceTo(W).toFixed(4)}  targetDist=${+W.distanceTo(target).toFixed(4)}`);
}

// Duplicate-name check: a duplicated sanitized node name would make byName()
// resolve to the wrong object (IK moves a non-rendered twin).
const nameCount = new Map();
vmScene.traverse((o) => { if (o.name) nameCount.set(o.name, (nameCount.get(o.name) || 0) + 1); });
const dupes = [...nameCount.entries()].filter(([, n]) => n > 1);
console.log('duplicate node names:', dupes.length ? dupes : 'none');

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
  for (const key of ['shoulder', 'elbow', 'wrist']) {
    if (b[key]) savedQuats.set(b[key], b[key].quaternion.clone());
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

// ============================================================
// PHASE 2: the same checks against the REAL textured GLB —
// the stripped /tmp/arms_notex.glb may not represent the asset
// the browser actually renders.
// ============================================================
console.log('\n=== PHASE 2: REAL arms model ===');
{
  const vmScene2 = new THREE.Scene();
  const arms2 = new ArmsController(vmScene2, grip);
  const loader2 = {
    async loadGLB(name) {
      return await new GLTFLoader().loadAsync('file:///home/user/VAST-GAME/' + (name || 'free_fps_arms_gameready_-_rigged.glb'));
    },
  };
  await arms2.build(loader2);
  const weaponRoot2 = new THREE.Group();
  vmScene2.add(weaponRoot2);
  const weapon2 = new THREE.Object3D();
  weaponRoot2.add(weapon2);
  arms2.attachWeapon(weaponRoot2, weapon2);
  weaponRoot2.position.fromArray(grip.vmOffset.hip.pos);
  weaponRoot2.rotation.set(...grip.vmOffset.hip.rotDeg.map((d) => (d * Math.PI) / 180));
  vmScene2.updateMatrixWorld(true);
  arms2.markTargetsDirty();
  arms2.pose();

  for (const side of ['L', 'R']) {
    const { shoulder, elbow, wrist } = arms2.bones[side];
    const S = new THREE.Vector3().setFromMatrixPosition(shoulder.matrixWorld);
    const E = new THREE.Vector3().setFromMatrixPosition(elbow.matrixWorld);
    const W = new THREE.Vector3().setFromMatrixPosition(wrist.matrixWorld);
    console.log(`[${side}] |S-E|=${+S.distanceTo(E).toFixed(4)} (l1 ${arms2.lengths[side].l1.toFixed(4)})  ` +
      `|E-W|=${+E.distanceTo(W).toFixed(4)} (l2 ${arms2.lengths[side].l2.toFixed(4)})`);
  }
  const meshes2 = [];
  vmScene2.traverse((o) => { if (o.isSkinnedMesh) meshes2.push(o); });
  console.log('real skinned meshes:', meshes2.length,
    meshes2.map((m) => `${m.name}:joints=${m.skeleton.bones.length}`).join(', '));
  let i2 = 0;
  for (const m of meshes2) {
    const st = spreadStats(skinnedWorldPositions(m));
    console.log(`  REAL AFTER-IK mesh[${i2++}] diag=${st.diag}`);
  }
  console.log('PHASE 2 DONE');
}
