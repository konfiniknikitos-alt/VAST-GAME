#!/usr/bin/env node
// VAST_Draw v2.1 — IK-запекание по покадровому разбору референса (30fps листы):
//  0.00-0.35  АК поднимается из нижне-левого (дуло вверх-влево), ЛЕВАЯ кисть
//             уже на цевье и обхватывает его пальцами (0.05-0.20)
//  0.35-0.95  перенос: АК в диагонали, ПРАВАЯ рука расслаблена внизу-справа
//  0.55-0.95  ПРАВАЯ раскрывает ладонь, подходит к рукояти и обхватывает ОДИН раз
//  0.95-1.35  АК опускается в боевой хват (углы → 0)
//  1.35-1.52  фиксация; финал кадра == поза VAST_Grip байт-в-байт
// IK: позиции локтя и запястья ЗАПЕКАЮТСЯ трансляциями → кисть точно на цели.
// Использование: node tools/author_draw.mjs in.glb [out.glb]
import fs from 'node:fs';

const SRC = process.argv[2];
const DST = process.argv[3] || SRC;
if (!SRC) { console.error('использование: node tools/author_draw.mjs in.glb [out.glb]'); process.exit(1); }

// ---------- хореография ----------
const DUR = 1.52, FPS = 30;
const N = Math.round(DUR * FPS) + 1; // 47 ключей
// Оружие (VAST_Viewmodel): [t, offX,offY,offZ, pitch°(дуло вверх), yaw°(дуло влево), roll°]
// Вращение вокруг Л-анкера (цевьё) — Л-кисть приклеена. Финал identity.
// off = СМЕЩЕНИЕ ЯКОРЯ ЦЕВЬЯ от его rest-позиции (игровые координаты).
// rest_якорь = GAME_POS+P = (0.13,-0.47,-0.80) → carry-якорь цели (−0.20,−0.28,−0.50):
// off = (−0.33,+0.19,+0.30) — якорь поднимается и идёт К камере (АК крупный).
// КЛЮЧИ В МИРЕ ИГРЫ: [t, Ax,Ay,Az — где якорь Л-кисти (цевьё), pitch,yaw,roll — поворот оружия]
// p_node вычисляется кодом: qNode=QGinv⊗R; p_node=QGinv⊗(A−GP) − qNode⊗P → якорь МИРА = A точно.
// [t, offX,offY,offZ — смещение якоря-цевья от rest-точки (в ОРГ-осях оружия),
//  pitch°,yaw°,roll° — МИРОВОЙ поворот оружия]
// якорь мира A = GAME_POS + QG⊗(PVec+off); off=0 → A=A_REST (ровно Grip) — финал автоматичен
// ХОРЕОГРАФИЯ по refbig r_01..r_10: старт — АК ГОРИЗОНТАЛЬНО (дуло влево-вверх, приклад низ-право),
// подъём с вращением в ВЕРТИКАЛЬ к 0.4, держит до 0.9, наклон влево, в 1.2 — ДИАГОНАЛЬ,
// финал → Grip (ключи 1.35/1.52 подставляет код: off=0, R=GAME_EULER)
const WEAPON_KEYS = [
  [0.00, -0.041, -0.014, 0.18,  40, 45, 0],
  [0.07, -0.041, -0.014, 0.180,  40, 45, 0],
  [0.23, -0.079, 0.081, 0.255,  58, 38, 0],
  [0.40, -0.18, 0.05, 0.30,  58, 34, 0],
  [0.57, -0.22, 0.075, 0.12,  36, 41, 0],
  [0.73, -0.225, 0.050, 0.160,  36, 41, 0],
  [0.90, -0.27, 0.06, 0.30,  30, 41, 0],
  [1.07, -0.26, -0.11, 0.14,  7, 40, 0],
  [1.20,  0.00,  0.01,  0.00,  45, 40, 0],   // диагональ (дуло влево-вверх), крупно
  [1.23, -0.035, -0.20, -0.12,  12, 30, 0],
  [1.35,  0, 0, 0,  0, 0, 0],                // спуск → ровно поза Grip (подставит код)
  [1.40, 0.12, -0.07, 0.02,  8, 10, 0],
  [1.52,  0, 0, 0,  0, 0, 0],
];
// пальцы: 0=раскрыты(bind), 1=хват(VAST_Grip)
// по refbig: раскрытая ладонь у цевья до 0.57 → СЖАЛА 0.57–0.85 → отпустила к 1.0 (уходит) → вернулась 1.2–1.35
const LH_GRIP = [[0.00, 0], [0.50, 0], [0.62, 1], [0.85, 1], [1.00, 0], [1.20, 0], [1.35, 1], [1.52, 1]];
const RH_GRIP = [[0.00, 0.8], [0.90, 0.8], [1.35, 1], [1.52, 1]]; // правая на рукояти с полухватом → полный к финалу
// правая кисть: 1=свободна (точка отдыха), 0=на рукояти (IK к анкеру)
const RH_AWAY = [[0.00, 0], [1.52, 0]]; // правая всегда на рукояти
const REST_R = [0.07, +0.02, -0.28]; // отдых: раскрытая ладонь ближе к оружию (как r_03-r_06)
let REST_R_Q = null; // создаётся после импорта three: ладонь к камере, пальцы вверх (см. ниже)
// левая кисть: 1=идёт к цевью (стартует у корпуса), 0=на цевье
const LH_AWAY = [[0.00, 0], [0.73, 0], [0.88, 1], [1.07, 1], [1.20, 0], [1.52, 0]];  // левая: отпуск 0.73-0.88, возврат к 1.20
const REST_L = [-0.22, -0.28, -0.55]; // старт: ниже-левее (у корпуса)
// волна смыкания: c = clamp(grip*1.35 - stag*0.5)
const FINGER_STAGGER = { 1: 0.10, 2: 0.00, 3: 0.04, 4: 0.08, 5: 0.12 };
const FINGER_NUMS = [1, 2, 3, 4, 5]; // 1 = большой (4 сустава), гнётся слабее
const THUMB_GAIN = 0.5;

