import "@fontsource-variable/inter";
import "@fontsource/instrument-serif";
import "@fontsource/instrument-serif/400-italic.css";
import "./style.css";
import "./site.css";
import { lazyScene } from "./scene-lazy.js";
import { loadLocations, locationsNow, noteHtml } from "./locnote.js";
import { locate } from "./locations.js";
import { placeText } from "./genedots.js";
import { ScreenField } from "./screen.js";
import { EXAMPLES, INSIGHTS, CHIP_ORDER } from "./data.js";
import { createClient, apiBase } from "./api.js";
import { loadConnection } from "./connect.js";
import { createLive } from "./live.js";
import { createHostedClient, deviceId } from "./hosted.js";
import { createGate } from "./gate.js";
import { siteConfig } from "./site.js";
import { statusText, geneNamesForScene, describeTreatment, describeForm, cellLook, cellTypeLine, controlCellLabel } from "./live-utils.js";

const $ = (s) => document.querySelector(s);
// One script serves three pages: the app (live runs), the simulations (published examples 1 and 2), and the benchmarks (example 3).
const PAGE = document.body.dataset.page || "sim";
const SHOWN = PAGE === "bench" ? [2] : PAGE === "sim" ? [0, 1] : [0];
const cfg = siteConfig();
const el = {
  rail: $("#rail"), view: $("#view"), gl: $("#gl"), field: $("#field"), chart: $("#chart"), pins: $("#pins"),
  title: $("#title"), sub: $("#sub"), badge: $("#badge"), modes: $("#modes"), legend: $("#legend"), back: $("#back"), tip: $("#tip"),
  fieldcap: $("#fieldcap"), range: $("#range"), ticks: $("#ticks"), play: $("#play"), auto: $("#auto"),
  side: $("#side"), about: $("#about"), stage: $("#stage"), scrub: $("#scrub"),
};
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const DWELL = 7.5, IDLE = 25;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const smooth = (u) => u * u * (3 - 2 * u);
const lerp = (a, b, t) => a + (b - a) * t;

// the app and the Models page show the approved cell renders; the Simulations and Benchmarks pages use the 3D cell
const scene = lazyScene(el.gl, el.pins, { onPick: showPart, onInteract: () => handOver(), onGeneDot: (g) => live?.openGene?.(g) });

