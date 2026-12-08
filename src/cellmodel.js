// The cell's shapes, modelled after the design renders (Figma 15:2 outside, 15:3 cut open).
// Everything sits in a unit sphere, y up, the viewer in front (+z). The organelles lie in a layer around the middle,
// half sunk in the cytoplasm, so the cell reads from above like the renders: nucleus in the centre, the rough ER
// wrapped round it in folded ribbons, the Golgi stack in front on the right, two mitochondria cut open lengthwise.
import * as THREE from "three";
import { meshSDF, arc2, extrude, capsule, smax, smin, clamp } from "./sdf.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

const D = Math.PI / 180;
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

export const LAYOUT = {
  R: 1, wall: 0.06, rim: 0.24, floor: -0.12,
  nucleus: { r: 0.34, c: new THREE.Vector3(0, -0.12, 0) },
  mitos: [
    { p: new THREE.Vector3(0.51, -0.05, -0.56), yaw: 42 * D, s: 1 },
    { p: new THREE.Vector3(-0.606, -0.05, 0.35), yaw: 60 * D, s: 1.0 },
  ],
};

// a slow, irregular swell so the skin is not a perfect ball
function wobbleR(x, y, z) {
  const l = Math.hypot(x, y, z) || 1, a = x / l, b = y / l, c = z / l;
  return 1 + 0.014 * Math.sin(a * 3.1 + b * 1.7) * Math.cos(c * 2.3 - a) + 0.008 * Math.sin(b * 5.3 + c * 4.1);
}
function wobble(geo) {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) { const k = wobbleR(p.getX(i), p.getY(i), p.getZ(i)); p.setXYZ(i, p.getX(i) * k, p.getY(i) * k, p.getZ(i) * k); }
  geo.computeVertexNormals();
  return geo;
}
const arcPts = (r, a0, a1, n) => Array.from({ length: n + 1 }, (_, i) => { const a = a0 + (a1 - a0) * (i / n); return new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r); });

/** The glass skin: the whole ball, and the same ball as a bowl and a lid (for the cut-open view), plus the cytoplasm inside. */
export function membraneGeometry() {
  const { R, wall, rim, floor } = LAYOUT, Ri = R - wall;
  const segs = 160;
  const aO = Math.asin(rim / R), aI = Math.asin(rim / Ri);
  const rimArc = (from, to, up) => { // a round lip joining the outer and inner wall at the cut
    const c = from.clone().add(to).multiplyScalar(0.5), r = from.distanceTo(to) / 2, a0 = Math.atan2(from.y - c.y, from.x - c.x);
    return Array.from({ length: 13 }, (_, i) => { const a = a0 + (up ? 1 : -1) * Math.PI * (i / 12); return new THREE.Vector2(c.x + Math.cos(a) * r, c.y + Math.sin(a) * r); });
  };
  const oRim = new THREE.Vector2(Math.cos(aO) * R, rim), iRim = new THREE.Vector2(Math.cos(aI) * Ri, rim);
  const bowl = [...arcPts(R, -Math.PI / 2, aO, 70), ...rimArc(oRim, iRim, true).slice(1), ...arcPts(Ri, aI, -Math.PI / 2, 70).slice(1)];
  const lid = [...arcPts(R, aO, Math.PI / 2, 40), ...arcPts(Ri, Math.PI / 2, aI, 40), ...rimArc(iRim, oRim, true).slice(1)];
  const full = new THREE.SphereGeometry(R, 160, 110);
  // the cytoplasm: fills the bowl up to a flat surface
  const aF = Math.asin(floor / (Ri - 0.004));
  const fill = [...arcPts(Ri - 0.004, -Math.PI / 2, aF, 60), new THREE.Vector2(0, floor)];
  const mk = (pts) => wobble(new THREE.LatheGeometry(pts, segs));
  return { full: wobble(full), bowl: mk(bowl), lid: mk(lid), fill: mk(fill) };
}

