import { Chess } from "chess.js";
import { HttpError, json, fail, body, str, setCookie, randomId, decodeParam, sessionCookieName } from "./http";
import { hashPassword, verifyPassword, createSession, deleteSession, currentUser, requireUser, throttle, checkFailures, countFailure, clearFailures, clientIp, SESSION_DAYS } from "./auth";
import { ALLOWED_ORIGINS, DEV_ORIGINS, type Env } from "./env";
import { checkUsername, checkPassword } from "../shared/filter";
import { positionEnd, tryUci, START_FEN } from "../shared/game";
import { speedOf } from "../shared/clock";
import { DEFAULT_GLICKO, isProvisional, rate } from "../shared/glicko2";
import { PUZZLE_RD, PRACTICE_THEMES, DIFFICULTY_OFFSET, pickPuzzle, parsePuzzle, checkSolution, solverMoves, type Difficulty, type PuzzleIndex, type PuzzleRow } from "../shared/puzzle";

import { parseTcKey, ONLINE_TCS } from "../shared/protocol";
import { playerRef, reviewFlag, current } from "./ratings";
import type { InitBody } from "./gameroom";
import { registerCommunity, scheduleSiteArena, friendStatus, pairKey } from "./community";

export type { Env } from "./env";
export { GameRoom } from "./gameroom";
export { Lobby } from "./lobby";
export { ArenaRoom } from "./arena";

type Handler = (req: Request, env: Env, params: Record<string, string>, url: URL) => Promise<Response>;
const routes: { method: string; pattern: RegExp; keys: string[]; handler: Handler }[] = [];
function route(method: string, path: string, handler: Handler) {
  const keys: string[] = [];
  const pattern = new RegExp("^" + path.replace(/:(\w+)/g, (_, k) => (keys.push(k), "([^/]+)")) + "$");
  routes.push({ method, pattern, keys, handler });
}

registerCommunity(route);

const SPEEDS = ["bullet", "blitz", "rapid", "classical", "correspondence", "puzzle"] as const;

// ---------- accounts ----------

