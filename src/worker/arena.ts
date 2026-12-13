// One arena tournament: a Durable Object that keeps the standings and pairs
// players for as long as the tournament runs. Players who are on the
// tournament page (it checks in every few seconds) and not in a game are
// paired with someone near them in the standings. A win scores 2, a draw 1,
// a loss 0. Games are ordinary GameRooms that report their result back here.
import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env";
import { parseTcKey, type PlayerRef } from "../shared/protocol";
import type { InitBody } from "./gameroom";
import { playerRef } from "./ratings";
import { speedOf } from "../shared/clock";

/** A player counts as waiting for a pairing only while their page checks in. */
const ACTIVE_MS = 12_000;
const PAIR_EVERY_MS = 4000;
/** Games shorter than this many plies score nothing (no quick-resign farming). */
const MIN_PLIES = 4;
/** The same two players are paired again only after both have waited this long. */
const REMATCH_WAIT_MS = 15_000;
/** No new games this close to the end: they couldn't finish in time. */
const LAST_PAIRING_MS = 30_000;

export interface ArenaInit {
  id: string;
  name: string;
  tc: string;
  rated: boolean;
  startsAt: number;
  minutes: number;
  clubId: string | null;
}

interface Entrant {
  id: string;
  name: string;
  rating: number;
  flagged: boolean;
  score: number;
  results: ("W" | "D" | "L")[];
  whites: number;
  lastOpp: string | null;
  lastEndAt: number;
  gameId: string | null;
  withdrawn: boolean;
}

interface Arena extends ArenaInit {
  endsAt: number;
  status: "upcoming" | "running" | "finished";
  /** the final standings are in D1 */
  finalized: boolean;
  players: Record<string, Entrant>;
  /** games this tournament paired that haven't reported a result yet */
  pending: Record<string, { white: string; black: string }>;
}

export interface Standing {
  rank: number;
  name: string;
  rating: number;
  score: number;
  results: string;
  playing: boolean;
  withdrawn: boolean;
}

export class ArenaRoom extends DurableObject<Env> {
  private a: Arena | null = null;
  /** Check-ins from tournament pages: memory only (pages check in every 3 s). */
  private seen = new Map<string, number>();
  private pairing = false;

