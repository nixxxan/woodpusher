import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Chess } from "chess.js";
import type { DrawShape } from "chessground/draw";
import { Board } from "../components/Board";
import { MoveList, NavButtons, Icon, type MoveRow } from "../components/GameParts";
import { EvalBar, EvalGraph, formatScore } from "../components/EvalParts";
import { localGames, type LocalGame } from "../lib/history";
import { runReview, fensOf, type PositionInfo, type Review } from "../lib/reviewrun";
import { LABEL_GLYPH, LABEL_TEXT, reviewSummary, numberedLine, sanLine, type Label } from "../../shared/review";
import { START_FEN, parseUci } from "../../shared/game";
import { navigate } from "../lib/router";

interface Source {
  id: string | null;
  title: string;
  startFen: string;
  ucis: string[];
  you: "white" | "black";
  /** false for pasted games: we don't know which side the reader played */
  youKnown: boolean;
  white: string;
  black: string;
  result: string;
}

function fromLocal(g: LocalGame): Source {
  return {
    id: g.id,
    title: g.kind === "local" ? "Two players, one screen" : `vs ${g.opponent}`,
    startFen: g.startFen,
    ucis: g.ucis,
    you: g.color,
    youKnown: g.kind !== "local",
    white: g.color === "white" ? "You" : g.opponent,
    black: g.color === "black" ? "You" : g.opponent,
    result: g.result,
  };
}

/** Parse pasted PGN movetext (tags ignored) into UCI moves. */
function fromPgn(text: string): Source | null {
  const c = new Chess();
  try {
    c.loadPgn(text, { strict: false });
  } catch {
    return null;
  }
  const h = c.history({ verbose: true });
  if (!h.length) return null;
  const raw = c.getHeaders();
  // chess.js fills missing tags with "?"; treat those as absent.
  const headers: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(raw)) if (v && v !== "?" && v !== "????.??.??") headers[k] = v;
  const fen = headers.FEN ?? START_FEN;
  return {
    id: null,
    title: "Pasted game",
    startFen: fen,
    ucis: h.map((m) => m.from + m.to + (m.promotion ?? "")),
    you: "white",
    youKnown: false,
    white: headers.White ?? "White",
    black: headers.Black ?? "Black",
    result: headers.Result ?? "*",
  };
}

export function Analysis({ query }: { query: URLSearchParams }) {
  const local = query.get("local");
  const [pasted, setPasted] = useState<Source | null>(null);
  const source = useMemo<Source | null>(() => {
    if (pasted) return pasted;
    const games = localGames();
    if (local === "last") return games[0] ? fromLocal(games[0]) : null;
    const g = local ? games.find((x) => x.id === local) : null;
    return g ? fromLocal(g) : null;
  }, [local, pasted]);

  if (!source) return <AnalysisPicker onPaste={setPasted} />;
  return <AnalysisBoard key={source.id ?? source.ucis.join("")} source={source} />;
}

