// Lichess-format puzzles: the FEN is the position before the opponent's
// move; moves[0] is that move (played automatically), then the solver and
// the opponent alternate. A move that mates is accepted even if it isn't
// the listed one, as Lichess does.
import { Chess, type Move } from "chess.js";
import { tryUci, uciOf, toColor } from "./game";
import type { Color } from "./clock";

/** As stored in public/puzzles/b<band>.json */
export type PuzzleRow = [id: string, fen: string, moves: string, rating: number, themes: string];

export interface Puzzle {
  id: string;
  fen: string;
  moves: string[];
  rating: number;
  themes: string[];
  band: number;
}

export function parsePuzzle(row: PuzzleRow, band: number): Puzzle {
  return { id: row[0], fen: row[1], moves: row[2].split(" "), rating: row[3], themes: row[4].split(" ").filter(Boolean), band };
}

export type Step =
  | { kind: "correct"; move: Move; reply?: Move; done: boolean }
  | { kind: "wrong" }
  | { kind: "over" };

export class PuzzleRun {
  readonly chess: Chess;
  /** index of the next move in puzzle.moves */
  next = 0;
  readonly solver: Color;
  constructor(readonly puzzle: Puzzle) {
    this.chess = new Chess(puzzle.fen);
    this.solver = toColor(this.chess.turn()) === "white" ? "black" : "white";
  }

  /** Play the opponent's opening move. */
  start(): Move | null {
    if (this.next !== 0) return null;
    const m = tryUci(this.chess, this.puzzle.moves[0]);
    this.next = 1;
    return m;
  }

  get done(): boolean {
    return this.next >= this.puzzle.moves.length;
  }

  /** The move the solver should play now. */
  expected(): string | null {
    return this.done ? null : this.puzzle.moves[this.next];
  }

  /** Try the solver's move. On success the opponent's reply (if any) is played too. */
  play(uci: string): Step {
    if (this.done || this.next === 0) return { kind: "over" };
    const want = this.puzzle.moves[this.next];
    const m = tryUci(this.chess, uci);
    if (!m) return { kind: "wrong" };
    if (uciOf(m) !== want && !this.chess.isCheckmate()) {
      this.chess.undo();
      return { kind: "wrong" };
    }
    if (this.chess.isCheckmate()) {
      this.next = this.puzzle.moves.length;
      return { kind: "correct", move: m, done: true };
    }
    this.next++;
    let reply: Move | undefined;
    if (!this.done) {
      reply = tryUci(this.chess, this.puzzle.moves[this.next]) ?? undefined;
      this.next++;
    }
    return { kind: "correct", move: m, reply, done: this.done };
  }
}

/** Plain-English names for the commonest Lichess theme tags. */
export const THEME_NAMES: Record<string, string> = {
  mateIn1: "Mate in 1", mateIn2: "Mate in 2", mateIn3: "Mate in 3", mateIn4: "Mate in 4", mate: "Checkmate",
  fork: "Fork", pin: "Pin", skewer: "Skewer", discoveredAttack: "Discovered attack", doubleCheck: "Double check",
  hangingPiece: "Hanging piece", trappedPiece: "Trapped piece", sacrifice: "Sacrifice", deflection: "Deflection",
  attraction: "Attraction", clearance: "Clearance", interference: "Interference", intermezzo: "In-between move",
  quietMove: "Quiet move", defensiveMove: "Defensive move", backRankMate: "Back-rank mate", smotheredMate: "Smothered mate",
  promotion: "Promotion", underPromotion: "Underpromotion", enPassant: "En passant", castling: "Castling",
  zugzwang: "Zugzwang", xRayAttack: "X-ray attack", capturingDefender: "Removing the defender",
  exposedKing: "Exposed king", kingsideAttack: "Kingside attack", queensideAttack: "Queenside attack",
  advancedPawn: "Advanced pawn", endgame: "Endgame", middlegame: "Middlegame", opening: "Opening",
  rookEndgame: "Rook endgame", pawnEndgame: "Pawn endgame", queenEndgame: "Queen endgame", bishopEndgame: "Bishop endgame",
  knightEndgame: "Knight endgame", crushing: "Crushing", advantage: "Advantage", equality: "Equality",
  oneMove: "One move", short: "Short", long: "Long", veryLong: "Very long", master: "From a master game",
  masterVsMaster: "Master vs master", superGM: "Super-GM game", arabianMate: "Arabian mate", anastasiaMate: "Anastasia's mate",
  hookMate: "Hook mate", dovetailMate: "Dovetail mate", bodenMate: "Boden's mate", doubleBishopMate: "Two-bishop mate",
};

/** Themes offered as practice filters, in order. */
export const PRACTICE_THEMES = ["mateIn1", "mateIn2", "fork", "pin", "skewer", "discoveredAttack", "hangingPiece", "sacrifice", "defensiveMove", "endgame"];

export const themeName = (t: string) => THEME_NAMES[t] ?? t.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase());

/** The fixed deviation used for a puzzle's own rating in Glicko-2 updates. */
export const PUZZLE_RD = 75;

export interface PuzzleIndex {
  bands: { band: number; count: number }[];
}

/**
 * A random puzzle near `target` that isn't in `avoid`, optionally with a
 * theme: nearest bands first, widening until something fits. Used by the
 * server for signed-in players and by the browser for guests.
 */
export async function pickPuzzle(
  index: PuzzleIndex,
  loadBand: (band: number) => Promise<PuzzleRow[]>,
  target: number,
  theme: string | null,
  avoid: Set<string>,
): Promise<Puzzle | null> {
  const have = index.bands.map((b) => b.band).filter((b) => Number.isFinite(b));
  if (!have.length) return null;
  const t = Math.max(have[0], Math.min(have[have.length - 1] + 99, target));
  const order = [...have].sort((a, b) => Math.abs(a + 50 - t) - Math.abs(b + 50 - t));
  for (let spread = 150; spread <= 1500; spread += 250) {
    for (const band of order) {
      if (Math.abs(band + 50 - t) > spread + 50) continue;
      const rows = await loadBand(band);
      const fits = rows.filter((r) => !avoid.has(r[0]) && Math.abs(r[3] - t) <= spread && (!theme || r[4].split(" ").includes(theme)));
      if (fits.length) return parsePuzzle(fits[Math.floor(Math.random() * fits.length)], band);
    }
  }
  return null;
}

/** Replay a claimed solution: true only if every move is right and the puzzle ends. */
export function checkSolution(p: Puzzle, moves: string[]): boolean {
  const run = new PuzzleRun(p);
  if (!run.start()) return false;
  for (const u of moves) {
    if (typeof u !== "string" || run.done) return false;
    if (run.play(u).kind !== "correct") return false;
  }
  return run.done;
}

/** How many moves the solver makes in a puzzle. */
export const solverMoves = (p: Puzzle) => Math.floor(p.moves.length / 2);

export const DIFFICULTY_OFFSET = { easier: -300, normal: 0, harder: 300 } as const;
export type Difficulty = keyof typeof DIFFICULTY_OFFSET;
