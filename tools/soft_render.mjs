#!/usr/bin/env node
/**
 * Software preview renderer for the VAST viewmodel — NO GPU/browser needed.
 * Replicates the viewmodel pipeline (weapon transform from grip.json, arms
 * group, IK pose, finger curl), evaluates true LBS vertex positions, and
 * rasterizes triangles (z-buffer, flat lambert shading) into a PNG.
 * Purpose: iterate grip/wrist/anchor tuning locally, verify in CI afterwards.
 *
 * Usage: node tools/soft_render.mjs [--pose hip|aim|rest] [--out out.png]
 */
import fs from 'node:fs';
import zlib from 'node:zlib';

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
};

// ---------- real albedo textures from the author GLB (smooth textured look) ----------
// User request: "сгладь текстуру рук, не меняя вид/положение". The software
// renderer painted flat palette colors; now author meshes sample their real
// embedded JPEG albedo (tex 0/4/8/12 = gun parts, 16 = Arms_sleeves, 19 =
// Arms_hands) with interpolated vertex normals (Gouraud) instead of flat
// face shading. Positions/composition untouched.
let jpegLib = null, pngLib = null;
try { const m = await import('jpeg-js'); jpegLib = m.default || m; } catch { /* optional dep */ }
try { const m = await import('pngjs'); pngLib = m.PNG; } catch { /* optional dep */ }
const TEX = {}; // texture index -> { w, h, data(RGBA Uint8Array) }
function decodeGlbTextures(path, wanted, off = 0) {
  if (!jpegLib) { console.log('tex decode: jpeg-js unavailable, flat colors stay'); return; }
  const buf = fs.readFileSync(path);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const jsonLen = dv.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(buf.buffer, buf.byteOffset + 20, jsonLen)));
  const binOff = 20 + jsonLen + (((jsonLen + 3) & ~3) - jsonLen) + 8; // skip JSON chunk (+pad) + BIN header
  for (const ti of wanted) {
    const img = json.images[json.textures[ti].source];
    const bv = json.bufferViews[img.bufferView];
    const bytes = new Uint8Array(buf.buffer, buf.byteOffset + binOff + (bv.byteOffset || 0), bv.byteLength);
    try {
      const isPng = (img.mimeType || '').includes('png') || bytes[0] === 0x89;
      if (isPng && pngLib) {
        const dec = pngLib.sync.read(Buffer.from(bytes));
        TEX[off + ti] = { w: dec.width, h: dec.height, data: new Uint8Array(dec.data) };
        console.log(`tex[${off + ti}] decoded PNG ${dec.width}x${dec.height}`);
        continue;
      }
      const dec = jpegLib.decode(bytes, { useTArray: true, formatAsRGBA: true });
      TEX[off + ti] = { w: dec.width, h: dec.height, data: dec.data };
      console.log(`tex[${off + ti}] decoded ${dec.width}x${dec.height}`);
    } catch (e) { console.log(`tex[${ti}] decode FAILED: ${e.message}`); }
  }
}
function sampleTex(t, u, v) {
  let uu = u - Math.floor(u), vv = v - Math.floor(v);
  const fx = uu * t.w - 0.5, fy = vv * t.h - 0.5;
  const x0 = Math.floor(fx), y0 = Math.floor(fy);
  const tx = fx - x0, ty = fy - y0;
  const px = (x, y) => {
    const xx = ((x % t.w) + t.w) % t.w, yy = ((y % t.h) + t.h) % t.h;
    const i = (yy * t.w + xx) * 4;
    return [t.data[i], t.data[i + 1], t.data[i + 2]];
  };
  const c00 = px(x0, y0), c10 = px(x0 + 1, y0), c01 = px(x0, y0 + 1), c11 = px(x0 + 1, y0 + 1);
  const out = [0, 0, 0];
  for (let c = 0; c < 3; c++) out[c] = (c00[c] * (1 - tx) + c10[c] * tx) * (1 - ty) + (c01[c] * (1 - tx) + c11[c] * tx) * ty;
  return out;
}
const POSE = arg('pose', 'hip');
const ONLY = arg('only', 'all'); // all|arms|ak
const NOCURL = arg('nocurl') === '1';
const NOIK = arg('noik') === '1';
const MESH = arg('mesh'); // '0' | '1' — render only that skinned mesh
const YAW = parseFloat(arg('yaw', '0') || '0') * Math.PI / 180;   // orbit camera
const PITCH = parseFloat(arg('pitch', '0') || '0') * Math.PI / 180;
const OUT = arg('out', '/tmp/preview.png');

