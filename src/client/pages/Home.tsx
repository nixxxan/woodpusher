import { radioProps } from "../lib/a11y";
import { useState } from "preact/hooks";
import { TIME_CONTROLS, tcParam, tcLabel, speedOf } from "../lib/timecontrols";
import { parseTcKey } from "../../shared/protocol";

const ONLINE_QUICK = ["60+0", "180+0", "180+2", "300+0", "300+3", "600+0", "600+5", "900+10"];
import { navigate } from "../lib/router";
import { unlockAudio } from "../lib/sound";
import { ReplayBoard, OPERA_GAME } from "../components/ReplayBoard";
import { BOTS, botById, ratingLabel, isEstimate } from "../../shared/bots";
import { Avatar } from "../components/Avatar";
import { prefs, setPrefs } from "../lib/prefs";
import { startBotGame, sameTc } from "./Bots";
import type { TimeControl } from "../../shared/clock";

const QUICK_TCS: (TimeControl | null)[] = [
  { initial: 180, increment: 2 },
  { initial: 300, increment: 0 },
  { initial: 600, increment: 0 },
  { initial: 900, increment: 10 },
  null,
];

export function Home() {
  const [tc, setTc] = useState<TimeControl | null>(prefs().botTc);
  const last = botById(prefs().lastBot ?? "") ?? botById("mei")!;
  const [coach, setCoach] = useState(prefs().coach);
  const toggleCoach = () => {
    setCoach(!coach);
    setPrefs({ coach: !coach });
  };
  const pick = (t: TimeControl | null) => {
    setTc(t);
    setPrefs({ botTc: t });
  };
  return (
    <div class="home">
      <div class="home-main">
        <section class="panel play-panel">
          <div class="play-head">
            <h1 class="section-title">Play a bot</h1>
            <div class="chip-row compact" role="radiogroup" aria-label="Clock">
              {QUICK_TCS.map((t) => (
                <button {...radioProps(sameTc(t, tc))} class={"chip" + (sameTc(t, tc) ? " on" : "")} onClick={() => pick(t)}>
                  {t ? tcLabel(t) : "No clock"}
                </button>
              ))}
            </div>
          </div>
          <button class="quick-start" onClick={() => startBotGame(last, tc, undefined, coach)}>
            <Avatar spec={last.avatar} size={56} />
            <span class="qs-text">
              <span class="qs-title">Play {last.name} now</span>
              <span class="qs-sub">{ratingLabel(last.elo)} · {tc ? tcLabel(tc) : "no clock"}{coach ? " · with the coach" : ""} · tap a face below to pick someone else</span>
            </span>
            <span class="qs-go" aria-hidden="true">Play</span>
          </button>
          <div class="bot-strip" role="group" aria-label="Bots: tap one to play">
            {BOTS.map((b) => (
              <button class="bot-face" onClick={() => startBotGame(b, tc, undefined, coach)} title={`${b.name} — ${b.tagline}`}>
                <Avatar spec={b.avatar} size={64} />
                <span class="bf-name">{b.name.replace("Sister ", "Sr. ")}</span>
                <span class="bf-elo" title={isEstimate(b.elo) ? "Estimated rating" : undefined}>{ratingLabel(b.elo)}</span>
              </button>
            ))}
          </div>
          <div class="play-foot">
            <label class="toggle coach-toggle">
              <input type="checkbox" checked={coach} onChange={toggleCoach} />
              <span><strong>Play with the coach</strong><span class="coach-more"> — warnings, hints and a comment on every mistake</span></span>
            </label>
            <span class="see-all-wrap">
              <a class="see-all" href="/bots">All bots, with their stories →</a>
              <small class="muted">~ marks an estimated rating</small>
            </span>
          </div>
        </section>

        <section class="panel">
          <div class="play-head">
            <h2 class="section-title">Play a person online</h2>
            <a class="see-all" href="/play/friend">Challenge a friend →</a>
          </div>
          <div class="tc-grid">
            {ONLINE_QUICK.map((k) => {
              const t = parseTcKey(k)!;
              return (
                <button class="tc" onClick={() => { unlockAudio(); navigate(`/play/online?tc=${encodeURIComponent(k)}&go=1`); }}>
                  <span class="tc-main">{tcLabel(t)}</span>
                  <span class="tc-sub">{speedOf(t)}</span>
                </button>
              );
            })}
          </div>
        </section>

        <section class="panel">
          <h2 class="section-title">Two players, one screen</h2>
          <div class="tc-grid">
            {TIME_CONTROLS.slice(0, 8).map((t) => (
              <button class="tc" onClick={() => { unlockAudio(); navigate(`/play/local?tc=${tcParam(t)}`); }}>
                <span class="tc-main">{tcLabel(t)}</span>
              </button>
            ))}
            <button class="tc" onClick={() => { unlockAudio(); navigate(`/play/local?tc=none`); }}>
              <span class="tc-main">—</span>
              <span class="tc-sub">no clock</span>
            </button>
          </div>
        </section>
      </div>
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
