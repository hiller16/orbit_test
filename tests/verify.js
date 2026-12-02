'use strict';
// orbit/ acceptance harness (plan section 4). TAP on stdout, exit 1 if anything fails.
//
//   node orbit/tests/verify.js              static scaffold checks + (WP1+) browser run
//   node orbit/tests/verify.js <other.html> point it at another single-file page
//
// Stage 0 (this file today): the plan is in place and index.html, when it exists, is a
// single self-contained file inside the size budget whose inline script parses. WP2 adds
// the physics assertions A1-A8 (extracted from index.html, run in Node) and WP1/WP4 add
// the browser assertions B1-B11 through tools/cdp.js.
//
//   VERIFY_SIZE=1920x1200  viewport of the browser run
//   VERIFY_KEEP=1          keep captured frames in _test/ instead of deleting them
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const FILE = process.argv[2] ? path.resolve(process.argv[2]) : path.join(ROOT, 'index.html');
const PLAN = path.join(ROOT, 'docs', 'plans', '01-nbody-orbit.md');
const OUT = path.join(ROOT, '_test');
const SIZE_BUDGET_KIB = 200;      // plan 4/B2 hard budget (120 KiB is the soft target)
const MINIFIER_TARGET_KIB = 120;

const tests = [];
const add = (name, ok, diag) => { tests.push({ name, ok: !!ok, diag: diag || '' }); };

// ---------- 4/D bundle and syntax (no browser needed) ----------
function staticChecks() {
  const plan = fs.existsSync(PLAN) ? fs.readFileSync(PLAN, 'utf8') : '';
  const wp = (plan.match(/^\|\s*WP\d+\s*\|/gm) || []).length;
  add('plan document lists its work packages', wp >= 9, wp + ' WP rows in docs/plans/01-nbody-orbit.md');
  add('plan document defines the acceptance tables', /## 4\./.test(plan) &&
      /\bA1\b/.test(plan) && /\bB1\b/.test(plan) && /\bC1\b/.test(plan),
      'sections A/B/C present');

  if (!fs.existsSync(FILE)) {
    add('index.html exists', true, 'SKIP until WP1 creates ' + path.basename(FILE));
    return;
  }
  add('index.html exists', true, path.basename(FILE));

  const src = fs.readFileSync(FILE, 'utf8');
  const external = [];
  if (/<script[^>]+\bsrc\s*=/i.test(src)) external.push('<script src>');
  if (/<link[\s>]/i.test(src)) external.push('<link>');
  if (/<img|<video|<audio|<iframe/i.test(src)) external.push('media element');
  if (/\bfetch\s*\(/.test(src)) external.push('fetch()');
  if (/XMLHttpRequest/.test(src)) external.push('XMLHttpRequest');
  if (/^\s*(?:import|export)[\s{*]/m.test(src)) external.push('ES module syntax');
  if (/url\(\s*['"]?[^)]/i.test(src)) external.push('css url()');
  add('index.html is self-contained', external.length === 0,
      external.length ? 'found ' + external.join(', ') : 'no src/href/fetch/import/url()');

  const kib = fs.statSync(FILE).size / 1024;
  add('index.html is within the size budget', kib <= SIZE_BUDGET_KIB,
      'raw ' + kib.toFixed(1) + ' KiB of ' + SIZE_BUDGET_KIB + ' KiB');

  // Inline script must parse; a stray WGSL backtick usually shows up here first.
  const blocks = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(src))) {
    if (/\bsrc\s*=/.test(m[1])) continue;
    blocks.push({ code: m[2], line: src.slice(0, m.index + m[0].indexOf('>') + 1).split('\n').length });
  }
  let bad = 0, chars = 0;
  blocks.forEach((b, i) => {
    const tmp = path.join(os.tmpdir(), 'orbitcheck-' + process.pid + '-' + i + '.js');
    fs.writeFileSync(tmp, b.code);
    chars += b.code.length;
    try {
      cp.execFileSync(process.execPath, ['--check', tmp], { stdio: 'pipe' });
    } catch (e) {
      bad++;
      add('inline script #' + i + ' parses', false,
          'line ' + b.line + ': ' + (e.stderr ? e.stderr.toString() : String(e)).split('\n')[0]);
    }
    try { fs.unlinkSync(tmp); } catch (e) { /* temp */ }
  });
  if (!bad) add('inline script' + (blocks.length > 1 ? 's' : '') + ' parse', blocks.length > 0,
      blocks.length + ' block(s), ' + chars + ' chars');

  // Minified size, when esbuild is reachable (it lives in the parent workspace).
  try {
    const esbuild = require('esbuild');
    let minJs = '';
    for (const b of blocks) minJs += esbuild.transformSync(b.code, { loader: 'js', minify: true, target: 'es2022' }).code + ';';
    const htmlOnly = src.replace(/<script\b[\s\S]*?<\/script>/gi, '')
      .replace(/<!--[\s\S]*?-->/g, '').replace(/^\s*[\r\n]/gm, '');
    const min = (minJs + htmlOnly).length / 1024;
    add('minified size inside the budget', min <= SIZE_BUDGET_KIB,
        'minified ' + min.toFixed(1) + ' KiB (target ' + MINIFIER_TARGET_KIB + ' KiB, budget ' +
        SIZE_BUDGET_KIB + ' KiB)');
  } catch (e) {
    add('minified size inside the budget', true, 'SKIP - esbuild unavailable: ' + e.message);
  }
}

(async () => {
  staticChecks();
  fs.mkdirSync(OUT, { recursive: true });
  // WP1+ hooks: physics assertions (A1-A8) and the browser run (B1-B11) plug in here.
  if (fs.existsSync(path.join(ROOT, 'tests', 'physics.js'))) {
    require('./physics.js').run(add);
  }
  if (fs.existsSync(path.join(ROOT, 'tests', 'browser.js'))) {
    await require('./browser.js').run(add, { out: OUT, size: (process.env.VERIFY_SIZE || '800x500') });
  }

  console.log('TAP version 13');
  console.log('1..' + tests.length);
  tests.forEach((t, i) => {
    console.log((t.ok ? 'ok ' : 'not ok ') + (i + 1) + ' - ' + t.name);
    if (t.diag) console.log('  # ' + t.diag);
  });
  const failed = tests.filter(t => !t.ok).length;
  // Derive the ID ranges from the names that actually ran, so this line cannot go stale
  // the way a hand-written "B3-B14" did every time a browser assertion was added.
  const ids = (p) => tests.map(t => { const m = t.name.match(p); return m ? +m[1] : -1; })
    .filter(n => n >= 0).sort((a, b) => a - b);
  const range = (letter, p) => {
    const v = ids(p);
    return v.length ? letter + v[0] + '-' + v[v.length - 1] : '';
  };
  const physics = range('A', /^A(\d+)\b/), browser = range('B', /^B(\d+)\b/);
  console.log('# ' + (tests.length - failed) + '/' + tests.length + ' passed  (static' +
              (physics ? ' + physics ' + physics : '') + (browser ? ' + browser ' + browser : '') + ')' +
              (failed ? '  ' + failed + ' FAILED' : ''));
  process.exitCode = failed ? 1 : 0;
})().catch(e => {
  console.log('TAP version 13');
  console.log('1..1');
  console.log('not ok 1 - orbit verification harness could not run');
  console.log('  # ' + e.message);
  process.exitCode = 1;
});