// ---------- Node polyfills for GLTFLoader ----------
globalThis.self = globalThis;
if (!globalThis.URL.createObjectURL) globalThis.URL.createObjectURL = () => 'blob:stub';
if (!globalThis.URL.revokeObjectURL) globalThis.URL.revokeObjectURL = () => {};
if (!globalThis.ProgressEvent) globalThis.ProgressEvent = class { constructor(t, i = {}) { Object.assign(this, i); } };
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = url instanceof Request ? url.url : String(url);
  const f = u.includes('fps_arms_para') ? 'fps_arms_para.glb'
    : u.includes('fps_arms_rigged') ? 'fps_arms_rigged.glb'
    : u.includes('free_fps_arms') ? 'free_fps_arms_gameready_-_rigged.glb'
    : u.includes('vast_hands') ? 'vast_hands.glb'
    : u.includes('ak.glb') ? 'ak47_biohazard.glb'
    : u.includes('.glb') ? '/tmp/arms_notex.glb' : null;
  if (f) {
    const p = fs.existsSync(f) ? f : '/tmp/arms_notex.glb';
    return new Response(fs.readFileSync(p), { headers: { 'content-type': 'model/gltf-binary' } });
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
const { ArmsController } = await import('../src/viewmodel/ArmsController.js');

const grip = JSON.parse(fs.readFileSync(new URL('../src/viewmodel/grip.json', import.meta.url), 'utf8'));
// Anchor overrides for tuning: --anchorR x,y,z --anchorL x,y,z (AK frame)
const anchorR = arg('anchorR');
const anchorL = arg('anchorL');
if (anchorR) grip.anchors.right.pos = anchorR.split(',').map(Number);
if (anchorL) grip.anchors.left.pos = anchorL.split(',').map(Number);
const poleR = arg('poleR');
const poleL = arg('poleL');
if (poleR) grip.poleRight = poleR.split(',').map(Number);
if (poleL) grip.poleLeft = poleL.split(',').map(Number);
// vmOffset overrides for composition tuning: --pos x,y,z --rot pitchDeg[,yawDeg]
const posOv = arg('pos');
if (posOv) grip.vmOffset.hip.pos = posOv.split(',').map(Number);
const rotOv = arg('rot');
if (rotOv) {
  const r = rotOv.split(',').map(Number);
  grip.vmOffset.hip.rotDeg = [r[0], r[1] ?? grip.vmOffset.hip.rotDeg[1], grip.vmOffset.hip.rotDeg[2]];
}
const armsOff = arg('armsoff');
const armsScaleArg = arg('armsscale');
if (armsScaleArg) grip.armsScale = parseFloat(armsScaleArg);
const curlAxisArg = arg('curlaxis');
if (curlAxisArg) grip.curlAxis = curlAxisArg;
const armsOffAim = arg('armsoffaim');
if (armsOffAim && POSE === 'aim') grip.armsOffset = armsOffAim.split(',').map(Number);
if (armsOff) grip.armsOffset = armsOff.split(',').map(Number);

// ---------- scene assembly (mirrors Viewmodel + main wiring) ----------
const vmScene = new THREE.Scene();
const arms = new ArmsController(vmScene, grip);
await arms.build({ async loadGLB(name) { return await new GLTFLoader().loadAsync('file:///home/user/VAST-GAME/' + (name || 'free_fps_arms_gameready_-_rigged.glb')); } });

const weaponRoot = new THREE.Group();
vmScene.add(weaponRoot);
// GAME-FAITHFUL hierarchy (mirrors main.js): attachWeapon gets the SCALED+YAWED
// GLB scene itself, so anchors (localToWorld) and wristBasis (getWorldQuaternion)
// resolve exactly like in the browser. A clean wrapper here silently put them in
// a different frame than the game — that bug class is now impossible.
let akRoot;
if (arg('gunscene') === '1') {
  // STAGE-1 check: use the reference scene's baked gun parts verbatim, identity frame.
  const scnBuf = fs.readFileSync('ak47_arms_scene.glb');
  const scn = await new Promise((res, rej) => new GLTFLoader().parse(scnBuf.buffer.slice(scnBuf.byteOffset, scnBuf.byteOffset + scnBuf.byteLength), '', res, rej));
  akRoot = new THREE.Group();
  scn.scene.updateMatrixWorld(true);
  scn.scene.traverse((o) => { if (o.isMesh && /Gun_part/.test(o.name)) { const c = o.clone(); c.matrixWorld.copy(o.matrixWorld); c.userData.texId = { Gun_part_0: 0, Gun_part_1: 4, Gun_part_2: 8, Gun_part_3: 12 }[o.name] ?? null; akRoot.add(c); } });
  weaponRoot.add(akRoot);
  weaponRoot.position.set(0, 0, 0);
  weaponRoot.rotation.set(0, 0, 0);
} else {
  const weapon = await new GLTFLoader().loadAsync('file:///ak.glb');
  akRoot = weapon.scene;
  weaponRoot.add(akRoot);
  akRoot.scale.setScalar(grip.weaponScale);
  akRoot.rotation.y = THREE.MathUtils.degToRad(grip.weaponYawDeg);
  const off = grip.vmOffset[POSE === 'aim' ? 'aim' : 'hip'] ?? grip.vmOffset.hip;
  weaponRoot.position.fromArray(off.pos);
  weaponRoot.rotation.set(...off.rotDeg.map((d) => (d * Math.PI) / 180));
}
// --armsscene 1: clone the AUTHOR arm meshes verbatim (static, matrixWorld frame)
// as ghost geometry — the ground truth to compare our posed arms against.
if (arg('armsscene') === '1') {
  const scnBuf2 = fs.readFileSync('ak47_arms_scene.glb');
  const scn2 = await new Promise((res, rej) => new GLTFLoader().parse(scnBuf2.buffer.slice(scnBuf2.byteOffset, scnBuf2.byteOffset + scnBuf2.byteLength), '', res, rej));
  scn2.scene.updateMatrixWorld(true);
  const ghostRoot = new THREE.Group();
  scn2.scene.traverse((o) => { if (o.isMesh && /Arms_sleeves|Arms_hands/.test(o.name)) { const c = o.clone(); c.matrixWorld.copy(o.matrixWorld); c.userData.texId = { Arms_sleeves: 16, Arms_hands: 19 }[o.name] ?? null; ghostRoot.add(c); } });
  vmScene.add(ghostRoot);
  var ghostTrisRef = { root: ghostRoot, color: [0.92, 0.92, 0.55] }; // pale yellow ghost
}
if (arg('gunscene') === '1' || arg('armsscene') === '1') decodeGlbTextures('ak47_arms_scene.glb', [0, 4, 8, 12, 16, 19]);
if (arg('texhands') === '1') decodeGlbTextures('free_fps_arms_gameready_-_rigged.glb', [0, 3], 100); // FPS_Arm=100, FPS_Hand=103
vmScene.updateMatrixWorld(true);
arms.attachWeapon(weaponRoot, akRoot);
arms.markTargetsDirty();
if (POSE === 'rest') arms.setOpts({ restPose: true }); else arms.setOpts({ restPose: false });
if (NOCURL) arms.setOpts({ fingerCurlScale: 0 });
if (NOIK) arms.setOpts({ ikEnabled: false });
if (arg('bakedpose') === '1') {
  const baked = JSON.parse(fs.readFileSync('.work/baked_pose.json', 'utf8'));
  arms.setBakedPose(baked);
  // baked pose lives in the scene/camera frame: neutralize the group transform
  arms.group.position.set(0, 0, 0);
  arms.group.scale.setScalar(1);
}
arms.pose();
vmScene.updateMatrixWorld(true);

// ---------- collect world-space triangles ----------
function collectTrianglesOn(o, color, out) {
  {
    const pos = o.geometry.getAttribute('position');
    const uv = o.geometry.getAttribute('uv');
    const nrm = o.geometry.getAttribute('normal');
    const nmat = o.matrixWorld ? new THREE.Matrix3().getNormalMatrix(o.matrixWorld) : null;
    const _bm3 = new THREE.Matrix3();
    const idx = o.geometry.getIndex();
    let mats;
    if (o.isSkinnedMesh) {
      // true LBS at the posed skeleton
      mats = o.skeleton.bones.map((b, i) =>
        new THREE.Matrix4().copy(b.matrixWorld).multiply(o.skeleton.boneInverses[i]));
    }
    const tri = (a, b, c) => {
      const P = [a, b, c].map((ii) => {
        const v = new THREE.Vector3().fromBufferAttribute(pos, ii);
        if (o.isSkinnedMesh) {
          // EXACTLY the game's _cpuSkin formula: Σ w·(boneWorld·IBM)·v — no
          // bindMatrix sandwich, no mesh.matrixWorld (this asset's mesh node
          // carries the Armature Rx(-90) which must NOT re-apply: bindMatrix
          // is identity and bone worlds are already final).
          const si = o.geometry.getAttribute('skinIndex');
          const sw = o.geometry.getAttribute('skinWeight');
          const acc = new THREE.Vector3();
          let wsum = 0;
          for (let k = 0; k < 4; k++) {
            const w = sw.getComponent(ii, k);
            if (w < 1e-4) continue;
            const mi = si.getComponent(ii, k);
            acc.add(v.clone().applyMatrix4(mats[mi]).multiplyScalar(w));
            wsum += w;
          }
          if (wsum > 0) acc.multiplyScalar(1 / wsum);
          return acc;
        }
        return v.applyMatrix4(o.matrixWorld);
      });
      const N = nrm ? [a, b, c].map((ii) => {
        const n = new THREE.Vector3(nrm.getX(ii), nrm.getY(ii), nrm.getZ(ii));
        if (o.isSkinnedMesh) {
          // dominant-bone rotation approx (preview shading only)
          const si = o.geometry.getAttribute('skinIndex');
          const sw = o.geometry.getAttribute('skinWeight');
          let best = 0, bw = 0;
          for (let k = 0; k < 4; k++) { const w = sw.getComponent(ii, k); if (w > bw) { bw = w; best = si.getComponent(ii, k); } }
          if (mats) n.applyMatrix3(_bm3.setFromMatrix4(mats[best]));
          else if (nmat) n.applyMatrix3(nmat);
        } else if (nmat) {
          n.applyMatrix3(nmat);
        }
        return n.normalize();
      }) : null;
      const UV = uv ? [a, b, c].map((ii) => [uv.getX(ii), uv.getY(ii)]) : null;
      out.push({ P, color, N, UV, texId: (o.userData && o.userData.texId != null) ? o.userData.texId : null });
    };
    if (idx) for (let i = 0; i < idx.count; i += 3) tri(idx.getX(i), idx.getX(i + 1), idx.getX(i + 2));
    else for (let i = 0; i < pos.count; i += 3) tri(i, i + 1, i + 2);
  }
}
function collectTriangles(root, color, out) {
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!o.isSkinnedMesh && !o.isMesh) return;
    collectTrianglesOn(o, color, out);
  });
}

