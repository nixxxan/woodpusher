import type * as preact from "preact";
import { useEffect, useRef } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { formatClock, type Color } from "../../shared/clock";

export function ClockFace({ ms, running, low, label }: { ms: number | null; running: boolean; low: boolean; label?: string }) {
  if (ms === null) return null;
  return (
    <div class={"clock" + (running ? " running" : "") + (low ? " low" : "")} role="timer" aria-live="off" aria-label={label}>
      {formatClock(ms)}
    </div>
  );
}

export interface PlayerInfo {
  name: string;
  rating?: string | number;
  avatar?: ComponentChildren;
  title?: string;
  sub?: string;
}

export function PlayerStrip(p: {
  player: PlayerInfo;
  color: Color;
  ms: number | null;
  running: boolean;
  low: boolean;
  material?: string;
  thinking?: boolean;
}) {
  return (
    <div class={"player-strip " + p.color}>
      <div class="player-id">
        {p.player.avatar && <div class="player-avatar">{p.player.avatar}</div>}
        <div class="player-text">
          <div class="player-name">
            {p.player.title && <span class="ptitle">{p.player.title}</span>}
            {p.player.name}
            {p.player.rating !== undefined && <span class="prating">{p.player.rating}</span>}
          </div>
          <div class="player-sub">
            {p.thinking ? <span class="thinking">thinking…</span> : p.material ? <span class="material">{p.material}</span> : p.player.sub ?? " "}
          </div>
        </div>
      </div>
      <ClockFace ms={p.ms} running={p.running} low={p.low} label={`${p.color === "white" ? "White" : "Black"} clock`} />
    </div>
  );
}

export interface MoveRow {
  san: string;
  label?: string; // e.g. "??" "?" "!"
  labelClass?: string;
}

/**
 * The moves in numbered rows. `startFen` gives the first move's number and
 * side: a game from a position with Black to move starts "12. … Nf6".
 */
export function MoveList({ moves, current, onSelect, startFen }: { moves: MoveRow[]; current: number; onSelect: (ply: number) => void; startFen?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const active = ref.current?.querySelector(".mv.active") as HTMLElement | null;
    if (active && ref.current) {
      const box = ref.current;
      const top = active.offsetTop - box.offsetTop;
      if (top < box.scrollTop || top > box.scrollTop + box.clientHeight - 30) box.scrollTop = top - 40;
      // horizontal strip on phones
      const left = active.offsetLeft - box.offsetLeft;
      if (box.scrollWidth > box.clientWidth) box.scrollLeft = left - box.clientWidth / 2;
    }
  }, [current, moves.length]);
  const parts = (startFen ?? "").split(" ");
  const blackFirst = parts[1] === "b";
  const firstNumber = Math.max(1, parseInt(parts[5] ?? "1", 10) || 1);
  const rows: preact.JSX.Element[] = [];
  // With Black first, the first row has an empty White cell: shift by one ply.
  const shift = blackFirst ? 1 : 0;
  for (let i = -shift; i < moves.length; i += 2) {
    const n = firstNumber + (i + shift) / 2;
    rows.push(
      <div class="mrow" key={n}>
        <span class="mnum">{n}.</span>
        {i < 0 ? <span class="mv empty" aria-hidden="true">…</span> : <MoveCell m={moves[i]} ply={i + 1} current={current} onSelect={onSelect} />}
        {moves[i + 1] ? <MoveCell m={moves[i + 1]} ply={i + 2} current={current} onSelect={onSelect} /> : <span class="mv empty" />}
      </div>,
    );
  }
  return (
    <div class="movelist" ref={ref} role="region" aria-label="Moves">
      {moves.length === 0 ? <div class="movelist-empty">No moves yet</div> : rows}
    </div>
  );
}

function MoveCell({ m, ply, current, onSelect }: { m: MoveRow; ply: number; current: number; onSelect: (p: number) => void }) {
  return (
    <button class={"mv" + (ply === current ? " active" : "")} aria-current={ply === current ? "step" : undefined} onClick={() => onSelect(ply)}>
      {m.san}
      {m.label && <span class={"mlabel " + (m.labelClass ?? "")}>{m.label}</span>}
    </button>
  );
}

