import * as THREE from 'three';
import { heightAt } from './course.js';

const ptVert = /* glsl */`
attribute float aSize; attribute vec4 aColor;
varying vec4 vColor;
uniform float uScale;
void main(){
  vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * uScale / max(0.1, -mv.z);
  gl_Position = projectionMatrix * mv;
}`;
const ptFrag = /* glsl */`
varying vec4 vColor;
uniform float uSoft;
void main(){
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  float a = smoothstep(0.5, 0.5 - uSoft, d);
  if (a < 0.01) discard;
  gl_FragColor = vec4(vColor.rgb, vColor.a * a);
}`;

// CPU-simulated point pool
export class ParticlePool {
  constructor(max, { additive = false, soft = 0.45, gravity = -9, drag = 1.5, ground = true } = {}) {
    this.max = max; this.gravity = gravity; this.drag = drag; this.ground = ground;
    this.pos = new Float32Array(max * 3); this.vel = new Float32Array(max * 3);
    this.col = new Float32Array(max * 4); this.size = new Float32Array(max);
    this.life = new Float32Array(max); this.maxLife = new Float32Array(max); this.size0 = new Float32Array(max);
    this.grow = new Float32Array(max); this.alpha0 = new Float32Array(max);
    this.head = 0;
    const g = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage);
    this.aSize = new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.aPos); g.setAttribute('aColor', this.aCol); g.setAttribute('aSize', this.aSize);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: ptVert, fragmentShader: ptFrag, transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { uScale: { value: 400 }, uSoft: { value: soft } },
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.alive = 0;
  }
  emit(x, y, z, vx, vy, vz, { life = 1, size = 0.3, grow = 0, r = 1, g = 1, b = 1, a = 0.9 } = {}) {
    const i = this.head; this.head = (this.head + 1) % this.max;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.life[i] = life; this.maxLife[i] = life; this.size0[i] = size; this.grow[i] = grow; this.alpha0[i] = a;
    this.col[i * 4] = r; this.col[i * 4 + 1] = g; this.col[i * 4 + 2] = b; this.col[i * 4 + 3] = a;
    this.size[i] = size;
  }
  update(dt) {
    const dr = Math.exp(-this.drag * dt);
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) { if (this.size[i] !== 0) { this.size[i] = 0; this.col[i * 4 + 3] = 0; } continue; }
      this.life[i] -= dt;
      const k = Math.max(0, this.life[i] / this.maxLife[i]);
      this.vel[i * 3 + 1] += this.gravity * dt;
      this.vel[i * 3] *= dr; this.vel[i * 3 + 1] *= dr; this.vel[i * 3 + 2] *= dr;
      this.pos[i * 3] += this.vel[i * 3] * dt; this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt; this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      if (this.ground && (i & 3) === 0) {
        const h = heightAt(this.pos[i * 3], this.pos[i * 3 + 2], false);
        if (this.pos[i * 3 + 1] < h) { this.pos[i * 3 + 1] = h; this.vel[i * 3 + 1] *= -0.1; this.vel[i * 3] *= 0.5; this.vel[i * 3 + 2] *= 0.5; }
      }
      this.size[i] = this.size0[i] * (1 + this.grow[i] * (1 - k));
      this.col[i * 4 + 3] = this.alpha0[i] * Math.min(1, k * 2.5) * Math.min(1, (1 - k) * 12 + 0.2);
    }
    this.aPos.needsUpdate = this.aCol.needsUpdate = this.aSize.needsUpdate = true;
  }
  setScale(h) { this.mat.uniforms.uScale.value = h * 0.9; }
  clear() { this.life.fill(0); }
}

// GPU snowfall: a box of flakes that wraps around the camera
export class Snowfall {
  constructor(count = 6000) {
    const g = new THREE.BufferGeometry();
    const p = new Float32Array(count * 3), r = new Float32Array(count);
    for (let i = 0; i < count; i++) { p[i * 3] = Math.random(); p[i * 3 + 1] = Math.random(); p[i * 3 + 2] = Math.random(); r[i] = Math.random(); }
    g.setAttribute('position', new THREE.BufferAttribute(p, 3)); g.setAttribute('aRnd', new THREE.BufferAttribute(r, 1));
    this.uniforms = { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uAmt: { value: 0 }, uWind: { value: new THREE.Vector3() }, uScale: { value: 400 }, uColor: { value: new THREE.Color(1, 1, 1) } };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false,
      vertexShader: `attribute float aRnd; uniform float uTime, uAmt, uScale; uniform vec3 uCam, uWind; varying float vA;
        void main(){
          vec3 box = vec3(60.0, 40.0, 60.0);
          vec3 p = position * box;
          p.y -= uTime * (1.2 + aRnd * 1.3);
          p.x += sin(uTime * (0.6 + aRnd) + aRnd * 30.0) * 1.2;
          p -= uWind * uTime;
          p = mod(p - uCam + box*0.5, box) - box*0.5 + uCam;
          vec4 mv = modelViewMatrix * vec4(p,1.0);
          gl_Position = projectionMatrix * mv;
          vA = step(aRnd, uAmt) * smoothstep(30.0, 4.0, -mv.z) * smoothstep(0.5, 2.5, -mv.z);
          gl_PointSize = (0.022 + aRnd * 0.03) * uScale / max(0.3, -mv.z);
        }`,
      fragmentShader: `uniform vec3 uColor; varying float vA; void main(){ float d = length(gl_PointCoord-0.5); float a = smoothstep(0.5, 0.15, d) * vA; if (a<0.01) discard; gl_FragColor = vec4(uColor, a*0.85); }`,
    });
    this.points = new THREE.Points(g, mat); this.points.frustumCulled = false;
  }
  update(time, cam, amt, windVel, h) {
    this.uniforms.uTime.value = time; this.uniforms.uCam.value.copy(cam); this.uniforms.uAmt.value = amt;
    this.uniforms.uWind.value.copy(windVel); this.uniforms.uScale.value = h * 0.9;
  }
}

