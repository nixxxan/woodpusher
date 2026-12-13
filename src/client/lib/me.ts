// The current player, as far as the browser knows. Filled in from the
// server once accounts exist; guests get a default rating for bot pairing.
import type { TimeControl } from "../../shared/clock";
import { speedOf } from "../../shared/clock";

export interface Me {
  id: string;
  username: string;
  ratings: Record<string, { rating: number; rd: number; games: number }>;
}

let me: Me | null = null;
const listeners = new Set<() => void>();

export function getMe(): Me | null {
  return me;
}
export function setMe(m: Me | null) {
  me = m;
  listeners.forEach((l) => l());
}
export function subscribeMe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Rating used to condition Maia's "opponent Elo" input. */
export function myRating(tc: TimeControl | null): number {
  const speed = tc ? speedOf(tc) : "rapid";
  return me?.ratings[speed]?.rating ?? 1500;
}