/** The nucleus: a thick shell whose front-left quarter can open, the inner face, and the face of the cut. */
export function nucleusGeometry() {
  const r = LAYOUT.nucleus.r, ri = r * 0.9;
  const outer = new THREE.SphereGeometry(r, 128, 96);
  const inner = new THREE.SphereGeometry(ri, 96, 72);
  // the cut face: half a ring in the x-y plane (x >= 0), turned to lie on each cutting plane
  const pts = [], idx = [], n = 48;
  for (let i = 0; i <= n; i++) { const a = -Math.PI / 2 + Math.PI * (i / n); pts.push(Math.cos(a) * ri, Math.sin(a) * ri, 0, Math.cos(a) * r, Math.sin(a) * r, 0); }
  for (let i = 0; i < n; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
  const face = new THREE.BufferGeometry();
  face.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3)); face.setIndex(idx); face.computeVertexNormals();
  return { outer, inner, face, r, ri, nucleolus: new THREE.SphereGeometry(r * 0.32, 64, 48) };
}

// sample a 2D field (distance, top height) on a grid once, then read it with bilinear filtering: walls are vertical, so the
// expensive part of their distance only depends on x and z.
function field2D(fn, x0, x1, z0, z1, step) {
  const nx = Math.ceil((x1 - x0) / step) + 2, nz = Math.ceil((z1 - z0) / step) + 2;
  const d = new Float32Array(nx * nz), t = new Float32Array(nx * nz);
  for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) { const r = fn(x0 + i * step, z0 + k * step); d[i + k * nx] = r[0]; t[i + k * nx] = r[1]; }
  return (x, z) => {
    const fx = clamp((x - x0) / step, 0, nx - 1.001), fz = clamp((z - z0) / step, 0, nz - 1.001);
    const i = Math.floor(fx), k = Math.floor(fz), u = fx - i, v = fz - k, a = i + k * nx;
    const L = (A) => (A[a] * (1 - u) + A[a + 1] * u) * (1 - v) + (A[a + nx] * (1 - u) + A[a + nx + 1] * u) * v;
    return [L(d), L(t)];
  };
}

/** Rough ER: folded ribbons in rings round the nucleus, dotted with ribosomes. Leaves the front-right open for the Golgi. */
export function erGeometry(seed = 7) {
  const r = rng(seed), F = LAYOUT.floor;
  const rings = [
    { r: 0.405, arcs: [[96, 366]], amp: 0.008, k: 6 },
    { r: 0.495, arcs: [[100, 196], [206, 296], [306, 370]], amp: 0.016, k: 7 },
    { r: 0.585, arcs: [[92, 128], [180, 258], [270, 346]], amp: 0.018, k: 8 },
    { r: 0.67, arcs: [[180, 238], [252, 285]], amp: 0.018, k: 8 },
  ].map((g, i) => ({ ...g, ph: r() * 6.28, i }));
  const half = 0.025, round = 0.024;
  const top = (ring, phi) => 0.07 + 0.022 * Math.sin(phi * 2 + ring.i * 1.7) + 0.006 * Math.sin(phi * 5 + ring.ph);
  const f2 = (x, z) => {
    let best = 9, tp = 0;
    for (const ring of rings) for (const [a0, a1] of ring.arcs) {
      const a = arc2(x, z, 0, 0, ring.r, a0 * D, a1 * D, ring.amp, ring.k, ring.ph);
      if (a.d < best) { best = a.d; tp = top(ring, a.phi); }
    }
    return [best - half, tp];
  };
  const step = 0.012, E = 0.76;
  const F2 = field2D(f2, -E, E, -E, E, step / 2);
  const sdf = (x, y, z) => { const [d2, tp] = F2(x, z); return extrude(d2, y, F - 0.1, tp, round); };
  const walls = meshSDF(sdf, [-E, F - 0.12, -E], [E, 0.14, E], step);

  // ribosomes: little beads along the top and down the sides of each ribbon, above the cytoplasm
  const ribo = [];
  for (const ring of rings) for (const [a0, a1] of ring.arcs) {
    const n = Math.round((a1 - a0) * ring.r * 0.5);
    for (let j = 0; j < n; j++) {
      const phi = (a0 + (a1 - a0) * r()) * D, rad = ring.r + ring.amp * Math.sin(ring.k * phi + ring.ph), tp = top(ring, phi);
      const side = r(), y = side < 0.35 ? tp + 0.002 : F + 0.02 + r() * (tp - F - 0.03);
      const off = side < 0.35 ? (r() - 0.5) * half : (side < 0.67 ? 1 : -1) * (half + 0.004);
      ribo.push(new THREE.Vector3(Math.cos(phi) * (rad + off), y, Math.sin(phi) * (rad + off)));
    }
  }
  // smooth ER: short open tubes standing on the right-hand side
  const tubes = [];
  for (const [phi, rad, h] of [[-8, 0.74, 0.1], [4, 0.79, 0.085], [-20, 0.8, 0.075], [14, 0.72, 0.08], [-30, 0.73, 0.07], [188, 0.75, 0.07], [230, 0.74, 0.065]]) {
    tubes.push({ p: new THREE.Vector3(Math.cos(phi * D) * rad, F, Math.sin(phi * D) * rad), h, r: 0.026 + r() * 0.006, tilt: (r() - 0.5) * 0.3 });
  }
  return { walls, ribo, tubes, rings };
}

