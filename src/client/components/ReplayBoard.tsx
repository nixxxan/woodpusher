import { useEffect, useState } from "preact/hooks";
import { Chess } from "chess.js";
import { Board } from "./Board";

/** Silently replays a famous game on a loop. Purely decorative. */
export function ReplayBoard({ pgnMoves, caption, title }: { pgnMoves: string; caption: string; title: string }) {
  const [frames] = useState(() => {
    const c = new Chess();
    const out: { fen: string; last?: [string, string]; san?: string }[] = [{ fen: c.fen() }];
    for (const san of pgnMoves.split(/\s+/).filter((t) => t && !/^\d+\.$/.test(t))) {
      const m = c.move(san);
      out.push({ fen: c.fen(), last: [m.from, m.to], san: m.san });
    }
    return out;
  });
  const [i, setI] = useState(0);
  useEffect(() => {
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) {
      setI(frames.length - 1);
      return;
    }
    const t = setInterval(() => setI((n) => (n + 1) % (frames.length + 3)), 1400);
    return () => clearInterval(t);
  }, []);
  const f = frames[Math.min(i, frames.length - 1)];
  const moveNo = Math.min(i, frames.length - 1);
  return (
    <figure class="replay">
      <Board fen={f.fen} orientation="white" movable={null} viewOnly lastMove={f.last} coordinates={false} />
      <figcaption>
        <div class="replay-title">{title}</div>
        <div class="replay-move">
          {moveNo === 0 ? "Starting position" : `${Math.ceil(moveNo / 2)}${moveNo % 2 ? "." : "…"} ${f.san}`}
        </div>
        <p>{caption}</p>
      </figcaption>
    </figure>
  );
}

export const OPERA_GAME =
  "1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8#";
