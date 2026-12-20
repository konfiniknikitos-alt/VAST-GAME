import * as THREE from 'three';

const DEG = Math.PI / 180;

/**
 * Full pose description of the first-person viewmodel.
 * Every transform is expressed in camera-local space: +X right, +Y up, -Z forward.
 */
export function defaultPose() {
  return {
    camera: { fov: 72, pitch: -9.0, yaw: 0.0, exposure: 1.05 },
    gun: { pos: [0.33, -0.06, -0.40], rot: [18, 54, 10], scale: 1, eulerOrder: 'YXZ' },
    arms: { pos: [0.16, -1.58, -0.10], rot: [0, 16, 0], scale: 0.97 },
    right: { pos: [0, 0, 0], rot: [0, 0, 0], curl: 0.36, depth: 0.008, lock: 'knuckle', thumb: 0.25 },
    left: { pos: [0, 0, 0], rot: [0, 0, 0], curl: 0.42, depth: 0.004, lock: 'knuckle', thumb: 0.20 },
    poles: { R: [0.55, -0.65, 0.15], L: [-0.55, -0.65, 0.15] },
    fingers: {
      R: { 1: 1.0, 2: 1.0, 3: 1.0, 4: 1.0, 5: 1.0 },
      L: { 1: 1.0, 2: 1.0, 3: 1.0, 4: 1.0, 5: 1.0 },
    },
    thumb: { R: 0.0, L: 0.0 },
    showLeftArm: false,
    anchorOffsets: {
      gripR: { pos: [0, 0, 0], rot: [0, 0, 0] },
      gripL: { pos: [0, 0, 0], rot: [0, 0, 0] },
    },
    view: { referenceOpacity: 0.45, frame169: true, grid: false, environment: true },
  };
}

const _X = new THREE.Vector3();
const _Z = new THREE.Vector3();
const _m = new THREE.Matrix4();

export class Viewmodel {
  /**
   * @param {object} opts
   * @param {import('./rig.js').ArmsRig} opts.rig
   * @param {THREE.Object3D} opts.gun
   * @param {THREE.PerspectiveCamera} opts.camera
   */
  constructor({ rig, gun, camera }) {
    this.rig = rig;
    this.gun = gun;
    this.camera = camera;
    this.root = new THREE.Group();
    this.root.name = 'viewmodel';
    camera.add(this.root);
    this.root.add(gun);
    this.root.add(rig.root);
    this.anchors = gun.userData.anchors || {};
    gun.updateMatrixWorld(true);
    for (const a of Object.values(this.anchors)) {
      if (a && a.isObject3D) {
        a.updateMatrix();
        a.userData.baseMatrix = a.matrix.clone();
      }
    }
    this.debug = null;
  }

  /** Desired world (viewmodel space) frame for one hand, derived from its grip anchor. */
  handTarget(side, handParams) {
    const anchor = side === 'R' ? this.anchors.gripR : this.anchors.gripL;
    if (!anchor) return null;
    anchor.updateWorldMatrix(true, false);

    const aq = anchor.getWorldQuaternion(new THREE.Quaternion());
    const ap = anchor.getWorldPosition(new THREE.Vector3());

    // Basis built in ANCHOR-LOCAL space: it maps the rig's local hand axes onto the
    // anchor frame, then the anchor's world quaternion is applied on top.
    const s = this.rig.palmAxis[side].x;   // +1 -> palm normal = +X of the hand bone
    const imgX = new THREE.Vector3(-s, 0, 0);        // palm normal -> into the weapon
    const imgY = new THREE.Vector3(0, 0, 1);         // fingers      -> wrap direction
    const imgZ = new THREE.Vector3().crossVectors(imgX, imgY);
    _m.makeBasis(imgX, imgY, imgZ);
    const basisQ = new THREE.Quaternion().setFromRotationMatrix(_m);

    const extra = new THREE.Quaternion().setFromEuler(
      new THREE.Euler((handParams.rot?.[0] || 0) * DEG, (handParams.rot?.[1] || 0) * DEG, (handParams.rot?.[2] || 0) * DEG, 'YXZ'),
    );
    const quat = aq.clone().multiply(extra).multiply(basisQ);

    // ---- knuckle lock: the anchor marks where the knuckle line sits on the weapon,
    // the wrist follows behind it. Stable and anatomically correct for a grip.
    const outward = new THREE.Vector3(1, 0, 0).applyQuaternion(aq);
    const depth = handParams.depth ?? 0.004;
    const contact = ap.clone().addScaledVector(outward, depth);
    const vLocal = (handParams.lock === 'palm')
      ? this.rig.palmLocalOffset(side)
      : this.rig.knuckleLocalOffset(side);
    const wrist = contact.clone().sub(vLocal.clone().applyQuaternion(quat));
    if (handParams.pos) wrist.add(new THREE.Vector3(...handParams.pos).applyQuaternion(aq));
    return { pos: wrist, quat, anchor, contact };
  }