/** One short open tube with a rounded lip (smooth ER). */
export function tubeGeometry() {
  const r = 1, t = 0.32, pts = [new THREE.Vector2(r - t / 2, -0.6), new THREE.Vector2(r, -0.6), new THREE.Vector2(r, 0.9)];
  for (let i = 1; i < 12; i++) { const a = (i / 12) * Math.PI; pts.push(new THREE.Vector2(r - t / 2 + Math.cos(a) * t / 2, 0.9 + Math.sin(a) * t / 2)); }
  pts.push(new THREE.Vector2(r - t, 0.9), new THREE.Vector2(r - t, -0.6));
  const g = new THREE.LatheGeometry(pts, 40); g.computeVertexNormals();
  return g;
}

/** Golgi: four curved, swollen-ended cisternae stacked round the nucleus at the front right, with vesicles budding off. */
export function golgiGeometry(seed = 5) {
  const r = rng(seed), F = LAYOUT.floor;
  const sacs = [
    { r: 0.43, a0: 18, a1: 80 }, { r: 0.515, a0: 12, a1: 84 }, { r: 0.6, a0: 16, a1: 80 }, { r: 0.685, a0: 24, a1: 70 },
  ].map((s, i) => ({ ...s, i, ph: r() * 6 }));
  const half = 0.022, round = 0.02;
  const f2 = (x, z) => {
    let best = 9, tp = 0;
    for (const s of sacs) {
      const a = arc2(x, z, 0, 0, s.r, s.a0 * D, s.a1 * D, 0.006, 9, s.ph);
      const swell = 1 + 0.65 * Math.pow(Math.abs(a.t - 0.5) * 2, 6); // the rims of a cisterna swell
      const d = a.d - half * swell;
      if (d < best) { best = d; tp = 0.045 + 0.018 * Math.sin(a.phi * 4 + s.i) + 0.02 * (swell - 1); }
    }
    return [best, tp];
  };
  const step = 0.0095;
  const F2 = field2D(f2, 0, 0.76, -0.02, 0.76, step / 2);
  const walls = meshSDF((x, y, z) => { const [d2, tp] = F2(x, z); return extrude(d2, y, F - 0.12, tp, round); }, [0.0, F - 0.14, -0.02], [0.76, 0.12, 0.76], step);
  const ves = [];
  for (const s of sacs) for (const end of [s.a0 - 7, s.a1 + 7]) {
    if (r() < 0.25) continue;
    const a = end * D, rad = s.r + (r() - 0.5) * 0.02;
    ves.push({ p: new THREE.Vector3(Math.cos(a) * rad, 0.02 + r() * 0.04, Math.sin(a) * rad), s: 0.024 + r() * 0.012 });
  }
  for (let i = 0; i < 5; i++) { const a = (25 + r() * 50) * D, rad = 0.74 + r() * 0.06; ves.push({ p: new THREE.Vector3(Math.cos(a) * rad, -0.02 + r() * 0.05, Math.sin(a) * rad), s: 0.022 + r() * 0.012 }); }
  return { walls, ves };
}

