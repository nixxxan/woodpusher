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
  /** Called when the user makes a move on the board. */
  onUserMove?: (uci: string) => void;
  /** Extra buttons in the control bar. */
  controls?: ComponentChildren;
  /** Panel shown beside the move list (chat, coach). */
  side?: ComponentChildren;
  /** Content shown when the game has ended. */
  endActions?: ComponentChildren;
  shapes?: DrawShape[];
  premoveTick?: number;
  allowDrawOffer?: boolean;
  onDrawOffer?: () => void;
  onResign?: () => void;
  moveLabels?: (string | undefined)[];
  /** Flip the board for the side to move in pass-and-play. */
  autoFlip?: boolean;
}

export function GameScreen(p: GameScreenProps) {
  const s = p.session;
  const [, force] = useReducer((n: number, _a: number) => n + 1, 0);
  const [viewPly, setViewPly] = useState<number | null>(null); // null = follow live
  const [flipped, setFlipped] = useState(false);
  const [confirmResign, setConfirmResign] = useState(false);

  useEffect(() => s.subscribe(() => force(0)), [s]);
  useEffect(() => {
    // A new move snaps the view back to live.
    setViewPly(null);
  }, [s.plies.length]);

  useEffect(() => {
    s.onLowTime = (side) => {
      if (p.you === "both" || side === p.you) playSound("lowtime");
    };
  }, [s, p.you]);

  const live = s.plies.length;
  const ply = viewPly ?? live;
  const fen = s.fenAt(ply);
  const last = ply > 0 ? s.plies[ply - 1] : null;
  const isLive = ply === live;

  const baseOrientation: Color = p.you === "both" ? (p.autoFlip ? s.turn : "white") : p.you;
  const orientation: Color = flipped ? opposite(baseOrientation) : baseOrientation;
  const top: Color = opposite(orientation);
  const bottom: Color = orientation;
  const now = performance.now();
  const lowAt = s.tc ? Math.min(20_000, (s.tc.initial * 1000) / 8) : 0;

  const moves: MoveRow[] = useMemo(
    () => s.plies.map((pl, i) => ({ san: pl.san, label: p.moveLabels?.[i], labelClass: labelClass(p.moveLabels?.[i]) })),
    [s.plies.length, p.moveLabels],
  );

  // Keyboard navigation.
  const plyRef = useRef(ply);
  plyRef.current = ply;
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input,textarea")) return;
      if (e.key === "ArrowLeft") setViewPly(Math.max(0, plyRef.current - 1));
      else if (e.key === "ArrowRight") setViewPly(Math.min(s.plies.length, plyRef.current + 1));
      else if (e.key === "f") setFlipped((f) => !f);
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [s]);

  const movable: Color | "both" | null = s.end || !isLive ? null : p.you;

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
        <Board
          fen={fen}
          orientation={orientation}
          movable={movable}
          lastMove={last ? [last.uci.slice(0, 2), last.uci.slice(2, 4)] : undefined}
          onMove={(u) => p.onUserMove?.(u)}
          premoves={p.you !== "both"}
          premoveTick={p.premoveTick}
          shapes={isLive ? p.shapes : undefined}
        />
        <div class="strip-bottom">{strip(bottom)}</div>
      </div>
      <div class="game-side-col">
        <div class="side-panel">
          <MoveList moves={moves} current={ply} onSelect={(n) => setViewPly(n)} />
          <NavButtons
            ply={ply}
            max={live}
            onGo={(n) => setViewPly(Math.max(0, Math.min(live, n)))}
            extra={
              <button aria-label="Flip board" title="Flip board (f)" onClick={() => setFlipped((f) => !f)}>
                <Icon name="flip" />
              </button>
            }
          />
          {s.end ? (
            <div class="end-panel" role="status">
              <div class="end-result">{s.end.result === "*" ? "—" : s.end.result.replace("1/2", "½").replace("1/2", "½")}</div>
              <div class="end-reason">{describeEnd(s.end)}</div>
              <div class="end-actions">{p.endActions}</div>
            </div>
          ) : (
            <div class="controls">
              {p.controls}
              {p.allowDrawOffer && (
                <button class="btn-quiet" onClick={() => p.onDrawOffer?.()}>
                  <Icon name="half" /> Offer draw
                </button>
              )}
              {confirmResign ? (
                <span class="confirm">
                  Resign?
                  <button class="btn-danger" onClick={() => { setConfirmResign(false); doResign(); }}>Yes</button>
                  <button class="btn-quiet" onClick={() => setConfirmResign(false)}>No</button>
                </span>
              ) : (
                <button
                  class="btn-quiet"
                  onClick={() => (settings.get().confirmResign ? setConfirmResign(true) : doResign())}
                >
                  <Icon name="flag" /> {s.plies.length < 2 ? "Abort" : "Resign"}
                </button>
              )}
            </div>
          )}
        </div>
        {p.side}
      </div>
    </div>
  );

  function doResign() {
    if (s.plies.length < 2) s.abort();
    else if (p.onResign) p.onResign();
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