  apply(pose) {
    const { gun, arms } = pose;
    // the viewmodel hangs off the camera, so its world matrices must be current
    this.camera.updateMatrixWorld(true);

    // ---- camera
    if (pose.camera) {
      this.camera.fov = pose.camera.fov;
      this.camera.updateProjectionMatrix();
    }

    // ---- weapon
    this.gun.position.set(...gun.pos);
    this.gun.quaternion.setFromEuler(
      new THREE.Euler(gun.rot[0] * DEG, gun.rot[1] * DEG, gun.rot[2] * DEG, gun.eulerOrder || 'YXZ'),
    );
    this.gun.scale.setScalar(gun.scale ?? 1);

    // ---- anchor nudges (so a user supplied GLB can be re-targeted from the UI)
    if (pose.anchorOffsets) {
      for (const [key, off] of Object.entries(pose.anchorOffsets)) {
        const a = this.anchors[key];
        if (!a || !a.userData || !a.userData.baseMatrix) continue;
        const m = a.userData.baseMatrix.clone().multiply(new THREE.Matrix4().compose(
          new THREE.Vector3(...(off.pos || [0, 0, 0])),
          new THREE.Quaternion().setFromEuler(new THREE.Euler(
            (off.rot?.[0] || 0) * DEG, (off.rot?.[1] || 0) * DEG, (off.rot?.[2] || 0) * DEG, 'YXZ')),
          new THREE.Vector3(1, 1, 1),
        ));
        m.decompose(a.position, a.quaternion, a.scale);
      }
    }
    this.gun.updateMatrixWorld(true);

    // ---- arms root
    this.rig.root.position.set(...arms.pos);
    this.rig.root.quaternion.setFromEuler(
      new THREE.Euler((arms.rot?.[0] || 0) * DEG, (arms.rot?.[1] || 0) * DEG, (arms.rot?.[2] || 0) * DEG, 'YXZ'),
    );
    this.rig.root.scale.setScalar(arms.scale ?? 1);
    this.rig.root.updateMatrixWorld(true);

    // ---- hands
    // world -> viewmodel space -> rest space (rest space = rig root at identity)
    const toVm = new THREE.Matrix4().copy(this.root.matrixWorld).invert();
    const restInv = new THREE.Matrix4().copy(this.rig.root.matrix).invert();
    const toRest = restInv.clone().multiply(toVm);
    const restQ = this.rig.root.getWorldQuaternion(new THREE.Quaternion()).invert();
    const restRot = new THREE.Quaternion().setFromRotationMatrix(restInv);

    // the reference holds the rifle one-handed: collapse the left arm subtree
    const hideL = pose.showLeftArm === false;
    if (this.rig.chains.L?.upper) {
      this.rig.chains.L.upper.scale.setScalar(hideL ? 1e-4 : 1);
      this.rig.chains.L.upper.updateMatrixWorld(true);
    }

    for (const side of ['L', 'R']) {
      if (side === 'L' && hideL) continue;
      const hp = pose[side === 'R' ? 'right' : 'left'];
      const t = this.handTarget(side, hp);
      if (!t) continue;
      const wristRest = t.pos.clone().applyMatrix4(toRest);
      const quatRest = restQ.clone().multiply(t.quat);
      const pole = new THREE.Vector3(...pose.poles[side]).applyMatrix4(toRest);
      this.rig.solveArm(side, wristRest, pole, quatRest);

      // fingers: global curl * per-finger multiplier
      const curls = {};
      const mult = pose.fingers[side] || {};
      for (let f = 1; f <= 5; f++) {
        const base = f === 1 ? 0.55 : 1.0;
        curls[f] = hp.curl * base * (mult[f] ?? 1) * (f === 1 ? (pose.thumb[side] ?? 1) : 1);
      }
      this.rig.applyFingers(side, curls);
    }

    this.rig.update();
  }

  /** Swap the weapon model and rebind the grip anchors. */
  setGun(newGun, anchors) {
    this.root.remove(this.gun);
    this.gun = newGun;
    this.root.add(newGun);
    this.anchors = anchors || newGun.userData.anchors || {};
    newGun.updateMatrixWorld(true);
    for (const a of Object.values(this.anchors)) {
      if (a && a.isObject3D) {
        a.updateMatrix();
        a.userData.baseMatrix = a.matrix.clone();
      }
    }
  }

  /** Screen-space projection of a point in viewmodel space (for the fitter). */
  project(point) {
    return point.clone().project(this.camera);
  }
}

/** Utility: pose euler helpers used by the UI. */
export function deg2rad(d) { return d * DEG; }
