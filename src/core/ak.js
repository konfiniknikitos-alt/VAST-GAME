import * as THREE from 'three';
import { createMaterials } from './materials.js';
import { makeAnchor, makeOBB } from './frames.js';

/**
 * Procedural "corrupted AK" — purple/gold stylised AK-47 matching the reference art.
 * Used as a stand-in until the original `corrupted_ak.glb` is supplied, and as the
 * canonical grip-anchor host for the FP arms.
 *
 * Gun space: +X = right of the weapon, +Y = up, -Z = muzzle direction.
 * Origin     = top-rear corner of the receiver / above the pistol grip boss.
 */
export function buildCorruptedAK({ node = false } = {}) {
  const M = createMaterials({ node });
  const gun = new THREE.Group();
  gun.name = 'CorruptedAK';

  const add = (geo, mat, pos = [0, 0, 0], rot = [0, 0, 0], parent = gun) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(...pos);
    m.rotation.set(...rot);
    m.castShadow = false;
    m.receiveShadow = false;
    parent.add(m);
    return m;
  };
  const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
  const cyl = (rt, rb, h, seg = 20) => new THREE.CylinderGeometry(rt, rb, h, seg);

  // ---------------------------------------------------------------- receiver
  // Main body: rear-top at origin, running forward along -Z.
  const recL = 0.24; // receiver length
  add(box(0.056, 0.072, recL), M.purple, [0, -0.006, -0.10]);
  // raised gold side rails
  for (const sx of [-1, 1]) {
    add(box(0.004, 0.010, recL * 0.92), M.gold, [sx * 0.0295, 0.019, -0.10]);
    add(box(0.004, 0.008, recL * 0.92), M.gold, [sx * 0.0295, -0.036, -0.10]);
    // flat side panel (the big plate that carries the art in the reference)
    add(box(0.003, 0.040, 0.135), M.purpleLight, [sx * 0.0298, -0.010, -0.055]);
    add(box(0.0035, 0.046, 0.145), M.goldDark, [sx * 0.0292, -0.010, -0.055]);
  }

  // dust cover / top ribbed section with gold bands (very visible in the reference)
  add(box(0.05, 0.016, 0.20), M.purpleLight, [0, 0.038, -0.085]);
  for (let i = 0; i < 9; i++) {
    add(new THREE.TorusGeometry(0.019, 0.0022, 6, 14, Math.PI), M.gold,
      [0, 0.036, -0.012 - i * 0.021], [Math.PI / 2, 0, 0]);
  }
  // gold rib rings across the crest
  for (const gz of [-0.045, -0.10, -0.155]) {
    add(box(0.054, 0.0195, 0.006), M.gold, [0, 0.0385, gz]);
  }

  // rear sight block + notch
  add(box(0.046, 0.02, 0.03), M.purple, [0, 0.048, -0.185]);
  add(box(0.05, 0.007, 0.034), M.gold, [0, 0.059, -0.185]);
  add(box(0.008, 0.012, 0.012), M.steel, [-0.011, 0.066, -0.185]);
  add(box(0.008, 0.012, 0.012), M.steel, [0.011, 0.066, -0.185]);

  // charging handle + selector (right side)
  add(cyl(0.011, 0.011, 0.016, 14), M.gold, [0.038, 0.016, -0.075], [0, 0, Math.PI / 2]);
  add(cyl(0.0075, 0.0075, 0.026, 12), M.steel, [0.03, 0.016, -0.075], [0, 0, Math.PI / 2]);
  add(box(0.005, 0.008, 0.10), M.goldDark, [0.0305, -0.012, -0.10], [0.12, 0, 0]);

  // ------------------------------------------------------------- handguard
  // lower handguard
  add(box(0.058, 0.042, 0.135), M.purple, [0, 0.004, -0.275]);
  for (let i = 0; i < 4; i++) {
    add(box(0.062, 0.008, 0.008), M.gold, [0, 0.008, -0.222 - i * 0.032]);
  }
  // upper handguard (gas tube cover)
  add(box(0.05, 0.026, 0.13), M.purpleLight, [0, 0.046, -0.272]);
  for (let i = 0; i < 4; i++) {
    add(box(0.054, 0.03, 0.0075), M.gold, [0, 0.046, -0.225 - i * 0.031]);
  }
  // gas block
  add(box(0.05, 0.05, 0.036), M.purple, [0, 0.03, -0.355]);
  add(box(0.054, 0.008, 0.04), M.gold, [0, 0.053, -0.355]);

  // barrel + gas tube
  const barrel = cyl(0.0105, 0.0105, 0.20, 16);
  add(barrel, M.steel, [0, 0.0235, -0.40], [Math.PI / 2, 0, 0]);
  add(cyl(0.0085, 0.0085, 0.13, 12), M.goldDark, [0, 0.052, -0.30], [Math.PI / 2, 0, 0]);

  // front sight block with protective ears (prominent in the reference)
  add(box(0.042, 0.042, 0.03), M.purple, [0, 0.036, -0.44]);
  add(box(0.006, 0.026, 0.024), M.purple, [-0.017, 0.068, -0.44]);
  add(box(0.006, 0.026, 0.024), M.purple, [0.017, 0.068, -0.44]);
  add(box(0.03, 0.006, 0.024), M.gold, [0, 0.056, -0.44]);
  add(cyl(0.0035, 0.0022, 0.026, 10), M.steel, [0, 0.072, -0.442]);
  // muzzle device
  add(cyl(0.0145, 0.0125, 0.05, 16), M.gold, [0, 0.0235, -0.475], [Math.PI / 2, 0, 0]);
  add(cyl(0.0155, 0.0155, 0.008, 16), M.goldDark, [0, 0.0235, -0.457], [Math.PI / 2, 0, 0]);
  // sling loop
  add(new THREE.TorusGeometry(0.012, 0.003, 6, 12), M.goldDark, [0, -0.01, -0.352], [0, Math.PI / 2, 0]);

  // ---------------------------------------------------------------- magazine
  const mag = new THREE.Group();
  mag.name = 'mag';
  mag.position.set(0, -0.042, -0.062);
  gun.add(mag);
  // curved AK mag approximated by three stacked, progressively rotated blocks
  const seg = [
    { y: -0.03, z: -0.008, rx: 0.10 },
    { y: -0.088, z: -0.026, rx: 0.24 },
    { y: -0.145, z: -0.058, rx: 0.40 },
    { y: -0.19, z: -0.10, rx: 0.56 },
  ];
  seg.forEach((s, i) => {
    add(box(0.046, 0.062, 0.086 - i * 0.004), M.purple, [0, s.y, s.z], [s.rx, 0, 0], mag);
    add(box(0.048, 0.064, 0.006), M.goldDark, [0, s.y, s.z + 0.046 - i * 0.002], [s.rx, 0, 0], mag);
  });
  add(box(0.05, 0.012, 0.08), M.goldDark, [0, -0.215, -0.13], [0.62, 0, 0], mag);

  // "JUST PULL DOWN" decals on both flanks of the mag body
  for (const sx of [-1, 1]) {
    const d = add(new THREE.PlaneGeometry(0.075, 0.075), M.decal,
      [sx * 0.0235, -0.115, -0.042], [0.30, sx * Math.PI / 2, 0], mag);
    d.renderOrder = 2;
  }
  // and the same plate on the receiver flank, like the reference art
  for (const sx of [-1, 1]) {
    const d = add(new THREE.PlaneGeometry(0.085, 0.062), M.decal,
      [sx * 0.0305, -0.008, 0.03], [0, sx * Math.PI / 2, 0]);
    d.renderOrder = 2;
  }

  // ------------------------------------------------------------ grip/bottom
  // pistol grip (tilted back ~20°)
  const gripGroup = new THREE.Group();
  gripGroup.position.set(0, -0.044, 0.028);
  gripGroup.rotation.x = -0.35;
  gun.add(gripGroup);
  add(box(0.032, 0.115, 0.046), M.purpleDark, [0, -0.058, 0], [0, 0, 0], gripGroup);
  add(box(0.034, 0.02, 0.048), M.goldDark, [0, -0.118, 0.004], [0, 0, 0], gripGroup);
  for (let i = 0; i < 4; i++) {
    add(box(0.034, 0.006, 0.048), M.goldDark, [0, -0.03 - i * 0.024, 0], [0, 0, 0], gripGroup);
  }
  add(box(0.036, 0.016, 0.05), M.purple, [0, 0.0, 0], [0, 0, 0], gripGroup);

  // trigger guard + trigger
  add(box(0.012, 0.006, 0.06), M.steel, [0, -0.05, 0.005]);
  add(box(0.012, 0.03, 0.006), M.steel, [0, -0.038, 0.034]);
  add(box(0.006, 0.022, 0.008), M.goldDark, [0, -0.038, -0.004], [0.35, 0, 0]);

  // ------------------------------------------------------------------ stock
  add(box(0.05, 0.062, 0.10), M.purple, [0, -0.004, 0.075]);
  const stockGroup = new THREE.Group();
  stockGroup.position.set(0, -0.006, 0.125);
  stockGroup.rotation.x = -0.10;
  gun.add(stockGroup);
  add(box(0.044, 0.05, 0.16), M.purple, [0, 0, 0.08], [0, 0, 0], stockGroup);
  add(box(0.048, 0.012, 0.16), M.goldDark, [0, 0.024, 0.08], [0, 0, 0], stockGroup);
  add(box(0.048, 0.075, 0.014), M.purpleDark, [0, -0.006, 0.165], [0, 0, 0], stockGroup);
  add(box(0.05, 0.078, 0.006), M.gold, [0, -0.006, 0.173], [0, 0, 0], stockGroup);

  // ---------------------------------------------------------------- anchors
  // Anchor convention (see frames.js):
  //   +X = outward surface normal at the palm contact (gun -> hand)
  //   +Z = direction the fingers wrap towards
  //   +Y = +Z x +X (implied)
  const gripR = makeAnchor(
    'anchor_gripR',
    [0.017, -0.092, 0.030],                       // front-right edge of the pistol grip
    [1, 0, 0],                                     // palm normal: presses in from the right
    [0, 0.30, -0.954],                             // wrist->knuckles: forward, slightly up
    gun,
  );
  const gripL = makeAnchor(
    'anchor_gripL',
    [-0.026, -0.016, -0.262],                     // left-bottom edge of the handguard
    [-0.60, -0.80, 0],                             // palm normal: presses up-right
    [0.80, 0.60, 0],                               // wrist->knuckles: across the guard
    gun,
  );

  const muzzle = new THREE.Object3D();
  muzzle.position.set(0, 0.0235, -0.5);
  gun.add(muzzle);

  // Collision proxies (gun space) for the offline grip fitter.
  gun.userData.colliders = [
    makeOBB([0, -0.0985, 0.0479], [0.016, 0.0575, 0.023], [-0.35, 0, 0]), // pistol grip
    makeOBB([0, 0.004, -0.275], [0.030, 0.021, 0.068]),                 // handguard
    makeOBB([0, -0.006, -0.100], [0.028, 0.036, 0.120]),                // receiver
    makeOBB([0, -0.130, -0.100], [0.024, 0.100, 0.045], [0.30, 0, 0]),  // magazine
  ];

  gun.userData.anchors = { gripR, gripL, muzzle };
  gun.userData.size = new THREE.Vector3(0.06, 0.29, 0.79);
  return gun;
}
