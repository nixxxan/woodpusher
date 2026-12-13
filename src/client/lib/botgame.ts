// Drives a game against a bot: asks Maia-3 (and, above 2600, Stockfish)
// for moves, spends human-like thinking time, watches the game with a
// quick Stockfish evaluation so the bot can react in chat, resign or answer
// draw offers.
import { Chess } from "chess.js";
import type { Bot, ChatEvent } from "../../shared/bots";
import { ChatPicker, pieceName } from "../../shared/bots";
import { planFor, winProb } from "../../shared/botpolicy";
import { chooseBotMove } from "../../shared/botmove";
import { lineCp } from "../../shared/uci";
import type { DrawShape } from "chessground/draw";
import { type Score, winPct, whitePov, forSide, labelMove, coachComment, materialAlongLine, sanLine, numberedLine } from "../../shared/review";
import { parseUci } from "../../shared/game";
import type { Color } from "../../shared/clock";
import { opposite, toColor } from "../../shared/game";

const toSide = (t: "w" | "b"): Color => toColor(t);
import { maia, stockfish, historyFor } from "../engine/engines";
import type { GameSession } from "./session";

export interface ChatMessage {
  from: "bot" | "system" | "coach";
  text: string;
  ply: number;
}

interface PosEval {
  /** white-POV centipawns */
  cp: number;
  best: string | null;
  /** gap in cp between best and second-best move (side to move POV) */
  gap: number;
  /** engine score, side-to-move POV */
  score: Score;
  pv: string[];
  legal: number;
  fen: string;
}

export interface CoachNote {
  ply: number;
  text: string;
  kind: "warn" | "bad" | "good" | "hint" | "info";
}

const RECENT_KEY = (id: string) => `wp.recentLines.${id}`;

export class BotGame {
  thinking = false;
  messages: ChatMessage[] = [];
  evals: (PosEval | undefined)[] = [];
  error: string | null = null;
  premoveTick = 0;
  coachNotes: CoachNote[] = [];
  hintShapes: DrawShape[] = [];
  private hintLevel = 0;
  private judged = new Set<number>();
  private lastThreat = "";
  private gen = 0;
  private picker: ChatPicker;
  private lastChatPly = -10;
  private losingStreak = 0;
  private listeners = new Set<() => void>();
  private unsub: () => void;
  private destroyed = false;
  private lastHandledPly = -1;
  /** Bumped on takeback / game end: evaluations from an older epoch are stale. */
  private epoch = 0;

  constructor(
    public session: GameSession,
    public bot: Bot,
    public botColor: Color,
    public userRating: number,
    public coach = false,
  ) {
    let recent = new Set<string>();
    try {
      recent = new Set(JSON.parse(localStorage.getItem(RECENT_KEY(bot.id)) ?? "[]"));
    } catch {}
    this.picker = new ChatPicker(bot, recent);
    // A game that starts from an opening line has nothing to react to yet.
    this.lastHandledPly = session.plies.length;
    this.unsub = session.subscribe(() => this.onSessionChange());
    void maia.preload().catch((e) => {
      this.error = "The bot engine failed to load: " + e.message;
      this.emit();
    });
  }

  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit() {
    this.listeners.forEach((l) => l());
  }

  start() {
    this.say("greet", {}, true);
    if (this.coach)
      this.note(0, "info", `I'll watch your moves, warn you about threats and point out ${this.bot.name}'s slips. Press Hint if you're stuck.`);
    this.evaluate(this.session.plies.length);
    if (this.session.turn === this.botColor) void this.playBotMove();
  }

  destroy() {
    this.destroyed = true;
    this.gen++;
    this.epoch++;
    this.unsub();
    this.listeners.clear();
    stockfish.clear();
    stockfish.stop();
  }

  /** Remember what this bot said, newest first, so the next game says something else. */
  private rememberLine(line: string) {
    try {
      const prev: string[] = JSON.parse(localStorage.getItem(RECENT_KEY(this.bot.id)) ?? "[]");
      const next = [line, ...prev.filter((l) => l !== line)].slice(0, 120);
      localStorage.setItem(RECENT_KEY(this.bot.id), JSON.stringify(next));
    } catch {}
  }

