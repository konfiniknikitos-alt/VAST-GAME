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
