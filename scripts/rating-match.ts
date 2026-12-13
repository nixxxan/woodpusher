// Automated bot-vs-bot rating matches.
//
// Every move goes through the same code the site uses (planFor ->
// Maia-3 5M -> chooseBotMove, with Stockfish only for the >2600 bots), run in
// Node with onnxruntime-node and the Stockfish 19 lite build.
//
//   node scripts/run-ratings.mjs [--adjacent 40] [--skip 20] [--workers 8] [--concurrency 6]
//
// Writes data/ratings/games.jsonl (one line per game), then fits ratings with
// scripts/fit-ratings.mjs.
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { createRequire } from "node:module";
import * as fs from "node:fs";
import * as os from "node:os";
import { Chess } from "chess.js";
import { BOTS } from "../src/shared/bots";
import { planFor, seededRng } from "../src/shared/botpolicy";
import { chooseBotMove, historyFor, maiaOppo } from "../src/shared/botmove";
import { positionEnd, START_FEN, tryUci } from "../src/shared/game";
import { UciEngine } from "../src/shared/uci";

interface Job {
  id: number;
  white: string;
  black: string;
  seed: number;
}
interface GameResult extends Job {
  result: "1-0" | "0-1" | "1/2-1/2";
  reason: string;
  plies: number;
  moves: string;
  ms: number;
}

const MAX_PLIES = 400;

function arg(name: string, def: number): number {
  const i = process.argv.indexOf("--" + name);
  return i >= 0 ? Number(process.argv[i + 1]) : def;
}

