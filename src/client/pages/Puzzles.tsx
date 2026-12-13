import { useEffect, useRef, useState } from "preact/hooks";
import type { DrawShape } from "chessground/draw";
import { Board } from "../components/Board";
import { parsePuzzle, PuzzleRun, PRACTICE_THEMES, themeName, PUZZLE_RD, type Puzzle, type PuzzleRow } from "../../shared/puzzle";
import { rate, DEFAULT_GLICKO, isProvisional, type Glicko } from "../../shared/glicko2";
import { parseUci, START_FEN } from "../../shared/game";
import { playMoveSound } from "../lib/sound";
import { api, ApiError, loadMe } from "../lib/api";
import { useMe, meKnown } from "../lib/me";
import { navigate } from "../lib/router";
import { radioProps } from "../lib/a11y";

// ---------- puzzle files ----------

let index: Promise<{ bands: { band: number; count: number }[] }> | null = null;
const bandCache = new Map<number, Promise<PuzzleRow[]>>();
function loadIndex() {
  return (index ??= fetch("/puzzles/index.json").then((r) => r.json()));
}
function loadBand(band: number) {
  let p = bandCache.get(band);
  if (!p) {
    p = fetch(`/puzzles/b${band}.json`).then((r) => (r.ok ? r.json() : []));
    bandCache.set(band, p);
  }
  return p;
}

// ---------- what this device remembers ----------

const SEEN_KEY = "wp-puzzles-seen";
const GUEST_KEY = "wp-puzzle-rating";
function seen(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]"));
  } catch {
    return new Set();
  }
}
function markSeen(id: string) {
  const list = [...seen(), id].slice(-5000);
  localStorage.setItem(SEEN_KEY, JSON.stringify(list));
}
interface GuestRating extends Glicko {
  games: number;
  wins: number;
}
function guestRating(): GuestRating {
  try {
    const g = JSON.parse(localStorage.getItem(GUEST_KEY) ?? "null");
    if (g && typeof g.rating === "number") return g;
  } catch {}
  return { ...DEFAULT_GLICKO, games: 0, wins: 0 };
}

const DIFFICULTY = { easier: -300, normal: 0, harder: 300 } as const;
type Difficulty = keyof typeof DIFFICULTY;

/** A random unseen puzzle near the target rating, optionally with a theme. */
async function pickPuzzle(target: number, theme: string | null, avoid: Set<string>): Promise<Puzzle | null> {
  const { bands } = await loadIndex();
  const have = bands.map((b) => b.band);
  const t = Math.max(have[0], Math.min(have[have.length - 1] + 99, target));
  // Nearest bands first, widening until something fits.
  const order = [...have].sort((a, b) => Math.abs(a + 50 - t) - Math.abs(b + 50 - t));
  for (let spread = 150; spread <= 1500; spread += 250) {
    for (const band of order) {
      if (Math.abs(band + 50 - t) > spread + 50) continue;
      const rows = await loadBand(band);
      const fits = rows.filter((r) => !avoid.has(r[0]) && Math.abs(r[3] - t) <= spread && (!theme || r[4].split(" ").includes(theme)));
      if (fits.length) return parsePuzzle(fits[Math.floor(Math.random() * fits.length)], band);
    }
  }
  return null;
}

/** Tags about length or margin, not the idea: not worth showing. */
const META_THEMES = new Set(["oneMove", "short", "long", "veryLong", "advantage", "crushing", "equality", "master", "masterVsMaster", "superGM"]);

// ---------- page ----------

type Phase = "loading" | "intro" | "play" | "solved" | "shown" | "empty";

interface ResultInfo {
  before: number;
  after: number;
  rated: boolean;
  puzzleRating: number;
}