const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
function env(keys, t) {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 0; i < keys.length - 1; i++) {
    const [t0, v0] = keys[i], [t1, v1] = keys[i + 1];
    if (t >= t0 && t <= t1) return v0 + (v1 - v0) * smooth(t0, t1, t);
  }
  return keys[keys.length - 1][1];
}
const DEG = Math.PI / 180;
// Игровой трансформ вьюмодели (сверен с IMG_1662 через soft_render --wrot/--wpos).
// Клип печётся так, чтобы В ИГРЕ (game ⊗ anim) мир был ровно как задумано:
//   q_node = QG⁻¹ ⊗ R_world;  p_node = off + P − q_node⊗P (пивот-инвариант).
const GAME_EULER = [3, 0.2, -18]; // XYZ, градусы — LM-калибровка ws0.88: дуло(454,229)≈фото(452,230), рукав(483,370)≈(477,369), WIoU 0.47
const GAME_POS = [0.117, 0.032, -0.16];

// ---------- three.js (node) ----------
globalThis.self = globalThis;
if (!globalThis.URL.createObjectURL) globalThis.URL.createObjectURL = () => 'blob:stub';
if (!globalThis.URL.revokeObjectURL) globalThis.URL.revokeObjectURL = () => {};
if (!globalThis.ProgressEvent) globalThis.ProgressEvent = class {};
const realFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const u = url instanceof Request ? url.url : String(url);
  if (u.includes('.glb')) return new Response(fs.readFileSync(SRC), { headers: { 'content-type': 'model/gltf-binary' } });
  return realFetch(url);
};
if (!globalThis.document) globalThis.document = { createElementNS(_n, tag) { if (tag==='img'||tag==='canvas'){ const el={addEventListener(t,cb){if(t==='load')queueMicrotask(cb);},removeEventListener(){}}; Object.defineProperty(el,'src',{set(){}}); if(tag==='canvas'){el.getContext=()=>({drawImage(){},getImageData:()=>({data:new Uint8Array(4)})}); el.width=el.height=1;} return el;} return {}; }, createElement:()=>({}) };
const THREE = await import('three');
const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
const gltf3 = await new GLTFLoader().loadAsync('file:///' + SRC);
const scene = gltf3.scene;
// Ориентация П-кисти в отдыхе вычисляется после измерений (нужны AR.handQ и QGinvCache):
// в хвате ладонь ≈−X, пальцы ≈−Z; хотим ладонь → к камере (+Z), пальцы → вверх (+Y).

