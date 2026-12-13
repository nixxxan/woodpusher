import { useEffect, useRef, useState } from "preact/hooks";
import { BOTS, ratingLabel, isEstimate, type Bot } from "../../shared/bots";
import { Avatar } from "../components/Avatar";
import { TIME_CONTROLS, tcLabel, tcParam } from "../lib/timecontrols";
import { navigate } from "../lib/router";
import { prefs, setPrefs } from "../lib/prefs";
import { unlockAudio } from "../lib/sound";
import type { TimeControl } from "../../shared/clock";

export function startBotGame(bot: Bot, tc?: TimeControl | null, color?: string, coach?: boolean) {
  const p = prefs();
  const t = tc === undefined ? p.botTc : tc;
  const c = color ?? p.botColor;
  const withCoach = coach ?? p.coach;
  setPrefs({ lastBot: bot.id });
  unlockAudio();
  navigate(`/play/bot/${bot.id}?tc=${tcParam(t)}&color=${c}${withCoach ? "&coach=1" : ""}`);
}

export function Bots() {
  const [sel, setSel] = useState<Bot | null>(null);
  const [tc, setTc] = useState<TimeControl | null>(prefs().botTc);
  const [color, setColor] = useState(prefs().botColor);
  const sheetRef = useRef<HTMLDivElement>(null);
  // Dialog focus: move in on open, keep it inside, give it back on close.
  useEffect(() => {
    if (!sel) return;
    const opener = document.activeElement as HTMLElement | null;
    sheetRef.current?.querySelector<HTMLElement>(".btn")?.focus();
    return () => opener?.focus?.();
  }, [sel?.id]);
  function sheetKeys(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      setSel(null);
      return;
    }
    if (e.key !== "Tab" || !sheetRef.current) return;
    const items = [...sheetRef.current.querySelectorAll<HTMLElement>("button, a[href]")].filter((el) => !(el as HTMLButtonElement).disabled);
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }
  const bands = [
    { name: "Just starting", test: (e: number) => e < 800 },
    { name: "Casual", test: (e: number) => e >= 800 && e < 1400 },
    { name: "Club players", test: (e: number) => e >= 1400 && e < 2000 },
    { name: "Experts", test: (e: number) => e >= 2000 && e < 2500 },
    { name: "Masters", test: (e: number) => e >= 2500 },
  ];
  return (
    <div class="bots-page">
      <h1 class="section-title">Bots</h1>
      <p class="lede">
        Every bot plays human moves from <a href="https://github.com/CSSLab/maia3" target="_blank" rel="noopener">Maia-3</a>,
        a neural network trained on millions of real games, set to that character's rating. It runs on your device.
        Ratings marked ~ are outside Maia's 600–2600 range and are estimates; see <a href="/about/bots">how they work</a>.
      </p>
      {bands.map((band) => (
        <section class="bot-band">
          <h2 class="band-title">{band.name}</h2>
          <div class="bot-grid">
            {BOTS.filter((b) => band.test(b.elo)).map((b) => (
              <button class={"bot-card" + (sel?.id === b.id ? " on" : "")} onClick={() => setSel(b)}>
                <Avatar spec={b.avatar} size={72} />
                <span class="bot-card-text">
                  <span class="bot-name">{b.name}</span>
                  <span class="bot-elo">{ratingLabel(b.elo)}{isEstimate(b.elo) && <span class="est">estimate</span>}</span>
                  <span class="bot-tag">{b.tagline}</span>
                </span>
              </button>
            ))}
          </div>
        </section>
      ))}
      {sel && (
        <div class="sheet-backdrop" onClick={() => setSel(null)}>
          <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title" ref={sheetRef} onKeyDown={sheetKeys} onClick={(e) => e.stopPropagation()}>
            <div class="sheet-head">
              <Avatar spec={sel.avatar} size={84} />
              <div>
                <h2 id="sheet-title">{sel.name} <span class="muted">{ratingLabel(sel.elo)}</span>{isEstimate(sel.elo) && <span class="est">estimate</span>}</h2>
                <p class="bot-bio">{sel.bio}</p>
              </div>
            </div>
            <div class="kicker" id="sheet-clock">Clock</div>
            <div class="chip-row" role="group" aria-labelledby="sheet-clock">
              {[null, ...TIME_CONTROLS].map((t) => (
                <button aria-pressed={sameTc(t, tc)} class={"chip" + (sameTc(t, tc) ? " on" : "")} onClick={() => setTc(t)}>{t ? tcLabel(t) : "None"}</button>
              ))}
            </div>
            <div class="kicker" id="sheet-side">You play</div>
            <div class="seg" role="group" aria-labelledby="sheet-side">
              {(["white", "random", "black"] as const).map((c) => (
                <button aria-pressed={color === c} class={color === c ? "on" : ""} onClick={() => setColor(c)}>{c[0].toUpperCase() + c.slice(1)}</button>
              ))}
            </div>
            <div class="sheet-actions">
              <button class="btn btn-lg" onClick={() => { setPrefs({ botTc: tc, botColor: color }); startBotGame(sel, tc, color); }}>
                Play {sel.name}
              </button>
              <button class="btn-quiet" onClick={() => setSel(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function sameTc(a: TimeControl | null, b: TimeControl | null) {
  if (!a || !b) return a === b;
  return a.initial === b.initial && a.increment === b.increment;
}
