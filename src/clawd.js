import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const CLAWD_ORANGE = 0xd97757;
const BODY = { w: 1.0, h: 0.66, d: 0.58 };
const LEG_H = 0.2;

function boardTexture() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 128; const g = c.getContext('2d');
  g.fillStyle = '#b8262b'; g.fillRect(0, 0, 512, 128);
  g.fillStyle = '#ffffff';
  for (let x = -128; x < 640; x += 56) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 22, 0); g.lineTo(x + 22 - 64, 128); g.lineTo(x - 64, 128); g.fill(); }
  g.fillStyle = 'rgba(20,60,35,0.95)'; g.fillRect(150, 30, 212, 68);
  g.fillStyle = '#ffd54a'; g.font = '900 46px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('CLAWD', 256, 66);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

function boardGeometry() {
  const L = 1.62, W = 0.32, r = 0.15;
  const s = new THREE.Shape();
  s.moveTo(-L / 2 + r, -W / 2); s.lineTo(L / 2 - r, -W / 2); s.quadraticCurveTo(L / 2, -W / 2, L / 2, 0); s.quadraticCurveTo(L / 2, W / 2, L / 2 - r, W / 2);
  s.lineTo(-L / 2 + r, W / 2); s.quadraticCurveTo(-L / 2, W / 2, -L / 2, 0); s.quadraticCurveTo(-L / 2, -W / 2, -L / 2 + r, -W / 2);
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.035, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.01, bevelSegments: 1, curveSegments: 10 });
  g.rotateX(-Math.PI / 2);
  // kick nose and tail
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i); const k = Math.max(0, Math.abs(x) - (L / 2 - 0.28)) / 0.28; p.setY(i, p.getY(i) + k * k * 0.1); }
  // UVs along length for texture
  const uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) + L / 2) / L, (p.getZ(i) + W / 2) / W);
  g.computeVertexNormals();
  return g;
}

// static merged Clawd (for the crowd)
export function buildClawdGeometry() {
  const parts = [];
  const col = (g, hex) => { g = g.index ? g.toNonIndexed() : g; const c = new THREE.Color(hex); const a = new Float32Array(g.attributes.position.count * 3); for (let i = 0; i < a.length; i += 3) { a[i] = c.r; a[i + 1] = c.g; a[i + 2] = c.b; } g.setAttribute('color', new THREE.BufferAttribute(a, 3)); if (g.attributes.uv) g.deleteAttribute('uv'); return g; };
  const by = LEG_H + BODY.h / 2;
  parts.push(col(new RoundedBoxGeometry(BODY.w, BODY.h, BODY.d, 2, 0.05).translate(0, by, 0), CLAWD_ORANGE));
  for (const sx of [-1, 1]) {
    parts.push(col(new THREE.BoxGeometry(0.1, 0.2, 0.04).translate(sx * 0.2, by + 0.08, BODY.d / 2 + 0.005), 0x141414));
    parts.push(col(new RoundedBoxGeometry(0.17, 0.17, 0.26, 1, 0.03).translate(sx * (BODY.w / 2 + 0.07), by - 0.06, 0), CLAWD_ORANGE));
  }
  for (const lx of [-0.34, -0.17, 0.17, 0.34]) parts.push(col(new THREE.BoxGeometry(0.1, LEG_H, 0.14).translate(lx, LEG_H / 2, 0), 0xc4674a));
  parts.push(col(new THREE.ConeGeometry(0.24, 0.5, 14).rotateZ(-0.35).translate(0.08, by + BODY.h / 2 + 0.25, 0), 0xc8102e));
  parts.push(col(new THREE.TorusGeometry(0.24, 0.07, 8, 18).rotateX(Math.PI / 2).translate(0, by + BODY.h / 2 + 0.03, 0), 0xffffff));
  parts.push(col(new THREE.SphereGeometry(0.09, 10, 8).translate(0.28, by + BODY.h / 2 + 0.43, 0), 0xffffff));
  return mergeGeometries(parts);
}

