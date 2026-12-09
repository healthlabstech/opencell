// Landing page: fonts, the design system, the live hero cell, the video, the reveal motion and the repo links. The 3D engine loads late.
import "@fontsource-variable/inter";
import "./landing.css";
import { siteConfig } from "./site.js";
import { initMotion } from "./landing-motion.js";
import { initSlider } from "./landing-slider.js";

const cfg = siteConfig();
document.querySelectorAll("[data-repo]").forEach((a) => { a.href = cfg.repo; });

const tb = document.getElementById("tb");
const onScroll = () => tb?.classList.toggle("on", scrollY > 8);
addEventListener("scroll", onScroll, { passive: true }); onScroll();

const stage = document.querySelector("[data-hero]");
if (stage) import("./hero3d.js").then((m) => m.mountHero(stage));

// the launch video loads only when asked for
const player = document.querySelector("[data-player]");
// phones get the vertical reel, everyone else the wide film
const tall = matchMedia("(max-width: 720px)");
function pickFilm() {
  if (!player) return;
  const img = player.querySelector("img"), lab = player.querySelector("[data-label]");
  const on = tall.matches;
  player.classList.toggle("tall", on);
  if (img) { img.src = on ? img.dataset.posterTall : img.dataset.posterWide; img.width = on ? 720 : 1920; img.height = on ? 1280 : 1080; }
  if (lab) lab.textContent = on ? "Watch the reel · 0:34" : "Watch the film · 0:45";
  const cap = document.querySelector("[data-cap]"); if (cap) cap.textContent = on ? "Why we are building OpenCell, in 34 seconds." : "Why we are building OpenCell, in 45 seconds.";
}
pickFilm(); tall.addEventListener?.("change", pickFilm);
player?.querySelector("button.play")?.addEventListener("click", () => {
  const v = document.createElement("video");
  v.src = tall.matches ? "/media/launch-reel.mp4" : "/media/launch.mp4"; v.controls = true; v.autoplay = true; v.playsInline = true; v.preload = "auto";
  v.poster = player.querySelector("img")?.src || "";
  v.setAttribute("aria-label", "OpenCell launch video");
  player.appendChild(v); player.classList.add("playing");
  v.play?.().catch(() => {});
});

initMotion();
initSlider();
