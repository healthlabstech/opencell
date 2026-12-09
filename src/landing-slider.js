// The before and after slider: drag, touch or arrow keys. The list of genes fills as the cell moves toward the predicted side.
export function initSlider() {
  const root = document.querySelector("[data-ba]"), list = document.querySelector("[data-balist]");
  if (!root) return;
  const handle = root.querySelector(".ba-h"), vals = [...(list?.querySelectorAll("li b") || [])];
  let p = 40;
  const set = (v) => {
    p = Math.max(0, Math.min(100, v));
    root.style.setProperty("--p", p + "%"); handle.setAttribute("aria-valuenow", String(Math.round(p)));
    // the further the line goes left, the more of the predicted cell shows, and the more of each bar fills
    const k = 1 - p / 100; list?.style.setProperty("--k", k.toFixed(3));
    list?.querySelectorAll("li i").forEach((i) => i.style.setProperty("--k", k.toFixed(3)));
    vals.forEach((b) => { const v = +b.dataset.v * k; b.textContent = (v >= 0 ? "+" : "−") + Math.abs(v).toFixed(2); });
  };
  const at = (ev) => { const r = root.getBoundingClientRect(); set(((ev.clientX - r.left) / r.width) * 100); };
  let down = false;
  root.addEventListener("pointerdown", (ev) => { down = true; root.setPointerCapture(ev.pointerId); at(ev); stopDemo(); });
  root.addEventListener("pointermove", (ev) => { if (down) at(ev); });
  root.addEventListener("pointerup", () => { down = false; }); root.addEventListener("pointercancel", () => { down = false; });
  handle.addEventListener("keydown", (ev) => {
    const step = ev.shiftKey ? 10 : 4;
    if (ev.key === "ArrowLeft") { set(p - step); ev.preventDefault(); } else if (ev.key === "ArrowRight") { set(p + step); ev.preventDefault(); }
    else if (ev.key === "Home") { set(0); ev.preventDefault(); } else if (ev.key === "End") { set(100); ev.preventDefault(); }
    stopDemo();
  });
  // once, when it scrolls into view: a slow sweep so people see that it moves (not for reduced motion)
  let raf = 0, demoDone = false;
  const stopDemo = () => { demoDone = true; cancelAnimationFrame(raf); };
  set(40);
  if (!matchMedia("(prefers-reduced-motion: reduce)").matches && "IntersectionObserver" in window) {
    const io = new IntersectionObserver((es) => {
      if (!es[0].isIntersecting || demoDone) return; io.disconnect(); demoDone = true;
      const t0 = performance.now(), from = 92, to = 40, dur = 2800;
      set(from);
      const tick = (t) => { const x = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - x, 3); set(from + (to - from) * e); if (x < 1 && demoDone) raf = requestAnimationFrame(tick); };
      raf = requestAnimationFrame(tick);
    }, { threshold: 0.55 });
    io.observe(root);
  }
}
