// In-browser game session: rules (chess.js), clocks, history, result.
// Used for pass-and-play and bot games. Online games use a server-driven
// session with the same shape (see online.ts).
import { Chess, type Move } from "chess.js";
import { newClock, start, press, remaining, flagged, stop, type ClockState, type Color, type TimeControl } from "../../shared/clock";
import { positionEnd, timeoutEnd, resignEnd, tryUci, uciOf, toColor, START_FEN, type GameEnd } from "../../shared/game";
import { playMoveSound, playSound } from "./sound";

export interface PlyRecord {
  san: string;
  uci: string;
  fen: string; // position after the move
  color: Color;
  captured?: string;
  flags: string;
  /** clock of the mover after the move, ms */
  clock?: number;
  /** ms spent on the move */
  spent?: number;
}

type Listener = () => void;

export class GameSession {
  chess: Chess;
  startFen: string;
  plies: PlyRecord[] = [];
  clock: ClockState | null;
  tc: TimeControl | null;
  end: GameEnd | null = null;
  started = false;
  private listeners = new Set<Listener>();
  private lowTimeWarned: Record<Color, boolean> = { white: false, black: false };
  private timer: number | null = null;
  lastMoveAt = 0;
  /** Moves played before the game began (an opening line); not timed, not undoable. */
  preloaded = 0;
  /** Moves played in this game, not counting an opening line it started from. */
  get played() {
    return this.plies.length - this.preloaded;
  }

  constructor(tc: TimeControl | null, fen = START_FEN) {
    this.startFen = fen;
    this.chess = new Chess(fen);
    this.tc = tc && tc.initial > 0 ? tc : null;
    this.clock = this.tc ? newClock(this.tc) : null;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  emit() {
    for (const l of this.listeners) l();
  }

  get turn(): Color {
    return toColor(this.chess.turn());
  }
  get fen(): string {
    return this.chess.fen();
  }
  get ucis(): string[] {
    return this.plies.map((p) => p.uci);
  }
  fenAt(ply: number): string {
    const n = Math.max(0, Math.min(ply, this.plies.length));
    return n === 0 ? this.startFen : this.plies[n - 1].fen;
  }

  timeLeft(side: Color, now = performance.now()): number | null {
    return this.clock ? remaining(this.clock, side, now) : null;
  }

  /** Begin the game (plays the start sound and starts ticking). */
  /** Play an opening line silently before the game starts. Stops at the first illegal move. */
  preload(ucis: string[]) {
    if (this.started || this.plies.length) return;
    for (const u of ucis) {
      const mover = this.turn;
      const m = tryUci(this.chess, u);
      if (!m) break;
      this.plies.push({ san: m.san, uci: uciOf(m), fen: this.chess.fen(), color: mover, captured: m.captured, flags: m.flags });
      if (positionEnd(this.chess)) {
        this.chess.undo();
        this.plies.pop();
        break;
      }
    }
    this.preloaded = this.plies.length;
    this.emit();
  }

  begin() {
    if (this.started) return;
    this.started = true;
    playSound("start");
    this.ensureTicking();
  }

  /** Attempt a move in UCI. Returns the Move or null if illegal / game over. */
  move(uci: string): Move | null {
    if (this.end) return null;
    const now = performance.now();
    if (this.checkFlag(now)) return null;
    const mover = this.turn;
    const before = this.clock ? remaining(this.clock, mover, now) : 0;
    const m = tryUci(this.chess, uci);
    if (!m) return null;
    if (!this.started) this.begin();
    let spent: number | undefined;
    if (this.clock) {
      // Clocks start once both sides have made their first move (as on most
      // online servers), so nobody loses time while the game is loading.
      const n = this.plies.length - this.preloaded;
      if (n === 1) this.clock = start(this.clock, this.turn, now);
      else if (n >= 2) {
        spent = Math.max(0, before - remaining(this.clock, mover, now));
        this.clock = press(this.clock, now);
      }
      this.ensureTicking();
    }
    this.plies.push({
      san: m.san,
      uci: uciOf(m),
      fen: this.chess.fen(),
      color: mover,
      captured: m.captured,
      flags: m.flags,
      clock: this.clock ? this.clock[mover] : undefined,
      spent,
    });
    this.lastMoveAt = now;
    const end = positionEnd(this.chess);
    playMoveSound(m, this.chess.inCheck());
    if (end) this.finish(end);
    this.emit();
    return m;
  }

  resign(side: Color) {
    if (this.end) return;
    this.finish(resignEnd(side));
    this.emit();
  }

  drawByAgreement() {
    if (this.end) return;
    this.finish({ result: "1/2-1/2", reason: "agreement", winner: null });
    this.emit();
  }

  abort() {
    if (this.end) return;
    this.finish({ result: "*", reason: "aborted", winner: null });
    this.emit();
  }

  /** Take back the last `n` plies (only for casual bot games). */
  /** Undo up to n moves (never the preloaded line); returns how many were undone. */
  takeback(n: number): number {
    if (this.end) return 0;
    const now = performance.now();
    if (this.clock) this.clock = stop(this.clock, now);
    let undone = 0;
    for (let i = 0; i < n && this.plies.length > this.preloaded; i++) {
      this.chess.undo();
      this.plies.pop();
      undone++;
    }
    // Clocks run again only once both sides have moved, for the side to move.
    if (this.clock && this.plies.length - this.preloaded >= 2) this.clock = start(this.clock, this.turn, now);
    this.ensureTicking();
    this.emit();
    return undone;
  }

  finish(end: GameEnd) {
    this.end = end;
    if (this.clock) this.clock = stop(this.clock, performance.now());
    this.stopTicking();
    playSound("end");
  }

  destroy() {
    this.stopTicking();
    this.listeners.clear();
    this.onLowTime = undefined;
  }

  /** Ends the game if a flag has fallen. Returns true if it did. */
  protected checkFlag(now: number): boolean {
    if (!this.clock || this.end) return false;
    const f = flagged(this.clock, now);
    if (!f) return false;
    this.clock = stop(this.clock, now);
    this.finish(timeoutEnd(this.chess, f));
    this.emit();
    return true;
  }

  // A setInterval (not requestAnimationFrame) so flag-fall is still detected
  // in background tabs; it only runs while a clock is actually running.
  protected ensureTicking() {
    if (this.timer !== null || this.end || !this.clock?.running) return;
    this.timer = setInterval(this.tick, 100) as unknown as number;
    document.addEventListener("visibilitychange", this.tick);
  }
  protected stopTicking() {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    document.removeEventListener("visibilitychange", this.tick);
  }

  private lastEmit = 0;
  private tick = () => {
    if (this.end) return this.stopTicking();
    const now = performance.now();
    if (!this.clock?.running) return this.stopTicking();
    if (this.checkFlag(now)) return;
    {
      const side = this.clock.running;
      const left = remaining(this.clock, side, now);
      const threshold = Math.min(20_000, (this.tc!.initial * 1000) / 8);
      if (!this.lowTimeWarned[side] && left < threshold) {
        this.lowTimeWarned[side] = true;
        this.onLowTime?.(side);
      }
      if (now - this.lastEmit > (left < 10_000 ? 90 : 190)) {
        this.lastEmit = now;
        this.emit();
      }
    }
  };

  /** Called once per side when its clock first drops under the warning threshold. */
  onLowTime?: (side: Color) => void;
}
