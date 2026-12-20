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
pose.showLeftArm = false;

const P = {
  sightTip: new THREE.Vector3(0, 0.085, -0.442),
  magTop: new THREE.Vector3(0, -0.06, -0.10),
  gripR: new THREE.Vector3(0.017, -0.092, 0.030),
};
const REF = { sightTip: [710, 355], magTop: [700, 455], gripR: [704, 598] };
const v = new THREE.Vector3();
function err() {
  let e = 0;
  gun.updateMatrixWorld(true);
  for (const [k, p] of Object.entries(P)) {
    v.copy(p).applyMatrix4(gun.matrixWorld).project(camera);
    const x = (v.x * 0.5 + 0.5) * W, y = (-v.y * 0.5 + 0.5) * H;
    e += (x - REF[k][0]) ** 2 + (y - REF[k][1]) ** 2;
  }
  return Math.sqrt(e / 3);
}
let best = null;
for (let pitch = 0; pitch <= 34; pitch += 4)
  for (let yaw = 8; yaw <= 40; yaw += 4)
    for (let roll = -12; roll <= 26; roll += 4)
      for (const gx of [0.06, 0.12, 0.18, 0.24, 0.30])
        for (const gy of [-0.26, -0.20, -0.14, -0.08, -0.02])
          for (const gz of [-0.32, -0.38, -0.44, -0.50, -0.56]) {
            pose.gun.pos = [gx, gy, gz];
            pose.gun.rot = [pitch, yaw, roll];
            camera.updateMatrixWorld(true);
            vm.apply(pose);
            const e = err();
            if (!best || e < best.e) best = { e, pitch, yaw, roll, gx, gy, gz };
          }
console.log('best', best);
