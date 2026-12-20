// Offline CPU rasteriser: renders the exact posed viewmodel so the composition can
// be checked against the reference without a browser/WebGL.
import fs from 'node:fs';
import zlib from 'node:zlib';
import * as THREE from 'three';
THREE.ColorManagement.enabled = false;
import { loadArmsGLB } from './_load.mjs';
import { ArmsRig } from '../src/core/rig.js';
import { buildCorruptedAK } from '../src/core/ak.js';
import { defaultPose, Viewmodel } from '../src/core/pose.js';

const W = Number(process.argv[2] || 960);
const H = Math.round((W * 9) / 16);
const OUT = process.argv[3] || 'tools/out/render.png';

const gltf = await loadArmsGLB('public/models/fps_arms.glb');
const rig = new ArmsRig(gltf);
const gun = buildCorruptedAK({ node: true });
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(72, W / H, 0.01, 2000);
scene.add(camera);
camera.position.set(0, 1.6, 0);
camera.updateMatrixWorld(true);
const vm = new Viewmodel({ rig, gun, camera });
const pose = defaultPose();
if (process.argv[4]) Object.assign(pose, JSON.parse(process.argv[4]));
vm.apply(pose);

// camera orientation (world pitch)
camera.rotation.set((pose.camera.pitch * Math.PI) / 180, ((pose.camera.yaw || 0) * Math.PI) / 180, 0);
camera.updateMatrixWorld(true);

const color = new Uint8Array(W * H * 3);
const depth = new Float32Array(W * H).fill(Infinity);

if (process.env.VIEW) {
  scene.attach(vm.root); // detach from the camera so the viewmodel stays put
  const [vx, vy, vz, tx, ty, tz] = process.env.VIEW.split(',').map(Number);
  camera.position.set(vx, vy, vz);
  camera.up.set(0, 1, 0);
  camera.lookAt(tx, ty, tz);
  camera.fov = 45;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
}
const viewM = camera.matrixWorldInverse.clone();
const projM = camera.projectionMatrix.clone();
const vp = new THREE.Matrix4().multiplyMatrices(projM, viewM);
const camPos = camera.getWorldPosition(new THREE.Vector3());
const invProj = new THREE.Matrix4().copy(camera.projectionMatrix).invert();

// ---------------------------------------------------------------- background
const tanY = Math.tan((camera.fov * Math.PI) / 360);
const aspect = W / H;
function rayDir(px, py) {
  const ndcX = (px / W) * 2 - 1;
  const ndcY = 1 - (py / H) * 2;
  const v = new THREE.Vector3(ndcX * tanY * aspect, ndcY * tanY, -1).normalize();
  return v.applyQuaternion(camera.quaternion).normalize();
}
const skyTop = new THREE.Color('#2f7fd6');
const skyMid = new THREE.Color('#9ccbf0');
const skyLow = new THREE.Color('#dfeaf2');
const seaCol = new THREE.Color('#12456e');
const sandCol = new THREE.Color('#c9b593');
const ray = new THREE.Vector3();
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    rayDir(x, y).clone();
    const d = rayDir(x, y);
    const c = new THREE.Color();
    if (d.y < -0.0006) {
      const t = camPos.y / -d.y;
      const dist = t * Math.hypot(d.x, d.z);
      if (dist < 8) c.copy(sandCol).lerp(new THREE.Color('#a9977a'), Math.min(1, dist / 9));
      else c.copy(seaCol).lerp(new THREE.Color('#2f6f9c'), Math.min(1, (dist - 8) / 120));
    } else {
      const h = d.y;
      if (h < 0.22) c.copy(skyLow).lerp(skyMid, h / 0.22);
      else c.copy(skyMid).lerp(skyTop, Math.min(1, (h - 0.22) / 0.6));
    }
    const i = (y * W + x) * 3;
    color[i] = Math.min(255, c.r * 255 * 1.05);
    color[i + 1] = Math.min(255, c.g * 255 * 1.05);
    color[i + 2] = Math.min(255, c.b * 255 * 1.05);
  }
}

// ---------------------------------------------------------------- geometry
const lightDir = new THREE.Vector3(-0.45, 0.75, -0.5).normalize();
const SKIN = { arm: new THREE.Color('#c08f68'), hand: new THREE.Color('#cf9d76') };
const tris = [];

function pushMesh(obj, opts = {}) {
  const geo = obj.geometry;
  if (!geo?.attributes?.position) return;
  const pos = geo.attributes.position;
  const index = geo.index;
  const nTri = (index ? index.count : pos.count) / 3;
  const mat = obj.material;
  let base = new THREE.Color('#999999');
  if (mat?.color) base = mat.color.clone();
  if (opts.color) base = opts.color.clone();

  const world = obj.matrixWorld;
  const skinned = obj.isSkinnedMesh;
  if (skinned) obj.skeleton.update();

  const v = new THREE.Vector3();
  const getV = (i) => {
    v.fromBufferAttribute(pos, i);
    if (skinned) obj.applyBoneTransform(i, v);
    else v.applyMatrix4(world);
    if (skinned) v.applyMatrix4(world);
    return v.clone();
  };
  for (let t = 0; t < nTri; t++) {
    const i0 = index ? index.getX(t * 3) : t * 3;
    const i1 = index ? index.getX(t * 3 + 1) : t * 3 + 1;
    const i2 = index ? index.getX(t * 3 + 2) : t * 3 + 2;
    tris.push({ a: getV(i0), b: getV(i1), c: getV(i2), col: base, metal: mat?.metalness ?? 0.2 });
  }
}