const tris = [];
const PALETTE = {
  ak: [0.85, 0.85, 0.85],        // AK static parts: light gray
  arms_mesh0: [0.9, 0.25, 0.25], // skinned mesh 0: red
  arms_mesh1: [0.25, 0.4, 0.9],  // skinned mesh 1: blue
  arms_mesh2: [0.3, 0.9, 0.3],   // skinned mesh 2: green
};
let meshIdx = 0;
const akTris = []; collectTriangles(akRoot, PALETTE.ak, akTris);
if (typeof ghostTrisRef !== 'undefined') collectTriangles(ghostTrisRef.root, ghostTrisRef.color, tris);
const armTris = [];
let mi2 = 0;
// --myhands 1: render the NEW procedural hands (vast_hands.glb, IT-12) instead
// of the freefps fit — user directive: old arms removed, hands built from
// scratch already gripping the current AK.
if (arg('myhands') === '1') {
  const myh = await new GLTFLoader().loadAsync('file:///home/user/VAST-GAME/vast_hands.glb');
  myh.scene.updateMatrixWorld(true);
  vmScene.add(myh.scene);
  myh.scene.traverse((o) => {
    if (!o.isSkinnedMesh && !o.isMesh) return;
    const isSleeve = /sleeve/i.test(o.material && o.material.name || '');
    // IT-16: reference palette — white mannequin arms (frame_0002/0045)
    collectTrianglesOn(o, isSleeve ? [0.93, 0.93, 0.95] : [0.95, 0.95, 0.97], armTris);
  });
  console.log('myhands: vast_hands.glb collected');
}
if (arg('myhands') !== '1') arms.group.traverse((o) => {
  if (o.isSkinnedMesh) {
    // --nosleeves 1: hide the forearm tubes (user decision: sleeves are not
    // visible from first person anyway, and the raw tube cut reads as "broken")
    // --nohands 1: hide the freefps hands too (user: show the AUTHOR yellow
    // model as the ideal; animations come later)
    const nv = o.geometry.attributes.position.count;
    const isSleeves = nv === 1514;
    const isHands = nv === 6598;
    if (arg('texhands') === '1') o.userData.texId = isSleeves ? 100 : 103; // freefps: Arm mesh=1514, Hand mesh=6598
    if ((!MESH || MESH === String(mi2)) && !(arg('nosleeves') && isSleeves) && !(arg('nohands') && isHands)) collectTrianglesOn(o, PALETTE[`arms_mesh${mi2}`], armTris);
    mi2++;
  }
});
{
  const bbm = { min: [1e9,1e9,1e9], max: [-1e9,-1e9,-1e9] };
  for (const t of armTris) for (const P of t.P) for (let a = 0; a < 3; a++) {
    if (!Number.isFinite(P.getComponent(a))) { console.log('NON-FINITE TRIANGLE VERTEX!'); break; }
    bbm.min[a] = Math.min(bbm.min[a], P.getComponent(a));
    bbm.max[a] = Math.max(bbm.max[a], P.getComponent(a));
  }
  console.log('armTris WORLD bbox:', JSON.stringify(bbm));
}
console.log(`triangles: ak=${akTris.length} arms=${armTris.length}`);
{
  const m0 = [];
  arms.group.traverse((o) => { if (o.isSkinnedMesh) m0.push(o); });
  const m = m0[0];
  m.skeleton.update();
  const bone0 = m.skeleton.bones[0];
  const p = arms.bones.R.wrist; const pidx = m.skeleton.bones.indexOf(p);
  const f = (a) => Array.from(a).slice(0, 12).map((v) => +v.toFixed(3));
  console.log('DUMP meshWorld=' + JSON.stringify(f(m.matrixWorld.elements)));
  console.log('DUMP bindMatrix=' + JSON.stringify(f(m.bindMatrix.elements)));
  console.log('DUMP bindMatrixInverse=' + JSON.stringify(f(m.bindMatrixInverse.elements)));
  console.log('DUMP bone0World=' + JSON.stringify(f(bone0.matrixWorld.elements)));
  console.log('DUMP bone0Inverse=' + JSON.stringify(f(m.skeleton.boneInverses[0].elements)));
  console.log('DUMP bone0Matrix=' + JSON.stringify(f(m.skeleton.boneMatrices.slice(0, 12))));
  console.log('DUMP palmWorld=' + JSON.stringify(f(p.matrixWorld.elements)));
  console.log('DUMP palmInverse=' + JSON.stringify(f(m.skeleton.boneInverses[pidx].elements)));
  console.log('DUMP palmMatrix=' + JSON.stringify(f(m.skeleton.boneMatrices.slice(pidx*16, pidx*16+12))));
}
// IK targets + wrist positions readback (targets exist only when IK is active; rest pose has none)
for (const side of (arg('myhands') === '1' ? [] : ['L', 'R'])) {
  const hasTarget = !!(side === 'R' ? arms.targetR : arms.targetL);
  const t = hasTarget ? (side === 'R' ? arms.targetR.pos : arms.targetL.pos) : null;
  const w = arms.bones[side].wrist;
  const wp = new THREE.Vector3().setFromMatrixPosition(w.matrixWorld);
  const S = arms.bones[side].shoulder;
  S.updateWorldMatrix(true, false);
  const sp = new THREE.Vector3().setFromMatrixPosition(S.matrixWorld);
  const { l1, l2 } = arms.lengths[side];
  console.log(`  [${side}] shoulder=${[sp.x,sp.y,sp.z].map(v=>+v.toFixed(3)).join(',')} l1=${l1.toFixed(3)} l2=${l2.toFixed(3)} SW=${sp.distanceTo(wp).toFixed(3)} (reach ${(l1+l2).toFixed(3)})`);
  if (!hasTarget) {
    console.log(`  [${side}] rest pose: no IK target; wrist=${[wp.x,wp.y,wp.z].map(v=>+v.toFixed(3)).join(',')}`);
    continue;
  }
  console.log(`  [${side}] target=${[t.x,t.y,t.z].map(v=>+v.toFixed(3)).join(',')} wrist=${[wp.x,wp.y,wp.z].map(v=>+v.toFixed(3)).join(',')} dist=${+wp.distanceTo(t).toFixed(4)}`);
  // marker cube at the target
  const mg = new THREE.BoxGeometry(0.03, 0.03, 0.03);
  const mm = new THREE.Mesh(mg);
  mm.position.copy(t);
  vmScene.add(mm);
  vmScene.updateMatrixWorld(true);
  collectTriangles(mm, side === 'R' ? [1, 1, 0] : [0, 1, 0], armTris);
  vmScene.remove(mm);
}
{
  const bb = new THREE.Box3();
  akRoot.traverse((o) => {
    if (o.isMesh) { o.geometry.computeBoundingBox(); const b = o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld); bb.union(b); }
  });
  const size = bb.getSize(new THREE.Vector3());
  console.log(`AK world bbox: min=${bb.min.toArray().map(x=>+x.toFixed(2)).join(',')} max=${bb.max.toArray().map(x=>+x.toFixed(2)).join(',')} size=${size.toArray().map(x=>+x.toFixed(2)).join(',')}`);
}
if (arg('markers') === '1') {
  // decisive probes: yellow = FITTED R wrist (0.2575,-0.2821,-0.2641),
  // magenta = IT-19c wrist (0.292,-0.315,-0.010), cyan = fitted knuckle row,
  // green = fitted finger mid, white = fitted thumb start
  const pts = [
    [[0.2575, -0.2821, -0.2641], [1, 1, 0], 'fitted wrist'],
    [[0.292, -0.315, -0.010], [1, 0, 1], 'it19c wrist'],
    [[0.191, -0.290, -0.366], [0, 1, 1], 'fitted kn idx'],
    [[0.183, -0.306, -0.384], [0, 1, 1], 'fitted kn mid'],
    [[0.150, -0.310, -0.420], [0, 1, 0], 'fitted fingers mid'],
    [[0.2517, -0.3076, -0.2972], [1, 1, 1], 'fitted thumb start'],
  ];
  for (const [q, col] of pts) {
    const mg = new THREE.BoxGeometry(0.024, 0.024, 0.024);
    const mm = new THREE.Mesh(mg);
    mm.position.set(q[0], q[1], q[2]);
    vmScene.add(mm); vmScene.updateMatrixWorld(true);
    collectTriangles(mm, col, armTris);
    vmScene.remove(mm);
  }
  console.log('markers: Y=fitted wrist, M=it19c wrist, C=fitted knuckles, G=fitted fingers mid, W=fitted thumb');
}
if (arg('markers') === '1') {
  // debug grid v2: two x-layers (green x=0.19, blue x=0.27), z encodes shade
  const zs = [-0.30, -0.20, -0.10, 0.00, 0.08];
  const ys = [-0.36, -0.42];
  for (const x of [0.19, 0.27]) for (const z of zs) for (const y of ys) {
    const mg = new THREE.BoxGeometry(0.020, 0.020, 0.020);
    const mm = new THREE.Mesh(mg);
    mm.position.set(x, y, z);
    vmScene.add(mm); vmScene.updateMatrixWorld(true);
    const t = (z + 0.30) / 0.38;
    collectTriangles(mm, x < 0.23 ? [0.2, 1 - t * 0.5, 0.2] : [0.25, 0.3, 1 - t * 0.6], armTris);
    vmScene.remove(mm);
  }
  console.log('markers v2: GREEN=x0.19, BLUE=x0.27; z -0.30(bright)->0.08(dark); y -0.36/-0.42');
}
if (arg('meas') === '1') {
  // slice-wise surface probe in world space (handguard region + grip region)
  const verts = [];
  akRoot.traverse((o) => {
    if (!o.isMesh) return;
    const p = o.geometry.attributes.position;
    for (let i = 0; i < p.count; i++) verts.push(new THREE.Vector3().fromBufferAttribute(p, i).applyMatrix4(o.matrixWorld));
  });
  console.log('MEAS verts', verts.length);
  for (let z = -0.55; z >= -0.82; z -= 0.03) {
    const sl = verts.filter((v) => Math.abs(v.z - z) < 0.015 && v.x > -0.05 && v.x < 0.20 && v.y > -0.30 && v.y < 0.05);
    if (sl.length < 5) { console.log(`z=${z.toFixed(2)} n=${sl.length}`); continue; }
    const ys = sl.map((v) => v.y).sort((a, b) => a - b);
    const xs = sl.map((v) => v.x).sort((a, b) => a - b);
    const med = (a) => a[Math.floor(a.length / 2)];
    console.log(`z=${z.toFixed(2)} n=${sl.length} x[med ${med(xs).toFixed(3)}] y[min ${ys[0].toFixed(3)} med ${med(ys).toFixed(3)} max ${ys[ys.length-1].toFixed(3)}]`);
  }
  const gP0 = new THREE.Vector3(0.1771, -0.2136, -0.3236);
  const gAxis = new THREE.Vector3(0.173, 0.566, 0.806).normalize();
  const gE1 = new THREE.Vector3(1, 0, 0).addScaledVector(gAxis, -gAxis.dot(new THREE.Vector3(1, 0, 0))).normalize();
  const gE2 = new THREE.Vector3().crossVectors(gAxis, gE1).normalize();
  for (let t = -0.18; t <= 0.02; t += 0.03) {
    const c = gP0.clone().addScaledVector(gAxis, t);
    const sl = verts.filter((v) => v.distanceTo(c) < 0.05);
    if (sl.length < 5) { console.log(`gt=${t.toFixed(2)} n=${sl.length}`); continue; }
    // actual section center = mean of near-surface verts (d in 0.025..0.055)
    const near = sl.filter((v) => { const d = v.distanceTo(c); return d > 0.02 && d < 0.055; });
    let cc = new THREE.Vector3();
    near.forEach((v) => cc.add(v)); cc.multiplyScalar(1 / Math.max(1, near.length));
    // recenter once (avoid outer-shell bias)
    let cc2 = new THREE.Vector3();
    const near2 = near.filter((v) => v.distanceTo(cc) < 0.045);
    near2.forEach((v) => cc2.add(v)); cc2.multiplyScalar(1 / Math.max(1, near2.length));
    const ds = near2.map((v) => v.distanceTo(cc2)).sort((a, b) => a - b);
    const c1 = cc2.clone().sub(c).dot(gE1), c2 = cc2.clone().sub(c).dot(gE2);
    console.log(`gt=${t.toFixed(2)} n=${sl.length} center(gE1,gE2)=(${c1.toFixed(3)},${c2.toFixed(3)}) surfaceR p50=${ds[Math.floor(ds.length/2)].toFixed(3)} p90=${ds[Math.floor(ds.length*0.9)].toFixed(3)}`);
  }
  // GRIP occupancy map: coarse 3D grid of the grip region
  {
    const gv = verts.filter((v) => v.x > 0.10 && v.x < 0.36 && v.y < -0.16 && v.y > -0.50 && v.z > -0.22 && v.z < 0.02);
    console.log('GRIP box verts', gv.length);
    // occupancy: y-bucket (0.04) x z-bucket (0.05) -> x-range
    const cells = {};
    for (const v of gv) {
      const ky = Math.floor(v.y / 0.04) * 0.04, kz = Math.floor(v.z / 0.05) * 0.05;
      const k = `${ky.toFixed(2)}|${kz.toFixed(2)}`;
      (cells[k] = cells[k] || []).push(v.x);
    }
    const keys = Object.keys(cells).sort();
    for (const k of keys) {
      const xs = cells[k].sort((a, b) => a - b);
      const [ky, kz] = k.split('|');
      if (xs.length >= 6) console.log(`y=${ky} z=${kz} n=${xs.length} x[${xs[0].toFixed(3)}..${xs[xs.length-1].toFixed(3)}] med=${xs[Math.floor(xs.length/2)].toFixed(3)}`);
      else if (xs.length >= 2) console.log(`~y=${ky} z=${kz} n=${xs.length} x[${xs[0].toFixed(3)}..${xs[xs.length-1].toFixed(3)}]`);
    }
  }
}
{
  const bb = new THREE.Box3();
  let mi = 0;
  arms.group.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    const mats = o.skeleton.bones.map((b, i) => new THREE.Matrix4().copy(b.matrixWorld).multiply(o.skeleton.boneInverses[i]));
    const pos = o.geometry.getAttribute('position');
    const si = o.geometry.getAttribute('skinIndex');
    const sw = o.geometry.getAttribute('skinWeight');
    bb.makeEmpty();
    const v = new THREE.Vector3(), acc = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.bindMatrix);
      acc.set(0, 0, 0); let wsum = 0;
      for (let k = 0; k < 4; k++) {
        const w = sw.getComponent(i, k);
        if (w < 1e-4) continue;
        const m = mats[si.getComponent(i, k)];
        acc.add(v.clone().applyMatrix4(m).multiplyScalar(w)); wsum += w;
      }
      if (wsum > 0) acc.multiplyScalar(1 / wsum);
      acc.applyMatrix4(o.bindMatrixInverse).applyMatrix4(o.matrixWorld);
      bb.expandByPoint(acc);
    }
    const size = bb.getSize(new THREE.Vector3());
    console.log(`  skinned[${mi++}] ${o.name}: diag=${size.length().toFixed(3)} min=${bb.min.toArray().map(x=>+x.toFixed(2)).join(',')} max=${bb.max.toArray().map(x=>+x.toFixed(2)).join(',')}`);
  });
}
if (ONLY !== 'arms') tris.push(...akTris);
if (ONLY !== 'ak') tris.push(...armTris);

