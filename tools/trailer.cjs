// Trailer capture: drives the game deterministically shot-by-shot, screenshots every frame,
// records audio events + ride telemetry for an offline, sample-synced soundtrack render.
// usage: node tools/trailer.cjs <outdir> [width height] [fromShot toShot]
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const OUT = process.argv[2];
const W = +(process.argv[3] || 1920), H = +(process.argv[4] || 1080);
const FROM = +(process.argv[5] || 0), TO = +(process.argv[6] || 99);
const FPS = 30;
const BAR = 60 / 132 * 4;
const b = (n) => n * BAR;

// overlay text cues (trailer seconds)
const TEXT = [
  { t0: 0.7, t1: 4.2, html: '<div class="tt small">THIS CHRISTMAS</div>' },
  { t0: 15.7, t1: 19.0, html: '<div class="tt big">GO BIG</div>' },
  { t0: 21.0, t1: 24.6, html: '<div class="tt">CARVE THE PINES</div>' },
  { t0: 31.0, t1: 35.6, html: '<div class="tt">CHASE THE SUNSET</div>' },
  { t0: 37.0, t1: 40.6, html: '<div class="tt">INTO THE NIGHT</div>' },
  { t0: 42.0, t1: 45.2, html: '<div class="tt">UNDER THE NORTHERN LIGHTS</div>' },
  { t0: 47.5, t1: 51.8, html: '<div class="tt">HOME FOR CHRISTMAS</div>' },
];
const COUNT = [{ t: b(4) - 6 * BAR / 4, n: '3' }, { t: b(4) - 4 * BAR / 4, n: '2' }, { t: b(4) - 2 * BAR / 4, n: '1' }, { t: b(4), n: 'GO!' }];

