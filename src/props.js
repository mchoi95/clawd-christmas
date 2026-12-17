import * as THREE from 'three';
import { heightAt, centerX, centerDX, halfWidth, JUMPS, SECTIONS, FINISH_S, mulberry32, buildCollectibles, lateral } from './course.js';

export function textTexture(text, { w = 1024, h = 256, bg = '#c0392b', fg = '#fff', font = '900 150px system-ui, sans-serif', border = '#ffd54a', sub = null } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  // candy stripes border
  g.save(); g.beginPath(); g.rect(0, 0, w, h); g.rect(14, 14, w - 28, h - 28); g.clip('evenodd');
  for (let x = -h; x < w + h; x += 40) { g.fillStyle = (x / 40) % 2 ? '#fff' : border; g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 20, 0); g.lineTo(x + 20 - h, h); g.lineTo(x - h, h); g.fill(); }
  g.restore();
  g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = font;
  g.shadowColor = 'rgba(0,0,0,0.35)'; g.shadowBlur = 12; g.shadowOffsetY = 6;
  g.fillText(text, w / 2, sub ? h * 0.42 : h / 2 + 6);
  if (sub) { g.font = '700 54px system-ui, sans-serif'; g.fillText(sub, w / 2, h * 0.78); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

function stripeTexture() {
  const c = document.createElement('canvas'); c.width = 64; c.height = 256; const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, 64, 256);
  g.fillStyle = '#d42a2a';
  for (let y = -64; y < 320; y += 64) { g.beginPath(); g.moveTo(0, y); g.lineTo(64, y + 32); g.lineTo(64, y + 56); g.lineTo(0, y + 24); g.fill(); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const BULB_COLORS = [0xff3b3b, 0x3bff6a, 0xffd23b, 0x3bb0ff, 0xff7af5];

export class Props {
  constructor(scene, shadows) {
    this.scene = scene;
    this.group = new THREE.Group(); scene.add(this.group);
    this.stripe = stripeTexture();
    this.bulbs = []; // for twinkle
    this.buildPoles();
    this.buildArches(shadows);
    this.buildKickerFlags();
    this.buildCollectibles();
    this.buildStart(shadows);
    this.buildTreeLights();
  }

  // candy-cane poles marking the course edges
  buildPoles() {
    const geo = new THREE.CylinderGeometry(0.09, 0.09, 2.2, 8); geo.translate(0, 1.1, 0);
    const top = new THREE.SphereGeometry(0.16, 10, 8); top.translate(0, 2.25, 0);
    const mat = new THREE.MeshStandardMaterial({ map: this.stripe, roughness: 0.5 });
    const list = [];
    for (let s = 50; s < FINISH_S; s += 24) {
      if (JUMPS.some(j => s > j.lip - j.len - 6 && s < j.lip + 6)) continue;
      const hw = halfWidth(s);
      for (const side of [-1, 1]) {
        const dx = centerDX(s); const nrm = 1 / Math.sqrt(1 + dx * dx);
        const x = centerX(s) + side * (hw + 1.5) / nrm, z = -s;
        list.push([x, heightAt(x, z) - 0.1, z]);
      }
    }
    const im = new THREE.InstancedMesh(geo, mat, list.length);
    const tops = new THREE.InstancedMesh(top, new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xff4040, emissiveIntensity: 0.0 }), list.length);
    const m = new THREE.Matrix4();
    list.forEach((p, i) => { m.makeTranslation(p[0], p[1], p[2]); im.setMatrixAt(i, m); tops.setMatrixAt(i, m); });
    this.poleTops = tops;
    this.group.add(im, tops);
    this.poleCount = list.length;
  }

  makeBulbs(points, size = 0.13) {
    const geo = new THREE.SphereGeometry(size, 6, 5);
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    const im = new THREE.InstancedMesh(geo, mat, points.length);
    const m = new THREE.Matrix4(); const c = new THREE.Color();
    points.forEach((p, i) => { m.makeTranslation(p.x, p.y, p.z); im.setMatrixAt(i, m); c.setHex(BULB_COLORS[i % BULB_COLORS.length]).multiplyScalar(2.2); im.setColorAt(i, c); });
    im.userData.phase = points.map((_, i) => i * 0.7);
    this.bulbs.push(im);
    this.group.add(im);
    return im;
  }

  buildArches(shadows) {
    const woodMat = new THREE.MeshStandardMaterial({ map: this.stripe, roughness: 0.5 });
    const arches = [
      ...SECTIONS.slice(1).map(sec => ({ s: sec.s, text: sec.name.toUpperCase(), color: '#1f7a4a' })),
      { s: FINISH_S, text: 'FINISH', color: '#c0392b', finish: true },
    ];
    this.archList = [];
    const bulbPts = [];
    for (const a of arches) {
      const hw = halfWidth(a.s) + 2;
      const cx = centerX(a.s), z = -a.s;
      const dx = centerDX(a.s); const ang = Math.atan(dx);
      const g = new THREE.Group();
      const yC = heightAt(cx, z);
      const span = hw * 2;
      const postGeo = new THREE.CylinderGeometry(0.45, 0.55, 11, 12); postGeo.translate(0, 5.5, 0);
      for (const side of [-1, 1]) {
        const lx = side * hw;
        const wx = cx + Math.cos(ang) * lx, wz = z + Math.sin(ang) * lx;
        const post = new THREE.Mesh(postGeo, woodMat);
        post.position.set(lx, heightAt(wx, wz) - yC - 0.5, 0);
        post.castShadow = shadows;
        g.add(post);
        const ball = new THREE.Mesh(new THREE.SphereGeometry(0.8, 16, 12), new THREE.MeshStandardMaterial({ color: 0xffd54a, metalness: 0.6, roughness: 0.25, emissive: 0x553300 }));
        ball.position.set(lx, post.position.y + 11.4, 0); g.add(ball);
      }
      const bw = Math.min(span * 0.55, 26), bh = bw / 4;
      const tex = textTexture(a.text, { bg: a.color, font: `900 ${a.text.length > 10 ? 120 : 150}px system-ui, sans-serif` });
      const banner = new THREE.Mesh(new THREE.PlaneGeometry(bw, bh), new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.7, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.25 }));
      banner.position.set(0, 9.2, 0);
      g.add(banner);
      // rope + garland
      const ropeGeo = new THREE.CylinderGeometry(0.07, 0.07, span, 6); ropeGeo.rotateZ(Math.PI / 2);
      const rope = new THREE.Mesh(ropeGeo, new THREE.MeshStandardMaterial({ color: 0x1d5a35, roughness: 0.9 }));
      rope.position.set(0, 10.6, 0); g.add(rope);
      g.position.set(cx, yC, z);
      g.rotation.y = -ang;
      this.group.add(g);
      g.updateMatrixWorld(true);
      // bulbs along a drooping string under the rope
      const n = Math.floor(span / 1.2);
      for (let i = 0; i <= n; i++) {
        const t = i / n; const lx = -hw + span * t; const droop = Math.sin(Math.PI * ((t * 4) % 1)) * 0.8;
        const p = new THREE.Vector3(lx, 10.5 - droop, 0).applyMatrix4(g.matrixWorld);
        bulbPts.push(p);
      }
      this.archList.push({ s: a.s, finish: !!a.finish, group: g });
    }
    this.makeBulbs(bulbPts, 0.16);
  }

  buildKickerFlags() {
    const flagGeo = new THREE.PlaneGeometry(1.2, 0.8); flagGeo.translate(0.6, 0, 0);
    const poleGeo = new THREE.CylinderGeometry(0.05, 0.05, 3, 6); poleGeo.translate(0, 1.5, 0);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0xdddddd, metalness: 0.5, roughness: 0.4 });
    this.flags = [];
    const bulbPts = [];
    for (const j of JUMPS) {
      for (const side of [-1, 1]) {
        const s = j.lip - 1; const x = centerX(s) + side * (j.w + 3.2), z = -s;
        const y = heightAt(x, z);
        const pole = new THREE.Mesh(poleGeo, poleMat); pole.position.set(x, y, z); this.group.add(pole);
        const flag = new THREE.Mesh(flagGeo, new THREE.MeshStandardMaterial({ color: side < 0 ? 0xd42a2a : 0x1f9a4a, side: THREE.DoubleSide, roughness: 0.8 }));
        flag.position.set(x, y + 2.6, z); this.group.add(flag); this.flags.push(flag);
        // lights along ramp sides
        for (let u = 0; u <= j.len; u += 2.5) {
          const ss = j.lip - j.len + u; const xx = centerX(ss) + side * (j.w + 0.6);
          bulbPts.push(new THREE.Vector3(xx, heightAt(xx, -ss) + 0.25, -ss));
        }
      }
    }
    this.makeBulbs(bulbPts, 0.12);
  }

  // presents and stars
  buildCollectibles() {
    this.items = buildCollectibles();
    const box = new THREE.BoxGeometry(0.9, 0.9, 0.9);
    const ribbon1 = new THREE.BoxGeometry(0.94, 0.94, 0.2);
    const ribbon2 = new THREE.BoxGeometry(0.2, 0.94, 0.94);
    const bow = new THREE.TorusKnotGeometry(0.16, 0.05, 32, 6, 2, 3); bow.translate(0, 0.55, 0);
    const presentGeo = box;
    const ribbonGeo = mergeSimple([ribbon1, ribbon2, bow], [1, 1, 1]);
    const presentMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.45, metalness: 0.05 });
    const ribbonMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.6, emissive: 0x332200 });
    const starShape = new THREE.Shape();
    for (let i = 0; i < 10; i++) { const r = i % 2 ? 0.42 : 1; const a = i / 10 * Math.PI * 2 + Math.PI / 2; const x = Math.cos(a) * r, y = Math.sin(a) * r; i ? starShape.lineTo(x, y) : starShape.moveTo(x, y); }
    const starGeo = new THREE.ExtrudeGeometry(starShape, { depth: 0.25, bevelEnabled: true, bevelThickness: 0.12, bevelSize: 0.08, bevelSegments: 2 }); starGeo.center();
    const starMat = new THREE.MeshStandardMaterial({ color: 0xffd54a, emissive: 0xffb300, emissiveIntensity: 1.4, metalness: 0.7, roughness: 0.25 });
    const presents = this.items.filter(i => i.type === 'present');
    const stars = this.items.filter(i => i.type === 'star');
    this.presentMesh = new THREE.InstancedMesh(presentGeo, presentMat, presents.length);
    this.starMesh = new THREE.InstancedMesh(starGeo, starMat, stars.length);
    this.ribbonMesh = new THREE.InstancedMesh(ribbonGeo, ribbonMat, presents.length);
    this.ribbonMesh.frustumCulled = false;
    const wrapColors = [0xd42a2a, 0x1f9a4a, 0x2a6ad4, 0xb03ad4, 0xffffff];
    const c = new THREE.Color();
    presents.forEach((p, i) => { p.index = i; p.mesh = this.presentMesh; p.phase = i * 1.37; c.setHex(wrapColors[i % wrapColors.length]); this.presentMesh.setColorAt(i, c); });
    stars.forEach((p, i) => { p.index = i; p.mesh = this.starMesh; p.phase = i * 0.9; });
    this.presentMesh.castShadow = true;
    this.presentMesh.frustumCulled = false; this.starMesh.frustumCulled = false;
    this.group.add(this.presentMesh, this.starMesh, this.ribbonMesh);
    this.updateItems(0, 0);
  }

  updateItems(time, playerS) {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), sc = new THREE.Vector3();
    for (const it of this.items) {
      const near = Math.abs(-it.z - playerS) < 400;
      if (!near && it.inited) continue;
      it.inited = true;
      let s = 1;
      let y = it.y + Math.sin(time * 2 + it.phase) * 0.18;
      if (it.collected) {
        const k = (time - it.collectedAt) / 0.5;
        if (k > 1) s = 0; else { s = 1 + k * 0.8; s *= (1 - k); y += k * 2.5; }
      }
      if (it.type === 'star') { e.set(0, time * 2.5 + it.phase, 0); s *= 0.85; }
      else e.set(0.25 * Math.sin(time + it.phase), time * 1.4 + it.phase, 0.2 * Math.cos(time * 0.8 + it.phase));
      q.setFromEuler(e); p.set(it.x, y, it.z); sc.set(s, s, s);
      m.compose(p, q, sc);
      it.mesh.setMatrixAt(it.index, m);
      if (it.type === 'present') this.ribbonMesh.setMatrixAt(it.index, m);
    }
    this.ribbonMesh.instanceMatrix.needsUpdate = true;
    this.presentMesh.instanceMatrix.needsUpdate = true;
    this.starMesh.instanceMatrix.needsUpdate = true;
  }

  resetItems() { for (const it of this.items) { it.collected = false; it.inited = false; } this.updateItems(0, 0); }

  buildStart(shadows) {
    // start hut + gate at the summit
    const g = new THREE.Group();
    const y = heightAt(0, 1.5);
    const GZ = 1.5;
    const woodMat = new THREE.MeshStandardMaterial({ color: 0x6b3f22, roughness: 0.85 });
    const postGeo = new THREE.BoxGeometry(0.5, 4, 0.5);
    for (const sx of [-3.5, 3.5]) { const p = new THREE.Mesh(postGeo, woodMat); p.position.set(sx, y + 2, GZ); p.castShadow = shadows; g.add(p); }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(8, 0.6, 0.6), woodMat); beam.position.set(0, y + 4, GZ); g.add(beam);
    const tex = textTexture('START', { bg: '#1f7a4a', w: 512, h: 160, font: '900 110px system-ui, sans-serif' });
    const ban = new THREE.Mesh(new THREE.PlaneGeometry(6, 1.9), new THREE.MeshStandardMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.2, side: THREE.DoubleSide }));
    ban.position.set(0, y + 5.3, GZ); ban.rotation.y = Math.PI; g.add(ban);
    // hut
    const hut = new THREE.Mesh(new THREE.BoxGeometry(6, 3.5, 5), woodMat); hut.position.set(-11, y + 1.75, 9); hut.castShadow = shadows; g.add(hut);
    const roofGeo = new THREE.CylinderGeometry(0.01, 4.6, 2.2, 4, 1); roofGeo.rotateY(Math.PI / 4); roofGeo.scale(1.05, 1, 0.85);
    const roof = new THREE.Mesh(roofGeo, new THREE.MeshStandardMaterial({ color: 0xf4f8ff, roughness: 0.9 })); roof.position.set(-11, y + 4.6, 9); g.add(roof);
    // flags
    const flagCols = [0xd42a2a, 0x1f9a4a, 0xffd54a, 0x2a6ad4, 0xffffff];
    for (let i = 0; i < 9; i++) {
      const f = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.45), new THREE.MeshStandardMaterial({ color: flagCols[i % 5], side: THREE.DoubleSide }));
      f.position.set(-3.5 + i * 7 / 8, y + 3.6 - Math.sin(i / 8 * Math.PI) * 0.4, GZ); g.add(f); this.flags.push(f);
    }
    this.group.add(g);
  }

  // fairy lights on trees lining the night section + village approach
  buildTreeLights() {
    const pts = [];
    const rnd = mulberry32(77);
    for (let s = 2350; s < 3300; s += 7) {
      for (const side of [-1, 1]) {
        if (rnd() < 0.35) continue;
        const hw = halfWidth(s);
        const d = side * (hw + 6 + rnd() * 6);
        const x = centerX(s) + d, z = -s;
        const y = heightAt(x, z);
        // spiral around a cone
        const H = 8 + rnd() * 3;
        for (let k = 0; k < 22; k++) {
          const t = k / 22; const a = t * Math.PI * 7; const r = 2.2 * (1 - t) + 0.2;
          pts.push(new THREE.Vector3(x + Math.cos(a) * r, y + 1.4 + t * H, z + Math.sin(a) * r));
        }
        this.lightTrees = this.lightTrees || [];
        this.lightTrees.push({ x, z, y, H });
      }
    }
    this.makeBulbs(pts, 0.11);
  }

  update(time, playerS) {
    // twinkle bulbs
    const c = new THREE.Color();
    for (const im of this.bulbs) {
      if (!im.userData.t || time - im.userData.t > 0.1) {
        im.userData.t = time;
        const ph = im.userData.phase;
        for (let i = 0; i < im.count; i++) {
          const k = 1.2 + 1.4 * (0.5 + 0.5 * Math.sin(time * 2.2 + ph[i] * 2.1)) ;
          c.setHex(BULB_COLORS[(i + Math.floor(time * 0.5)) % BULB_COLORS.length]).multiplyScalar(k);
          im.setColorAt(i, c);
        }
        im.instanceColor.needsUpdate = true;
      }
    }
    for (let i = 0; i < this.flags.length; i++) { const f = this.flags[i]; f.rotation.y = Math.sin(time * 3 + i) * 0.35; }
    this.updateItems(time, playerS);
  }

  setNight(k) {
    this.poleTops.material.emissiveIntensity = k * 2.5;
  }
}

function mergeSimple(geos, colorIdx) {
  // merge non-indexed with per-part colour flag: 0 = instance colour (white), 1 = gold ribbon
  const parts = geos.map(g => g.index ? g.toNonIndexed() : g);
  let n = 0; for (const g of parts) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3);
  let o = 0;
  parts.forEach((g, k) => {
    pos.set(g.attributes.position.array, o * 3); nor.set(g.attributes.normal.array, o * 3);
    const c = colorIdx[k] === 1 ? [1.0, 0.82, 0.25] : [1, 1, 1];
    for (let i = 0; i < g.attributes.position.count; i++) col.set(c, (o + i) * 3);
    o += g.attributes.position.count;
  });
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}