export class Clawd {
  constructor(shadows = true) {
    this.root = new THREE.Group();
    const orange = new THREE.MeshStandardMaterial({ color: CLAWD_ORANGE, roughness: 0.55, metalness: 0.0 });
    const legMat = new THREE.MeshStandardMaterial({ color: 0xc4674a, roughness: 0.6 });
    const eyeMat = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.25, metalness: 0.0 });
    const red = new THREE.MeshStandardMaterial({ color: 0xc8102e, roughness: 0.75 });
    const white = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.95 });
    const green = new THREE.MeshStandardMaterial({ color: 0x1f7a4a, roughness: 0.8 });

    // board
    const bt = boardTexture();
    const boardMats = [new THREE.MeshStandardMaterial({ map: bt, roughness: 0.35, metalness: 0.1 }), new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.4, metalness: 0.6 })];
    this.board = new THREE.Mesh(boardGeometry(), boardMats);
    this.board.rotation.y = Math.PI / 2; // long axis along Z (travel)
    this.board.position.y = 0.02;
    this.root.add(this.board);
    // bindings
    for (const z of [-0.3, 0.3]) {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.07, 0.16), new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.5 }));
      b.position.set(0, 0.08, z); this.root.add(b);
    }

    // rider pivot: leans with edge, crouches
    this.rider = new THREE.Group(); this.rider.position.y = 0.08; this.root.add(this.rider);
    // body yaw: face 55deg toward travel (regular stance looks over left shoulder)
    this.stance = new THREE.Group(); this.stance.rotation.y = Math.PI / 2 + 0.6; this.rider.add(this.stance);

    this.legs = [];
    for (const lx of [-0.34, -0.17, 0.17, 0.34]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.1, LEG_H, 0.14), legMat);
      leg.geometry.translate(0, -LEG_H / 2, 0);
      leg.position.set(lx, LEG_H, 0);
      leg.castShadow = shadows; this.stance.add(leg); this.legs.push(leg);
    }
    this.bodyG = new THREE.Group(); this.bodyG.position.y = LEG_H + BODY.h / 2; this.stance.add(this.bodyG);
    const body = new THREE.Mesh(new RoundedBoxGeometry(BODY.w, BODY.h, BODY.d, 3, 0.05), orange);
    body.castShadow = shadows; body.receiveShadow = shadows; this.bodyG.add(body);
    this.eyes = [];
    for (const sx of [-1, 1]) {
      const e = new THREE.Mesh(new RoundedBoxGeometry(0.1, 0.2, 0.05, 1, 0.015), eyeMat);
      e.position.set(sx * 0.2, 0.08, BODY.d / 2 + 0.005); this.bodyG.add(e); this.eyes.push(e);
      // tiny highlight
      const hl = new THREE.Mesh(new THREE.PlaneGeometry(0.03, 0.05), new THREE.MeshBasicMaterial({ color: 0xffffff }));
      hl.position.set(0.02, 0.05, 0.027); e.add(hl);
    }
    this.arms = [];
    for (const sx of [-1, 1]) {
      const pivot = new THREE.Group(); pivot.position.set(sx * BODY.w / 2, -0.06, 0);
      const arm = new THREE.Mesh(new RoundedBoxGeometry(0.17, 0.17, 0.26, 2, 0.03), orange);
      arm.position.x = sx * 0.075; arm.castShadow = shadows;
      // mitten tip
      const mit = new THREE.Mesh(new RoundedBoxGeometry(0.1, 0.19, 0.2, 1, 0.03), green); mit.position.x = sx * 0.1; arm.add(mit);
      pivot.add(arm); this.bodyG.add(pivot); this.arms.push(pivot);
    }
    // scarf band + tail
    const band = new THREE.Mesh(new RoundedBoxGeometry(BODY.w + 0.04, 0.12, BODY.d + 0.04, 2, 0.03), green);
    band.position.y = -0.2; this.bodyG.add(band);
    const stripe = new THREE.Mesh(new RoundedBoxGeometry(BODY.w + 0.05, 0.035, BODY.d + 0.05, 1, 0.01), red);
    stripe.position.y = -0.2; this.bodyG.add(stripe);
    this.scarf = [];
    let parent = this.bodyG;
    let off = new THREE.Vector3(-BODY.w / 2 + 0.15, -0.2, -BODY.d / 2 - 0.02);
    for (let i = 0; i < 4; i++) {
      const seg = new THREE.Group(); seg.position.copy(off);
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.04, 0.2), i % 2 ? red : green); m.position.z = -0.1; m.castShadow = shadows;
      seg.add(m); parent.add(seg); this.scarf.push(seg); parent = seg; off = new THREE.Vector3(0, 0, -0.2);
    }
    // santa hat with jointed tip
    this.hat = new THREE.Group(); this.hat.position.set(0.06, BODY.h / 2 - 0.01, 0); this.hat.rotation.z = -0.12; this.bodyG.add(this.hat);
    const brim = new THREE.Mesh(new THREE.TorusGeometry(0.25, 0.075, 10, 24), white); brim.rotation.x = Math.PI / 2; brim.position.y = 0.04; this.hat.add(brim);
    const cone1 = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.25, 0.3, 16), red); cone1.position.y = 0.17; cone1.castShadow = shadows; this.hat.add(cone1);
    this.hatTip = new THREE.Group(); this.hatTip.position.y = 0.32; this.hat.add(this.hatTip);
    const cone2 = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.32, 14), red); cone2.position.y = 0.14; cone2.castShadow = shadows; this.hatTip.add(cone2);
    const pom = new THREE.Mesh(new THREE.SphereGeometry(0.085, 12, 10), white); pom.position.y = 0.31; this.hatTip.add(pom);

    this.root.scale.setScalar(1.15);
    this.blinkT = 2; this.hatVel = new THREE.Vector2(); this.hatAng = new THREE.Vector2();
    this.squash = 0; this.squashV = 0;
    this.time = 0;
    this.root.traverse(o => { if (o.isMesh) o.castShadow = shadows; });
  }

  setGlow(k) {
    // keep Clawd readable against night snow (a soft self-illumination, like a hero rim)
    if (!this.glowMats) { this.glowMats = []; this.root.traverse(o => { if (o.isMesh) { const ms = Array.isArray(o.material) ? o.material : [o.material]; for (const m of ms) if (m.emissive && !this.glowMats.includes(m)) { m.userData.baseEm = m.color.clone(); this.glowMats.push(m); } } }); }
    for (const m of this.glowMats) { m.emissive.copy(m.userData.baseEm).multiplyScalar(0.22 * k); }
  }
  land(impact) { this.squashV -= Math.min(6, impact * 0.5); }

  // state: { crouch, edge, air, grab, crashT, speed, steer, accel(Vector3 in local), dt, cheer }
  animate(st, dt) {
    this.time += dt;
    const t = this.time;
    // squash spring
    this.squashV += (-this.squash * 140 - this.squashV * 12) * dt;
    this.squash += this.squashV * dt;
    const crouch = st.crouch;
    const lean = st.edge;
    // rider leans into carve (roll about travel axis)
    this.rider.rotation.z = THREE.MathUtils.lerp(this.rider.rotation.z, -lean * 0.24, 1 - Math.exp(-12 * dt));
    this.rider.rotation.x = THREE.MathUtils.lerp(this.rider.rotation.x, st.air ? -0.1 : (st.tuck ? 0.35 : 0.05), 1 - Math.exp(-6 * dt));
    const crouchY = -crouch * 0.12 + this.squash * 0.3;
    this.bodyG.position.y = LEG_H + BODY.h / 2 + crouchY;
    this.bodyG.scale.set(1 - this.squash * 0.6, 1 + this.squash * 1.2, 1 - this.squash * 0.6);
    for (const l of this.legs) l.scale.y = Math.max(0.35, 1 + crouchY / LEG_H);
    // arms
    const armUp = st.air ? 1 : 0;
    const flail = st.crashT > 0 ? Math.sin(t * 30) : 0;
    this.arms.forEach((a, i) => {
      const sx = i ? 1 : -1;
      let rz = sx * (0.25 + armUp * 0.9 + Math.abs(lean) * 0.4) + flail * 0.8 * sx;
      let rx = 0;
      if (st.grab) { rz = sx * -0.9; rx = 0.6; }
      if (st.cheer) rz = sx * (1.8 + Math.sin(t * 12 + i) * 0.3);
      rz += Math.sin(t * 3 + i) * 0.05;
      a.rotation.z = THREE.MathUtils.lerp(a.rotation.z, rz, 1 - Math.exp(-14 * dt));
      a.rotation.x = THREE.MathUtils.lerp(a.rotation.x, rx, 1 - Math.exp(-14 * dt));
    });
    // grab: body tucks down toward board
    this.stance.position.y = THREE.MathUtils.lerp(this.stance.position.y, st.grab ? -0.08 : 0, 1 - Math.exp(-10 * dt));
    // blink
    this.blinkT -= dt;
    const blink = this.blinkT < 0.12 && this.blinkT > 0 ? 0.1 : 1;
    if (this.blinkT < 0) this.blinkT = 1.5 + Math.random() * 3;
    const squint = st.crashT > 0 ? 0.3 : 1;
    for (const e of this.eyes) e.scale.y = blink * squint;
    // hat tip spring driven by acceleration + wind
    const wind = Math.min(1, st.speed / 30);
    const ax = (st.accel ? st.accel.x : 0) * 0.02, az = (st.accel ? st.accel.z : 0) * 0.02;
    const targetX = -0.4 - wind * 0.9 + az, targetZ = -0.6 + ax;
    this.hatVel.x += ((targetX - this.hatAng.x) * 60 - this.hatVel.x * 6) * dt;
    this.hatVel.y += ((targetZ - this.hatAng.y) * 60 - this.hatVel.y * 6) * dt;
    this.hatAng.x += this.hatVel.x * dt; this.hatAng.y += this.hatVel.y * dt;
    this.hatTip.rotation.x = this.hatAng.x * 0.5 + Math.sin(t * 17) * 0.04 * wind;
    this.hatTip.rotation.z = this.hatAng.y * 0.6;
    // scarf flutter
    this.scarf.forEach((s, i) => {
      s.rotation.x = 0.4 + (1 - wind) * 0.9 * (i === 0 ? 1 : 0.3) + Math.sin(t * (10 + wind * 14) - i * 1.3) * (0.15 + wind * 0.35);
      s.rotation.y = Math.sin(t * (7 + wind * 9) - i * 1.1) * 0.25 * wind;
    });
  }
}
