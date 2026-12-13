// Passwords (PBKDF2-SHA256), sessions and throttling.
import { b64, b64url, cookies, fail, unb64 } from "./http";
import type { Env } from "./env";

// Workers caps PBKDF2 at 100,000 iterations.
export const PBKDF2_ITER = 100_000;
export const SESSION_COOKIE = "wp_session";
export const SESSION_DAYS = 30;

export async function hashPassword(password: string, salt?: Uint8Array<ArrayBuffer>, iter = PBKDF2_ITER) {
  const s = salt ?? crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: s, iterations: iter }, key, 256);
  return { hash: b64(bits), salt: b64(s), iter };
}

export async function verifyPassword(password: string, hash: string, salt: string, iter: number): Promise<boolean> {
  const h = await hashPassword(password, unb64(salt), iter);
  // constant-time compare
  const a = unb64(h.hash), b = unb64(hash);
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

async function sha256(s: string): Promise<string> {
  return b64(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
}

export async function createSession(env: Env, userId: string): Promise<string> {
  const token = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const now = Date.now();
  await env.DB.prepare("INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
    .bind(await sha256(token), userId, now, now + SESSION_DAYS * 864e5)
    .run();
  return token;
}

export async function deleteSession(env: Env, req: Request) {
  const t = cookies(req)[SESSION_COOKIE];
  if (t) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(t)).run();
}

export interface SessionUser {
  id: string;
  username: string;
  flagged: number;
}

/** The signed-in user, or null. Also accepts a token directly (WebSocket upgrades). */
export async function currentUser(env: Env, req: Request, token?: string): Promise<SessionUser | null> {
  const t = token ?? cookies(req)[SESSION_COOKIE];
  if (!t || t.length > 100) return null;
  const row = await env.DB.prepare(
    "SELECT u.id, u.username, u.flagged, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND u.disabled = 0",
  )
    .bind(await sha256(t))
    .first<{ id: string; username: string; flagged: number; expires_at: number }>();
  if (!row || row.expires_at < Date.now()) return null;
  return { id: row.id, username: row.username, flagged: row.flagged };
}

export async function requireUser(env: Env, req: Request): Promise<SessionUser> {
  const u = await currentUser(env, req);
  if (!u) fail(401, "Please log in.");
  return u;
}

/**
 * Fixed-window throttle. Returns normally if under `limit` hits per
 * `windowMs`, otherwise throws 429.
 */
export async function throttle(env: Env, key: string, limit: number, windowMs: number) {
  const now = Date.now();
  const row = await env.DB.prepare("SELECT count, window_start FROM throttle WHERE key = ?").bind(key).first<{ count: number; window_start: number }>();
  if (!row || now - row.window_start > windowMs) {
    await env.DB.prepare("INSERT OR REPLACE INTO throttle (key, count, window_start) VALUES (?, 1, ?)").bind(key, now).run();
    return;
  }
  if (row.count >= limit) {
    const wait = Math.ceil((row.window_start + windowMs - now) / 60000);
    fail(429, `Too many attempts. Try again in ${wait} minute${wait === 1 ? "" : "s"}.`);
  }
  await env.DB.prepare("UPDATE throttle SET count = count + 1 WHERE key = ?").bind(key).run();
}

/** The real client IP: trusted from the Pages proxy only when it proves itself. */
export function clientIp(req: Request, env: Env): string {
  const proxied = req.headers.get("X-WP-Proxy");
  if (proxied && env.PROXY_SECRET && proxied === env.PROXY_SECRET) {
    return req.headers.get("X-WP-Client-IP") ?? "unknown";
  }
  return req.headers.get("CF-Connecting-IP") ?? "unknown";
}
