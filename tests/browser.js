'use strict';
// B-tests (plan 4/B): the page in headless Edge on the real GPU.
//
//   node orbit/tests/browser.js              TAP on stdout, exit 1 if anything fails
//   require('./browser.js').run(add, opts)   folded into orbit/tests/verify.js
//
//   ORBIT_TEST_SIZE=1920x1200   viewport (default 800x500, kept small on purpose)
//   ORBIT_TEST_KEEP=1           keep the captured frames instead of deleting _test/
const fs = require('fs'), path = require('path');
const { launch, sleep } = require('../tools/cdp.js');
const { decode } = require('../tools/png.js');

const ROOT = path.resolve(__dirname, '..');

// A blank canvas has no spread; a frame that is all black or all white never made it
// through the tonemapper, so both are rejected the same way.
function frameStats(file) {
  const im = decode(file);
  let s = 0, s2 = 0, n = 0, mn = 1, mx = 0;
  for (let y = 0; y < im.h; y++) {
    for (let x = 0; x < im.w; x++) {
      const o = (y * im.w + x) * im.ch;
      const l = (0.2126 * im.data[o] + 0.7152 * im.data[o + 1] + 0.0722 * im.data[o + 2]) / 255;
      s += l; s2 += l * l; n++;
      if (l < mn) mn = l;
      if (l > mx) mx = l;
    }
  }
  const mean = s / n;
  return { w: im.w, h: im.h, mean, sd: Math.sqrt(Math.max(0, s2 / n - mean * mean)), min: mn, max: mx };
}

// B12: the camera may change what is drawn, never where the probe goes.
const CAM_SEP_SCRIPT = `(function () {
  const cams = [[-0.55, 0.55, 26], [-2.10, 1.20, 15], [-2.90, -0.20, 32]];
  const sigs = [], shots = [];
  for (const c of cams) {
    __game.resetCam();
    __game.setCam(c[0], c[1], c[2]);
    __game.retry();
    __game.launch(__SOLVE_VX__, __SOLVE_VY__, __SOLVE_VZ__);
    const out = [];
    for (let i = 0; i < 300; i++) {
      __game.fastForward(1);
      const s = __game.getStats();
      out.push(s.x, s.y, s.z);
    }
    const p = __game.project(out[297], out[298], out[299]);
    sigs.push(out.map(v => v.toFixed(12)).join(','));
    shots.push(p.x.toFixed(3) + ',' + p.y.toFixed(3));
  }
  __game.retry(); __game.resetCam();
  return JSON.stringify({ same: sigs[0] === sigs[1] && sigs[1] === sigs[2],
                          screen: shots, head: sigs[0].slice(0, 46) });
})()`;

