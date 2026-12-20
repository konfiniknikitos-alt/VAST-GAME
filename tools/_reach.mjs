import * as THREE from 'three';
import { loadArmsGLB } from './_load.mjs';
import { ArmsRig } from '../src/core/rig.js';
import { buildCorruptedAK } from '../src/core/ak.js';
import { defaultPose, Viewmodel } from '../src/core/pose.js';
const srcGLB = await loadArmsGLB('public/models/fps_arms.glb');

const results = [];
for (const ay of [-1.72,-1.66,-1.60,-1.54]) for (const az of [-0.28,-0.20,-0.12,-0.04]) for (const gz of [-0.30,-0.36,-0.42]) {
  const rig = new ArmsRig(await loadArmsGLB('public/models/fps_arms.glb'));
  const gun = buildCorruptedAK({node:true});
  const camera = new THREE.PerspectiveCamera(72, 16/9, 0.01, 2000);
  const vm = new Viewmodel({rig, gun, camera});
  const pose = defaultPose();
  pose.arms.pos = [0.07, ay, az];
  pose.gun.pos = [0.16, 0.0, gz];
  pose.gun.rot = [-2.5, 18, -42];
  vm.apply(pose);
  let e = 0; const per = {};
  for (const s of ['R','L']) {
    const t = vm.handTarget(s, s==='R'?pose.right:pose.left);
    const w = rig.chains[s].wrist.getWorldPosition(new THREE.Vector3());
    const err = w.distanceTo(t.pos);
    per[s] = err;
    e += err;
  }
  results.push({ ay, az, gz, errR: per.R, errL: per.L, e });
}
results.sort((a,b)=>a.e-b.e);
for (const r of results.slice(0,10)) console.log(`ay ${r.ay} az ${r.az} gz ${r.gz} -> R ${(r.errR*1000).toFixed(0)}mm L ${(r.errL*1000).toFixed(0)}mm`);
