// The "Run it live" panel: pick a treatment, send it to the CellGemma server you connected, show the answer.
import {
  PRESETS, datasetText, groupDatasets, buildRequest, checkForm, formFromPreset,
  fmtCount, fmtSeconds, fmtLfc, geneNamesForScene, barScale, summarize,
  pokeAvailability, formForKind, cellTypeLine, cellLook, knobLine, CONTROL_NOTE, CONTROL_LINE, DATASET_LABEL, describeTreatment,
  explainResult, ANSWER_LENGTHS, answerTokens, resultCsv, resultJson, downloadName, summaryText, queueText, formToParams, formFromParams,
} from "./live-utils.js";
import { connectView, testConnection, saveConnection, forgetConnection, loadConnection, makeKey } from "./connect.js";

// One small drawing per kind of poke. One drawing per kind, shared by the form and the cell.
const ICON = {
  drug: `<svg viewBox="0 0 56 56" aria-hidden="true"><rect x="8" y="20" width="40" height="16" rx="8" transform="rotate(-35 28 28)" fill="#FFD25E" stroke="#14213D" stroke-width="3"/><path d="M22 36 l12 -16" stroke="#14213D" stroke-width="3" fill="none" stroke-linecap="round"/></svg>`,
  gene: `<svg viewBox="0 0 56 56" aria-hidden="true"><path d="M10 22 h10 l12 -10 v32 l-12 -10 h-10 z" fill="#CFE7F6" stroke="#14213D" stroke-width="3" stroke-linejoin="round"/><path d="M38 20 l12 16 M50 20 l-12 16" stroke="#EE5340" stroke-width="4" fill="none" stroke-linecap="round"/></svg>`,
  cytokine: `<svg viewBox="0 0 56 56" aria-hidden="true"><path d="M10 24 h8 l20 -12 v32 l-20 -12 h-8 z" fill="#FFD25E" stroke="#14213D" stroke-width="3" stroke-linejoin="round"/><path d="M44 20 q6 8 0 16" stroke="#14213D" stroke-width="3" fill="none" stroke-linecap="round"/></svg>`,
  clinical: `<svg viewBox="0 0 56 56" aria-hidden="true"><path d="M22 8 h12 v14 h14 v12 h-14 v14 h-12 v-14 h-14 v-12 h14 z" fill="#0F8F7E" stroke="#14213D" stroke-width="3" stroke-linejoin="round"/></svg>`,
};

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const KIND_FOR = { drug: "drug", gene: "gene", cytokine: "cytokine", clinical: "clinical" };

