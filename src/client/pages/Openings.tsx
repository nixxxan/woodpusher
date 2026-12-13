// The openings explorer: play moves on the board (or pick a line) and see
// what the position is called and which named lines continue from it.
// Names come from the Lichess chess-openings list (CC0).
import { useEffect, useMemo, useState } from "preact/hooks";
import { Chess } from "chess.js";
import { Board } from "../components/Board";
import { Icon, MoveList, NavButtons } from "../components/GameParts";
import { START_FEN, tryUci, uciOf } from "../../shared/game";
import { BOTS } from "../../shared/bots";
import { myRating, useMe } from "../lib/me";
import { playMoveSound } from "../lib/sound";

/** [eco, name, "e2e4 e7e5 …", epd] */
type Row = [string, string, string, string];
interface Opening {
  eco: string;
  name: string;
  moves: string[];
  epd: string;
}

let listPromise: Promise<Opening[]> | null = null;
function loadOpenings(): Promise<Opening[]> {
  return (listPromise ??= fetch("/openings/list.json")
    .then((r) => {
      if (!r.ok) throw new Error("openings " + r.status);
      return r.json() as Promise<Row[]>;
    })
    .then((rows) => rows.map(([eco, name, m, epd]) => ({ eco, name, moves: m.split(" "), epd })))
    .catch((e) => {
      listPromise = null;
      throw e;
    }));
}

const epdOf = (fen: string) => fen.split(" ").slice(0, 4).join(" ");

/** Good places to start looking around. */
const STARTS = [
  "Italian Game",
  "Ruy Lopez",
  "Sicilian Defense",
  "French Defense",
  "Caro-Kann Defense",
  "Scandinavian Defense",
  "Queen's Gambit",
  "King's Indian Defense",
  "London System",
  "English Opening",
];

/** As many moves as a practice game accepts (BotPlay's ?moves= limit). */
export const MAX_PLIES = 60;

function parseLine(q: URLSearchParams): string[] {
  const raw = q.get("line");
  if (!raw) return [];
  const c = new Chess();
  const out: string[] = [];
  for (const u of raw.split(",").slice(0, MAX_PLIES)) {
    const m = tryUci(c, u);
    if (!m || uciOf(m) !== u) break;
    out.push(u);
  }
  return out;
}

/**
 * A continuation's name without the part it shares with the current one:
 * under "Sicilian Defense: Najdorf Variation", "…: Najdorf Variation, English
 * Attack" reads "English Attack".
 */
function shortName(name: string, here: string | undefined): string {
  if (!here) return name;
  if (name === here) return "Keeps this name";
  for (const sep of [", ", ": "]) {
    if (name.startsWith(here + sep)) return name.slice(here.length + sep.length);
  }
  // Same family, different variation: drop the family.
  const fam = here.split(":")[0];
  if (name.startsWith(fam + ": ")) return name.slice(fam.length + 2);
  return name;
}