  private async load() {
    if (!this.a) this.a = (await this.ctx.storage.get<Arena>("arena")) ?? null;
    return this.a;
  }
  private async save() {
    if (this.a) await this.ctx.storage.put("arena", this.a);
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const b = req.method === "POST" ? ((await req.json().catch(() => ({}))) as Record<string, unknown>) : {};
    if (url.pathname === "/init") return this.init(b as unknown as ArenaInit);
    const a = await this.load();
    if (!a) return Response.json({ error: "No such tournament." }, { status: 404 });
    // An alarm drives everything; make sure one is set (requests never pair).
    if (!a.finalized && (await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + 100);
    switch (url.pathname) {
      case "/state":
        return Response.json(this.state(typeof b.userId === "string" ? b.userId : null, b.checkIn === true));
      case "/join":
        return this.join(b.player as PlayerRef, b.flagged === true);
      case "/withdraw":
        return this.withdraw(String(b.userId));
      case "/result":
        return this.result(String(b.gameId), String(b.result), Number(b.plies) || 0);
      case "/cancel":
        return this.cancel();
    }
    return Response.json({ error: "Not found." }, { status: 404 });
  }

  private async init(i: ArenaInit): Promise<Response> {
    if (await this.load()) return new Response("exists", { status: 409 });
    this.a = { ...i, endsAt: i.startsAt + i.minutes * 60_000, status: "upcoming", finalized: false, players: {}, pending: {} };
    await this.save();
    await this.ctx.storage.setAlarm(i.startsAt);
    return new Response("ok");
  }

  private async join(p: PlayerRef, flagged: boolean): Promise<Response> {
    const a = this.a!;
    if (a.status === "finished") return Response.json({ error: "This tournament has finished." }, { status: 409 });
    const e = a.players[p.id];
    if (e) {
      e.withdrawn = false;
      e.flagged = flagged;
    } else {
      if (Object.keys(a.players).length >= 500) return Response.json({ error: "This tournament is full." }, { status: 409 });
      a.players[p.id] = { id: p.id, name: p.name, rating: p.rating, flagged, score: 0, results: [], whites: 0, lastOpp: null, lastEndAt: 0, gameId: null, withdrawn: false };
    }
    this.seen.set(p.id, Date.now());
    await this.save();
    await this.writeStandings([p.id]).catch((err) => console.error("arena join standings", a.id, err));
    return Response.json({ ok: true });
  }

  private async withdraw(userId: string): Promise<Response> {
    const e = this.a!.players[userId];
    if (e && !e.withdrawn) {
      e.withdrawn = true;
      this.seen.delete(userId);
      await this.save();
    }
    return Response.json({ ok: true });
  }

  /** The club was closed: stop everything. */
  private async cancel(): Promise<Response> {
    const a = this.a!;
    a.status = "finished";
    a.finalized = true;
    await this.save();
    await this.ctx.storage.deleteAlarm();
    return Response.json({ ok: true });
  }

  /** A paired game finished (or was aborted). Games paired before the end count even if they finish after it. */
  private async result(gameId: string, result: string, plies: number): Promise<Response> {
    const a = this.a!;
    const g = a.pending[gameId];
    if (!g) return Response.json({ ok: true }); // unknown or already counted
    delete a.pending[gameId];
    const w = a.players[g.white];
    const b = a.players[g.black];
    const now = Date.now();
    for (const e of [w, b]) {
      if (!e) continue;
      if (e.gameId === gameId) e.gameId = null;
      e.lastEndAt = now;
    }
    const counted = plies >= MIN_PLIES && (result === "1-0" || result === "0-1" || result === "1/2-1/2");
    if (w && b && counted) {
      const ws = result === "1-0" ? 2 : result === "1/2-1/2" ? 1 : 0;
      w.score += ws;
      b.score += 2 - ws;
      w.results.push(ws === 2 ? "W" : ws === 1 ? "D" : "L");
      b.results.push(ws === 0 ? "W" : ws === 1 ? "D" : "L");
    }
    if (counted && a.status === "finished") {
      // After the end: rewrite the final table (winner included) via the alarm.
      a.finalized = false;
      await this.save();
      await this.ctx.storage.setAlarm(Date.now() + 100);
      return Response.json({ ok: true });
    }
    await this.save();
    if (counted) await this.writeStandings([g.white, g.black]).catch((err) => console.error("arena result standings", a.id, err));
    return Response.json({ ok: true });
  }

  async alarm() {
    try {
      await this.load();
      await this.tick();
    } catch (e) {
      // Try again shortly rather than stopping the tournament.
      console.error("arena tick failed", this.a?.id, e);
      this.a = null; // reload from storage next time
      await this.ctx.storage.setAlarm(Date.now() + PAIR_EVERY_MS);
    }
  }

  /** Move the clock forward: start, pair, finish. Only the alarm calls this. */
  private async tick() {
    const a = this.a;
    if (!a) return;
    const now = Date.now();
    if (a.status === "upcoming" && now >= a.startsAt) {
      // D1 first: if it fails, the next tick tries again.
      await this.env.DB.prepare("UPDATE tournaments SET status = 'running' WHERE id = ?").bind(a.id).run();
      a.status = "running";
      await this.save();
    }
    if (a.status === "running" && now >= a.endsAt) {
      a.status = "finished";
      await this.save();
    }
    if (a.status === "finished") {
      if (!a.finalized) {
        await this.writeStandings(null, true); // throws on failure: retried by alarm()
        a.finalized = true;
        await this.save();
      }
      await this.ctx.storage.deleteAlarm();
      return;
    }
    if (a.status === "running") await this.pair();
    const next = a.status === "upcoming" ? a.startsAt : Math.min(a.endsAt, Date.now() + PAIR_EVERY_MS);
    await this.ctx.storage.setAlarm(next);
  }

  private async pair() {
    if (this.pairing) return;
    this.pairing = true;
    try {
      await this.pairOnce();
    } finally {
      this.pairing = false;
    }
  }

  private async pairOnce() {
    const a = this.a!;
    const now = Date.now();
    if (a.endsAt - now < LAST_PAIRING_MS) return;
    const ready = Object.values(a.players)
      .filter((e) => !e.withdrawn && !e.gameId && now - (this.seen.get(e.id) ?? 0) < ACTIVE_MS)
      .sort((x, y) => y.score - x.score || y.rating - x.rating);
    if (ready.length < 2) return;
    // Blocks between any two waiting players, in one query.
    const ids = JSON.stringify(ready.map((e) => e.id));
    const rows = await this.env.DB.prepare(
      "SELECT blocker_id, blocked_id FROM blocks WHERE blocker_id IN (SELECT value FROM json_each(?1)) AND blocked_id IN (SELECT value FROM json_each(?1))",
    )
      .bind(ids)
      .all<{ blocker_id: string; blocked_id: string }>();
    const blocked = new Set(rows.results.flatMap((r) => [`${r.blocker_id}|${r.blocked_id}`, `${r.blocked_id}|${r.blocker_id}`]));
    const tc = parseTcKey(a.tc)!;

    while (ready.length >= 2) {
      const first = ready.shift()!;
      if (first.gameId) continue;
      // Nearest in the standings who isn't blocked, is in the same fair-play
      // group, and preferably wasn't the last opponent.
      const ok = (e: Entrant) => !e.gameId && !blocked.has(`${first.id}|${e.id}`) && !!e.flagged === !!first.flagged;
      let i = ready.findIndex((e) => ok(e) && e.id !== first.lastOpp && first.id !== e.lastOpp);
      if (i < 0) i = ready.findIndex((e) => ok(e) && now - (e.lastEndAt ?? 0) > REMATCH_WAIT_MS && now - (first.lastEndAt ?? 0) > REMATCH_WAIT_MS);
      if (i < 0) continue; // nobody suitable now; the others may still pair
      const second = ready.splice(i, 1)[0];
      const id = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
      // Reserve both before awaiting anything.
      first.gameId = second.gameId = id;
      try {
        const [white, black] = first.whites <= second.whites ? [first, second] : [second, first];
        const [wRef, bRef] = await Promise.all([
          playerRef(this.env, { id: white.id, username: white.name }, speedOf(tc)),
          playerRef(this.env, { id: black.id, username: black.name }, speedOf(tc)),
        ]);
        const body: InitBody = { id, white: wRef, black: bRef, tc, rated: a.rated, tournamentId: a.id };
        const res = await this.env.GAME_ROOM.get(this.env.GAME_ROOM.idFromName(id)).fetch("https://room/init", { method: "POST", body: JSON.stringify(body) });
        if (!res.ok) throw new Error(`room init ${res.status}`);
        white.rating = wRef.rating;
        black.rating = bRef.rating;
        white.whites++;
        white.lastOpp = black.id;
        black.lastOpp = white.id;
        a.pending[id] = { white: white.id, black: black.id };
        await this.save(); // each game is stored as soon as it exists
      } catch (e) {
        console.error("arena pairing failed", a.id, e);
        first.gameId = second.gameId = null;
      }
    }
  }

  private ranked(): Entrant[] {
    return Object.values(this.a!.players).sort((x, y) => y.score - x.score || y.results.length - x.results.length || y.rating - x.rating);
  }

  private state(userId: string | null, checkIn: boolean) {
    const a = this.a!;
    const me = userId ? a.players[userId] : undefined;
    // Only an allowed player's open page makes them available for pairing.
    if (me && checkIn && !me.withdrawn && a.status !== "finished") this.seen.set(me.id, Date.now());
    const ranked = this.ranked();
    return {
      id: a.id,
      name: a.name,
      tc: a.tc,
      rated: a.rated,
      startsAt: a.startsAt,
      endsAt: a.endsAt,
      status: a.status,
      clubId: a.clubId,
      standings: ranked.slice(0, 200).map((e, i) => ({
        rank: i + 1,
        name: e.name,
        rating: e.rating,
        score: e.score,
        results: e.results.join(""),
        playing: !!e.gameId,
        withdrawn: e.withdrawn,
      })),
      players: ranked.length,
      you: me ? { joined: !me.withdrawn, gameId: me.gameId, score: me.score, rank: ranked.indexOf(me) + 1 } : null,
      now: Date.now(),
    };
  }

  // (Arenas stored before these fields existed read them as undefined.)
  /** Copy standings to D1 (some players, or everyone with `final`). Throws on failure. */
  private async writeStandings(only: string[] | null, final = false) {
    const a = this.a!;
    const ranked = this.ranked();
    const rankOf = new Map(ranked.map((e, i) => [e.id, i + 1]));
    const list = only ? only.map((id) => a.players[id]).filter(Boolean) : ranked.slice(0, 500);
    const stmts = list.map((e) =>
      this.env.DB.prepare(
        `INSERT INTO tournament_players (tournament_id, user_id, username, rating, score, games, rank)
         SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7 WHERE EXISTS (SELECT 1 FROM users WHERE id = ?2)
         ON CONFLICT (tournament_id, user_id) DO UPDATE SET score = ?5, games = ?6, rank = ?7`,
      ).bind(a.id, e.id, e.name, e.rating, e.score, e.results.length, rankOf.get(e.id) ?? null),
    );
    const top = ranked[0];
    stmts.push(
      final
        ? this.env.DB.prepare("UPDATE tournaments SET players = ?, status = 'finished', winner = ? WHERE id = ?").bind(
            ranked.length,
            top && top.results.length ? top.name : null,
            a.id,
          )
        : this.env.DB.prepare("UPDATE tournaments SET players = ? WHERE id = ?").bind(ranked.length, a.id),
    );
    await this.env.DB.batch(stmts);
  }
}
