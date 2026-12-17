import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { heightAt, centerX, centerDX, halfWidth, VILLAGE_S, FINISH_S, mulberry32, normalAt } from './course.js';
import { makePineGeometry } from './terrain.js';
import { buildClawdGeometry } from './clawd.js';

function colored(g, hex) {
  g = g.index ? g.toNonIndexed() : g;
  const c = new THREE.Color(hex); const n = g.attributes.position.count; const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  if (g.attributes.uv) g.deleteAttribute('uv');
  return g;
}
function place(g, x, y, z, ry = 0, sx = 1, sy = 1, sz = 1) {
  const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0)), new THREE.Vector3(sx, sy, sz));
  g.applyMatrix4(m); return g;
}

function glowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,200,120,1)'); gr.addColorStop(0.35, 'rgba(255,170,80,0.45)'); gr.addColorStop(1, 'rgba(255,140,60,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); return t;
}

export class Village {
  constructor(scene, shadows) {
    this.scene = scene;
    this.group = new THREE.Group(); scene.add(this.group);
    this.center = new THREE.Vector3(centerX(VILLAGE_S + 45), 0, -(VILLAGE_S + 45));
    this.center.y = heightAt(this.center.x, this.center.z);
    this.chimneys = [];
    this.windowMats = [];
    this.buildCabins(shadows);
    this.buildTree(shadows);
    this.buildLamps();
    this.buildSnowmen(shadows);
    this.buildCrowd();
    // warm glow over the plaza (the tree + cabins)
    this.plazaLight = new THREE.PointLight(0xffb36b, 0, 140, 1.6);
    this.plazaLight.position.set(this.center.x, this.center.y + 9, this.center.z + 25);
    scene.add(this.plazaLight);
  }

