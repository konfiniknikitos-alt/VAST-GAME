import * as THREE from 'three';
import { loadArmsGLB } from './_load.mjs';
import { ArmsRig } from '../src/core/rig.js';
import { buildCorruptedAK } from '../src/core/ak.js';
import { defaultPose, Viewmodel } from '../src/core/pose.js';
const W=1000,H=563;
const gltf = await loadArmsGLB('public/models/fps_arms.glb');
const rig = new ArmsRig(gltf);
const gun = buildCorruptedAK({node:true});
const camera = new THREE.PerspectiveCamera(72, W/H, 0.01, 2000);
camera.position.set(0,1.6,0);
const vm = new Viewmodel({rig, gun, camera});
const pose = defaultPose();
vm.apply(pose);
camera.rotation.set(pose.camera.pitch*Math.PI/180,0,0);
camera.updateMatrixWorld(true);
const vp = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
gltf.scene.traverse(o=>{
  if (!o.isSkinnedMesh) return;
  o.skeleton.update();
  const pos=o.geometry.attributes.position; const v=new THREE.Vector3();
  let minX=1e9,maxX=-1e9,minY=1e9,maxY=-1e9, behind=0, n=0;
  let minCamZ=1e9,maxCamZ=-1e9;
  for (let i=0;i<pos.count;i++){
    v.fromBufferAttribute(pos,i); o.applyBoneTransform(i,v); v.applyMatrix4(o.matrixWorld);
    const cz = v.clone().applyMatrix4(camera.matrixWorldInverse).z;
    minCamZ=Math.min(minCamZ,cz); maxCamZ=Math.max(maxCamZ,cz);
    const p=v.clone().applyMatrix4(vp); n++;
    if (p.z<-1||p.z>1) { behind++; continue; }
    const sx=(p.x*0.5+0.5)*W, sy=(1-(p.y*0.5+0.5))*H;
    minX=Math.min(minX,sx);maxX=Math.max(maxX,sx);minY=Math.min(minY,sy);maxY=Math.max(maxY,sy);
  }
  console.log(o.name,'screen bbox',[minX,maxX,minY,maxY].map(v=>Math.round(v)),'behind',behind,'/',n,'camZ',minCamZ.toFixed(2),maxCamZ.toFixed(2));
});
