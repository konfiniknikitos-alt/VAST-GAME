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
    shoulder: 'Bicep.L', elbow: 'Forearm.L', wrist: 'Palm.L', palm: null,
    fingers: {
      thumb: ['Thumb1.L', 'Thumb2.L', 'Thumb3.L'],
      index: ['Index1.L', 'Index2.L', 'Index3.L'],
      middle: ['Middle1.L', 'Middle2.L', 'Middle3.L'],
      ring: ['Ring1.L', 'Ring2.L', 'Ring3.L'],
      pinky: ['Pinky1.L', 'Pinky2.L', 'Pinky3.L'],
    },
  },
  R: {
    shoulder: 'Bicep.R', elbow: 'Forearm.R', wrist: 'Palm.R', palm: null,
    fingers: {
      thumb: ['Thumb1.R', 'Thumb2.R', 'Thumb3.R'],
      index: ['Index1.R', 'Index2.R', 'Index3.R'],
      middle: ['Middle1.R', 'Middle2.R', 'Middle3.R'],
      ring: ['Ring1.R', 'Ring2.R', 'Ring3.R'],
      pinky: ['Pinky1.R', 'Pinky2.R', 'Pinky3.R'],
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
    const gltf = await loader.loadGLB('fps_arms_rigged.glb');
    const src = gltf.scene;
    // Asset: "FPS arms (rigged only)" by para (opengameart.org, CC0), repacked
    // from the original .blend: rest T-pose, single mesh, 37-bone skeleton
    // (Bicep/Forearm/Palm + 15 finger bones per side), baked skin/fabric
    // textures. Standard glTF layout: mesh node + bone nodes under one root.

    const s = this.grip.armsScale;
    this.group.scale.setScalar(s);
    this.group.position.fromArray(this.grip.armsOffset);
    if (this.grip.armsYawDeg) this.group.rotation.y = THREE.MathUtils.degToRad(this.grip.armsYawDeg);

    // Skinned meshes move via bones after IK; their static boundingSphere
    // (bind pose) no longer covers the posed vertices, so the browser GPU
    // pass culls whole arm meshes (spheres/caps stayed visible instead).
    // Disable culling for skinned meshes — same guarantee the weapon gets.
    // DO NOT touch the skeleton/bind: GLTFLoader already binds the mesh with
    // bindMatrix = mesh world at load (which carries the glTF root scale) and
    // boneInverses = inverse(raw bone worlds). Three.js attached mode then
    // re-derives bindMatrixInverse from the CURRENT mesh world each frame, so
    // the rig renders exactly at group transform × load pose — any manual
    // Skeleton rebuild breaks that invariant (mesh rendered 2.5× too large in
    // raw coordinates: the historical "invisible arms").
    src.updateMatrixWorld(true);
    src.traverse((o) => {
      if (o.isSkinnedMesh) {
        o.frustumCulled = false;
        if (typeof o.normalizeSkinWeights === 'function') o.normalizeSkinWeights();
      }
    });

    this.group.add(src);
    this.group.updateMatrixWorld(true);

    // The glTF has an "Armature" root node carrying scale 1.109 above both the
    // mesh node and the bones. GLTFLoader binds with bindMatrix = identity
    // (mesh node local), so the parent scale enters the three.js skinning
    // formula twice once the bones start posing (boneInverses already absorb
    // it) — vertices hyper-stretch and the mesh lands off-screen. Re-bind the
    // meshes with their ACTUAL world matrix inside the group: the classic
    // bindMatrix = meshWorld invariant (boneM(bind) x BM = meshWorld).
    this.group.traverse((o) => {
      if (o.isSkinnedMesh) {
        o.bind(o.skeleton, o.matrixWorld.clone());
      }
    });
    this.group.updateMatrixWorld(true);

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
    const byName = (n) => (n ? nameMap.get(n.replace(/[.\s]/g, '')) : null);
    this.bones = {};
    for (const side of ['L', 'R']) {
      const c = CHAINS[side];
      this.bones[side] = {
        shoulder: byName(c.shoulder), elbow: byName(c.elbow), wrist: byName(c.wrist),
        palm: byName(c.palm),
        fingers: Object.fromEntries(Object.entries(c.fingers).map(
          ([k, names]) => [k, names.map(byName)])),
      };
      // Missing-bone guard: fail loudly if a chain bone is not found instead
      // of running IK into undefined bones (Council review recommendation).
      const S = this.bones[side].shoulder, E = this.bones[side].elbow, W = this.bones[side].wrist;
      for (const [role, b] of [['shoulder', S], ['elbow', E], ['wrist', W]]) {
        if (!b) throw new Error(`fps_arms_rigged.glb: ${role} bone not found for side ${side}`);
      }
      // IK segment lengths from the rest pose (world space, includes armsScale).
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

  /** Wrist orientation.
   * 'basis' mode (preferred): the wrist world quat is built from explicit
   * grip.json wristBasis[side] vectors given in WEAPON-LOCAL space:
   *   fingers — direction the extended fingers leave the knuckles,
   *   normal  — palm-facing direction (= finger curl side, maps to the
   *             Palm bone local +Z for both hands of this rig),
   *   third axis (bone local X) = fingers × normal (pinky side for R,
   *   thumb side for L — measured on the rig rest pose in Blender).
   * 'rest' mode: bind-pose world quat × small wristDeltaDeg tune. */
  _wristQuat(side) {
    const wb = this.grip.wristBasis?.[side === 'R' ? 'right' : 'left'];
    const extra = side === 'R' ? this.targetR.extra : this.targetL.extra;
    if (wb && wb.fingers && wb.normal) {
      const axes = this._weaponAxes();
      const f = new THREE.Vector3().fromArray(wb.fingers).normalize();
      const n = new THREE.Vector3().fromArray(wb.normal).normalize();
      const x = new THREE.Vector3().crossVectors(f, n).normalize();
      const n2 = new THREE.Vector3().crossVectors(x, f).normalize();
      const qBasis = ArmsController._basisQuat(x, f, n2);
      const delta = new THREE.Quaternion().setFromEuler(new THREE.Euler(
        THREE.MathUtils.degToRad(wb.deltaDeg?.[0] || 0),
        THREE.MathUtils.degToRad(wb.deltaDeg?.[1] || 0),
        THREE.MathUtils.degToRad(wb.deltaDeg?.[2] || 0), 'XYZ'));
      return axes.q.clone().multiply(qBasis).multiply(delta)
        .multiply(new THREE.Quaternion().fromArray(extra));
    }
    const rest = this.restWorldQuat[side];
    const d = (this.grip.wristDeltaDeg?.[side.toLowerCase()]) || [0, 0, 0];
    const delta = new THREE.Quaternion().setFromEuler(new THREE.Euler(
      THREE.MathUtils.degToRad(d[0]), THREE.MathUtils.degToRad(d[1]), THREE.MathUtils.degToRad(d[2]), 'XYZ'));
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
