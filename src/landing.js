// Landing page: fonts, the design system, the live hero cell, the video, the reveal motion and the repo links. The 3D engine loads late.
import "@fontsource-variable/inter";
import "./landing.css";
import { siteConfig } from "./site.js";
import { initMotion } from "./landing-motion.js";

const cfg = siteConfig();
document.querySelectorAll("[data-repo]").forEach((a) => { a.href = cfg.repo; });

const tb = document.getElementById("tb");
const onScroll = () => tb?.classList.toggle("on", scrollY > 8);
addEventListener("scroll", onScroll, { passive: true }); onScroll();

const stage = document.querySelector("[data-hero]");
if (stage) import("./hero3d.js").then((m) => m.mountHero(stage));

// the launch video loads only when asked for
const player = document.querySelector("[data-player]");
player?.querySelector("button.play")?.addEventListener("click", () => {
  const v = document.createElement("video");
  v.src = "/media/launch.mp4"; v.controls = true; v.autoplay = true; v.playsInline = true; v.preload = "auto";
  v.poster = player.querySelector("img")?.src || "";
  v.setAttribute("aria-label", "OpenCell launch video");
  player.appendChild(v); player.classList.add("playing");
  v.play?.().catch(() => {});
});

initMotion();
