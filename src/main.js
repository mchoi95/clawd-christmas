import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { heightAt, normalAt, centerX, centerDX, halfWidth, todAt, SECTIONS, sectionIndex, FINISH_S, COURSE_LEN, VILLAGE_S, JUMPS, lateral, mulberry32 } from './course.js';
import { Sky, palette } from './sky.js';
import { Terrain, makeMountainRing } from './terrain.js';
import { Props } from './props.js';
import { Village } from './village.js';
import { Clawd } from './clawd.js';
import { Player, Autopilot, G } from './player.js';
import { ParticlePool, Snowfall, SpeedLines, CarveTrail, emitFirework } from './particles.js';
import { Input } from './input.js';
import { AudioEngine } from './audio/engine.js';
import { BAR, STEP } from './audio/music.js';

const params = new URLSearchParams(location.search);
const coarse = matchMedia('(pointer: coarse)').matches;
if (coarse) document.body.classList.add('coarse');
let quality = params.get('q') || (coarse ? 'medium' : 'high');
const CAPTURE = params.has('capture');
const AUTOPLAY = params.has('autoplay');
const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------- renderer
const canvas = $('game');
const usePost = quality !== 'low';
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !usePost, powerPreference: 'high-performance', stencil: false, preserveDrawingBuffer: CAPTURE });
const maxDpr = quality === 'high' ? 2 : quality === 'medium' ? 1.5 : 1;
let pixelRatio = Math.min(devicePixelRatio || 1, maxDpr);
renderer.setPixelRatio(pixelRatio);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;
const shadows = quality !== 'low';
renderer.shadowMap.enabled = shadows;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xd6ecff, 200, 1500);
const camera = new THREE.PerspectiveCamera(65, innerWidth / innerHeight, 0.1, 7000);
scene.add(camera);

const hemi = new THREE.HemisphereLight(0xbfe0ff, 0x9fb3c8, 1.0); scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffffff, 3);
sun.castShadow = shadows;
sun.shadow.mapSize.set(quality === 'high' ? 2048 : 1024, quality === 'high' ? 2048 : 1024);
const SH = 32;
Object.assign(sun.shadow.camera, { left: -SH, right: SH, top: SH, bottom: -SH, near: 1, far: 400 });
sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.05;
scene.add(sun); scene.add(sun.target);

let composer = null, bloom = null;
if (usePost) {
  const rt = new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: quality === 'high' ? 4 : 0 });
  composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), 0.55, 0.6, 0.9);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
}

// ---------------------------------------------------------------- world
const sky = new Sky(quality); scene.add(sky.mesh);
const ring = makeMountainRing(); scene.add(ring);
const terrain = new Terrain(scene, quality, shadows);
const props = new Props(scene, shadows);
const village = new Village(scene, shadows);
props.makeBulbs(village.eaveBulbs, 0.1);
props.makeBulbs(village.treeBulbs, 0.2);
const clawd = new Clawd(shadows); scene.add(clawd.root);
const player = new Player(terrain);
let autopilot = new Autopilot(player, { items: props.items });

const spray = new ParticlePool(quality === 'low' ? 700 : 1600, { soft: 0.5, gravity: -7, drag: 1.4 });
const sparks = new ParticlePool(1600, { additive: true, soft: 0.5, gravity: -3.5, drag: 0.9, ground: false });
const smoke = new ParticlePool(500, { soft: 0.5, gravity: 0.5, drag: 0.6, ground: false });
const snowfall = new Snowfall(quality === 'low' ? 2500 : 6000);
const speedLines = new SpeedLines(); camera.add(speedLines.lines);
const trail = new CarveTrail();
scene.add(spray.points, sparks.points, smoke.points, snowfall.points, trail.mesh);

const input = new Input(canvas);

// ---------------------------------------------------------------- audio
let audio = null; let audioReady = false; let muted = localStorage.getItem('clawd-muted') === '1';
function createAudio() {
  if (audio) return audio;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    const ctx = new AC({ latencyHint: 'interactive' });
    audio = new AudioEngine(ctx);
    audio.master.gain.value = muted ? 0 : 0.9;
  } catch (e) { console.warn('audio unavailable', e); audio = null; }
  return audio;
}
function unlockAudio() {
  if (!audio) return;
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) {}
  if (audio.ctx.state !== 'running') audio.ctx.resume();
  if (!audio.loopsStarted) audio.startLoops();
  if (!audio.music.playing && audioReady) audio.startMusic(state === 'title' ? 'title' : 'summit');
}

// ---------------------------------------------------------------- state
let state = 'loading';
let raceTime = 0, timeScale = 1, worldTime = 0, todSmooth = 0;
let collected = { present: 0, star: 0 };
let bestTrick = null;
let lastSection = -1;
let finishAt = 0, resultsShown = false;
let bigJump = null;
let fireworks = [];
let nextFirework = 0;
let countdown = null;
const pal = {};
const sunDir = new THREE.Vector3();
const moonDir = new THREE.Vector3(0.38, 0.55, -0.74).normalize();
const totalPresents = props.items.filter(i => i.type === 'present').length;
const totalStars = props.items.filter(i => i.type === 'star').length;

