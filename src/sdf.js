// Solid modelling with signed distance functions, the way a sculptor or a Blender artist blocks out soft clay forms:
// shapes are blended with smooth unions, hollowed, and cut open, then turned into a triangle mesh with surface nets.
// A distance function takes (x, y, z) and returns the distance to the surface: negative inside, positive outside.
import * as THREE from "three";

export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const smin = (a, b, k) => { const h = clamp(0.5 + 0.5 * (b - a) / k, 0, 1); return b + (a - b) * h - k * h * (1 - h); };
export const smax = (a, b, k) => -smin(-a, -b, k);

// distance from (px, py) to the segment (ax, ay)-(bx, by)
export function seg2(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
  const t = l > 0 ? clamp(((px - ax) * dx + (py - ay) * dy) / l, 0, 1) : 0;
  return Math.hypot(px - ax - dx * t, py - ay - dy * t);
}
// a 2D shape pushed up into a slab between y0 and y1, with its edges rounded by r
export function extrude(d2, y, y0, y1, r) {
  const wx = d2 + r, wy = Math.abs(y - (y0 + y1) / 2) - (y1 - y0) / 2 + r;
  return Math.min(Math.max(wx, wy), 0) + Math.hypot(Math.max(wx, 0), Math.max(wy, 0)) - r;
}
// distance to a wavy arc in the xz plane, centred on (cx, cz): radius r(φ) = r0 + amp·sin(k·φ + ph), from angle a0 to a1.
// Near the arc this is the exact radial gap divided by the slope term; past its ends it is the distance to the end point.
export function arc2(x, z, cx, cz, r0, a0, a1, amp = 0, k = 0, ph = 0) {
  const dx = x - cx, dz = z - cz, rho = Math.hypot(dx, dz);
  let phi = Math.atan2(dz, dx);
  const mid = (a0 + a1) / 2;
  while (phi < mid - Math.PI) phi += Math.PI * 2;
  while (phi > mid + Math.PI) phi -= Math.PI * 2;
  const rad = (p) => r0 + amp * Math.sin(k * p + ph);
  if (phi >= a0 && phi <= a1) {
    const r = rad(phi), dr = amp * k * Math.cos(k * phi + ph);
    return { d: Math.abs(rho - r) / Math.sqrt(1 + (dr / Math.max(rho, 1e-3)) ** 2), t: (phi - a0) / (a1 - a0), phi };
  }
  const e = phi < a0 ? a0 : a1, r = rad(e);
  return { d: Math.hypot(dx - Math.cos(e) * r, dz - Math.sin(e) * r), t: phi < a0 ? 0 : 1, phi: e };
}
export function capsule(px, py, pz, ax, ay, az, bx, by, bz, r) {
  const dx = bx - ax, dy = by - ay, dz = bz - az, l = dx * dx + dy * dy + dz * dz;
  const t = l > 0 ? clamp(((px - ax) * dx + (py - ay) * dy + (pz - az) * dz) / l, 0, 1) : 0;
  return Math.hypot(px - ax - dx * t, py - ay - dy * t, pz - az - dz * t) - r;
}

