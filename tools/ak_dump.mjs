import fs from 'node:fs';
globalThis.self = globalThis;
if (!globalThis.URL.createObjectURL) globalThis.URL.createObjectURL = () => 'blob:stub';
if (!globalThis.URL.revokeObjectURL) globalThis.URL.revokeObjectURL = () => {};
if (!globalThis.ProgressEvent) globalThis.ProgressEvent = class { constructor(t, i = {}) { Object.assign(this, i); } };
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = url instanceof Request ? url.url : String(url);
  if (u.includes('.glb')) return new Response(fs.readFileSync('ak47_biohazard.glb'), { headers: { 'content-type': 'model/gltf-binary' } });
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
const gltf = await new GLTFLoader().loadAsync('file:///ak.glb');
const root = gltf.scene;
root.updateMatrixWorld(true);
console.log('AK scene children:');
root.traverse((o) => {
  if (o.isMesh || o.isSkinnedMesh) {
    o.geometry.computeBoundingBox();
    const size = o.geometry.boundingBox.getSize(new THREE.Vector3());
    const center = o.geometry.boundingBox.getCenter(new THREE.Vector3());
    console.log(`  ${o.name || '(unnamed)'} ${o.isSkinnedMesh ? 'SKINNED' : 'static'} ` +
      `verts=${o.geometry.getAttribute('position').count} size=${size.toArray().map(v=>+v.toFixed(2)).join(',')} ` +
      `center=${center.toArray().map(v=>+v.toFixed(2)).join(',')} mats=${o.material?.name || '?'}`);
  } else if (o.isBone) {
    console.log(`  [bone] ${o.name}`);
  }
});
console.log('animations:', gltf.animations?.length || 0);
