// Thin client for the Woodpusher API. Cookies carry the session.
import { setMe, getMe, type Me } from "./me";

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
      headers: opts.body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      credentials: "same-origin",
    });
  } catch {
    throw new ApiError(0, "Can't reach the server. Check your connection.");
  }
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {}
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string } | null)?.error ?? `Request failed (${res.status}).`);
  return data as T;
}

export interface RatingOut {
  speed: string;
  rating: number;
  rd: number;
  provisional: boolean;
  games: number;
  wins: number;
  losses: number;
  draws: number;
  best: number | null;
}

function toMe(user: { id: string; username: string }, ratings: RatingOut[]): Me {
  return { id: user.id, username: user.username, ratings: Object.fromEntries(ratings.map((r) => [r.speed, r])) };
}

let loaded: Promise<void> | null = null;
/** Bumped by every load and logout, so an older answer can't overwrite a newer one. */
let generation = 0;

/** Fetch the signed-in user (once per page load unless forced). */
export function loadMe(force = false): Promise<void> {
  if (loaded && !force) return loaded;
  const gen = ++generation;
  const p = api<{ user: { id: string; username: string } | null; ratings?: RatingOut[] }>("/api/me").then((r) => {
    if (gen === generation) setMe(r.user ? toMe(r.user, r.ratings ?? []) : null);
  });
  loaded = p.catch(() => {
    if (gen === generation) loaded = null; // try again next time
  });
  return force ? p : loaded;
}

export async function signup(username: string, password: string) {
  await api("/api/auth/signup", { body: { username, password } });
  await loadMe(true);
}
export async function login(username: string, password: string) {
  await api("/api/auth/login", { body: { username, password } });
  await loadMe(true);
}
/** Throws if the server couldn't end the session, so the page can say so. */
export async function logout() {
  generation++;
  await api("/api/auth/logout", { body: {} });
  setMe(null);
}

export function signedIn(): boolean {
  return !!getMe();
}
