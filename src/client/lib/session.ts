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
    return ply === 0 ? this.startFen : this.plies[ply - 1].fen;
  }

  timeLeft(side: Color, now = performance.now()): number | null {
    return this.clock ? remaining(this.clock, side, now) : null;
  }

  /** Begin the game (plays the start sound and starts ticking). */
  begin() {
    if (this.started) return;
    this.started = true;
    playSound("start");
    this.tick();
  }

  /** Attempt a move in UCI. Returns the Move or null if illegal / game over. */
  move(uci: string): Move | null {
    if (this.end) return null;
    const now = performance.now();
    const mover = this.turn;
    const before = this.clock ? remaining(this.clock, mover, now) : 0;
    const m = tryUci(this.chess, uci);
    if (!m) return null;
    if (!this.started) this.begin();
    let spent: number | undefined;
    if (this.clock) {
      // Clocks start once both sides have made their first move (as on most
      // online servers), so nobody loses time while the game is loading.
      const n = this.plies.length;
      if (n === 1) this.clock = start(this.clock, "white", now);
      else if (n >= 2) {
        this.clock = press(this.clock, now);
        spent = Math.max(0, before - this.clock[mover] + this.clock.inc);
      }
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
  takeback(n: number) {
    if (this.end) return;
    for (let i = 0; i < n && this.plies.length; i++) {
      this.chess.undo();
      this.plies.pop();
    }
    this.emit();
  }

  finish(end: GameEnd) {
    this.end = end;
    if (this.clock) this.clock = stop(this.clock, performance.now());
    if (this.timer !== null) cancelAnimationFrame(this.timer);
    this.timer = null;
    playSound("end");
  }

  destroy() {
    if (this.timer !== null) cancelAnimationFrame(this.timer);
    this.timer = null;
    this.listeners.clear();
  }

  private lastEmit = 0;
  private tick = () => {
    if (this.end) return;
    const now = performance.now();
    if (this.clock && this.clock.running) {
      const f = flagged(this.clock, now);
      if (f) {
        this.clock = stop(this.clock, now);
        this.finish(timeoutEnd(this.chess, f));
        this.emit();
        return;
      }
      const side = this.clock.running;
      const left = remaining(this.clock, side, now);
      const threshold = Math.min(20_000, (this.tc!.initial * 1000) / 8);
      if (!this.lowTimeWarned[side] && left < threshold) {
        this.lowTimeWarned[side] = true;
        this.onLowTime?.(side);
      }
      if (now - this.lastEmit > (left < 10_000 ? 50 : 200)) {
        this.lastEmit = now;
        this.emit();
      }
    }
    this.timer = requestAnimationFrame(this.tick);
  };

  /** Called once per side when its clock first drops under the warning threshold. */
  onLowTime?: (side: Color) => void;
}
