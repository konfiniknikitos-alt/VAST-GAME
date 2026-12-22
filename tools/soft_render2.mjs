#!/usr/bin/env node
// Софт-превью НОВОЙ вьюмодели VAST_FPS_Arms_v1.glb: проигрывает анимационный
// клип (VAST_Draw / VAST_Grip) в заданный момент времени и растеризует кадр
// (CPU, без GPU). Кадры собираются в листы ffmpeg'ом отдельно.
//
// Использование:
//   node tools/soft_render2.mjs --glb VAST_FPS_Arms_v1.glb --clip VAST_Draw \
//        --t 0.5 --out /tmp/f.png [--cam node|origin|offset] [--fov 55] \
//        [--width 1280 --height 720] [--ox 0 --oy 0 --oz 0]
import fs from 'node:fs';
import zlib from 'node:zlib';

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] !== undefined && process.argv[i + 1] !== null ? process.argv[i + 1] : def;
};
const GLB = arg('glb', 'VAST_FPS_Arms_v1.glb');
const CLIP = arg('clip', 'VAST_Grip');
const T = parseFloat(arg('t', '0') || '0');
const OUT = arg('out', '/tmp/preview2.png');
const CAM = arg('cam', 'node'); // node | origin
const WROT = arg('wrot', ''); // игровые углы вьюмодели "rx,ry,rz" (градусы, XYZ)
const WPOS = arg('wpos', ''); // игровая позиция вьюмодели "x,y,z"
const VFOV = parseFloat(arg('vfov', '0') || '0'); // вертикальный FOV напрямую (0 = старый fovlock)
const OX = parseFloat(arg('ox', '0') || '0'), OY = parseFloat(arg('oy', '0') || '0'), OZ = parseFloat(arg('oz', '0') || '0');
const W = Number(arg('width', '1280'));
const H = Number(arg('height', '720'));
const FOV = parseFloat(arg('fov', '55') || '55');
const WSCALE = parseFloat(arg('wscale', '1') || '1');

// ---------- полифиллы для GLTFLoader в node ----------
globalThis.self = globalThis;
if (!globalThis.URL.createObjectURL) globalThis.URL.createObjectURL = () => 'blob:stub';
if (!globalThis.URL.revokeObjectURL) globalThis.URL.revokeObjectURL = () => {};
if (!globalThis.ProgressEvent) globalThis.ProgressEvent = class {};
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = url instanceof Request ? url.url : String(url);
  if (u.includes('.glb')) return new Response(fs.readFileSync(GLB), { headers: { 'content-type': 'model/gltf-binary' } });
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