// the line under the cell: what the dots are, which parts stand out, what could not be placed
if (PAGE === "app" || PAGE === "models") scene.setOnDemand(true); // draw only when something changes
const locnote = document.createElement("div"); locnote.className = "locnote"; locnote.hidden = true; el.view.appendChild(locnote);
let dotsToken = 0, dotMode = "genes", lastDots = null;
function clearDots() { dotsToken++; locnote.hidden = true; locnote.innerHTML = ""; lastDots = null; scene.clearGeneDots?.(); }
locnote.addEventListener("click", async (ev) => {
  const b = ev.target.closest("[data-dotmode]"); if (!b || !lastDots || b.dataset.dotmode === dotMode) return;
  dotMode = b.dataset.dotmode; const real = await scene.ready, analysis = real.setDotMode(dotMode);
  lastDots.analysis = analysis; locnote.innerHTML = noteHtml({ mode: dotMode, analysis, counts: lastDots.counts }); if (window.__app) window.__app.analysis = analysis;
});
async function placeDots(r) {
  const token = ++dotsToken, up = r.up?.length ? r.up : (r.top_changes?.up || []).map((x) => x.gene), down = r.down?.length ? r.down : (r.top_changes?.down || []).map((x) => x.gene);
  locnote.hidden = false; locnote.innerHTML = noteHtml({ loading: true });
  try {
    const [table, real] = await Promise.all([loadLocations(), scene.ready]);
    if (token !== dotsToken) return;
    const analysis = real.setGeneDots(table, up, down, r.dataset, dotMode), counts = { up: up.length, down: down.length };
    lastDots = { counts, analysis }; locnote.innerHTML = noteHtml({ mode: dotMode, analysis, counts }); if (window.__app) window.__app.analysis = analysis;
  } catch (e) { if (token === dotsToken) locnote.innerHTML = noteHtml({ error: true }); }
}
// Where the design puts the cell on each screen (Figma v3, 1440 x 900): centre as a share of the stage, ball width in pixels,
// and the stage size it was measured on, so it scales with the window.
const FITS = {
  form: { cx: 0.503, cy: 0.454, width: 504, refW: 992, refH: 784 },
  result: { cx: 0.509, cy: 0.445, width: 513, refW: 742, refH: 784 },
  gene: { cx: 0.442, cy: 0.42, width: 498, refW: 742, refH: 784 },
  models: { cx: 0.524, cy: 0.43, width: 448, refW: 742, refH: 784 },
  compare: { cx: 0.5, cy: 0.5, width: 380, refW: 1392, refH: 520 },
};
let lastRun = null;
function applyFit() {
  const app = document.querySelector(".app");
  if (app?.dataset.mode === "form" && !locnote.hidden) clearDots();
  locnote.classList.toggle("off", app?.dataset.mode === "compare");
  const cmp = app?.dataset.mode === "compare" && lastRun;
  scene.setCompare(cmp ? { left: lastRun.left, right: lastRun.right } : null);
  if (cmp) scene.setView("cut");
  if (!app?.classList.contains("live-3") || innerWidth < 901) { scene.setFit(null); return; }
  const fit = FITS[PAGE === "models" ? "models" : app.dataset.mode];
  // on a short window the note under the cell keeps its height, so the cell and its callouts give way to it
  scene.setFit(fit ? { ...fit, refH: fit.refH + (innerHeight < 800 ? (800 - innerHeight) * 2.4 : 0), cy: fit.cy - (innerHeight < 800 ? (800 - innerHeight) * 0.0006 : 0) } : null);
}
if (PAGE === "app" || PAGE === "models") {
  const app = document.querySelector(".app");
  new MutationObserver(applyFit).observe(app, { attributes: true, attributeFilter: ["data-mode", "class"] });
  addEventListener("resize", () => requestAnimationFrame(applyFit));
  applyFit();
}
const field = new ScreenField(el.field);

const st = {
  live: false, focus: null, ex: 0, s: 0, sT: 0, beat: -1, stage: "", tour: !reduceMotion, tourBeat: 0, tourT: 0, idle: 0, manualView: null, fieldKey: "",
};
const cur = () => EXAMPLES[st.ex];
const nBeats = () => cur().beats.length;

/* ---------- rail ---------- */
if (PAGE === "sim") {
  el.rail.innerHTML = SHOWN.map((i) => { const e = EXAMPLES[i]; return `<button class="ex" data-i="${i}" aria-pressed="false">
    <span class="n">${e.n}</span><span class="t"><b>${e.short}</b><small class="b ${e.badge.tone}">${e.badge.text}</small></span></button>`; }).join("");
  el.rail.addEventListener("click", (ev) => {
    const b = ev.target.closest(".ex"); if (!b) return;
    handOver(); selectExample(+b.dataset.i);
  });
} else { el.rail.hidden = true; document.querySelector(".app").classList.add("no-rail"); }

