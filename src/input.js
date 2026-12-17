// Keyboard, touch (dynamic stick left / jump button right) and gamepad
export class Input {
  constructor(el) {
    this.keys = new Set();
    this.state = { steer: 0, tuck: false, brake: false, jumpHeld: false, jumpReleased: false, flip: 0, grab: false };
    this.touch = { stickId: null, ox: 0, oy: 0, x: 0, y: 0, jumpId: null };
    this.isTouch = false;
    this.onAny = null;
    this.smoothSteer = 0;
    addEventListener('keydown', (e) => {
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(e.code)) e.preventDefault();
      if (e.repeat) return;
      this.keys.add(e.code);
      this.onAny && this.onAny('key', e.code);
    });
    addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (e.code === 'Space') this.state.jumpReleased = true;
    });
    addEventListener('blur', () => this.keys.clear());

    const opts = { passive: false };
    el.addEventListener('touchstart', (e) => this.onTouch(e, 'start'), opts);
    el.addEventListener('touchmove', (e) => this.onTouch(e, 'move'), opts);
    el.addEventListener('touchend', (e) => this.onTouch(e, 'end'), opts);
    el.addEventListener('touchcancel', (e) => this.onTouch(e, 'end'), opts);
    this.stickEl = document.getElementById('stick');
    this.knobEl = document.getElementById('knob');
    this.jumpEl = document.getElementById('jumpbtn');
  }

  onTouch(e, kind) {
    e.preventDefault();
    this.isTouch = true;
    document.body.classList.add('touch');
    const W = innerWidth;
    for (const t of e.changedTouches) {
      if (kind === 'start') {
        this.onAny && this.onAny('touch');
        if (t.clientX < W * 0.5 && this.touch.stickId === null) {
          this.touch.stickId = t.identifier; this.touch.ox = this.touch.x = t.clientX; this.touch.oy = this.touch.y = t.clientY;
          if (this.stickEl) { this.stickEl.style.left = t.clientX + 'px'; this.stickEl.style.top = t.clientY + 'px'; this.stickEl.classList.add('active'); }
        } else if (t.clientX >= W * 0.5 && this.touch.jumpId === null) {
          this.touch.jumpId = t.identifier;
          this.jumpEl && this.jumpEl.classList.add('active');
        }
      } else if (kind === 'move') {
        if (t.identifier === this.touch.stickId) {
          this.touch.x = t.clientX; this.touch.y = t.clientY;
          // drag the origin along if the finger runs past the rim (feels natural)
          const R = Math.min(70, W * 0.12);
          const dx = this.touch.x - this.touch.ox, dy = this.touch.y - this.touch.oy;
          const d = Math.hypot(dx, dy);
          if (d > R * 1.3) { const k = (d - R * 1.3) / d; this.touch.ox += dx * k; this.touch.oy += dy * k; if (this.stickEl) { this.stickEl.style.left = this.touch.ox + 'px'; this.stickEl.style.top = this.touch.oy + 'px'; } }
        }
      } else {
        if (t.identifier === this.touch.stickId) { this.touch.stickId = null; this.stickEl && this.stickEl.classList.remove('active'); }
        if (t.identifier === this.touch.jumpId) { this.touch.jumpId = null; this.state.jumpReleased = true; this.jumpEl && this.jumpEl.classList.remove('active'); }
      }
    }
  }

  poll(dt) {
    const k = this.keys, s = this.state;
    let steer = 0, up = 0, down = 0, jump = false, grab = false;
    if (k.has('ArrowLeft') || k.has('KeyA')) steer -= 1;
    if (k.has('ArrowRight') || k.has('KeyD')) steer += 1;
    if (k.has('ArrowUp') || k.has('KeyW')) up = 1;
    if (k.has('ArrowDown') || k.has('KeyS')) down = 1;
    if (k.has('Space')) jump = true;
    if (k.has('ShiftLeft') || k.has('ShiftRight') || k.has('KeyK')) grab = true;
    // keyboard steering is digital: ramp it so carves feel smooth
    const target = steer;
    this.smoothSteer += (target - this.smoothSteer) * (1 - Math.exp(-(target === 0 ? 14 : 7) * dt));
    steer = this.smoothSteer;

    // touch stick
    if (this.touch.stickId !== null) {
      const R = Math.min(70, innerWidth * 0.12);
      let dx = (this.touch.x - this.touch.ox) / R, dy = (this.touch.y - this.touch.oy) / R;
      const m = Math.hypot(dx, dy); if (m > 1) { dx /= m; dy /= m; }
      const dead = 0.12;
      const sx = Math.abs(dx) < dead ? 0 : (dx - Math.sign(dx) * dead) / (1 - dead);
      steer = Math.sign(sx) * Math.pow(Math.abs(sx), 1.25);
      if (dy < -0.55) up = 1; if (dy > 0.55) down = 1;
      if (this.knobEl) this.knobEl.style.transform = `translate(${dx * 42}px, ${dy * 42}px)`;
    } else if (this.knobEl) this.knobEl.style.transform = '';
    if (this.touch.jumpId !== null) jump = true;

    // gamepad
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of pads) {
      if (!p) continue;
      const ax = p.axes[0] || 0, ay = p.axes[1] || 0;
      if (Math.abs(ax) > 0.15) steer = ax;
      if (ay < -0.5 || p.buttons[12]?.pressed) up = 1;
      if (ay > 0.5 || p.buttons[13]?.pressed) down = 1;
      if (p.buttons[14]?.pressed) steer = -1; if (p.buttons[15]?.pressed) steer = 1;
      const a = p.buttons[0]?.pressed;
      if (a) jump = true;
      if (this.padJump && !a) s.jumpReleased = true;
      this.padJump = a;
      if (p.buttons[2]?.pressed || p.buttons[7]?.pressed) grab = true;
      if (p.buttons[9]?.pressed && !this.padStart) this.onAny && this.onAny('key', 'Escape');
      this.padStart = p.buttons[9]?.pressed;
      if (a && !this.padA) this.onAny && this.onAny('pad');
      this.padA = a;
    }

    s.steer = Math.max(-1, Math.min(1, steer));
    s.tuck = up > 0; s.brake = down > 0;
    s.flip = up - down;
    s.jumpHeld = jump; s.grab = grab;
    return s;
  }
}
