// Thin, tested wrapper around chess.js used by both the browser and the
// server. All rules (castling, en passant, promotion, repetition, 50-move,
// insufficient material) come from chess.js.
import { Chess, type Move, type Square } from "chess.js";
import type { Color } from "./clock";

export type ResultCode = "1-0" | "0-1" | "1/2-1/2" | "*";
export type EndReason =
  | "checkmate"
  | "stalemate"
  | "threefold"
  | "fifty-move"
  | "insufficient"
  | "timeout"
  | "timeout-vs-insufficient"
  | "resign"
  | "agreement"
  | "abandoned"
  | "aborted";

export interface GameEnd {
  result: ResultCode;
  reason: EndReason;
  winner: Color | null;
}

export const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

export function toColor(c: "w" | "b"): Color {
  return c === "w" ? "white" : "black";
}
export function opposite(c: Color): Color {
  return c === "white" ? "black" : "white";
}

export function uciOf(m: Pick<Move, "from" | "to" | "promotion">): string {
  return m.from + m.to + (m.promotion ?? "");
}

/** Parse a UCI string into chess.js move input. */
export function parseUci(uci: string): { from: Square; to: Square; promotion?: string } {
  return {
    from: uci.slice(0, 2) as Square,
    to: uci.slice(2, 4) as Square,
    promotion: uci.length > 4 ? uci[4] : undefined,
  };
}

/** Try a UCI move; returns the chess.js Move or null if illegal. */
export function tryUci(chess: Chess, uci: string): Move | null {
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) return null;
  try {
    return chess.move(parseUci(uci));
  } catch {
    return null;
  }
}

/** Legal destinations map in the format chessground expects. */
export function legalDests(chess: Chess): Map<Square, Square[]> {
  const dests = new Map<Square, Square[]>();
  for (const m of chess.moves({ verbose: true })) {
    const list = dests.get(m.from) ?? [];
    list.push(m.to);
    dests.set(m.from, list);
  }
  return dests;
}

/** Game-ending condition determined by the position alone. */
export function positionEnd(chess: Chess): GameEnd | null {
  if (chess.isCheckmate()) {
    const winner = opposite(toColor(chess.turn()));
    return { result: winner === "white" ? "1-0" : "0-1", reason: "checkmate", winner };
  }
  if (chess.isStalemate()) return { result: "1/2-1/2", reason: "stalemate", winner: null };
  if (chess.isInsufficientMaterial()) return { result: "1/2-1/2", reason: "insufficient", winner: null };
  if (chess.isThreefoldRepetition()) return { result: "1/2-1/2", reason: "threefold", winner: null };
  if (chess.isDrawByFiftyMoves()) return { result: "1/2-1/2", reason: "fifty-move", winner: null };
  return null;
}

/**
 * Can `side` possibly deliver mate by some sequence of legal moves? Used
 * for the FIDE rule: if a player's flag falls and the opponent cannot mate
 * by any series of legal moves, the game is drawn.
 * Follows the same reasoning as Lichess: a lone knight can only mate if the
 * defender has a piece that can block its own king; bishops only mate if
 * bishops of both square colours exist or the defender has blockers.
 */
export function hasMatingMaterial(chess: Chess, side: Color): boolean {
  const me = side === "white" ? "w" : "b";
  const mine = { p: 0, n: 0, b: 0, r: 0, q: 0 };
  const theirs = { p: 0, n: 0, b: 0, r: 0, q: 0 };
  const bishopColours = new Set<number>();
  chess.board().forEach((row, r) =>
    row.forEach((sq, f) => {
      if (!sq || sq.type === "k") return;
      const bag = sq.color === me ? mine : theirs;
      bag[sq.type as keyof typeof bag]++;
      if (sq.type === "b") bishopColours.add((r + f) % 2);
    }),
  );
  if (mine.p || mine.r || mine.q) return true;
  const theirTotal = theirs.p + theirs.n + theirs.b + theirs.r + theirs.q;
  if (mine.n === 0 && mine.b === 0) return false;
  if (mine.n > 0 && mine.b > 0) return true;
  if (mine.n >= 2) return true; // mate is possible (not forced) with two knights
  if (mine.n === 1) return theirTotal > 0;
  // only bishops: need both square colours somewhere, or a defender piece
  // other than same-coloured bishops to block with.
  if (bishopColours.size > 1) return true;
  return theirs.p + theirs.n + theirs.r + theirs.q > 0;
}

export function timeoutEnd(chess: Chess, flaggedSide: Color): GameEnd {
  const winner = opposite(flaggedSide);
  if (!hasMatingMaterial(chess, winner)) {
    return { result: "1/2-1/2", reason: "timeout-vs-insufficient", winner: null };
  }
  return { result: winner === "white" ? "1-0" : "0-1", reason: "timeout", winner };
}

export function resignEnd(loser: Color): GameEnd {
  const winner = opposite(loser);
  return { result: winner === "white" ? "1-0" : "0-1", reason: "resign", winner };
}

export function describeEnd(end: GameEnd): string {
  const who = end.winner ? (end.winner === "white" ? "White" : "Black") : "";
  switch (end.reason) {
    case "checkmate": return `${who} wins by checkmate`;
    case "resign": return `${who} wins — opponent resigned`;
    case "timeout": return `${who} wins on time`;
    case "abandoned": return `${who} wins — opponent left`;
    case "stalemate": return "Draw by stalemate";
    case "threefold": return "Draw by threefold repetition";
    case "fifty-move": return "Draw by the fifty-move rule";
    case "insufficient": return "Draw — insufficient material";
    case "timeout-vs-insufficient": return "Draw — time ran out, but no mating material";
    case "agreement": return "Draw by agreement";
    case "aborted": return "Game aborted";
  }
}

/** Build a PGN string with standard headers. */
export function buildPgn(sanMoves: string[], headers: Record<string, string>): string {
  const h = Object.entries(headers).map(([k, v]) => `[${k} "${v.replace(/"/g, "'")}"]`).join("\n");
  let body = "";
  sanMoves.forEach((san, i) => {
    if (i % 2 === 0) body += `${i / 2 + 1}. `;
    body += san + " ";
  });
  return `${h}\n\n${body}${headers.Result ?? "*"}\n`;
}

/** Replays UCI moves from a FEN; throws on an illegal move. */
export function replay(uciMoves: string[], fen = START_FEN): Chess {
  const chess = new Chess(fen);
  for (const u of uciMoves) {
    if (!tryUci(chess, u)) throw new Error(`illegal move ${u}`);
  }
  return chess;
}
