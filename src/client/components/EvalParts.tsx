import type { Score } from "../../shared/review";

/** "+1.4", "−0.3", "M3", "−M2" from White's point of view. */
export function formatScore(s: Score | undefined, whiteToMove: boolean): string {
  if (!s) return "";
  const sign = whiteToMove ? 1 : -1;
  if (s.mate !== undefined) {
    if (s.mate === 0) return "#";
    const m = s.mate * sign;
    return m > 0 ? `M${m}` : `−M${-m}`;
  }
  const cp = (s.cp ?? 0) * sign;
  if (Math.abs(cp) < 5) return "0.0"; // never "+0.0" or "−0.0"
  const v = (cp / 100).toFixed(1);
  return cp > 0 ? `+${v}` : cp < 0 ? `−${v.slice(1)}` : "0.0";
}

/** Vertical bar (horizontal on phones) showing White's win chances. */
export function EvalBar({ white, text, flipped }: { white: number | null; text: string; flipped: boolean }) {
  const w = white ?? 50;
  return (
    <div class={"evalbar" + (flipped ? " flipped" : "")} role="meter" aria-label="Evaluation" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(w)} aria-valuetext={text || "not evaluated"}>
      <div class="evalbar-white" style={{ "--w": `${w}%` } as any} />
      <span class={"evalbar-text " + (w >= 50 ? "on-white" : "on-black")}>{text}</span>
    </div>
  );
}

/**
 * White's win% across the game. Click to jump to a move. Mistakes and
 * blunders get a mark in the colour of their label.
 */
export function EvalGraph({
  whites,
  total,
  current,
  marks,
  onSelect,
}: {
  whites: (number | undefined)[];
  total: number;
  current: number;
  marks: { ply: number; kind: string }[];
  onSelect: (ply: number) => void;
}) {
  const W = 600, H = 120;
  const n = Math.max(1, total);
  const x = (i: number) => (i / n) * W;
  const y = (v: number) => H - (v / 100) * H;
  const pts = whites.map((v, i) => (v === undefined ? null : [x(i), y(v)] as const)).filter(Boolean) as (readonly [number, number])[];
  const area = pts.length ? `M0,${H} ${pts.map(([a, b]) => `L${a.toFixed(1)},${b.toFixed(1)}`).join(" ")} L${pts[pts.length - 1][0].toFixed(1)},${H} Z` : "";
  const line = pts.map(([a, b], i) => `${i ? "L" : "M"}${a.toFixed(1)},${b.toFixed(1)}`).join(" ");
  function pick(e: MouseEvent) {
    const r = (e.currentTarget as SVGElement).getBoundingClientRect();
    const i = Math.round(((e.clientX - r.left) / r.width) * n);
    onSelect(Math.max(0, Math.min(total, i)));
  }
  return (
    <svg class="evalgraph" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" onClick={pick} aria-hidden="true">
      <rect x="0" y="0" width={W} height={H} class="eg-black" />
      {area && <path d={area} class="eg-white" />}
      <line x1="0" x2={W} y1={H / 2} y2={H / 2} class="eg-mid" />
      {line && <path d={line} class="eg-line" fill="none" />}
      {marks.map((m) => {
        const v = whites[m.ply];
        if (v === undefined) return null;
        return <circle cx={x(m.ply)} cy={y(v)} r="4.5" class={"eg-mark " + m.kind} />;
      })}
      <line x1={x(current)} x2={x(current)} y1="0" y2={H} class="eg-cursor" />
    </svg>
  );
}
