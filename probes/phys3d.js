'use strict';
// Plan-time probe for the 3D decision: same two-body test as phys.js but in full 3D
// (x, y, z with the nominal orbital plane XZ and +Y up), including an inclined orbit so
// the out-of-plane code path is exercised. Reports specific energy drift AND angular
// momentum drift for RK4 / Velocity Verlet / forward Euler, then the cost of one 150-frame
// 3D launch prediction (6-component state, 3 stars + one spherical repulsor).
const mu = 1.0, eps2 = 0.02 * 0.02;
const soft = r => Math.sqrt(r * r + eps2);
const S3 = 6;                                     // state length: x y z vx vy vz

function accN(stars, x, y, z, out) {              // gravity of N point masses
  let ax = 0, ay = 0, az = 0;
  for (let i = 0; i < stars.length; i++) {
    const s = stars[i];
    const dx = s[0] - x, dy = s[1] - y, dz = s[2] - z;
    const r = Math.sqrt(dx * dx + dy * dy + dz * dz + eps2);
    const k = s[3] * mu / (r * r * r);
    ax += k * dx; ay += k * dy; az += k * dz;
  }
  out[0] = ax; out[1] = ay; out[2] = az;
}
const energy3 = (s, stars) => {
  let e = 0.5 * (s[3] * s[3] + s[4] * s[4] + s[5] * s[5]);
  for (const st of stars) e -= st[3] * mu / soft(Math.hypot(s[0] - st[0], s[1] - st[1], s[2] - st[2]));
  return e;
};
const angmom3 = s => [s[1] * s[5] - s[2] * s[4], s[2] * s[3] - s[0] * s[5], s[0] * s[4] - s[1] * s[3]];

function rk4(s, h, d1, d2, d3, d4, a, stars) {
  accN(stars, s[0], s[1], s[2], a); d1[0] = s[3]; d1[1] = s[4]; d1[2] = s[5]; d1[3] = a[0]; d1[4] = a[1]; d1[5] = a[2];
  accN(stars, s[0] + 0.5 * h * d1[0], s[1] + 0.5 * h * d1[1], s[2] + 0.5 * h * d1[2], a);
  d2[0] = s[3] + 0.5 * h * d1[3]; d2[1] = s[4] + 0.5 * h * d1[4]; d2[2] = s[5] + 0.5 * h * d1[5]; d2[3] = a[0]; d2[4] = a[1]; d2[5] = a[2];
  accN(stars, s[0] + 0.5 * h * d2[0], s[1] + 0.5 * h * d2[1], s[2] + 0.5 * h * d2[2], a);
  d3[0] = s[3] + 0.5 * h * d2[3]; d3[1] = s[4] + 0.5 * h * d2[4]; d3[2] = s[5] + 0.5 * h * d2[5]; d3[3] = a[0]; d3[4] = a[1]; d3[5] = a[2];
  accN(stars, s[0] + h * d3[0], s[1] + h * d3[1], s[2] + h * d3[2], a);
  d4[0] = s[3] + h * d3[3]; d4[1] = s[4] + h * d3[4]; d4[2] = s[5] + h * d3[5]; d4[3] = a[0]; d4[4] = a[1]; d4[5] = a[2];
  for (let c = 0; c < S3; c++) s[c] += h / 6 * (d1[c] + 2 * d2[c] + 2 * d3[c] + d4[c]);
}
function verlet3(s, h, a, b, stars) {
  accN(stars, s[0], s[1], s[2], a);
  const x = s[0] + h * s[3] + 0.5 * h * h * a[0];
  const y = s[1] + h * s[4] + 0.5 * h * h * a[1];
  const z = s[2] + h * s[5] + 0.5 * h * h * a[2];
  accN(stars, x, y, z, b);
  s[0] = x; s[1] = y; s[2] = z;
  s[3] += 0.5 * h * (a[0] + b[0]); s[4] += 0.5 * h * (a[1] + b[1]); s[5] += 0.5 * h * (a[2] + b[2]);
}
function euler3(s, h, a, stars) {
  accN(stars, s[0], s[1], s[2], a);
  s[0] += h * s[3]; s[1] += h * s[4]; s[2] += h * s[5];
  s[3] += h * a[0]; s[4] += h * a[1]; s[5] += h * a[2];
}

// ---- A1/A9 equivalent: one star at origin, inclined orbit (i = 30 deg), 20 periods ----
const star1 = [[0, 0, 0, 1]];
const ecc = 0.35, r0 = 1.0, inc = 30 * Math.PI / 180;
const v0 = Math.sqrt(mu * (1 + ecc) / soft(r0));
const s0 = new Float64Array([r0, 0, 0, 0, v0 * Math.sin(inc), v0 * Math.cos(inc)]);
const E0 = energy3(s0, star1);
const aSemi = -mu / (2 * E0), T = 2 * Math.PI * Math.sqrt(aSemi * aSemi * aSemi / mu);
const L0 = angmom3(s0), Lmag0 = Math.hypot(L0[0], L0[1], L0[2]);
console.log('3D state: r0=' + r0 + ' v0=' + v0.toFixed(4) + ' i=' + (inc * 180 / Math.PI).toFixed(0) +
            'deg a=' + aSemi.toFixed(4) + ' e=' + (1 - r0 / aSemi).toFixed(3) +
            ' T=' + T.toFixed(3) + 's |L|=' + Lmag0.toFixed(5));

