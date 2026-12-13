// Learn: the lesson list, and the lesson player.
import { useEffect, useRef, useState } from "preact/hooks";
import type { DrawShape } from "chessground/draw";
import { Board } from "../components/Board";
import { Icon } from "../components/GameParts";
import { LESSONS, lessonById, StepRun, type Lesson } from "../../shared/lessons";
import { parseUci } from "../../shared/game";
import { playMoveSound } from "../lib/sound";

const DONE_KEY = "wp-lessons-done";
function doneLessons(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(DONE_KEY) ?? "[]"));
  } catch {
    return new Set();
  }
}
function markDone(id: string) {
  try {
    localStorage.setItem(DONE_KEY, JSON.stringify([...doneLessons(), id]));
  } catch {}
}

export function Learn() {
  const done = doneLessons();
  return (
    <div class="learn">
      <h1 class="section-title">Learn</h1>
      <div class="learn-grid">
        <a class="panel pad learn-card learn-feature" href="/openings">
          <div class="hub-kicker">Openings explorer</div>
          <h2 class="hub-title">Every named opening, move by move</h2>
          <p class="muted">Play moves on the board to see what the position is called and how the main lines go on. Then try one against a bot.</p>
        </a>
        <a class="panel pad learn-card learn-feature" href="/puzzles">
          <div class="hub-kicker">Puzzles</div>
          <h2 class="hub-title">Practise tactics at your level</h2>
          <p class="muted">Real positions from real games, picked near your puzzle rating. Filter by theme: forks, pins, mates.</p>
        </a>
      </div>
      <h2 class="band-title">Lessons</h2>
      <ol class="lesson-list">
        {LESSONS.map((l, i) => (
          <li>
            <a class={"lesson-row" + (done.has(l.id) ? " done" : "")} href={`/learn/${l.id}`}>
              <span class="lesson-num" aria-hidden="true">{done.has(l.id) ? "✓" : i + 1}</span>
              <span class="lesson-text">
                <span class="lesson-title">{l.title}</span>
                <span class="muted small">{l.summary}</span>
              </span>
              <span class="lesson-meta muted small">
                {l.level} · {l.steps.length} {l.steps.length === 1 ? "step" : "steps"}
                {done.has(l.id) && <span class="sr-only"> · done</span>}
              </span>
            </a>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function LessonPage({ id }: { id: string }) {
  const lesson = lessonById(id);
  if (!lesson) {
    return (
      <div class="empty-state">
        <h1>No such lesson</h1>
        <p><a href="/learn">All lessons</a></p>
      </div>
    );
  }
  return <LessonPlayer lesson={lesson} key={lesson.id} />;
}

function LessonPlayer({ lesson }: { lesson: Lesson }) {
  const [stepNo, setStepNo] = useState(0);
  const step = lesson.steps[stepNo];
  const side = step.fen.split(" ")[1] === "w" ? "white" : "black";
  const run = useRef(new StepRun(step));
  const [fen, setFen] = useState(step.fen);
  const [lastMove, setLastMove] = useState<[string, string] | undefined>();
  const [note, setNote] = useState<{ kind: "good" | "bad" | "info"; text: string } | null>(null);
  const [finished, setFinished] = useState(false);
  const [hint, setHint] = useState(false);
  const [busy, setBusy] = useState(false);
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  const start = (n: number) => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    const s = lesson.steps[n];
    run.current = new StepRun(s);
    setStepNo(n);
    setFen(s.fen);
    setLastMove(undefined);
    setNote(null);
    setFinished(false);
    setHint(false);
    setBusy(false);
  };

  const onMove = (uci: string): boolean => {
    const r = run.current;
    if (busy || finished) return false;
    const res = r.play(uci);
    if (res.kind === "wrong") {
      setNote({
        kind: "bad",
        text: res.stalemate
          ? `That's stalemate: ${side === "white" ? "Black" : "White"} has no legal move but isn't in check, so it's a draw. Try another.`
          : "Not quite. Have another look.",
      });
      return false;
    }
    setHint(false);
    playMoveSound(res.move, /[+#]/.test(res.move.san));
    if (res.reply) {
      // Show our move, then the reply.
      const reply = res.reply;
      setFen(fenBeforeReply(r));
      setLastMove([res.move.from, res.move.to]);
      setBusy(true);
      timers.current.push(
        window.setTimeout(() => {
          playMoveSound(reply, r.chess.inCheck());
          setFen(r.chess.fen());
          setLastMove([reply.from, reply.to]);
          setBusy(false);
        }, 500),
      );
    } else {
      setFen(r.chess.fen());
      setLastMove([res.move.from, res.move.to]);
    }
    const finish = () => {
      setFinished(true);
      setNote({ kind: "good", text: step.done });
      if (stepNo === lesson.steps.length - 1) markDone(lesson.id);
    };
    if (!res.done) setNote({ kind: "good", text: "Right. Keep going." });
    // A step that ends on a reply finishes once the reply is on the board.
    else if (res.reply) timers.current.push(window.setTimeout(finish, 520));
    else finish();
    return true;
  };

  const shapes: DrawShape[] = [];
  const ex = hint && !finished && !busy ? run.current.example() : null;
  if (ex) {
    const { from, to } = parseUci(ex);
    shapes.push({ orig: from as never, dest: to as never, brush: "yellow" });
  }

  const idx = LESSONS.indexOf(lesson);
  const nextLesson = LESSONS[idx + 1];
  const lastStep = stepNo === lesson.steps.length - 1;

  return (
    <div class="analysis-layout lesson-layout">
      <div class="analysis-board-col">
        <Board key={lesson.id + stepNo} fen={fen} orientation={side} movable={finished || busy ? null : side} lastMove={lastMove} onMove={onMove} shapes={shapes} />
      </div>
      <aside class="analysis-side">
        <section class="panel lesson-panel" data-step={stepNo} data-finished={finished ? "1" : "0"}>
          <div class="lesson-head">
            <a class="hub-kicker" href="/learn">Lessons</a>
            <h1 class="lesson-h1">{lesson.title}</h1>
            <ol class="step-dots" aria-hidden="true">
              {lesson.steps.map((_, i) => (
                <li class={i < stepNo || (i === stepNo && finished) ? "done" : i === stepNo ? "now" : ""} />
              ))}
            </ol>
            <p class="sr-only">Step {stepNo + 1} of {lesson.steps.length}</p>
          </div>
          <p class="lesson-explain">{step.text}</p>
          <p role="status" class={"puzzle-note " + (note?.kind ?? "")}>{note?.text ?? `${side === "white" ? "White" : "Black"} to play.`}</p>
          <div class="puzzle-actions">
            {finished ? (
              lastStep ? (
                nextLesson ? (
                  <a class="btn" href={`/learn/${nextLesson.id}`}>Next lesson: {nextLesson.title}</a>
                ) : (
                  <a class="btn" href="/learn">Back to the lessons</a>
                )
              ) : (
                <button class="btn" onClick={() => start(stepNo + 1)}>Next step</button>
              )
            ) : (
              <>
                <button class="btn-quiet" disabled={busy || hint} onClick={() => setHint(true)}>
                  <Icon name="bulb" /> Show me
                </button>
                <button class="btn-quiet" onClick={() => start(stepNo)}>Start the step again</button>
              </>
            )}
            {finished && <button class="btn-quiet" onClick={() => start(stepNo)}>Again</button>}
          </div>
        </section>
        {finished && lastStep && (
          <section class="panel pad">
            <p class="muted small">
              Lesson done. Try what you've learned in <a href="/puzzles">puzzles</a> or{" "}
              <a href="/">a game</a>.
            </p>
          </section>
        )}
      </aside>
    </div>
  );
}

/** The position after the player's move, before the scripted reply. */
function fenBeforeReply(r: StepRun): string {
  const reply = r.chess.undo();
  const f = r.chess.fen();
  if (reply) r.chess.move(reply);
  return f;
}
