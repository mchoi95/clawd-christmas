import { SampleBank, makeImpulse, midiFreq } from './synth.js';
import { Music, chord } from './music.js';

export class AudioEngine {
  constructor(ctx) {
    this.ctx = ctx;
    this.offline = typeof OfflineAudioContext !== 'undefined' && ctx instanceof OfflineAudioContext;
    this.bank = new SampleBank(ctx);
    this.buildGraph();
    this.music = new Music(this);
    this.loopsStarted = false;
    this.lastSpinSfx = 0;
  }

  buildGraph() {
    const c = this.ctx;
    // master chain: sum -> glue comp -> limiter -> out
    this.master = c.createGain(); this.master.gain.value = 0.9;
    const glue = c.createDynamicsCompressor();
    glue.threshold.value = -16; glue.knee.value = 10; glue.ratio.value = 2.5; glue.attack.value = 0.01; glue.release.value = 0.2;
    const lim = c.createDynamicsCompressor();
    lim.threshold.value = -3; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.002; lim.release.value = 0.1;
    this.master.connect(glue); glue.connect(lim); lim.connect(c.destination);
    this.out = this.master;

    // reverb
    this.reverb = c.createConvolver(); this.reverb.buffer = makeImpulse(c, 2.8, 2.6);
    this.reverbIn = c.createGain(); this.reverbIn.gain.value = 1;
    const revHP = c.createBiquadFilter(); revHP.type = 'highpass'; revHP.frequency.value = 220;
    this.reverbOut = c.createGain(); this.reverbOut.gain.value = 0.55;
    this.reverbIn.connect(revHP); revHP.connect(this.reverb); this.reverb.connect(this.reverbOut); this.reverbOut.connect(this.master);

    // short slapback/echo for bells (stereo ping-pong-ish)
    this.delayIn = c.createGain(); this.delayIn.gain.value = 1;
    const dl = c.createDelay(1), dr = c.createDelay(1);
    dl.delayTime.value = 60 / 132 * 0.75; dr.delayTime.value = 60 / 132 * 0.5;
    const fb = c.createGain(); fb.gain.value = 0.28;
    const dlp = c.createBiquadFilter(); dlp.type = 'lowpass'; dlp.frequency.value = 3500;
    const merger = c.createChannelMerger(2);
    this.delayIn.connect(dl); dl.connect(dlp); dlp.connect(dr); dr.connect(fb); fb.connect(dl);
    dl.connect(merger, 0, 0); dr.connect(merger, 0, 1);
    const dOut = c.createGain(); dOut.gain.value = 0.22; merger.connect(dOut); dOut.connect(this.master); dOut.connect(this.reverbIn);

    // music bus: instruments -> duck (sidechain) -> air filter -> music gain
    this.musicGain = c.createGain(); this.musicGain.gain.value = 0.8;
    this.airFilter = c.createBiquadFilter(); this.airFilter.type = 'lowpass'; this.airFilter.frequency.value = 20000; this.airFilter.Q.value = 0.9;
    this.musicBus = c.createGain();
    this.duckBus = c.createGain(); // pads/bass get ducked by kick
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 32; hp.Q.value = 0.6;
    const lowShelf = c.createBiquadFilter(); lowShelf.type = 'lowshelf'; lowShelf.frequency.value = 110; lowShelf.gain.value = -3;
    const air = c.createBiquadFilter(); air.type = 'highshelf'; air.frequency.value = 6500; air.gain.value = 4;
    this.musicBus.connect(hp); this.duckBus.connect(hp); hp.connect(lowShelf); lowShelf.connect(air); air.connect(this.airFilter);
    this.airFilter.connect(this.musicGain); this.musicGain.connect(this.master);
    this.musicRev = c.createGain(); this.musicRev.gain.value = 1; this.musicRev.connect(this.reverbIn);

    // sfx bus
    this.sfxBus = c.createGain(); this.sfxBus.gain.value = 1.0; this.sfxBus.connect(this.master);
    this.sfxRev = c.createGain(); this.sfxRev.gain.value = 0.5; this.sfxRev.connect(this.reverbIn);
  }

