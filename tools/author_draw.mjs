#!/usr/bin/env node
// Авторинг анимации "VAST_Draw" (доставание оружия, 1.52с @30fps) в GLB.
// База = статичная поза VAST_Grip (уже в файле). Поверх — хореография:
//   фаза A (0..0.23с): оружие из нижне-левого положения поднимается по
//           диагонали (дуло вверх-влево ~40°), правая рука входит и сжимает хват;
//   фаза B (0.23..0.50с): удержание;
//   фаза C (0.50..0.95с): правая рука раскрывает пальцы и уходит вправо-вверх;
//   фаза D (0.95..1.40с): оружие опускается в боевое, рука возвращается на хват;
//   фаза E (1.40..1.52с): фиксация в боевой позе (=VAST_Grip, root=identity).
// Ключи сэмплятся 30Гц LINEAR (плавные кривые через smoothstep между ключами).
//
// Использование:
//   node tools/author_draw.mjs VAST_FPS_Arms_v1.glb VAST_FPS_Arms_v1.glb
import fs from 'node:fs';

const SRC = process.argv[2];
const DST = process.argv[3] || SRC;
if (!SRC) { console.error('использование: node tools/author_draw.mjs in.glb [out.glb]'); process.exit(1); }

// ---------- ПАРАМЕТРЫ ХОРЕОГРАФИИ (правка здесь при итерациях превью) ----------
const DUR = 1.52;
const FPS = 30;
// Ключи root VAST_Viewmodel: [t, x,y,z, pitchDeg,yawDeg,rollDeg] (локалы; финал = identity)
// Вращение ВОКРУГ ТОЧКИ ХВАТА (правая кисть): рука не улетает, плечи остаются
// у тела, оружие качается в кисти. T = offset + P − R·P; Q = R.
const PIVOT = [0.033, -0.224, -0.25]; // Hand_2R_024 (рукоять)
const ROOT_KEYS = [
  // [t, offX,offY,offZ, pitchDeg, yawDeg, rollDeg] — yaw<0: дуло вправо (как в видео)
  [0.00, -0.16, -0.20, -0.08,  30, 25, 0],
  [0.15, -0.11, -0.14, -0.06,  30, 25, 0],
  [0.35, -0.06, -0.08, -0.04,  30, 25, 0],
  [0.90, -0.06, -0.08, -0.04,  30, 25, 0],
  [1.05, -0.03, -0.04, -0.02,  15, 12, 0],
  [1.25, -0.01, -0.016, -0.008, 6, 5, 0],
  [1.42,  0.00,  0.00, 0.00,   0, 0, 0],
  [1.52,  0.00,  0.00, 0.00,   0, 0, 0],
];
// Огибающие правой руки: [t, value] smoothstep-интерполяция
const CURL_KEYS = [ // 0 = пальцы открыты, 1 = хват
  [0.00, 0], [0.08, 0], [0.22, 1], [0.50, 1], [0.62, 0], [1.05, 0], [1.22, 1], [1.52, 1],
];
const SWING_KEYS = [ // 0 = рука на оружии, 1 = рука отведена вправо-вверх
  // заход: в начале рука сбоку, к 0.30 ложится на хват; уход: 0.55-0.70 отходит, возврат к 1.30
  [0.00, 1], [0.30, 0], [0.55, 0], [0.70, 1], [1.30, 0], [1.52, 0],
];
// Дельта-углы (градусы, эйлеры XYZ) при swing=1 для костей правой руки
const SWING_DELTA = {
  'Arm_1R_021': [-25, 0, -40],  // плечо: отвести ВПРАВО (знак подогнан по превью)
  'Arm_2R_022': [5, 15, -20],   // локоть
  'Hand_1R_023': [15, -10, 20], // кисть: ладонь наружу вправо
  'Hand_2R_024': [0, 0, 0],
};
// Сгиб пальцев при curl=1: угол на сустав (проксим, средний, дистальный)
const CURL_DEG = { prox: 55, mid: 60, dist: 55, thumb: 30 };
const THUMB_PATTERN = /Finger_1_.*R/; // 4-костная цепочка = большой (проверяется превью)
// ---------------------------------------------------------------------------------

