'use strict';
// Throwaway probe: plan-time measurement only (deleted after the plan is agreed).
// Two-body orbit (G = M = 1), one star at origin softened by eps, probe starts on a
// slightly eccentric orbit at r = 1. Measures specific orbital energy
// E = |v|^2/2 - mu/r over 20 periods for three integrators at several step sizes,
// plus the cost of the 150-frame launch prediction.
const mu = 1.0, eps2 = 0.02 * 0.02;
const soft = r => Math.sqrt(r * r + eps2);
const acc = (x, y) => { const r = soft(Math.hypot(x, y)); const k = -mu / (r * r * r); return [k * x, k * y]; };
const energy = (x, y, vx, vy) => 0.5 * (vx * vx + vy * vy) - mu / soft(Math.hypot(x, y));
const period = a => 2 * Math.PI * Math.sqrt(a * a * a / mu);

function deriv(s) { const a = acc(s[0], s[1]); return [s[2], s[3], a[0], a[1]]; }
function rk4(s, h) {
  const k1 = deriv(s);
  const k2 = deriv([s[0] + 0.5 * h * k1[0], s[1] + 0.5 * h * k1[1], s[2] + 0.5 * h * k1[2], s[3] + 0.5 * h * k1[3]]);
  const k3 = deriv([s[0] + 0.5 * h * k2[0], s[1] + 0.5 * h * k2[1], s[2] + 0.5 * h * k2[2], s[3] + 0.5 * h * k2[3]]);
  const k4 = deriv([s[0] + h * k3[0], s[1] + h * k3[1], s[2] + h * k3[2], s[3] + h * k3[3]]);
  return [s[0] + h / 6 * (k1[0] + 2 * k2[0] + 2 * k3[0] + k4[0]),
          s[1] + h / 6 * (k1[1] + 2 * k2[1] + 2 * k3[1] + k4[1]),
          s[2] + h / 6 * (k1[2] + 2 * k2[2] + 2 * k3[2] + k4[2]),
          s[3] + h / 6 * (k1[3] + 2 * k2[3] + 2 * k3[3] + k4[3])];
}
function verlet(s, h) {
  const a0 = acc(s[0], s[1]);
  const x = s[0] + h * s[2] + 0.5 * h * h * a0[0];
  const y = s[1] + h * s[3] + 0.5 * h * h * a0[1];
  const a1 = acc(x, y);
  return [x, y, s[2] + 0.5 * h * (a0[0] + a1[0]), s[3] + 0.5 * h * (a0[1] + a1[1])];
}
function euler(s, h) { const a = acc(s[0], s[1]); return [s[0] + h * s[2], s[1] + h * s[3], s[2] + h * a[0], s[3] + h * a[1]]; }

const ecc = 0.35, r0 = 1.0;                       // pericentre start, a > r0
const v0 = Math.sqrt(mu * (1 + ecc) / (soft(r0) * (1 - 0))); // near-circular-ish kick
let aSemi = 0;
{ // exact semi-major axis of the chosen initial state, for the period
  const E = energy(r0, 0, 0, v0); aSemi = -mu / (2 * E);
}
const T = period(aSemi);
console.log('state: r0=' + r0 + ' v0=' + v0.toFixed(4) + ' a=' + aSemi.toFixed(4) + ' e=' +
            (1 - r0 / aSemi).toFixed(3) + ' T=' + T.toFixed(3) + ' s  E0=' + E0line());
function E0line() { return energy(r0, 0, 0, v0).toFixed(6); }

