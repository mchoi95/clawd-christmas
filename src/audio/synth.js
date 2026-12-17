// Sample synthesis + live instrument voices. Works on AudioContext or OfflineAudioContext.

export const midiFreq = (m) => 440 * Math.pow(2, (m - 69) / 12);
const NOTE_IDX = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
export function noteToMidi(n) {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(n);
  if (!m) return null;
  let v = NOTE_IDX[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
  return v + (parseInt(m[3], 10) + 1) * 12;
}

// seeded RNG so offline renders are deterministic
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class SampleBank {
  constructor(ctx) {
    this.ctx = ctx;
    this.sr = ctx.sampleRate;
    this.cache = new Map();
    this.r = rng(7);
  }
  buf(len, ch = 1) { return this.ctx.createBuffer(ch, Math.max(1, Math.floor(len * this.sr)), this.sr); }

  get(key, make) {
    let b = this.cache.get(key);
    if (!b) { b = make(); this.cache.set(key, b); }
    return b;
  }

  // ---------- noise beds ----------
  noise(kind = 'white', seconds = 4) {
    return this.get('noise-' + kind, () => {
      const b = this.buf(seconds, 2);
      for (let c = 0; c < 2; c++) {
        const d = b.getChannelData(c);
        const r = rng(11 + c * 101 + kind.length);
        let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
        for (let i = 0; i < d.length; i++) {
          const w = r() * 2 - 1;
          if (kind === 'white') d[i] = w * 0.5;
          else if (kind === 'pink') {
            b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759;
            b2 = 0.96900 * b2 + w * 0.1538520; b3 = 0.86650 * b3 + w * 0.3104856;
            b4 = 0.55000 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.0168980;
            d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11; b6 = w * 0.115926;
          } else { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; }
        }
        // crossfade loop seam
        const f = Math.floor(this.sr * 0.05);
        for (let i = 0; i < f; i++) { const t = i / f; d[i] = d[i] * t + d[d.length - f + i] * (1 - t); }
      }
      return b;
    });
  }

  // granular "crunch" modulator envelope for carving texture
  crunch() {
    return this.get('crunch', () => {
      const b = this.buf(3, 1); const d = b.getChannelData(0); const r = rng(99);
      let i = 0;
      while (i < d.length) {
        const len = Math.floor(this.sr * (0.012 + r() * 0.05));
        const amp = 0.3 + r() * 0.7;
        for (let k = 0; k < len && i + k < d.length; k++) d[i + k] += amp * Math.exp(-k / (len * 0.3));
        i += Math.floor(len * (0.35 + r() * 0.7));
      }
      for (let k = 0; k < d.length; k++) d[k] = Math.min(1.4, d[k]);
      return b;
    });
  }

  // ---------- pitched samples ----------
  pluck(midi) { // Karplus-Strong pizzicato / plucked string
    return this.get('pluck' + midi, () => {
      const f = midiFreq(midi), dur = 1.6;
      const b = this.buf(dur, 1); const d = b.getChannelData(0);
      const N = Math.max(2, Math.round(this.sr / f));
      const line = new Float32Array(N); const r = rng(midi * 13);
      let prev = 0;
      for (let i = 0; i < N; i++) { const w = r() * 2 - 1; prev = prev * 0.45 + w * 0.55; line[i] = prev; }
      const decay = 0.996 - Math.max(0, (midi - 60)) * 0.0004;
      let idx = 0, lp = 0;
      for (let i = 0; i < d.length; i++) {
        const a = line[idx], bb = line[(idx + 1) % N];
        const v = (a + bb) * 0.5 * decay;
        line[idx] = v; idx = (idx + 1) % N;
        lp += (a - lp) * 0.6;
        const env = i < 40 ? i / 40 : 1;
        d[i] = lp * env * 0.9;
      }
      fadeOut(d, 0.15 * this.sr);
      return b;
    });
  }

  glock(midi) {
    return this.get('glock' + midi, () => {
      const f = midiFreq(midi), dur = 2.2;
      const b = this.buf(dur, 1); const d = b.getChannelData(0);
      const parts = [[1, 1, 1.4], [2.76, 0.38, 0.5], [5.40, 0.16, 0.22], [8.93, 0.07, 0.1], [4.0, 0.05, 0.3]];
      for (const [ratio, amp, dec] of parts) addPartial(d, this.sr, f * ratio, amp, dec);
      // mallet click
      const r = rng(midi);
      for (let i = 0; i < 160; i++) d[i] += (r() * 2 - 1) * 0.25 * (1 - i / 160);
      attack(d, 24); fadeOut(d, 0.1 * this.sr);
      return b;
    });
  }

  celesta(midi) {
    return this.get('cel' + midi, () => {
      const f = midiFreq(midi), dur = 2.6;
      const b = this.buf(dur, 1); const d = b.getChannelData(0);
      const parts = [[1, 1, 1.1], [2, 0.32, 0.5], [3, 0.1, 0.25], [4.02, 0.12, 0.12], [7.1, 0.04, 0.05]];
      for (const [ratio, amp, dec] of parts) addPartial(d, this.sr, f * ratio, amp, dec);
      attack(d, 60); fadeOut(d, 0.2 * this.sr);
      return b;
    });
  }

  tubular(midi) { // church / tubular bell (inharmonic, long)
    return this.get('tub' + midi, () => {
      const f = midiFreq(midi), dur = 4;
      const b = this.buf(dur, 1); const d = b.getChannelData(0);
      const parts = [[0.5, 0.35, 3.5], [1, 1, 2.8], [1.183, 0.45, 2.2], [1.506, 0.5, 1.8], [2.0, 0.42, 1.5], [2.514, 0.3, 1.0], [2.662, 0.22, 0.8], [3.011, 0.18, 0.6], [4.166, 0.12, 0.35], [5.43, 0.08, 0.25]];
      for (const [ratio, amp, dec] of parts) {
        const fr = f * ratio;
        addPartial(d, this.sr, fr, amp * 0.6, dec);
        addPartial(d, this.sr, fr + 0.6 + ratio * 0.37, amp * 0.4, dec * 0.9, 1.3); // beating pair
      }
      const r = rng(midi + 5);
      for (let i = 0; i < 300; i++) d[i] += (r() * 2 - 1) * 0.3 * (1 - i / 300);
      attack(d, 20); fadeOut(d, 0.3 * this.sr); normalize(d, 0.6);
      return b;
    });
  }

  sleigh(variant = 0) { // shaken sleigh bells: cluster of tiny metallic pings
    return this.get('sleigh' + variant, () => {
      const dur = 0.45;
      const b = this.buf(dur, 2);
      for (let c = 0; c < 2; c++) {
        const d = b.getChannelData(c); const r = rng(300 + variant * 17 + c * 5);
        const nPings = variant === 1 ? 26 : 16;
        const spread = variant === 1 ? 0.16 : 0.07;
        for (let p = 0; p < nPings; p++) {
          const t0 = Math.floor((Math.pow(r(), 1.6) * spread) * this.sr);
          const amp = (0.25 + r() * 0.75) * (1 - t0 / (spread * this.sr) * 0.5);
          const freqs = [2800 + r() * 2200, 5200 + r() * 2600, 7600 + r() * 3200, 10200 + r() * 2400];
          const dec = (0.025 + r() * 0.06) * this.sr;
          for (let k = 0; k < freqs.length; k++) addPartial(d, this.sr, freqs[k], amp * [1, 0.7, 0.45, 0.25][k], dec / this.sr, r() * 6.28, t0);
        }
        // shaker body noise
        for (let i = 0; i < d.length; i++) { const t = i / this.sr; d[i] += (r() * 2 - 1) * 0.18 * Math.exp(-t / 0.04) * (t < spread + 0.02 ? 1 : 0.4); }
        highpassInPlace(d, 2500, this.sr);
        normalize(d, 0.55);
      }
      return b;
    });
  }

  // ---------- drums ----------
  kick() {
    return this.get('kick', () => {
      const b = this.buf(0.55, 1); const d = b.getChannelData(0); let ph = 0;
      for (let i = 0; i < d.length; i++) {
        const t = i / this.sr;
        const f = 44 + 110 * Math.exp(-t / 0.035) + 30 * Math.exp(-t / 0.004);
        ph += 2 * Math.PI * f / this.sr;
        d[i] = Math.sin(ph) * Math.exp(-t / 0.28) * (t < 0.002 ? t / 0.002 : 1);
        d[i] = Math.tanh(d[i] * 1.6) * 0.95;
      }
      const r = rng(4);
      for (let i = 0; i < 220; i++) d[i] += (r() * 2 - 1) * 0.35 * (1 - i / 220);
      fadeOut(d, 0.05 * this.sr);
      return b;
    });
  }
  snare() {
    return this.get('snare', () => {
      const b = this.buf(0.4, 1); const d = b.getChannelData(0); const r = rng(5); let ph = 0;
      for (let i = 0; i < d.length; i++) {
        const t = i / this.sr; const f = 185 + 60 * Math.exp(-t / 0.02); ph += 2 * Math.PI * f / this.sr;
        d[i] = Math.sin(ph) * 0.55 * Math.exp(-t / 0.07) + (r() * 2 - 1) * 0.6 * Math.exp(-t / 0.13);
      }
      highpassInPlace(d, 160, this.sr); fadeOut(d, 0.05 * this.sr); normalize(d, 0.8);
      return b;
    });
  }
  clap() {
    return this.get('clap', () => {
      const b = this.buf(0.45, 1); const d = b.getChannelData(0); const r = rng(6);
      const offs = [0, 0.011, 0.023, 0.034];
      for (let i = 0; i < d.length; i++) {
        const t = i / this.sr; let e = 0;
        for (const o of offs) if (t >= o) e += Math.exp(-(t - o) / (o === 0.034 ? 0.13 : 0.008));
        d[i] = (r() * 2 - 1) * e * 0.5;
      }
      bandpassInPlace(d, 1300, 1.1, this.sr); normalize(d, 0.75); fadeOut(d, 0.05 * this.sr);
      return b;
    });
  }
  hat(open = false) {
    return this.get('hat' + open, () => {
      const len = open ? 0.6 : 0.09;
      const b = this.buf(len, 1); const d = b.getChannelData(0);
      const fr = [205.3, 304.4, 369.6, 522.7, 540, 800].map(x => x * 1.42);
      const ph = fr.map(() => 0); const r = rng(8);
      for (let i = 0; i < d.length; i++) {
        let s = 0; for (let k = 0; k < fr.length; k++) { ph[k] += fr[k] / this.sr; s += (ph[k] % 1) < 0.5 ? 1 : -1; }
        const t = i / this.sr;
        d[i] = (s / 6 * 0.6 + (r() * 2 - 1) * 0.4) * Math.exp(-t / (open ? 0.22 : 0.025));
      }
      highpassInPlace(d, 7000, this.sr); normalize(d, 0.5); fadeOut(d, 0.01 * this.sr);
      return b;
    });
  }
  shaker() {
    return this.get('shaker', () => {
      const b = this.buf(0.12, 1); const d = b.getChannelData(0); const r = rng(9);
      for (let i = 0; i < d.length; i++) { const t = i / this.sr; d[i] = (r() * 2 - 1) * Math.sin(Math.PI * Math.min(1, t / 0.1)) ** 2; }
      highpassInPlace(d, 5000, this.sr); normalize(d, 0.4);
      return b;
    });
  }
  tom(midi = 45) {
    return this.get('tom' + midi, () => {
      const b = this.buf(0.8, 1); const d = b.getChannelData(0); let ph = 0; const r = rng(10);
      const f0 = midiFreq(midi);
      for (let i = 0; i < d.length; i++) {
        const t = i / this.sr; const f = f0 * (1 + 0.6 * Math.exp(-t / 0.05)); ph += 2 * Math.PI * f / this.sr;
        d[i] = Math.sin(ph) * Math.exp(-t / 0.35) + (r() * 2 - 1) * 0.15 * Math.exp(-t / 0.03);
      }
      fadeOut(d, 0.08 * this.sr); normalize(d, 0.85);
      return b;
    });
  }
  timpani(midi = 38) {
    return this.get('timp' + midi, () => {
      const b = this.buf(2.5, 1); const d = b.getChannelData(0); const f = midiFreq(midi); const r = rng(12);
      const parts = [[1, 1, 0.9], [1.5, 0.5, 0.6], [1.98, 0.3, 0.5], [2.44, 0.2, 0.3]];
      for (const [ra, am, de] of parts) addPartial(d, this.sr, f * ra, am, de);
      for (let i = 0; i < 2000; i++) d[i] += (r() * 2 - 1) * 0.5 * Math.exp(-i / 300);
      attack(d, 30); fadeOut(d, 0.2 * this.sr); normalize(d, 0.9);
      return b;
    });
  }
  crash() {
    return this.get('crash', () => {
      const b = this.buf(3.2, 2);
      for (let c = 0; c < 2; c++) {
        const d = b.getChannelData(c); const r = rng(20 + c);
        const fr = [340, 512, 733, 1021, 1460, 2210, 3170].map(x => x * (1 + c * 0.013));
        const ph = fr.map(() => r());
        for (let i = 0; i < d.length; i++) {
          const t = i / this.sr; let s = 0;
          for (let k = 0; k < fr.length; k++) { ph[k] += fr[k] / this.sr; s += Math.sin(ph[k] * 6.283 + Math.sin(ph[(k + 3) % fr.length] * 6.283) * 2.5); }
          d[i] = ((r() * 2 - 1) * 0.75 + s * 0.04) * (Math.exp(-t / 0.9) * 0.8 + Math.exp(-t / 0.08) * 0.6);
        }
        highpassInPlace(d, 3200, this.sr); normalize(d, 0.5); attack(d, 15); fadeOut(d, 0.4 * this.sr);
      }
      return b;
    });
  }
  reverseCrash() {
    return this.get('revcrash', () => {
      const src = this.crash(); const len = Math.floor(1.8 * this.sr);
      const b = this.ctx.createBuffer(2, len, this.sr);
      for (let c = 0; c < 2; c++) { const s = src.getChannelData(c), d = b.getChannelData(c); for (let i = 0; i < len; i++) d[i] = s[len - 1 - i] * (i / len); }
      return b;
    });
  }
  boom() { // cinematic sub hit
    return this.get('boom', () => {
      const b = this.buf(3, 2);
      for (let c = 0; c < 2; c++) {
        const d = b.getChannelData(c); let ph = 0; const r = rng(30 + c);
        let lp = 0;
        for (let i = 0; i < d.length; i++) {
          const t = i / this.sr; const f = 32 + 70 * Math.exp(-t / 0.12); ph += 2 * Math.PI * f / this.sr;
          lp += ((r() * 2 - 1) - lp) * 0.02;
          d[i] = Math.tanh(Math.sin(ph) * 1.4) * Math.exp(-t / 0.9) * 0.9 + lp * 1.2 * Math.exp(-t / 0.5);
        }
        attack(d, 40); fadeOut(d, 0.4 * this.sr); normalize(d, 0.95);
      }
      return b;
    });
  }

  // ---------- sfx samples ----------
  snowThump() {
    return this.get('snowthump', () => {
      const b = this.buf(0.7, 2);
      for (let c = 0; c < 2; c++) {
        const d = b.getChannelData(c); const r = rng(40 + c); let ph = 0, lp = 0, lp2 = 0;
        for (let i = 0; i < d.length; i++) {
          const t = i / this.sr; const f = 38 + 90 * Math.exp(-t / 0.05); ph += 2 * Math.PI * f / this.sr;
          const w = r() * 2 - 1; lp += (w - lp) * 0.25; lp2 += (lp - lp2) * 0.3;
          const grain = 0.6 + 0.4 * Math.sin(t * 180 + Math.sin(t * 37) * 4);
          d[i] = Math.sin(ph) * 0.8 * Math.exp(-t / 0.13) + lp2 * 2.2 * Math.exp(-t / 0.16) * grain + (w * 0.25) * Math.exp(-t / 0.03);
        }
        attack(d, 30); fadeOut(d, 0.1 * this.sr); normalize(d, 0.9);
      }
      return b;
    });
  }
  pop() { // ollie: board tail snap
    return this.get('pop', () => {
      const b = this.buf(0.35, 1); const d = b.getChannelData(0); const r = rng(50); let ph = 0;
      for (let i = 0; i < d.length; i++) {
        const t = i / this.sr; const f = 95 + 220 * Math.exp(-t / 0.012); ph += 2 * Math.PI * f / this.sr;
        d[i] = Math.sin(ph) * Math.exp(-t / 0.06) * 0.8 + (r() * 2 - 1) * Math.exp(-t / 0.006) * 0.7;
      }
      bandpassInPlace(d, 900, 0.5, this.sr); normalize(d, 0.8);
      return b;
    });
  }
  wood() {
    return this.get('wood', () => {
      const b = this.buf(0.5, 1); const d = b.getChannelData(0); const r = rng(51);
      const parts = [[180, 0.08], [410, 0.05], [690, 0.03], [1100, 0.02]];
      for (const [f, de] of parts) addPartial(d, this.sr, f, 1, de);
      for (let i = 0; i < 400; i++) d[i] += (r() * 2 - 1) * (1 - i / 400);
      normalize(d, 0.8);
      return b;
    });
  }
  whoosh() {
    return this.get('whoosh', () => {
      const b = this.buf(0.6, 2);
      for (let c = 0; c < 2; c++) {
        const d = b.getChannelData(c); const r = rng(60 + c);
        let y1 = 0, y2 = 0;
        for (let i = 0; i < d.length; i++) {
          const t = i / this.sr; const env = Math.sin(Math.PI * Math.min(1, t / 0.5)) ** 2;
          const fc = 500 + 2500 * Math.sin(Math.PI * Math.min(1, t / 0.5));
          // resonant lowpass (state variable)
          const f = 2 * Math.sin(Math.PI * fc / this.sr);
          const x = r() * 2 - 1; y1 += f * (x - y1 - 0.4 * y2); y2 += f * y1;
          d[i] = y1 * env;
        }
        normalize(d, 0.6);
      }
      return b;
    });
  }
  crackle() { // firework crackle
    return this.get('crackle', () => {
      const b = this.buf(1.6, 2);
      for (let c = 0; c < 2; c++) {
        const d = b.getChannelData(c); const r = rng(70 + c);
        for (let k = 0; k < 140; k++) {
          const t0 = Math.floor(Math.pow(r(), 0.8) * 1.4 * this.sr); const amp = (r() * 0.8 + 0.2) * (1 - t0 / d.length);
          for (let i = 0; i < 260 && t0 + i < d.length; i++) d[t0 + i] += (r() * 2 - 1) * amp * Math.exp(-i / 40);
        }
        highpassInPlace(d, 1200, this.sr); normalize(d, 0.6);
      }
      return b;
    });
  }
  fireworkBoom() {
    return this.get('fwboom', () => {
      const b = this.buf(2.2, 2);
      for (let c = 0; c < 2; c++) {
        const d = b.getChannelData(c); const r = rng(80 + c); let lp = 0, ph = 0;
        for (let i = 0; i < d.length; i++) {
          const t = i / this.sr; lp += ((r() * 2 - 1) - lp) * (0.08 * Math.exp(-t / 0.4) + 0.01);
          const f = 50 + 40 * Math.exp(-t / 0.1); ph += 2 * Math.PI * f / this.sr;
          d[i] = lp * 3 * Math.exp(-t / 0.5) + Math.sin(ph) * 0.6 * Math.exp(-t / 0.25);
        }
        attack(d, 25); normalize(d, 0.85);
      }
      return b;
    });
  }
  whistle() { // firework launch
    return this.get('fwwhistle', () => {
      const b = this.buf(1.1, 1); const d = b.getChannelData(0); let ph = 0; const r = rng(90);
      for (let i = 0; i < d.length; i++) {
        const t = i / this.sr; const f = 900 + 1600 * (t / 1.1) + 30 * Math.sin(t * 60);
        ph += 2 * Math.PI * f / this.sr;
        d[i] = (Math.sin(ph) * 0.4 + (r() * 2 - 1) * 0.25) * Math.min(1, t / 0.05) * (1 - t / 1.1);
      }
      normalize(d, 0.35);
      return b;
    });
  }
}

// ---------- in-place DSP helpers ----------
// add a decaying sine partial using a recurrence oscillator (no Math.sin/exp per sample)
function addPartial(d, sr, f, amp, dec, phase = 0, start = 0) {
  if (f >= sr * 0.45) return;
  const w = 2 * Math.PI * f / sr, c = 2 * Math.cos(w);
  let y1 = Math.sin(phase - w), y2 = Math.sin(phase - 2 * w);
  const k = Math.exp(-1 / (sr * dec));
  let a = amp;
  for (let i = start; i < d.length; i++) {
    const y0 = c * y1 - y2; y2 = y1; y1 = y0;
    d[i] += y0 * a; a *= k;
    if (a < 1e-5) break;
  }
}
function attack(d, n) { for (let i = 0; i < n && i < d.length; i++) d[i] *= i / n; }
function fadeOut(d, n) { n = Math.floor(n); const L = d.length; for (let i = 0; i < n && i < L; i++) d[L - 1 - i] *= i / n; }
function normalize(d, peak) { let m = 0; for (let i = 0; i < d.length; i++) m = Math.max(m, Math.abs(d[i])); if (m > 0) { const k = peak / m; for (let i = 0; i < d.length; i++) d[i] *= k; } }
function highpassInPlace(d, fc, sr) { const rc = 1 / (2 * Math.PI * fc), dt = 1 / sr, a = rc / (rc + dt); let px = 0, py = 0; for (let i = 0; i < d.length; i++) { const x = d[i]; py = a * (py + x - px); px = x; d[i] = py; } }
function bandpassInPlace(d, fc, q, sr) {
  const w0 = 2 * Math.PI * fc / sr, al = Math.sin(w0) / (2 * q);
  const b0 = al, b2 = -al, a0 = 1 + al, a1 = -2 * Math.cos(w0), a2 = 1 - al;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < d.length; i++) { const x = d[i]; const y = (b0 * x + b2 * x2 - a1 * y1 - a2 * y2) / a0; x2 = x1; x1 = x; y2 = y1; y1 = y; d[i] = y; }
}

// Reverb impulse response: stereo noise, exponential decay, darkening over time
export function makeImpulse(ctx, seconds = 3.2, decay = 2.6) {
  const sr = ctx.sampleRate, len = Math.floor(seconds * sr);
  const b = ctx.createBuffer(2, len, sr);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c); const r = rng(500 + c); let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / len;
      const coef = 0.85 - 0.75 * t; // brighter early, darker tail
      lp += ((r() * 2 - 1) - lp) * coef;
      const early = i < sr * 0.08 && r() < 0.004 ? (r() * 2 - 1) * 2 : 0;
      d[i] = (lp + early) * Math.pow(1 - t, decay) * (i < sr * 0.012 ? i / (sr * 0.012) : 1);
    }
  }
  return b;
}
