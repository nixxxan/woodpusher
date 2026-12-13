// How a bot turns Maia-3's human move distribution into a move.
// Shared by the browser and the Node rating-match script so the strength
// we measure is the strength people play against.
//
//   600..2600  Maia-3 conditioned on the bot's Elo. We sample from its
//              policy (the distribution of moves humans at that rating
//              actually play), with a light nucleus cut of the long tail.
//   < 600      Outside Maia's training range. We condition Maia on 600 and
//              flatten its policy with a temperature > 1, so the bot still
//              plays moves real beginners play, only less consistently.
//              Rating is an estimate (see RATINGS.md).
//   2601-2800  Maia-3 at 2600 with a sharper (temperature < 1) policy: the
//              same human moves, chosen more consistently. Estimate.
//   > 2800     Maia-3 at 2600 proposes its most human candidate moves;
//              Stockfish searches each candidate and the bot plays the
//              best-scoring one. Stockfish never plays a move Maia did not
//              propose and is never handed random moves. Estimate.

export const MAIA_MIN = 600;
export const MAIA_MAX = 2600;

export interface BotPlan {
  /** Elo passed to Maia-3. */
  maiaElo: number;
  /** Softmax temperature applied to Maia's policy. */
  temperature: number;
  /** Nucleus (top-p) cut. */
  topP: number;
  /** If set, Stockfish chooses among Maia's candidates. */
  verify?: { candidates: number; depth: number; minMass: number };
  estimate: boolean;
}

// Temperatures for the sub-600 bots, measured: in 1,000 bot-vs-bot games
// (see RATINGS.md) T=1.25 played about 130 points below Maia-600, T=1.75
// about 300 below and T=2.25 about 400 below. Interpolated from that curve.
const LOW_TEMPS: [number, number][] = [
  [600, 1.0],
  [550, 1.09],
  [400, 1.45],
  [250, 2.0],
  [100, 2.6],
];

function lowTemperature(elo: number): number {
  if (elo >= LOW_TEMPS[0][0]) return 1;
  for (let i = 1; i < LOW_TEMPS.length; i++) {
    const [e1, t1] = LOW_TEMPS[i - 1];
    const [e2, t2] = LOW_TEMPS[i];
    if (elo >= e2) return t1 + ((e1 - elo) / (e1 - e2)) * (t2 - t1);
  }
  return LOW_TEMPS[LOW_TEMPS.length - 1][1];
}

export function planFor(elo: number): BotPlan {
  if (elo < MAIA_MIN) {
    return { maiaElo: MAIA_MIN, temperature: lowTemperature(elo), topP: 1, estimate: true };
  }
  if (elo <= MAIA_MAX) {
    return { maiaElo: Math.round(elo), temperature: 1, topP: 0.97, estimate: false };
  }
  const over = Math.min(600, elo - MAIA_MAX);
  if (over <= 200) {
    // Up to ~2800: Maia-2600 played more consistently (a sharper, lower
    // temperature policy) — still only the moves strong humans play.
    // Measured: T=0.5 scores ~79% against plain Maia-2600 (≈ +200).
    // Sharpening further stops helping (T=0.2 scored 50% against T=0.5).
    return { maiaElo: MAIA_MAX, temperature: 1 - over / 400, topP: 0.97, estimate: true };
  }
  // Beyond: Maia-2600 proposes its top human candidates and Stockfish picks
  // between them with a shallow search, so the bot stops missing the
  // tactic a strong human would catch. 3000 -> top 2 at depth 4.
  return {
    maiaElo: MAIA_MAX,
    temperature: 1,
    topP: 1,
    verify: { candidates: 2 + Math.floor((over - 201) / 200), depth: 2 + Math.round((over - 200) / 100), minMass: 0.02 },
    estimate: true,
  };
}

export type Rng = () => number;

/** Apply temperature + nucleus to a probability map and sample one key. */
export function sampleMove(policy: Map<string, number>, temperature: number, topP: number, rng: Rng): string {
  const entries = [...policy.entries()].filter(([, p]) => p > 0);
  if (entries.length === 0) throw new Error("empty policy");
  if (temperature <= 0) return entries.reduce((a, b) => (b[1] > a[1] ? b : a))[0];
  // p^(1/T) is softmax(logit/T) up to normalisation.
  let w = entries.map(([m, p]) => [m, Math.pow(p, 1 / temperature)] as [string, number]);
  const z = w.reduce((s, [, x]) => s + x, 0);
  w = w.map(([m, x]) => [m, x / z]);
  w.sort((a, b) => b[1] - a[1]);
  if (topP < 1) {
    const kept: [string, number][] = [];
    let mass = 0;
    for (const e of w) {
      kept.push(e);
      mass += e[1];
      if (mass >= topP) break;
    }
    const kz = kept.reduce((s, [, x]) => s + x, 0);
    w = kept.map(([m, x]) => [m, x / kz]);
  }
  let r = rng();
  for (const [m, x] of w) {
    r -= x;
    if (r <= 0) return m;
  }
  return w[w.length - 1][0];
}

/** Maia's top candidates for the Stockfish-verified (>2600) mode. */
export function candidatesFor(policy: Map<string, number>, n: number, minMass: number): string[] {
  const sorted = [...policy.entries()].sort((a, b) => b[1] - a[1]);
  const out = sorted.filter(([, p], i) => i === 0 || p >= minMass).slice(0, n).map(([m]) => m);
  return out;
}

/**
 * Pick among verified candidates: best engine score wins; near-ties
 * (within 15 cp) go to the move Maia thinks a human is likelier to play.
 */
export function pickVerified(scored: { uci: string; cp: number; prior: number }[]): string {
  const best = Math.max(...scored.map((s) => s.cp));
  // A forced mate is never "close enough" to a faster one.
  const close = best >= 9000 ? scored.filter((s) => s.cp === best) : scored.filter((s) => s.cp >= best - 15);
  return close.sort((a, b) => b.prior - a.prior)[0].uci;
}

/** Mulberry32 — small seeded RNG for reproducible test matches. */
export function seededRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Convert a centipawn score (side to move) to a win probability, Lichess formula. */
export function winProb(cp: number): number {
  return 1 / (1 + Math.exp(-0.00368208 * cp));
}

/** Mate scores map to large centipawn values for comparisons. */
export function mateToCp(mate: number): number {
  return mate > 0 ? 10000 - mate * 10 : -10000 - mate * 10;
}
