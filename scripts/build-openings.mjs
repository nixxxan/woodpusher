// Build public/openings/list.json from the Lichess chess-openings TSV files
// (CC0-1.0, https://github.com/lichess-org/chess-openings).
//
//   node scripts/build-openings.mjs <folder with a.tsv … e.tsv>
//
// Each row becomes [eco, name, "e2e4 e7e5 …", epd]: the EPD (board, side,
// castling, en passant) is how the explorer names any position it reaches.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { Chess } from "chess.js";

const dir = process.argv[2];
if (!dir) {
  console.error("usage: node scripts/build-openings.mjs <folder with a.tsv … e.tsv>");
  process.exit(1);
}

const epdOf = (fen) => fen.split(" ").slice(0, 4).join(" ");
const out = [];
const seen = new Set();
for (const f of ["a", "b", "c", "d", "e"]) {
  const lines = readFileSync(join(dir, `${f}.tsv`), "utf8").split(/\r?\n/);
  for (const line of lines.slice(1)) {
    if (!line.trim()) continue;
    const [eco, name, pgn] = line.split("\t");
    if (!/^[A-E]\d\d$/.test(eco ?? "") || !name || !pgn) {
      console.warn("skipped:", line.slice(0, 80));
      continue;
    }
    const c = new Chess();
    const ucis = [];
    let ok = true;
    for (const tok of pgn.split(/\s+/)) {
      if (!tok || /^\d+\.+$/.test(tok)) continue;
      try {
        const m = c.move(tok);
        ucis.push(m.from + m.to + (m.promotion ?? ""));
      } catch {
        ok = false;
        break;
      }
    }
    if (!ok || !ucis.length) {
      console.warn("illegal line skipped:", eco, name);
      continue;
    }
    const epd = epdOf(c.fen());
    // Two names for one position: keep the first (the files list the main name first).
    if (seen.has(epd)) continue;
    seen.add(epd);
    out.push([eco, name, ucis.join(" "), epd]);
  }
}
out.sort((a, b) => a[2].split(" ").length - b[2].split(" ").length || a[0].localeCompare(b[0]));
mkdirSync("public/openings", { recursive: true });
writeFileSync("public/openings/list.json", JSON.stringify(out));
console.log(`${out.length} openings written to public/openings/list.json`);
