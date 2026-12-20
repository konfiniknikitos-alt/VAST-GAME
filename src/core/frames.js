import * as THREE from 'three';

/**
 * Build an anchor frame from two orthogonal hints.
 *   xDir : outward surface normal (from the weapon towards the hand)
 *   zDir : direction the fingers wrap towards
 * The frame is right handed and orthonormal: +Y = +Z x +X.
 */
export function makeAnchor(name, pos, xDir, zDir, parent) {
  const X = new THREE.Vector3(...xDir).normalize();
  let Z = new THREE.Vector3(...zDir);
  Z.addScaledVector(X, -Z.dot(X));
  Z.normalize();
  const Y = new THREE.Vector3().crossVectors(Z, X).normalize();
  const m = new THREE.Matrix4().makeBasis(X, Y, Z);
  const o = new THREE.Object3D();
  o.name = name;
  o.position.set(...pos);
  o.quaternion.setFromRotationMatrix(m);
  if (parent) parent.add(o);
  return o;
}

/** OBB collider descriptor used for the offline grip fitter. */
export function makeOBB(pos, half, euler = [0, 0, 0]) {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(...pos),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...euler)),
    new THREE.Vector3(1, 1, 1),
  );
  return { matrix: m, inverse: m.clone().invert(), half: new THREE.Vector3(...half) };
}

/** Signed distance from a point (in the OBB parent space) to the OBB surface. */
export function obbDistance(obb, point) {
  const p = point.clone().applyMatrix4(obb.inverse);
  const q = new THREE.Vector3(
    Math.abs(p.x) - obb.half.x,
    Math.abs(p.y) - obb.half.y,
    Math.abs(p.z) - obb.half.z,
  );
  const outside = new THREE.Vector3(Math.max(q.x, 0), Math.max(q.y, 0), Math.max(q.z, 0));
  const inside = Math.min(Math.max(q.x, q.y, q.z), 0);
  return outside.length() + inside;
}