// ---------- сырой GLB ----------
const buf = fs.readFileSync(SRC);
const jlen = buf.readUInt32LE(12);
const gltf = JSON.parse(buf.slice(20, 20 + jlen).toString('utf8'));
const binOff = 20 + jlen + ((4 - jlen % 4) % 4);
const blen = buf.readUInt32LE(binOff);
const binChunk = buf.slice(binOff + 8, binOff + 8 + blen);
function readAcc(ai) {
  const acc = gltf.accessors[ai];
  const bv = gltf.bufferViews[acc.bufferView];
  const off = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const nc = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[acc.type];
  const out = [];
  for (let i = 0; i < acc.count * nc; i++) out.push(acc.componentType === 5126 ? binChunk.readFloatLE(off + i * 4) : binChunk[off + i * 4]);
  return out;
}

// ---------- база: статичная поза VAST_Grip ----------
const grip = gltf.animations.find(a => a.name === 'VAST_Grip');
if (!grip) { console.error('нет VAST_Grip'); process.exit(1); }
const skin = gltf.skins[0];
const joints = skin.joints;
const baseT = new Map(), baseQ = new Map();
for (const ch of grip.channels) {
  const out = readAcc(grip.samplers[ch.sampler].output);
  const size = { translation: 3, rotation: 4, scale: 3 }[ch.target.path];
  const last = out.slice(out.length - size);
  const ni = ch.target.node;
  if (ch.target.path === 'translation') baseT.set(ni, last);
  if (ch.target.path === 'rotation') baseQ.set(ni, last);
}
for (const ni of joints) {
  const n = gltf.nodes[ni];
  if (!baseT.has(ni)) baseT.set(ni, n.translation ? n.translation.slice() : [0, 0, 0]);
  if (!baseQ.has(ni)) baseQ.set(ni, n.rotation ? n.rotation.slice() : [0, 0, 0, 1]);
}
const openQ = new Map(); // bind-повороты (раскрытая ладонь)
for (const ni of joints) {
  const n = gltf.nodes[ni];
  openQ.set(ni, n.rotation ? n.rotation.slice() : [0, 0, 0, 1]);
}
const sane = (s) => (s || '').replace(/\s/g, '_').replace(/[\[\]\.]/g, ''); // как sanitizeNodeName в three
const nodeByName = new Map();
gltf.nodes.forEach((n, i) => nodeByName.set(sane(n.name), i));
const nameOf = (ni) => gltf.nodes[ni] && gltf.nodes[ni].name || '';
const rootNi = nodeByName.get('VAST_Viewmodel');
const find = (nm) => { const ni = nodeByName.get(nm); if (ni === undefined) throw new Error('нет узла ' + nm); return ni; };
const arm1R = find('Arm_1R_021'), arm2R = find('Arm_2R_022'), hand1R = find('Hand_1R_023');
const arm1L = find('Arm_1L_02'), arm2L = find('Arm_2L_03'), hand1L = find('Hand_1L_04');
const obj = (ni) => scene.getObjectByName(sane(nameOf(ni)));
const fingerChains = { R: {}, L: {} };
for (const side of ['R', 'L']) for (const num of FINGER_NUMS) {
  const chain = joints.filter(ni => new RegExp(`^Finger_${num}\\.`).test(nameOf(ni))).sort((a, b) => a - b);
  if (chain.length) fingerChains[side][num] = chain;
}

