// A field of dots: one dot per compound in a library, scored in a sweep. A few real, named picks are lifted out.
// Dot positions and colours are decorative. Only the named picks mean anything.
const lerp = (a, b, t) => a + (b - a) * t;
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const STOPS = [hex("#E4E6EA"), hex("#E9B3AD"), hex("#D4574E")];
function colorFor(s) {
  const t = Math.min(1, s * 1.7);
  const a = t < 0.5 ? STOPS[0] : STOPS[1], b = t < 0.5 ? STOPS[1] : STOPS[2], k = t < 0.5 ? t * 2 : (t - 0.5) * 2;
  return `rgb(${lerp(a[0], b[0], k) | 0},${lerp(a[1], b[1], k) | 0},${lerp(a[2], b[2], k) | 0})`;
}
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

export class ScreenField {
  constructor(canvas) {
    this.canvas = canvas; this.ctx = canvas.getContext("2d");
    this.active = false; this.count = 15000; this.picks = []; this.prog = 0; this.running = false;
    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }
  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    this.canvas.width = Math.max(1, w * dpr); this.canvas.height = Math.max(1, h * dpr);
    this.w = w; this.h = h; this.dpr = dpr;
    if (w) this.layout();
    this.dirty = true;
  }
  layout() {
    const N = this.count, top = this.w < 600 ? 120 : 150, bottom = 64;
    const R = Math.max(40, Math.min(this.w * 0.43, (this.h - top - bottom) / 2 - 8));
    this.cx = this.w / 2; this.cy = top + (this.h - top - bottom) / 2; this.R = R;
    this.pos = new Float32Array(N * 2);
    const g = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < N; i++) {
      const r = Math.sqrt((i + 0.5) / N) * R, a = i * g;
      this.pos[i * 2] = this.cx + Math.cos(a) * r; this.pos[i * 2 + 1] = this.cy + Math.sin(a) * r;
    }
    this.dot = Math.max(1.3, (R / Math.sqrt(N)) * 1.15);
  }
  // picks: [[name, tag], ...]
  show(count, picks) {
    this.count = count;
    if (this.w) this.layout();
    const r = rng(count * 7 + 3);
    this.scores = new Float32Array(count);
    for (let i = 0; i < count; i++) this.scores[i] = Math.pow(r(), 14) * 0.7;
    this.colors = Array.from(this.scores, colorFor);
    const step = Math.floor(count / (picks.length + 1));
    const lo = Math.floor(count * 0.35);
    this.picks = picks.map(([name, tag], k) => {
      const i = lo + ((k * 2713 + 911) % Math.floor(count * 0.6));
      this.scores[i] = 0.9; this.colors[i] = colorFor(0.9);
      return { i, name, tag };
    });
    this.prog = 0; this.running = true; this.t0 = performance.now(); this.dirty = true;
  }
  setActive(a) { this.active = a; this.dirty = true; }
  loop(now) {
    requestAnimationFrame(this.loop);
    if (!this.active || !this.w || !this.scores) return;
    if (this.running) { this.prog = Math.min(1, (now - this.t0) / 2600); if (this.prog >= 1) this.running = false; this.dirty = true; }
    if (!this.running && this.picks.length) this.dirty = true;
    if (!this.dirty) return;
    this.draw(now);
    this.dirty = this.running || this.picks.length > 0;
  }
  draw(now) {
    const c = this.ctx, N = this.count, d = this.dot;
    c.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    c.clearRect(0, 0, this.w, this.h);
    const scored = Math.floor(this.prog * N);
    c.fillStyle = "rgba(255,255,255,0.7)";
    c.beginPath(); c.arc(this.cx, this.cy, this.R + 16, 0, Math.PI * 2); c.fill();
    c.strokeStyle = "#D9E4F5"; c.lineWidth = 1; c.stroke();
    c.fillStyle = "#E7DFD1";
    for (let i = scored; i < N; i++) c.fillRect(this.pos[i * 2] - d / 2, this.pos[i * 2 + 1] - d / 2, d, d);
    for (let i = 0; i < scored; i++) { c.fillStyle = this.colors[i]; c.fillRect(this.pos[i * 2] - d / 2, this.pos[i * 2 + 1] - d / 2, d, d); }
    if (this.running) {
      c.strokeStyle = "rgba(255,90,77,0.6)"; c.lineWidth = 2;
      c.beginPath(); c.arc(this.cx, this.cy, Math.sqrt(this.prog) * this.R, 0, Math.PI * 2); c.stroke();
      return;
    }
    const pulse = 0.5 + 0.5 * Math.sin(now / 420);
    c.font = "600 12.5px Inter Variable, Inter, sans-serif"; c.textBaseline = "middle";
    this.picks.forEach((p) => {
      const x = this.pos[p.i * 2], y = this.pos[p.i * 2 + 1];
      const right = x < this.cx;
      c.fillStyle = "#D4574E"; c.beginPath(); c.arc(x, y, 5.5, 0, Math.PI * 2); c.fill();
      c.strokeStyle = `rgba(255,90,77,${0.35 + 0.35 * pulse})`; c.lineWidth = 2;
      c.beginPath(); c.arc(x, y, 12 + pulse * 4, 0, Math.PI * 2); c.stroke();
      const label = p.name, tag = p.tag, w = c.measureText(label).width + c.measureText(tag).width + 34;
      const lx = right ? x + 22 : x - 22 - w, ly = y - 24;
      c.strokeStyle = "rgba(22,18,15,0.4)"; c.lineWidth = 1; c.beginPath(); c.moveTo(x + (right ? 8 : -8), y - 6); c.lineTo(right ? lx : lx + w, ly + 12); c.stroke();
      c.fillStyle = "rgba(255,255,255,0.96)"; c.strokeStyle = "#D9E4F5";
      c.beginPath(); c.roundRect(lx, ly, w, 24, 12); c.fill(); c.stroke();
      c.fillStyle = "#0F1B2D"; c.textAlign = "left"; c.fillText(label, lx + 12, ly + 12.5);
      c.fillStyle = "#8A8076"; c.font = "500 11.5px Inter Variable, Inter, sans-serif"; c.fillText(tag, lx + 18 + c.measureText(label).width + 4, ly + 12.5);
      c.font = "600 12.5px Inter Variable, Inter, sans-serif";
    });
  }
}
