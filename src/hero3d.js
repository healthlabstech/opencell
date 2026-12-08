// The live 3D cell in the landing hero. It loads only after the poster image has painted and the page is idle (or the visitor asks for it),
// so it never competes with the first paint. It shows a real CellGemma run (public/data/hero-sample.json), the same scene as the app.
import { lazyScene } from "./scene-lazy.js";

export function mountHero(stage, { auto = true } = {}) {
  if (!stage || stage.dataset.mounted) return;
  stage.dataset.mounted = "1";
  const pinsEl = stage.querySelector("[data-pins]");
  const canvas = document.createElement("canvas");
  canvas.className = "hero-gl"; canvas.setAttribute("aria-label", "Interactive 3D cell. Drag to turn it."); canvas.setAttribute("role", "img");
  stage.insertBefore(canvas, pinsEl);
  stage.classList.add("loading");
  let started = false;

  const start = async () => {
    if (started) return; started = true;
    try {
      const sample = await fetch("/data/hero-sample.json").then((r) => r.json());
      const scene = lazyScene(canvas, pinsEl, { onInteract: () => stage.classList.add("touched") });
      const real = await scene.ready;
      real.setOnDemand(true);
      real.setView("cut");
      real.setTargets({ marker: 0, attach: 0, health: 1 });
      real.setGeneDots(sample.table, sample.up, sample.down, sample.dataset, "genes");
      real.dotsOn = true;
      real.setGenes(sample.top_changes.up.slice(0, 2), sample.top_changes.down.slice(0, 2), { always: true });
      real.setFit({ cx: 0.5, cy: 0.55, width: 400, refW: 560, refH: 560 });
      // let the first frames draw before the crossfade so the swap from the poster is seamless
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      stage.classList.remove("loading"); stage.classList.add("live");
      // draw only while it is on screen
      const io = new IntersectionObserver((es) => es.forEach((e) => { real.pause(!e.isIntersecting); if (e.isIntersecting) real.wake(); }), { threshold: 0.05 });
      io.observe(stage);
      new ResizeObserver(() => { real.resize(); real.wake(); }).observe(stage);
      window.__hero = real;
    } catch (e) { stage.classList.remove("loading"); started = false; stage.dataset.failed = "1"; }
  };

  stage.querySelector("[data-explore]")?.addEventListener("click", start);
  stage.addEventListener("pointerenter", () => { if (!matchMedia("(pointer: coarse)").matches) start(); }, { once: true });
  const saveData = navigator.connection?.saveData;
  const narrow = matchMedia("(max-width: 900px)").matches;
  if (auto && !saveData && !narrow) {
    // the cell takes a moment of work to build, so it waits until the page has settled, and starts sooner if the visitor does anything
    const go = () => { cleanup(); start(); };
    const evs = ["pointerdown", "keydown", "wheel", "touchstart"];
    const cleanup = () => { evs.forEach((e) => removeEventListener(e, go)); clearTimeout(timer); };
    evs.forEach((e) => addEventListener(e, go, { once: true, passive: true }));
    let timer = 0;
    const arm = () => { timer = setTimeout(() => (window.requestIdleCallback ? requestIdleCallback(go, { timeout: 2000 }) : go()), 6000); };
    if (document.readyState === "complete") arm(); else addEventListener("load", arm, { once: true });
  }
}
