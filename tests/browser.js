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
  let s = 0, s2 = 0, n = 0, mn = 1, mx = 0, sat = 0;
  for (let y = 0; y < im.h; y++) {
    for (let x = 0; x < im.w; x++) {
      const o = (y * im.w + x) * im.ch;
      const l = (0.2126 * im.data[o] + 0.7152 * im.data[o + 1] + 0.0722 * im.data[o + 2]) / 255;
      s += l; s2 += l * l; n++;
      if (l > 0.98) sat++;
      if (l < mn) mn = l;
      if (l > mx) mx = l;
    }
  }
  const mean = s / n;
  return { w: im.w, h: im.h, mean, sd: Math.sqrt(Math.max(0, s2 / n - mean * mean)), min: mn, max: mx, sat: sat / n };
}

// Same statistics inside a fractional box - used to prove the minimap rectangle has content.
function regionStats(file, f) {
  const im = decode(file);
  const x0 = Math.floor(f[0] * im.w), x1 = Math.ceil(f[2] * im.w);
  const y0 = Math.floor(f[1] * im.h), y1 = Math.ceil(f[3] * im.h);
  let n = 0, s = 0, s2 = 0, e = 0, eN = 0;
  const lum = (o) => (0.2126 * im.data[o] + 0.7152 * im.data[o + 1] + 0.0722 * im.data[o + 2]) / 255;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const o = (y * im.w + x) * im.ch, l = lum(o);
      n++; s += l; s2 += l * l;
      if (x + 1 < x1 && y + 1 < y1) {                  // same neighbour rule as tools/region.js
        e += Math.abs(l - lum((y * im.w + x + 1) * im.ch)) + Math.abs(l - lum(((y + 1) * im.w + x) * im.ch));
        eN++;
      }
    }
  }
  const mean = s / n;
  return { mean, sd: Math.sqrt(Math.max(0, s2 / n - mean * mean)), edge: 2 * e / Math.max(1, eN) };
}

