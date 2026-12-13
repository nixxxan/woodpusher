import { describe, expect, it } from "vitest";
import { BOTS, ChatPicker, isEstimate, ratingLabel, type ChatEvent } from "../src/shared/bots";
import { planFor, sampleMove, candidatesFor, pickVerified, seededRng, MAIA_MIN, MAIA_MAX } from "../src/shared/botpolicy";
import { chooseBotMove, historyFor, maiaOppo } from "../src/shared/botmove";
import { START_FEN } from "../src/shared/game";

const EVENTS: ChatEvent[] = [
  "greet", "botCapture", "userCapture", "botCheck", "userCheck", "userBlunder", "botBlunder",
  "userGood", "promotion", "botWin", "botLoss", "draw", "takeback", "longThink",
];

describe("bot roster", () => {
  it("has at least 16 bots with unique ids, names and ratings", () => {
    expect(BOTS.length).toBeGreaterThanOrEqual(16);
    expect(new Set(BOTS.map((b) => b.id)).size).toBe(BOTS.length);
    expect(new Set(BOTS.map((b) => b.name)).size).toBe(BOTS.length);
  });
  it("gives every bot lines for every chat event, without duplicates", () => {
    for (const b of BOTS) {
      for (const ev of EVENTS) {
        const pool = b.lines[ev] ?? [];
        expect(pool.length, `${b.id}.${ev}`).toBeGreaterThanOrEqual(2);
        expect(new Set(pool).size, `${b.id}.${ev} duplicates`).toBe(pool.length);
      }
    }
  });
  it("labels ratings outside Maia's range as estimates", () => {
    expect(isEstimate(250)).toBe(true);
    expect(isEstimate(3000)).toBe(true);
    expect(isEstimate(1500)).toBe(false);
    expect(ratingLabel(250)).toBe("~250");
    expect(ratingLabel(1500)).toBe("1500");
  });
});

describe("chat picker", () => {
  it("never repeats a line within a game and goes quiet when a pool runs out", () => {
    const bot = BOTS[0];
    const picker = new ChatPicker(bot, new Set(), seededRng(1));
    const pool = bot.lines.userCapture!;
    const seen = new Set<string>();
    for (let i = 0; i < pool.length; i++) {
      const line = picker.pick("userCapture", { piece: "knight" })!;
      expect(line).toBeTruthy();
      expect(seen.has(line)).toBe(false);
      seen.add(line);
    }
    expect(picker.pick("userCapture", { piece: "knight" })).toBeNull();
  });
  it("prefers lines the bot did not say in recent games", () => {
    const bot = BOTS[3];
    const pool = bot.lines.greet!;
    const recent = new Set(pool.slice(1));
    for (let seed = 0; seed < 10; seed++) {
      const picker = new ChatPicker(bot, recent, seededRng(seed));
      expect(picker.pick("greet")).toBe(pool[0]);
    }
  });
  it("fills in the {piece} placeholder", () => {
    const bot = BOTS.find((b) => (b.lines.userCapture ?? []).some((l) => l.includes("{piece}")));
    if (!bot) return;
    const picker = new ChatPicker(bot, new Set(), seededRng(3));
    for (let i = 0; i < 5; i++) {
      const l = picker.pick("userCapture", { piece: "rook" });
      if (l) expect(l).not.toContain("{piece}");
    }
  });
});