for (const [name, step] of [['euler', euler3], ['verlet', verlet3], ['rk4', rk4]]) {
  for (const h of [1 / 60, 1 / 240]) {
    const s = Float64Array.from(s0);
    const d1 = new Float64Array(6), d2 = new Float64Array(6), d3 = new Float64Array(6), d4 = new Float64Array(6);
    const a = new Float64Array(3), b = new Float64Array(3);
    let wE = 0, wL = 0, yMax = 0, rmax = 0;
    const n = Math.round(T * 20 / h);
    const t0 = process.hrtime.bigint();
    for (let i = 0; i < n; i++) {
      if (name === 'rk4') rk4(s, h, d1, d2, d3, d4, a, star1);
      else if (name === 'verlet') verlet3(s, h, a, b, star1);
      else euler3(s, h, a, star1);
      const r = Math.hypot(s[0], s[1], s[2]);
      if (r > rmax) rmax = r;
      if (Math.abs(s[1]) > yMax) yMax = Math.abs(s[1]);
      const dE = Math.abs(energy3(s, star1) - E0) / Math.abs(E0);
      const L = angmom3(s);
      const dL = Math.abs(Math.hypot(L[0], L[1], L[2]) - Lmag0) / Lmag0;
      if (dE > wE) wE = dE;
      if (dL > wL) wL = dL;
      if (!Number.isFinite(s[0]) || r > 50) break;
    }
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    console.log(name.padEnd(7) + ' h=1/' + String(Math.round(1 / h)).padEnd(5) + ' steps=' + String(n).padStart(6) +
      ' |dE|/E=' + wE.toExponential(2) + ' |dL|/L=' + wL.toExponential(2) +
      ' yMax=' + yMax.toFixed(3) + ' rMax=' + rmax.toFixed(3) + '  ' + ms.toFixed(0) + 'ms');
  }
}

// ---- prediction cost: 150 frames x 4 substeps, 3 stars + spherical repulsor ----
const stars3 = [[0, 0, 0, 1], [2.2, 0.3, -0.6, 0.45], [-1.8, -0.4, 1.1, 0.30]];
const rep = [0.6, 0.2, -1.4, 1.6, 0.9];           // cx cy cz sigma radius
function acc3field(x, y, z, out) {
  accN(stars3, x, y, z, out);
  const dx = x - rep[0], dy = y - rep[1], dz = z - rep[2];
  const r = Math.sqrt(dx * dx + dy * dy + dz * dz + eps2);
  if (r < rep[4]) { const t = 1 - r / rep[4]; const k = rep[3] * t * t / (r * r * r); out[0] += k * dx; out[1] += k * dy; out[2] += k * dz; }
}
{
  const H = 1 / 240, FRAMES = 150, SUB = 4;
  const s = new Float64Array([1.0, 0.4, 1.6, 0.4, -0.1, -0.2]);
  const d1 = new Float64Array(6), d2 = new Float64Array(6), d3 = new Float64Array(6), d4 = new Float64Array(6);
  const a = new Float64Array(3);
  const pts = new Float32Array(FRAMES * 3);
  const acc = (x, y, z, o) => { acc3field(x, y, z, o); };
  function step6() {
    const h = H;
    acc(s[0], s[1], s[2], a); d1[0] = s[3]; d1[1] = s[4]; d1[2] = s[5]; d1[3] = a[0]; d1[4] = a[1]; d1[5] = a[2];
    acc(s[0] + .5 * h * d1[0], s[1] + .5 * h * d1[1], s[2] + .5 * h * d1[2], a);
    d2[0] = s[3] + .5 * h * d1[3]; d2[1] = s[4] + .5 * h * d1[4]; d2[2] = s[5] + .5 * h * d1[5]; d2[3] = a[0]; d2[4] = a[1]; d2[5] = a[2];
    acc(s[0] + .5 * h * d2[0], s[1] + .5 * h * d2[1], s[2] + .5 * h * d2[2], a);
    d3[0] = s[3] + .5 * h * d2[3]; d3[1] = s[4] + .5 * h * d2[4]; d3[2] = s[5] + .5 * h * d2[5]; d3[3] = a[0]; d3[4] = a[1]; d3[5] = a[2];
    acc(s[0] + h * d3[0], s[1] + h * d3[1], s[2] + h * d3[2], a);
    d4[0] = s[3] + h * d3[3]; d4[1] = s[4] + h * d3[4]; d4[2] = s[5] + h * d3[5]; d4[3] = a[0]; d4[4] = a[1]; d4[5] = a[2];
    for (let c = 0; c < 6; c++) s[c] += h / 6 * (d1[c] + 2 * d2[c] + 2 * d3[c] + d4[c]);
  }
  function predict() {
    s.set(s0sub);
    for (let f = 0; f < FRAMES; f++) {
      for (let j = 0; j < SUB; j++) step6();
      pts[f * 3] = s[0]; pts[f * 3 + 1] = s[1]; pts[f * 3 + 2] = s[2];
    }
  }
  const s0sub = Float64Array.from(s);
  for (let i = 0; i < 50; i++) predict();
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 500; i++) predict();
  const hot = Number(process.hrtime.bigint() - t0) / 1e6 / 500;
  console.log('3D prediction (150 frames / 600 RK4 steps, 3 stars + repulsor sphere): ' + hot.toFixed(4) +
              ' ms -> ' + (hot / 16.7 * 100).toFixed(1) + '% of a 16.7 ms frame');
}