/** A mitochondrion cut open lengthwise: the green outer wall and the cream inside with one meandering fold (the cristae). */
export function mitoGeometry() {
  const hl = 0.16, rr = 0.112, wall = 0.042, cut = 0.045, sq = 0.95;
  const cap = (x, y, z, r) => capsule(x, y / sq, z, -hl, 0, 0, hl, 0, 0, r) * sq;
  const outer = (x, y, z) => {
    const o = cap(x, y, z, rr), hollow = Math.max(o, -cap(x, y, z, rr - wall));
    return smax(hollow, y - cut, 0.012);
  };
  const innerSolid = (x, y, z) => cap(x, y, z, rr - wall * 0.55);
  const cream = (x, y, z) => {
    const floorTop = cut - 0.05;
    const floor = Math.max(innerSolid(x, y, z), y - floorTop);
    // one ribbon that meanders along the length
    const k = 30, A = 0.046, fz = A * Math.sin(x * k), slope = A * k * Math.cos(x * k);
    const d2 = Math.abs(z - fz) / Math.sqrt(1 + slope * slope) - 0.014;
    const fold = extrude(d2, y, -0.12, cut - 0.008, 0.01);
    return Math.max(smin(floor, fold, 0.012), innerSolid(x, y, z));
  };
  const B = [[-0.3, -0.13, -0.13], [0.3, 0.07, 0.13]], step = 0.0058;
  return { shell: meshSDF(outer, B[0], B[1], step), inner: meshSDF(cream, B[0], B[1], step) };
}

/** Loose vesicles in three colours, kept clear of the big organelles. */
export function vesicleSpots() {
  return {
    cream: [[-0.8, 0.04, -0.3, 0.07], [-0.34, -0.03, 0.7, 0.062], [0.36, 0.03, 0.79, 0.05], [-0.15, 0.12, -0.82, 0.04]],
    blue: [[-0.06, 0.04, -0.8, 0.064], [-0.13, -0.02, 0.75, 0.07], [0.82, 0.02, -0.08, 0.03], [0.12, 0.06, -0.86, 0.034]],
    deep: [[-0.42, -0.42, 0.55, 0.06, 0], [0.12, -0.5, 0.62, 0.055, 1], [0.45, -0.38, 0.55, 0.04, 2], [-0.62, -0.32, 0.25, 0.045, 1], [0.3, -0.62, 0.3, 0.05, 0], [-0.15, -0.66, 0.35, 0.04, 2]],
    sage: [[-0.36, 0.03, -0.62, 0.03], [0.22, 0.06, -0.8, 0.03], [-0.8, 0.0, -0.08, 0.028], [0.06, -0.03, 0.8, 0.032], [-0.84, 0.0, 0.12, 0.022]],
  };
}

/** The nucleus with its front-left quarter taken out, as one solid: outer skin, cut faces and inner wall in one mesh.
 *  Vertex colours tell the three apart (outer, the cut, the inside). */