  private onSessionChange() {
    const s = this.session;
    const ply = s.plies.length;
    if (s.end) {
      if (this.lastHandledPly !== -2) {
        // Judge the final move too (checkmate, stalemate, a draw thrown away).
        if (this.coach && s.end.reason !== "aborted" && ply > 0 && !this.judged.has(ply)) this.evaluate(ply);
        this.lastHandledPly = -2;
        this.gen++;
        this.epoch++;
        this.thinking = false;
        if (s.end.reason !== "aborted") {
          if (s.end.winner === this.botColor) this.say("botWin", {}, true);
          else if (s.end.winner) this.say("botLoss", {}, true);
          else this.say("draw", {}, true);
        }
        this.emit();
      }
      return;
    }
    if (ply === this.lastHandledPly) return;
    // takeback: plies decreased
    if (ply < this.lastHandledPly) {
      this.gen++;
      this.epoch++;
      this.thinking = false;
      this.evals.length = ply + 1;
      for (const k of [...this.judged]) if (k > ply) this.judged.delete(k);
      this.coachNotes = this.coachNotes.filter((n) => n.ply <= ply);
      this.clearHint();
      this.losingStreak = 0;
      this.lastThreat = "";
      this.lastHandledPly = ply;
      this.say("takeback", {}, true);
      if (!this.evals[ply]) this.evaluate(ply);
      this.emit();
      if (s.turn === this.botColor) void this.playBotMove();
      return;
    }
    this.lastHandledPly = ply;
    this.clearHint();
    if (ply > 0) this.reactToMove(ply);
    this.evaluate(ply);
    if (s.turn === this.botColor) void this.playBotMove();
    this.emit();
  }

  private reactToMove(ply: number) {
    const p = this.session.plies[ply - 1];
    const byBot = p.color === this.botColor;
    const quiet = ply - this.lastChatPly < 3;
    if (p.flags.includes("p") && byBot) {
      this.say("promotion", {}, true);
      return;
    }
    if (p.san.includes("+") && !quiet && Math.random() < 0.45) {
      this.say(byBot ? "botCheck" : "userCheck");
      return;
    }
    if (p.captured && !quiet && Math.random() < 0.35) {
      this.say(byBot ? "botCapture" : "userCapture", { piece: pieceName(p.captured) });
    }
  }