// ---------- IK verification (--ikdump 1): prove the solver, not the markers ----------
// ---------- bone overlay (--skeleton 1): draw bones/targets/elbows on top ----------
if (arg('ikdump') === '1' || arg('skeleton') === '1') {
  vmScene.updateMatrixWorld(true);
  const boneByName = (n) => {
    const t = n.replace(/[.\s]/g, '').toLowerCase();
    let o = null;
    arms.group.traverse((x) => { if (x.isBone && (x.name || '').replace(/[.\s]/g, '').toLowerCase() === t) o = x; });
    return o;
  };
  const worldOf = (b) => new THREE.Vector3().setFromMatrixPosition(b.matrixWorld);
  const rotOf = (b) => { const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(); b.matrixWorld.decompose(p, q, s); return q; };
  // overlay primitives (world space)
  const boneBox = (a, b, r, col) => {
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    if (len < 1e-5) return;
    dir.normalize();
    const up = Math.abs(dir.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const x = new THREE.Vector3().crossVectors(dir, up).normalize();
    const y = new THREE.Vector3().crossVectors(x, dir).normalize();
    const pt = (t, u, w) => a.clone().addScaledVector(dir, t).addScaledVector(x, r * u).addScaledVector(y, r * w);
    const quad = (P0, P1, P2, P3) => tris.push({ P: [P0, P1, P2], color: col }, { P: [P0, P2, P3], color: col });
    quad(pt(0, -1, -1), pt(len, -1, -1), pt(len, 1, -1), pt(0, 1, -1));
    quad(pt(0, 1, 1), pt(len, 1, 1), pt(len, -1, 1), pt(0, -1, 1));
    quad(pt(0, -1, 1), pt(len, -1, 1), pt(len, -1, -1), pt(0, -1, -1));
    quad(pt(0, 1, -1), pt(len, 1, -1), pt(len, 1, 1), pt(0, 1, 1));
  };
  const plus = (p, r, col) => {
    boneBox(p.clone().add(new THREE.Vector3(-r, 0, 0)), p.clone().add(new THREE.Vector3(r, 0, 0)), r * 0.25, col);
    boneBox(p.clone().add(new THREE.Vector3(0, -r, 0)), p.clone().add(new THREE.Vector3(0, r, 0)), r * 0.25, col);
    boneBox(p.clone().add(new THREE.Vector3(0, 0, -r)), p.clone().add(new THREE.Vector3(0, 0, r)), r * 0.25, col);
  };
  // weapon verts for fingertip contact tests
  const wverts = [];
  akRoot.traverse((o) => {
    if (o.isMesh && !o.isSkinnedMesh) {
      const pos = o.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) wverts.push(new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld));
    }
  });
  const nearestW = (p) => {
    let best = 1e9, bp = null;
    for (const v of wverts) { const d = v.distanceToSquared(p); if (d < best) { best = d; bp = v; } }
    return { d: Math.sqrt(best), p: bp };
  };
  const wq = akRoot.getWorldQuaternion(new THREE.Quaternion());
  const SIDE_COL = { L: [0.35, 0.85, 1], R: [1, 0.55, 0.15] };
  for (const side of ['R', 'L']) {
    const S = arms.bones[side].shoulder, E = arms.bones[side].elbow, W = arms.bones[side].wrist;
    const sp = worldOf(S), ep = worldOf(E), wp = worldOf(W);
    const target = side === 'R' ? arms.targetR : arms.targetL;
    const { l1, l2 } = arms.lengths[side];
    const flexRad = new THREE.Vector3().subVectors(sp, ep).angleTo(new THREE.Vector3().subVectors(wp, ep));
    const qHand = rotOf(W);
    const axes = { X: new THREE.Vector3(1, 0, 0).applyQuaternion(qHand), Y: new THREE.Vector3(0, 1, 0).applyQuaternion(qHand), Z: new THREE.Vector3(0, 0, 1).applyQuaternion(qHand) };
    const wb = arms.grip.wristBasis?.[side === 'R' ? 'right' : 'left'];
    let expF = null, expN = null, aF = null, aN = null;
    if (wb) {
      expF = new THREE.Vector3().fromArray(wb.fingers).normalize().applyQuaternion(wq);
      expN = new THREE.Vector3().fromArray(wb.normal).normalize().applyQuaternion(wq);
      aF = THREE.MathUtils.radToDeg(axes.Y.angleTo(expF));
      aN = THREE.MathUtils.radToDeg(axes.Z.angleTo(expN));
    }
    console.log(`  [IK ${side}] target=${target.pos.toArray().map(v=>+v.toFixed(3)).join(',')} wrist=${[wp.x,wp.y,wp.z].map(v=>+v.toFixed(3)).join(',')} miss=${(wp.distanceTo(target.pos)*1000).toFixed(1)}mm`);
    console.log(`  [IK ${side}] shoulder=${[sp.x,sp.y,sp.z].map(v=>+v.toFixed(3)).join(',')} elbow=${[ep.x,ep.y,ep.z].map(v=>+v.toFixed(3)).join(',')} SW=${sp.distanceTo(wp).toFixed(3)} reach=${(l1+l2).toFixed(3)} flex=${THREE.MathUtils.radToDeg(flexRad).toFixed(0)}°`);
    console.log(`  [IK ${side}] wristQuat=${[+qHand.x.toFixed(3),+qHand.y.toFixed(3),+qHand.z.toFixed(3),+qHand.w.toFixed(3)].join(',')} axes X=${axes.X.toArray().map(v=>+v.toFixed(2)).join(',')} Y(fingers)=${axes.Y.toArray().map(v=>+v.toFixed(2)).join(',')} Z(palm)=${axes.Z.toArray().map(v=>+v.toFixed(2)).join(',')}`);
    if (wb) console.log(`  [IK ${side}] palm/fingers vs wristBasis: fingers Δ${aF.toFixed(1)}° (exp ${expF.toArray().map(v=>+v.toFixed(2)).join(',')}), palm Δ${aN.toFixed(1)}° (exp ${expN.toArray().map(v=>+v.toFixed(2)).join(',')})`);
    // thumb + fingertip contact (chains straight from ArmsController CHAINS)
    for (const [label, chain] of Object.entries(arms.bones[side].fingers)) {
      const b1 = chain[0], b3 = chain[chain.length - 1];
      if (!b1 || !b3) { console.log(`  [IK ${side}] ${label}: bones missing`); continue; }
      const tip = worldOf(b3);
      const nw = wverts.length ? nearestW(tip) : null;
      console.log(`  [IK ${side}] ${label}: tip=${[tip.x,tip.y,tip.z].map(v=>+v.toFixed(3)).join(',')} distWeapon=${nw ? nw.d.toFixed(3) : '-'}${nw ? ` at ${[nw.p.x,nw.p.y,nw.p.z].map(v=>+v.toFixed(3)).join(',')}` : ''}`);
      if (arg('skeleton') === '1') {
        boneBox(worldOf(b1), worldOf(b3), 0.006, SIDE_COL[side]);
      }
    }
    if (arg('skeleton') === '1') {
      const col = SIDE_COL[side];
      boneBox(sp, ep, 0.011, col); boneBox(ep, wp, 0.009, col);
      const pi = boneByName(`palm_index.${side}`);
      if (pi) boneBox(wp, worldOf(pi), 0.008, col);
      plus(sp, 0.02, col); plus(ep, 0.02, col); plus(wp, 0.02, col);
      // pole target hint (weapon-frame) as a small cross
      const pole = new THREE.Vector3().fromArray(side === 'R' ? arms.grip.poleRight : arms.grip.poleLeft).applyQuaternion(wq);
      if (arg('poles') === '1') plus(new THREE.Vector3().copy(ep).addScaledVector(pole, 0.06), 0.008, [1, 1, 1]);
    }
  }
  if (arg('skeleton') === '1') {
    // IK target markers, big enough to see (green=L/SupportGrip, yellow=R/MainGrip)
    plus(arms.targetL.pos, 0.03, [0.1, 1, 0.2]);
    plus(arms.targetR.pos, 0.03, [1, 0.95, 0.1]);
  }
}

