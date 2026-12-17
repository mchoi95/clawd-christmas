import * as THREE from 'three';
import { heightAt, normalAt, centerX, centerDX, halfWidth, lateral, FINISH_S, JUMPS, VILLAGE_S } from './course.js';

export const G = 12;
const V = THREE.Vector3;
const wrapPi = (a) => { a = (a + Math.PI) % (Math.PI * 2); if (a < 0) a += Math.PI * 2; return a - Math.PI; };
const GRABS = { neutral: 'Indy', left: 'Melon', right: 'Method', up: 'Nose Grab', down: 'Stalefish' };

export class Player {
  constructor(terrain) {
    this.terrain = terrain;
    this.pos = new V(); this.vel = new V(); this.n = new V(0, 1, 0); this.nSmooth = new V(0, 1, 0);
    this.events = [];
    this.reset();
  }
  reset(s = 6) {
    const x = centerX(s);
    this.pos.set(x, heightAt(x, -s), -s);
    this.vel.set(0, 0, 0);
    this.yaw = 0; this.yawRate = 0;
    this.grounded = true; this.state = 'ready';
    this.airTime = 0; this.spin = 0; this.flip = 0; this.flipVel = 0; this.grabTime = 0; this.grabName = null;
    this.edge = 0; this.crouch = 0; this.charge = 0; this.crashT = 0; this.invuln = 0;
    this.combo = 0; this.comboTimer = 0; this.score = 0; this.trickChain = [];
    this.maxAirH = 0; this.takeoffY = 0; this.predictedAir = 0;
    this.pitchArmed = false; this.lastHalfSpins = 0;
    this.time = 0; this.finishT = 0;
    this.accel = new V(); this.prevVel = new V();
    this.tumble = new V();
    this.brake = false; this.tuck = false;
    this.presents = 0; this.stars = 0; this.crashes = 0; this.bestAir = 0; this.topSpeed = 0;
    this.lastLandClean = true;
  }
  get s() { return -this.pos.z; }
  get speed() { return Math.hypot(this.vel.x, this.vel.y, this.vel.z); }
  emit(type, data = {}) { this.events.push({ type, ...data }); }

  forward(out = new V()) { return out.set(Math.sin(this.yaw), 0, -Math.cos(this.yaw)); }

  start() { this.state = 'ride'; this.vel.set(0, 0, -9); this.emit('go'); }

  update(dt, inp) {
    const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / steps;
    this.prevVel.copy(this.vel);
    for (let i = 0; i < steps; i++) this.step(h, inp);
    this.accel.copy(this.vel).sub(this.prevVel).divideScalar(Math.max(dt, 1e-4));
    this.time += dt;
    const sp = this.speed; if (sp > this.topSpeed && this.state === 'ride') this.topSpeed = sp;
    inp.jumpReleased = false;
  }

  step(dt, inp) {
    if (this.state === 'ready') { this.crouch = THREE.MathUtils.lerp(this.crouch, 0.3, 0.05); return; }
    if (this.invuln > 0) this.invuln -= dt;
    if (this.comboTimer > 0) { this.comboTimer -= dt; if (this.comboTimer <= 0 && this.combo > 0) { this.emit('comboEnd', { combo: this.combo }); this.combo = 0; } }

    if (this.state === 'crash') return this.stepCrash(dt);
    if (this.state === 'finish') return this.stepFinish(dt, inp);

    if (this.grounded) this.stepGround(dt, inp); else this.stepAir(dt, inp);

    // collisions with trees / rocks
    if (this.invuln <= 0 && this.terrain) {
      const cs = this.terrain.nearColliders(this.pos.x, this.pos.z);
      for (const c of cs) {
        const dx = this.pos.x - c.x, dz = this.pos.z - c.z; const d = Math.hypot(dx, dz);
        if (d < c.r + 0.4 && this.pos.y < c.h + (c.rock ? c.r * 0.8 : 9)) {
          if (this.speed > 7) { this.crashNow('tree', dx / d, dz / d); return; }
          this.pos.x = c.x + dx / d * (c.r + 0.41); this.pos.z = c.z + dz / d * (c.r + 0.41);
        }
      }
    }
    // out of bounds
    const d = lateral(this.pos.x, this.pos.z);
    if (Math.abs(d) > halfWidth(this.s) + 55) this.crashNow('bounds', 0, 0);
    if (this.s > FINISH_S && this.state !== 'finish' && this.state !== 'crash') { this.state = 'finish'; this.finishT = 0; this.emit('finish'); }
  }

