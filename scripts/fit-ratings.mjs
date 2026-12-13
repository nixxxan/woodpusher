// Fits Elo ratings to data/ratings/games.jsonl and writes
// src/shared/rating-results.json and RATINGS.md.
//
// Model: expected score E = 1 / (1 + 10^((Rb - Ra) / 400)), draws count as
// half a point. Ratings are found by maximum likelihood, then shifted so the
// average of the bots inside Maia's range (600-2600, where Maia's own
// calibration applies) equals the average of their listed ratings.
//
// The ± value is a 95% interval from the inverse of the full Fisher
// information matrix under that anchoring constraint, so uncertainty in the
// opponents' ratings is included. A very weak prior (each bot's listed rating,
// standard deviation 1000) keeps the fit finite if a bot ever wins or loses
// every game; with dozens of games per bot it moves nothing measurably.
import * as fs from "node:fs";
import { build } from "esbuild";

await build({
  entryPoints: ["src/shared/bots.ts"],
  outfile: "tmp/bots.mjs",
  bundle: true,
  platform: "node",
  format: "esm",
  logLevel: "warning",
});
const { BOTS } = await import(new URL("../tmp/bots.mjs", import.meta.url));

const ids = BOTS.map((b) => b.id);
const idx = Object.fromEntries(ids.map((id, i) => [id, i]));
const allGames = fs
  .readFileSync("data/ratings/games.jsonl", "utf8")
  .split("\n")
  .filter(Boolean)
  .map((l) => JSON.parse(l));
// Games of bots no longer on the roster can't be fitted.
const games = allGames.filter((g) => g.white in idx && g.black in idx);
if (games.length < allGames.length) console.warn(`skipped ${allGames.length - games.length} games with unknown bots`);
const n = ids.length;
const r = BOTS.map((b) => b.elo);
const K = Math.log(10) / 400;
const PRIOR_SD = 1000;
const prior = BOTS.map((b) => b.elo);
const score = (res) => (res === "1-0" ? 1 : res === "0-1" ? 0 : 0.5);

// Newton steps per player on the log-likelihood (concave), capped at 100
// Elo per step so it can't oscillate.
for (let iter = 0; iter < 5000; iter++) {
  const g = prior.map((p, i) => (p - r[i]) / (PRIOR_SD * PRIOR_SD));
  const h = new Array(n).fill(1 / (PRIOR_SD * PRIOR_SD));
  for (const gm of games) {
    const a = idx[gm.white], b = idx[gm.black];
    const e = 1 / (1 + Math.pow(10, (r[b] - r[a]) / 400));
    const s = score(gm.result);
    g[a] += (s - e) * K;
    g[b] -= (s - e) * K;
    h[a] += K * K * e * (1 - e);
    h[b] += K * K * e * (1 - e);
  }
  let maxStep = 0;
  for (let i = 0; i < n; i++) {
    const step = Math.max(-100, Math.min(100, g[i] / h[i]));
    r[i] += step;
    maxStep = Math.max(maxStep, Math.abs(step));
  }
  if (maxStep < 0.01) break;
}
const anchors = BOTS.map((b, i) => [b, i]).filter(([b]) => b.elo >= 600 && b.elo <= 2600);
const shift =
  anchors.reduce((s, [b]) => s + b.elo, 0) / anchors.length - anchors.reduce((s, [, i]) => s + r[i], 0) / anchors.length;
for (let i = 0; i < n; i++) r[i] += shift;

// Full Fisher information matrix (plus the prior's precision).
const I = Array.from({ length: n }, () => new Array(n).fill(0));
const played = new Array(n).fill(0);
const pts = new Array(n).fill(0);
for (let i = 0; i < n; i++) I[i][i] = 1 / (PRIOR_SD * PRIOR_SD);
for (const gm of games) {
  const a = idx[gm.white], b = idx[gm.black];
  const e = 1 / (1 + Math.pow(10, (r[b] - r[a]) / 400));
  const w = K * K * e * (1 - e);
  I[a][a] += w;
  I[b][b] += w;
  I[a][b] -= w;
  I[b][a] -= w;
  played[a]++, played[b]++;
  pts[a] += score(gm.result);
  pts[b] += 1 - score(gm.result);
}
// Covariance under the anchoring constraint (mean of anchors fixed): invert
// the bordered matrix [[I, c], [cᵀ, 0]] and take the top-left block.
const c = BOTS.map((b) => (b.elo >= 600 && b.elo <= 2600 ? 1 / anchors.length : 0));
const M = I.map((row, i) => [...row, c[i]]);
M.push([...c, 0]);
const cov = invert(M);
const rows = BOTS.map((b, i) => ({
  id: b.id,
  nominal: b.elo,
  measured: Math.round(r[i]),
  ci: Math.round(1.96 * Math.sqrt(Math.max(0, cov[i][i]))),
  games: played[i],
}));