// ---------- применить базу и снять мировые мерки ----------
function applyBase() {
  for (const ni of joints) {
    const o = obj(ni);
    if (!o) { console.error('НИД: ni=' + ni + ' ' + nameOf(ni)); continue; }
    o.position.fromArray(baseT.get(ni));
    o.quaternion.fromArray(baseQ.get(ni));
  }
  const r = obj(rootNi); r.position.set(0, 0, 0); r.quaternion.identity();
  scene.updateMatrixWorld(true);
}
applyBase();
const wp = (o) => o.getWorldPosition(new THREE.Vector3());
const wq = (o) => o.getWorldQuaternion(new THREE.Quaternion());
// для каждой руки: плечо S, локоть E, запястье W, длины, rest-направления костей (мир)
function measureArm(a1, a2, h1) {
  const S = wp(obj(a1)), E = wp(obj(a2)), W = wp(obj(h1));
  return {
    S, E, W, l1: E.distanceTo(S), l2: W.distanceTo(E),
    dir1: E.clone().sub(S).normalize(), dir2: W.clone().sub(E).normalize(),
    q1: wq(obj(a1)), q2: wq(obj(a2)), pq1: wq(obj(a1).parent),
    handQ: wq(obj(h1)),
  };
}
const AR = measureArm(arm1R, arm2R, hand1R);
const AL = measureArm(arm1L, arm2L, hand1L);
const ANCHOR_R = AR.W.clone(); // точка рукояти (мир при identity-оружии)
const ANCHOR_L = AL.W.clone(); // точка цевья
// статичная матрица родителя плеча (в мире при identity рута) — плечо держим на месте
const PMinv = { R: obj(arm1R).parent.matrixWorld.clone().invert(), L: obj(arm1L).parent.matrixWorld.clone().invert() };
const _m1 = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _m3 = new THREE.Matrix4();
const _p = new THREE.Vector3(), _sc = new THREE.Vector3();
console.log(`R: S=${AR.S.toArray().map(v=>+v.toFixed(3))} l1/l2=${AR.l1.toFixed(3)}/${AR.l2.toFixed(3)}; L: S=${AL.S.toArray().map(v=>+v.toFixed(3))} l1/l2=${AL.l1.toFixed(3)}/${AL.l2.toFixed(3)}`);
const REACH = { R: AR.l1 + AR.l2 - 0.004, L: AL.l1 + AL.l2 - 0.004 };

// ---------- IK: запекание локтя/запястья трансляциями (miss = 0) ----------
const POLE = { R: new THREE.Vector3(0.55, -0.75, 0.35), L: new THREE.Vector3(-0.45, -0.80, 0.35) }; // локти низко-сбоку-впереди (как в референсе)
const _u = new THREE.Vector3(), _b = new THREE.Vector3(), _t = new THREE.Vector3();
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
function solveArm(M, side, a1, a2, h1, target, handWorldQ, pole, rootInv) {
  const S = M.S; // плечо зафиксировано в мире (не едет с оружием!)
  _t.subVectors(target, S);
  let d = _t.length();
  const minR = Math.abs(M.l1 - M.l2) + 0.004;
  d = Math.max(minR, Math.min(REACH[side], d));
  _t.normalize(); // u
  _b.copy(pole).addScaledVector(_t, -pole.dot(_t));
  if (_b.lengthSq() < 1e-8) _b.set(0, 0, 1).addScaledVector(_t, -_t.z);
  _b.normalize();
  const cosA = Math.max(-1, Math.min(1, (M.l1 * M.l1 + d * d - M.l2 * M.l2) / (2 * M.l1 * d)));
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));
  const E = S.clone().addScaledVector(_t, M.l1 * cosA).addScaledVector(_b, M.l1 * sinA);
  const dir1 = E.clone().sub(S).normalize();
  const R1 = new THREE.Quaternion().setFromUnitVectors(M.dir1, dir1).multiply(M.q1); // мир
  const dir2 = target.clone().sub(E).normalize();
  const R2 = new THREE.Quaternion().setFromUnitVectors(M.dir2, dir2).multiply(M.q2); // мир
  const o1 = obj(a1), o2 = obj(a2), oh = obj(h1);
  // arm1: мир = T(S)⊗R1; локаль = (RM⊗PM)⁻¹ ⊗ мир  → плечо стоит на месте при любом руте
  _m1.makeRotationFromQuaternion(R1);
  _m2.setPosition(S);
  _m3.copy(rootInv).multiply(PMinv[side]).multiply(_m2).multiply(_m1);
  _m3.decompose(_p, _q, _sc);
  o1.position.copy(_p); o1.quaternion.copy(_q);
  scene.updateMatrixWorld(true);
  // arm2: мир = T(E)⊗R2; локаль = arm1.matrixWorld⁻¹ ⊗ мир
  _m1.makeRotationFromQuaternion(R2);
  _m2.setPosition(E);
  _m3.copy(o1.matrixWorld).invert().multiply(_m2).multiply(_m1);
  _m3.decompose(_p, _q, _sc);
  o2.position.copy(_p); o2.quaternion.copy(_q);
  scene.updateMatrixWorld(true);
  // кисть: мир = T(target)⊗handWorldQ; локаль = arm2.matrixWorld⁻¹ ⊗ мир
  _m1.makeRotationFromQuaternion(handWorldQ);
  _m2.setPosition(target);
  _m3.copy(o2.matrixWorld).invert().multiply(_m2).multiply(_m1);
  _m3.decompose(_p, _q, _sc);
  oh.position.copy(_p); oh.quaternion.copy(_q);
  scene.updateMatrixWorld(true);
  return wp(oh).distanceTo(target);
}

