'use strict';
// Capture critic frames (+ optional perf window) for orbit/index.html.
//
//   node orbit/tools/shoot.js                            six JPEGs into _orbit_shots/
//   node orbit/tools/shoot.js --size 1920x1200 --scale 0.5
//   node orbit/tools/shoot.js --frames 0,2,4 --hud
//   node orbit/tools/shoot.js --perf 6                   frame-time percentiles + heap growth
//   node orbit/tools/shoot.js --passes 8                 per-pass GPU ms (submit-fence, plan C3)
//
// --scale keeps the JPEG small enough to read back into the model (see the workflow
// rule about image budgets). Exit code is non-zero when the page reports any error.
const fs = require('fs'), path = require('path');
const { launch, sleep } = require('./cdp.js');

const ROOT = path.resolve(__dirname, '..');
const argv = process.argv.slice(2);
const one = (k, d) => { const i = argv.indexOf(k); return i < 0 ? d : argv[i + 1]; };
const flag = k => argv.indexOf(k) >= 0;
const [W, H] = one('--size', '1280x800').split('x').map(n => parseInt(n, 10));
const SCALE = Number(one('--scale', 0.75));
const QUALITY = Number(one('--quality', 72));
const OUT = one('--out', path.join(ROOT, '_shots'));
const PERF_SEC = flag('--perf') ? Number(one('--perf', 6)) : 0;
const PASSES = flag('--passes') ? Number(one('--passes', 8)) : 0;
const budget = Number(one('--budget', 60 + PERF_SEC + PASSES + (PERF_SEC ? 30 : 12)));
const q = ['noinfo=1', 'dpr=1'];
if (flag('--nolimit')) q.push('nolimit=1');
if (one('--hide', '')) q.push('hide=' + one('--hide', ''));
const FILE = one('--file', path.join(ROOT, 'index.html'));

// A scripted flight so the perf window is not an idle screen: launch, fly, crash,
// rewind, launch again - the same mix a player produces.
const PERF_SCRIPT = `(function () {
  const g = __game;
  g.hideOverlay(); g.pause(false);
  const plan = [
    [1, [2.30, 0, 1.30], 1200], [1, [1.50, 0, 0], 900], [2, [2.10, 0, 1.85], 1500],
    [2, [2.45, 0, 1.10], 900], [3, [2.05, 0.35, 1.55], 1500], [3, [1.95, 0.30, -1.20], 900]
  ];
  let i = 0;
  g.__perfTick = function () {
    const p = plan[i % plan.length]; i++;
    g.setLevel(p[0]); g.retry(); g.launch(p[1][0], p[1][1], p[1][2]);
    g.fastForward(p[2]);
    if (g.state === 'CRASHED') { g.setSpace(true); setTimeout(() => g.setSpace(false), 260); }
  };
  g.resetStats();
  g.__perfTimer = setInterval(g.__perfTick, 900);
  return 'running';
})()`;

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const b = await launch({ width: W, height: H, dsf: 1, budgetMs: budget * 1000, budgetLabel: 'shoot.js' });
  const summary = { size: [W, H], scale: SCALE, shots: [], errors: [], perf: null };
  try {
    await b.open(FILE + '?' + q.join('&'), 800);
    await b.waitFor('__game && __game.ready', 60000);
    await b.eval('__game.hideOverlay(); __game.hud(' + (flag('--hud') ? 'true' : 'false') + ');');
    const names = JSON.parse(await b.eval('JSON.stringify(__game.poses)'));
    const wantRaw = one('--frames', names.map((_, i) => i).join(','));
    const want = wantRaw ? wantRaw.split(',').map(Number).filter(n => Number.isFinite(n)) : [];

    if (want.length) {
      const clip = { x: 0, y: 0, width: W, height: H, scale: SCALE };
      for (const i of want) {
        const got = await b.eval('__game.setFrame(' + i + ')');
        await sleep(Number(one('--settle', 420)));
        const file = path.join(OUT, String(i).padStart(2, '0') + '-' + got + '.jpg');
        const r = await b.send('Page.captureScreenshot', { format: 'jpeg', quality: QUALITY, clip });
        fs.writeFileSync(file, Buffer.from(r.data, 'base64'));
        summary.shots.push({ name: got, file: path.basename(file), kb: Math.round(fs.statSync(file).size / 1024) });
      }
    }

    if (PERF_SEC) {
      await b.eval(PERF_SCRIPT);
      await sleep(PERF_SEC * 1000);
      const perf = JSON.parse(await b.eval('JSON.stringify({stats: __game.frameStats(), ' +
        'growth: __game.heapGrowthMB(), gpu: __game.getStats().gpu, phys: __game.getStats().phys, ' +
        'spr: __game.getStats().spr, seg: __game.getStats().seg})'));
      summary.perf = perf;
      clearIntervalInPage(b);
    }
    if (PASSES) {
      // returnByValue unwraps the resolved object, so no JSON round-trip is needed here.
      summary.passes = await b.eval('__game.profilePasses(' + PASSES + ', ' + one('--copies', 8) + ')', 180000);
    }
    summary.errors = JSON.parse(await b.eval('JSON.stringify(__game.errors)'));
  } finally {
    await b.close();
  }
  console.log(JSON.stringify(summary, null, 1));
  process.exitCode = summary.errors.length ? 1 : 0;
})().catch(e => { console.error('shoot.js: ' + e.message); process.exitCode = 2; });

function clearIntervalInPage(b) { b.eval('clearInterval(__game.__perfTimer); true;').catch(() => {}); }
