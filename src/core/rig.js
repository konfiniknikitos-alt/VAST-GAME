import * as THREE from 'three';

const ALNUM = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _m1 = new THREE.Matrix4();

/**
 * Wrapper around the "FREE [FPS Arms]" rig that allows deterministic posing:
 *  - per-finger procedural curl
 *  - analytic two-bone IK for shoulder -> elbow -> wrist
 *  - explicit world orientation for each hand (so hands can lock onto the weapon grips)
 *
 * All "rest space" math is done with the wrapper root at identity, so local bone
 * quaternions are independent of where the arms are placed in the view.
 */
export class ArmsRig {
  constructor(gltf) {
    this.model = gltf.scene;
    this.root = new THREE.Group();
    this.root.name = 'armsRoot';
    this.root.add(this.model);
    this.model.updateMatrixWorld(true);

    /** @type {Map<string, THREE.Bone>} */
    this.bones = new Map();
    this.model.traverse((o) => {
      if (o.isBone) this.bones.set(ALNUM(o.name), o);
    });

    this.chains = { L: this.#buildChains('l'), R: this.#buildChains('r') };
    this.#snapshotRest();
    this.#detectPalmNormals();

    this.root.matrixAutoUpdate = true;
  }

  // --------------------------------------------------------------- internals
  #buildChains(side) {
    const find = (re) => {
      for (const [k, b] of this.bones) if (re.test(k)) return b;
      return null;
    };
    const upper = find(new RegExp(`^arm1${side}\\d+$`));
    const fore = find(new RegExp(`^arm2${side}\\d+$`));
    const wrist = find(new RegExp(`^hand1${side}\\d+$`));
    const palm = find(new RegExp(`^hand2${side}\\d+$`));
    if (!upper || !fore || !wrist) {
      throw new Error(`Arms rig: missing arm bones for side ${side}`);
    }
    /** fingers: 1 = thumb (4 phalanges), 2..5 = index..little */
    const fingers = [];
    for (let f = 1; f <= 5; f++) {
      const joints = [];
      for (let s = 1; s <= 4; s++) {
        const b = find(new RegExp(`^finger${f}${s}${side}\\d+$`));
        if (b) joints.push(b);
      }
      const end = find(new RegExp(`^finger${f}4${side}end\\d+$`)) ||
        find(new RegExp(`^finger${f}3${side}end\\d+$`));
      if (joints.length) fingers.push({ id: f, joints, end });
    }
    return { upper, fore, wrist, palm, fingers };
  }

  #snapshotRest() {
    const s = { quat: new Map(), pos: new Map(), local: new Map(), parentQuat: new Map() };
    this.model.updateMatrixWorld(true);
    this.model.traverse((o) => {
      if (!o.isBone) return;
      o.getWorldPosition(_v1);
      o.getWorldQuaternion(_q1);
      s.pos.set(o, _v1.clone());
      s.quat.set(o, _q1.clone());
      s.local.set(o, o.quaternion.clone());
      if (o.parent) {
        o.parent.getWorldQuaternion(_q2);
        s.parentQuat.set(o, _q2.clone());
      }
    });
    this.rest = s;