/** Gauss-Jordan inverse with partial pivoting. */
function invert(A) {
  const m = A.length;
  const X = A.map((row, i) => [...row, ...Array.from({ length: m }, (_, j) => (i === j ? 1 : 0))]);
  for (let col = 0; col < m; col++) {
    let piv = col;
    for (let i = col + 1; i < m; i++) if (Math.abs(X[i][col]) > Math.abs(X[piv][col])) piv = i;
    [X[col], X[piv]] = [X[piv], X[col]];
    const d = X[col][col];
    if (Math.abs(d) < 1e-18) throw new Error("singular information matrix");
    for (let j = 0; j < 2 * m; j++) X[col][j] /= d;
    for (let i = 0; i < m; i++) {
      if (i === col) continue;
      const f = X[i][col];
      if (f) for (let j = 0; j < 2 * m; j++) X[i][j] -= f * X[col][j];
    }
  }
  return X.map((row) => row.slice(m));
}

// Head-to-head table: observed score vs the score the listed ratings predict.
const pairs = new Map();
for (const gm of games) {
  const [lo, hi] = [gm.white, gm.black].sort((x, y) => BOTS[idx[x]].elo - BOTS[idx[y]].elo);
  const key = lo + "|" + hi;
  const p = pairs.get(key) ?? { lo, hi, n: 0, loPts: 0, w: 0, d: 0, l: 0, plies: 0 };
  const s = score(gm.result);
  const loScore = gm.white === lo ? s : 1 - s;
  p.n++;
  p.loPts += loScore;
  if (loScore === 1) p.w++;
  else if (loScore === 0) p.l++;
  else p.d++;
  p.plies += gm.plies;
  pairs.set(key, p);
}
const reasons = {};
for (const gm of games) reasons[gm.reason] = (reasons[gm.reason] ?? 0) + 1;

const date = new Date().toISOString().slice(0, 10);
const method =
  "Ratings were fitted by maximum likelihood and anchored so the bots inside Maia's 600–2600 range keep their listed average; the ± column is a 95% interval.";
fs.writeFileSync(
  "src/shared/rating-results.json",
  JSON.stringify({ date, games: games.length, method, rows }, null, 2) + "\n",
);

const name = (id) => BOTS[idx[id]].name;

/** Observed vs expected score for the lower-rated bot of a pair, or null. */
function h2h(a, b) {
  const [lo, hi] = [a, b].sort((x, y) => BOTS[idx[x]].elo - BOTS[idx[y]].elo);
  const p = pairs.get(lo + "|" + hi);
  if (!p) return null;
  const exp = 1 / (1 + Math.pow(10, (BOTS[idx[hi]].elo - BOTS[idx[lo]].elo) / 400));
  return { lo, hi, obs: Math.round((100 * p.loPts) / p.n), exp: Math.round(100 * exp), n: p.n };
}

