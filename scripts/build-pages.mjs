// Builds dist/pages for Cloudflare Pages (woodpusher.pages.dev): the same
// static client, plus a _worker.js that forwards /api/* (HTTP and
// WebSocket) to the main Worker so both domains share one backend.
import fs from "node:fs";
const API_ORIGIN = process.env.API_ORIGIN ?? "https://woodpusher.riftbound-town-server.workers.dev";
fs.rmSync("dist/pages", { recursive: true, force: true });
fs.cpSync("dist/client", "dist/pages", { recursive: true });
fs.writeFileSync(
  "dist/pages/_worker.js",
  `const API = ${JSON.stringify(API_ORIGIN)};
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname.startsWith("/api/")) {
      const target = new URL(url.pathname + url.search, API);
      const headers = new Headers(req.headers);
      headers.set("X-Forwarded-Host", url.host);
      // Pass the visitor's IP to the API, proven by a shared secret, so
      // per-IP limits don't lump every pages.dev visitor together.
      headers.delete("X-WP-Proxy");
      headers.delete("X-WP-Client-IP");
      if (env.PROXY_SECRET) {
        headers.set("X-WP-Proxy", env.PROXY_SECRET);
        const ip = req.headers.get("CF-Connecting-IP");
        if (ip) headers.set("X-WP-Client-IP", ip);
      }
      const hasBody = req.method !== "GET" && req.method !== "HEAD";
      return fetch(new Request(target, { method: req.method, headers, body: hasBody ? req.body : undefined, redirect: "manual" }));
    }
    return env.ASSETS.fetch(req);
  },
};
`,
);
fs.writeFileSync("dist/pages/_routes.json", JSON.stringify({ version: 1, include: ["/api/*"], exclude: [] }));
console.log("dist/pages ready, API ->", API_ORIGIN);
