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
  tournamentId?: string | null;
}

/**
 * Store a finished online game and, if rated, update both Glicko-2
 * ratings — all in one transaction, so a game is rated exactly once:
 *  - the game row is a plain INSERT, so a second save of the same game
 *    fails and rolls everything back (then we return what was stored);
 *  - each rating is checked unchanged since we read it (a guard that
 *    raises an error otherwise), so two games ending at the same moment
 *    can't overwrite each other; we re-read and retry.
 */
export async function recordOnlineGame(env: Env, g: FinishedGame): Promise<{ white: RatingChange; black: RatingChange } | null> {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      return await recordOnce(env, g);
    } catch (e) {
      const msg = String((e as Error)?.message ?? e);
      if (/UNIQUE|PRIMARY KEY|constraint/i.test(msg)) return storedChange(env, g.id);
      if (!/malformed JSON/i.test(msg) || attempt === 3) throw e; // not a stale-rating guard
    }
  }
  return null;
}

async function storedChange(env: Env, id: string): Promise<{ white: RatingChange; black: RatingChange } | null> {
  const row = await env.DB.prepare("SELECT rated, white_rating, black_rating, white_diff, black_diff FROM games WHERE id = ?")
    .bind(id)
    .first<{ rated: number; white_rating: number; black_rating: number; white_diff: number | null; black_diff: number | null }>();
  if (!row || !row.rated || row.white_diff === null || row.black_diff === null) return null;
  return {
    white: { before: row.white_rating, after: row.white_rating + row.white_diff },
    black: { before: row.black_rating, after: row.black_rating + row.black_diff },
  };
}

async function readRaw(env: Env, userId: string, speed: Speed) {
  return env.DB.prepare("SELECT rating, rd, vol, games, updated_at FROM ratings WHERE user_id = ? AND speed = ?")
    .bind(userId, speed)
    .first<{ rating: number; rd: number; vol: number; games: number; updated_at: number }>();
}

/**
 * A statement that fails (rolling back the batch) unless the rating row is as
 * we read it. It compares the game count, which every update raises by one
 * (a timestamp could repeat within a millisecond).
 */
function guard(env: Env, userId: string, speed: Speed, seenGames: number | null) {
  return env.DB.prepare(
    `SELECT json(CASE WHEN COALESCE((SELECT games FROM ratings WHERE user_id = ?1 AND speed = ?2), -1) = ?3
                 THEN '1' ELSE 'stale rating' END)`,
  ).bind(userId, speed, seenGames ?? -1);
}

async function recordOnce(env: Env, g: FinishedGame): Promise<{ white: RatingChange; black: RatingChange } | null> {
  const now = Date.now();
  let change: { white: RatingChange; black: RatingChange } | null = null;
  const stmts: D1PreparedStatement[] = [];
  const rated = g.rated && g.end.reason !== "aborted" && g.end.result !== "*";
  let whiteBefore = g.white.rating;
  let blackBefore = g.black.rating;
  if (rated) {
    const [wRaw, bRaw] = await Promise.all([readRaw(env, g.white.id, g.speed), readRaw(env, g.black.id, g.speed)]);
    const w = wRaw ? current(wRaw, now) : { ...DEFAULT_GLICKO };
    const b = bRaw ? current(bRaw, now) : { ...DEFAULT_GLICKO };
    const score = g.end.result === "1-0" ? 1 : g.end.result === "0-1" ? 0 : 0.5;
    const next = rateGame(w, b, score);
    whiteBefore = Math.round(w.rating);
    blackBefore = Math.round(b.rating);
    change = {
      white: { before: whiteBefore, after: Math.round(next.white.rating) },
      black: { before: blackBefore, after: Math.round(next.black.rating) },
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
    stmts.push(
      guard(env, g.white.id, g.speed, wRaw?.games ?? null),
      guard(env, g.black.id, g.speed, bRaw?.games ?? null),
      upsert(g.white.id, next.white, score),
      upsert(g.black.id, next.black, 1 - score),
    );
  }
  stmts.unshift(
    env.DB.prepare(
      `INSERT INTO games (id, kind, rated, speed, tc, white_id, black_id, white_name, black_name, white_rating, black_rating,
        white_diff, black_diff, result, reason, start_fen, moves, clocks, created_at, ended_at, tournament_id)
       VALUES (?, 'online', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      g.id, rated ? 1 : 0, g.speed, g.tc,
      g.white.id, g.black.id, g.white.name, g.black.name, whiteBefore, blackBefore,
      change ? change.white.after - change.white.before : null,
      change ? change.black.after - change.black.before : null,
      g.end.result, g.end.reason, g.startFen, g.moves.join(" "), JSON.stringify(g.clocks), g.createdAt, now, g.tournamentId ?? null,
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
 * different games in 30 days, or cheating reports in 30 days from 3 or more
 * different opponents who played them online and whose accounts are older
 * than 3 days (so a handful of fresh accounts can't flag someone).
 * Flagged accounts are matched with each other first; nothing is public.
 */
export async function reviewFlag(env: Env, userId: string) {
  const since = Date.now() - 30 * 864e5;
  const r = await env.DB.prepare(
    `SELECT
       (SELECT COUNT(DISTINCT game_id) FROM fairplay WHERE user_id = ?1 AND created_at > ?2) AS games,
       (SELECT COUNT(DISTINCT rp.reporter_id) FROM reports rp
          JOIN users u ON u.id = rp.reporter_id
          JOIN games g ON g.id = rp.game_id AND g.kind = 'online'
         WHERE rp.reported_id = ?1 AND rp.reason = 'cheating' AND rp.created_at > ?2
           AND u.created_at < rp.created_at - 3 * 86400000) AS reporters`,
  )
    .bind(userId, since)
    .first<{ games: number; reporters: number }>();
  if (r && (r.games >= 3 || r.reporters >= 3)) await env.DB.prepare("UPDATE users SET flagged = 1 WHERE id = ?").bind(userId).run();
}
