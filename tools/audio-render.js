// Offline render harness: window.renderMusic(plan) -> Float32 interleaved stereo
import { AudioEngine } from '../src/audio/engine.js';
window.renderMusic = async (plan) => {
  const sr = 44100;
  const ctx = new OfflineAudioContext(2, Math.ceil(plan.duration * sr), sr);
  const tA = performance.now();
  const e = new AudioEngine(ctx);
  e.prewarm();
  window.__prewarmMs = performance.now() - tA;
  e.startLoops(0);
  e.music.start(0.05, plan.sections[0][1]);
  // sections: [[time, name], ...]; sfx: [[time, fn, args]]
  let si = 1;
  const step = 0.05;
  const force = (plan.force || []).slice();
  for (let t = 0; t < plan.duration; t += step) {
    while (si < plan.sections.length && plan.sections[si][0] <= t) { e.music.setSection(plan.sections[si][1], !!plan.sections[si][2]); si++; }
    // forced (bar-exact) switches: arm them a bar ahead so the fill plays
    while (force.length && force[0][0] - 2.4 <= t) { const [at, name] = force.shift(); e.music.forceAt = at; e.music.forceSection = name; }
    e.music.schedule(t + 0.3);
  }
  const play = {
    ollie: (t, a) => e.ollie(t, a[1] || 0), land: (t, a) => e.land(a[0], t, a[2]), spin: (t) => e.spin(t),
    collect: (t, a) => e.collect(a[0], t), trickLanded: (t, a) => e.trickLanded(a[0], t), crash: (t) => e.crash(t),
    treeHit: (t) => e.treeHit(t), gate: (t) => e.gate(t), countdown: (t, a) => e.countdown(a[0], t),
    firework: (t, a) => e.firework(t, a[1], a[2]), finishFanfare: (t) => e.finishFanfare(t), setAir: (t, a) => e.setAir(a[0], t),
    setRide: (t, a) => e.setRide(a[0], t), silenceRide: (t) => e.silenceRide(t),
  };
  e.lastSpinSfx = -1;
  for (const [t, fn, a] of plan.events || []) if (play[fn]) play[fn](t, a || []);
  for (const [t, ride] of plan.ride || []) e.setRide(ride, t);
  if (plan.fadeOut) { const g = e.master.gain; g.setValueAtTime(0.9, plan.fadeOut[0]); g.linearRampToValueAtTime(0, plan.fadeOut[1]); }
  const tB = performance.now();
  const buf = await ctx.startRendering();
  window.__renderMs = performance.now() - tB;
  const L = buf.getChannelData(0), R = buf.getChannelData(1);
  const out = new Float32Array(L.length * 2);
  for (let i = 0; i < L.length; i++) { out[i * 2] = L[i]; out[i * 2 + 1] = R[i]; }
  // return as base64 to node
  const bytes = new Uint8Array(out.buffer);
  let bin = ''; const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  return btoa(bin);
};
window.audioHarnessReady = true;