// ---------- orientation-audit helpers: world views + axis triads ----------
const VIEW = arg('view', 'none'); // front|back|top|left|right: rotate the WORLD so the camera (origin, looking -Z) sees that side
const showAxes = arg('axes') === '1';
const VIEW_ROT = (() => {
  if (VIEW === 'none') return null;   // no --view: leave the game composition untouched
  const R = new THREE.Matrix4();
  if (VIEW === 'front') R.makeRotationY(Math.PI);          // camera at -Z looking +Z
  else if (VIEW === 'left') R.makeRotationY(-Math.PI / 2);  // camera at -X looking +X
  else if (VIEW === 'right') R.makeRotationY(Math.PI / 2);  // camera at +X looking -X
  else if (VIEW === 'top') R.makeRotationX(-Math.PI / 2);   // camera above looking down
  else if (VIEW === 'bottom') R.makeRotationX(Math.PI / 2);
  return R;
})();
if (showAxes) {
  // triad: X=magenta, Y=yellow, Z=cyan; thin boxes along each axis
  const triad = (p, len = 0.09) => {
    const axes = [
      [new THREE.Vector3(1, 0, 0), [0.95, 0.1, 0.9]],   // X magenta
      [new THREE.Vector3(0, 1, 0), [0.95, 0.9, 0.1]],   // Y yellow
      [new THREE.Vector3(0, 0, 1), [0.1, 0.9, 0.95]],   // Z cyan
    ];
    for (const [dir, col] of axes) {
      const h = 0.005, L = len;
      const up = Math.abs(dir.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
      const x = new THREE.Vector3().crossVectors(dir, up).normalize();
      const y = new THREE.Vector3().crossVectors(x, dir).normalize();
      const quad = (t0, s0, t1, s1) => {
        const P0 = p.clone().addScaledVector(dir, t0).addScaledVector(x, h * s0).addScaledVector(y, h * s0);
        const P1 = p.clone().addScaledVector(dir, t1).addScaledVector(x, h * s0).addScaledVector(y, h * s0);
        const P2 = p.clone().addScaledVector(dir, t1).addScaledVector(x, h * s1).addScaledVector(y, h * s1);
        const P3 = p.clone().addScaledVector(dir, t0).addScaledVector(x, h * s1).addScaledVector(y, h * s1);
        tris.push({ P: [P0, P1, P2], color: col }, { P: [P0, P2, P3], color: col });
      };
      quad(0, -1, L, -1); quad(0, 1, L, 1); quad(0, -1, L, 1); quad(0, 1, L, -1); // 4 sides
    }
  };
  triad(new THREE.Vector3(0, 0, 0), 0.16); // scene origin (arms frame)
  for (const side of ['L', 'R']) {
    const w = arms.bones[side].wrist;
    triad(new THREE.Vector3().setFromMatrixPosition(w.matrixWorld), 0.05);
  }
  // weapon: muzzle & stock ends computed from the ACTUAL assembled transform
  if (typeof akRoot !== 'undefined' && akRoot) {
    akRoot.updateMatrixWorld(true);
    const wb = new THREE.Box3();
    akRoot.traverse((o) => {
      if (o.isMesh && !o.isSkinnedMesh) { o.geometry.computeBoundingBox(); wb.union(o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld)); }
    });
    const ws = wb.getSize(new THREE.Vector3());
    const muzzleP = new THREE.Vector3((wb.min.x + wb.max.x) / 2, wb.min.y + ws.y * 0.85, wb.min.z); // farthest = muzzle (points -Z)
    const stockP = new THREE.Vector3((wb.min.x + wb.max.x) / 2, wb.min.y + ws.y * 0.45, wb.max.z);
    console.log(`  [axes] muzzle-end=${muzzleP.toArray().map(v=>+v.toFixed(3)).join(',')} stock-end=${stockP.toArray().map(v=>+v.toFixed(3)).join(',')}`);
    triad(muzzleP, 0.05);
    triad(stockP, 0.05);
  }
}