  stepGround(dt, inp) {
    const n = normalAt(this.pos.x, this.pos.z, this.n, true, 0.08);
    // surface falling away faster than we follow it (lip / convex edge) -> airborne
    if (this.vel.dot(n) > 0.8 && this.speed > 6) { this.takeOff(); this.stepAir(dt, inp); return; }
    const f = this.forward(new V());
    // board forward projected to tangent plane
    const ft = f.clone().addScaledVector(n, -f.dot(n)).normalize();
    const vt = this.vel.clone().addScaledVector(n, -this.vel.dot(n));
    let speed = vt.length();

    this.tuck = !!inp.tuck && !inp.brake;
    this.brake = !!inp.brake;
    // steering: carving turn rate falls off with speed; tuck reduces control
    const steer = inp.steer || 0;
    const maxRate = (2.6 - Math.min(speed / 38, 1) * 1.15) * (this.tuck ? 0.65 : 1);
    let targetRate = steer * maxRate;
    // soft heading limit: past ~75 deg from the fall line, turning further uphill fades out
    // (so holding the stick traverses / scrubs speed instead of spinning back up the mountain)
    const rel = wrapPi(this.yaw - Math.atan2(centerDX(-this.pos.z), 1));
    if (rel * targetRate > 0) targetRate *= 1 - THREE.MathUtils.smoothstep(Math.abs(rel), 1.15, 1.55);
    else if (Math.abs(rel) > 1.55) targetRate -= Math.sign(rel) * 0.8;
    this.yawRate += (targetRate - this.yawRate) * (1 - Math.exp(-10 * dt));
    this.yaw += this.yawRate * dt;

    // edge lean (visual + audio): lateral accel over g
    const leanT = Math.atan2(speed * this.yawRate, G) * 0.95;
    this.edge += (THREE.MathUtils.clamp(leanT, -0.85, 0.85) - this.edge) * (1 - Math.exp(-12 * dt));

    // carve: slip angle between velocity and board
    if (speed > 0.3) {
      const dir = vt.clone().divideScalar(speed);
      const sign = dir.dot(ft) >= 0 ? 1 : -1; // riding switch is fine
      const bf = ft.clone().multiplyScalar(sign);
      const along = vt.dot(bf);
      const lat = vt.clone().addScaledVector(bf, -along);
      const latMag = lat.length();
      const grip = this.brake ? 3.5 : 9;
      const keep = Math.exp(-grip * dt);
      // lateral slip converts mostly into forward motion when carving (fast!), lost when skidding
      const slip = latMag / Math.max(speed, 0.01);
      // carving redirects momentum (speed kept); skidding/braking bleeds it
      const lossFrac = (1 - keep) * slip * (this.brake ? 1.2 : 0.18);
      const newSpeed = speed * Math.max(0, 1 - lossFrac);
      const newLat = lat.multiplyScalar(keep);
      const nl = newLat.length();
      const newAlong = Math.sign(along || 1) * Math.sqrt(Math.max(0, newSpeed * newSpeed - nl * nl));
      vt.copy(bf).multiplyScalar(newAlong).add(newLat);
      // brake: turn the board across
      if (this.brake) { vt.multiplyScalar(Math.max(0, 1 - 1.6 * dt)); }
    }
    // gravity along slope
    const gt = new V(0, -G, 0); gt.addScaledVector(n, -gt.dot(n));
    vt.addScaledVector(gt, dt);
    // friction + drag
    speed = vt.length();
    const cd = this.tuck ? 0.0017 : 0.0024;
    const fric = 0.022 * G * n.y + cd * speed * speed;
    if (speed > 0.001) vt.multiplyScalar(Math.max(0, speed - fric * dt) / speed);
    if (this.tuck) vt.addScaledVector(ft, 0.6 * dt * Math.sign(vt.dot(ft) || 1));

    this.vel.copy(vt);
    // crouch / ollie charge
    if (inp.jumpHeld) { this.charge = Math.min(1, this.charge + dt / 0.55); }
    this.crouch += ((inp.jumpHeld ? 0.6 + this.charge * 0.4 : this.tuck ? 0.75 : 0.15 + Math.abs(this.edge) * 0.35) - this.crouch) * (1 - Math.exp(-14 * dt));
    let ollie = false;
    if (inp.jumpReleased) {
      ollie = true;
      const pop = 3.2 + this.charge * 2.6;
      this.vel.addScaledVector(n, pop);
      this.emit('ollie', { charge: this.charge });
      this.charge = 0;
    } else if (!inp.jumpHeld) this.charge = 0;

    this.pos.addScaledVector(this.vel, dt);
    // ground resolve
    const hg = heightAt(this.pos.x, this.pos.z);
    if (ollie || this.pos.y > hg + 0.06) {
      if (!ollie) {
        // check if trajectory leaves the ground (terrain falling away)
        this.takeOff();
      } else this.takeOff();
    } else {
      this.pos.y = hg;
      const n2 = normalAt(this.pos.x, this.pos.z, new V(), true, 0.08);
      const vn = this.vel.dot(n2); if (vn < 0) this.vel.addScaledVector(n2, -vn);
    }
    // keep pos glued when slightly above
    if (this.grounded && this.pos.y > hg) this.pos.y = Math.max(hg, this.pos.y - 9 * dt);

    // carve trail + spray events handled by game via edge/speed
    this.nSmooth.lerp(n, 1 - Math.exp(-14 * dt)).normalize();
  }

