// Ratings and finished online games in D1.
import type { Env } from "./env";
import { DEFAULT_GLICKO, isProvisional, rateGame, decay, PERIOD_MS, type Glicko } from "../shared/glicko2";
import type { Speed } from "../shared/clock";
import type { GameEnd } from "../shared/game";
import type { PlayerRef, RatingChange } from "../shared/protocol";

/** A stored rating with its deviation grown for the weeks since it last changed. */
export function current(r: { rating: number; rd: number; vol: number; updated_at: number }, now = Date.now()): Glicko {
  return decay({ rating: r.rating, rd: r.rd, vol: r.vol }, Math.floor((now - r.updated_at) / PERIOD_MS));
}

export async function ratingOf(env: Env, userId: string, speed: Speed): Promise<Glicko> {
  const r = await env.DB.prepare("SELECT rating, rd, vol, updated_at FROM ratings WHERE user_id = ? AND speed = ?")
    .bind(userId, speed)
    .first<{ rating: number; rd: number; vol: number; updated_at: number }>();
  return r ? current(r) : { ...DEFAULT_GLICKO };
}

export async function playerRef(env: Env, user: { id: string; username: string }, speed: Speed): Promise<PlayerRef> {
  const g = await ratingOf(env, user.id, speed);
  return { id: user.id, name: user.username, rating: Math.round(g.rating), provisional: isProvisional(g) };
}

export interface FinishedGame {
  id: string;
  rated: boolean;
  speed: Speed;
  tc: string;
  white: PlayerRef;
  black: PlayerRef;
  end: GameEnd;
  startFen: string;
  moves: string[];
  clocks: (number | null)[];
  createdAt: number;
}

/**
 * Store a finished online game and, if rated, update both Glicko-2
 * ratings in one batch. Returns the rating changes (rated games only).
 */
export async function recordOnlineGame(env: Env, g: FinishedGame): Promise<{ white: RatingChange; black: RatingChange } | null> {
  const now = Date.now();
  let change: { white: RatingChange; black: RatingChange } | null = null;
  const stmts: D1PreparedStatement[] = [];
  const rated = g.rated && g.end.reason !== "aborted" && g.end.result !== "*";
  if (rated) {
    const [w, b] = await Promise.all([ratingOf(env, g.white.id, g.speed), ratingOf(env, g.black.id, g.speed)]);
    const score = g.end.result === "1-0" ? 1 : g.end.result === "0-1" ? 0 : 0.5;
    const next = rateGame(w, b, score);
    change = {
      white: { before: Math.round(w.rating), after: Math.round(next.white.rating) },
      black: { before: Math.round(b.rating), after: Math.round(next.black.rating) },
    };
    const upsert = (userId: string, r: Glicko, s: number) =>
      env.DB.prepare(
        `INSERT INTO ratings (user_id, speed, rating, rd, vol, games, wins, losses, draws, best, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6, ?7, ?8, ?3, ?9)
         ON CONFLICT (user_id, speed) DO UPDATE SET
           rating = ?3, rd = ?4, vol = ?5, games = games + 1,
           wins = wins + ?6, losses = losses + ?7, draws = draws + ?8,
           best = MAX(COALESCE(best, ?3), ?3), updated_at = ?9`,
      ).bind(userId, g.speed, r.rating, r.rd, r.vol, s === 1 ? 1 : 0, s === 0 ? 1 : 0, s === 0.5 ? 1 : 0, now);
    stmts.push(upsert(g.white.id, next.white, score), upsert(g.black.id, next.black, 1 - score));
  }
  stmts.push(
    env.DB.prepare(
      `INSERT OR IGNORE INTO games (id, kind, rated, speed, tc, white_id, black_id, white_name, black_name, white_rating, black_rating,
        white_diff, black_diff, result, reason, start_fen, moves, clocks, created_at, ended_at)
       VALUES (?, 'online', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      g.id, rated ? 1 : 0, g.speed, g.tc,
      g.white.id, g.black.id, g.white.name, g.black.name, g.white.rating, g.black.rating,
      change ? change.white.after - change.white.before : null,
      change ? change.black.after - change.black.before : null,
      g.end.result, g.end.reason, g.startFen, g.moves.join(" "), JSON.stringify(g.clocks), g.createdAt, now,
    ),
  );
  await env.DB.batch(stmts);
  return change;
}

/** Record automatic fair-play signals and flag accounts with repeated signals or reports. */
export async function recordSignals(env: Env, gameId: string, signals: { userId: string; kind: string; detail: string }[]) {
  if (!signals.length) return;
  const now = Date.now();
  await env.DB.batch(
    signals.map((s) =>
      env.DB.prepare("INSERT INTO fairplay (user_id, game_id, kind, detail, created_at) VALUES (?, ?, ?, ?, ?)").bind(s.userId, gameId, s.kind, s.detail, now),
    ),
  );
  for (const userId of new Set(signals.map((s) => s.userId))) await reviewFlag(env, userId);
}

/**
 * An account is flagged for review when it has signals in 3 or more
 * different games in 30 days, or reports from 3 or more different players.
 * Flagged accounts are matched with each other first; nothing is public.
 */
export async function reviewFlag(env: Env, userId: string) {
  const since = Date.now() - 30 * 864e5;
  const r = await env.DB.prepare(
    `SELECT
       (SELECT COUNT(DISTINCT game_id) FROM fairplay WHERE user_id = ?1 AND created_at > ?2) AS games,
       (SELECT COUNT(DISTINCT reporter_id) FROM reports WHERE reported_id = ?1 AND reason = 'cheating') AS reporters`,
  )
    .bind(userId, since)
    .first<{ games: number; reporters: number }>();
  if (r && (r.games >= 3 || r.reporters >= 3)) await env.DB.prepare("UPDATE users SET flagged = 1 WHERE id = ?").bind(userId).run();
}
