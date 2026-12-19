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
    shoulder: 'shoulder.L', elbow: 'forearm.L', wrist: 'hand.L', palm: 'palm.01.L',
    fingers: {
      thumb: ['thumb.01.L', 'thumb.02.L', 'thumb.03.L'],
      index: ['f_index.01.L', 'f_index.02.L', 'f_index.03.L'],
      middle: ['f_middle.01.L', 'f_middle.02.L', 'f_middle.03.L'],
      ring: ['f_ring.01.L', 'f_ring.02.L', 'f_ring.03.L'],
      pinky: ['f_pinky.01.L', 'f_pinky.02.L', 'f_pinky.03.L'],
    },
  },
  R: {
    shoulder: 'shoulder.R', elbow: 'forearm.R', wrist: 'hand.R', palm: 'palm.01.R',
    fingers: {
      thumb: ['thumb.01.R', 'thumb.02.R', 'thumb.03.R'],
      index: ['f_index.01.R', 'f_index.02.R', 'f_index.03.R'],
      middle: ['f_middle.01.R', 'f_middle.02.R', 'f_middle.03.R'],
      ring: ['f_ring.01.R', 'f_ring.02.R', 'f_ring.03.R'],
      pinky: ['f_pinky.01.R', 'f_pinky.02.R', 'f_pinky.03.R'],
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
    this.restWorldQuat = {};    // side -> wrist world quat at bind pose
    this.restWorldPos = {};     // side -> {S,E,W} world positions at bind pose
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
    const gltf = await loader.loadGLB('psx_arms_rig.glb');
    const src = gltf.scene;
    // NOTE: no stripToMeshes for this asset — the GLB contains only the arms
    // mesh + its skeleton (+ an inert camera helper). Re-parenting bones into
    // a new hierarchy desynchronizes the load-time boneInverses and was one
    // of the suspected causes of invisible GPU-skinned vertices.

    const s = this.grip.armsScale;
    this.group.scale.setScalar(s);
    this.group.position.fromArray(this.grip.armsOffset);
    if (this.grip.armsYawDeg) this.group.rotation.y = THREE.MathUtils.degToRad(this.grip.armsYawDeg);

    this.group.add(src);
    // CRITICAL: update the FULL world matrices INCLUDING the group transform
    // (armsOffset/armsScale) BEFORE creating the Skeleton/bind below. Bind
    // matrices must match the matrices the renderer will see at draw time —
    // any mismatch displaces GPU-skinned vertices (the historical "blobs").
    this.group.updateMatrixWorld(true);

    // Skinned meshes move via bones after IK; their static boundingSphere
    // (bind pose) no longer covers the posed vertices, so the browser GPU
    // pass culls whole arm meshes (spheres/caps stayed visible instead).
    // Disable culling for skinned meshes — same guarantee the weapon gets.
    src.traverse((o) => {
      if (o.isSkinnedMesh) {
        o.frustumCulled = false;
        // Guard against unnormalized skin weights (GPU garbage blobs).
        if (typeof o.normalizeSkinWeights === 'function') o.normalizeSkinWeights();
        // stripToMeshes re-attaches bones into a new hierarchy, but the
        // skeleton's boneInverses were computed from the ORIGINAL world
        // matrices at load time. GPU skinning then places vertices off-screen
        // (browser showed no arm geometry at all while CPU LBS was fine).
        // Rebuild inverses from the CURRENT world matrices — the same bind
        // GLTFLoader performs at load — so the bind pose matches the
        // post-strip rest pose the IK solver starts from.
        o.skeleton = new THREE.Skeleton(o.skeleton.bones);
        o.bind(o.skeleton, o.matrixWorld);
      }
    });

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
      // No placeholder caps: the PSX rig mesh is closed (sleeved), open-cut
      // spheres would poke through the hand-painted texture.
      // IK segment lengths from the rest pose (world space, includes armsScale).
      const S = this.bones[side].shoulder, E = this.bones[side].elbow, W = this.bones[side].wrist;
      S.updateWorldMatrix(true, true);
      const sp = new THREE.Vector3().setFromMatrixPosition(S.matrixWorld);
      const ep = new THREE.Vector3().setFromMatrixPosition(E.matrixWorld);
      const wp = new THREE.Vector3().setFromMatrixPosition(W.matrixWorld);
      this.lengths[side] = { l1: ep.distanceTo(sp), l2: wp.distanceTo(ep) };
      // World-space bind pose of the chain: wrist quat (orientation base) and
      // joint positions (rotation-only IK directions).
      W.updateWorldMatrix(true, false);
      this.restWorldQuat[side] = W.getWorldQuaternion(new THREE.Quaternion());
      this.restWorldPos[side] = { S: sp.clone(), E: ep.clone(), W: wp.clone() };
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

  /** Wrist orientation = rest(bind) world orientation × small tunable delta.
   * The bind pose of this arms model already holds a rifle, so absolute
   * basis frames over-rotate the wrist bones and LBS stretches hand vertices
   * into "cones". Anchoring to the rest quat keeps skinning coherent; the
   * delta (grip.json wristDeltaDeg, degrees) fine-tunes the wrap. */
  _wristQuat(side) {
    const rest = this.restWorldQuat[side];
    const d = (this.grip.wristDeltaDeg?.[side.toLowerCase()]) || [0, 0, 0];
    const delta = new THREE.Quaternion().setFromEuler(new THREE.Euler(
      THREE.MathUtils.degToRad(d[0]), THREE.MathUtils.degToRad(d[1]), THREE.MathUtils.degToRad(d[2]), 'XYZ'));
    const extra = side === 'R' ? this.targetR.extra : this.targetL.extra;
    return rest.clone().multiply(delta).multiply(new THREE.Quaternion().fromArray(extra));
  }

  /** Rotation-only two-bone IK. Skin rigs must never have bones TRANSLATED —
   * rotating shoulder/elbow around their rest pivots keeps the skinning
   * weights coherent (translating bones stretches tubes into "cones").
   * The law-of-cosines geometry computes target DIRECTIONS; bones are then
   * rotated from their bind directions onto those, with minimal-arc quats
   * (no twist) + a pole hint for the elbow bend plane. */
  _solveArm(side, targetPos, wristQuat, poleDir) {
    const { shoulder, elbow, wrist } = this.bones[side];
    const { l1, l2 } = this.lengths[side];
    const rest = this.restWorldPos[side];
    // Stateless solve: start every pass from the bind pose (accumulating arcs
    // across frames would drift the chain).
    shoulder.quaternion.copy(this.rest.get(shoulder).quat);
    elbow.quaternion.copy(this.rest.get(elbow).quat);
    shoulder.updateWorldMatrix(true, true);

    const S = new THREE.Vector3().setFromMatrixPosition(shoulder.matrixWorld);
    const d1Rest = rest.E.clone().sub(rest.S).normalize();
    const d2Rest = rest.W.clone().sub(rest.E).normalize();

    const axis = targetPos.clone().sub(S);
    const d = THREE.MathUtils.clamp(axis.length(), Math.abs(l1 - l2) + 1e-3, (l1 + l2) * 0.999);
    axis.normalize();

    // Pole → elbow bend direction (perpendicularized against the chain axis).
    const perp = poleDir.clone().addScaledVector(axis, -poleDir.dot(axis));
    if (perp.lengthSq() < 1e-6) perp.set(0, 1, 0).addScaledVector(axis, -axis.y);
    perp.normalize();

    // Law of cosines: elbow joint position (geometric reference for directions).
    const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(l1 * l1 - a * a, 0));
    const dir1 = axis.clone().multiplyScalar(a).addScaledVector(perp, h).normalize(); // S→E
    const E = S.clone().addScaledVector(axis, a).addScaledVector(perp, h);
    const dir2 = targetPos.clone().sub(E).normalize();                                // E→W

    // 1) Shoulder: minimal-arc world rotation d1Rest → dir1, conjugated into
    //    the bone's local space on top of its rest local quat.
    const qShoulderWorld = new THREE.Quaternion().setFromUnitVectors(d1Rest, dir1)
      .multiply(shoulder.getWorldQuaternion(new THREE.Quaternion()));
    const parentWorldQ = shoulder.parent.getWorldQuaternion(new THREE.Quaternion());
    shoulder.quaternion.copy(parentWorldQ.clone().invert().multiply(qShoulderWorld));
    shoulder.updateWorldMatrix(true, false);

    // 2) Elbow: the shoulder arc carries the (still-bind) elbow; the forearm's
    //    world direction is now d2Rest rotated by the SAME shoulder arc.
    //    Minimal arc d2Now → dir2 lands the wrist exactly on the target.
    const qArc1 = new THREE.Quaternion().setFromUnitVectors(d1Rest, dir1);
    const d2Now = d2Rest.clone().applyQuaternion(qArc1);
    const qElbowWorld = new THREE.Quaternion().setFromUnitVectors(d2Now, dir2)
      .multiply(elbow.getWorldQuaternion(new THREE.Quaternion()));
    elbow.updateWorldMatrix(true, false);
    const elbowParentWorldQ = elbow.parent.getWorldQuaternion(new THREE.Quaternion());
    elbow.quaternion.copy(elbowParentWorldQ.clone().invert().multiply(qElbowWorld));
    elbow.updateWorldMatrix(true, false);

    // 3) Wrist: orientation only (rotation is safe), position untouched —
    //    the forearm rotation already lands it on the target.
    const elbowWorldNew = elbow.getWorldQuaternion(new THREE.Quaternion());
    wrist.quaternion.copy(elbowWorldNew.clone().invert().multiply(wristQuat));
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
      this._solveArm('R', this.targetR.pos, this._wristQuat('R'), poleR);
      this._solveArm('L', this.targetL.pos, this._wristQuat('L'), poleL);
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
