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

// Where two frames of the same scene differ, that difference is exactly what the feature
// added. Comparing the absolute statistics of a region instead also passes on any bright
// scene content that happens to sit inside the box (it did, for the minimap).
function regionDiff(fileA, fileB, f) {
  const a = decode(fileA), b = decode(fileB);
  const x0 = Math.floor(f[0] * a.w), x1 = Math.ceil(f[2] * a.w);
  const y0 = Math.floor(f[1] * a.h), y1 = Math.ceil(f[3] * a.h);
  const lum = (im, o) => (0.2126 * im.data[o] + 0.7152 * im.data[o + 1] + 0.0722 * im.data[o + 2]) / 255;
  let n = 0, s = 0, s2 = 0, e = 0, eN = 0, changed = 0, peak = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const d = Math.abs(lum(a, (y * a.w + x) * a.ch) - lum(b, (y * b.w + x) * b.ch));
      n++; s += d; s2 += d * d;
      if (d > 0.05) changed++;
      if (d > peak) peak = d;
      if (x + 1 < x1 && y + 1 < y1) {
        const dR = Math.abs(lum(a, (y * a.w + x + 1) * a.ch) - lum(b, (y * b.w + x + 1) * b.ch));
        const dD = Math.abs(lum(a, ((y + 1) * a.w + x) * a.ch) - lum(b, ((y + 1) * b.w + x) * b.ch));
        e += Math.abs(d - dR) + Math.abs(d - dD);
        eN++;
      }
    }
  }
  const mean = s / n;
  return { mean, sd: Math.sqrt(Math.max(0, s2 / n - mean * mean)), edge: 2 * e / Math.max(1, eN), pct: changed / n, peak };
}

// Brightest-pixel centroid inside a box: turns a world position into "where the GPU
// actually put it", which is the only way to catch a screen-space convention mistake.
function brightCentroid(file, f, thresh) {
  const im = decode(file);
  const x0 = Math.floor(f[0] * im.w), x1 = Math.ceil(f[2] * im.w);
  const y0 = Math.floor(f[1] * im.h), y1 = Math.ceil(f[3] * im.h);
  const lum = (o) => (0.2126 * im.data[o] + 0.7152 * im.data[o + 1] + 0.0722 * im.data[o + 2]) / 255;
  let sx = 0, sy = 0, w = 0, peak = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const l = lum((y * im.w + x) * im.ch);
      if (l >= thresh) { sx += x * l; sy += y * l; w += l; }
      if (l > peak) peak = l;
    }
  }
  return w ? { x: sx / w, y: sy / w, px: w, peak } : { x: -1, y: -1, px: 0, peak };
}

// Band statistics for a horizontal strip (fractions of the height). `stars` counts
// pixels bright enough to be a resolved point source rather than nebulosity, `blobs`
// counts the points themselves (local maxima with a tiny deterministic tie-break, so a
// 3-pixel star is counted once instead of three times).
function bandStats(file, y0f, y1f, starLuma, x0f, x1f) {
  const im = decode(file);
  const y0 = Math.floor(y0f * im.h), y1 = Math.ceil(y1f * im.h);
  const xa = Math.floor((x0f === undefined ? 0 : x0f) * im.w);
  const xb = Math.ceil((x1f === undefined ? 1 : x1f) * im.w);
  const thr = starLuma === undefined ? 0.45 : starLuma;
  const lum = (o) => (0.2126 * im.data[o] + 0.7152 * im.data[o + 1] + 0.0722 * im.data[o + 2]) / 255;
  let n = 0, s = 0, s2 = 0, stars = 0, blobs = 0;
  for (let y = y0; y < y1; y++) for (let x = xa; x < xb; x++) {
    const o = (y * im.w + x) * im.ch;
    const l = lum(o);
    n++; s += l; s2 += l * l;
    if (l > thr) {
      stars++;
      const score = (ox, oy) => lum((oy * im.w + ox) * im.ch) + 1e-7 * (((ox * 7 + oy * 13) % 5));
      const c = score(x, y);
      let peak = true;
      for (let dy = -1; dy <= 1 && peak; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dy) continue;
        const px = x + dx, py = y + dy;
        if (px < 0 || px >= im.w || py < 0 || py >= im.h) continue;
        if (score(px, py) > c) { peak = false; break; }
      }
      if (peak) blobs++;
    }
  }
  const mean = s / n;
  return { mean, sd: Math.sqrt(Math.max(0, s2 / n - mean * mean)), stars, blobs, n };
}

