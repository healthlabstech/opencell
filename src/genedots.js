// Gene dots: every gene the model predicts to turn up or down becomes one small bead on the part of the cell where its protein works.
// Coral = turned up, teal = turned down. A bead's size follows the gene's place in the model's ranking (most changed first).
// Positions are fixed per gene (a hash picks a slot on the right organelle), so the same gene lands in the same spot in every run
// and two treatments can be compared by eye. Parts that hold clearly more changed genes than chance are tinted gently.
import * as THREE from "three";
import { MeshSurfaceSampler } from "three/examples/jsm/math/MeshSurfaceSampler.js";
import { COMPARTMENTS, CID, locate, analyzeRun, standouts, genomePos, genomeSummary } from "./locations.js";

const UP = new THREE.Color("#D4574E"), DOWN = new THREE.Color("#1F8A7A");
const ease = (t) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
function hash(str) { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

export class GeneDots {
  /** refs: { cell, floor, ER, golgi, mitoMeshes:[Mesh], nucleus: Mesh, vesicles:[{p,s}], tint:{ [compId]: Material[] } } */
  constructor(refs) {
    this.refs = refs; this.items = new Map(); this.analysis = null; this.table = null;
    const MAX = 1200;
    this.mesh = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 7), new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0, envMapIntensity: 0.7 }), MAX);
    this.mesh.count = 0; this.mesh.frustumCulled = false; this.mesh.userData.dots = true; this.mesh.userData.noCast = true;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.material.userData.layer = null;
    refs.cell.add(this.mesh);
    this.pools = null;
    this.show = { cur: 0, target: 1 };
    this.born = []; this.t0 = 0; this.tintCur = {}; this.tintTarget = {}; this.base = new Map();
    this._M = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._S = new THREE.Vector3(); this.animating = false;
  }

  // ---- candidate spots on each part, sampled once from the real meshes ----
  buildPools() {
    if (this.pools) return;
    const { cell, floor } = this.refs, r = rng(11), inv = new THREE.Matrix4(), m = new THREE.Matrix4(), nm = new THREE.Matrix3();
    cell.updateMatrixWorld(true); inv.copy(cell.matrixWorld).invert();
    const fromMesh = (mesh, n, filter) => {
      const out = [], s = new MeshSurfaceSampler(mesh).setRandomGenerator(r).build(), p = new THREE.Vector3(), nrm = new THREE.Vector3();
      m.multiplyMatrices(inv, mesh.matrixWorld); nm.getNormalMatrix(m);
      for (let tries = 0; out.length < n && tries < n * 12; tries++) {
        s.sample(p, nrm); const P = p.clone().applyMatrix4(m), N = nrm.clone().applyMatrix3(nm).normalize();
        if (!filter || filter(P, N)) out.push({ p: P, n: N });
      }
      return out;
    };
    const P = {};
    const nc = new THREE.Vector3().setFromMatrixPosition(this.refs.nucRoot.matrix);
    P.nucleus = fromMesh(this.refs.nucleus, 1000, (p, n) => n.y > -0.2 && p.distanceTo(nc) > 0.95 * 0.34);
    P.er = fromMesh(this.refs.ER, 700, (p, n) => n.y > 0.15);
    P.golgi = fromMesh(this.refs.golgi, 500, (p, n) => n.y > -0.1);
    P.mito = this.refs.mitoMeshes.flatMap((mm) => fromMesh(mm, 260));
    // loose vesicles: points on the surfaces of the spheres
    P.vesicles = [];
    for (const v of this.refs.vesicles) for (let i = 0; i < 40; i++) { const d = new THREE.Vector3(r() * 2 - 1, r() * 1.4 - 0.2, r() * 2 - 1).normalize(); P.vesicles.push({ p: v.p.clone().addScaledVector(d, v.s), n: d }); }
    // the glass wall, seen from inside, and the cortex just inside it
    const ring = (rMin, rMax, yMin, yMax, n) => Array.from({ length: n }, () => {
      const a = r() * Math.PI * 2, y = yMin + r() * (yMax - yMin), rad = rMin + r() * (rMax - rMin);
      const ringR = Math.sqrt(Math.max(0.0001, rad * rad - y * y)); // a point on the sphere shell of radius rad, at height y
      return { p: new THREE.Vector3(Math.cos(a) * ringR, y, Math.sin(a) * ringR), n: new THREE.Vector3(-Math.cos(a) * ringR, -y, -Math.sin(a) * ringR).normalize() };
    });
    P.surface = ring(0.925, 0.935, floor - 0.62, floor - 0.02, 700);
    P.cytoskeleton = ring(0.87, 0.9, floor - 0.3, floor + 0.0, 300);
    // cytosol: the open floor of the cytoplasm, clear of the organelles
    P.cytosol = [];
    const mitos = this.refs.mitoMeshes.map((x) => new THREE.Vector3().setFromMatrixPosition(new THREE.Matrix4().multiplyMatrices(inv, x.matrixWorld)));
    for (let tries = 0; P.cytosol.length < 700 && tries < 9000; tries++) {
      const a = r() * Math.PI * 2, rad = 0.72 + r() * 0.17, p = new THREE.Vector3(Math.cos(a) * rad, floor + 0.01, Math.sin(a) * rad);
      const deg = ((a * 180) / Math.PI + 360) % 360;
      if (deg > 2 && deg < 96 && rad < 0.82) continue; // the Golgi's sector
      if (mitos.some((q) => Math.hypot(q.x - p.x, q.z - p.z) < 0.3)) continue;
      P.cytosol.push({ p, n: new THREE.Vector3(0, 1, 0) });
    }
    this.pools = P;
  }

  /** Place the genes. up and down are names in ranked order. Returns the analysis (counts per part, what stands out, what has no location). */
  set(table, up, down, now = 0, mode = "genes", dataset) {
    this.table = table; this.mode = mode; this.buildPools();
    const a = mode === "genes" ? { genome: genomeSummary(table, up, down), placed: 0, total: 0 } : analyzeRun(table, up, down, dataset); this.analysis = a;
    if (mode === "genes") { const g = a.genome; a.placed = g.nuclear + g.mt; a.total = a.placed + g.none; }
    const used = {}; this.items.clear();
    const M = new THREE.Matrix4(), q = new THREE.Quaternion(), S = new THREE.Vector3();
    let i = 0; this.born = []; this.sizes = [];
    for (const [dir, genes, col] of [["up", up || [], UP], ["down", down || [], DOWN]]) {
      const total = genes.length || 1;
      genes.forEach((gene, rank) => {
        if (i >= this.mesh.instanceMatrix.count) return;
        const strength = Math.pow(1 - rank / total, 0.8), size = (0.006 + 0.0115 * strength) * (mode === "genes" ? 1.25 : 1);
        let id, pos, loc = null, gp = null;
        if (mode === "genes") {
          // the gene itself is DNA: it sits in the nucleus on its chromosome, at its place along it. Genes on mitochondrial DNA sit in the mitochondria.
          gp = genomePos(table, gene); if (!gp) return;
          if (gp.mt) { id = "mito"; const pool = this.pools.mito, u = (used.mito ||= new Set()); let k = hash(gene) % pool.length, t = 0; while (u.has(k) && t++ < pool.length) k = (k + 7919) % pool.length; u.add(k); pos = pool[k].p.clone().addScaledVector(pool[k].n, size * 0.55); }
          else { id = "nucleus"; pos = this.refs.curves[gp.index].getPointAt(Math.min(0.999, Math.max(0.001, gp.t))).clone().applyMatrix4(this.refs.nucRoot.matrix); }
          loc = locate(table, gene);
        } else {
          loc = locate(table, gene); if (!loc) return;
          id = COMPARTMENTS[loc.main].id; const pool = this.pools[id]; if (!pool?.length) return;
          const u = (used[id] ||= new Set()); let k = hash(gene) % pool.length, tries = 0;
          while (u.has(k) && tries++ < pool.length) k = (k + 7919) % pool.length;
          u.add(k); const spot = pool[k]; pos = spot.p.clone().addScaledVector(spot.n, size * 0.55);
        }
        this.items.set(gene, { i, id, pos, dir, rank, size, loc, gp });
        this.mesh.setColorAt(i, col);
        this.sizes.push(size); this.born.push(now + 0.15 + (i % 97) * 0.012 + CID[id] * 0.04);
        M.compose(pos, q, S.setScalar(0.0001)); this.mesh.setMatrixAt(i, M);
        i++;
      });
    }
    this._settled = false; this._settleAt = 0;
    this.mesh.count = i; this.mesh.instanceMatrix.needsUpdate = true; if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    if (mode === "proteins") this.tintFrom(a); else this.tintTarget = {};
    return a;
  }
  clear() { this.mesh.count = 0; this.items.clear(); this.analysis = null; this.tintTarget = {}; }

  has(gene) { return this.items.has(gene); }
  /** cell-local position of a gene's dot */
  localPos(gene) { return this.items.get(gene)?.pos || null; }
  info(gene) { return this.items.get(gene) || null; }
  geneAt(instanceId) { for (const [g, it] of this.items) if (it.i === instanceId) return g; return null; }

  // ---- tint the parts that stand out ----
  tintFrom(a) {
    this.tintTarget = {};
    for (const s of standouts(a)) {
      const k = Math.min(1, (s.fold - 1.4) / 3.2);
      this.tintTarget[s.id] = { col: s.dir === "up" ? UP : DOWN, k: 0.1 + 0.16 * k };
    }
  }
  update(dt, t, visible) {
    // grow in, one after another; hidden in the "Before" phase
    this.show.target = visible ? 1 : 0; this.show.cur += (this.show.target - this.show.cur) * Math.min(1, dt * 6);
    const M = this._M, q = this._q, S = this._S;
    let moving = this.show.cur > 0.002 && this.show.cur < 0.998;
    // growing in, or fading with the Before/After switch; once every dot is full size and showing, there is nothing to do
    if (this.show.cur < 0.999 || !this._settled || t < this._settleAt) {
      for (const it of this.items.values()) {
        const g = ease((t - this.born[it.i]) / 0.55) * this.show.cur;
        if (g < 1) moving = true;
        M.compose(it.pos, q, S.setScalar(Math.max(0.0001, it.size * g))); this.mesh.setMatrixAt(it.i, M);
      }
      this._settled = !moving && this.show.cur > 0.998;
      if (!this._settled) this._settleAt = 0;
    }
    this.animating = moving;
    if (moving || this._last !== this.mesh.count) { this.mesh.instanceMatrix.needsUpdate = true; this._last = this.mesh.count; }
    this.mesh.visible = this.mesh.count > 0 && this.show.cur > 0.002;
    // tint
    const mats = this.refs.tint;
    for (const id of Object.keys(mats)) {
      const want = this.tintTarget[id] && visible ? this.tintTarget[id] : null, cur = (this.tintCur[id] ||= { k: 0, col: new THREE.Color("#ffffff") });
      if (want) cur.col.copy(want.col);
      cur.k += ((want ? want.k : 0) - cur.k) * Math.min(1, dt * 3);
      for (const m of mats[id]) {
        if (!this.base.has(m)) this.base.set(m, m.color.clone());
        m.color.copy(this.base.get(m)).lerp(cur.col, cur.k);
      }
    }
  }
}

/** A gene's place in words, for captions and the gene card. */
export function placeText(loc) {
  if (!loc) return null;
  const main = COMPARTMENTS[loc.main].short, rest = loc.others.map((i) => COMPARTMENTS[i].short);
  return { main, rest, source: loc.source, reliability: loc.reliability };
}
