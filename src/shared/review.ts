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
export function gameAccuracy(whiteWin: number[], side: "white" | "black", firstMover: "white" | "black" = "white"): number | null {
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
    const mover = (i % 2 === 0) === (firstMover === "white") ? "white" : "black";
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
 * 5 inaccuracy. Like Lichess, mates are judged separately: throwing away a
 * forced mate, or allowing one, is judged by how good the position still is
 * in centipawns, because win% alone can't see it (it saturates near 0 and 100).
 *
 * `bestScore` is the engine's score before the move (mover's view) and
 * `replyScore` the score after it (opponent's view), as the engine reports them.
 */
export function labelMove(o: {
  before: number;
  after: number;
  isBest: boolean;
  legalMoves: number;
  bestScore?: Score;
  replyScore?: Score;
}): Label {
  if (o.legalMoves === 1) return "forced";
  if (o.bestScore && o.replyScore && !o.isBest) {
    const hadMate = (o.bestScore.mate ?? 0) > 0;
    const wasBeingMated = (o.bestScore.mate ?? 0) < 0;
    const stillMates = (o.replyScore.mate ?? 0) < 0; // opponent to move is getting mated
    const nowMated = (o.replyScore.mate ?? 0) > 0; // opponent now has a forced mate
    if (nowMated && !wasBeingMated) {
      // Mate created: how bad was it before?
      const prev = hadMate ? 10000 : (o.bestScore.cp ?? 0);
      return prev < -999 ? "inaccuracy" : prev < -700 ? "mistake" : "blunder";
    }
    if (hadMate && !stillMates) {
      // Mate lost: how good is it still?
      const now = nowMated ? -10000 : -(o.replyScore.cp ?? 0);
      return now > 999 ? "inaccuracy" : now > 700 ? "mistake" : "blunder";
    }
  }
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

export interface LineMaterial {
  /** change in (side − other) material over the line */
  delta: number;
  /** (side − other) material at the end of the line */
  end: number;
  /** material each side captured (and gained by promotion) along the line */
  gained: { side: number; other: number };
  /**
   * false when the line stops on a capture or promotion that can be
   * answered at once: the count may not be final.
   */
  settled: boolean;
  moves: Move[];
}

/**
 * Follow an engine line and report how material changes for `side`.
 * Stops after `plies`, extending by up to two plies while the last move was
 * a capture or promotion, so a pending recapture is counted.
 */
export function materialAlongLine(fen: string, ucis: string[], side: "white" | "black", plies = 4): LineMaterial {
  const c = new Chess(fen);
  const m0 = material(c);
  const start = side === "white" ? m0.white - m0.black : m0.black - m0.white;
  const sideC = side === "white" ? "w" : "b";
  const gained = { side: 0, other: 0 };
  const moves: Move[] = [];
  let limit = plies;
  for (let i = 0; i < ucis.length && i < limit; i++) {
    const m = tryUci(c, ucis[i]);
    if (!m) break;
    moves.push(m);
    const won = (m.captured ? PIECE_VALUE[m.captured] : 0) + (m.promotion ? PIECE_VALUE[m.promotion] - 1 : 0);
    if (m.color === sideC) gained.side += won;
    else gained.other += won;
    if (i === limit - 1 && (m.captured || m.promotion) && limit < plies + 2) limit++;
  }
  const m1 = material(c);
  const end = side === "white" ? m1.white - m1.black : m1.black - m1.white;
  const last = moves[moves.length - 1];
  // A final capture is settled only if nothing can take back on that square.
  const settled = !last || (!last.captured && !last.promotion) || !c.moves({ verbose: true }).some((r) => r.to === last.to && r.captured);
  return { delta: end - start, end, gained, settled, moves };
}

/** "a piece", "the queen", "a rook and a pawn"…: a material count in words. */
function pieceWord(n: number): string {
  const a = Math.abs(n);
  if (a >= 9) return a === 9 ? "the queen's worth of material" : "more than a queen's worth of material";
  if (a >= 5) return a === 5 ? "a rook" : a === 6 ? "a rook and a pawn" : "a rook and more";
  if (a >= 3) return a === 3 ? "a piece" : "a piece and a pawn";
  if (a === 2) return "two pawns";
  return "a pawn";
}

/** Words for one side's haul in a trade: "a piece for a pawn", "the exchange"… */
function tradeWords(won: number, lost: number): string {
  if (lost <= 0) return pieceWord(won);
  if (won === 5 && lost === 3) return "the exchange (a rook for a minor piece)";
  const name = (n: number) => (n === 9 ? "the queen" : n === 5 ? "a rook" : n === 3 ? "a piece" : n === 1 ? "a pawn" : n === 2 ? "two pawns" : `${n} points of material`);
  return `${name(won)} for ${name(lost)}`;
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
  const playedLine = [o.played.uci, ...o.replyPv];
  const bestSan = bestUci ? sanLine(o.fen, o.bestPv, 1)[0] : undefined;

  // Mate facts first: they matter most.
  const moverMateBefore = o.bestScore.mate !== undefined && o.bestScore.mate > 0 ? o.bestScore.mate : null;
  const moverMatedBefore = o.bestScore.mate !== undefined && o.bestScore.mate < 0 ? -o.bestScore.mate : null;
  const oppMateAfter = o.replyScore.mate !== undefined && o.replyScore.mate > 0 ? o.replyScore.mate : null;
  const moverMateAfter = o.replyScore.mate !== undefined && o.replyScore.mate < 0 ? -o.replyScore.mate : null;
  const mateLine = (fen: string, pv: string[], n: number) => numberedLine(fen, sanLine(fen, pv, Math.min(pv.length, n * 2 - 1)));

  if (o.label === "forced") return "The only legal move.";

  if (o.label === "best") {
    if (isBest) {
      if (moverMateAfter) {
        return moverMateAfter === 1 ? "Best move. Checkmate is on the board next move." : `Best move. It keeps a forced mate in ${moverMateAfter}.`;
      }
      if (oppMateAfter) return `Best move, but ${sideName(opp)} still has a forced mate in ${oppMateAfter}.`;
      const gain = materialAlongLine(o.fen, playedLine, o.mover, 5);
      if (gain.settled && gain.delta >= 1 && gain.end >= 1)
        return `Best move. Following the engine's line, ${sideName(o.mover)} ends up ${pieceWord(gain.end)} ahead.`;
      return "Best move. Stockfish would have played it too.";
    }
    // As good as the engine's move by win chances, but not its move.
    if (moverMateBefore && moverMateAfter && moverMateAfter > moverMateBefore) {
      return `Still a forced mate, now in ${moverMateAfter}. The fastest was ${mateLine(o.fen, o.bestPv, moverMateBefore)}.`;
    }
    const alt = bestSan ? ` The engine's choice was ${numberedLine(o.fen, [bestSan])}.` : "";
    if (o.before < 10) return `The position was already lost, and this doesn't change the engine's verdict.${alt}`;
    if (o.before > 90) return `Still winning: the engine's verdict is unchanged.${alt}`;
    return `As good as the engine's move by its numbers.${alt}`;
  }

  if (moverMateBefore && !moverMateAfter) {
    parts.push(`There was a forced mate in ${moverMateBefore}: ${mateLine(o.fen, o.bestPv, moverMateBefore)}.`);
  }

  if (oppMateAfter && !(moverMatedBefore && moverMatedBefore <= oppMateAfter)) {
    const line = mateLine(afterFen, o.replyPv, oppMateAfter);
    parts.push(oppMateAfter === 1 ? `This allows mate in one: ${line}.` : `This allows a forced mate in ${oppMateAfter}: ${line}.`);
  } else if (!oppMateAfter && (o.label === "inaccuracy" || o.label === "mistake" || o.label === "blunder")) {
    // What does the opponent's best reply do? Count from before the move,
    // so a capture the mover just made is netted off.
    const net = materialAlongLine(o.fen, playedLine, opp, 5);
    const replyMoves = net.moves.slice(1);
    const reply = replyMoves[0];
    if (net.settled && net.delta >= 1 && reply) {
      const what = reply.captured ? ` (it takes the ${PIECE_NAME[reply.captured]})` : "";
      const line = numberedLine(afterFen, replyMoves.map((m) => m.san));
      parts.push(`After ${reply.san}${what}, ${sideName(opp)} wins ${tradeWords(net.gained.side, net.gained.other)}: ${line}.`);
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
    // Credit the engine's line with material only beyond what the game move got.
    const bestGain = materialAlongLine(o.fen, o.bestPv, o.mover);
    const playedGain = materialAlongLine(o.fen, playedLine, o.mover, 5);
    const diff = bestGain.delta - playedGain.delta;
    const why = bestGain.settled && playedGain.settled && diff >= 1 && bestGain.delta >= 1 ? `, which comes out ${pieceWord(diff)} better in material` : "";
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