    // limb metrics
    for (const side of ['L', 'R']) {
      const c = this.chains[side];
      const S = s.pos.get(c.upper);
      const E = s.pos.get(c.fore);
      const W = s.pos.get(c.wrist);
      c.shoulder = S.clone();
      c.elbow = E.clone();
      c.wristPos = W.clone();
      c.l1 = S.distanceTo(E);
      c.l2 = E.distanceTo(W);
      // knuckle centre + palm frame
      const knuckles = new THREE.Vector3();
      let n = 0;
      for (const f of c.fingers) {
        if (f.id === 1) continue;
        knuckles.add(s.pos.get(f.joints[0]));
        n++;
      }
      knuckles.divideScalar(Math.max(1, n));
      c.knuckles = knuckles;
      c.palmCentre = W.clone().lerp(knuckles, 0.55);
      c.fingerDir = knuckles.clone().sub(W).normalize();
    }
  }

  /**
   * Which local axis points out of the palm?
   * Candidate-free test: flexing a finger shortens the wrist->tip distance, so we
   * first find the flexion direction around the knuckle line, then read which body
   * axis (+X or -X of the hand bone) matches the resulting fingertip displacement.
   */
  #detectPalmNormals() {
    this.palmAxis = {};
    for (const side of ['L', 'R']) {
      const c = this.chains[side];
      const W = this.rest.pos.get(c.wrist);
      const mcpA = this.rest.pos.get(c.fingers[1].joints[0]);
      const mcpB = this.rest.pos.get(c.fingers[4].joints[0]);
      const axis = mcpB.clone().sub(mcpA).normalize();
      const probe = (sgn) => {
        let sum = 0;
        const disp = new THREE.Vector3();
        for (const f of c.fingers) {
          const mcp = this.rest.pos.get(f.joints[0]);
          const tip = this.rest.pos.get(f.end || f.joints[f.joints.length - 1]);
          const d = tip.clone().sub(mcp);
          const r = d.clone().applyAxisAngle(axis, sgn * 0.45);
          sum += mcp.clone().add(r).distanceTo(W);
          disp.add(r.sub(d));
        }
        return { sum, disp: disp.normalize() };
      };
      const a = probe(1), b = probe(-1);
      const best = a.sum <= b.sum ? a : b;
      const xWorld = new THREE.Vector3(1, 0, 0).applyQuaternion(this.rest.quat.get(c.wrist));
      const sign = best.disp.dot(xWorld) > 0 ? 1 : -1;
      this.palmAxis[side] = new THREE.Vector3(sign, 0, 0);
      c.flexDirRest = best.disp; // world direction the fingertips travel when flexing
    }
  }

  /** Offset from the wrist bone to the palm centre, expressed in the hand bone's frame. */
  palmLocalOffset(side) {
    const c = this.chains[side];
    if (c.palmLocal) return c.palmLocal;
    const wristQ = this.rest.quat.get(c.wrist);
    c.palmLocal = c.palmCentre.clone().sub(this.rest.pos.get(c.wrist))
      .applyQuaternion(wristQ.clone().invert());
    return c.palmLocal;
  }

  /** Offset from the wrist bone to the knuckle line, expressed in the hand bone's frame. */
  knuckleLocalOffset(side) {
    const c = this.chains[side];
    if (c.knuckleLocal) return c.knuckleLocal;
    const wristQ = this.rest.quat.get(c.wrist);
    c.knuckleLocal = c.knuckles.clone().sub(this.rest.pos.get(c.wrist))
      .applyQuaternion(wristQ.clone().invert());
    return c.knuckleLocal;
  }

  /** Palm normal in rest space for a side. */
  palmNormalRest(side) {
    const c = this.chains[side];
    return this.palmAxis[side].clone().applyQuaternion(this.rest.quat.get(c.wrist)).normalize();
  }

  /** Precomputed per-joint flexion axes (local space) for each finger. */
  flexAxes(side) {
    const c = this.chains[side];
    if (c.axes) return c.axes;
    const pn = this.palmNormalRest(side);
    c.axes = c.fingers.map((f) => {
      const p0 = this.rest.pos.get(f.joints[0]);
      const p1 = this.rest.pos.get(f.joints[1] || f.joints[0]);
      const d1 = p1.clone().sub(p0).normalize();
      let axisW = new THREE.Vector3().crossVectors(d1, pn);
      if (axisW.lengthSq() < 1e-8) axisW = new THREE.Vector3(0, 0, 1);
      axisW.normalize();
      return f.joints.map((b) =>
        axisW.clone().applyQuaternion(this.rest.quat.get(b).clone().invert()).normalize());
    });
    return c.axes;
  }

  /** Curl one side's fingers. curls = {1..5: radians}; also supports splay. */
  applyFingers(side, curls, spread = {}) {
    const c = this.chains[side];
    const axes = this.flexAxes(side);
    c.fingers.forEach((f, fi) => {
      const amount = curls?.[f.id] ?? 0;
      const sp = spread?.[f.id] ?? 0;
      const weights = f.id === 1 ? [0.55, 0.8, 0.7, 0.5] : [0.9, 1.05, 0.85, 0.6];
      f.joints.forEach((b, ji) => {
        const base = this.rest.local.get(b);
        b.quaternion.copy(base);
        if (amount) {
          _q1.setFromAxisAngle(axes[fi][ji], amount * weights[ji] * (ji === 0 ? 1 : 0.85));
          b.quaternion.multiply(_q1);
        }
        if (sp && ji === 0) {
          // splay around the hand's finger axis
          _q1.setFromAxisAngle(new THREE.Vector3(0, 1, 0), sp * (fi - 2.5) * 0.12);
          b.quaternion.multiply(_q1);
        }
      });
      if (f.end) f.end.quaternion.copy(this.rest.local.get(f.end));
    });
  }

  resetPose() {
    this.model.traverse((o) => {
      if (o.isBone && this.rest.local.has(o)) o.quaternion.copy(this.rest.local.get(o));
    });
  }

  /**
   * Solve the arm so the wrist lands on `wristTarget` (rest space) with `poleHint`
   * deciding where the elbow goes, then orient the hand with `handQuat` (rest space).
   */
  solveArm(side, wristTarget, poleHint, handQuat) {
    const c = this.chains[side];
    const S = c.shoulder, E0 = c.elbow, W0 = c.wristPos;
    const l1 = c.l1, l2 = c.l2;

    const toT = _v1.subVectors(wristTarget, S);
    let d = toT.length();
    if (d < 1e-5) return;
    const u = toT.clone().divideScalar(d);
    d = Math.min(Math.max(d, Math.abs(l1 - l2) + 1e-3), l1 + l2 - 1e-3);

    const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));

    // pole direction perpendicular to the target axis
    const p = _v2.subVectors(poleHint, S);
    p.addScaledVector(u, -p.dot(u));
    if (p.lengthSq() < 1e-8) {
      p.set(0, -1, 0).addScaledVector(u, -u.y * -1);
      p.addScaledVector(u, -p.dot(u));
      if (p.lengthSq() < 1e-8) p.set(1, 0, 0);
    }
    p.normalize();

    const E = S.clone().addScaledVector(u, a).addScaledVector(p, h);
    const T = S.clone().addScaledVector(u, d);

    // ---- upper arm
    const d0 = _v3.subVectors(E0, S).normalize().clone();
    const d1 = E.clone().sub(S).normalize();
    _q1.setFromUnitVectors(d0, d1);
    const restWorldUpper = this.rest.quat.get(c.upper);
    const parentQ = this.rest.parentQuat.get(c.upper);
    const worldUpper = _q1.clone().multiply(restWorldUpper);
    c.upper.quaternion.copy(parentQ.clone().invert().multiply(worldUpper));

    // ---- forearm
    const f0 = W0.clone().sub(E0).normalize();
    const f1 = T.clone().sub(E).normalize();
    _q2.setFromUnitVectors(f0, f1);
    const worldFore = _q2.clone().multiply(this.rest.quat.get(c.fore));
    c.fore.quaternion.copy(worldUpper.clone().invert().multiply(worldFore));

    // ---- hand
    if (handQuat) c.wrist.quaternion.copy(worldFore.clone().invert().multiply(handQuat));
    return { E, T };
  }

  setRoot(pos, quat) {
    this.root.position.copy(pos);
    this.root.quaternion.copy(quat);
    this.root.updateMatrixWorld(true);
  }

  update() {
    this.model.updateMatrixWorld(true);
  }

  /** World (rest space) transform of a side's wrist after posing. */
  wristMatrix(side) {
    const c = this.chains[side];
    this.model.updateMatrixWorld(true);
    return c.wrist.matrixWorld.clone();
  }
}

export const AXIS_X = new THREE.Vector3(1, 0, 0);
export const AXIS_Y = new THREE.Vector3(0, 1, 0);
export const AXIS_Z = new THREE.Vector3(0, 0, 1);
export { _m1 };