// ---------------------------------------------------------------- camera rig
const cam = {
  pos: new THREE.Vector3(0, 5, 12), look: new THREE.Vector3(), vel: new THREE.Vector3(),
  shake: 0, fov: 65, roll: 0, mode: 'chase', orbit: 0, swing: 0, cine: null,
  rel: new THREE.Vector3(0, 2, 6), relLook: new THREE.Vector3(0, 1, -4), snapChase: true,
};
function updateCamera(dt, realDt) {
  const p = player.pos;
  const sp = player.speed;
  let desired = new THREE.Vector3(), look = new THREE.Vector3(), tmpV = new THREE.Vector3(), tmpV2 = new THREE.Vector3();
  const vdir = new THREE.Vector3(player.vel.x, 0, player.vel.z);
  if (vdir.lengthSq() < 0.5) vdir.set(Math.sin(player.yaw), 0, -Math.cos(player.yaw));
  vdir.normalize();
  const aspect = innerWidth / innerHeight;
  const portrait = aspect < 1;
  let fov = 57 + Math.min(sp, 40) * 0.36;

  if (cam.cine) {
    // scripted camera (trailer/automation)
    const c = cam.cine;
    const right = new THREE.Vector3(-vdir.z, 0, vdir.x);
    if (c.type === 'orbit') {
      const a = c.angle + (c.spin || 0) * worldTime;
      desired.copy(p).addScaledVector(vdir, Math.cos(a) * c.dist).addScaledVector(right, Math.sin(a) * c.dist); desired.y += c.height;
      look.copy(p); look.y += c.lookY ?? 0.8;
    } else if (c.type === 'fixed') {
      desired.copy(c.pos); look.copy(p); look.y += 0.8;
    } else if (c.type === 'side') {
      desired.copy(p).addScaledVector(right, c.dist).addScaledVector(vdir, c.ahead || 0); desired.y += c.height;
      look.copy(p).addScaledVector(vdir, c.lead || 2); look.y += 0.8;
    } else if (c.type === 'front') {
      desired.copy(p).addScaledVector(vdir, c.dist).addScaledVector(right, c.offset || 0); desired.y += c.height;
      look.copy(p); look.y += 0.7;
    } else if (c.type === 'low') {
      desired.copy(p).addScaledVector(vdir, -c.dist).addScaledVector(right, c.offset || 0); desired.y = Math.max(heightAt(desired.x, desired.z) + 0.35, desired.y);
      desired.y = heightAt(desired.x, desired.z) + c.height;
      look.copy(p).addScaledVector(vdir, 6); look.y += 1.5;
    } else if (c.type === 'drone') {
      desired.copy(c.pos); look.copy(c.look || p);
    }
    fov = c.fov || fov;
    const k = c.snap ? 1 : 1 - Math.exp(-(c.stiff || 8) * realDt);
    const kl = c.snap ? 1 : 1 - Math.exp(-(c.stiff || 8) * 1.5 * realDt);
    if (c.type === 'drone' || c.type === 'fixed') { cam.pos.lerp(desired, k); cam.look.lerp(look, kl); }
    else {
      // smooth the offset relative to Clawd, so fast motion never drags the camera behind
      if (c.snap) { cam.rel.copy(desired).sub(p); cam.relLook.copy(look).sub(p); }
      cam.rel.lerp(desired.sub(p), k); cam.relLook.lerp(look.sub(p), kl);
      cam.pos.copy(p).add(cam.rel); cam.look.copy(p).add(cam.relLook);
    }
    c.snap = false;
  } else if (state === 'title' || state === 'loading') {
    // downhill of Clawd looking back up at the summit: face, START banner, blue sky
    const a = 0.75 + Math.sin(worldTime * 0.13) * 0.4;
    const r = portrait ? 6.8 : 6.2;
    desired.set(p.x + Math.sin(a) * r, p.y + 1.25, p.z - Math.cos(a) * r);
    look.set(p.x, p.y + (portrait ? 1.5 : 1.0), p.z);
    if (!portrait && innerHeight < 560 && innerWidth / innerHeight > 1.6) {
      // short landscape phone: the logo sits on the left, so frame Clawd in the right third
      const fwd = tmpV.copy(look).sub(desired).normalize();
      const side = tmpV2.set(-fwd.z, 0, fwd.x).normalize();
      look.addScaledVector(side, -1.9); desired.addScaledVector(side, -0.6);
    }
    cam.pos.lerp(desired, 1 - Math.exp(-3 * realDt)); cam.look.lerp(look, 1 - Math.exp(-3 * realDt));
    fov = portrait ? 72 : 50;
  } else if (state === 'results' || (state === 'ride' && player.state === 'finish' && player.finishT > 2.2)) {
    const a = worldTime * 0.1;
    desired.set(p.x + Math.sin(a) * 9, p.y + 3.2, p.z + Math.cos(a) * 9);
    look.set(p.x, p.y + 1.6, p.z);
    cam.pos.lerp(desired, 1 - Math.exp(-1.5 * realDt)); cam.look.lerp(look, 1 - Math.exp(-2 * realDt));
    fov = portrait ? 75 : 58;
  } else {
    const air = !player.grounded && player.state !== 'crash';
    let dist = 4.3 + Math.min(sp, 40) * 0.045 + (portrait ? 1.8 : 0);
    let height = 1.75 + Math.min(sp, 40) * 0.014 + (portrait ? 0.6 : 0);
    // big-air cinematic swing: drift to the side and pull back
    const swingT = bigJump ? THREE.MathUtils.smoothstep(player.airTime, 0.15, 0.9) * (1 - THREE.MathUtils.smoothstep(player.airTime, bigJump.T - 1.0, bigJump.T - 0.25)) : 0;
    cam.swing += (swingT - cam.swing) * (1 - Math.exp(-4 * realDt));
    if (air) { dist += 0.9 + cam.swing * 1.6; height += 0.15 + cam.swing * 0.3; }
    const right = new THREE.Vector3(-vdir.z, 0, vdir.x);
    const side = bigJump ? bigJump.side : 1;
    const swingAng = cam.swing * 0.95 * side;
    const back = vdir.clone().multiplyScalar(-Math.cos(swingAng)).addScaledVector(right, Math.sin(swingAng));
    desired.copy(p).addScaledVector(back, dist); desired.y += height;
    look.copy(p).addScaledVector(vdir, 3.5 + Math.min(sp, 40) * 0.08); look.y += 0.9;
    if (air) look.y = THREE.MathUtils.lerp(look.y, p.y + 0.4, 0.5);
    const stiff = air ? 2.6 : player.state === 'crash' ? 2.5 : 6;
    // relative-offset smoothing: the rig orbits/zooms smoothly but never lags behind at speed
    if (cam.snapChase) { cam.rel.copy(desired).sub(p); cam.relLook.copy(look).sub(p); cam.snapChase = false; }
    cam.rel.lerp(desired.sub(p), 1 - Math.exp(-stiff * realDt));
    if (!air) cam.rel.y += (desired.y - cam.rel.y) * (1 - Math.exp(-8 * realDt));
    cam.relLook.lerp(look.sub(p), 1 - Math.exp(-(air ? 5 : 12) * realDt));
    // a touch of world-space lag sells speed
    const lag = Math.min(sp, 40) * 0.012;
    cam.pos.copy(p).add(cam.rel).addScaledVector(vdir, -lag);
    cam.look.copy(p).add(cam.relLook);
    if (air) fov += 2 + cam.swing * 3;
    if (player.tuck) fov += 4;
  }
  // terrain clearance
  const hg = heightAt(cam.pos.x, cam.pos.z);
  if (cam.pos.y < hg + 0.6) cam.pos.y = hg + 0.6;
  // portrait: keep horizontal field of view reasonable
  if (portrait) { const hf = 2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(fov) / 2) * aspect); const minH = THREE.MathUtils.degToRad(62); if (hf < minH) fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(minH / 2) / aspect)); fov = Math.min(fov, 105); }
  cam.fov += (fov - cam.fov) * (1 - Math.exp(-4 * realDt));
  camera.fov = cam.fov; camera.updateProjectionMatrix();
  // shake
  cam.shake *= Math.exp(-5 * realDt);
  const sh = cam.shake + (player.grounded && player.state === 'ride' ? Math.max(0, sp - 22) * 0.0025 : 0);
  const t = worldTime * 40;
  camera.position.copy(cam.pos).add(new THREE.Vector3(Math.sin(t * 1.1) * sh, Math.sin(t * 1.7 + 1) * sh, Math.sin(t * 1.3 + 2) * sh));
  camera.lookAt(cam.look);
  const rollT = (state === 'ride' && player.grounded && !cam.cine) ? -player.edge * 0.09 : 0;
  cam.roll += (rollT - cam.roll) * (1 - Math.exp(-5 * realDt));
  camera.rotateZ(cam.roll);
}