const FRAME_PRE = VIEW_ROT !== null || ONLY !== 'all' || arg('frame') === '1';
if (FRAME_PRE) {
  // diagnostic framing (--view rotates the world; --only subsets auto-frame).
  // NEVER applies to the full game composition (view=none + only=all).
  if (VIEW_ROT !== null) {
    const rot = new THREE.Quaternion().setFromRotationMatrix(VIEW_ROT);
    for (const t of tris) for (const v of t.P) v.applyQuaternion(rot);
  }
  // pre-apply the raster yaw/pitch here so the auto-frame accounts for them
  const preY = new THREE.Matrix4().makeRotationY(YAW), preX = new THREE.Matrix4().makeRotationX(PITCH);
  for (const t of tris) for (const v of t.P) v.applyMatrix4(preY).applyMatrix4(preX);
  const bb = new THREE.Box3();
  for (const t of tris) for (const v of t.P) bb.expandByPoint(v);
  const c = bb.getCenter(new THREE.Vector3());
  // --focus x,y,z: frame around a world point (closeups of a hand/grip);
  // the focus point gets the same view transforms as the geometry
  if (arg('focus')) {
    const fp = arg('focus').split(',').map(Number);
    const fc = new THREE.Vector3(fp[0], fp[1], fp[2]);
    if (VIEW_ROT !== null) fc.applyQuaternion(new THREE.Quaternion().setFromRotationMatrix(VIEW_ROT));
    fc.applyMatrix4(preY).applyMatrix4(preX);
    c.copy(fc);
  }
  const sz = bb.getSize(new THREE.Vector3()).length();
  const dist = arg('dist') ? Number(arg('dist')) : Math.max(0.5, sz * 1.1);
  const d = new THREE.Vector3(-c.x, -c.y, -dist - c.z);
  for (const t of tris) for (const v of t.P) v.add(d);
  if (process.env.VIEW_DEBUG) console.log(`  [frame ${VIEW}/${ONLY}] center=${c.toArray().map(x=>+x.toFixed(2))} dist=${dist.toFixed(2)} tris=${tris.length}`);
}
// [axes triads moved before the view rotation]

