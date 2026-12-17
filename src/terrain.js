import * as THREE from 'three';
import { heightAt, lateral, halfWidth, centerX, JUMPS, kickerHeight, mulberry32, smoothstep, FINISH_S, VILLAGE_S, COURSE_LEN, fbm } from './course.js';

export const TILE = 150;

// ---------- snow material with glitter, corduroy and rock on steep slopes ----------
export function makeSnowMaterial(sparkle = true) {
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0.0, vertexColors: true });
  mat.userData.uniforms = { uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSparkle: { value: 1 }, uSnowTint: { value: new THREE.Color(1, 1, 1) } };
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, mat.userData.uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aLat;\nvarying float vLat;\nvarying vec3 vWPos;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvLat = aLat;\nvWPos = (modelMatrix * vec4(transformed,1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform vec3 uSunDir; uniform float uSparkle; uniform vec3 uSnowTint;
varying float vLat; varying vec3 vWPos;
float h13(vec3 p){ return fract(sin(dot(p, vec3(127.1,311.7,74.7)))*43758.5453); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
diffuseColor.rgb *= uSnowTint;
{
  float camDist = length(vWPos - cameraPosition);
  float groom = smoothstep(4.0, 0.0, abs(vLat) - 0.0) ; // vLat holds corduroy mask*lat encoded
  float cord = sin(vLat * 9.0);
  float fade = 1.0 - smoothstep(25.0, 70.0, camDist);
  diffuseColor.rgb *= 1.0 - 0.035 * cord * fade * step(0.001, abs(vLat));
}`)
      .replace('#include <opaque_fragment>', `
{
  vec3 vdir = normalize(cameraPosition - vWPos);
  vec3 cell = floor(vWPos * 7.0);
  float g = h13(cell);
  float tw = fract(g * 17.0 + dot(vdir, vec3(4.1, 6.3, 3.7)) * 2.2);
  float sp = smoothstep(0.985, 1.0, tw) * step(0.6, g);
  float camDist = length(vWPos - cameraPosition);
  sp *= (1.0 - smoothstep(10.0, 45.0, camDist)) * uSparkle * max(dot(normal, normalize(uSunDir)) , 0.2);
  outgoingLight += vec3(sp) * 2.5;
}
#include <opaque_fragment>`);
  };
  return mat;
}

// ---------- tree geometry (merged, vertex-coloured, snow-capped pine) ----------
function coneGeo(r, h, seg, y, color, jitter, rnd) {
  const g = new THREE.ConeGeometry(r, h, seg, 1, true);
  g.translate(0, y + h / 2, 0);
  const pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    if (pos.getY(i) < y + h * 0.5) { pos.setX(i, pos.getX(i) * (1 + (rnd() - 0.5) * jitter)); pos.setZ(i, pos.getZ(i) * (1 + (rnd() - 0.5) * jitter)); pos.setY(i, pos.getY(i) + (rnd() - 0.5) * 0.25); }
  }
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) { const k = 0.85 + rnd() * 0.25; col[i * 3] = color.r * k; col[i * 3 + 1] = color.g * k; col[i * 3 + 2] = color.b * k; }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g.toNonIndexed ? g.toNonIndexed() : g;
}
export function makePineGeometry(variant = 0) {
  const rnd = mulberry32(42 + variant);
  const parts = [];
  const trunk = new THREE.CylinderGeometry(0.18, 0.28, 2.2, 6); trunk.translate(0, 1.1, 0);
  const tc = new Float32Array(trunk.attributes.position.count * 3);
  for (let i = 0; i < tc.length; i += 3) { tc[i] = 0.32; tc[i + 1] = 0.2; tc[i + 2] = 0.12; }
  trunk.setAttribute('color', new THREE.BufferAttribute(tc, 3));
  parts.push(trunk.toNonIndexed());
  const green = new THREE.Color(variant === 1 ? 0x1d4a33 : 0x24543a);
  const snow = new THREE.Color(0xf2f6ff);
  const tiers = 4;
  for (let t = 0; t < tiers; t++) {
    const k = t / (tiers - 1);
    const r = 2.3 * (1 - k * 0.62), h = 3.0 - k * 0.6, y = 1.4 + t * 1.85;
    parts.push(coneGeo(r, h, 8, y, green, 0.25, rnd));
    parts.push(coneGeo(r * 0.82, h * 0.55, 8, y + h * 0.47, snow, 0.3, rnd)); // snow cap
  }
  return mergeGeos(parts);
}
export function mergeGeos(list) {
  let n = 0; for (const g of list) n += g.attributes.position.count;
  const pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
  let o = 0;
  for (const g of list) {
    pos.set(g.attributes.position.array, o * 3);
    if (g.attributes.color) col.set(g.attributes.color.array, o * 3); else col.fill(1, o * 3, (o + g.attributes.position.count) * 3);
    o += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  out.computeVertexNormals();
  return out;
}

function rockGeometry() {
  const g = new THREE.DodecahedronGeometry(1, 0).toNonIndexed();
  const p = g.attributes.position; const rnd = mulberry32(5);
  const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    p.setXYZ(i, p.getX(i) * (1 + rnd() * 0.3), p.getY(i) * 0.7, p.getZ(i) * (1 + rnd() * 0.3));
    const top = p.getY(i) > 0.35; const c = top ? [0.95, 0.97, 1] : [0.33, 0.35, 0.4];
    col.set(c, i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

function treeDensity(s, d, hw) {
  const ad = Math.abs(d);
  if (ad < hw + 4) return 0;
  let base;
  if (s < 300) base = 0.05;
  else if (s < 720) base = 0.22;
  else if (s < 1520) base = 1.0;
  else if (s < 2330) base = 0.5;
  else if (s < 3020) base = 0.65;
  else base = 0.35;
  if (s > VILLAGE_S - 160 && ad < 150) base *= 0.25;
  const edge = smoothstep(hw + 3, hw + 9, ad);
  const far = 1 - smoothstep(200, 420, ad) * 0.75;
  return base * edge * far;
}

const tmpN = new THREE.Vector3();
export class Terrain {
  constructor(scene, quality, shadows) {
    this.scene = scene; this.quality = quality;
    this.tiles = new Map();
    this.queue = [];
    this.mat = makeSnowMaterial();
    this.treeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0 });
    this.rockMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
    this.treeGeos = [makePineGeometry(0), makePineGeometry(1)];
    this.rockGeo = rockGeometry();
    this.shadows = shadows;
    this.colliders = new Map(); // tileKey -> [{x,z,r}]
    this.treeDensityMul = quality === 'low' ? 0.45 : quality === 'medium' ? 0.7 : 1;
    this.radius = quality === 'low' ? 700 : 950;
    this.buildKickers();
  }

  lodFor(dist) { return dist < 330 ? (this.quality === 'low' ? 40 : 60) : dist < 650 ? 22 : 9; }

  update(px, pz, budgetMs = 4) {
    // desired tile set
    const R = this.radius;
    const want = new Map();
    const ix0 = Math.floor((px - R) / TILE), ix1 = Math.floor((px + R) / TILE);
    const iz0 = Math.floor((pz - R) / TILE), iz1 = Math.floor((pz + R) / TILE);
    for (let iz = iz0; iz <= iz1; iz++) for (let ix = ix0; ix <= ix1; ix++) {
      const cx = (ix + 0.5) * TILE, cz = (iz + 0.5) * TILE;
      const dist = Math.hypot(cx - px, cz - pz);
      if (dist > R + TILE * 0.7) continue;
      const s = -cz; if (s < -500 || s > COURSE_LEN + 600) continue;
      const lat = Math.abs(cx - centerX(Math.min(Math.max(s, 0), COURSE_LEN)));
      if (lat > 620) continue;
      // prefer forward (downhill) tiles; drop far tiles behind
      if (cz > pz + 450 && dist > 450) continue;
      want.set(ix + ',' + iz, { ix, iz, lod: this.lodFor(Math.max(0, dist - TILE * 0.5)), dist });
    }
    // remove unwanted
    for (const [k, t] of this.tiles) if (!want.has(k)) { this.disposeTile(t); this.tiles.delete(k); this.colliders.delete(k); }
    // queue changes sorted by distance
    const todo = [];
    for (const [k, w] of want) { const t = this.tiles.get(k); if (!t || t.lod !== w.lod) todo.push([k, w]); }
    todo.sort((a, b) => a[1].dist - b[1].dist);
    const t0 = performance.now();
    for (const [k, w] of todo) {
      const old = this.tiles.get(k);
      const tile = this.buildTile(w.ix, w.iz, w.lod, w.dist, old);
      if (old) this.disposeTile(old, true);
      this.tiles.set(k, tile);
      if (performance.now() - t0 > budgetMs) break;
    }
    return todo.length;
  }

  disposeTile(t, keepTrees = false) {
    this.scene.remove(t.mesh); t.mesh.geometry.dispose();
    if (!keepTrees) for (const m of t.props) { this.scene.remove(m); m.dispose && m.dispose(); }
  }

  buildTile(ix, iz, res, dist, old) {
    const x0 = ix * TILE, z0 = iz * TILE, step = TILE / res;
    const N = res + 3; // with 1-sample border
    const H = new Float32Array(N * N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) H[j * N + i] = heightAt(x0 + (i - 1) * step, z0 + (j - 1) * step, false);
    const vcount = (res + 1) * (res + 1) + (res + 1) * 4;
    const pos = new Float32Array(vcount * 3), nor = new Float32Array(vcount * 3), col = new Float32Array(vcount * 3), lat = new Float32Array(vcount);
    let v = 0;
    const put = (x, y, z, nx, ny, nz, c, l) => { pos[v * 3] = x; pos[v * 3 + 1] = y; pos[v * 3 + 2] = z; nor[v * 3] = nx; nor[v * 3 + 1] = ny; nor[v * 3 + 2] = nz; col[v * 3] = c[0]; col[v * 3 + 1] = c[1]; col[v * 3 + 2] = c[2]; lat[v] = l; v++; };
    const rock = [0.42, 0.44, 0.5], snowC = [1, 1, 1];
    const cc = [0, 0, 0];
    const vert = (i, j, dropY = 0) => {
      const h = H[(j + 1) * N + (i + 1)];
      const hl = H[(j + 1) * N + i], hr = H[(j + 1) * N + i + 2], hd = H[j * N + i + 1], hu = H[(j + 2) * N + i + 1];
      let nx = hl - hr, ny = 2 * step, nz = hd - hu; const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
      const x = x0 + i * step, z = z0 + j * step;
      // colour: rock on steep faces, bluish snow in hollows
      const steep = smoothstep(0.78, 0.6, ny);
      const n = fbm(x * 0.05, z * 0.05, 2);
      const blue = 0.03 + 0.03 * n;
      for (let k = 0; k < 3; k++) cc[k] = snowC[k] * (1 - steep) + rock[k] * steep;
      cc[0] -= blue; cc[1] -= blue * 0.5;
      // corduroy: encode lateral distance inside groomed corridor (0 elsewhere)
      const s = -z, d = lateral(x, z), hw = halfWidth(s);
      const lv = (Math.abs(d) < hw - 2 && s > 30 && s < FINISH_S) ? d : 0;
      put(x, h - dropY, z, nx, ny, nz, cc, lv);
    };
    for (let j = 0; j <= res; j++) for (let i = 0; i <= res; i++) vert(i, j);
    const main = v;
    // skirts
    const skirt = step * 1.5 + 2;
    const sk = [];
    for (let i = 0; i <= res; i++) { sk.push(v); vert(i, 0, skirt); }
    for (let i = 0; i <= res; i++) { sk.push(v); vert(i, res, skirt); }
    for (let j = 0; j <= res; j++) { sk.push(v); vert(0, j, skirt); }
    for (let j = 0; j <= res; j++) { sk.push(v); vert(res, j, skirt); }
    const idx = [];
    const R1 = res + 1;
    for (let j = 0; j < res; j++) for (let i = 0; i < res; i++) {
      const a = j * R1 + i, b = a + 1, c = a + R1, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
    const S = main;
    for (let i = 0; i < res; i++) { // top edge (j=0)
      const a = i, b = i + 1, sa = S + i, sb = S + i + 1; idx.push(a, b, sa, b, sb, sa);
    }
    for (let i = 0; i < res; i++) { const a = res * R1 + i, b = a + 1, sa = S + R1 + i, sb = sa + 1; idx.push(a, sa, b, b, sa, sb); }
    for (let j = 0; j < res; j++) { const a = j * R1, b = (j + 1) * R1, sa = S + 2 * R1 + j, sb = sa + 1; idx.push(a, sa, b, b, sa, sb); }
    for (let j = 0; j < res; j++) { const a = j * R1 + res, b = (j + 1) * R1 + res, sa = S + 3 * R1 + j, sb = sa + 1; idx.push(a, b, sa, b, sb, sa); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aLat', new THREE.BufferAttribute(lat, 1));
    g.setIndex(vcount > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
    g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, this.mat);
    mesh.receiveShadow = this.shadows;
    mesh.matrixAutoUpdate = false;
    this.scene.add(mesh);
    const tile = { mesh, lod: res, props: old ? old.props : [] };
    if (!old) this.buildProps(tile, ix, iz);
    return tile;
  }

  buildProps(tile, ix, iz) {
    const x0 = ix * TILE, z0 = iz * TILE;
    const rnd = mulberry32((ix * 73856093) ^ (iz * 19349663));
    const spacing = 7;
    const n = Math.floor(TILE / spacing);
    const mats = [[], []];
    const rocks = [];
    const colliders = [];
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const x = x0 + (i + rnd()) * spacing, z = z0 + (j + rnd()) * spacing;
      const s = -z; const d = lateral(x, z); const hw = halfWidth(s);
      const dens = treeDensity(s, d, hw) * this.treeDensityMul;
      const r = rnd();
      if (r < dens) {
        const y = heightAt(x, z, false);
        const ny = (() => { const hx = heightAt(x + 1, z, false) - y, hz = heightAt(x, z + 1, false) - y; return 1 / Math.sqrt(1 + hx * hx + hz * hz); })();
        if (ny < 0.72) continue;
        const scale = 0.85 + rnd() * 0.9;
        q.setFromAxisAngle(up, rnd() * Math.PI * 2);
        sc.set(scale * (0.9 + rnd() * 0.2), scale, scale * (0.9 + rnd() * 0.2));
        p.set(x, y - 0.3, z);
        m4.compose(p, q, sc);
        mats[rnd() < 0.5 ? 0 : 1].push(m4.clone());
        if (Math.abs(d) < hw + 30) colliders.push({ x, z, r: 0.55 * scale + 0.35, h: y });
      } else if (r > 0.985 && Math.abs(d) > hw + 2) {
        const y = heightAt(x, z, false);
        const scale = 0.6 + rnd() * 1.8;
        q.setFromEuler(new THREE.Euler(rnd() * 0.4, rnd() * 6.28, rnd() * 0.4));
        sc.set(scale * 1.3, scale, scale);
        p.set(x, y - scale * 0.25, z);
        m4.compose(p, q, sc);
        rocks.push(m4.clone());
        if (Math.abs(d) < hw + 30) colliders.push({ x, z, r: scale * 1.1, h: y, rock: true });
      }
    }
    for (let k = 0; k < 2; k++) {
      if (!mats[k].length) continue;
      const im = new THREE.InstancedMesh(this.treeGeos[k], this.treeMat, mats[k].length);
      mats[k].forEach((m, i) => im.setMatrixAt(i, m));
      im.castShadow = this.shadows; im.receiveShadow = false;
      im.computeBoundingSphere();
      this.scene.add(im); tile.props.push(im);
    }
    if (rocks.length) {
      const im = new THREE.InstancedMesh(this.rockGeo, this.rockMat, rocks.length);
      rocks.forEach((m, i) => im.setMatrixAt(i, m));
      im.castShadow = this.shadows; im.receiveShadow = this.shadows;
      im.computeBoundingSphere();
      this.scene.add(im); tile.props.push(im);
    }
    this.colliders.set(ix + ',' + iz, colliders);
  }

  // nearby colliders for physics
  nearColliders(x, z) {
    const ix = Math.floor(x / TILE), iz = Math.floor(z / TILE);
    const out = [];
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const c = this.colliders.get((ix + dx) + ',' + (iz + dz));
      if (c) for (const o of c) if (Math.abs(o.x - x) < 6 && Math.abs(o.z - z) < 6) out.push(o);
    }
    return out;
  }

  // ---------- kickers: fine meshes with blue lip line ----------
  buildKickers() {
    this.kickers = new THREE.Group();
    for (const j of JUMPS) {
      const s0 = j.lip - j.len - 1.5, s1 = j.lip + 3, nS = Math.ceil((s1 - s0) / 0.4);
      const dW = j.w + 3, nD = Math.ceil(dW * 2 / 0.5);
      const pos = [], col = [], idx = [];
      for (let a = 0; a <= nS; a++) {
        const s = s0 + (s1 - s0) * a / nS;
        const cx = centerX(s);
        for (let b = 0; b <= nD; b++) {
          const d = -dW + 2 * dW * b / nD;
          const x = cx + d, z = -s;
          const base = heightAt(x, z, false);
          const kh = kickerHeight(j, s, lateral(x, z));
          const y = base + kh + (kh > 0.01 ? 0.03 : -0.15);
          pos.push(x, y, z);
          const lipLine = s > j.lip - 0.7 && s <= j.lip + 0.01 && kh > 0.2;
          const c = lipLine ? [0.15, 0.35, 0.95] : [0.97, 0.98, 1];
          col.push(...c);
        }
      }
      const W = nD + 1;
      for (let a = 0; a < nS; a++) for (let b = 0; b < nD; b++) { const i0 = a * W + b; idx.push(i0, i0 + W, i0 + 1, i0 + 1, i0 + W, i0 + W + 1); }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.setAttribute('aLat', new THREE.Float32BufferAttribute(new Float32Array(pos.length / 3), 1));
      g.setIndex(idx); g.computeVertexNormals();
      const m = new THREE.Mesh(g, this.mat); m.castShadow = this.shadows; m.receiveShadow = this.shadows;
      this.kickers.add(m);
    }
    this.scene.add(this.kickers);
  }
}

// ---------- distant mountain ring (vista) ----------
export function makeMountainRing() {
  const seg = 220, rings = 7;
  const pos = [], col = [], idx = [];
  const cx = 0, cz = -1700, cy = -700;
  for (let r = 0; r < rings; r++) {
    const rad = 2600 + r * 260;
    for (let i = 0; i <= seg; i++) {
      const a = i / seg * Math.PI * 2;
      const x = cx + Math.cos(a) * rad, z = cz + Math.sin(a) * rad * 1.25;
      const n = fbmRidge(Math.cos(a) * 3 + r * 0.3, Math.sin(a) * 3 + r * 0.2);
      const ridgeH = (r === 0 || r === rings - 1) ? 0 : (300 + n * 900) * Math.sin(r / (rings - 1) * Math.PI) ** 0.6;
      pos.push(x, cy + ridgeH - (r === rings - 1 ? 200 : 0), z);
      const hN = ridgeH / 1100;
      col.push(hN, n, 0);
    }
  }
  const W = seg + 1;
  for (let r = 0; r < rings - 1; r++) for (let i = 0; i < seg; i++) { const a = r * W + i; idx.push(a, a + 1, a + W, a + 1, a + W + 1, a + W); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx); g.computeVertexNormals();
  const uniforms = { uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSun: { value: new THREE.Color() }, uAmb: { value: new THREE.Color() }, uHaze: { value: new THREE.Color() }, uHazeAmt: { value: 0.55 } };
  const mat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: `varying vec3 vN; varying vec3 vC; varying vec3 vW;
      void main(){ vN = normalize(normal); vC = color; vec4 w = modelMatrix*vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix*viewMatrix*w; }`,
    fragmentShader: `uniform vec3 uSunDir, uSun, uAmb, uHaze; uniform float uHazeAmt; varying vec3 vN; varying vec3 vC; varying vec3 vW;
      void main(){
        vec3 n = normalize(vN);
        float snow = smoothstep(0.55, 0.8, n.y + vC.x*0.25);
        vec3 base = mix(vec3(0.25,0.28,0.35), vec3(0.95,0.97,1.0), snow);
        float dif = max(dot(n, normalize(uSunDir)), 0.0);
        vec3 c = base * (uAmb + uSun * dif * 0.9);
        float haze = uHazeAmt * (0.55 + 0.45*(1.0 - smoothstep(-700.0, 600.0, vW.y)));
        c = mix(c, uHaze, haze);
        gl_FragColor = vec4(c, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    vertexColors: true, fog: false,
  });
  const m = new THREE.Mesh(g, mat);
  m.frustumCulled = false;
  m.userData.uniforms = uniforms;
  return m;
}
function fbmRidge(x, y) {
  let s = 0, a = 0.5, f = 1;
  for (let i = 0; i < 5; i++) { const n = 1 - Math.abs(Math.sin(x * f * 1.7 + Math.cos(y * f * 1.3) * 1.9) * Math.cos(y * f * 1.1 - x * f * 0.6)); s += a * n * n; f *= 2.07; a *= 0.5; }
  return s;
}
