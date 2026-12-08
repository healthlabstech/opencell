import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

// Geometry for the organelles, modelled on the design renders: soft, thick, matte clay shapes.
// Every builder returns plain geometry in a local frame. Nothing here touches materials or the scene.

const TAU = Math.PI * 2;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

/**
 * A thick sheet: the surface fn(u, v) -> Vector3 (u and v in 0..1), pushed out by thick/2 on both sides and closed at the edges.
 * Top, bottom and edge vertices are shared, so the edge comes out rounded and soft instead of cut square.
 */
export function slab(fn, nu, nv, thick) {
  const W = nv + 1, off = (nu + 1) * W, pos = [], idx = [], e = 1e-3;
  const top = [], bot = [];
  for (let i = 0; i <= nu; i++) {
    for (let j = 0; j <= nv; j++) {
      const u = i / nu, v = j / nv, p = fn(u, v);
      const pu = fn(Math.min(1, u + e), v).sub(fn(Math.max(0, u - e), v));
      const pv = fn(u, Math.min(1, v + e)).sub(fn(u, Math.max(0, v - e)));
      const n = pu.cross(pv).normalize();
      top.push(p.clone().addScaledVector(n, thick / 2));
      bot.push(p.clone().addScaledVector(n, -thick / 2));
    }
  }
  for (const p of top) pos.push(p.x, p.y, p.z);
  for (const p of bot) pos.push(p.x, p.y, p.z);
  const T = (i, j) => i * W + j, B = (i, j) => off + i * W + j;
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
    idx.push(T(i, j), T(i + 1, j), T(i, j + 1), T(i + 1, j), T(i + 1, j + 1), T(i, j + 1));
    idx.push(B(i, j), B(i, j + 1), B(i + 1, j), B(i + 1, j), B(i, j + 1), B(i + 1, j + 1));
  }
  for (let j = 0; j < nv; j++) {
    idx.push(T(0, j), T(0, j + 1), B(0, j), T(0, j + 1), B(0, j + 1), B(0, j));
    idx.push(T(nu, j), B(nu, j), T(nu, j + 1), T(nu, j + 1), B(nu, j), B(nu, j + 1));
  }
  for (let i = 0; i < nu; i++) {
    idx.push(T(i, nv), T(i + 1, nv), B(i, nv), T(i + 1, nv), B(i + 1, nv), B(i, nv));
    idx.push(T(i, 0), B(i, 0), T(i + 1, 0), T(i + 1, 0), B(i, 0), B(i + 1, 0));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

const tube = (pts, rad, seg = 24, radial = 6, closed = false) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, closed), seg, rad, radial, closed);
const strip = (g) => g;

/**
 * Rough ER: stacked, pleated sheets that wrap round the nucleus, dotted with ribosomes.
 * `d` is the direction (from the nucleus centre) the stack faces. Returns the sheet geometry, ribosome positions and small tubes.
 */
export function erStack(R, d, seed = 31) {
  const r = rng(seed), dir = d.clone().normalize();
  const t1 = V(0, 1, 0).cross(dir).normalize(), t2 = dir.clone().cross(t1).normalize();
  const geos = [], ribo = [];
  const N = 6;
  for (let k = 0; k < N; k++) {
    const rk = R + 0.055 + k * 0.058, A = 2.2 - k * 0.2 + (r() - 0.5) * 0.3, B = 1.0 - k * 0.04 + (r() - 0.5) * 0.3;
    const shift = (r() - 0.5) * 0.55, ph = r() * TAU, fr = 5 + Math.floor(r() * 4), amp = 0.016 + r() * 0.012;
    const fn = (u, v) => {
      const a = (u - 0.5) * A * (0.86 + 0.14 * Math.sin(v * Math.PI * 3 + ph)), b = (v - 0.5) * B * (0.88 + 0.12 * Math.sin(u * Math.PI * 4 + ph * 2)) + shift;
      const ruffle = amp * Math.sin(a * fr + ph) * (0.6 + 0.4 * Math.sin(b * 2.2 + k));
      const edge = 0.04 * Math.pow(Math.abs(v - 0.5) * 2, 5) * (k % 2 ? 1 : -1); // the long edges curl a little
      const rad = rk + ruffle + edge;
      const dd = dir.clone().multiplyScalar(Math.cos(a) * Math.cos(b)).addScaledVector(t1, Math.sin(a) * Math.cos(b)).addScaledVector(t2, Math.sin(b));
      return dd.normalize().multiplyScalar(rad);
    };
    geos.push(strip(slab(fn, 54, 22, 0.02)));
    const n = 30 + Math.floor(r() * 10);
    for (let i = 0; i < n; i++) {
      const u = 0.06 + r() * 0.88, v = 0.08 + r() * 0.84, p = fn(u, v), nrm = p.clone().normalize();
      ribo.push(p.addScaledVector(nrm, 0.0125));
    }
  }
  // a few short open tubes at the edge of the stack, like the loose ER tubules in the renders
  const tubes = [];
  for (let i = 0; i < 5; i++) {
    const a = (r() - 0.5) * 2.2, b = (r() - 0.5) * 1.6, rad = R + 0.5 + r() * 0.16;
    const p = dir.clone().multiplyScalar(Math.cos(a) * Math.cos(b)).addScaledVector(t1, Math.sin(a) * Math.cos(b)).addScaledVector(t2, Math.sin(b)).multiplyScalar(rad);
    tubes.push({ p, n: p.clone().normalize(), r: 0.022 + r() * 0.012, h: 0.05 + r() * 0.05 });
  }
  return { geo: mergeGeometries(geos, false), ribo, tubes };
}

