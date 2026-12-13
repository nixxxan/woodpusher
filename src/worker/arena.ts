// One arena tournament: a Durable Object that keeps the standings and pairs
// players for as long as the tournament runs. Players who are on the
// tournament page and not in a game are paired with someone near them in
// the standings. A win scores 2, a draw 1, a loss 0. Games are ordinary
// GameRooms that report their result back here.
import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env";
import { parseTcKey, type PlayerRef } from "../shared/protocol";
import type { InitBody } from "./gameroom";
import { playerRef } from "./ratings";
import { speedOf } from "../shared/clock";

/** A player counts as waiting for a pairing only while their page checks in. */
const ACTIVE_MS = 12_000;
const PAIR_EVERY_MS = 4000;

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
  score: number;
  results: ("W" | "D" | "L")[];
  whites: number;
  lastOpp: string | null;
  seenAt: number;
  gameId: string | null;
  withdrawn: boolean;
}

interface Arena extends ArenaInit {
  endsAt: number;
  status: "upcoming" | "running" | "finished";
  players: Record<string, Entrant>;
  /** games this tournament paired that haven't reported a result yet */
  pending: Record<string, { white: string; black: string }>;
  /** players are told about a new game once */
  dirty: boolean;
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

  private async load() {
    if (!this.a) this.a = (await this.ctx.storage.get<Arena>("arena")) ?? null;
    return this.a;
  }
  private async save() {
    if (this.a) await this.ctx.storage.put("arena", this.a);
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const b = req.method === "POST" ? ((await req.json()) as Record<string, unknown>) : {};
    if (url.pathname === "/init") return this.init(b as unknown as ArenaInit);
    const a = await this.load();
    if (!a) return new Response("no tournament", { status: 404 });
    await this.tick(); // catch up if an alarm was missed
    switch (url.pathname) {
      case "/state":
        return Response.json(this.state(b.userId as string | null));
      case "/join":
        return this.join(b.player as PlayerRef);
      case "/withdraw":
        return this.withdraw(b.userId as string);
      case "/result":
        return this.result(b.gameId as string, b.result as string);
    }
    return new Response("not found", { status: 404 });
  }

  private async init(i: ArenaInit): Promise<Response> {
    if (await this.load()) return new Response("exists", { status: 409 });
    this.a = { ...i, endsAt: i.startsAt + i.minutes * 60_000, status: "upcoming", players: {}, pending: {}, dirty: false };
    await this.save();
    await this.ctx.storage.setAlarm(i.startsAt);
    return new Response("ok");
  }

  private async join(p: PlayerRef): Promise<Response> {
    const a = this.a!;
    if (a.status === "finished") return Response.json({ error: "This tournament has finished." }, { status: 409 });
    const e = a.players[p.id];
    if (e) {
      e.withdrawn = false;
      e.seenAt = Date.now();
    } else {
      if (Object.keys(a.players).length >= 500) return Response.json({ error: "This tournament is full." }, { status: 409 });
      a.players[p.id] = { id: p.id, name: p.name, rating: p.rating, score: 0, results: [], whites: 0, lastOpp: null, seenAt: Date.now(), gameId: null, withdrawn: false };
    }
    await this.save();
    await this.writeStandings();
    return Response.json({ ok: true });
  }

  private async withdraw(userId: string): Promise<Response> {
    const e = this.a!.players[userId];
    if (e) {
      e.withdrawn = true;
      await this.save();
    }
    return Response.json({ ok: true });
  }