// screen-space speed streaks (attached to camera)
export class SpeedLines {
  constructor(n = 70) {
    const pos = new Float32Array(n * 6), alpha = new Float32Array(n * 2);
    this.seeds = [];
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, r = 1.2 + Math.random() * 2.2;
      const x = Math.cos(a) * r, y = Math.sin(a) * r * 0.7;
      this.seeds.push({ x, y, z: -Math.random() * 30, len: 2 + Math.random() * 4, spd: 0.6 + Math.random() * 0.8 });
      alpha[i * 2] = 0; alpha[i * 2 + 1] = 1;
    }
    const g = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.aPos); g.setAttribute('aA', new THREE.BufferAttribute(alpha, 1));
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uOp: { value: 0 } }, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
      vertexShader: `attribute float aA; varying float vA; void main(){ vA = aA; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: `uniform float uOp; varying float vA; void main(){ gl_FragColor = vec4(1.0, 1.0, 1.0, vA * uOp); }`,
    });
    this.lines = new THREE.LineSegments(g, this.mat); this.lines.frustumCulled = false; this.lines.renderOrder = 50;
  }
  update(dt, speed, amount) {
    const p = this.aPos.array;
    this.seeds.forEach((s, i) => {
      s.z += speed * s.spd * dt * 1.6;
      if (s.z > 0) { s.z = -30 - Math.random() * 10; const a = Math.random() * Math.PI * 2, r = 1.3 + Math.random() * 2.2; s.x = Math.cos(a) * r; s.y = Math.sin(a) * r * 0.7; }
      const k = 1 + (-s.z) * 0.06; // spread with depth for perspective
      p[i * 6] = s.x * k; p[i * 6 + 1] = s.y * k; p[i * 6 + 2] = s.z;
      p[i * 6 + 3] = s.x * k; p[i * 6 + 4] = s.y * k; p[i * 6 + 5] = s.z - s.len * (0.5 + speed / 30);
    });
    this.aPos.needsUpdate = true;
    this.mat.uniforms.uOp.value = amount;
  }
}

// carve trail: ribbon of quads laid on the snow behind the board
export class CarveTrail {
  constructor(n = 220) {
    this.n = n; this.head = 0; this.count = 0;
    this.pos = new Float32Array(n * 2 * 3); this.alpha = new Float32Array(n * 2); this.birth = new Float32Array(n);
    const idx = [];
    for (let i = 0; i < n - 1; i++) { const a = i * 2, b = a + 1, c = a + 2, d = a + 3; idx.push(a, c, b, b, c, d); }
    const g = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.aA = new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.aPos); g.setAttribute('aA', this.aA); g.setIndex(idx);
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(0.55, 0.65, 0.85) } }, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      vertexShader: `attribute float aA; varying float vA; void main(){ vA = aA; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
      fragmentShader: `uniform vec3 uColor; varying float vA; void main(){ gl_FragColor = vec4(uColor, vA*0.45); }`,
    });
    this.mesh = new THREE.Mesh(g, this.mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = 1;
    this.last = null; this.broken = true;
  }
  // ordered ring: we shift arrays (n is small)
  add(x, y, z, rx, rz, width, strength) {
    if (this.last && Math.hypot(x - this.last[0], z - this.last[2]) < 0.5) return;
    const p = this.pos, a = this.alpha;
    p.copyWithin(6, 0, (this.n - 1) * 6); a.copyWithin(2, 0, (this.n - 1) * 2);
    p[0] = x + rx * width; p[1] = y + 0.04; p[2] = z + rz * width;
    p[3] = x - rx * width; p[4] = y + 0.04; p[5] = z - rz * width;
    a[0] = a[1] = this.broken ? 0 : strength;
    this.broken = false;
    this.last = [x, y, z];
    this.aPos.needsUpdate = true; this.aA.needsUpdate = true;
  }
  breakTrail() { this.broken = true; this.last = null; }
  fade(dt) {
    const a = this.alpha; const k = Math.exp(-dt * 0.12);
    for (let i = 0; i < a.length; i++) a[i] *= k;
    // tail fade
    for (let i = 0; i < 20; i++) { const f = i / 20; a[a.length - 2 - i * 2] *= f; a[a.length - 1 - i * 2] *= f; }
    this.aA.needsUpdate = true;
  }
  clear() { this.alpha.fill(0); this.aA.needsUpdate = true; this.breakTrail(); }
}

export function emitFirework(pool, x, y, z, rnd = Math.random) {
  const palettes = [[1, 0.3, 0.3], [0.3, 1, 0.45], [1, 0.85, 0.3], [0.4, 0.7, 1], [1, 0.5, 1], [1, 1, 1]];
  const c = palettes[Math.floor(rnd() * palettes.length)];
  const c2 = palettes[Math.floor(rnd() * palettes.length)];
  const n = 140;
  const sp = 12 + rnd() * 8;
  for (let i = 0; i < n; i++) {
    const u = rnd() * 2 - 1, th = rnd() * Math.PI * 2, r = Math.sqrt(1 - u * u);
    const s = sp * (0.85 + rnd() * 0.3);
    const cc = i % 3 === 0 ? c2 : c;
    pool.emit(x, y, z, r * Math.cos(th) * s, u * s, r * Math.sin(th) * s, { life: 1.6 + rnd() * 0.8, size: 0.9, r: cc[0] * 2.2, g: cc[1] * 2.2, b: cc[2] * 2.2, a: 1 });
  }
}