/**
 * Golgi: a stack of curved, ruffled cisternae. Concave side toward -x, stack grows toward +x.
 * Small round vesicles bud off the outer face. Roughly 0.5 across.
 */
export function golgi(seed = 8) {
  const r = rng(seed), geos = [], ves = [];
  const N = 6, cx = -0.34, phi = 0.92;
  for (let i = 0; i < N; i++) {
    const rho = 0.17 + i * 0.042, hh = 0.1 - Math.abs(i - 2) * 0.006, ph = r() * TAU, fr = 9 + Math.floor(r() * 4), amp = 0.007 + r() * 0.006;
    const fn = (u, v) => {
      const th = (u - 0.5) * 2 * phi, taper = 0.78 + 0.22 * Math.cos(th / phi * 1.2);
      const y = (v - 0.5) * 2 * hh * taper + 0.018 * (th / phi) * (th / phi) * 1.6 - 0.012;
      const rr = rho + amp * Math.sin(th * fr + ph + v * 3) * (0.5 + 0.5 * Math.abs(v - 0.5) * 2);
      return V(cx + Math.cos(th) * rr, y, Math.sin(th) * rr);
    };
    geos.push(strip(slab(fn, 36, 14, 0.026)));
    // the outer layers shed vesicles
    if (i >= N - 2) for (let k = 0; k < 4; k++) {
      const th = (r() * 2 - 1) * phi * 0.95, rr = rho + 0.045 + r() * 0.04;
      ves.push({ p: V(cx + Math.cos(th) * rr, (r() - 0.5) * 0.14, Math.sin(th) * rr), s: 0.022 + r() * 0.02 });
    }
  }
  return { geo: mergeGeometries(geos, false), ves, centre: V(cx + 0.28, 0, 0) };
}

/**
 * Mitochondrion, cut open lengthwise like the renders: a thick outer wall, a cream matrix and folded cristae.
 * The cut faces +y. Half-length 0.2, half-width 0.085.
 */
export function mito() {
  const a = 0.2, b = 0.088, c = 0.07, wall = 0.02;
  const lower = (sa, sb, sc) => { const g = new THREE.SphereGeometry(1, 48, 18, 0, TAU, Math.PI / 2, Math.PI / 2); g.scale(sa, sc, sb); return g; };
  const shell = lower(a, b, c);
  const inner = lower(a - wall, b - wall, c - wall * 0.95);
  const ell = (sa, sb, y, n = 64) => { const p = []; for (let i = 0; i < n; i++) { const t = (i / n) * TAU; p.push(V(Math.cos(t) * sa, y, Math.sin(t) * sb)); } return p; };
  const rim = tube(ell(a - wall * 0.5, b - wall * 0.5, 0), wall * 0.62, 96, 10, true);
  // cristae: ridges that run across the matrix and fold back on themselves
  const ai = a - wall, bi = b - wall, ci = c - wall * 0.95;
  const floor = (x, z) => -ci * Math.sqrt(Math.max(0, 1 - (x / ai) ** 2 - (z / bi) ** 2));
  const cr = [], n = 9;
  for (let i = 0; i < n; i++) {
    const x0 = -ai * 0.78 + (i / (n - 1)) * ai * 1.56, zmax = bi * Math.sqrt(Math.max(0.05, 1 - (x0 / ai) ** 2)) * 0.86;
    const z0 = i % 2 ? -zmax : -zmax * 0.5, z1 = i % 2 ? zmax * 0.5 : zmax;
    const pts = [];
    for (let k = 0; k <= 14; k++) {
      const s = k / 14, z = z0 + (z1 - z0) * s, x = x0 + 0.011 * Math.sin(s * Math.PI * 2.2 + i);
      pts.push(V(x, floor(x, z) + 0.011 + 0.005 * Math.sin(s * Math.PI * 2.2 + i), z));
    }
    cr.push(tube(pts, 0.0085, 30, 6));
  }
  const cristae = mergeGeometries(cr.map((g) => { g.deleteAttribute("uv"); return g; }), false);
  [shell, inner, rim].forEach((g) => g.deleteAttribute("uv"));
  return { shell, inner, rim, cristae, ai, bi };
}

/** A little ring of ribosome-sized beads is cheap; this gives one shared sphere and a way to place many. */
export function placeInstances(mesh, items) {
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  items.forEach((it, i) => { m.compose(it.p, it.q || q.identity(), s.setScalar(it.s ?? 1)); mesh.setMatrixAt(i, m); });
  mesh.instanceMatrix.needsUpdate = true;
}