/** The summary, computed from this run's games (nothing typed in by hand). */
function prose() {
  const sorted = BOTS.map((b, i) => ({ b, m: r[i], ci: rows[i].ci })).sort((x, y) => x.b.elo - y.b.elo);
  const inversions = [];
  for (let i = 0; i + 1 < sorted.length; i++) if (sorted[i + 1].m <= sorted[i].m) inversions.push(`${sorted[i].b.name} / ${sorted[i + 1].b.name}`);
  const lines = [];
  lines.push(
    inversions.length
      ? `- The order of the bots does not fully hold: ${inversions.join(", ")} are measured the wrong way round.`
      : "- The order of the bots holds: every bot is measured stronger than the one listed below it.",
  );
  const spread = (lo, hi) => {
    const s = sorted.filter((x) => x.b.elo >= lo && x.b.elo <= hi);
    if (s.length < 2) return null;
    return { listed: s[s.length - 1].b.elo - s[0].b.elo, measured: Math.round(s[s.length - 1].m - s[0].m) };
  };
  const top = spread(1900, 2600), mid = spread(1000, 1600);
  if (top && mid)
    lines.push(
      `- Measured gaps are smaller than listed ones (Maia playing Maia is "compressed"): bots listed ${top.listed} points apart between 1900 and 2600 are measured ${top.measured} apart, and between 1000 and 1600 ${mid.listed} listed points become ${mid.measured}. Maia's labels describe how humans of that rating move, so the listed ratings are kept.`,
    );
  const mention = [];
  for (let i = 0; i + 1 < sorted.length; i++) {
    const x = sorted[i].b, y = sorted[i + 1].b;
    if (x.elo < 600 || y.elo > 2600 || x.elo > 2600 || y.elo < 600) {
      const h = h2h(x.id, y.id);
      if (h) mention.push(`${name(h.lo)} scores ${h.obs}% against ${name(h.hi)} (${h.exp}% expected, ${h.n} games)`);
    }
  }
  if (mention.length) lines.push(`- Around the estimated ratings: ${mention.join("; ")}.`);
  const off = [...pairs.values()]
    .map((p) => h2h(p.lo, p.hi))
    .filter((h) => h && Math.abs(h.obs - h.exp) >= 15)
    .map((h) => `${name(h.lo)}–${name(h.hi)} (${h.obs}% vs ${h.exp}%)`);
  lines.push(off.length ? `- Pairs at least 15 points off the expected score: ${off.join(", ")}.` : "- No pair is 15 or more points off its expected score.");
  return lines.join("\n");
}
let md = `# Bot rating check

Generated by \`node scripts/run-ratings.mjs\` and \`node scripts/fit-ratings.mjs\` on ${date}.

**${games.length} bot-vs-bot games.** Each adjacent pair of bots (by listed rating) played ${
  pairs.size ? Math.max(...[...pairs.values()].map((p) => p.n)) : 0
} games and each pair two apart played fewer, alternating colours. Every move went through the same code the site uses: \`planFor\` → Maia-3 5M (onnxruntime-node) → \`chooseBotMove\`, with Stockfish 19 (lite) used only by The Archivist (above 2800). Games end by the rules (mate, stalemate, repetition, fifty moves, insufficient material); games still going at ${400} plies count as draws.

${method}

## Ratings

| Bot | Listed | Measured | ±95% | Games | Score |
|---|---:|---:|---:|---:|---:|
${rows
  .map((row, i) => {
    const b = BOTS[i];
    const label = b.elo < 600 || b.elo > 2600 ? `~${b.elo} (estimate)` : String(b.elo);
    return `| ${b.name} | ${label} | ${row.measured} | ${row.ci} | ${row.games} | ${played[i] ? ((100 * pts[i]) / played[i]).toFixed(0) : "–"}% |`;
  })
  .join("\n")}

## Head to head

Score is from the lower-rated bot's side. "Expected" is what the listed ratings predict.

| Lower | Higher | Games | W-D-L | Score | Expected | Avg plies |
|---|---|---:|---:|---:|---:|---:|
${[...pairs.values()]
  .sort((a, b) => BOTS[idx[a.lo]].elo - BOTS[idx[b.lo]].elo || BOTS[idx[a.hi]].elo - BOTS[idx[b.hi]].elo)
  .map((p) => {
    const exp = 1 / (1 + Math.pow(10, (BOTS[idx[p.hi]].elo - BOTS[idx[p.lo]].elo) / 400));
    return `| ${name(p.lo)} | ${name(p.hi)} | ${p.n} | ${p.w}-${p.d}-${p.l} | ${((100 * p.loPts) / p.n).toFixed(0)}% | ${(100 * exp).toFixed(0)}% | ${Math.round(p.plies / p.n)} |`;
  })
  .join("\n")}

## How games ended

${Object.entries(reasons)
  .sort((a, b) => b[1] - a[1])
  .map(([k, v]) => `- ${k}: ${v}`)
  .join("\n")}

## What we changed because of these matches

The first full run (1,000 games, same schedule) showed three problems, and the bots were changed before this run:

1. **Below 600 the bots were too weak for their labels.** With temperatures of 1.25, 1.75 and 2.25, Inés scored 16% against Bruno (30% expected). Temperatures were refitted from the measured curve to 1.09 (Inés), 1.45 (Walt) and 2.0 (Pip).
2. **Mira was far too strong.** In the first design she let Stockfish pick among Maia's top 4 moves at depth 8, and scored 38-0-2 against Oskar (Maia 2600). She now plays sharpened Maia-2600 (temperature 0.5), with no engine at all.
3. **The Archivist needed a real step above Mira.** In an intermediate run (its games were not kept), sharpening further to temperature 0.2 only drew level with the new Mira, so The Archivist now lets Stockfish choose between Maia's top 2 moves at depth 4.

Only the games of the changed bots were replayed; every other game is from the first run. Every game, with its moves, is in \`data/ratings/games.jsonl\` (and the first run in \`data/ratings/first-run.jsonl\`).

## What the numbers say

${prose()}

## Caveats

- Bot-versus-bot results measure the bots against each other. They are anchored to Maia's own calibration (Maia was trained on Lichess games, so these are roughly Lichess-scale ratings), not measured against people on this site.
- Bots below 600 and above 2600 are outside Maia's training range; their listed ratings are estimates and are shown with a "~" on the site.
- With a few dozen games per pair, intervals are wide. The ± column includes the uncertainty of every opponent's rating, not just the bot's own games. Draws are treated as half points, and the score variance is taken from the Elo model, which slightly overstates it when there are many draws.
`;
fs.writeFileSync("RATINGS.md", md);
console.table(rows);
