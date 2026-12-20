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
    shoulder: 'Arm_1L_02', elbow: 'Arm_2L_03', wrist: 'Hand_1L_04', palm: 'Hand_2L_05',
    fingers: {
      thumb: ['Finger_1_1L_017', 'Finger_1_2L_018', 'Finger_1_3L_019', 'Finger_1_4L_020'],
      index: ['Finger_2_1L_014', 'Finger_2_2L_015', 'Finger_2_3L_016'],
      middle: ['Finger_3_1L_011', 'Finger_3_2L_012', 'Finger_3_3L_013'],
      ring: ['Finger_4_1L_06', 'Finger_4_2L_07', 'Finger_4_3L_08'],
      pinky: ['Finger_5_1L_00', 'Finger_5_2L_09', 'Finger_5_3L_010'],
    },
  },
  R: {
    shoulder: 'Arm_1R_021', elbow: 'Arm_2R_022', wrist: 'Hand_1R_023', palm: 'Hand_2R_024',
    fingers: {
      thumb: ['Finger_1_1R_037', 'Finger_1_2R_038', 'Finger_1_3R_039', 'Finger_1_4R_040'],
      index: ['Finger_2_1R_034', 'Finger_2_2R_035', 'Finger_2_3R_036'],
      middle: ['Finger_3_1R_031', 'Finger_3_2R_032', 'Finger_3_3R_033'],
      ring: ['Finger_4_1R_025', 'Finger_4_2R_026', 'Finger_4_3R_027'],
      pinky: ['Finger_5_1R_028', 'Finger_5_2R_029', 'Finger_5_3R_030'],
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
    const gltf = await loader.loadGLB('free_fps_arms_gameready_-_rigged.glb');
    const src = gltf.scene;
    // Asset: "Free FPS Arms - Game Ready - Rigged" (Sketchfab, CC-BY 4.0) — the
    // SAME chunky arms model the reference scene ak47_arms_scene.glb was built
    // from (md5-verified against the author's Dropbox copy). 52-bone skeleton,
    // two skinned meshes, fingers Finger_1..5 (1=thumb..5=pinky). Rest bones sit
    // at y≈1.2-1.4 (full-body rig origin); the group transform in grip.json
    // brings them into the camera frame, shoulderShift places each shoulder at
    // the reference-scene sleeve entry points. Replaces fps_arms_para.glb
    // (kept in repo for rollback) per the reference-composition directive:
    // the para arms were visibly too small/thin vs GLB/Rust (IMG_1605 complaint).

    const s = this.grip.armsScale;
    this.group.scale.setScalar(s);
    this.group.position.fromArray(this.grip.armsOffset);
    if (this.grip.armsYawDeg) this.group.rotation.y = THREE.MathUtils.degToRad(this.grip.armsYawDeg);

    // Skinned meshes move via bones after IK; their static boundingSphere
    // (bind pose) no longer covers the posed vertices, so the browser GPU
    // pass would cull whole arm meshes. Disable culling — same guarantee
    // the weapon gets. DO NOT touch the skeleton/bind: the loader bind is
    // already correct for this asset (identity mesh node).
    src.updateMatrixWorld(true);
    src.traverse((o) => {
      if (o.isSkinnedMesh) {
        o.frustumCulled = false;
        if (typeof o.normalizeSkinWeights === 'function') o.normalizeSkinWeights();
      }
    });

    this.group.add(src);
    this.group.updateMatrixWorld(true);

    // CPU-skinned static rendering path. The GPU skinning pipeline in this
    // game silently produces off-screen vertices for REAL inverse-bind data
    // (three CI models, probe: identity/bind-to-current variants render,
    // real IBMs do not — see armDebug('probe')). Static meshes render fine,
    // so after every pose() we evaluate LBS on the CPU (4600 verts — cheap)
    // into a cloned static geometry placed directly in vmScene space.
    this._cpuSkinMeshes = [];
    src.traverse((o) => {
      if (!o.isSkinnedMesh) return;
      o.visible = false;                       // GPU path off
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', o.geometry.getAttribute('position').clone());
      geo.setAttribute('normal', o.geometry.getAttribute('normal').clone());
      geo.setAttribute('uv', o.geometry.getAttribute('uv').clone());
      geo.setIndex(o.geometry.getIndex().clone());
      const stat = new THREE.Mesh(geo, o.material);
      stat.name = o.name + '_CPU';
      stat.frustumCulled = false;
      stat.matrixAutoUpdate = false;           // world-space verts, identity matrix
      this.vmScene.add(stat);
      this._cpuSkinMeshes.push({ skinned: o, staticMesh: stat });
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
    this._nameMap = nameMap;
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
        if (!b) throw new Error(`fps_arms_para.glb: ${role} bone not found for side ${side}`);
      }
      // IK segment lengths from the rest pose (world space, includes armsScale).
      // Optional per-side shoulder shift in WORLD meters (build-state world,
      // uniform root transform later rotates it with everything else): the
      // para rig has one shared shoulder offset for both arms; the supporting
      // arm needs its own shoulder further forward/left to hold the handguard
      // with a natural bend. Applied to the bone BEFORE lengths and rest-world
      // capture, so IK directions and the CPU skin follow it.
      const shift = this.grip.shoulderShift?.[side.toLowerCase()];
      if (shift) {
        const worldShift = new THREE.Vector3().fromArray(shift);
        const p = S.parent;
        p.updateWorldMatrix(true, false);
        const ps = new THREE.Vector3(), pq = new THREE.Quaternion(), pv = new THREE.Vector3();
        p.matrixWorld.decompose(pv, pq, ps);
        const localShift = worldShift.clone().applyQuaternion(pq.clone().invert()).divide(ps);
        S.position.add(localShift);
        S.updateWorldMatrix(true, true);
      }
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
    if (this._baked) { this._applyBaked(); return; }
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
    this._cpuSkin();
  }

  /** CPU linear-blend-skinning into the static world-space geometry.
   * boneMatrices (updated by skeleton.update() during the last render) hold
   * boneWorld·boneInverse; with the loader bind (bindMatrix = identity,
   * attached mode) the GPU would draw MW·MW⁻¹·Σ(boneMat·v) = Σ(boneMat·v) —
   * i.e. the same world-space positions computed here. */
  _cpuSkin() {
    if (!this._cpuSkinMeshes) return;
    const bm = new THREE.Matrix4();
    const v = new THREE.Vector3();
    const acc = new THREE.Vector3();
    const tv = new THREE.Vector3();
    const n = new THREE.Vector3();
    const nAcc = new THREE.Vector3();
    const nT = new THREE.Vector3();
    for (const { skinned, staticMesh } of this._cpuSkinMeshes) {
      skinned.skeleton.update();
      const pos = skinned.geometry.getAttribute('position');
      const nor = skinned.geometry.getAttribute('normal');
      const si = skinned.geometry.getAttribute('skinIndex');
      const sw = skinned.geometry.getAttribute('skinWeight');
      const out = staticMesh.geometry.getAttribute('position');
      const outN = staticMesh.geometry.getAttribute('normal');
      const inverses = skinned.skeleton.boneInverses;
      const bones = skinned.skeleton.bones;
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i);
        acc.set(0, 0, 0);
        nAcc.set(0, 0, 0);
        let wsum = 0;
        for (let k = 0; k < 4; k++) {
          const w = sw.getComponent(i, k);
          if (w < 1e-4) continue;
          const bi = si.getComponent(i, k);
          bm.copy(bones[bi].matrixWorld).multiply(inverses[bi]);
          tv.copy(v).applyMatrix4(bm).multiplyScalar(w);
          acc.add(tv);
          nT.copy(n.fromBufferAttribute(nor, i)).applyMatrix4(bm).multiplyScalar(w);
          nAcc.add(nT);
          wsum += w;
        }
        if (wsum > 0) { acc.multiplyScalar(1 / wsum); nAcc.multiplyScalar(1 / wsum); }
        out.setXYZ(i, acc.x, acc.y, acc.z);
        if (nAcc.lengthSq() > 1e-12) nAcc.normalize();
        outN.setXYZ(i, nAcc.x, nAcc.y, nAcc.z);
      }
      out.needsUpdate = true;
      outN.needsUpdate = true;
      staticMesh.geometry.computeBoundingSphere();
    }
  }

  /** Reset to rest pose (used for debug comparisons). */
  resetPose() {
    for (const [b, r] of this.rest) { b.position.copy(r.pos); b.quaternion.copy(r.quat); }
    this.group.updateMatrixWorld(true);
    this._cpuSkin();
  }

  /** Reference-baked pose mode: per-bone local transforms extracted from the
   * author rig of ak47_arms_scene.glb (ICP inverse-skinning fit, see
   * .work/extract_pose.mjs). When set, pose() replays these locals verbatim
   * instead of solving IK — arms reproduce the approved reference composition
   * exactly; IK can be re-enabled on top later for recoil/walk layers. */
  setBakedPose(baked) {
    this._baked = baked || null;
    if (baked) this.opts.ikEnabled = false;
  }

  _applyBaked() {
    for (const [name, bp] of Object.entries(this._baked)) {
      const b = this._nameMap.get(name.replace(/[.\s]/g, ''));
      if (!b || !b.isBone) continue;
      b.position.fromArray(bp.p);
      b.quaternion.fromArray(bp.q);
    }
    this.group.updateMatrixWorld(true);
    this._cpuSkin();
  }
}
