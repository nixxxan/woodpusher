import { describe, expect, it } from "vitest";
import {
  winPct, whitePov, moveAccuracy, gameAccuracy, labelMove, sanLine, numberedLine,
  materialAlongLine, coachComment, reviewSummary,
} from "../src/shared/review";
import { START_FEN } from "../src/shared/game";

describe("win chances", () => {
  it("is 50% at equality, symmetric, and saturates on mate", () => {
    expect(winPct({ cp: 0 })).toBeCloseTo(50);
    expect(winPct({ cp: 300 }) + winPct({ cp: -300 })).toBeCloseTo(100);
    expect(winPct({ cp: 100 })).toBeCloseTo(59.1, 0);
    expect(winPct({ mate: 3 })).toBe(100);
    expect(winPct({ mate: -1 })).toBe(0);
  });
  it("flips side-to-move scores to White's view", () => {
    expect(whitePov({ cp: 50 }, "black")).toEqual({ cp: -50, mate: undefined });
    expect(whitePov({ mate: 2 }, "black")).toEqual({ cp: undefined, mate: -2 });
  });
});

describe("labels and accuracy", () => {
  it("labels by win-% drop", () => {
    const L = (before: number, after: number) => labelMove({ before, after, isBest: false, legalMoves: 20 });
    expect(L(60, 60)).toBe("best");
    expect(L(60, 58.5)).toBe("excellent");
    expect(L(60, 56)).toBe("good");
    expect(L(60, 52)).toBe("inaccuracy");
    expect(L(60, 48)).toBe("mistake");
    expect(L(60, 30)).toBe("blunder");
    expect(labelMove({ before: 60, after: 10, isBest: false, legalMoves: 1 })).toBe("forced");
  });
  it("gives 100% for a perfect move and less for a big drop", () => {
    expect(moveAccuracy(60, 60)).toBe(100);
    expect(moveAccuracy(60, 30)).toBeLessThan(30);
  });
  it("computes per-side game accuracy", () => {
    // White plays perfectly, Black throws the game on move 3.
    const w = [50, 52, 52, 53, 53, 53, 85, 85, 86];
    const white = gameAccuracy(w, "white")!;
    const black = gameAccuracy(w, "black")!;
    expect(white).toBeGreaterThan(95);
    expect(black).toBeLessThan(white);
  });
});

describe("lines", () => {
  it("converts UCI to numbered SAN", () => {
    const sans = sanLine(START_FEN, ["e2e4", "e7e5", "g1f3"]);
    expect(sans).toEqual(["e4", "e5", "Nf3"]);
    expect(numberedLine(START_FEN, sans)).toBe("1. e4 e5 2. Nf3");
    const afterE4 = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
    expect(numberedLine(afterE4, ["e5", "Nf3"])).toBe("1... e5 2. Nf3");
  });
  it("counts material along a line, including a pending recapture", () => {
    // White knight on e5 is attacked by the d6 pawn and defended by nothing.
    const fen = "rnbqkbnr/ppp2ppp/3p4/4N3/4P3/8/PPPP1PPP/RNBQKB1R b KQkq - 0 3";
    expect(materialAlongLine(fen, ["d6e5"], "black", 1).delta).toBe(3);
    // Equal trade: knight takes pawn, pawn... check deltas cancel.
    const trade = "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3";
    expect(materialAlongLine(trade, ["f3e5", "c6e5"], "white", 1).delta).toBe(-2); // Nxe5 Nxe5 counted via extension
  });
});