export function NavButtons({ ply, max, onGo, extra }: { ply: number; max: number; onGo: (p: number) => void; extra?: ComponentChildren }) {
  return (
    <div class="navbtns">
      <button aria-label="First move" disabled={ply === 0} onClick={() => onGo(0)}><Icon name="first" /></button>
      <button aria-label="Previous move" disabled={ply === 0} onClick={() => onGo(ply - 1)}><Icon name="prev" /></button>
      <button aria-label="Next move" disabled={ply >= max} onClick={() => onGo(ply + 1)}><Icon name="next" /></button>
      <button aria-label="Last move" disabled={ply >= max} onClick={() => onGo(max)}><Icon name="last" /></button>
      {extra}
    </div>
  );
}

/** Small line icons drawn for this site (no emoji, no icon font). */
export function Icon({ name, size = 18 }: { name: string; size?: number }) {
  const paths: Record<string, string> = {
    first: "M5 4v12M15 4l-7 6 7 6",
    prev: "M13 4l-7 6 7 6",
    next: "M7 4l7 6-7 6",
    last: "M15 4v12M5 4l7 6-7 6",
    flip: "M6 3v13M6 16l-3-3M6 16l3-3M14 17V4M14 4l-3 3M14 4l3 3",
    flag: "M5 17V3M5 4h9l-2 3 2 3H5",
    half: "M10 3a7 7 0 1 0 0 14zM10 3a7 7 0 1 1 0 14",
    play: "M3 10h14M10 3v14",
    puzzle: "M4 4h5v2a2 2 0 1 0 4 0V4h3v5h-2a2 2 0 1 0 0 4h2v3H4z",
    learn: "M2 6l8-3 8 3-8 3zM5 8v5c3 2 7 2 10 0V8",
    people: "M7 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM2 17c0-3 2-5 5-5s5 2 5 5M14 9a2.5 2.5 0 1 0 0-5M14 12c2 0 4 2 4 5",
    user: "M10 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM3 18c0-4 3-6 7-6s7 2 7 6",
    gear: "M8.6 2h2.8l.4 2.2 1.6.9 2.1-.8 1.4 2.4-1.7 1.5v1.6l1.7 1.5-1.4 2.4-2.1-.8-1.6.9-.4 2.2H8.6l-.4-2.2-1.6-.9-2.1.8-1.4-2.4 1.7-1.5V9.2L3.1 7.7l1.4-2.4 2.1.8 1.6-.9zM10 7.6a2.4 2.4 0 1 0 0 4.8 2.4 2.4 0 0 0 0-4.8z",
    trophy: "M6 3h8v4a4 4 0 0 1-8 0zM6 5H3c0 3 1 4 3 4M14 5h3c0 3-1 4-3 4M10 11v4M6 17h8",
    chat: "M3 4h14v9H8l-4 3v-3H3z",
    bot: "M5 7h10v9H5zM10 3v4M7.5 11h.01M12.5 11h.01M8 14h4",
    close: "M5 5l10 10M15 5L5 15",
    undo: "M7 5L3 9l4 4M3 9h9a5 5 0 0 1 0 10h-2",
    bulb: "M7 14h6M8 17h4M10 2a5 5 0 0 0-3 9v2h6v-2a5 5 0 0 0-3-9z",
    search: "M9 15a6 6 0 1 0 0-12 6 6 0 0 0 0 12zM13.5 13.5L18 18",
    menu: "M3 5h14M3 10h14M3 15h14",
    book: "M3 4c3-1 5-1 7 1 2-2 4-2 7-1v12c-3-1-5-1-7 1-2-2-4-2-7-1zM10 5v12",
    copy: "M7 7h10v10H7zM3 13V3h10",
    coach: "M3 4h14v9h-6l-4 3v-3H3zM6.5 7.5h7M6.5 10h4",
    dots: "M4.5 10h.01M10 10h.01M15.5 10h.01",
    globe: "M10 17a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM3 10h14M10 3c2 2 3 4.5 3 7s-1 5-3 7c-2-2-3-4.5-3-7s1-5 3-7z",
    link: "M8.5 11.5l3-3M7 9l-2 2a2.8 2.8 0 0 0 4 4l2-2M13 11l2-2a2.8 2.8 0 0 0-4-4L9 7",
  };
  return (
    <svg class="icon" width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d={paths[name] ?? ""} />
    </svg>
  );
}

/** Material difference string like "+3" from captured piece values. */
export function materialDiff(fen: string, color: Color): string {
  const vals: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  let w = 0, b = 0;
  for (const ch of fen.split(" ")[0]) {
    const v = vals[ch.toLowerCase()];
    if (v === undefined) continue;
    if (ch === ch.toUpperCase()) w += v; else b += v;
  }
  const d = color === "white" ? w - b : b - w;
  return d > 0 ? `+${d}` : "";
}
