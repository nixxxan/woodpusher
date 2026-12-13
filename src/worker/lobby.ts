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
  /** bumped by every seek and cancel, so a slow lookup can't revive an old seek */
  seq: number;
}

/** Rating gap allowed after waiting `ms`: 150, growing 50 per second, up to 800. */
export function ratingWindow(ms: number): number {
  return Math.min(800, 150 + 50 * Math.floor(ms / 1000));
}
const MAX_WINDOW = 800;

const queueKey = (s: Seek) => `${s.tc}/${s.rated ? "rated" : "casual"}`;

export class Lobby extends DurableObject<Env> {
  private pairing = false;
  private again = false;

  async fetch(req: Request): Promise<Response> {
    if (req.headers.get("Upgrade") !== "websocket") return new Response("expected websocket", { status: 426 });
    const userId = req.headers.get("X-User-Id");
    const name = req.headers.get("X-User-Name");
    if (!userId || !name) return new Response("login required", { status: 401 });
    // One seek per account: a new tab replaces the old one.
    for (const ws of this.ctx.getWebSockets(userId)) {
      this.clear(ws);
      ws.close(4000, "replaced");
    }
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server, [userId]);
    const seek: Seek = { userId, name, flagged: req.headers.get("X-Flagged") === "1", tc: null, rated: true, since: 0, player: null, seq: 0 };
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
    if (!msg || typeof msg !== "object") return;
    if (msg.t === "ping") return this.send(ws, { t: "pong" });
    if (msg.t === "cancel") {
      this.clear(ws);
      return this.broadcastCounts();
    }
    if (msg.t === "seek") {
      const tc = typeof msg.tc === "string" ? parseTcKey(msg.tc) : null;
      if (!tc || !ONLINE_TCS.includes(msg.tc)) return this.send(ws, { t: "error", message: "Unknown time control." });
      const s = ws.deserializeAttachment() as Seek;
      const seq = s.seq + 1;
      s.seq = seq;
      s.tc = null;
      ws.serializeAttachment(s);
      const player = await playerRef(this.env, { id: s.userId, username: s.name }, speedOf(tc));
      const now = ws.deserializeAttachment() as Seek;
      if (now.seq !== seq || ws.readyState !== WebSocket.OPEN) return; // cancelled or re-seeked meanwhile
      Object.assign(now, { tc: msg.tc, rated: !!msg.rated, since: Date.now(), player });
      ws.serializeAttachment(now);
      this.send(ws, { t: "seeking", tc: msg.tc, rated: now.rated });
      await this.pairAll();
      this.broadcastCounts();
    }
  }

  async webSocketClose(ws: WebSocket) {
    this.clear(ws);
    try {
      ws.close();
    } catch {}
    this.broadcastCounts(ws);
  }
  async webSocketError(ws: WebSocket) {
    await this.webSocketClose(ws);
  }

  async alarm() {
    await this.pairAll();
    this.broadcastCounts();
  }

  private clear(ws: WebSocket) {
    const s = ws.deserializeAttachment() as Seek | null;
    if (!s) return;
    s.tc = null;
    s.seq++;
    ws.serializeAttachment(s);
  }

  private open() {
    return this.ctx
      .getWebSockets()
      .filter((ws) => ws.readyState === WebSocket.OPEN)
      .map((ws) => ({ ws, s: ws.deserializeAttachment() as Seek }))
      .filter((x) => x.s.tc && x.s.player);
  }

  /** Pair everyone who can be paired now. Only one pass runs at a time. */
  private async pairAll() {
    if (this.pairing) {
      this.again = true;
      return;
    }
    this.pairing = true;
    try {
      do {
        this.again = false;
        await this.pairPass();
      } while (this.again);
    } finally {
      this.pairing = false;
    }
    await this.scheduleRetry();
  }

  private async pairPass() {
    const now = Date.now();
    const open = this.open().sort((a, b) => a.s.since - b.s.since);
    const taken = new Set<WebSocket>();
    for (const a of open) {
      if (taken.has(a.ws)) continue;
      let best: (typeof open)[number] | null = null;
      let bestGap = Infinity;
      for (const b of open) {
        if (b === a || taken.has(b.ws) || b.s.userId === a.s.userId || queueKey(b.s) !== queueKey(a.s)) continue;
        const gap = Math.abs(a.s.player!.rating - b.s.player!.rating);
        if (gap > Math.min(ratingWindow(now - a.s.since), ratingWindow(now - b.s.since))) continue;
        // Accounts under fair-play review are matched with each other first.
        const score = gap + (a.s.flagged !== b.s.flagged ? 400 : 0);
        if (score < bestGap && !(await this.blocked(a.s.userId, b.s.userId))) {
          best = b;
          bestGap = score;
        }
      }
      if (!best) continue;
      // Re-check both are still seeking the same thing after the awaits above.
      const sa = a.ws.deserializeAttachment() as Seek;
      const sb = best.ws.deserializeAttachment() as Seek;
      if (sa.seq !== a.s.seq || sb.seq !== best.s.seq || !sa.tc || !sb.tc || a.ws.readyState !== WebSocket.OPEN || best.ws.readyState !== WebSocket.OPEN) {
        this.again = true;
        continue;
      }
      taken.add(a.ws);
      taken.add(best.ws);
      await this.startGame({ ws: a.ws, s: sa }, { ws: best.ws, s: sb });
    }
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
    // Take both out of the queue before awaiting anything.
    const tcKey = a.s.tc!;
    const rated = a.s.rated;
    const players = [a.s.player!, b.s.player!];
    for (const x of [a, b]) {
      x.s.tc = null;
      x.ws.serializeAttachment(x.s);
    }
    const id = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
    const flip = Math.random() < 0.5;
    const body: InitBody = { id, white: players[flip ? 0 : 1], black: players[flip ? 1 : 0], tc: parseTcKey(tcKey), rated };
    const stub = this.env.GAME_ROOM.get(this.env.GAME_ROOM.idFromName(id));
    const res = await stub.fetch("https://room/init", { method: "POST", body: JSON.stringify(body) }).catch(() => null);
    if (!res?.ok) {
      // Put them back in the queue if nothing else has happened since.
      for (const x of [a, b]) {
        const s = x.ws.deserializeAttachment() as Seek;
        if (s.seq === x.s.seq && !s.tc) {
          s.tc = tcKey;
          x.ws.serializeAttachment(s);
        }
      }
      return;
    }
    for (const x of [a, b]) this.send(x.ws, { t: "paired", gameId: id });
  }

  /** Wake again in 2 s only if some pair could still meet as the window widens. */
  private async scheduleRetry() {
    const open = this.open();
    const possible = open.some((a) =>
      open.some((b) => a !== b && a.s.userId !== b.s.userId && queueKey(a.s) === queueKey(b.s) && Math.abs(a.s.player!.rating - b.s.player!.rating) <= MAX_WINDOW),
    );
    if (possible) await this.ctx.storage.setAlarm(Date.now() + 2000);
    else await this.ctx.storage.deleteAlarm();
  }

  private counts(except?: WebSocket): Record<string, number> {
    const out: Record<string, number> = {};
    for (const { ws, s } of this.open()) {
      if (ws === except) continue;
      out[queueKey(s)] = (out[queueKey(s)] ?? 0) + 1;
    }
    return out;
  }

  private broadcastCounts(except?: WebSocket) {
    const seeking = this.counts(except);
    for (const ws of this.ctx.getWebSockets()) if (ws !== except) this.send(ws, { t: "counts", seeking });
  }

  private send(ws: WebSocket, msg: LobbyServerMsg) {
    try {
      ws.send(JSON.stringify(msg));
    } catch {}
  }
}
