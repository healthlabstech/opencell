// The nucleus opened like a bowl, for the close-ups (the gene magnifier and the "Nucleus" part view). The top half is taken off, so you
// look down into a thick two-skinned envelope with pore complexes on its rim, coiled chromatin filling it, and a cream nucleolus.
// Everything sits in a unit sphere at the origin, y up. `mat(color, opts, part)` makes (and registers) each material.
import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { P } from "./palette.js";

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

export function buildNucleusBowl(mat, { seed = 21, worms = 120 } = {}) {
  const g = new THREE.Group(), r = rng(seed), Y = new THREE.Vector3(0, 1, 0);
  const R = 1, Ri = 0.87;
  // the envelope: outer skin, inner skin and a rounded lip where they meet at the cut
  const prof = [];
  for (let i = 0; i <= 48; i++) { const a = -Math.PI / 2 + (i / 48) * (Math.PI / 2); prof.push(new THREE.Vector2(Math.cos(a) * R, Math.sin(a) * R)); }
  const lipC = new THREE.Vector2((R + Ri) / 2, 0), lipR = (R - Ri) / 2;
  for (let i = 1; i <= 12; i++) { const a = (i / 12) * Math.PI; prof.push(new THREE.Vector2(lipC.x + Math.cos(a) * lipR, Math.sin(a) * lipR)); }
  for (let i = 0; i <= 48; i++) { const a = -(i / 48) * (Math.PI / 2); prof.push(new THREE.Vector2(Math.cos(a) * Ri, Math.sin(a) * Ri)); }
  const shellGeo = new THREE.LatheGeometry(prof, 160); shellGeo.computeVertexNormals();
  const shell = new THREE.Mesh(shellGeo, mat(P.nucleus, { pits: 0.012, lump: 0.004, grain: 0.004, freq: 40, side: THREE.DoubleSide }, "nucleus"));
  g.add(shell);
  // chromatin: worm-like coils packed into the bowl
  const parts = [];
  for (let i = 0; i < worms; i++) {
    let c, tries = 0;
    do { c = new THREE.Vector3(r() * 1.6 - 0.8, -0.04 - r() * 0.58, r() * 1.6 - 0.8); } while ((Math.hypot(c.x, c.y, c.z) > 0.8 || Math.hypot(c.x, c.z) < 0.16) && ++tries < 60);
    const pts = [], pp = c.clone(), d = new THREE.Vector3(r() - 0.5, (r() - 0.5) * 0.6, r() - 0.5).normalize();
    for (let k = 0; k < 9; k++) {
      pts.push(pp.clone());
      d.add(new THREE.Vector3(r() - 0.5, (r() - 0.5) * 0.7, r() - 0.5).multiplyScalar(1.4)).normalize(); pp.addScaledVector(d, 0.06);
      const l = pp.length(); if (l > 0.8) pp.multiplyScalar(0.8 / l);
      if (pp.y > -0.03) pp.y = -0.03; // stay below the cut
      if (Math.hypot(pp.x, pp.z) < 0.15 && pp.y > -0.3) pp.y = -0.3; // leave the nucleolus its room
    }
    parts.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 36, 0.034, 8));
  }
  const chrom = new THREE.Mesh(mergeGeometries(parts), mat("#8F9BD9", { lump: 0.003, side: THREE.FrontSide }, "dna"));
  g.add(chrom);
  const nucleolus = new THREE.Mesh(new THREE.SphereGeometry(0.2, 64, 48), mat(P.cream, { lump: 0.02, grain: 0.006, side: THREE.FrontSide }, "nucleus"));
  nucleolus.position.set(0.04, -0.2, 0.04);
  g.add(nucleolus);
  // pore complexes: a ring of eight beads round a centre bead, on the rim and the outer wall
  const beads = [], poreAt = [];
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2 + 0.25, tilt = -0.1 - (k % 3) * 0.13;
    const d = new THREE.Vector3(Math.cos(a) * Math.cos(tilt), Math.sin(tilt), Math.sin(a) * Math.cos(tilt)).normalize();
    const t1 = new THREE.Vector3().crossVectors(d, Y).normalize(), t2 = new THREE.Vector3().crossVectors(d, t1);
    const base = d.clone().multiplyScalar(R + 0.012); poreAt.push(base.clone());
    beads.push({ p: base, s: 0.026 });
    for (let b = 0; b < 8; b++) { const t = (b / 8) * Math.PI * 2; beads.push({ p: base.clone().addScaledVector(t1, Math.cos(t) * 0.062).addScaledVector(t2, Math.sin(t) * 0.062), s: 0.021 }); }
  }
  const pores = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 14, 10), mat("#A9B9A2", { scale: 0.02, side: THREE.FrontSide }, "nucleus"), beads.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion();
  beads.forEach((b, i) => { m.compose(b.p, q, new THREE.Vector3().setScalar(b.s)); pores.setMatrixAt(i, m); });
  g.add(pores);
  // anchors for the labels
  const at = { envelope: new THREE.Vector3(-0.93, -0.12, 0.1), pore: poreAt[Math.floor(poreAt.length * 0.62)].clone(), nucleolus: nucleolus.position.clone().add(new THREE.Vector3(0, 0.17, 0)), chromatin: new THREE.Vector3(-0.35, -0.08, 0.4) };
  return { group: g, shell, chrom, nucleolus, pores, at };
}
