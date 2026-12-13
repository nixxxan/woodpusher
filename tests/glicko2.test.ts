import { describe, expect, it } from "vitest";
import { rate, rateGame, decay, isProvisional, DEFAULT_GLICKO, MIN_RD } from "../src/shared/glicko2";

describe("Glicko-2", () => {
  it("reproduces Glickman's worked example", () => {
    // Player 1500/200/0.06 plays 1400/30 (win), 1550/100 (loss), 1700/300 (loss); tau = 0.5.
    const r = rate({ rating: 1500, rd: 200, vol: 0.06 }, [
      { opponent: { rating: 1400, rd: 30, vol: 0.06 }, score: 1 },
      { opponent: { rating: 1550, rd: 100, vol: 0.06 }, score: 0 },
      { opponent: { rating: 1700, rd: 300, vol: 0.06 }, score: 0 },
    ]);
    expect(r.rating).toBeCloseTo(1464.06, 1);
    expect(r.rd).toBeCloseTo(151.52, 1);
    expect(r.vol).toBeCloseTo(0.05999, 4);
  });
  it("moves new players a lot and established players a little", () => {
    const fresh = rateGame(DEFAULT_GLICKO, DEFAULT_GLICKO, 1).white;
    const est = rateGame({ rating: 1500, rd: 60, vol: 0.06 }, { rating: 1500, rd: 60, vol: 0.06 }, 1).white;
    expect(fresh.rating - 1500).toBeGreaterThan(150);
    expect(est.rating - 1500).toBeLessThan(12);
    expect(est.rating).toBeGreaterThan(1500);
  });
  it("is symmetric for a draw between equals and keeps RD within bounds", () => {
    const { white, black } = rateGame({ rating: 1700, rd: 80, vol: 0.06 }, { rating: 1700, rd: 80, vol: 0.06 }, 0.5);
    expect(white.rating).toBeCloseTo(1700, 6);
    expect(black.rating).toBeCloseTo(1700, 6);
    let r = { rating: 1500, rd: 50, vol: 0.06 };
    for (let i = 0; i < 50; i++) r = rate(r, [{ opponent: { rating: 1500, rd: 50, vol: 0.06 }, score: 0.5 }]);
    expect(r.rd).toBeGreaterThanOrEqual(MIN_RD);
  });
  it("marks high-RD ratings provisional and lets RD grow when inactive", () => {
    expect(isProvisional(DEFAULT_GLICKO)).toBe(true);
    expect(isProvisional({ rating: 1500, rd: 70, vol: 0.06 })).toBe(false);
    expect(decay({ rating: 1500, rd: 70, vol: 0.06 }, 100).rd).toBeGreaterThan(70);
  });
});

describe("numerical safety", () => {
  it("stays finite for an absurd rating gap", () => {
    const r = rateGame({ rating: 3500, rd: 45, vol: 0.06 }, { rating: 100, rd: 45, vol: 0.06 }, 0);
    for (const v of [r.white.rating, r.white.rd, r.white.vol, r.black.rating, r.black.rd, r.black.vol]) expect(Number.isFinite(v)).toBe(true);
  });
  it("deviation grows while inactive, capped at the starting value", () => {
    expect(decay({ rating: 1700, rd: 60, vol: 0.06 }, 52).rd).toBeGreaterThan(60);
    expect(decay({ ...DEFAULT_GLICKO }, 1000).rd).toBeLessThanOrEqual(350);
  });
});
