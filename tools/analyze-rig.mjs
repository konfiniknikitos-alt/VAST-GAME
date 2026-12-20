// Inspect the FPS arms GLB: node hierarchy, bone world transforms, hand frames.
import fs from 'node:fs';
import * as THREE from 'three';

const file = process.argv[2] || 'free_fps_arms_gameready_-_rigged.glb';
const buf = fs.readFileSync(file);
const jsonLen = buf.readUInt32LE(12);
const gltf = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8'));

// Build matrices for every node (TRS or matrix)
const nodes = gltf.nodes;
const world = new Array(nodes.length);
function localMatrix(n) {
  const m = new THREE.Matrix4();
  if (n.matrix) m.fromArray(n.matrix);
  else {
    const t = n.translation || [0, 0, 0];
    const r = n.rotation || [0, 0, 0, 1];
    const s = n.scale || [1, 1, 1];
    m.compose(
      new THREE.Vector3(...t),
      new THREE.Quaternion(...r),
      new THREE.Vector3(...s)
    );
  }
  return m;
}
function visit(i, parent) {
  const m = parent.clone().multiply(localMatrix(nodes[i]));
  world[i] = m;
  for (const c of nodes[i].children || []) visit(c, m);
}
const scene = gltf.scenes[gltf.scene || 0];
for (const r of scene.nodes) visit(r, new THREE.Matrix4());

const pos = new THREE.Vector3(), quat = new THREE.Quaternion(), scl = new THREE.Vector3();
const rows = [];
nodes.forEach((n, i) => {
  world[i].decompose(pos, quat, scl);
  rows.push({ i, name: n.name, p: pos.clone(), q: quat.clone(), s: scl.clone() });
});
const byName = (nm) => rows.find((r) => r.name === nm);
const f = (v) => `(${v.x.toFixed(4)}, ${v.y.toFixed(4)}, ${v.z.toFixed(4)})`;

console.log('=== KEY BONES (world, model space) ===');
for (const nm of ['FPS Arms Root_01','Arm_1.L_02','Arm_2.L_03','Hand_1.L_04','Hand_2.L_05','Arm_1.R_021','Arm_2.R_022','Hand_1.R_023','Hand_2.R_024']) {
  const r = byName(nm);
  if (r) console.log(nm.padEnd(20), f(r.p), 'scale', f(r.s));
}
console.log('\n=== RIGHT HAND FINGERS ===');
const rFingers = rows.filter((r) => /Finger_\d+_[1-4]\.R_/.test(r.name));
const groups = {};
for (const r of rFingers) {
  const mm = r.name.match(/Finger_(\d+)_(\d)\.R_/);
  (groups[mm[1]] ||= []).push({ seg: +mm[2], r });
}
for (const k of Object.keys(groups)) {
  groups[k].sort((a, b) => a.seg - b.seg);
  console.log('finger', k, groups[k].map((g) => f(g.r.p)).join(' -> '));
}
// hand local axes expressed in world
for (const nm of ['Hand_1.R_023','Hand_2.R_024','Hand_1.L_04','Arm_2.R_022']) {
  const r = byName(nm);
  const ax = new THREE.Vector3(1,0,0).applyQuaternion(r.q), ay = new THREE.Vector3(0,1,0).applyQuaternion(r.q), az = new THREE.Vector3(0,0,1).applyQuaternion(r.q);
  console.log(nm, '\n  X', f(ax), '\n  Y', f(ay), '\n  Z', f(az));
}
// bone lengths / child offsets in bone-local space
console.log('\n=== local child offsets (for chain dirs) ===');
for (const nm of ['Hand_2.R_024','Finger_2_1.R_034','Finger_2_2.R_035','Finger_2_3.R_036','Finger_1_1.R_037','Hand_2.L_05']) {
  const r = byName(nm);
  const n = nodes[r.i];
  const kids = (n.children||[]).map(ci => `${nodes[ci].name}:${f(rows[ci].p.clone().sub(r.p))}`);
  console.log(nm, '->', kids.join(' | '));
}
// overall model bbox from mesh accessors
console.log('\n=== mesh position bounds ===');
for (const m of gltf.meshes) for (const p of m.primitives) {
  const a = gltf.accessors[p.attributes.POSITION];
  console.log(m.name, 'min', a.min.map(v=>v.toFixed(3)), 'max', a.max.map(v=>v.toFixed(3)));
}
// skin joints + inverse bind matrices
const skin = gltf.skins[0];
console.log('\n=== skin root/inverse bind ===');
console.log('skeleton root node:', skin.skeleton, nodes[skin.skeleton]?.name, 'joints:', skin.joints.length);
