'use strict';
// Boot the page in headless Edge and report what happened.
//
//   node orbit/tools/dbg.js [--args "?level=2&frame=1"] [--eval "expr"]...
//                           [--shot out.jpg] [--wait 1500] [--size 960x600]
//
// Prints __game.errors, a stats snapshot and every --eval result. JPEG captures
// are taken at the requested size (default 960x600, dsf 1) so they stay ~100 KB
// and can be read into the conversation (see .clinerules/workflow.md).
const fs = require('fs'), path = require('path');
const { launch } = require('./cdp.js');

const a = process.argv.slice(2);
const one = (k, d) => { const i = a.indexOf(k); return i >= 0 && a[i + 1] !== undefined ? a[i + 1] : d; };
const all = (k) => a.reduce((out, v, i) => (v === k ? out.concat(a[i + 1]) : out), []);
const args = one('--args', '');
const shot = one('--shot', '');
const wait = parseInt(one('--wait', '1500'), 10);
const [W, H] = one('--size', '960x600').split('x').map(n => parseInt(n, 10));
const FILE = path.resolve(__dirname, '..', one('--file', 'index.html'));

(async () => {
  const b = await launch({ width: W, height: H, dsf: 1, budgetMs: 150000, budgetLabel: 'dbg.js' });
  const out = { url: path.basename(FILE) + args, errors: [], evals: {}, console: b.errors };
  if (shot) fs.mkdirSync(path.dirname(path.resolve(shot)), { recursive: true });
  try {
    await b.open(FILE + (args || '?noinfo=1'), 600);
    await b.waitFor('__game && __game.ready', 60000);
    await b.sleep(wait);
    out.ready = await b.eval('!!__game.ready');
    out.info = JSON.parse(await b.eval('JSON.stringify(__game.info)'));
    out.stats = JSON.parse(await b.eval('JSON.stringify(__game.getStats())'));
    out.errors = JSON.parse(await b.eval('JSON.stringify(__game.errors)'));
    for (const e of all('--eval')) {
      try { out.evals[e] = await b.eval(e); } catch (err) { out.evals[e] = 'ERROR ' + err.message; }
    }
    if (shot) {
      await b.sleep(parseInt(one('--after', '500'), 10));    // let the evals take one frame
      await b.screenshot(shot, shot.endsWith('.png') ? 'png' : 'jpeg');
      out.shot = shot;
    }
  } catch (e) {
    out.fatal = e.message;
    try { out.errors = JSON.parse(await b.eval('JSON.stringify(__game.errors)')); } catch (e2) { /* not booted */ }
  } finally {
    await b.close();
  }
  console.log(JSON.stringify(out, null, 1));
  process.exitCode = out.fatal || out.errors.length ? 1 : 0;
})();