  get now() { return this.ctx.currentTime; }

  // ---------- low-level players ----------
  // cached channel strips: per-voice graph is just source -> gain -> strip
  strip(dest, pan, rev, delay) {
    pan = Math.round(pan * 4) / 4; rev = Math.round(rev * 20) / 20; delay = Math.round(delay * 10) / 10;
    const key = (dest === this.sfxBus ? 's' : dest === this.duckBus ? 'd' : 'm') + pan + '|' + rev + '|' + delay;
    this.strips = this.strips || new Map();
    let g = this.strips.get(key);
    if (g) return g;
    const c = this.ctx;
    g = c.createGain();
    let node = g;
    if (pan) { const p = c.createStereoPanner(); p.pan.value = pan; g.connect(p); node = p; }
    node.connect(dest);
    if (rev > 0) { const rs = c.createGain(); rs.gain.value = rev; node.connect(rs); rs.connect(dest === this.sfxBus ? this.sfxRev : this.musicRev); }
    if (delay > 0) { const ds = c.createGain(); ds.gain.value = delay; node.connect(ds); ds.connect(this.delayIn); }
    this.strips.set(key, g);
    return g;
  }
  play(buf, t, { gain = 1, rate = 1, pan = 0, dest = this.musicBus, rev = 0.2, delay = 0, detune = 0, offset = 0 } = {}) {
    const c = this.ctx;
    const src = c.createBufferSource(); src.buffer = buf;
    if (rate !== 1) src.playbackRate.value = rate;
    if (detune) src.detune.value = detune;
    const g = c.createGain(); g.gain.value = gain;
    src.connect(g); g.connect(this.strip(dest, pan, rev, delay));
    src.start(Math.max(t, 0), offset);
    return { src, g };
  }

  duck(t) {
    const g = this.duckBus.gain;
    g.setValueAtTime(0.6, t); g.linearRampToValueAtTime(1, t + 0.2);
  }

  drum(name, t, vel = 1, midi) {
    const b = this.bank;
    switch (name) {
      case 'kick': this.play(b.kick(), t, { gain: vel * 0.72, rev: 0.02 }); this.duck(t); break;
      case 'snare': this.play(b.snare(), t, { gain: vel * 0.8, rev: 0.25, pan: 0.05 }); break;
      case 'clap': this.play(b.clap(), t, { gain: vel * 0.8, rev: 0.35, pan: -0.05 }); break;
      case 'hat': this.play(b.hat(false), t, { gain: vel * 1.6, rev: 0.05, pan: 0.25 }); break;
      case 'hatO': this.play(b.hat(true), t, { gain: vel * 1.5, rev: 0.1, pan: -0.25 }); break;
      case 'shaker': this.play(b.shaker(), t, { gain: vel * 1.5, rev: 0.1, pan: -0.5 }); break;
      case 'tom': this.play(b.tom(midi || 45), t, { gain: vel, rev: 0.3, pan: ((midi || 45) - 46) * 0.06 }); break;
      case 'timp': this.play(b.timpani(midi || 38), t, { gain: vel, rev: 0.4 }); break;
      case 'crash': this.play(b.crash(), t, { gain: vel * 0.7, rev: 0.3 }); break;
      case 'boom': this.play(b.boom(), t, { gain: vel, rev: 0.3 }); break;
    }
  }
  reverseCrash(t, vel) { this.play(this.bank.reverseCrash(), t, { gain: vel, rev: 0.3 }); }
  sleigh(t, vel, variant = 0) {
    this.play(this.bank.sleigh(variant), t, { gain: vel * 1.9, rate: 0.97 + ((t * 7.3) % 1) * 0.06, rev: 0.18, pan: ((t * 3.1) % 1) < 0.5 ? 0.5 : 0.25 });
  }
  pluck(m, t, vel, pan = 0) { this.play(this.bank.pluck(m), t, { gain: vel, pan: pan * 1.5, rev: 0.25 }); }
  glock(m, t, vel) { this.play(this.bank.glock(m), t, { gain: vel * 1.25, rev: 0.35, delay: 0.5, pan: m % 2 ? 0.25 : -0.25 }); }
  celesta(m, t, vel, pan = 0) { this.play(this.bank.celesta(m), t, { gain: vel, pan, rev: 0.5, delay: 0.3 }); }
  tubular(m, t, vel) { this.play(this.bank.tubular(m), t, { gain: vel, rev: 0.6 }); }

