// One online game: a Durable Object that owns the rules, the clocks and the
// result. Browsers connect over WebSocket (with hibernation); every move is
// checked here with chess.js and the clocks run on server time.
import { DurableObject } from "cloudflare:workers";
import { Chess } from "chess.js";
import type { Env } from "./env";
import { newClock, start, pressAt, remaining, stop, speedOf, type ClockState, type Color, type TimeControl } from "../shared/clock";
import { positionEnd, timeoutEnd, resignEnd, tryUci, uciOf, opposite, toColor, START_FEN, type GameEnd } from "../shared/game";
import type { ChatMsg, ClientMsg, ClockSnapshot, GameSnapshot, PlayerRef, RatingChange, ServerMsg } from "../shared/protocol";
import { filterChat } from "../shared/filter";
import { fairplaySignals } from "../shared/fairplay";
import { playerRef, recordOnlineGame, recordSignals } from "./ratings";

/** Each side must make its first move within this long, or the game is aborted. */
const FIRST_MOVE_MS = 30_000;
/** A player who stays disconnected this long forfeits (or the game is aborted before move 2). */
const ABANDON_MS = 60_000;
/** Most one-way network delay we credit back per move (measured by the server). */
const MAX_LAG_COMP = 250;
/** How often the server measures a player's round trip. */
const PROBE_EVERY_MS = 3000;
/** Retry saving a finished game this long after a database error. */
const SAVE_RETRY_MS = 30_000;
const CHAT_MAX = 140;
/** Plies between one draw offer and the next from the same player. */
const DRAW_OFFER_GAP = 4;

interface Room {
  id: string;
  white: PlayerRef;
  black: PlayerRef;
  tc: TimeControl | null;
  rated: boolean;
  startFen: string;
  moves: string[];
  clock: ClockState | null;
  clocks: (number | null)[];
  end: GameEnd | null;
  drawOffer: Color | null;
  lastDrawOffer: { white: number; black: number };
  rematchOffer: Color | null;
  rematchId: string | null;
  createdAt: number;
  lastMoveAt: number;
  firstMoveBy: number | null;
  awaySince: { white: number | null; black: number | null };
  chat: ChatMsg[];
  moveTimes: { white: number[]; black: number[] };
  hiddenTurns: { white: number; black: number };
  hiddenThisTurn: { white: boolean; black: boolean };
  ratingChange: { white: RatingChange; black: RatingChange } | null;
  saved: boolean;
  tournamentId: string | null;
  arenaTold: boolean;
  /** failed attempts to save the game or tell the arena (for backoff) */
  retries?: number;
}

interface Attachment {
  role: Color | "spec";
  userId: string | null;
  /** server-measured one-way delay, smoothed, ms */
  lag: number;
  probeN: number;
  probeAt: number;
  /** this player has blocked their opponent */
  oppBlocked: boolean;
  lastFlag: number;
}

export interface InitBody {
  id: string;
  white: PlayerRef;
  black: PlayerRef;
  tc: TimeControl | null;
  rated: boolean;
  startFen?: string;
  tournamentId?: string;
}

const ABORTED: GameEnd = { result: "*", reason: "aborted", winner: null };

export class GameRoom extends DurableObject<Env> {
  private room: Room | null = null;
  private chess: Chess | null = null;
  // In memory only: reset if the object hibernates, which is harmless.
  private chatTimes: Record<Color, number[]> = { white: [], black: [] };
  private creatingRematch = false;

  private get fast() {
    return this.env.FAST_TIMEOUTS === "1";
  }
  private get firstMoveMs() {
    return this.fast ? 3000 : FIRST_MOVE_MS;
  }
  private get abandonMs() {
    return this.fast ? 4000 : ABANDON_MS;
  }

  private async load(): Promise<Room | null> {
    if (!this.room) this.room = (await this.ctx.storage.get<Room>("room")) ?? null;
    return this.room;
  }
  private async save() {
    if (this.room) await this.ctx.storage.put("room", this.room);
  }
  private game(): Chess {
    const r = this.room!;
    if (!this.chess || this.chess.history().length !== r.moves.length) {
      const c = new Chess(r.startFen);
      for (const u of r.moves) tryUci(c, u);
      this.chess = c;
    }
    return this.chess;
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/init" && req.method === "POST") return this.init((await req.json()) as InitBody);
    if (url.pathname === "/ws") return this.openSocket(req);
    if (url.pathname === "/snapshot") {
      const r = await this.load();
      return r ? Response.json(this.snapshot("spec")) : new Response("no game", { status: 404 });
    }
    return new Response("not found", { status: 404 });
  }