// ---------- траектория оружия (в мире игры) ----------
function weaponTransform(t) {
  let i = 0;
  while (i < WEAPON_KEYS.length - 2 && t > WEAPON_KEYS[i + 1][0]) i++;
  const [t0, ...a] = WEAPON_KEYS[i], [t1, ...b] = WEAPON_KEYS[i + 1];
  const k = smooth(t0, t1, t);
  const off = new THREE.Vector3(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k);
  const A = new THREE.Vector3().fromArray(GAME_POS).add(PVec.clone().add(off).applyQuaternion(QGCache));
  const eul = new THREE.Euler((a[3] + (b[3] - a[3]) * k) * DEG, (a[4] + (b[4] - a[4]) * k) * DEG, (a[5] + (b[5] - a[5]) * k) * DEG, 'XYZ');
  const Q = new THREE.Quaternion().setFromEuler(eul); // мировой поворот
  return { A, Q };
}

// ---------- сэмплирование ----------
const QGinvCache = new THREE.Quaternion().setFromEuler(new THREE.Euler(GAME_EULER[0]*DEG, GAME_EULER[1]*DEG, GAME_EULER[2]*DEG, 'XYZ')).invert();
const QGCache = new THREE.Quaternion().setFromEuler(new THREE.Euler(GAME_EULER[0]*DEG, GAME_EULER[1]*DEG, GAME_EULER[2]*DEG, 'XYZ'));
const PVec = ANCHOR_L.clone();
// rest-якорь Л-кисти В МИРЕ ИГРЫ = GP + QG⊗P (именно так стоит Grip) — финальные ключи получают его:
const A_REST = new THREE.Vector3().fromArray(GAME_POS).add(PVec.clone().applyQuaternion(QGCache));
// финал: off=0 (ровно A_REST) + МИРОВОЙ поворот = GAME_EULER (конвенция ключей — мировая!)
for (let k = 0; k < WEAPON_KEYS.length; k++) {
  if (WEAPON_KEYS[k][0] === 1.35) WEAPON_KEYS[k] = [1.35, 0, 0, 0, GAME_EULER[0], GAME_EULER[1], GAME_EULER[2]];
  if (WEAPON_KEYS[k][0] === 1.52) WEAPON_KEYS[k] = [1.52, 0, 0, 0, GAME_EULER[0], GAME_EULER[1], GAME_EULER[2]];
}
console.log('A_REST =', A_REST.toArray().map(v=>+v.toFixed(3)).join(','));
// REST_R_Q: ладонь к камере (+Z), пальцы вверх (+Y); в хвате нормаль ладони = +X, пальцы = −Z
// M: +X→+Z, −Z→+Y ⇒ makeBasis((0,0,1),(−1,0,0),(0,−1,0))
{
  const Mq = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(
    new THREE.Vector3(0, 0, 1), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, -1, 0)));
  const QGc = new THREE.Quaternion().setFromEuler(new THREE.Euler(GAME_EULER[0]*DEG, GAME_EULER[1]*DEG, GAME_EULER[2]*DEG, 'XYZ'));
  REST_R_Q = QGinvCache.clone().multiply(Mq).multiply(QGc).multiply(AR.handQ);
  // подбор по рендерам (7 вариантов): дополнительный Rz(180) — ладонь к камере, пальцы влево-вверх
  REST_R_Q.premultiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(-10*DEG, -30*DEG, 180*DEG, 'XYZ')));
}
// REST-точки заданы в МИРЕ ИГРЫ → перевести в координаты автор-сцены (без game-трансформа):
const toAuthor = (pGame) => new THREE.Vector3().fromArray(pGame).sub(new THREE.Vector3().fromArray(GAME_POS)).applyQuaternion(QGinvCache);
const REST_R_A = toAuthor(REST_R), REST_L_A = toAuthor(REST_L);
const times = new Float32Array(N);
for (let i = 0; i < N; i++) times[i] = i / FPS;
times[N - 1] = DUR; // последний ключ ровно на длительности (иначе миксер заворачивает на старт)
const rootT = new Float32Array(N * 3), rootQ = new Float32Array(N * 4);
const boneT = new Map(), boneQ = new Map();
for (const ni of joints) { boneT.set(ni, new Float32Array(N * 3)); boneQ.set(ni, new Float32Array(N * 4)); }
let maxMiss = 0;
const V = () => new THREE.Vector3();
for (let f = 0; f < N; f++) {
  const t = times[f];
  applyBase();
  const wt = weaponTransform(t);
  const rootObj = obj(rootNi);
  // КЛЮЧИ — МИРОВОЙ поворот: qNode = QG⁻¹ ⊗ R_world (финал R_world=QG → qNode=identity = Grip)
  const qNode = QGinvCache.clone().multiply(wt.Q);
  // p_node = QG⁻¹⊗(A−GP) − R_rel⊗P → мировой якорь Л-кисти = A ТОЧНО (при R_rel=0, A=A_REST → p_node=P ✓ Grip)
  const dA = wt.A.clone().sub(new THREE.Vector3().fromArray(GAME_POS)).applyQuaternion(QGinvCache);
  const RP = PVec.clone().applyQuaternion(qNode);
  rootObj.position.set(dA.x - RP.x, dA.y - RP.y, dA.z - RP.z);
  rootObj.quaternion.copy(qNode);
  scene.updateMatrixWorld(true);
  const weaponQ = wq(rootObj), weaponM = rootObj.matrixWorld;
  // цели кистей
  const awayL = env(LH_AWAY, t);
  const targetL = new THREE.Vector3().lerpVectors(ANCHOR_L.clone().applyMatrix4(weaponM), REST_L_A, awayL);
  const qHandL_T = new THREE.Quaternion().slerpQuaternions(AL.handQ, weaponQ.clone().multiply(AL.handQ), 1 - awayL);
  const away = env(RH_AWAY, t);
  const anchorRw = ANCHOR_R.clone().applyMatrix4(weaponM);
  const targetR = new THREE.Vector3().lerpVectors(anchorRw, REST_R_A, away);
  const qHandR_T = new THREE.Quaternion().slerpQuaternions(REST_R_Q, weaponQ.clone().multiply(AR.handQ), 1 - away);
  // IK
  const rootInv = rootObj.matrixWorld.clone().invert();
  maxMiss = Math.max(maxMiss, solveArm(AL, 'L', arm1L, arm2L, hand1L, targetL, qHandL_T, POLE.L, rootInv));
  maxMiss = Math.max(maxMiss, solveArm(AR, 'R', arm1R, arm2R, hand1R, targetR, qHandR_T, POLE.R, rootInv));
  // пальцы: волна смыкания
  const setFingers = (side, gripAmt) => {
    for (const num of FINGER_NUMS) {
      const chain = fingerChains[side][num]; if (!chain) continue;
      const gain = num === 1 ? THUMB_GAIN : 1;
      const c = Math.max(0, Math.min(1, gripAmt * 1.35 * gain - FINGER_STAGGER[num] * 0.5));
      for (const ni of chain) {
        const qOpen = new THREE.Quaternion().fromArray(openQ.get(ni));
        const qGrip = new THREE.Quaternion().fromArray(baseQ.get(ni));
        const qRest = new THREE.Quaternion().slerpQuaternions(qOpen, qGrip, 0.35); // расслабленная ладонь
        const q = new THREE.Quaternion().slerpQuaternions(qRest, qGrip, c);
        obj(ni).quaternion.copy(q);
      }
    }
  };
  setFingers('L', env(LH_GRIP, t));
  setFingers('R', env(RH_GRIP, t));
  scene.updateMatrixWorld(true);
  rootT.set([rootObj.position.x, rootObj.position.y, rootObj.position.z], f * 3);
  rootQ.set([rootObj.quaternion.x, rootObj.quaternion.y, rootObj.quaternion.z, rootObj.quaternion.w], f * 4);
  for (const ni of joints) {
    const o = obj(ni);
    boneT.get(ni).set([o.position.x, o.position.y, o.position.z], f * 3);
    boneQ.get(ni).set([o.quaternion.x, o.quaternion.y, o.quaternion.z, o.quaternion.w], f * 4);
  }
}
console.log(`IK miss max: ${(maxMiss * 1000).toFixed(2)} мм`);

