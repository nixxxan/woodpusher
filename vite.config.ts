import { defineConfig } from "vite";
import preact from "@preact/preset-vite";

export default defineConfig({
  plugins: [preact()],
  root: ".",
  publicDir: "public",
  build: { outDir: "dist/client", target: "es2022", sourcemap: false, chunkSizeWarningLimit: 1500 },
  worker: { format: "es" },
  optimizeDeps: { exclude: ["onnxruntime-web", "maia3-js"] },
  server: {
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    },
    proxy: { "/api": { target: "http://localhost:8787", ws: true } },
  },
  test: { include: ["tests/**/*.test.ts"], environment: "node" },
});