// ---------- текстуры из GLB (все изображения, индекс = image index) ----------
let jpegLib = null, pngLib = null;
try { const m = await import('jpeg-js'); jpegLib = m.default || m; } catch {}
try { const m = await import('pngjs'); pngLib = m.PNG; } catch {}
const TEX = {};
function decodeAllTextures() {
  if (!jpegLib) { console.log('jpeg-js нет — плоские цвета'); return; }
  const b = fs.readFileSync(GLB);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const jl = dv.getUint32(12, true);
  const j = JSON.parse(new TextDecoder().decode(new Uint8Array(b.buffer, b.byteOffset + 20, jl)));
  const bo = 20 + jl + (((jl + 3) & ~3) - jl) + 8;
  (j.images || []).forEach((im, i) => {
    const bv = j.bufferViews[im.bufferView];
    const bytes = new Uint8Array(b.buffer, b.byteOffset + bo + (bv.byteOffset || 0), bv.byteLength);
    try {
      const isPng = (im.mimeType || '').includes('png') || bytes[0] === 0x89;
      if (isPng && pngLib) {
        const dec = pngLib.sync.read(Buffer.from(bytes));
        TEX[i] = { w: dec.width, h: dec.height, data: new Uint8Array(dec.data) };
      } else {
        const dec = jpegLib.decode(bytes, { useTArray: true, formatAsRGBA: true });
        TEX[i] = { w: dec.width, h: dec.height, data: dec.data };
      }
    } catch (e) { console.log(`tex[${i}] decode FAILED: ${e.message}`); }
  });
  console.log(`текстур декодировано: ${Object.keys(TEX).length}/${(j.images || []).length}`);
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

// ---------- загрузка и клип ----------
decodeAllTextures();
const gltf = await new GLTFLoader().loadAsync('file:///' + GLB);
const scene = gltf.scene;
const mixer = new THREE.AnimationMixer(scene);
let action = null;
const clip = THREE.AnimationClip.findByName(gltf.animations, CLIP) || gltf.animations[0];
if (clip) {
  action = mixer.clipAction(clip);
  action.setLoop(THREE.LoopOnce, 1);
  action.clampWhenFinished = true;
  action.play();
  mixer.setTime(T);
  // игровой трансформ вьюмодели поверх позы клипа (мир = T(wpos)⊗R(wrot)⊗T(anim)⊗R(anim))
  if (WROT || WPOS) {
    const vm = scene.getObjectByName('VAST_Viewmodel');
    if (vm) {
      const [rx, ry, rz] = WROT ? WROT.split(',').map(Number) : [0, 0, 0];
      const [px, py, pz] = WPOS ? WPOS.split(',').map(Number) : [0, 0, 0];
      const qG = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx * Math.PI / 180, ry * Math.PI / 180, rz * Math.PI / 180, 'XYZ'));
      const p = vm.position, q = vm.quaternion;
      const p2 = p.clone().applyQuaternion(qG).add(new THREE.Vector3(px, py, pz));
      const q2 = qG.clone().multiply(q);
      vm.position.copy(p2); vm.quaternion.copy(q2);
      if (WSCALE !== 1) vm.scale.multiplyScalar(WSCALE);
    }
  }
} else {
  console.log('клип не найден — bind pose');
}
scene.updateMatrixWorld(true);

// камера-фрейм
let camInv = new THREE.Matrix4(); // identity = origin
if (CAM === 'node') {
  const camNode = scene.getObjectByName('VAST_FPS_Camera');
  if (camNode) {
    camInv = camNode.matrixWorld.clone().invert();
    console.log('cam=node: worldPos=', camNode.getWorldPosition(new THREE.Vector3()).toArray().map(v => +v.toFixed(3)).join(','));
  } else console.log('камера-нода не найдена — origin');
} else if (CAM === 'offset') {
  camInv = new THREE.Matrix4().makeTranslation(OX, OY, OZ).invert();
}
// camInv сдвиг: игра подключает scene к камере с offset — эмулируем как translate мира
// (для node-режима используем полную матрицу ноды)

// ---------- материал → image index (из сырого JSON) ----------
const raw = {};
{
  const b = fs.readFileSync(GLB);
  const jl = b.readUInt32LE(12);
  Object.assign(raw, JSON.parse(b.slice(20, 20 + jl).toString('utf8')));
}
const matTex = {}; // material name -> image index (baseColor)
(raw.materials || []).forEach((m) => {
  const pbr = m.pbrMetallicRoughness || {};
  if (pbr.baseColorTexture) {
    matTex[m.name] = raw.textures[pbr.baseColorTexture.index].source;
  }
});
const primTex = []; // по мешам: имя меша -> [texId на примитив]
(raw.meshes || []).forEach((m) => {
  primTex[m.name] = m.primitives.map(p => {
    const mi = p.material;
    const mat = raw.materials[mi];
    return matTex[mat.name] ?? null;
  });
});

