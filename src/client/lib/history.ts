// Finished games kept in this browser (all players), so guests can review
// games too. Logged-in players also get them stored on the server.
import { buildPgn } from "../../shared/game";
import type { GameSession } from "./session";
import type { Color } from "../../shared/clock";
import { tcLabel } from "../../shared/clock";
import { getMe } from "./me";
import { api } from "./api";

export interface LocalGame {
  id: string;
  date: string;
  kind: "bot" | "local" | "online" | "coach";
  opponent: string;
  opponentId?: string;
  opponentRating?: number;
  color: Color;
  result: string;
  reason: string;
  tc: string;
  startFen: string;
  ucis: string[];
  sans: string[];
  clocks: (number | undefined)[];
  pgn: string;
}

const KEY = "wp.games";

export function localGames(): LocalGame[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]");
  } catch {
    return [];
  }
}

export function saveLocalGame(
  s: GameSession,
  meta: { opponent: string; opponentId?: string; opponentRating?: number; color: Color; kind: LocalGame["kind"] },
): LocalGame | null {
  if (!s.end || s.end.reason === "aborted" || s.plies.length < 2) return null;
  const date = new Date();
  const white = meta.color === "white" ? "You" : meta.opponent;
  const black = meta.color === "black" ? "You" : meta.opponent;
  const g: LocalGame = {
    id: date.getTime().toString(36) + Math.random().toString(36).slice(2, 6),
    date: date.toISOString(),
    kind: meta.kind,
    opponent: meta.opponent,
    opponentId: meta.opponentId,
    opponentRating: meta.opponentRating,
    color: meta.color,
    result: s.end.result,
    reason: s.end.reason,
    tc: s.tc ? tcLabel(s.tc) : "-",
    startFen: s.startFen,
    ucis: s.ucis,
    sans: s.plies.map((p) => p.san),
    clocks: s.plies.map((p) => p.clock),
    pgn: buildPgn(s.plies.map((p) => p.san), {
      Event: meta.kind === "bot" ? "Casual game vs bot" : "Casual game",
      Site: location.host,
      Date: date.toISOString().slice(0, 10).replace(/-/g, "."),
      White: white,
      Black: black,
      Result: s.end.result,
      TimeControl: s.tc ? `${s.tc.initial}+${s.tc.increment}` : "-",
    }),
  };
  const all = [g, ...localGames()].slice(0, 200);
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {}
  if (getMe() && g.kind !== "online") void uploadGame(g, s.tc && s.tc.initial > 0 ? `${s.tc.initial}+${s.tc.increment}` : "-");
  return g;
}

/** Copy a finished bot / coach / same-device game to the player's account. */
async function uploadGame(g: LocalGame, tc: string) {
  try {
    await api("/api/games", {
      body: {
        kind: g.kind,
        startFen: g.startFen,
        moves: g.ucis,
        result: g.result,
        reason: g.reason,
        tc,
        opponent: g.opponent,
        opponentRating: g.opponentRating,
        color: g.color,
        clocks: g.clocks.map((c) => (c === undefined ? null : c)),
      },
    });
  } catch {
    // Kept locally either way; the account copy is a convenience.
  }
}