// The sky is drawn for the eye, not for the framebuffer, so it must not care how many
// pixels the window happens to have: a dot keeps its share of the field of view, the number
// of dots covers a solid angle, and the light they carry per pixel is the sky's brightness.
// Counting raw pixels above a luma instead is what let a fullscreen sky go ~2.5x emptier
// than a 800x500 one (review round 4).
//
// mean/p45/p60 are absolute (per Mpx) rather than ratios: round 5 found the opposite failure,
// a sky that was the same at every size but far too busy to look like a starfield.
function skyStats(file) {
  const im = decode(file);
  const L = new Float32Array(im.w * im.h);
  const hist = new Uint32Array(256);
  let sum = 0, p45 = 0, p60 = 0;
  for (let i = 0, o = 0; i < L.length; i++, o += im.ch) {
    const l = (0.2126 * im.data[o] + 0.7152 * im.data[o + 1] + 0.0722 * im.data[o + 2]) / 255;
    L[i] = l;
    sum += l;
    if (l > 0.45) p45++;
    if (l > 0.60) p60++;
    hist[Math.min(255, (l * 255) | 0)]++;
  }
  let acc = 0, floor = 0;
  for (let i = 0; i < 256; i++) { acc += hist[i]; if (acc >= L.length / 2) { floor = i / 255; break; } }
  let excess = 0;
  for (let i = 0; i < L.length; i++) excess += Math.max(0, L[i] - floor);
  // Dots are counted with a neighbourhood that scales with the frame height, so one
  // detection always covers the same angle however many pixels it lands on.
  const rad = Math.max(2, Math.round(im.h / 170));
  const score = (x, y) => L[y * im.w + x] + 1e-7 * (((x * 7 + y * 13) % 5));
  let dots = 0;
  for (let y = rad; y < im.h - rad; y++) for (let x = rad; x < im.w - rad; x++) {
    if (L[y * im.w + x] < 0.30) continue;
    const v = score(x, y);
    let peak = true;
    for (let j = -rad; j <= rad && peak; j++) for (let i = -rad; i <= rad; i++) {
      if (!i && !j) continue;
      if (score(x + i, y + j) > v) { peak = false; break; }
    }
    if (peak) dots++;
  }
  return {
    w: im.w, h: im.h, floor, perMpx: excess / (L.length / 1e6), dots,
    mean: sum / L.length, p45: p45 / (L.length / 1e6), p60: p60 / (L.length / 1e6)
  };
}

// The gravity sheet is added on top of everything (additive blend, no depth write), so it
// can only ever make a pixel brighter. Any pixel it darkened was culled by a depth test -
// which is exactly how a body straddling the plane lost its lower half.
function sheetCut(fileOn, fileOff) {
  const a = decode(fileOn), b = decode(fileOff);
  const lum = (im, i) => (0.2126 * im.data[i] + 0.7152 * im.data[i + 1] + 0.0722 * im.data[i + 2]) / 255;
  let totOn = 0, totOff = 0, glow = 0, killed = 0, bottomOn = -1, bottomOff = -1;
  for (let y = 0; y < a.h; y++) for (let x = 0; x < a.w; x++) {
    const i = (y * a.w + x) * a.ch;
    const la = lum(a, i), lb = lum(b, i);
    totOn += la; totOff += lb;
    if (lb > 0.30) { glow++; if (la < 0.5 * lb) killed++; }
    if (la > 0.55) bottomOn = y;
    if (lb > 0.55) bottomOff = y;
  }
  return { totOn, totOff, ratio: totOn / Math.max(1e-6, totOff), glow, killed,
           killedPct: 100 * killed / Math.max(1, glow), bottomOn, bottomOff };
}

