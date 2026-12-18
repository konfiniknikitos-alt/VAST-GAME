import * as THREE from 'three';

/**
 * Viewmodel — separate render scene with its own camera/FOV so the arms and
 * weapon keep correct proportions and never clip into world geometry.
 *
 * Render order: world (main camera) -> depth cleared -> viewmodel (vm camera).
 */
export class Viewmodel {
  constructor(mainCamera) {
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(55, 1, 0.01, 6);

    this.root = new THREE.Group();     // global Rust-style offset/rotation
    this.weaponRoot = new THREE.Group(); // weapon + arms attach
    this.root.add(this.weaponRoot);
    this.scene.add(this.root);

    // Lights (viewmodel scene is lit independently).
    const hemi = new THREE.HemisphereLight(0xbdd2e6, 0x54492e, 1.1);
    this.scene.add(hemi);
    this.sun = new THREE.DirectionalLight(0xfff1d6, 2.4);
    this.sun.position.set(0.6, 1.2, 0.4);
    this.scene.add(this.sun);
    const fill = new THREE.DirectionalLight(0x9fb4d0, 0.5);
    fill.position.set(-0.7, 0.3, -0.6);
    this.scene.add(fill);

    this._aspect = 1;
    this.baseFov = 55;
    this.aimFov = 40;
  }

  setAspect(w, h) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  setFov(fov) {
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }

  /** Renders after the world pass with cleared depth. */
  render(renderer, mainCamera) {
    this.camera.position.set(0, 0, 0);
    this.camera.quaternion.identity();
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(this.scene, this.camera);
    renderer.autoClear = true;
  }
}
