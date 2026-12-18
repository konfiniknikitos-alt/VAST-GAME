import * as THREE from 'three';
import { WEAPON } from '../core/constants.js';

/**
 * Weapon — state machine (idle/fire/reload/equip/holster) + ammo + hit logic.
 * Pure logic: visuals (viewmodel poses, recoil) are driven by Viewmodel,
 * ballistics are stubbed as visual tracers for now (no enemies yet).
 */
export const WeaponState = {
  IDLE: 'idle',
  FIRE: 'fire',
  RELOAD: 'reload',
  EQUIP: 'equip',
  HOLSTER: 'holster',
};

export class Weapon {
  constructor() {
    this.state = WeaponState.IDLE;
    this.stateTime = 0;
    this.mag = WEAPON.MAG;
    this.reserve = WEAPON.RESERVE;
    this.aiming = false;
    this.fireTimer = 0;
    this.firing = false;
    this.shots = [];            // recent shots for viewmodel recoil
    this.lastShotAt = -10;
    this.onShot = null;
  }

  isAiming() { return this.aiming && this.state === WeaponState.IDLE; }

  canFire() {
    return this.state === WeaponState.IDLE &&
      this.fireTimer <= 0 && this.mag > 0;
  }

  update(dt, input) {
    this.stateTime += dt;
    this.fireTimer -= dt;

    switch (this.state) {
      case WeaponState.EQUIP:
        if (this.stateTime >= WEAPON.EQUIP_TIME) this._setState(WeaponState.IDLE);
        break;
      case WeaponState.HOLSTER:
        if (this.stateTime >= WEAPON.HOLSTER_TIME) this._setState(WeaponState.EQUIP);
        break;
      case WeaponState.RELOAD:
        if (this.stateTime >= WEAPON.RELOAD_TIME) {
          const need = WEAPON.MAG - this.mag;
          const take = Math.min(need, this.reserve);
          this.mag += take;
          this.reserve -= take;
          this._setState(WeaponState.IDLE);
        }
        break;
      case WeaponState.IDLE:
        this.aiming = input.aimDown;
        if (input.fireDown && this.canFire()) this._fire();
        break;
    }
  }

  tryReload() {
    if (this.state === WeaponState.IDLE && this.mag < WEAPON.MAG && this.reserve > 0) {
      this._setState(WeaponState.RELOAD);
    }
  }

  tryHolster() {
    if (this.state === WeaponState.IDLE) this._setState(WeaponState.HOLSTER);
  }

  _setState(s) {
    this.state = s;
    this.stateTime = 0;
  }

  _fire() {
    this.mag--;
    this.fireTimer = 1 / WEAPON.RATE;
    this.lastShotAt = performance.now() / 1000;
    const recoil = { time: 0, strength: 1 };
    this.shots.push(recoil);
    if (this.shots.length > 6) this.shots.shift();
    if (this.onShot) this.onShot();
  }

  /** Recoil envelope 0..1 for the viewmodel (decays ~90ms). */
  recoilLevel(nowSec) {
    let level = 0;
    for (const s of this.shots) {
      const age = nowSec - this.lastShotAt + s.time; // simplified: all shots share lastShotAt timing
      level = Math.max(level, 1);
    }
    const age = nowSec - this.lastShotAt;
    const t = THREE.MathUtils.clamp(age / 0.12, 0, 1);
    return (1 - t) * (1 - t);
  }
}
