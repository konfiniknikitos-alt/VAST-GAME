import * as THREE from 'three';

/**
 * ArmsController — procedural grip system for the rigged FPS arms model.
 *
 * The weapon is placed first; IK targets are then derived from weapon-local
 * grip anchors (right hand on the pistol grip, left hand on the handguard).
 * Each arm is solved with a two-bone IK (shoulder→elbow→wrist) plus an
 * orientation frame for the wrist so palms wrap the weapon instead of
 * floating near it. Fingers curl procedurally around their rest rotations.
 *
 * All numbers that the GPT review loop / solver tune live in grip.json.
 */

const CHAINS = {
  L: {
    shoulder: 'Arm_1.L_02', elbow: 'Arm_2.L_03', wrist: 'Hand_1.L_04', palm: 'Hand_2.L_05',
    fingers: {
      thumb: ['Finger_1_1.L_017', 'Finger_1_2.L_018', 'Finger_1_3.L_019', 'Finger_1_4.L_020'],
      index: ['Finger_2_1.L_014', 'Finger_2_2.L_015', 'Finger_2_3.L_016'],
      middle: ['Finger_3_1.L_011', 'Finger_3_2.L_012', 'Finger_3_3.L_013'],
      ring: ['Finger_4_1.L_06', 'Finger_4_2.L_07', 'Finger_4_3.L_08'],
      pinky: ['Finger_5_1.L_00', 'Finger_5_2.L_09', 'Finger_5_3.L_010'],
    },
  },
  R: {
    shoulder: 'Arm_1.R_021', elbow: 'Arm_2.R_022', wrist: 'Hand_1.R_023', palm: 'Hand_2.R_024',
    fingers: {
      thumb: ['Finger_1_1.R_037', 'Finger_1_2.R_038', 'Finger_1_3.R_039', 'Finger_1_4.R_040'],
      index: ['Finger_2_1.R_034', 'Finger_2_2.R_035', 'Finger_2_3.R_036'],
      middle: ['Finger_3_1.R_031', 'Finger_3_2.R_032', 'Finger_3_3.R_033'],
      ring: ['Finger_4_1.R_025', 'Finger_4_2.R_026', 'Finger_4_3.R_027'],
      pinky: ['Finger_5_1.R_028', 'Finger_5_2.R_029', 'Finger_5_3.R_030'],
    },
  },
};

// Rest-pose guess of the wrist local frame (refined via review loop):
// palm faces -Y, fingers point -Z, knuckle row along X.
const WRIST_BASIS_FIX = new THREE.Quaternion();

function stripToMeshes(root) {
  // Keep mesh-bearing nodes, their ancestors, AND skeleton bones (with their
  // ancestors) — bones are siblings of the meshes, not parents.
  const keep = new Set();
  const keepChain = (o) => { let n = o; while (n) { keep.add(n); n = n.parent; } };
  root.traverse((o) => {
    if (o.isMesh || o.isSkinnedMesh) {
      keepChain(o);
      if (o.isSkinnedMesh && o.skeleton) {
        for (const b of o.skeleton.bones) keepChain(b);
      }
    }
  });
  const toRemove = [];
  root.traverse((o) => { if (!keep.has(o) && o !== root) toRemove.push(o); });
  for (const o of toRemove) o.parent?.remove(o);
}

function setWorldPosition(bone, wp) {
  // Parent may have been moved earlier in this solve — refresh its world matrix.
  bone.parent.updateWorldMatrix(true, false);
  const inv = bone.parent.matrixWorld.clone().invert();
  bone.position.copy(wp.clone().applyMatrix4(inv));
}

function setWorldQuaternion(bone, qWorld) {
  const pq = bone.parent.getWorldQuaternion(new THREE.Quaternion()).invert();
  bone.quaternion.copy(pq.multiply(qWorld));
}

export class ArmsController {
  /**
   * @param {THREE.Scene} vmScene viewmodel scene the arms group is added to
   * @param {object} grip imported grip.json
   */
  constructor(vmScene, grip) {
    this.vmScene = vmScene;
    this.grip = grip;
    this.group = new THREE.Group();
    this.group.name = 'ArmsGroup';
    vmScene.add(this.group);
    this.bones = null;
    this.rest = new Map();      // bone -> {pos, quat}
    this.lengths = {};          // per side: l1, l2
    this.weapon = null;         // weapon root (inside weaponRoot)
    this.weaponRoot = null;
    this._targetsDirty = true;
    this.debugHelpers = null;
    // Runtime pose overrides (diagnostics / review-driven tuning).
    this.opts = { ikEnabled: true, fingerCurlScale: 1, restPose: false };
  }

