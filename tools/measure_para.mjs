// Measure rest-pose bone frames of fps_arms_para.glb straight from the GLB
// JSON chunk (no three.js, no image decoding needed).
import fs from 'node:fs';

const buf = fs.readFileSync('fps_arms_para.glb');
const jsonLen = buf.readUInt32LE(12);
const j = JSON.parse(buf.slice(20, 20 + jsonLen).toString());

const byName = new Map();
j.nodes.forEach((n, i) => { if (n.name) byName.set(n.name, i); });

// world transform accumulation (translation/rotation/scale nodes only)
const world = new Map(); // node index -> {t:[x,y,z], q:[x,y,z,w]} as 4x4 arrays
function mat(n) {
  if (!n.matrix) {
    const q = n.rotation || [0, 0, 0, 1];
    const s = n.scale || [1, 1, 1];
    const t = n.translation || [0, 0, 0];
    // R(q)*S with translation
    const [x, y, z, w] = q;
    const m = [
      1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0,
      2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0,
      2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0,
      t[0], t[1], t[2], 1,
    ];
    for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) m[c * 4 + r] *= s[c];
    return m;
  }
  return n.matrix.slice();
}
function mul(a, b) { // a*b (column-major 4x4)
  const o = new Array(16).fill(0);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let v = 0;
    for (let k = 0; k < 4; k++) v += a[k * 4 + r] * b[c * 4 + k];
    o[c * 4 + r] = v;
  }
  return o;
}
function compute(i, parentM) {
  const m = mul(parentM, mat(j.nodes[i]));
  world.set(i, m);
  for (const c of j.nodes[i].children || []) compute(c, m);
}
// find root nodes
const hasParent = new Set();
for (const n of j.nodes) for (const c of n.children || []) hasParent.add(c);
for (let i = 0; i < j.nodes.length; i++) if (!hasParent.has(i)) compute(i, [1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);

const pos = (i) => { const m = world.get(i); return [m[12], m[13], m[14]]; };
const axes = (i) => { const m = world.get(i); return { X: [m[0], m[1], m[2]], Y: [m[4], m[5], m[6]], Z: [m[8], m[9], m[10]] }; };
const r3 = (v) => v.map((x) => +x.toFixed(3));
const dir = (a, b) => { const p = pos(a), q = pos(b); return r3([q[0]-p[0], q[1]-p[1], q[2]-p[2]]); };

console.log('== KEY BONE FRAMES (world, rest) ==');
for (const name of ['upper_arm.R','forearm.R','hand.R','palm_index.R','palm_middle.R','hand.L',
  'f_index.01.R','f_index.02.R','f_middle.01.R','f_ring.01.R','f_pinky.01.R','thumb.01.R','thumb.02.R',
  'f_index.01.L','f_middle.01.L','thumb.01.L']) {
  const i = byName.get(name);
  if (i === undefined) { console.log(name, 'MISSING'); continue; }
  const a = axes(i);
  const kids = (j.nodes[i].children || []).filter((c) => j.nodes[c].name);
  const d = kids.length ? dir(i, kids[0]) : null;
  console.log(`${name}: pos=${r3(pos(i))} X=${r3(a.X)} Y=${r3(a.Y)} Z=${r3(a.Z)} dirToChild=${d ? r3(d) : '-'}`);
}
