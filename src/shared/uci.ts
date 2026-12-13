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

export class UciEngine {
  private queue: (() => void)[] = [];
  private busy = false;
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
      };
      this.queue.push(run);
      this.next();
    });
  }

  /** Abort the running search (its promise still resolves with partial lines). */
  stop() {
    if (this.busy) this.t.send("stop");
  }

  /** Drop queued (not yet started) searches. */
  clearQueue() {
    this.queue = [];
  }

  private next() {
    if (this.busy) return;
    const job = this.queue.shift();
    if (!job) return;
    this.busy = true;
    void job();
  }
}

/** Score of a PV line as centipawns from the side to move (mates mapped large). */
export function lineCp(l: PvLine): number {
  if (l.mate !== undefined) return l.mate > 0 ? 10000 - l.mate * 10 : -10000 - l.mate * 10;
  return l.cp ?? 0;
}
