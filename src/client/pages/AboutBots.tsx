import { BOTS, ratingLabel, isEstimate } from "../../shared/bots";
import { planFor } from "../../shared/botpolicy";
import ratingData from "../../shared/rating-results.json";

interface RatingRow { id: string; nominal: number; measured: number; ci: number; games: number }
const results = ratingData as { date: string; games: number; method: string; rows: RatingRow[] };

export function AboutBots() {
  return (
    <article class="prose">
      <h1>How the bots work</h1>
      <p>
        Every bot's moves come from <a href="https://github.com/CSSLab/maia3" target="_blank" rel="noopener">Maia-3</a> (the 5M
        model), a neural network from the University of Toronto's CSSLab trained to predict the move a human of a given rating
        would play. It runs in your browser through <a href="https://www.npmjs.com/package/maia3-js" target="_blank" rel="noopener">maia3-js</a> and
        ONNX Runtime; nothing is sent to a server. Each bot is told its own rating and yours, and sees the last eight positions of
        the game, as Maia was trained to.
      </p>
      <h2>Ratings 600 to 2600</h2>
      <p>
        Maia gives a probability for every legal move. The bot samples a move from that distribution, after trimming the last 3%
        of very unlikely moves. That is how real players at that rating behave: mostly sensible moves, occasionally the kind of
        mistake people at that level actually make. Stockfish is never used to pick these moves, and moves are never randomised
        outside what Maia predicts.
      </p>
      <h2>Below 600 (estimated ratings)</h2>
      <p>
        Maia was not trained on players below about 600, so the youngest bots ask Maia for a 600-rated move and then
        <em> flatten</em> its probabilities (a softmax temperature above 1). They still choose among moves real beginners play,
        just less consistently, which produces the hanging pieces and missed captures of true beginners rather than random noise.
        The temperatures (1.09 for Inés, 1.45 for Walt, 2.0 for Pip) were set from the match results below.
      </p>
      <h2>Above 2600 (estimated ratings)</h2>
      <p>
        Mira asks Maia for a 2600-rated move and <em>sharpens</em> its probabilities (temperature 0.5): she plays the same moves
        strong humans play, but picks the likeliest ones far more consistently. No engine chooses her moves.
      </p>
      <p>
        Sharpening further stopped helping, so The Archivist works differently: Maia at 2600 proposes its two most likely human
        moves and Stockfish, searching only those two, picks the better one at a shallow depth (4). That catches the occasional
        tactic a very strong human would not miss. Stockfish never plays a move Maia did not suggest, and it is never weakened
        with random moves.
      </p>
      <h2>Checking the ratings</h2>
      <p>
        We ran automated bot-against-bot matches ({results.games} games, {results.date}) and fitted ratings to the results.
        {" "}{results.method}
      </p>
      <table class="data">
        <thead>
          <tr><th>Bot</th><th>Listed</th><th>Measured</th><th>±95%</th><th>Games</th><th>Method</th></tr>
        </thead>
        <tbody>
          {BOTS.map((b) => {
            const r = results.rows.find((x) => x.id === b.id);
            const plan = planFor(b.elo);
            return (
              <tr>
                <td>{b.name}</td>
                <td>{ratingLabel(b.elo)}</td>
                <td>{r ? Math.round(r.measured) : "—"}</td>
                <td>{r ? Math.round(r.ci) : "—"}</td>
                <td>{r ? r.games : "—"}</td>
                <td class="small muted">{plan.verify ? "Maia + Stockfish check" : plan.temperature !== 1 ? `Maia ${plan.maiaElo}, T=${plan.temperature.toFixed(2)}` : "Maia"}{isEstimate(b.elo) ? " · estimate" : ""}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p class="small muted">
        Bot-versus-bot results measure strength relative to each other, anchored to Maia's own calibration in the 600–2600 range.
        They are not the same as ratings against people; treat every number as an approximation.
      </p>
    </article>
  );
}
