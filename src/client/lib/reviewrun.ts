// Runs Stockfish over every position of a game and turns the results into
// labels, accuracy and coach comments (see shared/review.ts).
import { Chess } from "chess.js";
import { stockfish } from "../engine/engines";
import { tryUci } from "../../shared/game";
import {
  type Label, type Score, winPct, whitePov, forSide, labelMove, gameAccuracy, coachComment,
} from "../../shared/review";

export const REVIEW_DEPTH = 13;

export interface PositionInfo {
  fen: string;
  /** side-to-move POV score from the engine */
  score: Score;
  /** White's win% */
  white: number;
  pv: string[];
  legal: number;
  mated?: boolean;
}

export interface MoveReview {
  ply: number; // 1-based
  san: string;
  uci: string;
  mover: "white" | "black";
  label: Label;
  before: number;
  after: number;
  comment: string;
}

export interface Review {
  depth: number;
  positions: PositionInfo[];
  moves: MoveReview[];
  accuracy: { white: number | null; black: number | null };
}

const CACHE = (id: string) => `wp.review.${id}`;

const INDEX = "wp.reviews";
const KEEP = 30;

/** Store a review, keeping only the most recent KEEP so localStorage never fills up. */
function storeReview(id: string, review: Review) {
  try {
    const ids: string[] = JSON.parse(localStorage.getItem(INDEX) ?? "[]").filter((x: string) => x !== id);
    ids.unshift(id);
    for (const old of ids.splice(KEEP)) localStorage.removeItem(CACHE(old));
    // Reviews written before the index existed: drop any not listed.
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k?.startsWith("wp.review.") && !ids.includes(k.slice("wp.review.".length)) && k !== CACHE(id)) localStorage.removeItem(k);
    }
    localStorage.setItem(INDEX, JSON.stringify(ids));
    localStorage.setItem(CACHE(id), JSON.stringify(review));
  } catch {}
}

export function cachedReview(id: string): Review | null {
  try {
    const r = JSON.parse(localStorage.getItem(CACHE(id)) ?? "null") as Review | null;
    return r && r.depth === REVIEW_DEPTH ? r : null;
  } catch {
    return null;
  }
}

export function fensOf(startFen: string, ucis: string[]): { fens: string[]; sans: string[]; drawn: boolean[] } {
  const c = new Chess(startFen);
  const fens = [c.fen()];
  const sans: string[] = [];
  // Drawn by the game's own history (threefold, fifty moves), which a bare
  // FEN can't show.
  const drawn = [c.isDraw()];
  for (const u of ucis) {
    const m = tryUci(c, u);
    if (!m) break;
    sans.push(m.san);
    fens.push(c.fen());
    drawn.push(c.isDraw());
  }
  return { fens, sans, drawn };
}

/**
 * Evaluate one position. Terminal positions are scored without the engine;
 * the engine gets the game's moves so it sees repetitions.
 */
async function analyse(fen: string, depth: number, startFen: string, prefix: string[], drawn: boolean): Promise<PositionInfo> {
  const c = new Chess(fen);
  const legal = c.moves().length;
  const stm = c.turn() === "w" ? "white" : "black";
  if (c.isCheckmate()) {
    // The side to move is mated.
    return { fen, score: { mate: 0 }, white: stm === "white" ? 0 : 100, pv: [], legal, mated: true };
  }
  if (c.isGameOver() || drawn) return { fen, score: { cp: 0 }, white: 50, pv: [], legal };
  const r = await stockfish.search(startFen, prefix, { depth });
  const line = r.lines[0];
  const score: Score = line ? { cp: line.cp, mate: line.mate } : { cp: 0 };
  return { fen, score, white: winPct(whitePov(score, stm)), pv: line?.pv ?? (r.bestmove ? [r.bestmove] : []), legal };
}

export function buildReview(positions: PositionInfo[], sans: string[], ucis: string[], depth: number): Review {
  const moves: MoveReview[] = [];
  for (let i = 0; i < sans.length && i + 1 < positions.length; i++) {
    const p0 = positions[i];
    const p1 = positions[i + 1];
    const mover: "white" | "black" = p0.fen.split(" ")[1] === "w" ? "white" : "black";
    const before = forSide(p0.white, mover);
    const after = forSide(p1.white, mover);
    if (p1.mated) {
      moves.push({ ply: i + 1, san: sans[i], uci: ucis[i], mover, label: "best", before, after: 100, comment: "Checkmate." });
      continue;
    }
    const label = labelMove({ before, after, isBest: p0.pv[0] === ucis[i], legalMoves: p0.legal, bestScore: p0.score, replyScore: p1.score });
    const comment = coachComment({
      fen: p0.fen,
      mover,
      played: { uci: ucis[i], san: sans[i] },
      bestPv: p0.pv,
      bestScore: p0.score,
      replyPv: p1.pv,
      replyScore: p1.score,
      label,
      before,
      after,
    });
    moves.push({ ply: i + 1, san: sans[i], uci: ucis[i], mover, label, before, after, comment });
  }
  const whites = positions.map((p) => p.white);
  const first = positions[0]?.fen.split(" ")[1] === "b" ? "black" : "white";
  return { depth, positions, moves, accuracy: { white: gameAccuracy(whites, "white", first), black: gameAccuracy(whites, "black", first) } };
}

/**
 * Review a game. Calls `onProgress(done, total, partial)` as positions are
 * analysed so the page can draw the graph as it fills in.
 */
export async function runReview(
  id: string | null,
  startFen: string,
  ucis: string[],
  onProgress: (done: number, total: number, positions: PositionInfo[]) => void,
  isCancelled: () => boolean,
): Promise<Review | null> {
  if (id) {
    const c = cachedReview(id);
    if (c) return c;
  }
  const { fens, sans, drawn } = fensOf(startFen, ucis);
  const positions: PositionInfo[] = [];
  for (let i = 0; i < fens.length; i++) {
    if (isCancelled()) return null;
    const info = await analyse(fens[i], REVIEW_DEPTH, startFen, ucis.slice(0, i), drawn[i]);
    if (isCancelled()) return null;
    positions.push(info);
    onProgress(i + 1, fens.length, positions);
  }
  const review = buildReview(positions, sans, ucis.slice(0, sans.length), REVIEW_DEPTH);
  if (id) storeReview(id, review);
  return review;
}