  /** A paired game finished (or was aborted). */
  private async result(gameId: string, result: string): Promise<Response> {
    const a = this.a!;
    const g = a.pending[gameId];
    if (!g) return Response.json({ ok: true }); // already counted
    delete a.pending[gameId];
    const w = a.players[g.white];
    const b = a.players[g.black];
    for (const e of [w, b]) if (e && e.gameId === gameId) e.gameId = null;
    if (w && b && (result === "1-0" || result === "0-1" || result === "1/2-1/2")) {
      const ws = result === "1-0" ? 2 : result === "1/2-1/2" ? 1 : 0;
      w.score += ws;
      b.score += 2 - ws;
      w.results.push(ws === 2 ? "W" : ws === 1 ? "D" : "L");
      b.results.push(ws === 0 ? "W" : ws === 1 ? "D" : "L");
    }
    // Back on the page: count them as present so they're paired again soon.
    const now = Date.now();
    if (w) w.seenAt = now;
    if (b) b.seenAt = now;
    await this.save();
    await this.writeStandings();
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
      if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + PAIR_EVERY_MS);
    }
  }

  /** Move the clock forward: start, pair, finish. */
  private async tick() {
    const a = this.a;
    if (!a || a.status === "finished") return;
    const now = Date.now();
    if (a.status === "upcoming" && now >= a.startsAt) {
      a.status = "running";
      await this.save();
      await this.env.DB.prepare("UPDATE tournaments SET status = 'running' WHERE id = ?").bind(a.id).run();
    }
    if (a.status === "running" && now >= a.endsAt) {
      a.status = "finished";
      await this.save();
      await this.writeStandings(true);
      await this.ctx.storage.deleteAlarm();
      return;
    }
    if (a.status === "running") {
      await this.pair();
      const next = Math.min(a.endsAt, now + PAIR_EVERY_MS);
      if ((await this.ctx.storage.getAlarm()) !== next) await this.ctx.storage.setAlarm(next);
    }
  }

  private async pair() {
    const a = this.a!;
    const now = Date.now();
    // No new games in the last 30 seconds: they couldn't finish in time.
    if (a.endsAt - now < 30_000) return;
    const ready = Object.values(a.players)
      .filter((e) => !e.withdrawn && !e.gameId && now - e.seenAt < ACTIVE_MS)
      .sort((x, y) => y.score - x.score || y.rating - x.rating);
    while (ready.length >= 2) {
      const first = ready.shift()!;
      // Nearest in the standings, but not the same opponent twice in a row if avoidable.
      let i = ready.findIndex((e) => e.id !== first.lastOpp && first.id !== e.lastOpp);
      if (i < 0) i = 0;
      const second = ready.splice(i, 1)[0];
      const [white, black] = first.whites <= second.whites ? [first, second] : [second, first];
      const blocked = await this.env.DB.prepare(
        "SELECT 1 FROM blocks WHERE (blocker_id = ?1 AND blocked_id = ?2) OR (blocker_id = ?2 AND blocked_id = ?1)",
      )
        .bind(white.id, black.id)
        .first();
      if (blocked) continue;
      const id = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
      const tc = parseTcKey(a.tc)!;
      const [wRef, bRef] = await Promise.all([
        playerRef(this.env, { id: white.id, username: white.name }, speedOf(tc)),
        playerRef(this.env, { id: black.id, username: black.name }, speedOf(tc)),
      ]);
      white.rating = wRef.rating;
      black.rating = bRef.rating;
      const body: InitBody = {
        id,
        white: wRef,
        black: bRef,
        tc,
        rated: a.rated,
        tournamentId: a.id,
      };
      const res = await this.env.GAME_ROOM.get(this.env.GAME_ROOM.idFromName(id))
        .fetch("https://room/init", { method: "POST", body: JSON.stringify(body) })
        .catch(() => null);
      if (!res?.ok) continue;
      white.gameId = black.gameId = id;
      white.whites++;
      white.lastOpp = black.id;
      black.lastOpp = white.id;
      a.pending[id] = { white: white.id, black: black.id };
    }
    await this.save();
  }

  private standings(): Standing[] {
    const list = Object.values(this.a!.players).sort((x, y) => y.score - x.score || y.results.length - x.results.length || y.rating - x.rating);
    return list.map((e, i) => ({
      rank: i + 1,
      name: e.name,
      rating: e.rating,
      score: e.score,
      results: e.results.join(""),
      playing: !!e.gameId,
      withdrawn: e.withdrawn,
    }));
  }

  private state(userId: string | null) {
    const a = this.a!;
    const me = userId ? a.players[userId] : undefined;
    if (me && !me.withdrawn && a.status !== "finished") me.seenAt = Date.now(); // checked in: available for pairing
    return {
      id: a.id,
      name: a.name,
      tc: a.tc,
      rated: a.rated,
      startsAt: a.startsAt,
      endsAt: a.endsAt,
      status: a.status,
      clubId: a.clubId,
      standings: this.standings().slice(0, 200),
      players: Object.keys(a.players).length,
      you: me ? { joined: !me.withdrawn, gameId: me.gameId, score: me.score, rank: this.standings().findIndex((s) => s.name === me.name) + 1 } : null,
      now: Date.now(),
    };
  }

  /** Copy the standings to D1 for lists, profiles and the finished table. */
  private async writeStandings(final = false) {
    const a = this.a!;
    const st = Object.values(a.players).sort((x, y) => y.score - x.score || y.results.length - x.results.length || y.rating - x.rating);
    const stmts = st.slice(0, 500).map((e, i) =>
      this.env.DB.prepare(
        `INSERT INTO tournament_players (tournament_id, user_id, username, rating, score, games, rank) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT (tournament_id, user_id) DO UPDATE SET score = ?5, games = ?6, rank = ?7`,
      ).bind(a.id, e.id, e.name, e.rating, e.score, e.results.length, i + 1),
    );
    stmts.push(
      this.env.DB.prepare("UPDATE tournaments SET players = ?, status = ?, winner = ? WHERE id = ?").bind(
        st.length,
        a.status,
        final && st[0] && st[0].results.length ? st[0].name : null,
        a.id,
      ),
    );
    try {
      await this.env.DB.batch(stmts);
    } catch (e) {
      console.error("arena standings write failed", a.id, e);
    }
  }
}