if (isMainThread) {
  const adjacent = arg("adjacent", 40);
  const skip = arg("skip", 20);
  const workers = arg("workers", Math.max(1, Math.min(8, Math.floor(os.cpus().length / 2))));
  const concurrency = arg("concurrency", 6);
  const sorted = [...BOTS].sort((a, b) => a.elo - b.elo);
  const jobs: Job[] = [];
  let id = 0;
  // The seed depends only on the pairing and the game number within it, so
  // a resumed run with a different schedule or roster never mistakes one
  // game for another.
  const pairSeed = (w: string, b: string, g: number) => {
    let h = 2166136261;
    for (const ch of `${w}|${b}|${g}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    return h >>> 0;
  };
  const add = (a: string, b: string, n: number) => {
    for (let g = 0; g < n; g++) {
      const [w, bl] = g % 2 === 0 ? [a, b] : [b, a];
      jobs.push({ id: id++, white: w, black: bl, seed: pairSeed(w, bl, g) });
    }
  };
  for (let i = 0; i + 1 < sorted.length; i++) add(sorted[i].id, sorted[i + 1].id, adjacent);
  for (let i = 0; i + 2 < sorted.length; i++) add(sorted[i].id, sorted[i + 2].id, skip);

  fs.mkdirSync("data/ratings", { recursive: true });
  const outPath = "data/ratings/games.jsonl";
  const key = (j: { white: string; black: string; seed: number }) => `${j.white}|${j.black}|${j.seed}`;
  const done = new Set<string>();
  if (fs.existsSync(outPath)) {
    for (const line of fs.readFileSync(outPath, "utf8").split("\n")) if (line) done.add(key(JSON.parse(line)));
  }
  const queue = jobs.filter((j) => !done.has(key(j)));
  const attempts = new Map<string, number>();
  const failed: Job[] = [];
  console.log(`${jobs.length} games scheduled, ${done.size} already played, ${queue.length} to go; ${workers} workers x ${concurrency}`);
  const total = queue.length;
  const out = fs.openSync(outPath, "a");
  let finished = 0;
  const t0 = Date.now();
  let live = workers;
  for (let w = 0; w < workers; w++) {
    const worker = new Worker(new URL(import.meta.url), { workerData: { concurrency } });
    worker.on("message", (m: { type: string; result?: GameResult; failed?: Job }) => {
      if (m.type === "failed" && m.failed) {
        // Retry a failed game once, then report it instead of silently dropping it.
        const n = (attempts.get(key(m.failed)) ?? 0) + 1;
        attempts.set(key(m.failed), n);
        if (n < 2) queue.push(m.failed);
        else failed.push(m.failed);
      }
      if (m.type === "result" && m.result) {
        fs.writeSync(out, JSON.stringify(m.result) + "\n");
        finished++;
        if (finished % 25 === 0 || finished === total) {
          const rate = finished / ((Date.now() - t0) / 1000);
          console.log(`${finished}/${total}  ${rate.toFixed(2)} games/s  eta ${Math.round((total - finished) / rate / 60)} min`);
        }
      }
      if (m.type === "result" || m.type === "ready" || m.type === "failed") {
        const next = queue.shift();
        worker.postMessage(next ?? null);
      }
    });
    worker.on("error", (e) => console.error("worker error", e));
    worker.on("exit", () => {
      if (--live === 0) {
        fs.closeSync(out);
        console.log(`done in ${Math.round((Date.now() - t0) / 1000)} s`);
        if (failed.length) {
          console.error(`${failed.length} game(s) failed twice and were not recorded:`);
          for (const f of failed) console.error(`  ${f.white} vs ${f.black} (seed ${f.seed})`);
          process.exitCode = 1;
        }
      }
    });
  }
} else {
  const require = createRequire(import.meta.url);
  const { Maia3 } = await import("maia3-js");
  const maia = new Maia3({ variant: "5m", intraOpNumThreads: 2, autoBatch: { maxBatchSize: 16 } } as any);
  await maia.load();

  // Stockfish (only needed by the >2600 bots), started lazily.
  let sf: UciEngine | null = null;
  function engine(): UciEngine {
    if (sf) return sf;
    const init = require("stockfish");
    let cb: (l: string) => void = () => {};
    const e = init("lite-single", (data: string) => {
      for (const l of String(data).split("\n")) if (l) cb(l);
    });
    // Defer sends: the engine must not be re-entered from inside its own output callback.
    sf = new UciEngine({ send: (c) => setImmediate(() => e.processCommand(c)), onLine: (f) => (cb = f) }, ["setoption name Hash value 32"]);
    return sf;
  }

  async function play(job: Job): Promise<GameResult> {
    const t0 = Date.now();
    const rng = seededRng(job.seed);
    const chess = new Chess();
    const ucis: string[] = [];
    const bots = { w: BOTS.find((b) => b.id === job.white)!, b: BOTS.find((b) => b.id === job.black)! };
    let end = positionEnd(chess);
    while (!end && ucis.length < MAX_PLIES) {
      const me = bots[chess.turn()];
      const opp = bots[chess.turn() === "w" ? "b" : "w"];
      const plan = planFor(me.elo);
      const fen = chess.fen();
      const h = historyFor(START_FEN, ucis);
      const pred = await maia.predict({
        fen,
        selfElo: plan.maiaElo,
        oppoElo: maiaOppo(opp.elo),
        ...(h.moves.length ? { priorMoves: h.moves, baseFen: h.baseFen } : {}),
        topK: 0,
      } as any);
      const uci = await chooseBotMove(me.elo, fen, pred.moves, plan.verify ? engine() : null, rng);
      if (!tryUci(chess, uci)) throw new Error(`illegal ${uci} in ${fen}`);
      ucis.push(uci);
      end = positionEnd(chess);
    }
    return {
      ...job,
      result: end ? (end.result as GameResult["result"]) : "1/2-1/2",
      reason: end ? end.reason : "move-limit",
      plies: ucis.length,
      moves: ucis.join(" "),
      ms: Date.now() - t0,
    };
  }

  // Run up to `concurrency` games at once so Maia can batch their positions.
  const { concurrency } = workerData as { concurrency: number };
  let active = 0;
  let closed = false;
  const pending: Job[] = [];
  parentPort!.on("message", (job: Job | null) => {
    if (job === null) {
      closed = true;
      if (active === 0) process.exit(0);
      return;
    }
    pending.push(job);
    pump();
  });
  function pump() {
    while (active < concurrency && pending.length) {
      const job = pending.shift()!;
      active++;
      play(job)
        .then((result) => parentPort!.postMessage({ type: "result", result }))
        .catch((e) => {
          console.error(`game ${job.white} vs ${job.black} failed:`, e);
          parentPort!.postMessage({ type: "failed", failed: job });
        })
        .finally(() => {
          active--;
          if (closed && active === 0) process.exit(0);
        });
    }
  }
  for (let i = 0; i < concurrency; i++) parentPort!.postMessage({ type: "ready" });
}