// ---- snapshot ring size for the 3D state ----
const CAP = 4096;
console.log('ring: pos/vel/time/E = ' + CAP + ' x 8 doubles = ' + (CAP * 8 * 8 / 1024).toFixed(1) +
            ' KiB (+ aux Float32 ' + (CAP * 8 * 4 / 1024).toFixed(1) + ' KiB)');

// ---- portal frame mapping: R = R_B . diag(-1, 1, -1) . R_A^T ----
function frame(theta, phi) {                       // normal n from two angles, tangent t from roll 0
  const n = [Math.cos(theta) * Math.cos(phi), Math.sin(phi), Math.sin(theta) * Math.cos(phi)];
  const up = Math.abs(n[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  const t = [up[1] * n[2] - up[2] * n[1], up[2] * n[0] - up[0] * n[2], up[0] * n[1] - up[1] * n[0]];
  const tl = Math.hypot(t[0], t[1], t[2]); t[0] /= tl; t[1] /= tl; t[2] /= tl;
  const u = [n[1] * t[2] - n[2] * t[1], n[2] * t[0] - n[0] * t[2], n[0] * t[1] - n[1] * t[0]];
  return { n, t, u };
}
function xfer(v, A, B) {                            // flip t and n, keep u, then align A->B
  const vt = -(v[0] * A.t[0] + v[1] * A.t[1] + v[2] * A.t[2]);
  const vu = (v[0] * A.u[0] + v[1] * A.u[1] + v[2] * A.u[2]);
  const vn = -(v[0] * A.n[0] + v[1] * A.n[1] + v[2] * A.n[2]);
  const o = [0, 0, 0];
  for (let c = 0; c < 3; c++) o[c] = vt * B.t[c] + vu * B.u[c] + vn * B.n[c];
  return o;
}
{
  const cases = [[0, 0, 0, 0], [0.4, -0.2, 2.2, 0.9], [1.57, 0.6, -1.1, -0.35], [3.0, 1.2, -2.9, 1.15]];
  const vdir = [0.6, -0.35, 0.9];
  const dl = Math.hypot(vdir[0], vdir[1], vdir[2]);
  let worstSpeed = 0, worstRound = 0, worstFlip = 0, entries = 0, badExit = 0;
  for (const c of cases) {
    const A = frame(c[0], c[1]), B = frame(c[2], c[3]);
    // aim the test velocity INTO portal A: reflect it when the sample direction points outward
    let sgn = (vdir[0] * A.n[0] + vdir[1] * A.n[1] + vdir[2] * A.n[2]) < 0 ? 1 : -1;
    if (sgn < 0) entries++;
    const vin = [sgn * vdir[0] / dl * 1.13, sgn * vdir[1] / dl * 1.13, sgn * vdir[2] / dl * 1.13];
    const nIn = Math.hypot(vin[0], vin[1], vin[2]);
    const out = xfer(vin, A, B);
    const back = xfer(out, B, A);
    const dotN = out[0] * B.n[0] + out[1] * B.n[1] + out[2] * B.n[2];
    const dotIn = vin[0] * A.n[0] + vin[1] * A.n[1] + vin[2] * A.n[2];
    worstSpeed = Math.max(worstSpeed, Math.abs(Math.hypot(out[0], out[1], out[2]) - nIn));
    worstRound = Math.max(worstRound, Math.hypot(back[0] - vin[0], back[1] - vin[1], back[2] - vin[2]));
    worstFlip = Math.max(worstFlip, Math.abs(dotN + dotIn));
    if (!(dotIn < 0 && dotN > 0)) badExit++;
    console.log('portal case ' + c.join(',').padEnd(18) + ' dot(vin,nA)=' + dotIn.toFixed(4) +
                ' dot(vout,nB)=' + dotN.toFixed(4));
  }
  console.log('portal: worst |dv| = ' + worstSpeed.toExponential(2) + ', worst round-trip = ' +
              worstRound.toExponential(2) + ', worst |dotN + dotIn| = ' + worstFlip.toExponential(2) +
              ', entries checked = ' + (4 - entries) + ', wrong-side exits = ' + badExit);
}
