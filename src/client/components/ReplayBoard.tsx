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

export const IMMORTAL_GAME =
  "1. e4 e5 2. f4 exf4 3. Bc4 Qh4+ 4. Kf1 b5 5. Bxb5 Nf6 6. Nf3 Qh6 7. d3 Nh5 8. Nh4 Qg5 9. Nf5 c6 10. g4 Nf6 11. Rg1 cxb5 12. h4 Qg6 13. h5 Qg5 14. Qf3 Ng8 15. Bxf4 Qf6 16. Nc3 Bc5 17. Nd5 Qxb2 18. Bd6 Bxg1 19. e5 Qxa1+ 20. Ke2 Na6 21. Nxg7+ Kd8 22. Qf6+ Nxf6 23. Be7#";

/** Anderssen–Dufresne, Berlin 1852: the "Evergreen Game". */
export const EVERGREEN_GAME =
  "1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. b4 Bxb4 5. c3 Ba5 6. d4 exd4 7. O-O d3 8. Qb3 Qf6 9. e5 Qg6 10. Re1 Nge7 11. Ba3 b5 12. Qxb5 Rb8 13. Qa4 Bb6 14. Nbd2 Bb7 15. Ne4 Qf5 16. Bxd3 Qh5 17. Nf6+ gxf6 18. exf6 Rg8 19. Rad1 Qxf3 20. Rxe7+ Nxe7 21. Qxd7+ Kxd7 22. Bf5+ Ke8 23. Bd7+ Kf8 24. Bxe7#";
