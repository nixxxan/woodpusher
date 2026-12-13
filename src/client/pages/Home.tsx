import { TIME_CONTROLS, tcParam, tcLabel, speedOf } from "../lib/timecontrols";
import { navigate } from "../lib/router";
import { unlockAudio } from "../lib/sound";
import { ReplayBoard, OPERA_GAME } from "../components/ReplayBoard";

export function Home() {
  return (
    <div class="home">
      <section class="start panel">
        <h1 class="section-title">Start a game</h1>
        <p class="lede">Two players, one screen. Pick a clock and the game begins.</p>
        <div class="tc-grid">
          {TIME_CONTROLS.map((tc) => (
            <button
              class="tc"
              onClick={() => {
                unlockAudio();
                navigate(`/play/local?tc=${tcParam(tc)}`);
              }}
            >
              <span class="tc-main">{tcLabel(tc)}</span>
              <span class="tc-sub">{speedOf(tc)}</span>
            </button>
          ))}
          <button class="tc" onClick={() => { unlockAudio(); navigate(`/play/local?tc=none`); }}>
            <span class="tc-main">—</span>
            <span class="tc-sub">no clock</span>
          </button>
        </div>
      </section>
      <aside class="home-aside">
        <ReplayBoard
          pgnMoves={OPERA_GAME}
          title="Paris, 1858 — the Opera Game"
          caption="Paul Morphy, playing from a box at the opera, finishes in seventeen moves with a queen sacrifice and mate on d8."
        />
      </aside>
    </div>
  );
}