export function Openings({ query }: { query: URLSearchParams }) {
  const [list, setList] = useState<Opening[] | null>(null);
  const [error, setError] = useState(false);
  const [line, setLine] = useState<string[]>(() => parseLine(query));
  const [ply, setPly] = useState(line.length);
  const [search, setSearch] = useState("");
  const [flip, setFlip] = useState(false);
  const me = useMe();

  // Back/forward or a link to another line while on this page.
  const wanted = query.get("line") ?? "";
  useEffect(() => {
    if (wanted !== line.slice(0, ply).join(",")) go(parseLine(query));
  }, [wanted]);

  useEffect(() => {
    let live = true;
    loadOpenings()
      .then((l) => live && setList(l))
      .catch(() => live && setError(true));
    return () => {
      live = false;
    };
  }, []);

  // Keep the address in step, so a line can be shared or bookmarked.
  useEffect(() => {
    const shown = line.slice(0, ply);
    // Quietly: a router navigation would re-render the app and scroll to the top.
    history.replaceState(null, "", "/openings" + (shown.length ? "?line=" + shown.join(",") : ""));
  }, [line, ply]);

  const byEpd = useMemo(() => new Map((list ?? []).map((o) => [o.epd, o])), [list]);

  // Every position along the line, with its SAN and name (if it has one).
  const steps = useMemo(() => {
    const c = new Chess();
    const out = [{ fen: START_FEN, san: "", last: undefined as [string, string] | undefined, named: undefined as Opening | undefined }];
    for (const u of line) {
      const m = tryUci(c, u);
      if (!m) break;
      out.push({ fen: c.fen(), san: m.san, last: [m.from, m.to], named: byEpd.get(epdOf(c.fen())) });
    }
    return out;
  }, [line, byEpd]);

  const here = steps[Math.min(ply, steps.length - 1)];
  const shown = line.slice(0, ply);
  // The name of this position, or of the last named one on the way here.
  let nameAt = -1;
  for (let i = ply; i >= 1; i--) {
    if (steps[i]?.named) {
      nameAt = i;
      break;
    }
  }
  const current = nameAt >= 0 ? steps[nameAt].named! : null;
  const beyond = nameAt >= 0 ? ply - nameAt : 0;

  // Named lines that continue from here, grouped by the next move. When the
  // position was reached in another order (a transposition), the lines that
  // continue from the named move order count too.
  const routes = [shown];
  if (current && beyond === 0 && current.moves.join(" ") !== shown.join(" ")) routes.push(current.moves);
  const next = useMemo(() => {
    if (!list) return [];
    const groups = new Map<string, { uci: string; best: Opening; count: number }>();
    for (const o of list) {
      const route = routes.find((r) => o.moves.length > r.length && r.every((u, i) => o.moves[i] === u));
      if (!route) continue;
      const u = o.moves[route.length];
      const g = groups.get(u);
      if (!g) groups.set(u, { uci: u, best: o, count: 1 });
      else {
        g.count++;
        if (o.moves.length < g.best.moves.length) g.best = o;
      }
    }
    const c = new Chess(here.fen);
    return [...groups.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, 12)
      .map((g) => ({ ...g, san: tryUci(new Chess(c.fen()), g.uci)?.san ?? g.uci }));
  }, [list, routes.map((r) => r.join(" ")).join("|"), here.fen]);

  const results = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!list || q.length < 2) return [];
    // One result per name: the shortest line that reaches it.
    const seen = new Set<string>();
    const out: Opening[] = [];
    const hits = list.filter((o) => o.name.toLowerCase().includes(q) || o.eco.toLowerCase() === q).sort((a, b) => a.moves.length - b.moves.length);
    for (const o of hits) {
      if (seen.has(o.name)) continue;
      seen.add(o.name);
      out.push(o);
    }
    return out.sort((a, b) => a.eco.localeCompare(b.eco) || a.name.localeCompare(b.name)).slice(0, 40);
  }, [list, search]);

  const go = (moves: string[]) => {
    setLine(moves);
    setPly(moves.length);
  };
  const play = (uci: string): boolean => {
    const c = new Chess(here.fen);
    const m = tryUci(c, uci);
    if (!m) return false;
    if (ply >= MAX_PLIES) return false; // longer than any practice game can start from
    playMoveSound(m, c.inCheck());
    // Playing from an earlier move starts a new line from there.
    const kept = line.slice(0, ply);
    if (line[ply] === uci) setPly(ply + 1);
    else go([...kept, uci]);
    return true;
  };

  const turn = here.fen.split(" ")[1] === "w" ? "White" : "Black";
  const bot = useMemo(() => {
    const r = myRating(null);
    return [...BOTS].sort((a, b) => Math.abs(a.elo - r) - Math.abs(b.elo - r))[0];
  }, [me]);
  const over = new Chess(here.fen).isGameOver();
  const lineParam = shown.join(",");

  return (
    <div class="analysis-layout openings-layout">
      <div class="analysis-board-col">
        <Board fen={here.fen} orientation={flip ? "black" : "white"} movable="both" lastMove={here.last} onMove={play} />
      </div>
      <aside class="analysis-side">
        <section class="panel opening-now">
          <div class="hub-kicker">Openings</div>
          <div aria-live="polite">
            <h1 class="opening-name">
              {ply === 0 ? "Starting position" : current ? current.name : !list && !error ? "Loading names…" : "Unnamed line"}
            </h1>
            <p class="muted small">
              {current && <span class="eco">{current.eco}</span>}
              {current && beyond > 0 && ` · then ${beyond} more ${beyond === 1 ? "move" : "moves"}`}
              {!current && ply > 0 && list && "No named opening matches this order of moves."}
              {ply === 0 && "Play a move on the board, or pick a line below."}
            </p>
          </div>
          <MoveList moves={steps.slice(1).map((s) => ({ san: s.san }))} current={ply} onSelect={setPly} />
          <NavButtons
            ply={ply}
            max={line.length}
            onGo={setPly}
            extra={
              <>
                <button aria-label="Flip board" title="Flip board" onClick={() => setFlip((f) => !f)}><Icon name="flip" /></button>
                <button aria-label="Start again" title="Start again" disabled={!line.length} onClick={() => go([])}><Icon name="undo" /></button>
              </>
            }
          />
          {over && <p class="muted small opening-over">The game is over in this line, so there's nothing left to practise.</p>}
          {ply > 0 && !over && (
            <div class="btn-row opening-actions">
              <a class="btn" href={`/play/bot/${bot.id}?color=white&moves=${lineParam}`}>Play it as White</a>
              <a class="btn-quiet" href={`/play/bot/${bot.id}?color=black&moves=${lineParam}`}>as Black</a>
              <a class="btn-quiet" href={`/analysis?${new URLSearchParams({ fen: START_FEN, moves: lineParam, title: current?.name ?? "Opening" })}`}>Analyse</a>
            </div>
          )}
          {ply > 0 && !over && <p class="muted small">Against {bot.name} ({bot.elo}), the bot nearest your rating, from this position.</p>}
        </section>

        <section class="panel pad">
          <h2 class="field-label">{turn} to play: named continuations</h2>
          {error ? (
            <p class="form-error" role="alert">Couldn't load the openings. Check your connection and reload.</p>
          ) : !list ? (
            <p class="muted">Loading…</p>
          ) : next.length === 0 ? (
            <p class="muted small">No named line goes further from here. You're on your own.</p>
          ) : (
            <ul class="cont-list">
              {next.map((g) => (
                <li>
                  <button class="cont" onClick={() => play(g.uci)}>
                    <span class="cont-san">{g.san}</span>
                    <span class="cont-name" title={g.best.name}>{shortName(g.best.name, current?.name)}</span>
                    <span class="cont-count muted small">{g.count} {g.count === 1 ? "line" : "lines"}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section class="panel pad">
          <label class="field-label" for="op-search">Find an opening</label>
          <input
            id="op-search"
            class="input"
            type="search"
            placeholder="Name or ECO code, e.g. Najdorf or B90"
            value={search}
            onInput={(e) => setSearch((e.target as HTMLInputElement).value)}
          />
          {search.trim().length >= 2 && (
            <ul class="plain-list search-results">
              {!list && <li class="muted small">{error ? "The opening names didn't load." : "Loading…"}</li>}
              {list && results.length === 0 && <li class="muted small">Nothing by that name.</li>}
              {results.map((o) => (
                <li>
                  <button class="link-btn" onClick={() => go(o.moves)}>
                    <span class="eco">{o.eco}</span> {o.name}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {search.trim().length < 2 && list && (
            <div class="theme-picker starts">
              {STARTS.map((n) => {
                const o = list.filter((x) => x.name === n).sort((a, b) => a.moves.length - b.moves.length)[0];
                return o ? (
                  <button class="chip" onClick={() => go(o.moves)}>{n}</button>
                ) : null;
              })}
            </div>
          )}
        </section>

        <p class="muted small credits">
          Opening names from <a href="https://github.com/lichess-org/chess-openings" rel="noopener" target="_blank">lichess-org/chess-openings</a> (CC0).
        </p>
      </aside>
    </div>
  );
}