  // ---------- live synth voices ----------
  osc(type, f, t0, t1, dest, detune = 0) {
    const o = this.ctx.createOscillator(); o.type = type; o.frequency.value = f; o.detune.value = detune;
    o.connect(dest); o.start(t0); o.stop(t1); return o;
  }
  env(g, t, a, peak, hold, rel) {
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.setValueAtTime(peak, t + a + hold); g.gain.setTargetAtTime(0, t + a + hold, rel / 3);
  }
  bass(m, t, len, vel, kind = 'pluck') {
    const c = this.ctx, f = midiFreq(m);
    const g = c.createGain(); const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = kind === 'saw' ? 4 : 2;
    lp.connect(g); g.connect(this.duckBus);
    const end = t + len + 0.25;
    if (kind === 'sub') {
      this.osc('sine', f, t, end, lp); this.osc('triangle', f * 2, t, end, lp, 3);
      lp.frequency.value = 400; this.env(g, t, 0.08, vel * 0.55, len - 0.2, 0.4);
    } else if (kind === 'soft') {
      this.osc('triangle', f, t, end, lp); lp.frequency.value = 600; this.env(g, t, 0.05, vel, len * 0.6, 0.5);
    } else {
      this.osc('sawtooth', f, t, end, lp, -6);
      const sub = c.createGain(); sub.gain.value = 0.5; this.osc('sine', f * 0.5, t, end, sub); sub.connect(g);
      const peakF = kind === 'saw' ? 2200 : 1400;
      lp.frequency.setValueAtTime(peakF, t); lp.frequency.exponentialRampToValueAtTime(180, t + Math.min(len, 0.25));
      this.env(g, t, 0.004, vel * 0.42, Math.max(0.01, len - 0.05), 0.08);
    }
  }
  pad(ch, t, len, { vol = 0.12, cutoff = 1500, center = 62, n = 4, slow = false } = {}) {
    const c = this.ctx;
    const notes = voiceNotes(ch, center, n);
    const g = c.createGain(); const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = cutoff; lp.Q.value = 0.5;
    const pan = c.createStereoPanner(); pan.pan.value = 0;
    lp.connect(g); g.connect(this.duckBus);
    const rs = c.createGain(); rs.gain.value = 0.6; g.connect(rs); rs.connect(this.musicRev);
    const end = t + len + 1.2;
    const lpR = c.createBiquadFilter(); lpR.type = 'lowpass'; lpR.frequency.value = cutoff; lpR.Q.value = 0.5;
    const pl = c.createStereoPanner(); pl.pan.value = -0.6; const pr = c.createStereoPanner(); pr.pan.value = 0.6;
    lp.disconnect(); lp.connect(pl); lpR.connect(pr); pl.connect(g); pr.connect(g);
    for (const m of notes) {
      const f = midiFreq(m);
      this.osc('sawtooth', f, t, end, lp, -8); this.osc('sawtooth', f, t, end, lpR, 8);
    }
    lpR.frequency.setValueAtTime(cutoff * 0.6, t); lpR.frequency.linearRampToValueAtTime(cutoff, t + len * 0.5);
    // gentle filter swell
    lp.frequency.setValueAtTime(cutoff * 0.6, t); lp.frequency.linearRampToValueAtTime(cutoff, t + len * 0.5);
    const a = slow ? 0.6 : 0.25;
    this.env(g, t, a, vol / notes.length * 1.6, Math.max(0.05, len - a), 1.0);
  }
  strings(ch, t, len, vol) { // ensemble strings: detuned saws with vibrato, bandpassed
    const c = this.ctx; const notes = voiceNotes(ch, 67, 3);
    const g = c.createGain(); const bp = c.createBiquadFilter(); bp.type = 'lowpass'; bp.frequency.value = 3000;
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 300;
    bp.connect(hp); hp.connect(g); g.connect(this.duckBus);
    const rs = c.createGain(); rs.gain.value = 0.8; g.connect(rs); rs.connect(this.musicRev);
    const lfo = c.createOscillator(); lfo.frequency.value = 5.2; const lg = c.createGain(); lg.gain.value = 9; lfo.connect(lg);
    lfo.start(t); lfo.stop(t + len + 1.5);
    for (const m of notes) for (const dt of [-10, 10]) { const o = this.osc('sawtooth', midiFreq(m), t, t + len + 1.2, bp, dt); lg.connect(o.detune); }
    this.env(g, t, 0.35, vol / notes.length * 1.4, Math.max(0.05, len - 0.35), 0.8);
  }
  choir(ch, t, len, vol) { // "aah" choir via formant filters
    const c = this.ctx; const notes = voiceNotes(ch, 64, 4);
    const src = c.createGain();
    const g = c.createGain(); const forms = [[730, 8, 1], [1090, 10, 0.5], [2440, 12, 0.25]];
    for (const [f, q, a] of forms) { const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = f; bp.Q.value = q; const ga = c.createGain(); ga.gain.value = a * 3; src.connect(bp); bp.connect(ga); ga.connect(g); }
    g.connect(this.duckBus);
    const rs = c.createGain(); rs.gain.value = 1.0; g.connect(rs); rs.connect(this.musicRev);
    const lfo = c.createOscillator(); lfo.frequency.value = 4.6; const lg = c.createGain(); lg.gain.value = 12; lfo.connect(lg); lfo.start(t); lfo.stop(t + len + 2);
    for (const m of notes) for (const dt of [-11, 11]) { const o = this.osc('sawtooth', midiFreq(m), t, t + len + 1.6, src, dt); lg.connect(o.detune); }
    this.env(g, t, 0.4, vol / notes.length * 2.4, Math.max(0.05, len - 0.4), 1.0);
  }
  brass(ch, t, vol) {
    const c = this.ctx; const notes = voiceNotes(ch, 60, 4);
    const g = c.createGain(); const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 1.5;
    lp.connect(g); g.connect(this.musicBus);
    const rs = c.createGain(); rs.gain.value = 0.6; g.connect(rs); rs.connect(this.musicRev);
    for (const m of notes) { this.osc('sawtooth', midiFreq(m), t, t + 1.4, lp, -5); this.osc('sawtooth', midiFreq(m), t, t + 1.4, lp, 6); }
    lp.frequency.setValueAtTime(300, t); lp.frequency.exponentialRampToValueAtTime(3200, t + 0.06); lp.frequency.exponentialRampToValueAtTime(700, t + 0.7);
    this.env(g, t, 0.03, vol / notes.length * 1.8, 0.35, 0.4);
  }
  lead(m, t, len, vol) {
    const c = this.ctx; const f = midiFreq(m);
    const g = c.createGain(); const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2600; lp.Q.value = 1;
    lp.connect(g); g.connect(this.musicBus);
    const rs = c.createGain(); rs.gain.value = 0.7; g.connect(rs); rs.connect(this.musicRev);
    const ds = c.createGain(); ds.gain.value = 0.4; g.connect(ds); ds.connect(this.delayIn);
    const lfo = c.createOscillator(); lfo.frequency.value = 5.5; const lg = c.createGain();
    lg.gain.setValueAtTime(0, t); lg.gain.linearRampToValueAtTime(18, t + 0.35);
    lfo.connect(lg); lfo.start(t); lfo.stop(t + len + 0.6);
    const o1 = this.osc('sawtooth', f, t, t + len + 0.5, lp, -4); const o2 = this.osc('square', f, t, t + len + 0.5, lp, 5);
    lg.connect(o1.detune); lg.connect(o2.detune);
    this.env(g, t, 0.03, vol, Math.max(0.02, len - 0.05), 0.25);
  }