  buildCabins(shadows) {
    const rnd = mulberry32(2024);
    const walls = [], roofs = [], windows = [], trim = [], bulbs = [];
    const wallCols = [0x8a3324, 0x6b3f22, 0x7a2a2a, 0x3f5a3a, 0x5a3a24, 0x9a5a2a];
    const C = this.center;
    const spots = [];
    for (let i = 0; i < 16; i++) {
      const a = -Math.PI * 0.12 + (i / 15) * Math.PI * 1.24 + (rnd() - 0.5) * 0.08; // fan away from the approach (approach comes from +z)
      const r = 48 + (i % 3) * 20 + rnd() * 8;
      const ang = a + Math.PI; // opens toward +z
      spots.push([C.x + Math.cos(ang) * r * 1.05, C.z + Math.sin(ang) * r * 0.9 - 10]);
    }
    // a few cabins lining the final approach too
    for (let k = 0; k < 6; k++) { const s = FINISH_S - 120 + k * 32; const side = k % 2 ? 1 : -1; spots.push([centerX(s) + side * (halfWidth(s) + 14 + rnd() * 6), -s]); }
    for (const [x, z] of spots) {
      const w = 6 + rnd() * 3, d = 5 + rnd() * 2.5, h = 3.2 + rnd() * 1.4;
      const y = heightAt(x, z) - 0.4;
      const ry = Math.atan2(C.x - x, C.z - z) + (rnd() - 0.5) * 0.3; // face the plaza
      const col = wallCols[Math.floor(rnd() * wallCols.length)];
      walls.push(place(colored(new THREE.BoxGeometry(w, h, d), col), x, y + h / 2, z, ry));
      // gable roof: triangular prism with snow
      const roofH = 2.2 + rnd() * 0.8;
      const shape = new THREE.Shape(); shape.moveTo(-w / 2 - 0.6, 0); shape.lineTo(0, roofH); shape.lineTo(w / 2 + 0.6, 0); shape.lineTo(-w / 2 - 0.6, 0);
      const rg = new THREE.ExtrudeGeometry(shape, { depth: d + 1.2, bevelEnabled: false }); rg.translate(0, 0, -(d + 1.2) / 2);
      roofs.push(place(colored(rg, 0xf6f9ff), x, y + h, z, ry));
      // snow lip / dark eave trim
      trim.push(place(colored(new THREE.BoxGeometry(w + 1.3, 0.25, d + 1.3), 0x3a2414), x, y + h + 0.05, z, ry));
      // chimney
      const cx = (rnd() - 0.5) * w * 0.5, cz = (rnd() - 0.5) * d * 0.4;
      const cos = Math.cos(ry), sin = Math.sin(ry);
      const wx = x + cx * cos + cz * sin, wz = z - cx * sin + cz * cos;
      walls.push(place(colored(new THREE.BoxGeometry(0.9, 2.8, 0.9), 0x5a5050), wx, y + h + roofH * 0.6 + 0.8, wz, ry));
      roofs.push(place(colored(new THREE.BoxGeometry(1.1, 0.25, 1.1), 0xffffff), wx, y + h + roofH * 0.6 + 2.25, wz, ry));
      this.chimneys.push(new THREE.Vector3(wx, y + h + roofH * 0.6 + 2.4, wz));
      // windows (front + sides) and door
      const front = (lx, ly, ww, wh, depthOff = d / 2 + 0.03) => {
        const g = new THREE.PlaneGeometry(ww, wh);
        g.translate(lx, ly, depthOff);
        return place(g, x, y, z, ry);
      };
      windows.push(colored(front(-w * 0.28, h * 0.55, 1.1, 1.0), 0xffc46b));
      windows.push(colored(front(w * 0.28, h * 0.55, 1.1, 1.0), 0xffb35a));
      const door = new THREE.BoxGeometry(1.2, 2.1, 0.1); door.translate(0, 1.05, d / 2 + 0.04);
      trim.push(colored(place(door, x, y, z, ry), 0x2a1a10));
      const wreath = new THREE.TorusGeometry(0.32, 0.1, 6, 14); wreath.translate(0, 1.6, d / 2 + 0.14);
      trim.push(colored(place(wreath, x, y, z, ry), 0x1f6a35));
      const side = new THREE.PlaneGeometry(1.0, 0.9); side.rotateY(Math.PI / 2); side.translate(w / 2 + 0.03, h * 0.55, 0);
      windows.push(colored(place(side, x, y, z, ry), 0xffc46b));
      // window frames (cross)
      for (const lx of [-w * 0.28, w * 0.28]) {
        const f1 = new THREE.BoxGeometry(1.25, 0.08, 0.05); f1.translate(lx, h * 0.55, d / 2 + 0.05);
        const f2 = new THREE.BoxGeometry(0.08, 1.15, 0.05); f2.translate(lx, h * 0.55, d / 2 + 0.05);
        trim.push(colored(place(f1, x, y, z, ry), 0xf0e6d0), colored(place(f2, x, y, z, ry), 0xf0e6d0));
      }
      // eave bulbs
      const n = 9;
      for (let k = 0; k <= n; k++) {
        const lx = -w / 2 - 0.5 + (w + 1) * k / n; const lz = d / 2 + 0.7;
        bulbs.push(new THREE.Vector3(x + lx * cos + lz * sin, y + h - 0.15 - Math.sin(k / n * Math.PI * 3) * 0.12, z - lx * sin + lz * cos));
      }
    }
    const std = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 });
    const wallMesh = new THREE.Mesh(mergeGeometries(walls.map(g => g.index ? g.toNonIndexed() : g)), std);
    const roofMesh = new THREE.Mesh(mergeGeometries(roofs.map(g => g.index ? g.toNonIndexed() : g)), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }));
    const trimMesh = new THREE.Mesh(mergeGeometries(trim.map(g => g.index ? g.toNonIndexed() : g)), std);
    const winMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false, color: new THREE.Color(1.6, 1.3, 1.0) });
    this.windowMat = winMat;
    const winMesh = new THREE.Mesh(mergeGeometries(windows.map(g => { if (g.attributes.uv) g.deleteAttribute('uv'); return g.index ? g.toNonIndexed() : g; })), winMat);
    for (const m of [wallMesh, roofMesh, trimMesh]) { m.castShadow = shadows; m.receiveShadow = shadows; }
    this.group.add(wallMesh, roofMesh, trimMesh, winMesh);
    this.eaveBulbs = bulbs;
  }

  buildTree(shadows) {
    const C = this.center;
    const g = makePineGeometry(0);
    const tree = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }));
    tree.scale.setScalar(2.1);
    tree.position.set(C.x, C.y - 0.5, C.z);
    tree.castShadow = shadows;
    this.group.add(tree);
    this.treeTop = new THREE.Vector3(C.x, C.y + 2.1 * 9.2, C.z);
    // star
    const starShape = new THREE.Shape();
    for (let i = 0; i < 10; i++) { const r = i % 2 ? 0.5 : 1.2; const a = i / 10 * Math.PI * 2 + Math.PI / 2; i ? starShape.lineTo(Math.cos(a) * r, Math.sin(a) * r) : starShape.moveTo(Math.cos(a) * r, Math.sin(a) * r); }
    const sg = new THREE.ExtrudeGeometry(starShape, { depth: 0.3, bevelEnabled: true, bevelSize: 0.1, bevelThickness: 0.1 }); sg.center();
    this.star = new THREE.Mesh(sg, new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 2.4, 0.8), toneMapped: false }));
    this.star.position.copy(this.treeTop).y += 0.6;
    this.group.add(this.star);
    // spiral lights
    const pts = [];
    for (let k = 0; k < 160; k++) {
      const t = k / 160; const a = t * Math.PI * 12; const r = (2.3 * (1 - t * 0.85) + 0.3) * 2.1;
      pts.push(new THREE.Vector3(C.x + Math.cos(a) * r, C.y + 2.2 + t * 16.5, C.z + Math.sin(a) * r));
    }
    this.treeBulbs = pts;
    // presents under the tree
    const cols = [0xd42a2a, 0x1f9a4a, 0x2a6ad4, 0xffd54a, 0xb03ad4];
    const rnd = mulberry32(9);
    const geos = [];
    for (let i = 0; i < 14; i++) {
      const a = rnd() * Math.PI * 2, r = 4 + rnd() * 2.5, s = 0.7 + rnd() * 0.9;
      const bx = colored(new THREE.BoxGeometry(s, s * 0.8, s), cols[i % 5]);
      geos.push(place(bx, C.x + Math.cos(a) * r, C.y + s * 0.4 - 0.1, C.z + Math.sin(a) * r, rnd() * 3));
      const rb = colored(new THREE.BoxGeometry(s * 1.02, s * 0.82, s * 0.18), 0xffe08a);
      geos.push(place(rb, C.x + Math.cos(a) * r, C.y + s * 0.4 - 0.1, C.z + Math.sin(a) * r, 0));
    }
    const pm = new THREE.Mesh(mergeGeometries(geos.map(g => g.index ? g.toNonIndexed() : g)), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 }));
    pm.castShadow = shadows; this.group.add(pm);
  }

  buildLamps() {
    const C = this.center;
    const spots = [];
    for (let s = 2960; s < FINISH_S + 30; s += 28) for (const side of [-1, 1]) {
      const dx = centerDX(s); const k = Math.sqrt(1 + dx * dx);
      spots.push([centerX(s) + side * (halfWidth(s) + 3) * k, -s]);
    }
    for (let i = 0; i < 14; i++) { const a = i / 14 * Math.PI * 2; spots.push([C.x + Math.cos(a) * 22, C.z + Math.sin(a) * 22]); }
    const postGeos = [], lanternPts = [];
    for (const [x, z] of spots) {
      const y = heightAt(x, z);
      postGeos.push(place(colored(new THREE.CylinderGeometry(0.08, 0.12, 4, 6), 0x1a1a1a), x, y + 2, z));
      postGeos.push(place(colored(new THREE.ConeGeometry(0.45, 0.4, 6), 0x1a1a1a), x, y + 4.55, z));
      lanternPts.push(new THREE.Vector3(x, y + 4.15, z));
    }
    this.group.add(new THREE.Mesh(mergeGeometries(postGeos.map(g => g.index ? g.toNonIndexed() : g)), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.5 })));
    const lg = new THREE.SphereGeometry(0.28, 10, 8);
    const lanterns = new THREE.InstancedMesh(lg, new THREE.MeshBasicMaterial({ color: new THREE.Color(3.0, 2.0, 1.0), toneMapped: false }), lanternPts.length);
    const m = new THREE.Matrix4();
    lanternPts.forEach((p, i) => { m.makeTranslation(p.x, p.y, p.z); lanterns.setMatrixAt(i, m); });
    this.group.add(lanterns);
    this.lanternMesh = lanterns;
    // light pools on the snow (additive decals)
    const tex = glowTexture();
    const poolMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.0, polygonOffset: true, polygonOffsetFactor: -4 });
    const pg = new THREE.PlaneGeometry(14, 14); pg.rotateX(-Math.PI / 2);
    const pools = new THREE.InstancedMesh(pg, poolMat, lanternPts.length);
    const n = new THREE.Vector3(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    lanternPts.forEach((p, i) => {
      const y = heightAt(p.x, p.z); normalAt(p.x, p.z, n); q.setFromUnitVectors(up, n);
      m.compose(new THREE.Vector3(p.x, y + 0.08, p.z), q, new THREE.Vector3(1, 1, 1)); pools.setMatrixAt(i, m);
    });
    pools.renderOrder = 2;
    this.group.add(pools);
    this.poolMat = poolMat;
    this.lanternPts = lanternPts;
  }

  buildSnowmen(shadows) {
    const C = this.center; const geos = [];
    const spots = [[C.x + 14, C.z + 16], [C.x - 16, C.z + 12], [centerX(FINISH_S - 40) - 22, -(FINISH_S - 40)]];
    for (const [x, z] of spots) {
      const y = heightAt(x, z) - 0.2;
      geos.push(place(colored(new THREE.SphereGeometry(1.1, 16, 12), 0xffffff), x, y + 1, z));
      geos.push(place(colored(new THREE.SphereGeometry(0.78, 16, 12), 0xffffff), x, y + 2.5, z));
      geos.push(place(colored(new THREE.SphereGeometry(0.55, 16, 12), 0xffffff), x, y + 3.6, z));
      const nose = new THREE.ConeGeometry(0.1, 0.5, 8); nose.rotateX(Math.PI / 2);
      const ry = Math.atan2(C.x - x, C.z - z);
      const fwd = (dist, h, g, col) => geos.push(place(colored(g, col), x + Math.sin(ry) * dist, y + h, z + Math.cos(ry) * dist, ry));
      fwd(0.7, 3.6, nose, 0xff7a1a);
      fwd(0.5, 3.75, new THREE.SphereGeometry(0.06, 6, 6).translate(0.18, 0, 0), 0x111111);
      fwd(0.5, 3.75, new THREE.SphereGeometry(0.06, 6, 6).translate(-0.18, 0, 0), 0x111111);
      geos.push(place(colored(new THREE.CylinderGeometry(0.35, 0.4, 0.55, 12), 0x181818), x, y + 4.25, z));
      geos.push(place(colored(new THREE.CylinderGeometry(0.6, 0.6, 0.06, 16), 0x181818), x, y + 3.98, z));
      geos.push(place(colored(new THREE.TorusGeometry(0.62, 0.13, 6, 16).rotateX(Math.PI / 2), 0xd42a2a), x, y + 3.15, z));
    }
    const m = new THREE.Mesh(mergeGeometries(geos.map(g => g.index ? g.toNonIndexed() : g)), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }));
    m.castShadow = shadows; this.group.add(m);
  }

  buildCrowd() {
    const geo = buildClawdGeometry();
    const n = 18;
    this.crowdMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, emissive: 0xd97757, emissiveIntensity: 0 });
    this.crowd = new THREE.InstancedMesh(geo, this.crowdMat, n);
    this.crowdData = [];
    const rnd = mulberry32(31);
    for (let i = 0; i < n; i++) {
      const side = i % 2 ? 1 : -1;
      const s = FINISH_S + 6 + Math.floor(i / 2) * 3.2 + rnd() * 2;
      const hw = Math.min(halfWidth(s), 40);
      const x = centerX(s) + side * (12 + rnd() * 6 + (i % 4) * 1.5), z = -s;
      this.crowdData.push({ x, z, y: heightAt(x, z), phase: rnd() * 6, speed: 5 + rnd() * 3, ry: side > 0 ? -Math.PI / 2 : Math.PI / 2, scale: 0.75 + rnd() * 0.3 });
    }
    this.crowd.castShadow = true;
    this.crowd.frustumCulled = false;
    this.group.add(this.crowd);
    this.update(0, 0, 0);
  }

  setNight(k) {
    this.crowdMat.emissiveIntensity = 0.28 * k;
    this.plazaLight.intensity = 900 * k;
  }
  update(time, night, excite) {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), p = new THREE.Vector3(), sc = new THREE.Vector3();
    this.crowdData.forEach((c, i) => {
      const hop = Math.max(0, Math.sin(time * c.speed * (0.6 + excite) + c.phase)) * (0.25 + excite * 0.8);
      e.set(0, c.ry + Math.sin(time * 2 + c.phase) * 0.4, Math.sin(time * c.speed + c.phase) * 0.12 * (1 + excite));
      q.setFromEuler(e); p.set(c.x, c.y + hop, c.z);
      const squash = 1 - Math.max(0, -Math.sin(time * c.speed * (0.6 + excite) + c.phase)) * 0.1;
      sc.set(c.scale / squash ** 0.5, c.scale * squash, c.scale / squash ** 0.5);
      m.compose(p, q, sc); this.crowd.setMatrixAt(i, m);
    });
    this.crowd.instanceMatrix.needsUpdate = true;
    this.poolMat.opacity = 0.75 * night;
    this.star.rotation.y = time * 0.6;
    const k = 0.4 + 0.6 * night;
    this.windowMat.color.setRGB(1.6 * k + 0.2, 1.25 * k + 0.15, 0.9 * k + 0.1);
  }
}