// ---------- матматика ----------
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function envelope(keys, t) {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 0; i < keys.length - 1; i++) {
    const [t0, v0] = keys[i], [t1, v1] = keys[i + 1];
    if (t >= t0 && t <= t1) return v0 + (v1 - v0) * smooth(t0, t1, t);
  }
  return keys[keys.length - 1][1];
}
const DEG = Math.PI / 180;
function quatFromEulerXYZ(x, y, z) { // radians
  const cx = Math.cos(x / 2), sx = Math.sin(x / 2), cy = Math.cos(y / 2), sy = Math.sin(y / 2), cz = Math.cos(z / 2), sz = Math.sin(z / 2);
  return [
    sx * cy * cz - cx * sy * sz,
    cx * sy * cz + sx * cy * sz,
    cx * cy * sz - sx * sy * cz,
    cx * cy * cz + sx * sy * sz,
  ];
}
function qmul(a, b) { // a ⊗ b (b применяется в локальном пространстве a)
  const [ax, ay, az, aw] = a, [bx, by, bz, bw] = b;
  return [
    aw * bx + ax * bw + ay * bz - az * by,
    aw * by - ax * bz + ay * bw + az * bx,
    aw * bz + ax * by - ay * bx + az * bw,
    aw * bw - ax * bx - ay * by - az * bz,
  ];
}
function rootTrack(t) {
  // интерполяция ROOT_KEYS: offset+углы smoothstep → вращение вокруг PIVOT
  let i = 0;
  while (i < ROOT_KEYS.length - 2 && t > ROOT_KEYS[i + 1][0]) i++;
  const [t0, ...a] = ROOT_KEYS[i], [t1, ...b] = ROOT_KEYS[i + 1];
  const k = smooth(t0, t1, t);
  const off = [0, 1, 2].map(c => a[c] + (b[c] - a[c]) * k);
  const eul = [3, 4, 5].map(c => (a[c] + (b[c] - a[c]) * k) * DEG);
  const Q = quatFromEulerXYZ(...eul);
  // T = off + P' − R·P', где P' = P + off (пивот едет с руками: кисть на рукояти)
  const [qx, qy, qz, qw] = Q;
  const cross = (u, v) => [u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]];
  const P2 = [PIVOT[0] + off[0], PIVOT[1] + off[1], PIVOT[2] + off[2]];
  const u = [qx, qy, qz];
  const cuv = cross(u, P2);
  const cuu = cross(u, cuv);
  const RP2 = [
    P2[0] + 2 * qw * cuv[0] + 2 * cuu[0],
    P2[1] + 2 * qw * cuv[1] + 2 * cuu[1],
    P2[2] + 2 * qw * cuv[2] + 2 * cuu[2],
  ];
  const T = [off[0] + P2[0] - RP2[0], off[1] + P2[1] - RP2[1], off[2] + P2[2] - RP2[2]];
  return { T, Q, off };
}

// ---------- чтение GLB ----------
const buf = fs.readFileSync(SRC);
const jlen = buf.readUInt32LE(12);
const gltf = JSON.parse(buf.slice(20, 20 + jlen).toString('utf8'));
const binOff = 20 + jlen + ((4 - jlen % 4) % 4);
const blen = buf.readUInt32LE(binOff);
const binChunk = buf.slice(binOff + 8, binOff + 8 + blen);

function readAccessor(ai) {
  const acc = gltf.accessors[ai];
  const bv = gltf.bufferViews[acc.bufferView];
  const off = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const nc = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[acc.type];
  const cs = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }[acc.componentType];
  const out = [];
  for (let i = 0; i < acc.count * nc; i++) out.push(acc.componentType === 5126 ? binChunk.readFloatLE(off + i * 4) : binChunk.readUInt32LE(off + i * 4));
  return out;
}

// ---------- база: статичная поза VAST_Grip ----------
const skin = gltf.skins[0];
const joints = skin.joints; // node indices, 42
const gripAnim = gltf.animations.find(a => a.name === 'VAST_Grip');
if (!gripAnim) { console.error('нет VAST_Grip в файле'); process.exit(1); }
const base = {}; // nodeIndex -> {T:[...],Q:[...],S:[...]}
for (const ch of gripAnim.channels) {
  const ni = ch.target.node;
  const out = readAccessor(gripAnim.samplers[ch.sampler].output);
  base[ni] ??= {};
  base[ni][ch.target.path] = out;
}
// узлы без каналов — из node TRS
for (const ni of joints) {
  const n = gltf.nodes[ni];
  base[ni] ??= {};
  base[ni].T ??= (n.translation ? n.translation.slice() : [0, 0, 0]);
  base[ni].Q ??= (n.rotation ? n.rotation.slice() : [0, 0, 0, 1]);
  base[ni].S ??= (n.scale ? n.scale.slice() : [1, 1, 1]);
}
// имя узла → совместимо с моими константами (санитизация как в GLTFLoader)
const sane = (s) => s.replace(/[\s.:\[\]\/]/g, '_');
const nodeName = (ni) => sane(gltf.nodes[ni].name || '');
// сопоставление: my constants use 'Arm_1R_021' etc. Raw names: 'Arm_1.R_021' → sane 'Arm_1R_021'. 'FPS Arms Root_01'→'FPS_Arms_Root_01'. ОК.

