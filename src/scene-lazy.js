// The page shows its text, buttons and fonts first. The 3D engine (about 500 kB) loads in parallel and the cell appears when it is ready.
// Until then, calls made on the scene are remembered and replayed in order, so the page never waits for it.
export function lazyScene(canvas, pinsEl, opts = {}) {
  let real = null;
  const queue = [];
  const ready = import("./cell3d.js").then(({ CellScene }) => {
    real = new CellScene(canvas, pinsEl, opts);
    for (const [name, args] of queue.splice(0)) real[name]?.(...args);
    canvas.dataset.ready = "1";
    opts.onReady?.(real);
    return real;
  });
  const proxy = new Proxy({}, {
    get(_, key) {
      if (key === "ready") return ready;
      if (real) { const v = real[key]; return typeof v === "function" ? v.bind(real) : v; }
      return (...args) => { queue.push([key, args]); };
    },
  });
  return proxy;
}
