import type { TimeControl } from "../../shared/clock";
import { speedOf, tcLabel } from "../../shared/clock";

export const TIME_CONTROLS: TimeControl[] = [
  { initial: 60, increment: 0 },
  { initial: 120, increment: 1 },
  { initial: 180, increment: 0 },
  { initial: 180, increment: 2 },
  { initial: 300, increment: 0 },
  { initial: 300, increment: 3 },
  { initial: 600, increment: 0 },
  { initial: 600, increment: 5 },
  { initial: 900, increment: 10 },
  { initial: 1800, increment: 0 },
  { initial: 1800, increment: 20 },
];

export function parseTc(s: string | null | undefined): TimeControl | null {
  if (!s || s === "none") return null;
  const m = /^(\d+)[+ ](\d+)$/.exec(s.trim() === s ? s : s.trim());
  if (!m) return null;
  const initial = Math.min(10800, parseInt(m[1], 10));
  const increment = Math.min(180, parseInt(m[2], 10));
  if (initial === 0) return null; // a clock needs starting time
  return { initial, increment };
}

export function tcParam(tc: TimeControl | null): string {
  return tc ? `${tc.initial}%2B${tc.increment}` : "none";
}

export function tcName(tc: TimeControl | null): string {
  if (!tc) return "No clock";
  const sp = speedOf(tc);
  return `${tcLabel(tc)} ${sp[0].toUpperCase()}${sp.slice(1)}`;
}

export { tcLabel, speedOf };