// `details` adds the model's raw inputs and token counts. Off by default: the page is for people who do not read prompts.
// onPoke(kind|null, seconds): play or stop the picture of the treatment on the 3D cell.
// onRun(form) / onResult(resp, form): a run starts / its answer lands. onPhase(after): the cell before (false) or after (true) the treatment.
// onLook(dataset): the cell takes on the look of the dataset's cell type.
export function createLive({ api, side, onResult, onState, onPoke, onRun, onPhase, onLook, onMode, onGene, placeOf, details = false, store = typeof localStorage !== "undefined" ? localStorage : null, test = testConnection, copy = (t) => navigator.clipboard?.writeText(t) }) {
  const saved = store ? loadConnection(store) : { base: "", key: "" };
  // the screen for pointing OpenCell at a server: what was typed, the last test, which setup path is open
  const C = { base: api.base && api.base !== "/api" ? api.base : saved.base, key: api.key || saved.key, remember: true, result: null, busy: false, path: "own", open: false };
  const S = {
    datasets: [], form: null, status: "idle", result: null, error: null, ctl: null, started: 0, tick: null, sources: null, sourcesErr: null, offline: false, after: true, phaseTimer: null, card: null, canShare: false, share: { status: "idle", consent: false, note: "" }, sentRequest: null, queue: null, compare: false, typical: 70,
  };

  const isHosted = !!api.hosted;
  const dataset = () => S.datasets.find((d) => d.name === S.form.dataset);
  const cells = () => dataset()?.cells || 1;

  async function enter() {
    onState?.("enter");
    S.offline = false; C.open = false;
    render();
    try {
      const h = await api.health();
      if (!h.ok) throw Object.assign(new Error(h.error || "The model is still loading."), { kind: h.loading ? "loading" : "server" });
      S.canShare = !!h.share;
      if (!S.datasets.length) S.datasets = (await api.datasets()).datasets;
      // A shared link may carry the setup (dataset, kind, treatment, control cell).
      // It fills the form but never runs: a run costs a free run.
      if (!S.form) { S.form = formFromParams(new URLSearchParams(globalThis.location?.search || ""), S.datasets) || formFromPreset(PRESETS[0]); }
      onLook?.(S.form.dataset, S.form.cell);
    } catch (e) {
      S.offline = true; S.error = e; render(); return;
    }
    render();
    if (!S.sources && !S.sourcesErr) {
      api.sources().then((s) => { S.sources = s; render(); }).catch((e) => { S.sourcesErr = e; render(); });
    }
  }

  function exit() {
    cancel(true); clearTimeout(S.phaseTimer); onPoke?.(null);
    onState?.("exit");
  }

  function cancel(quiet) {
    if (S.ctl) S.ctl.abort();
    clearInterval(S.tick);
    onPoke?.(null);
    if (!quiet && S.status === "running") { S.status = "idle"; render(); restTitle(); }
  }

  // the label over the cell must not go on saying "Asking the model" once nothing is being asked
  const restTitle = () => { if (S.form) onLook?.(S.form.dataset, S.form.cell); };

  async function run() {
    const errs = checkForm(S.form, { cells: cells() });
    if (errs.length) { S.status = "invalid"; S.error = { message: errs.join(" ") }; render(); return; }
    S.status = "running"; S.error = null; S.result = null; S.card = null; S.compare = false; S.started = performance.now();
    clearTimeout(S.phaseTimer); onRun?.(S.form);
    S.ctl = new AbortController();
    clearInterval(S.tick);
    S.tick = setInterval(() => {
      const secs = (performance.now() - S.started) / 1000, el = side.querySelector("[data-elapsed]"), bar = side.querySelector("[data-bar]");
      if (el) el.textContent = `${Math.round(secs)} s`;
      if (bar) { const pct = Math.round(runPct(secs)); bar.style.width = pct + "%"; bar.parentElement.setAttribute("aria-valuenow", String(pct)); }
    }, 500);
    render();
    try {
      const req = buildRequest(S.form);
      if (isHosted) req.top_n = 30;     // a fuller table for the download
      S.queue = null;
      const resp = await api.predict({ ...req, include_prompt: details }, { signal: S.ctl.signal, onProgress: (p) => {
        const was = S.queue?.status; S.queue = p;
        if (p.status !== was) { render(true); return; }     // waiting and running look different
        const m = side.querySelector("[data-queue]"); if (m) m.textContent = queueText(p);
      } });
      if (resp.seconds?.total > 5) S.typical = resp.seconds.total;
      S.result = resp; S.status = "done"; S.sentRequest = req; S.share = { status: "idle", consent: false, note: "" };
      onPoke?.(null);
      // the knob moment: show the cell before the treatment, then let the knobs move
      S.after = false; onPhase?.(false);
      onResult?.(resp, S.form);
      S.phaseTimer = setTimeout(() => { S.after = true; onPhase?.(true); applyPhase(); }, 900);
    } catch (e) {
      if (e.kind === "cancelled") return;
      S.status = "error"; S.error = e; onPoke?.(null); restTitle();
    } finally {
      clearInterval(S.tick);
    }
    render();
  }

  /* ---------------------------------------------------------------- views */

  function options() {
    return groupDatasets(S.datasets).map((g) => `<optgroup label="${esc(g.label)}">${g.items.map((d) =>
      `<option value="${esc(d.name)}"${d.name === S.form.dataset ? " selected" : ""}>${esc(datasetText(d.name))}</option>`).join("")}</optgroup>`).join("");
  }

  function fields() {
    const f = S.form;
    if (f.kind === "drug") return `
      <label><span class="lt">Drug name</span><input name="name" value="${esc(f.name)}" autocomplete="off" /></label>
      <label><span class="lt">SMILES <small>(the drug structure as text)</small></span><input name="smiles" value="${esc(f.smiles)}" autocomplete="off" spellcheck="false" /></label>
      <label class="half"><span class="lt">Concentration</span><input name="concentration" value="${esc(f.concentration)}" placeholder="0.5 uM" autocomplete="off" /></label>`;
    if (f.kind === "gene") return `<label><span class="lt">Gene to switch off <small>(one gene)</small></span><input name="genes" value="${esc(f.genes)}" placeholder="MYC" autocomplete="off" spellcheck="false" /></label>`;
    if (f.kind === "cytokine") return `<label><span class="lt">Cytokine gene</span><input name="gene" value="${esc(f.gene)}" placeholder="IFNG" autocomplete="off" spellcheck="false" /></label>`;
    return `<label><span class="lt">Treatment name</span><input name="text" value="${esc(f.text)}" autocomplete="off" /></label>`;
  }

  // a quick start shows as selected while the form still matches it, and lets go the moment you change something
  const presetOn = (p) => { const f = S.form, q = p.pert; if (!f || f.kind !== q.kind || f.dataset !== p.dataset) return false;
    return q.kind === "drug" ? f.name === q.name && f.concentration === q.concentration : q.kind === "gene" ? f.genes === (q.gene || (q.genes || []).join(" ")) : false; };
  const markPresets = () => side.querySelectorAll("[data-preset]").forEach((b) => { const on = presetOn(PRESETS.find((x) => x.id === b.dataset.preset)); b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); });
  function form() {
    const n = cells();
    const pokes = pokeAvailability(S.datasets);
    const off = pokes.filter((p) => !p.available).map((p) => p.label);
    const note = CONTROL_NOTE[S.form.dataset] || cellTypeLine(S.form.dataset);
    return `<form class="lf" id="lf" novalidate>
      <div class="label">Quick starts</div>
      <div class="presets" role="group" aria-label="Starting points">${PRESETS.map((p) => `<button type="button" data-preset="${p.id}" title="${esc(p.note)}" aria-pressed="${presetOn(p)}"${presetOn(p) ? ' class="on"' : ""}><b>${esc(p.label)}</b><small>${esc(p.note)}</small></button>`).join("")}</div>
      <div class="label">1&nbsp;&nbsp;Treatment</div>
      <div class="pokes" role="radiogroup" aria-label="Kind of treatment" data-testid="pokes">${pokes.map((p) => `<button type="button" class="poke" role="radio" data-poke="${p.kind}" aria-checked="${S.form.kind === p.kind}"${p.available ? "" : ` disabled aria-disabled="true" title="${esc(p.reason)}"`}>
        <b>${esc(p.label)}</b><small>${esc(p.line)}</small>${p.available ? "" : `<em>${esc(p.reason)}</em>`}</button>`).join("")}</div>
      ${off.length ? `<p class="pnote">${esc(((x) => x.length === 1 ? x[0] : x.slice(0, -1).join(", ") + " and " + x.at(-1))(off.map((l, i) => { const w = l.replace(/ treatment$/i, ""); return i ? w.toLowerCase() : w; })))} need control cells this server does not have yet.</p>` : ""}
      <div class="label">2&nbsp;&nbsp;Cell and assay</div>
      <label><span class="lt">Dataset</span><select name="dataset">${options()}</select></label>
      <p class="celltype" data-testid="celltype"><i style="background:${cellLook(S.form.dataset).tint}" aria-hidden="true"></i>${esc(note)}</p>
      <div class="label">3&nbsp;&nbsp;Details</div>
      ${fields()}
      <label class="cellrow"><span class="lt">Control cell <small>· of ${n}</small></span><span class="cellpick"><input name="cell" type="number" min="1" max="${n}" value="${esc(S.form.cell)}" /></span><em>Real cells shipped with the model.</em></label>
      ${isHosted ? "" : `<label class="lenrow"><span class="lt">Answer length <small>· your own model</small></span><select name="maxTokens">${ANSWER_LENGTHS.map((o) => `<option value="${o.tokens}"${o.tokens === answerTokens(S.form.maxTokens) ? " selected" : ""}>${esc(o.label)}</option>`).join("")}</select><em>${esc(ANSWER_LENGTHS.find((o) => o.tokens === answerTokens(S.form.maxTokens))?.note || "")}</em></label>`}
      <button class="run" type="submit"${S.status === "running" ? " disabled" : ""}>${S.status === "running" ? `<span class="spinner light" aria-hidden="true"></span> Running…` : "Run on the model"}</button>
      <div class="dl"><button class="btn-line" type="button" data-link>Copy link to this setup</button></div>
    </form>`;
  }

  // Over 10 seconds, so a progress bar. The server does not report progress, so the bar is an estimate from how long runs usually take.
  // It eases toward 92 percent and waits there; it never claims to be done before the answer arrives, and it says it is an estimate.
  const runPct = (secs) => Math.min(92, 92 * (1 - Math.exp(-secs / (S.typical / 2.2))));
  function running() {
    const queued = isHosted && S.queue?.status === "queued", pct = Math.round(runPct((performance.now() - S.started) / 1000));
    const long = !isHosted && answerTokens(S.form?.maxTokens) > 1024, usual = long ? "several minutes, and longer on a slower GPU" : S.typical >= 90 ? `about ${Math.round(S.typical / 60)} minutes` : S.typical >= 40 ? "about a minute" : "under a minute";
    return `<div class="receipt run-card" role="status" aria-live="polite" aria-busy="true">
      <div class="rc-head"><b>${queued ? "Waiting for a free model server" : "The model is writing its answer"}</b><button class="ghost" type="button" data-cancel>Stop</button></div>
      <div class="pbar${queued ? " ind" : ""}" role="progressbar" aria-label="${queued ? "Waiting in line" : "Progress"}" aria-valuemin="0" aria-valuemax="100"${queued ? "" : ` aria-valuenow="${pct}"`}><i${queued ? "" : ` style="width:${pct}%" data-bar`}></i></div>
      <p class="muted">${queued ? `<span data-queue>${esc(queueText(S.queue))}</span> ` : ""}<span data-elapsed>0 s</span> · ${queued ? "Once it starts, a run takes " : "Usually "}${usual}.</p></div>`;
  }

  const SHOW = 5;
  const rowOf = (x, cls) => `<li class="${cls}"><button type="button" class="g" data-gene="${esc(x.gene)}" title="What is ${esc(x.gene)}?">${esc(x.gene)}</button><i style="--w:${x.pct}%"></i><b data-v="${fmtLfc(x.lfc)}">${S.after ? fmtLfc(x.lfc) : "0.00"}</b></li>`;

  // left card: what was run, in the words of the model card (assay, control cell, treatment)
  function runCard(r) {
    const item = (k, v) => `<div class="kv"><span>${k}</span><b>${esc(v)}</b></div>`;
    return `<div class="card runsum" data-testid="runsum"><h2>This run</h2>
      ${item("Treatment", describeTreatment(r).replace(/(\d) uM\b/g, "$1 µM"))}${item("Assay", DATASET_LABEL[r.dataset] || r.dataset)}${item("Cell", `${CONTROL_LINE[r.dataset] || cellTypeLine(r.dataset)}, control cell ${r.cell_idx + 1}`)}${item("Time", `${Math.round(r.seconds?.total ?? r.seconds?.generate ?? 0)} seconds`)}
      ${r.control ? `<div class="kv" data-testid="control"><span>Real control cell</span><b>${esc(r.control.cell_id)}</b><p class="top-genes">Its most active genes: ${esc((r.control.top_genes || []).slice(0, 5).join(", "))}.</p></div>` : ""}
      ${r.truncated ? `<p class="note">${isHosted ? `The model keeps listing genes for a very long time, so it was stopped early. You are seeing the top of its ranked list. ${onMode ? `<button class="ghost" type="button" data-change-mode>Use your own model for longer answers</button>` : ""}` : "The model was stopped early at your answer length, so you are seeing the top of its ranked list. Pick a longer answer length in the form to let it go on."}</p>` : ""}
      <p class="honest" data-testid="honest">This is a prediction from the model, not a result measured in a lab.</p>
      <div class="dl"><button class="btn-line" type="button" data-change-treatment>Change treatment</button><button class="btn-line" type="button" data-link>Copy link</button></div></div>`;
  }

  // left card while a gene is open: the ranked list, so you can jump between genes
  function geneList(r) {
    const li = (x, cls) => `<li class="${cls}${S.card && S.card.symbol === x.gene ? " on" : ""}"><button type="button" data-gene="${esc(x.gene)}">${esc(x.gene)}<b>${fmtLfc(x.lfc)}</b></button></li>`;
    return `<div class="card genelist"><div class="cap-l">Turned up</div><ul>${r.top_changes.up.slice(0, S.all ? 99 : SHOW).map((x) => li(x, "up")).join("")}</ul><div class="cap-l">Turned down</div><ul>${r.top_changes.down.slice(0, S.all ? 99 : SHOW).map((x) => li(x, "down")).join("")}</ul>
      <button class="btn-line" type="button" data-card-close>Back to the result</button></div>`;
  }

  // right card: the ranked genes the model gave back
  function resultView(r) {
    const up = barScale(r.top_changes.up, 0.45), down = barScale(r.top_changes.down, 0.45);
    const n = S.all ? 99 : SHOW, more = Math.max(up.length, down.length) > SHOW;
    return `<div class="card result${S.after ? "" : " before"}" data-testid="result">
      <h2>Prediction</h2>
      <p class="sumline" data-testid="summary">${esc(summarize(r))}</p>
      <p class="knobline" data-testid="knobline">${esc(knobLine(r))}</p>
      <div class="seg" role="group" aria-label="Before or after the treatment" data-testid="phase">
        <button type="button" data-phase="before" aria-pressed="${!S.after}">Before</button>
        <button type="button" data-phase="after" aria-pressed="${S.after}">After</button></div>
      <div class="two">
        <div><h3>Turned up</h3><ul class="bars">${up.slice(0, n).map((x) => rowOf(x, "up")).join("") || '<li class="none">Nothing</li>'}</ul></div>
        <div><h3>Turned down</h3><ul class="bars">${down.slice(0, n).map((x) => rowOf(x, "down")).join("") || '<li class="none">Nothing</li>'}</ul></div>
      </div>
      ${more ? `<button class="more" type="button" data-more>${S.all ? "Show fewer" : `Show all ${Math.max(up.length, down.length)}`}</button>` : ""}
      <p class="cap">Bars show the predicted change in each gene's RNA level, on a natural-log scale. Tap a gene to read what it is.</p>
      <div class="dl" data-testid="downloads"><button class="run small" type="button" data-dl="csv">Download CSV</button><button class="btn-line" type="button" data-dl="json">JSON</button><button class="btn-line" type="button" data-dl="copy">Copy</button></div>
      <p class="cap">${"Your results are not saved on our side. Download them before you leave."}</p>
      <button class="more cmp-open" type="button" data-compare>See before and after side by side</button>
      <details class="more-info"><summary>What this means</summary>${meaningView(r)}</details>
      ${S.canShare ? shareBox() : ""}
      ${details ? technical(r) : ""}
    </div>`;
  }

  // Figma v3-4: the control cell and the treated cell side by side (drawn on the stage), with the headline numbers below
  function compareView(r) {
    const m = (k, v, cls = "") => `<div class="metric"><span>${k}</span><b class="${cls}">${esc(v)}</b></div>`;
    return `<div class="cmp" data-testid="compare"><div class="metrics">${m("Genes turned up", String(r.n_up), "up")}${m("Genes turned down", String(r.n_down), "down")}${m("Genes in this dataset", r.genes_in_dataset.toLocaleString("en-US"))}${m("Run time", `${Math.round(r.seconds?.total ?? r.seconds?.generate ?? 0)} s`)}</div>
      <p class="cmp-note">Bars and labels show predicted change in gene activity. Nothing here was measured in a lab. <button class="link" type="button" data-compare-close>Back to the result</button></p></div>`;
  }

  function meaningView(r) {
    const { what, next } = explainResult(r);
    return `<div class="meaning" data-testid="meaning"><h3>What this means</h3><ul>${what.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
      <h3>What to do with it</h3><ul>${next.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></div>`;
  }

  /** The page's URL with the current form's params, ready to send to a colleague. */
  function linkFor(f) {
    const u = new URL(globalThis.location?.href || "https://opencell.example/");
    u.search = formToParams(f).toString();
    return u.toString();
  }

  function download(kind) {
    const r = S.result; if (!r) return;
    const now = new Date();
    if (kind === "copy") { Promise.resolve(copy(summaryText(r))).catch(() => {}); return; }
    const csv = kind === "csv";
    const blob = new Blob([csv ? resultCsv(r, now) : resultJson(r, S.sentRequest, now)], { type: csv ? "text/csv;charset=utf-8" : "application/json" });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = downloadName(r, kind, now);
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  // Opt-in only: nothing leaves the page unless the visitor ticks the box and presses the button.
  function shareBox() {
    const sh = S.share;
    if (sh.status === "done") return `<div class="share" data-testid="share"><p class="cap"><b>Sent.</b> Thank you. Only the treatment, the gene lists and your note were sent. No name, no address.</p></div>`;
    const msg = sh.status === "needconsent" ? `<p class="cap warn" role="alert">Tick the box first. Nothing was sent.</p>` : sh.status === "error" ? `<p class="cap warn" role="alert">${esc(sh.error || "Could not send.")}</p>` : "";
    return `<div class="share" data-testid="share"><div class="label">Help improve this tool</div>
      <p class="cap">The people who run this server collect runs to learn what visitors try. Sharing is your choice.</p>
      <label class="check"><input type="checkbox" name="share-consent" ${sh.consent ? "checked" : ""}> Send this run: the treatment, the genes it moved, and my note. No name or address.</label>
      <textarea name="share-note" rows="2" maxlength="500" placeholder="Optional note: what did you expect, what looked odd?">${esc(sh.note)}</textarea>
      <button class="ghost" type="button" data-share ${sh.status === "sending" ? "disabled" : ""}>${sh.status === "sending" ? "Sending…" : "Send this run"}</button>${msg}</div>`;
  }

  async function sendShare() {
    const sh = S.share;
    if (!sh.consent) { sh.status = "needconsent"; render(true); return; }
    sh.status = "sending"; render(true);
    const r = S.result, q = S.sentRequest || {};
    const run = { dataset: r.dataset, perturbation: q.perturbation, up: r.up, down: r.down, text: r.text, model: r.model };
    try { await api.share(run, sh.note); sh.status = "done"; } catch (e) { sh.status = "error"; sh.error = e.message; }
    render(true);
  }

  function technical(r) {
    const p = r.prompt || "";
    return `<dl class="stats" data-testid="technical"><div><dt>Prompt</dt><dd>${r.prompt_tokens.toLocaleString("en-US")} tokens</dd></div><div><dt>Answer</dt><dd>${r.new_tokens.toLocaleString("en-US")} tokens</dd></div><div><dt>Time</dt><dd>${fmtSeconds(r.seconds.generate)}</dd></div><div><dt>Speed</dt><dd>${r.tokens_per_second ?? "n/a"} tok/s</dd></div></dl>
      <details><summary>What the model was given</summary><pre>${esc(p.slice(0, 700))}${p.length > 700 ? "\n…" : ""}</pre><p class="cap">${p.length.toLocaleString("en-US")} characters in all. The wording is fixed by the model card.</p></details>`;
  }

  function cardView() {
    const c = S.card; if (!c) return "";
    const head = `<div class="label">What is ${esc(c.symbol)}? <button class="ghost x" type="button" data-card-close aria-label="Close">×</button></div>`;
    if (c.status === "loading") return `<div class="card gene-card" data-testid="gene-card" role="status" aria-busy="true"><span class="sr-only">Looking up ${esc(c.symbol)} in the public gene database…</span>${head}
      <p class="gname"><b>${esc(c.symbol)}</b></p><span class="sk line" style="width:62%;margin:10px 0 28px"></span>
      <span class="sk line" style="width:100%"></span><span class="sk line" style="width:96%;margin-top:10px"></span><span class="sk line" style="width:99%;margin-top:10px"></span><span class="sk line" style="width:92%;margin-top:10px"></span><span class="sk line" style="width:70%;margin-top:10px"></span>
      <div class="gfacts"><span class="sk line" style="width:34%"></span><span class="sk line" style="width:52%;margin:8px 0 18px"></span><span class="sk line" style="width:40%"></span><span class="sk line" style="width:66%;margin-top:8px"></span></div></div>`;
    if (c.status === "error") return `<div class="card gene-card err" data-testid="gene-card" role="alert">${head}<p class="muted">${esc(c.error)}</p></div>`;
    const d = c.data, hit = S.result && [...S.result.top_changes.up, ...S.result.top_changes.down].find((x) => x.gene === d.symbol);
    const pl = placeOf?.(d.symbol);
    const mtGene = /^MT-/.test(d.symbol) || d.location === "MT";
    const where = `<div class="kv" data-testid="gene-where"><span>Where the gene sits</span><b>${mtGene ? "Mitochondrial DNA, in the mitochondria" : d.location ? `Chromosome ${esc(d.location)}, in the nucleus` : "In the nucleus"}</b></div>`;
    const place = `<div class="kv" data-testid="gene-place"><span>Where its protein works</span>${pl ? `<b>${esc(pl.main[0].toUpperCase() + pl.main.slice(1))}</b><p class="pl-more">${pl.rest.length ? `Also found in the ${esc(pl.rest.join(", "))}. ` : ""}Source: ${esc(pl.source)}${pl.source === "Human Protein Atlas" ? `, reliability ${esc(pl.reliability.toLowerCase())}` : ""}.</p>` : `<b>Not known</b><p class="pl-more">No location in the public databases we use, so this gene is not shown on the cell.</p>`}</div>`;
    const change = hit ? `<div class="kv"><span>Predicted change</span><b class="${hit.lfc > 0 ? "up" : "down"}">${fmtLfc(hit.lfc)} (turned ${hit.lfc > 0 ? "up" : "down"})</b></div>` : "";
    return `<div class="card gene-card" data-testid="gene-card">${head}
      <p class="gname"><b>${esc(d.symbol)}</b></p><p class="gfull">${esc(d.name || "")}</p>
      ${d.summary ? `<p class="gsum">${esc(d.summary)}</p>` : `<p class="muted">The database has no description for this gene yet.</p>`}
      <div class="gfacts">${d.type ? `<div class="kv"><span>Kind</span><b>${esc(d.type[0].toUpperCase() + d.type.slice(1))}</b></div>` : ""}${where}${place}${change}</div>
      <p class="cap">This is the official scientific description, not our wording. Source: <a href="${esc(d.source_url)}" target="_blank" rel="noopener" title="Fetched ${esc((d.fetched_at || "").slice(0, 10))}">${esc(d.source)}</a>.</p></div>`;
  }
  async function openGene(symbol) {
    S.card = { symbol, status: "loading" }; render(true);
    try { const data = await api.gene(symbol); S.card = { symbol, status: "ok", data }; }
    catch (e) { S.card = { symbol, status: "error", error: e.kind === "notfound" ? `The public gene database has no entry called ${symbol}.` : e.message }; }
    render(true);
  }
  function applyPhase() {
    const r = side.querySelector("[data-testid=result]"); if (!r) return;
    r.classList.toggle("before", !S.after);
    r.querySelectorAll(".bars b[data-v]").forEach((b) => { b.textContent = S.after ? b.dataset.v : "0.00"; });
    r.querySelectorAll("[data-phase]").forEach((b) => b.setAttribute("aria-pressed", String((b.dataset.phase === "after") === S.after)));
  }

  function sourcesView() {
    const s = S.sources;
    if (S.sourcesErr) return `<div class="receipt"><div class="label">Real data behind the model</div><p class="muted">The public data sources could not be reached.</p></div>`;
    if (!s) return `<div class="receipt" aria-busy="true"><div class="label">Real data behind the model</div><span class="sk line" style="width:90%"></span><span class="sk line" style="width:76%;margin-top:10px"></span><span class="sk line" style="width:84%;margin-top:10px"></span></div>`;
    const li = (ok, html) => `<li class="${ok ? "" : "miss"}">${ok ? html : "Could not be reached"}</li>`;
    const m = s.model, t = s.tahoe, c = s.cellxgene;
    return `<div class="receipt" data-testid="sources"><div class="label">Real data behind the model <small>(fetched live)</small></div><ul class="facts">
      ${li(c.ok, `<b>${fmtCount(c.human_cells)}</b> human cells in <a href="https://cellxgene.cziscience.com/datasets" target="_blank" rel="noopener">CZ CELLxGENE Discover</a>, across ${c.human_datasets?.toLocaleString("en-US")} datasets. CellGemma learned what a normal cell looks like from data like this.`)}
      ${li(t.ok, `<b>${fmtCount(t.cells)}</b> cells in <a href="https://huggingface.co/datasets/tahoebio/Tahoe-100M" target="_blank" rel="noopener">Tahoe-100M</a>, a drug screen it was fine-tuned on.`)}
      ${li(m.ok, `<b>${(m.downloads ?? 0).toLocaleString("en-US")}</b> downloads of <a href="https://huggingface.co/google/cellgemma-e4b" target="_blank" rel="noopener">google/cellgemma-e4b</a>, ${esc(m.license || "")} licence.`)}
    </ul><p class="cap">The control cells above are real cells shipped with the model, not simulated.</p></div>`;
  }

  function hostedDown() {
    return `<div class="receipt err" role="alert"><div class="label">The service is not available</div><p class="muted">${esc(S.error?.message || "Try again in a moment.")} <button class="ghost" type="button" data-retry>Try again</button> <button class="ghost" type="button" data-change-mode>Other ways to run</button></p></div>`;
  }

  function errorView() {
    const e = S.error; if (!e) return "";
    if (S.offline) return `<div class="receipt err" role="alert"><div class="label">Model not reachable</div><p class="muted">${esc(e.message)} The three published examples still work. <button class="ghost" type="button" data-retry>Try again</button></p></div>`;
    const fix = isHosted && (e.kind === "quota" || e.kind === "auth") ? ` <button class="ghost" type="button" data-change-mode>${e.kind === "quota" ? "Other ways to run" : "Sign in again"}</button>` : e.kind === "auth" ? ` <button class="ghost" type="button" data-change-server>Enter the key</button>` : e.kind === "busy" ? " Nothing is wrong with your input." : "";
    return `<div class="receipt err" role="alert" data-testid="error"><div class="label">${S.status === "invalid" ? "Check the form" : "That did not work"}</div><p class="muted">${esc(e.message)}${fix}</p></div>`;
  }

  // Three columns, as designed: what you ran on the left, the cell in the middle, what came back on the right.
  let shownGene = null;
  function render(keepScroll) {
    const app = side.closest(".app");
    const openGeneSym = S.status === "done" && S.card ? S.card.symbol : null;
    if (openGeneSym !== shownGene) { shownGene = openGeneSym; onGene?.(openGeneSym); }
    const done = !S.offline && !C.open && S.form && S.status === "done" && S.result;
    const gene = done && S.card;
    const head = `<div class="step"><span>Live model</span></div><h2>Run on the model</h2>
      <p class="body">Reads a real cell and predicts which genes move.</p>`;
    const bar = !S.form || S.offline || C.open ? "" : isHosted
      ? `<p class="connbar" data-testid="connbar"><b>Hosted</b> by Health Labs · <span data-testid="runsleft">${api.runsLeft == null ? "" : `${api.runsLeft} of ${api.freeRuns} free runs left`}</span>${api.lastStatus?.queued ? ` · ${api.lastStatus.queued} in line` : ""}</p>`
      : `<p class="connbar own" data-testid="connbar">Connected to <b>${esc(api.base === "/api" ? "the built-in connection" : api.base)}</b> · <button type="button" class="link" data-change-server>Change</button></p>`;
    const fit = `<div class="fit"><span>Research only</span><p>Predictions are hypotheses to test in a lab. They are not checked against a real experiment here, and the model is not for diagnosis or patient care.</p></div>`;
    let left, right = "";
    if (done && S.compare) { left = compareView(S.result); }
    else if (gene) { left = geneList(S.result); right = cardView(); }
    else if (done) { left = runCard(S.result); right = resultView(S.result); }
    else {
      const body = isHosted && S.offline ? hostedDown() : C.open || S.offline ? connectView(C, { reason: S.offline && !C.open ? S.error?.message || "Nothing answered." : "" })
        : !S.form ? `<div class="sk-form" role="status" aria-busy="true"><span class="sr-only">Connecting to the model server…</span>
            <span class="sk line" style="width:84px;margin-top:18px"></span><div class="sk-row"><span class="sk chip" style="width:112px"></span><span class="sk chip" style="width:132px"></span><span class="sk chip" style="width:92px"></span></div>
            <span class="sk line" style="width:96px;margin-top:22px"></span><div class="sk-grid"><span class="sk btn"></span><span class="sk btn"></span><span class="sk btn"></span><span class="sk btn"></span></div>
            <span class="sk line" style="width:130px;margin-top:26px"></span><span class="sk field" style="margin-top:8px"></span><span class="sk line" style="width:70%;margin-top:12px"></span>
            <span class="sk line" style="width:110px;margin-top:26px"></span><span class="sk field" style="margin-top:8px"></span><span class="sk field" style="margin-top:12px"></span></div>`
        : `${S.status === "running" ? running() : ""}${S.status === "error" || S.status === "invalid" ? errorView() : ""}${form()}${sourcesView()}`;
      left = `<div class="card formcard">${head}${bar}${body}</div>${fit}`;
    }
    const mode = done && S.compare ? "compare" : gene ? "gene" : done ? "result" : "form";
    side.dataset.mode = mode;
    if (app) app.dataset.mode = mode;
    app?.classList.toggle("live-3", true);
    app?.classList.toggle("no-right", !right);
    side.innerHTML = `<div class="pane pane-l">${left}${done ? fit : ""}</div>${right ? `<div class="pane pane-r">${right}</div>` : ""}`;
    side.classList.remove("swap"); void side.offsetWidth; side.classList.add("swap");
    // bring what just happened into view: the progress card while it runs, or the problem
    const focus = side.querySelector(S.status === "running" ? ".run-card" : S.status === "error" || S.status === "invalid" ? "[role=alert]" : "x-none");
    if (focus && !keepScroll) focus.scrollIntoView?.({ block: "start", behavior: "smooth" });
  }

  /* ---------------------------------------------------------------- events */
  side.addEventListener("click", (ev) => {
    const pk = ev.target.closest("[data-poke]");
    if (pk && S.form && !pk.disabled) {
      const f = formForKind(pk.dataset.poke, S.datasets);
      if (f) { f.maxTokens = S.form.maxTokens; S.form = f; S.status = "idle"; S.error = null; S.card = null; render(); onLook?.(f.dataset, f.cell); onPoke?.(pk.dataset.poke, 4); }
      return;
    }
    const g = ev.target.closest("[data-gene]");
    if (g) { openGene(g.dataset.gene); return; }
    if (ev.target.closest("[data-card-close]")) { S.card = null; render(true); return; }
    if (ev.target.closest("[data-change-treatment]")) { S.status = "idle"; S.card = null; render(); onPoke?.(S.form?.kind, 4); return; }
    if (ev.target.closest("[data-compare]")) { S.compare = true; S.card = null; render(true); return; }
    if (ev.target.closest("[data-compare-close]")) { S.compare = false; render(true); return; }
    if (ev.target.closest("[data-more]")) { S.all = !S.all; render(true); return; }
    const ph = ev.target.closest("[data-phase]");
    if (ph) { clearTimeout(S.phaseTimer); S.after = ph.dataset.phase === "after"; onPhase?.(S.after); applyPhase(); return; }
    const p = ev.target.closest("[data-preset]");
    if (p && S.form) { S.form = { ...formFromPreset(PRESETS.find((x) => x.id === p.dataset.preset)), maxTokens: S.form.maxTokens }; S.status = "idle"; S.error = null; S.card = null; render(); onLook?.(S.form.dataset, S.form.cell); onPoke?.(S.form.kind, 4); return; }
    if (ev.target.closest("[data-cancel]")) { cancel(); return; }
    if (ev.target.closest("[data-retry]")) { enter(); return; }
    if (ev.target.closest("[data-change-server]")) { C.open = true; C.result = null; render(); return; }
    const pa = ev.target.closest("[data-path]");
    if (pa) { C.path = pa.dataset.path; render(true); return; }
    const cp = ev.target.closest("[data-copy]");
    if (cp) { Promise.resolve(copy(cp.dataset.copy)).then(() => { cp.textContent = "Copied"; }, () => { cp.textContent = "Select and copy"; }); return; }
    if (ev.target.closest("[data-makekey]")) { C.key = makeKey(); C.result = null; render(true); return; }
    if (ev.target.closest("[data-share]")) { sendShare(); return; }
    const dl = ev.target.closest("[data-dl]");
    if (dl) { download(dl.dataset.dl); if (dl.dataset.dl === "copy") { dl.textContent = "Copied"; } return; }
    const ln = ev.target.closest("[data-link]");
    if (ln && S.form) { Promise.resolve(copy(linkFor(S.form))).then(() => { ln.textContent = "Copied"; }, () => { ln.textContent = "Select and copy"; }); return; }
    if (ev.target.closest("[data-change-mode]")) { onMode?.(); return; }
    if (ev.target.closest("[data-forget]")) { if (store) forgetConnection(store); C.base = ""; C.key = ""; C.result = null; render(true); return; }
  });
  side.addEventListener("input", (ev) => {
    const t = ev.target;
    if (t.closest?.("#cf")) { if (t.name === "remember") C.remember = t.checked; else if (t.name in C) C[t.name] = t.value; return; }
    if (t.name === "share-consent") { S.share.consent = t.checked; return; }
    if (t.name === "share-note") { S.share.note = t.value; return; }
    if (!S.form || !t.name) return;
    S.form[t.name] = t.value; markPresets();
    if (t.name === "maxTokens") { const em = t.parentElement?.querySelector("em"); if (em) em.textContent = ANSWER_LENGTHS.find((o) => o.tokens === answerTokens(t.value))?.note || ""; }
  });
  side.addEventListener("change", (ev) => {
    const t = ev.target;
    if (t.closest?.("#cf")) { if (t.name === "remember") C.remember = t.checked; return; }
    if (t.name === "share-consent") { S.share.consent = t.checked; if (t.checked && S.share.status === "needconsent") S.share.status = "idle"; return; }
    if (!S.form || t.name !== "dataset") return;
    S.form.dataset = t.value;
    S.form.kind = KIND_FOR[dataset()?.kind] || "drug";
    S.form.cell = 1; S.status = "idle"; S.error = null;
    render(); onLook?.(S.form.dataset, S.form.cell);
  });
  side.addEventListener("submit", (ev) => {
    ev.preventDefault();
    if (ev.target.id === "cf") { connect(); return; }
    if (S.status !== "running") run();
  });

  async function connect() {
    if (C.busy) return;
    C.busy = true; C.result = null; render(true);
    let r;
    try { r = await test({ base: C.base, key: C.key }); } catch { r = { ok: false, code: "offline", title: "Nothing answered at that address.", fix: "" }; }
    C.busy = false; C.result = r;
    if (r.ok || r.code === "loading") {
      api.setConnection({ base: r.base, key: C.key }); C.base = r.base;
      if (store) saveConnection(store, { base: r.base, key: C.key, remember: C.remember });
    }
    if (r.ok) { S.datasets = []; S.form = null; await enter(); return; }
    render(true);
  }

  return { enter, exit, run, openGene, state: S };
}
