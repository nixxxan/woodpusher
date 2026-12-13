// A live online game, driven by the game room on the server. It has the
// same shape as GameSession so GameScreen can show it; the server decides
// what is legal, whose clock runs and how the game ends.
import { Chess } from "chess.js";
import { GameSession, type PlyRecord } from "./session";
import { press, start, flagged, type ClockState, type Color } from "../../shared/clock";
import { tryUci, uciOf, toColor, opposite } from "../../shared/game";
import type { ChatMsg, ClientMsg, ClockSnapshot, GameSnapshot, ServerMsg } from "../../shared/protocol";
import { playMoveSound, playSound } from "./sound";

export type LinkState = "connecting" | "open" | "reconnecting" | "closed";

export class OnlineSession extends GameSession {
  readonly id: string;
  you: Color | null = null;
  game: GameSnapshot | null = null;
  chat: ChatMsg[] = [];
  link: LinkState = "connecting";
  error: string | null = null;
  /** bumped after each opponent move so a stored premove is tried */
  premoveTick = 0;
  /** round-trip time to the server, ms */
  rtt = 0;
  private serverOffset = 0; // server clock minus Date.now()
  private ws: WebSocket | null = null;
  private retries = 0;
  private closedByUs = false;
  private pingTimer: number | null = null;
  private retryTimer: number | null = null;
  private lastFlagAt = 0;
  private failedOpens = 0;
  /** true once the server has said there is no such game */
  missing = false;

  constructor(id: string) {
    super(null);
    this.id = id;
    this.started = true;
    this.open();
    document.addEventListener("visibilitychange", this.onVisibility);
  }

  /** Server time now, as ms since epoch. */
  serverNow(): number {
    return Date.now() + this.serverOffset;
  }

  // ---------- connection ----------

