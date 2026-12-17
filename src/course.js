// Course definition: a single analytic height function shared by physics and rendering.
// The course runs from s=0 (summit) toward -Z. World z = -s.

export const COURSE_LEN = 3420;
export const FINISH_S = 3240;
export const VILLAGE_S = 3330;

// ---------- deterministic noise ----------
function hash2(ix, iz) {
  let h = Math.imul(ix, 374761393) + Math.imul(iz, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}
function vnoise(x, z) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx = x - ix, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz), b = hash2(ix + 1, iz), c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  return (a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz) * 2 - 1;
}
export function fbm(x, z, oct = 4) {
  let s = 0, a = 0.5, f = 1;
  for (let i = 0; i < oct; i++) { s += a * vnoise(x * f, z * f); f *= 2.03; a *= 0.5; }
  return s;
}
function ridged(x, z, oct = 4) {
  let s = 0, a = 0.5, f = 1;
  for (let i = 0; i < oct; i++) { const n = 1 - Math.abs(vnoise(x * f + 17.3 * i, z * f)); s += a * n * n; f *= 2.1; a *= 0.5; }
  return s;
}
export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;

// ---------- sections ----------
export const SECTIONS = [
  { s: 0, name: 'Sunny Summit', sub: 'Elevation 3,120 m' },
  { s: 720, name: 'Pine Forest', sub: 'Watch the trees' },
  { s: 1520, name: 'Sunset Ridge', sub: 'Golden hour' },
  { s: 2330, name: 'Aurora Valley', sub: 'Night falls' },
  { s: 3020, name: 'Holly Village', sub: 'Almost home' },
];
export function sectionIndex(s) {
  let i = 0;
  for (let k = 0; k < SECTIONS.length; k++) if (s >= SECTIONS[k].s) i = k;
  return i;
}

// ---------- jumps ----------
// lip: s of takeoff lip; len: ramp length; h: lip height above base; w: half width
// drop: extra elevation lost after the lip over dropLen (landing hill)
export const JUMPS = [
  { lip: 330, len: 12, h: 1.8, w: 7, drop: 2, dropLen: 30, name: 'Warm-up Kicker' },
  { lip: 590, len: 16, h: 3.0, w: 8, drop: 10, dropLen: 60, name: 'Summit Drop', big: true },
  { lip: 960, len: 13, h: 2.2, w: 7, drop: 4, dropLen: 40, name: 'Pine Hop' },
  { lip: 1380, len: 17, h: 3.2, w: 8, drop: 12, dropLen: 64, name: 'Timber Gap', big: true },
  { lip: 1860, len: 22, h: 4.6, w: 9, drop: 26, dropLen: 95, name: 'Sunset Gap', big: true, hero: true },
  { lip: 2170, len: 13, h: 2.4, w: 7, drop: 5, dropLen: 40, name: 'Ridge Kicker' },
  { lip: 2520, len: 16, h: 3.2, w: 8, drop: 12, dropLen: 60, name: 'Starlight Booter', big: true },
  { lip: 2830, len: 24, h: 5.0, w: 9.5, drop: 32, dropLen: 105, name: 'Aurora Leap', big: true, hero: true },
];

const ROLLERS = [
  { s0: 760, s1: 860, amp: 1.0, wave: 22 },
  { s0: 1150, s1: 1270, amp: 1.3, wave: 26 },
  { s0: 2010, s1: 2100, amp: 1.2, wave: 24 },
  { s0: 2640, s1: 2740, amp: 1.1, wave: 25 },
];

// ---------- grade (downhill slope) profile ----------
function baseGrade(s) {
  // gentle summit start, steeper bowl, forest medium, steep ridge, valley, run-out
  let g;
  if (s < 20) g = 0.0;
  else if (s < 80) g = lerp(0.0, 0.34, smoothstep(20, 80, s));
  else if (s < 700) g = 0.30 + 0.05 * Math.sin(s / 70);
  else if (s < 1500) g = 0.26 + 0.05 * Math.sin(s / 55 + 1);
  else if (s < 2300) g = 0.32 + 0.06 * Math.sin(s / 80 + 2);
  else if (s < 2960) g = 0.28 + 0.05 * Math.sin(s / 60);
  else g = lerp(0.28, 0.0, smoothstep(2960, FINISH_S + 60, s));
  return g;
}
function dropShape(t) { return smoothstep(0, 0.1, t) * (1 - smoothstep(0.78, 1, t)); }
const DROP_NORM = (() => { let a = 0; for (let i = 0; i < 1000; i++) a += dropShape((i + 0.5) / 1000) / 1000; return a; })();
function jumpDropGrade(s) {
  let g = 0;
  for (const j of JUMPS) {
    const a = j.lip + 2, b = a + j.dropLen;
    if (s > a && s < b) g += (j.drop / j.dropLen) * dropShape((s - a) / j.dropLen) / DROP_NORM;
    // flatter run-in before the kicker
    if (j.big) {
      const r0 = j.lip - j.len - 40, r1 = j.lip + 2;
      if (s > r0 && s < r1) g -= 0.15 * smoothstep(r0, r0 + 15, s);
    }
  }
  return g;
}