export function nucleusOpenGeometry(colors) {
  const r = LAYOUT.nucleus.r, ri = r * 0.88, phc = 96 * D, th = 118 * D;
  const dir = (p) => [Math.cos(p), Math.sin(p)];
  const [a1x, a1z] = dir(phc + th / 2 - Math.PI / 2), [a2x, a2z] = dir(phc - th / 2 + Math.PI / 2);
  const shell = (x, y, z) => { const l = Math.hypot(x, y, z); return Math.max(l - r, ri - l); };
  const sdf = (x, y, z) => smax(shell(x, y, z), Math.min(x * a1x + z * a1z, x * a2x + z * a2z), 0.012);
  const E = r + 0.02, g = meshSDF(sdf, [-E, -E, -E], [E, E, E], 0.0055);
  const p = g.attributes.position, col = new Float32Array(p.count * 3);
  const cO = new THREE.Color(colors.outer), cI = new THREE.Color(colors.inner), cC = new THREE.Color(colors.cut), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), l = Math.hypot(x, y, z);
    const plane = Math.abs(Math.min(x * a1x + z * a1z, x * a2x + z * a2z));
    if (plane < 0.006 && l > ri + 0.004 && l < r - 0.004) c.copy(cC);
    else c.copy(l < (r + ri) / 2 ? cI : cO);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3));
  return g;
}

/** A patch of rough ER for the close-up: five folded ribbons side by side, ribosomes along their tops and sides. */
export function erPatchGeometry(seed = 31) {
  const r = rng(seed), rows = [-0.38, -0.19, 0, 0.19, 0.38].map((z, i) => ({ z, ph: r() * 6, k: 6 + r() * 2, amp: 0.035 + r() * 0.015, i }));
  const half = 0.03, round = 0.028;
  const wave = (row, x) => row.z + row.amp * Math.sin(x * row.k + row.ph);
  const top = (row, x) => 0.16 + 0.05 * Math.sin(x * 2.2 + row.i) + 0.015 * Math.sin(x * 6 + row.ph);
  const f2 = (x, z) => {
    let best = 9, tp = 0;
    for (const row of rows) {
      const w = wave(row, x), sl = row.amp * row.k * Math.cos(x * row.k + row.ph);
      const ex = Math.max(0, Math.abs(x) - 0.78); // rounded ends
      const d = Math.hypot(Math.abs(z - w) / Math.sqrt(1 + sl * sl), ex) - half;
      if (d < best) { best = d; tp = top(row, x); }
    }
    return [best, tp];
  };
  const step = 0.0135;
  const F2 = field2D(f2, -0.92, 0.92, -0.6, 0.6, step / 2);
  const walls = meshSDF((x, y, z) => { const [d2, tp] = F2(x, z); return extrude(d2, y, -0.3, tp, round); }, [-0.95, -0.32, -0.62], [0.95, 0.26, 0.62], step);
  const ribo = [];
  for (const row of rows) for (let i = 0; i < 46; i++) {
    const x = -0.76 + r() * 1.52, z = wave(row, x), tp = top(row, x), side = r();
    ribo.push(new THREE.Vector3(x, side < 0.4 ? tp + 0.004 : -0.2 + r() * (tp + 0.16), z + (side < 0.4 ? (r() - 0.5) * half : (side < 0.7 ? 1 : -1) * (half + 0.005))));
  }
  return { walls, ribo };
}

/** The cell's nucleus opened like a bowl (the top taken off), so the genes inside can be seen from above.
 *  One solid: outer skin, a rounded lip at the cut, inner skin. Vertex colours tell the outside from the inside. */
