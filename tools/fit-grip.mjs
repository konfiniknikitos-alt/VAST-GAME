// Offline solver: fits the FP hands onto the weapon grips.
// Deterministic coarse grid + pattern-search refinement in the anchor frame,
// then an ASCII cross-section so the wrap can be verified without a renderer.
import * as THREE from 'three';
import { loadArmsGLB } from './_load.mjs';
import { ArmsRig } from '../src/core/rig.js';
import { buildCorruptedAK } from '../src/core/ak.js';
import { defaultPose, Viewmodel } from '../src/core/pose.js';
import { obbDistance } from '../src/core/frames.js';

const SIDE = process.argv[2] || 'both';
const R_FINGER = 0.0086;

const gltf = await loadArmsGLB('public/models/fps_arms.glb');
const rig = new ArmsRig(gltf);
const gun = buildCorruptedAK({ node: true });
const camera = new THREE.PerspectiveCamera(62, 16 / 9, 0.01, 100);
camera.updateMatrixWorld(true);
const vm = new Viewmodel({ rig, gun, camera });
const pose = defaultPose();
const colliders = gun.userData.colliders;
const NAMES = ['grip', 'handguard', 'receiver', 'mag'];

const _toGun = new THREE.Matrix4();

function fingerSamples(side) {
  gun.updateMatrixWorld(true);
  _toGun.copy(gun.matrixWorld).invert();
  const c = rig.chains[side];
  const out = [];
  for (const f of c.fingers) {
    const joints = f.joints.map((b) => b.getWorldPosition(new THREE.Vector3()));
    if (f.end) joints.push(f.end.getWorldPosition(new THREE.Vector3()));
    for (let i = 0; i < joints.length - 1; i++) {
      for (let t = 0; t <= 2; t++) {
        out.push({ p: joints[i].clone().lerp(joints[i + 1], t / 2).applyMatrix4(_toGun), id: f.id });
      }
    }
  }
  return out;
}

function palmFrame(side) {
  const c = rig.chains[side];
  c.wrist.updateWorldMatrix(true, false);
  const restM = new THREE.Matrix4().compose(
    rig.rest.pos.get(c.wrist), rig.rest.quat.get(c.wrist), new THREE.Vector3(1, 1, 1));
  const delta = c.wrist.matrixWorld.clone().multiply(restM.clone().invert());
  gun.updateMatrixWorld(true);
  _toGun.copy(gun.matrixWorld).invert();
  const centre = c.palmCentre.clone().applyMatrix4(delta).applyMatrix4(_toGun);
  const normal = rig.palmAxis[side].clone()
    .applyQuaternion(c.wrist.getWorldQuaternion(new THREE.Quaternion())).normalize();
  const wrist = c.wrist.getWorldPosition(new THREE.Vector3()).applyMatrix4(_toGun);
  return { centre, normal, wrist, surface: centre.clone().addScaledVector(normal, 0.010) };
}

function cost(side, hand) {
  pose[side === 'R' ? 'right' : 'left'] = hand;
  vm.apply(pose);
  const tgtIdx = side === 'R' ? 0 : 1;
  let c = 0;
  for (const s of fingerSamples(side)) {
    let best = Infinity;
    for (const ob of colliders) best = Math.min(best, obbDistance(ob, s.p));
    const sd = best - R_FINGER;
    if (sd < 0) c += 4200 * sd * sd;          // capsule inside the weapon
    else if (sd > 0.005) c += 45 * (sd - 0.005) ** 2; // fingers hovering
  }
  const pf = palmFrame(side);
  const palmD = obbDistance(colliders[tgtIdx], pf.surface);
  if (palmD < 0) c += 2600 * palmD * palmD;
  else if (palmD > 0.005) c += 200 * (palmD - 0.005) ** 2;
  let wristD = Infinity;
  for (const ob of colliders) wristD = Math.min(wristD, obbDistance(ob, pf.wrist));
  if (wristD < 0.016) c += 900 * (0.016 - wristD) ** 2;
  // keep the palm orientation near the anchor normal
  const anchor = side === 'R' ? vm.anchors.gripR : vm.anchors.gripL;
  const aq = anchor.getWorldQuaternion(new THREE.Quaternion());
  const outward = new THREE.Vector3(1, 0, 0).applyQuaternion(aq);
  c += 0.035 * (1 + pf.normal.dot(outward));
  // small regularisation towards the canonical pose
  c += 12 * (hand.pos[0] ** 2 + hand.pos[1] ** 2 + hand.pos[2] ** 2);
  c += 0.000035 * (hand.rot[0] ** 2 + hand.rot[1] ** 2 + hand.rot[2] ** 2);
  c += 0.004 * (hand.curl - 0.5) ** 2;
  return c;
}

function evaluate(side, base, over) {
  const hand = {
    pos: [...base.pos], rot: [...base.rot], curl: base.curl,
    thumb: base.thumb ?? 0.5, palmDepth: base.palmDepth ?? 0.012,
    ...over,
  };
  return { hand, c: cost(side, hand) };
}