// ---------- сэмплинг ключей ----------
const N = Math.round(DUR * FPS) + 1; // 47 ключей 0..1.52
const times = new Float32Array(N);
for (let i = 0; i < N; i++) times[i] = i / FPS;

// root node index + узел рига (руки переносятся ВМЕСТЕ с оружием)
const rootNi = gltf.nodes.findIndex(n => n.name === 'VAST_Viewmodel');
if (rootNi < 0) { console.error('нет VAST_Viewmodel'); process.exit(1); }
const rigNi = gltf.nodes.findIndex(n => n.name === 'VAST_Arms_Rig');
if (rigNi < 0) { console.error('нет VAST_Arms_Rig'); process.exit(1); }

// накопление треков
const trackT = new Float32Array(N * 3);
const trackQ = new Float32Array(N * 4);
const trackS = new Float32Array(3); // единичный ключ для S? нет — S у костей из базы константен; для root S=1
// root S: константа
const rigTrackT = new Float32Array(N * 3);
for (let i = 0; i < N; i++) {
  const t = times[i];
  const r = rootTrack(t);
  trackT.set(r.T, i * 3);
  trackQ.set(r.Q, i * 4);
  rigTrackT.set(r.off, i * 3); // руки: только смещение
}

// кости: per-node tracks
const boneTracks = {}; // ni -> {T:Float32Array(N*3), Q:Float32Array(N*4), S:Float32Array(3)}
for (const ni of joints) {
  const b = base[ni];
  const bt = { T: new Float32Array(N * 3), Q: new Float32Array(N * 4), S: new Float32Array(N * 3) };
  for (let i = 0; i < N; i++) bt.S.set(b.S, i * 3); // scale повторяется на каждый ключ (GLTFLoader считает valueSize = len(values)/len(times)
  const name = nodeName(ni);
  const isThumb = THUMB_PATTERN.test(name);
  for (let i = 0; i < N; i++) {
    const t = times[i];
    const curl = envelope(CURL_KEYS, t);
    const swing = envelope(SWING_KEYS, t);
    // дельта вращения (локальная): сгиб пальцев + swing руки
    let dx = 0, dy = 0, dz = 0;
    if (/Finger_\d_\d.*R/.test(name)) {
      // сустав: 1=проксимальный, 2=средний, 3+=дистальный
      const joint = +(name.match(/Finger_\d_(\d)/) || [0, 1])[1];
      const ang = isThumb ? CURL_DEG.thumb * (joint === 1 ? 1 : 0.6)
        : (joint === 1 ? CURL_DEG.prox : joint === 2 ? CURL_DEG.mid : CURL_DEG.dist);
      dx += curl * ang * DEG; // ось X локальная (проверяется превью)
    }
    const sd = SWING_DELTA[name];
    if (sd) { dx += swing * sd[0] * DEG; dy += swing * sd[1] * DEG; dz += swing * sd[2] * DEG; }
    const dq = quatFromEulerXYZ(dx, dy, dz);
    const q = qmul(b.Q, dq);
    bt.Q.set(q, i * 4);
    bt.T.set(b.T, i * 3);
  }
  boneTracks[ni] = bt;
}

// ---------- запись в GLB: новые accessors/bufferViews/animation ----------
const blobs = [];
function addBlob(f32) {
  const b = Buffer.from(new Uint8Array(f32.buffer, f32.byteOffset, f32.byteLength));
  blobs.push(b);
  return blobs.length - 1;
}
const timeBlob = addBlob(times);
const rootTBlob = addBlob(trackT), rootQBlob = addBlob(trackQ);
const rigTBlob = addBlob(rigTrackT);
const boneBlobs = {};
for (const [ni, bt] of Object.entries(boneTracks)) {
  boneBlobs[ni] = { T: addBlob(bt.T), Q: addBlob(bt.Q), S: addBlob(bt.S) };
}