  private async init(b: InitBody): Promise<Response> {
    if (await this.load()) return new Response("exists", { status: 409 });
    const now = Date.now();
    const tc = b.tc && this.fast ? { initial: b.tc.initial / 10, increment: b.tc.increment / 10 } : b.tc;
    this.room = {
      id: b.id,
      white: b.white,
      black: b.black,
      tc: b.tc,
      rated: b.rated,
      startFen: b.startFen ?? START_FEN,
      moves: [],
      clock: tc ? newClock(tc) : null,
      clocks: [],
      end: null,
      drawOffer: null,
      lastDrawOffer: { white: -99, black: -99 },
      rematchOffer: null,
      rematchId: null,
      createdAt: now,
      lastMoveAt: now,
      firstMoveBy: now + this.firstMoveMs,
      awaySince: { white: now, black: now }, // nobody has connected yet
      chat: [],
      moveTimes: { white: [], black: [] },
      hiddenTurns: { white: 0, black: 0 },
      hiddenThisTurn: { white: false, black: false },
      ratingChange: null,
      saved: false,
      tournamentId: b.tournamentId ?? null,
      arenaTold: false,
    };
    await this.save();
    await this.schedule();
    return new Response("ok");
  }

  private async openSocket(req: Request): Promise<Response> {
    if (req.headers.get("Upgrade") !== "websocket") return new Response("expected websocket", { status: 426 });
    const r = await this.load();
    if (!r) return new Response("no game", { status: 404 });
    const userId = req.headers.get("X-User-Id");
    const role: Color | "spec" = userId === r.white.id ? "white" : userId === r.black.id ? "black" : "spec";
    const oppBlocked = role === "spec" ? false : await this.hasBlocked(userId!, r[opposite(role)].id);
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server, [role]);
    const att: Attachment = { role, userId, lag: 0, probeN: 0, probeAt: 0, oppBlocked, lastFlag: 0 };
    server.serializeAttachment(att);
    if (role !== "spec" && !r.end) {
      r.awaySince[role] = null;
      await this.save();
      await this.schedule();
      this.broadcastPresence();
    }
    this.send(server, { t: "state", game: this.snapshotFor(att), you: role === "spec" ? null : role, now: Date.now() });
    this.probe(server, att);
    return new Response(null, { status: 101, webSocket: client });
  }

  private async hasBlocked(blocker: string, blocked: string): Promise<boolean> {
    return !!(await this.env.DB.prepare("SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?").bind(blocker, blocked).first());
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    const r = await this.load();
    if (!r || typeof raw !== "string" || raw.length > 2000) return;
    let msg: ClientMsg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || typeof msg !== "object" || typeof msg.t !== "string") return;
    const att = ws.deserializeAttachment() as Attachment;
    const me = att.role;
    if (msg.t === "ping") {
      this.send(ws, { t: "pong", c: Number(msg.c) || 0, now: Date.now() });
      this.probe(ws, att);
      return;
    }
    if (msg.t === "sp") return this.onProbeEcho(ws, att, msg.n);
    if (me === "spec") return; // spectators only watch
    switch (msg.t) {
      case "move":
        return this.onMove(ws, me, att, msg.uci, msg.ply);
      case "resign":
        if (!r.end) await this.finish(r.moves.length >= 2 ? resignEnd(me) : ABORTED);
        return;
      case "abort":
        if (!r.end && r.moves.length < 2) await this.finish(ABORTED);
        return;
      case "draw-offer":
        return this.onDrawOffer(ws, me);
      case "draw-accept":
        if (!r.end && r.drawOffer === opposite(me)) await this.finish({ result: "1/2-1/2", reason: "agreement", winner: null });
        return;
      case "draw-decline":
        if (r.drawOffer === opposite(me)) {
          r.drawOffer = null;
          await this.save();
          this.broadcastOffers();
        }
        return;
      case "rematch":
        return this.onRematch(me, att);
      case "rematch-decline":
        if (r.rematchOffer === opposite(me)) {
          r.rematchOffer = null;
          await this.save();
          this.broadcastOffers();
        }
        return;
      case "chat":
        return this.onChat(ws, me, msg.text);
      case "block":
        return this.onBlock(ws, me, att);
      case "flag": {
        const now = Date.now();
        if (now - att.lastFlag < 1000) return;
        att.lastFlag = now;
        ws.serializeAttachment(att);
        return this.checkDeadlines();
      }
      case "focus":
        if (msg.hidden && !r.end && this.turn() === me && !r.hiddenThisTurn[me]) {
          r.hiddenThisTurn[me] = true;
          r.hiddenTurns[me]++;
          await this.save();
        }
        return;
    }
  }

  async webSocketClose(ws: WebSocket) {
    await this.onLeave(ws);
  }
  async webSocketError(ws: WebSocket) {
    await this.onLeave(ws);
  }

  private async onLeave(ws: WebSocket) {
    const r = await this.load();
    if (!r) return;
    const att = ws.deserializeAttachment() as Attachment | null;
    if (!att || att.role === "spec" || r.end) return;
    const still = this.ctx.getWebSockets(att.role).filter((s) => s !== ws && s.readyState === WebSocket.OPEN);
    if (still.length === 0 && r.awaySince[att.role] === null) {
      r.awaySince[att.role] = Date.now();
      await this.save();
      await this.schedule();
      this.broadcastPresence();
    }
  }

  async alarm() {
    const r = await this.load();
    if (!r) return;
    if (r.end) return this.persist(); // retry a save that failed
    await this.checkDeadlines();
  }

  // ---------- lag, measured by the server ----------

  /** Send a probe; the browser echoes it at once and the round trip gives the lag. */
  private probe(ws: WebSocket, att: Attachment) {
    const now = Date.now();
    if (now - att.probeAt < PROBE_EVERY_MS) return;
    att.probeN = (att.probeN + 1) % 1e9;
    att.probeAt = now;
    ws.serializeAttachment(att);
    this.send(ws, { t: "sp", n: att.probeN });
  }

  private onProbeEcho(ws: WebSocket, att: Attachment, n: unknown) {
    if (n !== att.probeN || !att.probeAt) return;
    const rtt = Date.now() - att.probeAt;
    att.probeAt = Date.now() - PROBE_EVERY_MS + 1000; // next probe in about a second at the earliest
    if (rtt < 0 || rtt > 3000) return ws.serializeAttachment(att);
    const oneWay = rtt / 2;
    // Smooth, and let it fall faster than it rises, so a slow echo buys little.
    att.lag = Math.min(MAX_LAG_COMP, att.lag === 0 ? oneWay : oneWay < att.lag ? 0.5 * att.lag + 0.5 * oneWay : 0.8 * att.lag + 0.2 * oneWay);
    ws.serializeAttachment(att);
  }

  /** The smallest measured lag among a side's open sockets (0 if none). */
  private lagOf(side: Color): number {
    const lags = this.ctx.getWebSockets(side).map((s) => (s.deserializeAttachment() as Attachment).lag);
    return lags.length ? Math.min(MAX_LAG_COMP, ...lags) : 0;
  }

  // ---------- game logic ----------

  private turn(): Color {
    return toColor(this.game().turn());
  }

  private setEnd(end: GameEnd) {
    const r = this.room!;
    r.end = end;
    if (r.clock) r.clock = stop(r.clock, Date.now());
    r.drawOffer = null;
    r.firstMoveBy = null;
  }

  private async onMove(ws: WebSocket, me: Color, att: Attachment, uci: unknown, ply: unknown) {
    const r = this.room!;
    if (r.end) return this.resync(ws);
    if (ply !== r.moves.length || this.turn() !== me) return this.resync(ws); // duplicate, stale or out of turn
    if (typeof uci !== "string" || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) return this.resync(ws);
    const now = Date.now();
    const chess = this.game();
    const m = tryUci(chess, uci);
    if (!m) return this.resync(ws);
    const canonical = uciOf(m);
    if (canonical !== uci) {
      // e.g. "e2e4q": a promotion letter on a move that isn't a promotion
      chess.undo();
      return this.resync(ws);
    }
    const n = r.moves.length; // plies before this move
    let spent = now - r.lastMoveAt;
    if (r.clock) {
      if (n === 1) r.clock = start(r.clock, opposite(me), now);
      else if (n >= 2) {
        // Credit back the mover's measured network delay, within limits.
        const moveAt = Math.max(r.clock.since, now - Math.min(att.lag, MAX_LAG_COMP));
        const before = remaining(r.clock, me, r.clock.since);
        const left = remaining(r.clock, me, moveAt);
        if (left <= 0) {
          chess.undo();
          return this.finish(timeoutEnd(chess, me));
        }
        spent = before - left;
        r.clock = pressAt(r.clock, moveAt, now);
      }
    }
    r.moves.push(canonical);
    r.clocks.push(r.clock ? r.clock[me] : null);
    r.moveTimes[me].push(spent);
    r.lastMoveAt = now;
    r.hiddenThisTurn[opposite(me)] = false;
    if (r.drawOffer === opposite(me)) r.drawOffer = null; // moving declines an offer
    r.firstMoveBy = n === 0 ? now + this.firstMoveMs : null;
    const end = positionEnd(chess);
    // The final move and the result are stored together.
    if (end) this.setEnd(end);
    await this.save();
    this.broadcast({ t: "move", uci: canonical, san: m.san, ply: r.moves.length, clock: this.clockSnap(), now });
    if (end) return this.afterEnd();
    this.broadcastOffers(); // offers and the first-move deadline may have changed
    await this.schedule();
  }

  private async onDrawOffer(ws: WebSocket, me: Color) {
    const r = this.room!;
    if (r.end || r.moves.length < 2 || r.drawOffer === me) return;
    if (r.drawOffer === opposite(me)) return this.finish({ result: "1/2-1/2", reason: "agreement", winner: null });
    if (r.moves.length - r.lastDrawOffer[me] < DRAW_OFFER_GAP) {
      return this.send(ws, { t: "error", message: "You can offer a draw again in a couple of moves." });
    }
    r.drawOffer = me;
    r.lastDrawOffer[me] = r.moves.length;
    await this.save();
    this.broadcastOffers();
  }

  private async onChat(ws: WebSocket, me: Color, text: unknown) {
    const r = this.room!;
    if (typeof text !== "string") return;
    const clean = text.replace(/\s+/g, " ").trim().slice(0, CHAT_MAX);
    if (!clean) return;
    const now = Date.now();
    // Limit per player, not per socket, so extra tabs don't help.
    const times = (this.chatTimes[me] = this.chatTimes[me].filter((t) => now - t < 10_000));
    if (times.length >= 5) return this.send(ws, { t: "error", message: "Slow down a little." });
    times.push(now);
    const { text: shown } = filterChat(clean);
    const msg: ChatMsg = { from: me, name: r[me].name, text: shown, at: now };
    r.chat = [...r.chat.slice(-49), msg];
    await this.save();
    // Player chat goes to the two players only, never to spectators, and
    // not to someone who has blocked the sender.
    for (const s of [...this.ctx.getWebSockets("white"), ...this.ctx.getWebSockets("black")]) {
      const a = s.deserializeAttachment() as Attachment;
      if (a.role !== me && a.oppBlocked) continue;
      this.send(s, { t: "chat", msg });
    }
  }

  /** The player says they blocked their opponent: check the database and act on it. */
  private async onBlock(ws: WebSocket, me: Color, att: Attachment) {
    const r = this.room!;
    if (!att.userId || !(await this.hasBlocked(att.userId, r[opposite(me)].id))) return;
    for (const s of this.ctx.getWebSockets(me)) {
      const a = s.deserializeAttachment() as Attachment;
      a.oppBlocked = true;
      s.serializeAttachment(a);
    }
    if (r.rematchOffer) {
      r.rematchOffer = null;
      await this.save();
      this.broadcastOffers();
    }
    this.resync(ws);
  }

  private async onRematch(me: Color, att: Attachment) {
    const r = this.room!;
    if (!r.end || r.rematchId || r.tournamentId || this.creatingRematch || att.oppBlocked) return;
    if (r.rematchOffer !== opposite(me)) {
      r.rematchOffer = me;
      await this.save();
      return this.broadcastOffers();
    }
    // Both want it: same players, colours swapped, with current ratings.
    this.creatingRematch = true;
    try {
      const blocked = await this.env.DB.prepare(
        "SELECT 1 FROM blocks WHERE (blocker_id = ?1 AND blocked_id = ?2) OR (blocker_id = ?2 AND blocked_id = ?1)",
      )
        .bind(r.white.id, r.black.id)
        .first();
      if (blocked) {
        r.rematchOffer = null;
        await this.save();
        return this.broadcastOffers();
      }
      const speed = r.tc ? speedOf(r.tc) : "correspondence";
      const [w, b] = await Promise.all([
        playerRef(this.env, { id: r.black.id, username: r.black.name }, speed),
        playerRef(this.env, { id: r.white.id, username: r.white.name }, speed),
      ]);
      const id = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
      const stub = this.env.GAME_ROOM.get(this.env.GAME_ROOM.idFromName(id));
      const body: InitBody = { id, white: w, black: b, tc: r.tc, rated: r.rated };
      const res = await stub.fetch("https://room/init", { method: "POST", body: JSON.stringify(body) });
      if (!res.ok) return;
      r.rematchId = id;
      r.rematchOffer = null;
      await this.save();
      this.broadcastOffers();
    } finally {
      this.creatingRematch = false;
    }
  }

  /** Flag fall, first-move timeouts and abandonment, all on server time. */
  private async checkDeadlines() {
    const r = await this.load();
    if (!r || r.end) return;
    const now = Date.now();
    const done = positionEnd(this.game());
    if (done) return this.finish(done);
    if (r.clock?.running) {
      // A move may still be on its way: allow the mover's measured lag first.
      const side = r.clock.running;
      if (remaining(r.clock, side, now - this.lagOf(side)) <= 0) return this.finish(timeoutEnd(this.game(), side));
    }
    if (r.firstMoveBy !== null && now >= r.firstMoveBy && r.moves.length < 2) return this.finish(ABORTED);
    // Abandonment: whoever left first loses (aborted before both have moved).
    const gone = (["white", "black"] as const)
      .filter((side) => r.awaySince[side] !== null && now - r.awaySince[side]! >= this.abandonMs)
      .sort((a, b) => r.awaySince[a]! - r.awaySince[b]!);
    if (gone.length) {
      if (r.moves.length < 2) return this.finish(ABORTED);
      const winner = opposite(gone[0]);
      return this.finish({ result: winner === "white" ? "1-0" : "0-1", reason: "abandoned", winner });
    }
    await this.schedule();
  }

  private async schedule() {
    const r = this.room!;
    if (r.end) return;
    const times: number[] = [];
    if (r.clock?.running) times.push(r.clock.since + r.clock[r.clock.running] + this.lagOf(r.clock.running) + 50);
    if (r.firstMoveBy !== null) times.push(r.firstMoveBy + 50);
    for (const side of ["white", "black"] as const) {
      const away = r.awaySince[side];
      if (away !== null) times.push(away + this.abandonMs + 50);
    }
    const next = times.length ? Math.min(...times) : null;
    const current = await this.ctx.storage.getAlarm();
    if (next === null) {
      if (current !== null) await this.ctx.storage.deleteAlarm();
    } else if (current !== next) await this.ctx.storage.setAlarm(next);
  }

  private async finish(end: GameEnd) {
    const r = this.room!;
    if (r.end) return;
    this.setEnd(end);
    await this.save();
    await this.afterEnd();
  }

  /** Tell everyone, then store the game and ratings. */
  private async afterEnd() {
    await this.ctx.storage.deleteAlarm();
    this.broadcast({ t: "end", game: this.snapshot(), now: Date.now() });
    await this.persist();
  }

  /** Back off 30 s, 1 min, 2 min… up to an hour; give up after a day's worth. */
  private async retryLater() {
    const r = this.room!;
    r.retries = (r.retries ?? 0) + 1;
    await this.save();
    if (r.retries > 30) return console.error("giving up on saving", r.id);
    await this.ctx.storage.setAlarm(Date.now() + Math.min(3_600_000, SAVE_RETRY_MS * 2 ** Math.min(r.retries - 1, 7)));
  }

  /** Save the finished game once; on a database error, try again later. */
  private async persist() {
    const r = this.room!;
    if (!r.end) return;
    if (r.tournamentId && !r.arenaTold) {
      try {
        const res = await this.env.ARENA.get(this.env.ARENA.idFromName(r.tournamentId)).fetch("https://arena/result", {
          method: "POST",
          body: JSON.stringify({ gameId: r.id, result: r.end.result, plies: r.moves.length }),
        });
        // A 4xx (tournament gone) won't get better by retrying.
        if (res.status >= 500) throw new Error(`arena ${res.status}`);
        await res.body?.cancel();
        r.arenaTold = true;
        await this.save();
      } catch (e) {
        console.error("telling the arena failed, will retry", r.id, e);
        await this.retryLater();
      }
    }
    if (r.saved || r.end.reason === "aborted") return;
    try {
      r.ratingChange = await recordOnlineGame(this.env, {
        id: r.id,
        rated: r.rated,
        speed: r.tc ? speedOf(r.tc) : "correspondence",
        tc: r.tc ? `${r.tc.initial}+${r.tc.increment}` : "-",
        white: r.white,
        black: r.black,
        end: r.end,
        startFen: r.startFen,
        moves: r.moves,
        clocks: r.clocks,
        createdAt: r.createdAt,
        tournamentId: r.tournamentId,
      });
      r.saved = true;
      await this.save();
    } catch (e) {
      console.error("saving game failed, will retry", r.id, e);
      await this.retryLater();
      return;
    }
    this.broadcast({ t: "end", game: this.snapshot(), now: Date.now() });
    try {
      const signals = (["white", "black"] as const).flatMap((side) =>
        fairplaySignals({ moveTimes: r.moveTimes[side], hiddenTurns: r.hiddenTurns[side] }).map((s) => ({ userId: r[side].id, ...s })),
      );
      await recordSignals(this.env, r.id, signals);
    } catch (e) {
      console.error("fair-play signals failed", r.id, e);
    }
  }

  // ---------- output ----------

  private clockSnap(): ClockSnapshot | null {
    const c = this.room!.clock;
    if (!c) return null;
    const now = Date.now();
    return { white: remaining(c, "white", now), black: remaining(c, "black", now), running: c.running };
  }

  private snapshot(role: Color | "spec" = "spec"): GameSnapshot {
    const r = this.room!;
    return {
      id: r.id,
      white: r.white,
      black: r.black,
      tc: r.tc,
      rated: r.rated,
      startFen: r.startFen,
      moves: r.moves,
      clock: this.clockSnap(),
      end: r.end,
      drawOffer: r.drawOffer,
      rematchOffer: r.rematchOffer,
      rematchId: r.rematchId,
      connected: { white: r.awaySince.white === null, black: r.awaySince.black === null },
      abandonAt: this.abandonAt(),
      firstMoveBy: r.firstMoveBy,
      // Player chat is private to the two players.
      chat: role === "spec" ? [] : r.chat,
      ratingChange: r.ratingChange,
      tournamentId: r.tournamentId ?? null,
    };
  }

  private abandonAt(): number | null {
    const r = this.room!;
    if (r.end) return null;
    const away = [r.awaySince.white, r.awaySince.black].filter((x): x is number => x !== null);
    return away.length ? Math.min(...away) + this.abandonMs : null;
  }

  private resync(ws: WebSocket) {
    const att = ws.deserializeAttachment() as Attachment;
    this.send(ws, { t: "state", game: this.snapshotFor(att), you: att.role === "spec" ? null : att.role, now: Date.now() });
  }

  private snapshotFor(att: Attachment): GameSnapshot {
    const g = this.snapshot(att.role);
    if (att.role !== "spec" && att.oppBlocked) g.chat = g.chat.filter((m) => m.from === att.role);
    return g;
  }

  private broadcastPresence() {
    const r = this.room!;
    this.broadcast({
      t: "presence",
      connected: { white: r.awaySince.white === null, black: r.awaySince.black === null },
      abandonAt: this.abandonAt(),
      firstMoveBy: r.firstMoveBy,
    });
  }

  private broadcastOffers() {
    const r = this.room!;
    this.broadcast({ t: "offer", drawOffer: r.drawOffer, rematchOffer: r.rematchOffer, rematchId: r.rematchId });
    this.broadcastPresence();
  }

  private broadcast(msg: ServerMsg) {
    for (const ws of this.ctx.getWebSockets()) {
      if (msg.t === "end") this.send(ws, { ...msg, game: this.snapshotFor(ws.deserializeAttachment() as Attachment) });
      else this.send(ws, msg);
    }
  }

  private send(ws: WebSocket, msg: ServerMsg) {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // closed socket: presence is handled in webSocketClose
    }
  }
}
