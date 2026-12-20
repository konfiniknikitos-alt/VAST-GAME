import * as THREE from 'three';
import { loadArmsGLB } from './_load.mjs';
import { ArmsRig } from '../src/core/rig.js';
import { buildCorruptedAK } from '../src/core/ak.js';
import { defaultPose, Viewmodel } from '../src/core/pose.js';
const gltf = await loadArmsGLB('public/models/fps_arms.glb');
const rig = new ArmsRig(gltf);
const gun = buildCorruptedAK({node:true});
const camera = new THREE.PerspectiveCamera(72, 16/9, 0.01, 2000);
camera.position.set(0,1.6,0);
const vm = new Viewmodel({rig, gun, camera});
const pose = defaultPose();
vm.apply(pose);
gun.updateMatrixWorld(true);
const toGun = new THREE.Matrix4().copy(gun.matrixWorld).invert();
const f=(v)=>`(${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)})`;
for (const s of ['R','L']) {
  const c = rig.chains[s];
  const wrist = c.wrist.getWorldPosition(new THREE.Vector3()).applyMatrix4(toGun);
  const kn = c.knuckles.clone().applyMatrix4(c.wrist.matrixWorld.clone().multiply(new THREE.Matrix4().compose(rig.rest.pos.get(c.wrist), rig.rest.quat.get(c.wrist), new THREE.Vector3(1,1,1)).invert())).applyMatrix4(toGun);
  const tips = c.fingers.map(fg=>{ const p=(fg.end||fg.joints[fg.joints.length-1]).getWorldPosition(new THREE.Vector3()); return p.applyMatrix4(toGun); });
  console.log(s,'wrist gun',f(wrist),'knuckles gun',f(kn));
  console.log('  finger tips gun', tips.map(f).join(' '));
  const t = vm.handTarget(s, s==='R'?pose.right:pose.left);
  const err = c.wrist.getWorldPosition(new THREE.Vector3()).distanceTo(t.pos);
  console.log('  reach err', (err*1000).toFixed(1),'mm; anchor', f((s==='R'?vm.anchors.gripR:vm.anchors.gripL).getWorldPosition(new THREE.Vector3()).applyMatrix4(toGun)));
}