export function Puzzles({ query }: { query: URLSearchParams }) {
  const me = useMe();
  const theme = query.get("theme");
  const diff = (query.get("difficulty") as Difficulty) in DIFFICULTY ? (query.get("difficulty") as Difficulty) : "normal";
  const [guest, setGuest] = useState(guestRating);
  const myRating = me ? (me.ratings.puzzle?.rating ?? 1500) : Math.round(guest.rating);
  const myProvisional = me ? (me.ratings.puzzle?.provisional ?? true) : isProvisional(guest);

  const [puzzle, setPuzzle] = useState<Puzzle | null>(null);
  const run = useRef<PuzzleRun | null>(null);
  const [fen, setFen] = useState(START_FEN);
  const [lastMove, setLastMove] = useState<[string, string] | undefined>();
  const [phase, setPhase] = useState<Phase>("loading");
  const [note, setNote] = useState<{ kind: "good" | "bad" | "info"; text: string } | null>(null);
  const [missed, setMissed] = useState(false);
  const [hint, setHint] = useState(0);
  const [result, setResult] = useState<ResultInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [streak, setStreak] = useState(0);
  const reported = useRef(false);
  const timers = useRef<number[]>([]);
  const later = (fn: () => void, ms: number) => void timers.current.push(window.setTimeout(fn, ms));
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const next = async () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    setPhase("loading");
    setNote(null);
    setResult(null);
    setMissed(false);
    setHint(0);
    setError(null);
    reported.current = false;
    const avoid = seen();
    if (puzzle) avoid.add(puzzle.id);
    const p = await pickPuzzle(myRating + DIFFICULTY[diff], theme, avoid).catch(() => null);
    if (!p) {
      setPhase("empty");
      return;
    }
    const r = new PuzzleRun(p);
    run.current = r;
    setPuzzle(p);
    setFen(p.fen);
    setLastMove(undefined);
    setPhase("intro");
    // The opponent's move that sets the puzzle up.
    later(() => {
      const m = r.start();
      if (!m) return;
      playMoveSound(m, r.chess.inCheck());
      setFen(r.chess.fen());
      setLastMove([m.from, m.to]);
      setPhase("play");
    }, 650);
  };

  // A new puzzle whenever the filters change (and once signed-in status is known).
  const ready = meKnown();
  useEffect(() => {
    if (ready) void next();
  }, [theme, diff, ready]);

  /** Record the outcome once: a miss counts as soon as it happens. */
  const report = async (win: boolean) => {
    const p = puzzle;
    if (!p || reported.current) return;
    reported.current = true;
    markSeen(p.id);
    setStreak((s) => (win ? s + 1 : 0));
    if (me) {
      try {
        const r = await api<ResultInfo>(`/api/puzzles/${encodeURIComponent(p.id)}/result`, { method: "POST", body: { band: p.band, win } });
        setResult(r);
        void loadMe(true);
      } catch (e) {
        setError(e instanceof ApiError ? e.message : "Couldn't save the result.");
      }
    } else {
      const g = guestRating();
      const after = rate(g, [{ opponent: { rating: p.rating, rd: PUZZLE_RD, vol: 0.06 }, score: win ? 1 : 0 }]);
      const stored: GuestRating = { ...after, games: g.games + 1, wins: g.wins + (win ? 1 : 0) };
      localStorage.setItem(GUEST_KEY, JSON.stringify(stored));
      setGuest(stored);
      setResult({ before: Math.round(g.rating), after: Math.round(after.rating), rated: true, puzzleRating: p.rating });
    }
  };

  const onMove = (uci: string): boolean => {
    const r = run.current;
    if (!r || phase !== "play") return false;
    const step = r.play(uci);
    if (step.kind !== "correct") {
      setMissed(true);
      setNote({ kind: "bad", text: "That's not it. Look again — you can keep trying." });
      void report(false);
      return false;
    }
    setHint(0);
    playMoveSound(step.move, r.chess.inCheck() && !step.reply);
    if (step.reply) {
      // Show our move, then the reply a moment later.
      setFen(fenAfter(r, 1));
      setLastMove([step.move.from, step.move.to]);
      const reply = step.reply;
      later(() => {
        playMoveSound(reply, r.chess.inCheck());
        setFen(r.chess.fen());
        setLastMove([reply.from, reply.to]);
      }, 450);
    } else {
      setFen(r.chess.fen());
      setLastMove([step.move.from, step.move.to]);
    }
    if (step.done) {
      setPhase("solved");
      setNote({ kind: "good", text: missed ? "Solved — after a miss, so it counts as a loss." : "Solved!" });
      void report(!missed);
    } else {
      setNote({ kind: "good", text: "Best move. Keep going." });
    }
    return true;
  };

  const showSolution = () => {
    const r = run.current;
    if (!r || phase !== "play") return;
    setMissed(true);
    void report(false);
    setPhase("shown");
    setNote({ kind: "info", text: "Here's the solution." });
    const step = () => {
      const u = r.expected();
      if (!u) return;
      const m = r.chess.move(parseUci(u));
      r.next++;
      playMoveSound(m, r.chess.inCheck());
      setFen(r.chess.fen());
      setLastMove([m.from, m.to]);
      if (!r.done) later(step, 700);
    };
    step();
  };

  const giveHint = () => {
    if (phase !== "play") return;
    if (!missed) {
      setMissed(true);
      void report(false);
    }
    setHint((h) => Math.min(2, h + 1));
  };

  const shapes: DrawShape[] = [];
  const want = run.current?.expected();
  if (want && phase === "play" && hint > 0) {
    const { from, to } = parseUci(want);
    shapes.push(hint === 1 ? { orig: from as never, brush: "yellow" } : { orig: from as never, dest: to as never, brush: "yellow" });
  }

  const setFilter = (k: string, v: string | null) => {
    const q = new URLSearchParams(query);
    if (v === null) q.delete(k);
    else q.set(k, v);
    const s = q.toString();
    navigate("/puzzles" + (s ? "?" + s : ""), true);
  };

  const solver = run.current?.solver ?? "white";
  const finished = phase === "solved" || phase === "shown";
  const analyseHref = puzzle
    ? `/analysis?${new URLSearchParams({ fen: puzzle.fen, moves: puzzle.moves.join(","), side: solver, title: `Puzzle ${puzzle.id}` })}`
    : "";

  return (
    <div class="analysis-layout puzzle-layout">
      <div class="analysis-board-col">
        <Board
          key={puzzle?.id ?? "none"}
          fen={fen}
          orientation={solver}
          movable={phase === "play" ? solver : null}
          lastMove={lastMove}
          onMove={onMove}
          shapes={shapes}
        />
      </div>
      <aside class="analysis-side">
        <section class="panel puzzle-panel" aria-label="Puzzle" data-puzzle={puzzle?.id} data-band={puzzle?.band} data-phase={phase}>
          <div class="puzzle-head">
            <span class={"puzzle-turn " + solver} aria-hidden="true" />
            <div>
              <div class="coach-title">
                {phase === "loading" ? "Finding a puzzle…" : phase === "empty" ? "No puzzle found" : finished ? (phase === "solved" && !missed ? "Solved" : "Puzzle over") : "Your turn"}
              </div>
              <div class="coach-sub">
                {phase === "empty"
                  ? "Try another theme or difficulty."
                  : finished
                    ? `You played ${solver === "white" ? "White" : "Black"}.`
                    : `Find the best move for ${solver === "white" ? "White" : "Black"}.`}
              </div>
            </div>
          </div>
          <div class="puzzle-body">
            <p role="status" class={"puzzle-note " + (note?.kind ?? "")}>{note?.text ?? (phase === "intro" ? "Watch the opponent's move…" : "")}</p>
            {finished && puzzle && (
              <div class="puzzle-facts">
                <p>
                  Puzzle rated <strong>{puzzle.rating}</strong>
                  {result && result.rated && (
                    <>
                      {" · "}your rating {result.after}{" "}
                      <span class={"delta " + (result.after >= result.before ? "up" : "down")}>
                        {result.after >= result.before ? "+" : "−"}
                        {Math.abs(result.after - result.before)}
                      </span>
                    </>
                  )}
                  {result && !result.rated && " · you've tried this one before, so your rating is unchanged"}
                </p>
                <p class="theme-tags">
                  {puzzle.themes.filter((t) => !META_THEMES.has(t)).slice(0, 6).map((t) => (
                    <span class="label-chip">{themeName(t)}</span>
                  ))}
                </p>
              </div>
            )}
            {error && <p class="form-error" role="alert">{error}</p>}
          </div>
          <div class="puzzle-actions">
            {finished || phase === "empty" ? (
              <>
                <button class="btn" onClick={() => void next()}>Next puzzle</button>
                {puzzle && phase !== "empty" && <a class="btn-quiet" href={analyseHref}>Analyse</a>}
              </>
            ) : (
              <>
                <button class="btn-quiet" disabled={phase !== "play" || hint >= 2} onClick={giveHint} title="A hint counts as a miss">
                  {hint === 0 ? "Hint" : "Show the move"}
                </button>
                <button class="btn-quiet" disabled={phase !== "play"} onClick={showSolution}>Show solution</button>
                <button class="btn-quiet" disabled={phase === "loading"} onClick={() => void next()}>Skip</button>
              </>
            )}
          </div>
          {phase === "play" && !missed && hint === 0 && <p class="muted small puzzle-small">A hint or a wrong move counts as a miss for your rating.</p>}
        </section>

        <section class="panel pad">
          <div class="puzzle-rating-row">
            <div>
              <div class="muted small">{me ? "Your puzzle rating" : "Puzzle rating on this device"}</div>
              <div class="acc-num">
                {myRating}
                {myProvisional ? <span>?</span> : null}
              </div>
            </div>
            {streak > 1 && (
              <div class="puzzle-streak">
                <div class="muted small">In a row</div>
                <div class="acc-num">{streak}</div>
              </div>
            )}
          </div>
          {!me && (
            <p class="muted small">
              <a href={`/signup?next=${encodeURIComponent("/puzzles")}`}>Create an account</a> to keep your puzzle rating on every device.
            </p>
          )}
          <div class="field-label">Difficulty</div>
          <div class="seg" role="radiogroup" aria-label="Difficulty">
            {(Object.keys(DIFFICULTY) as Difficulty[]).map((d) => (
              <button {...radioProps(diff === d)} class={"seg-btn" + (diff === d ? " on" : "")} onClick={() => setFilter("difficulty", d === "normal" ? null : d)}>
                {d[0].toUpperCase() + d.slice(1)}
              </button>
            ))}
          </div>
          <div class="field-label">Theme</div>
          <div class="theme-picker" role="radiogroup" aria-label="Theme">
            <button {...radioProps(!theme)} class={"chip" + (!theme ? " on" : "")} onClick={() => setFilter("theme", null)}>Any</button>
            {PRACTICE_THEMES.map((t) => (
              <button {...radioProps(theme === t)} class={"chip" + (theme === t ? " on" : "")} onClick={() => setFilter("theme", t)}>
                {themeName(t)}
              </button>
            ))}
          </div>
        </section>

        <p class="muted small credits">
          Puzzles from the{" "}
          <a href="https://database.lichess.org/#puzzles" rel="noopener" target="_blank">Lichess puzzle database</a> (CC0).
          {puzzle && finished && (
            <>
              {" "}This one is{" "}
              <a href={`https://lichess.org/training/${puzzle.id}`} rel="noopener" target="_blank">#{puzzle.id}</a>.
            </>
          )}
        </p>
      </aside>
    </div>
  );
}

/** The position after the solver's move but before the reply. */
function fenAfter(r: PuzzleRun, back: number): string {
  const undone = [];
  for (let i = 0; i < back; i++) undone.push(r.chess.undo());
  const f = r.chess.fen();
  for (const m of undone.reverse()) if (m) r.chess.move(m);
  return f;
}
