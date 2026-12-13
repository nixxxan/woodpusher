// Glicko-2 (Mark Glickman, "Example of the Glicko-2 system", 2013).
// Ratings are kept on the familiar Glicko scale (1500 / 350); the maths
// runs on Glicko-2's internal scale. We rate after every game (a rating
// period of one game), as Lichess does.

export interface Glicko {
  rating: number;
  rd: number;
  vol: number;
}

export const DEFAULT_GLICKO: Glicko = { rating: 1500, rd: 350, vol: 0.06 };

const SCALE = 173.7178;
/** System constant: how much volatility may change. 0.3–1.2 is typical. */
const TAU = 0.5;
const EPS = 0.000001;
export const MIN_RD = 45;
export const MAX_RD = 350;

const g = (phi: number) => 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI));
const E = (mu: number, muj: number, phij: number) => 1 / (1 + Math.exp(-g(phij) * (mu - muj)));

export interface Result {
  opponent: Glicko;
  /** 1 win, 0.5 draw, 0 loss */
  score: number;
}

/** Update a player's rating after a set of results (one rating period). */
export function rate(player: Glicko, results: Result[]): Glicko {
  const mu = (player.rating - 1500) / SCALE;
  const phi = player.rd / SCALE;
  const sigma = player.vol;

  if (results.length === 0) {
    // No games: only the deviation grows.
    const phiStar = Math.sqrt(phi * phi + sigma * sigma);
    return { rating: player.rating, rd: Math.min(MAX_RD, phiStar * SCALE), vol: sigma };
  }

  let vInv = 0;
  let deltaSum = 0;
  for (const r of results) {
    const muj = (r.opponent.rating - 1500) / SCALE;
    const phij = r.opponent.rd / SCALE;
    // Clamp so an extreme mismatch can't make the variance infinite.
    const e = Math.min(1 - 1e-9, Math.max(1e-9, E(mu, muj, phij)));
    const gj = g(phij);
    vInv += gj * gj * e * (1 - e);
    deltaSum += gj * (r.score - e);
  }
  const v = 1 / vInv;
  const delta = v * deltaSum;

  // Step 5: new volatility by the Illinois algorithm.
  const a = Math.log(sigma * sigma);
  const f = (x: number) => {
    const ex = Math.exp(x);
    return (ex * (delta * delta - phi * phi - v - ex)) / (2 * (phi * phi + v + ex) ** 2) - (x - a) / (TAU * TAU);
  };
  let A = a;
  let B: number;
  if (delta * delta > phi * phi + v) {
    B = Math.log(delta * delta - phi * phi - v);
  } else {
    let k = 1;
    while (f(a - k * TAU) < 0) k++;
    B = a - k * TAU;
  }
  let fA = f(A);
  let fB = f(B);
  let guard = 0;
  while (Math.abs(B - A) > EPS && guard++ < 200) {
    if (fB === fA) break;
    const C = A + ((A - B) * fA) / (fB - fA);
    const fC = f(C);
    if (fC * fB <= 0) {
      A = B;
      fA = fB;
    } else {
      fA = fA / 2;
    }
    B = C;
    fB = fC;
  }
  const sigmaNew = Math.exp(A / 2);

  const phiStar = Math.sqrt(phi * phi + sigmaNew * sigmaNew);
  const phiNew = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
  const muNew = mu + phiNew * phiNew * deltaSum;

  return {
    rating: muNew * SCALE + 1500,
    rd: Math.max(MIN_RD, Math.min(MAX_RD, phiNew * SCALE)),
    vol: sigmaNew,
  };
}

/** Rate one game for both players. `score` is White's score. */
export function rateGame(white: Glicko, black: Glicko, score: number): { white: Glicko; black: Glicko } {
  return {
    white: rate(white, [{ opponent: black, score }]),
    black: rate(black, [{ opponent: white, score: 1 - score }]),
  };
}

/** A rating is shown with "?" while it is still provisional (as on Lichess). */
export function isProvisional(r: Glicko): boolean {
  return r.rd > 110;
}

/**
 * Grow RD for time spent inactive. `periods` is the number of rating
 * periods (we use days) since the last game.
 */
/** One rating period, for RD growth while a player is inactive. */
export const PERIOD_MS = 7 * 864e5;

export function decay(r: Glicko, periods: number): Glicko {
  if (periods <= 0) return r;
  const phi = r.rd / SCALE;
  const phiNew = Math.sqrt(phi * phi + periods * r.vol * r.vol);
  return { ...r, rd: Math.min(MAX_RD, phiNew * SCALE) };
}