  /** Merge runtime pose overrides: {ikEnabled, fingerCurlScale, restPose}. */
  setOpts(patch = {}) {
    for (const k of ['ikEnabled', 'fingerCurlScale', 'restPose']) {
      if (k in patch && patch[k] != null) this.opts[k] = patch[k];
    }
    if (this.opts.restPose) this.resetPose();
  }

  async build(loader) {
    const gltf = await loader.loadGLB('free_fps_arms_gameready_-_rigged.glb');
    const src = gltf.scene;
    stripToMeshes(src);

    const s = this.grip.armsScale;
    this.group.scale.setScalar(s);
    this.group.position.fromArray(this.grip.armsOffset);
    if (this.grip.armsYawDeg) this.group.rotation.y = THREE.MathUtils.degToRad(this.grip.armsYawDeg);

    this.group.add(src);
    src.updateMatrixWorld(true);

    // Remember rest pose for every skinned-mesh-affecting bone.
    const all = [];
    this.group.traverse((o) => { if (o.isBone || o.isSkinnedMesh) all.push(o); });
    for (const b of all) {
      this.rest.set(b, { pos: b.position.clone(), quat: b.quaternion.clone() });
    }

    // GLTFLoader sanitizes node names (dots are stripped: "Arm_1.L_02" →
    // "Arm_1L_02"), so resolve bones through a normalized name map.
    const nameMap = new Map();
    this.group.traverse((o) => {
      if (o.name) nameMap.set(o.name.replace(/[.\s]/g, ''), o);
    });
    const byName = (n) => nameMap.get(n.replace(/[.\s]/g, ''));
    this.bones = {};
    for (const side of ['L', 'R']) {
      const c = CHAINS[side];
      this.bones[side] = {
        shoulder: byName(c.shoulder), elbow: byName(c.elbow), wrist: byName(c.wrist),
        palm: byName(c.palm),
        fingers: Object.fromEntries(Object.entries(c.fingers).map(
          ([k, names]) => [k, names.map(byName)])),
      };
      // IK segment lengths from the rest pose (world space, includes armsScale).
      const S = this.bones[side].shoulder, E = this.bones[side].elbow, W = this.bones[side].wrist;
      S.updateWorldMatrix(true, true);
      const sp = new THREE.Vector3().setFromMatrixPosition(S.matrixWorld);
      const ep = new THREE.Vector3().setFromMatrixPosition(E.matrixWorld);
      const wp = new THREE.Vector3().setFromMatrixPosition(W.matrixWorld);
      this.lengths[side] = { l1: ep.distanceTo(sp), l2: wp.distanceTo(ep) };
    }
    return this;
  }

  /** Weapon root lives in viewmodel; store refs for anchor computation. */
  attachWeapon(weaponRoot, weapon) {
    this.weaponRoot = weaponRoot;
    this.weapon = weapon;
    this._targetsDirty = true;
  }

  markTargetsDirty() { this._targetsDirty = true; }

  /** World-space IK targets derived from the weapon grip anchors. */
  _computeTargets() {
    this.weaponRoot.updateMatrixWorld(true);
    const g = this.grip;
    const mk = (a) => {
      const p = new THREE.Vector3().fromArray(a.pos);
      return { pos: this.weapon.localToWorld(p.clone()), extra: a.extraQuat || [0, 0, 0, 1] };
    };
    this.targetR = mk(g.anchors.right);
    this.targetL = mk(g.anchors.left);
    this._targetsDirty = false;
  }

  /** Weapon-frame axes in world space (muzzle +Z local, up +Y local). */
  _weaponAxes() {
    const q = this.weapon.getWorldQuaternion(new THREE.Quaternion());
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
    return { q, fwd, up, right };
  }

  static _basisQuat(x, y, z) {
    return new THREE.Quaternion().setFromRotationMatrix(
      new THREE.Matrix4().makeBasis(x, y, z));
  }

  _wristQuatR(axes) {
    // Right hand: palm on the RIGHT side of the grip facing LEFT(-X) toward
    // the receiver; fingers wrap the front of the grip downward.
    const { fwd, up, right } = axes;
    const palmNormal = right.clone().multiplyScalar(-0.8).addScaledVector(fwd, 0.2).normalize();
    const fingerDir = fwd.clone().multiplyScalar(0.2).addScaledVector(up, -0.85).normalize();
    const Y = palmNormal.clone().negate();       // back of hand faces camera-right
    const Z = fingerDir.clone().negate();        // +Z opposite of finger direction
    const X = Y.clone().cross(Z).normalize();
    const q = ArmsController._basisQuat(X, Y, Z);
    return q.multiply(new THREE.Quaternion().fromArray(this.targetR.extra));
  }

