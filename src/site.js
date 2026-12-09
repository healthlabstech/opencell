// Things every page shares: where the code lives, the footer, and the runtime settings the site owner can change without a rebuild.
export const CREDIT_URL = "https://www.healthlabs.tech/";
export const REPO_URL = "https://github.com/healthlabstech/opencell";
export const MODEL_URL = "https://huggingface.co/google/cellgemma-e4b";

/** /config.js can set window.CELLGEMMA = { gateway: "https://api.your-domain.com", repo: "https://github.com/you/fork" } */
export function siteConfig(win = typeof window !== "undefined" ? window : {}) {
  const c = win.CELLGEMMA || {};
  const clean = (u) => String(u || "").replace(/\/+$/, "");
  return { gateway: clean(c.gateway), repo: clean(c.repo) || REPO_URL };
}

export function footerHtml(repo = REPO_URL) {
  return `<footer class="foot" data-testid="footer"><span class="fl"><span class="mark" aria-hidden="true"></span><span>© <a href="${CREDIT_URL}" target="_blank" rel="noopener">Health Labs</a> · Open source, Apache-2.0</span></span>
    <nav aria-label="Footer"><a href="/simulations/">Simulations</a><a href="/benchmarks/">Reported benchmarks</a><a href="/privacy/">Privacy</a><a href="/cellgemma/">CellGemma guide</a><a href="${repo}" target="_blank" rel="noopener">GitHub</a><a href="${MODEL_URL}" target="_blank" rel="noopener">CellGemma by Google DeepMind</a></nav>
    <span class="rs">Research use only. Not for diagnosis or patient care.</span></footer>`;
}
