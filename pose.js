// Calcula dónde está el QR respecto a la cámara a partir de sus 4 esquinas.
// Unidades: 1 = lado del QR. Ejes de three.js: x derecha, y arriba, la cámara mira a -z.
const P = [[-0.5, 0.5], [0.5, 0.5], [0.5, -0.5], [-0.5, -0.5]]; // sup-izq, sup-der, inf-der, inf-izq
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const n = Math.hypot(...a); return a.map((v) => v / n); };
const mul = (A, B) => A.map((r) => [0, 1, 2].map((j) => r[0] * B[0][j] + r[1] * B[1][j] + r[2] * B[2][j]));

function solve(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) if (r !== c) {
      const k = M[r][c] / M[c][c];
      for (let j = c; j <= n; j++) M[r][j] -= k * M[c][j];
    }
  }
  return M.map((r, i) => r[n] / r[i]);
}

function rodrigues(w) {
  const a = Math.hypot(...w);
  if (a < 1e-12) return [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const [x, y, z] = w.map((v) => v / a), c = Math.cos(a), s = Math.sin(a), t = 1 - c;
  return [[t * x * x + c, t * x * y - s * z, t * x * z + s * y],
    [t * x * y + s * z, t * y * y + c, t * y * z - s * x],
    [t * x * z - s * y, t * y * z + s * x, t * z * z + c]];
}

function residuals(R, t, q) {
  const out = [];
  P.forEach(([x, y], i) => {
    const d = -(R[2][0] * x + R[2][1] * y + t[2]);
    out.push((R[0][0] * x + R[0][1] * y + t[0]) / d - q[i][0], (R[1][0] * x + R[1][1] * y + t[1]) / d - q[i][1]);
  });
  return out;
}
const sq = (r) => r.reduce((s, v) => s + v * v, 0);

function refine(R, t, q) {
  let r = residuals(R, t, q), e = sq(r), lam = 1e-4;
  const step = (d) => [mul(rodrigues(d.slice(0, 3)), R), t.map((v, i) => v + d[i + 3])];
  for (let it = 0; it < 15; it++) {
    const J = [];
    for (let k = 0; k < 6; k++) {
      const d = [0, 0, 0, 0, 0, 0]; d[k] = 1e-6;
      J.push(residuals(...step(d), q).map((v, i) => (v - r[i]) / 1e-6));
    }
    const A = J.map((a, i) => J.map((b, j) => a.reduce((s, v, k) => s + v * b[k], 0) * (i === j ? 1 + lam : 1)));
    const d = solve(A, J.map((a) => -a.reduce((s, v, k) => s + v * r[k], 0)));
    if (!d) break;
    const [R2, t2] = step(d), r2 = residuals(R2, t2, q), e2 = sq(r2);
    if (e2 < e) { const gain = e - e2; R = R2; t = t2; r = r2; e = e2; lam /= 5; if (gain < 1e-14) break; } else lam *= 8;
  }
  return { R, t, e };
}

/** corners: 4 puntos {x,y} en píxeles; f: focal en píxeles; prev: pose anterior del mismo QR (opcional). */
export function solvePose(corners, width, height, f, prev) {
  const q = corners.map((c) => [(c.x - width / 2) / f, -(c.y - height / 2) / f]);
  const A = [], b = [];
  P.forEach(([x, y], i) => {
    const [u, v] = q[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y], [0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(u, v);
  });
  const h = solve(A, b);
  if (!h) return null;
  const h1 = [h[0], h[3], -h[6]], h2 = [h[1], h[4], -h[7]];
  const s = 2 / (Math.hypot(...h1) + Math.hypot(...h2));
  const x = unit(h1), z = unit(cross(h1, h2)), y = cross(z, x), t = [h[2] * s, h[5] * s, -s];
  if (![...x, ...y, ...t].every(Number.isFinite)) return null;
  const R = [0, 1, 2].map((i) => [x[i], y[i], z[i]]);
  // Un cuadrado visto casi de frente admite dos inclinaciones; se prueban ambas.
  const v = unit(t.map((n) => -n)), axis = cross(z, v), sin = Math.hypot(...axis);
  const cands = [refine(R, t, q)];
  if (sin > 1e-4) {
    const ang = 2 * Math.atan2(sin, dot(z, v));
    cands.push(refine(mul(rodrigues(unit(axis).map((n) => n * ang)), R), t, q));
  }
  const pix = (0.7 / f) ** 2 * 8; // ruido normal de las esquinas
  const cost = (c) => {
    const n = [c.R[0][2], c.R[1][2], c.R[2][2]];
    if (dot(n, c.t) > 0 || c.t[2] > 0) return Infinity; // por detrás del papel
    const turn = prev ? 1 - dot(n, [prev.R[0][2], prev.R[1][2], prev.R[2][2]]) : 0;
    return c.e / pix + turn * 6;
  };
  cands.sort((a, c) => cost(a) - cost(c));
  return cost(cands[0]) === Infinity ? null : cands[0];
}