describe("coach", () => {
  it("explains a hanging piece using the engine's reply line", () => {
    // 1.e4 e5 2.Nf3 d6?? is fine, but say Black plays 3...Qh4?? into Nxh4 — use a direct example:
    // White to move, plays Nf3-e5?? where d6xe5 wins the knight.
    const fen = "rnbqkbnr/ppp2ppp/3p4/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 3";
    const text = coachComment({
      fen,
      mover: "white",
      played: { uci: "f3e5", san: "Nxe5" },
      bestPv: ["d2d4", "e5d4", "f3d4"],
      bestScore: { cp: 40 },
      replyPv: ["d6e5", "d1h5"],
      replyScore: { cp: 280 },
      label: "blunder",
      before: 54,
      after: 26,
    });
    expect(text).toContain("dxe5");
    expect(text).toContain("Black wins a piece for a pawn");
    expect(text).toContain("54% to 26%");
    expect(text).toContain("Stockfish preferred 3. d4");
  });
  it("reports a missed mate and an allowed mate", () => {
    // Scholar's-mate position: White to play Qxf7#.
    const fen = "r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4";
    const text = coachComment({
      fen,
      mover: "white",
      played: { uci: "h5h3", san: "Qh3" },
      bestPv: ["h5f7"],
      bestScore: { mate: 1 },
      replyPv: ["d7d5"],
      replyScore: { cp: 50 },
      label: "blunder",
      before: 100,
      after: 45,
    });
    expect(text).toContain("forced mate in 1: 4. Qxf7#");
    const allowed = coachComment({
      fen: "rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2",
      mover: "black",
      played: { uci: "a7a6", san: "a6" },
      bestPv: ["d8h4"],
      bestScore: { mate: 1 },
      replyPv: ["a2a3"],
      replyScore: { cp: -900 },
      label: "blunder",
      before: 100,
      after: 98,
    });
    expect(allowed).toContain("forced mate in 1");
  });
  it("praises the best move plainly", () => {
    const text = coachComment({
      fen: START_FEN,
      mover: "white",
      played: { uci: "e2e4", san: "e4" },
      bestPv: ["e2e4", "e7e5"],
      bestScore: { cp: 30 },
      replyPv: ["e7e5"],
      replyScore: { cp: -30 },
      label: "best",
      before: 53,
      after: 53,
    });
    expect(text).toMatch(/^Best move/);
  });
  it("does not call a recapture a material win", () => {
    // 1.e4 d5 2.exd5: Black recaptures 2...Qxd5, which is Stockfish's move.
    const fen = "rnbqkbnr/ppp1pppp/8/3P4/8/8/PPPP1PPP/RNBQKBNR b KQkq - 0 2";
    const text = coachComment({
      fen, mover: "black", played: { uci: "d8d5", san: "Qxd5" },
      bestPv: ["d8d5", "b1c3"], bestScore: { cp: -30 },
      replyPv: ["b1c3", "d5a5"], replyScore: { cp: 30 },
      label: "best", before: 47, after: 47,
    });
    expect(text).toBe("Best move. Stockfish would have played it too.");
  });
  it("credits the engine's line only beyond what the game move got", () => {
    // Black's knight on c6 was just taken by a bishop; bxc6 and dxc6 both recapture.
    const fen = "r1bqkbnr/pppp1ppp/2B5/4p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 0 4";
    const text = coachComment({
      fen, mover: "black", played: { uci: "b7c6", san: "bxc6" },
      bestPv: ["d7c6", "e1g1"], bestScore: { cp: -40 },
      replyPv: ["e1g1", "d7d6"], replyScore: { cp: 120 },
      label: "inaccuracy", before: 46, after: 39,
    });
    expect(text).not.toContain("wins a piece");
    expect(text).not.toContain("better in material");
  });
  it("never claims Stockfish agreed when it chose another move", () => {
    const text = coachComment({
      fen: START_FEN, mover: "white", played: { uci: "d2d4", san: "d4" },
      bestPv: ["e2e4", "e7e5"], bestScore: { cp: 30 },
      replyPv: ["d7d5"], replyScore: { cp: -29 },
      label: "best", before: 53, after: 53,
    });
    expect(text).not.toContain("would have played it too");
    expect(text).toContain("1. e4");
  });
  it("labels a lost mate and an allowed mate like Lichess", () => {
    expect(labelMove({ before: 100, after: 98, isBest: false, legalMoves: 20, bestScore: { mate: 1 }, replyScore: { cp: -1500 } })).toBe("inaccuracy");
    expect(labelMove({ before: 100, after: 90, isBest: false, legalMoves: 20, bestScore: { mate: 2 }, replyScore: { cp: -300 } })).toBe("blunder");
    expect(labelMove({ before: 3, after: 0, isBest: false, legalMoves: 20, bestScore: { cp: -1200 }, replyScore: { mate: 2 } })).toBe("inaccuracy");
    expect(labelMove({ before: 50, after: 0, isBest: false, legalMoves: 20, bestScore: { cp: 0 }, replyScore: { mate: 1 } })).toBe("blunder");
    // Already being mated: no extra penalty.
    expect(labelMove({ before: 0, after: 0, isBest: false, legalMoves: 20, bestScore: { mate: -3 }, replyScore: { mate: 2 } })).toBe("best");
  });
  it("counts accuracy from the side that moves first", () => {
    const w = [50, 50, 20, 20, 20];
    // Black to move first: ply 1 (50 -> 50) is Black's, ply 2 (50 -> 20) is White's drop.
    expect(gameAccuracy(w, "white", "black")!).toBeLessThan(gameAccuracy(w, "black", "black")!);
  });
  it("summarises a side's errors", () => {
    expect(reviewSummary("white", [{ label: "blunder", mover: "white" }, { label: "inaccuracy", mover: "white" }, { label: "mistake", mover: "black" }], 71.4)).toBe(
      "71% accuracy. 1 blunder, 1 inaccuracy.",
    );
    expect(reviewSummary("black", [], 98)).toContain("clean game");
  });
});
