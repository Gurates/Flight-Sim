import { makeNoise } from './noise.js';

export const WORLD = 44000;
export const CITY = { x: 0, z: 0, r: 3300 };
export const RUNWAY = { x: -6400, z: 3600, len: 3200, w: 60, heading: Math.PI / 2, elev: 24 };
export const CITY_ELEV = 30;
export const NOISE_SEED = 20261206;
export function cityRad(a) { return CITY.r * (1 + 0.13 * Math.sin(3 * a + 1.0) + 0.08 * Math.sin(5 * a + 2.0) + 0.05 * Math.sin(9 * a + 0.5)); }
export const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export function rawHeight(n, x, z) {
  const d = Math.hypot(x, z) / (WORLD / 2);
  const coast = 0.8 + 0.12 * n.fbm(x / 8000 + 11, z / 8000 - 4, 3);
  const land = 1 - smooth(coast - 0.14, coast, d);
  const hills = n.fbm(x / 2800, z / 2800, 5) * 110 + 70 + n.fbm(x / 700, z / 700, 3) * 18;
  const mMask = smooth(0.17, 0.42, d) * (0.55 + 0.45 * smooth(-0.3, 0.4, n.fbm(x / 14000 + 3, z / 14000 + 9, 2)));
  const wx = x + n.fbm(x / 6000 + 1, z / 6000, 3) * 2500, wz = z + n.fbm(x / 6000, z / 6000 + 7, 3) * 2500;
  const r = n.ridged(wx / 10000 + 5.3, wz / 10000 - 3.1, 6);
  const massif = Math.pow(n.fbm(wx / 16000 + 2, wz / 16000 - 1, 3) * 0.5 + 0.5, 1.5);
  const mountains = (Math.pow(r, 1.9) * 0.65 + massif * 0.45) * 2600 * mMask;
  const rx = Math.max(Math.abs(x - RUNWAY.x) - RUNWAY.len / 2, 0), rz = Math.max(Math.abs(z - RUNWAY.z) - 300, 0);
  const valley = smooth(800, 5000, Math.hypot(rx, rz));
  let h = (hills + mountains * valley) * land - (1 - land) * 140;
  const dc = Math.hypot(x - CITY.x, z - CITY.z) / cityRad(Math.atan2(z - CITY.z, x - CITY.x));
  h += (CITY_ELEV - h) * (1 - smooth(1, 1.3, dc));
  const ax = Math.abs(x - RUNWAY.x) - RUNWAY.len / 2 - 300, az = Math.abs(z - RUNWAY.z) - 450;
  const da = Math.hypot(Math.max(ax, 0), Math.max(az, 0));
  h += (RUNWAY.elev - h) * (1 - smooth(0, 700, da));
  return h;
}

export function buildHeightGrid(N, n = makeNoise(NOISE_SEED), j0 = 0, j1 = N) {
  const g = new Float32Array((j1 - j0 + 1) * (N + 1));
  for (let j = j0; j <= j1; j++) for (let i = 0; i <= N; i++) {
    g[(j - j0) * (N + 1) + i] = rawHeight(n, -WORLD / 2 + i / N * WORLD, -WORLD / 2 + j / N * WORLD);
  }
  return g;
}

export function heightNormals(g, N) {
  const W = N + 1, cell = WORLD / N, nr = new Float32Array(W * W * 3);
  for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
    const i0 = Math.max(0, i - 1), i1 = Math.min(N, i + 1), j0 = Math.max(0, j - 1), j1 = Math.min(N, j + 1);
    const dx = (g[j * W + i1] - g[j * W + i0]) / ((i1 - i0) * cell), dz = (g[j1 * W + i] - g[j0 * W + i]) / ((j1 - j0) * cell);
    const l = Math.hypot(dx, 1, dz), k = (j * W + i) * 3;
    nr[k] = -dx / l; nr[k + 1] = 1 / l; nr[k + 2] = -dz / l;
  }
  return nr;
}
