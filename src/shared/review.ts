// Game review: win chances, move labels, accuracy and the coach's words.
//
// Everything here is computed from Stockfish output only: evaluations and
// principal variations. The coach never guesses; each sentence is built from
// a number or a line the engine produced (and the material counted along
// that line).
import { Chess, type Move } from "chess.js";
import { tryUci } from "./game";

/** Engine score from White's point of view. */
export interface Score {
  cp?: number;
  mate?: number;
}

export type Label = "best" | "excellent" | "good" | "inaccuracy" | "mistake" | "blunder" | "book" | "forced";

const PIECE_VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const PIECE_NAME: Record<string, string> = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };

/** Lichess's win-percentage curve (0..100) for White. */
export function winPct(s: Score): number {
  if (s.mate !== undefined) return s.mate > 0 ? 100 : s.mate < 0 ? 0 : 50;
  const cp = Math.max(-1000, Math.min(1000, s.cp ?? 0));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

export function forSide(white: number, side: "white" | "black"): number {
  return side === "white" ? white : 100 - white;
}

/** Flip a side-to-move score into White's point of view. */
export function whitePov(s: Score, sideToMove: "white" | "black"): Score {
  if (sideToMove === "white") return { ...s };
  return { cp: s.cp === undefined ? undefined : -s.cp, mate: s.mate === undefined ? undefined : -s.mate };
}

/** Lichess move accuracy from win% before and after (mover's view). */
export function moveAccuracy(before: number, after: number): number {
  const drop = Math.max(0, before - after);
  const a = 103.1668 * Math.exp(-0.04354 * drop) - 3.1669;
  return Math.max(0, Math.min(100, a + 1)); // +1 uncertainty bonus, as Lichess does
}

/**
 * Game accuracy for one side, Lichess style: the average of a
 * volatility-weighted mean and a harmonic mean of move accuracies.
 * `whiteWin` holds White's win% at every position (length = moves + 1).
 */
export function gameAccuracy(whiteWin: number[], side: "white" | "black"): number | null {
  const n = whiteWin.length - 1;
  if (n < 2) return null;
  const window = Math.max(2, Math.min(8, Math.floor(n / 10)));
  const weights: number[] = [];
  for (let i = 0; i < n; i++) {
    const lo = Math.max(0, Math.min(i, n - window));
    const slice = whiteWin.slice(lo, lo + window + 1);
    const mean = slice.reduce((a, b) => a + b, 0) / slice.length;
    const sd = Math.sqrt(slice.reduce((a, b) => a + (b - mean) ** 2, 0) / slice.length);
    weights.push(Math.max(0.5, Math.min(12, sd)));
  }
  const accs: { a: number; w: number }[] = [];
  for (let i = 0; i < n; i++) {
    const mover = i % 2 === 0 ? "white" : "black";
    if (mover !== side) continue;
    accs.push({ a: moveAccuracy(forSide(whiteWin[i], side), forSide(whiteWin[i + 1], side)), w: weights[i] });
  }
  if (!accs.length) return null;
  const wsum = accs.reduce((s, x) => s + x.w, 0);
  const weighted = accs.reduce((s, x) => s + x.a * x.w, 0) / wsum;
  const harmonic = accs.length / accs.reduce((s, x) => s + 1 / Math.max(x.a, 1), 0);
  return (weighted + harmonic) / 2;
}

/**
 * Label a move from the mover's win% before and after.
 * Thresholds follow Lichess (in win-% points): 15 blunder, 10 mistake,
 * 5 inaccuracy.
 */
export function labelMove(o: { before: number; after: number; isBest: boolean; legalMoves: number }): Label {
  if (o.legalMoves === 1) return "forced";
  const drop = o.before - o.after;
  if (o.isBest || drop <= 0.5) return "best";
  if (drop < 2) return "excellent";
  if (drop < 5) return "good";
  if (drop < 10) return "inaccuracy";
  if (drop < 15) return "mistake";
  return "blunder";
}

export const LABEL_TEXT: Record<Label, string> = {
  best: "Best",
  excellent: "Excellent",
  good: "Good",
  inaccuracy: "Inaccuracy",
  mistake: "Mistake",
  blunder: "Blunder",
  book: "Book",
  forced: "Only move",
};

export const LABEL_GLYPH: Partial<Record<Label, string>> = { inaccuracy: "?!", mistake: "?", blunder: "??" };

/** Convert a UCI line to SAN from a position, stopping at the first illegal move. */
export function sanLine(fen: string, ucis: string[], max = 99): string[] {
  const c = new Chess(fen);
  const out: string[] = [];
  for (const u of ucis.slice(0, max)) {
    const m = tryUci(c, u);
    if (!m) break;
    out.push(m.san);
  }
  return out;
}

/** Format SANs with move numbers: "12. Nf3 Nc6 13. d4" / "12... Nc6 13. d4". */
export function numberedLine(fen: string, sans: string[]): string {
  const parts = fen.split(" ");
  let moveNo = Number(parts[5] ?? 1);
  let white = parts[1] !== "b";
  const out: string[] = [];
  sans.forEach((s, i) => {
    if (white) out.push(`${moveNo}. ${s}`);
    else out.push(i === 0 ? `${moveNo}... ${s}` : s);
    if (!white) moveNo++;
    white = !white;
  });
  return out.join(" ");
}

function material(c: Chess): { white: number; black: number } {
  let white = 0, black = 0;
  for (const row of c.board()) for (const sq of row) if (sq) (sq.color === "w" ? (white += PIECE_VALUE[sq.type]) : (black += PIECE_VALUE[sq.type]));
  return { white, black };
}

/**
 * Follow an engine line and report how material changes for `side`.
 * Stops after `plies`, extending while the last move was a capture so a
 * pending recapture is counted (up to +2 plies).
 */
export function materialAlongLine(fen: string, ucis: string[], side: "white" | "black", plies = 4): { delta: number; moves: Move[] } {
  const c = new Chess(fen);
  const m0 = material(c);
  const start = side === "white" ? m0.white - m0.black : m0.black - m0.white;
  const moves: Move[] = [];
  let limit = plies;
  for (let i = 0; i < ucis.length && i < limit; i++) {
    const m = tryUci(c, ucis[i]);
    if (!m) break;
    moves.push(m);
    if (i === limit - 1 && m.captured && limit < plies + 2) limit++;
  }
  const m1 = material(c);
  const end = side === "white" ? m1.white - m1.black : m1.black - m1.white;
  return { delta: end - start, moves };
}

function pieceWord(n: number): string {
  // Turn a material count into words a beginner reads easily.
  const a = Math.abs(n);
  if (a >= 9) return "the queen's worth of material";
  if (a >= 5) return a === 5 ? "a rook" : "a rook or more";
  if (a >= 3) return a === 3 ? "a piece" : "a piece and a pawn";
  if (a === 2) return "two pawns";
  return "a pawn";
}

function sideName(s: "white" | "black") {
  return s === "white" ? "White" : "Black";
}

export interface CoachInput {
  /** Position before the move. */
  fen: string;
  mover: "white" | "black";
  played: { uci: string; san: string };
  /** Engine best line from the position before the move (side-to-move POV). */
  bestPv: string[];
  bestScore: Score;
  /** Engine line from the position after the move (the opponent's best). */
  replyPv: string[];
  /** Score after the move, from the opponent's (side-to-move) POV. */
  replyScore: Score;
  label: Label;
  before: number; // mover win% before
  after: number; // mover win% after
}

/**
 * Plain-English comment on one move. Every clause is derived from the
 * engine's numbers or lines; nothing is invented.
 */
export function coachComment(o: CoachInput): string {
  const opp = o.mover === "white" ? "black" : "white";
  const bestUci = o.bestPv[0];
  const isBest = bestUci === o.played.uci;
  const parts: string[] = [];
  const pct = (x: number) => `${Math.round(x)}%`;
  const afterFen = (() => {
    const c = new Chess(o.fen);
    tryUci(c, o.played.uci);
    return c.fen();
  })();

  // Mate facts first: they matter most.
  const moverMateBefore = o.bestScore.mate !== undefined && o.bestScore.mate > 0 ? o.bestScore.mate : null;
  const oppMateAfter = o.replyScore.mate !== undefined && o.replyScore.mate > 0 ? o.replyScore.mate : null;
  const moverMateAfter = o.replyScore.mate !== undefined && o.replyScore.mate < 0 ? -o.replyScore.mate : null;

  if (o.label === "forced") return "The only legal move.";

  if (isBest || o.label === "best") {
    if (moverMateAfter) {
      return moverMateAfter === 1 ? "Best move. Checkmate is on the board next move." : `Best move. It keeps a forced mate in ${moverMateAfter}.`;
    }
    const gain = materialAlongLine(o.fen, [o.played.uci, ...o.replyPv], o.mover);
    if (gain.delta >= 1)
      return `Best move. Following the engine's line, ${sideName(o.mover)} comes out ${pieceWord(gain.delta)} ahead.`;
    return "Best move. Stockfish would have played it too.";
  }

  if (moverMateBefore && !moverMateAfter) {
    const line = numberedLine(o.fen, sanLine(o.fen, o.bestPv, Math.min(o.bestPv.length, moverMateBefore * 2 - 1)));
    parts.push(`There was a forced mate in ${moverMateBefore}: ${line}.`);
  }

  if (oppMateAfter) {
    const line = numberedLine(afterFen, sanLine(afterFen, o.replyPv, oppMateAfter * 2 - 1));
    parts.push(oppMateAfter === 1 ? `This allows mate in one: ${line}.` : `This allows a forced mate in ${oppMateAfter}: ${line}.`);
  } else if (o.label === "inaccuracy" || o.label === "mistake" || o.label === "blunder") {
    // What does the opponent's best reply do?
    const after = materialAlongLine(afterFen, o.replyPv, opp);
    const reply = sanLine(afterFen, o.replyPv, 1)[0];
    if (after.delta >= 1 && reply) {
      const first = after.moves[0];
      const what = first?.captured ? ` takes the ${PIECE_NAME[first.captured]}` : "";
      const line = numberedLine(afterFen, after.moves.map((m) => m.san));
      parts.push(`After ${reply}${what ? ` (it${what})` : ""}, ${sideName(opp)} wins ${pieceWord(after.delta)}: ${line}.`);
    } else if (reply) {
      const line = numberedLine(afterFen, sanLine(afterFen, o.replyPv, 4));
      parts.push(`${sideName(opp)}'s best answer is ${line}.`);
    }
  }

  if (o.label === "excellent" || o.label === "good") {
    parts.push(`${o.label === "excellent" ? "Very close" : "Close"} to the engine's choice: it costs ${Math.max(1, Math.round(o.before - o.after))}% winning chances.`);
  } else if (Math.abs(o.before - o.after) >= 1) {
    parts.push(`Winning chances went from ${pct(o.before)} to ${pct(o.after)}.`);
  }

  if (bestUci && !isBest && !(moverMateBefore && !moverMateAfter)) {
    const bestSans = sanLine(o.fen, o.bestPv, 4);
    const gain = materialAlongLine(o.fen, o.bestPv, o.mover);
    const why = gain.delta >= 1 ? `, which wins ${pieceWord(gain.delta)}` : "";
    if (bestSans.length) parts.push(`Stockfish preferred ${numberedLine(o.fen, bestSans)}${why}.`);
  }
  return parts.join(" ");
}

/** A short, human summary of a finished review for the coach panel header. */
export function reviewSummary(
  side: "white" | "black",
  labels: { label: Label; mover: "white" | "black" }[],
  accuracy: number | null,
): string {
  const mine = labels.filter((l) => l.mover === side);
  const count = (k: Label) => mine.filter((l) => l.label === k).length;
  const b = count("blunder"), m = count("mistake"), i = count("inaccuracy");
  const acc = accuracy === null ? "" : `${Math.round(accuracy)}% accuracy. `;
  if (!b && !m && !i) return `${acc}No inaccuracies, mistakes or blunders. A clean game.`;
  const bits = [b && `${b} blunder${b > 1 ? "s" : ""}`, m && `${m} mistake${m > 1 ? "s" : ""}`, i && `${i} inaccurac${i > 1 ? "ies" : "y"}`].filter(Boolean);
  return `${acc}${bits.join(", ")}.`;
}
