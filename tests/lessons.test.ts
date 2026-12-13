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

  it("a 'safe' step refuses a move that allows mate", () => {
    const step = LESSONS.find((l) => l.id === "back-rank")!.steps[2];
    const run = new StepRun(step);
    expect(run.accepts("b1c2")).toBe(false); // Re1 is still mate
    expect(run.accepts("h2h3")).toBe(true);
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