  // ---------- music control ----------
  startMusic(section = 'title') { this.music.start(this.now + 0.1, section); }
  scheduleAhead(sec = 0.3) { this.music.schedule(this.now + sec); }
  setSection(name) { this.music.setSection(name); }

  // airtime effect: muffle music + bloom reverb, snap back on land
  setAir(on, t = this.now) {
    const f = this.airFilter.frequency, rg = this.musicRev.gain;
    f.cancelScheduledValues(t); rg.cancelScheduledValues(t);
    f.setValueAtTime(f.value, t); rg.setValueAtTime(rg.value, t);
    if (on) { f.exponentialRampToValueAtTime(650, t + 0.5); rg.linearRampToValueAtTime(2.2, t + 0.5); }
    else { f.exponentialRampToValueAtTime(20000, t + 0.06); rg.linearRampToValueAtTime(1, t + 0.4); }
  }

  // ---------- continuous ride loops ----------
  startLoops(t = this.now) {
    if (this.loopsStarted) return; this.loopsStarted = true;
    const c = this.ctx, b = this.bank;
    const loop = (buf, rate = 1) => { const s = c.createBufferSource(); s.buffer = buf; s.loop = true; s.playbackRate.value = rate; s.start(t); return s; };

    // carve hiss
    this.hissG = c.createGain(); this.hissG.gain.value = 0;
    this.hissF = c.createBiquadFilter(); this.hissF.type = 'bandpass'; this.hissF.frequency.value = 3000; this.hissF.Q.value = 0.6;
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 900;
    loop(b.noise('pink')).connect(hp); hp.connect(this.hissF); this.hissF.connect(this.hissG); this.hissG.connect(this.sfxBus);

    // edge scrape with granular crunch
    this.scrapeG = c.createGain(); this.scrapeG.gain.value = 0;
    this.scrapeF = c.createBiquadFilter(); this.scrapeF.type = 'bandpass'; this.scrapeF.frequency.value = 1100; this.scrapeF.Q.value = 1.1;
    const crunchAmp = c.createGain(); crunchAmp.gain.value = 0.25;
    this.crunchSrc = loop(b.crunch(), 1); this.crunchSrc.connect(crunchAmp.gain);
    loop(b.noise('white'), 0.9).connect(this.scrapeF); this.scrapeF.connect(crunchAmp); crunchAmp.connect(this.scrapeG); this.scrapeG.connect(this.sfxBus);
    const sr = c.createGain(); sr.gain.value = 0.15; this.scrapeG.connect(sr); sr.connect(this.sfxRev);

    // low rumble
    this.rumbleG = c.createGain(); this.rumbleG.gain.value = 0;
    const rlp = c.createBiquadFilter(); rlp.type = 'lowpass'; rlp.frequency.value = 160;
    loop(b.noise('brown')).connect(rlp); rlp.connect(this.rumbleG); this.rumbleG.connect(this.sfxBus);

    // wind (body + whistle) with gust modulation
    this.windG = c.createGain(); this.windG.gain.value = 0;
    this.windF = c.createBiquadFilter(); this.windF.type = 'bandpass'; this.windF.frequency.value = 500; this.windF.Q.value = 0.8;
    const gust = c.createOscillator(); gust.frequency.value = 0.13; const gg = c.createGain(); gg.gain.value = 180; gust.connect(gg); gg.connect(this.windF.frequency); gust.start(t);
    loop(b.noise('pink'), 0.8).connect(this.windF); this.windF.connect(this.windG); this.windG.connect(this.sfxBus);
    this.whistleG = c.createGain(); this.whistleG.gain.value = 0;
    this.whistleF = c.createBiquadFilter(); this.whistleF.type = 'bandpass'; this.whistleF.frequency.value = 1400; this.whistleF.Q.value = 9;
    const gust2 = c.createOscillator(); gust2.frequency.value = 0.31; const gg2 = c.createGain(); gg2.gain.value = 260; gust2.connect(gg2); gg2.connect(this.whistleF.frequency); gust2.start(t);
    loop(b.noise('white'), 1).connect(this.whistleF); this.whistleF.connect(this.whistleG); this.whistleG.connect(this.sfxBus);
    const wr = c.createGain(); wr.gain.value = 0.3; this.whistleG.connect(wr); wr.connect(this.sfxRev);

    // ambient mountain wind bed (always on, quiet)
    this.ambG = c.createGain(); this.ambG.gain.value = 0.0;
    const alp = c.createBiquadFilter(); alp.type = 'lowpass'; alp.frequency.value = 700;
    const amod = c.createOscillator(); amod.frequency.value = 0.07; const amg = c.createGain(); amg.gain.value = 300; amod.connect(amg); amg.connect(alp.frequency); amod.start(t);
    loop(b.noise('pink'), 0.6).connect(alp); alp.connect(this.ambG); this.ambG.connect(this.sfxBus);
  }