// ---------- camera: viewmodel camera at origin looking -Z ----------
// Horizontal-FOV-locked projection, mirroring Viewmodel._updateProjection():
// focal is derived from WIDTH so the weapon occupies the same fraction of the
// screen width on every window shape (vertical view varies with aspect).
const FOV = parseFloat(arg('fov', '55') || '55'); // 55 = game viewmodel FOV; pass 60 to match the GLB reference camera
const W = Number(arg('width') ?? 1280);
const H = Number(arg('height') ?? 720);
const REF_ASPECT = 16 / 9;
const tanH = Math.tan((FOV * Math.PI / 180) / 2) * REF_ASPECT;
const focal = (W / 2) / tanH;

const buf = new Float32Array(W * H * 3);
const zbuf = new Float32Array(W * H).fill(Infinity);
const LIGHT = new THREE.Vector3(-0.4, 0.8, 0.5).normalize();
// Elbow open-end visibility check: the tube cut faces along wrist→elbow;
// if that points at the camera (z>0) and the elbow is inside the frustum,
// the open end renders as a "cone".
for (const side of ['L', 'R']) {
  const e = arms.bones[side].elbow, w = arms.bones[side].wrist;
  const ep = new THREE.Vector3().setFromMatrixPosition(e.matrixWorld);
  const wp = new THREE.Vector3().setFromMatrixPosition(w.matrixWorld);
  const openDir = ep.clone().sub(wp).normalize();
  const sx = (ep.x * focal) / -ep.z + W / 2, sy = (-ep.y * focal) / -ep.z + H / 2;
  const inFrame = sx > -50 && sx < W + 50 && sy > -50 && sy < H + 50 && -ep.z > 0.02;
  console.log(`  [${side}] elbow=${[ep.x,ep.y,ep.z].map(v=>+v.toFixed(3)).join(',')} openDirZ=${openDir.z.toFixed(2)} inFrame=${inFrame} screen=(${sx.toFixed(0)},${sy.toFixed(0)})`);
}