// ---------------------------------------------------------------- HUD
const hud = {
  last: {},
  set(id, v) { if (this.last[id] !== v) { this.last[id] = v; $(id).textContent = v; } },
  trick(name, pts, bad = false, sub = '') {
    const el = $('trick');
    el.innerHTML = '';
    const d = document.createElement('div'); d.className = 'trickpop' + (bad ? ' bad' : '');
    d.innerHTML = `<div class="name"></div><div class="pts"></div>`;
    d.querySelector('.name').textContent = name; d.querySelector('.pts').textContent = pts ? `+${pts.toLocaleString()}${sub}` : sub;
    el.appendChild(d);
  },
  section(name, sub) {
    const el = $('section'); $('sectName').textContent = name; $('sectSub').textContent = sub;
    el.classList.remove('show'); void el.offsetWidth; el.classList.add('show');
  },
  count(txt) { const el = $('countdown'); el.textContent = txt; el.classList.remove('tick'); void el.offsetWidth; el.classList.add('tick'); },
};
// progress ticks
SECTIONS.slice(1).forEach(s => { const t = document.createElement('div'); t.className = 'tick'; t.style.left = (s.s / FINISH_S * 100) + '%'; $('pbar').appendChild(t); });
const fmtTime = (t) => { const m = Math.floor(t / 60), s = t - m * 60; return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`; };

// ---------------------------------------------------------------- environment / time of day
const tmpC = new THREE.Color(), aur = new THREE.Color(0x4dffb0);
function updateEnvironment(dt) {
  const s = state === 'title' || state === 'loading' ? 0 : player.s;
  const target = todAt(s);
  todSmooth += (target - todSmooth) * (1 - Math.exp(-1.5 * dt));
  if (Math.abs(target - todSmooth) > 0.3) todSmooth = target;
  const tod = todSmooth;
  palette(tod, pal);
  const el = THREE.MathUtils.degToRad(pal.sunElev);
  const az = THREE.MathUtils.lerp(1.3, 2.8, THREE.MathUtils.smoothstep(tod, 0.05, 0.66));
  if (pal.isMoon) sunDir.copy(moonDir);
  else sunDir.set(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).normalize();
  sky.uniforms.moonDir.value.copy(moonDir);
  sky.update(pal, sunDir, camera.position, worldTime);
  scene.fog.color.copy(pal.fog);
  const night = THREE.MathUtils.smoothstep(tod, 0.68, 0.85);
  scene.fog.near = THREE.MathUtils.lerp(180, 90, night); scene.fog.far = THREE.MathUtils.lerp(1500, 850, night);
  // during the transition from sunset to moon, fade light out and back in
  const swap = pal.isMoon ? THREE.MathUtils.smoothstep(tod, 0.76, 0.8) : 1 - THREE.MathUtils.smoothstep(tod, 0.70, 0.76) * 0.85;
  sun.color.copy(pal.sun); sun.intensity = pal.sunI * swap;
  sun.position.copy(player.pos).addScaledVector(sunDir, 150);
  sun.target.position.copy(player.pos);
  hemi.color.copy(pal.hemiSky);
  if (pal.aurora > 0) hemi.color.lerp(aur, 0.22 * pal.aurora * (0.6 + 0.4 * Math.sin(worldTime * 0.35)));
  hemi.groundColor.copy(pal.hemiGround); hemi.intensity = pal.hemiI;
  renderer.toneMappingExposure = pal.exposure;
  const su = terrain.mat.userData.uniforms; su.uSunDir.value.copy(sunDir); su.uSparkle.value = pal.isMoon ? 0.7 : 1; su.uSnowTint.value.copy(pal.snow);
  const ru = ring.userData.uniforms;
  ru.uSunDir.value.copy(sunDir); ru.uSun.value.copy(pal.sun).multiplyScalar(pal.sunI * 0.32 * swap); ru.uAmb.value.copy(pal.hemiSky).multiplyScalar(pal.hemiI * 0.55);
  ru.uHaze.value.copy(pal.horizon).lerp(pal.fog, 0.5); ru.uHazeAmt.value = 0.45 + night * 0.25;
  if (bloom) { bloom.strength = 0.35 + night * 0.3; bloom.threshold = THREE.MathUtils.lerp(1.6, 1.0, night); bloom.radius = 0.5; }
  props.setNight(night);
  clawd.setGlow(Math.max(night, 0.55 * THREE.MathUtils.smoothstep(tod, 0.4, 0.6)));
  village.setNight(night);
  village.update(worldTime, night, state === 'results' || player.state === 'finish' ? 1 : 0.15);
  // snowfall: starts at dusk, gentle in the village
  const snowAmt = state === 'title' ? 0.18 : THREE.MathUtils.smoothstep(tod, 0.55, 0.8) * 0.75 + (s > 2900 ? 0.15 : 0);
  snowfall.uniforms.uColor.value.copy(pal.hemiSky).multiplyScalar(0.6 + pal.hemiI * 0.4).lerp(new THREE.Color(1, 1, 1), 0.5);
  snowfall.update(worldTime, camera.position, snowAmt, new THREE.Vector3(1.2, 0, 0.4), innerHeight * pixelRatio);
  return { tod, night };
}

// ---------------------------------------------------------------- particles helpers
const sprayCol = new THREE.Color();
function emitSpray(dt, burst = 0, kind = 'carve') {
  const p = player.pos, sp = player.speed;
  const fwd = new THREE.Vector3(Math.sin(player.yaw), 0, -Math.cos(player.yaw));
  const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
  sprayCol.copy(pal.hemiSky).multiplyScalar(pal.hemiI * 0.55).add(tmpC.copy(pal.sun).multiplyScalar(Math.min(1, pal.sunI) * 0.35)).lerp(pal.snow, 0.3);
  const r = sprayCol.r, g = sprayCol.g, b = sprayCol.b;
  let n;
  if (burst) n = burst;
  else n = Math.min(90, sp * (0.2 + Math.abs(player.edge) * 2.2 + (player.brake ? 3 : 0)) * dt * 30);
  const sideSign = player.edge > 0.02 ? -1 : player.edge < -0.02 ? 1 : (Math.random() < 0.5 ? 1 : -1);
  for (let i = 0; i < n; i++) {
    const ox = (Math.random() - 0.5) * 0.4, oz = (Math.random() - 0.3) * 1.2;
    const x = p.x + right.x * ox + fwd.x * -oz, z = p.z + right.z * ox + fwd.z * -oz;
    let vx, vy, vz;
    if (kind === 'burst') {
      const a = Math.random() * Math.PI * 2, s2 = 2 + Math.random() * (3 + burst * 0.05);
      vx = Math.cos(a) * s2 + player.vel.x * 0.3; vz = Math.sin(a) * s2 + player.vel.z * 0.3; vy = 1.5 + Math.random() * 4;
    } else {
      const lat = (1.5 + sp * 0.22) * (0.5 + Math.random()) * sideSign * (Math.abs(player.edge) > 0.1 || player.brake ? 1 : 0.3);
      vx = right.x * lat + player.vel.x * 0.35 + (Math.random() - 0.5) * 1.2;
      vz = right.z * lat + player.vel.z * 0.35 + (Math.random() - 0.5) * 1.2;
      vy = 1 + Math.random() * (1.2 + sp * 0.1);
    }
    if (i % 6 === 0) spray.emit(x, p.y + 0.15, z, vx * 0.7, vy * 0.6, vz * 0.7, { life: 0.7 + Math.random() * 0.6, size: 0.25, grow: 3.5, r, g, b, a: 0.16 });
    else spray.emit(x, p.y + 0.1, z, vx, vy, vz, { life: 0.4 + Math.random() * 0.5, size: 0.025 + Math.random() * 0.04, grow: 0.6, r, g, b, a: 0.95 });
  }
}
function sparkleBurst(x, y, z, gold = false) {
  for (let i = 0; i < (gold ? 46 : 30); i++) {
    const a = Math.random() * Math.PI * 2, u = Math.random() * 2 - 1, r = Math.sqrt(1 - u * u), s = 3 + Math.random() * 4;
    const c = gold ? [2.2, 1.7, 0.6] : [[2, 0.5, 0.5], [0.6, 2, 0.8], [2, 1.8, 0.7], [0.7, 1.2, 2.2]][i % 4];
    sparks.emit(x, y, z, Math.cos(a) * r * s + player.vel.x * 0.5, u * s + 2, Math.sin(a) * r * s + player.vel.z * 0.5, { life: 0.6 + Math.random() * 0.5, size: 0.22, r: c[0], g: c[1], b: c[2], a: 1 });
  }
}

// ---------------------------------------------------------------- events
function vibrate(ms) { if (navigator.vibrate && input.isTouch) try { navigator.vibrate(ms); } catch (e) {} }
function handleEvents() {
  const A = audio && audioReady ? audio : null;
  for (const e of player.events) {
    switch (e.type) {
      case 'go': A && A.countdown(0); hud.count('GO!'); break;
      case 'ollie': A && A.ollie(undefined, e.charge); emitSpray(0, 14, 'burst'); vibrate(10); break;
      case 'takeoff':
        trail.breakTrail();
        if (e.predicted > 0.9) A && A.setAir(true);
        if (e.predicted >= 2.4) bigJump = { T: e.predicted, side: Math.random() < 0.5 ? -1 : 1 }; else bigJump = null;
        break;
      case 'spin180': A && A.spin(); break;
      case 'grab': break;
      case 'land': {
        A && A.setAir(false);
        if (e.tiny) { A && A.land(Math.min(e.impact, 6)); break; }
        A && A.land(e.impact, undefined, e.big);
        clawd.land(e.impact);
        cam.shake = Math.min(0.5, 0.05 + e.impact * 0.012) * (e.big ? 1.6 : 1);
        emitSpray(0, Math.min(90, 20 + e.impact * 3), 'burst');
        vibrate(e.big ? 40 : 18);
        if (e.trick) {
          hud.trick(e.trick.name + (e.sketchy ? ' (sketchy)' : ''), e.trick.points, false, e.trick.combo > 1 ? `  ×${e.trick.combo}` : '');
          A && A.trickLanded(e.trick.points);
          if (!bestTrick || e.trick.points > bestTrick.points) bestTrick = e.trick;
        } else if (e.sketchy) hud.trick('Sketchy!', 0, true);
        bigJump = null;
        break;
      }
      case 'crash':
        A && (e.reason === 'tree' ? A.treeHit() : A.crash());
        hud.trick(e.reason === 'tree' ? 'TIMBER!' : e.reason === 'bounds' ? 'Out of bounds!' : 'WIPEOUT!', 0, true);
        emitSpray(0, 70, 'burst'); cam.shake = 0.45; vibrate([30, 40, 30]); trail.breakTrail(); bigJump = null;
        break;
      case 'recover': trail.breakTrail(); break;
      case 'finish':
        A && A.finishFanfare(); A && A.setSection('village');
        finishAt = worldTime; hud.trick('FINISH!', 0, false, fmtTime(raceTime));
        nextFirework = worldTime + 0.5; flash(0.5);
        break;
      case 'comboEnd': break;
    }
  }
  player.events.length = 0;
}
function flash(a) { const f = $('flash'); f.style.transition = 'none'; f.style.opacity = a; void f.offsetWidth; f.style.transition = 'opacity .6s'; f.style.opacity = 0; }

// ---------------------------------------------------------------- collectibles
function checkCollect() {
  if (player.state !== 'ride' && player.state !== 'finish') return;
  const p = player.pos;
  for (const it of props.items) {
    if (it.collected) continue;
    if (Math.abs(it.z - p.z) > 3) continue;
    const r = it.type === 'star' ? 2.6 : 1.9;
    if (Math.hypot(it.x - p.x, it.y - (p.y + 0.7), it.z - p.z) < r) {
      it.collected = true; it.collectedAt = worldTime;
      collected[it.type]++;
      const pts = it.type === 'star' ? 250 : 100;
      player.score += pts;
      audio && audioReady && audio.collect(it.type);
      sparkleBurst(it.x, it.y, it.z, it.type === 'star');
    }
  }
}

// ---------------------------------------------------------------- clawd pose
const qA = new THREE.Quaternion(), qY = new THREE.Quaternion(), qF = new THREE.Quaternion(), qR = new THREE.Quaternion(), qT = new THREE.Quaternion();
const UP = new THREE.Vector3(0, 1, 0), AX = new THREE.Vector3(1, 0, 0), AZ = new THREE.Vector3(0, 0, 1);
const tumbleE = new THREE.Euler();
let crashRot = new THREE.Vector3();
function poseClawd(dt) {
  clawd.root.position.copy(player.pos);
  qA.setFromUnitVectors(UP, player.nSmooth);
  qY.setFromAxisAngle(UP, -player.yaw);
  qF.setFromAxisAngle(AX, -(player.flipRot && !player.grounded ? player.flip : 0));
  const grabTilt = player.grabbing && !player.grounded ? 0.25 : 0;
  qR.setFromAxisAngle(AZ, -player.edge * 0.42 + grabTilt);
  clawd.root.quaternion.copy(qA).multiply(qY).multiply(qF).multiply(qR);
  if (player.state === 'crash') {
    crashRot.addScaledVector(player.tumble, dt);
    tumbleE.set(crashRot.x, crashRot.y, crashRot.z);
    qT.setFromEuler(tumbleE); clawd.root.quaternion.multiply(qT);
    clawd.root.position.y += 0.4;
  } else crashRot.set(0, 0, 0);
  clawd.animate({
    crouch: player.crouch, edge: player.edge, air: !player.grounded && player.state !== 'crash', grab: player.grabbing && !player.grounded,
    crashT: player.state === 'crash' ? player.crashT : 0, speed: player.speed, tuck: player.tuck && player.grounded,
    accel: player.accel, cheer: state === 'results' || (player.state === 'finish' && player.finishT > 1.5) || state === 'title',
  }, dt);
}

// ---------------------------------------------------------------- fireworks
function updateFireworks(dt) {
  const active = state === 'results' || (player.state === 'finish');
  if (active && worldTime > nextFirework) {
    nextFirework = worldTime + 0.5 + Math.random() * 0.9;
    const c = village.center;
    const x = c.x + (Math.random() - 0.5) * 120, z = c.z - 40 - Math.random() * 80;
    const y = heightAt(x, z);
    fireworks.push({ x, y, z, vx: (Math.random() - 0.5) * 3, vy: 38 + Math.random() * 10, vz: (Math.random() - 0.5) * 3, t: 0 });
    if (audio && audioReady) {
      const rel = new THREE.Vector3(x, y, z).sub(camera.position);
      const right = new THREE.Vector3(); camera.getWorldDirection(right); right.cross(UP).normalize();
      audio.firework(audio.now, THREE.MathUtils.clamp(rel.dot(right) / 80, -0.8, 0.8), THREE.MathUtils.clamp(80 / rel.length(), 0.3, 1));
    }
  }
  for (let i = fireworks.length - 1; i >= 0; i--) {
    const f = fireworks[i]; f.t += dt;
    f.vy -= 9 * dt; f.x += f.vx * dt; f.y += f.vy * dt; f.z += f.vz * dt;
    sparks.emit(f.x, f.y, f.z, (Math.random() - 0.5), -2, (Math.random() - 0.5), { life: 0.4, size: 0.5, r: 2, g: 1.5, b: 0.8, a: 0.9 });
    if (f.t > 1.05) { emitFirework(sparks, f.x, f.y, f.z); fireworks.splice(i, 1); }
  }
}

// ---------------------------------------------------------------- flow
function resetRun() {
  player.reset(6); props.resetItems(); collected = { present: 0, star: 0 }; bestTrick = null; raceTime = 0; lastSection = -1;
  resultsShown = false; bigJump = null; fireworks = []; trail.clear(); spray.clear(); todSmooth = 0;
  $('results').classList.add('hidden');
  cam.cine = null;
}
function startCountdown() {
  state = 'countdown';
  $('title').classList.add('hidden'); $('hud').classList.add('on'); document.body.classList.add('playing'); $('pause').classList.remove('hidden');
  // align GO with a musical downbeat so the summit theme hits on GO
  const beat = STEP * 4;
  let lead = 6 * beat;
  let goPerf = performance.now() / 1000 + lead + 0.3;
  if (audio && audioReady && audio.music.playing) {
    const now = audio.now;
    let D = audio.music.nextBarTime;
    while (D - lead < now + 0.25) D += BAR;
    audio.music.forceAt = D; audio.music.forceSection = 'summit';
    goPerf = performance.now() / 1000 + (D - now);
    [3, 2, 1].forEach((n, i) => audio.countdown(n, D - lead + i * 2 * beat));
  } else if (audio && audioReady) {
    audio.startMusic('summit');
  }
  countdown = { go: goPerf, marks: [3, 2, 1].map((n, i) => ({ n, t: goPerf - lead + i * 2 * beat, done: false })) };
}
function updateCountdown() {
  if (!countdown) return;
  const now = performance.now() / 1000;
  for (const m of countdown.marks) if (!m.done && now >= m.t) { m.done = true; hud.count(String(m.n)); }
  if (now >= countdown.go) {
    countdown = null; state = 'ride'; player.start(); cam.snapChase = true;
    if (!(audio && audioReady)) hud.count('GO!');
  }
}
function showResults() {
  state = 'results'; resultsShown = true;
  $('hud').classList.remove('on'); document.body.classList.remove('playing'); $('pause').classList.add('hidden');
  const score = player.score;
  const best = +(localStorage.getItem('clawd-best') || 0);
  $('rScore').textContent = score.toLocaleString();
  $('rBest').textContent = score > best ? '★ NEW PERSONAL BEST ★' : best ? `Best: ${best.toLocaleString()}` : '';
  if (score > best) localStorage.setItem('clawd-best', score);
  $('rTime').textContent = fmtTime(raceTime);
  $('rGifts').textContent = `${collected.present}/${totalPresents} 🎁  ${collected.star}/${totalStars} ⭐`;
  $('rTrick').textContent = bestTrick ? bestTrick.name : '—';
  $('rAir').textContent = player.bestAir.toFixed(1) + ' s';
  $('rSpeed').textContent = Math.round(player.topSpeed * 3.6) + ' km/h';
  $('rCrash').textContent = player.crashes;
  $('results').classList.remove('hidden');
  if (audio && audioReady) audio.music.outroAfter = audio.now + BAR * 8;
}

$('play').addEventListener('click', () => { createAudio(); unlockAudio(); audio && audio.ui(); resetRun(); startCountdown(); });
$('again').addEventListener('click', () => { unlockAudio(); audio && audio.ui(); resetRun(); audio && audio.setSection('title'); startCountdown(); });
$('mute').addEventListener('click', (e) => {
  e.stopPropagation(); muted = !muted; localStorage.setItem('clawd-muted', muted ? '1' : '0');
  $('mute').textContent = muted ? '🔇' : '🔊';
  if (audio) audio.master.gain.setTargetAtTime(muted ? 0 : 0.9, audio.now, 0.05);
});
$('mute').textContent = muted ? '🔇' : '🔊';
let pausedFrom = null;
function pause() {
  if (state !== 'ride' && state !== 'countdown') return;
  pausedFrom = state; state = 'paused'; $('pausescreen').classList.remove('hidden');
  audio && audio.ctx.suspend();
}
function resume() {
  if (state !== 'paused') return;
  state = pausedFrom; $('pausescreen').classList.add('hidden'); audio && audio.ctx.resume(); last = performance.now();
}
$('pause').addEventListener('click', (e) => { e.stopPropagation(); pause(); });
$('resume').addEventListener('click', resume);
$('restart').addEventListener('click', () => { $('pausescreen').classList.add('hidden'); audio && audio.ctx.resume(); resetRun(); startCountdown(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
input.onAny = (kind, code) => {
  createAudio(); unlockAudio();
  if (code === 'Escape' || code === 'KeyP') { if (state === 'paused') resume(); else pause(); return; }
  if ((code === 'Enter' || code === 'Space' || kind === 'pad') && state === 'title' && audioReady) { $('play').click(); }
  else if ((code === 'Enter' || kind === 'pad') && state === 'results') $('again').click();
};
addEventListener('pointerdown', () => { createAudio(); unlockAudio(); }, { capture: true });

// ---------------------------------------------------------------- resize
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setPixelRatio(pixelRatio);
  renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix();
  if (composer) { composer.setPixelRatio(pixelRatio); composer.setSize(w, h); bloom.resolution.set(w * pixelRatio / 2, h * pixelRatio / 2); }
  for (const p of [spray, sparks, smoke]) p.setScale(h * pixelRatio);
}
addEventListener('resize', resize); resize();

// ---------------------------------------------------------------- adaptive quality
const perf = { acc: 0, n: 0, t: 0 };
function adapt(dtReal) {
  if (CAPTURE) return;
  perf.acc += dtReal; perf.n++; perf.t += dtReal;
  if (perf.t < 2.5) return;
  const avg = perf.acc / perf.n; perf.acc = 0; perf.n = 0; perf.t = 0;
  const minPR = Math.max(0.6, Math.min(1, devicePixelRatio) * 0.6);
  if (avg > 1 / 40 && pixelRatio > minPR) { pixelRatio = Math.max(minPR, pixelRatio - 0.15); resize(); }
  else if (avg < 1 / 58 && pixelRatio < Math.min(devicePixelRatio, maxDpr)) { pixelRatio = Math.min(Math.min(devicePixelRatio, maxDpr), pixelRatio + 0.1); resize(); }
}

// ---------------------------------------------------------------- main loop
let last = performance.now();
function frame(dtReal) {
  dtReal = Math.min(dtReal, 1 / 20);
  worldTime += dtReal;
  // slow motion at the apex of huge jumps
  let ts = 1;
  if (bigJump && !player.grounded && state === 'ride') {
    const T = bigJump.T, a = player.airTime;
    ts = 1 - 0.45 * THREE.MathUtils.smoothstep(a, 0.25 * T, 0.38 * T) * (1 - THREE.MathUtils.smoothstep(a, 0.55 * T, 0.68 * T));
  }
  timeScale += (ts - timeScale) * (1 - Math.exp(-10 * dtReal));
  const dt = dtReal * timeScale;

  const inp = (AUTOPLAY || game.autopilot) && state === 'ride' ? autopilot.input(dt) : input.poll(dtReal);
  if (state === 'countdown') updateCountdown();
  if (state === 'ride' || state === 'results') {
    player.update(dt, inp);
    if (player.state !== 'finish' && state === 'ride') raceTime += dt;
    handleEvents();
    checkCollect();
    if (player.state === 'finish' && !resultsShown && player.finishT > 4.5 && !CAPTURE_HOLD()) showResults();
  }
  if (state === 'paused') return;
  poseClawd(dt);
  updateCamera(dt, dtReal);
  const env = updateEnvironment(dtReal);
  terrain.update(player.pos.x, player.pos.z, state === 'loading' ? 40 : CAPTURE ? 30 : 5);
  props.update(worldTime, player.s);

  // effects
  if (player.grounded && player.state !== 'crash' && player.speed > 4 && (state === 'ride' || state === 'results')) {
    emitSpray(dt);
    const fwd = new THREE.Vector3(Math.sin(player.yaw), 0, -Math.cos(player.yaw));
    const w = 0.14 + Math.abs(player.edge) * 0.1 + (player.brake ? 0.3 : 0);
    trail.add(player.pos.x, player.pos.y, player.pos.z, -fwd.z, fwd.x, w, 0.55 + Math.abs(player.edge) * 0.45);
  } else if (!player.grounded) trail.breakTrail();
  trail.fade(dt);
  spray.update(dt); sparks.update(dt); smoke.update(dt);
  if (player.s > 2800) for (const c of village.chimneys) if (Math.random() < dt * 6) smoke.emit(c.x, c.y, c.z, 0.6 + Math.random() * 0.4, 1.2, (Math.random() - 0.5) * 0.4, { life: 4 + Math.random() * 2, size: 1.2, grow: 3, r: 0.6, g: 0.62, b: 0.7, a: 0.35 });
  updateFireworks(dt);
  const sp = player.speed;
  speedLines.update(dtReal, sp, state === 'ride' && player.state === 'ride' ? THREE.MathUtils.smoothstep(sp, 24, 36) * 0.28 * (player.grounded ? 1 : 0.5) : 0);

  // HUD
  if (state === 'ride' || state === 'countdown') {
    hud.set('score', player.score.toLocaleString());
    hud.set('combo', player.combo > 1 && player.comboTimer > 0 ? `COMBO ×${player.combo}` : '');
    hud.set('speed', String(Math.round(sp * 3.6)));
    hud.set('time', fmtTime(raceTime));
    hud.set('gifts', String(collected.present)); hud.set('stars', String(collected.star));
    $('pdot').style.left = (THREE.MathUtils.clamp(player.s / FINISH_S, 0, 1) * 100) + '%';
    const si = sectionIndex(player.s);
    if (si !== lastSection && state === 'ride') {
      if (lastSection >= 0 || si === 0) { hud.section(SECTIONS[si].name, SECTIONS[si].sub); if (si > 0 && audio && audioReady) audio.gate(); }
      lastSection = si;
    }
  }

  // audio
  if (audio && audioReady) {
    audio.scheduleAhead(0.35);
    const riding = (state === 'ride' || state === 'results') && player.state !== 'crash';
    if (riding) audio.setRide({ speed: sp, edge: player.edge, grounded: player.grounded, brake: player.brake && player.grounded, ambient: 0.05 });
    else audio.silenceRide();
    if (state === 'ride' && player.state === 'ride') {
      const si = sectionIndex(player.s);
      audio.setSection(['summit', 'forest', 'sunset', 'night', 'village'][si]);
    }
    if (audio.music.outroAfter && audio.now > audio.music.outroAfter) { audio.music.outroAfter = 0; audio.setSection('outro'); }
  }
  adapt(dtReal);
  if (composer) composer.render(); else renderer.render(scene, camera);
}
function CAPTURE_HOLD() { return !!game.holdResults; }

function loop(now) {
  const dt = (now - last) / 1000; last = now;
  frame(dt);
  requestAnimationFrame(loop);
}

// ---------------------------------------------------------------- boot
async function boot() {
  player.reset(6);
  const fill = $('loadfill'), txt = $('loadtxt');
  // build terrain around the start
  for (let i = 0; i < 60; i++) {
    const left = terrain.update(player.pos.x, player.pos.z, 30);
    fill.style.width = (Math.min(0.6, i / 40) * 100) + '%';
    await new Promise(r => setTimeout(r, 0));
    if (!left) break;
  }
  // prepare instruments (AudioContext may stay suspended until the first tap)
  txt.textContent = 'Tuning sleigh bells…';
  createAudio();
  if (audio) {
    const gen = audio.prewarmSteps();
    let done = false;
    while (!done) {
      const t0 = performance.now();
      while (performance.now() - t0 < 30) { const r = gen.next(); if (r.done) { done = true; break; } fill.style.width = (60 + r.value * 40) + '%'; }
      await new Promise(r => setTimeout(r, 0));
    }
    audioReady = true;
  }
  $('loading').classList.add('hidden');
  $('play').classList.remove('hidden');
  state = 'title';
  if (audio && audio.ctx.state === 'running') unlockAudio();
  if (CAPTURE) return;
  last = performance.now();
  requestAnimationFrame(loop);
}

// automation / trailer hooks
const game = window.game = {
  THREE, player, props, camera, cam, audio: () => audio, clawd, terrain, scene, JUMPS, autopilot: false,
  holdResults: false,
  get state() { return state; }, set state(v) { state = v; },
  step(dt) { frame(dt); },
  start() { resetRun(); startCountdown(); },
  startNow() { resetRun(); state = 'ride'; $('title').classList.add('hidden'); player.start(); },
  teleport(s, speed = 20, offset = 0) {
    const dx = centerDX(s); const x = centerX(s) + offset * Math.sqrt(1 + dx * dx);
    player.pos.set(x, heightAt(x, -s), -s); player.yaw = Math.atan2(dx, 1);
    const n = normalAt(x, -s, new THREE.Vector3());
    player.vel.set(Math.sin(player.yaw), 0, -Math.cos(player.yaw)).multiplyScalar(speed);
    player.vel.addScaledVector(n, -player.vel.dot(n)).setLength(speed);
    player.grounded = true; player.state = 'ride'; player.nSmooth.copy(n); todSmooth = todAt(s); bigJump = null;
    trail.clear(); lastSection = sectionIndex(s); cam.snapChase = true;
    for (let i = 0; i < 40; i++) terrain.update(player.pos.x, player.pos.z, 1000);
  },
  newAutopilot(opts) { autopilot = new Autopilot(player, { items: props.items, ...opts }); },
  setCine(c) {
    if (!c && cam.cine) { cam.rel.copy(cam.pos).sub(player.pos); cam.relLook.copy(cam.look).sub(player.pos); } // smooth hand-back to chase
    if (c && !cam.cine && c.snap === false) { cam.rel.copy(cam.pos).sub(player.pos); cam.relLook.copy(cam.look).sub(player.pos); }
    cam.cine = c; if (c) c.snap = c.snap ?? true;
  },
  hud: (on) => { $('hud').classList.toggle('on', on); },
  get timeScale() { return timeScale; },
  get audioReady() { return audioReady; },
  emitSpray, flash, fireworksOn() { nextFirework = 0; },
  get bigJump() { return bigJump; },
  get raceTime() { return raceTime; },
  collected: () => collected,
};
boot();