// Surface nets: one vertex per grid cell that the surface passes through, one quad per crossed grid edge.
// Normals come from the gradient of the distance function, so the result is smooth like a subdivided sculpt.
export function meshSDF(f, min, max, step) {
  const nx = Math.ceil((max[0] - min[0]) / step) + 1, ny = Math.ceil((max[1] - min[1]) / step) + 1, nz = Math.ceil((max[2] - min[2]) / step) + 1;
  const v = new Float32Array(nx * ny * nz);
  for (let k = 0, n = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, n++) v[n] = f(min[0] + i * step, min[1] + j * step, min[2] + k * step);
  const at = (i, j, k) => i + nx * (j + ny * k);
  const cx = nx - 1, cy = ny - 1, cz = nz - 1;
  const cell = new Int32Array(cx * cy * cz).fill(-1);
  const pos = [];
  const C = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
  const E = []; for (let c = 0; c < 8; c++) for (const b of [1, 2, 4]) if (!(c & b)) E.push([c, c | b]);
  const cv = new Float32Array(8);
  for (let k = 0; k < cz; k++) for (let j = 0; j < cy; j++) for (let i = 0; i < cx; i++) {
    let mask = 0;
    for (let c = 0; c < 8; c++) { const val = v[at(i + C[c][0], j + C[c][1], k + C[c][2])]; cv[c] = val; if (val < 0) mask |= 1 << c; }
    if (mask === 0 || mask === 255) continue;
    let sx = 0, sy = 0, sz = 0, cnt = 0;
    for (const [a, b] of E) {
      const va = cv[a], vb = cv[b];
      if ((va < 0) === (vb < 0)) continue;
      const t = va / (va - vb);
      sx += C[a][0] + (C[b][0] - C[a][0]) * t; sy += C[a][1] + (C[b][1] - C[a][1]) * t; sz += C[a][2] + (C[b][2] - C[a][2]) * t; cnt++;
    }
    cell[i + cx * (j + cy * k)] = pos.length / 3;
    pos.push(min[0] + (i + sx / cnt) * step, min[1] + (j + sy / cnt) * step, min[2] + (k + sz / cnt) * step);
  }
  const ci = (i, j, k) => cell[i + cx * (j + cy * k)];
  const idx = [];
  const quad = (a, b, c, d, flip) => { if (a < 0 || b < 0 || c < 0 || d < 0) return; if (flip) idx.push(a, d, c, a, c, b); else idx.push(a, b, c, a, c, d); };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const a = v[at(i, j, k)] < 0, b = v[at(i + 1, j, k)] < 0;
    if (a !== b) quad(ci(i, j - 1, k - 1), ci(i, j, k - 1), ci(i, j, k), ci(i, j - 1, k), a);
  }
  for (let k = 1; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const a = v[at(i, j, k)] < 0, b = v[at(i, j + 1, k)] < 0;
    if (a !== b) quad(ci(i - 1, j, k - 1), ci(i - 1, j, k), ci(i, j, k), ci(i, j, k - 1), a);
  }
  for (let k = 0; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const a = v[at(i, j, k)] < 0, b = v[at(i, j, k + 1)] < 0;
    if (a !== b) quad(ci(i - 1, j - 1, k), ci(i, j - 1, k), ci(i, j, k), ci(i - 1, j, k), a);
  }
  const nrm = new Float32Array(pos.length), h = step * 0.5;
  for (let n = 0; n < pos.length; n += 3) {
    const x = pos[n], y = pos[n + 1], z = pos[n + 2];
    let gx = f(x + h, y, z) - f(x - h, y, z), gy = f(x, y + h, z) - f(x, y - h, z), gz = f(x, y, z + h) - f(x, y, z - h);
    const l = Math.hypot(gx, gy, gz) || 1; nrm[n] = gx / l; nrm[n + 1] = gy / l; nrm[n + 2] = gz / l;
  }
  // wind every triangle so its face points the way the gradient does
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const wx = pos[c] - pos[a], wy = pos[c + 1] - pos[a + 1], wz = pos[c + 2] - pos[a + 2];
    const fx = uy * wz - uz * wy, fy = uz * wx - ux * wz, fz = ux * wy - uy * wx;
    if (fx * (nrm[a] + nrm[b] + nrm[c]) + fy * (nrm[a + 1] + nrm[b + 1] + nrm[c + 1]) + fz * (nrm[a + 2] + nrm[b + 2] + nrm[c + 2]) < 0) { const s = idx[t + 1]; idx[t + 1] = idx[t + 2]; idx[t + 2] = s; }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.BufferAttribute(nrm, 3));
  g.setIndex(pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
  g.computeBoundingSphere(); g.computeBoundingBox();
  return g;
}
