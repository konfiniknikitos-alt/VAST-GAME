/**
 * Input — pointer-lock mouse look + keyboard. Exposes normalized state that
 * Player consumes. All listeners are attached to the canvas/document and can
 * be disposed (used by debug camera modes).
 */
export class Input {
  constructor(canvas) {
    this.canvas = canvas;
    this.keys = new Set();
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.fireDown = false;
    this.aimDown = false;
    this.locked = false;
    this.enabled = true;
    this.onLockChange = null;

    // Touch: left half = floating joystick (touchMove), right half = look drag.
    // Buttons (fire/aim/jump/reload) inject into the same keys/fireDown state
    // the keyboard uses, so Player/Weapon need no per-device branches.
    this.isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
    this.touchMove = { x: 0, y: 0 };

    this._bind();
    if (this.isTouch) this._bindTouch();
  }

  _bind() {
    this._onKeyDown = (e) => {
      this.keys.add(e.code);
      if (['Space', 'ContextMenu'].includes(e.code)) e.preventDefault();
    };
    this._onKeyUp = (e) => this.keys.delete(e.code);
    this._onMouseMove = (e) => {
      if (!this.locked || !this.enabled) return;
      this.mouseDX += e.movementX || 0;
      this.mouseDY += e.movementY || 0;
    };
    this._onMouseDown = (e) => {
      if (!this.enabled) return;
      if (e.button === 0) this.fireDown = true;
      if (e.button === 2) this.aimDown = true;
    };
    this._onMouseUp = (e) => {
      if (e.button === 0) this.fireDown = false;
      if (e.button === 2) this.aimDown = false;
    };
    this._onContext = (e) => e.preventDefault();
    this._onLock = () => {
      this.locked = document.pointerLockElement === this.canvas;
      if (this.onLockChange) this.onLockChange(this.locked);
    };

    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('mousemove', this._onMouseMove);
    window.addEventListener('mousedown', this._onMouseDown);
    window.addEventListener('mouseup', this._onMouseUp);
    window.addEventListener('contextmenu', this._onContext);
    document.addEventListener('pointerlockchange', this._onLock);
  }

  requestLock() {
    if (!this.isTouch && !this.locked) this.canvas.requestPointerLock?.();
  }

  isDown(code) { return this.enabled && this.keys.has(code); }

  consumeMouse() {
    const d = { x: this.mouseDX, y: this.mouseDY };
    this.mouseDX = 0; this.mouseDY = 0;
    return d;
  }

  dispose() {
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('mousemove', this._onMouseMove);
    window.removeEventListener('mousedown', this._onMouseDown);
    window.removeEventListener('mouseup', this._onMouseUp);
    window.removeEventListener('contextmenu', this._onContext);
    document.removeEventListener('pointerlockchange', this._onLock);
    this._disposeTouch?.();
  }

  /** Touch controls: floating joystick on the left half, look-drag on the
   * right half, and HUD buttons mapped to keyboard codes. Multi-touch safe
   * (each finger tracked by identifier), no page scroll/zoom (preventDefault). */
  _bindTouch() {
    const joyEl = document.getElementById('joy');
    const knob = document.getElementById('joyknob');
    const R = 58, LOOK_SCALE = 2.4;
    let joyId = null, joyCx = 0, joyCy = 0;
    let lookId = null, lastX = 0, lastY = 0;

    const setJoystick = (x, y) => {
      this.touchMove.x = x; this.touchMove.y = y;
      if (knob) knob.style.transform = `translate(${x * R}px, ${y * R}px)`;
    };
    const showJoy = (px, py) => {
      if (!joyEl) return;
      joyEl.style.left = `${px}px`; joyEl.style.top = `${py}px`;
      joyEl.classList.add('active');
    };
    const hideJoy = () => { if (joyEl) joyEl.classList.remove('active'); setJoystick(0, 0); };

    this._onTouchStart = (e) => {
      if (!this.enabled) return;
      for (const t of e.changedTouches) {
        if (t.clientX < innerWidth * 0.45 && joyId === null) {
          joyId = t.identifier; joyCx = t.clientX; joyCy = t.clientY;
          showJoy(joyCx, joyCy);
        } else if (lookId === null) {
          lookId = t.identifier; lastX = t.clientX; lastY = t.clientY;
        }
      }
      e.preventDefault();
    };
    this._onTouchMove = (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier === joyId) {
          let x = (t.clientX - joyCx) / R, y = (t.clientY - joyCy) / R;
          const len = Math.hypot(x, y);
          if (len > 1) { x /= len; y /= len; }
          setJoystick(x, -y);
        } else if (t.identifier === lookId) {
          this.mouseDX += (t.clientX - lastX) * LOOK_SCALE;
          this.mouseDY += (t.clientY - lastY) * LOOK_SCALE;
          lastX = t.clientX; lastY = t.clientY;
        }
      }
      e.preventDefault();
    };
    this._onTouchEnd = (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier === joyId) { joyId = null; hideJoy(); }
        if (t.identifier === lookId) lookId = null;
      }
    };
    this._disposeTouch = () => {
      this.canvas.removeEventListener('touchstart', this._onTouchStart);
      this.canvas.removeEventListener('touchmove', this._onTouchMove);
      this.canvas.removeEventListener('touchend', this._onTouchEnd);
      this.canvas.removeEventListener('touchcancel', this._onTouchEnd);
    };
    this.canvas.addEventListener('touchstart', this._onTouchStart, { passive: false });
    this.canvas.addEventListener('touchmove', this._onTouchMove, { passive: false });
    this.canvas.addEventListener('touchend', this._onTouchEnd);
    this.canvas.addEventListener('touchcancel', this._onTouchEnd);

    // HUD buttons → same state as keyboard keys.
    const press = (el, down, up) => {
      if (!el) return;
      el.addEventListener('touchstart', (e) => { e.preventDefault(); e.stopPropagation(); down(); }, { passive: false });
      el.addEventListener('touchend', (e) => { e.preventDefault(); e.stopPropagation(); up(); }, { passive: false });
      el.addEventListener('touchcancel', up);
    };
    press(document.getElementById('btnFire'),
      () => { this.fireDown = true; }, () => { this.fireDown = false; });
    press(document.getElementById('btnAim'),
      () => { this.aimDown = !this.aimDown; }, () => {}); // toggle
    press(document.getElementById('btnJump'),
      () => this.keys.add('Space'), () => this.keys.delete('Space'));
    press(document.getElementById('btnReload'),
      () => this.keys.add('KeyR'), () => this.keys.delete('KeyR'));
  }
}
