// Minimal UCI driver over any line transport (a Web Worker in the browser,
// the stockfish npm engine in Node). One search at a time; requests queue.

export interface Transport {
  send(cmd: string): void;
  onLine(cb: (line: string) => void): void;
}

export interface PvLine {
  multipv: number;
  depth: number;
  /** centipawns from the side to move's point of view */
  cp?: number;
  /** mate in N (positive = side to move mates) */
  mate?: number;
  pv: string[];
}

export interface SearchResult {
  bestmove: string | null;
  lines: PvLine[];
}

export interface SearchOptions {
  depth?: number;
  movetime?: number;
  nodes?: number;
  multipv?: number;
  searchmoves?: string[];
  /** called with partial lines while searching (for live eval bars) */
  onInfo?: (lines: PvLine[]) => void;
}

export function parseInfo(line: string): PvLine | null {
  if (!line.startsWith("info ") || !line.includes(" pv ")) return null;
  // Aspiration-window fail-high/low lines carry an inexact score and often a
  // truncated PV: never let them replace a finished line.
  if (line.includes(" lowerbound") || line.includes(" upperbound")) return null;
  const tok = line.split(" ");
  const out: PvLine = { multipv: 1, depth: 0, pv: [] };
  for (let i = 1; i < tok.length; i++) {
    switch (tok[i]) {
      case "depth": out.depth = +tok[++i]; break;
      case "multipv": out.multipv = +tok[++i]; break;
      case "score": {
        const kind = tok[++i];
        const v = +tok[++i];
        if (kind === "cp") out.cp = v;
        else if (kind === "mate") out.mate = v;
        break;
      }
      case "pv": out.pv = tok.slice(i + 1); i = tok.length; break;
    }
  }
  return out;
}

interface Job {
  run: () => Promise<void>;
  cancel: () => void;
}

export class UciEngine {
  private queue: Job[] = [];
  private busy = false;
  /** true once "go" has been sent for the running job */
  private searching = false;
  private stopRequested = false;
  private lineHandler: ((l: string) => void) | null = null;
  private ready: Promise<void>;
  private currentMultipv = 1;

  constructor(private t: Transport, init: string[] = []) {
    t.onLine((l) => this.lineHandler?.(l));
    this.ready = new Promise((resolve) => {
      this.lineHandler = (l) => {
        if (l === "uciok") {
          for (const c of init) t.send(c);
          t.send("isready");
        } else if (l === "readyok") {
          this.lineHandler = null;
          resolve();
        }
      };
      t.send("uci");
    });
  }

  waitReady() {
    return this.ready;
  }

  /** Run a search; resolves when `bestmove` arrives. */
  search(fen: string, moves: string[], o: SearchOptions): Promise<SearchResult> {
    return new Promise((resolve) => {
      const run = async () => {
        await this.ready;
        if (this.stopRequested) {
          // Stopped before it started: finish at once with nothing.
          this.stopRequested = false;
          resolve({ bestmove: null, lines: [] });
          this.busy = false;
          this.next();
          return;
        }
        const lines = new Map<number, PvLine>();
        const mpv = o.multipv ?? 1;
        if (mpv !== this.currentMultipv) {
          this.t.send(`setoption name MultiPV value ${mpv}`);
          this.currentMultipv = mpv;
        }
        this.lineHandler = (l) => {
          const info = parseInfo(l);
          if (info) {
            lines.set(info.multipv, info);
            o.onInfo?.([...lines.values()].sort((a, b) => a.multipv - b.multipv));
            return;
          }
          if (l.startsWith("bestmove")) {
            const bm = l.split(" ")[1];
            this.lineHandler = null;
            this.searching = false;
            this.stopRequested = false;
            resolve({ bestmove: bm && bm !== "(none)" ? bm : null, lines: [...lines.values()].sort((a, b) => a.multipv - b.multipv) });
            this.busy = false;
            this.next();
          }
        };
        this.t.send(`position fen ${fen}${moves.length ? " moves " + moves.join(" ") : ""}`);
        let go = "go";
        if (o.depth) go += ` depth ${o.depth}`;
        if (o.movetime) go += ` movetime ${o.movetime}`;
        if (o.nodes) go += ` nodes ${o.nodes}`;
        if (o.searchmoves?.length) go += ` searchmoves ${o.searchmoves.join(" ")}`;
        this.t.send(go);
        this.searching = true;
        if (this.stopRequested) this.t.send("stop");
      };
      this.queue.push({ run, cancel: () => resolve({ bestmove: null, lines: [] }) });
      this.next();
    });
  }

  /** Abort the running search (its promise still resolves with partial lines). */
  stop() {
    if (!this.busy) return;
    if (this.searching) this.t.send("stop");
    else this.stopRequested = true; // "go" not sent yet: stop as soon as it is
  }

  /** Drop queued (not yet started) searches; their promises resolve empty. */
  clearQueue() {
    const dropped = this.queue;
    this.queue = [];
    for (const j of dropped) j.cancel();
  }

  private next() {
    if (this.busy) return;
    const job = this.queue.shift();
    if (!job) return;
    this.busy = true;
    void job.run();
  }
}

/**
 * Score of a PV line as centipawns from the side to move. Mates map to
 * ±10000, 100 apart per move, so a faster mate always beats a slower one by
 * more than any tie window used on top of this.
 */
export function lineCp(l: PvLine): number {
  if (l.mate !== undefined) return l.mate > 0 ? 10000 - l.mate * 100 : -10000 - l.mate * 100;
  return l.cp ?? 0;
}
