// Browser access to the two engines: Maia-3 (human moves) and Stockfish
// (analysis). Both run in Web Workers and are created lazily.
import { UciEngine, type SearchOptions, type SearchResult } from "../../shared/uci";

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void };

export interface MaiaPrediction {
  moves: Map<string, number>;
  wdl: { win: number; draw: number; loss: number };
}

class MaiaClient {
  private worker: Worker | null = null;
  private pending = new Map<number, Pending>();
  private seq = 0;
  progress = 0;
  ready = false;
  error: string | null = null;
  private listeners = new Set<() => void>();

  private ensure(): Worker {
    if (this.worker) return this.worker;
    this.worker = new Worker(new URL("./maia.worker.ts", import.meta.url), { type: "module" });
    this.worker.onmessage = (e) => {
      const d = e.data;
      if (d.type === "progress") {
        this.progress = d.total ? d.loaded / d.total : 0;
        this.emit();
        return;
      }
      if (d.type === "ready") {
        this.ready = true;
        this.error = null;
        this.progress = 1;
        this.emit();
        return;
      }
      if (d.type === "error" && d.id === undefined) {
        this.error = d.message;
        this.emit();
        return;
      }
      const p = this.pending.get(d.id);
      if (!p) return;
      this.pending.delete(d.id);
      if (d.type === "error") p.reject(new Error(d.message));
      else p.resolve(d);
    };
    // A worker that fails to start or crashes would otherwise leave every
    // caller waiting forever.
    this.worker.onerror = (e) => {
      e.preventDefault?.();
      this.fail(e.message || "The bot engine crashed.");
    };
    this.worker.onmessageerror = () => this.fail("The bot engine sent an unreadable message.");
    return this.worker;
  }

  private fail(message: string) {
    this.error = message;
    for (const p of this.pending.values()) p.reject(new Error(message));
    this.pending.clear();
    this.worker?.terminate();
    this.worker = null;
    this.ready = false;
    this.emit();
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit() {
    this.listeners.forEach((l) => l());
  }

  private call(msg: object): Promise<any> {
    if (!this.worker) this.error = null; // a fresh attempt
    const w = this.ensure();
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      w.postMessage({ ...msg, id });
    });
  }

  /** Start downloading the model early (e.g. when a bot is chosen). */
  preload(): Promise<void> {
    return this.call({ type: "load" }).then(() => undefined);
  }

  async predict(fen: string, history: { baseFen: string; moves: string[] }, selfElo: number, oppoElo: number): Promise<MaiaPrediction> {
    const r = await this.call({ type: "predict", fen, baseFen: history.baseFen, priorMoves: history.moves.slice(-8), selfElo, oppoElo });
    return { moves: new Map(r.moves), wdl: r.wdl };
  }
}

// priorMoves are applied to baseFen, so when we trim to the last 8 moves we
// must also move the base forward. `historyFor` does that.
export { historyFor } from "../../shared/botmove";

export const maia = new MaiaClient();

class StockfishClient {
  private engine: UciEngine | null = null;
  private worker: Worker | null = null;

  get(): UciEngine {
    if (this.engine) return this.engine;
    const w = new Worker("/engine/stockfish-19-lite-single.js");
    this.worker = w;
    let handler: ((l: string) => void) | null = null;
    w.onmessage = (e) => {
      const data = typeof e.data === "string" ? e.data : String(e.data);
      for (const line of data.split("\n")) if (line) handler?.(line);
    };
    w.onerror = (e) => {
      e.preventDefault?.();
      this.crashed(String(e.message || "Stockfish crashed."));
    };
    this.engine = new UciEngine(
      { send: (c) => w.postMessage(c), onLine: (cb) => (handler = cb) },
      ["setoption name Hash value 32", "setoption name UCI_AnalyseMode value true"],
    );
    return this.engine;
  }

  search(fen: string, moves: string[], o: SearchOptions): Promise<SearchResult> {
    const engine = this.get();
    return new Promise((resolve, reject) => {
      this.rejecters.add(reject);
      engine.search(fen, moves, o).then(
        (r) => {
          this.rejecters.delete(reject);
          resolve(r);
        },
        (e) => {
          this.rejecters.delete(reject);
          reject(e);
        },
      );
    });
  }

  private rejecters = new Set<(e: Error) => void>();
  /** The worker died: fail everything waiting and start fresh next time. */
  private crashed(message: string) {
    const err = new Error(message);
    for (const r of this.rejecters) r(err);
    this.rejecters.clear();
    this.worker?.terminate();
    this.worker = null;
    this.engine = null;
  }

  stop() {
    this.engine?.stop();
  }
  clear() {
    this.engine?.clearQueue();
  }
}

export const stockfish = new StockfishClient();