// сборка нового BIN: старый + новые блобы (выравнивание 4)
const parts = [binChunk];
let curLen = binChunk.length;
const newBVs = [];
for (const b of blobs) {
  const pad = (4 - curLen % 4) % 4;
  if (pad) { parts.push(Buffer.alloc(pad)); curLen += pad; }
  const off = curLen;
  parts.push(b); curLen += b.length;
  newBVs.push({ buffer: 0, byteOffset: off, byteLength: b.length });
}
let newBin = Buffer.concat(parts);
while (newBin.length % 4) { const nb = Buffer.concat([newBin, Buffer.alloc(1)]); newBin = nb; }

const bvBase = gltf.bufferViews.length;
gltf.bufferViews.push(...newBVs);
const bvIdx = (blobI) => bvBase + blobI;

function addAccessor(blobI, type, count) {
  gltf.accessors.push({ bufferView: bvIdx(blobI), componentType: 5126, count, type });
  return gltf.accessors.length - 1;
}
const timeAcc = addAccessor(timeBlob, 'SCALAR', N);
const rootTAcc = addAccessor(rootTBlob, 'VEC3', N);
const rootQAcc = addAccessor(rootQBlob, 'VEC4', N);

const channels = [], samplers = [];
samplers.push({ input: timeAcc, output: rootTAcc, interpolation: 'LINEAR' });
channels.push({ sampler: samplers.length - 1, target: { node: rootNi, path: 'translation' } });
samplers.push({ input: timeAcc, output: rootQAcc, interpolation: 'LINEAR' });
channels.push({ sampler: samplers.length - 1, target: { node: rootNi, path: 'rotation' } });
// риг: ТОЛЬКО трансляция off — руки едут вместе с оружием; вращение оружия
// происходит вокруг точки хвата, поэтому кисть остаётся на рукояти
const rigTAcc = addAccessor(rigTBlob, 'VEC3', N);
samplers.push({ input: timeAcc, output: rigTAcc, interpolation: 'LINEAR' });
channels.push({ sampler: samplers.length - 1, target: { node: rigNi, path: 'translation' } });
for (const [niS, bt] of Object.entries(boneBlobs)) {
  const ni = +niS;
  const tAcc = addAccessor(bt.T, 'VEC3', N);
  const qAcc = addAccessor(bt.Q, 'VEC4', N);
  const sAcc = addAccessor(bt.S, 'VEC3', N);
  samplers.push({ input: timeAcc, output: tAcc, interpolation: 'LINEAR' });
  channels.push({ sampler: samplers.length - 1, target: { node: ni, path: 'translation' } });
  samplers.push({ input: timeAcc, output: qAcc, interpolation: 'LINEAR' });
  channels.push({ sampler: samplers.length - 1, target: { node: ni, path: 'rotation' } });
  samplers.push({ input: timeAcc, output: sAcc, interpolation: 'LINEAR' });
  channels.push({ sampler: samplers.length - 1, target: { node: ni, path: 'scale' } });
}
// удалить старую, добавить новую (idempotent)
gltf.animations = gltf.animations.filter(a => a.name !== 'VAST_Draw');
gltf.animations.push({ name: 'VAST_Draw', channels, samplers });

// ---------- сборка GLB ----------
let jsonPacked = Buffer.from(JSON.stringify(gltf), 'utf8');
while (jsonPacked.length % 4) jsonPacked = Buffer.concat([jsonPacked, Buffer.from(' ')]);
const jsonHead = Buffer.alloc(8);
jsonHead.writeUInt32LE(jsonPacked.length, 0);
jsonHead.write('JSON', 4, 'ascii');
const binHead = Buffer.alloc(8);
binHead.writeUInt32LE(newBin.length, 0);
binHead.write('BIN\0', 4, 'ascii');
const head = Buffer.alloc(12);
head.write('glTF', 0, 'ascii');
head.writeUInt32LE(2, 4);
head.writeUInt32LE(12 + jsonHead.length + jsonPacked.length + binHead.length + newBin.length, 8);
const outFile = Buffer.concat([head, jsonHead, jsonPacked, binHead, newBin]);
fs.writeFileSync(DST, outFile);
console.log(`VAST_Draw запечён: ${DST} (${(outFile.length / 1048576).toFixed(1)} МБ, ${N} ключей @${FPS}fps, каналов ${channels.length})`);
