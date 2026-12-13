// The current player, as far as the browser knows. Filled in from the
// server once accounts exist; guests get a default rating for bot pairing.
import type { TimeControl } from "../../shared/clock";
import { speedOf } from "../../shared/clock";

export interface Me {
  id: string;
  username: string;
  ratings: Record<string, { rating: number; rd: number; games: number; provisional: boolean }>;
}

let me: Me | null = null;
let known = false;
const listeners = new Set<() => void>();

export function getMe(): Me | null {
  return me;
}
/** True once the server has answered whether anyone is signed in. */
export function meKnown(): boolean {
  return known;
}
export function setMe(m: Me | null) {
  me = m;
  known = true;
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

import { useEffect, useState } from "preact/hooks";
/** Re-render when the signed-in user changes. */
export function useMe(): Me | null {
  const [, set] = useState(0);
  const rendered = me;
  const renderedKnown = known;
  useEffect(() => {
    const off = subscribeMe(() => set((n) => n + 1));
    // It may have changed between render and subscribing.
    if (me !== rendered || known !== renderedKnown) set((n) => n + 1);
    return () => void off();
  }, []);
  return me;
}
