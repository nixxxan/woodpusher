// User preferences, stored in localStorage (and synced to the account when
// logged in — see api.ts).
export interface Settings {
  sound: boolean;
  volume: number;
  premoves: boolean;
  showLegal: boolean;
  coordinates: boolean;
  animation: boolean;
  autoQueen: "always" | "premove" | "never";
  board: "walnut" | "maple" | "slate" | "newsprint";
  confirmResign: boolean;
  theme: "light" | "dark" | "system";
  zenMode: boolean;
}

const DEFAULTS: Settings = {
  sound: true,
  volume: 0.8,
  premoves: true,
  showLegal: true,
  coordinates: true,
  animation: true,
  autoQueen: "premove",
  board: "walnut",
  confirmResign: true,
  theme: "system",
  zenMode: false,
};

const KEY = "wp.settings";
type Listener = (s: Settings) => void;

function load(): Settings {
  try {
    const raw = typeof localStorage !== "undefined" ? localStorage.getItem(KEY) : null;
    return { ...DEFAULTS, ...(raw ? JSON.parse(raw) : {}) };
  } catch {
    return { ...DEFAULTS };
  }
}

let current = load();
const listeners = new Set<Listener>();

export const settings = {
  get: () => current,
  set(patch: Partial<Settings>) {
    current = { ...current, ...patch };
    try {
      localStorage.setItem(KEY, JSON.stringify(current));
    } catch {
      /* private mode */
    }
    applyTheme();
    listeners.forEach((l) => l(current));
  },
  subscribe(fn: Listener) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  defaults: DEFAULTS,
};

export function applyTheme() {
  if (typeof document === "undefined") return;
  const s = current;
  const dark = s.theme === "dark" || (s.theme === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.documentElement.dataset.board = s.board;
}
