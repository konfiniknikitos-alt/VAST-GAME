import fs from 'node:fs';
globalThis.self = globalThis;
if (!globalThis.URL.createObjectURL) globalThis.URL.createObjectURL = () => 'blob:stub';
if (!globalThis.URL.revokeObjectURL) globalThis.URL.revokeObjectURL = () => {};
if (!globalThis.ProgressEvent) globalThis.ProgressEvent = class { constructor(t, i = {}) { Object.assign(this, i); } };
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = url instanceof Request ? url.url : String(url);
  if (u.includes('free_fps_arms')) {
    return new Response(fs.readFileSync('free_fps_arms_gameready_-_rigged.glb'), { headers: { 'content-type': 'model/gltf-binary' } });
  }
  if (u.includes('file://') || u.includes('.glb')) {
    return new Response(fs.readFileSync('/tmp/arms_notex.glb'), { headers: { 'content-type': 'model/gltf-binary' } });
  }
  return realFetch(url);
};
if (!globalThis.document) {
  globalThis.document = {
    createElementNS(_n, tag) {
      if (tag === 'img' || tag === 'canvas') {
        const el = { addEventListener(t, cb) { if (t === 'load') queueMicrotask(cb); }, removeEventListener() {} };
        Object.defineProperty(el, 'src', { set() {} });
        if (tag === 'canvas') { el.getContext = () => ({ drawImage() {}, getImageData: () => ({ data: new Uint8Array(4) }) }); el.width = el.height = 1; }
        return el;
      }
      return {};
    },
    createElement: () => ({}),
  };
}
const THREE = await import('three');
const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');

const gltf = await new GLTFLoader().loadAsync('file:///real.glb');
gltf.scene.updateMatrixWorld(true);
const meshes = [];
gltf.scene.traverse((o) => { if (o.isSkinnedMesh) meshes.push(o); });

for (const m of meshes) {
  console.log(`=== ${m.name} (${m.skeleton.bones.length} joints) ===`);
  const pos = m.geometry.getAttribute('position');
  const si = m.geometry.getAttribute('skinIndex');
  const sw = m.geometry.getAttribute('skinWeight');
  // cluster vertices by their DOMINANT bone (max weight)
  const clusters = new Map();
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    let best = -1, bw = -1;
    for (let k = 0; k < 4; k++) {
      const w = sw.getComponent(i, k);
      if (w > bw) { bw = w; best = si.getComponent(i, k); }
    }
    const boneName = m.skeleton.bones[best]?.name || `idx${best}`;
    if (!clusters.has(boneName)) clusters.set(boneName, { n: 0, box: new THREE.Box3() });
    const c = clusters.get(boneName);
    v.fromBufferAttribute(pos, i).applyMatrix4(m.bindMatrix);
    // rest evaluation: boneMatrix = identity (bind) → world = bindMatrixInverse × I × bindMatrix × v... = v in mesh-bind space; scale via matrixWorld irrelevant for shape
    c.box.expandByPoint(v);
    c.n++;
  }
  const rows = [...clusters.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 14);
  for (const [name, c] of rows) {
    const size = c.box.getSize(new THREE.Vector3());
    console.log(`  ${name.padEnd(20)} n=${String(c.n).padEnd(6)} diag=${size.length().toFixed(4)} min=${c.box.min.toArray().map(x=>+x.toFixed(2)).join(',')}`);
  }
}