function fitSide(side) {
  const key = side === 'R' ? 'right' : 'left';
  const base = {
    pos: [0, 0, 0], rot: [0, 0, 0], curl: 0.5, thumb: 0.5, palmDepth: 0.012,
  };
  let best = evaluate(side, base, {});
  // ---- coarse grid: palm offset along/away from the grip + curl + thumb
  for (const dz of [0.02, 0.01, 0, -0.01, -0.02, -0.03, -0.04]) {
    for (const dx of [-0.008, -0.004, 0, 0.004, 0.008]) {
      for (const dy of [-0.01, 0, 0.01]) {
        for (const curl of [0.15, 0.3, 0.45, 0.6, 0.75]) {
          for (const thumb of [0.0, 0.25, 0.5, 0.8]) {
            const r = evaluate(side, best.hand, { pos: [dx, dy, dz], curl, thumb });
            if (r.c < best.c) best = r;
          }
        }
      }
    }
  }
  // ---- pattern search over everything
  let step = { pos: 0.004, rot: 4, curl: 0.08, thumb: 0.12 };
  for (let it = 0; it < 400; it++) {
    let improved = false;
    const tryVal = (over) => {
      const r = evaluate(side, best.hand, over);
      if (r.c < best.c - 1e-12) { best = r; improved = true; return true; }
      return false;
    };
    for (let d = 0; d < 3; d++) {
      for (const s of [1, -1]) {
        const p = [...best.hand.pos]; p[d] += s * step.pos;
        tryVal({ pos: p });
      }
    }
    for (let d = 0; d < 3; d++) {
      for (const s of [1, -1]) {
        const r = [...best.hand.rot]; r[d] += s * step.rot;
        tryVal({ rot: r });
      }
    }
    for (const s of [1, -1]) {
      tryVal({ curl: THREE.MathUtils.clamp(best.hand.curl + s * step.curl, 0, 1.2) });
      tryVal({ thumb: THREE.MathUtils.clamp(best.hand.thumb + s * step.thumb, 0, 1.5) });
    }
    if (!improved) {
      step = { pos: step.pos * 0.55, rot: step.rot * 0.55, curl: step.curl * 0.55, thumb: step.thumb * 0.55 };
      if (step.pos < 2e-4) break;
    }
  }
  pose[key] = best.hand;
  vm.apply(pose);
  return best;
}

function ascii(side) {
  const ob = colliders[side === 'R' ? 0 : 1];
  const h = [ob.half.x, ob.half.y, ob.half.z];
  const order = [0, 1, 2].sort((a, b) => h[a] - h[b]);
  const [a1, a2] = order.slice(0, 2);
  const an = ['x', 'y', 'z'];
  const ext = Math.max(h[a1], h[a2]) * 1.6;
  const W = 52, H = 26;
  const grid = Array.from({ length: H }, () => Array(W).fill(' '));
  for (let i = 0; i < W; i++) {
    for (let j = 0; j < H; j++) {
      const x = (i / (W - 1) * 2 - 1) * ext;
      const y = (1 - j / (H - 1) * 2) * ext;
      const inX = Math.abs(x) <= h[a1], inY = Math.abs(y) <= h[a2];
      if (inX && inY) grid[j][i] = (Math.abs(Math.abs(x) - h[a1]) < ext / (W - 1) * 1.2 ||
        Math.abs(Math.abs(y) - h[a2]) < ext / (H - 1) * 1.2) ? '+' : ' ';
    }
  }
  const proj = (v) => {
    const x = (v.getComponent(a1) / ext) * 0.5 + 0.5;
    const y = 0.5 - (v.getComponent(a2) / ext) * 0.5;
    return [Math.round(x * (W - 1)), Math.round(y * (H - 1))];
  };
  const put = (v, ch) => { const [x, y] = proj(v); if (grid[y]?.[x] !== undefined) grid[y][x] = ch; };
  const samples = fingerSamples(side).map((s) => ({ p: s.p.clone().applyMatrix4(ob.inverse), id: s.id }));
  samples.forEach((s) => put(s.p, String(s.id)));
  const pf = palmFrame(side);
  put(pf.centre.clone().applyMatrix4(ob.inverse), 'P');
  put(pf.surface.clone().applyMatrix4(ob.inverse), 'N');
  put(pf.wrist.clone().applyMatrix4(ob.inverse), 'W');
  console.log(`\n--- ${side} wrap cross-section (${an[a1]} -> right, ${an[a2]} -> up), digits = finger id ---`);
  console.log(grid.map((r) => '  |' + r.join('') + '|').join('\n'));
}

const sides = SIDE === 'both' ? ['R', 'L'] : [SIDE];
const out = {};
for (const s of sides) {
  const r = fitSide(s);
  out[s] = r.hand;
  vm.apply(pose);
  console.log(`\n${s}: cost ${r.c.toFixed(6)} ${JSON.stringify(r.hand)}`);
  ascii(s);
  const c = rig.chains[s];
  const want = vm.handTarget(s, r.hand);
  const err = c.wrist.getWorldPosition(new THREE.Vector3()).distanceTo(want.pos);
  const shoulder = c.shoulder.clone().applyMatrix4(rig.root.matrixWorld);
  console.log(`reach: need ${shoulder.distanceTo(want.pos).toFixed(3)} / max ${(c.l1 + c.l2).toFixed(3)} -> wrist error ${(err * 1000).toFixed(1)} mm`);
}
console.log('\nFIT RESULT JSON:');
console.log(JSON.stringify(out, null, 2));