// arms (skinned)
const armsMeshes = [];
gltf.scene.traverse((o) => { if (o.isSkinnedMesh) armsMeshes.push(o); });
const SHOW_ARMS = !process.env.NO_ARMS;
for (const m of armsMeshes) {
  if (!SHOW_ARMS) continue;
  const isHand = /hand/i.test(m.name);
  pushMesh(m, { color: isHand ? SKIN.hand : SKIN.arm });
}
// weapon
gun.traverse((o) => { if (o.isMesh) pushMesh(o); });

// ---------------------------------------------------------------- rasterise
const NEAR = 0.02;
const camInv = camera.matrixWorldInverse.clone();
const cam0 = new THREE.Vector3();

function toCam(p) { return p.clone().applyMatrix4(camInv); }
function projectCam(c) {
  const p = c.clone().applyMatrix4(projM); // camera space -> clip
  return { x: (p.x * 0.5 + 0.5) * W, y: (1 - (p.y * 0.5 + 0.5)) * H, z: p.z };
}
// clip a camera-space polygon against z <= -NEAR
function clipNear(poly) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const da = -NEAR - a.z; // >0 inside
    const db = -NEAR - b.z;
    if (da >= 0) out.push(a);
    if ((da >= 0) !== (db >= 0)) {
      const t = da / (da - db);
      out.push(a.clone().lerp(b, t));
    }
  }
  return out;
}

const e1 = new THREE.Vector3();
const e2 = new THREE.Vector3();
const nrm = new THREE.Vector3();

for (const t of tris) {
  e1.subVectors(t.b, t.a);
  e2.subVectors(t.c, t.a);
  nrm.crossVectors(e1, e2).normalize();
  const nd = Math.abs(nrm.dot(lightDir));
  const lit = 0.36 + 0.78 * nd;
  const spec = t.metal > 0.5 ? Math.pow(nd, 14) * 0.9 : 0;
  const r = Math.min(255, (t.col.r * lit + spec) * 255);
  const g = Math.min(255, (t.col.g * lit + spec) * 255);
  const b = Math.min(255, (t.col.b * lit + spec) * 255);

  const ca = toCam(t.a), cb = toCam(t.b), cc = toCam(t.c);
  if (ca.z > -NEAR && cb.z > -NEAR && cc.z > -NEAR) continue;
  let poly = [ca, cb, cc];
  if (!(ca.z <= -NEAR && cb.z <= -NEAR && cc.z <= -NEAR)) {
    poly = clipNear(poly);
    if (poly.length < 3) continue;
  }
  const scr = poly.map(projectCam);
  for (let k = 1; k < scr.length - 1; k++) {
    const A = scr[0], B = scr[k], C = scr[k + 1];
    const minX = Math.max(0, Math.floor(Math.min(A.x, B.x, C.x)));
    const maxX = Math.min(W - 1, Math.ceil(Math.max(A.x, B.x, C.x)));
    const minY = Math.max(0, Math.floor(Math.min(A.y, B.y, C.y)));
    const maxY = Math.min(H - 1, Math.ceil(Math.max(A.y, B.y, C.y)));
    if (minX > maxX || minY > maxY) continue;
    const area = (B.x - A.x) * (C.y - A.y) - (C.x - A.x) * (B.y - A.y);
    if (Math.abs(area) < 1e-9) continue;
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5, py = y + 0.5;
        const w0 = ((B.x - px) * (C.y - py) - (C.x - px) * (B.y - py)) / area;
        const w1 = ((C.x - px) * (A.y - py) - (A.x - px) * (C.y - py)) / area;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const z = w0 * A.z + w1 * B.z + w2 * C.z;
        const i = y * W + x;
        if (z >= depth[i]) continue;
        depth[i] = z;
        color[i * 3] = r;
        color[i * 3 + 1] = g;
        color[i * 3 + 2] = b;
      }
    }
  }
}

// --------------------------------------------------------------------- PNG
fs.mkdirSync(OUT.split('/').slice(0, -1).join('/') || '.', { recursive: true });
fs.writeFileSync(OUT, encodePNG(color, W, H));
console.log('wrote', OUT, W + 'x' + H, 'tris', tris.length);

function encodePNG(rgb, w, h) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    raw.set(rgb.subarray(y * w * 3, (y + 1) * w * 3), y * (w * 3 + 1) + 1);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  const chunks = [];
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const t = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])) >>> 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  chunks.push(sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(chunks);
}

var CRC_TABLE = null;
function crc32(buf) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Int32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c;
    }
  }
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
