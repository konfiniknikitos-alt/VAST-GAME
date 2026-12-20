// Fit the weapon placement in camera space to the reference framing landmarks.
import * as THREE from 'three';
import { loadArmsGLB } from './_load.mjs';
import { ArmsRig } from '../src/core/rig.js';
import { buildCorruptedAK } from '../src/core/ak.js';
import { defaultPose, Viewmodel } from '../src/core/pose.js';

const W = 1280, H = 720;
const rig = new ArmsRig(await loadArmsGLB('public/models/fps_arms.glb'));
const gun = buildCorruptedAK({ node: true });
const camera = new THREE.PerspectiveCamera(72, W / H, 0.01, 100);
camera.updateMatrixWorld(true);
const vm = new Viewmodel({ rig, gun, camera });
const pose = defaultPose();

// 3D landmarks in gun space
const L3 = {
  sightTip: new THREE.Vector3(0, 0.085, -0.442),
  sightBase: new THREE.Vector3(0, 0.012, -0.44),
  magTop: new THREE.Vector3(0, -0.06, -0.10),
  magText: new THREE.Vector3(0, -0.157, -0.104),
  butt: new THREE.Vector3(0, -0.01, 0.30),
  grip: new THREE.Vector3(0, -0.10, 0.048),
};
// reference pixel positions (measured from IMG_1563.jpeg, 1280x720)
const REF = {
  sightTip: [710, 355],
  sightBase: [703, 405],
  magTop: [790, 520],
  magText: [905, 600],
  butt: [1150, 790],
  grip: [700, 640],
};

function project() {
  gun.updateMatrixWorld(true);
  const out = {};
  for (const [k, v] of Object.entries(L3)) {
    const p = v.clone().applyMatrix4(gun.matrixWorld).project(camera);
    out[k] = [(p.x * 0.5 + 0.5) * W, (-p.y * 0.5 + 0.5) * H];
  }
  return out;
}
const BOUNDS = { rot: [[-40, 40], [8, 42], [-62, -8]], pos: [[0.0, 0.30], [-0.2, 0.12], [-0.45, -0.2]] };
function err() {
  // hard bounds keep the solution in a human-looking range
  for (let i = 0; i < 3; i++) {
    const [rmin, rmax] = BOUNDS.rot[i];
    const [pmin, pmax] = BOUNDS.pos[i];
    if (pose.gun.rot[i] < rmin || pose.gun.rot[i] > rmax) return 1e9;
    if (pose.gun.pos[i] < pmin || pose.gun.pos[i] > pmax) return 1e9;
  }
  const p = project();
  let e = 0;
  for (const k of Object.keys(REF)) {
    e += (p[k][0] - REF[k][0]) ** 2 + (p[k][1] - REF[k][1]) ** 2;
  }
  // both hands must stay reachable
  for (const s of ['R', 'L']) {
    const c = rig.chains[s];
    const t = vm.handTarget(s, s === 'R' ? pose.right : pose.left);
    const sh = c.shoulder.clone().applyMatrix4(rig.root.matrixWorld);
    const over = sh.distanceTo(t.pos) - (c.l1 + c.l2) * 0.96;
    if (over > 0) e += over * over * 6e7;
  }
  return e;
}
function apply() {
  camera.rotation.set(0, 0, 0);
  camera.updateMatrixWorld(true);
  vm.apply(pose);
}
apply();
console.log('start err', Math.sqrt(err()).toFixed(1), JSON.stringify(project()));

pose.gun.pos = [0.16, 0.0, -0.36];
pose.gun.rot = [-2.5, 18, -42];
apply();
let best = Math.sqrt(err());
let step = { pos: 0.03, rot: 4 };
for (let it = 0; it < 300; it++) {
  let improved = false;
  for (const [key, idx] of [['pos', 0], ['pos', 1], ['pos', 2], ['rot', 0], ['rot', 1], ['rot', 2]]) {
    for (const s of [1, -1]) {
      const old = pose.gun[key][idx];
      pose.gun[key][idx] = old + s * step[key];
      apply();
      const e = Math.sqrt(err());
      if (e < best - 0.02) { best = e; improved = true; } else pose.gun[key][idx] = old;
    }
  }
  if (!improved) {
    step = { pos: step.pos * 0.6, rot: step.rot * 0.6 };
    if (step.pos < 3e-4) break;
  }
}
apply();
console.log('final err', Math.sqrt(err()).toFixed(2));
console.log('gun', JSON.stringify(pose.gun));
console.log(JSON.stringify(project()));
for (const s of ['R', 'L']) {
  const t = vm.handTarget(s, s === 'R' ? pose.right : pose.left);
  const err2 = rig.chains[s].wrist.getWorldPosition(new THREE.Vector3()).distanceTo(t.pos);
  console.log(s, 'wrist err', (err2 * 1000).toFixed(1), 'mm');
}
