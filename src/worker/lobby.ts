// Matchmaking: one Durable Object holds everyone who is looking for a game.
// Seekers are paired by time control and rated/casual, closest rating
// first, with the acceptable gap widening the longer they wait.
import { DurableObject } from "cloudflare:workers";
import type { Env } from "./env";
import { speedOf } from "../shared/clock";
import { parseTcKey, ONLINE_TCS, type LobbyClientMsg, type LobbyServerMsg, type PlayerRef } from "../shared/protocol";
import { playerRef } from "./ratings";
import type { InitBody } from "./gameroom";

interface Seek {
  userId: string;
  name: string;
  flagged: boolean;
  tc: string | null;
  rated: boolean;
  since: number;
  player: PlayerRef | null;
}

/** Rating gap allowed after waiting `ms`: 150, growing 50 per second, up to 800. */
export function ratingWindow(ms: number): number {
  return Math.min(800, 150 + 50 * Math.floor(ms / 1000));
}

export class Lobby extends DurableObject<Env> {
  async fetch(req: Request): Promise<Response> {
    if (req.headers.get("Upgrade") !== "websocket") return new Response("expected websocket", { status: 426 });
    const userId = req.headers.get("X-User-Id");
    const name = req.headers.get("X-User-Name");
    if (!userId || !name) return new Response("login required", { status: 401 });
    // One seek per account: a new tab replaces the old one.
    for (const ws of this.ctx.getWebSockets(userId)) ws.close(4000, "replaced");
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server, [userId]);
    const seek: Seek = { userId, name, flagged: req.headers.get("X-Flagged") === "1", tc: null, rated: true, since: 0, player: null };
    server.serializeAttachment(seek);
    this.send(server, { t: "counts", seeking: this.counts() });
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    if (typeof raw !== "string" || raw.length > 500) return;
    let msg: LobbyClientMsg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    const seek = ws.deserializeAttachment() as Seek;
    if (msg.t === "ping") return this.send(ws, { t: "pong" });
    if (msg.t === "cancel") {
      seek.tc = null;
      ws.serializeAttachment(seek);
      return this.broadcastCounts();
    }
    if (msg.t === "seek") {
      const tc = parseTcKey(msg.tc);
      if (!tc || !ONLINE_TCS.includes(msg.tc)) return this.send(ws, { t: "error", message: "Unknown time control." });
      seek.tc = msg.tc;
      seek.rated = !!msg.rated;
      seek.since = Date.now();
      seek.player = await playerRef(this.env, { id: seek.userId, username: seek.name }, speedOf(tc));
      ws.serializeAttachment(seek);
      this.send(ws, { t: "seeking", tc: msg.tc, rated: seek.rated });
      await this.pairAll();
      this.broadcastCounts();
    }
  }

  async webSocketClose() {
    this.broadcastCounts();
  }
  async webSocketError() {
    this.broadcastCounts();
  }

  async alarm() {
    await this.pairAll();
    this.broadcastCounts();
  }

  /** Pair everyone who can be paired now; re-check every 2 s while anyone waits. */
  private async pairAll() {
    const now = Date.now();
    const open = this.ctx
      .getWebSockets()
      .map((ws) => ({ ws, s: ws.deserializeAttachment() as Seek }))
      .filter((x) => x.s.tc && x.s.player && x.ws.readyState === WebSocket.OPEN)
      .sort((a, b) => a.s.since - b.s.since);
    const taken = new Set<WebSocket>();
    for (const a of open) {
      if (taken.has(a.ws)) continue;
      let best: (typeof open)[number] | null = null;
      let bestGap = Infinity;
      for (const b of open) {
        if (b === a || taken.has(b.ws) || b.s.userId === a.s.userId) continue;
        if (b.s.tc !== a.s.tc || b.s.rated !== a.s.rated) continue;
        const gap = Math.abs(a.s.player!.rating - b.s.player!.rating);
        const allowed = Math.min(ratingWindow(now - a.s.since), ratingWindow(now - b.s.since));
        if (gap > allowed) continue;
        // Accounts under fair-play review are matched with each other first.
        const penalty = a.s.flagged !== b.s.flagged ? 400 : 0;
        if (gap + penalty < bestGap && !(await this.blocked(a.s.userId, b.s.userId))) {
          best = b;
          bestGap = gap + penalty;
        }
      }
      if (best) {
        taken.add(a.ws);
        taken.add(best.ws);
        await this.startGame(a, best);
      }
    }
    const waiting = open.filter((x) => !taken.has(x.ws)).length;
    if (waiting > 1) await this.ctx.storage.setAlarm(Date.now() + 2000);
  }

  private async blocked(a: string, b: string): Promise<boolean> {
    const r = await this.env.DB.prepare(
      "SELECT 1 FROM blocks WHERE (blocker_id = ?1 AND blocked_id = ?2) OR (blocker_id = ?2 AND blocked_id = ?1) LIMIT 1",
    )
      .bind(a, b)
      .first();
    return !!r;
  }

  private async startGame(a: { ws: WebSocket; s: Seek }, b: { ws: WebSocket; s: Seek }) {
    const id = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
    const [w, bl] = Math.random() < 0.5 ? [a, b] : [b, a];
    const body: InitBody = { id, white: w.s.player!, black: bl.s.player!, tc: parseTcKey(a.s.tc!), rated: a.s.rated };
    const stub = this.env.GAME_ROOM.get(this.env.GAME_ROOM.idFromName(id));
    const res = await stub.fetch("https://room/init", { method: "POST", body: JSON.stringify(body) });
    if (!res.ok) return;
    for (const x of [a, b]) {
      x.s.tc = null;
      x.ws.serializeAttachment(x.s);
      this.send(x.ws, { t: "paired", gameId: id });
    }
  }

  private counts(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const ws of this.ctx.getWebSockets()) {
      const s = ws.deserializeAttachment() as Seek;
      if (s.tc) out[s.tc] = (out[s.tc] ?? 0) + 1;
    }
    return out;
  }

  private broadcastCounts() {
    const seeking = this.counts();
    for (const ws of this.ctx.getWebSockets()) this.send(ws, { t: "counts", seeking });
  }

  private send(ws: WebSocket, msg: LobbyServerMsg) {
    try {
      ws.send(JSON.stringify(msg));
    } catch {}
  }
}