  private say(ev: ChatEvent, vars: Record<string, string> = {}, force = false) {
    const ply = this.session.plies.length;
    if (!force && ply - this.lastChatPly < 2) return;
    const picked = this.picker.pickRaw(ev);
    if (!picked) return;
    this.rememberLine(picked);
    const text = picked.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "");
    this.lastChatPly = ply;
    this.messages = [...this.messages, { from: "bot", text, ply }];
    this.emit();
  }

  system(text: string) {
    this.messages = [...this.messages, { from: "system", text, ply: this.session.plies.length }];
    this.emit();
  }

  /** Quick evaluation of the position after `ply` for chat reactions, the coach and bot decisions. */
  private evaluate(ply: number) {
    const s = this.session;
    const fen = s.fenAt(ply);
    const chess = new Chess(fen);
    const epoch = this.epoch;
    if (chess.isGameOver()) {
      // Score the final position ourselves so the move into it is judged too.
      const mated = chess.isCheckmate();
      this.evals[ply] = {
        cp: mated ? (chess.turn() === "w" ? -100000 : 100000) : 0,
        best: null,
        gap: 0,
        score: mated ? { cp: -100000 } : { cp: 0 },
        pv: [],
        legal: 0,
        fen,
      };
      this.judge(ply, epoch);
      return;
    }
    // The game's own moves go to the engine so it sees repetitions.
    const moves = s.ucis.slice(0, ply);
    void stockfish.search(s.startFen, moves, { depth: this.coach ? 12 : 10, multipv: 2 }).then((r) => {
      if (this.destroyed || !r.lines.length) return;
      if (epoch !== this.epoch && !s.end) return; // taken back meanwhile
      if (s.fenAt(ply) !== fen) return; // a takeback changed this ply meanwhile
      const stm = chess.turn() === "w" ? 1 : -1;
      const best = lineCp(r.lines[0]);
      const second = r.lines[1] ? lineCp(r.lines[1]) : best - 1000;
      this.evals[ply] = {
        cp: best * stm,
        best: r.bestmove,
        gap: best - second,
        score: { cp: r.lines[0].cp, mate: r.lines[0].mate },
        pv: r.lines[0].pv,
        legal: chess.moves().length,
        fen,
      };
      // Judge the move into this position and, if it already arrived, the
      // move out of it (evaluations can finish out of order).
      this.judge(ply, epoch);
      if (this.evals[ply + 1]) this.judge(ply + 1, epoch);
      if (this.coach && ply === s.plies.length && toSide(chess.turn()) !== this.botColor) void this.checkThreat(ply, fen);
    });
  }

  private winFor(e: PosEval, side: Color): number {
    const stm = e.fen.split(" ")[1] === "w" ? "white" : "black";
    return forSide(winPct(whitePov(e.score, stm)), side);
  }

  /** Compare consecutive evaluations to detect blunders and only-moves. */
  private judge(ply: number, epoch: number) {
    if (epoch !== this.epoch && !this.session.end) return;
    if (this.judged.has(ply)) return;
    const before = this.evals[ply - 1];
    const after = this.evals[ply];
    if (!before || !after || ply < 1) return;
    const mv = this.session.plies[ply - 1];
    if (!mv) return;
    this.judged.add(ply);
    const sign = mv.color === "white" ? 1 : -1;
    const wpBefore = winProb(before.cp * sign);
    const wpAfter = winProb(after.cp * sign);
    const byBot = mv.color === this.botColor;
    const over = !!this.session.end;
    if (over) {
      // The end-of-game line has been said; only the coach comments now.
    } else if (wpBefore - wpAfter > 0.25 && wpBefore > 0.25) {
      this.say(byBot ? "botBlunder" : "userBlunder", {}, true);
    } else if (!byBot && before.best === mv.uci && before.gap >= 150 && wpAfter > 0.35) {
      if (Math.random() < 0.6) this.say("userGood", {}, true);
    }
    if (this.coach) this.coachOnMove(ply, before, after, mv.uci, mv.san, byBot);
    // Resign decisions (bot POV).
    if (this.bot.resigns && ply > 30) {
      const botCp = after.cp * (this.botColor === "white" ? 1 : -1);
      this.losingStreak = botCp < -700 ? this.losingStreak + 1 : 0;
      if (this.losingStreak >= 4 && !this.session.end) {
        this.system(`${this.bot.name} resigns.`);
        this.session.resign(this.botColor);
      }
    }
  }

  // ---------- coach ----------

  private note(ply: number, kind: CoachNote["kind"], text: string) {
    this.coachNotes = [...this.coachNotes, { ply, kind, text }];
    this.emit();
  }

  private coachOnMove(ply: number, before: PosEval, after: PosEval, uci: string, san: string, byBot: boolean) {
    const mover = byBot ? this.botColor : opposite(this.botColor);
    const b = this.winFor(before, mover);
    const a = this.winFor(after, mover);
    const label = labelMove({ before: b, after: a, isBest: before.best === uci, legalMoves: before.legal, bestScore: before.score, replyScore: after.score });
    if (byBot) {
      if (this.session.end) return;
      // Point out the bot's slip without giving the answer away.
      if ((label === "mistake" || label === "blunder") && a < 70) {
        const you = opposite(this.botColor);
        const gain = materialAlongLine(after.fen, after.pv, you, 5);
        const mate = after.score.mate !== undefined && after.score.mate > 0 ? after.score.mate : null;
        const userWin = 100 - a;
        const what = mate
          ? `there's a forced mate in ${mate}`
          : gain.settled && gain.delta >= 1 && userWin >= 55
            ? "you can win material"
            : userWin >= 65
              ? "you're clearly better now"
              : "it gives you a chance to get back into the game";
        this.note(ply, "good", `${this.bot.name}'s ${san} was a ${label}: ${what}. Look for the best move, or press Hint.`);
      }
      return;
    }
    if (label === "inaccuracy" || label === "mistake" || label === "blunder") {
      const text = coachComment({
        fen: before.fen,
        mover,
        played: { uci, san },
        bestPv: before.pv,
        bestScore: before.score,
        replyPv: after.pv,
        replyScore: after.score,
        label,
        before: b,
        after: a,
      });
      const tail = label === "inaccuracy" ? "" : " You can take it back if you like.";
      this.note(ply, "bad", `${san}: ${label}. ${text}${tail}`);
    } else if (label === "best" && before.best === uci && before.gap >= 150 && before.legal > 1 && a >= 30 && b <= 95) {
      this.note(ply, "good", `${san} was the only good move here. Well found.`);
    }
  }

  /** Ask Stockfish what the bot would do if it could move twice: that's its threat. */
  private async checkThreat(ply: number, fen: string) {
    const c = new Chess(fen);
    if (c.inCheck()) return;
    const parts = fen.split(" ");
    parts[1] = parts[1] === "w" ? "b" : "w";
    parts[3] = "-";
    const nullFen = parts.join(" ");
    let probe: Chess;
    try {
      probe = new Chess(nullFen);
    } catch {
      return;
    }
    if (probe.isGameOver()) return;
    const r = await stockfish.search(nullFen, [], { depth: 10 });
    if (this.destroyed || this.session.end || this.session.plies.length !== ply || !r.lines[0]) return;
    const line = r.lines[0];
    const mate = line.mate !== undefined && line.mate > 0 && line.mate <= 3 ? line.mate : null;
    const gain = materialAlongLine(nullFen, line.pv, this.botColor);
    // A threat is real only if the free move also improves the engine's
    // verdict for the bot, not just its material on a cut-off line.
    const now = this.evals[ply];
    const botNow = now ? now.cp * (this.botColor === "white" ? 1 : -1) : 0;
    const improves = lineCp(line) - botNow >= 150;
    const first = sanLine(nullFen, line.pv, 1)[0];
    if (!first || !improves || (!mate && (gain.delta < 2 || !gain.settled))) {
      this.lastThreat = "";
      return;
    }
    if (first === this.lastThreat) return;
    this.lastThreat = first;
    const what = mate ? (mate === 1 ? "mate" : `mate in ${mate}`) : `to win ${gain.delta >= 5 ? "a lot of material" : gain.delta >= 3 ? "a piece" : "material"}`;
    this.note(ply, "warn", `Careful: ${this.bot.name} threatens ${first}, ${mate ? "with " : ""}${what}.`);
  }

  /** First press: which piece to move. Second press: the move and its line. */
  hint() {
    const ply = this.session.plies.length;
    const e = this.evals[ply];
    if (!e?.pv[0]) {
      this.note(ply, "info", "Still thinking about this position. Try again in a moment.");
      return;
    }
    const m = parseUci(e.pv[0]);
    const c = new Chess(e.fen);
    const piece = c.get(m.from as any);
    this.hintLevel++;
    if (this.hintLevel === 1 && piece) {
      this.hintShapes = [{ orig: m.from as any, brush: "blue" }];
      this.note(ply, "hint", `Look at your ${pieceName(piece.type)} on ${m.from}.`);
    } else {
      this.hintShapes = [{ orig: m.from as any, dest: m.to as any, brush: "blue" }];
      const line = numberedLine(e.fen, sanLine(e.fen, e.pv, 3));
      this.note(ply, "hint", `Stockfish's choice: ${line}.`);
    }
  }

  private clearHint() {
    this.hintLevel = 0;
    this.hintShapes = [];
  }

  /** Bot's answer to a draw offer. */
  respondToDraw() {
    const last = this.evals[this.session.plies.length] ?? this.evals[this.session.plies.length - 1];
    const botCp = last ? last.cp * (this.botColor === "white" ? 1 : -1) : 0;
    const ply = this.session.plies.length;
    const accept = botCp < -200 || (Math.abs(botCp) < 40 && ply > 50);
    if (accept) {
      this.system(`${this.bot.name} accepts the draw.`);
      this.session.drawByAgreement();
    } else {
      this.system(`${this.bot.name} declines the draw.`);
    }
  }

  private async playBotMove() {
    const s = this.session;
    if (s.end || this.thinking) return;
    const gen = ++this.gen;
    this.thinking = true;
    this.emit();
    const t0 = performance.now();
    try {
      const fen = s.fen;
      const plan = planFor(this.bot.elo);
      const hist = historyFor(s.startFen, s.ucis);
      // Maia conditions on both players' ratings.
      const oppo = Math.max(600, Math.min(2600, this.userRating));
      const pred = await maia.predict(fen, hist, plan.maiaElo, oppo);
      if (gen !== this.gen || this.destroyed) return;
      const uci = await chooseBotMove(this.bot.elo, fen, pred.moves, plan.verify ? stockfish : null, Math.random);
      if (gen !== this.gen || this.destroyed) return;
      const top = Math.max(...pred.moves.values());
      const delay = this.thinkTime(top, pred.moves.size);
      const spent = performance.now() - t0;
      if (delay - spent > 4500 && Math.random() < 0.35) this.say("longThink");
      await new Promise((r) => setTimeout(r, Math.max(0, delay - spent)));
      if (gen !== this.gen || this.destroyed || s.end) return;
      this.thinking = false;
      const moved = s.move(uci);
      if (!moved) throw new Error(`bot produced an illegal move ${uci}`);
      this.premoveTick++;
      this.emit();
    } catch (e: any) {
      if (gen !== this.gen) return;
      this.thinking = false;
      this.error = String(e?.message ?? e);
      this.emit();
    }
  }

  /** Human-like thinking time in ms. */
  private thinkTime(topProb: number, legal: number): number {
    const s = this.session;
    const pace = this.bot.pace;
    const ply = s.plies.length;
    const rand = 0.55 + Math.random() * 0.9;
    const obvious = legal === 1 || topProb > 0.85;
    if (!s.clock) {
      let ms = (700 + Math.random() * 1400) * pace;
      if (ply < 10) ms *= 0.5;
      if (obvious) ms *= 0.4;
      return Math.max(350, ms);
    }
    const left = s.timeLeft(this.botColor) ?? 0;
    const inc = s.clock.inc;
    const movesLeft = Math.max(18, 40 - ply / 2);
    let ms = (left / movesLeft + inc * 0.7) * pace * rand;
    if (ply < 10) ms = Math.min(ms, 400 + Math.random() * 1200);
    if (obvious) ms *= 0.3;
    if (left < 15_000) ms = Math.min(ms, left / 20 + inc * 0.5);
    return Math.max(200, Math.min(ms, left * 0.25));
  }
}

export function sideForUser(choice: string | null): Color {
  if (choice === "white" || choice === "black") return choice;
  return Math.random() < 0.5 ? "white" : "black";
}
export { opposite };