// precomputed tables at 1 m
const TABLE_MIN = -400, TABLE_MAX = COURSE_LEN + 800;
const TN = TABLE_MAX - TABLE_MIN + 1;
const H_TABLE = new Float32Array(TN);
const X_TABLE = new Float32Array(TN);
const DX_TABLE = new Float32Array(TN);
(function build() {
  let h = 0;
  for (let i = 0; i < TN; i++) {
    const s = TABLE_MIN + i;
    if (s > 0) h -= baseGrade(s) + jumpDropGrade(s);
    H_TABLE[i] = h;
  }
  // before start: summit peak rises behind
  for (let i = 0; i < -TABLE_MIN; i++) {
    const s = TABLE_MIN + i;
    H_TABLE[i] = 0 + Math.max(0, -s - 40) * 0.35;
  }
  for (let i = 0; i < TN; i++) {
    const s = TABLE_MIN + i;
    const amp = smoothstep(60, 260, s) * (1 - smoothstep(2900, 3150, s));
    const x = amp * (46 * Math.sin(s / 210 + 0.4) + 22 * Math.sin(s / 113 + 2.1) + 7 * Math.sin(s / 61 + 4.0));
    X_TABLE[i] = x;
  }
  for (let i = 0; i < TN; i++) {
    const a = X_TABLE[Math.max(0, i - 1)], b = X_TABLE[Math.min(TN - 1, i + 1)];
    DX_TABLE[i] = (b - a) / 2;
  }
})();
function sampleTable(tab, s) {
  let f = s - TABLE_MIN;
  if (f <= 0) return tab[0];
  if (f >= TN - 1) return tab[TN - 1];
  const i = Math.floor(f); f -= i;
  return tab[i] + (tab[i + 1] - tab[i]) * f;
}
export const centerX = (s) => sampleTable(X_TABLE, s);
export const centerDX = (s) => sampleTable(DX_TABLE, s);
export const centerH = (s) => sampleTable(H_TABLE, s);

export function halfWidth(s) {
  if (s < 0) return 30;
  if (s < 720) return 34 + 6 * Math.sin(s / 90);
  if (s < 1520) return 22 + 4 * Math.sin(s / 70);
  if (s < 2330) return 36 + 6 * Math.sin(s / 120);
  if (s < 3020) return 30 + 4 * Math.sin(s / 80);
  return lerp(30, 120, smoothstep(3020, VILLAGE_S, s));
}

// lateral distance from centerline (perpendicular approximation)
export function lateral(x, z) {
  const s = -z;
  const dx = centerDX(s);
  return (x - centerX(s)) / Math.sqrt(1 + dx * dx);
}

// kicker shape (relative height added to base) - also used to build kicker meshes
export function kickerHeight(j, s, d) {
  const u = s - (j.lip - j.len);
  if (u < 0 || u > j.len + 2.5) return 0;
  const ad = Math.abs(d);
  const side = 1 - smoothstep(j.w, j.w + 2.5, ad);
  if (side <= 0) return 0;
  let r;
  if (u <= j.len) { const t = u / j.len; r = j.h * Math.pow(t, 2.2); }
  else { const t = (u - j.len) / 2.5; r = j.h * (1 - t) * (1 - t * 0.3); r = Math.max(0, r); }
  return r * side;
}

const VILLAGE_H = () => centerH(VILLAGE_S);