route("POST", "/api/auth/signup", async (req, env) => {
  const b = await body<{ username?: unknown; password?: unknown }>(req);
  const username = str(b.username, "Username", 40).trim();
  const password = str(b.password, "Password", 300);
  const uErr = checkUsername(username);
  if (uErr) fail(400, uErr);
  const pErr = checkPassword(password, username);
  if (pErr) fail(400, pErr);
  await throttle(env, "signup:" + clientIp(req, env), 5, 60 * 60 * 1000);
  const exists = await env.DB.prepare("SELECT 1 FROM users WHERE username_lc = ?").bind(username.toLowerCase()).first();
  if (exists) fail(409, "That username is taken.");
  const h = await hashPassword(password);
  const id = randomId();
  const now = Date.now();
  try {
    await env.DB.prepare(
      "INSERT INTO users (id, username, username_lc, pass_hash, pass_salt, pass_iter, created_at, seen_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
      .bind(id, username, username.toLowerCase(), h.hash, h.salt, h.iter, now, now)
      .run();
  } catch {
    fail(409, "That username is taken.");
  }
  return withSession(env, req, id, { user: { id, username } }, 201);
});

route("POST", "/api/auth/login", async (req, env) => {
  const b = await body<{ username?: unknown; password?: unknown }>(req);
  const username = str(b.username, "Username", 40).trim();
  const password = str(b.password, "Password", 300);
  // Every attempt counts against the IP. Wrong passwords also count against
  // this IP + account pair only, so nobody can lock someone else out of
  // their account from a different address.
  const ip = clientIp(req, env);
  const pairKey = `login-fail:${ip}:${username.toLowerCase()}`;
  const WINDOW = 15 * 60 * 1000;
  await throttle(env, "login-ip:" + ip, 30, WINDOW);
  await checkFailures(env, pairKey, 10, WINDOW);
  const row = await env.DB.prepare("SELECT id, username, pass_hash, pass_salt, pass_iter, disabled FROM users WHERE username_lc = ?")
    .bind(username.toLowerCase())
    .first<{ id: string; username: string; pass_hash: string; pass_salt: string; pass_iter: number; disabled: number }>();
  // Always run a hash so response time doesn't reveal whether the user exists.
  const ok = row
    ? await verifyPassword(password, row.pass_hash, row.pass_salt, row.pass_iter)
    : (await hashPassword(password), false);
  if (!row || !ok || row.disabled) {
    await countFailure(env, pairKey, WINDOW);
    fail(401, "Wrong username or password.");
  }
  await clearFailures(env, pairKey);
  await env.DB.prepare("UPDATE users SET seen_at = ? WHERE id = ?").bind(Date.now(), row.id).run();
  return withSession(env, req, row.id, { user: { id: row.id, username: row.username } });
});

route("POST", "/api/auth/logout", async (req, env) => {
  await deleteSession(env, req);
  return json({ ok: true }, { headers: { "Set-Cookie": setCookie(sessionCookieName(isSecure(req)), "", 0, isSecure(req)) } });
});

route("GET", "/api/me", async (req, env) => {
  const u = await currentUser(env, req);
  if (!u) return json({ user: null });
  const ratings = await ratingsOf(env, u.id);
  return json({ user: { id: u.id, username: u.username }, ratings });
});

route("PATCH", "/api/me", async (req, env) => {
  const u = await requireUser(env, req);
  const b = await body<{ bio?: unknown; country?: unknown }>(req);
  const bio = b.bio === undefined ? undefined : str(b.bio, "Bio", 400).trim();
  const country = b.country === undefined ? undefined : str(b.country, "Country", 2).toUpperCase();
  if (country !== undefined && country !== "" && !/^[A-Z]{2}$/.test(country)) fail(400, "Use a two-letter country code.");
  if (bio !== undefined) await env.DB.prepare("UPDATE users SET bio = ? WHERE id = ?").bind(bio, u.id).run();
  if (country !== undefined) await env.DB.prepare("UPDATE users SET country = ? WHERE id = ?").bind(country, u.id).run();
  return json({ ok: true });
});

// ---------- profiles and games ----------

route("GET", "/api/users/:name", async (req, env, p) => {
  const user = await env.DB.prepare("SELECT id, username, created_at, seen_at, bio, country FROM users WHERE username_lc = ? AND disabled = 0")
    .bind(decodeParam(p.name).toLowerCase())
    .first<{ id: string; username: string; created_at: number; seen_at: number; bio: string; country: string }>();
  if (!user) fail(404, "No such player.");
  const ratings = await ratingsOf(env, user.id);
  const viewer = await currentUser(env, req);
  const blocked = viewer
    ? !!(await env.DB.prepare("SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?").bind(viewer.id, user.id).first())
    : false;
  const friend = viewer && viewer.id !== user.id ? await friendStatus(env, viewer.id, user.id) : null;
  // Only the viewer's own blocks: whether they are blocked stays private.
  const blockedByMe = viewer && viewer.id !== user.id ? !!(await env.DB.prepare("SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?").bind(viewer.id, user.id).first()) : false;
  const games = await gamesOf(env, user.id, Date.now() + 1, 20);
  const counts = await env.DB.prepare(
    "SELECT COUNT(*) AS n, SUM(rated) AS rated FROM games WHERE white_id = ?1 OR black_id = ?1",
  )
    .bind(user.id)
    .first<{ n: number; rated: number | null }>();
  return json({
    user: { username: user.username, createdAt: user.created_at, seenAt: user.seen_at, bio: user.bio, country: user.country },
    ratings,
    games,
    counts: { games: counts?.n ?? 0, rated: counts?.rated ?? 0 },
    blocked,
    friend,
    blockedByMe,
  });
});

route("GET", "/api/users/:name/games", async (req, env, p, url) => {
  const user = await env.DB.prepare("SELECT id FROM users WHERE username_lc = ? AND disabled = 0").bind(decodeParam(p.name).toLowerCase()).first<{ id: string }>();
  if (!user) fail(404, "No such player.");
  const raw = url.searchParams.get("before");
  const before = raw === null ? Date.now() + 1 : Number(raw);
  if (raw !== null && (raw === "" || !Number.isFinite(before))) fail(400, "Bad 'before'.");
  return json({ games: await gamesOf(env, user.id, before, 30) });
});

route("GET", "/api/games/:id", async (req, env, p) => {
  const g = await env.DB.prepare("SELECT * FROM games WHERE id = ?").bind(p.id).first<Record<string, unknown>>();
  if (!g) fail(404, "No such game.");
  return json({ game: gameOut(g) });
});

/** Save a finished bot / coach / same-device game to the player's history (never rated). */
route("POST", "/api/games", async (req, env) => {
  const u = await requireUser(env, req);
  await throttle(env, "save:" + u.id, 120, 60 * 60 * 1000);
  const b = await body<{
    kind?: unknown; startFen?: unknown; moves?: unknown; result?: unknown; reason?: unknown;
    tc?: unknown; opponent?: unknown; opponentRating?: unknown; color?: unknown; clocks?: unknown; endedAt?: unknown;
  }>(req, 100_000);
  const kind = str(b.kind, "kind", 10);
  if (!["bot", "coach", "local"].includes(kind)) fail(400, "Only bot, coach and same-device games can be saved this way.");
  const startFen = typeof b.startFen === "string" ? b.startFen : START_FEN;
  if (!Array.isArray(b.moves) || b.moves.length > 1000 || b.moves.some((m) => typeof m !== "string")) fail(400, "Bad moves.");
  const moves = b.moves as string[];
  // Server-side check: every move must be legal from the start position.
  let chess: Chess;
  try {
    chess = new Chess(startFen);
  } catch {
    fail(400, "Bad start position.");
  }
  for (const m of moves) if (!tryUci(chess, m)) fail(400, `Illegal move ${m}.`);
  const result = str(b.result, "result", 8);
  if (!["1-0", "0-1", "1/2-1/2"].includes(result)) fail(400, "Bad result.");
  const reason = str(b.reason, "reason", 24);
  checkEnding(positionEnd(chess), result, reason);
  const oppRating = typeof b.opponentRating === "number" && Number.isFinite(b.opponentRating) && b.opponentRating >= 0 && b.opponentRating <= 4000
    ? Math.round(b.opponentRating)
    : null;
  const color = b.color === "black" ? "black" : "white";
  const opponent = str(b.opponent ?? "Opponent", "opponent", 40);
  const tc = str(b.tc ?? "-", "tc", 12);
  const m = /^(\d+)\+(\d+)$/.exec(tc);
  const speed = m ? speedOf({ initial: +m[1], increment: +m[2] }) : "correspondence";
  const id = randomId(8);
  const now = Date.now();
  // Same-device games belong to the account on both sides; bot games on the player's side only.
  const local = kind === "local";
  await env.DB.prepare(
    `INSERT INTO games (id, kind, rated, speed, tc, white_id, black_id, white_name, black_name, white_rating, black_rating,
      result, reason, start_fen, moves, clocks, created_at, ended_at)
     VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id, kind, speed, tc,
      local || color === "white" ? u.id : null,
      local || color === "black" ? u.id : null,
      local ? "White" : color === "white" ? u.username : opponent,
      local ? "Black" : color === "black" ? u.username : opponent,
      local || color === "white" ? null : oppRating,
      local || color === "black" ? null : oppRating,
      result, reason, startFen, moves.join(" "),
      Array.isArray(b.clocks) ? JSON.stringify((b.clocks as unknown[]).slice(0, 1000).map((x) => (typeof x === "number" ? Math.round(x) : null))) : null,
      now, now,
    )
    .run();
  return json({ id }, { status: 201 });
});


// ---------- online play ----------

function wsUpgrade(req: Request): boolean {
  return req.headers.get("Upgrade")?.toLowerCase() === "websocket";
}

route("GET", "/api/lobby/ws", async (req, env) => {
  if (!wsUpgrade(req)) fail(426, "Expected a WebSocket.");
  const u = await requireUser(env, req);
  const headers = new Headers({ Upgrade: "websocket", "X-User-Id": u.id, "X-User-Name": u.username, "X-Flagged": u.flagged ? "1" : "0" });
  return env.LOBBY.get(env.LOBBY.idFromName("main")).fetch("https://lobby/ws", { headers });
});

route("GET", "/api/games/:id/ws", async (req, env, p) => {
  if (!wsUpgrade(req)) fail(426, "Expected a WebSocket.");
  if (!/^[A-Za-z0-9_-]{6,24}$/.test(p.id)) fail(404, "No such game.");
  const u = await currentUser(env, req);
  const headers = new Headers({ Upgrade: "websocket" });
  if (u) headers.set("X-User-Id", u.id);
  return env.GAME_ROOM.get(env.GAME_ROOM.idFromName(p.id)).fetch("https://room/ws", { headers });
});

/** Live game state over plain HTTP (404 once there is no live room). */
route("GET", "/api/games/:id/live", async (req, env, p) => {
  if (!/^[A-Za-z0-9_-]{6,24}$/.test(p.id)) fail(404, "No such game.");
  const res = await env.GAME_ROOM.get(env.GAME_ROOM.idFromName(p.id)).fetch("https://room/snapshot");
  if (!res.ok) fail(404, "No such game.");
  return json({ game: await res.json() });
});

route("POST", "/api/challenges", async (req, env) => {
  const u = await requireUser(env, req);
  await throttle(env, "challenge:" + u.id, 30, 60 * 60 * 1000);
  const b = await body<{ tc?: unknown; color?: unknown; rated?: unknown }>(req);
  const tc = str(b.tc, "Time control", 12);
  if (!ONLINE_TCS.includes(tc)) fail(400, "Pick one of the listed time controls.");
  const color = b.color === "white" || b.color === "black" ? b.color : "random";
  const id = randomId(8);
  await env.DB.prepare("INSERT INTO challenges (id, from_id, tc, color, rated, status, created_at) VALUES (?, ?, ?, ?, ?, 'open', ?)")
    .bind(id, u.id, tc, color, b.rated ? 1 : 0, Date.now())
    .run();
  return json({ id }, { status: 201 });
});

route("GET", "/api/challenges/:id", async (req, env, p) => {
  const c = await env.DB.prepare(
    "SELECT c.*, u.username AS from_name FROM challenges c JOIN users u ON u.id = c.from_id WHERE c.id = ?",
  )
    .bind(p.id)
    .first<{ id: string; from_id: string; from_name: string; tc: string; color: string; rated: number; status: string; game_id: string | null; created_at: number }>();
  if (!c) fail(404, "No such challenge.");
  const u = await currentUser(env, req);
  // Challenge links expire after a day.
  const expired = c.status === "open" && Date.now() - c.created_at > 864e5;
  return json({
    id: c.id,
    from: c.from_name,
    tc: c.tc,
    color: c.color,
    rated: !!c.rated,
    status: expired ? "expired" : c.status,
    gameId: c.game_id,
    mine: u?.id === c.from_id,
  });
});

route("POST", "/api/challenges/:id/accept", async (req, env, p) => {
  const u = await requireUser(env, req);
  const c = await env.DB.prepare("SELECT * FROM challenges WHERE id = ?")
    .bind(p.id)
    .first<{ id: string; from_id: string; tc: string; color: string; rated: number; status: string; created_at: number }>();
  if (!c) fail(404, "No such challenge.");
  if (c.from_id === u.id) fail(400, "That's your own challenge. Send the link to a friend.");
  if (c.status !== "open" || Date.now() - c.created_at > 864e5) fail(409, "This challenge is no longer open.");
  const blockedEither = await env.DB.prepare(
    "SELECT 1 FROM blocks WHERE (blocker_id = ?1 AND blocked_id = ?2) OR (blocker_id = ?2 AND blocked_id = ?1)",
  )
    .bind(u.id, c.from_id)
    .first();
  if (blockedEither) fail(403, "You can't play this player.");
  const gameId = randomId(9);
  const from = await env.DB.prepare("SELECT id, username FROM users WHERE id = ? AND disabled = 0").bind(c.from_id).first<{ id: string; username: string }>();
  if (!from) fail(404, "The challenger's account is gone.");
  const tc = parseTcKey(c.tc)!;
  const speed = speedOf(tc);
  const [challenger, acceptor] = await Promise.all([playerRef(env, from, speed), playerRef(env, { id: u.id, username: u.username }, speed)]);
  const challengerWhite = c.color === "white" || (c.color === "random" && Math.random() < 0.5);
  const init: InitBody = {
    id: gameId,
    white: challengerWhite ? challenger : acceptor,
    black: challengerWhite ? acceptor : challenger,
    tc,
    rated: !!c.rated,
  };
  // Start the room first, then claim the challenge: the challenger's page
  // only ever sees a game id that exists. If two people accept at once,
  // one claim wins; the loser's empty room aborts itself unsaved.
  const res = await env.GAME_ROOM.get(env.GAME_ROOM.idFromName(gameId)).fetch("https://room/init", { method: "POST", body: JSON.stringify(init) });
  if (!res.ok) fail(500, "Couldn't start the game.");
  const claim = await env.DB.prepare("UPDATE challenges SET status = 'accepted', game_id = ? WHERE id = ? AND status = 'open'").bind(gameId, c.id).run();
  if (!claim.meta.changes) fail(409, "Someone else accepted it first.");
  return json({ gameId });
});

route("DELETE", "/api/challenges/:id", async (req, env, p) => {
  const u = await requireUser(env, req);
  await env.DB.prepare("UPDATE challenges SET status = 'cancelled' WHERE id = ? AND from_id = ? AND status = 'open'").bind(p.id, u.id).run();
  return json({ ok: true });
});

// ---------- block and report ----------

async function userIdByName(env: Env, name: string): Promise<string> {
  const r = await env.DB.prepare("SELECT id FROM users WHERE username_lc = ? AND disabled = 0").bind(decodeParam(name).toLowerCase()).first<{ id: string }>();
  if (!r) fail(404, "No such player.");
  return r.id;
}

route("POST", "/api/users/:name/block", async (req, env, p) => {
  const u = await requireUser(env, req);
  const id = await userIdByName(env, p.name);
  if (id === u.id) fail(400, "You can't block yourself.");
  const [a, b] = pairKey(u.id, id);
  await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)").bind(u.id, id, Date.now()),
    // Blocking ends a friendship or request.
    env.DB.prepare("DELETE FROM friendships WHERE user_a = ? AND user_b = ?").bind(a, b),
  ]);
  return json({ blocked: true });
});

route("DELETE", "/api/users/:name/block", async (req, env, p) => {
  const u = await requireUser(env, req);
  const id = await userIdByName(env, p.name);
  await env.DB.prepare("DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?").bind(u.id, id).run();
  return json({ blocked: false });
});

route("POST", "/api/reports", async (req, env) => {
  const u = await requireUser(env, req);
  await throttle(env, "report:" + u.id, 20, 24 * 60 * 60 * 1000);
  const b = await body<{ username?: unknown; gameId?: unknown; reason?: unknown; note?: unknown }>(req);
  const id = await userIdByName(env, str(b.username, "Player", 40));
  if (id === u.id) fail(400, "You can't report yourself.");
  const reason = b.reason === "cheating" || b.reason === "abuse" ? b.reason : "other";
  const note = b.note === undefined ? "" : str(b.note, "Note", 500);
  // A report is about a game the two of you played online.
  const gameId = typeof b.gameId === "string" && /^[A-Za-z0-9_-]{6,24}$/.test(b.gameId) ? b.gameId : fail(400, "Report from the game itself.");
  const played = await env.DB.prepare(
    "SELECT 1 FROM games WHERE id = ?1 AND kind = 'online' AND ((white_id = ?2 AND black_id = ?3) OR (white_id = ?3 AND black_id = ?2))",
  )
    .bind(gameId, u.id, id)
    .first();
  if (!played) fail(400, "You can only report someone from a finished game you played with them.");
  await env.DB.prepare("INSERT OR IGNORE INTO reports (reporter_id, reported_id, game_id, reason, note, created_at) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(u.id, id, gameId, reason, note, Date.now())
    .run();
  await reviewFlag(env, id);
  return json({ ok: true }, { status: 201 });
});

// ---------- puzzles ----------

/** A JSON file from the static assets, or null if it isn't there. */
async function assetJson<T>(env: Env, req: Request, path: string): Promise<T | null> {
  const res = await env.ASSETS.fetch(new Request(new URL(path, req.url)));
  if (!res.ok || !(res.headers.get("content-type") ?? "").includes("json")) {
    await res.body?.cancel();
    return null;
  }
  return (await res.json().catch(() => null)) as T | null;
}

async function puzzleBand(env: Env, req: Request, band: number): Promise<PuzzleRow[]> {
  if (!Number.isInteger(band) || band < 0 || band > 3500 || band % 100) return [];
  return (await assetJson<PuzzleRow[]>(env, req, `/puzzles/b${band}.json`)) ?? [];
}

/**
 * The server picks each signed-in player's puzzle near their rating, and
 * only accepts a result for that puzzle. (The solutions are public files, so
 * a determined cheater can still look them up, as with an engine in games;
 * they just can't choose hard puzzles to farm.)
 */
route("POST", "/api/puzzles/next", async (req, env) => {
  const u = await requireUser(env, req);
  await throttle(env, `puzzle-next:${u.id}`, 600, 3600_000);
  const b = await body<{ difficulty?: unknown; theme?: unknown }>(req);
  const diff = typeof b.difficulty === "string" && b.difficulty in DIFFICULTY_OFFSET ? (b.difficulty as Difficulty) : "normal";
  const theme = typeof b.theme === "string" && PRACTICE_THEMES.includes(b.theme) ? b.theme : null;
  const raw = await env.DB.prepare("SELECT rating, rd, vol, updated_at FROM ratings WHERE user_id = ? AND speed = 'puzzle'")
    .bind(u.id)
    .first<{ rating: number; rd: number; vol: number; updated_at: number }>();
  const rating = raw ? current(raw).rating : DEFAULT_GLICKO.rating;
  const index = await assetJson<PuzzleIndex>(env, req, "/puzzles/index.json");
  if (!index) fail(503, "Puzzles are unavailable right now.");
  const tried = await env.DB.prepare("SELECT puzzle_id FROM puzzle_attempts WHERE user_id = ? ORDER BY created_at DESC LIMIT 3000").bind(u.id).all<{ puzzle_id: string }>();
  const cache = new Map<number, Promise<PuzzleRow[]>>();
  const loadBand = (band: number) => {
    if (!cache.has(band)) cache.set(band, puzzleBand(env, req, band));
    return cache.get(band)!;
  };
  const p = await pickPuzzle(index, loadBand, Math.round(rating) + DIFFICULTY_OFFSET[diff], theme, new Set(tried.results.map((r) => r.puzzle_id)));
  if (!p) fail(404, "No puzzle found. Try another theme or difficulty.");
  await env.DB.prepare(
    `INSERT INTO puzzle_active (user_id, puzzle_id, band, assigned_at) VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT (user_id) DO UPDATE SET puzzle_id = ?2, band = ?3, assigned_at = ?4`,
  )
    .bind(u.id, p.id, p.band, Date.now())
    .run();
  return json({ puzzle: p });
});

route("POST", "/api/puzzles/:id/result", async (req, env, p) => {
  const u = await requireUser(env, req);
  await throttle(env, `puzzle:${u.id}`, 300, 3600_000);
  const id = decodeParam(p.id);
  const b = await body<{ win?: unknown; moves?: unknown }>(req);
  const active = await env.DB.prepare("SELECT puzzle_id, band, assigned_at FROM puzzle_active WHERE user_id = ?")
    .bind(u.id)
    .first<{ puzzle_id: string; band: number; assigned_at: number }>();
  if (!active || active.puzzle_id !== id) fail(409, "That isn't the puzzle you were given.");
  const row = (await puzzleBand(env, req, active.band)).find((r) => r[0] === id);
  if (!row) fail(404, "Unknown puzzle.");
  const puzzle = parsePuzzle(row, active.band);
  // A win must come with the moves, they must solve it, and not impossibly fast.
  const moves = Array.isArray(b.moves) ? b.moves.slice(0, 40) : [];
  const elapsed = Date.now() - active.assigned_at;
  const win = b.win === true && checkSolution(puzzle, moves as string[]) && elapsed >= 600 + 300 * solverMoves(puzzle); // the intro move takes 650 ms
  for (let attempt = 0; attempt < 4; attempt++) {
    const now = Date.now();
    const raw = await env.DB.prepare("SELECT rating, rd, vol, games, updated_at FROM ratings WHERE user_id = ? AND speed = 'puzzle'")
      .bind(u.id)
      .first<{ rating: number; rd: number; vol: number; games: number; updated_at: number }>();
    const before = raw ? current(raw, now) : { ...DEFAULT_GLICKO };
    const after = rate(before, [{ opponent: { rating: puzzle.rating, rd: PUZZLE_RD, vol: 0.06 }, score: win ? 1 : 0 }]);
    try {
      await env.DB.batch([
        // Fails (and rolls back) if another result was counted since we read the rating.
        env.DB.prepare(
          `SELECT json(CASE WHEN COALESCE((SELECT games FROM ratings WHERE user_id = ?1 AND speed = 'puzzle'), -1) = ?2 THEN '1' ELSE 'stale rating' END)`,
        ).bind(u.id, raw?.games ?? -1),
        // Fails (and rolls back) on a second result for the same puzzle.
        env.DB.prepare("INSERT INTO puzzle_attempts (user_id, puzzle_id, win, rating_before, rating_after, created_at) VALUES (?, ?, ?, ?, ?, ?)").bind(
          u.id, id, win ? 1 : 0, Math.round(before.rating), Math.round(after.rating), now,
        ),
        env.DB.prepare("DELETE FROM puzzle_active WHERE user_id = ? AND puzzle_id = ?").bind(u.id, id),
        env.DB.prepare(
          `INSERT INTO ratings (user_id, speed, rating, rd, vol, games, wins, losses, draws, best, updated_at)
           VALUES (?1, 'puzzle', ?2, ?3, ?4, 1, ?5, ?6, 0, ?2, ?7)
           ON CONFLICT (user_id, speed) DO UPDATE SET rating = ?2, rd = ?3, vol = ?4, games = games + 1,
             wins = wins + ?5, losses = losses + ?6, best = MAX(COALESCE(best, ?2), ?2), updated_at = ?7`,
        ).bind(u.id, after.rating, after.rd, after.vol, win ? 1 : 0, win ? 0 : 1, now),
      ]);
      return json({ rated: true, win, before: Math.round(before.rating), after: Math.round(after.rating), puzzleRating: puzzle.rating });
    } catch (e) {
      const msg = String((e as Error)?.message ?? e);
      if (/UNIQUE|PRIMARY KEY|constraint/i.test(msg)) {
        return json({ rated: false, win, before: Math.round(before.rating), after: Math.round(before.rating), puzzleRating: puzzle.rating });
      }
      if (!/malformed JSON/i.test(msg)) throw e;
    }
  }
  fail(503, "Busy, try again.");
});

route("GET", "/api/puzzles/history", async (req, env) => {
  const u = await requireUser(env, req);
  const rows = await env.DB.prepare("SELECT puzzle_id, win, rating_after, created_at FROM puzzle_attempts WHERE user_id = ? ORDER BY created_at DESC LIMIT 200")
    .bind(u.id)
    .all<{ puzzle_id: string; win: number; rating_after: number; created_at: number }>();
  return json({ attempts: rows.results.map((r) => ({ id: r.puzzle_id, win: !!r.win, rating: r.rating_after, at: r.created_at })) });
});

// ---------- helpers ----------

async function ratingsOf(env: Env, userId: string) {
  const rows = await env.DB.prepare("SELECT speed, rating, rd, vol, games, wins, losses, draws, best, updated_at FROM ratings WHERE user_id = ?")
    .bind(userId)
    .all<{ speed: string; rating: number; rd: number; vol: number; games: number; wins: number; losses: number; draws: number; best: number | null; updated_at: number }>();
  const by = new Map(rows.results.map((r) => [r.speed, r]));
  return SPEEDS.map((speed) => {
    const r = by.get(speed);
    const g = r ? { ...r, ...current(r) } : { ...DEFAULT_GLICKO, games: 0, wins: 0, losses: 0, draws: 0, best: null };
    return {
      speed,
      rating: Math.round(g.rating),
      rd: Math.round(g.rd),
      provisional: isProvisional({ rating: g.rating, rd: g.rd, vol: g.vol }),
      games: g.games,
      wins: g.wins,
      losses: g.losses,
      draws: g.draws,
      best: g.best === null ? null : Math.round(g.best),
    };
  });
}

async function gamesOf(env: Env, userId: string, before: number, limit: number) {
  const rows = await env.DB.prepare(
    `SELECT * FROM games WHERE (white_id = ?1 OR black_id = ?1) AND ended_at < ?2 ORDER BY ended_at DESC LIMIT ?3`,
  )
    .bind(userId, before, limit)
    .all<Record<string, unknown>>();
  return rows.results.map((g) => {
    const out = gameOut(g);
    return { ...out, moves: undefined, plies: out.moves ? out.moves.split(" ").length : 0, youWhite: g.white_id === userId };
  });
}

function gameOut(g: Record<string, unknown>) {
  return {
    id: g.id as string,
    kind: g.kind as string,
    rated: !!g.rated,
    speed: g.speed as string,
    tc: g.tc as string,
    white: { name: g.white_name as string, rating: g.white_rating as number | null, diff: g.white_diff as number | null, user: !!g.white_id },
    black: { name: g.black_name as string, rating: g.black_rating as number | null, diff: g.black_diff as number | null, user: !!g.black_id },
    result: g.result as string,
    reason: g.reason as string,
    startFen: g.start_fen as string,
    moves: g.moves as string,
    clocks: g.clocks ? (JSON.parse(g.clocks as string) as (number | null)[]) : null,
    endedAt: g.ended_at as number,
  };
}

function isSecure(req: Request) {
  return new URL(req.url).protocol === "https:";
}

async function withSession(env: Env, req: Request, userId: string, data: unknown, status = 200) {
  // A new sign-in on this browser ends whatever session it had before.
  await deleteSession(env, req);
  const token = await createSession(env, userId);
  const secure = isSecure(req);
  return json(data, { status, headers: { "Set-Cookie": setCookie(sessionCookieName(secure), token, SESSION_DAYS * 86400, secure) } });
}

/**
 * CSRF guard: state-changing requests and WebSocket upgrades (which carry
 * the session cookie) must come from our own pages.
 */
function sameOrigin(req: Request): boolean {
  if ((req.method === "GET" || req.method === "HEAD") && !wsUpgrade(req)) return true;
  const origin = req.headers.get("Origin");
  if (!origin) return false;
  if (ALLOWED_ORIGINS.includes(origin)) return true;
  // Local development: the page's own origin, or the Vite dev server.
  const url = new URL(req.url);
  if (url.hostname !== "localhost" && url.hostname !== "127.0.0.1") return false;
  return origin === url.origin || DEV_ORIGINS.includes(origin);
}

const POSITION_REASONS = ["checkmate", "stalemate", "insufficient", "threefold", "fifty-move"];
const DRAW_REASONS = ["agreement", "timeout-vs-insufficient"];
const DECISIVE_REASONS = ["resign", "timeout", "abandoned"];

/** A saved game's result and reason must agree with each other and with the final position. */
function checkEnding(end: ReturnType<typeof positionEnd>, result: string, reason: string) {
  if (POSITION_REASONS.includes(reason)) {
    if (!end || end.reason !== reason || end.result !== result) fail(400, "The result doesn't match the final position.");
    return;
  }
  if (end) fail(400, "The final position already decides the game.");
  if (DRAW_REASONS.includes(reason)) {
    if (result !== "1/2-1/2") fail(400, "That ending is a draw.");
  } else if (DECISIVE_REASONS.includes(reason)) {
    if (result === "1/2-1/2") fail(400, "That ending has a winner.");
  } else fail(400, "Unknown reason.");
}

/** Static folders whose missing files must 404, not fall back to the app page. */
const GUARDED = ["/assets/", "/puzzles/", "/models/", "/engine/", "/ort/", "/sounds/", "/openings/"];

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) {
      const res = await env.ASSETS.fetch(req);
      // A missing build file or puzzle band must not fall back to the app's
      // HTML page: with immutable caching that HTML would stick for a year.
      if (GUARDED.some((g) => url.pathname.startsWith(g)) && (res.headers.get("content-type") ?? "").startsWith("text/html")) {
        await res.body?.cancel();
        return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store", "Content-Type": "text/plain" } });
      }
      return res;
    }
    if (url.pathname === "/api/health") return json({ ok: true });
    try {
      if (!sameOrigin(req)) fail(403, "Cross-site request refused.");
      for (const r of routes) {
        if (r.method !== req.method) continue;
        const m = r.pattern.exec(url.pathname);
        if (!m) continue;
        const params: Record<string, string> = {};
        r.keys.forEach((k, i) => (params[k] = m[i + 1]));
        return await r.handler(req, env, params, url);
      }
      return json({ error: "Not found." }, { status: 404 });
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, { status: e.status });
      console.error(e);
      return json({ error: "Something went wrong on our side." }, { status: 500 });
    }
  },
  async scheduled(_ctrl, env, ctx) {
    ctx.waitUntil(scheduleSiteArena(env).then(() => undefined));
  },
} satisfies ExportedHandler<Env>;
