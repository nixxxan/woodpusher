// Basic fair-play signals from one player's side of a finished game.
// These are weak on their own: a signal is only recorded, and an account
// is reviewed only when signals repeat across games (see worker/ratings.ts).

export interface SideStats {
  /** ms spent on each of this player's moves, in order */
  moveTimes: number[];
  /** how many of this player's turns had the tab hidden at some point */
  hiddenTurns: number;
}

export interface Signal {
  kind: "uniform-timing" | "focus-loss";
  detail: string;
}

/** Minimum own moves before any signal is considered. */
export const MIN_MOVES = 20;

export function fairplaySignals(s: SideStats): Signal[] {
  const out: Signal[] = [];
  const own = s.moveTimes.length;
  if (own < MIN_MOVES) return out;
  // Skip the opening (often instant book moves) and premoves (< 300 ms).
  const times = s.moveTimes.slice(5).filter((t) => t >= 300);
  if (times.length >= 15) {
    const mean = times.reduce((a, b) => a + b, 0) / times.length;
    const sd = Math.sqrt(times.reduce((a, b) => a + (b - mean) ** 2, 0) / times.length);
    const cv = sd / mean;
    // People's thinking time varies a lot from move to move; a nearly
    // constant delay of a few seconds is what a script relaying engine moves looks like.
    if (mean >= 1500 && mean <= 30000 && cv < 0.2) {
      out.push({ kind: "uniform-timing", detail: `mean ${Math.round(mean)} ms, cv ${cv.toFixed(2)} over ${times.length} moves` });
    }
  }
  if (s.hiddenTurns >= Math.max(8, own * 0.4)) {
    out.push({ kind: "focus-loss", detail: `tab hidden on ${s.hiddenTurns} of ${own} turns` });
  }
  return out;
}