// B12: the camera may change what is drawn, never where the probe goes.
const CAM_SEP_SCRIPT = `(function () {
  const cams = [[-0.55, 0.55, 26], [-2.10, 1.20, 15], [-2.90, -0.20, 32]];
  const sigs = [], shots = [];
  for (const c of cams) {
    __game.setLevel(1);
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
          ' sat=' + (st.sat * 100).toFixed(1) + '% ' +
          camState.yaw.toFixed(2) + '/' + camState.pitch.toFixed(2) + '/' + camState.dist.toFixed(1));
    }

    // B12 physics must not depend on the camera.
    const sep = JSON.parse(await b.eval(CAM_SEP_SCRIPT.replace('__SOLVE_VX__', vx.toFixed(12))
      .replace('__SOLVE_VY__', vy.toFixed(12)).replace('__SOLVE_VZ__', vz.toFixed(12))));
    const screenDiffers = new Set(sep.screen).size === sep.screen.length;
    add('B12 camera angle does not change the trajectory', sep.same && screenDiffers,
        '300 steps identical for 3 camera angles ' + (screenDiffers ? 'and the projected point does move'
         : 'but the projected point never moved (' + sep.screen.join(' / ') + ')') + '; first steps ' + sep.head + '...');

    // B8 rewind: 8 captures inside one rewind window must not flicker, and the
    //    ring buffer has to give the path back exactly.
    await b.eval('__game.setLevel(1); __game.resetCam(); __game.retry(); __game.launch(' + vx.toFixed(6) + ', 0, ' + vz.toFixed(6) + '); __game.fastForward(300);');
    const audit = await b.eval('__game.auditRewind(300)');
    await b.eval('__game.retry(); __game.launch(' + vx.toFixed(6) + ', 0, ' + vz.toFixed(6) + '); __game.fastForward(300); __game.setSpace(true);');
    const means = [];
    for (let i = 0; i < 8; i++) {
      const file = path.join(OUT, 'rewind' + i + '.png');
      await b.screenshot(file, 'png');
      means.push(frameStats(file).mean);
      await sleep(110);
    }
    let jump = 0;
    for (let i = 1; i < means.length; i++) jump = Math.max(jump, Math.abs(means[i] - means[i - 1]));
    const rewState = JSON.parse(await b.eval('(__game.setSpace(false), JSON.stringify([__game.state, __game.getStats().ring]))'));
    add('B8 rewinding does not flicker and restores the path exactly',
        jump <= 0.05 && means.every(m => m > 0.03 && m < 0.97) && audit <= 1e-9,
        'worst adjacent frame-mean difference ' + jump.toFixed(4) + ' over 8 captures (means ' +
        means.map(m => m.toFixed(3)).join(' ') + '), auditRewind(300) = ' + Number(audit).toExponential(2));

    // B9 a crash is not the end: holding SPACE flies the probe back out of the star.
    await b.eval('__game.setLevel(1); __game.retry(); __game.launch(1.5, 0, 0); __game.fastForward(1200);');
    const snap = 'JSON.stringify([__game.state, __game.getStats().fuel, __game.getStats().ring, __game.getStats().simTime])';
    const crashed = await b.eval('__game.state');
    const before = JSON.parse(await b.eval(snap));
    await b.eval('__game.setSpace(true)');
    await sleep(700);
    const during = JSON.parse(await b.eval(snap));
    const fuelAtCrash = before[1];
    await b.eval('__game.setSpace(false)');
    await sleep(120);                                     // let one frame release the rewind
    const after = JSON.parse(await b.eval(snap));
    add('B9 a crash is redeemed by reversing time',
        crashed === 'CRASHED' && during[0] === 'REWIND' && after[0] !== 'CRASHED' &&
        during[3] < before[3] && during[2] < before[2] && during[1] > before[1],
        'state ' + crashed + ' -> ' + during[0] + ' -> ' + after[0] +
        '; simTime ' + before[3].toFixed(3) + ' -> ' + during[3].toFixed(3) +
        '; history slots ' + before[2] + ' -> ' + during[2] +
        '; energy ' + fuelAtCrash.toFixed(3) + ' -> ' + during[1].toFixed(3) + ' -> ' + after[1].toFixed(3));

    // B10 docking: the launch the Node solver found really clears sector 1 in the browser.
    await b.eval('__game.setLevel(1); __game.retry(); __game.launch(' + vx.toFixed(6) + ', ' + vy.toFixed(6) + ', ' + vz.toFixed(6) + '); __game.fastForward(2000);');
    const won = JSON.parse(await b.eval('JSON.stringify([__game.state, document.getElementById("result").style.display, ' +
      'Array.from(document.getElementById("rStars").textContent).filter(c => c.charCodeAt(0) === 0x2605).length, ' +
      'document.getElementById("rTime").textContent, document.getElementById("rEnergy").textContent, ' +
      'document.getElementById("rPar").textContent, document.getElementById("rShots").textContent])'));
    add('B10 docking opens the result panel with a full score sheet',
        won[0] === 'WON' && won[1] === 'block' && won[2] === 3 && /s$/.test(won[3]) && /s$/.test(won[5]) && won[6] === '1',
        'state ' + won[0] + ', panel ' + (won[1] || 'hidden') + ', ' + won[2] + '/3 stars for a first-try solver ' +
        'flight, flight ' + won[3] + ' vs par ' + won[5] + ', launches ' + won[6] + ', energy ' + won[4]);

    // B11 the three sectors contain what the plan promises.
    const lvl = JSON.parse(await b.eval('JSON.stringify([1,2,3].map(i => __game.levelInfo(i)))'));
    add('B11 sector content: 1 star / binary + wormhole / moving black hole + repulsors',
        lvl[0].stars === 1 && lvl[0].portalPairs === 0 &&
        lvl[1].stars === 2 && lvl[1].portalPairs === 1 &&
        lvl[2].moving === true && lvl[2].repellers >= 1,
        lvl.map(l => 'L' + l.level + ' ' + l.stars + ' star(s), ' + l.portalPairs + ' wormhole pair(s), ' +
          l.repellers + ' repulsor(s)' + (l.moving ? ', moving source' : '')).join(' | '));

    // B13 every HUD panel is absolutely positioned, so a long status string or a narrow
    //     window can quietly stack two of them; the state right now still shows the long
    //     "docked" message, which is exactly the case that used to break.
    const boxes = JSON.parse(await b.eval(`(function () {
      const ids = ['lvl', 'perf', 'tele', 'bar', 'msg', 'btns'], out = {};
      for (const id of ids) {
        const r = document.getElementById(id).getBoundingClientRect();
        out[id] = [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)];
      }
      return JSON.stringify(out);
    })()`));
    const ids = Object.keys(boxes), clash = [];
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
      const p = boxes[ids[i]], q = boxes[ids[j]];
      if (p[0] < q[2] && q[0] < p[2] && p[1] < q[3] && q[1] < p[3]) clash.push(ids[i] + '/' + ids[j]);
    }
    add('B13 HUD panels never overlap', clash.length === 0,
        clash.length ? clash.join(', ') + ' at ' + W + 'x' + H + ' ' + JSON.stringify(boxes)
                     : '6 panels disjoint at ' + W + 'x' + H);

    // B14 balance: with the time-energy budget each sector ships, the route the Node
    // solver finds has to clear it in the browser too - first try, no rewinding.
    const clear = [];
    for (let i = 0; i < 3; i++) {
      const s = require('./physics.js').solveLevel(i).best;
      const v = [s.sp * Math.cos(s.el) * Math.sin(s.az), s.sp * Math.sin(s.el), s.sp * Math.cos(s.el) * Math.cos(s.az)];
      const r = JSON.parse(await b.eval('__game.setLevel(' + (i + 1) + '); __game.retry();' +
        '__game.launch(' + v.map(n => n.toFixed(9)).join(',') + '); __game.fastForward(20000);' +
        'JSON.stringify([__game.state, __game.getStats().flight, __game.getStats().fuel])'));
      clear.push(r);
      add('B14 sector ' + (i + 1) + ' is clearable inside its own time-energy budget',
          r[0] === 'WON' && r[1] > 0 && r[2] > 0,
          r[0] + ' after ' + r[1].toFixed(2) + ' s with ' + r[2].toFixed(1) + ' energy left of 100');
    }

    // B15 the radar: the same frame with the minimap on and off has to differ inside
    // its own rectangle (a pass that silently stopped drawing used to look fine here).
    const rect = JSON.parse(await b.eval('JSON.stringify(__game.miniRect())'));
    const box = [rect[0] / W, rect[1] / H, (rect[0] + rect[2]) / W, (rect[1] + rect[3]) / H];
    await b.eval('__game.setFrame(1); __game.layers.mini = true;');
    await sleep(400);
    await b.screenshot(path.join(OUT, 'mini-on.png'), 'png');
    await b.eval('__game.layers.mini = false;');
    await sleep(400);
    await b.screenshot(path.join(OUT, 'mini-off.png'), 'png');
    const on = regionStats(path.join(OUT, 'mini-on.png'), box);
    const off = regionStats(path.join(OUT, 'mini-off.png'), box);
    await b.eval('__game.layers.mini = true;');
    add('B15 the minimap draws a structured radar in its own rectangle',
        on.sd > 0.04 && on.edge > off.edge * 2 && rect[0] > W * 0.5 && rect[1] > H * 0.5,
        'radar box ' + rect.join(',') + ' at ' + W + 'x' + H + ' (bottom-right); with map sd=' +
        on.sd.toFixed(3) + ' edge=' + on.edge.toFixed(3) + ', without sd=' + off.sd.toFixed(3) +
        ' edge=' + off.edge.toFixed(3));

    // B16 the pointer path itself: everything above launches through __game, so without
    //     this the drag-to-aim wiring (and its camera-plane projection) is untested.
    const dragScript = (dx, dy) => `(function () {
      __game.setLevel(1); __game.retry(); __game.resetCam(); __game.hideOverlay();
      const c = document.querySelector('canvas'), r = c.getBoundingClientRect();
      const cx = r.width * 0.5, cy = r.height * 0.5;
      const at = (x, y) => ({ bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse',
        button: 0, buttons: 1, clientX: r.left + x, clientY: r.top + y });
      c.dispatchEvent(new PointerEvent('pointerdown', at(cx, cy)));
      c.dispatchEvent(new PointerEvent('pointermove', at(cx + ${dx}, cy + ${dy})));
      c.dispatchEvent(new PointerEvent('pointerup', at(cx + ${dx}, cy + ${dy})));
      const s = __game.getStats();
      return JSON.stringify([s.state, s.vx, s.vy, s.vz, s.speed]);
    })()`;
    const d1 = JSON.parse(await b.eval(dragScript(-150, -60)));
    const d2 = JSON.parse(await b.eval(dragScript(150, 60)));
    const d3 = JSON.parse(await b.eval(dragScript(-60, -24)));
    const dot = (a, c) => (a[1] * c[1] + a[2] * c[2] + a[3] * c[3]) / Math.max(1e-9, a[4] * c[4]);
    add('B16 dragging the mouse aims and launches (direction follows the drag)',
        d1[0] === 'FLYING' && d1[4] > 0.2 && d2[0] === 'FLYING' && dot(d1, d2) < -0.9 &&
        d3[0] === 'FLYING' && d3[4] > 0.2 && d3[4] < 0.6 * d1[4],
        '|v| = ' + d1[4].toFixed(3) + ' for a 161 px drag vs ' + d3[4].toFixed(3) +
        ' at 65 px (ratio ' + (d3[4] / d1[4]).toFixed(2) + ', drag ratio 0.40) and the reversed ' +
        'drag gives cos = ' + dot(d1, d2).toFixed(3) + '; v1 = (' + d1[1].toFixed(2) + ', ' +
        d1[2].toFixed(2) + ', ' + d1[3].toFixed(2) + ')');

    // B17 a real Space keydown/keyup pair (not __game.setSpace) starts and releases the rewind.
    await b.eval('__game.setLevel(1); __game.retry(); __game.launch(' + vx.toFixed(6) + ', 0, ' + vz.toFixed(6) + '); __game.fastForward(400);');
    await b.eval('__game.press(" ")');
    await sleep(260);
    const kDown = JSON.parse(await b.eval('JSON.stringify([__game.state, __game.getStats().rewound])'));
    await b.eval('(window.dispatchEvent(new KeyboardEvent("keyup", { key: " " })), true)');
    await sleep(160);
    const kUp = await b.eval('__game.state');
    add('B17 the Space key itself starts and releases the rewind',
        kDown[0] === 'REWIND' && kDown[1] > 0 && kUp !== 'REWIND',
        'keydown -> ' + kDown[0] + ' (' + kDown[1].toFixed(2) + ' s reversed), keyup -> ' + kUp);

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