// ---------- сборка треугольников ----------
const tris = [];
function collectMesh(o) {
  const pos = o.geometry.getAttribute('position');
  if (!pos) return;
  const uv = o.geometry.getAttribute('uv');
  const nrm = o.geometry.getAttribute('normal');
  const idx = o.geometry.getIndex();
  let skinMats = null;
  if (o.isSkinnedMesh) {
    o.skeleton.update();
    skinMats = o.skeleton.bones.map((b, i) => new THREE.Matrix4().copy(b.matrixWorld).multiply(o.skeleton.boneInverses[i]));
  }
  const si = o.geometry.getAttribute('skinIndex');
  const sw = o.geometry.getAttribute('skinWeight');
  // имя меша из GLB (three даёт o.name = имя gltf узла; у нас узлы = VAST_Prop_Body и т.д.,
  // но mesh-имя другое: 'FPS Arms_FPS Arm_0','Object_2'... — берём по material.name если можно)
  let texIds = null;
  if (Array.isArray(o.material)) {
    texIds = o.material.map(m => matTex[m.name] ?? null);
  } else if (o.material && o.material.name) {
    texIds = [matTex[o.material.name] ?? null];
  }
  const pushTri = (a, b, c, texId) => {
    const P = [a, b, c].map((ii) => {
      const v = new THREE.Vector3().fromBufferAttribute(pos, ii);
      if (o.isSkinnedMesh) {
        const acc = new THREE.Vector3();
        let wsum = 0;
        for (let k = 0; k < 4; k++) {
          const w = sw.getComponent(ii, k);
          if (w < 1e-4) continue;
          const mi = si.getComponent(ii, k);
          acc.add(v.clone().applyMatrix4(skinMats[mi]).multiplyScalar(w));
          wsum += w;
        }
        if (wsum > 0) acc.multiplyScalar(1 / wsum);
        return acc;
      }
      return v.applyMatrix4(o.matrixWorld);
    });
    const Nv = nrm ? [a, b, c].map((ii) => {
      const n = new THREE.Vector3(nrm.getX(ii), nrm.getY(ii), nrm.getZ(ii));
      if (o.isSkinnedMesh) {
        let best = 0, bw = 0;
        for (let k = 0; k < 4; k++) { const w = sw.getComponent(ii, k); if (w > bw) { bw = w; best = si.getComponent(ii, k); } }
        n.applyMatrix3(new THREE.Matrix3().setFromMatrix4(skinMats[best]));
      } else {
        n.applyMatrix3(new THREE.Matrix3().getNormalMatrix(o.matrixWorld));
      }
      return n.normalize();
    }) : null;
    const UV = uv ? [a, b, c].map((ii) => [uv.getX(ii), uv.getY(ii)]) : null;
    tris.push({ P, N: Nv, UV, texId });
  };
  const groups = o.geometry.groups && o.geometry.groups.length && Array.isArray(o.material) ? o.geometry.groups : null;
  if (idx) {
    if (groups) {
      for (const g of groups) {
        const tid = texIds ? texIds[g.materialIndex] : null;
        for (let i = g.start; i < g.start + g.count; i += 3) pushTri(idx.getX(i), idx.getX(i + 1), idx.getX(i + 2), tid);
      }
    } else {
      const tid = texIds ? texIds[0] : null;
      for (let i = 0; i < idx.count; i += 3) pushTri(idx.getX(i), idx.getX(i + 1), idx.getX(i + 2), tid);
    }
  } else {
    const tid = texIds ? texIds[0] : null;
    for (let i = 0; i < pos.count; i += 3) pushTri(i, i + 1, i + 2, tid);
  }
}
scene.traverse((o) => { if (o.isMesh) collectMesh(o); });
console.log(`клип=${clip?.name} t=${T}s треугольников: ${tris.length}`);

// ---------- камера-фрейм применяется к вершинам ----------
{
  const onlyT = CAM === 'offset' || (CAM === 'node');
  for (const t of tris) for (const v of t.P) v.applyMatrix4(camInv);
}

