'use strict';
// Throwaway probe: hot-loop cost of one 150-frame launch prediction (RK4, 240 Hz,
// 3 stars + smoothed anti-gravity disc) and of one rewind-step state restore.
const eps2 = 0.02 * 0.02, mu = 1;
const stars = [[0, 0, 1], [2.2, 0.4, 0.45], [-1.8, -1.1, 0.3]];
const acc3 = (x, y, out) => {
  let ax = 0, ay = 0;
  for (let i = 0; i < 3; i++) {
    const dx = stars[i][0] - x, dy = stars[i][1] - y;
    const r = Math.sqrt(dx * dx + dy * dy + eps2);
    const k = stars[i][2] * mu / (r * r * r);
    ax += k * dx; ay += k * dy;
  }
  const qx = x - 0.6, qy = y + 1.4, qr = Math.sqrt(qx * qx + qy * qy + eps2);
  if (qr < 0.9) { const t = 1 - qr / 0.9; const k = 1.6 * t * t / (qr * qr * qr); ax += k * qx; ay += k * qy; }
  out[0] = ax; out[1] = ay;
};
const H = 1 / 240, FRAMES = 150, SUB = 4;
const s = new Float64Array(4), k1 = new Float64Array(4), k2 = new Float64Array(4),
      k3 = new Float64Array(4), k4 = new Float64Array(4), tmp = new Float64Array(2);
const pts = new Float32Array(FRAMES * 2);
function predict() {
  s[0] = 1.0; s[1] = 1.6; s[2] = 0.4; s[3] = -0.2;
  for (let f = 0; f < FRAMES; f++) {
    for (let j = 0; j < SUB; j++) {
      acc3(s[0], s[1], tmp); k1[0] = s[2]; k1[1] = s[3]; k1[2] = tmp[0]; k1[3] = tmp[1];
      acc3(s[0] + 0.5 * H * k1[0], s[1] + 0.5 * H * k1[1], tmp); k2[0] = s[2] + 0.5 * H * k1[2]; k2[1] = s[3] + 0.5 * H * k1[3]; k2[2] = tmp[0]; k2[3] = tmp[1];
      acc3(s[0] + 0.5 * H * k2[0], s[1] + 0.5 * H * k2[1], tmp); k3[0] = s[2] + 0.5 * H * k2[2]; k3[1] = s[3] + 0.5 * H * k2[3]; k3[2] = tmp[0]; k3[3] = tmp[1];
      acc3(s[0] + H * k3[0], s[1] + H * k3[1], tmp); k4[0] = s[2] + H * k3[2]; k4[1] = s[3] + H * k3[3]; k4[2] = tmp[0]; k4[3] = tmp[1];
      for (let c = 0; c < 4; c++) s[c] += H / 6 * (k1[c] + 2 * k2[c] + 2 * k3[c] + k4[c]);
    }
    pts[f * 2] = s[0]; pts[f * 2 + 1] = s[1];
  }
}
for (let i = 0; i < 50; i++) predict();           // warm up the JIT
const t0 = process.hrtime.bigint();
for (let i = 0; i < 500; i++) predict();
const hot = Number(process.hrtime.bigint() - t0) / 1e6 / 500;
console.log('hot prediction (150 frames / 600 RK4 steps): ' + hot.toFixed(4) + ' ms -> ' +
            (hot / 16.7 * 100).toFixed(1) + '% of a 16.7 ms frame');

// Rewind cost: one Float32Array copy out of a ring buffer slot.
const CAP = 4096, F4 = 16;                        // 16 floats per snapshot
const ring = new Float32Array(CAP * F4);
let head = 0;
const t1 = process.hrtime.bigint();
for (let i = 0; i < 100000; i++) { head = (head + 1) & (CAP - 1); ring.copyWithin(0, 0, 0); const o = head * F4; let z = 0; for (let c = 0; c < F4; c++) z += ring[o + c]; }
console.log('100k rewind restores: ' + (Number(process.hrtime.bigint() - t1) / 1e6).toFixed(1) +
            ' ms total, ring bytes = ' + (CAP * F4 * 4 / 1024).toFixed(1) + ' KiB');
