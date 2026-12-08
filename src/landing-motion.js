// Clean, quiet motion for the landing page: GSAP and ScrollTrigger load when the browser is idle,
// are skipped for reduced motion, and the page is fully visible without them. Only content below the fold is hidden first.
export function initMotion() {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const els = [...document.querySelectorAll("[data-reveal]")];
  const below = els.filter((el) => el.getBoundingClientRect().top > innerHeight * 0.92);
  below.forEach((el) => { el.style.opacity = "0"; el.style.transform = "translateY(28px)"; });
  const run = async () => {
    const [{ gsap }, { ScrollTrigger }] = await Promise.all([import("gsap"), import("gsap/ScrollTrigger")]);
    gsap.registerPlugin(ScrollTrigger);
    below.forEach((el) => { el.style.opacity = ""; el.style.transform = ""; });
    gsap.set(below, { opacity: 0, y: 28 });
    ScrollTrigger.batch(below, {
      start: "top 88%", once: true,
      onEnter: (b) => gsap.to(b, { opacity: 1, y: 0, duration: 0.9, ease: "power3.out", stagger: 0.08, overwrite: true, clearProps: "transform" }),
    });
    // headline numbers count up once
    document.querySelectorAll("[data-count]").forEach((el) => {
      const m = el.textContent.match(/^(\d+)(.*)$/); if (!m) return;
      const end = +m[1], tail = m[2], o = { v: 0 };
      el.textContent = "0" + tail;
      ScrollTrigger.create({ trigger: el, start: "top 90%", once: true, onEnter: () => gsap.to(o, { v: end, duration: 1.3, ease: "power2.out", onUpdate: () => { el.textContent = Math.round(o.v) + tail; } }) });
    });
    // the poster of the video and the nucleus picture drift a little slower than the page
    gsap.utils.toArray(".inside .vis img, .watch .player > img").forEach((img) => {
      gsap.fromTo(img, { yPercent: -3 }, { yPercent: 3, ease: "none", scrollTrigger: { trigger: img, start: "top bottom", end: "bottom top", scrub: 0.6 } });
    });
  };
  const idle = window.requestIdleCallback || ((f) => setTimeout(f, 600));
  idle(run, { timeout: 2500 });
}