// Main height function. includeKickers: physics=true, terrain mesh=false (kickers have own meshes)
export function heightAt(x, z, includeKickers = true) {
  const s = -z;
  const dxs = centerDX(s);
  const cx = centerX(s);
  const d = (x - cx) / Math.sqrt(1 + dxs * dxs);
  const ad = Math.abs(d);
  const hw = halfWidth(s);
  let h = centerH(Math.min(s, COURSE_LEN + 700));

  // lateral profile: gentle trough inside, rising walls outside
  const inner = 0.0022 * Math.min(ad, hw) ** 2;
  let wall = 0;
  if (ad > hw) {
    const t = ad - hw;
    wall = t * (0.07 + t * 0.0032);
  }
  h += inner + wall;

  // mountains beyond walls
  const mMask = smoothstep(hw + 30, hw + 260, ad);
  let mount = 0;
  if (mMask > 0 || s > 3080) {
    mount = ridged(x * 0.004 + 3.1, z * 0.004) * 110 + fbm(x * 0.012, z * 0.012, 3) * 22;
    h += mMask * mount;
  }

  // rolling bumps in corridor
  const cMask = 1 - smoothstep(hw - 4, hw + 30, ad);
  const startFlat = smoothstep(20, 90, s);
  h += fbm(x * 0.028 + 9.1, z * 0.028, 3) * 1.4 * cMask * startFlat;
  // fine snow surface texture outside corridor
  h += fbm(x * 0.09, z * 0.09, 2) * 0.35 * startFlat;

  // rollers
  for (const r of ROLLERS) {
    if (s > r.s0 && s < r.s1) {
      const env = Math.sin(Math.PI * (s - r.s0) / (r.s1 - r.s0));
      h += r.amp * env * Math.sin((s - r.s0) / r.wave * Math.PI * 2) ** 2 * (1 - smoothstep(hw - 6, hw + 4, ad));
    }
  }

  // summit platform: flatten
  if (s < 40) {
    const f = 1 - smoothstep(0, 40, s);
    const plat = 0;
    const pm = f * (1 - smoothstep(18, 40, ad));
    h = h * (1 - pm) + plat * pm;
  }

  // village basin: wide flat bowl
  if (s > 3080) {
    const vb = smoothstep(3080, VILLAGE_S - 20, s);
    const vh = VILLAGE_H();
    const r = Math.hypot(d, Math.max(0, s - VILLAGE_S - 40) * 1.2);
    const bowl = vh + Math.max(0, r - 110) * 0.35 + 0.00035 * r * r;
    h = h * (1 - vb) + (bowl + smoothstep(120, 300, r) * mount) * vb;
    if (s > VILLAGE_S + 120) h += (s - VILLAGE_S - 120) * 0.45;
  }

  if (includeKickers) {
    for (const j of JUMPS) {
      if (s > j.lip - j.len - 1 && s < j.lip + 4) h += kickerHeight(j, s, d);
    }
  }
  return h;
}

export function normalAt(x, z, out, includeKickers = true, e = 0.35) {
  const hl = heightAt(x - e, z, includeKickers), hr = heightAt(x + e, z, includeKickers);
  const hd = heightAt(x, z - e, includeKickers), hu = heightAt(x, z + e, includeKickers);
  let nx = hl - hr, ny = 2 * e, nz = hd - hu;
  const l = Math.hypot(nx, ny, nz);
  out.x = nx / l; out.y = ny / l; out.z = nz / l;
  return out;
}

// time-of-day (0 = noon, 1 = deep night) as a function of course progress
export function todAt(s) {
  return smoothstep(250, 3000, s);
}

// collectibles placed along the racing line
export function buildCollectibles() {
  const items = [];
  const rnd = mulberry32(1225);
  // presents in flowing lines
  for (let s = 120; s < FINISH_S - 40; s += 14) {
    const nearJump = JUMPS.find(j => s > j.lip - j.len - 30 && s < j.lip + j.dropLen + 10);
    if (nearJump) continue;
    const seg = Math.floor(s / 140);
    if (seg % 2 === 1 && rnd() < 0.85) continue;
    const off = Math.sin(s / 37 + seg) * halfWidth(s) * 0.45;
    const x = centerX(s) + off;
    items.push({ type: 'present', x, z: -s, y: heightAt(x, -s) + 1.1 });
  }
  // arcs of stars over every jump
  for (const j of JUMPS) {
    const n = j.big ? 6 : 4;
    for (let i = 0; i < n; i++) {
      const s = j.lip + 6 + i * (j.big ? 9 : 6);
      const x = centerX(s);
      const groundAtLip = heightAt(centerX(j.lip), -j.lip);
      const t = i / (n - 1);
      const arcH = (j.big ? 9 : 5) * Math.sin(Math.PI * (0.25 + t * 0.6));
      const y = Math.max(heightAt(x, -s) + 2, groundAtLip + arcH - t * j.drop * 0.5);
      items.push({ type: 'star', x, z: -s, y });
    }
  }
  return items;
}
