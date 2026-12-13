// Bundles scripts/rating-match.ts (and the shared TS it imports) with esbuild,
// then runs it with the given arguments.
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";

mkdirSync("tmp", { recursive: true });
await build({
  entryPoints: ["scripts/rating-match.ts"],
  outfile: "tmp/rating-match.mjs",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  external: ["maia3-js", "chess.js", "stockfish", "onnxruntime-node"],
  logLevel: "warning",
});
const r = spawnSync(process.execPath, ["tmp/rating-match.mjs", ...process.argv.slice(2)], { stdio: "inherit" });
process.exit(r.status ?? 1);