// Best horizontal shift (px) that lines two frames up, by sum of absolute differences over
// a box. Used to check that the sky rotates at the rate the projection says it should.
// starThresh (optional) binarises both crops to point sources first. The nebula under the
// stars is a smooth wash whose own correlation (~0.03 SAD anywhere inside +-30 px) is the same
// order as the star signal, and with raw luma it produced a shallow false minimum at 3 px while
// the true 21 px shift stayed only 3 % lower. Thresholded to the dots, the minimum is decisive.
function bestShift(fileA, fileB, box, maxShift, starThresh) {
  const a = decode(fileA), b = decode(fileB);
  const x0 = Math.floor(box[0] * a.w), x1 = Math.ceil(box[2] * a.w);
  const y0 = Math.floor(box[1] * a.h), y1 = Math.ceil(box[3] * a.h);
  const lum = (im, o) => (0.2126 * im.data[o] + 0.7152 * im.data[o + 1] + 0.0722 * im.data[o + 2]) / 255;
  const f = starThresh === undefined ? (v) => v : (v) => (v >= starThresh ? 1 : 0);
  let best = null;
  for (let s = -maxShift; s <= maxShift; s++) {
    let acc = 0, n = 0;
    for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) {
      const oA = (y * a.w + x) * a.ch;
      const xB = x + s;
      if (xB < 0 || xB >= a.w) { acc += 2; n++; continue; }
      acc += Math.abs(f(lum(a, oA)) - f(lum(b, (y * b.w + xB) * b.ch)));
      n++;
    }
    const sad = acc / Math.max(1, n);
    if (best === null || sad < best.sad) best = { shift: s, sad };
  }
  return best;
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

// The same gesture in any window: the drag is expressed as a fraction of the view height.
const dragFracScript = (fx, fy) => `(function () {
  __game.setLevel(1); __game.retry(); __game.resetCam(); __game.hideOverlay();
  const c = document.querySelector('canvas'), r = c.getBoundingClientRect();
  const cx = r.width * 0.5, cy = r.height * 0.5;
  const at = (x, y) => ({ bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse',
    button: 0, buttons: 1, clientX: r.left + x, clientY: r.top + y });
  c.dispatchEvent(new PointerEvent('pointerdown', at(cx, cy)));
  c.dispatchEvent(new PointerEvent('pointermove', at(cx + ${fx} * r.height, cy + ${fy} * r.height)));
  c.dispatchEvent(new PointerEvent('pointerup', at(cx + ${fx} * r.height, cy + ${fy} * r.height)));
  const s = __game.getStats();
  return JSON.stringify([s.state, s.speed, s.vx, s.vy, s.vz, r.width, r.height]);
})()`;