describe("bot policy", () => {
  it("uses Maia directly inside 600-2600", () => {
    const p = planFor(1500);
    expect(p).toMatchObject({ maiaElo: 1500, temperature: 1, estimate: false });
    expect(p.verify).toBeUndefined();
    expect(planFor(MAIA_MIN).estimate).toBe(false);
    expect(planFor(MAIA_MAX).estimate).toBe(false);
  });
  it("flattens Maia-600 below 600 and never asks Stockfish", () => {
    const p = planFor(250);
    expect(p.maiaElo).toBe(600);
    expect(p.temperature).toBeGreaterThan(1);
    expect(p.verify).toBeUndefined();
    expect(p.estimate).toBe(true);
    expect(planFor(400).temperature).toBeLessThan(p.temperature);
    expect(planFor(400).temperature).toBeGreaterThan(planFor(550).temperature);
  });
  it("sharpens Maia-2600 just above 2600, without an engine", () => {
    const p = planFor(2800);
    expect(p).toMatchObject({ maiaElo: 2600, estimate: true });
    expect(p.temperature).toBeLessThan(1);
    expect(p.verify).toBeUndefined();
  });
  it("lets Stockfish choose only among Maia's candidates above 2800", () => {
    expect(planFor(3000).verify).toMatchObject({ candidates: 2, depth: 4 });
    const p = planFor(3200);
    expect(p.maiaElo).toBe(2600);
    expect(p.verify).toMatchObject({ candidates: 3, depth: 6 });
    expect(p.estimate).toBe(true);
  });
  it("lowers temperature smoothly toward 600", () => {
    expect(planFor(599).temperature).toBeCloseTo(1, 1);
    expect(planFor(550).temperature).toBeCloseTo(1.09);
    expect(planFor(400).temperature).toBeCloseTo(1.45);
    expect(planFor(250).temperature).toBeCloseTo(2.0);
  });
  it("samples only moves Maia gives probability to", () => {
    const policy = new Map([["e2e4", 0.6], ["d2d4", 0.39], ["a2a3", 0.01]]);
    const rng = seededRng(7);
    const counts: Record<string, number> = {};
    for (let i = 0; i < 2000; i++) {
      const m = sampleMove(policy, 1, 0.97, rng);
      counts[m] = (counts[m] ?? 0) + 1;
    }
    expect(counts["a2a3"]).toBeUndefined(); // trimmed by top-p
    expect(counts["e2e4"] / 2000).toBeGreaterThan(0.55);
    expect(counts["e2e4"] / 2000).toBeLessThan(0.66);
  });
  it("flattens the distribution with temperature", () => {
    const policy = new Map([["e2e4", 0.9], ["d2d4", 0.1]]);
    const rng = seededRng(9);
    let d4 = 0;
    for (let i = 0; i < 4000; i++) if (sampleMove(policy, 2.25, 1, rng) === "d2d4") d4++;
    // 0.1^(1/2.25) / (0.9^(1/2.25) + 0.1^(1/2.25)) ≈ 0.27
    expect(d4 / 4000).toBeGreaterThan(0.22);
    expect(d4 / 4000).toBeLessThan(0.32);
  });
  it("picks verified candidates by engine score, breaking near-ties by Maia's prior", () => {
    expect(candidatesFor(new Map([["a", 0.5], ["b", 0.3], ["c", 0.01], ["d", 0.19]]), 3, 0.02)).toEqual(["a", "b", "d"]);
    expect(pickVerified([{ uci: "a", cp: 30, prior: 0.1 }, { uci: "b", cp: 20, prior: 0.6 }, { uci: "c", cp: -50, prior: 0.3 }])).toBe("b");
    expect(pickVerified([{ uci: "a", cp: 80, prior: 0.1 }, { uci: "b", cp: 20, prior: 0.6 }])).toBe("a");
  });
  it("chooseBotMove never plays a move Maia didn't suggest, even with Stockfish", async () => {
    const policy = new Map([["e2e4", 0.5], ["d2d4", 0.45], ["g1f3", 0.05]]);
    const fake = {
      async search(_fen: string, _m: string[], opts: any) {
        expect(opts.searchmoves).toEqual(["e2e4", "d2d4", "g1f3"]);
        return { bestmove: "d2d4", lines: [{ multipv: 1, depth: 12, cp: 40, pv: ["d2d4"] }, { multipv: 2, depth: 12, cp: 10, pv: ["e2e4"] }] };
      },
    };
    expect(await chooseBotMove(3200, START_FEN, policy, fake, seededRng(1))).toBe("d2d4");
  });
});

describe("maia history", () => {
  it("keeps the last 8 moves and advances the base position", () => {
    const moves = ["e2e4", "e7e5", "g1f3", "b8c6", "f1b5", "a7a6", "b5a4", "g8f6", "e1g1", "f8e7"];
    const h = historyFor(START_FEN, moves);
    expect(h.moves).toEqual(moves.slice(2));
    expect(h.baseFen).toContain("4p3/4P3/8/PPPP1PPP"); // after 1.e4 e5
    expect(historyFor(START_FEN, moves.slice(0, 3))).toEqual({ baseFen: START_FEN, moves: moves.slice(0, 3) });
  });
  it("clamps the opponent rating to Maia's range", () => {
    expect(maiaOppo(250)).toBe(600);
    expect(maiaOppo(3000)).toBe(2600);
    expect(maiaOppo(1234.4)).toBe(1234);
  });
});