  takeOff() {
    this.grounded = false;
    this.airTime = 0; this.spin = 0; this.flip = 0; this.flipVel = 0; this.grabTime = 0; this.grabName = null; this.lastHalfSpins = 0;
    this.takeoffY = this.pos.y; this.maxAirH = 0;
    this.pitchArmed = false;
    this.predictedAir = this.predictAirtime();
    this.emit('takeoff', { predicted: this.predictedAir });
  }

  predictAirtime() {
    // march a ballistic arc until it meets the terrain
    const p = this.pos.clone(), v = this.vel.clone();
    const dt = 1 / 30;
    for (let t = 0; t < 8; t += dt) {
      v.y -= G * dt; p.addScaledVector(v, dt);
      if (p.y < heightAt(p.x, p.z)) return t;
    }
    return 8;
  }

  stepAir(dt, inp) {
    this.airTime += dt;
    this.vel.y -= G * dt;
    this.vel.multiplyScalar(1 - 0.0016 * this.speed * dt);
    this.pos.addScaledVector(this.vel, dt);
    const hg = heightAt(this.pos.x, this.pos.z);
    const hAbove = this.pos.y - hg;
    this.maxAirH = Math.max(this.maxAirH, hAbove);
    // time-to-land estimate (flat ground approximation)
    const vy = this.vel.y; const tLand = (vy + Math.sqrt(vy * vy + 2 * G * Math.max(0, hAbove))) / G;

    // spin control
    const steer = inp.steer || 0;
    const targetRate = steer * 7.6;
    this.yawRate += (targetRate - this.yawRate) * (1 - Math.exp(-9 * dt));
    // landing assist: ease toward the nearest aligned heading when not spinning
    const velYaw = Math.atan2(this.vel.x, -this.vel.z);
    const rel = wrapPi(this.yaw - velYaw);
    const nearest = Math.abs(rel) < Math.PI / 2 ? 0 : Math.sign(rel) * Math.PI;
    const err = rel - nearest;
    if (Math.abs(steer) < 0.15) {
      const assist = tLand < 0.6 ? 7 : 2.5;
      this.yawRate += (-err * assist - this.yawRate) * (1 - Math.exp(-6 * dt)) * 0.6;
    }
    this.yaw += this.yawRate * dt;
    this.spin += this.yawRate * dt;
    const halfSpins = Math.floor(Math.abs(this.spin) / Math.PI + 0.25);
    if (halfSpins > this.lastHalfSpins) { this.lastHalfSpins = halfSpins; this.emit('spin180'); }

    // flips (need re-press after takeoff so a held tuck doesn't flip you)
    const pitch = inp.flip || 0;
    if (Math.abs(pitch) < 0.2) this.pitchArmed = true;
    const want = this.pitchArmed ? pitch * 5.8 : 0;
    if (Math.abs(want) > 0.1) this.flipVel += (want - this.flipVel) * (1 - Math.exp(-8 * dt));
    else {
      const fr = wrapPi(this.flip);
      const assist = tLand < 0.7 ? 8 : 3;
      this.flipVel += (-fr * assist - this.flipVel) * (1 - Math.exp(-6 * dt));
    }
    this.flip += this.flipVel * dt;

    // grab
    const grabbing = !!(inp.jumpHeld || inp.grab);
    if (grabbing) {
      this.grabTime += dt;
      if (!this.grabName) {
        const dir = Math.abs(steer) > 0.4 ? (steer < 0 ? 'left' : 'right') : Math.abs(pitch) > 0.4 ? (pitch > 0 ? 'up' : 'down') : 'neutral';
        this.grabName = GRABS[dir];
        this.emit('grab', { name: this.grabName });
      }
    }
    this.grabbing = grabbing;
    this.crouch += ((grabbing ? 0.9 : 0.25) - this.crouch) * (1 - Math.exp(-10 * dt));
    this.edge *= Math.exp(-4 * dt);
    // air: blend visual up-vector toward world up
    this.nSmooth.lerp(new V(0, 1, 0), 1 - Math.exp(-2.5 * dt)).normalize();

    if (this.pos.y <= hg) this.land(hg);
  }

