import { Chess } from "chess.js";
import { HttpError, json, fail, body, str, setCookie, randomId } from "./http";
import { hashPassword, verifyPassword, createSession, deleteSession, currentUser, requireUser, throttle, clientIp, SESSION_COOKIE, SESSION_DAYS } from "./auth";
import { ALLOWED_HOSTS, type Env } from "./env";
import { checkUsername, checkPassword } from "../shared/filter";
import { positionEnd, tryUci, START_FEN } from "../shared/game";
import { speedOf } from "../shared/clock";
import { DEFAULT_GLICKO, isProvisional } from "../shared/glicko2";

export type { Env } from "./env";

type Handler = (req: Request, env: Env, params: Record<string, string>, url: URL) => Promise<Response>;
const routes: { method: string; pattern: RegExp; keys: string[]; handler: Handler }[] = [];
function route(method: string, path: string, handler: Handler) {
  const keys: string[] = [];
  const pattern = new RegExp("^" + path.replace(/:(\w+)/g, (_, k) => (keys.push(k), "([^/]+)")) + "$");
  routes.push({ method, pattern, keys, handler });
}

const SPEEDS = ["bullet", "blitz", "rapid", "classical", "correspondence"] as const;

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
  // Throttle by IP and by account, so one can't be used to lock out the other entirely.
  await throttle(env, "login-ip:" + clientIp(req, env), 30, 15 * 60 * 1000);
  await throttle(env, "login-user:" + username.toLowerCase(), 10, 15 * 60 * 1000);
  const row = await env.DB.prepare("SELECT id, username, pass_hash, pass_salt, pass_iter, disabled FROM users WHERE username_lc = ?")
    .bind(username.toLowerCase())
    .first<{ id: string; username: string; pass_hash: string; pass_salt: string; pass_iter: number; disabled: number }>();
  // Always run a hash so response time doesn't reveal whether the user exists.
  const ok = row
    ? await verifyPassword(password, row.pass_hash, row.pass_salt, row.pass_iter)
    : (await hashPassword(password), false);
  if (!row || !ok || row.disabled) fail(401, "Wrong username or password.");
  await env.DB.prepare("UPDATE users SET seen_at = ? WHERE id = ?").bind(Date.now(), row.id).run();
  return withSession(env, req, row.id, { user: { id: row.id, username: row.username } });
});

route("POST", "/api/auth/logout", async (req, env) => {
  await deleteSession(env, req);
  return json({ ok: true }, { headers: { "Set-Cookie": setCookie(SESSION_COOKIE, "", 0, isSecure(req)) } });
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
  const user = await env.DB.prepare("SELECT id, username, created_at, seen_at, bio, country, flagged FROM users WHERE username_lc = ? AND disabled = 0")
    .bind(decodeURIComponent(p.name).toLowerCase())
    .first<{ id: string; username: string; created_at: number; seen_at: number; bio: string; country: string; flagged: number }>();
  if (!user) fail(404, "No such player.");
  const ratings = await ratingsOf(env, user.id);
  const games = await gamesOf(env, user.id, Date.now() + 1, 20);
  const counts = await env.DB.prepare(
    "SELECT COUNT(*) AS n, SUM(rated) AS rated FROM games WHERE white_id = ?1 OR black_id = ?1",
  )
    .bind(user.id)
    .first<{ n: number; rated: number | null }>();
  return json({
    user: { username: user.username, createdAt: user.created_at, seenAt: user.seen_at, bio: user.bio, country: user.country, flagged: !!user.flagged },
    ratings,
    games,
    counts: { games: counts?.n ?? 0, rated: counts?.rated ?? 0 },
  });
});

route("GET", "/api/users/:name/games", async (req, env, p, url) => {
  const user = await env.DB.prepare("SELECT id FROM users WHERE username_lc = ?").bind(decodeURIComponent(p.name).toLowerCase()).first<{ id: string }>();
  if (!user) fail(404, "No such player.");
  const before = Number(url.searchParams.get("before") ?? Date.now() + 1);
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
  const reason = str(b.reason, "reason", 20);
  const end = positionEnd(chess);
  if (["checkmate", "stalemate", "insufficient", "threefold", "fifty-move"].includes(reason) && (!end || end.result !== result)) {
    fail(400, "The result doesn't match the final position.");
  }
  const color = b.color === "black" ? "black" : "white";
  const opponent = str(b.opponent ?? "Opponent", "opponent", 40);
  const tc = str(b.tc ?? "-", "tc", 12);
  const m = /^(\d+)\+(\d+)$/.exec(tc);
  const speed = m ? speedOf({ initial: +m[1], increment: +m[2] }) : "correspondence";
  const id = randomId(8);
  const now = Date.now();
  const me = kind === "local" ? "White" : u.username;
  await env.DB.prepare(
    `INSERT INTO games (id, kind, rated, speed, tc, white_id, black_id, white_name, black_name, white_rating, black_rating,
      result, reason, start_fen, moves, clocks, created_at, ended_at)
     VALUES (?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id, kind, speed, tc,
      color === "white" ? u.id : null,
      color === "black" ? u.id : kind === "local" ? u.id : null,
      color === "white" ? me : kind === "local" ? me : opponent,
      color === "black" ? u.username : kind === "local" ? "Black" : opponent,
      color === "white" ? null : typeof b.opponentRating === "number" ? Math.round(b.opponentRating) : null,
      color === "black" ? null : typeof b.opponentRating === "number" ? Math.round(b.opponentRating) : null,
      result, reason, startFen, moves.join(" "),
      Array.isArray(b.clocks) ? JSON.stringify((b.clocks as unknown[]).slice(0, 1000).map((x) => (typeof x === "number" ? Math.round(x) : null))) : null,
      now, now,
    )
    .run();
  return json({ id }, { status: 201 });
});

// ---------- helpers ----------

async function ratingsOf(env: Env, userId: string) {
  const rows = await env.DB.prepare("SELECT speed, rating, rd, vol, games, wins, losses, draws, best FROM ratings WHERE user_id = ?")
    .bind(userId)
    .all<{ speed: string; rating: number; rd: number; vol: number; games: number; wins: number; losses: number; draws: number; best: number | null }>();
  const by = new Map(rows.results.map((r) => [r.speed, r]));
  return SPEEDS.map((speed) => {
    const r = by.get(speed);
    const g = r ?? { ...DEFAULT_GLICKO, games: 0, wins: 0, losses: 0, draws: 0, best: null };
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
  const token = await createSession(env, userId);
  return json(data, { status, headers: { "Set-Cookie": setCookie(SESSION_COOKIE, token, SESSION_DAYS * 86400, isSecure(req)) } });
}

/** CSRF guard: state-changing requests must come from our own pages. */
function sameOrigin(req: Request): boolean {
  if (req.method === "GET" || req.method === "HEAD") return true;
  const origin = req.headers.get("Origin");
  if (!origin) return false;
  try {
    const host = new URL(origin).host;
    return ALLOWED_HOSTS.includes(host) || host.endsWith(".woodpusher.pages.dev");
  } catch {
    return false;
  }
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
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
} satisfies ExportedHandler<Env>;