// ---------- растеризация (FOV-locked, как в игре) ----------
const REF_ASPECT = 16 / 9;
const tanH = VFOV > 0 ? Math.tan((VFOV * Math.PI / 180) / 2) : Math.tan((FOV * Math.PI / 180) / 2) * REF_ASPECT;
const focal = (W / 2) / tanH;
const buf = new Float32Array(W * H * 3);
const zbuf = new Float32Array(W * H).fill(Infinity);
const LIGHT = new THREE.Vector3(-0.4, 0.8, 0.5).normalize();
const NEAR = 0.02;
function clipNear(P) {
  const d = (v) => -v.z - NEAR;
  const out = [];
  for (let i = 0; i < P.length; i++) {
    const a = P[i], b2 = P[(i + 1) % P.length];
    const da = d(a), db = d(b2);
    if (da >= 0) out.push(a);
    if ((da >= 0) !== (db >= 0)) {
      const t = da / (da - db);
      out.push(new THREE.Vector3().lerpVectors(a, b2, t));
    }
  }
  return out;
}
for (const { P, N, UV, texId } of tris) {
  const tex = texId != null ? TEX[texId] : null;
  const Pc = clipNear(P);
  if (Pc.length < 3) continue;
  const p = Pc.map((v) => ({ x: (v.x * focal) / -v.z + W / 2, y: (-v.y * focal) / -v.z + H / 2, z: -v.z }));
  for (let k = 1; k < p.length - 1; k++) {
    const pp = [p[0], p[k], p[k + 1]];
    const area = (pp[1].x - pp[0].x) * (pp[2].y - pp[0].y) - (pp[2].x - pp[0].x) * (pp[1].y - pp[0].y);
    if (area === 0) continue;
    const n = new THREE.Vector3().subVectors(P[1], P[0]).cross(new THREE.Vector3().subVectors(P[2], P[0])).normalize();
    const shade = 0.35 + 0.65 * Math.max(0, n.dot(LIGHT));
    const textured = !!(tex && N && UV && Pc.length === 3);
    const sv = textured ? N.map((nn) => 0.35 + 0.65 * Math.max(0, nn.dot(LIGHT))) : null;
    const minx = Math.max(0, Math.floor(Math.min(pp[0].x, pp[1].x, pp[2].x)));
    const maxx = Math.min(W - 1, Math.ceil(Math.max(pp[0].x, pp[1].x, pp[2].x)));
    const miny = Math.max(0, Math.floor(Math.min(pp[0].y, pp[1].y, pp[2].y)));
    const maxy = Math.min(H - 1, Math.ceil(Math.max(pp[0].y, pp[1].y, pp[2].y)));
    const d2 = (a, b2, x, y) => (b2.x - a.x) * (y - a.y) - (b2.y - a.y) * (x - a.x);
    const denom = d2(pp[0], pp[1], pp[2].x, pp[2].y);
    if (Math.abs(denom) < 1e-9) continue;
    for (let y = miny; y <= maxy; y++) {
      for (let x = minx; x <= maxx; x++) {
        const w0 = d2(pp[1], pp[2], x + 0.5, y + 0.5) / denom;
        const w1 = d2(pp[2], pp[0], x + 0.5, y + 0.5) / denom;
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
            buf[bi * 3] = 0.8 * shade; buf[bi * 3 + 1] = 0.5 * shade; buf[bi * 3 + 2] = 0.55 * shade;
          }
        }
      }
    }
  }
}

// ---------- PNG ----------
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
const rawPix = Buffer.alloc(H * (1 + W * 3));
for (let y = 0; y < H; y++) {
  rawPix[y * (1 + W * 3)] = 0;
  for (let x = 0; x < W; x++) {
    for (let c = 0; c < 3; c++) {
      rawPix[y * (1 + W * 3) + 1 + x * 3 + c] = Math.max(0, Math.min(255, Math.round(buf[(y * W + x) * 3 + c] * 255)));
    }
  }
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8; ihdr[9] = 2;
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(rawPix, { level: 6 })),
  chunk('IEND', Buffer.alloc(0)),
]);
fs.writeFileSync(OUT, png);
console.log(`written ${OUT}`);
