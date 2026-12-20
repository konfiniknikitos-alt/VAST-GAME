import * as THREE from 'three';
import { loadArmsGLB } from './_load.mjs';
import { ArmsRig } from '../src/core/rig.js';
import { buildCorruptedAK } from '../src/core/ak.js';
import { defaultPose, Viewmodel } from '../src/core/pose.js';
const gltf = await loadArmsGLB('public/models/fps_arms.glb');
const rig = new ArmsRig(gltf);
const gun = buildCorruptedAK({node:true});
const camera = new THREE.PerspectiveCamera(72, 16/9, 0.01, 2000);
camera.position.set(0,1.6,0); camera.updateMatrixWorld(true);
const vm = new Viewmodel({rig, gun, camera});
const pose = defaultPose(); vm.apply(pose);
camera.updateMatrixWorld(true);
const meshes=[]; gltf.scene.traverse(o=>{if(o.isSkinnedMesh) meshes.push(o);});
for (const m of meshes) {
  m.skeleton.update();
  const pos = m.geometry.attributes.position;
  const v = new THREE.Vector3();
  const box = new THREE.Box3();
  const step = Math.max(1, Math.floor(pos.count/200));
  for (let i=0;i<pos.count;i+=step) {
    v.fromBufferAttribute(pos,i); m.applyBoneTransform(i,v); v.applyMatrix4(m.matrixWorld);
    box.expandByPoint(v);
  }
  console.log(m.name, 'skinned world bbox', box.min.toArray().map(n=>+n.toFixed(3)), box.max.toArray().map(n=>+n.toFixed(3)));
  const nb = new THREE.Box3().setFromObject(m);
  console.log('   non-skinned bbox', nb.min.toArray().map(n=>+n.toFixed(3)), nb.max.toArray().map(n=>+n.toFixed(3)));
  console.log('   matrixWorld scale', new THREE.Vector3().setFromMatrixScale(m.matrixWorld).toArray());
  console.log('   bindMatrix diag', [m.bindMatrix.elements[0],m.bindMatrix.elements[5],m.bindMatrix.elements[10]]);
  console.log('   bindMatrixInverse diag', [m.bindMatrixInverse.elements[0],m.bindMatrixInverse.elements[5],m.bindMatrixInverse.elements[10]]);
}
console.log('\ncamera pos', camera.position.toArray(), 'camWorld', camera.getWorldPosition(new THREE.Vector3()).toArray());
console.log('rig.root pos', rig.root.position.toArray(), 'worldPos', rig.root.getWorldPosition(new THREE.Vector3()).toArray());
for (const s of ['R','L']) {
  const c = rig.chains[s];
  console.log(s, 'wrist world', c.wrist.getWorldPosition(new THREE.Vector3()).toArray().map(n=>+n.toFixed(3)),
    'shoulder world', c.shoulder.clone().applyMatrix4(rig.root.matrixWorld).toArray().map(n=>+n.toFixed(3)));
}
console.log('pose.arms', pose.arms, 'pose.gun', pose.gun);
