'use strict';
// Luminance report for critic rounds - numbers instead of reading another screenshot.
//
//   node orbit/tools/stats.js [--file orbit/index.html] [--frames 0,1,2,3,4,5]
//                             [--size 1280x800] [--band 0.0-0.45 --band 0.62-1.0]
//
// Prints one line per (frame, region): mean / sd / darkest / brightest / share of
// near-black pixels. Used to answer "is the lower half empty?" without spending the
// per-conversation image budget.
const fs = require('fs'), path = require('path');
const { launch, sleep } = require('./cdp.js');
const { decode } = require('./png.js');

const ROOT = path.resolve(__dirname, '..');
const argv = process.argv.slice(2);
const one = (k, d) => { const i = argv.indexOf(k); return i < 0 ? d : argv[i + 1]; };
const FILE = path.resolve(one('--file', path.join(ROOT, 'index.html')));
const FRAMES = one('--frames', '0,1,2,3,4,5').split(',').map(Number).filter(n => !isNaN(n));
const [W, H] = one('--size', '1280x800').split('x').map(n => parseInt(n, 10));
const BANDS = [['whole', 0, 1]].concat(argv.map((a, i) => {
  if (a !== '--band') return null;
  const p = String(argv[i + 1]).split('-').map(Number);
  return ['band' + argv[i + 1], p[0], p[1]];
}).filter(x => x));
const OUT = path.resolve(one('--out', path.join(ROOT, '_stats-' + process.pid)));

function stats(file, y0f, y1f) {
  const im = decode(file);
  const y0 = Math.floor(y0f * im.h), y1 = Math.ceil(y1f * im.h);
  const lum = o => (0.2126 * im.data[o] + 0.7152 * im.data[o + 1] + 0.0722 * im.data[o + 2]) / 255;
  let n = 0, s = 0, s2 = 0, mn = 1, mx = 0, dark = 0, stars = 0;
  for (let y = y0; y < y1; y++) for (let x = 0; x < im.w; x++) {
    const l = lum((y * im.w + x) * im.ch);
    n++; s += l; s2 += l * l;
    if (l < mn) mn = l; if (l > mx) mx = l;
    if (l < 0.035) dark++;
    if (l > 0.45) stars++;         // resolved point sources (same gate as test B21)
  }
  const mean = s / n;
  return { mean, sd: Math.sqrt(Math.max(0, s2 / n - mean * mean)), mn, mx, dark: dark / n, stars };
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const b = await launch({ width: W, height: H, dsf: 1,
    budgetMs: (45 + FRAMES.length * 8) * 1000, budgetLabel: 'stats.js' });
  try {
    // --hide grid,glow,... isolates one layer (e.g. "is the sky actually drawn?").
    const hide = one('--hide', '');
    await b.open(FILE + '?noinfo=1' + (hide ? '&hide=' + hide : ''), 900);
    await b.waitFor('__game && __game.ready', 60000);
    await b.eval('__game.hideOverlay && __game.hideOverlay();');
    const label = path.basename(FILE);
    for (const f of FRAMES) {
      const name = await b.eval('__game.setFrame(' + f + ')');
      await sleep(650);
      const file = path.join(OUT, 'f' + f + '.png');
      await b.screenshot(file, 'png');
      const parts = BANDS.map(([tag, a, c]) => {
        const s = stats(file, a, c);
        return tag + ' mean=' + s.mean.toFixed(4) + ' sd=' + s.sd.toFixed(3) +
               ' dark=' + (s.dark * 100).toFixed(0) + '% stars=' + s.stars;
      });
      console.log(label + '  frame ' + f + ' (' + name + ')  ' + parts.join('  |  ') +
                  '  cam=' + (await b.eval('JSON.stringify(__game.camState())')));
    }
    const errs = JSON.parse(await b.eval('JSON.stringify(__game.errors)'));
    console.log(label + '  gpu errors: ' + errs.length);
  } finally {
    await b.close();
    if (process.env.STATS_KEEP !== '1') { try { fs.rmSync(OUT, { recursive: true, force: true }); } catch (e) { /* locked */ } }
  }
})();