  // called every frame (or from telemetry offline)
  setRide(p, t = this.now) {
    if (!this.loopsStarted) return;
    const sp = Math.min(1.3, p.speed / 30);
    const tc = 0.05;
    const ground = p.grounded ? 1 : 0;
    const edge = Math.min(1, Math.abs(p.edge || 0));
    const brake = p.brake ? 1 : 0;
    this.hissG.gain.setTargetAtTime(ground * (0.05 + 0.32 * sp * sp) * (1 + brake * 0.8), t, tc);
    this.hissF.frequency.setTargetAtTime(1800 + 3800 * sp + edge * 800, t, tc);
    this.scrapeG.gain.setTargetAtTime(ground * (edge * 0.7 * Math.min(1, sp * 1.4) + brake * 0.9 * Math.min(1, sp * 2)) , t, tc);
    this.scrapeF.frequency.setTargetAtTime(700 + 900 * sp + edge * 600, t, tc);
    this.crunchSrc.playbackRate.setTargetAtTime(0.6 + sp * 1.6, t, 0.1);
    this.rumbleG.gain.setTargetAtTime(ground * (0.15 + 0.5 * sp), t, tc);
    const air = p.grounded ? 0 : 1;
    this.windG.gain.setTargetAtTime(0.03 + 0.22 * sp * sp + air * 0.15 * sp, t, 0.12);
    this.windF.frequency.setTargetAtTime(380 + 700 * sp, t, 0.2);
    this.whistleG.gain.setTargetAtTime((0.015 + air * 0.09) * sp * sp, t, 0.15);
    this.ambG.gain.setTargetAtTime(p.ambient ?? 0.06, t, 0.5);
  }
  silenceRide(t = this.now) {
    if (!this.loopsStarted) return;
    for (const g of [this.hissG, this.scrapeG, this.rumbleG, this.whistleG]) g.gain.setTargetAtTime(0, t, 0.15);
    this.windG.gain.setTargetAtTime(0.03, t, 0.4);
  }

