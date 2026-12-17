import * as THREE from 'three';

// Palette keyframes over time-of-day t in [0,1]
const KEYS = [
  { t: 0.00, zenith: 0x2f7fe0, horizon: 0xbfe3ff, fog: 0xd6ecff, sun: 0xfff4e0, sunI: 1.9, hemiSky: 0xbfe0ff, hemiGround: 0x9fb3c8, hemiI: 0.75, sunElev: 55, exposure: 0.95, snow: 0xffffff },
  { t: 0.30, zenith: 0x3a78d0, horizon: 0xcfe2f5, fog: 0xdbe6f2, sun: 0xfff0d0, sunI: 1.8, hemiSky: 0xc4dcf5, hemiGround: 0xa6b2c0, hemiI: 0.72, sunElev: 38, exposure: 0.95, snow: 0xffffff },
  { t: 0.50, zenith: 0x4a6fb8, horizon: 0xffd8a0, fog: 0xe8d8cc, sun: 0xffcf96, sunI: 1.75, hemiSky: 0xa9b8dc, hemiGround: 0x9a98aa, hemiI: 0.5, sunElev: 16, exposure: 1.0, snow: 0xffffff },
  { t: 0.62, zenith: 0x3b4f9a, horizon: 0xff9a6a, fog: 0xe2b4a4, sun: 0xffa878, sunI: 1.6, hemiSky: 0x9a9ad0, hemiGround: 0x7a7090, hemiI: 0.55, sunElev: 6, exposure: 1.05, snow: 0xfff4f4 },
  { t: 0.72, zenith: 0x1f2a66, horizon: 0xc0708a, fog: 0x7a6a92, sun: 0xff8a70, sunI: 0.45, hemiSky: 0x7a80b8, hemiGround: 0x4a4a70, hemiI: 0.5, sunElev: -1, exposure: 1.15, snow: 0xe6e0f5 },
  { t: 0.82, zenith: 0x0a1030, horizon: 0x2a3a6a, fog: 0x2a3658, sun: 0x9ab0ff, sunI: 0.42, hemiSky: 0x4a6aa8, hemiGround: 0x283450, hemiI: 0.48, sunElev: 30, exposure: 1.3, snow: 0xd8e4ff },
  { t: 1.00, zenith: 0x050a1e, horizon: 0x16264a, fog: 0x1a2644, sun: 0xa8c0ff, sunI: 0.45, hemiSky: 0x3a5a90, hemiGround: 0x1e2a44, hemiI: 0.5, sunElev: 38, exposure: 1.35, snow: 0xd0ddff },
];
const _c1 = new THREE.Color(), _c2 = new THREE.Color();
export function palette(t, out = {}) {
  let i = 0; while (i < KEYS.length - 2 && t > KEYS[i + 1].t) i++;
  const a = KEYS[i], b = KEYS[i + 1];
  const k = THREE.MathUtils.clamp((t - a.t) / (b.t - a.t), 0, 1);
  for (const key of Object.keys(a)) {
    if (key === 't') continue;
    if (typeof a[key] === 'number' && key.match(/zenith|horizon|fog|sun$|hemiSky|hemiGround|snow/)) {
      out[key] = out[key] || new THREE.Color();
      _c1.setHex(a[key]); _c2.setHex(b[key]);
      out[key].copy(_c1).lerp(_c2, k);
    } else out[key] = a[key] + (b[key] - a[key]) * k;
  }
  // night: celestial light becomes the moon (direction switches at t ~ 0.75)
  out.isMoon = t > 0.76;
  out.aurora = THREE.MathUtils.smoothstep(t, 0.74, 0.9);
  out.stars = THREE.MathUtils.smoothstep(t, 0.66, 0.85);
  return out;
}

const vert = /* glsl */`
varying vec3 vDir;
void main(){
  vDir = normalize((modelMatrix * vec4(position,1.0)).xyz - cameraPosition);
  vec4 p = projectionMatrix * viewMatrix * modelMatrix * vec4(position,1.0);
  gl_Position = p.xyww;
}`;