export function nucleusBowlGeometry(colors, cutY = 0.3, segs = 128) {
  const r = LAYOUT.nucleus.r, ri = r * 0.9, a1 = Math.asin(cutY), prof = [];
  for (let i = 0; i <= 40; i++) { const a = -Math.PI / 2 + (i / 40) * (a1 + Math.PI / 2); prof.push(new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r)); }
  const top = prof[prof.length - 1], inTop = new THREE.Vector2(Math.cos(a1) * ri, Math.sin(a1) * ri);
  const c = top.clone().add(inTop).multiplyScalar(0.5), lr = top.distanceTo(inTop) / 2, a0 = Math.atan2(top.y - c.y, top.x - c.x);
  for (let i = 1; i <= 10; i++) { const a = a0 + Math.PI * (i / 10); prof.push(new THREE.Vector2(c.x + Math.cos(a) * lr, c.y + Math.sin(a) * lr)); }
  for (let i = 0; i <= 40; i++) { const a = a1 - (i / 40) * (a1 + Math.PI / 2); prof.push(new THREE.Vector2(Math.cos(a) * ri, Math.sin(a) * ri)); }
  const g = new THREE.LatheGeometry(prof, segs), p = g.attributes.position, col = new Float32Array(p.count * 3);
  const cO = new THREE.Color(colors.outer), cI = new THREE.Color(colors.inner), tmp = new THREE.Color();
  for (let i = 0; i < p.count; i++) { const l = Math.hypot(p.getX(i), p.getY(i), p.getZ(i)); tmp.copy(l < (r + ri) / 2 - 0.002 ? cI : cO); col[i * 3] = tmp.r; col[i * 3 + 1] = tmp.g; col[i * 3 + 2] = tmp.b; }
  g.setAttribute("color", new THREE.BufferAttribute(col, 3)); g.computeVertexNormals();
  return g;
}

/** The 24 nuclear chromosomes as strands coiled inside the nucleus, each in its own region (chromosomes really do keep to territories).
 *  A strand's length follows its chromosome's size. A gene sits on its strand at its place along the chromosome: curve.getPointAt(t).
 *  Schematic: real chromosomes are not drawn as separate tubes; this is an honest picture of "inside the nucleus, on its chromosome". */
export function chromosomeStrands(lengths, cutY = 0.3, seed = 5) {
  const r = rng(seed), R = LAYOUT.nucleus.r, maxLen = Math.max(...lengths), curves = [];
  const limit = 0.8 * R, top = (cutY - 0.12) * R;
  lengths.forEach((len, k) => {
    // territory centre: spread over a sphere shell by the golden angle, kept below the cut
    const y = 1 - (k + 0.5) / lengths.length * 1.7, rad = Math.sqrt(Math.max(0, 1 - y * y)), th = k * Math.PI * (3 - Math.sqrt(5));
    const c = new THREE.Vector3(Math.cos(th) * rad, y, Math.sin(th) * rad).multiplyScalar(0.4 * R); c.y = Math.min(c.y, top - 0.04 * R);
    const pts = [], n = 16, L = (0.9 + 1.5 * (len / maxLen)) * R, step = L / n;
    const p = c.clone(), d = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize();
    for (let i = 0; i < n; i++) {
      pts.push(p.clone());
      d.add(new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).multiplyScalar(1.1)).normalize(); p.addScaledVector(d, step);
      const l = p.length(); if (l > limit) { p.multiplyScalar(limit / l); d.reflect(p.clone().normalize()); }
      if (p.y > top) { p.y = top; d.y = -Math.abs(d.y); }
      if (Math.hypot(p.x, p.z) < 0.18 * R && p.y > -0.5 * R && p.y < 0.0) p.x += 0.1 * R; // keep clear of the nucleolus at the centre
    }
    curves.push(new THREE.CatmullRomCurve3(pts, false, "centripetal"));
  });
  const tubes = curves.map((cv, k) => { const g = new THREE.TubeGeometry(cv, 90, 0.0045 + 0.0035 * (lengths[k] / maxLen), 6); const col = new THREE.Color().setHSL(0.64, 0.38, 0.62 + 0.1 * ((k * 7) % 5) / 4); const a = new Float32Array(g.attributes.position.count * 3); for (let i = 0; i < a.length; i += 3) { a[i] = col.r; a[i + 1] = col.g; a[i + 2] = col.b; } g.setAttribute("color", new THREE.BufferAttribute(a, 3)); return g; });
  return { curves, geometry: mergeGeometries(tubes) };
}
