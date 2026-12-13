// Pure chess-clock model. Used by the browser for local games and by the
// game-room Durable Object as the authoritative clock for online games.

export type Color = "white" | "black";

export interface TimeControl {
  /** Initial time per side in seconds. 0 = untimed. */
  initial: number;
  /** Increment per move in seconds. */
  increment: number;
}

export interface ClockState {
  white: number; // ms remaining, as of `since` for the running side
  black: number;
  running: Color | null;
  since: number; // timestamp (ms) when the running side's clock last started
  inc: number; // increment in ms
}

export function newClock(tc: TimeControl): ClockState {
  return { white: tc.initial * 1000, black: tc.initial * 1000, running: null, since: 0, inc: tc.increment * 1000 };
}

export function remaining(c: ClockState, side: Color, now: number): number {
  const base = c[side];
  if (c.running !== side) return base;
  return Math.max(0, base - (now - c.since));
}

/** Start the clock for `side` (first move of the game, or after a pause). */
export function start(c: ClockState, side: Color, now: number): ClockState {
  return { ...c, running: side, since: now };
}

/**
 * The side whose clock is running completes a move. Deducts the elapsed
 * time, adds the increment, and starts the opponent's clock.
 * `addIncrement` is false for the first move of each side (Fischer
 * increment is still applied after every move in most servers; we follow
 * that and apply it always unless told otherwise).
 */
export function press(c: ClockState, now: number, addIncrement = true): ClockState {
  if (!c.running) return c;
  const side = c.running;
  const other: Color = side === "white" ? "black" : "white";
  const left = remaining(c, side, now);
  if (left <= 0) {
    // Flag already fell: freeze the clock instead of handing over the move.
    return { ...c, [side]: 0, running: null } as ClockState;
  }
  return {
    ...c,
    [side]: left + (addIncrement ? c.inc : 0),
    running: other,
    since: now,
  } as ClockState;
}

export function stop(c: ClockState, now: number): ClockState {
  if (!c.running) return c;
  return { ...c, [c.running]: remaining(c, c.running, now), running: null } as ClockState;
}

/**
 * Online version of press: the mover's time is charged up to `moveAt`
 * (their move time minus a little lag credit), but the opponent's clock
 * starts at `now`, so lag credit never comes out of the opponent's time.
 */
export function pressAt(c: ClockState, moveAt: number, now: number): ClockState {
  if (!c.running) return c;
  const side = c.running;
  const other: Color = side === "white" ? "black" : "white";
  const left = remaining(c, side, moveAt);
  if (left <= 0) return { ...c, [side]: 0, running: null } as ClockState;
  return { ...c, [side]: left + c.inc, running: other, since: now } as ClockState;
}

export function flagged(c: ClockState, now: number): Color | null {
  if (c.running && remaining(c, c.running, now) <= 0) return c.running;
  if (c.white <= 0 && c.running !== "white") return "white";
  if (c.black <= 0 && c.running !== "black") return "black";
  return null;
}

export function formatClock(ms: number): string {
  if (ms < 0) ms = 0;
  if (ms < 10_000) {
    // Round tenths up so "0:00.0" only shows once the flag has actually fallen.
    const tenths = Math.ceil(ms / 100);
    if (tenths >= 100) return "0:10";
    return `0:0${Math.floor(tenths / 10)}.${tenths % 10}`;
  }
  const total = Math.ceil(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = s.toString().padStart(2, "0");
  return h > 0 ? `${h}:${m.toString().padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

export type Speed = "bullet" | "blitz" | "rapid" | "classical" | "correspondence";

/** Lichess-style speed classification by estimated game duration. */
export function speedOf(tc: TimeControl): Speed {
  if (tc.initial === 0 && tc.increment === 0) return "correspondence";
  const est = tc.initial + 40 * tc.increment;
  if (est < 180) return "bullet";
  if (est < 480) return "blitz";
  if (est < 1500) return "rapid";
  return "classical";
}

export function tcLabel(tc: TimeControl): string {
  if (tc.initial === 0 && tc.increment === 0) return "No clock";
  const init = tc.initial < 60 ? `${tc.initial}s` : `${tc.initial / 60}`;
  return `${init}+${tc.increment}`;
}
