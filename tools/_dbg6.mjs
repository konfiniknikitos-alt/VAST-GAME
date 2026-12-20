import * as THREE from 'three';
import { loadArmsGLB } from './_load.mjs';
import { ArmsRig } from '../src/core/rig.js';
const gltf = await loadArmsGLB('public/models/fps_arms.glb');
const rig = new ArmsRig(gltf);
const f=(v)=>`(${v.x.toFixed(3)},${v.y.toFixed(3)},${v.z.toFixed(3)})`;
const c = rig.chains.R;
console.log('bone parents:');
let b = c.wrist; const chain=[];
while (b) { chain.push(b.name); b = b.parent && b.parent.isBone ? b.parent : (b.parent?.parent?.isBone ? b.parent.parent : null); }
console.log(chain.join(' <- '));
console.log('rest shoulder', f(c.shoulder), 'elbow', f(c.elbow), 'wrist', f(c.wristPos));
console.log('l1', c.l1.toFixed(4), 'l2', c.l2.toFixed(4), 'l1+l2', (c.l1+c.l2).toFixed(4));
// solve toward a test target
const target = c.shoulder.clone().add(new THREE.Vector3(0, -0.30, -0.30));
const q = new THREE.Quaternion();
rig.solveArm('R', target, new THREE.Vector3(0.5,-0.6,0.1), q);
rig.update();
const e = c.fore.getWorldPosition(new THREE.Vector3());
const w = c.wrist.getWorldPosition(new THREE.Vector3());
console.log('target', f(target));
console.log('elbow actual', f(e), 'err', e.distanceTo(c.shoulder.clone().add(new THREE.Vector3(0,-0.3,-0.3))).toFixed(3));
console.log('wrist actual', f(w), 'err to target', w.distanceTo(target).toFixed(4));
console.log('|E-S|', e.distanceTo(c.shoulder).toFixed(4), 'should l1', c.l1.toFixed(4));
console.log('|W-E|', w.distanceTo(e).toFixed(4), 'should l2', c.l2.toFixed(4));

// skinned bbox check
const mesh = gltf.scene.getObjectByName('Object_8');
mesh.skeleton.update();
const pos = mesh.geometry.attributes.position, v = new THREE.Vector3();
const box = new THREE.Box3();
let best = -1, bestW = 0;
for (let i=0;i<pos.count;i++){
  v.fromBufferAttribute(pos,i);
  const w = mesh.geometry.attributes.skinWeight;
  const wi = mesh.geometry.attributes.skinIndex;
  for (let k=0;k<4;k++){
    const bw = w.getComponent(i,k);
    if (bw>bestW && mesh.skeleton.bones[wi.getComponent(i,k)].name.includes('Hand_1R')) { bestW=bw; best=i; }
  }
  mesh.applyBoneTransform(i,v); v.applyMatrix4(mesh.matrixWorld);
  box.expandByPoint(v);
}
console.log('skinned hand bbox', box.min.toArray().map(n=>+n.toFixed(3)), box.max.toArray().map(n=>+n.toFixed(3)));
console.log('max-weight wrist vertex', best, bestW.toFixed(3));
if (best>=0){ const p=new THREE.Vector3().fromBufferAttribute(pos,best); mesh.applyBoneTransform(best,p); p.applyMatrix4(mesh.matrixWorld);
  console.log(' its skinned pos', f(p)); }
console.log(' Hand_1R world', f(c.wrist.getWorldPosition(new THREE.Vector3())));
console.log(' bones count', mesh.skeleton.bones.length, 'boneInverses', mesh.skeleton.boneInverses.length);
console.log(' bindMode', mesh.bindMode, 'bindMatrix', mesh.bindMatrix.elements.slice(12,15));
