import { useEffect, useRef, useState } from "preact/hooks";
import { Chessground } from "chessground";
import type { Api } from "chessground/api";
import type { Config } from "chessground/config";
import type { DrawShape } from "chessground/draw";
import type { Key } from "chessground/types";
import { Chess, type Square } from "chess.js";
import { legalDests, toColor } from "../../shared/game";
import type { Color } from "../../shared/clock";
import { settings } from "../lib/settings";

export interface BoardProps {
  fen: string;
  orientation: Color;
  /** Which side the user may move: a colour, "both" (pass-and-play / analysis) or null. */
  movable: Color | "both" | null;
  lastMove?: [string, string];
  /** Called with a UCI move after the user moves (or a premove fires). */
  onMove?: (uci: string) => void;
  shapes?: DrawShape[];
  /** Allow premoves when it's not the user's turn. */
  premoves?: boolean;
  /** Free-form analysis board: legality from this FEN, any side. */
  viewOnly?: boolean;
  /** bump to force the board to try a stored premove after an opponent move */
  premoveTick?: number;
  coordinates?: boolean;
}

interface PendingPromo {
  from: string;
  to: string;
  color: Color;
}

export function Board(p: BoardProps) {
  const el = useRef<HTMLDivElement>(null);
  const api = useRef<Api | null>(null);
  const onMoveRef = useRef(p.onMove);
  onMoveRef.current = p.onMove;
  const fenRef = useRef(p.fen);
  fenRef.current = p.fen;
  const [promo, setPromo] = useState<PendingPromo | null>(null);

  function buildConfig(): Config {
    const chess = new Chess(p.fen);
    const turn = toColor(chess.turn());
    const canMoveNow = !p.viewOnly && p.movable !== null && (p.movable === "both" || p.movable === turn);
    const s = settings.get();
    const userColor = p.movable === "both" ? turn : p.movable ?? undefined;
    return {
      fen: p.fen,
      orientation: p.orientation,
      turnColor: turn,
      check: chess.inCheck() ? turn : false,
      lastMove: p.lastMove as Key[] | undefined,
      coordinates: p.coordinates ?? s.coordinates,
      animation: { enabled: s.animation, duration: 180 },
      highlight: { lastMove: true, check: true },
      viewOnly: !!p.viewOnly,
      movable: {
        free: false,
        color: p.viewOnly ? undefined : (userColor as any),
        dests: canMoveNow ? (legalDests(chess) as Map<Key, Key[]>) : new Map(),
        showDests: s.showLegal,
      },
      premovable: {
        enabled: !p.viewOnly && !!p.premoves && s.premoves && p.movable !== "both" && p.movable !== null,
        showDests: true,
        castle: true,
      },
      draggable: { enabled: !p.viewOnly, showGhost: true },
      selectable: { enabled: !p.viewOnly },
      drawable: { enabled: true, visible: true, autoShapes: p.shapes ?? [] },
    };
  }

  useEffect(() => {
    if (!el.current) return;
    api.current = Chessground(el.current, {
      ...buildConfig(),
      events: {},
      movable: {
        ...buildConfig().movable,
        events: {
          after: (orig, dest) => handleUserMove(orig, dest, false),
        },
      },
      premovable: {
        ...buildConfig().premovable,
        events: {},
      },
    });
    return () => api.current?.destroy();
  }, []);

  function handleUserMove(orig: Key, dest: Key, premove: boolean) {
    const chess = new Chess(fenRef.current);
    const piece = chess.get(orig as Square);
    const isPromo = piece?.type === "p" && (dest[1] === "8" || dest[1] === "1");
    if (isPromo) {
      const aq = settings.get().autoQueen;
      if (aq === "always" || (aq === "premove" && premove)) {
        onMoveRef.current?.(orig + dest + "q");
      } else {
        setPromo({ from: orig, to: dest, color: piece!.color === "w" ? "white" : "black" });
      }
      return;
    }
    onMoveRef.current?.(orig + dest);
  }

  // Sync props -> chessground.
  useEffect(() => {
    const a = api.current;
    if (!a) return;
    const cfg = buildConfig();
    a.set(cfg);
    a.setAutoShapes(p.shapes ?? []);
  }, [p.fen, p.orientation, p.movable, p.lastMove?.[0], p.lastMove?.[1], p.shapes, p.viewOnly, p.premoves, p.coordinates]);

  // After the opponent moves, try any stored premove.
  useEffect(() => {
    const a = api.current;
    if (!a || !p.premoveTick) return;
    const pm = a.state.premovable.current;
    if (!pm) return;
    const chess = new Chess(p.fen);
    const legal = chess.moves({ verbose: true }).some((m) => m.from === pm[0] && m.to === pm[1]);
    a.cancelPremove();
    if (legal) handleUserMove(pm[0], pm[1], true);
  }, [p.premoveTick]);

  useEffect(() => settings.subscribe(() => api.current?.set(buildConfig())), []);

  const files = p.orientation === "white" ? 0 : 7;
  const promoFile = promo ? promo.to.charCodeAt(0) - 97 : 0;
  const col = promo ? Math.abs(files - promoFile) : 0;
  const fromTop = promo && ((promo.color === "white") === (p.orientation === "white"));

  return (
    <div class="board-wrap">
      <div ref={el} class="cg-host" />
      {promo && (
        <div class="promo-overlay cg-wrap" onClick={() => { setPromo(null); api.current?.set(buildConfig()); }}>
          <div class={"promo-col" + (fromTop ? " top" : " bottom")} style={{ left: `${col * 12.5}%` }}>
            {(["q", "n", "r", "b"] as const).map((r) => (
              <button
                key={r}
                class="promo-piece"
                aria-label={{ q: "Queen", n: "Knight", r: "Rook", b: "Bishop" }[r]}
                onClick={(e) => {
                  e.stopPropagation();
                  const m = promo.from + promo.to + r;
                  setPromo(null);
                  onMoveRef.current?.(m);
                }}
              >
                {/* @ts-ignore custom element used by chessground's piece CSS */}
                <piece class={`${promo.color} ${{ q: "queen", n: "knight", r: "rook", b: "bishop" }[r]}`} />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
