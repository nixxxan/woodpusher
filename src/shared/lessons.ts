// Interactive lessons. Each step is a position, a short explanation and the
// moves to find. The player's moves alternate with scripted replies.
//
// A player move is one of:
//   "e2e4"            exactly this move
//   ["f1c4", "f1b5"]  any of these
//   "mate"            any move that checkmates
//   "safe"            any move after which the opponent has no mate in one
import { Chess, type Move } from "chess.js";
import { tryUci, uciOf } from "./game";

export type Want = string | string[] | "mate" | "safe";

export interface LessonStep {
  fen: string;
  /** What to look at, in plain words. */
  text: string;
  /** Player moves and scripted replies, alternating, player first. */
  moves: Want[];
  /** Said when the step is done. */
  done: string;
}

export interface Lesson {
  id: string;
  title: string;
  summary: string;
  level: "Beginner" | "Improver";
  steps: LessonStep[];
}

export const LESSONS: Lesson[] = [
  {
    id: "back-rank",
    title: "The back-rank mate",
    summary: "A king boxed in by its own pawns can be mated by one rook.",
    level: "Beginner",
    steps: [
      {
        fen: "6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1",
        text: "Black's king is behind three pawns that haven't moved. It has no square to step to if a rook checks it along the back rank. Find the mate.",
        moves: ["e1e8"],
        done: "Re8 is mate. The pawns that were meant to shelter the king became the walls of its cell.",
      },
      {
        fen: "r5k1/5ppp/8/8/8/8/3R1PPP/3R2K1 w - - 0 1",
        text: "This time Black's rook on a8 guards the back rank. But you have two rooks on the d-file and Black has only one defender. Check on d8 anyway.",
        moves: ["d2d8", "a8d8", "d1d8"],
        done: "Rd8+ Rxd8 Rxd8 is mate. The defender could only take once, and your second rook came through. Two attackers against one defender wins the square.",
      },
      {
        fen: "4r1k1/5ppp/8/8/8/8/5PPP/1B4K1 w - - 0 1",
        text: "Now it's your king in danger: Black threatens Re1, mating you the same way. Move a pawn in front of your king to give it an escape square.",
        moves: [["h2h3", "g2g3", "h2h4", "g2g4", "f2f3", "f2f4"]],
        done: "Good. With an escape square, a check on the back rank is just a check. h3 is the usual choice: it weakens the least.",
      },
    ],
  },
  {
    id: "queen-mate",
    title: "Mate with king and queen",
    summary: "Finish the most common winning ending, and don't let it slip into stalemate.",
    level: "Beginner",
    steps: [
      {
        fen: "7k/8/6K1/8/8/8/8/Q7 w - - 0 1",
        text: "Your king takes away g7 and h7. The queen only has to check along the back rank.",
        moves: ["mate"],
        done: "Mate. The king does half the work: the queen can't mate alone.",
      },
      {
        fen: "7k/5K2/8/1Q6/8/8/8/8 w - - 0 1",
        text: "Careful here. Some queen moves leave Black with no legal move while not in check. That's stalemate, and it's a draw. Find a mate instead.",
        moves: ["mate"],
        done: "Mate. Before every queen move in this ending, check that the black king will still have a move (or is in check).",
      },
    ],
  },
  {
    id: "ladder",
    title: "The rook ladder",
    summary: "Two rooks mate a lone king by taking turns, one rank at a time.",
    level: "Beginner",
    steps: [
      {
        fen: "4k3/8/8/8/8/8/1R6/R5K1 w - - 0 1",
        text: "One rook cuts the king off, the other gives check. Black's king is on the back rank, so first take away the seventh: move the rook on b2 up to b7.",
        moves: ["b2b7", "e8d8", "mate"],
        done: "Mate. With the seventh rank closed, a check on the eighth has nowhere to go. From further away you climb the same ladder, one rank per pair of moves.",
      },
    ],
  },
  {
    id: "forks",
    title: "Forks",
    summary: "One piece attacking two at once. The opponent can only save one.",
    level: "Beginner",
    steps: [
      {
        fen: "4k3/8/8/1q2P3/2N5/8/8/6K1 w - - 0 1",
        text: "Knights fork well because nothing can block them. Find the knight check that also attacks the queen. Your pawn on e5 protects the square.",
        moves: ["c4d6", "e8f8", "d6b5"],
        done: "Nd6+ and Nxb5: the king had to move, so the queen fell. Look for checks that hit something else as well.",
      },
      {
        fen: "7k/8/2n1r3/8/3P4/8/8/K7 w - - 0 1",
        text: "Pawns fork too, and they're worth less than anything they attack. Push the d-pawn so it hits both black pieces.",
        moves: ["d4d5", "e6e8", "d5c6"],
        done: "d5 attacked the knight and the rook, and neither could take the pawn. Black saved the rook, you took the knight.",
      },
    ],
  },
  {
    id: "pins-skewers",
    title: "Pins and skewers",
    summary: "Attacks along a line: one piece can't move, or has to move and expose another.",
    level: "Improver",
    steps: [
      {
        fen: "4k3/1p6/2n5/1B6/3P4/8/8/4K3 w - - 0 1",
        text: "The knight on c6 is pinned: if it moved, your bishop would be checking the king. Taking it would only be a trade, since the b7 pawn protects it. Attack it with something cheaper.",
        moves: ["d4d5", "e8e7", "d5c6"],
        done: "The knight couldn't run, so you won it for a pawn. When a piece is pinned, pile up on it.",
      },
      {
        fen: "q7/8/2k5/8/8/8/8/1B4K1 w - - 0 1",
        text: "A skewer is a pin turned round: check the valuable piece in front, and take what's behind it. The king and queen are on the same diagonal.",
        moves: ["b1e4", "c6c5", "e4a8"],
        done: "Be4+ forced the king off the diagonal and the queen behind it fell.",
      },
    ],
  },
  {
    id: "first-moves",
    title: "Your first moves",
    summary: "Take the centre, bring out the pieces, castle. A solid start in four moves.",
    level: "Beginner",
    steps: [
      {
        fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
        text: "Start by putting a pawn in the centre: it claims space and opens lines for your queen and a bishop. Play e4 or d4.",
        moves: [["e2e4", "d2d4"]],
        done: "A centre pawn: the best-tested start there is.",
      },
      {
        fen: "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2",
        text: "Black has answered in the centre. Bring out a knight towards the middle, where it also attacks the e5 pawn.",
        moves: ["g1f3"],
        done: "Nf3 develops and attacks e5. Knights usually come out before bishops.",
      },
      {
        fen: "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3",
        text: "Black defended e5 with a knight. Now bring out the bishop next to your king, to c4 or b5, so you can castle.",
        moves: [["f1c4", "f1b5"]],
        done: "Two pieces out, each doing a job, and the way to castling is clear.",
      },
      {
        fen: "r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4",
        text: "Say you chose c4 and Black copied you with Bc5. The squares between your king and rook are clear. Castle: tuck the king away and bring the rook towards the middle.",
        moves: ["e1g1"],
        done: "Castled. Centre, development, king safety: these three carry you through most openings without memorising a thing.",
      },
    ],
  },
];