async function run(add, opts) {
  opts = opts || {};
  const OUT = opts.out || path.join(ROOT, '_test');
  const FILE = opts.file || path.join(ROOT, 'index.html');
  const [W, H] = (opts.size || process.env.ORBIT_TEST_SIZE || '800x500').split('x').map(n => parseInt(n, 10));
  fs.mkdirSync(OUT, { recursive: true });

  // The scripted launch used by B12 comes from the same solver the physics suite runs,
  // so the probe actually flies instead of falling into the star.
  let solve = { best: { sp: 1.8, az: 1.2, el: 0 } };
  try { solve = require('./physics.js').solveLevel(0); } catch (e) { /* B12 falls back */ }
  const best = solve.best || solve;
  const vx = best.sp * Math.cos(best.el) * Math.sin(best.az);
  const vz = best.sp * Math.cos(best.el) * Math.cos(best.az);
  const vy = best.sp * Math.sin(best.el);

  const b = await launch({ width: W, height: H, dsf: 1, budgetMs: 240000, budgetLabel: 'tests/browser.js' });
  try {
    await b.open(FILE + '?noinfo=1', 700);
    let ready = false, info = null;
    try {
      await b.waitFor('__game && __game.ready', 60000);
      ready = true;
      info = JSON.parse(await b.eval('JSON.stringify({size:__game.info.size, dpr:__game.info.dpr, ' +
        'features:Array.from(__game.info.features), gpu:!!document.querySelector("canvas").getContext("webgpu"), ' +
        'format:__game.info.gpu})'));
    } catch (e) {
      add('B3 __game.ready with a live WebGPU device', false, e.message);
      return;
    }
    add('B3 __game.ready with a live WebGPU device',
        ready && info.gpu === true && info.size[0] === W && info.size[1] === H,
        'canvas ' + info.size.join('x') + ' at dpr ' + info.dpr + ', adapter "' + info.format +
        '", features ' + info.features.join('/') + ' (want ' + W + 'x' + H + ')');

    // B4 the loop is alive, or every later check would be meaningless.
    const f1 = await b.eval('__game.getStats().frame');
    await sleep(1000);
    let f2 = await b.eval('__game.getStats().frame');
    if (f2 < f1 + 12) { await sleep(1000); f2 = await b.eval('__game.getStats().frame'); }
    add('B4 the render loop advances frames', f2 >= f1 + 12,
        'frames ' + f1 + ' -> ' + f2 + ' in ~1 s (' + ((f2 - f1)).toFixed(0) + ' fps headless)');

    // B5 nothing is fetched at runtime.
    const req = JSON.parse(await b.eval('JSON.stringify(performance.getEntriesByType("resource").map(r => r.name))'));
    add('B5 no external requests at runtime', req.length === 0, req.length ? req.join(', ') : '0 resource entries');

    // B6 the six critic frames switch the camera and actually draw something.
    const names = JSON.parse(await b.eval('JSON.stringify(__game.poses)'));
    add('B6 six critic frames are exposed', names.length === 6, names.join(', '));
    for (let i = 0; i < names.length; i++) {
      const got = await b.eval('__game.setFrame(' + i + ')');
      await sleep(450);
      const file = path.join(OUT, 'frame' + i + '-' + names[i] + '.png');
      await b.screenshot(file, 'png');
      const st = frameStats(file);
      const camState = JSON.parse(await b.eval('JSON.stringify(__game.camState())'));
      add('B6 frame ' + i + ' (' + names[i] + ') switches the camera and is not blank',
          got === names[i] && st.sd > 0.05 && st.max - st.min > 0.3 && st.mean > 0.03 && st.mean < 0.97,
          path.basename(file) + ' mean=' + st.mean.toFixed(3) + ' sd=' + st.sd.toFixed(3) +
          ' range=' + st.min.toFixed(2) + '..' + st.max.toFixed(2) + ' cam=' +
          camState.yaw.toFixed(2) + '/' + camState.pitch.toFixed(2) + '/' + camState.dist.toFixed(1));
    }

    // B12 physics must not depend on the camera.
    const sep = JSON.parse(await b.eval(CAM_SEP_SCRIPT.replace('__SOLVE_VX__', vx.toFixed(12))
      .replace('__SOLVE_VY__', vy.toFixed(12)).replace('__SOLVE_VZ__', vz.toFixed(12))));
    const screenDiffers = new Set(sep.screen).size === sep.screen.length;
    add('B12 camera angle does not change the trajectory', sep.same && screenDiffers,
        '300 steps identical for 3 camera angles ' + (screenDiffers ? 'and the projected point does move'
         : 'but the projected point never moved (' + sep.screen.join(' / ') + ')') + '; first steps ' + sep.head + '...');

    // B7 nothing complained.
    add('B7 no console errors or page exceptions', b.errors.length === 0,
        b.errors.length ? b.errors.join(' | ').slice(0, 300) : '0 errors');
    const gpu = JSON.parse(await b.eval('JSON.stringify(__game.errors)'));
    add('B7 no GPU errors reported by the page', gpu.length === 0,
        gpu.length ? gpu.join(' | ').slice(0, 300) : '0 errors');
  } finally {
    await b.close();
    if (process.env.ORBIT_TEST_KEEP !== '1') {
      try { fs.rmSync(OUT, { recursive: true, force: true }); } catch (e) { /* locked by another run */ }
    }
  }
}

if (require.main === module) {
  const tests = [];
  const add = (name, ok, diag) => tests.push({ name, ok: !!ok, diag: diag || '' });
  run(add).then(() => {
    console.log('TAP version 13');
    console.log('1..' + tests.length);
    tests.forEach((t, i) => {
      console.log((t.ok ? 'ok ' : 'not ok ') + (i + 1) + ' - ' + t.name);
      if (t.diag) console.log('  # ' + t.diag);
    });
    const failed = tests.filter(t => !t.ok).length;
    console.log('# ' + (tests.length - failed) + '/' + tests.length + ' browser assertions passed' +
                (failed ? '  (' + failed + ' FAILED)' : ''));
    process.exitCode = failed ? 1 : 0;
  }).catch(e => {
    console.log('TAP version 13');
    console.log('1..1');
    console.log('not ok 1 - browser harness could not run');
    console.log('  # ' + e.message);
    process.exitCode = 1;
  });
}
module.exports = { run, frameStats };