const PERIODS = 20;
for (const [name, step] of [['euler', euler], ['verlet', verlet], ['rk4', rk4]]) {
  for (const fps of [60, 120, 240]) {
    for (const sub of (name === 'euler' ? [4, 8, 16] : [1])) {
      const h = 1 / (fps * sub);
      let s = [r0, 0, 0, v0], E0 = energy(s[0], s[1], s[2], s[3]), worst = 0, rmin = 1e9, rmax = 0;
      const n = Math.round(T * PERIODS / h);
      const t0 = process.hrtime.bigint();
      for (let i = 0; i < n; i++) {
        s = step(s, h);
        const r = Math.hypot(s[0], s[1]);
        if (r < rmin) rmin = r; if (r > rmax) rmax = r;
        const d = Math.abs(energy(s[0], s[1], s[2], s[3]) - E0) / Math.abs(E0);
        if (d > worst) worst = d;
        if (!Number.isFinite(s[0]) || r > 50) break;
      }
      const ms = Number(process.hrtime.bigint() - t0) / 1e6;
      console.log(name.padEnd(7) + ' ' + String(fps).padStart(3) + 'fps x' + String(sub).padEnd(3) +
        ' h=1/' + String(Math.round(1 / h)).padEnd(5) + ' steps=' + String(n).padStart(6) +
        ' |dE|/E max=' + worst.toExponential(2) + '  r=[' + rmin.toFixed(3) + ',' + rmax.toFixed(3) + ']' +
        '  ' + ms.toFixed(0) + 'ms');
    }
  }
}

// Launch prediction cost: 150 display frames at 60 fps, physics 240 Hz (4 substeps/frame),
// with 3 stars and a repulsor zone evaluated inside the force loop.
{
  const H = 1 / 240, FRAMES = 150, SUB = 4;
  const stars = [[0, 0, 1], [2.2, 0.4, 0.45], [-1.8, -1.1, 0.3]];
  const acc3 = (x, y, out) => {
    let ax = 0, ay = 0;
    for (let i = 0; i < 3; i++) {
      const dx = stars[i][0] - x, dy = stars[i][1] - y;
      const r = Math.sqrt(dx * dx + dy * dy + eps2);
      const k = stars[i][2] * mu / (r * r * r);
      ax += k * dx; ay += k * dy;
    }
    // radial anti-gravity disc at (0.6,-1.4), strength 1.6, radius 0.9
    const qx = x - 0.6, qy = y + 1.4, qr = Math.sqrt(qx * qx + qy * qy + eps2);
    if (qr < 0.9) { const k = 1.6 / (qr * qr * qr); ax += k * qx; ay += k * qy; }
    out[0] = ax; out[1] = ay;
  };
  const s = new Float64Array([1.0, 1.6, 0.4, -0.2]);
  const k1 = new Float64Array(4), k2 = new Float64Array(4), k3 = new Float64Array(4), k4 = new Float64Array(4), tmp = new Float64Array(4);
  const acc0 = energy(s[0], s[1], s[2], s[3]);
  const t0 = process.hrtime.bigint();
  let iters = 0;
  for (let f = 0; f < FRAMES; f++) {
    for (let j = 0; j < SUB; j++) {
      acc3(s[0], s[1], tmp); k1[0] = s[2]; k1[1] = s[3]; k1[2] = tmp[0]; k1[3] = tmp[1];
      acc3(s[0] + 0.5 * H * k1[0], s[1] + 0.5 * H * k1[1], tmp); k2[0] = s[2] + 0.5 * H * k1[2]; k2[1] = s[3] + 0.5 * H * k1[3]; k2[2] = tmp[0]; k2[3] = tmp[1];
      acc3(s[0] + 0.5 * H * k2[0], s[1] + 0.5 * H * k2[1], tmp); k3[0] = s[2] + 0.5 * H * k2[2]; k3[1] = s[3] + 0.5 * H * k2[3]; k3[2] = tmp[0]; k3[3] = tmp[1];
      acc3(s[0] + H * k3[0], s[1] + H * k3[1], tmp); k4[0] = s[2] + H * k3[2]; k4[1] = s[3] + H * k3[3]; k4[2] = tmp[0]; k4[3] = tmp[1];
      for (let c = 0; c < 4; c++) s[c] += H / 6 * (k1[c] + 2 * k2[c] + 2 * k3[c] + k4[c]);
      iters++;
    }
  }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  console.log('prediction: ' + iters + ' RK4 steps (3 stars + repulsor) = ' + ms.toFixed(3) +
    ' ms/once, |dE|/E=' + (Math.abs(energy(s[0], s[1], s[2], s[3]) - acc0) / Math.abs(acc0)).toExponential(2));
}