// shot list. setup runs once in page, perFrame runs each frame (optional)
const SHOTS = [
  { name: 'title', t0: 0, t1: b(4), setup: `g.state='title'; g.setCine(null);` },
  { name: 'pushoff', t0: b(4), t1: b(5), setup: `g.startNow(); g.newAutopilot({weave:0.6}); g.autopilot=true; g.teleport(10, 10); g.setCine({type:'front', dist:6.5, height:1.3, offset:1.8, fov:52});` },
  { name: 'chase1', t0: b(5), t1: b(6), setup: `g.teleport(205, 22, 4); g.newAutopilot({weave:1.2, collect:false}); g.setCine(null);` },
  { name: 'side', t0: b(6), t1: b(8), setup: `g.teleport(410, 24, -6); g.newAutopilot({weave:1.0, collect:false}); g.setCine({type:'side', dist:7.5, height:1.2, lead:3, fov:46});` },
  { name: 'summitdrop', t0: b(8), t1: b(11), setup: `g.teleport(548, 24); g.newAutopilot({weave:0, forceTrick:{spin:3, flip:0, grab:true, dir:1}}); g.setCine(null);` },
  { name: 'forest1', t0: b(11), t1: b(13), setup: `g.teleport(1000, 24, 2); g.newAutopilot({weave:1.0, collect:true}); g.setCine({type:'low', dist:3.4, height:0.55, offset:0.4, fov:70, stiff:10});` },
  { name: 'forest2', t0: b(13), t1: b(15), setup: `g.teleport(1185, 25, -3); g.newAutopilot({weave:1.3, collect:false}); g.setCine({type:'front', dist:5.2, height:1.3, offset:-1.6, fov:55});` },
  { name: 'sunset', t0: b(15), t1: b(20), setup: `g.teleport(1808, 25); g.newAutopilot({weave:0, forceTrick:{spin:2, flip:-1, grab:true, dir:-1}}); g.setCine(null);`,
    perFrame: `if (!g.player.grounded && g.player.airTime > 0.05 && !window.__sw) { window.__sw = 1; g.setCine({type:'orbit', angle:2.65, spin:0.12, dist:7.5, height:-2.6, lookY:1.6, fov:58, stiff:2.2, snap:false}); }
               if (g.player.grounded && window.__sw === 1 && g.player.airTime > 1) { window.__sw = 2; g.setCine(null); }` },
  { name: 'aurora', t0: b(20), t1: b(22), setup: `g.teleport(2385, 22, 3); g.newAutopilot({weave:0.8, collect:false}); window.__k0 = performance.now(); window.__f=0; g.setCine({type:'drone', pos:new g.THREE.Vector3(), look:new g.THREE.Vector3(), fov:62, stiff:6});`,
    perFrame: `const p=g.player.pos, v=g.player.vel.clone().setY(0).normalize(); const k=Math.min(1,(window.__f++)/95); const c=g.cam.cine; const e=k*k*(3-2*k);
               c.pos.copy(p).addScaledVector(v,-5.5).setY(p.y+1.4+e*0.6); c.look.copy(p).addScaledVector(v,10+e*30); c.look.y = p.y + 0.8 + e*26;` },
  { name: 'auroraleap', t0: b(22), t1: b(25), setup: `g.teleport(2786, 25); g.newAutopilot({weave:0, forceTrick:{spin:6, flip:0, grab:true, dir:1}}); g.setCine(null); window.__sw=0;`,
    perFrame: `if (!g.player.grounded && g.player.airTime > 0.25 && !window.__sw) { window.__sw = 1; g.setCine({type:'orbit', angle:2.3, spin:0.35, dist:9.5, height:-2.2, lookY:1.2, fov:60, stiff:2.5, snap:false}); }
               if (g.player.grounded && window.__sw === 1) { window.__sw = 2; g.setCine(null); }` },
  { name: 'village', t0: b(25), t1: b(29), setup: `g.holdResults=true; g.teleport(3168, 22); g.newAutopilot({weave:0.4, collect:false}); g.setCine(null);` },
  { name: 'titlecard', t0: b(29), t1: b(32) + 1.0, setup: `g.setCine(null);` },
];

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  const errs = []; page.on('pageerror', e => errs.push(e.message)); page.on('console', m => m.type() === 'error' && errs.push(m.text()));
  await page.goto('http://127.0.0.1:8080/dist/index.html?capture&q=high');
  await page.waitForFunction(() => window.game && window.game.state === 'title' && window.game.audioReady, null, { timeout: 180000 });
  // overlay styles + audio recorder
  await page.evaluate(() => {
    const st = document.createElement('style');
    st.textContent = `
      #trailerTitle { opacity: 1 !important; }
      .tt { position: absolute; left: 0; right: 0; top: 25%; text-align: center; font-weight: 900; letter-spacing: .18em; font-size: 5.2vh; color: #fff;
        text-shadow: 0 0.4vh 0 rgba(0,0,0,.25), 0 0 4vh rgba(0,0,0,.55); transform: translateY(-50%); }
      .tt.big { font-size: 11vh; letter-spacing: .08em; }
      .tt.small { font-size: 4vh; letter-spacing: .5em; }
      .cd { position: absolute; left: 0; right: 0; top: 42%; text-align: center; font-weight: 900; font-size: 18vh; color: #fff; text-shadow: 0 1vh 0 rgba(0,0,0,.2), 0 0 6vh rgba(255,255,255,.5); transform: translate(0,-50%); }
      .tcard { position: absolute; inset: 0; display: grid; place-items: center; text-align: center; background: radial-gradient(ellipse at center, rgba(5,10,30,.1), rgba(5,10,30,.6)); }
      .tcard .logo .b { font-size: 15vh; } .tcard .logo .a { font-size: 3.6vh; } .tcard .tag { margin-top: 3.5vh; font-weight: 900; letter-spacing: .32em; font-size: 2.4vh; color: #ffe6c8; text-shadow: 0 2px 12px rgba(0,0,0,.6); }
      .tcard .cta { display: inline-block; margin-top: 3vh; padding: 1.6vh 4.2vh; border-radius: 99px; background: #d97757; font-weight: 900; letter-spacing: .2em; font-size: 2.8vh; box-shadow: 0 .6vh 0 #8a3f28; }
      #letterbox::before, #letterbox::after { height: 8vh !important; }
      #corner, #loading { display: none !important; }`;
    document.head.appendChild(st);
    document.getElementById('letterbox').classList.add('on');
    const g = window.game; const a = g.audio();
    window.__rec = []; window.__tt = 0;
    for (const fn of ['ollie', 'land', 'spin', 'collect', 'trickLanded', 'crash', 'treeHit', 'gate', 'countdown', 'firework', 'finishFanfare', 'setAir', 'setRide', 'silenceRide', 'ui', 'setSection']) {
      a[fn] = (...args) => { if (fn === 'setRide') { const p = args[0]; window.__rec.push([window.__tt, fn, [{ speed: p.speed, edge: p.edge, grounded: p.grounded, brake: p.brake, ambient: p.ambient }]]); } else if (fn !== 'setSection' && fn !== 'ui') window.__rec.push([window.__tt, fn, args.map(x => typeof x === 'number' || typeof x === 'string' || typeof x === 'boolean' ? x : null)]); };
    }
    a.scheduleAhead = () => {};
  });

  let frame = Math.round(SHOTS[FROM].t0 * FPS);
  const t0 = Date.now();
  for (let si = FROM; si < Math.min(SHOTS.length, TO + 1); si++) {
    const shot = SHOTS[si];
    const nFrames = Math.round(shot.t1 * FPS) - Math.round(shot.t0 * FPS);
    await page.evaluate(({ code, name }) => {
      const g = window.game; window.__sw = 0;
      document.getElementById('title').classList.add('hidden');
      if (name !== 'title' && g.state !== 'ride') g.startNow();
      if (name !== 'title') g.autopilot = true;
      eval(code);
    }, { code: shot.setup, name: shot.name });
    // settle one invisible frame so terrain/camera snap into place
    await page.evaluate(() => { const g = window.game; if (g.cam.cine) g.cam.cine.snap = true; });
    for (let f = 0; f < nFrames; f++, frame++) {
      const T = frame / FPS;
      const text = TEXT.find(x => T >= x.t0 && T < x.t1);
      const cd = COUNT.filter(c => T >= c.t && T < c.t + 0.85).pop();
      await page.evaluate(({ code, T, text, cd, first, isCard, cardT }) => {
        const g = window.game; window.__tt = T;
        if (code) eval(code);
        g.step(1 / 30);
        if (first && !g.cam.cine) { /* snap chase cam on cut */ }
        const el = document.getElementById('trailerTitle');
        let html = '';
        if (text) { const k = Math.min(1, (T - text.t0) / 0.35, (text.t1 - T) / 0.35); html += `<div style="position:absolute;inset:0;opacity:${Math.max(0, k)};transform:scale(${0.96 + 0.04 * k})">${text.html}</div>`; }
        if (cd) { const k = (T - cd.t) / 0.85; html += `<div class="cd" style="opacity:${Math.max(0, 1 - k * k)};transform:translateY(-50%) scale(${1.6 - Math.min(1, k * 4) * 0.6})">${cd.n}</div>`; }
        if (isCard) {
          const k = Math.min(1, cardT / 0.8);
          html += `<div class="tcard" style="opacity:${k}"><div><div class="logo"><span class="a">CLAWD'S</span><span class="b">Christmas<br>Descent</span></div>
            <div class="tag">SUNNY SUMMIT &nbsp;→&nbsp; NORTHERN-LIGHTS VILLAGE</div><div class="cta">PLAY IT ON YOUR PHONE</div></div></div>`;
        }
        if (el.__h !== html) { el.innerHTML = html; el.__h = html; }
      }, { code: shot.perFrame || null, T, text, cd, first: f === 0, isCard: shot.name === 'titlecard', cardT: T - shot.t0 });
      if (f === 0) await page.evaluate(() => { const g = window.game; if (!g.cam.cine) { g.cam.pos.copy(g.camera.position); } });
      await page.screenshot({ path: path.join(OUT, `f${String(frame).padStart(5, '0')}.jpg`), type: 'jpeg', quality: 92 });
      if (frame % 60 === 0) { const el = (Date.now() - t0) / 1000; console.log(`shot ${shot.name} frame ${frame} T=${T.toFixed(2)} elapsed ${el.toFixed(0)}s`); }
    }
  }
  const rec = await page.evaluate(() => window.__rec);
  fs.writeFileSync(path.join(OUT, `events_${FROM}_${TO}.json`), JSON.stringify(rec));
  console.log('done frames', frame, 'errors', errs.slice(0, 5));
  await browser.close();
})();
