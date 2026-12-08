import * as THREE from "three";
import { P } from "./palette.js";
import { clay } from "./clay.js";
import { buildNucleusBowl } from "./nucleusbowl.js";
import { mitoGeometry, erPatchGeometry, golgiGeometry } from "./cellmodel.js";

// Purpose-built models for dissecting one part at a time, in the same matte clay as the whole cell. Each fits in a unit sphere
// at the origin, so the same lights and camera work for all of them. Sizes in the labels are textbook values.
const TAU = Math.PI * 2;
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }
const V = (x, y, z) => new THREE.Vector3(x, y, z);

export function buildDetails(host) {
  const root = new THREE.Group();
  const parts = {};
  // the same clay as the cell; glossy settings from the old models are ignored
  const phys = (color, o = {}) => { const { clearcoat, clearcoatRoughness, roughness, ...rest } = o; return clay(color, { side: THREE.DoubleSide, ...rest }); };
  const reg = (mat, part) => host.register("detail", mat, { part });
  const add = (id, group, pins, cuttable) => { group.visible = false; parts[id] = { group, pins, cuttable }; root.add(group); };
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s1 = new THREE.Vector3(1, 1, 1), Y = V(0, 1, 0);

  // ---------- mitochondrion: cut open lengthwise, thick green wall, cream inside with the folded cristae ----------
  {
    const g = new THREE.Group();
    const M = mitoGeometry(), k = 3.3;
    g.add(new THREE.Mesh(M.shell, reg(phys(P.mito, { lump: 0.003 }), "mito")), new THREE.Mesh(M.inner, reg(phys(P.mitoMatrix, { grain: 0.0025 }), "mito")));
    g.scale.setScalar(k); g.rotation.set(0.55, 0.45, 0);
    const at = (x, y, z) => V(x, y, z).multiplyScalar(k).applyEuler(g.rotation);
    add("mito", g, [
      { text: "Outer membrane", pos: at(-0.2, -0.02, 0.09) },
      { text: "Cristae: folds that make ATP", pos: at(0.0, 0.0, 0.04) },
      { text: "Matrix", pos: at(0.12, -0.015, -0.06) },
    ], false);
  }

  // ---------- protein factory (rough ER): folded ribbons dotted with ribosomes ----------
  {
    const g = new THREE.Group();
    const E = erPatchGeometry();
    g.add(new THREE.Mesh(E.walls, reg(phys(P.er, { grain: 0.0009, lump: 0.0008 }), "er")));
    const rib = new THREE.InstancedMesh(new THREE.SphereGeometry(0.016, 12, 10), reg(phys(P.ribo, { grain: 0, side: THREE.FrontSide }), "er"), E.ribo.length);
    E.ribo.forEach((p, i) => { m4.compose(p, q.identity(), s1); rib.setMatrixAt(i, m4); });
    g.add(rib);
    g.rotation.set(0.35, -0.4, 0); g.scale.setScalar(1.15);
    const riboPos = E.ribo[12].clone().applyEuler(g.rotation).multiplyScalar(1.15);
    add("er", g, [
      { text: "Ribosomes: they build proteins", pos: riboPos },
      { text: "Folded sheets", pos: V(-0.55, 0.1, 0.0).applyEuler(g.rotation).multiplyScalar(1.15) },
    ], false);
  }

  // ---------- Golgi: a stack of curved, swollen-ended sacs, vesicles leaving ----------
  {
    const g = new THREE.Group();
    const G = golgiGeometry(), inner = new THREE.Group();
    inner.add(new THREE.Mesh(G.walls, reg(phys(P.golgi, { lump: 0.003 }), "golgi")));
    const vs = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 24, 18), reg(phys(P.vesSage, { scale: 0.03, side: THREE.FrontSide }), "golgi"), G.ves.length);
    G.ves.forEach((v, i) => { m4.compose(v.p, q.identity(), s1.clone().setScalar(v.s)); vs.setMatrixAt(i, m4); });
    inner.add(vs);
    const c = new THREE.Vector3(0.4, -0.05, 0.4), k = 2.5;
    inner.position.copy(c).multiplyScalar(-k); inner.scale.setScalar(k);
    g.add(inner); g.rotation.set(0.6, 0.4, 0);
    add("golgi", g, [
      { text: "Stacked sacs", pos: V(-0.3, 0.2, 0.25).applyEuler(g.rotation) },
      { text: "Vesicles: packages leaving", pos: V(0.55, 0.05, -0.35).applyEuler(g.rotation) },
    ], false);
  }

  // ---------- lysosome: acid bag of enzymes ----------
  {
    const g = new THREE.Group();
    const mem = reg(phys(P.lyso, { roughness: 0.35, clearcoat: 0.6 }), "lyso"), fill = reg(new THREE.MeshStandardMaterial({ color: P.lysoFill, roughness: 0.9, side: THREE.BackSide }), "lyso");
    const enz = reg(phys(P.lysoEnz, { roughness: 0.35, side: THREE.FrontSide }), "lyso");
    g.add(new THREE.Mesh(new THREE.SphereGeometry(0.86, 64, 48), mem), new THREE.Mesh(new THREE.SphereGeometry(0.845, 48, 36), fill));
    const r = rng(5), n = 70, e = new THREE.InstancedMesh(new THREE.SphereGeometry(0.055, 14, 10), enz, n);
    for (let i = 0; i < n; i++) { const d = V(r() - 0.5, r() - 0.5, r() - 0.5).normalize().multiplyScalar(0.15 + r() * 0.55); m4.compose(d, q.identity(), s1.clone().setScalar(0.7 + r() * 0.7)); e.setMatrixAt(i, m4); }
    g.add(e);
    add("lyso", g, [
      { text: "Membrane", pos: V(-0.6, 0.55, 0.45) },
      { text: "Enzymes that break things down", pos: V(-0.2, -0.15, 0.1) },
      { text: "Acid inside, about pH 4.5 to 5", pos: V(-0.5, -0.55, 0.3) },
    ], true);
  }

  // ---------- nucleus: opened like a bowl: envelope, pore complexes, nucleolus, packed chromatin ----------
  {
    const B = buildNucleusBowl((color, o, part) => reg(phys(color, o), part), { seed: 12 });
    const g = B.group;
    g.scale.setScalar(1.05); g.position.y = 0.25; g.rotation.y = 0.35;
    const at = (v) => v.clone().multiplyScalar(1.05).applyEuler(g.rotation).add(g.position);
    add("nucleus", g, [
      { text: "Envelope: two membranes", pos: at(B.at.envelope) },
      { text: "Pore: a gate for messages, about 100 nm", pos: at(B.at.pore) },
      { text: "Nucleolus", pos: at(B.at.nucleolus) },
      { text: "Chromatin: DNA, packed tight", pos: at(B.at.chromatin) },
    ], false);
  }

  // ---------- DNA: double helix with one gene lit ----------
  {
    const g = new THREE.Group();
    const A = reg(phys(P.dna, { roughness: 0.4, side: THREE.FrontSide }), "dna"), B = reg(phys(P.dnaB, { roughness: 0.4, side: THREE.FrontSide }), "dna");
    const hot = reg(phys(P.accent, { roughness: 0.35, side: THREE.FrontSide, emissive: P.accent, emissiveIntensity: 0.35 }), "dna");
    const turns = 4.2, H = 2.5, R = 0.27;
    const at = (t, ph) => V(Math.cos(t * TAU * turns + ph) * R, (t - 0.5) * H, Math.sin(t * TAU * turns + ph) * R);
    const tube = (ph, t0, t1, rad, mat) => { const pts = []; for (let i = 0; i <= 160; i++) pts.push(at(t0 + (t1 - t0) * (i / 160), ph)); g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 320, rad, 10), mat)); };
    const g0 = 0.56, g1 = 0.76;
    tube(0, 0, g0, 0.04, A); tube(0, g0, g1, 0.052, hot); tube(0, g1, 1, 0.04, A);
    tube(Math.PI, 0, g0, 0.04, B); tube(Math.PI, g0, g1, 0.052, hot); tube(Math.PI, g1, 1, 0.04, B);
    const n = 46, rung = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.02, 0.02, 1, 8), phys("#FFFFFF", { side: THREE.FrontSide }), n);
    reg(rung.material, "dna"); const col = new THREE.Color();
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n, a = at(t, 0), b = at(t, Math.PI), mid = a.clone().add(b).multiplyScalar(0.5), d = b.clone().sub(a);
      q.setFromUnitVectors(Y, d.clone().normalize()); m4.compose(mid, q, V(1, d.length(), 1)); rung.setMatrixAt(i, m4);
      rung.setColorAt(i, col.set(P.bases[(i * 3 + (i >> 2)) % 4]));
    }
    g.add(rung);
    g.rotation.z = 0.3;
    const gp = at((g0 + g1) / 2, 0).applyEuler(g.rotation);
    add("dna", g, [
      { text: "Backbone", pos: at(0.28, 0).applyEuler(g.rotation) },
      { text: "Base pairs: A with T, C with G", pos: at(0.9, Math.PI / 2).multiplyScalar(0.3).applyEuler(g.rotation) },
      { text: "A gene: one stretch of DNA", pos: gp },
    ], false);
  }

  // ---------- cell surface: the double layer and a marker ----------
  {
    const g = new THREE.Group();
    const head = reg(phys(P.head, { roughness: 0.35, side: THREE.FrontSide }), "membrane"), tail = reg(phys(P.tail, { roughness: 0.55, side: THREE.FrontSide }), "membrane");
    const prot = reg(phys(P.accent, { roughness: 0.3, clearcoat: 0.8, side: THREE.FrontSide, emissive: P.accent, emissiveIntensity: 0.2 }), "marker");
    const grey = reg(phys("#9AA3B2", { roughness: 0.4, side: THREE.FrontSide }), "membrane");
    const cols = 24, rows = 22, step = 0.078, r = rng(3), n = cols * rows * 2;
    const hI = new THREE.InstancedMesh(new THREE.SphereGeometry(0.04, 16, 12), head, n), tI = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.011, 0.011, 0.1, 6), tail, n * 2);
    const holes = [V(-0.35, 0, -0.1), V(0.4, 0, 0.25), V(0.0, 0, -0.55)];
    let hi = 0, ti = 0;
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      const x = (i - cols / 2 + 0.5) * step + (r() - 0.5) * 0.02, z = (j - rows / 2 + 0.5) * step + (r() - 0.5) * 0.02;
      if (holes.some((h) => Math.hypot(h.x - x, h.z - z) < 0.1)) continue;
      for (const s of [1, -1]) {
        const y = s * 0.12; m4.compose(V(x, y, z), q.identity(), s1); hI.setMatrixAt(hi++, m4);
        for (const dx of [-0.018, 0.018]) { m4.compose(V(x + dx, s * 0.055, z), q.identity(), s1); tI.setMatrixAt(ti++, m4); }
      }
    }
    hI.count = hi; tI.count = ti; g.add(hI, tI);
    const receptor = (x, z, mat, big) => {
      const c = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.06, 0.62, 18), mat); c.position.set(x, 0.1, z);
      const top = new THREE.Mesh(new THREE.SphereGeometry(big ? 0.13 : 0.1, 24, 18), mat); top.position.set(x, 0.5, z);
      const l = new THREE.Mesh(new THREE.SphereGeometry(0.07, 16, 12), mat); l.position.set(x + 0.1, 0.42, z); const rr = l.clone(); rr.position.x = x - 0.1;
      g.add(c, top, l, rr);
    };
    receptor(holes[0].x, holes[0].z, prot, true); receptor(holes[1].x, holes[1].z, prot, true); receptor(holes[2].x, holes[2].z, grey, false);
    g.position.y = -0.1;
    add("membrane", g, [
      { text: "Marker protein: what CAR T cells grab", pos: V(-0.35, 0.5, -0.1).add(V(0, -0.1, 0)) },
      { text: "Heads face the water", pos: V(0.1, 0.0, 0.7) },
      { text: "Tails face each other. About 7 to 10 nm thick", pos: V(0.62, -0.1, 0.62) },
    ], false);
  }

  return { root, parts };
}
