'use strict';
// One-shot perf report: runs shoot.js, then prints the C1/C2/C3 lines in a compact form.
//
//   node orbit/tools/perfsum.js                        1920x1200, 6 s perf window, 8 profiled frames
//   node orbit/tools/perfsum.js --size 1280x800 --perf 3
//
// C1 = frame-time percentiles with vsync off (headless rAF free-runs at ~180 Hz otherwise),
// C2 = usedJSHeapSize growth over the window (zero per-frame allocation guard),
// C3 = per-pass GPU milliseconds measured with submit-fences (no timestamp queries on this driver).
const { execFileSync } = require('child_process');
const path = require('path');

const args = process.argv.slice(2);
// shoot.js reads options as separate argv entries (argv.indexOf('--size') then [i+1]),
// so a defaulted pair has to be pushed as two entries, never as "--size 1920x1200".
const has = (f) => args.includes(f);
const full = (name, ...vals) => { if (!has(name)) args.push(name, ...vals); };
full('--size', '1920x1200');
full('--scale', '1');
full('--quality', '70');
full('--perf', '6');
full('--passes', '8');
full('--copies', '12');
full('--out', '_orbit_perfsum');
if (!has('--nolimit')) args.push('--nolimit');

const out = execFileSync(process.execPath, [path.join(__dirname, 'shoot.js')].concat(args),
  { cwd: path.resolve(__dirname, '../..'), encoding: 'utf8', maxBuffer: 64 << 20 });
const s = JSON.parse(out.slice(out.indexOf('{')));
const p = s.perf && s.perf.stats;
console.log('size ' + s.size.join('x') + ' scale ' + s.scale);
if (p) {
  console.log('C1 frames=' + p.n + ' avg=' + p.avg.toFixed(2) + 'ms p50=' + p.p50.toFixed(2) +
    ' p99=' + p.p99.toFixed(2) + ' p999=' + p.p999.toFixed(2) + ' max=' + p.max.toFixed(2));
  console.log('C2 heap growth=' + s.perf.growth.toFixed(2) + 'MB  cpu phys=' + s.perf.phys.toFixed(2) +
    'ms  gpu=' + s.perf.gpu.toFixed(2) + 'ms  instances spr=' + s.perf.spr + ' seg=' + s.perf.seg);
}
if (s.passes && s.passes.ms) {
  const p = s.passes;
  console.log('C3 per-pass GPU ms (' + p.iterations + ' iterations x ' + p.copies + ' copies, ' +
    p.size.join('x') + ', submit-fence prefix differencing, empty-submit fence ' + p.fenceMs + ' ms)');
  p.names.forEach((n, i) => console.log('   ' + n.padEnd(10) + String(p.ms[i].toFixed(3)).padStart(6) +
    ' ms   prefix ' + p.prefix[i].toFixed(3)));
  console.log('C3 TOTAL   ' + p.sum.toFixed(3) + ' ms  (gate: <= 8 ms across all ' + p.names.length + ' passes)');
}
console.log('errors: ' + (s.errors.length ? s.errors.join(' | ') : 'none'));
process.exitCode = s.errors.length ? 1 : 0;