  // ---------- one-shot SFX ----------
  sfxPlay(buf, t, o = {}) { return this.play(buf, t, { dest: this.sfxBus, rev: 0.15, ...o }); }
  ollie(t = this.now, charge = 0) {
    this.sfxPlay(this.bank.pop(), t, { gain: 0.6 + charge * 0.3, rate: 1 - charge * 0.15 });
    this.sfxPlay(this.bank.snowThump(), t, { gain: 0.25, rate: 1.4 });
  }
  land(impact, t = this.now, big = false) {
    const k = Math.min(1, impact / 14);
    this.sfxPlay(this.bank.snowThump(), t, { gain: 0.35 + 0.65 * k, rate: 1.05 - k * 0.25, rev: 0.25 });
    this.sfxPlay(this.bank.noise('pink'), t, { gain: 0, rev: 0 }); // keep graph warm
    if (big) {
      this.play(this.bank.boom(), t, { dest: this.sfxBus, gain: 0.55 * k + 0.2, rev: 0.35 });
      this.drum('crash', t, 0.5);
    }
  }
  spin(t = this.now) { if (t - this.lastSpinSfx < 0.12) return; this.lastSpinSfx = t; this.sfxPlay(this.bank.whoosh(), t, { gain: 0.35, rate: 0.9 + Math.random() * 0.3 }); }
  collect(kind = 'present', t = this.now) {
    const ch = this.music.chordAt(t) || chord('D');
    const notes = voiceNotes(ch, 84, 3);
    const gap = kind === 'star' ? 0.045 : 0.06;
    notes.forEach((m, i) => this.play(this.bank.glock(m), t + i * gap, { dest: this.sfxBus, gain: 0.32, rev: 0.4, delay: 0.4, pan: -0.3 + i * 0.3 }));
    if (kind === 'star') {
      this.play(this.bank.glock(notes[2] + 12), t + 3 * gap, { dest: this.sfxBus, gain: 0.3, rev: 0.5, delay: 0.5 });
      this.play(this.bank.sleigh(1), t, { dest: this.sfxBus, gain: 0.25, rev: 0.3 });
    }
  }
  trickLanded(score, t = this.now) {
    const ch = this.music.chordAt(t) || chord('D');
    const notes = voiceNotes(ch, 79, 4);
    const big = score > 1500;
    notes.forEach((m, i) => this.play(this.bank.celesta(m + 12), t + i * 0.035, { dest: this.sfxBus, gain: 0.22, rev: 0.5, delay: 0.3 }));
    this.play(this.bank.sleigh(1), t, { dest: this.sfxBus, gain: big ? 0.35 : 0.2, rev: 0.3 });
  }
  crash(t = this.now) {
    this.sfxPlay(this.bank.snowThump(), t, { gain: 1, rate: 0.75, rev: 0.3 });
    this.sfxPlay(this.bank.snowThump(), t + 0.18, { gain: 0.7, rate: 0.9 });
    this.sfxPlay(this.bank.snowThump(), t + 0.42, { gain: 0.5, rate: 1.1 });
    this.sfxPlay(this.bank.wood(), t + 0.05, { gain: 0.25, rate: 1.6 });
    this.setAir(false, t);
  }
  treeHit(t = this.now) {
    this.sfxPlay(this.bank.wood(), t, { gain: 0.8, rate: 0.85, rev: 0.3 });
    this.sfxPlay(this.bank.snowThump(), t + 0.02, { gain: 0.9, rate: 0.8 });
    this.sfxPlay(this.bank.whoosh(), t + 0.15, { gain: 0.3, rate: 0.5 });
  }
  gate(t = this.now) {
    this.play(this.bank.sleigh(1), t, { dest: this.sfxBus, gain: 0.45, rev: 0.4 });
    const ch = this.music.chordAt(t) || chord('D');
    voiceNotes(ch, 76, 3).forEach((m, i) => this.play(this.bank.tubular(m), t + i * 0.09, { dest: this.sfxBus, gain: 0.25, rev: 0.6 }));
  }
  countdown(n, t = this.now) {
    if (n > 0) { this.play(this.bank.tubular(81), t, { dest: this.sfxBus, gain: 0.35, rev: 0.6 }); this.play(this.bank.glock(93), t, { dest: this.sfxBus, gain: 0.2, rev: 0.4 }); }
    else {
      [74, 78, 81, 86].forEach((m, i) => this.play(this.bank.glock(m + 12), t + i * 0.03, { dest: this.sfxBus, gain: 0.3, rev: 0.5, delay: 0.4 }));
      this.play(this.bank.sleigh(1), t, { dest: this.sfxBus, gain: 0.6, rev: 0.4 });
      this.play(this.bank.tubular(62), t, { dest: this.sfxBus, gain: 0.4, rev: 0.7 });
    }
  }
  firework(t = this.now, pan = 0, dist = 1) {
    this.sfxPlay(this.bank.whistle(), t, { gain: 0.25 * dist, pan, rate: 0.9 + Math.random() * 0.25, rev: 0.4 });
    this.sfxPlay(this.bank.fireworkBoom(), t + 1.05, { gain: 0.7 * dist, pan, rev: 0.6, rate: 0.85 + Math.random() * 0.3 });
    this.sfxPlay(this.bank.crackle(), t + 1.25, { gain: 0.45 * dist, pan: -pan * 0.5, rev: 0.6 });
  }
  ui(t = this.now) { this.play(this.bank.glock(88), t, { dest: this.sfxBus, gain: 0.2, rev: 0.3 }); }
  finishFanfare(t = this.now) {
    // brass + bells chord hit, then the music moves to village
    const ch = chord('D');
    this.brass(ch, t, 0.3); this.drum('crash', t, 0.7); this.drum('boom', t, 0.5); this.drum('timp', t, 0.8, 38);
    [62, 66, 69, 74, 78, 81].forEach((m, i) => this.play(this.bank.tubular(m), t + i * 0.07, { dest: this.sfxBus, gain: 0.2, rev: 0.7 }));
    this.play(this.bank.sleigh(1), t, { dest: this.sfxBus, gain: 0.6, rev: 0.5 });
  }

