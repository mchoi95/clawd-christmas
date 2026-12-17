// Original adaptive Christmas score. Sections change at bar boundaries with drum fills.
import { noteToMidi, midiFreq } from './synth.js';

export const BPM = 132;
export const STEP = 60 / BPM / 4; // 16th
export const BAR = STEP * 16;

// ---- chord parsing ----
const ROOTS = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };
export function chord(sym) {
  const [main, slash] = sym.split('/');
  const m = /^([A-G][#b]?)(.*)$/.exec(main);
  const root = ROOTS[m[1]]; const q = m[2];
  let iv = [0, 4, 7];
  if (q === 'm') iv = [0, 3, 7];
  else if (q === 'maj7') iv = [0, 4, 7, 11];
  else if (q === 'm7') iv = [0, 3, 7, 10];
  else if (q === '7') iv = [0, 4, 7, 10];
  else if (q === '6') iv = [0, 4, 7, 9];
  else if (q === 'add9') iv = [0, 4, 7, 14];
  else if (q === 'm9') iv = [0, 3, 7, 10, 14];
  else if (q === 'sus4') iv = [0, 5, 7];
  const bass = slash ? ROOTS[slash] : root;
  return { root, iv, bass, sym };
}
// voice a chord near a center midi note
function voice(ch, center = 62, n = 4) {
  const out = [];
  for (let o = -2; o <= 2; o++) for (const i of ch.iv) { const m = 12 * Math.floor(center / 12) + ch.root + i + o * 12; out.push(m); }
  out.sort((a, b) => Math.abs(a - center) - Math.abs(b - center));
  return out.slice(0, n).sort((a, b) => a - b);
}

// expand 8th-note melody strings into 16 steps
function mel8(str) {
  const t = str.trim().split(/\s+/); const out = [];
  for (const x of t) { out.push(x === '.' ? null : x === '-' ? '-' : noteToMidi(x)); out.push(null); }
  return out;
}

// ---------------- themes ----------------
const THEME_A = {
  chords: ['D', 'A', 'Bm', 'G', 'D', 'A', 'G', 'D'],
  chords2: [null, null, null, null, null, null, 'A', null], // second half of bar
  mel: [
    'A4 D5 F#5 A5 F#5 . E5 D5',
    'E5 . C#5 A4 C#5 E5 A5 .',
    'B5 . A5 F#5 D5 F#5 B5 A5',
    'G5 . F#5 E5 D5 . B4 .',
    'A4 D5 F#5 A5 D6 . A5 .',
    'C#6 . B5 A5 E5 . A5 .',
    'B5 A5 G5 F#5 E5 F#5 G5 E5',
    'D5 . . F#5 A5 . D6 .',
  ].map(mel8),
};
const THEME_B = {
  chords: ['Bm', 'G', 'D', 'A', 'Bm', 'G', 'Em', 'F#'],
  mel: [
    'F#5 . . B5 A5 F#5 . D5',
    'E5 . . G5 F#5 E5 D5 .',
    'F#5 . . A5 D6 . A5 F#5',
    'E5 . C#5 . A4 . . .',
    'F#5 . . B5 C#6 D6 . B5',
    'E6 . D6 B5 G5 . . .',
    'G5 F#5 E5 . B5 . G5 .',
    'A#5 . F#5 . C#6 . . .',
  ].map(mel8),
};
const THEME_C = { // sunset, G major, soaring
  chords: ['G', 'D', 'Em', 'C', 'G', 'D', 'C', 'D'],
  mel: [
    'D5 G5 B5 D6 B5 . A5 G5',
    'A5 . F#5 D5 F#5 A5 D6 .',
    'E6 . D6 B5 G5 B5 E6 D6',
    'C6 . B5 A5 G5 . E5 .',
    'D5 G5 B5 D6 G6 . D6 .',
    'F#6 . E6 D6 A5 . D6 .',
    'E6 D6 C6 B5 A5 B5 C6 A5',
    'D6 . . . F#5 . A5 .',
  ].map(mel8),
};
const THEME_N = { // night / aurora
  chords: ['Gmaj7', 'A6', 'Bm7', 'F#m7', 'Gmaj7', 'A', 'Bm9', 'A/C#'],
  mel: [
    'B5 . . . . . A5 .',
    'C#6 . . . E6 . . .',
    'D6 . . . C#6 . B5 .',
    'A5 . . . . . . .',
    'B5 . . . D6 . . .',
    'E6 . . . F#6 . E6 .',
    'D6 . . . . . F#5 .',
    'A5 . . . C#6 . E6 .',
  ].map(mel8),
};

const DR = (s) => s.replace(/\s/g, '').split('').map(c => c === 'x' ? 1 : c === 'o' ? 0.55 : 0);

export const SECTION_DEFS = {
  title:   { theme: THEME_A },
  summit:  { theme: THEME_A },
  forest:  { theme: THEME_B },
  sunset:  { theme: THEME_C },
  night:   { theme: THEME_N },
  village: { theme: THEME_A },
  outro:   { theme: THEME_A },
  ending:  { theme: THEME_A },
};

export class Music {
  constructor(engine) {
    this.e = engine;
    this.ctx = engine.ctx;
    this.section = 'title';
    this.pending = null;
    this.bar = 0;          // bar within section
    this.globalBar = 0;
    this.nextBarTime = 0;
    this.fillBar = false;
    this.playing = false;
    this.intensity = 1;
    this.currentChord = chord('D');
    this.chordLog = []; // [time, chord]
    this.stopAt = Infinity;
  }
  start(t, section = 'title') {
    this.section = section; this.bar = 0; this.nextBarTime = t + 0.05; this.playing = true; this.pending = null;
  }
  stop(t) { this.playing = false; }
  setSection(name, immediate = false) {
    if (name === this.section && !this.pending) return;
    if (name === this.pending) return;
    if (immediate) { this.section = name; this.bar = 0; this.pending = null; return; }
    this.pending = name;
  }
  chordAt(t) {
    let c = this.currentChord;
    for (let i = this.chordLog.length - 1; i >= 0; i--) if (this.chordLog[i][0] <= t) { c = this.chordLog[i][1]; break; }
    return c;
  }
  // schedule all bars that begin before horizon
  schedule(horizon) {
    while (this.playing && this.nextBarTime < horizon) {
      const t = this.nextBarTime;
      if (t >= this.stopAt) { this.playing = false; break; }
      // decide fill / switch
      let isFill = false;
      if (this.forceAt && t >= this.forceAt - 1e-3) {
        this.section = this.forceSection; this.bar = 0; this.pending = null; this.pendingArmed = false; this.crashNext = true; this.forceAt = 0;
      } else if (this.forceAt && t + BAR > this.forceAt - 1e-3) { isFill = true; }
      else if (this.pending && this.pendingArmed) { this.section = this.pending; this.pending = null; this.pendingArmed = false; this.bar = 0; this.crashNext = true; }
      else if (this.pending) { isFill = true; this.pendingArmed = true; }
      this.playBar(t, this.section, this.bar, isFill);
      this.bar++; this.globalBar++;
      this.nextBarTime = t + BAR;
      if (this.chordLog.length > 64) this.chordLog.splice(0, 32);
    }
  }

  playBar(t, sec, bar, fill) {
    const def = SECTION_DEFS[sec];
    const th = def.theme;
    const bi = bar % 8;
    const ch = chord(th.chords[bi]);
    const ch2 = th.chords2 && th.chords2[bi] ? chord(th.chords2[bi]) : null;
    this.currentChord = ch;
    this.chordLog.push([t, ch]);
    if (ch2) this.chordLog.push([t + BAR / 2, ch2]);
    const mel = th.mel[bi];
    const e = this.e;
    const S = STEP;
    const crash = this.crashNext; this.crashNext = false;
    const phraseStart = bi === 0;

    if (crash) { e.drum('crash', t, 0.55); e.drum('boom', t, 0.35); }

    const drumsOn = sec !== 'title' && sec !== 'outro' && sec !== 'ending';
    switch (sec) {
      case 'title':
      case 'outro': {
        // music box + warm pad + gentle sleigh shakes
        e.pad(ch, t, BAR, { vol: 0.12, cutoff: 900, center: 60 });
        if (ch2) e.pad(ch2, t + BAR / 2, BAR / 2, { vol: 0.12, cutoff: 900, center: 60 });
        for (let i = 0; i < 16; i++) if (mel[i]) e.celesta(mel[i] + 12, t + i * S, 0.22, 0.25);
        e.sleigh(t, 0.12, 1); if (bi % 2 === 1) e.sleigh(t + 8 * S, 0.08, 1);
        e.bass(ch.bass + 36, t, BAR * 0.9, 0.12, 'soft');
        if (bi === 0 && sec === 'outro') e.tubular(ch.root + 62, t, 0.18);
        break;
      }
      case 'summit': {
        const kick = DR('x...x...x...x...');
        const clap = DR('....x.......x...');
        const ohat = DR('..x...x...x...x.');
        const intro = bar < 2; // intro bars: build
        for (let i = 0; i < 16; i++) {
          const tt = t + i * S;
          if (!intro && kick[i]) e.drum('kick', tt, 0.9);
          if (!intro && clap[i]) e.drum('clap', tt, 0.45);
          if (ohat[i]) e.drum('hatO', tt, 0.12);
          if (i % 2 === 0) e.sleigh(tt, i % 4 === 0 ? 0.28 : 0.16, 0);
          else e.drum('hat', tt, 0.08);
        }
        // offbeat pluck bass
        for (let i = 0; i < 16; i += 2) {
          const c = (ch2 && i >= 8) ? ch2 : ch;
          if (i % 4 === 2) e.bass(c.bass + 36, t + i * S, S * 1.6, 0.42, 'pluck');
          else if (!intro) e.bass(c.bass + 36, t + i * S, S * 0.9, 0.25, 'pluck');
        }
        // pizz arps
        const v = voice(ch, 66, 4);
        for (let i = 0; i < 16; i++) {
          const c = (ch2 && i >= 8) ? voice(ch2, 66, 4) : v;
          if (i % 2 === 0) e.pluck(c[(i / 2) % c.length] + (i % 8 === 6 ? 12 : 0), t + i * S, 0.14, (i % 4 === 0) ? -0.3 : 0.3);
        }
        e.pad(ch, t, ch2 ? BAR / 2 : BAR, { vol: 0.1, cutoff: 1600, center: 62 });
        if (ch2) e.pad(ch2, t + BAR / 2, BAR / 2, { vol: 0.1, cutoff: 1600, center: 62 });
        if (!intro) {
          for (let i = 0; i < 16; i++) if (mel[i]) { e.glock(mel[i], t + i * S, 0.32); e.pluck(mel[i] - 12, t + i * S, 0.12, 0); }
          if (phraseStart || bi === 4) e.brass(ch, t, 0.12);
        } else if (bar === 1) {
          e.reverseCrash(t + BAR - 1.8, 0.25);
        }
        break;
      }
      case 'forest': {
        const kick = DR('x.....x...x.....');
        const snr = DR('....x.......x...');
        for (let i = 0; i < 16; i++) {
          const tt = t + i * S;
          if (kick[i]) e.drum('kick', tt, 0.85);
          if (snr[i]) e.drum('snare', tt, 0.4);
          e.drum('shaker', tt, i % 2 ? 0.06 : 0.1);
          if (i % 4 === 0) e.sleigh(tt, 0.14, 0);
        }
        if (bi % 4 === 3) { e.drum('tom', t + 12 * S, 0.5, 50); e.drum('tom', t + 13 * S, 0.5, 47); e.drum('tom', t + 14 * S, 0.55, 43); e.drum('tom', t + 15 * S, 0.6, 40); }
        // 16th pizz ostinato
        const v = voice(ch, 59, 3); const pat = [0, 1, 2, 1, 0, 2, 1, 2, 0, 1, 2, 1, 2, 1, 0, 1];
        for (let i = 0; i < 16; i++) e.pluck(v[pat[i]] + (i % 8 === 4 ? 12 : 0), t + i * S, i % 4 === 0 ? 0.2 : 0.12, (i % 2 ? 0.35 : -0.35));
        for (let i = 0; i < 16; i += 4) e.bass(ch.bass + 36, t + i * S, S * 3, 0.38, 'pluck');
        e.choir(ch, t, BAR, 0.11);
        for (let i = 0; i < 16; i++) if (mel[i]) e.glock(mel[i], t + i * S, 0.3);
        if (phraseStart) e.tubular(ch.root + 50, t, 0.12);
        break;
      }
      case 'sunset': {
        const kick = DR('x...x...x...x...');
        const snr = DR('....x.......x...');
        for (let i = 0; i < 16; i++) {
          const tt = t + i * S;
          if (kick[i]) e.drum('kick', tt, 0.95);
          if (snr[i]) { e.drum('snare', tt, 0.42); e.drum('clap', tt, 0.25); }
          if (i % 2 === 1) e.drum('hatO', tt, 0.09); else e.drum('hat', tt, 0.07);
          if (i % 2 === 0) e.sleigh(tt, i % 4 === 0 ? 0.22 : 0.12, 0);
        }
        if (bi === 7) { for (let i = 8; i < 16; i++) e.drum('tom', t + i * S, 0.35 + i * 0.025, 52 - (i - 8) * 1.5); }
        for (let i = 0; i < 16; i += 2) e.bass(ch.bass + 36 + (i % 8 === 6 ? 12 : 0), t + i * S, S * 1.7, 0.36, 'saw');
        e.pad(ch, t, BAR, { vol: 0.13, cutoff: 2400, center: 64, n: 5 });
        e.strings(ch, t, BAR, 0.1);
        const v = voice(ch, 72, 4);
        for (let i = 0; i < 16; i++) if (i % 2 === 1) e.pluck(v[(i >> 1) % 4], t + i * S, 0.08, i % 4 === 1 ? -0.5 : 0.5);
        // soaring lead (melody) with glock doubling
        for (let i = 0; i < 16; i++) if (mel[i]) {
          let len = 1; while (i + len < 16 && !mel[i + len]) len++;
          e.lead(mel[i], t + i * S, Math.min(len, 6) * S, 0.17);
          e.glock(mel[i] + 12, t + i * S, 0.12);
        }
        if (phraseStart || bi === 4) e.brass(ch, t, 0.14);
        break;
      }
      case 'night': {
        // shimmering half-time breakdown
        const kick = DR('x.........x.....');
        for (let i = 0; i < 16; i++) {
          const tt = t + i * S;
          if (kick[i] && bar >= 2) e.drum('kick', tt, 0.7);
          if (i === 8 && bar >= 2) { e.drum('snare', tt, 0.3); e.drum('clap', tt, 0.2); }
          e.drum('shaker', tt, (i % 4 === 2 ? 0.07 : 0.035));
          if (i % 8 === 4) e.sleigh(tt, 0.07, 1);
        }
        e.pad(ch, t, BAR, { vol: 0.16, cutoff: 1300, center: 62, n: 5, slow: true });
        e.bass(ch.bass + 24, t, BAR * 0.95, 0.4, 'sub');
        const v = voice(ch, 74, 5);
        const arp = [0, 2, 4, 1, 3, 2, 4, 3];
        for (let i = 0; i < 16; i++) e.celesta(v[arp[i % 8]] + (i >= 8 ? 12 : 0), t + i * S, 0.1, (i % 2 ? 0.6 : -0.6));
        for (let i = 0; i < 16; i++) if (mel[i]) { e.tubular(mel[i] - 12, t + i * S, 0.08); e.glock(mel[i], t + i * S, 0.16); }
        break;
      }
      case 'ending': {
        // final chord: everything rings out under the title card
        const D = chord('D');
        if (bar === 0) {
          e.drum('crash', t, 0.7); e.drum('boom', t, 0.6); e.drum('timp', t, 0.9, 38); e.drum('kick', t, 0.8);
          e.brass(D, t, 0.22); e.choir(D, t, BAR * 2.5, 0.16); e.pad(D, t, BAR * 3, { vol: 0.14, cutoff: 2200, center: 62, n: 5, slow: false });
          [62, 66, 69, 74].forEach((m, i) => e.tubular(m, t + i * 0.02, 0.16));
          [74, 78, 81, 86, 90, 93].forEach((m, i) => e.glock(m, t + 0.25 + i * STEP, 0.22));
          e.sleigh(t, 0.4, 1); e.sleigh(t + BAR * 0.5, 0.25, 1); e.sleigh(t + BAR, 0.15, 1);
          e.bass(38, t, BAR * 2.5, 0.35, 'sub');
        } else if (bar === 1) {
          [86, 90, 93, 98].forEach((m, i) => e.celesta(m, t + i * STEP * 2, 0.12, i % 2 ? 0.5 : -0.5));
        }
        break;
      }
      case 'village': {
        const kick = DR('x...x...x...x...');
        const clap = DR('....x.......x...');
        for (let i = 0; i < 16; i++) {
          const tt = t + i * S;
          if (kick[i]) e.drum('kick', tt, 0.9);
          if (clap[i]) { e.drum('clap', tt, 0.4); e.drum('snare', tt, 0.25); }
          if (i % 2 === 0) e.sleigh(tt, i % 4 === 0 ? 0.3 : 0.18, 0); else e.drum('hatO', tt, 0.08);
        }
        if (phraseStart) { e.drum('timp', t, 0.6, 38); }
        if (bi === 7) for (let i = 8; i < 16; i++) e.drum('timp', t + i * S, 0.2 + (i - 8) * 0.05, 38);
        for (let i = 0; i < 16; i += 2) { const c = (ch2 && i >= 8) ? ch2 : ch; e.bass(c.bass + 36, t + i * S, S * 1.6, i % 4 === 2 ? 0.42 : 0.28, 'pluck'); }
        e.choir(ch, t, ch2 ? BAR / 2 : BAR, 0.13);
        if (ch2) e.choir(ch2, t + BAR / 2, BAR / 2, 0.13);
        e.pad(ch, t, BAR, { vol: 0.1, cutoff: 2000, center: 62 });
        for (let i = 0; i < 16; i++) if (mel[i]) { e.glock(mel[i], t + i * S, 0.32); e.celesta(mel[i] - 12, t + i * S, 0.14, 0); }
        if (i4(bi)) e.brass(ch, t, 0.16);
        if (phraseStart) e.tubular(ch.root + 62, t, 0.2);
        break;
      }
    }

    if (fill && drumsOn) {
      // snare roll crescendo into next section + reverse cymbal
      for (let i = 8; i < 16; i++) e.drum('snare', t + i * S, 0.12 + (i - 8) * 0.05);
      e.drum('snare', t + 15.5 * S, 0.45);
      e.reverseCrash(t + BAR - 1.8, 0.3);
    } else if (fill) {
      e.reverseCrash(t + BAR - 1.8, 0.2);
    }
  }
}
function i4(b) { return b % 4 === 0; }
