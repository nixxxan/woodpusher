// One online game: a Durable Object that owns the rules, the clocks and the
// result. Browsers connect over WebSocket (with hibernation); every move is
// checked here with chess.js and the clocks run on server time.
import { DurableObject } from "cloudflare:workers";
import { Chess } from "chess.js";
import type { Env } from "./env";
import { newClock, start, press, remaining, flagged, stop, speedOf, type ClockState, type Color, type TimeControl } from "../shared/clock";
import { positionEnd, timeoutEnd, resignEnd, tryUci, opposite, toColor, START_FEN, type GameEnd } from "../shared/game";
import type { ChatMsg, ClientMsg, ClockSnapshot, GameSnapshot, PlayerRef, RatingChange, ServerMsg } from "../shared/protocol";
import { filterChat } from "../shared/filter";
import { fairplaySignals } from "../shared/fairplay";
import { recordOnlineGame, recordSignals } from "./ratings";

/** Each side must make its first move within this long, or the game is aborted. */
const FIRST_MOVE_MS = 30_000;
/** A player who stays disconnected this long forfeits (or the game is aborted before move 2). */
const ABANDON_MS = 60_000;
/** Most lag we credit back per move. */
const MAX_LAG_COMP = 300;
const CHAT_MAX = 140;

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
}

interface Attachment {
  role: Color | "spec";
  userId: string | null;
  lag: number;
  blocked: string[];
  chatTimes: number[];
}

export interface InitBody {
  id: string;
  white: PlayerRef;
  black: PlayerRef;
  tc: TimeControl | null;
  rated: boolean;
  startFen?: string;
}

