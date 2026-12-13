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
