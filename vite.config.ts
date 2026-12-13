import { defineConfig } from "vite";
import preact from "@preact/preset-vite";
import { fileURLToPath } from "node:url";

export default defineConfig({
  plugins: [preact()],
  resolve: {
    alias: [
      // WASM-only ONNX Runtime that loads its .wasm from /ort/ (public/ort);
      // the default bundle inlines a 29 MB WebGPU build we don't use.
      { find: /^onnxruntime-web$/, replacement: fileURLToPath(new URL("./node_modules/onnxruntime-web/dist/ort.wasm.min.mjs", import.meta.url)) },
    ],
  },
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