  _wristQuatL(axes) {
    // Left hand: palm UNDER the handguard facing UP; fingers wrap the far
    // side pointing forward along the guard.
    const { fwd, up } = axes;
    const palmNormal = up.clone().multiplyScalar(0.85).addScaledVector(fwd, 0.3).normalize();
    const fingerDir = fwd.clone().multiplyScalar(0.55).addScaledVector(up, 0.15).normalize();
    const Y = palmNormal.clone().negate();
    const Z = fingerDir.clone().negate();
    const X = Y.clone().cross(Z).normalize();
    const q = ArmsController._basisQuat(X, Y, Z);
    return q.multiply(new THREE.Quaternion().fromArray(this.targetL.extra));
  }

  _solveArm(side, targetPos, wristQuat, poleDir) {
    const { shoulder, elbow, wrist } = this.bones[side];
    const { l1, l2 } = this.lengths[side];
    shoulder.updateWorldMatrix(true, true);
    elbow.updateWorldMatrix(true, true);

    const S = new THREE.Vector3().setFromMatrixPosition(shoulder.matrixWorld);
    const axis = targetPos.clone().sub(S);
    let d = axis.length();
    d = THREE.MathUtils.clamp(d, Math.abs(l1 - l2) + 1e-3, (l1 + l2) * 0.995);
    axis.normalize();

    // Pole vector → elbow bend direction (perpendicularized).
    const perp = poleDir.clone().addScaledVector(axis, -poleDir.dot(axis));
    if (perp.lengthSq() < 1e-6) perp.set(0, 1, 0).addScaledVector(axis, -axis.y);
    perp.normalize();

    const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(l1 * l1 - a * a, 0));
    const E = S.clone().addScaledVector(axis, a).addScaledVector(perp, h);
    const W = S.clone().addScaledVector(axis, d);

    // 1) Elbow first: position + mid-hint orientation (between parent chain
    //    and the wrist frame). Doing this BEFORE the wrist prevents the
    //    forearm rotation from shifting the already-placed wrist.
    setWorldPosition(elbow, E);
    const qParent = elbow.parent.getWorldQuaternion(new THREE.Quaternion());
    elbow.quaternion.copy(qParent).slerp(wristQuat, 0.55);
    elbow.updateWorldMatrix(true, false);

    // 2) Wrist exactly on target (uses the fresh elbow matrix).
    setWorldPosition(wrist, W);
    setWorldQuaternion(wrist, wristQuat);

    elbow.updateMatrixWorld(true);
    wrist.updateMatrixWorld(true);
  }

  _curlFingers(side, amounts, scale = 1) {
    const perPhalanx = [1.0, 0.85, 0.7, 0.5];
    for (const [finger, bones] of Object.entries(this.bones[side].fingers)) {
      const amt = (amounts[finger] ?? 0.4) * scale;
      bones.forEach((b, i) => {
        if (!b) return;
        const rest = this.rest.get(b);
        if (!rest) return;
        b.quaternion.copy(rest.quat);
        const k = amt * (perPhalanx[i] ?? 0.5) * (this.grip.curlSign?.[side] ?? 1);
        const ax = this.grip.curlAxis ?? 'x';
        const q = new THREE.Quaternion().setFromAxisAngle(
          new THREE.Vector3(ax === 'x' ? 1 : 0, ax === 'y' ? 1 : 0, ax === 'z' ? 1 : 0), k);
        b.quaternion.multiply(q);
      });
    }
  }

  /** Full procedural grip pose. Call every frame after weapon transform. */
  pose() {
    if (!this.bones || !this.weapon) return;
    if (this.opts.restPose) { this.resetPose(); return; }
    if (this._targetsDirty) this._computeTargets();
    const axes = this._weaponAxes();

    if (this.opts.ikEnabled) {
      const poleR = new THREE.Vector3().fromArray(this.grip.poleRight).applyQuaternion(axes.q);
      const poleL = new THREE.Vector3().fromArray(this.grip.poleLeft).applyQuaternion(axes.q);
      this._solveArm('R', this.targetR.pos, this._wristQuatR(axes), poleR);
      this._solveArm('L', this.targetL.pos, this._wristQuatL(axes), poleL);
    }

    this._curlFingers('R', this.grip.fingerCurl.right, this.opts.fingerCurlScale);
    this._curlFingers('L', this.grip.fingerCurl.left, this.opts.fingerCurlScale);

    this.group.updateMatrixWorld(true);
  }

  /** Reset to rest pose (used for debug comparisons). */
  resetPose() {
    for (const [b, r] of this.rest) { b.position.copy(r.pos); b.quaternion.copy(r.quat); }
    this.group.updateMatrixWorld(true);
  }
}
