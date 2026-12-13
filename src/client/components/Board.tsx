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
  /** Called with a UCI move. Return false if the move was refused, so the board resets. */
  onMove?: (uci: string) => boolean | void;
  shapes?: DrawShape[];
  /** Allow premoves when it's not the user's turn. */
  premoves?: boolean;
  viewOnly?: boolean;
  /** Bump after an opponent move so a stored premove is tried. */
  premoveTick?: number;
  coordinates?: boolean;
}

interface PendingPromo {
  from: string;
  to: string;
  color: Color;
}

const ROLE_NAMES = { q: "queen", n: "knight", r: "rook", b: "bishop" } as const;

/** Chessground lets a king premove onto its own rook to castle; chess.js wants the king's destination. */
function normaliseCastle(chess: Chess, from: string, to: string): string {
  const piece = chess.get(from as Square);
  if (piece?.type !== "k") return to;
  const castles: Record<string, string> = { e1h1: "g1", e1a1: "c1", e8h8: "g8", e8a8: "c8" };
  return castles[from + to] ?? to;
}

export function Board(p: BoardProps) {
  const el = useRef<HTMLDivElement>(null);
  const api = useRef<Api | null>(null);
  const props = useRef(p);
  props.current = p;
  const [promo, setPromo] = useState<PendingPromo | null>(null);
  const firstPromoBtn = useRef<HTMLButtonElement>(null);

  function buildConfig(): Config {
    const q = props.current;
    const chess = new Chess(q.fen);
    const turn = toColor(chess.turn());
    const canMoveNow = !q.viewOnly && q.movable !== null && (q.movable === "both" || q.movable === turn);
    const s = settings.get();
    const userColor = q.movable === "both" ? turn : q.movable ?? undefined;
    return {
      fen: q.fen,
      orientation: q.orientation,
      turnColor: turn,
      check: chess.inCheck() ? turn : false,
      lastMove: q.lastMove as Key[] | undefined,
      coordinates: q.coordinates ?? s.coordinates,
      animation: { enabled: s.animation, duration: 180 },
      highlight: { lastMove: true, check: true },
      viewOnly: !!q.viewOnly,
      movable: {
        free: false,
        color: q.viewOnly ? undefined : (userColor as any),
        dests: canMoveNow ? (legalDests(chess) as Map<Key, Key[]>) : new Map(),
        showDests: s.showLegal,
      },
      premovable: {
        enabled: premovesEnabled(),
        showDests: true,
        castle: true,
      },
      draggable: { enabled: !q.viewOnly, showGhost: true },
      selectable: { enabled: !q.viewOnly },
      drawable: { enabled: true, visible: true, autoShapes: q.shapes ?? [] },
    };
  }

  function premovesEnabled(): boolean {
    const q = props.current;
    return !q.viewOnly && !!q.premoves && settings.get().premoves && q.movable !== "both" && q.movable !== null;
  }

  function resync() {
    const a = api.current;
    if (!a) return;
    a.set(buildConfig());
    if (!premovesEnabled()) a.cancelPremove();
    a.setAutoShapes(props.current.shapes ?? []);
  }

  function submit(uci: string) {
    const ok = props.current.onMove?.(uci);
    // If the move was refused (e.g. the flag fell at the same moment), put
    // the board back to the real position instead of leaving it stuck.
    if (ok === false) resync();
  }

  function handleUserMove(orig: Key, dest: Key, premove: boolean) {
    const chess = new Chess(props.current.fen);
    const to = normaliseCastle(chess, orig, dest);
    const piece = chess.get(orig as Square);
    const isPromo = piece?.type === "p" && (to[1] === "8" || to[1] === "1");
    if (isPromo) {
      const aq = settings.get().autoQueen;
      if (aq === "always" || (aq === "premove" && premove)) submit(orig + to + "q");
      else setPromo({ from: orig, to, color: piece!.color === "w" ? "white" : "black" });
      return;
    }
    submit(orig + to);
  }

  useEffect(() => {
    if (!el.current) return;
    const cfg = buildConfig();
    api.current = Chessground(el.current, {
      ...cfg,
      movable: { ...cfg.movable, events: { after: (orig, dest) => handleUserMove(orig, dest, false) } },
    });
    return () => api.current?.destroy();
  }, []);

  // Sync props -> chessground; close a stale promotion picker.
  useEffect(() => {
    resync();
    setPromo(null);
  }, [p.fen, p.orientation, p.movable, p.lastMove?.[0], p.lastMove?.[1], p.viewOnly, p.premoves, p.coordinates]);
  useEffect(() => {
    api.current?.setAutoShapes(p.shapes ?? []);
  }, [p.shapes]);

  // After the opponent moves, play a stored premove if it is now legal.
  useEffect(() => {
    const a = api.current;
    if (!a || !p.premoveTick) return;
    const pm = a.state.premovable.current;
    if (!pm) return;
    a.cancelPremove();
    const q = props.current;
    const chess = new Chess(q.fen);
    if (q.viewOnly || q.movable !== toColor(chess.turn())) return;
    const to = normaliseCastle(chess, pm[0], pm[1]);
    const legal = chess.moves({ verbose: true }).some((m) => m.from === pm[0] && m.to === to);
    if (legal) handleUserMove(pm[0], to as Key, true);
  }, [p.premoveTick]);

  useEffect(() => settings.subscribe(() => resync()), []);

  useEffect(() => {
    if (!promo) return;
    firstPromoBtn.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") cancelPromo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [promo]);

  function cancelPromo() {
    setPromo(null);
    resync();
  }

  const fileIdx = promo ? promo.to.charCodeAt(0) - 97 : 0;
  const col = p.orientation === "white" ? fileIdx : 7 - fileIdx;
  const fromTop = promo && (promo.color === "white") === (p.orientation === "white");

  return (
    <div class="board-wrap">
      <div ref={el} class="cg-host" />
      {promo && (
        <div class="promo-overlay cg-wrap" onClick={cancelPromo}>
          <div
            class={"promo-col" + (fromTop ? " top" : " bottom")}
            style={{ left: `${col * 12.5}%` }}
            role="dialog"
            aria-modal="true"
            aria-label="Choose a piece to promote to"
          >
            {(["q", "n", "r", "b"] as const).map((r, i) => (
              <button
                key={r}
                ref={i === 0 ? firstPromoBtn : undefined}
                class="promo-piece"
                aria-label={ROLE_NAMES[r]}
                onClick={(e) => {
                  e.stopPropagation();
                  const m = promo.from + promo.to + r;
                  setPromo(null);
                  submit(m);
                }}
              >
                {/* @ts-ignore custom element styled by chessground's piece CSS */}
                <piece class={`${promo.color} ${ROLE_NAMES[r]}`} />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
