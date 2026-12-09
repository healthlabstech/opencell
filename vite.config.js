import { defineConfig } from "vite";
import { resolve } from "node:path";

// The page calls "/api/...". In dev and preview that is forwarded to a CellGemma server.
// Point it at your own server with CELLGEMMA_UPSTREAM=http://host:8811 (default: a server on this computer).
// You can also skip the proxy: the Connect screen takes any address.
const target = process.env.CELLGEMMA_UPSTREAM || "http://localhost:8811";
const proxy = { "/api": { target, changeOrigin: true, rewrite: (p) => p.replace(/^\/api/, ""), timeout: 300000, proxyTimeout: 300000 } };

export default defineConfig({
  build: { target: "es2022", rollupOptions: { output: { manualChunks: (id) => (id.includes("node_modules/three/") ? "three" : undefined) }, input: { main: resolve("index.html"), app: resolve("app/index.html"), simulations: resolve("simulations/index.html"), benchmarks: resolve("benchmarks/index.html"), privacy: resolve("privacy/index.html"), models: resolve("models/index.html"), cellgemma: resolve("cellgemma/index.html") } } },
  server: { proxy },
  preview: { proxy },
  test: { include: ["tests/unit/**/*.test.js"], environment: "node", testTimeout: 30000 },
});
