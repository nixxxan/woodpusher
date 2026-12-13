// Messages between the browser and the online game room / lobby.
import type { Color, TimeControl } from "./clock";
import type { GameEnd } from "./game";

export interface PlayerRef {
  id: string;
  name: string;
  /** rating at the start of the game (for this speed) */
  rating: number;
  provisional: boolean;
}

export interface ClockSnapshot {
  white: number; // ms left
  black: number;
  running: Color | null;
}

export interface ChatMsg {
  from: Color;
  name: string;
  text: string;
  at: number;
}

export interface RatingChange {
  before: number;
  after: number;
}

export interface GameSnapshot {
  id: string;
  white: PlayerRef;
  black: PlayerRef;
  tc: TimeControl | null;
  rated: boolean;
  startFen: string;
  moves: string[];
  clock: ClockSnapshot | null;
  end: GameEnd | null;
  drawOffer: Color | null;
  rematchOffer: Color | null;
  rematchId: string | null;
  connected: { white: boolean; black: boolean };
  /** ms since epoch when an absent player forfeits, if one is away */
  abandonAt: number | null;
  /** ms since epoch when the game is aborted if the side to move hasn't made its first move */
  firstMoveBy: number | null;
  chat: ChatMsg[];
  ratingChange: { white: RatingChange; black: RatingChange } | null;
  /** set for games paired by an arena tournament */
  tournamentId: string | null;
}

/** Browser -> game room */
export type ClientMsg =
  | { t: "move"; uci: string; ply: number }
  | { t: "resign" }
  | { t: "abort" }
  | { t: "draw-offer" }
  | { t: "draw-accept" }
  | { t: "draw-decline" }
  | { t: "rematch" }
  | { t: "rematch-decline" }
  | { t: "chat"; text: string }
  | { t: "ping"; c: number }
  /** echo of the server's lag probe, sent back at once */
  | { t: "sp"; n: number }
  /** "I just blocked my opponent": the room re-checks and stops their chat and rematches */
  | { t: "block" }
  | { t: "flag" }
  | { t: "focus"; hidden: boolean };

/** Game room -> browser */
export type ServerMsg =
  | { t: "state"; game: GameSnapshot; you: Color | null; now: number }
  | { t: "move"; uci: string; san: string; ply: number; clock: ClockSnapshot | null; now: number }
  | { t: "end"; game: GameSnapshot; now: number }
  | { t: "offer"; drawOffer: Color | null; rematchOffer: Color | null; rematchId: string | null }
  | { t: "chat"; msg: ChatMsg }
  | { t: "presence"; connected: { white: boolean; black: boolean }; abandonAt: number | null; firstMoveBy: number | null }
  | { t: "pong"; c: number; now: number }
  /** lag probe: echo it straight back */
  | { t: "sp"; n: number }
  | { t: "error"; message: string; resync?: boolean };

/** Browser -> lobby */
export type LobbyClientMsg = { t: "seek"; tc: string; rated: boolean } | { t: "cancel" } | { t: "ping" };
/** Lobby -> browser */
export type LobbyServerMsg =
  | { t: "seeking"; tc: string; rated: boolean }
  | { t: "paired"; gameId: string }
  /** seekers per queue, keyed "300+3/rated" or "300+3/casual" */
  | { t: "counts"; seeking: Record<string, number> }
  | { t: "error"; message: string }
  | { t: "pong" };

/** Time controls offered online, as "initial+increment" seconds. */
export const ONLINE_TCS = ["60+0", "120+1", "180+0", "180+2", "300+0", "300+3", "600+0", "600+5", "900+10", "1800+0"];

export function parseTcKey(k: string): TimeControl | null {
  const m = /^(\d+)\+(\d+)$/.exec(k);
  if (!m) return null;
  const tc = { initial: +m[1], increment: +m[2] };
  return tc.initial > 0 && tc.initial <= 10800 && tc.increment <= 180 ? tc : null;
}