  // warm everything so nothing is synthesized mid-ride
  prewarm() {
    const b = this.bank;
    b.kick(); b.snare(); b.clap(); b.hat(false); b.hat(true); b.shaker(); b.crash(); b.reverseCrash(); b.boom();
    b.sleigh(0); b.sleigh(1); b.snowThump(); b.pop(); b.wood(); b.whoosh(); b.crackle(); b.fireworkBoom(); b.whistle();
    b.noise('white'); b.noise('pink'); b.noise('brown'); b.crunch();
    for (const m of [38, 40, 43, 45, 47, 50, 52]) { b.tom(m); }
    b.timpani(38);
    for (let m = 55; m <= 100; m++) { b.glock(m); b.celesta(m); }
    for (let m = 47; m <= 90; m++) b.pluck(m);
    for (let m = 50; m <= 86; m++) b.tubular(m);
  }
  // incremental prewarm (keeps the main thread responsive)
  *prewarmSteps() {
    const b = this.bank;
    const jobs = [() => b.kick(), () => b.snare(), () => b.clap(), () => b.hat(false), () => b.hat(true), () => b.shaker(), () => b.crash(), () => b.reverseCrash(), () => b.boom(),
      () => b.sleigh(0), () => b.sleigh(1), () => b.snowThump(), () => b.pop(), () => b.wood(), () => b.whoosh(), () => b.crackle(), () => b.fireworkBoom(), () => b.whistle(),
      () => b.noise('white'), () => b.noise('pink'), () => b.noise('brown'), () => b.crunch(), () => b.timpani(38)];
    for (const m of [38, 40, 43, 45, 47, 50, 52]) jobs.push(() => b.tom(m));
    for (let m = 55; m <= 100; m++) { jobs.push(() => b.glock(m)); jobs.push(() => b.celesta(m)); }
    for (let m = 47; m <= 90; m++) jobs.push(() => b.pluck(m));
    for (let m = 50; m <= 86; m++) jobs.push(() => b.tubular(m));
    for (let i = 0; i < jobs.length; i++) { jobs[i](); yield i / jobs.length; }
  }
}

function voiceNotes(ch, center, n) {
  const out = [];
  for (let o = -3; o <= 3; o++) for (const i of ch.iv) out.push(12 * Math.floor(center / 12) + ch.root + i + o * 12);
  out.sort((a, b) => Math.abs(a - center) - Math.abs(b - center));
  return out.slice(0, n).sort((a, b) => a - b);
}
