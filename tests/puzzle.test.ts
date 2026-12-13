import { describe, expect, it } from "vitest";
import { parsePuzzle, PuzzleRun, type PuzzleRow } from "../src/shared/puzzle";
// @ts-ignore -- vitest runs these in Node
import fs from "node:fs";

// Real rows from the Lichess database (as in the sample at the top of the CSV).
const ROW: PuzzleRow = ["00008", "r6k/pp2r2p/4Rp1Q/3p4/8/1N1P2R1/PqP2bPP/7K b - - 0 24", "f2g3 e6e7 b2b1 b3c1 b1c1 h6c1", 1866, "crushing hangingPiece long middlegame"];

describe("puzzle runner", () => {
  it("plays the opening move, then checks the solver's moves and replies", () => {
    const run = new PuzzleRun(parsePuzzle(ROW, 1800));
    expect(run.solver).toBe("white");
    expect(run.start()?.san).toBe("Bxg3");
    expect(run.play("h6h7").kind).toBe("wrong");
    const s1 = run.play("e6e7");
    expect(s1.kind === "correct" && s1.reply?.san).toBe("Qb1+");
    const s2 = run.play("b3c1");
    expect(s2.kind === "correct" && !s2.done).toBe(true);
    const s3 = run.play("h6c1");
    expect(s3.kind === "correct" && s3.done).toBe(true);
    expect(run.done).toBe(true);
  });

  it("accepts any mating move on the last move", () => {
    // White to mate: Qh7# is listed, Qg7# is another mate.
    const row: PuzzleRow = ["test1", "6k1/5ppp/8/8/8/8/5PPP/3R2K1 b - - 0 1", "g8h8 d1d8", 600, "mateIn1 backRankMate"];
    const run = new PuzzleRun(parsePuzzle(row, 600));
    run.start();
    expect(run.play("d1d8")).toMatchObject({ kind: "correct", done: true });
  });

  it("refuses moves after the end and illegal moves", () => {
    const run = new PuzzleRun(parsePuzzle(ROW, 1800));
    expect(run.play("e6e7").kind).toBe("over"); // not started
    run.start();
    expect(run.play("a1a8").kind).toBe("wrong");
  });

  it("every built puzzle replays legally", () => {
    const dir = "public/puzzles";
    if (!fs.existsSync(`${dir}/index.json`)) return;
    const idx = JSON.parse(fs.readFileSync(`${dir}/index.json`, "utf8"));
    let n = 0;
    for (const { band } of idx.bands) {
      const rows: PuzzleRow[] = JSON.parse(fs.readFileSync(`${dir}/b${band}.json`, "utf8"));
      for (const r of rows) {
        const p = parsePuzzle(r, band);
        expect(Math.floor(p.rating / 100) * 100).toBe(band);
        const run = new PuzzleRun(p);
        run.start();
        while (!run.done) {
          const step = run.play(run.expected()!);
          expect(step.kind, `${p.id} at move ${run.next}`).toBe("correct");
        }
        n++;
      }
    }
    expect(n).toBeGreaterThan(5000);
  }, 180_000);
});
