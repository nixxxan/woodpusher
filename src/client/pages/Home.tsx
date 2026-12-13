import { TIME_CONTROLS, tcParam, tcLabel, speedOf } from "../lib/timecontrols";
import { navigate } from "../lib/router";
import { unlockAudio } from "../lib/sound";

export function Home() {
  return (
    <div class="home">
      <section class="start">
        <h1 class="section-title">Start a game</h1>
        <p class="lede">Two players, one screen. Tap a clock to begin.</p>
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
          <button class="tc" onClick={() => navigate(`/play/local?tc=none`)}>
            <span class="tc-main">∞</span>
            <span class="tc-sub">no clock</span>
          </button>
        </div>
      </section>
    </div>
  );
}
