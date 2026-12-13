import { describe, it, expect } from "vitest";
import { Chess } from "chess.js";
import { replay, positionEnd, timeoutEnd, tryUci, legalDests, hasMatingMaterial, buildPgn, uciOf } from "../src/shared/game";
import { newClock, start, press, remaining, flagged, formatClock, speedOf, stop } from "../src/shared/clock";

describe("rules (chess.js integration)", () => {
  it("castles both sides", () => {
    const c = replay(["e2e4", "e7e5", "g1f3", "b8c6", "f1c4", "f8c5", "e1g1"]);
    expect(c.get("g1")?.type).toBe("k");
    expect(c.get("f1")?.type).toBe("r");
    const q = replay(["d2d4", "d7d5", "b1c3", "b8c6", "c1f4", "c8f5", "d1d2", "d8d7", "e1c1"]);
    expect(q.get("c1")?.type).toBe("k");
    expect(q.get("d1")?.type).toBe("r");
  });
  it("forbids castling through check", () => {
    const c = new Chess("r3k2r/8/8/8/8/8/5r2/R3K2R w KQkq - 0 1");
    expect(tryUci(c, "e1g1")).toBeNull();
  });
  it("captures en passant", () => {
    const c = replay(["e2e4", "a7a6", "e4e5", "d7d5", "e5d6"]);
    expect(c.get("d5")).toBeFalsy();
    expect(c.get("d6")?.type).toBe("p");
  });
  it("promotes, including underpromotion", () => {
    const c = new Chess("8/P7/8/8/8/8/8/k6K w - - 0 1");
    const m = tryUci(c, "a7a8n");
    expect(m?.promotion).toBe("n");
    expect(c.get("a8")?.type).toBe("n");
  });
  it("rejects illegal and malformed moves", () => {
    const c = new Chess();
    expect(tryUci(c, "e2e5")).toBeNull();
    expect(tryUci(c, "zz")).toBeNull();
    expect(tryUci(c, "e1e2")).toBeNull();
  });
  it("detects checkmate (fool's mate)", () => {
    const c = replay(["f2f3", "e7e5", "g2g4", "d8h4"]);
    expect(positionEnd(c)).toEqual({ result: "0-1", reason: "checkmate", winner: "black" });
  });
  it("detects stalemate", () => {
    const c = new Chess("7k/5Q2/6K1/8/8/8/8/8 b - - 0 1");
    expect(positionEnd(c)?.reason).toBe("stalemate");
  });
  it("detects threefold repetition", () => {
    const c = replay(["g1f3", "g8f6", "f3g1", "f6g8", "g1f3", "g8f6", "f3g1", "f6g8"]);
    expect(positionEnd(c)?.reason).toBe("threefold");
  });
  it("detects the fifty-move rule", () => {
    const c = new Chess("8/8/8/4k3/8/8/4K3/4R3 w - - 99 80");
    tryUci(c, "e1d1");
    expect(positionEnd(c)?.reason).toBe("fifty-move");
  });
  it("detects insufficient material", () => {
    const c = new Chess("8/8/4k3/8/8/3NK3/8/8 w - - 0 1");
    expect(positionEnd(c)?.reason).toBe("insufficient");
  });
  it("draws on time when the opponent has no mating material", () => {
    const c = new Chess("8/8/4k3/8/8/3NK3/8/8 w - - 0 1");
    expect(hasMatingMaterial(c, "white")).toBe(false);
    expect(timeoutEnd(c, "black").reason).toBe("timeout-vs-insufficient");
    const d = new Chess("8/8/4k3/8/8/3QK3/8/8 w - - 0 1");
    expect(timeoutEnd(d, "black")).toEqual({ result: "1-0", reason: "timeout", winner: "white" });
  });
  it("builds legal destinations for the board", () => {
    const d = legalDests(new Chess());
    expect(d.get("e2")).toEqual(expect.arrayContaining(["e3", "e4"]));
    expect(d.size).toBe(10);
  });
  it("writes PGN", () => {
    const pgn = buildPgn(["e4", "e5", "Nf3"], { White: "A", Black: "B", Result: "*" });
    expect(pgn).toContain("1. e4 e5 2. Nf3 *");
    expect(new Chess().loadPgn).toBeDefined();
    expect(uciOf({ from: "e7", to: "e8", promotion: "q" })).toBe("e7e8q");
  });
});

describe("clock", () => {
  it("deducts elapsed time and adds increment", () => {
    let c = newClock({ initial: 60, increment: 2 });
    c = start(c, "white", 1000);
    expect(remaining(c, "white", 6000)).toBe(55000);
    c = press(c, 6000);
    expect(c.white).toBe(57000);
    expect(c.running).toBe("black");
    expect(remaining(c, "black", 7000)).toBe(59000);
  });
  it("flags at zero and gives no increment after flag", () => {
    let c = start(newClock({ initial: 1, increment: 5 }), "white", 0);
    expect(flagged(c, 999)).toBeNull();
    expect(flagged(c, 1000)).toBe("white");
    c = press(c, 2000);
    expect(c.white).toBe(0);
  });
  it("stops", () => {
    let c = start(newClock({ initial: 10, increment: 0 }), "black", 0);
    c = stop(c, 4000);
    expect(c.black).toBe(6000);
    expect(c.running).toBeNull();
  });
  it("formats", () => {
    expect(formatClock(5_430)).toBe("0:05.5");
    expect(formatClock(65_000)).toBe("1:05");
    expect(formatClock(3_725_000)).toBe("1:02:05");
  });
  it("classifies speeds", () => {
    expect(speedOf({ initial: 60, increment: 0 })).toBe("bullet");
    expect(speedOf({ initial: 180, increment: 2 })).toBe("blitz");
    expect(speedOf({ initial: 600, increment: 0 })).toBe("rapid");
    expect(speedOf({ initial: 1800, increment: 20 })).toBe("classical");
  });
});

describe("review fixes", () => {
  it("does not hand the move over after a flag fall", () => {
    let c = start(newClock({ initial: 1, increment: 2 }), "white", 0);
    c = press(c, 5000);
    expect(c.running).toBeNull();
    expect(flagged(c, 5000)).toBe("white");
  });
  it("never shows 0:00.0 before the flag", () => {
    expect(formatClock(50)).toBe("0:00.1");
    expect(formatClock(0)).toBe("0:00.0");
    expect(formatClock(9_990)).toBe("0:10");
  });
  it("knows a lone knight can mate if the defender has a blocker", () => {
    const c = new Chess("7k/7p/8/8/8/8/8/K5N1 w - - 0 1");
    expect(hasMatingMaterial(c, "white")).toBe(true);
    const d = new Chess("7k/8/8/8/8/8/8/K5N1 w - - 0 1");
    expect(hasMatingMaterial(d, "white")).toBe(false);
  });
  it("treats same-coloured bishops as no mating material", () => {
    const c = new Chess("7k/8/8/8/8/8/8/KB1B4 w - - 0 1");
    expect(hasMatingMaterial(c, "white")).toBe(false);
    const d = new Chess("7k/8/8/8/8/8/8/KBB5 w - - 0 1");
    expect(hasMatingMaterial(d, "white")).toBe(true);
  });
});