  private open() {
    if (this.missing) return;
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${location.host}/api/games/${encodeURIComponent(this.id)}/ws`);
    this.ws = ws;
    ws.onopen = () => {
      this.retries = 0;
      this.failedOpens = 0;
      this.link = "open";
      this.ping();
      this.emit();
    };
    ws.onmessage = (e) => {
      try {
        this.onMessage(JSON.parse(e.data as string) as ServerMsg);
      } catch (err) {
        console.error(err);
      }
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.closedByUs) return;
      this.link = this.game?.end ? "closed" : "reconnecting";
      this.emit();
      if (this.game?.end && this.game.rematchId) return;
      // Never got in: after a few tries, ask whether the game exists at all.
      if (!this.game && ++this.failedOpens >= 3) {
        fetch(`/api/games/${encodeURIComponent(this.id)}/live`)
          .then((r) => {
            if (r.status === 404) {
              this.missing = true;
              this.closedByUs = true;
              this.link = "closed";
              this.error = "There's no game here. It may have been aborted before it started.";
              this.emit();
            }
          })
          .catch(() => {});
      }
      // Back off: 0.5 s, 1 s, 2 s, then every 4 s.
      const delay = Math.min(4000, 500 * 2 ** this.retries++);
      this.retryTimer = setTimeout(() => this.open(), delay) as unknown as number;
    };
    if (this.pingTimer === null) this.pingTimer = setInterval(() => this.ping(), 4000) as unknown as number;
  }

  private send(msg: ClientMsg): boolean {
    if (this.ws?.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(msg));
    return true;
  }

  private ping() {
    this.send({ t: "ping", c: performance.now() });
  }

  private onVisibility = () => {
    if (document.hidden) this.send({ t: "focus", hidden: true });
  };

  // ---------- server messages ----------

  private onMessage(m: ServerMsg) {
    switch (m.t) {
      case "state":
        this.error = null;
        this.you = m.you;
        this.syncTime(m.now);
        this.applyState(m.game);
        this.chat = m.game.chat;
        break;
      case "move":
        this.syncTime(m.now);
        this.onServerMove(m.uci, m.ply, m.clock);
        break;
      case "end": {
        this.syncTime(m.now);
        const wasOver = !!this.end;
        this.applyState(m.game);
        if (!wasOver) playSound("end");
        break;
      }
      case "offer":
        if (this.game) {
          this.game.drawOffer = m.drawOffer;
          this.game.rematchOffer = m.rematchOffer;
          this.game.rematchId = m.rematchId;
        }
        break;
      case "presence":
        if (this.game) {
          this.game.connected = m.connected;
          this.game.abandonAt = m.abandonAt;
          this.game.firstMoveBy = m.firstMoveBy;
        }
        break;
      case "chat":
        this.chat = [...this.chat.slice(-49), m.msg];
        break;
      case "pong": {
        // Ignore samples from a throttled background tab or a stall; smooth the rest.
        const sample = performance.now() - m.c;
        if (!document.hidden && sample >= 0 && sample < 2000) {
          this.rtt = this.rtt === 0 ? sample : 0.75 * this.rtt + 0.25 * sample;
          this.syncTime(m.now);
        }
        break;
      }
      case "sp":
        this.send({ t: "sp", n: m.n });
        return;
      case "error":
        this.error = m.message;
        if (m.resync) this.reconnect();
        break;
    }
    this.emit();
  }

  private syncTime(serverNow: number) {
    // Server time when it sent the message is roughly half a round trip ago.
    this.serverOffset = serverNow + this.rtt / 2 - Date.now();
  }

  private clockFrom(c: ClockSnapshot | null): ClockState | null {
    if (!c || !this.tc) return null;
    // The snapshot is about half a round trip old by the time we see it.
    return { white: c.white, black: c.black, running: c.running, since: performance.now() - this.rtt / 2, inc: this.tc.increment * 1000 };
  }

  /** Replace everything with the server's view of the game. */
  private applyState(g: GameSnapshot) {
    this.game = g;
    this.tc = g.tc;
    this.startFen = g.startFen;
    const chess = new Chess(g.startFen);
    const plies: PlyRecord[] = [];
    for (const u of g.moves) {
      const color = toColor(chess.turn());
      const mv = tryUci(chess, u);
      if (!mv) break;
      plies.push({ san: mv.san, uci: uciOf(mv), fen: chess.fen(), color, captured: mv.captured, flags: mv.flags });
    }
    this.chess = chess;
    this.plies = plies;
    this.clock = this.clockFrom(g.clock);
    this.end = g.end;
    if (this.end) this.stopTicking();
    else this.ensureTicking();
  }

  private onServerMove(uci: string, ply: number, clock: ClockSnapshot | null) {
    if (ply === this.plies.length && this.plies[ply - 1]?.uci === uci) {
      // Our own move coming back: take the server's clock.
      this.clock = this.clockFrom(clock);
      this.ensureTicking();
      return;
    }
    if (ply !== this.plies.length + 1) return this.reconnect(); // out of step: fetch the full state
    const color = toColor(this.chess.turn());
    const mv = tryUci(this.chess, uci);
    if (!mv) return this.reconnect();
    this.plies.push({ san: mv.san, uci: uciOf(mv), fen: this.chess.fen(), color, captured: mv.captured, flags: mv.flags });
    this.clock = this.clockFrom(clock);
    playMoveSound(mv, this.chess.inCheck());
    this.premoveTick++;
    this.ensureTicking();
  }

  private reconnect() {
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      ws.onclose = null;
      ws.close();
    }
    this.link = "reconnecting";
    this.open();
  }

  // ---------- player actions ----------

  /** The player's own move: shown at once, then confirmed by the server. */
  override move(uci: string) {
    if (this.end || !this.you || this.turn !== this.you || !this.game) return null;
    if (this.ws?.readyState !== WebSocket.OPEN) return null;
    const n = this.plies.length;
    const now = performance.now();
    const mv = tryUci(this.chess, uci);
    if (!mv) return null;
    if (this.clock) {
      if (n === 1) this.clock = start(this.clock, opposite(this.you), now);
      else if (n >= 2) this.clock = press(this.clock, now);
    }
    this.plies.push({ san: mv.san, uci: uciOf(mv), fen: this.chess.fen(), color: this.you, captured: mv.captured, flags: mv.flags });
    this.send({ t: "move", uci: uciOf(mv), ply: n });
    if (this.game.drawOffer === opposite(this.you)) this.game.drawOffer = null;
    playMoveSound(mv, this.chess.inCheck());
    this.ensureTicking();
    this.emit();
    return mv;
  }

  override resign() {
    this.send({ t: "resign" });
  }
  override abort() {
    this.send({ t: "abort" });
  }
  offerDraw() {
    this.send({ t: "draw-offer" });
  }
  acceptDraw() {
    this.send({ t: "draw-accept" });
  }
  declineDraw() {
    this.send({ t: "draw-decline" });
  }
  rematch() {
    this.send({ t: "rematch" });
  }
  declineRematch() {
    this.send({ t: "rematch-decline" });
  }
  /** Tell the room you've blocked your opponent (it checks the database itself). */
  blocked() {
    this.send({ t: "block" });
  }
  sendChat(text: string): boolean {
    return this.send({ t: "chat", text });
  }
  override takeback(): number {
    return 0; // not offered in online games
  }

  /** The server ends games on time; locally we only tell it a flag looks down. */
  protected override checkFlag(now: number): boolean {
    if (!this.clock || this.end) return false;
    if (flagged(this.clock, now) && Date.now() - this.lastFlagAt > 1000) {
      this.lastFlagAt = Date.now();
      this.send({ t: "flag" });
    }
    return false;
  }

  override destroy() {
    this.closedByUs = true;
    if (this.pingTimer !== null) clearInterval(this.pingTimer);
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    document.removeEventListener("visibilitychange", this.onVisibility);
    this.ws?.close();
    this.ws = null;
    super.destroy();
  }
}