async function run(add, opts) {
  opts = opts || {};
  // The environment runs `npm test` after every edit while a manual run may still be up,
  // and both capture into the same folder - one process deleting the other's PNGs showed up
  // as a flaky B18. Give every process its own directory.
  const OUT = opts.out || path.join(ROOT, '_test-' + process.pid);
  const FILE = opts.file || process.env.ORBIT_TEST_FILE || path.join(ROOT, 'index.html');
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
  let smallDrag = null;                       // read again after this page is closed (B20)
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
    const diff = regionDiff(path.join(OUT, 'mini-on.png'), path.join(OUT, 'mini-off.png'), box);
    const off = regionStats(path.join(OUT, 'mini-off.png'), box);
    await b.eval('__game.layers.mini = true;');
    add('B15 the minimap draws a structured radar in its own rectangle',
        diff.pct > 0.15 && diff.edge > 0.02 && diff.peak > 0.15 &&
        rect[0] > W * 0.5 && rect[1] > H * 0.5,
        'radar box ' + rect.join(',') + ' at ' + W + 'x' + H + ' (bottom-right): on/off diff covers ' +
        (100 * diff.pct).toFixed(1) + '% of the box, sd=' + diff.sd.toFixed(3) + ' edge=' +
        diff.edge.toFixed(3) + ' peak=' + diff.peak.toFixed(3) + ' (scene without it: sd=' +
        off.sd.toFixed(3) + ')');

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
      // Where the launch actually points on screen: the aim must read as a slingshot on
      // both axes, so the projected velocity has to run against the drag vector.
      const p0 = __game.project(s.x, s.y, s.z);
      const p1 = __game.project(s.x + s.vx, s.y + s.vy, s.z + s.vz);
      return JSON.stringify([s.state, s.vx, s.vy, s.vz, s.speed,
                             p1.x - p0.x, p1.y - p0.y]);
    })()`;
    const d1 = JSON.parse(await b.eval(dragScript(-150, -60)));
    const d2 = JSON.parse(await b.eval(dragScript(150, 60)));
    const d3 = JSON.parse(await b.eval(dragScript(-60, -24)));
    const dot = (a, c) => (a[1] * c[1] + a[2] * c[2] + a[3] * c[3]) / Math.max(1e-9, a[4] * c[4]);
    // cosine between the drag on screen and the launch direction on screen (a bow is negative)
    const onScreen = (d, dx, dy) => {
      const l = Math.hypot(d[5], d[6]) * Math.hypot(dx, dy);
      return l > 1e-9 ? (d[5] * dx + d[6] * dy) / l : 1;
    };
    const sc1 = onScreen(d1, -150, -60), sc2 = onScreen(d2, 150, 60);
    add('B16 dragging the mouse launches slingshot-style: opposite the drag on screen',
        d1[0] === 'FLYING' && d1[4] > 0.2 && d2[0] === 'FLYING' && dot(d1, d2) < -0.9 &&
        d3[0] === 'FLYING' && d3[4] > 0.2 && d3[4] < 0.6 * d1[4] && sc1 < -0.5 && sc2 < -0.5,
        'on screen the launch runs against the drag at cos = ' + sc1.toFixed(2) + ' / ' + sc2.toFixed(2) +
        '; |v| = ' + d1[4].toFixed(3) + ' for a 161 px drag vs ' + d3[4].toFixed(3) +
        ' at 65 px (ratio ' + (d3[4] / d1[4]).toFixed(2) + ', drag ratio 0.40); the reversed drag ' +
        'gives cos = ' + dot(d1, d2).toFixed(3) + '; v1 = (' + d1[1].toFixed(2) + ', ' +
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

    // B18 does the GPU put the probe where the maths says? Compares project() with the
    //     brightest blob in the frame. This is the only check that pins the screen-space
    //     conventions (WebGPU is y-down) - a pass that mirrors the image is otherwise
    //     invisible to every other assertion here, and it mirrors aim input too.
    await b.eval('__game.hud(false); __game.layers.forecast = false; __game.layers.bg = false;' +
                 ' __game.layers.grid = false; __game.setLevel(1); __game.retry(); __game.resetCam(); __game.hideOverlay();');
    // resetCam leaves the follow camera easing; freeze it before comparing project() with a
    // capture, otherwise the two samples are taken from two different cameras and the miss
    // grows with frame time (it reached 7.4 px while another browser run shared the GPU).
    await sleep(900);
    await b.eval('(function () { const c = __game.camState(); __game.setCam(c.yaw, c.pitch, c.dist); })()');
    await sleep(200);
    const mark = JSON.parse(await b.eval(`(function () {
      const s = __game.getStats(), p = __game.project(s.x, s.y, s.z);
      const r = __game.miniRect();
      return JSON.stringify({ px: p.x, py: p.y, w: __game.info.size[0], h: __game.info.size[1],
                              mini: [r[0], r[1], r[2], r[3]] });
    })()`));
    await b.screenshot(path.join(OUT, 'marker.png'), 'png');
    const half = 28, Wm = mark.w, Hm = mark.h;
    const near = [(mark.px - half) / Wm, (mark.py - half) / Hm, (mark.px + half) / Wm, (mark.py + half) / Hm];
    const mirr = [(mark.px - half) / Wm, (Hm - mark.py - half) / Hm, (mark.px + half) / Wm, (Hm - mark.py + half) / Hm];
    const cNear = brightCentroid(path.join(OUT, 'marker.png'), near, 0.75);
    const cMirr = brightCentroid(path.join(OUT, 'marker.png'), mirr, 0.75);
    const miss = Math.hypot(cNear.x - mark.px, cNear.y - mark.py);
    add('B18 sprites are drawn where project() says (screen space is not mirrored)',
        mark.px > 0.08 * Wm && mark.px < 0.92 * Wm && mark.py > 0.08 * Hm && mark.py < 0.92 * Hm &&
        cNear.px > 0 && miss <= 8 && cNear.px > 3 * cMirr.px,
        'projected probe (' + mark.px.toFixed(1) + ',' + mark.py.toFixed(1) + ') vs the lit centroid (' +
        cNear.x.toFixed(1) + ',' + cNear.y.toFixed(1) + '), off by ' + miss.toFixed(1) +
        ' px; lit mass ' + cNear.px.toFixed(0) + ' there vs ' + cMirr.px.toFixed(0) +
        ' in the y-mirrored box (peaks ' + cNear.peak.toFixed(3) + '/' + cMirr.peak.toFixed(3) +
        '; a flip would put the marker at y=' + (Hm - mark.py).toFixed(1) + ')');
    await b.eval('(__game.layers.bg = true, __game.layers.grid = true, __game.layers.forecast = true, true)');

    // B19 the fixed step must not retime the game: 1.2 s of wall clock is 1.2 s of sim.
    const clock = JSON.parse(await b.eval(`(function () {
      __game.setLevel(1); __game.retry();
      __game.launch(${vx.toFixed(6)}, 0, ${vz.toFixed(6)});
      const t0 = performance.now(), f0 = __game.getStats().frame, s0 = __game.getStats().simTime;
      return new Promise(res => setTimeout(() => {
        const st = __game.getStats();
        res(JSON.stringify({ wall: (performance.now() - t0) / 1000, sim: st.simTime - s0,
                             frames: st.frame - f0, state: st.state }));
      }, 1200));
    })()`));
    const ratio = clock.sim / clock.wall;
    add('B19 simulation time tracks wall clock at any refresh rate',
        clock.state === 'FLYING' && clock.frames >= 20 && ratio > 0.95 && ratio < 1.05,
        clock.frames.toFixed(0) + ' frames in ' + clock.wall.toFixed(3) + ' s (' +
        (clock.frames / clock.wall).toFixed(1) + ' fps) advanced simTime by ' + clock.sim.toFixed(3) +
        ' s = ' + ratio.toFixed(3) + 'x realtime');
    await b.eval('__game.hud(true); __game.layers.forecast = true;');

    // B21 the sky has to be an actual starfield. The layer was statistically empty for
    //     most of the project (dots sized in cell units vanish at 160 px/cell) and every
    //     whole-frame statistic still looked fine, because the grid and the glows carry
    //     the mean. So the background is measured alone, in the strip above the horizon.
    await b.eval('(__game.hud(false), __game.layers.grid = false, __game.layers.glow = false,' +
                 ' __game.layers.bloom = false, __game.layers.mini = false,' +
                 ' __game.layers.trail = false, __game.layers.forecast = false, true)');
    await b.eval('__game.setFrame(0)');                    // a fixed camera, so the numbers repeat
    await sleep(320);
    await b.screenshot(path.join(OUT, 'sky.png'), 'png');
    const sky = bandStats(path.join(OUT, 'sky.png'), 0, 0.42);
    //
    // What is gated, and why not sd: the invisible-sky bug and a correct sky can share an
    // sd (both landed near 0.07) because a starfield is a handful of bright pixels in a dark
    // strip - sd measures the ratio, not the number of stars. So the load-bearing gates are
    // the point-source counts: blobs (distinct maxima) and stars (pixels per point).
    // The bug had "a couple of dots"; anything drawn on the current curve gives hundreds.
    // sd >= 0.05 and mean > 0.02 still catch a flat wash or a black layer.
    add('B21 the background layer draws a real starfield, not an empty wash',
        sky.blobs >= 100 && sky.stars >= 600 && sky.sd >= 0.05 && sky.mean > 0.02 && sky.mean < 0.4,
        'sky strip (top 42%, bg layer only) mean=' + sky.mean.toFixed(4) + ' sd=' + sky.sd.toFixed(3) +
        ', ' + sky.blobs + ' distinct points spanning ' + sky.stars + ' pixels above l=0.45 of ' + sky.n);

    // B22 the sky has to run on the same camera as the world. Rotating the eye by dYaw moves
    //     the horizon by W / (2·aspect·tan(fov/2)) px; the sky shader once forgot tan(fov/2)
    //     and slid at less than half that rate, so the stars lagged the grid behind them.
    const cam0 = JSON.parse(await b.eval('JSON.stringify(__game.camState())'));
    const fovRad = await b.eval('__game.CFG.fov');       // CFG.fov is already radians
    await b.eval('__game.setCam(' + (cam0.yaw + 0.05).toFixed(6) + ', ' + cam0.pitch + ', ' + cam0.dist + ')');
    await sleep(320);
    await b.screenshot(path.join(OUT, 'sky-yaw.png'), 'png');
    const shift = bestShift(path.join(OUT, 'sky.png'), path.join(OUT, 'sky-yaw.png'),
                            [0.25, 0.42, 0.75, 0.58], 70, 0.4);   // match the dots, not the fog
    // A yaw orbit rotates the sky about the world vertical: at the image centre the motion is
    // pxPerRad·dYaw·cos(pitch), because only the component of that axis perpendicular to the
    // view direction displaces the centre.
    const wantShift = info.size[0] / (2 * (info.size[0] / info.size[1]) * Math.tan(fovRad / 2))
                    * 0.05 * Math.cos(cam0.pitch);
    add('B22 the sky turns at the rate the projection says (one shared camera)',
        Math.abs(shift.shift) >= 0.8 * wantShift && Math.abs(shift.shift) <= 1.25 * wantShift,
        'yaw +0.05 rad moved the starfield ' + shift.shift + ' px, the projection wants ' +
        wantShift.toFixed(1) + ' px (SAD ' + shift.sad.toFixed(4) + ')');

    // B23 ...and it must not pile up at the poles. At the steepest look-down the nadir sits
    //     in the lower third; equirectangular stars squeeze into a ring there (a visible
    //     starburst), a direction-mapped field does not.
    await b.eval('__game.setCam(' + cam0.yaw.toFixed(6) + ', 1.45, ' + cam0.dist + ')');
    await sleep(320);
    await b.screenshot(path.join(OUT, 'sky-down.png'), 'png');
    const low = bandStats(path.join(OUT, 'sky-down.png'), 0.66, 1.0);
    const high = bandStats(path.join(OUT, 'sky-down.png'), 0.0, 0.34);
    add('B23 no polar pile-up: star density is even at the steepest look-down',
        low.mean > 0.005 && low.stars <= 2.2 * Math.max(60, high.stars),
        'steep look-down, stars/px below=' + (low.stars / low.n).toFixed(4) +
        ' above=' + (high.stars / high.n).toFixed(4) + ' (nadir is inside the lower band)');
    // B24 the density must not depend on WHERE you look. The old fwidth(p.x) footprint
    //     collapses wherever the view direction is close to a lattice axis: staring down +X/-X
    //     the direction's x-component barely changes per pixel, fw -> 0 and the sky empties
    //     (measured 87/122 bright px per Mpx centre against 5816/5920 down +/-Z). B21/B22/B23
    //     all sit at yaw -0.55, a diagonal that hides exactly this, so sweep the four axes.
    const dens = [];
    for (const yaw of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
      await b.eval('__game.setCam(' + yaw.toFixed(6) + ', 0.05, 20)');
      await sleep(260);
      await b.screenshot(path.join(OUT, 'dir' + Math.round(yaw * 57.3) + '.png'), 'png');
      const c = bandStats(path.join(OUT, 'dir' + Math.round(yaw * 57.3) + '.png'),
                          0.4, 0.6, 0.45, 0.4, 0.6);          // central 20% x 20%
      const e = bandStats(path.join(OUT, 'dir' + Math.round(yaw * 57.3) + '.png'),
                          0.4, 0.6, 0.45, 0.0, 0.12);          // left edge strip
      dens.push({ yaw, c: c.stars / (c.n / 1e6), e: e.stars / (e.n / 1e6) });
    }
    const cs = dens.map(d => d.c), cMin = Math.min(...cs), cMax = Math.max(...cs);
    add('B24 star density is view-independent (no lattice-axis collapse)',
        cMin >= 300 && cMax <= 2.2 * cMin,
        'bright px per Mpx at the centre for yaw 0/90/180/-90: ' +
        cs.map(v => v.toFixed(0)).join(' / ') + ' (max/min ' + (cMax / cMin).toFixed(2) +
        '); left-edge ' + dens.map(d => d.e.toFixed(0)).join(' / ') + ' - the bug was 87 vs 5816');
    await b.eval('(__game.layers.grid = true, __game.layers.glow = true, __game.layers.bloom = true,' +
                 ' __game.layers.mini = true, __game.layers.trail = true, true)');

    smallDrag = JSON.parse(await b.eval(dragFracScript(-0.19, -0.07)));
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

  // B20 the same gesture must deliver the same launch speed in any window. This needs a
  //     second page at a different size; the pixel drag lengths differ by 1.8x on purpose.
  const b2 = await launch({ width: 1440, height: 900, dsf: 1, budgetMs: 90000, budgetLabel: 'tests/browser.js#2' });
  try {
    await b2.open(FILE + '?noinfo=1', 700);
    await b2.waitFor('__game && __game.ready', 60000);
    const bigDrag = JSON.parse(await b2.eval(dragFracScript(-0.19, -0.07)));
    const cos = (smallDrag[2] * bigDrag[2] + smallDrag[3] * bigDrag[3] + smallDrag[4] * bigDrag[4]) /
                Math.max(1e-9, smallDrag[1] * bigDrag[1]);
    add('B20 the same drag delivers the same launch speed in any window size',
        smallDrag[0] === 'FLYING' && bigDrag[0] === 'FLYING' &&
        Math.abs(smallDrag[1] - bigDrag[1]) < 1e-3 && cos > 0.9999,
        '|v| = ' + smallDrag[1].toFixed(4) + ' in a ' + smallDrag[5] + 'x' + smallDrag[6] +
        ' window (drag ' + (0.19 * smallDrag[6]).toFixed(0) + 'x' + (0.07 * smallDrag[6]).toFixed(0) +
        ' px) vs ' + bigDrag[1].toFixed(4) + ' in a ' + bigDrag[5] + 'x' + bigDrag[6] + ' window (drag ' +
        (0.19 * bigDrag[6]).toFixed(0) + 'x' + (0.07 * bigDrag[6]).toFixed(0) + ' px), cos = ' + cos.toFixed(5));
  } finally {
    await b2.close();
  }

  // B25 needs the same frame twice (sheet on / sheet off), B26 the same sky at two window
  // sizes; both are cheaper in short-lived pages than by resizing the main one mid-suite.
  const shot = async (size, query, name) => {
    const [W2, H2] = size.split('x').map(Number);
    const p = await launch({ width: W2, height: H2, dsf: 1, budgetMs: 90000, budgetLabel: 'tests/browser.js#' + name });
    try {
      await p.open(FILE + query, 900);
      await p.waitFor('__game && __game.ready', 60000);
      await p.eval('(__game.hideOverlay && __game.hideOverlay(), true)');
      await sleep(700);
      const f = path.join(OUT, name + '-' + size + '.png');
      await p.screenshot(f, 'png');
      return f;
    } finally { await p.close(); }
  };
  fs.mkdirSync(OUT, { recursive: true });
  const SKY = '?noinfo=1&hud=0&cam=-0.55,0.30,19&hide=grid,glow,trail,forecast,mini,bloom';
  const c = sheetCut(await shot('960x600', '?noinfo=1&hud=0&frame=4', 'sheet-on'),
                     await shot('960x600', '?noinfo=1&hud=0&frame=4&hide=grid', 'sheet-off'));
  add('B25 the gravity sheet adds light, it never cuts a body in half',
      c.killedPct <= 1.0 && c.ratio >= 0.95 && Math.abs(c.bottomOn - c.bottomOff) <= 12,
      c.killed + ' of ' + c.glow + ' glow px (' + c.killedPct.toFixed(2) +
      '%) went darker with the sheet on; total light on/off = ' + c.ratio.toFixed(4) +
      '; lowest bright row ' + c.bottomOn + ' vs ' + c.bottomOff +
      ' (the depth test used to slice the goal ring and the repulsors along a straight line)');
  const sSmall = skyStats(await shot('960x600', SKY, 'sky'));
  const sBig = skyStats(await shot('1920x1200', SKY, 'sky'));
  const rPx = sBig.perMpx / sSmall.perMpx, rDot = sBig.dots / Math.max(1, sSmall.dots);
  // The light ratio is ADVISORY, not load-bearing, and the reason is the nebula: with the three
  // star layers switched off (hash threshold 2.0) the same metric still measures 0.74x between
  // these two windows, because it subtracts the median of a field that gets finer-grained with
  // resolution. The round-4 bug measured 0.69x - inside that artifact - so only rDot catches it.
  // rPx stays here to fail a sky that loses its light for a different reason (a layer vanishing,
  // the tone curve changing), with a floor set below the nebula's own drift.
  add('B26 the starfield is the same sky in any window size',
      rPx > 0.65 && rPx < 1.25 && rDot > 0.8 && rDot < 1.4 && sSmall.dots >= 120 && sBig.dots >= 120,
      'star light per Mpx ' + sSmall.perMpx.toFixed(0) + ' (960x600) vs ' + sBig.perMpx.toFixed(0) +
      ' (1920x1200) = ' + rPx.toFixed(2) + 'x (nebula alone drifts to 0.74x); dots ' + sSmall.dots +
      ' vs ' + sBig.dots + ' = ' + rDot.toFixed(2) + 'x (the bug measured 2535 vs 1035)');

  // B27 and the other direction: a sky can be perfectly resolution-independent and still be too
  // busy to read as a starfield. Round 5 fixed the dot size at 0.2% of the field of view and the
  // fullscreen sky turned into snow - dots 35 px across, the asteroids lost in them. These are
  // absolute ceilings measured at the play resolution (1920x1200, background only), with 4538dc0
  // (the look rounds 1-2 accepted) and 7504b67 (the regression) for scale:
  //   mean 0.0492 / 0.1213, px>0.45 per Mpx 4353 / 71490, px>0.60 2570 / 38499.
  add('B27 the sky stays a point-source sky at play resolution',
      sBig.mean > 0.03 && sBig.mean <= 0.075 && sBig.p45 <= 15000 && sBig.p60 <= 8000 && sBig.dots <= 3200,
      '1920x1200 sky: mean ' + sBig.mean.toFixed(4) + ' (accepted 0.0492, regression 0.1213), ' +
      sBig.p45.toFixed(0) + ' px above 0.45 per Mpx (accepted 4353, regression 71490), ' +
      sBig.p60.toFixed(0) + ' above 0.60 (' + 'accepted 2570, regression 38499), ' +
      sBig.dots + ' countable dots (' + 'accepted 1593, regression 4232)');
  if (process.env.ORBIT_TEST_KEEP !== '1') {
    try { fs.rmSync(OUT, { recursive: true, force: true }); } catch (e) { /* locked */ }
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
module.exports = { run, frameStats, skyStats, sheetCut };
