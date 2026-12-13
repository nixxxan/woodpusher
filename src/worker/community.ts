// Friends, leaderboards, clubs and tournaments.
import type { Env } from "./env";
import { json, fail, body, str, decodeParam, randomId } from "./http";
import { currentUser, requireUser, throttle } from "./auth";
import { filterChat } from "../shared/filter";
import { ONLINE_TCS, parseTcKey } from "../shared/protocol";
import { speedOf } from "../shared/clock";
import { playerRef } from "./ratings";
import type { ArenaInit } from "./arena";

type Handler = (req: Request, env: Env, params: Record<string, string>, url: URL) => Promise<Response>;
type Route = (method: string, path: string, handler: Handler) => void;

const DAY = 86_400_000;
const ONLINE_MS = 5 * 60_000;
const BOARD_SPEEDS = ["bullet", "blitz", "rapid", "classical", "puzzle"] as const;

async function userByName(env: Env, name: string) {
  const u = await env.DB.prepare("SELECT id, username FROM users WHERE username_lc = ? AND disabled = 0")
    .bind(decodeParam(name).toLowerCase())
    .first<{ id: string; username: string }>();
  if (!u) fail(404, "No such player.");
  return u;
}

/** Names of clubs and tournaments: plain, short, and clean. */
function cleanName(v: unknown, what: string): string {
  const name = str(v, what, 60).replace(/\s+/g, " ").trim();
  if (name.length < 3 || name.length > 40) fail(400, `${what} must be 3 to 40 characters.`);
  if (!/^[\p{L}\p{N} .,'&()!?:-]+$/u.test(name)) fail(400, `${what} can use letters, numbers, spaces and simple punctuation.`);
  if (filterChat(name).text !== name) fail(400, `Please choose another ${what.toLowerCase()}.`);
  return name;
}
function cleanText(v: unknown, what: string, max: number): string {
  if (v === undefined || v === null) return "";
  const t = str(v, what, max + 50).trim().slice(0, max);
  return filterChat(t).text;
}

export const pairKey = (x: string, y: string) => (x < y ? [x, y] : [y, x]);

export async function friendStatus(env: Env, viewer: string, other: string): Promise<"none" | "friends" | "incoming" | "outgoing"> {
  const [a, b] = pairKey(viewer, other);
  const f = await env.DB.prepare("SELECT status, requested_by FROM friendships WHERE user_a = ? AND user_b = ?").bind(a, b).first<{ status: string; requested_by: string }>();
  if (!f) return "none";
  if (f.status === "accepted") return "friends";
  return f.requested_by === viewer ? "outgoing" : "incoming";
}

// ---------- the hourly site arenas ----------

const SITE_ARENAS = [
  { name: "Hourly Bullet Arena", tc: "60+0", minutes: 30 },
  { name: "Hourly Blitz Arena", tc: "180+2", minutes: 45 },
  { name: "Hourly Rapid Arena", tc: "600+0", minutes: 60 },
];

/** Called every hour: schedule the arena that starts in 30 minutes. */
export async function scheduleSiteArena(env: Env, now = Date.now()) {
  // The next half past the hour that is at least 5 minutes away.
  let startsAt = Math.floor(now / 3_600_000) * 3_600_000 + 30 * 60_000;
  if (startsAt < now + 5 * 60_000) startsAt += 3_600_000;
  const kind = SITE_ARENAS[Math.floor(startsAt / 3_600_000) % SITE_ARENAS.length];
  const id = `site${Math.floor(startsAt / 60_000).toString(36)}`;
  const exists = await env.DB.prepare("SELECT 1 FROM tournaments WHERE id = ?").bind(id).first();
  if (exists) return id;
  await createArena(env, { id, name: kind.name, tc: kind.tc, rated: true, startsAt, minutes: kind.minutes, clubId: null }, null);
  return id;
}

async function createArena(env: Env, a: ArenaInit, createdBy: string | null) {
  await env.DB.prepare(
    "INSERT INTO tournaments (id, name, tc, rated, starts_at, minutes, status, created_by, club_id, created_at) VALUES (?, ?, ?, ?, ?, ?, 'upcoming', ?, ?, ?)",
  )
    .bind(a.id, a.name, a.tc, a.rated ? 1 : 0, a.startsAt, a.minutes, createdBy, a.clubId, Date.now())
    .run();
  let ok = false;
  try {
    const res = await env.ARENA.get(env.ARENA.idFromName(a.id)).fetch("https://arena/init", { method: "POST", body: JSON.stringify(a) });
    await res.body?.cancel();
    ok = res.ok || res.status === 409;
  } catch (e) {
    console.error("arena init", a.id, e);
  }
  if (!ok) {
    await env.DB.prepare("DELETE FROM tournaments WHERE id = ?").bind(a.id).run();
    fail(500, "Couldn't create the tournament.");
  }
}

/** Tell a tournament's Durable Object something; errors are logged, not thrown. */
async function tellArena(env: Env, id: string, path: string, body: unknown) {
  try {
    const res = await env.ARENA.get(env.ARENA.idFromName(id)).fetch("https://arena" + path, { method: "POST", body: JSON.stringify(body) });
    await res.body?.cancel();
  } catch (e) {
    console.error("arena", path, id, e);
  }
}

export function registerCommunity(route: Route) {
  // ---------- leaderboards ----------

  route("GET", "/api/leaderboard", async (req, env, _p, url) => {
    const speed = url.searchParams.get("speed");
    const since = Date.now() - 90 * DAY;
    // Established ratings only, active in the last 90 days; nobody under fair-play review.
    const q = (s: string, n: number) =>
      env.DB.prepare(
        `SELECT u.username, r.rating, r.games FROM ratings r JOIN users u ON u.id = r.user_id
         WHERE r.speed = ? AND r.rd <= 110 AND r.updated_at > ? AND u.flagged = 0 AND u.disabled = 0
         ORDER BY r.rating DESC LIMIT ?`,
      ).bind(s, since, n);
    if (speed) {
      if (!(BOARD_SPEEDS as readonly string[]).includes(speed)) fail(400, "Unknown speed.");
      const rows = await q(speed, 100).all<{ username: string; rating: number; games: number }>();
      return json({ speed, players: rows.results.map((r) => ({ name: r.username, rating: Math.round(r.rating), games: r.games })) });
    }
    const res = await env.DB.batch(BOARD_SPEEDS.map((s) => q(s, 10)));
    return json({
      boards: BOARD_SPEEDS.map((s, i) => ({
        speed: s,
        players: (res[i].results as { username: string; rating: number; games: number }[]).map((r) => ({ name: r.username, rating: Math.round(r.rating), games: r.games })),
      })),
    });
  });

  // ---------- friends ----------

  route("GET", "/api/friends", async (req, env) => {
    const u = await requireUser(env, req);
    const q = (status: string, limit: number) =>
      env.DB.prepare(
        `SELECT f.status, f.requested_by, o.username, o.seen_at FROM friendships f
         JOIN users o ON o.id = CASE WHEN f.user_a = ?1 THEN f.user_b ELSE f.user_a END
         WHERE (f.user_a = ?1 OR f.user_b = ?1) AND f.status = '${status}' AND o.disabled = 0
         ORDER BY ${status === "accepted" ? "o.seen_at DESC" : "f.created_at DESC"} LIMIT ${limit}`,
      ).bind(u.id);
    const [accepted, pending] = await env.DB.batch<{ status: string; requested_by: string; username: string; seen_at: number }>([q("accepted", 500), q("pending", 200)]);
    const now = Date.now();
    const out = { friends: [] as { name: string; seenAt: number; online: boolean }[], incoming: [] as string[], outgoing: [] as string[] };
    for (const r of [...accepted.results, ...pending.results]) {
      if (r.status === "accepted") out.friends.push({ name: r.username, seenAt: r.seen_at, online: now - r.seen_at < ONLINE_MS });
      else if (r.requested_by === u.id) out.outgoing.push(r.username);
      else out.incoming.push(r.username);
    }
    return json(out);
  });

  route("POST", "/api/users/:name/friend", async (req, env, p) => {
    const u = await requireUser(env, req);
    await throttle(env, "friend:" + u.id, 60, DAY);
    const other = await userByName(env, p.name);
    if (other.id === u.id) fail(400, "You can't add yourself.");
    const blocked = await env.DB.prepare(
      "SELECT 1 FROM blocks WHERE (blocker_id = ?1 AND blocked_id = ?2) OR (blocker_id = ?2 AND blocked_id = ?1)",
    )
      .bind(u.id, other.id)
      .first();
    // A block on either side looks like a sent request (which never arrives),
    // so nobody can find out who has blocked them.
    if (blocked) return json({ status: "outgoing" });
    const [a, b] = pairKey(u.id, other.id);
    // Their request to me becomes a friendship.
    const acc = await env.DB.prepare("UPDATE friendships SET status = 'accepted' WHERE user_a = ? AND user_b = ? AND status = 'pending' AND requested_by = ?")
      .bind(a, b, other.id)
      .run();
    if (acc.meta.changes) return json({ status: "friends" });
    if ((await friendStatus(env, u.id, other.id)) === "none") {
      // Only my friends and my own requests count toward my limit.
      const count = await env.DB.prepare(
        "SELECT COUNT(*) AS n FROM friendships WHERE (user_a = ?1 OR user_b = ?1) AND (status = 'accepted' OR requested_by = ?1)",
      )
        .bind(u.id)
        .first<{ n: number }>();
      if ((count?.n ?? 0) >= 500) fail(400, "You have 500 friends and requests already.");
      await env.DB.prepare("INSERT OR IGNORE INTO friendships (user_a, user_b, requested_by, status, created_at) VALUES (?, ?, ?, 'pending', ?)")
        .bind(a, b, u.id, Date.now())
        .run();
      // Both asked at once: theirs got in first, so accept it.
      await env.DB.prepare("UPDATE friendships SET status = 'accepted' WHERE user_a = ? AND user_b = ? AND status = 'pending' AND requested_by = ?").bind(a, b, other.id).run();
    }
    return json({ status: await friendStatus(env, u.id, other.id) });
  });

  route("DELETE", "/api/users/:name/friend", async (req, env, p) => {
    const u = await requireUser(env, req);
    const other = await userByName(env, p.name);
    const [a, b] = pairKey(u.id, other.id);
    await env.DB.prepare("DELETE FROM friendships WHERE user_a = ? AND user_b = ?").bind(a, b).run();
    return json({ status: "none" });
  });

  // ---------- clubs ----------

  route("GET", "/api/clubs", async (req, env, _p, url) => {
    const q = (url.searchParams.get("q") ?? "").trim().toLowerCase().slice(0, 40);
    const viewer = await currentUser(env, req);
    const rows = await env.DB.prepare(
      `SELECT slug, name, description, members FROM clubs ${q ? "WHERE lower(name) LIKE ?1 ESCAPE '\\'" : ""} ORDER BY members DESC, created_at LIMIT 50`,
    )
      .bind(...(q ? ["%" + q.replace(/[\\%_]/g, (c) => "\\" + c) + "%"] : []))
      .all<{ slug: string; name: string; description: string; members: number }>();
    const mine = viewer
      ? (
          await env.DB.prepare("SELECT c.slug, c.name, c.members, m.role FROM club_members m JOIN clubs c ON c.id = m.club_id WHERE m.user_id = ? ORDER BY c.name")
            .bind(viewer.id)
            .all<{ slug: string; name: string; members: number; role: string }>()
        ).results
      : [];
    return json({ clubs: rows.results, mine });
  });

  route("POST", "/api/clubs", async (req, env) => {
    const u = await requireUser(env, req);
    await throttle(env, "club-create:" + u.id, 5, DAY);
    const b = await body<{ name?: unknown; description?: unknown }>(req);
    const name = cleanName(b.name, "Club name");
    const description = cleanText(b.description, "Description", 400);
    const owned = await env.DB.prepare("SELECT COUNT(*) AS n FROM clubs WHERE owner_id = ?").bind(u.id).first<{ n: number }>();
    if ((owned?.n ?? 0) >= 3) fail(400, "You can run up to 3 clubs.");
    let slug = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) || "club";
    if (await env.DB.prepare("SELECT 1 FROM clubs WHERE slug = ?").bind(slug).first()) slug = `${slug}-${Math.random().toString(36).slice(2, 7).padEnd(5, "0")}`;
    const id = randomId(9);
    const now = Date.now();
    try {
      await env.DB.batch([
        env.DB.prepare("INSERT INTO clubs (id, slug, name, description, owner_id, members, created_at) VALUES (?, ?, ?, ?, ?, 1, ?)").bind(id, slug, name, description, u.id, now),
        env.DB.prepare("INSERT INTO club_members (club_id, user_id, role, joined_at) VALUES (?, ?, 'owner', ?)").bind(id, u.id, now),
      ]);
    } catch (e) {
      if (/UNIQUE/i.test(String((e as Error)?.message))) fail(409, "A club with that name was just made. Try again.");
      throw e;
    }
    return json({ slug }, { status: 201 });
  });

  async function clubBySlug(env: Env, slug: string) {
    const c = await env.DB.prepare("SELECT id, slug, name, description, owner_id, members, created_at FROM clubs WHERE slug = ?")
      .bind(decodeParam(slug).toLowerCase())
      .first<{ id: string; slug: string; name: string; description: string; owner_id: string; members: number; created_at: number }>();
    if (!c) fail(404, "No such club.");
    return c;
  }
  async function roleIn(env: Env, clubId: string, userId: string) {
    const m = await env.DB.prepare("SELECT role FROM club_members WHERE club_id = ? AND user_id = ?").bind(clubId, userId).first<{ role: string }>();
    return m?.role ?? null;
  }

  route("GET", "/api/clubs/:slug", async (req, env, p) => {
    const c = await clubBySlug(env, p.slug);
    const viewer = await currentUser(env, req);
    const [members, tournaments] = await env.DB.batch([
      env.DB.prepare(
        `SELECT u.username, m.role, u.seen_at FROM club_members m JOIN users u ON u.id = m.user_id
         WHERE m.club_id = ? AND u.disabled = 0 ORDER BY m.role = 'owner' DESC, u.seen_at DESC LIMIT 200`,
      ).bind(c.id),
      env.DB.prepare("SELECT id, name, tc, starts_at, minutes, status, players, winner FROM tournaments WHERE club_id = ? ORDER BY starts_at DESC LIMIT 20").bind(c.id),
    ]);
    const now = Date.now();
    return json({
      club: { slug: c.slug, name: c.name, description: c.description, members: c.members, createdAt: c.created_at },
      role: viewer ? await roleIn(env, c.id, viewer.id) : null,
      members: (members.results as { username: string; role: string; seen_at: number }[]).map((m) => ({ name: m.username, role: m.role, online: now - m.seen_at < ONLINE_MS })),
      tournaments: (tournaments.results as Record<string, unknown>[]).map(tournamentOut),
    });
  });

  route("PATCH", "/api/clubs/:slug", async (req, env, p) => {
    const u = await requireUser(env, req);
    const c = await clubBySlug(env, p.slug);
    if (c.owner_id !== u.id) fail(403, "Only the club's owner can change it.");
    const b = await body<{ description?: unknown }>(req);
    await env.DB.prepare("UPDATE clubs SET description = ? WHERE id = ?").bind(cleanText(b.description, "Description", 400), c.id).run();
    return json({ ok: true });
  });

  route("DELETE", "/api/clubs/:slug", async (req, env, p) => {
    const u = await requireUser(env, req);
    const c = await clubBySlug(env, p.slug);
    if (c.owner_id !== u.id) fail(403, "Only the club's owner can close it.");
    const open = await env.DB.prepare("SELECT id FROM tournaments WHERE club_id = ? AND status != 'finished'").bind(c.id).all<{ id: string }>();
    await Promise.all(open.results.map((t) => tellArena(env, t.id, "/cancel", {})));
    await env.DB.prepare("DELETE FROM clubs WHERE id = ?").bind(c.id).run();
    return json({ ok: true });
  });

  route("POST", "/api/clubs/:slug/join", async (req, env, p) => {
    const u = await requireUser(env, req);
    await throttle(env, "club-join:" + u.id, 30, DAY);
    const c = await clubBySlug(env, p.slug);
    const joined = await env.DB.prepare("SELECT COUNT(*) AS n FROM club_members WHERE user_id = ?").bind(u.id).first<{ n: number }>();
    if ((joined?.n ?? 0) >= 50) fail(400, "You're in 50 clubs already.");
    const r = await env.DB.prepare("INSERT OR IGNORE INTO club_members (club_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)").bind(c.id, u.id, Date.now()).run();
    if (r.meta.changes) await env.DB.prepare("UPDATE clubs SET members = (SELECT COUNT(*) FROM club_members WHERE club_id = ?1) WHERE id = ?1").bind(c.id).run();
    return json({ role: (await roleIn(env, c.id, u.id)) ?? "member" });
  });

  route("DELETE", "/api/clubs/:slug/members/:name", async (req, env, p) => {
    const u = await requireUser(env, req);
    const c = await clubBySlug(env, p.slug);
    const target = p.name === "me" ? { id: u.id } : await userByName(env, p.name);
    if (target.id !== u.id && c.owner_id !== u.id) fail(403, "Only the club's owner can remove members.");
    if (target.id === c.owner_id) fail(400, "The owner can't leave; close the club instead.");
    await env.DB.batch([
      env.DB.prepare("DELETE FROM club_members WHERE club_id = ? AND user_id = ?").bind(c.id, target.id),
      env.DB.prepare("UPDATE clubs SET members = (SELECT COUNT(*) FROM club_members WHERE club_id = ?1) WHERE id = ?1").bind(c.id),
    ]);
    // Out of the club means out of its tournaments.
    const open = await env.DB.prepare("SELECT id FROM tournaments WHERE club_id = ? AND status != 'finished'").bind(c.id).all<{ id: string }>();
    await Promise.all(open.results.map((t) => tellArena(env, t.id, "/withdraw", { userId: target.id })));
    return json({ ok: true });
  });

  // ---------- tournaments ----------

  function tournamentOut(t: Record<string, unknown>) {
    return {
      id: t.id as string,
      name: t.name as string,
      tc: t.tc as string,
      startsAt: t.starts_at as number,
      minutes: t.minutes as number,
      status: t.status as string,
      players: t.players as number,
      winner: (t.winner as string | null) ?? null,
    };
  }

  route("GET", "/api/tournaments", async (req, env) => {
    // Make sure the next site arena exists even if the hourly job hasn't run yet.
    const now = Date.now();
    const soon = await env.DB.prepare("SELECT 1 FROM tournaments WHERE club_id IS NULL AND created_by IS NULL AND starts_at > ?").bind(now).first();
    if (!soon) await scheduleSiteArena(env, now).catch((e) => console.error("site arena", e));
    const [live, finished] = await env.DB.batch([
      env.DB.prepare(
        "SELECT id, name, tc, starts_at, minutes, status, players, winner FROM tournaments WHERE club_id IS NULL AND status != 'finished' AND starts_at + minutes * 60000 > ? ORDER BY starts_at LIMIT 30",
      ).bind(now),
      env.DB.prepare(
        "SELECT id, name, tc, starts_at, minutes, status, players, winner FROM tournaments WHERE club_id IS NULL AND (status = 'finished' OR starts_at + minutes * 60000 <= ?) AND players > 0 ORDER BY starts_at DESC LIMIT 20",
      ).bind(now),
    ]);
    return json({ live: (live.results as Record<string, unknown>[]).map(tournamentOut), finished: (finished.results as Record<string, unknown>[]).map(tournamentOut) });
  });

  route("POST", "/api/tournaments", async (req, env) => {
    const u = await requireUser(env, req);
    await throttle(env, "tourney-create:" + u.id, 5, DAY);
    const b = await body<{ name?: unknown; tc?: unknown; minutes?: unknown; startsIn?: unknown; club?: unknown; rated?: unknown }>(req);
    const name = cleanName(b.name, "Tournament name");
    const tc = typeof b.tc === "string" && ONLINE_TCS.includes(b.tc) ? b.tc : fail(400, "Pick a time control.");
    const minutes = Number(b.minutes);
    if (![20, 30, 45, 60, 90, 120].includes(minutes)) fail(400, "Pick a length.");
    const startsIn = Number(b.startsIn);
    // Starting at once is for local timing tests only.
    if (![2, 5, 10, 15, 30, 60].includes(startsIn) && !(env.FAST_TIMEOUTS === "1" && startsIn === 0)) fail(400, "Pick a start time.");
    let clubId: string | null = null;
    if (b.club !== undefined && b.club !== null && b.club !== "") {
      const c = await clubBySlug(env, str(b.club, "Club", 40));
      if (c.owner_id !== u.id) fail(403, "Only the club's owner can create its tournaments.");
      clubId = c.id;
    }
    const upcoming = await env.DB.prepare("SELECT COUNT(*) AS n FROM tournaments WHERE created_by = ? AND status != 'finished' AND starts_at + minutes * 60000 > ?")
      .bind(u.id, Date.now())
      .first<{ n: number }>();
    if ((upcoming?.n ?? 0) >= 2) fail(400, "You already have 2 tournaments coming up.");
    const id = randomId(6).replace(/[^A-Za-z0-9]/g, "x");
    await createArena(env, { id, name, tc, rated: b.rated !== false, startsAt: Date.now() + startsIn * 60_000, minutes, clubId }, u.id);
    return json({ id }, { status: 201 });
  });

  async function tournamentRow(env: Env, id: string) {
    const t = await env.DB.prepare("SELECT id, tc, club_id, created_by FROM tournaments WHERE id = ?")
      .bind(decodeParam(id))
      .first<{ id: string; tc: string; club_id: string | null; created_by: string | null }>();
    if (!t) fail(404, "No such tournament.");
    return t;
  }
  const arena = (env: Env, id: string) => env.ARENA.get(env.ARENA.idFromName(id));

  route("GET", "/api/tournaments/:id", async (req, env, p) => {
    const t = await tournamentRow(env, p.id);
    const viewer = await currentUser(env, req);
    let club = null;
    let canJoin = !!viewer;
    if (t.club_id) {
      club = await env.DB.prepare("SELECT slug, name FROM clubs WHERE id = ?").bind(t.club_id).first<{ slug: string; name: string }>();
      canJoin = !!viewer && !!(await roleIn(env, t.club_id, viewer.id));
    }
    // Viewing the page checks the player in for pairing, if they may play.
    const res = await arena(env, t.id).fetch("https://arena/state", { method: "POST", body: JSON.stringify({ userId: viewer?.id ?? null, checkIn: canJoin }) });
    if (!res.ok) {
      await res.body?.cancel();
      fail(404, "No such tournament.");
    }
    const state = (await res.json()) as Record<string, unknown>;
    return json({ ...state, club, canJoin });
  });

  route("POST", "/api/tournaments/:id/join", async (req, env, p) => {
    const u = await requireUser(env, req);
    await throttle(env, "tourney-join:" + u.id, 60, 3_600_000);
    const t = await tournamentRow(env, p.id);
    if (t.club_id && !(await roleIn(env, t.club_id, u.id))) fail(403, "This tournament is for club members.");
    const player = await playerRef(env, { id: u.id, username: u.username }, speedOf(parseTcKey(t.tc)!));
    // Players under fair-play review are only paired with each other.
    const res = await arena(env, t.id).fetch("https://arena/join", { method: "POST", body: JSON.stringify({ player, flagged: !!u.flagged }) });
    if (!res.ok) {
      const err = (await res.json().catch(() => null)) as { error?: string } | null;
      fail(res.status === 404 ? 404 : 409, err?.error ?? "Couldn't join.");
    }
    return json({ ok: true });
  });

  route("POST", "/api/tournaments/:id/withdraw", async (req, env, p) => {
    const u = await requireUser(env, req);
    const t = await tournamentRow(env, p.id);
    await tellArena(env, t.id, "/withdraw", { userId: u.id });
    return json({ ok: true });
  });
}