function AnalysisPicker({ onPaste }: { onPaste: (s: Source) => void }) {
  const games = localGames().slice(0, 30);
  const [text, setText] = useState("");
  const [err, setErr] = useState("");
  return (
    <div class="page-narrow">
      <h1 class="section-title">Analysis</h1>
      <p class="muted">Pick one of your games, or paste a PGN. Stockfish runs in your browser.</p>
      <div class="panel pad">
        <label class="field-label" for="pgn">Paste PGN</label>
        <textarea id="pgn" class="pgn-box" rows={5} value={text} onInput={(e) => setText((e.target as HTMLTextAreaElement).value)} placeholder="1. e4 e5 2. Nf3 Nc6 …" />
        {err && <p class="form-error">{err}</p>}
        <button
          class="btn"
          onClick={() => {
            const s = fromPgn(text);
            if (!s) setErr("That doesn't look like a PGN chess.js can read.");
            else onPaste(s);
          }}
        >
          Analyse
        </button>
      </div>
      <h2 class="band-title">Your recent games</h2>
      {games.length === 0 ? (
        <p class="muted">No finished games on this device yet. <a href="/">Play one</a>.</p>
      ) : (
        <ul class="game-list">
          {games.map((g) => (
            <li>
              <a href={`/analysis?local=${g.id}`}>
                <span class={"result-dot " + resultClass(g)} aria-hidden="true" />
                <span class="gl-opp">{g.kind === "local" ? "Two players" : g.opponent}</span>
                <span class="gl-meta">{g.result} · {g.sans.length ? Math.ceil(g.sans.length / 2) : 0} moves · {g.tc}</span>
                <span class="gl-date">{new Date(g.date).toLocaleDateString()}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function resultClass(g: LocalGame): string {
  if (g.result === "1/2-1/2") return "draw";
  const won = (g.result === "1-0" && g.color === "white") || (g.result === "0-1" && g.color === "black");
  return g.kind === "local" ? "draw" : won ? "win" : "loss";
}

const MARK_LABELS: Label[] = ["inaccuracy", "mistake", "blunder"];

function AnalysisBoard({ source }: { source: Source }) {
  const { fens, sans } = useMemo(() => fensOf(source.startFen, source.ucis), [source]);
  const total = sans.length;
  const [ply, setPly] = useState(total);
  const [flipped, setFlipped] = useState(source.you === "black");
  const [positions, setPositions] = useState<PositionInfo[]>([]);
  const [review, setReview] = useState<Review | null>(null);
  const [progress, setProgress] = useState(0);
  const [showBest, setShowBest] = useState(true);
  const cancelled = useRef(false);

  useEffect(() => {
    cancelled.current = false;
    void runReview(
      source.id,
      source.startFen,
      source.ucis,
      (done, all, pos) => {
        setProgress(done / all);
        setPositions([...pos]);
      },
      () => cancelled.current,
    ).then((r) => {
      if (r && !cancelled.current) {
        setReview(r);
        setPositions(r.positions);
        setProgress(1);
      }
    });
    return () => {
      cancelled.current = true;
    };
  }, [source]);

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if ((e.target as Element | null)?.closest?.("input,textarea,select,[contenteditable]")) return;
      if (e.key === "ArrowLeft") { e.preventDefault(); setPly((p) => Math.max(0, p - 1)); }
      else if (e.key === "ArrowRight") { e.preventDefault(); setPly((p) => Math.min(total, p + 1)); }
      else if (e.key === "Home") setPly(0);
      else if (e.key === "End") setPly(total);
      else if (e.key === "f") setFlipped((f) => !f);
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [total]);

  const pos = positions[ply];
  const fen = fens[ply];
  const whiteToMove = fen.split(" ")[1] === "w";
  const mv = review?.moves[ply - 1];
  const rows: MoveRow[] = sans.map((san, i) => {
    const l = review?.moves[i]?.label;
    const g = l ? LABEL_GLYPH[l] : undefined;
    return { san, label: g, labelClass: l && g ? l : undefined };
  });
  const last = ply > 0 ? parseUci(source.ucis[ply - 1]) : null;
  const shapes: DrawShape[] = [];
  if (showBest && pos?.pv[0] && ply < total + 1) {
    const b = parseUci(pos.pv[0]);
    shapes.push({ orig: b.from as any, dest: b.to as any, brush: "blue" });
  }
  if (mv && MARK_LABELS.includes(mv.label) && positions[ply - 1]?.pv[0]) {
    const b = parseUci(positions[ply - 1].pv[0]);
    shapes.push({ orig: b.from as any, dest: b.to as any, brush: "green" });
  }
  const bestLine = pos?.pv.length ? numberedLine(fen, sanLine(fen, pos.pv, 8)) : "";
  const marks = review ? review.moves.filter((m) => MARK_LABELS.includes(m.label)).map((m) => ({ ply: m.ply, kind: m.label })) : [];

  return (
    <div class="analysis-layout">
      <div class="analysis-board-col">
        <div class="analysis-board-row">
          <EvalBar white={pos ? pos.white : null} text={formatScore(pos?.score, whiteToMove)} flipped={flipped} />
          <Board
            fen={fen}
            orientation={flipped ? "black" : "white"}
            movable={null}
            viewOnly
            lastMove={last ? [last.from, last.to] : undefined}
            shapes={shapes}
          />
        </div>
        <div class="analysis-names">
          <span>{source.white} <span class="muted">vs</span> {source.black}</span>
          <span class="muted">{source.result}</span>
        </div>
      </div>
      <aside class="analysis-side">
        <section class="panel coach-panel" aria-live="polite">
          <div class="coach-head">
            <span class="coach-mark" aria-hidden="true"><Icon name="coach" /></span>
            <div>
              <div class="coach-title">Coach</div>
              <div class="coach-sub">
                {progress < 1 ? `Stockfish is reviewing the game… ${Math.round(progress * 100)}%` : review ? summaryLine(review, source) : ""}
              </div>
            </div>
          </div>
          {progress < 1 && <div class="progress"><div style={{ width: `${progress * 100}%` }} /></div>}
          <div class="coach-body">
            {ply === 0 ? (
              <p>Starting position. Use the arrows, the move list or the graph to step through the game.</p>
            ) : mv ? (
              <>
                <p class="coach-move">
                  <strong>{numberedLine(fens[ply - 1], [mv.san])}</strong>{" "}
                  <span class={"label-chip " + mv.label}>{LABEL_TEXT[mv.label]}</span>
                </p>
                <p>{mv.comment}</p>
              </>
            ) : (
              <p class="muted">Waiting for the engine to reach this move…</p>
            )}
          </div>
          {review && (
            <div class="acc-row">
              <AccuracyCell name={source.white} side="white" review={review} />
              <AccuracyCell name={source.black} side="black" review={review} />
            </div>
          )}
        </section>
        <section class="panel">
          <EvalGraph whites={positions.map((p) => p?.white)} total={total} current={ply} marks={marks} onSelect={setPly} />
          <div class="engine-line">
            <span class="eval-num">{formatScore(pos?.score, whiteToMove) || "…"}</span>
            <span class="pv">{bestLine || (pos ? "Game over" : "")}</span>
          </div>
          <MoveList moves={rows} current={ply} onSelect={setPly} />
          <NavButtons
            ply={ply}
            max={total}
            onGo={(n) => setPly(Math.max(0, Math.min(total, n)))}
            extra={
              <button class="nav-btn" title="Flip board" aria-label="Flip board" onClick={() => setFlipped((f) => !f)}>
                <Icon name="flip" />
              </button>
            }
          />
          <div class="panel-controls">
            <label class="toggle">
              <input type="checkbox" checked={showBest} onChange={(e) => setShowBest((e.target as HTMLInputElement).checked)} />
              Show best move arrow
            </label>
            <button class="btn-quiet" onClick={() => navigate("/analysis")}>Other games</button>
          </div>
        </section>
      </aside>
    </div>
  );
}

function summaryLine(r: Review, src: Source): string {
  if (src.youKnown) return "You: " + reviewSummary(src.you, r.moves, r.accuracy[src.you]);
  return `${src.white}: ${reviewSummary("white", r.moves, r.accuracy.white)}`;
}

function AccuracyCell({ name, side, review }: { name: string; side: "white" | "black"; review: Review }) {
  const acc = review.accuracy[side];
  const mine = review.moves.filter((m) => m.mover === side);
  const n = (l: Label) => mine.filter((m) => m.label === l).length;
  return (
    <div class="acc-cell">
      <div class="acc-name"><span class={"side-dot " + side} aria-hidden="true" />{name}</div>
      <div class="acc-num">{acc === null ? "–" : Math.round(acc)}<span>%</span></div>
      <div class="acc-counts">
        <span class="label-chip inaccuracy" title="Inaccuracies">{n("inaccuracy")} ?!</span>
        <span class="label-chip mistake" title="Mistakes">{n("mistake")} ?</span>
        <span class="label-chip blunder" title="Blunders">{n("blunder")} ??</span>
      </div>
    </div>
  );
}
