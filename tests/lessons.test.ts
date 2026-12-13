import { describe, expect, it } from "vitest";
import { Chess } from "chess.js";
import { LESSONS, StepRun, type Want } from "../src/shared/lessons";
import { tryUci, uciOf } from "../src/shared/game";

/** Every way through a step: each alternative, each accepted move for "mate"/"safe". */
function paths(fen: string, moves: Want[], at = 0): string[][] {
  if (at >= moves.length) return [[]];
  const c = new Chess(fen);
  const want = moves[at];
  let options: string[];
  if (want === "mate" || want === "safe") {
    const run = new StepRun({ fen, text: "", moves: moves.slice(at), done: "" });
    options = c.moves({ verbose: true }).map(uciOf).filter((u) => run.accepts(u));
  } else options = Array.isArray(want) ? want : [want];
  const out: string[][] = [];
  for (const u of options) {
    const c2 = new Chess(fen);
    const m = tryUci(c2, u);
    if (!m) throw new Error(`illegal player move ${u} in ${fen}`);
    const reply = moves[at + 1];
    if (reply === undefined) {
      out.push([u]);
      continue;
    }
    const r = tryUci(c2, reply as string);
    if (!r) throw new Error(`illegal reply ${reply} after ${u} in ${fen}`);
    for (const rest of paths(c2.fen(), moves, at + 2)) out.push([u, reply as string, ...rest]);
  }
  return out;
}

describe("lessons", () => {
  it("have unique ids", () => {
    expect(new Set(LESSONS.map((l) => l.id)).size).toBe(LESSONS.length);
  });

  for (const lesson of LESSONS) {
    lesson.steps.forEach((step, i) => {
      it(`${lesson.id} step ${i + 1} can be completed every accepted way`, () => {
        // A step ends on the player's move, and "Show me" always has an answer.
        expect(step.moves.length % 2).toBe(1);
        const fresh = new StepRun(step);
        expect(fresh.example()).toBeTruthy();
        expect(fresh.accepts(fresh.example()!)).toBe(true);
        // Replies are strings, player moves come first.
        step.moves.forEach((m, k) => {
          if (k % 2 === 1) expect(typeof m === "string" && m !== "mate" && m !== "safe").toBe(true);
        });
        const all = paths(step.fen, step.moves);
        expect(all.length).toBeGreaterThan(0);
        for (const p of all) {
          const run = new StepRun(step);
          for (let k = 0; k < p.length; k += 2) {
            const r = run.play(p[k]);
            expect(r.kind).toBe("correct");
          }
          expect(run.done).toBe(true);
        }
      });
    });
  }

  it("the back-rank defence wants an escape square, not a spite check", () => {
    const step = LESSONS.find((l) => l.id === "back-rank")!.steps[2];
    const run = new StepRun(step);
    expect(run.accepts("b1c2")).toBe(false); // Re1 is still mate
    expect(run.accepts("b1h7")).toBe(false); // gives the bishop away
    expect(run.accepts("b1e4")).toBe(false);
    expect(run.accepts("h2h3")).toBe(true);
    expect(run.example()).toBe("h2h3");
  });

  it("a 'safe' step refuses a move that allows mate", () => {
    const run = new StepRun({ fen: "4r1k1/5ppp/8/8/8/8/5PPP/1B4K1 w - - 0 1", text: "", moves: ["safe"], done: "" });
    expect(run.accepts("b1c2")).toBe(false);
    expect(run.accepts("h2h3")).toBe(true);
  });

  it("every step that says mate ends in mate", () => {
    let checked = 0;
    for (const l of LESSONS)
      for (const step of l.steps) {
        // "Re8 is mate.", "Mate." and so on: the step's own claim.
        if (!/\bis mate\b|^Mate\b/.test(step.done)) continue;
        checked++;
        for (const p of paths(step.fen, step.moves)) {
          const c = new Chess(step.fen);
          for (const u of p) tryUci(c, u);
          expect(c.isCheckmate(), `${l.id}: ${p.join(" ")}`).toBe(true);
        }
      }
    expect(checked).toBeGreaterThanOrEqual(5);
  });

  it("lesson claims hold: the fork and pin pieces can't just take back", () => {
    // Fork: after d5 nothing black can capture the pawn.
    const fork = new Chess("7k/8/2n1r3/8/3P4/8/8/K7 w - - 0 1");
    fork.move("d5");
    expect(fork.moves({ verbose: true }).some((m) => m.to === "d5")).toBe(false);
    // Pin: Bxc6+ is only a trade (bxc6).
    const pin = new Chess("4k3/1p6/2n5/1B6/3P4/8/8/4K3 w - - 0 1");
    pin.move("Bxc6+");
    expect(pin.moves().includes("bxc6")).toBe(true);
  });

  it("a stalemating move is refused and named", () => {
    const step = LESSONS.find((l) => l.id === "queen-mate")!.steps[1];
    const run = new StepRun(step);
    const r = run.play("b5d3"); // covers h7 without check: no legal move
    expect(r).toEqual({ kind: "wrong", stalemate: true });
  });

  it("each step's mate is real", () => {
    const step = LESSONS.find((l) => l.id === "back-rank")!.steps[0];
    const c = new Chess(step.fen);
    c.move("Re8");
    expect(c.isCheckmate()).toBe(true);
  });
});
