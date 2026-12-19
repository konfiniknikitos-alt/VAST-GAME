// ETAP 1 technical inspection of a candidate arms GLB:
// hierarchy, skeleton, fingers, weights, materials, animations, tri counts.
// Usage: node tools/inspect_arms_glb.mjs <path-to-glb>
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const path = process.argv[2] || 'assets-src/fps-arms-para/arms-rigged.glb';

const THREE = require('three');
// Minimal GLTFLoader environment (no DOM): pull the parser pieces we need.
const { GLTFLoader } = require('three/examples/jsm/loaders/GLTFLoader.js');

const buf = readFileSync(path);
const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);

const loader = new GLTFLoader();
// Polyfill fetch for file: URIs? Not needed for a self-contained GLB.
loader.parse(ab, '', (gltf) => {
  console.log('== SCENE HIERARCHY ==');
  const dump = (o, ind = '') => {
    const skin = o.isSkinnedMesh ? ` [skinned, bones=${o.skeleton.bones.length}]` : '';
    const extra = o.isBone ? ' (bone)' : '';
    const tris = (o.isMesh || o.isSkinnedMesh)
      ? ` tris=${((o.geometry.index?.count ?? o.geometry.getAttribute('position').count) / 3) | 0} verts=${o.geometry.getAttribute('position').count}`
      : '';
    const t = o.name ? ` name="${o.name}"` : '';
    console.log(`${ind}${o.type}${t}${skin}${tris}`);
    for (const c of o.children) dump(c, ind + '  ');
  };
  dump(gltf.scene);

  console.log('\n== BONE LIST (with finger detection) ==');
  const bones = [];
  gltf.scene.traverse((o) => { if (o.isBone || o.type === 'Bone') bones.push(o); });
  const isFinger = (n) => /finger|thumb|index|middle|ring|pinky|digit|phalang|f_[a-z_]/i.test(n);
  console.log('total bone-like nodes:', bones.length);
  const fingerBones = bones.filter((b) => isFinger(b.name));
  console.log('finger bones:', fingerBones.map((b) => b.name).join(', ') || 'NONE');

  console.log('\n== BONE HIERARCHY (root-first) ==');
  const byParent = new Map();
  for (const b of bones) {
    const p = b.parent && b.parent.isBone ? b.parent.name : (b.parent ? `<${b.parent.type}:${b.parent.name || 'unnamed'}>` : 'null');
    if (!byParent.has(p)) byParent.set(p, []);
    byParent.get(p).push(b.name);
  }
  const printTree = (name, ind, seen) => {
    if (seen.has(name)) { console.log(ind + name + ' (…)'); return; }
    seen.add(name);
    console.log(ind + name);
    for (const c of byParent.get(name) || []) printTree(c, ind + '  ', seen);
  };
  for (const root of [...byParent.keys()].filter((k) => !bones.some((b) => b.name === k))) {
    printTree(root, '', new Set());
  }

  console.log('\n== SKIN WEIGHTS ==');
  gltf.scene.traverse((o) => {
    if (o.isSkinnedMesh) {
      const sw = o.geometry.getAttribute('skinWeight');
      const si = o.geometry.getAttribute('skinIndex');
      let wsumMin = 1, wsumMax = 0, zeroW = 0, maxInfl = 0;
      for (let i = 0; i < sw.count; i++) {
        let s = 0, infl = 0;
        for (let k = 0; k < 4; k++) { const w = sw.getComponent(i, k); s += w; if (w > 1e-4) infl++; }
        if (Math.abs(s - 1) > 0.01) zeroW++;
        wsumMin = Math.min(wsumMin, s); wsumMax = Math.max(wsumMax, s);
        maxInfl = Math.max(maxInfl, infl);
      }
      console.log(`${o.name}: verts=${sw.count} infl/vert(max)=${maxInfl} weightSumRange=[${wsumMin.toFixed(3)},${wsumMax.toFixed(3)}] badSum=${zeroW}`);
      console.log(`  bindMatrix:`, o.bindMatrix.elements.slice(0, 16).map((v) => +v.toFixed(3)).join(' '));
      const bb = new THREE.Box3().setFromBufferAttribute(o.geometry.getAttribute('position'));
      console.log(`  bind bbox min=[${['x','y','z'].map((a)=>bb.min[a].toFixed(3))}] max=[${['x','y','z'].map((a)=>bb.max[a].toFixed(3))}]`);
    }
  });

  console.log('\n== MATERIALS/TEXTURES ==');
  for (const [k, m] of Object.entries(gltf.materials || {})) {
    console.log(`${k}: ${m.type} map=${m.map ? m.map.image?.width + 'x' + m.map.image?.height : 'none'} doubleSided=${m.side === THREE.DoubleSide}`);
  }

  console.log('\n== ANIMATIONS ==');
  console.log((gltf.animations || []).map((a) => `${a.name || '(anon)'} dur=${a.duration.toFixed(2)}s tracks=${a.tracks.length}`).join('\n') || 'none');

  console.log('\n== IK-CONTROLLER-LIKE NODES ==');
  const ik = [];
  gltf.scene.traverse((o) => { if (/ik|handle|target|control|pole|constraint/i.test(o.name)) ik.push(`${o.type}:${o.name}`); });
  console.log(ik.join(', ') || 'none detected');
}, (err) => {
  console.error('PARSE ERROR:', err && err.message || err);
  process.exit(1);
});