  land(hg) {
    this.pos.y = hg;
    const n = normalAt(this.pos.x, this.pos.z, new V());
    const vn = -this.vel.dot(n);
    const velH = Math.atan2(this.vel.x, -this.vel.z);
    const rel = wrapPi(this.yaw - velH);
    const mis = Math.min(Math.abs(rel), Math.PI - Math.abs(rel));
    const flipRes = Math.abs(wrapPi(this.flip));
    this.grounded = true;
    const air = this.airTime;
    // strip normal velocity
    if (vn > 0) this.vel.addScaledVector(n, vn);
    // hard impacts scrub speed
    const scrub = THREE.MathUtils.clamp((vn - 12) / 60, 0, 0.3);
    this.vel.multiplyScalar(1 - scrub);
    const big = air > 1.3;
    if (air < 0.25) { this.flip = 0; this.flipVel = 0; this.yawRate *= 0.5; this.emit('land', { impact: vn, air, clean: true, tiny: true }); return; }
    if (mis < 0.5 && flipRes < 0.65) {
      // clean
      this.yaw = Math.abs(rel) < Math.PI / 2 ? velH : velH + Math.PI;
      this.yawRate = 0; this.flip = 0; this.flipVel = 0;
      const trick = this.scoreTrick(air);
      this.emit('land', { impact: vn, air, clean: true, big, trick });
      this.lastLandClean = true;
    } else if (mis < 0.95 && flipRes < 1.1) {
      this.yaw = Math.abs(rel) < Math.PI / 2 ? velH : velH + Math.PI;
      this.yawRate = 0; this.flip = 0; this.flipVel = 0;
      this.vel.multiplyScalar(0.72);
      const trick = this.scoreTrick(air, 0.5);
      if (trick) trick.sketchy = true;
      this.emit('land', { impact: vn, air, clean: false, sketchy: true, big, trick });
    } else {
      this.crashNow('land', 0, 0);
    }
    if (air > this.bestAir) this.bestAir = air;
  }

  scoreTrick(air, mul = 1) {
    const deg = Math.round(Math.abs(this.spin) / Math.PI) * 180;
    const parts = [];
    let pts = Math.round(air * 120);
    // count flips from accumulated rotation
    const nf = Math.round(Math.abs(this.flipRot || 0) / (Math.PI * 2));
    if (nf > 0) {
      const name = (this.flipRot > 0 ? 'Frontflip' : 'Backflip');
      parts.push((nf === 2 ? 'Double ' : nf >= 3 ? 'Triple ' : '') + name);
      pts += nf * 900;
    }
    if (deg >= 180) {
      parts.push((this.spin > 0 ? 'Frontside ' : 'Backside ') + deg);
      pts += deg * 2.2;
    }
    if (this.grabTime > 0.25 && this.grabName) {
      parts.push((this.grabTime > 1.0 ? 'Tweaked ' : '') + this.grabName);
      pts += Math.round(this.grabTime * 350);
    }
    if (!parts.length) {
      if (air > 2.4) parts.push('MEGA AIR'); else if (air > 1.5) parts.push('Huge Air'); else if (air > 0.8) parts.push('Big Air'); else return null;
    } else if (air > 2.2) parts.unshift('Massive');
    this.combo = this.comboTimer > 0 ? this.combo + 1 : 1;
    this.comboTimer = 3.0;
    const total = Math.round(pts * mul * this.combo);
    this.score += total;
    return { name: parts.join(' + '), points: total, combo: this.combo, air };
  }