/* ---------- example and beat ---------- */
function selectExample(i, startBeat = 0) {
  if (st.live) leaveLive();
  if (st.focus) exitFocus(true);
  st.ex = i; const e = cur();
  st.s = st.sT = startBeat / (nBeats() - 1); st.beat = -1; st.manualView = null; st.fieldKey = ""; st.tourBeat = startBeat; st.tourT = 0;
  [...el.rail.querySelectorAll(".ex")].forEach((b) => { const on = b.dataset.i === String(i); b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
  el.title.textContent = e.title; el.sub.textContent = e.sub;
  el.badge.textContent = e.badge.text; el.badge.className = "badge " + e.badge.tone;
  el.ticks.innerHTML = e.beats.map((b, k) => `<button style="left:${(k / (nBeats() - 1)) * 100}%" data-k="${k}" aria-label="Step ${k + 1}: ${b.h}"></button>`).join("");
  if (e.kind === "cell") {
    scene.setStyle(e.style); scene.setMarkerLabel(e.marker); scene.setGenes(e.genes); scene.setTCells(!!e.tcells);
  } else buildChart(e);
  el.range.value = st.s * 1000;
  update(0, true);
}
el.ticks.addEventListener("click", (ev) => {
  const b = ev.target.closest("button"); if (!b) return;
  handOver(); exitFocus(); st.manualView = null; st.sT = +b.dataset.k / (nBeats() - 1);
});
el.range.addEventListener("input", () => { handOver(); exitFocus(); st.manualView = null; st.s = st.sT = el.range.value / 1000; update(0); });

// Letting go of the slider near a dot snaps to that step, so the dots feel clickable even though the slider sits above them.
el.range.addEventListener("change", () => {
  const v = el.range.value / 1000, n = nBeats(), k = Math.round(v * (n - 1));
  if (Math.abs(v - k / (n - 1)) < 0.06) st.sT = k / (n - 1);
});

/* ---------- hand-over to the visitor ---------- */
function handOver() {
  if (st.tour) { st.tour = false; el.auto.textContent = "You are driving"; setPlay(); }
  st.idle = 0;
}
function setPlay() {
  el.play.classList.toggle("paused", !st.tour);
  el.play.setAttribute("aria-label", st.tour ? "Pause the tour" : "Play the tour");
  el.auto.classList.toggle("on", st.tour);
  if (st.tour) el.auto.textContent = "Auto tour";
}
el.play.addEventListener("click", () => {
  if (st.tour) { st.tour = false; el.auto.textContent = "Paused"; st.idle = -1; }
  else { st.tour = true; st.tourBeat = Math.round(st.s * (nBeats() - 1)); st.tourT = 0; st.idle = 0; }
  setPlay();
});
["pointerdown", "keydown", "wheel"].forEach((t) => el.stage.addEventListener(t, (ev) => { if (ev.target.closest("#play")) return; handOver(); }, { passive: true }));

/* ---------- the three views, and the open/closed switch while dissecting ---------- */
const VIEW_BTNS = [["whole", "Outside"], ["cut", "Cut open"], ["dna", "Genes"]];
let modeSet = "";
function renderModes() {
  if (st.live) return;
  const set = st.focus ? (focusInfo?.cuttable ? "focus" : "none") : "view";
  if (set !== modeSet) {
    modeSet = set;
    const list = set === "view" ? VIEW_BTNS : set === "focus" ? [["closed", "Closed"], ["open", "Cut open"]] : [];
    el.modes.innerHTML = list.map(([v, l]) => `<button data-v="${v}">${l}</button>`).join("");
    el.modes.hidden = set === "none" || st.stage !== "cell";
    shownView = ""; focusOpen = "";
  }
  el.modes.hidden = modeSet === "none" || st.stage !== "cell";
}
el.modes.addEventListener("click", (ev) => {
  const b = ev.target.closest("button"); if (!b) return;
  handOver();
  if (st.focus) { scene.setOpen(b.dataset.v === "open"); setFocusMode(b.dataset.v); }
  else { st.manualView = b.dataset.v; applyView(b.dataset.v); }
});
let shownView = "", focusOpen = "";
// in the live app the switch is Outside / Cut open, centred under the cell
function liveModes() {
  modeSet = "live";
  el.modes.innerHTML = [["whole", "Outside"], ["cut", "Cut open"]].map(([v, l]) => `<button data-v="${v}">${l}</button>`).join("");
  el.modes.hidden = false; shownView = ""; applyView("whole");
}
function applyView(v) {
  locnote.dataset.view = v;
  if (v === shownView) return; shownView = v; scene.setView(v);
  [...el.modes.children].forEach((b) => b.classList.toggle("on", b.dataset.v === v));
}
function setFocusMode(v) { focusOpen = v; [...el.modes.children].forEach((b) => b.classList.toggle("on", b.dataset.v === v)); }

/* ---------- the dumbbell chart (example 3) ---------- */
function buildChart(e) {
  const max = 0.8, pc = (v) => (v / max) * 100;
  el.chart.innerHTML = `<div class="chart-h"><span>How well it matches real lab results</span><span class="lg"><i class="o"></i>Average guess <i class="c"></i>CellGemma</span></div>
  <div class="rows">${e.chart.map(([lab, ds, m, a, tier]) => `<div class="row ${tier}"><div class="lab">${lab}<small>${ds}</small></div>
    <div class="trk"><i class="gap" style="left:${pc(a)}%;--w:${pc(m - a)}%"></i><i class="avg" style="left:${pc(a)}%"></i><i class="mdl" style="left:${pc(m)}%"></i></div>
    <b>${m.toFixed(2)}</b></div>`).join("")}</div>
  <div class="axis"><span>0</span><span>Score: higher is better</span><span>0.8</span></div>`;
  el.chart.classList.remove("in"); requestAnimationFrame(() => requestAnimationFrame(() => el.chart.classList.add("in")));
}

/* ---------- live model ---------- */
// the server the visitor connected earlier is used unless the address says ?api=
const savedConn = (() => { try { return loadConnection(localStorage); } catch { return { base: "", key: "" }; } })();
const fromAddress = new URLSearchParams(location.search).get("api");
const direct = createClient({ base: apiBase(location.search, "", savedConn.base), key: fromAddress ? "" : savedConn.key });
const hostedClient = cfg.gateway ? createHostedClient({ base: cfg.gateway, storage: sessionStorage, device: deviceId(localStorage), onChange: () => updateAccount() }) : null;
let api = direct, live = null;
const MODE_KEY = "cellgemma.mode";
function makeLive(api) { return createLive({
  api, side: el.side, onMode: () => { sessionStorage.removeItem(MODE_KEY); location.reload(); }, onState(ev) { if (ev === "enter") refreshStatus(); }, details: new URLSearchParams(location.search).get("details") === "1",
  // what is done to the cell is drawn on it: a drug or a messenger arrives, a therapy washes over it, a switched-off gene goes grey
  onPoke(kind, secs) { if (kind === "gene") return; scene.poke(kind, secs); },
  onRun(form) {
    const gene = form.kind === "gene" ? (form.genes || "").split(/[\s,+]+/)[0].toUpperCase() : null;
    scene.setAfter(false); clearDots();
    el.title.textContent = "Asking the model…"; el.sub.textContent = describeForm(form);
    el.badge.textContent = "Live model"; el.badge.className = "badge warn";
    if (gene) { scene.setGenes([], [], { muted: gene, always: true }); }
    else { scene.setGenes([]); scene.poke(form.kind); }
  },
  onPhase(after) { scene.setAfter(after); },
  onGene(sym) { scene.showGene?.(sym); },
  onLook(dataset, n) { scene.setStyle(cellLook(dataset)); if (st.live) el.title.textContent = controlCellLabel(dataset, n); },
  onResult(r, form) {
    lastRun = { left: `Control \u00b7 ${controlCellLabel(r.dataset, r.cell_idx + 1).replace(" control cell", " cell")}`, right: `After ${describeTreatment(r).replace(/ at /, " ").replace(/(\d) uM\b/g, "$1 \u00b5M")}` };
    const muted = form && form.kind === "gene" ? (form.genes || "").split(/[\s,+]+/)[0].toUpperCase() : null;
    scene.poke(null);
    scene.setGenes(r.top_changes?.up?.length ? r.top_changes.up : geneNamesForScene(r), r.top_changes?.down?.length ? r.top_changes.down : (r.down || []).slice(0, 3), { muted, always: true }); scene.setView("cut"); applyView("cut");
    el.title.textContent = `After ${describeTreatment(r)}`; el.sub.textContent = cellTypeLine(r.dataset);
    el.badge.textContent = "Live · not lab-checked"; el.badge.className = "badge warn";
    placeDots(r);
    refreshStatus();
  },
  placeOf: (sym) => { const t = locationsNow(); return t ? placeText(locate(t, sym)) : null; },
}); }
function enterLive() {
  if (st.live) return;
  if (st.focus) exitFocus(true);
  st.live = true; st.tour = false; setPlay(); el.auto.textContent = "Live";
  [...el.rail.querySelectorAll(".ex")].forEach((b) => { const on = b.dataset.live !== undefined; b.classList.toggle("on", on); b.setAttribute("aria-pressed", on); });
  el.gl.hidden = false; el.field.hidden = true; el.chart.hidden = true; el.pins.hidden = false;
  el.legend.hidden = true; el.fieldcap.hidden = true; el.tip.hidden = true; el.scrub.hidden = true; el.back.hidden = true;
  field.setActive(false); scene.pause(false); scene.resize();
  scene.setGenes([]); scene.poke(null); scene.setTCells(false); scene.setView(PAGE === "app" || PAGE === "models" ? "whole" : "cut"); scene.setTargets({ marker: 0.0, attach: 0, health: 1 });
  liveModes(); scene.setMarkersVisible(false);
  el.title.textContent = "Control cell"; el.sub.textContent = "";
  el.badge.textContent = "Live model"; el.badge.className = "badge warn";
  live?.enter();
}
function leaveLive() {
  scene.setMarkersVisible(true);
  st.live = false; live?.exit(); st.stage = ""; shownView = "";
  el.scrub.hidden = false; el.tip.hidden = false;
}
async function refreshStatus() {
  let h = null;
  try { h = await api.health(); } catch { /* offline */ }
  const s = statusText(h);
  const pill = $("#status"); pill.dataset.tone = s.tone; pill.title = s.title; pill.lastElementChild.textContent = s.text;
  return h;
}

/* ---------- dissect a part ---------- */
let focusInfo = null;
el.legend.innerHTML = CHIP_ORDER.map((k) => `<button data-k="${k}" style="--c:${INSIGHTS[k].color}"><i></i>${INSIGHTS[k].chip}</button>`).join("");
el.legend.addEventListener("click", (ev) => { const b = ev.target.closest("button"); if (b) { handOver(); enterFocus(b.dataset.k); } });
// In the live app a click on a part must not take over the two panels (that is for the tour pages): it opens a small card over the stage.
const partpop = document.createElement("div"); partpop.className = "partpop"; partpop.hidden = true; el.view.appendChild(partpop);
let partTimer = 0;
function closePartPop() { partpop.hidden = true; clearTimeout(partTimer); scene.highlight?.(null); }
partpop.addEventListener("click", (ev) => { if (ev.target.closest("[data-close]")) closePartPop(); });
addEventListener("keydown", (ev) => { if (ev.key === "Escape") closePartPop(); });
function showPartPop(id) {
  const key = id === "marker" ? "membrane" : id, ins = INSIGHTS[key]; if (!ins) { closePartPop(); return; }
  partpop.innerHTML = `<button class="pp-x" type="button" data-close aria-label="Close">×</button><b>${ins.name}</b><p>${ins.line}</p><ul>${ins.facts.slice(0, 2).map((f) => `<li>${f}</li>`).join("")}</ul><small>Textbook values, not from the CellGemma report. The cell is a schematic.</small>`;
  partpop.hidden = false; clearTimeout(partTimer); partTimer = setTimeout(closePartPop, 12000);
}
function showPart(id) {
  if (PAGE === "app" || PAGE === "models") { if (id && id !== "gene") showPartPop(id); else closePartPop(); return; }
  if (id) { handOver(); enterFocus(id); }
}
function enterFocus(id) {
  if (cur().kind !== "cell" || PAGE === "models") return;
  const info = scene.focus(id); if (!info) return;
  const key = info.key, ins = INSIGHTS[key];
  st.focus = key; focusInfo = info;
  el.title.textContent = ins.name; el.sub.textContent = "Inside the cell · textbook view";
  el.badge.textContent = "Textbook values"; el.badge.className = "badge plain";
  el.back.hidden = false; el.tip.classList.add("gone");
  [...el.legend.children].forEach((b) => b.classList.toggle("on", b.dataset.k === key));
  el.modes.classList.remove("on"); renderModes(); setFocusMode(info.cuttable ? "open" : "");
  el.side.innerHTML = `<div class="step"><span>Inside</span></div><h2>${ins.name}</h2><p class="body">${ins.line}</p>
    <div class="receipt"><div class="label">What to notice</div><ul class="facts">${ins.facts.map((f) => `<li>${f}</li>`).join("")}</ul></div>
    <div class="fit"><span>Where CellGemma fits</span><p>${ins.fit}</p></div>
    <div class="src"><span>Sizes are textbook values, not from the CellGemma report.</span></div>`;
  el.side.classList.remove("swap"); void el.side.offsetWidth; el.side.classList.add("swap");
}
function exitFocus(quiet) {
  if (!st.focus) return;
  st.focus = null; focusInfo = null; scene.unfocus();
  const e = cur();
  el.title.textContent = e.title; el.sub.textContent = e.sub; el.badge.textContent = e.badge.text; el.badge.className = "badge " + e.badge.tone;
  el.back.hidden = true; [...el.legend.children].forEach((b) => b.classList.remove("on"));
  renderModes(); if (!quiet) renderSide(Math.max(0, st.beat));
  shownView = ""; // let the beat's view be applied again
}
el.back.addEventListener("click", () => { handOver(); exitFocus(); });
addEventListener("keydown", (ev) => { if (ev.key === "Escape" && st.focus) exitFocus(); });

/* ---------- side panel ---------- */
function renderSide(k) {
  if (PAGE === "models") return;
  const e = cur(), b = e.beats[k];
  el.side.innerHTML = `<div class="step"><span>Step ${k + 1} of ${nBeats()}</span></div>
    <h2>${b.h}</h2><p class="body">${b.text}</p>
    <div class="receipt">${e.receipt(k)}</div>
    <div class="src"><span>Sources</span>${e.sources.map(([l, u]) => `<a href="${u}" target="_blank" rel="noopener">${l}</a>`).join("")}</div>`;
  el.side.classList.remove("swap"); void el.side.offsetWidth; el.side.classList.add("swap");
  [...el.ticks.children].forEach((t, i) => t.classList.toggle("on", i === k));
}

/* ---------- per-frame state ---------- */
function update(dt, force) {
  if (st.live) return;
  const e = cur(), n = nBeats();
  if (dt) st.s += (st.sT - st.s) * (1 - Math.exp(-dt * 3.2));
  if (Math.abs(st.sT - st.s) < 0.0005) st.s = st.sT;
  if (document.activeElement !== el.range) el.range.value = st.s * 1000;
  const f = clamp(st.s, 0, 1) * (n - 1), k0 = Math.min(n - 2, Math.floor(f)), u = smooth(f - k0);
  const k = Math.round(f);
  if (k !== st.beat || force) { st.beat = k; if (!st.focus) renderSide(k); }
  const b = e.beats[k];
  // stage
  if (b.stage !== st.stage || force) {
    st.stage = b.stage;
    el.gl.hidden = b.stage !== "cell"; el.field.hidden = b.stage !== "field"; el.chart.hidden = b.stage !== "chart";
    el.pins.hidden = b.stage !== "cell"; el.tip.hidden = b.stage !== "cell"; el.legend.hidden = b.stage !== "cell";
    el.fieldcap.hidden = b.stage !== "field"; if (b.stage !== "cell") exitFocus(true);
    renderModes();
    scene.pause(b.stage !== "cell"); field.setActive(b.stage === "field");
    if (b.stage === "cell") scene.resize();
    if (b.stage === "field") { field.resize(); const key = e.id; if (st.fieldKey !== key) { st.fieldKey = key; field.show(e.field.count, e.field.picks); } el.fieldcap.textContent = e.field.caption; }
  }
  if (b.stage === "chart") el.chart.dataset.hi = b.hi || "all";
  if (e.kind === "cell") {
    let vk = k; while (vk > 0 && !e.beats[vk].view) vk--;
    if (!st.focus) applyView(st.manualView || e.beats[vk].view);
    const A = e.beats[k0].p, B = e.beats[k0 + 1].p;
    scene.setTargets({ marker: lerp(A.marker, B.marker, u), attach: lerp(A.attach, B.attach, u), health: lerp(A.health, B.health, u) });
  }
}

/* ---------- loop ---------- */
let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  advance(Math.min(0.1, (now - last) / 1000)); last = now;
}
function advance(dt) {
  if (st.live) return;
  if (st.tour) {
    st.tourT += dt;
    const end = st.tourBeat === nBeats() - 1 ? DWELL + 1.5 : DWELL;
    if (st.tourT > end) {
      st.tourT = 0;
      if (st.tourBeat >= nBeats() - 1) { const at = SHOWN.indexOf(st.ex); const nx = SHOWN[(at + 1) % SHOWN.length]; selectExample(nx, 0); }
      else st.tourBeat++;
    }
    st.sT = st.tourBeat / (nBeats() - 1);
  } else if (st.idle >= 0 && !st.focus) {
    st.idle += dt;
    if (st.idle > IDLE && !reduceMotion) { st.tour = true; st.tourBeat = Math.round(st.s * (nBeats() - 1)); st.tourT = 0; st.manualView = null; setPlay(); }
  }
  update(dt);
}
requestAnimationFrame(frame);

/* ---------- about, resize ---------- */
$("#aboutBtn").addEventListener("click", () => el.about.showModal());
el.about.addEventListener("click", (ev) => { if (ev.target === el.about) el.about.close(); });
new ResizeObserver(() => { scene.resize(); field.resize(); }).observe(el.view);

setPlay();
selectExample(SHOWN[0]);
if (PAGE !== "app") { const p = $("#status"); if (p) p.hidden = true; }
if (PAGE === "models") {
  enterLive(); el.title.textContent = "";
  const c = (() => { try { return loadConnection(localStorage); } catch { return { base: "" }; } })();
  const box = $("#modelConn");
  if (box && c.base) { box.innerHTML = `<b>Connected <i class="dot on"></i></b><p>Your key stays in this browser.</p><a class="link" href="/app/">Change model</a>`; }
}

/* ---------- the app: sign in, choose, then run ---------- */
function updateAccount() {
  const u = $("#usage"), out = $("#signout");
  const on = api === hostedClient && hostedClient?.signedIn;
  if (u) { u.hidden = !(on && hostedClient.runsLeft != null); if (on && hostedClient.runsLeft != null) u.lastElementChild.textContent = `${hostedClient.runsLeft} free ${hostedClient.runsLeft === 1 ? "run" : "runs"} left`; }
  if (out) out.hidden = !on;
}
function startApp(mode) {
  api = mode === "live" && hostedClient ? hostedClient : direct;
  live = makeLive(api);
  enterLive();
  refreshStatus(); setInterval(refreshStatus, 20000);
  updateAccount();
  window.__app.live = live; window.__app.api = api;
}
let gate = null;
window.__app = { scene, field, st, selectExample, enterLive, live, api, gate, refreshStatus, advance, go: (k) => { handOver(); st.manualView = null; st.sT = st.s = k / (nBeats() - 1); update(0); },
  step: (dt, n = 1) => { for (let i = 0; i < n; i++) { advance(dt); scene.tick(dt); } } };
if (PAGE === "app") {
  const mode = sessionStorage.getItem(MODE_KEY);
  if (mode === "own" || (mode === "live" && hostedClient?.signedIn)) { $("#gate").hidden = true; $("#gate").innerHTML = ""; startApp(mode); }
  else {
    sessionStorage.removeItem(MODE_KEY);
    gate = createGate({
      root: $("#gate"), hosted: hostedClient, repo: cfg.repo,
      onChoose: (k) => { sessionStorage.setItem(MODE_KEY, k); gate.close(); startApp(k); },
      onSignOut: () => sessionStorage.removeItem(MODE_KEY),
    });
    window.__app.gate = gate;
    gate.start();
  }
  $("#signout")?.addEventListener("click", () => { hostedClient?.signOut(); sessionStorage.removeItem(MODE_KEY); location.reload(); });
}