const NEAR = 0.02;
function clipNear(P) {
  // Sutherland–Hodgman against the near plane (keep -z > NEAR)
  const d = (v) => -v.z - NEAR;
  const out = [];
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length];
    const da = d(a), db = d(b);
    if (da >= 0) out.push(a);
    if ((da >= 0) !== (db >= 0)) {
      const t = da / (da - db);
      out.push(new THREE.Vector3().lerpVectors(a, b, t));
    }
  }
  return out;
}
const rotY = new THREE.Matrix4().makeRotationY(FRAME_PRE ? 0 : YAW);
const rotX = new THREE.Matrix4().makeRotationX(FRAME_PRE ? 0 : PITCH);
for (const { P, color, N, UV, texId } of tris) {
  const col = color || [1, 0, 1];
  const tex = texId != null ? TEX[texId] : null;
  const Pw = P.map((v) => v.clone().applyMatrix4(rotY).applyMatrix4(rotX));
  const Nw = N ? N.map((n) => n.clone().transformDirection(rotY).transformDirection(rotX)) : null;
  const Pc = clipNear(Pw);
  if (Pc.length < 3) continue;
  const p = Pc.map((v) => {
    const x = (v.x * focal) / -v.z + W / 2;
    const y = (-v.y * focal) / -v.z + H / 2;
    return { x, y, z: -v.z };
  });
  // fan triangulation after clipping
  for (let k = 1; k < p.length - 1; k++) {
  const pp = [p[0], p[k], p[k + 1]];
  // backface cull via screen winding
  const area = (pp[1].x - pp[0].x) * (pp[2].y - pp[0].y) - (pp[2].x - pp[0].x) * (pp[1].y - pp[0].y);
  if (area === 0) continue;
  const n = new THREE.Vector3().subVectors(Pw[1], Pw[0]).cross(new THREE.Vector3().subVectors(Pw[2], Pw[0])).normalize();
  const shade = 0.35 + 0.65 * Math.max(0, n.dot(LIGHT));
  // Gouraud-vertex shading + UV available only when nothing was clipped
  // (clipNear drops attribute association) — flat path stays the fallback.
  const textured = !!(tex && Nw && UV && Pc.length === 3);
  const sv = textured ? Nw.map((nn) => 0.35 + 0.65 * Math.max(0, nn.dot(LIGHT))) : null;
  const minx = Math.max(0, Math.floor(Math.min(pp[0].x, pp[1].x, pp[2].x)));
  const maxx = Math.min(W - 1, Math.ceil(Math.max(pp[0].x, pp[1].x, pp[2].x)));
  const miny = Math.max(0, Math.floor(Math.min(pp[0].y, pp[1].y, pp[2].y)));
  const maxy = Math.min(H - 1, Math.ceil(Math.max(pp[0].y, pp[1].y, pp[2].y)));
  const d = (a, b, x, y) => (b.x - a.x) * (y - a.y) - (b.y - a.y) * (x - a.x);
  const denom = d(pp[0], pp[1], pp[2].x, pp[2].y);
  if (Math.abs(denom) < 1e-9) continue;
  for (let y = miny; y <= maxy; y++) {
    for (let x = minx; x <= maxx; x++) {
      const w0 = d(pp[1], pp[2], x + 0.5, y + 0.5) / denom;
      const w1 = d(pp[2], pp[0], x + 0.5, y + 0.5) / denom;
      const w2 = 1 - w0 - w1;
      if (w0 < 0 || w1 < 0 || w2 < 0) continue;
      const z = w0 * pp[0].z + w1 * pp[1].z + w2 * pp[2].z;
      const bi = y * W + x;
      if (z < zbuf[bi]) {
        zbuf[bi] = z;
        if (textured) {
          const sh = w0 * sv[0] + w1 * sv[1] + w2 * sv[2];
          const tu = w0 * UV[0][0] + w1 * UV[1][0] + w2 * UV[2][0];
          const tv = w0 * UV[0][1] + w1 * UV[1][1] + w2 * UV[2][1];
          const rgb = sampleTex(tex, tu, tv);
          buf[bi * 3] = rgb[0] * sh / 255; buf[bi * 3 + 1] = rgb[1] * sh / 255; buf[bi * 3 + 2] = rgb[2] * sh / 255;
        } else {
          buf[bi * 3] = col[0] * shade; buf[bi * 3 + 1] = col[1] * shade; buf[bi * 3 + 2] = col[2] * shade;
        }
      }
    }
  }
  }
}

// ---------- PNG encode ----------
function crc32(bufv) {
  let c, table = crc32.table;
  if (!table) {
    table = crc32.table = new Int32Array(256);
    for (let n = 0; n < 256; n++) { c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; table[n] = c; }
  }
  c = -1;
  for (let i = 0; i < bufv.length; i++) c = table[(c ^ bufv[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
const raw = Buffer.alloc(H * (1 + W * 3));
for (let y = 0; y < H; y++) {
  raw[y * (1 + W * 3)] = 0;
  for (let x = 0; x < W; x++) {
    for (let c = 0; c < 3; c++) {
      raw[y * (1 + W * 3) + 1 + x * 3 + c] = Math.max(0, Math.min(255, Math.round(buf[(y * W + x) * 3 + c] * 255)));
    }
  }
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8; ihdr[9] = 2; // 8-bit RGB
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw, { level: 6 })),
  chunk('IEND', Buffer.alloc(0)),
]);
fs.writeFileSync(OUT, png);
console.log(`written ${OUT} (${(png.length / 1024).toFixed(0)} KB, pose=${POSE})`);

// weapon cross-section probe: verts in a z-band, print bbox (surface to place hands on)
{
  const z0 = Number(arg('bandZ0') ?? -0.36), z1 = Number(arg('bandZ1') ?? -0.31);
  const y0 = arg('bandY0') !== undefined ? Number(arg('bandY0')) : -Infinity;
  const y1 = arg('bandY1') !== undefined ? Number(arg('bandY1')) : Infinity;
  let n = 0; const bb = { x: [1e9, -1e9], y: [1e9, -1e9] };
  for (const t of akTris) for (const v of t.P) {
    if (v.z < z0 || v.z > z1 || v.y < y0 || v.y > y1) continue;
    n++;
    bb.x[0] = Math.min(bb.x[0], v.x); bb.x[1] = Math.max(bb.x[1], v.x);
    bb.y[0] = Math.min(bb.y[0], v.y); bb.y[1] = Math.max(bb.y[1], v.y);
  }
  console.log(`  [probe] ak verts z∈[${z0},${z1}] y∈[${y0 === -Infinity ? '-∞' : y0},${y1 === Infinity ? '∞' : y1}]: n=${n} x∈[${bb.x[0].toFixed(3)},${bb.x[1].toFixed(3)}] y∈[${bb.y[0].toFixed(3)},${bb.y[1].toFixed(3)}]`);
}

// fingertip contact probe: world positions of L finger tips + distance to
// the handguard surface band (verts z∈[-0.36,-0.30], y>-0.10)
{
  const hg = [];
  for (const t of akTris) for (const v of t.P) {
    if (v.z > -0.60 && v.z < -0.45 && v.y > -0.09 && v.y < 0.04) hg.push(v);
  }
  console.log('  [tips] handguard band verts:', hg.length);
  for (const [fn, chain] of Object.entries(arms.bones.L.fingers)) {
    const b = chain[chain.length - 1];
    const tn = fn;
    b.updateWorldMatrix(true, false);
    const p = new THREE.Vector3().setFromMatrixPosition(b.matrixWorld);
    let dmin = 1e9, near = null;
    for (const v of hg) { const d = p.distanceTo(v); if (d < dmin) { dmin = d; near = v; } }
    console.log(`  [tips] ${tn}: pos=${[p.x,p.y,p.z].map(v=>+v.toFixed(3)).join(',')} distToHG=${dmin.toFixed(3)} nearest=${near ? [near.x,near.y,near.z].map(v=>+v.toFixed(3)).join(',') : '-'}`);
  }
}