  crashNow(reason, nx, nz) {
    this.state = 'crash'; this.crashT = 0; this.grounded = true; this.crashes++;
    this.combo = 0; this.comboTimer = 0;
    if (reason === 'tree') { this.vel.x = nx * 4; this.vel.z = nz * 4 + this.vel.z * 0.15; this.vel.y = 2; }
    else this.vel.multiplyScalar(0.55);
    this.tumble.set((Math.random() - 0.5) * 8, (Math.random() - 0.5) * 6, 6 + Math.random() * 4);
    this.flip = 0; this.flipVel = 0;
    this.emit('crash', { reason });
  }

  stepCrash(dt) {
    this.crashT += dt;
    // tumble & slide
    this.vel.y -= G * dt;
    this.vel.multiplyScalar(Math.exp(-1.8 * dt));
    this.pos.addScaledVector(this.vel, dt);
    const hg = heightAt(this.pos.x, this.pos.z);
    if (this.pos.y < hg) { this.pos.y = hg; if (this.vel.y < 0) this.vel.y *= -0.3; }
    this.tumble.multiplyScalar(Math.exp(-1.5 * dt));
    if (this.crashT > 1.7) this.recover();
  }

  recover() {
    // respawn on the racing line slightly ahead, facing downhill
    let s = Math.max(10, this.s);
    if (JUMPS.some(j => s > j.lip - j.len - 2 && s < j.lip + 3)) s += 8;
    const d = lateral(this.pos.x, this.pos.z), hw = halfWidth(s);
    const dc = THREE.MathUtils.clamp(d, -hw * 0.6, hw * 0.6);
    const dx = centerDX(s);
    const x = centerX(s) + dc * Math.sqrt(1 + dx * dx);
    this.pos.set(x, heightAt(x, -s), -s);
    this.yaw = Math.atan2(dx, 1);
    this.vel.set(Math.sin(this.yaw), 0, -Math.cos(this.yaw)).multiplyScalar(7);
    const n = normalAt(this.pos.x, this.pos.z, new V());
    this.vel.addScaledVector(n, -this.vel.dot(n)).setLength(7);
    this.state = 'ride'; this.grounded = true; this.invuln = 1.2; this.crashT = 0; this.edge = 0; this.yawRate = 0;
    this.emit('recover');
  }

  stepFinish(dt, inp) {
    this.finishT += dt;
    if (!this.grounded) { this.stepAir(dt, {}); return; }
    // big carve-stop toward the village plaza
    const vs = VILLAGE_S - 20;
    const tx = centerX(vs) - 0, tz = -vs;
    const want = Math.atan2(tx - this.pos.x, -(tz - this.pos.z));
    const sp = this.speed;
    const steer = THREE.MathUtils.clamp(wrapPi(want - this.yaw) * 1.5, -1, 1);
    const stop = this.finishT > 0.6 || this.s > vs - 30;
    this.stepGround(dt, { steer: stop ? 0 : steer, brake: stop, tuck: false });
    if (stop) {
      this.vel.multiplyScalar(Math.exp(-1.4 * dt));
      // turn the board sideways for the hockey stop
      this.yaw += (wrapPi(Math.atan2(this.vel.x, -this.vel.z) + Math.PI / 2 - this.yaw)) * (1 - Math.exp(-5 * dt));
      this.edge += (0.6 * Math.min(1, sp / 10) - this.edge) * (1 - Math.exp(-8 * dt));
    }
  }
}

// flip accumulation hook (flip is wrapped for assist; track the real rotation separately)
const _stepAir = Player.prototype.stepAir;
Player.prototype.stepAir = function (dt, inp) {
  const before = this.flip;
  _stepAir.call(this, dt, inp);
  this.flipRot = (this.airTime <= dt * 1.01 ? 0 : (this.flipRot || 0)) + (this.flip - before);
};

