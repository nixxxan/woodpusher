// Small remembered choices (last time control, last colour) for one-tap starts.
import type { TimeControl } from "../../shared/clock";

const KEY = "wp.prefs";
interface Prefs {
  botTc: TimeControl | null;
  botColor: "white" | "black" | "random";
  lastBot?: string;
  /** Play bot games with the coach watching. */
  coach: boolean;
}
const DEFAULTS: Prefs = { botTc: { initial: 600, increment: 0 }, botColor: "random", coach: false };

export function prefs(): Prefs {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return { ...DEFAULTS };
  }
}
export function setPrefs(p: Partial<Prefs>) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...prefs(), ...p }));
  } catch {}
}
