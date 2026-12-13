// Builds the puzzle set from the Lichess puzzle database (CC0,
// https://database.lichess.org/#puzzles). Streams the start of the
// compressed CSV (puzzle IDs are random, so the first rows are a fair
// sample), keeps well-tested popular puzzles, and writes them in rating
// bands to public/puzzles/. Run:
//   curl -s https://database.lichess.org/lichess_db_puzzle.csv.zst | zstd -dc | node scripts/build-puzzles.mjs
import fs from "node:fs";
import readline from "node:readline";

const OUT = "public/puzzles";
const BAND = 100, MIN = 400, MAX = 3000, PER_BAND = 400, MAX_ROWS = 3_000_000;

const input = process.stdin;
const rl = readline.createInterface({ input, crlfDelay: Infinity });

const bands = new Map();
// Thin bands (the very easy and very hard ends) are topped up from a
// looser tier at the end.
const spare = new Map();
let rows = 0, kept = 0, header = null;
for await (const line of rl) {
  if (!header) { header = line.split(","); continue; }
  if (++rows > MAX_ROWS) break;
  const [id, fen, moves, rating, rd, pop, plays, themes] = line.split(",");
  const r = +rating;
  // Blank or broken lines: every comparison with NaN is false, so check first.
  if (!id || !fen || !moves || ![r, +rd, +pop, +plays].every(Number.isFinite)) continue;
  if (r < MIN || r >= MAX || +rd > 90 || +pop < 70 || +plays < 100) continue;
  const b = Math.floor(r / BAND) * BAND;
  if (+rd > 80 || +pop < 85 || +plays < 300) {
    const sp = spare.get(b) ?? [];
    if (sp.length < PER_BAND) sp.push([id, fen, moves, r, themes]);
    spare.set(b, sp);
    continue;
  }
  const list = bands.get(b) ?? [];
  if (list.length >= PER_BAND) continue;
  list.push([id, fen, moves, r, themes]);
  bands.set(b, list);
  kept++;
  if ([...bands.values()].every((l) => l.length >= PER_BAND) && bands.size === (MAX - MIN) / BAND) break;
}
rl.close();
for (const [b, sp] of spare) {
  const list = bands.get(b) ?? [];
  while (list.length < PER_BAND && sp.length) list.push(sp.shift()), kept++;
  bands.set(b, list);
}

fs.mkdirSync(OUT, { recursive: true });
const index = [];
for (const [b, list] of [...bands].sort((x, y) => x[0] - y[0])) {
  fs.writeFileSync(`${OUT}/b${b}.json`, JSON.stringify(list));
  index.push({ band: b, count: list.length });
}
fs.writeFileSync(`${OUT}/index.json`, JSON.stringify({ source: "Lichess puzzle database (CC0)", built: new Date().toISOString().slice(0, 10), bandSize: BAND, bands: index }));
console.log(`read ${rows} rows, kept ${kept} puzzles in ${index.length} bands`);
console.log(index.map((x) => `${x.band}:${x.count}`).join(" "));
process.exit(0);
