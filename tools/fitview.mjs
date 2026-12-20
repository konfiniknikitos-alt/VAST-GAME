// Global search of weapon placement in camera space against reference landmarks, with arms reach solve.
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

const L3 = {
  sightTip: new THREE.Vector3(0, 0.085, -0.442),
  sightBase: new THREE.Vector3(0, 0.012, -0.44),
  magTop: new THREE.Vector3(0, -0.06, -0.10),
  magText: new THREE.Vector3(0, -0.157, -0.104),
};
const REF = { sightTip: [710, 355], sightBase: [703, 405], magTop: [790, 520], magText: [905, 600] };

// shoulder offsets from the rig root at scale 1, identity root transform
rig.root.position.set(0, 0, 0);
rig.root.quaternion.identity();
rig.root.scale.setScalar(1);
rig.root.updateMatrixWorld(true);
const SH = {
  R: rig.chains.R.shoulder.clone(),
  L: rig.chains.L.shoulder.clone(),
};
const REACH = (rig.chains.R.l1 + rig.chains.R.l2);
const proj = new THREE.Vector3();

function screenErr() {
  let e = 0;
  gun.updateMatrixWorld(true);
  for (const [k, v] of Object.entries(L3)) {
    proj.copy(v).applyMatrix4(gun.matrixWorld).project(camera);
    const x = (proj.x * 0.5 + 0.5) * W;
    const y = (-proj.y * 0.5 + 0.5) * H;
    e += (x - REF[k][0]) ** 2 + (y - REF[k][1]) ** 2;
  }
  return Math.sqrt(e / 4);
}
const _q = new THREE.Quaternion();
function needScale(A, AR) {
  let s = 0.9;
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...AR.map((v) => (v * Math.PI) / 180), 'YXZ'));
  const w = { R: SH.R.clone().applyQuaternion(q), L: SH.L.clone().applyQuaternion(q) };
  for (const side of ['R', 'L']) {
    const t = vm.handTarget(side, side === 'R' ? pose.right : pose.left);
    if (!t) continue;
    let lo = 0.9, hi = 1.8;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      const sh = A.clone().add(w[side].clone().multiplyScalar(mid));
      const d = sh.distanceTo(t.pos);
      if (d <= 0.94 * mid * REACH) hi = mid; else lo = mid;
    }
    s = Math.max(s, hi);
  }
  return s;
}

const results = [];
const A = new THREE.Vector3(0.16, -1.58, -0.10);
const AR = [0, 16, 0];
for (let pitch = -6; pitch <= 54; pitch += 6)
  for (let yaw = 6; yaw <= 66; yaw += 6)
    for (let roll = -70; roll <= 10; roll += 8)
      for (const gx of [0.12, 0.20, 0.28])
        for (const gy of [-0.18, -0.08, 0.02])
          for (const gz of [-0.40, -0.50, -0.60]) {
            pose.arms.pos = A.toArray();
            pose.arms.rot = AR;
            pose.arms.scale = 1;
            pose.gun.pos = [gx, gy, gz];
            pose.gun.rot = [pitch, yaw, roll];
            camera.updateMatrixWorld(true);
            vm.apply(pose);
            const se = screenErr();
            const s = needScale(A, AR);
            if (s > 1.45) continue;
            results.push({ pitch, yaw, roll, gx, gy, gz, se, s });
          }
results.sort((a, b) => a.se + (a.s - 1) * 900 - (b.se + (b.s - 1) * 900));
for (const r of results.slice(0, 14))
  console.log(`p${r.pitch} y${r.yaw} r${r.roll} pos[${r.gx},${r.gy},${r.gz}] screen ${r.se.toFixed(1)}px scale ${r.s.toFixed(2)}`);
console.log('candidates', results.length);
