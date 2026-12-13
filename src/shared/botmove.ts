// The single place where a bot turns Maia's prediction into a move. Used by
// the site and by scripts/rating-match.mjs, so measured ratings describe the
// exact code players face.
import { Chess } from "chess.js";
import { tryUci } from "./game";
import { planFor, sampleMove, candidatesFor, pickVerified, type Rng } from "./botpolicy";
import { lineCp, type SearchOptions, type SearchResult } from "./uci";

export interface Searcher {
  search(fen: string, moves: string[], opts: SearchOptions): Promise<SearchResult>;
}

export async function chooseBotMove(
  elo: number,
  fen: string,
  policy: Map<string, number>,
  engine: Searcher | null,
  rng: Rng,
): Promise<string> {
  const plan = planFor(elo);
  if (!plan.verify) return sampleMove(policy, plan.temperature, plan.topP, rng);
  const cands = candidatesFor(policy, plan.verify.candidates, plan.verify.minMass);
  if (cands.length === 1 || !engine) return cands[0];
  const r = await engine.search(fen, [], { depth: plan.verify.depth, multipv: cands.length, searchmoves: cands });
  const scored = r.lines
    .filter((l) => l.pv[0])
    .map((l) => ({ uci: l.pv[0], cp: lineCp(l), prior: policy.get(l.pv[0]) ?? 0 }));
  return scored.length ? pickVerified(scored) : cands[0];
}

/**
 * Maia-3 reads at most the last 8 moves; when the game is longer, the base
 * position must move forward too.
 */
export function historyFor(startFen: string, ucis: string[]): { baseFen: string; moves: string[] } {
  if (ucis.length <= 8) return { baseFen: startFen, moves: ucis };
  const c = new Chess(startFen);
  const cut = ucis.length - 8;
  for (let i = 0; i < cut; i++) tryUci(c, ucis[i]);
  return { baseFen: c.fen(), moves: ucis.slice(cut) };
}

/** The opponent rating Maia is told: clamped to the range it was trained on. */
export function maiaOppo(elo: number): number {
  return Math.max(600, Math.min(2600, Math.round(elo)));
}