export const lessonById = (id: string) => LESSONS.find((l) => l.id === id);

const matesIn1 = (c: Chess) =>
  c.moves({ verbose: true }).some((m) => {
    c.move(m);
    const mate = c.isCheckmate();
    c.undo();
    return mate;
  });

export type StepResult =
  | { kind: "wrong"; stalemate: boolean }
  | { kind: "correct"; move: Move; reply: Move | null; done: boolean };

/** Plays one lesson step: checks the player's moves and makes the replies. */
export class StepRun {
  chess: Chess;
  next = 0;
  constructor(public step: LessonStep) {
    this.chess = new Chess(step.fen);
  }
  get done() {
    return this.next >= this.step.moves.length;
  }
  /** Does this move do what the step asks? (Doesn't play it.) */
  accepts(uci: string): boolean {
    const want = this.step.moves[this.next];
    const c = new Chess(this.chess.fen());
    const m = tryUci(c, uci);
    if (!m || uciOf(m) !== uci) return false;
    if (want === "mate") return c.isCheckmate();
    if (want === "safe") return !matesIn1(c);
    return Array.isArray(want) ? want.includes(uci) : want === uci;
  }
  play(uci: string): StepResult {
    if (this.done || !this.accepts(uci)) {
      const c = new Chess(this.chess.fen());
      const m = tryUci(c, uci);
      return { kind: "wrong", stalemate: !!m && c.isStalemate() };
    }
    const move = this.chess.move(tryUci(new Chess(this.chess.fen()), uci)!);
    this.next++;
    let reply: Move | null = null;
    if (!this.done) {
      const r = this.step.moves[this.next] as string;
      reply = this.chess.move(tryUci(new Chess(this.chess.fen()), r)!);
      this.next++;
    }
    return { kind: "correct", move, reply, done: this.done };
  }
  /** A move that would be accepted now, for hints. */
  example(): string | null {
    const want = this.step.moves[this.next];
    if (want === undefined) return null;
    if (typeof want === "string" && want !== "mate" && want !== "safe") return want;
    if (Array.isArray(want)) return want[0];
    for (const m of this.chess.moves({ verbose: true })) if (this.accepts(uciOf(m))) return uciOf(m);
    return null;
  }
}