export class GameRoom extends DurableObject<Env> {
  private room: Room | null = null;
  private chess: Chess | null = null;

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
      return r ? Response.json(this.snapshot()) : new Response("no game", { status: 404 });
    }
    return new Response("not found", { status: 404 });
  }

  private async init(b: InitBody): Promise<Response> {
    if (await this.load()) return new Response("exists", { status: 409 });
    const now = Date.now();
    this.room = {
      id: b.id,
      white: b.white,
      black: b.black,
      tc: b.tc,
      rated: b.rated,
      startFen: b.startFen ?? START_FEN,
      moves: [],
      clock: b.tc ? newClock(this.fast ? { initial: b.tc.initial / 10, increment: b.tc.increment / 10 } : b.tc) : null,
      clocks: [],
      end: null,
      drawOffer: null,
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
    const blocked = (req.headers.get("X-Blocked") ?? "").split(",").filter(Boolean);
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server, [role]);
    const att: Attachment = { role, userId, lag: 0, blocked, chatTimes: [] };
    server.serializeAttachment(att);
    if (role !== "spec" && !r.end) {
      r.awaySince[role] = null;
      await this.save();
      await this.schedule();
      this.broadcastPresence();
    }
    this.send(server, { t: "state", game: this.snapshotFor(att), you: role === "spec" ? null : role, now: Date.now() });
    return new Response(null, { status: 101, webSocket: client });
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
    const att = ws.deserializeAttachment() as Attachment;
    const me = att.role;
    if (msg.t === "ping") {
      if (typeof msg.lag === "number" && isFinite(msg.lag)) {
        att.lag = Math.max(0, Math.min(2000, msg.lag));
        ws.serializeAttachment(att);
      }
      this.send(ws, { t: "pong", c: msg.c, now: Date.now() });
      return;
    }
    if (me === "spec") return; // spectators only watch
    switch (msg.t) {
      case "move":
        return this.onMove(ws, me, att, msg.uci, msg.ply);
      case "resign":
        if (!r.end && r.moves.length >= 2) await this.finish(resignEnd(me));
        else if (!r.end) await this.finish({ result: "*", reason: "aborted", winner: null });
        return;
      case "abort":
        if (!r.end && r.moves.length < 2) await this.finish({ result: "*", reason: "aborted", winner: null });
        return;
      case "draw-offer":
        if (r.end || r.moves.length < 2) return;
        if (r.drawOffer === opposite(me)) return this.finish({ result: "1/2-1/2", reason: "agreement", winner: null });
        r.drawOffer = me;
        await this.save();
        return this.broadcastOffers();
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
        return this.onRematch(me);
      case "rematch-decline":
        if (r.rematchOffer === opposite(me)) {
          r.rematchOffer = null;
          await this.save();
          this.broadcastOffers();
        }
        return;
      case "chat":
        return this.onChat(ws, me, att, msg.text);
      case "flag":
        return this.checkDeadlines();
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
    await this.checkDeadlines();
  }

  // ---------- game logic ----------

  private turn(): Color {
    return toColor(this.game().turn());
  }

  private async onMove(ws: WebSocket, me: Color, att: Attachment, uci: string, ply: number) {
    const r = this.room!;
    if (r.end) return this.send(ws, { t: "error", message: "The game is over.", resync: true });
    if (ply !== r.moves.length) return this.resync(ws); // duplicate or stale
    if (this.turn() !== me) return this.resync(ws);
    if (typeof uci !== "string" || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) return this.resync(ws);
    const now = Date.now();
    // Credit back the mover's network delay, within limits.
    const at = Math.max(r.clock?.since ?? 0, now - Math.min(att.lag, MAX_LAG_COMP));
    if (r.clock && r.clock.running === me && remaining(r.clock, me, at) <= 0) {
      return this.finish(timeoutEnd(this.game(), me));
    }
    const chess = this.game();
    const m = tryUci(chess, uci);
    if (!m) return this.resync(ws);
    const n = r.moves.length; // plies before this move
    let spent = now - r.lastMoveAt;
    if (r.clock) {
      if (n === 1) r.clock = start(r.clock, opposite(me), now);
      else if (n >= 2) {
        spent = Math.max(0, remaining(r.clock, me, r.clock.since) - remaining(r.clock, me, at));
        r.clock = press(r.clock, at);
      }
    }
    r.moves.push(uci);
    r.clocks.push(r.clock ? r.clock[me] : null);
    r.moveTimes[me].push(spent);
    r.lastMoveAt = now;
    r.hiddenThisTurn[opposite(me)] = false;
    if (r.drawOffer === opposite(me)) r.drawOffer = null; // moving declines an offer
    r.firstMoveBy = n === 0 ? now + this.firstMoveMs : null;
    const end = positionEnd(chess);
    await this.save();
    this.broadcast({ t: "move", uci, san: m.san, ply: r.moves.length, clock: this.clockSnap(), now });
    if (end) return this.finish(end);
    this.broadcastOffers(); // offers and first-move deadline may have changed
    await this.schedule();
  }

  private async onChat(ws: WebSocket, me: Color, att: Attachment, text: unknown) {
    const r = this.room!;
    if (typeof text !== "string") return;
    const clean = text.replace(/\s+/g, " ").trim().slice(0, CHAT_MAX);
    if (!clean) return;
    const now = Date.now();
    att.chatTimes = att.chatTimes.filter((t) => now - t < 10_000);
    if (att.chatTimes.length >= 5) return this.send(ws, { t: "error", message: "Slow down a little." });
    att.chatTimes.push(now);
    ws.serializeAttachment(att);
    const { text: shown } = filterChat(clean);
    const msg: ChatMsg = { from: me, name: r[me].name, text: shown, at: now };
    r.chat = [...r.chat.slice(-49), msg];
    await this.save();
    // Player chat goes to the two players only, never to spectators, and
    // not to someone who has blocked the sender.
    const senderId = r[me].id;
    for (const s of [...this.ctx.getWebSockets("white"), ...this.ctx.getWebSockets("black")]) {
      const a = s.deserializeAttachment() as Attachment;
      if (a.blocked.includes(senderId)) continue;
      this.send(s, { t: "chat", msg });
    }
  }

  private async onRematch(me: Color) {
    const r = this.room!;
    if (!r.end || r.rematchId) return;
    if (r.rematchOffer === opposite(me)) {
      // Both want it: same players, colours swapped.
      const id = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
      const stub = this.env.GAME_ROOM.get(this.env.GAME_ROOM.idFromName(id));
      const body: InitBody = { id, white: r.black, black: r.white, tc: r.tc, rated: r.rated };
      const res = await stub.fetch("https://room/init", { method: "POST", body: JSON.stringify(body) });
      if (!res.ok) return;
      r.rematchId = id;
      r.rematchOffer = null;
    } else {
      r.rematchOffer = me;
    }
    await this.save();
    this.broadcastOffers();
  }

  /** Flag fall, first-move timeouts and abandonment, all on server time. */
  private async checkDeadlines() {
    const r = await this.load();
    if (!r || r.end) return;
    const now = Date.now();
    if (r.clock) {
      const f = flagged(r.clock, now);
      if (f) return this.finish(timeoutEnd(this.game(), f));
    }
    if (r.firstMoveBy !== null && now >= r.firstMoveBy && r.moves.length < 2) {
      return this.finish({ result: "*", reason: "aborted", winner: null });
    }
    for (const side of ["white", "black"] as const) {
      const away = r.awaySince[side];
      if (away !== null && now - away >= this.abandonMs) {
        if (r.moves.length < 2) return this.finish({ result: "*", reason: "aborted", winner: null });
        const winner = opposite(side);
        return this.finish({ result: winner === "white" ? "1-0" : "0-1", reason: "abandoned", winner });
      }
    }
    await this.schedule();
  }

  private async schedule() {
    const r = this.room!;
    if (r.end) {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    const times: number[] = [];
    if (r.clock?.running) times.push(r.clock.since + r.clock[r.clock.running] + 50);
    if (r.firstMoveBy !== null) times.push(r.firstMoveBy + 50);
    for (const side of ["white", "black"] as const) {
      const away = r.awaySince[side];
      if (away !== null) times.push(away + this.abandonMs + 50);
    }
    if (times.length) await this.ctx.storage.setAlarm(Math.min(...times));
    else await this.ctx.storage.deleteAlarm();
  }

  private async finish(end: GameEnd) {
    const r = this.room!;
    if (r.end) return;
    const now = Date.now();
    r.end = end;
    if (r.clock) r.clock = stop(r.clock, now);
    r.drawOffer = null;
    r.firstMoveBy = null;
    await this.save();
    await this.ctx.storage.deleteAlarm();
    if (end.reason !== "aborted" && !r.saved) {
      try {
        r.ratingChange = await recordOnlineGame(this.env, {
          id: r.id,
          rated: r.rated,
          speed: r.tc ? speedOf(r.tc) : "correspondence",
          tc: r.tc ? `${r.tc.initial}+${r.tc.increment}` : "-",
          white: r.white,
          black: r.black,
          end,
          startFen: r.startFen,
          moves: r.moves,
          clocks: r.clocks,
          createdAt: r.createdAt,
        });
        r.saved = true;
        const signals = (["white", "black"] as const).flatMap((side) =>
          fairplaySignals({ moveTimes: r.moveTimes[side], hiddenTurns: r.hiddenTurns[side] }).map((s) => ({ userId: r[side].id, ...s })),
        );
        await recordSignals(this.env, r.id, signals);
      } catch (e) {
        console.error("saving game failed", r.id, e);
      }
      await this.save();
    }
    this.broadcast({ t: "end", game: this.snapshot(), now: Date.now() });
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
    if (att.role !== "spec") g.chat = g.chat.filter((m) => !att.blocked.includes(this.room![m.from].id));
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
      if (msg.t === "end") {
        const att = ws.deserializeAttachment() as Attachment;
        this.send(ws, { ...msg, game: this.snapshotFor(att) });
      } else this.send(ws, msg);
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
