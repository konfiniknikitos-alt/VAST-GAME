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

    // Horizontal-FOV-locked projection: the weapon composition is tuned at
    // 16:9 with baseFov; on ANY window shape we keep tan(vFov/2)*aspect
    // constant, so the weapon occupies the same fraction of screen WIDTH and
    // sits at the same horizontal position — identical framing on iPad,
    // phone, ultrawide (vertical view grows/shrinks with aspect instead).
    this._refFov = 55;          // "reference" vertical FOV at 16:9
    this._aspect = 16 / 9;
    this.baseFov = 55;
    this.aimFov = 40;
    this._updateProjection();
  }

  setAspect(w, h) {
    this._aspect = w / h;
    this._updateProjection();
  }

  /** Reference (16:9) FOV currently in effect — animate THIS, not camera.fov. */
  get refFov() { return this._refFov; }

  setFov(fov) {
    if (Math.abs(this._refFov - fov) > 0.01) {
      this._refFov = fov;
      this._updateProjection();
    }
  }

  _updateProjection() {
    const REF_ASPECT = 16 / 9;
    const tanH = Math.tan((this._refFov * Math.PI) / 360) * REF_ASPECT;
    const aspect = THREE.MathUtils.clamp(this._aspect, 0.9, 3.2);
    let vFov = (2 * Math.atan(tanH / aspect) * 180) / Math.PI;
    vFov = THREE.MathUtils.clamp(vFov, 30, 100);
    if (Math.abs(this.camera.fov - vFov) > 0.01) this.camera.fov = vFov;
    this.camera.aspect = this._aspect;
    this.camera.updateProjectionMatrix();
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