const frag = /* glsl */`
precision highp float;
varying vec3 vDir;
uniform vec3 zenith, horizon, sunColor, sunDir, moonDir;
uniform float sunVis, starAmt, auroraAmt, time, auroraSteps, moonVis;
float hash(vec2 p){ p = fract(p*vec2(123.34, 456.21)); p += dot(p, p+45.32); return fract(p.x*p.y); }
float hash3(vec3 p){ return fract(sin(dot(p, vec3(127.1,311.7,74.7)))*43758.5453); }
float noise(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x), mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x), f.y); }
mat2 rot(float a){ float c=cos(a), s=sin(a); return mat2(c,s,-s,c); }
// triangle-noise curtains (after nimitz)
float tri(float x){ return clamp(abs(fract(x)-0.5),0.01,0.49); }
vec2 tri2(vec2 p){ return vec2(tri(p.x)+tri(p.y), tri(p.y+tri(p.x))); }
float triNoise2d(vec2 p, float spd){
  float z=1.8, z2=2.5, rz=0.0;
  p *= rot(p.x*0.06);
  vec2 bp = p;
  for (float i=0.; i<5.; i++){
    vec2 dg = tri2(bp*1.85)*0.75;
    dg *= rot(time*spd);
    p -= dg/z2;
    bp *= 1.3; z2 *= 0.45; z *= 0.42;
    p *= 1.21 + (rz-1.0)*0.02;
    rz += tri(p.x+tri(p.y))*z;
    p *= -rot(0.9);
  }
  return clamp(1.0/pow(rz*29.0, 1.3), 0.0, 0.55);
}
vec4 aurora(vec3 rd){
  vec4 col = vec4(0);
  vec4 avg = vec4(0);
  for (float i=0.; i<40.; i++){
    if (i >= auroraSteps) break;
    float of = 0.006*hash(gl_FragCoord.xy)*smoothstep(0.,15.,i);
    float pt = ((0.8+pow(i,1.4)*0.002)-0.0)/(rd.y*2.0+0.4);
    pt -= of;
    vec3 bpos = vec3(0.0,0.0,-6.5) + pt*rd;
    vec2 p = bpos.zx;
    float rzt = triNoise2d(p, 0.06);
    vec4 col2 = vec4(0,0,0, rzt);
    col2.rgb = (sin(1.0-vec3(2.15,-0.5,1.2)+i*0.043)*0.5+0.5)*rzt;
    avg = mix(avg, col2, 0.5);
    col += avg*exp2(-i*0.065 - 2.5)*smoothstep(0.,5.,i);
  }
  col *= clamp(rd.y*15.0+0.4, 0.0, 1.0);
  return col*1.1;
}
void main(){
  vec3 d = normalize(vDir);
  float h = clamp(d.y, -1.0, 1.0);
  float hz = pow(1.0 - max(h, 0.0), 3.2);
  vec3 col = mix(zenith, horizon, hz);
  // below horizon: haze
  col = mix(col, horizon*0.92, smoothstep(0.0, -0.15, h));
  // sun
  float sd = max(dot(d, sunDir), 0.0);
  col += sunColor * (pow(sd, 6.0)*0.25 + pow(sd, 60.0)*0.5) * sunVis;
  col += sunColor * smoothstep(0.9993, 0.9997, sd) * 8.0 * sunVis;
  // stars
  if (starAmt > 0.001 && h > 0.0) {
    vec3 sp = d * 320.0;
    vec3 cell = floor(sp);
    float r = hash3(cell);
    vec3 fp = fract(sp) - 0.5;
    float star = smoothstep(0.08, 0.0, length(fp)) * step(0.985, r);
    float tw = 0.6 + 0.4*sin(time*3.0 + r*100.0);
    col += vec3(0.85,0.9,1.0) * star * tw * starAmt * 2.4 * smoothstep(0.0, 0.25, h);
    // milky band
    float band = exp(-pow(dot(d, normalize(vec3(0.3,0.5,-0.8)))*3.5, 2.0));
    col += vec3(0.25,0.3,0.5) * band * noise(d.xz*30.0) * 0.12 * starAmt;
  }
  // moon
  if (moonVis > 0.001) {
    float md = dot(d, moonDir);
    float disk = smoothstep(0.99955, 0.9997, md);
    float crater = noise(d.xy*900.0)*0.15;
    col = mix(col, vec3(1.0,0.97,0.9)*(1.4-crater), disk*moonVis);
    col += vec3(0.5,0.6,0.9) * pow(max(md,0.0), 300.0) * 0.6 * moonVis;
  }
  // aurora
  if (auroraAmt > 0.001 && d.y > 0.0) {
    vec4 a = aurora(d);
    col = col*(1.0-a.a*0.5*auroraAmt) + a.rgb*auroraAmt*0.85;
  }
  // dithering against banding
  col += (hash(gl_FragCoord.xy + time) - 0.5) / 255.0;
  gl_FragColor = vec4(col, 1.0);
}`;

export class Sky {
  constructor(quality) {
    this.uniforms = {
      zenith: { value: new THREE.Color() }, horizon: { value: new THREE.Color() },
      sunColor: { value: new THREE.Color() }, sunDir: { value: new THREE.Vector3(0, 1, 0) },
      moonDir: { value: new THREE.Vector3(0.3, 0.5, -0.8).normalize() },
      sunVis: { value: 1 }, moonVis: { value: 0 }, starAmt: { value: 0 }, auroraAmt: { value: 0 }, time: { value: 0 },
      auroraSteps: { value: quality === 'high' ? 40 : quality === 'medium' ? 26 : 16 },
    };
    const mat = new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: frag, uniforms: this.uniforms, side: THREE.BackSide, depthWrite: false, depthTest: true });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(5000, 48, 24), mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
  }
  update(pal, sunDir, camPos, time) {
    const u = this.uniforms;
    u.zenith.value.copy(pal.zenith); u.horizon.value.copy(pal.horizon);
    u.sunColor.value.copy(pal.sun);
    u.sunDir.value.copy(sunDir);
    u.sunVis.value = pal.isMoon ? 0 : THREE.MathUtils.smoothstep(sunDir.y, -0.08, 0.05);
    u.moonVis.value = THREE.MathUtils.smoothstep(pal.stars, 0.3, 0.9);
    u.starAmt.value = pal.stars; u.auroraAmt.value = pal.aurora; u.time.value = time;
    this.mesh.position.copy(camPos);
  }
}