// ---------- запись клипа ----------
const blobDefs = [times, rootT, rootQ];
for (const ni of joints) { blobDefs.push(boneT.get(ni)); blobDefs.push(boneQ.get(ni)); }
const parts = [binChunk];
let off2 = binChunk.length;
const bvOf = [];
for (const f32 of blobDefs) {
  const b = Buffer.from(new Uint8Array(f32.buffer, f32.byteOffset, f32.byteLength));
  const pad = (4 - off2 % 4) % 4;
  if (pad) { parts.push(Buffer.alloc(pad)); off2 += pad; }
  bvOf.push({ buffer: 0, byteOffset: off2, byteLength: b.length });
  parts.push(b); off2 += b.length;
}
let newBin = Buffer.concat(parts);
while (newBin.length % 4) newBin = Buffer.concat([newBin, Buffer.alloc(1)]);
const bvBase = gltf.bufferViews.length;
gltf.bufferViews.push(...bvOf);
const acc = (bi, type, count) => { gltf.accessors.push({ bufferView: bvBase + bi, componentType: 5126, count, type }); return gltf.accessors.length - 1; };
let bi = 0;
const timeAcc = acc(bi++, 'SCALAR', N);
const rootTAcc = acc(bi++, 'VEC3', N), rootQAcc = acc(bi++, 'VEC4', N);
const channels = [], samplers = [];
const pushCh = (outAcc, node, path) => { samplers.push({ input: timeAcc, output: outAcc, interpolation: 'LINEAR' }); channels.push({ sampler: samplers.length - 1, target: { node, path } }); };
pushCh(rootTAcc, rootNi, 'translation');
pushCh(rootQAcc, rootNi, 'rotation');
for (const ni of joints) {
  pushCh(acc(bi++, 'VEC3', N), ni, 'translation');
  pushCh(acc(bi++, 'VEC4', N), ni, 'rotation');
}
gltf.animations = gltf.animations.filter(a => a.name !== 'VAST_Draw');
gltf.animations.push({ name: 'VAST_Draw', channels, samplers });
let jsonPacked = Buffer.from(JSON.stringify(gltf), 'utf8');
while (jsonPacked.length % 4) jsonPacked = Buffer.concat([jsonPacked, Buffer.from(' ')]);
const jh = Buffer.alloc(8); jh.writeUInt32LE(jsonPacked.length, 0); jh.write('JSON', 4, 'ascii');
const bh = Buffer.alloc(8); bh.writeUInt32LE(newBin.length, 0); bh.write('BIN\0', 4, 'ascii');
const head = Buffer.alloc(12);
head.write('glTF', 0, 'ascii'); head.writeUInt32LE(2, 4);
head.writeUInt32LE(12 + jh.length + jsonPacked.length + bh.length + newBin.length, 8);
fs.writeFileSync(DST, Buffer.concat([head, jh, jsonPacked, bh, newBin]));
console.log(`VAST_Draw v2.1 (IK) запечён: ${DST} (${N} ключей @${FPS}fps, каналов ${channels.length})`);
