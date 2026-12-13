import { useEffect, useMemo, useReducer, useRef, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import type { DrawShape } from "chessground/draw";
import { Board } from "./Board";
import { MoveList, NavButtons, PlayerStrip, Icon, materialDiff, type PlayerInfo, type MoveRow } from "./GameParts";
import type { GameSession } from "../lib/session";
import type { Color } from "../../shared/clock";
import { describeEnd, opposite } from "../../shared/game";
import { playSound, unlockAudio } from "../lib/sound";
import { settings } from "../lib/settings";

export interface GameScreenProps {
  session: GameSession;
  /** Side the user plays, or "both" for pass-and-play. */
  you: Color | "both";
  white: PlayerInfo;
  black: PlayerInfo;
  /** True while the opponent (bot / remote) is computing. */
  opponentThinking?: boolean;
  /** Called when the user makes a move on the board; return false if refused. */
  onUserMove?: (uci: string) => boolean | void;
  /** Extra buttons in the control bar. */
  controls?: ComponentChildren;
  /** Panel shown beside the move list (chat, coach). */
  side?: ComponentChildren;
  /** Shown right under the moves, inside the first screen on a phone (offers, connection trouble). */
  notice?: ComponentChildren;
  /** The opponent's latest line, shown as a speech bubble over the board on phones, where the chat is out of view. */
  say?: { id: number; text: string; kind?: string };
  /** Content shown when the game has ended. */
  endActions?: ComponentChildren;
  shapes?: DrawShape[];
  premoveTick?: number;
  allowDrawOffer?: boolean;
  onDrawOffer?: () => void;
  onResign?: () => void;
  onAbort?: () => void;
  moveLabels?: (string | undefined)[];
  /** Flip the board for the side to move in pass-and-play. */
  autoFlip?: boolean;
  /** watching only: no moves, no resign */
  spectator?: boolean;
  /** hide the resign/abort button (e.g. while reconnecting) */
  hideResign?: boolean;
}

export function GameScreen(p: GameScreenProps) {
  const s = p.session;
  const [, force] = useReducer((n: number, _a: number) => n + 1, 0);
  const [viewPly, setViewPly] = useState<number | null>(null); // null = follow live
  const [flipped, setFlipped] = useState(false);
  const [confirm, setConfirm] = useState<"resign" | "abort" | null>(null);

  useEffect(() => s.subscribe(() => force(0)), [s]);
  useEffect(() => {
    // A new game resets local view state.
    setViewPly(null);
    setConfirm(null);
  }, [s]);
  useEffect(() => {
    // A new move snaps the view back to live.
    setViewPly(null);
    if (confirm === "abort" && s.played >= 2) setConfirm(null);
  }, [s.plies.length]);

  useEffect(() => {
    s.onLowTime = (side) => {
      if (p.you === "both" || side === p.you) playSound("lowtime");
    };
    return () => {
      s.onLowTime = undefined;
    };
  }, [s, p.you]);

  const live = s.plies.length;
  // Clamp during render: a takeback or new game can shrink the history.
  const ply = viewPly === null ? live : Math.min(viewPly, live);
  const goTo = (n: number) => setViewPly(n >= live ? null : Math.max(0, n));
  const fen = s.fenAt(ply);
  const last = ply > 0 ? s.plies[ply - 1] : null;
  const isLive = ply === live;

  const baseOrientation: Color = p.you === "both" ? (p.autoFlip ? s.turn : "white") : p.you;
  const orientation: Color = flipped ? opposite(baseOrientation) : baseOrientation;
  const top: Color = opposite(orientation);
  const bottom: Color = orientation;
  const now = performance.now();
  const lowAt = s.tc ? Math.min(20_000, (s.tc.initial * 1000) / 8) : 0;

  const lastUci = s.plies[s.plies.length - 1]?.uci;
  const moves: MoveRow[] = useMemo(
    () => s.plies.map((pl, i) => ({ san: pl.san, label: p.moveLabels?.[i], labelClass: labelClass(p.moveLabels?.[i]) })),
    [s, s.plies.length, lastUci, p.moveLabels],
  );

  // Keyboard navigation.
  const plyRef = useRef(ply);
  plyRef.current = ply;
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if ((e.target as Element | null)?.closest?.("input,textarea,select,[contenteditable]")) return;
      const liveNow = s.plies.length;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        setViewPly(Math.max(0, plyRef.current - 1));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        const n = plyRef.current + 1;
        setViewPly(n >= liveNow ? null : n);
      } else if (e.key === "f") setFlipped((f) => !f);
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [s]);

  const movable: Color | "both" | null = s.end || !isLive || p.spectator ? null : p.you;

  function strip(color: Color) {
    const running = !!s.clock && s.clock.running === color && !s.end;
    const ms = s.timeLeft(color, now);
    return (
      <PlayerStrip
        player={color === "white" ? p.white : p.black}
        color={color}
        ms={ms}
        running={running}
        low={ms !== null && ms < lowAt}
        material={materialDiff(fen, color)}
        thinking={p.opponentThinking && p.you !== "both" && color !== p.you && !s.end}
      />
    );
  }

  return (
    <div class={"game-layout" + (settings.get().zenMode ? " zen" : "")} onPointerDown={unlockAudio}>
      <div class="game-board-col">
        <div class="strip-top">{strip(top)}</div>
        {p.say && <p key={p.say.id} class={"say-bubble " + (p.say.kind ?? "")} aria-hidden="true">{p.say.text}</p>}
        <Board
          fen={fen}
          orientation={orientation}
          movable={movable}
          lastMove={last ? [last.uci.slice(0, 2), last.uci.slice(2, 4)] : undefined}
          onMove={(u) => p.onUserMove?.(u)}
          premoves={p.you !== "both" && !p.spectator}
          premoveTick={p.premoveTick}
          shapes={isLive ? p.shapes : undefined}
        />
        <div class="strip-bottom">{strip(bottom)}</div>
      </div>
      <div class="game-side-col">
        <div class="side-panel">
          <MoveList moves={moves} current={ply} onSelect={goTo} />
          <NavButtons
            ply={ply}
            max={live}
            onGo={goTo}
            extra={
              <button aria-label="Flip board" title="Flip board (f)" onClick={() => setFlipped((f) => !f)}>
                <Icon name="flip" />
              </button>
            }
          />
          {p.notice}
          <div class="sr-only" role="status" aria-live="polite">{s.end ? describeEnd(s.end) : ""}</div>
          {s.end ? (
            <div class="end-panel">
              <div class="end-result">{s.end.result === "*" ? "—" : s.end.result.replace("1/2", "½").replace("1/2", "½")}</div>
              <div class="end-reason">{describeEnd(s.end)}</div>
              <div class="end-actions">{p.endActions}</div>
            </div>
          ) : (
            <div class="controls">
              {p.controls}
              {p.allowDrawOffer && (
                <button class="btn-quiet" aria-label="Offer draw" onClick={() => p.onDrawOffer?.()}>
                  <Icon name="half" /> <span class="lbl">Offer draw</span>
                </button>
              )}
              {p.spectator || p.hideResign ? null : confirm ? (
                <span class="confirm">
                  {confirm === "abort" ? "Abort the game?" : "Resign?"}
                  <button class="btn-danger" onClick={() => { const c = confirm; setConfirm(null); act(c); }}>Yes</button>
                  <button class="btn-quiet" onClick={() => setConfirm(null)}>No</button>
                </span>
              ) : (
                <button
                  class="btn-quiet"
                  aria-label={s.played < 2 ? "Abort" : "Resign"}
                  onClick={() => {
                    const c = s.played < 2 ? "abort" : "resign";
                    if (settings.get().confirmResign) setConfirm(c);
                    else act(c);
                  }}
                >
                  <Icon name="flag" /> <span class="lbl">{s.played < 2 ? "Abort" : "Resign"}</span>
                </button>
              )}
            </div>
          )}
        </div>
        {p.side}
      </div>
    </div>
  );

  function act(kind: "resign" | "abort") {
    if (kind === "abort") {
      // Only abort while it's still allowed; never silently turn it into a resignation.
      if (s.played < 2) (p.onAbort ? p.onAbort() : s.abort());
      return;
    }
    if (p.onResign) p.onResign();
    else s.resign(p.you === "both" ? s.turn : p.you);
  }
}

export function labelClass(l?: string): string {
  switch (l) {
    case "??": return "blunder";
    case "?": return "mistake";
    case "?!": return "inaccuracy";
    case "!!": return "brilliant";
    case "!": return "great";
    case "★": return "best";
    default: return "";
  }
}