// ----------------------------------------------------------------------------
// Autopilot: rides the racing line, carves S-turns, hits every kicker, does tricks
export class Autopilot {
  constructor(player, opts = {}) {
    this.p = player; this.t = 0; this.weave = opts.weave ?? 1; this.trickPlan = null; this.style = opts.style || 0;
    this.collect = opts.collect ?? true;
    this.items = opts.items || [];
    this.forceTrick = opts.forceTrick || null;
  }
  input(dt) {
    const p = this.p; this.t += dt;
    const inp = { steer: 0, tuck: false, brake: false, jumpHeld: false, jumpReleased: false, flip: 0, grab: false };
    if (p.state !== 'ride') return inp;
    const s = p.s, sp = p.speed;
    if (p.grounded) {
      this.trickPlan = null;
      const look = 10 + sp * 0.55;
      const sa = s + look;
      // aim at kicker centre when one is coming
      const jump = JUMPS.find(j => sa > j.lip - j.len - 45 && s < j.lip + 1);
      let off = 0;
      if (!jump) {
        const hw = halfWidth(sa);
        off = Math.sin(sa / 34 + 0.8) * hw * 0.42 * this.weave;
        // detour for nearby presents
        if (this.collect) {
          let best = null, bd = 1e9;
          for (const it of this.items) {
            if (it.collected || it.type !== 'present') continue;
            const ds = -it.z - s; if (ds < 6 || ds > 45) continue;
            if (ds < bd) { bd = ds; best = it; }
          }
          if (best) { const dsx = centerDX(-best.z); off = (best.x - centerX(-best.z)) / Math.sqrt(1 + dsx * dsx); }
        }
      }
      const tx = centerX(sa) + off * Math.sqrt(1 + centerDX(sa) ** 2), tz = -sa;
      const want = Math.atan2(tx - p.pos.x, -(tz - p.pos.z));
      const velYaw = Math.atan2(p.vel.x, -p.vel.z);
      const err = wrapPi(want - velYaw);
      inp.steer = THREE.MathUtils.clamp(err * 2.0 - p.yawRate * 0.45, -1, 1);
      inp.tuck = Math.abs(err) < 0.05 && sp < 32;
      if (sp > 34 && !jump) { inp.brake = false; inp.tuck = false; }
      // pop off the lip
      if (jump && jump.big && s > j_lipStart(jump) && s < jump.lip) inp.jumpHeld = true;
      if (jump && s > jump.lip - 0.6 && s < jump.lip + 0.5 && this.wasHeld) { inp.jumpReleased = true; inp.jumpHeld = false; }
      this.wasHeld = inp.jumpHeld;
    } else {
      // plan a trick based on predicted hang time
      if (!this.trickPlan) {
        const T = p.predictedAir;
        const r = (Math.floor(s) * 7 + this.style) % 5;
        if (T > 2.6) this.trickPlan = r % 2 ? { spin: 1080 / 180, flip: 0, grab: true } : { spin: 2, flip: -1, grab: true };
        else if (T > 1.9) this.trickPlan = r % 2 ? { spin: 4, flip: 0, grab: true } : { spin: 0, flip: -1, grab: true };
        else if (T > 1.2) this.trickPlan = { spin: r % 2 ? 2 : 3, flip: 0, grab: true };
        else if (T > 1.0) this.trickPlan = { spin: 2, flip: 0, grab: false };
        else this.trickPlan = { spin: 0, flip: 0, grab: false };
        this.trickPlan.dir = (Math.floor(s) % 2) ? 1 : -1;
        if (this.forceTrick && T > 1.2) this.trickPlan = { ...this.forceTrick };
      }
      const tp = this.trickPlan;
      const spinDone = Math.abs(p.spin) >= tp.spin * Math.PI - 0.5;
      if (!spinDone && p.airTime > 0.12) inp.steer = tp.dir;
      const flipDone = Math.abs(p.flipRot || 0) >= Math.abs(tp.flip) * Math.PI * 2 - 0.5;
      if (tp.flip && !flipDone && p.airTime > 0.2) inp.flip = tp.flip;
      if (tp.grab && p.airTime > 0.35 && p.airTime < p.predictedAir - 0.6) inp.grab = true;
    }
    return inp;
  }
}
function j_lipStart(j) { return j.lip - j.len - 8; }
