import * as THREE from 'three';
import { PLAYER, WORLD } from '../core/constants.js';

/**
 * Player — first person controller: WASD, sprint, jump, gravity, ground
 * collision against the analytic terrain, cylinder push-out against tree
 * colliders, head bob. Camera orientation: yaw/pitch with YXZ order.
 */
export class Player {
  constructor(camera, world) {
    this.camera = camera;
    this.world = world;
    this.pos = new THREE.Vector3(0, 0, 8);   // feet position
    this.pos.y = world.getHeight(this.pos.x, this.pos.z);
    this.vel = new THREE.Vector3();
    this.yaw = Math.PI;   // looking toward -Z... start facing world center
    this.pitch = -0.05;
    this.grounded = true;
    this.speed2D = 0;
    this.sprinting = false;
    this.aiming = false;
    this.bobPhase = 0;
    this.bobOffset = 0;
    this.camera.rotation.order = 'YXZ';
    this._wish = new THREE.Vector3();
    this._fwd = new THREE.Vector3();
    this._right = new THREE.Vector3();
    this._n = new THREE.Vector3();
  }

  look(dx, dy) {
    this.yaw -= dx * PLAYER.MOUSE_SENS;
    this.pitch -= dy * PLAYER.MOUSE_SENS;
    const lim = Math.PI / 2 - 0.02;
    this.pitch = THREE.MathUtils.clamp(this.pitch, -lim, lim);
  }

  update(dt, input, weapon) {
    // --- mouse look ---
    const m = input.consumeMouse();
    this.look(m.x, m.y);

    // --- wish direction (camera-relative, projected on ground plane) ---
    // Keyboard + touch joystick axes (touchMove is already normalized).
    const f = ((input.isDown('KeyW') ? 1 : 0) - (input.isDown('KeyS') ? 1 : 0)) + input.touchMove.y;
    const s = ((input.isDown('KeyD') ? 1 : 0) - (input.isDown('KeyA') ? 1 : 0)) + input.touchMove.x;
    this._fwd.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    this._right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));
    this._wish.set(0, 0, 0).addScaledVector(this._fwd, f).addScaledVector(this._right, s);
    const wishing = this._wish.lengthSq() > 0;
    if (wishing) this._wish.normalize();

    this.sprinting = (input.isDown('ShiftLeft') || (input.isTouch && Math.hypot(input.touchMove.x, input.touchMove.y) > 0.92)) && f > 0 && !this.aiming;
    this.aiming = weapon ? weapon.isAiming() : false;

    // --- target speed ---
    let target = PLAYER.WALK_SPEED;
    if (this.sprinting) target = PLAYER.SPRINT_SPEED;
    if (this.aiming) target *= PLAYER.AIM_SPEED_FACTOR;

    // --- horizontal acceleration / friction ---
    const accel = this.grounded ? PLAYER.ACCEL_GROUND : PLAYER.ACCEL_AIR;
    if (wishing) {
      this.vel.x += this._wish.x * target * accel * dt;
      this.vel.z += this._wish.z * target * accel * dt;
    } else if (this.grounded) {
      const damp = Math.max(0, 1 - 10 * dt);
      this.vel.x *= damp; this.vel.z *= damp;
    }
    // clamp horizontal speed
    const hSpeed = Math.hypot(this.vel.x, this.vel.z);
    if (hSpeed > target) {
      const k = target / hSpeed;
      this.vel.x *= k; this.vel.z *= k;
    }

    // --- jump & gravity ---
    if (input.isDown('Space') && this.grounded) {
      this.vel.y = PLAYER.JUMP_VELOCITY;
      this.grounded = false;
    }
    this.vel.y -= PLAYER.GRAVITY * dt;

    // --- integrate ---
    this.pos.addScaledVector(this.vel, dt);

    // --- terrain collision ---
    const ground = this.world.getHeight(this.pos.x, this.pos.z);
    if (this.pos.y <= ground) {
      // follow terrain surface when walking, incl. slopes
      this.pos.y = ground;
      if (this.vel.y < 0) this.vel.y = 0;
      this.grounded = true;
    } else if (this.pos.y > ground + 0.05) {
      this.grounded = false;
    }

    // --- tree colliders: horizontal push-out ---
    for (const c of this.world.getColliders()) {
      const dx = this.pos.x - c.x, dz = this.pos.z - c.z;
      const rr = c.r + PLAYER.RADIUS;
      const d2 = dx * dx + dz * dz;
      if (d2 < rr * rr && d2 > 1e-6) {
        const d = Math.sqrt(d2);
        const push = (rr - d) / d;
        this.pos.x += dx * push;
        this.pos.z += dz * push;
      }
    }

    // --- world bounds (soft clamp) ---
    const dist = Math.hypot(this.pos.x, this.pos.z);
    if (dist > WORLD.BOUNDS) {
      const k = WORLD.BOUNDS / dist;
      this.pos.x *= k; this.pos.z *= k;
    }

    // --- head bob ---
    this.speed2D = Math.hypot(this.vel.x, this.vel.z);
    const speedFactor = THREE.MathUtils.clamp(this.speed2D / PLAYER.SPRINT_SPEED, 0, 1);
    if (this.grounded && this.speed2D > 0.4) {
      this.bobPhase += dt * (6.5 + 4.5 * speedFactor);
      this.bobOffset = Math.sin(this.bobPhase * 2) * 0.022 * (0.4 + 0.6 * speedFactor);
    } else {
      this.bobOffset += (0 - this.bobOffset) * Math.min(1, 8 * dt);
    }

    // --- camera ---
    this.camera.rotation.y = this.yaw;
    this.camera.rotation.x = this.pitch;
    this.camera.position.set(
      this.pos.x,
      this.pos.y + PLAYER.EYE_HEIGHT + this.bobOffset,
      this.pos.z
    );
  }
}
