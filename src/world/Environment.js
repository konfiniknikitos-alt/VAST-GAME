import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { CAMERA } from '../core/constants.js';

/**
 * Day lighting + atmosphere: sky dome, sun with shadows that follow the
 * player, hemisphere bounce, distance fog. Rust-like late-morning look.
 */
export class Environment {
  constructor(scene, renderer) {
    const sky = new Sky();
    sky.scale.setScalar(2000);
    const u = sky.material.uniforms;
    u.turbidity.value = 3.5;
    u.rayleigh.value = 1.3;
    u.mieCoefficient.value = 0.004;
    u.mieDirectionalG.value = 0.85;
    scene.add(sky);

    // Sun direction: elevation ~27°, warm from the south-east.
    const sunDir = new THREE.Vector3().setFromSphericalCoords(
      1, THREE.MathUtils.degToRad(90 - 27), THREE.MathUtils.degToRad(122)
    );
    u.sunPosition.value.copy(sunDir);

    scene.fog = new THREE.Fog(0xa9bfcc, 70, 250);

    const hemi = new THREE.HemisphereLight(0xbdd2e6, 0xa8b48c, 1.3);
    scene.add(hemi);

    this.sun = new THREE.DirectionalLight(0xfff1d6, 3.0);
    this.sun.castShadow = true;
    this.sun.shadow.intensity = 0.6; // Rust-style softer shadows
    this.sun.shadow.mapSize.set(2048, 2048);
    const cam = this.sun.shadow.camera;
    cam.near = 10; cam.far = 220;
    cam.left = -55; cam.right = 55; cam.top = 55; cam.bottom = -55;
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    scene.add(this.sun);
    scene.add(this.sun.target);

    this.sunDir = sunDir;
    this._v = new THREE.Vector3();
  }

  /** Keep the shadow frustum centered on the player. */
  update(playerPos) {
    this._v.copy(playerPos);
    this.sun.position.copy(this._v).addScaledVector(this.sunDir, 90);
    this.sun.target.position.copy(this._v);
    this.sun.target.updateMatrixWorld();
  }
}
